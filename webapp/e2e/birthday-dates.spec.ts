import { test, expect } from "@playwright/test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import {
  birthdayInYear,
  getDaysUntilBirthday,
  getNextBirthday,
  getUpcomingAge,
  NO_REMINDER,
  nextBirthdayOn,
  parseBirthdayDate,
} from "../src/lib/birthday";
import {
  birthdayEntries,
  birthdayEventId,
  birthdayKeyOfEvent,
  birthdayOccurrences,
  birthdaySections,
  checkBirthdayForm,
  laterByMonth,
  memberGiftRow,
  turnsKey,
  whenOf,
} from "../src/lib/birthday-list";
import { describeBirthday } from "../src/lib/integration-birthdays";
import { daysUntilNextBirthday } from "../src/app/api/integration/v1/family/summary/route";
import { birthdaySignal } from "../src/lib/attention/signals";
import type { Birthday, Person } from "../src/types/database";

/**
 * The birthdays page's date rules, and the one rule for 29 February that the
 * page, the reminder job and the Integration API share. "Today" is Wednesday
 * 9 December 2026.
 */

const TODAY = new Date(2026, 11, 9);
const src = (file: string) => readFileSync(join(__dirname, "..", "src", file), "utf8");

let n = 0;
function row(name: string, date: string, extra: Partial<Birthday> = {}): Birthday {
  n += 1;
  return {
    id: `b-${n}`, family_id: "f", name, date, person_id: null, notify_days_before: 7, image_url: null,
    year_known: !date.startsWith("2400"), created_at: "", updated_at: "", deleted_at: null, ...extra,
  } as unknown as Birthday;
}
function person(id: string, name: string, birth_date: string | null): Person {
  return { id, family_id: "f", name, color: "#16a34a", birth_date, is_child: false, avatar_url: null } as unknown as Person;
}

test.describe("29 February: one rule", () => {
  test("falls on 1 March in a year without one, and on the day in a leap year", () => {
    expect(birthdayInYear(2027, 2, 29)).toEqual({ y: 2027, m: 3, d: 1 });
    expect(birthdayInYear(2028, 2, 29)).toEqual({ y: 2028, m: 2, d: 29 });
    expect(birthdayInYear(2100, 2, 29)).toEqual({ y: 2100, m: 3, d: 1 });
    expect(birthdayInYear(2027, 3, 1)).toEqual({ y: 2027, m: 3, d: 1 });
  });

  test("the page, the Integration API's list and its family summary agree on the day", () => {
    // Leonie, born 29 Feb 2008: 1 March 2027, 82 days from 9 December 2026.
    expect(nextBirthdayOn(2, 29, { y: 2026, m: 12, d: 9 })).toEqual({ date: { y: 2027, m: 3, d: 1 }, daysUntil: 82 });
    expect(getDaysUntilBirthday(parseBirthdayDate("2008-02-29"), TODAY)).toBe(82);
    expect(getNextBirthday(parseBirthdayDate("2008-02-29"), TODAY)).toEqual(new Date(2027, 2, 1));
    expect(getUpcomingAge(parseBirthdayDate("2008-02-29"), TODAY)).toBe(19);
    const api = describeBirthday({ id: "x", name: "Leonie", date: "2008-02-29", year_known: true, person_id: null, notify_days_before: 7 }, "2026-12-09");
    expect(api).toMatchObject({ next_date: "2027-03-01", days_until: 82, turns: 19 });
    // The summary counted to 28 February: one day earlier than everything else.
    expect(daysUntilNextBirthday("2008-02-29", TODAY)).toBe(82);
    expect(daysUntilNextBirthday("2008-02-29", new Date(2027, 1, 28))).toBe(1);
  });

  test("the attention engine agrees too: from 2 March 2027 the next one is 29 February 2028, not 1 March", () => {
    // 2028 has a 29 February. The engine's own setFullYear rule overflowed
    // into March in 2027 and kept the overflow when it moved on a year.
    expect(nextBirthdayOn(2, 29, { y: 2027, m: 3, d: 2 })).toEqual({ date: { y: 2028, m: 2, d: 29 }, daysUntil: 364 });
    const signal = birthdaySignal({ id: "x", name: "Leonie", date: "2008-02-29" }, "2027-03-02");
    expect(signal.daysUntil).toBe(364);
    expect([signal.date.getFullYear(), signal.date.getMonth() + 1, signal.date.getDate()]).toEqual([2028, 2, 29]);
    // And on the day before, 1 March 2027 is today.
    expect(birthdaySignal({ id: "x", name: "Leonie", date: "2008-02-29" }, "2027-03-01").daysUntil).toBe(0);
    expect(describeBirthday({ id: "x", name: "Leonie", date: "2008-02-29", year_known: true, person_id: null, notify_days_before: 7 }, "2027-03-02"))
      .toMatchObject({ next_date: "2028-02-29", days_until: 364 });
  });

  test("no file that reads a birthday decides 29 February or the next year itself", () => {
    // Every file under src/ that reads a birthday or a birth date. A rule of
    // its own is a leap-year test, a month-overflow trick or a year bump on a
    // Date; lib/birthday.ts is the one place for them.
    const root = join(__dirname, "..", "src");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.tsx?$/.test(name)) files.push(path);
      }
    };
    walk(root);
    const readers = files.filter((f) => /from\("birthdays"\)|birth_date|parseBirthdayDate|nextBirthdayOn|getNextBirthday/.test(readFileSync(f, "utf8")));
    const RULE = /% 400|setDate\(0\)|setFullYear\(|function isLeap|const isLeap|=> \(?\w+ % 4 === 0/;
    // Allowed, and why. Each must still match, so the list cannot rot.
    const ALLOWED: Record<string, string> = {
      "lib/birthday.ts": "the one rule",
      "lib/birthday-import.ts": "checks that a typed date exists (no 30 February), not when it is celebrated",
    };
    const offenders = readers
      .map((f) => relative(root, f))
      .filter((f) => RULE.test(src(f)) && !(f in ALLOWED));
    expect(offenders).toEqual([]);
    for (const f of Object.keys(ALLOWED)) expect(RULE.test(src(f)), `${f} no longer needs its allowance`).toBe(true);
    // The callers named in the brief and the review are among the readers, and use the rule.
    for (const file of [
      "app/api/cron/birthday-reminders/route.ts",
      "lib/integration-birthdays.ts",
      "app/api/integration/v1/family/summary/route.ts",
      "lib/attention/signals.ts",
    ]) {
      expect(readers.map((f) => relative(root, f)), file).toContain(file);
      expect(src(file), file).toMatch(/from "@\/lib\/birthday"/);
      expect(src(file), file).toContain("nextBirthdayOn(");
    }
  });
});

