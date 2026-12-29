import { test, expect } from "@playwright/test";
import { act, createElement, type ComponentType, type ReactNode } from "react";
import { NextRequest } from "next/server";
import { QueryClientProvider, environmentManager } from "@tanstack/react-query";
import { AppQueryClient } from "../src/lib/app-query-client";
import { useFamilyStore } from "../src/stores/family-store";
import { SETTINGS_KEYS } from "../src/lib/settings-keys";
import { photoSourceReady } from "../src/lib/photo-status";
import { checkLocation } from "../src/lib/weather-location";
import { POST as completePost } from "../src/app/api/setup/complete/route";
import type { Device, Family } from "../src/types/database";
import en from "../messages/en.json";
import { domRender, type DomRender } from "./helpers/dom-render";
import { STUB_FAMILY_ID, isStubDbUrl, stubSessionCookie, withStubSession } from "./helpers/stub-session";

/**
 * The first run and what it leaves behind (#914), rendered against answers
 * made up here: the wizard shows what the family has already and says when a
 * location is half entered; skipped steps stay listed after the last page; no
 * location is "choose one", not Hamburg's weather; and the photo settings
 * speak of the source that was chosen.
 */

const FAMILY = "fam-setup-edges";
const realFetch = globalThis.fetch;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

let dom: DomRender;
let client: AppQueryClient;
let settings: Record<string, unknown>;
let people: Record<string, unknown>[];
let state: Record<string, unknown>;
let weather: () => Response;
let writes: { url: string; body: any }[];
let asked: string[];
let went: string[];

