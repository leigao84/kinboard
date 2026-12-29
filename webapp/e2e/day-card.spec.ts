import { expect, test } from "@playwright/test";
import { dayCard, tabAt, type DayItem, type DaySources, type DayTab } from "../src/lib/day-card";
import { toFamilyWall, wallDayKey } from "../src/lib/family-wall-time";

/**
 * What the day card on Home shows at each time of day (lib/day-card.ts). The
 * family is in Berlin, on Monday 11 January 2027 unless a test says otherwise.
 */

const ZONE = "Europe/Berlin";
const MON = "2027-01-11";
const TUE = "2027-01-12";
const at = (day: string, time: string) => Date.parse(`${day}T${time}:00+01:00`);

const mia = { id: "mia", name: "Mia", is_child: true };
const ben = { id: "ben", name: "Ben", is_child: true };
const papa = { id: "papa", name: "Papa", is_child: false };
const week = (person_id: string, start: string, subject = "Deutsch") =>
  [0, 1, 2, 3, 4, 5, 6].map((day_of_week) => ({ person_id, day_of_week, time_slots: [{ start: "11:00", subject: "Mathe" }, { start, subject }] }));
const event = (id: string, day: string, from: string, to: string, more: object = {}) => ({
  id, title: id, start_at: new Date(at(day, from)).toISOString(), end_at: new Date(at(day, to)).toISOString(), ...more,
});
const wholeDay = (id: string, first: string, last = first) => ({
  id, title: id, all_day: true, starts_on: first, ends_on: last, start_at: `${first}T00:00:00Z`, end_at: `${last}T23:00:00Z`,
});

function source(day: string, time: string, more: Partial<DaySources> = {}): DaySources {
  const now = at(day, time);
  return {
    now, wall: toFamilyWall(now, ZONE), zone: ZONE,
    people: [papa, mia, ben], schedules: [], breaks: [], packItems: [], events: [], waste: [], dinner: null, openTodos: 0, forecast: null,
    ...more,
  };
}
const says = (item: DayItem): string => {
  switch (item.kind) {
    case "school": return `school ${item.time} ${item.children.map((c) => c.name).join("+")}`;
    case "event": return `${item.allDay ? "whole day " : ""}${item.title}${item.tomorrow ? " tomorrow" : ""}`;
    case "waste": return `waste ${item.when} ${item.bins.map((b) => b.title).join("+")}`;
    case "todos": return `todos ${item.count}`;
    case "temperatures": return `${item.min}..${item.max} ${item.sky}`;
    case "rain": return `rain ${item.at ? item.at.getHours() : "now"}`;
    default: return item.kind;
  }
};
const show = (src: DaySources, tab: DayTab | null = null) => {
  const card = dayCard(src, tab);
  return { tab: card.tab, title: card.title, quiet: card.quiet, big: card.big.map(says), lines: card.lines.map(says) };
};

test("the parts of the day change at 4, 11, 17 and 21 o'clock, and after midnight it is still the evening's", () => {
  const day = (time: string) => {
    const { tab, title, quiet } = show(source(MON, time, { schedules: week("mia", "08:00") }));
    return `${tab} ${title}${quiet ? " quiet" : ""}`;
  };
  expect(day("03:59")).toBe("evening beforeSchool quiet");
  expect(day("04:00")).toBe("morning beforeSchool");
  expect(day("10:59")).toBe("morning thisMorning");
  expect(day("11:00")).toBe("afternoon today");
  expect(day("16:59")).toBe("afternoon today");
  expect(day("17:00")).toBe("evening evening");
  expect(day("20:59")).toBe("evening evening");
  expect(day("21:00")).toBe("evening tomorrowMorning quiet");
  expect(day("00:00")).toBe("evening beforeSchool quiet");
  expect(tabAt(new Date(2027, 0, 11, 1, 0))).toBe("evening");
});

test("the morning after midnight is this day's, before it the next day's", () => {
  const events = [event("monday", MON, "09:00", "10:00"), event("tuesday", TUE, "09:00", "10:00")];
  expect(show(source(MON, "00:30", { events })).big).toEqual(["monday"]);
  expect(show(source(MON, "23:30", { events })).big).toEqual(["tuesday tomorrow"]);
});