test.describe("the list", () => {
  const birthdays = [
    row("Cousin Karl", "1990-12-05"),
    row("Patentante Ulrike", "1975-01-12"),
    row("Lena-Sophie", "2016-12-09", { person_id: "p-lena" }),
    row("Opa Heinrich", "1950-12-10"),
    row("Thomas", "1982-12-24"),
    row("Leonie", "2008-02-29"),
    row("Frau Özdemir", "2400-06-18"),
  ];
  const people = [
    person("p-lena", "Lena-Sophie", "2016-12-09"),
    person("p-kat", "Katharina", "1984-05-02"),
    person("p-oma", "Oma Gertrud", null),
  ];

  test("comes in date order across New Year: last week's birthday is last, not first", () => {
    const names = birthdayEntries(birthdays, people, TODAY).map((e) => e.name);
    expect(names).toEqual([
      "Lena-Sophie", "Opa Heinrich", "Thomas", "Patentante Ulrike", "Leonie", "Katharina", "Frau Özdemir", "Cousin Karl",
    ]);
  });

  test("puts every birthday in exactly one section", () => {
    const sections = birthdaySections(birthdayEntries(birthdays, people, TODAY));
    expect(sections.map((s) => [s.id, s.entries.map((e) => e.name)])).toEqual([
      ["soon", ["Lena-Sophie", "Opa Heinrich"]],
      ["month", ["Thomas"]],
      ["later", ["Patentante Ulrike", "Leonie", "Katharina", "Frau Özdemir", "Cousin Karl"]],
    ]);
    // Later, by the month it next falls in: next December's comes after January.
    const later = sections.find((s) => s.id === "later")!.entries;
    expect(laterByMonth(later).map((g) => `${g.year}-${g.month}`)).toEqual(["2027-1", "2027-3", "2027-5", "2027-6", "2027-12"]);
  });

  test("says Heute, Morgen and in N Tagen, and wird heute 10 on the day", () => {
    const entries = birthdayEntries(birthdays, people, TODAY);
    const byName = (name: string) => entries.find((e) => e.name === name)!;
    expect(whenOf(byName("Lena-Sophie").daysUntil)).toEqual({ key: "whenToday", count: 0 });
    expect(whenOf(byName("Opa Heinrich").daysUntil)).toEqual({ key: "whenTomorrow", count: 1 });
    expect(whenOf(byName("Thomas").daysUntil)).toEqual({ key: "whenInDays", count: 15 });
    expect(byName("Lena-Sophie").turns).toBe(10);
    expect(turnsKey(byName("Lena-Sophie"))).toBe("turnsToday");
    expect(turnsKey(byName("Opa Heinrich"))).toBe("turns");
    // No year, no age.
    expect(byName("Frau Özdemir").turns).toBeNull();
    expect(turnsKey(byName("Frau Özdemir"))).toBeNull();
    // 29 February shows the day it is celebrated on.
    expect(byName("Leonie").next).toEqual(new Date(2027, 2, 1));
  });

  test("a family member's birth date counts once: the member wins over a manual entry for the same birthday", () => {
    const entries = birthdayEntries(birthdays, people, TODAY);
    const lena = entries.filter((e) => e.name === "Lena-Sophie");
    expect(lena).toHaveLength(1);
    expect(lena[0].source).toBe("member");
    expect(lena[0].key).toBe("person:p-lena");
    // Its gift ideas hang on the manual row, which comes along.
    expect(lena[0].birthday?.name).toBe("Lena-Sophie");
    // A member with no manual entry shows on her own; one without a birth date does not.
    expect(entries.find((e) => e.name === "Katharina")?.source).toBe("member");
    expect(entries.some((e) => e.name === "Oma Gertrud")).toBe(false);
  });

  test("dedupe needs the same date: a manual entry with the same name on another day stays", () => {
    const twoAnnas = birthdayEntries(
      [row("Anna", "1990-04-01"), row("anna ", "1984-05-02")],
      [person("p-anna", "Anna", "1984-05-02")],
      TODAY,
    );
    expect(twoAnnas.map((e) => `${e.source}:${e.next.getMonth() + 1}-${e.next.getDate()}`)).toEqual(["manual:4-1", "member:5-2"]);
    // Same name, same day, a different known year: two people, both stay.
    const twins = birthdayEntries([row("Anna", "1990-05-02")], [person("p-anna", "Anna", "1984-05-02")], TODAY);
    expect(twins).toHaveLength(2);
    // Same name and day without a year on the manual one: the same birthday.
    const yearless = birthdayEntries([row("Anna", "2400-05-02")], [person("p-anna", "Anna", "1984-05-02")], TODAY);
    expect(yearless.map((e) => e.source)).toEqual(["member"]);
  });
});

