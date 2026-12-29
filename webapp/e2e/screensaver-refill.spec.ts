import { expect, test } from "@playwright/test";
import { act, createElement, type ComponentType } from "react";
import { NextIntlClientProvider } from "next-intl";
import en from "../messages/en.json";
import { ScreensaverQuotes } from "../src/components/screensaver-quotes";
import { ScreensaverTrivia } from "../src/components/screensaver-trivia";
import { RETRY_MS } from "../src/hooks/use-rotating-batch";
import { domRender, type DomRender } from "./helpers/dom-render";

/*
  The screensaver's trivia and quotes when a batch cannot be fetched, on a
  clock this spec moves: the card kept its last question for good after one
  failed refill, and stayed away for good after a failed first load.
*/

const ITEM_MS = 24_000;
const TURN = 12 * ITEM_MS;

let dom: DomRender;
let now = 0;
let nextId = 1;
const timers = new Map<number, { at: number; every?: number; fn: () => void }>();
const real = {
  setTimeout: globalThis.setTimeout,
  clearTimeout: globalThis.clearTimeout,
  setInterval: globalThis.setInterval,
  clearInterval: globalThis.clearInterval,
  fetch: globalThis.fetch,
};
/** Only the cards' own timers run on the spec's clock; Playwright keeps its timeouts on the same globals. */
const ours = () => /use-rotating-batch|screensaver-trivia/.test(new Error().stack ?? "");

/** What each request gets, in order; the last answer repeats. */
let answers: Array<"ok" | "error" | "down" | "empty"> = [];
let asked = 0;

test.beforeEach(async () => {
  now = 0;
  asked = 0;
  timers.clear();
  dom = await domRender();
  const fake = (every: boolean, original: typeof setTimeout | typeof setInterval) =>
    ((fn: () => void, ms?: number, ...rest: unknown[]) => {
      if (!ours()) return (original as (...a: unknown[]) => unknown)(fn, ms, ...rest);
      const id = 1_000_000_000 + nextId++;
      timers.set(id, { at: now + (ms ?? 0), every: every ? ms : undefined, fn });
      return id;
    }) as never;
  globalThis.setTimeout = fake(false, real.setTimeout);
  globalThis.setInterval = fake(true, real.setInterval);
  globalThis.clearTimeout = ((id: number) => void (timers.delete(id) || real.clearTimeout(id))) as never;
  globalThis.clearInterval = ((id: number) => void (timers.delete(id) || real.clearInterval(id))) as never;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const answer = answers[Math.min(asked, answers.length - 1)];
    asked++;
    if (answer === "down") throw new TypeError("fetch failed");
    if (answer === "error") return new Response("{}", { status: 503 });
    const items = answer === "empty" ? [] : Array.from({ length: 12 }, (_, i) => ({ q: `b${asked}-${i}.`, a: "right", c: "General", wrong: ["x", "y", "z"] }));
    return Response.json(String(input).includes("trivia") ? { questions: items } : { quotes: items });
  }) as typeof fetch;
});

test.afterEach(() => {
  dom.close();
  Object.assign(globalThis, real);
});

async function advance(ms: number) {
  const end = now + ms;
  for (;;) {
    const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
    if (!next) break;
    const [id, t] = next;
    now = t.at;
    if (t.every) t.at += t.every;
    else timers.delete(id);
    await act(async () => {
      t.fn();
      await new Promise((r) => real.setTimeout(r, 0));
    });
  }
  now = end;
}

const cards: Array<[string, ComponentType<{ large: boolean; onQuestionCycleEnd?: () => void }>]> = [
  ["trivia", ScreensaverTrivia],
  ["quotes", ScreensaverQuotes],
];

async function show(Card: (typeof cards)[number][1], props: { onQuestionCycleEnd?: () => void } = {}) {
  await dom.render(
    createElement(NextIntlClientProvider, { locale: "en", messages: en, timeZone: "UTC" } as never, createElement(Card, { large: false, ...props })),
  );
  await dom.wait(5);
}
const shown = () => /b\d+-\d+(?=\.)/.exec(dom.document.body.textContent ?? "")?.[0] ?? null;

for (const [name, Card] of cards) {
  for (const failure of ["error", "down", "empty"] as const) {
    test(`${name}: a refill that fails (${failure}) starts the batch over, and the next one brings a new batch`, async () => {
      answers = ["ok", failure, "ok"];
      await show(Card);
      expect(shown()).toBe("b1-0");
      await advance(TURN - 1);
      expect(shown()).toBe("b1-11");
      await advance(1);
      expect(shown()).toBe("b1-0");
      await advance(ITEM_MS);
      expect(shown()).toBe("b1-1");
      await advance(TURN - ITEM_MS);
      expect(shown()).toBe("b3-0");
      expect(asked).toBe(3);
    });
  }

  test(`${name}: a failed first load is tried again`, async () => {
    answers = ["error", "down", "ok"];
    await show(Card);
    expect(shown()).toBeNull();
    await advance(RETRY_MS);
    expect(shown()).toBeNull();
    await advance(RETRY_MS);
    expect(shown()).toBe("b3-0");
    // With a batch on screen it asks only when that runs out.
    await advance(RETRY_MS * 2);
    expect(asked).toBe(3);
  });
}

test("trivia: every run's end is reported while refills fail, and the answers start over", async () => {
  answers = ["ok", "error"];
  let ends = 0;
  await show(ScreensaverTrivia, { onQuestionCycleEnd: () => ends++ });
  const struck = () => dom.document.querySelectorAll("[data-struck]").length;
  await advance(TURN - 1);
  expect(struck()).toBe(3);
  await advance(1);
  expect(struck()).toBe(0);
  await advance(ITEM_MS - 1);
  expect(struck()).toBe(3);
  await advance(TURN);
  expect(ends).toBe(24);
});
