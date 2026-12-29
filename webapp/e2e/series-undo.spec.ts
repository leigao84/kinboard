import { expect, test } from "@playwright/test";
import { dayFromKey, dayKey, parseRepeatRule, wallParts } from "../src/lib/event-repeat";
import { occurrenceRows, planUpdate, targetDay, type SeriesRow, type SeriesWrite } from "../src/lib/event-series";
import { readFrom, takeBack, type SeriesOccurrence } from "../src/lib/series-undo";

/**
 * Taking "All events" back (lib/series-undo.ts). The writes are the server's
 * own plan (planUpdate); what the database does with it, event_series_write()
 * in 082_event_series.sql, is repeated here, so many series can be tried. The
 * same on a real database is in calendar-drag-ui.spec.ts.
 */
const ZONE = "Europe/Berlin";
const NOW = new Date("2027-03-16T09:00:00Z"); // a Tuesday; the clocks change on the 28th
const TODAY = wallParts(NOW, ZONE).day;

interface State {
  series: SeriesRow;
  rows: SeriesOccurrence[];
}
let ids = 0;
const day = (r: SeriesOccurrence) => dayFromKey(r.series_day)!;
const byDay = (rows: SeriesOccurrence[]) => [...rows].sort((a, b) => day(a) - day(b));

/** event_series_write(), for times and days. */
function write({ series, rows }: State, w: SeriesWrite): State {
  const cut = dayFromKey(w.cutDay!)!;
  const shift = w.shift ?? 0;
  let left = rows.filter((r) => day(r) < cut || r.series_exception).map((r) => ({ ...r }));
  for (const r of byDay(left).sort((a, b) => (shift > 0 ? day(b) - day(a) : day(a) - day(b)))) {
    if (day(r) >= cut && !left.some((o) => o !== r && day(o) === day(r) + shift)) r.series_day = dayKey(day(r) + shift);
  }
  let skipped = series.skipped_days.map((d) => (dayFromKey(d)! >= cut ? dayKey(dayFromKey(d)! + shift) : d));
  if (w.untilDay) {
    left = left.filter((r) => r.series_day <= w.untilDay!);
    skipped = skipped.filter((d) => d <= w.untilDay!);
  }
  for (const r of w.rows ?? []) {
    if (!skipped.includes(r.series_day) && !left.some((o) => o.series_day === r.series_day)) left.push({ ...r, id: `o${ids++}`, series_exception: false });
  }
  return { series: { ...series, ...w.template, skipped_days: skipped, revision: series.revision + 1 } as SeriesRow, rows: byDay(left) };
}

/** 15:30 to 16:30 in Berlin, since `start` days from today. */
function make(rule: string, start: number): State {
  const at = (time: string) => `${dayKey(TODAY + start)}T${time}:00.000Z`;
  const series: SeriesRow = {
    id: "s", family_id: "f", calendar_id: "c", rule, time_zone: ZONE, first_start_at: at("14:30"), first_end_at: at("15:30"), all_day: false,
    title: "Piano", description: null, location: null, person_id: null, generated_through: "", skipped_days: [], extend_on: null, revision: 1,
  };
  const { rows } = occurrenceRows(series, TODAY + start, targetDay(series, parseRepeatRule(rule)!, NOW), TODAY);
  return { series, rows: rows.map((r) => ({ ...r, id: `o${ids++}`, series_exception: false })) };
}
const skip = (s: State, ...days: number[]): State => ({
  series: { ...s.series, skipped_days: [...s.series.skipped_days, ...days.map((d) => dayKey(TODAY + d))] },
  rows: s.rows.filter((r) => !days.includes(day(r) - TODAY)),
});
const own = (s: State, ...days: number[]): State => ({ ...s, rows: s.rows.map((r) => (days.includes(day(r) - TODAY) ? { ...r, series_exception: true } : r)) });

function change(s: State, id: string, start: Date, end: Date, rule?: string): State {
  const { title, description, location } = s.series;
  const on = s.rows.find((r) => r.id === id)!;
  const fields = { title, description, location, personId: null };
  return write(s, planUpdate(s.series, { ...on, all_day: false }, { fields, timing: { start, end, allDay: false }, rule: rule ? parseRepeatRule(rule)! : undefined }, NOW));
}
const later = (iso: string, days: number, minutes: number) => new Date(Date.parse(iso) + days * 86_400_000 + minutes * 60_000);

