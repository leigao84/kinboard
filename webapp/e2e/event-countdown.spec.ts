import { test, expect } from "@playwright/test";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import {
  pickEventCountdown,
  type EventCountdownEvent,
} from "../src/lib/event-countdown";
import { EventCountdownHomeWidget } from "../src/components/layouts/home-widgets/event-countdown";
import { HomeDataProvider, type HomeData } from "../src/components/layouts/home-data-context";
import type { HomeWidgetProps } from "../src/components/layouts/home-widgets/shared";
import en from "../messages/en.json";

/**
 * Home's event countdown (lib/event-countdown.ts): the next all-day or
 * multi-day event on the family's calendar, in whole days on the family's
 * clock. The fixtures are shaped like one real family's December — a
 * school break stored as an all-day block, a trip stored as a flight, a
 * multi-day rental and hotel stays, and the week's timed routine around
 * them — because the rule lives or dies on that shape: a rule that took
 * every event would count down to taekwondo, and a rule that only took
 * all-day events would miss a trip the family stored as bookings.
 */

const PT = "America/Los_Angeles";
const ev = (title: string, start_at: string, end_at: string, extra: Partial<EventCountdownEvent> = {}): EventCountdownEvent => ({
  title,
  start_at,
  end_at,
  ...extra,
});
const allDay = (first: string, last: string): Partial<EventCountdownEvent> => ({ all_day: true, starts_on: first, ends_on: last });

// The family's December, as the board stores it: the break and the
// birthday as all-day blocks with their dates (#733), the trip as timed
// pieces, two of them multi-day.
const taekwondo = ev("Taekwondo", "2026-12-07T18:20:00-08:00", "2026-12-07T19:00:00-08:00");
const greenCard = ev("Renew Mom Green Card", "2026-12-06T08:00:00Z", "2026-12-07T07:59:59.999Z", allDay("2026-12-06", "2026-12-06"));
const winterBreak = ev("Winter Break", "2026-12-21T08:00:00Z", "2027-01-01T07:59:59.999Z", allDay("2026-12-21", "2026-12-31"));
const avis = ev("Avis rental — LAX pickup → ONT drop-off", "2026-12-22T12:30:00-08:00", "2026-12-29T19:00:00-08:00");
const hotel = ev("LA trip — Hampton Inn Santa Monica", "2026-12-22T16:00:00-08:00", "2026-12-26T11:00:00-08:00");
const dadBirthday = ev("Dad Birthday", "2027-01-09T08:00:00Z", "2027-01-10T07:59:59.999Z", allDay("2027-01-09", "2027-01-09"));
const december = [taekwondo, greenCard, winterBreak, avis, hotel, dadBirthday];

const at = (iso: string) => new Date(iso);

