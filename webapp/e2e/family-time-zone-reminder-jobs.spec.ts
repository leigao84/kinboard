import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { birthdayReminderDue, nextBirthdayOn } from "../src/lib/birthday";
import { familyHourPassed } from "../src/lib/family-time";

/**
 * When a family's reminder hour has come, and which birthdays are due then.
 * What the jobs do with it, from the queue to the device, is in
 * reminder-delivery.spec.ts.
 */

test.describe("familyHourPassed", () => {
  const ZONES = ["Europe/Berlin", "Asia/Tokyo", "America/Los_Angeles", "Pacific/Auckland", "UTC", "Asia/Kathmandu", "Asia/Kolkata", "Pacific/Chatham"];

  // A plain week, and the ones the clocks change in: Europe, the US, New Zealand and Chatham.
  const WEEKS = ["2026-01-14", "2026-03-05", "2026-03-26", "2026-04-02", "2026-09-24", "2026-10-22", "2026-10-29"];

  test("asked every quarter of an hour, it names each day once, at the hour", () => {
    const wrong: string[] = [];
    for (const zone of ZONES) {
      const clock = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
      for (const hour of [7, 8, 18]) {
        for (const week of WEEKS) {
          const days: string[] = [];
          // A little after the quarter, as a timer fires.
          const start = Date.parse(`${week}T00:00:00.004Z`);
          for (let i = 1; i <= 6 * 96; i++) {
            const now = new Date(start + i * 900_000);
            const day = familyHourPassed(now, new Date(now.getTime() - 900_000), zone, hour);
            if (!day) continue;
            days.push(day);
            if (clock.format(now) !== `${String(hour).padStart(2, "0")}:00`) wrong.push(`${zone} ${day}: at ${clock.format(now)}`);
          }
          const steps = days.slice(1).map((d, i) => (Date.parse(d) - Date.parse(days[i])) / 86_400_000);
          if (days.length < 5 || steps.some((d) => d !== 1)) wrong.push(`${zone} ${hour}: ${days}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  test("not before the hour, not for one before the last run", () => {
    const at = (now: string, since: string) => familyHourPassed(new Date(now), new Date(since), "Europe/Berlin", 7);
    expect(at("2026-12-05T05:59:59Z", "2026-12-05T05:45:00Z")).toBeNull();
    expect(at("2026-12-05T06:00:00Z", "2026-12-05T05:45:00Z")).toBe("2026-12-05");
    expect(at("2026-12-05T06:15:00Z", "2026-12-05T06:00:00Z")).toBeNull();
    expect(at("2026-12-05T09:00:00Z", "2026-12-05T05:00:00Z")).toBe("2026-12-05");
  });
});

test.describe("birthdayReminderDue", () => {
  const today = { y: 2026, m: 12, d: 5 };
  const due = (day: number, ahead: number | null, onDay = false, told: { day: string; daysUntil: number }[] = []) => {
    const { date, daysUntil } = nextBirthdayOn(12, day, today);
    return birthdayReminderDue({ notify_days_before: ahead, notify_on_day: onDay, date, daysUntil, told });
  };

  test("changed to a shorter lead after the reminder: told again then, not before", () => {
    const told = [{ day: "2026-12-01", daysUntil: 14 }];
    expect(due(15, 14, false, told)).toBe(false);
    expect(due(15, 7, false, told)).toBe(false);
    expect(due(12, 7, false, [{ day: "2026-11-28", daysUntil: 14 }])).toBe(true);
  });
  test("last year's reminder does not count for this year", () => {
    expect(due(12, 7, false, [{ day: "2025-12-05", daysUntil: 7 }])).toBe(true);
  });
  test("a record read a day off still counts", () => {
    for (const day of ["2026-12-04", "2026-12-06"]) expect(due(12, 7, false, [{ day, daysUntil: 7 }])).toBe(false);
  });
  test("the column's default is 7, a negative number is never", () => {
    expect(due(12, null)).toBe(true);
    expect(due(13, null)).toBe(false);
    expect(due(5, -1, true)).toBe(false);
  });
});

test("no reminder job reads the server's zone directly, and an unreadable one is not guessed", () => {
  for (const job of ["birthday-reminders", "meal-prep-reminders", "todo-reminders"]) {
    const source = readFileSync(`src/app/api/cron/${job}/route.ts`, "utf8");
    expect(source, job).not.toMatch(/process\.env\.TZ/);
    expect(source, job).toMatch(/readFamilyTimeZone\(/);
  }
});
