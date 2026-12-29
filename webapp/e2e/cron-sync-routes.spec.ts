import { test, expect } from "@playwright/test";
import { NextRequest } from "next/server";
import { STUB_FAMILY } from "./helpers/route-db-stub";
import { dbDown, installRouteTables, json, wire } from "./helpers/route-tables";
import { POST as evaluateAttention } from "../src/app/api/cron/evaluate-attention/route";
import { POST as googleContacts } from "../src/app/api/cron/google-contacts/route";
import { POST as syncBring } from "../src/app/api/cron/sync-bring/route";
import { POST as syncCaldav } from "../src/app/api/cron/sync-caldav/route";

/*
  The scheduled jobs that go through every family: only the scheduler may
  start one, a database that does not answer is a failed run and not a quiet
  one, and one family's trouble stays that family's. Each run is noted in
  system_heartbeats, which is where Settings and /api/health read it.
*/
installRouteTables();

const SECRET = "cron-sync-routes-secret";
const before = process.env.CRON_SECRET;
test.beforeAll(() => void (process.env.CRON_SECRET = SECRET));
test.afterAll(() => {
  if (before === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = before;
});

type Job = (request: NextRequest) => Promise<Response>;
const call = (job: Job, secret: string | null = SECRET) =>
  job(new NextRequest("http://localhost/api/cron/job", { method: "POST", headers: secret === null ? {} : { authorization: `Bearer ${secret}` } }));

const JOBS: { name: string; job: Job; none: Record<string, number> }[] = [
  { name: "evaluate-attention", job: evaluateAttention, none: { families: 0, failed: 0, raised: 0, active: 0 } },
  { name: "google-contacts", job: googleContacts, none: { families: 0, synced: 0, failed: 0 } },
  { name: "sync-bring", job: syncBring, none: { families: 0, synced: 0, failed: 0 } },
  { name: "sync-caldav", job: syncCaldav, none: { processed: 0, succeeded: 0, failed: 0 } },
];

/** What the job noted about its last run. */
const noted = (job: string) =>
  wire.writes.filter((w) => w.table === "system_heartbeats").map((w) => w.body as { job?: string; last_error?: string | null }).filter((b) => b.job === job);

for (const { name, job, none } of JOBS) {
  test(`${name}: nobody but the scheduler starts it`, async () => {
    const reached: string[] = [];
    wire.table = ({ table }) => void reached.push(table) as undefined;
    expect((await call(job, null)).status).toBe(401);
    expect((await call(job, "guess")).status).toBe(401);
    expect(reached).toEqual([]);
  });

  test(`${name}: with nothing to do it says so, and the run is noted as good`, async () => {
    const res = await call(job);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject(none);
    expect(noted(name)).toMatchObject([{ last_error: null }]);
  });

  test(`${name}: a database that does not answer is a failed run, noted as one`, async () => {
    wire.table = ({ method }) => (method === "GET" ? dbDown() : undefined);
    const res = await call(job);
    expect(res.status).toBe(500);
    expect(noted(name)).toMatchObject([{ last_error: "HTTP 500" }]);
  });
}

/** The first family's reads fail, whatever they are; the second's do not. */
const BROKEN = "c1a0de00-5e55-4000-8000-0000000fab01";
const families = [BROKEN, STUB_FAMILY];
function oneFamilyBroken(everyone: { table: string; rows: (family: string) => object }) {
  wire.table = ({ table, method, query }) => {
    if (method !== "GET") return undefined;
    if (query.get("family_id") === `eq.${BROKEN}`) return dbDown();
    return table === everyone.table && !query.has("family_id") ? json(families.map(everyone.rows)) : undefined;
  };
}

test("evaluate-attention: the other families are still looked at", async () => {
  oneFamilyBroken({ table: "families", rows: (id) => ({ id }) });
  const res = await call(evaluateAttention);
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ families: 1, failed: 1 });
});

test("google-contacts: both families are tried, and the counts say how it went", async () => {
  const tried = new Set<string>();
  oneFamilyBroken({ table: "settings", rows: (family_id) => ({ family_id, value: { enabled: true, group: "contactGroups/family" } }) });
  const table = wire.table;
  wire.table = (r) => (r.query.has("family_id") && tried.add(r.query.get("family_id")!.slice(3)), table(r));
  const res = await call(googleContacts);
  expect(res.status).toBe(200);
  const counts = await res.json();
  expect(counts.families).toBe(2);
  expect(counts.synced + counts.failed + counts.skipped).toBe(2);
  expect(counts.failed).toBeGreaterThan(0);
  expect([...tried].sort()).toEqual([...families].sort());
});

test("sync-bring: both families are tried, and the counts say how it went", async () => {
  const tried = new Set<string>();
  const value = { credentials: { email: "a@bring.invalid" }, selectedListId: "list", autoSync: true };
  oneFamilyBroken({ table: "settings", rows: (family_id) => ({ family_id, value }) });
  const table = wire.table;
  wire.table = (r) => (r.query.has("family_id") && tried.add(r.query.get("family_id")!.slice(3)), table(r));
  const res = await call(syncBring);
  expect(res.status).toBe(200);
  const counts = await res.json();
  expect(counts.families).toBe(2);
  expect(counts.synced + counts.failed + counts.skipped).toBe(2);
  expect([...tried].sort()).toEqual([...families].sort());
});

test("sync-caldav: a calendar that cannot be read is counted, not fatal", async () => {
  const calendar = { id: "cal-1", family_id: STUB_FAMILY, name: "Work", caldav_url: "https://dav.invalid/work/", caldav_username: "u", caldav_password: "p" };
  wire.table = ({ table, method }) => (table === "calendars" && method === "GET" ? json([calendar]) : undefined);
  const res = await call(syncCaldav);
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ processed: 1, succeeded: 0, failed: 1 });
  expect(noted("sync-caldav")).toMatchObject([{ last_error: "all 1 failed" }]);
});
