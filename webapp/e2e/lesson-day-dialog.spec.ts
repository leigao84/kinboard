import { expect, test } from "@playwright/test";
import { act, createElement, type ComponentProps, type ReactNode } from "react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import en from "../messages/en.json";
import type { LessonDayDialog as Dialog } from "../src/components/schedule/lesson-day-dialog";
import type { SubjectStyle } from "../src/hooks/use-subject-style";
import type { DayLesson } from "../src/lib/timetable-day";
import { useFamilyStore } from "../src/stores/family-store";
import type { Family } from "../src/types/database";
import { domRender, type DomRender } from "./helpers/dom-render";

/**
 * The window for one lesson on one day, rendered for real against a stubbed
 * database: what "Save" writes for a lesson that is already cancelled. The
 * reason is often known only later, so adding it must not bring the lesson back.
 */
const REGULAR: DayLesson = { period: 1, start: "08:00", end: "08:45", subject: "Maths", room: "A12" };

test.describe("Save on a cancelled lesson", () => {
  let dom: DomRender;
  let writes: { method: string; body: Record<string, unknown> | null }[];
  let closed: number;
  const realFetch = globalThis.fetch;

  test.beforeEach(() => {
    writes = [];
    closed = 0;
    useFamilyStore.setState({ family: { id: "fam-lesson-day", name: "Test" } as Family });
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (method !== "GET" && String(input).includes("/schedule_changes")) {
        writes.push({ method, body: init?.body ? JSON.parse(String(init.body)) : null });
      }
      return new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;
  });

  test.afterEach(async () => {
    await dom.render(null);
    await dom.wait(10);
    dom.close();
    globalThis.fetch = realFetch;
    useFamilyStore.setState({ family: null });
  });

  async function open(note?: string) {
    dom = await domRender();
    // Loaded only now, with a document present (see ha-device-menu.spec.ts).
    for (const key of Object.keys(require.cache)) {
      if (/[\\/]@radix-ui[\\/]|[\\/]src[\\/]components[\\/]/.test(key)) delete require.cache[key];
    }
    const { LessonDayDialog } = require("../src/components/schedule/lesson-day-dialog") as { LessonDayDialog: typeof Dialog };
    const dialog = createElement(LessonDayDialog, {
      open: true,
      target: {
        kind: "lesson",
        date: "2027-01-11",
        dateLabel: "Monday, 11 January",
        lesson: { ...REGULAR, change: "cancelled", ...(note ? { note } : {}) },
        regular: REGULAR,
        week: null,
      },
      child: { id: "mia", name: "Mia" },
      style: { icon: () => "span", color: () => "#000000" } as unknown as SubjectStyle,
      formatTime: (hhmm: string) => hhmm,
      onClose: () => void closed++,
    });
    const intl = { locale: "en", messages: en, timeZone: "UTC", children: dialog as ReactNode } as ComponentProps<typeof NextIntlClientProvider>;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await dom.render(createElement(QueryClientProvider, { client }, createElement(NextIntlClientProvider, intl)));
  }
  const field = (id: string) => dom.document.getElementById(id) as HTMLInputElement;
  async function save() {
    const button = [...dom.document.querySelectorAll("button")].find((b) => b.textContent === en.schedule.saveChange)!;
    await act(async () => button.click());
    await expect.poll(() => closed).toBe(1);
  }

  test("with nothing changed: it stays cancelled", async () => {
    await open("Teacher ill");
    await save();
    expect(writes).toEqual([]);
  });

  test("with a note: cancelled, and the note is kept", async () => {
    await open();
    await dom.type(field("change-note"), "Teacher ill");
    await save();
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      method: "POST",
      body: { person_id: "mia", day: "2027-01-11", period: 1, cancelled: true, subject: null, room: null, note: "Teacher ill" },
    });
  });

  test("with the note taken away: still cancelled", async () => {
    await open("Teacher ill");
    await dom.type(field("change-note"), "");
    await save();
    expect(writes).toHaveLength(1);
    expect(writes[0].body).toMatchObject({ cancelled: true, note: null });
  });

  test("with another room: it takes place there", async () => {
    await open();
    await dom.type(field("change-room"), "B7");
    await save();
    expect(writes).toHaveLength(1);
    expect(writes[0].body).toMatchObject({ cancelled: false, subject: null, room: "B7" });
  });
});