test.describe("on screen", () => {
  test.beforeEach(async () => {
    settings = {};
    people = [];
    writes = [];
    asked = [];
    went = [];
    state = {
      setup_completed: false, has_family: true, has_holiday_region: true, has_people: true, has_calendar: false,
      has_home_assistant: false, has_weather_location: false, has_pin: true, checklist_open: false,
    };
    weather = () => json({ error: "Either lat/lon or city parameter required" }, 400);
    useFamilyStore.setState({ family: { id: FAMILY, name: "Test" } as Family, device: { id: "dev", family_id: FAMILY } as Device });
    dom = await domRender();
    Object.defineProperty(globalThis, "localStorage", { value: dom.window.localStorage, configurable: true });
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      const one = (value: unknown) => json(value === undefined ? [] : [{ value }]);
      if (url.startsWith("/api/session/token")) return json({ token: "t", expiresAt: 32503680000, session: "ok" });
      if (init?.method && !["GET", "HEAD"].includes(init.method)) {
        const body = init.body ? JSON.parse(String(init.body)) : null;
        writes.push({ url, body });
        if (url.includes("/rest/v1/people")) people = [...people, { id: `p${people.length}`, ...body }];
        if (url.startsWith("/api/settings")) settings[body.key] = body.value;
        return json(url.includes("/rest/v1/") ? body : { ok: true });
      }
      asked.push(url);
      if (url.includes("/rest/v1/people")) return json(people);
      if (url.includes("/rest/v1/settings")) return one(settings[new URL(url, "http://localhost").searchParams.get("key")!.replace("eq.", "")]);
      if (url.includes("/rest/v1/")) return json([]);
      if (url.startsWith("/api/settings?")) return json({ value: settings[new URL(url, "http://localhost").searchParams.get("key")!] ?? null });
      if (url.startsWith("/api/setup/state")) return json(state);
      if (/^\/api\/weather\?/.test(url)) return weather();
      if (url.startsWith("/api/cities")) return json([]);
      return json({});
    }) as typeof fetch;
    environmentManager.setIsServer(() => false);
    client = new AppQueryClient(() => undefined);
    client.setDefaultOptions({ queries: { ...client.getDefaultOptions().queries, retry: false } });
  });

  test.afterEach(async () => {
    await dom.render(null);
    dom.close();
    delete (globalThis as { localStorage?: Storage }).localStorage;
    client.clear();
    environmentManager.setIsServer(() => typeof window === "undefined" || "Deno" in globalThis);
    globalThis.fetch = realFetch;
    useFamilyStore.setState({ family: null, device: null });
  });

  async function show(node: ReactNode) {
    const { NextIntlClientProvider } = require("next-intl") as typeof import("next-intl");
    const { AppRouterContext } =
      require("next/dist/shared/lib/app-router-context.shared-runtime") as typeof import("next/dist/shared/lib/app-router-context.shared-runtime");
    const { PathnameContext, SearchParamsContext } =
      require("next/dist/shared/lib/hooks-client-context.shared-runtime") as typeof import("next/dist/shared/lib/hooks-client-context.shared-runtime");
    const router = { push: (to: string) => went.push(to), replace() {}, back() {}, forward() {}, refresh() {}, prefetch: async () => undefined };
    await dom.render(
      createElement(NextIntlClientProvider, { locale: "en", messages: en, timeZone: "UTC", onError() {} } as never,
        createElement(AppRouterContext.Provider, { value: router as never },
          createElement(PathnameContext.Provider, { value: "/setup" },
            createElement(SearchParamsContext.Provider, { value: new URLSearchParams() },
              createElement(QueryClientProvider, { client }, node))))),
    );
    await dom.wait(200);
  }

  const page = (m: { default: ComponentType }) => createElement(m.default);
  const text = () => dom.document.body.textContent ?? "";
  const byId = (id: string) => dom.document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const field = (selector: string) => dom.document.querySelector(selector) as HTMLInputElement;
  const button = (label: string) => [...dom.document.querySelectorAll("button")].find((b) => b.textContent?.includes(label))!;
  const press = async (el: HTMLElement) => {
    await act(async () => el.click());
    await dom.wait(200);
  };

  test("the people step lists who is there, and adds only who is new", async () => {
    people = [{ id: "a", name: "Mia", color: "#ff0000", is_child: true, birth_date: null }, { id: "b", name: "Jonas", color: "#00ff00", is_child: false, birth_date: null }];
    await show(page(require("../src/app/setup/people/page")));
    expect(byId("setup-people-already")!.textContent).toMatch(/Mia[\s\S]*Jonas/);
    expect(dom.document.querySelectorAll('input[type="date"]')).toHaveLength(0);

    await press(byId("wizard-continue")!);
    expect(writes).toEqual([]);
    expect(went).toHaveLength(1);

    await press(button("Add another"));
    await dom.type(field(`input[placeholder="${en.setup.people.namePlaceholder}"]`), "Opa");
    await press(byId("wizard-continue")!);
    expect(writes.map((w) => w.body.name)).toEqual(["Opa"]);
  });

  test("a family with nobody yet still starts with one empty row", async () => {
    await show(page(require("../src/app/setup/people/page")));
    expect(byId("setup-people-already")).toBeNull();
    expect(dom.document.querySelectorAll('input[type="date"]')).toHaveLength(1);
  });

  test("the weather step shows the saved city and leaves it alone", async () => {
    settings.weather_location = { type: "city", city: "Lyon" };
    await show(page(require("../src/app/setup/weather/page")));
    expect(field("#city-input").value).toBe("Lyon");
    await press(byId("wizard-continue")!);
    expect(writes).toEqual([]);
    expect(went).toHaveLength(1);
  });

  test("one coordinate alone, or one off the globe, is said and stays; both are saved", async () => {
    await show(page(require("../src/app/setup/weather/page")));
    await press(dom.document.querySelector("#coordinates") as HTMLElement);
    await dom.type(field("#lat-input"), "45.76");
    await press(byId("wizard-continue")!);
    expect(text()).toContain(en.settings.weather.coordinatesIncomplete);
    expect(went).toEqual([]);

    await dom.type(field("#lon-input"), "483");
    expect(text()).not.toContain(en.settings.weather.coordinatesIncomplete);
    await press(byId("wizard-continue")!);
    expect(text()).toContain(en.settings.weather.coordinatesIncomplete);
    expect(writes).toEqual([]);

    await dom.type(field("#lon-input"), "4.83");
    await press(byId("wizard-continue")!);
    expect(writes.map((w) => w.body.value)).toEqual([{ type: "coordinates", lat: 45.76, lon: 4.83 }]);
    expect(went).toHaveLength(1);
  });

  test("a connected Home Assistant is shown as connected and kept", async () => {
    settings.home_assistant = { url: "http://ha.example:8123", access_token: "********" };
    await show(page(require("../src/app/setup/homeassistant/page")));
    expect(field("#ha-url").value).toBe("http://ha.example:8123");
    expect(field("#ha-token").value).toBe("");
    expect(byId("setup-ha-connected")).not.toBeNull();

    // Another address without its token is not "unchanged".
    await dom.type(field("#ha-url"), "http://other.example:8123");
    expect(byId("setup-ha-connected")).toBeNull();
    await press(byId("wizard-continue")!);
    expect(text()).toContain(en.setup.homeassistant.incomplete);
    expect(went).toEqual([]);

    await dom.type(field("#ha-url"), "http://ha.example:8123/");
    await press(byId("wizard-continue")!);
    expect(writes).toEqual([]);
    expect(went).toHaveLength(1);
  });

  test("the list of skipped steps stays after the wizard until it is hidden", async () => {
    const { GettingStartedChecklist } = require("../src/components/getting-started-checklist") as typeof import("../src/components/getting-started-checklist");
    state = { ...state, setup_completed: true, checklist_open: true };
    settings[SETTINGS_KEYS.setupChecklist] = { open: true };
    await show(createElement(GettingStartedChecklist));
    expect(text()).toContain("Connect a calendar");
    await press(button(en.setup.checklist.hide));
    expect(writes.map((w) => w.body)).toEqual([{ family_id: FAMILY, key: "setup_checklist", value: { open: false } }]);
    await dom.wait(200);
    expect(text()).toBe("");
  });

  test("no list for a family that finished before, nor once everything is done; no Hide during the wizard", async () => {
    const { GettingStartedChecklist } = require("../src/components/getting-started-checklist") as typeof import("../src/components/getting-started-checklist");
    const during = state;
    state = { ...during, setup_completed: true };
    await show(createElement(GettingStartedChecklist));
    expect(text()).toBe("");

    client.clear();
    state = { ...during, setup_completed: true, checklist_open: true, has_calendar: true, has_home_assistant: true, has_weather_location: true };
    await show(createElement(GettingStartedChecklist, { key: "done" }));
    expect(text()).toBe("");

    client.clear();
    state = during;
    await show(createElement(GettingStartedChecklist, { key: "during" }));
    expect(text()).toContain(en.setup.checklist.title);
    expect(button(en.setup.checklist.hide)).toBeUndefined();
  });

  test("the last page lists what was skipped, with the way there", async () => {
    state = { ...state, setup_completed: true, checklist_open: true };
    await show(page(require("../src/app/setup/done/page")));
    const links = [...byId("setup-skipped")!.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(links).toEqual(["/setup/calendar", "/setup/weather", "/setup/homeassistant"]);
    expect(text()).toContain(en.setup.done.skippedHint);
  });

  test("no location: the card asks for one, and nobody is shown Hamburg", async () => {
    const { Weather } = require("../src/components/widgets/weather") as typeof import("../src/components/widgets/weather");
    await show(createElement(Weather));
    expect(byId("weather-no-location")!.textContent).toContain(en.weather.noLocationAction);
    expect(asked.filter((u) => /Hamburg|forecast/.test(u))).toEqual([]);

    // Without a key that comes first, location or not.
    client.clear();
    weather = () => json({ configured: false });
    await show(createElement(Weather, { key: "nokey" } as never));
    expect(text()).toContain(en.weather.notConfiguredTitle);
  });

  test("a server that fails is not a missing location", async () => {
    const { Weather } = require("../src/components/widgets/weather") as typeof import("../src/components/widgets/weather");
    weather = () => json({ error: "down" }, 500);
    await show(createElement(Weather));
    await expect.poll(async () => { await dom.wait(300); return text(); }, { timeout: 15_000 }).toContain(en.weather.errorTitle);
    expect(byId("weather-no-location")).toBeNull();
  });

  test("a family in Hamburg can save Hamburg; half a location cannot be saved", async () => {
    await show(page(require("../src/app/settings/weather/page")));
    expect(field("#city-input").value).toBe("");
    const save = () => button(en.settings.weather.saveButton);
    expect(save().disabled).toBe(true);
    await dom.type(field("#city-input"), "Hamburg");
    expect(save().disabled).toBe(false);
    await press(save());
    expect(writes.map((w) => w.body)).toEqual([{ family_id: FAMILY, key: "weather_location", value: { type: "city", city: "Hamburg" } }]);

    await press(dom.document.querySelector("#coordinates") as HTMLElement);
    await dom.type(field("#lat-input"), "53.55");
    await press(save() ?? button(en.settings.weather.savedLabel));
    expect(text()).toContain(en.settings.weather.coordinatesIncomplete);
    expect(writes).toHaveLength(1);
  });

  test("the photo page explains Unsplash only to a family that chose it", async () => {
    for (const [source, shown] of [["upload", null], ["dlna", null], ["icloud", null], ["unsplash", "unsplashInfo1"], ["immich", "immichInfo1"]] as const) {
      client.clear();
      settings.photo_source = { source };
      await show(createElement((require("../src/app/settings/photos/page") as { default: ComponentType }).default, { key: source } as never));
      expect(text(), source).toContain(en.settings.photos.sourceHeading);
      for (const key of ["unsplashInfo1", "immichInfo1"] as const) {
        expect(text().includes(en.settings.photos[key]), `${source}: ${key}`).toBe(key === shown);
      }
    }
  });
});