test.describe("event countdown pick", () => {
  test("the week's timed routine never counts, however soon it starts", () => {
    const lesson = ev("Think Academy", "2026-12-05T18:00:00-08:00", "2026-12-05T20:30:00-08:00");
    expect(pickEventCountdown([lesson, taekwondo], at("2026-12-05T10:00:00-08:00"), PT)).toBeNull();
    expect(pickEventCountdown([], at("2026-12-05T10:00:00-08:00"), PT)).toBeNull();
    expect(pickEventCountdown(null, at("2026-12-05T10:00:00-08:00"), PT)).toBeNull();
  });

  test("an all-day event counts, at its whole days' distance", () => {
    expect(pickEventCountdown([dadBirthday], at("2026-12-05T10:00:00-08:00"), PT)).toEqual({
      state: "upcoming",
      title: "Dad Birthday",
      daysUntil: 35,
      startDay: "2027-01-09",
      lastDay: "2027-01-09",
    });
  });

  test("a multi-day timed event counts — the trip is found in its rental, not only in all-day blocks", () => {
    expect(pickEventCountdown([avis], at("2026-12-05T10:00:00-08:00"), PT)).toMatchObject({
      state: "upcoming",
      title: avis.title,
      daysUntil: 17,
    });
  });

  test("the soonest qualifying event wins over the routine and over later milestones", () => {
    expect(pickEventCountdown(december, at("2026-12-05T10:00:00-08:00"), PT)).toMatchObject({
      state: "upcoming",
      title: "Renew Mom Green Card",
      daysUntil: 1,
    });
    // A week later the break is next: the trip's countdown is the break's,
    // and the rental joins it a day after the break begins.
    expect(pickEventCountdown(december, at("2026-12-07T10:00:00-08:00"), PT)).toMatchObject({
      state: "upcoming",
      title: "Winter Break",
      daysUntil: 14,
    });
  });

  test("an event that starts today is today, all day", () => {
    expect(pickEventCountdown(december, at("2026-12-21T09:00:00-08:00"), PT)).toMatchObject({
      state: "today",
      title: "Winter Break",
    });
    // A multi-day event starting later today is today's too, until it begins.
    expect(pickEventCountdown([hotel], at("2026-12-22T09:00:00-08:00"), PT)).toMatchObject({ state: "today", title: hotel.title });
  });

  test("under way, an all-day block reads as the day it is on, over its own dates", () => {
    expect(pickEventCountdown([winterBreak], at("2026-12-25T10:00:00-08:00"), PT)).toEqual({
      state: "inProgress",
      title: "Winter Break",
      day: 5,
      totalDays: 11,
      startDay: "2026-12-21",
      lastDay: "2026-12-31",
    });
  });

  test("a row from before the dates (12:00 UTC anchors) reads by the shape rule, like every other reader", () => {
    const legacy = ev("Winter Break", "2026-12-21T12:00:00Z", "2027-01-01T12:00:00Z", { all_day: true });
    expect(pickEventCountdown([legacy], at("2026-12-25T10:00:00-08:00"), PT)).toMatchObject({
      state: "inProgress",
      day: 5,
      totalDays: 12,
      lastDay: "2027-01-01",
    });
  });

  test("under way, the stay the family is in beats the break it sits inside", () => {
    expect(pickEventCountdown(december, at("2026-12-23T10:00:00-08:00"), PT)).toMatchObject({
      state: "inProgress",
      title: hotel.title,
      day: 2,
      totalDays: 5,
    });
  });

  test("a timed stay that has ended drops out the same day; the longer rental carries on", () => {
    expect(pickEventCountdown(december, at("2026-12-26T12:00:00-08:00"), PT)).toMatchObject({
      state: "inProgress",
      title: avis.title,
      day: 5,
      totalDays: 8,
    });
    // And with nothing longer running, a checked-out stay is simply past.
    expect(pickEventCountdown([hotel], at("2026-12-26T12:00:00-08:00"), PT)).toBeNull();
  });

  test("under way beats an event that only starts today", () => {
    expect(pickEventCountdown([winterBreak, hotel], at("2026-12-22T09:00:00-08:00"), PT)).toMatchObject({
      state: "inProgress",
      title: "Winter Break",
      day: 2,
      totalDays: 11,
    });
  });

  test("a timed event that merely crosses midnight does not count", () => {
    const newYear = ev("New Years Day", "2026-12-31T23:59:00-08:00", "2027-01-01T00:01:00-08:00");
    expect(pickEventCountdown([newYear], at("2026-12-30T10:00:00-08:00"), PT)).toBeNull();
  });

  test("exactly a full day counts; just under does not", () => {
    const fullDay = ev("Grandma visiting", "2026-12-10T09:00:00-08:00", "2026-12-11T09:00:00-08:00");
    const almost = ev("Long drive", "2026-12-10T09:00:00-08:00", "2026-12-11T08:59:00-08:00");
    expect(pickEventCountdown([fullDay], at("2026-12-05T10:00:00-08:00"), PT)).toMatchObject({ state: "upcoming", daysUntil: 5 });
    expect(pickEventCountdown([almost], at("2026-12-05T10:00:00-08:00"), PT)).toBeNull();
  });

  test("the horizon is sixty days: at sixty it counts, at sixty-one it does not", () => {
    const at60 = ev("Sixty", "2027-02-03T08:00:00Z", "2027-02-04T07:59:59.999Z", allDay("2027-02-03", "2027-02-03"));
    const at61 = ev("Sixty-one", "2027-02-04T08:00:00Z", "2027-02-05T07:59:59.999Z", allDay("2027-02-04", "2027-02-04"));
    expect(pickEventCountdown([at60], at("2026-12-05T10:00:00-08:00"), PT)).toMatchObject({ state: "upcoming", daysUntil: 60 });
    expect(pickEventCountdown([at61], at("2026-12-05T10:00:00-08:00"), PT)).toBeNull();
  });

  test("past events are past: an all-day one after its day, a timed one at its end", () => {
    expect(pickEventCountdown([winterBreak], at("2027-01-05T10:00:00-08:00"), PT)).toBeNull();
    expect(pickEventCountdown([greenCard], at("2026-12-07T00:30:00-08:00"), PT)).toBeNull();
  });

  test("waste collection never counts, even all-day", () => {
    const bins = ev("Bins", "2026-12-06T08:00:00Z", "2026-12-07T07:59:59.999Z", {
      ...allDay("2026-12-06", "2026-12-06"),
      calendar: { is_waste_collection: true },
    });
    expect(pickEventCountdown([bins], at("2026-12-05T10:00:00-08:00"), PT)).toBeNull();
  });

  test("holiday calendars never count: a subscribed holiday tomorrow does not take the card from the family's own event", () => {
    const holiday = ev("Christmas Day", "2026-12-06T08:00:00Z", "2026-12-07T07:59:59.999Z", {
      ...allDay("2026-12-06", "2026-12-06"),
      calendar: { is_holidays: true },
    });
    const family = ev("Grandma arrives", "2026-12-12T08:00:00Z", "2026-12-13T07:59:59.999Z", allDay("2026-12-12", "2026-12-12"));
    expect(pickEventCountdown([holiday], at("2026-12-05T10:00:00-08:00"), PT)).toBeNull();
    expect(pickEventCountdown([holiday, family], at("2026-12-05T10:00:00-08:00"), PT)).toMatchObject({
      state: "upcoming",
      title: family.title,
      daysUntil: 7,
    });
  });

  test("on a tie in a zone ahead of UTC, the longer event wins over an early timed start", () => {
    // Auckland is ahead of UTC (UTC+13 in December): the timed event
    // starts at 00:30 on Dec 10 there, which is 11:30 UTC on Dec 9 — an
    // instant before the all-day event's day has even begun in UTC. On
    // start instants alone the short event would win the tie; on spans
    // the ten-day break does, as the rule says.
    const timed = ev("Early start, a day and a bit", "2026-12-09T11:30:00Z", "2026-12-10T12:00:00Z");
    const schoolBreak = ev("School break", "2026-12-09T11:00:00Z", "2026-12-19T10:59:59.999Z", allDay("2026-12-10", "2026-12-19"));
    expect(pickEventCountdown([timed, schoolBreak], at("2026-12-05T10:30:00Z"), "Pacific/Auckland")).toMatchObject({
      state: "upcoming",
      title: "School break",
      daysUntil: 5,
    });
    // The same pair starting today there: the break wins the day too.
    expect(pickEventCountdown([timed, schoolBreak], at("2026-12-09T20:00:00Z"), "Pacific/Auckland")).toMatchObject({
      state: "today",
      title: "School break",
    });
  });

  test("on a tie for the day, the longer event wins — a break over a note for the same morning", () => {
    const note = ev("School photo day", "2026-12-21T08:00:00Z", "2026-12-22T07:59:59.999Z", allDay("2026-12-21", "2026-12-21"));
    expect(pickEventCountdown([note, winterBreak], at("2026-12-05T10:00:00-08:00"), PT)).toMatchObject({ title: "Winter Break" });
  });

  test("the days are the family's, not UTC's — a zone behind", () => {
    // 06:30 UTC is still Dec 4 at the wall (22:30 in Los Angeles): a long
    // event starting on Dec 5 there is tomorrow, though UTC calls it today.
    const early = ev("Early start", "2026-12-05T04:30:00-08:00", "2026-12-06T05:00:00-08:00");
    expect(pickEventCountdown([early], at("2026-12-05T06:30:00Z"), PT)).toMatchObject({ state: "upcoming", daysUntil: 1 });
  });

  test("the days are the family's, not UTC's — a zone ahead", () => {
    // 10:30 UTC is 23:30 on Dec 5 in Auckland (UTC+13): a long event
    // starting on Dec 6 there is tomorrow, though in UTC it starts today.
    const early = ev("Early start", "2026-12-05T11:30:00Z", "2026-12-06T12:00:00Z");
    expect(pickEventCountdown([early], at("2026-12-05T10:30:00Z"), "Pacific/Auckland")).toMatchObject({
      state: "upcoming",
      daysUntil: 1,
    });
  });

  test("an event just after the family's midnight is tomorrow until the family gets there", () => {
    // 00:30 on Dec 6 in Los Angeles; at 23:30 on Dec 5 there it is
    // tomorrow — in UTC (07:30 on Dec 6) it would already be today.
    const early = ev("Early start", "2026-12-06T00:30:00-08:00", "2026-12-07T01:00:00-08:00");
    expect(pickEventCountdown([early], at("2026-12-05T23:30:00-08:00"), PT)).toMatchObject({ state: "upcoming", daysUntil: 1 });
    expect(pickEventCountdown([early], at("2026-12-06T00:15:00-08:00"), PT)).toMatchObject({ state: "today" });
  });
});