test.describe("a member's own entry", () => {
  test("the row for a member's first gift idea folds into the member, keeps no year and sends no reminder", () => {
    const lena = person("p-lena", "Lena-Sophie", "2016-12-09");
    const fields = memberGiftRow(lena)!;
    expect(fields).toEqual({ name: "Lena-Sophie", date: "2400-12-09", person_id: "p-lena", notify_days_before: NO_REMINDER });
    const entries = birthdayEntries([row(fields.name, fields.date, fields)], [lena], TODAY);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ source: "member", key: "person:p-lena", yearKnown: true, turns: 10 });
    expect(entries[0].birthday?.notify_days_before).toBe(NO_REMINDER);
    expect(memberGiftRow(person("p-x", "Ohne Datum", null))).toBeNull();
  });

  test("a folded entry's photo is the one shown, and the API reads its \"no reminder\" as null", () => {
    const lena = { ...person("p-lena", "Lena-Sophie", "2016-12-09"), avatar_url: "/avatar.png" } as Person;
    const [entry] = birthdayEntries([row("Lena-Sophie", "2016-12-09", { person_id: "p-lena", image_url: "/own.png" })], [lena], TODAY);
    expect(entry.imageUrl).toBe("/own.png");
    expect(describeBirthday({ id: "x", name: "Lena-Sophie", date: "2400-12-09", year_known: false, person_id: "p-lena", notify_days_before: NO_REMINDER }, "2026-12-09"))
      .toMatchObject({ notify_days_before: null, year_known: false, date: "--12-09" });
    expect(describeBirthday({ id: "x", name: "Opa", date: "1950-12-10", year_known: true, person_id: null, notify_days_before: 3 }, "2026-12-09").notify_days_before).toBe(3);
  });
});