test("photos are set up when the chosen source is", () => {
  const none = { immich: false, unsplash: false, dlna: false, icloud: false, uploadedPhotos: 0 };
  expect(photoSourceReady("upload", none)).toBe(false);
  expect(photoSourceReady("upload", { ...none, uploadedPhotos: 1 })).toBe(true);
  expect(photoSourceReady("upload", { ...none, immich: true })).toBe(false);
  expect(photoSourceReady("dlna", { ...none, dlna: true })).toBe(true);
  expect(photoSourceReady("immich", { ...none, unsplash: true })).toBe(false);
  // A value from a restored file that is no source at all.
  expect(photoSourceReady("flickr" as never, { ...none, immich: true })).toBe(false);
});

test("a location is empty, incomplete or complete", () => {
  const at = (lat?: number, lon?: number) => checkLocation({ type: "coordinates", lat, lon });
  expect([at(), at(NaN, NaN), at(1), at(1, NaN), at(91, 0), at(0, -181), at(0, 0), at(-90, 180)]).toEqual([
    "empty", "empty", "incomplete", "incomplete", "incomplete", "incomplete", "ok", "ok",
  ]);
  expect(checkLocation({ type: "city", city: "  " })).toBe("empty");
  expect(checkLocation({ type: "city", city: "Hamburg" })).toBe("ok");
});