test("the designed box reads Home's shared data and asks for no window of its own", () => {
  // A designed Home whose family never ticked the card in Settings →
  // Widgets, where it is off by default: the box used to take its pick
  // from a window of its own, sized from that visibility setting, so it
  // sent a second, fortnight-wide request and could not see the event
  // thirty days out that the shared sixty-day request already held. It
  // now reads Home's events and zone from the shared data, as the other
  // designed boxes do — and the shared data is all it needs to show the
  // event, with no family signed in and no events query of its own on.
  const wallDay = (instant: Date) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: PT,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(instant);
    const part = (type: string) => parts.find((p) => p.type === type)?.value;
    return `${part("year")}-${part("month")}-${part("day")}`;
  };
  const base = Date.now();
  const startsOn = wallDay(new Date(base + 30 * 86_400_000));
  const trip: EventCountdownEvent = {
    title: "The Big Trip",
    start_at: `${startsOn}T08:00:00.000Z`,
    end_at: `${startsOn}T08:00:00.000Z`,
    all_day: true,
    starts_on: startsOn,
    ends_on: wallDay(new Date(base + 31 * 86_400_000)),
  };
  const home = { zone: PT, events: [trip] } as unknown as HomeData;
  const client = new QueryClient();
  // The providers' own types ask for their children in the props, so
  // they are named here by the props this render sets and given the box
  // as createElement's child argument, as React takes it.
  const IntlProvider = NextIntlClientProvider as unknown as ComponentType<{ locale: string; messages: typeof en }>;
  const DataProvider = HomeDataProvider as ComponentType<{ value: HomeData }>;
  const markup = renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(
        IntlProvider,
        { locale: "en", messages: en },
        createElement(
          DataProvider,
          { value: home },
          createElement(EventCountdownHomeWidget, {
            item: {} as HomeWidgetProps["item"],
            box: { width: 400, height: 200 },
          }),
        ),
      ),
    ),
  );
  expect(markup).toContain("The Big Trip");
  expect(markup).toMatch(/in \d+ days/);
  for (const query of client.getQueryCache().getAll()) {
    if (query.queryKey[0] === "events") {
      expect((query.options as { enabled?: boolean }).enabled).toBe(false);
    }
  }
});
