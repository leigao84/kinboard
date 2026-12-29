/**
 * A lesson as the screens read it. Apart from lib/timetable.ts, because Home
 * reads a day's lessons and loads nothing of the week grid's rules.
 */

/** One lesson as `schedules.time_slots` stores it. */
export interface Lesson {
  period: number;
  start: string;
  end: string;
  subject: string;
  room?: string | null;
}

/** A day's lessons, the malformed ones dropped, in clock order. */
export function parseLessons(raw: unknown): Lesson[] {
  if (!Array.isArray(raw)) return [];
  const out: Lesson[] = [];
  for (const s of raw) {
    if (!s || typeof s !== "object") continue;
    const { period, start, end, subject, room } = s as Record<string, unknown>;
    if (typeof period !== "number" || typeof subject !== "string" || !subject.trim()) continue;
    if (typeof start !== "string" || typeof end !== "string") continue;
    out.push({
      period,
      start,
      end,
      subject,
      ...(typeof room === "string" && room.trim() ? { room: room.trim() } : {}),
    });
  }
  return out.sort((a, b) => a.start.localeCompare(b.start) || a.period - b.period);
}
