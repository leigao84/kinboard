import { shiftDays } from "@/lib/calendar-drag";
import { dayFromKey, dayKey, parseRepeatRule, repeatDays, wallParts, type WallDay } from "@/lib/event-repeat";
import { fromFamilyWall, toFamilyWall } from "@/lib/family-wall-time";

/**
 * Taking "All events" back. The series has no write that restores it: undo is
 * the same change the other way, made on an occurrence, and it writes again
 * from that occurrence (or from today) on, days deleted or changed on their
 * own included (planUpdate in lib/event-series.ts, event_series_write() in
 * the database). Where the move met days that were there before, the wrong
 * occurrence would take those along, and sometimes none is right. So every
 * one is worked through here first, and only one that leaves the series
 * exactly as it was is used.
 */
export interface SeriesTemplate {
  rule: string;
  time_zone: string;
  first_start_at: string;
  first_end_at: string;
  all_day: boolean;
}

export interface SeriesOccurrence {
  id: string;
  series_day: string;
  start_at: string;
  end_at: string;
  series_exception: boolean;
}

/** A series' deleted days, and its occurrences from readFrom() on, by day. */
export interface SeriesDays {
  skipped: string[];
  rows: SeriesOccurrence[];
}

/** Far enough back that a weekly or monthly series has an occurrence before the ones the move wrote. */
const REACH = 35;

/** The first day to read for a move of the occurrence of `seriesDay` by `shift` days; `today` is the series' own. */
export function readFrom(seriesDay: string, shift: number, today: string): string {
  return dayKey(Math.min(dayFromKey(seriesDay)!, dayFromKey(today)!) - Math.abs(shift) - REACH);
}

const sameSet = (a: Iterable<string | number>, b: Iterable<string | number>) => [...new Set(a)].sort().join() === [...new Set(b)].sort().join();

/** The series' times on `day`. */
function onDay({ time_zone: zone, first_start_at, first_end_at }: SeriesTemplate, day: WallDay) {
  const first = { start: toFamilyWall(first_start_at, zone), end: toFamilyWall(first_end_at, zone) };
  const { start, end } = shiftDays(first, day - wallParts(new Date(first_start_at), zone).day);
  return { start: fromFamilyWall(start, zone).toISOString(), end: fromFamilyWall(end, zone).toISOString() };
}

/** The occurrence to make the way back on, or null when none brings back exactly `before`. */
function wayBackFrom(series: SeriesTemplate, before: SeriesDays, after: SeriesDays, shift: number, from: WallDay, today: WallDay) {
  const rule = parseRepeatRule(series.rule);
  if (!rule) return null;
  const read = ({ skipped, rows }: SeriesDays) => {
    const all = rows.map((row) => ({ row, day: dayFromKey(row.series_day)!, time: `${Date.parse(row.start_at)}-${Date.parse(row.end_at)}` }));
    return { skipped: skipped.map((d) => dayFromKey(d)!), own: all.filter((r) => r.row.series_exception), made: all.filter((r) => !r.row.series_exception) };
  };
  const was = read(before);
  const is = read(after);
  // From today on every occurrence is as the repeat makes it; what is older may be from before a change.
  const wasTimes = was.made.filter((r) => r.day < today).map((r) => r.time);
  // Not occurrences(): the page would load that too, as it shares a file with what the edit form uses.
  const byRule = repeatDays(rule, wallParts(new Date(series.first_start_at), series.time_zone).day, from, today - 1).map((day) => {
    const { start, end } = onDay(series, day);
    return { day, time: `${Date.parse(start)}-${Date.parse(end)}` };
  });

  const exact = (cut: WallDay) => {
    const back = (day: WallDay) => (day >= cut ? day - shift : day);
    const skipped = is.skipped.map(back);
    if (!sameSet(skipped, was.skipped)) return false;
    if (!sameSet(is.own.map((r) => `${r.row.id} ${back(r.day)}`), was.own.map((r) => `${r.row.id} ${r.day}`))) return false;
    const kept = is.made.filter((r) => r.day < cut);
    const taken = new Set([...skipped, ...is.own.map((r) => back(r.day)), ...kept.map((r) => r.day)]);
    const written = byRule.filter((o) => o.day >= cut + Math.min(-shift, 0) && !taken.has(o.day));
    return sameSet([...kept, ...written].map((r) => r.time), wasTimes);
  };
  // The latest that is right: it writes the least again.
  const next = is.made.find((r) => r.day >= today);
  const earlier = is.made.filter((r) => r.day < today && r.day - Math.abs(shift) >= from).reverse();
  return [...(next ? [next] : []), ...earlier].find((r) => exact(Math.min(r.day, today)))?.row ?? null;
}

/** The change that brings back `before` after a move by `shift` days, or null when there is none. */
export function takeBack({ series, before, after, shift, from, today }: {
  series: SeriesTemplate;
  before: SeriesDays;
  after: SeriesDays;
  shift: number;
  from: string;
  today: string;
}) {
  const on = wayBackFrom(series, before, after, shift, dayFromKey(from)!, dayFromKey(today)!);
  if (!on) return null;
  const was = onDay(series, dayFromKey(on.series_day)! - shift);
  return { occurrence_id: on.id, start_at: was.start, end_at: was.end, all_day: series.all_day, rule: series.rule };
}
