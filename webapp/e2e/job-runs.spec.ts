import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { POST as accrueInterest } from "../src/app/api/cron/accrue-interest/route";
import { POST as commitInterest } from "../src/app/api/cron/commit-interest/route";
import { POST as extendEventSeries } from "../src/app/api/cron/extend-event-series/route";
import { POST as processAllowance } from "../src/app/api/cron/process-allowance/route";
import { overdueJobs, recordJobRun, type JobRun } from "../src/lib/job-runs";
import { JOBS } from "../src/lib/schedule/jobs";

/**
 * What each scheduled job leaves behind (lib/job-runs.ts), and when a job
 * counts as not having succeeded for too long: what /api/health calls
 * degraded and Settings names.
 */

const DB = "http://job-runs-db.invalid";
const realFetch = globalThis.fetch;
const env = { url: process.env.POSTGREST_URL, key: process.env.TIEDENWERK_SERVICE_ROLE_KEY };
let rows: Record<string, unknown>[] = [];
let broken = false;

test.beforeEach(() => {
  rows = [];
  broken = false;
  process.env.POSTGREST_URL = DB;
  process.env.TIEDENWERK_SERVICE_ROLE_KEY ??= "job-runs-key";
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (broken) return new Response(JSON.stringify({ code: "57014", message: "timeout" }), { status: 500 });
    rows.push(JSON.parse(String(init?.body)));
    return new Response(null, { status: 201 });
  }) as typeof fetch;
});
test.afterEach(() => {
  globalThis.fetch = realFetch;
  for (const [k, v] of [["POSTGREST_URL", env.url], ["TIEDENWERK_SERVICE_ROLE_KEY", env.key]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const answer = (body: unknown, status = 200) => async () => Response.json(body, { status });

test("a good run is noted with its time, a bad one keeps the last good time and says why", async () => {
  expect(await (await recordJobRun("sync-ics", answer({ processed: 2, succeeded: 1, failed: 1 }))).json()).toMatchObject({ succeeded: 1 });
  expect(rows[0]).toMatchObject({ job: "sync-ics", last_error: null });
  expect(rows[0].last_ok_at).toBe(rows[0].last_run_at);

  expect((await recordJobRun("purge", answer({ error: "Purge failed" }, 500))).status).toBe(500);
  expect(rows[1]).toEqual({ job: "purge", last_run_at: expect.any(String), last_error: "HTTP 500" });
});

test("an answer of 200 in which nothing worked is a failed run", async () => {
  await recordJobRun("google-sync", answer({ processed: 2, succeeded: 0, failed: 2 }));
  await recordJobRun("sync-bring", answer({ families: 1, synced: 0, failed: 1, skipped: 0 }));
  await recordJobRun("sync-ics", answer({ processed: 0, succeeded: 0, failed: 0 }));
  // Devices a push did not reach say nothing about the job.
  await recordJobRun("process-notifications", answer({ processed: 1, sent: 0, failed: 1 }));
  // The queue could not be worked on at all; then for one group of two.
  await recordJobRun("process-notifications", answer({ processed: 0, sent: 0, failed: 0, errors: 2 }));
  await recordJobRun("process-notifications", answer({ processed: 1, sent: 0, failed: 1, errors: 1 }));
  expect(rows.map((r) => r.last_error)).toEqual(["all 2 failed", "all 1 failed", null, null, "all 2 failed", null]);
});

test.describe("the jobs that work through accounts or series one by one, run for real", () => {
  const SECRET = "job-runs-cron-secret";
  const secret = process.env.CRON_SECRET;
  const DAY = 86_400_000;
  const dayAgo = (n: number) => new Date(Date.now() - n * DAY).toISOString().slice(0, 10);
  const account = (id: string) => ({
    id, family_id: "f", weekly_allowance_cents: 250, allowance_day_of_week: 1, allowance_interval_days: 7, allowance_month_day: null,
    allowance_since: dayAgo(100), last_allowance_at: `${dayAgo(20)}T00:00:00Z`, last_allowance_due: dayAgo(20),
    balance_cents: 100_000, max_balance_eligible_cents: 100_000, apr_bps: 1000, pending_interest_cents: 5, pending_interest_micros: 0, last_accrued_date: null,
  });
  const series = (id: string) => ({
    id, family_id: "f", calendar_id: "c", rule: "FREQ=DAILY", time_zone: "UTC", title: "Bins", description: null, location: null, person_id: null,
    first_start_at: `${dayAgo(10)}T08:00:00Z`, first_end_at: `${dayAgo(10)}T09:00:00Z`, all_day: false,
    generated_through: dayAgo(1), skipped_days: [], extend_on: dayAgo(1), revision: 1,
  });
  const tables: Record<string, unknown[]> = {
    pocket_money_accounts: [account("a"), account("b")], event_series: [series("a"), series("b")], settings: [], pocket_money_transactions: [],
  };
  /** Which account's or series' calls the database answers. */
  let works: (id: string) => boolean;
  let calls = 0;

  test.beforeEach(() => {
    process.env.CRON_SECRET = SECRET;
    calls = 0;
    const heartbeats = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(input instanceof Request ? input.url : String(input)).pathname;
      const name = path.split("/").pop()!;
      if (name === "system_heartbeats") return heartbeats(input, init);
      if (!path.includes("/rpc/")) return Response.json(tables[name], { headers: { "content-range": "*/0" } });
      calls++;
      const args = JSON.parse(String(init?.body)) as { p_account_id?: string; p_series_id?: string };
      if (!works((args.p_account_id ?? args.p_series_id)!)) {
        return Response.json({ code: "42501", message: `permission denied for function ${name}` }, { status: 403 });
      }
      return Response.json(name === "accrue_pocket_money_interest" ? true : { ok: true, amount_cents: 5, balance_cents: 5, status: "ok", inserted: 1 });
    }) as typeof fetch;
  });
  test.afterEach(() => {
    if (secret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = secret;
  });

  for (const [job, route] of [
    ["pocket-money-process-allowance", processAllowance],
    ["pocket-money-accrue-interest", accrueInterest],
    ["pocket-money-commit-interest", commitInterest],
    ["extend-event-series", extendEventSeries],
  ] as const) {
    test(`${job}: every one refused is a failed run, one refused is not`, async () => {
      const run = () => route(new NextRequest("http://localhost/api/cron/x", { method: "POST", headers: { authorization: `Bearer ${SECRET}` } }));
      works = () => false;
      expect(await (await run()).json()).toMatchObject({ succeeded: 0, failed: 2 });
      expect(calls).toBe(2);
      expect(rows[0]).toEqual({ job, last_run_at: expect.any(String), last_error: "all 2 failed" });

      works = (id) => id === "a";
      expect(await (await run()).json()).toMatchObject({ succeeded: 1, failed: 1 });
      expect(rows[1]).toMatchObject({ job, last_error: null, last_ok_at: expect.any(String) });
    });
  }
});

test("a throw is noted without its message, and passed on", async () => {
  await expect(recordJobRun("x", async () => { throw new TypeError("https://user:secret@host/feed.ics"); })).rejects.toThrow("feed.ics");
  expect(rows[0].last_error).toBe("threw TypeError");
});

test("a note that cannot be written does not fail the job", async () => {
  broken = true;
  expect((await recordJobRun("x", answer({ ok: true }))).status).toBe(200);
});

test("every scheduled job's route notes its run under the job's name", () => {
  // Called, not handed over: the source scans (helpers/route-source.ts) follow
  // calls, and secret-writes-pin.spec.ts has to see what a job writes.
  for (const job of JOBS) {
    expect(readFileSync(`src/app/api/cron/${job.route}/route.ts`, "utf8"), job.name).toContain(`return recordJobRun("${job.name}", () => run());`);
  }
});

test.describe("overdueJobs", () => {
  const T = Date.parse("2026-12-05T12:00:00Z");
  const H = 3_600_000;
  const run = (job: string, okHoursAgo: number | null, runHoursAgo = okHoursAgo ?? 0): JobRun => ({
    job,
    last_run_at: new Date(T - runHoursAgo * H).toISOString(),
    last_ok_at: okHoursAgo === null ? null : new Date(T - okHoursAgo * H).toISOString(),
    last_error: okHoursAgo === runHoursAgo ? null : "HTTP 500",
  });
  const longUp = T - 30 * 24 * H;

  test("two missed runs and an hour more", () => {
    expect(overdueJobs([run("google-sync", 1.4, 0)], T, longUp)).toEqual([]);
    expect(overdueJobs([run("google-sync", 1.6, 0)], T, longUp)).toEqual(["google-sync"]);
    // 03:30 daily: last good one on the 3rd, so the 4th and 5th failed.
    expect(overdueJobs([run("purge-recycle-bin", 32.5, 8.5)], T, longUp)).toEqual([]);
    expect(overdueJobs([run("purge-recycle-bin", 56.5, 8.5)], T, longUp)).toEqual(["purge-recycle-bin"]);
  });

  test("a job nobody runs any more is overdue as well", () => {
    expect(overdueJobs([run("sync-caldav", 5)], T, longUp)).toEqual(["sync-caldav"]);
  });

  test("a server that was off for a week gets the time for a first run", () => {
    const week = [run("purge-recycle-bin", 168), run("google-sync", 168)];
    expect(overdueJobs(week, T, T - 0.5 * H)).toEqual([]);
    expect(overdueJobs(week, T, T - 2 * H)).toEqual(["google-sync"]);
  });

  test("a job that has only failed is reported, one without a row is not", () => {
    expect(overdueJobs([run("sync-ics", null)], T, longUp)).toEqual(["sync-ics"]);
    expect(overdueJobs([], T, longUp)).toEqual([]);
  });
});