test.describe("school", () => {
  test("two children who start together are one item, with what each has to pack", () => {
    const packItems = [{ subject: "Sport", items: ["Turnschuhe"] }];
    const card = dayCard(source(MON, "07:00", { schedules: [...week("mia", "08:00", "Sport"), ...week("ben", "08:00")], packItems }));
    expect(card.big.map(says)).toEqual(["school 08:00 Mia+Ben"]);
    expect(card.big[0]).toMatchObject({ pack: [{ name: "Mia", items: ["Turnschuhe"] }] });
  });
  test("two who start apart are two, and an early appointment goes on a line", () => {
    const { big, lines } = show(source(MON, "07:00", { schedules: [...week("mia", "08:50"), ...week("ben", "08:00")], events: [event("Zahnarzt", MON, "08:30", "09:00")] }));
    expect(big).toEqual(["school 08:00 Ben", "school 08:50 Mia"]);
    expect(lines).toEqual(["Zahnarzt"]);
  });
  test("in the evening tomorrow's school is one item that names the later start", () => {
    const card = dayCard(source(MON, "18:00", { schedules: [...week("mia", "08:50"), ...week("ben", "08:00")] }));
    expect(card.big).toHaveLength(1);
    expect(card.big[0]).toMatchObject({ kind: "school", time: "08:00", tomorrow: true, later: [{ child: { name: "Mia" }, time: "08:50" }] });
  });
  test("a lesson that has begun is no longer something to get ready for", () => {
    const schedules = [...week("mia", "08:50"), ...week("ben", "08:00")];
    expect(show(source(MON, "08:00", { schedules })).big).toEqual(["school 08:50 Mia"]);
    expect(show(source(MON, "08:50", { schedules }))).toMatchObject({ big: [], title: "thisMorning" });
  });
  test("none at the weekend, on a holiday, or without children", () => {
    const schedules = week("mia", "08:00");
    expect(show(source("2027-01-09", "07:00", { schedules }))).toMatchObject({ title: "thisMorning", big: [] });
    // Friday evening: Saturday has none either.
    expect(show(source("2027-01-08", "18:00", { schedules })).big).toEqual([]);
    const breaks = [{ name: "Ferien", startsOn: MON, endsOn: MON, source: "manual" as const }];
    expect(show(source(MON, "07:00", { schedules, breaks })).big).toEqual([]);
    expect(show(source(MON, "18:00", { schedules, breaks })).big).toEqual(["school 08:00 Mia"]);
    expect(show(source(MON, "07:00", { schedules, people: [papa] })).big).toEqual([]);
    expect(show(source(MON, "07:00", { schedules: [{ person_id: "mia", day_of_week: 1, time_slots: [] }] })).big).toEqual([]);
  });
});

