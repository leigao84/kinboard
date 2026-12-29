import { expect, test } from "@playwright/test";
import { act, createElement } from "react";
import en from "../messages/en.json";
import type { DaySource, DayCardState } from "../src/hooks/use-day-card";
import type { DayCard, DayItem } from "../src/lib/day-card";
import { domRender, type DomRender } from "./helpers/dom-render";

/** The day card drawn (components/day-card.tsx): what it says while loading, after a failure and on an empty day, and where its items lead. */

let dom: DomRender;
test.beforeEach(async () => {
  dom = await domRender();
});
test.afterEach(async () => {
  await dom.render(null);
  dom.close();
});

const dentist: DayItem = { kind: "event", key: "e", id: "e 1", title: "Dentist", start: new Date(2027, 0, 12, 8, 30), allDay: false, person: null, minutesAway: null, tomorrow: true };
const base: DayCard = { tab: "morning", title: "thisMorning", quiet: false, big: [], lines: [] };

async function draw(card: DayCard | null, failed: DaySource[] = [], lines = 3) {
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query") as typeof import("@tanstack/react-query");
  const { NextIntlClientProvider } = require("next-intl") as typeof import("next-intl");
  const { DayCardBody, DayCardTabs } = require("../src/components/day-card") as typeof import("../src/components/day-card");
  const picked: string[] = [];
  const state: DayCardState = { card, now: "morning", failed, pick: (tab) => picked.push(tab), touch() {} };
  await dom.render(
    createElement(NextIntlClientProvider, { locale: "en", messages: en, timeZone: "UTC" } as never,
      createElement(QueryClientProvider, { client: new QueryClient() },
        createElement(DayCardTabs, { state }),
        createElement(DayCardBody, { state, narrow: false, detail: { sub: true, lines } }))),
  );
  return { text: dom.document.querySelector("[data-testid=day-card-body]")!.textContent ?? "", picked };
}
const links = () => [...dom.document.querySelectorAll("a")].map((a) => a.getAttribute("href"));

test("while loading it claims nothing", async () => {
  expect((await draw(null)).text).toBe("");
  expect(dom.document.querySelector("[aria-busy=true]")).not.toBeNull();
});

test("an empty day is one friendly line, for today and for tomorrow", async () => {
  expect((await draw(base)).text).toBe(en.dayCard.empty);
  expect((await draw({ ...base, title: "tomorrowMorning" })).text).toBe(en.dayCard.emptyTomorrow);
});

test("a day with only a whole-day appointment names it and never says there are none", async () => {
  const wedding: DayItem = { ...(dentist as Extract<DayItem, { kind: "event" }>), title: "Wedding", allDay: true, tomorrow: false };
  const { text } = await draw({ ...base, tab: "evening", title: "evening", big: [wedding as never], lines: [{ kind: "todos", key: "t", count: 2 }] });
  expect(text).toContain("Weddingall day");
  expect(text).not.toContain(en.dayCard.noAppointments);
  expect(text).not.toContain(en.dayCard.empty);
  expect((await draw({ ...base, tab: "evening", title: "evening", big: [{ ...wedding, tomorrow: true } as never] })).text).toBe("Weddingtomorrow");
});

test("a source that failed is named, and never reads as an empty day", async () => {
  expect((await draw(base, ["events", "todos"])).text).toBe("Not loaded: events, tasks");
  const todos: DayItem = { kind: "todos", key: "t", count: 1 };
  // Without the appointments there is no saying that there are none.
  const { text } = await draw({ ...base, lines: [todos] }, ["events"]);
  expect(text).toContain("Not loaded: events");
  expect(text).toContain("1 task is still open");
  expect(text).not.toContain(en.dayCard.noAppointments);
  // Beside an appointment it takes the first line, and the lines stay three.
  await draw({ ...base, big: [dentist as never], lines: [todos, { ...todos, key: "a" }, { ...todos, key: "b" }] }, ["meals"]);
  expect([...dom.document.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["Not loaded: meal plan", "1 task is still open", "1 task is still open"]);
});

test("the weather alone takes no line from the day", async () => {
  const todos = (key: string): DayItem => ({ kind: "todos", key, count: 2 });
  expect((await draw({ ...base, lines: ["a", "b", "c"].map(todos) }, ["weather"])).text).not.toContain("Not loaded");
  expect((await draw({ ...base, lines: [todos("a")] }, ["weather"])).text).toContain("Not loaded: weather");
});

test("everything that leads somewhere is a link", async () => {
  const school: DayItem = { kind: "school", key: "s", time: "08:00", children: [], pack: [], later: [], tomorrow: true };
  await draw({
    ...base, title: "evening", tab: "evening",
    big: [{ kind: "dinner", key: "d", id: "m1", title: "Lasagne", minutes: 45 }, school as never],
    lines: [dentist, { kind: "todos", key: "t", count: 3 }, { kind: "rain", key: "r", at: null }],
  });
  expect(links()).toEqual(["/meals?meal=m1", "/schedule", "/calendar?event=e%201", "/todos"]);
  // On the card with both days, tomorrow's say so.
  expect(dom.document.body.textContent).toContain("Tomorrow 08:30 Dentist");
  expect(dom.document.body.textContent).toContain("School tomorrow");
});

test("a tab reports what was tapped", async () => {
  const { picked } = await draw(base);
  const evening = [...dom.document.querySelectorAll("button")].find((b) => b.textContent === en.dayCard.tabs.evening)!;
  await act(async () => evening.click());
  expect(picked).toEqual(["evening"]);
});
