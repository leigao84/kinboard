import { test, expect } from "@playwright/test";
import { shortHistoryCalendars } from "../src/lib/calendar-short-history";

/** ICS and CalDAV calendars keep 30 days here; the calendar says so where that is less than what is shown. */
const NOW = new Date(2026, 11, 27, 9, 30);
const calendar = (name: string, extra: object = {}) => ({ name, ics_url: null, caldav_url: null, ...extra });
const ALL = [
  calendar("Familie"),
  calendar("Schule", { ics_url: "https://ics.invalid/a.ics" }),
  calendar("Nextcloud", { caldav_url: "https://dav.invalid/a/" }),
];

test("named once the range shown goes back further than they do", () => {
  expect(shortHistoryCalendars(ALL, new Date(2026, 10, 26), NOW)).toEqual(["Schule", "Nextcloud"]);
  expect(shortHistoryCalendars(ALL, new Date(2026, 10, 27), NOW), "30 days back").toEqual([]);
  expect(shortHistoryCalendars(ALL, new Date(2026, 11, 1), NOW), "this month").toEqual([]);
  expect(shortHistoryCalendars(ALL, new Date(2027, 2, 1), NOW)).toEqual([]);
});

test("a search is over any time", () => {
  expect(shortHistoryCalendars(ALL, null, NOW)).toEqual(["Schule", "Nextcloud"]);
});

test("nothing to say with only local and Google calendars", () => {
  expect(shortHistoryCalendars([calendar("Familie")], null, NOW)).toEqual([]);
  expect(shortHistoryCalendars(undefined, null, NOW)).toEqual([]);
});