test.describe("appointments", () => {
  test("one that is over is gone, one under way stays", () => {
    const events = [event("over", MON, "13:00", "14:00"), event("running", MON, "13:30", "15:00"), event("next", MON, "15:20", "16:00")];
    const card = dayCard(source(MON, "14:00", { events }));
    expect(card.big.map(says)).toEqual(["running", "next"]);
    expect(card.big.map((e) => e.kind === "event" && e.minutesAway)).toEqual([null, 80]);
  });
  test("a whole day covers every day of it; bins and holidays are not appointments", () => {
    const events = [
      wholeDay("Oma da", "2027-01-10", MON), wholeDay("vorbei", "2027-01-10"),
      { ...wholeDay("Restmüll", MON), calendar: { is_waste_collection: true } }, { ...wholeDay("Neujahr", MON), calendar: { is_holidays: true } },
    ];
    expect(show(source(MON, "14:00", { events }))).toMatchObject({ big: ["whole day Oma da"], lines: [] });
  });
  test("a trip of several days counts as a whole day in the middle of it", () => {
    const trip = { id: "Trip", title: "Trip", start_at: new Date(at("2027-01-10", "16:00")).toISOString(), end_at: new Date(at(TUE, "15:00")).toISOString() };
    expect(show(source(MON, "14:00", { events: [trip] })).big).toEqual(["whole day Trip"]);
    // Last night's party is not today's.
    const party = { id: "Party", title: "Party", start_at: new Date(at("2027-01-10", "20:00")).toISOString(), end_at: new Date(at(MON, "05:00")).toISOString() };
    expect(show(source(MON, "04:30", { events: [party] }))).toMatchObject({ big: [], lines: [] });
  });
  test("a whole day is large when nothing else is, ahead of tasks, bins and weather", () => {
    const waste = [{ id: "b:rest", title: "Rest", type: "rest" as const, daysUntil: 1 }];
    const forecast = { hourly: [{ at: at(MON, "16:00"), conditionMain: "Rain", precipProbability: 80 }], daily: [] };
    const events = [wholeDay("Hochzeit", MON)];
    expect(show(source("2027-01-09", "09:00", { events: [wholeDay("Oma da", "2027-01-09")] }))).toMatchObject({ title: "wholeDay", big: ["whole day Oma da"], lines: [] });
    expect(show(source(MON, "14:00", { events, waste, forecast, openTodos: 3 }))).toMatchObject({ big: ["whole day Hochzeit"], lines: ["todos 3", "waste tonight Rest", "rain 16"] });
    expect(show(source(MON, "18:00", { events })).big).toEqual(["whole day Hochzeit"]);
    expect(show(source("2027-01-10", "18:00", { events })).big).toEqual(["whole day Hochzeit tomorrow"]);
  });
  test("a whole day has the first line, beside school or dinner and beside an appointment", () => {
    const dinner = { id: "d", title: "Lasagne", minutes: null };
    const waste = [{ id: "b:rest", title: "Rest", type: "rest" as const, daysUntil: 1 }];
    const events = [wholeDay("Hochzeit", MON), wholeDay("Messe", MON)];
    expect(show(source(MON, "18:00", { events, dinner, waste, schedules: week("mia", "08:00"), openTodos: 2 }))).toMatchObject({
      big: ["dinner", "school 08:00 Mia"], lines: ["whole day Hochzeit", "waste tonight Rest", "todos 2", "whole day Messe"],
    });
    expect(show(source(MON, "14:00", { events: [events[0], event("Klavier", MON, "15:00", "16:00")], waste }))).toMatchObject({
      big: ["Klavier"], lines: ["whole day Hochzeit", "waste tonight Rest"],
    });
  });
  test("in the evening a trip that starts tonight, or is under way, is named once and not again as tomorrow's", () => {
    const FRI = "2027-01-08";
    const until = (day: string, from: string) => ({ id: "Trip", title: "Trip", start_at: new Date(at(day, from)).toISOString(), end_at: new Date(at("2027-01-10", "18:00")).toISOString() });
    const events = [event("Chor", FRI, "18:00", "19:00"), until(FRI, "20:00"), event("Brunch", "2027-01-09", "11:00", "13:00")];
    expect(show(source(FRI, "17:30", { events }))).toMatchObject({ big: ["Chor", "Brunch tomorrow"], lines: ["Trip"] });
    expect(show(source(FRI, "19:30", { events: [until("2027-01-07", "20:00")] }))).toMatchObject({ big: ["whole day Trip"], lines: [] });
    // Tapped at noon: what starts before the evening is not tonight's, but tomorrow it is still on.
    expect(show(source(FRI, "12:00", { events: [until(FRI, "15:00")] }), "evening").big).toEqual(["whole day Trip tomorrow"]);
  });
  test("a free morning shows the day's first appointments, and says so in the title", () => {
    const events = [event("Kino", "2027-01-09", "16:00", "18:00")];
    expect(show(source("2027-01-09", "08:00", { events }))).toMatchObject({ title: "wholeDay", big: ["Kino"] });
    expect(show(source("2027-01-08", "21:30", { events }))).toMatchObject({ title: "tomorrow", big: ["Kino tomorrow"] });
  });
  test("tomorrow's stand in the order of their time beside school", () => {
    const { big } = show(source(MON, "20:30", { schedules: week("mia", "08:00"), events: [event("Werkstatt", TUE, "07:45", "08:15")] }));
    expect(big).toEqual(["Werkstatt tomorrow", "school 08:00 Mia"]);
    // At night two different starts share one place, so that the first thing of the day is not left to a line.
    const schedules = [...week("mia", "08:50"), ...week("ben", "08:00")];
    const night = show(source(MON, "22:00", { schedules, events: [event("Werkstatt", TUE, "07:45", "08:15")] }));
    expect(night).toMatchObject({ big: ["Werkstatt tomorrow", "school 08:00 Ben"], lines: [] });
    expect(show(source(MON, "22:00", { schedules })).big).toEqual(["school 08:00 Ben", "school 08:50 Mia"]);
  });
});

test("bins: today's in the morning, tomorrow's to put out from the afternoon on, and tomorrow's at night", () => {
  const waste = [{ id: "a:paper", title: "Papier", type: "paper" as const, daysUntil: 0 }, { id: "b:rest", title: "Rest", type: "rest" as const, daysUntil: 1 }];
  expect(show(source(MON, "07:00", { waste })).lines).toEqual(["waste today Papier"]);
  expect(show(source(MON, "14:00", { waste })).lines).toEqual(["waste tonight Rest"]);
  expect(show(source(MON, "18:00", { waste })).lines).toEqual(["waste tonight Rest"]);
  expect(show(source(MON, "22:00", { waste })).lines).toEqual(["waste tomorrow Rest"]);
  // Read from an ordinary calendar, the entry is the bin and not a second line.
  expect(show(source(MON, "07:00", { waste, events: [wholeDay("a", MON)] })).lines).toEqual(["waste today Papier"]);
});

