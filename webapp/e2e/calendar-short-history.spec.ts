import { test, expect } from "@playwright/test";
import { shortHistoryCalendars } from "../src/lib/calendar-short-history";

/** ICS and CalDAV calendars go back only so far here; the calendar says so, and since when, where that is less than what is shown. */
const NOW = new Date(2026, 11, 27, 9, 30);
const calendar = (name: string, extra: object = {}) => ({ name, ics_url: null, caldav_url: null, history_from: null, ...extra });
const ALL = [
  calendar("Familie"),
  calendar("Schule", { ics_url: "https://ics.invalid/a.ics", history_from: "2025-12-27" }),
  calendar("Nextcloud", { caldav_url: "https://dav.invalid/a/" }),
];
const names = (from: Date | null) => shortHistoryCalendars(ALL, from, NOW).map((c) => c.name);

test("named once the range shown goes back further than they do", () => {
  expect(names(new Date(2025, 11, 26))).toEqual(["Schule", "Nextcloud"]);
  expect(names(new Date(2025, 11, 27)), "from its first day on").toEqual(["Nextcloud"]);
  expect(names(new Date(2026, 10, 26)), "not read back yet: 30 days").toEqual(["Nextcloud"]);
  expect(names(new Date(2026, 10, 27))).toEqual([]);
  expect(names(new Date(2027, 2, 1))).toEqual([]);
});

test("a search is over any time, and each says since when", () => {
  expect(shortHistoryCalendars(ALL, null, NOW)).toEqual([
    { name: "Schule", from: new Date(2025, 11, 27) },
    { name: "Nextcloud", from: new Date(2026, 10, 27) },
  ]);
});

test("never further back than what is kept, two years", () => {
  const old = [calendar("Schule", { ics_url: "https://ics.invalid/a.ics", history_from: "2020-01-01" })];
  expect(shortHistoryCalendars(old, null, NOW)).toEqual([{ name: "Schule", from: new Date(2024, 11, 26) }]);
});

test("nothing to say with only local and Google calendars", () => {
  expect(shortHistoryCalendars([calendar("Familie")], null, NOW)).toEqual([]);
  expect(shortHistoryCalendars(undefined, null, NOW)).toEqual([]);
});