/** Moves all from the occurrence on `on`, then takes it back; null when no undo is offered. */
function thereAndBack(before: State, on: number, shift: number, minutes: number): State | null {
  const row = before.rows.find((r) => day(r) === TODAY + on)!;
  const moved = change(before, row.id, later(row.start_at, shift, minutes), later(row.end_at, shift, minutes));
  const from = readFrom(row.series_day, shift, dayKey(TODAY));
  const days = (s: State) => ({ skipped: s.series.skipped_days, rows: s.rows.filter((r) => r.series_day >= from) });
  const back = takeBack({ series: before.series, before: days(before), after: days(moved), shift, from, today: dayKey(TODAY) });
  return back && change(moved, back.occurrence_id, new Date(back.start_at), new Date(back.end_at), back.rule);
}
const told = ({ series, rows }: State) => ({
  rule: series.rule,
  first: [series.first_start_at, series.first_end_at],
  skipped: [...new Set(series.skipped_days)].sort(),
  rows: rows.map((r) => [r.series_day, Date.parse(r.start_at), Date.parse(r.end_at), r.series_exception ? r.id : ""].join(" ")),
});

const daily = () => make("FREQ=DAILY", -21);
const weekly = () => make("FREQ=WEEKLY;BYDAY=TU,TH", -42);
const cases: [string, State, number, number][] = [
  ["a daily one with yesterday deleted, two days back", skip(daily(), -1), 5, -2],
  ["a daily one with today deleted, two days back", skip(daily(), 0), 5, -2],
  ["a weekly one with its next day deleted, two days back", skip(weekly(), 2), 7, -2],
  ["a weekly one with an occurrence changed on its own, a day back", own(weekly(), -5, 9), 7, -1],
  ["a daily one with days deleted on both sides, three days on", skip(daily(), -2, 1, 4), 5, 3],
];
for (const [name, before, on, shift] of cases) {
  test(`undo brings back ${name}`, () => {
    const back = thereAndBack(before, on, shift, -15);
    expect(back, "an undo is offered").not.toBeNull();
    expect(told(back!)).toEqual(told(before));
  });
}

test("older occurrences that kept another time are not written again", () => {
  const s = skip(daily(), -1);
  const before = { ...s, rows: s.rows.map((r) => (day(r) < TODAY ? { ...r, start_at: later(r.start_at, 0, -60).toISOString() } : r)) };
  expect(told(thereAndBack(before, 5, -2, 0)!)).toEqual(told(before));
});

test("no undo where the deleted days of both sides fell together", () => {
  expect(thereAndBack(skip(daily(), -1, 1), 5, -2, 0)).toBeNull();
});

test("whatever was deleted or changed: undo is exact or not offered", () => {
  // A fixed sequence, so a failure can be run again.
  let seed = 7;
  const random = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * n);
  };
  const rules = ["FREQ=DAILY", "FREQ=WEEKLY", "FREQ=WEEKLY;BYDAY=MO,TU,FR", "FREQ=DAILY;INTERVAL=2", "FREQ=WEEKLY;UNTIL=20270420", "FREQ=MONTHLY"];
  let offered = 0;
  const RUNS = 60;
  for (let i = 0; i < RUNS; i++) {
    const rule = rules[random(rules.length)];
    let before = make(rule, -random(40));
    for (let n = random(4); n > 0; n--) {
      const at = random(20) - 8;
      if (!before.rows.some((r) => day(r) === TODAY + at)) continue;
      before = random(2) ? skip(before, at) : own(before, at);
    }
    const near = before.rows.filter((r) => day(r) >= TODAY - 10).slice(0, 12);
    const on = day(near[random(near.length)]) - TODAY;
    const shift = random(15) - 7;
    const minutes = (random(9) - 4) * 15 || 15;
    const back = thereAndBack(before, on, shift, minutes);
    if (!back) continue;
    offered++;
    expect(told(back), `${rule}, run ${i}: from ${on} by ${shift} days, ${minutes} minutes`).toEqual(told(before));
  }
  expect(offered, "an undo is the rule").toBeGreaterThan(RUNS * 0.8);
});
