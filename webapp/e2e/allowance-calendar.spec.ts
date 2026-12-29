import { test, expect } from "@playwright/test";
import { processAllowance, type PocketMoneyClient } from "../src/lib/pocket-money/runs";
import { allowanceSchedule, nextAllowanceDay, movedDayWaitDays } from "../src/lib/pocket-money/allowance";

/**
 * The allowance cron run hour by hour over a few months, with a parent
 * moving the pay day half-way, against a fake table that books what the
 * cron pays (lib/pocket-money/runs.ts). Pins three things:
 *
 *   - after the pay day moves, nothing is paid until more than half the
 *     interval has passed since the last pay (a fortnightly allowance paid
 *     on Monday 30 November 2026 was paid again on Tuesday 1 December when
 *     the day moved there);
 *   - a moved day that comes sooner waits for its next occurrence, and the
 *     cadence after it is the usual one;
 *   - the "next allowance" date (lib/pocket-money/allowance.ts) names, at
 *     every hour, the day the cron then really pays.
 *
 * And that no missed run, restart, or change of time zone pays a day twice.
 */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const day = (d: Date | string) => new Date(d).toISOString().slice(0, 10);

interface Account {
  id: string;
  family_id: string;
  weekly_allowance_cents: number;
  allowance_interval_days: number;
  allowance_day_of_week: number;
  allowance_month_day: number | null;
  allowance_since: string | null;
  last_allowance_at: string | null;
  last_allowance_due: string | null;
}

/**
 * A pocket_money_accounts table the cron reads, the family's time zone, and
 * pay_pocket_money_allowance_for booking as the database does
 * (docker/migrations/134_allowance_pay_days.sql; allowance-pay-days-db.spec.ts
 * holds the real one to the same).
 */
function bank(account: Account, zone = "UTC") {
  const paid: string[] = [];
  const paidAt: number[] = [];
  const paidFor: string[] = [];
  const notes: string[] = [];
  let now = new Date(0);
  const settings = { zone };
  const client: PocketMoneyClient = {
    from(table: string) {
      const chain = {
        select() { return chain; },
        eq() { return chain; },
        gt() { return chain; },
        is() { return chain; },
        async maybeSingle() { return { data: { value: settings.zone }, error: null }; },
        then(resolve: (v: unknown) => void) {
          resolve({ data: table === "pocket_money_accounts" ? [{ ...account }] : [], error: null });
        },
      };
      return chain as never;
    },
    async rpc(_fn: string, args: Record<string, unknown>) {
      const due = args.p_due as string;
      if (args.p_expected_last !== account.last_allowance_at || (account.last_allowance_due && account.last_allowance_due >= due)) {
        return { data: { ok: false }, error: null };
      }
      account.last_allowance_at = now.toISOString();
      account.last_allowance_due = due;
      paid.push(day(now));
      paidAt.push(now.getTime());
      paidFor.push(due);
      notes.push(args.p_note as string);
      return { data: { ok: true }, error: null };
    },
  };
  return { client, paid, paidAt, paidFor, notes, settings, at(t: Date) { now = t; } };
}

/**
 * Runs the cron at five past every hour from `from` to `to`, moving the pay
 * day to `moveTo` at noon on `moveOn`. Before each run, asks the prediction
 * for the next pay; returns the pays and, for each prediction made while the
 * day did not move before the pay it predicted, the pair to compare.
 */
async function simulate(opts: {
  interval: number;
  payDay: number;
  lastPaid: string;
  moveOn: string;
  moveTo: number;
  to: string;
}) {
  const account: Account = {
    id: "acct",
    family_id: "fam",
    weekly_allowance_cents: 500,
    allowance_interval_days: opts.interval,
    allowance_day_of_week: opts.payDay,
    allowance_month_day: null,
    allowance_since: day(opts.lastPaid),
    last_allowance_at: opts.lastPaid,
    last_allowance_due: day(opts.lastPaid),
  };
  const b = bank(account);
  b.paid.push(day(opts.lastPaid));
  const predictions: { at: string; predicted: string; configChangesBefore: number }[] = [];
  const moveAt = Date.parse(`${opts.moveOn}T12:00:00Z`);
  const start = Date.parse(opts.lastPaid) + HOUR;
  const end = Date.parse(`${opts.to}T23:59:59Z`);
  for (let t = Math.floor(start / HOUR) * HOUR + 5 * 60 * 1000; t <= end; t += HOUR) {
    if (t >= moveAt && account.allowance_day_of_week !== opts.moveTo) {
      account.allowance_day_of_week = opts.moveTo;
      account.allowance_since = day(new Date(t)); // the table's trigger
    }
    const now = new Date(t);
    const predicted = nextAllowanceDay(allowanceSchedule(account), day(now));
    predictions.push({ at: now.toISOString(), predicted: predicted ?? "none", configChangesBefore: t < moveAt ? moveAt : Infinity });
    b.at(now);
    expect(await processAllowance(b.client, now)).not.toHaveProperty("error");
  }
  // Each prediction against the first pay on or after its own day.
  const checks = predictions
    .map((p) => {
      // The run at the prediction's own hour comes after it.
      const at = b.paidAt.find((ms) => ms >= Date.parse(p.at));
      const actual = at === undefined ? "none" : day(new Date(at));
      return { ...p, actual };
    })
    // A prediction made before the move is about the old day; only those
    // whose pay came before the move can be held to it.
    // Predictions past the end of the run have nothing to be checked against.
    .filter((p) => p.predicted <= opts.to)
    .filter((p) => p.configChangesBefore === Infinity || (p.actual !== "none" && Date.parse(`${p.actual}T23:59:59Z`) < p.configChangesBefore));
  return { paid: b.paid, checks };
}

