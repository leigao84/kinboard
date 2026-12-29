import { test, expect } from "@playwright/test";
import { act, createElement, type ComponentType, type ReactNode } from "react";
import { QueryClientProvider, environmentManager } from "@tanstack/react-query";
import { AppQueryClient } from "../src/lib/app-query-client";
import { FAMILY_SETTINGS_UNREADABLE } from "../src/lib/ics-failure";
import { useFamilyStore } from "../src/stores/family-store";
import type { Device, Family } from "../src/types/database";
import en from "../messages/en.json";
import { domRender, type DomRender } from "./helpers/dom-render";
import { emptyDatabaseAnswer } from "./helpers/empty-database";

/**
 * What a screen shows when one read or one check does not work out: a calendar
 * whose settings could not be read, a weather card without its location, the
 * people step without the people, the last setup page before its list is
 * fresh, and a parent's decision refused for too many wrong PINs.
 */

const FAMILY = "fam-failed-reads";
const CHILD = "kid";
const realFetch = globalThis.fetch;
const realSetInterval = globalThis.setInterval;
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

let dom: DomRender;
let client: AppQueryClient;
/** The first answer that is not null counts. */
let answer: (url: string, init?: RequestInit) => Response | Promise<Response> | null;

test.beforeEach(async () => {
  answer = () => null;
  useFamilyStore.setState({ family: { id: FAMILY, name: "Test" } as Family, device: { id: "dev", family_id: FAMILY } as Device });
  dom = await domRender();
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    return (await answer(url, init)) ?? emptyDatabaseAnswer(input) ?? json({});
  }) as typeof fetch;
  environmentManager.setIsServer(() => false);
  client = new AppQueryClient(() => undefined, () => undefined);
  client.setDefaultOptions({ queries: { ...client.getDefaultOptions().queries, retry: false } });
});

test.afterEach(async () => {
  await dom.render(null);
  dom.close();
  client.clear();
  environmentManager.setIsServer(() => typeof window === "undefined" || "Deno" in globalThis);
  globalThis.fetch = realFetch;
  globalThis.setInterval = realSetInterval;
  useFamilyStore.setState({ family: null, device: null });
});

async function show(node: ReactNode) {
  const { NextIntlClientProvider } = require("next-intl") as typeof import("next-intl");
  const { AppRouterContext } =
    require("next/dist/shared/lib/app-router-context.shared-runtime") as typeof import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { PathnameContext, SearchParamsContext } =
    require("next/dist/shared/lib/hooks-client-context.shared-runtime") as typeof import("next/dist/shared/lib/hooks-client-context.shared-runtime");
  const router = { push() {}, replace() {}, back() {}, forward() {}, refresh() {}, prefetch: async () => undefined };
  await dom.render(
    createElement(NextIntlClientProvider, { locale: "en", messages: en, timeZone: "UTC", onError() {} } as never,
      createElement(AppRouterContext.Provider, { value: router as never },
        createElement(PathnameContext.Provider, { value: "/" },
          createElement(SearchParamsContext.Provider, { value: new URLSearchParams() },
            createElement(QueryClientProvider, { client }, node))))),
  );
  await dom.wait(200);
}

const page = (m: { default: ComponentType }) => createElement(m.default);
const text = () => dom.document.body.textContent ?? "";
const all = (selector: string) => [...dom.document.querySelectorAll<HTMLElement>(selector)];
const press = async (el: HTMLElement) => {
  await act(async () => el.click());
  await dom.wait(200);
};

test("a calendar left out because the family's settings could not be read says that, in the family's language", async () => {
  const row = (id: string, of: object) => ({
    id, family_id: FAMILY, person_id: null, name: id, color: "#336699", google_calendar_id: null, ics_url: null, ics_last_error: null,
    caldav_url: null, caldav_last_error: null, is_holidays: false, is_waste_collection: false, sync_enabled: true, last_synced_at: null, ...of,
  });
  answer = (url) =>
    url.includes("/rest/v1/calendars")
      ? json([
          row("feed", { ics_url: "https://ics.invalid/a.ics", ics_last_error: FAMILY_SETTINGS_UNREADABLE }),
          row("dav", { caldav_url: "https://dav.invalid/cal/", caldav_last_error: FAMILY_SETTINGS_UNREADABLE }),
        ])
      : null;
  await show(page(require("../src/app/settings/caldav/page")));
  expect(text()).toContain(en.settings.caldav.settingsUnread);
  expect(text()).not.toContain(FAMILY_SETTINGS_UNREADABLE);
  await show(page(require("../src/app/settings/ics/page")));
  expect(text()).toContain(en.settings.ics.testReasons.settingsUnread);
});