test.describe("finishing the wizard", () => {
  withStubSession();
  test.afterEach(() => {
    globalThis.fetch = realFetch;
  });

  test("opens the list of skipped steps the first time, and never again", async () => {
    let finished = false;
    const lists: unknown[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      if (!isStubDbUrl(url.href)) throw new Error(`unexpected request to ${url}`);
      const method = init?.method ?? "GET";
      if (url.pathname.endsWith("/families") && method === "PATCH") {
        const matches = url.searchParams.get("setup_completed") !== "eq.false" || !finished;
        finished = true;
        return json(matches ? [{ id: STUB_FAMILY_ID }] : []);
      }
      if (url.pathname.endsWith("/settings") && method === "POST") {
        lists.push(JSON.parse(String(init!.body)));
        return new Response(null, { status: 201 });
      }
      if (url.pathname.endsWith("/device_sessions")) {
        return json([{ id: "s", family_id: STUB_FAMILY_ID, device_id: "d", expires_at: "2999-01-01T00:00:00Z", revoked_at: null, last_used_at: new Date().toISOString(), settings_unlocked_until: null }]);
      }
      return json([]);
    }) as typeof fetch;
    const finish = () =>
      completePost(new NextRequest("http://localhost:3000/api/setup/complete", {
        method: "POST", headers: { cookie: stubSessionCookie, "content-type": "application/json" }, body: JSON.stringify({ family_id: STUB_FAMILY_ID }),
      }));
    expect((await finish()).status).toBe(200);
    expect(lists).toEqual([{ family_id: STUB_FAMILY_ID, key: "setup_checklist", value: { open: true } }]);
    expect((await finish()).status).toBe(200);
    expect(lists).toHaveLength(1);
  });
});