const MON = 1, TUE = 2, THU = 4, FRI = 5;

const CASES = [
  {
    name: "fortnightly, Monday to Tuesday the day after a pay",
    run: { interval: 14, payDay: MON, lastPaid: "2026-11-30T00:05:00Z", moveOn: "2026-11-30", moveTo: TUE, to: "2027-02-28" },
    // Old rule: 2026-12-01, the next day.
    paid: ["2026-11-30", "2026-12-08", "2026-12-22", "2027-01-05", "2027-01-19", "2027-02-02", "2027-02-16"],
  },
  {
    name: "fortnightly, Monday to Friday one week into the fortnight",
    run: { interval: 14, payDay: MON, lastPaid: "2026-11-30T00:05:00Z", moveOn: "2026-12-07", moveTo: FRI, to: "2027-02-28" },
    // Friday 11 December is 11 days on: more than half, so paid there.
    paid: ["2026-11-30", "2026-12-11", "2026-12-25", "2027-01-08", "2027-01-22", "2027-02-05", "2027-02-19"],
  },
  {
    name: "weekly, Monday to Thursday: three days is too soon",
    run: { interval: 7, payDay: MON, lastPaid: "2026-11-30T00:05:00Z", moveOn: "2026-11-30", moveTo: THU, to: "2027-01-31" },
    // Old rule: 2026-12-03.
    paid: ["2026-11-30", "2026-12-10", "2026-12-17", "2026-12-24", "2026-12-31", "2027-01-07", "2027-01-14", "2027-01-21", "2027-01-28"],
  },
  {
    name: "weekly, Monday to Friday: four days is enough",
    run: { interval: 7, payDay: MON, lastPaid: "2026-11-30T00:05:00Z", moveOn: "2026-11-30", moveTo: FRI, to: "2027-01-31" },
    paid: ["2026-11-30", "2026-12-04", "2026-12-11", "2026-12-18", "2026-12-25", "2027-01-01", "2027-01-08", "2027-01-15", "2027-01-22", "2027-01-29"],
  },
  {
    name: "every four weeks, Monday to Tuesday the day after a pay",
    run: { interval: 28, payDay: MON, lastPaid: "2026-11-30T00:05:00Z", moveOn: "2026-11-30", moveTo: TUE, to: "2027-04-30" },
    // Old rule: 2026-12-01. Tuesday 15 December is 15 days on, over half of 28.
    paid: ["2026-11-30", "2026-12-15", "2027-01-12", "2027-02-09", "2027-03-09", "2027-04-06"],
  },
  {
    name: "every 30 days (a custom interval), Monday to Thursday",
    run: { interval: 30, payDay: MON, lastPaid: "2026-11-30T00:05:00Z", moveOn: "2026-11-30", moveTo: THU, to: "2027-04-30" },
    // 16 days for 30: Thursday 17 December, then every 30 days rounded up to a Thursday.
    paid: ["2026-11-30", "2026-12-17", "2027-01-21", "2027-02-25", "2027-04-01"],
  },
];

for (const c of CASES) {
  test(`allowance calendar: ${c.name}`, async () => {
    const { paid, checks } = await simulate(c.run);
    expect(paid).toEqual(c.paid);
    // Never twice within the moved-day wait, never twice within a period on one day.
    for (let i = 1; i < paid.length; i++) {
      const gap = (Date.parse(paid[i]) - Date.parse(paid[i - 1])) / DAY;
      expect(gap, `${paid[i - 1]} -> ${paid[i]}`).toBeGreaterThanOrEqual(movedDayWaitDays(c.run.interval));
    }
    // Every hour's prediction named the day the cron then paid.
    const wrong = checks.filter((p) => p.predicted !== p.actual);
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(checks.length).toBeGreaterThan(24 * 30);
  });
}

test("the wait after a moved pay day is more than half the interval", () => {
  expect(movedDayWaitDays(7)).toBe(4);
  expect(movedDayWaitDays(14)).toBe(8);
  expect(movedDayWaitDays(28)).toBe(15);
  expect(movedDayWaitDays(30)).toBe(16);
  expect(movedDayWaitDays(31)).toBe(16);
});

/** The cron at five past every hour from `from` to `to`, except while `off` says the server is. */
async function hourly(b: ReturnType<typeof bank>, from: string, to: string, off: (iso: string) => boolean = () => false) {
  for (let t = Date.parse(from) + 5 * 60_000; t <= Date.parse(to); t += HOUR) {
    const now = new Date(t);
    if (off(now.toISOString())) continue;
    b.at(now);
    expect(await processAllowance(b.client, now)).not.toHaveProperty("error");
  }
}