test("dinner is large in the evening and over at eight", () => {
  const dinner = { id: "d", title: "Lasagne", minutes: 45 };
  expect(show(source(MON, "17:00", { dinner })).big).toEqual(["dinner"]);
  expect(show(source(MON, "19:59", { dinner })).big).toEqual(["dinner"]);
  expect(show(source(MON, "20:00", { dinner })).big).toEqual([]);
  const events = [event("Klavier", MON, "15:00", "16:00"), event("Fußball", MON, "17:00", "18:00")];
  expect(show(source(MON, "14:00", { dinner, events, openTodos: 4 }))).toMatchObject({ big: ["Klavier", "Fußball"], lines: ["todos 4", "dinner"] });
});

test("a tapped tab shows what is still to come of it: today, or tomorrow once it is over", () => {
  const events = [
    event("früh", MON, "09:00", "10:00"), event("mittags", MON, "15:00", "16:00"), event("abends", MON, "19:00", "20:00"),
    event("früh2", TUE, "09:00", "10:00"), event("mittags2", TUE, "15:00", "16:00"),
  ];
  const tapped = (time: string, tab: DayTab) => {
    const c = show(source(MON, time, { events }), tab);
    return [c.title, ...c.big];
  };
  expect(tapped("08:00", "afternoon")).toEqual(["today", "mittags", "abends"]);
  expect(tapped("08:00", "evening")).toEqual(["evening", "abends", "früh2 tomorrow"]);
  expect(tapped("14:00", "morning")).toEqual(["tomorrowMorning", "früh2 tomorrow"]);
  expect(tapped("18:00", "afternoon")).toEqual(["tomorrowAfternoon", "mittags2 tomorrow"]);
  expect(tapped("22:00", "afternoon")).toEqual(["tomorrowAfternoon", "mittags2 tomorrow"]);
  // At night the evening is the card that stands there anyway; another tab is drawn as by day.
  expect(show(source(MON, "22:00"), "evening")).toEqual(show(source(MON, "22:00")));
  expect(show(source(MON, "22:00"), "morning").quiet).toBe(false);
});

test("the weather: rain still to come today, and tomorrow's temperatures", () => {
  const slot = (time: string, conditionMain: string, precipProbability: number) => ({ at: at(MON, time), conditionMain, precipProbability });
  const day = (precipProbability: number, conditionMain = "Clouds") => ({ hourly: [], daily: [{ date: TUE, tempMin: 1.6, tempMax: 6.2, precipProbability, conditionMain }] });
  const rain = (...hourly: ReturnType<typeof slot>[]) => show(source(MON, "07:00", { forecast: { hourly, daily: [] } })).lines;
  expect(rain(slot("10:00", "Rain", 40), slot("13:00", "Rain", 70))).toEqual(["rain 13"]);
  expect(rain(slot("06:00", "Rain", 70))).toEqual(["rain now"]);
  expect(rain(slot("03:00", "Rain", 90), slot("10:00", "Snow", 90))).toEqual([]);
  expect(show(source(MON, "07:00", { forecast: { hourly: [{ ...slot("01:00", "Rain", 90), at: at(TUE, "01:00") }], daily: [] } })).lines).toEqual([]);
  const night = (forecast: DaySources["forecast"]) => show(source(MON, "22:00", { forecast })).lines;
  expect(night(day(10))).toEqual(["2..6 dry"]);
  // Four in ten is neither dry nor rain.
  expect(night(day(40))).toEqual(["2..6 null"]);
  expect(night(day(80, "Rain"))).toEqual(["2..6 rain"]);
  expect(night(day(80, "Snow"))).toEqual(["2..6 snow"]);
});

test("the family's clock decides, not the device's", () => {
  // 07:00 in Auckland, whatever zone this runs in.
  const now = Date.parse("2027-01-10T18:00:00Z");
  const zone = "Pacific/Auckland";
  const wall = toFamilyWall(now, zone);
  expect(wallDayKey(wall)).toBe(MON);
  const events = [{ id: "Zahnarzt", title: "Zahnarzt", start_at: "2027-01-10T19:30:00Z", end_at: "2027-01-10T20:00:00Z" }];
  const card = dayCard({ ...source(MON, "07:00"), now, wall, zone, schedules: week("mia", "08:00"), events });
  expect(card.tab).toBe("morning");
  expect(card.big.map(says)).toEqual(["school 08:00 Mia", "Zahnarzt"]);
  expect(card.big[1]).toMatchObject({ minutesAway: 90 });
  expect((card.big[1] as { start: Date }).start.getHours()).toBe(8);
});