test.describe("the calendar", () => {
  test("shows each birthday on its day in every year of the range, 29 February on 1 March, none before the birth", () => {
    const entries = birthdayEntries(
      [row("Leonie", "2008-02-29"), row("Baby Ida", "2026-04-02"), row("Frau Özdemir", "2400-02-29")],
      [],
      TODAY,
    );
    const days = birthdayOccurrences(entries, new Date(2026, 1, 1), new Date(2028, 2, 31)).map(
      (o) => `${o.entry.name} ${o.date.getFullYear()}-${o.date.getMonth() + 1}-${o.date.getDate()} ${o.turns}`,
    );
    expect(days).toEqual([
      "Frau Özdemir 2026-3-1 null",
      "Leonie 2026-3-1 18",
      // Ida was born on 2 April 2026: that day is no birthday (nor are the
      // years before it), though a birth this year has no age to show.
      "Frau Özdemir 2027-3-1 null",
      "Leonie 2027-3-1 19",
      // Born in the family's current year reads as "no year" (lib/birthday.ts
      // hasBirthYear: old rows stored a blank year that way), so no age yet.
      "Baby Ida 2027-4-2 null",
      "Frau Özdemir 2028-2-29 null",
      "Leonie 2028-2-29 20",
    ]);
  });

  test("a baby born today has its first birthday next year, in the list and the calendar", () => {
    const [ida] = birthdayEntries([row("Baby Ida", "2026-12-09")], [], TODAY);
    expect(ida.next).toEqual(new Date(2027, 11, 9));
    expect(ida.daysUntil).toBe(365);
    expect(birthdayOccurrences([ida], new Date(2025, 0, 1), new Date(2026, 11, 31))).toEqual([]);
    // A member born today, too.
    const [kai] = birthdayEntries([], [person("p-kai", "Kai", "2026-12-09")], TODAY);
    expect(kai.daysUntil).toBe(365);
  });

  test("an event id leads back to the birthday's sheet", () => {
    expect(birthdayKeyOfEvent(birthdayEventId("person:p-1", 2027))).toBe("person:p-1");
    expect(birthdayKeyOfEvent(birthdayEventId("birthday:b-1", 2026))).toBe("birthday:b-1");
    expect(birthdayKeyOfEvent("task:abc:2026-12-09")).toBeNull();
    expect(birthdayKeyOfEvent("3f1c0e2a-0000-4000-8000-000000000000")).toBeNull();
  });
});

test.describe("the form", () => {
  const base = { name: "Oma Helga", day: "15", month: "3", year: "", yearUnknown: false };

  test("a missing day, month or name is said at the field, not swallowed", () => {
    expect(checkBirthdayForm({ ...base, day: "" }, 2026).errors).toEqual({ day: "dayMissing" });
    expect(checkBirthdayForm({ ...base, month: "" }, 2026).errors).toEqual({ month: "monthMissing" });
    expect(checkBirthdayForm({ ...base, name: "  " }, 2026).errors).toEqual({ name: "nameMissing" });
  });

  test("the year must have four digits and may not lie ahead", () => {
    expect(checkBirthdayForm({ ...base, year: "85" }, 2026).errors).toEqual({ year: "yearFormat" });
    expect(checkBirthdayForm({ ...base, year: "2031" }, 2026).errors).toEqual({ year: "yearFuture" });
    expect(checkBirthdayForm({ ...base, year: "1850" }, 2026).errors).toEqual({ year: "yearTooEarly" });
    expect(checkBirthdayForm({ ...base, year: "1985" }, 2026)).toEqual({ errors: {}, date: "1985-03-15" });
    // Born this year is allowed (a baby); no year is stored as 2400.
    expect(checkBirthdayForm({ ...base, year: "2026" }, 2026).date).toBe("2026-03-15");
    expect(checkBirthdayForm(base, 2026).date).toBe("2400-03-15");
    expect(checkBirthdayForm({ ...base, year: "1985", yearUnknown: true }, 2026).date).toBe("2400-03-15");
  });

  test("the day has to exist in that month", () => {
    expect(checkBirthdayForm({ ...base, month: "2", day: "30" }, 2026)).toMatchObject({ errors: { day: "dayInvalid" }, maxDays: 29 });
    expect(checkBirthdayForm({ ...base, month: "2", day: "29", year: "2001" }, 2026)).toMatchObject({ errors: { day: "dayInvalid" }, maxDays: 28 });
    expect(checkBirthdayForm({ ...base, month: "2", day: "29" }, 2026).date).toBe("2400-02-29");
    expect(checkBirthdayForm({ ...base, day: "0" }, 2026).errors).toEqual({ day: "dayInvalid" });
  });
});