const SATURDAYS: Account = {
  id: "acct", family_id: "fam", weekly_allowance_cents: 500, allowance_interval_days: 7, allowance_day_of_week: 6,
  allowance_month_day: null, allowance_since: "2026-11-01", last_allowance_at: "2026-12-05T00:05:00.000Z", last_allowance_due: "2026-12-05",
};

test("server off on the pay day: paid once when it is back, for that day, and the next pay day stays", async () => {
  const b = bank({ ...SATURDAYS });
  await hourly(b, "2026-12-06T00:00:00Z", "2026-12-28T00:00:00Z", (at) => at >= "2026-12-11T20" && at < "2026-12-15T09");
  expect(b.paid).toEqual(["2026-12-15", "2026-12-19", "2026-12-26"]);
  expect(b.paidFor).toEqual(["2026-12-12", "2026-12-19", "2026-12-26"]);
  expect(b.notes).toEqual(["Weekly allowance for 2026-12-12", "Weekly allowance", "Weekly allowance"]);
});

test("server off for five weeks: one payment afterwards, not five", async () => {
  const b = bank({ ...SATURDAYS });
  await hourly(b, "2026-12-06T00:00:00Z", "2027-01-17T00:00:00Z", (at) => at < "2027-01-11");
  expect(b.paidFor).toEqual(["2027-01-09", "2027-01-16"]);
});

test("a fortnightly pay day missed keeps the fortnight", async () => {
  const b = bank({ ...SATURDAYS, allowance_interval_days: 14 });
  await hourly(b, "2026-12-06T00:00:00Z", "2027-01-17T00:00:00Z", (at) => at.startsWith("2026-12-19"));
  expect(b.paid).toEqual(["2026-12-20", "2027-01-02", "2027-01-16"]);
});

test("an allowance switched on mid-week does not pay for the Saturday before", async () => {
  const b = bank({ ...SATURDAYS, last_allowance_at: "2026-06-06T00:05:00.000Z", last_allowance_due: "2026-06-06", allowance_since: "2026-12-09" });
  await hourly(b, "2026-12-09T10:00:00Z", "2026-12-13T00:00:00Z");
  expect(b.paidFor).toEqual(["2026-12-12"]);
});

test("the pay day is the family's day: New York from its Saturday midnight, not on Friday evening", async () => {
  // Last paid by the UTC day, which was Friday evening there: no second one the next day.
  for (const interval of [7, 14]) {
    const b = bank({ ...SATURDAYS, allowance_interval_days: interval }, "America/New_York");
    await hourly(b, "2026-12-05T01:00:00Z", "2026-12-20T12:00:00Z");
    expect(b.paidAt.map((t) => new Date(t).toISOString()), `every ${interval} days`)
      .toEqual(interval === 7 ? ["2026-12-12T05:05:00.000Z", "2026-12-19T05:05:00.000Z"] : ["2026-12-19T05:05:00.000Z"]);
  }
});

test("a family that changes its time zone, back and forth across the date line, is paid once per pay day", async () => {
  const b = bank({ ...SATURDAYS });
  const zones = ["Pacific/Auckland", "America/Los_Angeles", "Europe/Berlin", "Pacific/Kiritimati", "Pacific/Pago_Pago"];
  let n = 0;
  for (let t = Date.parse("2026-12-05T01:05:00Z"); t <= Date.parse("2027-01-10T23:00:00Z"); t += HOUR) {
    b.settings.zone = zones[n++ % zones.length];
    b.at(new Date(t));
    await processAllowance(b.client, new Date(t));
  }
  expect(b.paidFor).toEqual(["2026-12-12", "2026-12-19", "2026-12-26", "2027-01-02", "2027-01-09"]);
});

test("several runs at the same moment, and again after a restart, pay once", async () => {
  const b = bank({ ...SATURDAYS });
  const now = new Date("2026-12-12T00:05:00Z");
  b.at(now);
  const first = await Promise.all([1, 2, 3].map(() => processAllowance(b.client, now)));
  expect(first.map((r) => ("deposited" in r ? r.deposited : -1)).sort()).toEqual([0, 0, 1]);
  expect(await processAllowance(b.client, now)).toEqual({ deposited: 0, failed: 0 });
  expect(b.paidFor).toEqual(["2026-12-12"]);
});

test("monthly on the 1st: twelve payments a year, and a missed 1st is paid on the 3rd", async () => {
  const b = bank({ ...SATURDAYS, allowance_month_day: 1, allowance_since: "2026-12-06", last_allowance_at: null, last_allowance_due: null });
  await hourly(b, "2026-12-06T00:00:00Z", "2027-12-31T23:00:00Z", (at) => at >= "2027-03-01" && at < "2027-03-03");
  expect(b.paidFor).toEqual(Array.from({ length: 12 }, (_, i) => `2027-${String(i + 1).padStart(2, "0")}-01`));
  expect(b.paid[2]).toBe("2027-03-03");
  expect(b.notes[0]).toBe("Monthly allowance");
});
