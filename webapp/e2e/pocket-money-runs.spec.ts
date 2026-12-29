import { test, expect } from "@playwright/test";
import {
  accrueInterest, commitInterest, decideWithdrawal, processAllowance, type PocketMoneyClient,
} from "../src/lib/pocket-money/runs";
import { applyDailyAccrual } from "../src/lib/pocket-money/interest";

/**
 * What the scheduled pocket-money runs and the withdrawal decision ask the
 * database to do (lib/pocket-money/runs.ts), against a fake client that
 * records every RPC. Each balance change is one SQL call, so the arguments of
 * that call — amount, type, note, goal, decider, the period claimed — are the
 * behaviour. The SQL functions themselves are proved against a real database
 * in pocket-money-live.spec.ts.
 */

const NOW = new Date("2026-10-01T06:00:00.000Z"); // a Thursday (UTC day 4)
const DAY = 24 * 60 * 60 * 1000;
const FAMILY = "11111111-1111-1111-1111-111111111111";
const REQUEST = "22222222-2222-4222-8222-222222222222";
const PERSON = "33333333-3333-4333-8333-333333333333";

type Row = Record<string, unknown>;
type RpcAnswer = { data: unknown; error: { message: string } | null };

function fakeClient(opts: {
  tables?: Record<string, Row[]>;
  counts?: (filters: [string, unknown][]) => number;
  rpc?: (fn: string, args: Record<string, unknown>) => RpcAnswer;
} = {}) {
  const rpcs: { fn: string; args: Record<string, unknown> }[] = [];
  const reads: { table: string; filters: [string, unknown][] }[] = [];
  const client: PocketMoneyClient = {
    from(table: string) {
      const filters: [string, unknown][] = [];
      reads.push({ table, filters });
      const chain = {
        select() { return chain; },
        eq(c: string, v: unknown) { filters.push([c, v]); return chain; },
        gt(c: string, v: unknown) { filters.push([`${c}>`, v]); return chain; },
        gte(c: string, v: unknown) { filters.push([`${c}>=`, v]); return chain; },
        is(c: string, v: unknown) { filters.push([`${c} is`, v]); return chain; },
        async maybeSingle() { return { data: opts.tables?.[table]?.[0] ?? null, error: null }; },
        then(resolve: (v: unknown) => void) {
          resolve({ data: opts.tables?.[table] ?? [], error: null, count: opts.counts ? opts.counts(filters) : 0 });
        },
      };
      return chain as never;
    },
    async rpc(fn: string, args: Record<string, unknown>) {
      rpcs.push({ fn, args });
      return opts.rpc ? opts.rpc(fn, args) : { data: { ok: true, balance_cents: 0, amount_cents: 0, transaction: {} }, error: null };
    },
  };
  return { client, rpcs, reads };
}