test("a location that cannot be read is an error on both weather cards, and is read again by itself", async () => {
  // The minute between two tries, shortened.
  globalThis.setInterval = ((fn: () => void, ms?: number, ...args: unknown[]) =>
    realSetInterval(fn, ms === 60_000 ? 400 : ms, ...args)) as typeof setInterval;
  let down = true;
  let reads = 0;
  let release: (() => void) | null = null;
  answer = async (url) => {
    if (/^\/api\/weather\?/.test(url)) return json({ configured: false });
    if (!url.includes("weather_location")) return null as never;
    reads++;
    // The second read hangs for a moment: the card is not to fall back to its placeholder.
    if (reads === 2) await new Promise<void>((r) => (release = r));
    return down ? json({ message: "down" }, 500) : json([{ key: "weather_location", value: { type: "city", city: "Lyon" } }]);
  };
  const { Weather } = require("../src/components/widgets/weather") as typeof import("../src/components/widgets/weather");
  const { HomeWeatherWidget } = require("../src/components/layouts/home-widgets/weather") as typeof import("../src/components/layouts/home-widgets/weather");
  await show(createElement("div", null, createElement(Weather), createElement(HomeWeatherWidget, { box: { width: 400, height: 300 }, editing: false } as never)));
  expect(text().split(en.weather.errorTitle)).toHaveLength(3);
  await expect.poll(async () => { await dom.wait(100); return release !== null; }).toBe(true);
  expect(text().split(en.weather.errorTitle), "while it is read again").toHaveLength(3);
  down = false;
  release!();
  await expect.poll(async () => { await dom.wait(100); return text(); }).not.toContain(en.weather.errorTitle);
});

test("the people step without the people offers a retry, not an empty row", async () => {
  let down = true;
  answer = (url) =>
    url.includes("/rest/v1/people")
      ? down ? json({ message: "down" }, 500) : json([{ id: "a", name: "Mia", color: "#ff0000", is_child: true, birth_date: null }])
      : null;
  await show(page(require("../src/app/setup/people/page")));
  const rows = () => all('input[type="date"]').length;
  const button = (label: string) => all("button").find((b) => b.textContent?.includes(label)) as HTMLButtonElement;
  expect(text()).toContain(en.setup.people.loadFailed);
  expect(rows()).toBe(0);
  expect(button(en.setup.people.addAnother).disabled).toBe(true);
  down = false;
  await press(all('[role="alert"] button')[0]);
  expect(text()).toContain("Mia");
  expect(text()).not.toContain(en.setup.people.loadFailed);
  await press(button(en.setup.people.addAnother));
  expect(rows()).toBe(1);
});

test("the last setup page never lists a step that was just done", async () => {
  const state = {
    setup_completed: false, has_family: true, has_holiday_region: true, has_people: true, has_calendar: false,
    has_home_assistant: false, has_weather_location: true, has_pin: true, checklist_open: false,
  };
  // What the wizard read at its start.
  client.setQueryData(["setup-state", FAMILY], state);
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let completed = false;
  answer = async (url) => {
    if (url.startsWith("/api/setup/complete")) { completed = true; return json({ ok: true }); }
    if (url.startsWith("/api/setup/state")) { await gate; return json({ ...state, setup_completed: true, has_calendar: true, checklist_open: true }); }
    return null as never;
  };
  await show(page(require("../src/app/setup/done/page")));
  expect(completed).toBe(true);
  const listed = () => all('[data-testid="setup-summary"] a').map((a) => a.getAttribute("href"));
  expect(listed()).toEqual([]);
  release();
  await dom.wait(200);
  expect(listed()).toEqual(["/setup/homeassistant?from=done"]);
});

test.describe("a parent's decision after too many wrong PINs keeps the PIN dialog open and names the minutes", () => {
  const at = "2026-12-20T10:00:00Z";
  const cases = [
    {
      name: "money request", approve: "money-request-approve", decide: "/api/pocket-money/withdrawal-requests/r1",
      node: () => {
        const { MoneyRequests } = require("../src/components/pocket-money/money-requests") as typeof import("../src/components/pocket-money/money-requests");
        return createElement(MoneyRequests, {
          requests: [{ id: "r1", status: "pending", amount_cents: 500, reason: "Comic", created_at: at }] as never, currency: "EUR", personName: "Mia",
        });
      },
    },
    {
      name: "reward", approve: "request-approve", decide: "/api/rewards/redemptions/r1",
      node: () => {
        const { RewardsPanel } = require("../src/components/pocket-money/rewards-panel") as typeof import("../src/components/pocket-money/rewards-panel");
        return createElement(RewardsPanel, { personId: CHILD, personName: "Mia", showPoints: false });
      },
    },
  ];
  for (const c of cases) {
    test(c.name, async () => {
      let limited = true;
      const pins: string[] = [];
      answer = (url, init) => {
        if (url.startsWith("/api/pin")) return json({ set: true });
        if (url.includes("/rest/v1/point_redemptions")) {
          return json([{ id: "r1", person_id: CHILD, reward_id: "w", title: "Kino", icon: null, cost_points: 5, status: "pending", created_at: at, decided_at: null }]);
        }
        if (init?.method && init.method !== "GET") {
          expect(url).toBe(c.decide);
          pins.push(JSON.parse(String(init.body)).pin);
          return limited ? json({ error: "rate_limited" }, 429, { "retry-after": "2340" }) : json({ ok: true });
        }
        return null;
      };
      await show(c.node());
      await press(all(`[data-testid="${c.approve}"]`)[0]);
      const type = async () => {
        for (let i = 0; i < 4; i++) await dom.type(dom.document.querySelector(`#settings-pin-retry-${i}`) as HTMLInputElement, "1");
        await dom.wait(200);
      };
      await type();
      expect(all('[role="dialog"]')).toHaveLength(1);
      expect(all('[role="dialog"]')[0].textContent).toContain("39 minutes");
      // The same dialog takes the PIN once the limit is over.
      limited = false;
      await type();
      expect(all('[role="dialog"]')).toHaveLength(0);
      expect(pins).toEqual(["1111", "1111"]);
    });
  }
});