test.describe("the allowance cron pays and claims the period in one call", () => {
  const day = (ago: number) => new Date(NOW.getTime() - ago * DAY).toISOString().slice(0, 10);
  const paid = (ago: number) => ({ last_allowance_at: `${day(ago)}T00:00:00.183Z`, last_allowance_due: day(ago) });
  const base = { family_id: FAMILY, allowance_day_of_week: 4, allowance_month_day: null, allowance_since: "2026-01-01", last_allowance_at: null, last_allowance_due: null };
  const accounts: Row[] = [
    { ...base, id: "weekly", weekly_allowance_cents: 250, allowance_interval_days: 7, allowance_since: day(1) },
    { ...base, id: "biweekly", weekly_allowance_cents: 500, allowance_interval_days: 14, ...paid(14) },
    { ...base, id: "paid-today", weekly_allowance_cents: 250, allowance_interval_days: 7, ...paid(0) },
    // Paid four days ago, for another weekday: the parent moved the day, and
    // over half a week has passed, so it is paid now.
    { ...base, id: "moved-day", weekly_allowance_cents: 100, allowance_interval_days: 7, ...paid(4) },
    // Paid three days ago for another weekday: too soon, it waits a week
    // (e2e/allowance-calendar.spec.ts runs these over months).
    { ...base, id: "moved-day-too-soon", weekly_allowance_cents: 100, allowance_interval_days: 7, ...paid(3) },
    // Tuesday's was missed.
    { ...base, id: "missed", weekly_allowance_cents: 300, allowance_interval_days: 7, allowance_day_of_week: 2, ...paid(9) },
    { ...base, id: "monthly", weekly_allowance_cents: 2000, allowance_interval_days: 7, allowance_month_day: 1, ...paid(30) },
  ];
  const tables = { pocket_money_accounts: accounts, settings: [{ value: "UTC" }] };

  test("each due account: one pay_pocket_money_allowance_for with its amount, note, what it read and the pay day", async () => {
    const { client, rpcs, reads } = fakeClient({ tables });
    expect(await processAllowance(client, NOW)).toEqual({ deposited: 5, failed: 0 });
    expect(reads[0]).toEqual({ table: "pocket_money_accounts", filters: [["weekly_allowance_cents>", 0], ["people.deleted_at is", null]] });
    const today = day(0);
    const call = (id: string, cents: number, note: string, last: unknown, due = today) => ({
      fn: "pay_pocket_money_allowance_for",
      args: { p_account_id: id, p_amount_cents: cents, p_note: note, p_expected_last: last, p_due: due },
    });
    expect(rpcs).toEqual([
      call("weekly", 250, "Weekly allowance", null),
      call("biweekly", 500, "Allowance (every 14 days)", paid(14).last_allowance_at),
      call("moved-day", 100, "Weekly allowance", paid(4).last_allowance_at),
      call("missed", 300, `Weekly allowance for ${day(2)}`, paid(9).last_allowance_at, day(2)),
      call("monthly", 2000, "Monthly allowance", paid(30).last_allowance_at),
    ]);
  });

  test("an account with an unusable date, or one that fails, does not keep the others from being paid", async () => {
    const ok = (id: string) => ({ ...base, id, weekly_allowance_cents: 250, allowance_interval_days: 7, ...paid(7) });
    const odd = ["infinity", "-infinity", "9999-12-31", "0044-03-15 BC", "2026-13-45"].flatMap((value, i) => [
      { ...ok(`due-${i}`), last_allowance_due: value },
      { ...ok(`at-${i}`), last_allowance_due: null, last_allowance_at: value },
      { ...ok(`since-${i}`), allowance_since: value },
    ]);
    const throwing = { ...ok("throws"), get last_allowance_due(): string { throw new Error("unreadable"); } };
    const { client, rpcs } = fakeClient({ tables: { ...tables, pocket_money_accounts: [...odd, throwing, ok("last")] } });
    expect(await processAllowance(client, NOW)).toHaveProperty("deposited");
    const calls = rpcs.map((r) => r.args);
    expect(calls.at(-1)?.p_account_id).toBe("last");
    // Whatever is asked for, it is a day, and never one still to come.
    for (const c of calls) {
      expect(c.p_due, String(c.p_account_id)).toMatch(/^\d{4}-\d\d-\d\d$/);
      expect(String(c.p_due) <= day(0), String(c.p_account_id)).toBe(true);
    }
  });

  test("a period another run claimed, or a refused payment, is not counted as paid, and only the refused one as failed", async () => {
    const { client } = fakeClient({
      tables: { pocket_money_accounts: accounts.slice(0, 2) },
      rpc: (_fn, args) => args.p_account_id === "weekly"
        ? { data: { ok: false, error: "already_paid" }, error: null }
        : { data: null, error: { message: "allowance not booked" } },
    });
    expect(await processAllowance(client, NOW)).toEqual({ deposited: 0, failed: 1 });
  });
});

test("a child in the recycle bin is paid no allowance and earns or books no interest", async () => {
  // The service role reads past the policy that hides a binned person, so
  // each run has to leave their account out itself.
  for (const run of [processAllowance, accrueInterest, commitInterest]) {
    const { client, reads } = fakeClient();
    await run(client, NOW);
    const accountRead = reads.find((r) => r.table === "pocket_money_accounts");
    expect(accountRead?.filters, run.name).toContainEqual(["people.deleted_at is", null]);
  }
});

test.describe("interest is accrued and committed as deltas", () => {
  test("accrue: each account not yet accrued today, with applyDailyAccrual's cents and carry", async () => {
    const rows: Row[] = [
      { id: "a", balance_cents: 10_000, max_balance_eligible_cents: 50_000, apr_bps: 1000, pending_interest_cents: 4, pending_interest_micros: 500_000, last_accrued_date: null },
      { id: "done", balance_cents: 10_000, max_balance_eligible_cents: 50_000, apr_bps: 1000, pending_interest_cents: 0, pending_interest_micros: 0, last_accrued_date: "2026-10-01" },
      { id: "raced", balance_cents: 100, max_balance_eligible_cents: 50_000, apr_bps: 1000, pending_interest_cents: 0, pending_interest_micros: 0, last_accrued_date: "2026-09-30" },
    ];
    const { client, rpcs } = fakeClient({
      tables: { pocket_money_accounts: rows },
      rpc: (_fn, args) => ({ data: args.p_account_id === "a", error: null }), // "raced": another run got there first
    });
    expect(await accrueInterest(client, NOW)).toEqual({ updated: 1, processed: 3, failed: 0 });
    const a = applyDailyAccrual({ balanceCents: 10_000, maxBalanceEligibleCents: 50_000, aprBps: 1000, carryMicros: 500_000 });
    const raced = applyDailyAccrual({ balanceCents: 100, maxBalanceEligibleCents: 50_000, aprBps: 1000, carryMicros: 0 });
    expect(rpcs).toEqual([
      { fn: "accrue_pocket_money_interest", args: { p_account_id: "a", p_add_cents: a.addCents, p_carry_micros: a.carryMicros, p_today: "2026-10-01" } },
      { fn: "accrue_pocket_money_interest", args: { p_account_id: "raced", p_add_cents: raced.addCents, p_carry_micros: raced.carryMicros, p_today: "2026-10-01" } },
    ]);
  });

  test("commit: commit_pocket_money_interest with \"Daily interest\", skipping an account committed in the last 23 hours", async () => {
    const { client, rpcs, reads } = fakeClient({
      tables: { pocket_money_accounts: [{ id: "a", pending_interest_cents: 37 }, { id: "recent", pending_interest_cents: 5 }, { id: "zero", pending_interest_cents: 0 }] },
      counts: (filters) => (filters.some(([c, v]) => c === "account_id" && v === "recent") ? 1 : 0),
      rpc: () => ({ data: { ok: true, amount_cents: 37, balance_cents: 1037 }, error: null }),
    });
    expect(await commitInterest(client, NOW)).toEqual({ committed: 1, failed: 0 });
    expect(rpcs).toEqual([{ fn: "commit_pocket_money_interest", args: { p_account_id: "a", p_note: "Daily interest" } }]);
    const since = reads.find((r) => r.table === "pocket_money_transactions")!.filters.find(([c]) => c === "created_at>=");
    expect(since?.[1]).toBe(new Date(NOW.getTime() - 23 * 60 * 60 * 1000).toISOString());
  });

  test("commit: nothing pending by the time it ran is not counted", async () => {
    const { client } = fakeClient({
      tables: { pocket_money_accounts: [{ id: "a", pending_interest_cents: 37 }] },
      rpc: () => ({ data: { ok: false, error: "nothing_pending" }, error: null }),
    });
    expect(await commitInterest(client, NOW)).toEqual({ committed: 0, failed: 0 });
  });
});

test.describe("a withdrawal request is decided in one call", () => {
  const decide = (answer: RpcAnswer, decision: "approved" | "denied" = "approved") => {
    const { client, rpcs } = fakeClient({ rpc: () => answer });
    return decideWithdrawal(client, { familyId: FAMILY, requestId: REQUEST, decision, personId: PERSON })
      .then((result) => ({ result, rpcs }));
  };

  test("asks decide_pocket_money_withdrawal with the family, the request, the decision and the decider", async () => {
    const { result, rpcs } = await decide({ data: { ok: true, status: "approved" }, error: null });
    expect(result).toEqual({ status: 200, body: { ok: true } });
    expect(rpcs).toEqual([{ fn: "decide_pocket_money_withdrawal", args: {
      p_family_id: FAMILY, p_request_id: REQUEST, p_decision: "approved", p_person_id: PERSON,
    } }]);
    expect((await decide({ data: { ok: true, status: "denied" }, error: null }, "denied")).rpcs[0].args.p_decision).toBe("denied");
  });

  test("answers as the route always did, and clean 400s where the booking would have raised", async () => {
    const cases: [unknown, number, string | true][] = [
      [{ ok: false, error: "not_found" }, 404, "not found"],
      [{ ok: false, error: "already_decided", status: "approved" }, 409, "already_decided"],
      [{ ok: false, error: "insufficient_funds" }, 409, "insufficient_funds_at_decide_time"],
      [{ ok: false, error: "invalid_goal" }, 400, "the request's goal is not one of this account's goals"],
      [{ ok: false, error: "invalid_person" }, 400, "parent_decided_by_person_id is not a person of this family"],
      [{ ok: false, error: "weird" }, 500, "unexpected answer from decide_pocket_money_withdrawal"],
    ];
    for (const [data, status, error] of cases) {
      expect((await decide({ data, error: null })).result, JSON.stringify(data)).toEqual({ status, body: { error } });
    }
    expect((await decide({ data: null, error: { message: "db down" } })).result).toEqual({ status: 500, body: { error: "db down" } });
  });
});
