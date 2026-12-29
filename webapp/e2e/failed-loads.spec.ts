import { test, expect } from "@playwright/test";
import { act, createElement, type ComponentType, type ReactNode } from "react";
import { QueryClientProvider, environmentManager, onlineManager } from "@tanstack/react-query";
import { AppQueryClient } from "../src/lib/app-query-client";
import { useFamilyStore } from "../src/stores/family-store";
import type { HomeData } from "../src/hooks/use-home-data";
import type { Device, Family } from "../src/types/database";
import en from "../messages/en.json";
import { domRender, type DomRender } from "./helpers/dom-render";
import { askedSettings, settingRows } from "./helpers/setting-rows";

/**
 * A read that failed is said as that (#904). Settings pages used to show it as
 * an empty list, as defaults or as "not connected", the cards of a designed
 * Home as "no open tasks", and a switch whose save failed flipped back without
 * a word. Every page and card is rendered here against a server that is down,
 * then against one that answers with nothing stored.
 */

const realFetch = globalThis.fetch;
const FAMILY = "fam-failed-loads";
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

let dom: DomRender;
let client: AppQueryClient;
let down: boolean;
let saveFailures: number;
/** Every write to /api/settings that was asked for, as "METHOD key". */
let writes: string[];
let putStatus: { status: number; body: unknown };
let loadedHere = false;

test.beforeEach(async () => {
  down = true;
  saveFailures = 0;
  writes = [];
  putStatus = { status: 500, body: { error: "down" } };
  useFamilyStore.setState({ family: { id: FAMILY, name: "Test" } as Family, device: { id: "dev", family_id: FAMILY } as Device });
  dom = await domRender();
  // Radix decides while it loads whether there is a document. A spec before this one in the same worker
  // may have loaded it without, and a select then shows no value and a dialog never opens.
  if (!loadedHere) {
    for (const key of Object.keys(require.cache)) {
      if (/[\\/]@radix-ui[\\/]|[\\/]src[\\/](app|components|hooks|plugins)[\\/]/.test(key)) delete require.cache[key];
    }
    loadedHere = true;
  }
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (init?.method && init.method !== "GET" && url === "/api/settings") writes.push(`${init.method} ${JSON.parse(String(init.body)).key}`);
    if (init?.method && init.method !== "GET") return json(putStatus.body, putStatus.status);
    // Without it every database read waits through the client's own retries first.
    if (url.startsWith("/api/session/token")) return json({ token: "t", expiresAt: "2999-01-01T00:00:00Z", expires_at: "2999-01-01T00:00:00Z", expiresIn: 3600 });
    if (down) return json({ message: "down", error: "down" }, 500);
    if (url.includes("/rest/v1/")) return json([]);
    if (url.startsWith("/api/settings?")) return json({ value: null });
    if (url.startsWith("/api/bring/lists")) return json([]);
    if (url.startsWith("/api/weather")) return json({ configured: false });
    // Each list route names its list after itself.
    return json({ rooms: [], items: [], catalogue: [], messages: [], players: [], vehicles: [], tickers: [], accounts: [], requests: [], zone: "UTC", url: "" });
  }) as typeof fetch;
  environmentManager.setIsServer(() => false);
  client = new AppQueryClient(() => undefined, () => saveFailures++);
  client.setDefaultOptions({ queries: { ...client.getDefaultOptions().queries, retry: false } });
});

test.afterEach(async () => {
  onlineManager.setOnline(true);
  await dom.render(null);
  dom.close();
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
  const router = { push() {}, replace() {}, back() {}, forward() {}, refresh() {}, prefetch: async () => undefined };
  await dom.render(
    createElement(NextIntlClientProvider, { locale: "en", messages: en, timeZone: "UTC", onError() {} } as never,
      createElement(AppRouterContext.Provider, { value: router as never },
        createElement(PathnameContext.Provider, { value: "/settings/x" },
          createElement(SearchParamsContext.Provider, { value: new URLSearchParams() },
            createElement(QueryClientProvider, { client }, node))))),
  );
  await dom.wait(150);
}

const settled = async (check: () => boolean) => {
  for (let i = 0; i < 80 && !check(); i++) await dom.wait(50);
};
const text = () => dom.document.body.textContent ?? "";
const alerts = () => [...dom.document.querySelectorAll('[role="alert"]')].filter((a) => a.textContent?.includes(en.common.settingsNotReadTitle));

/** What each page says or shows once it knows that nothing is stored; none of it may appear before. */
const PAGES: { path: string; page: () => { default: ComponentType }; empty: string }[] = [
  { path: "ics", page: () => require("../src/app/settings/ics/page"), empty: en.settings.ics.emptyTitle },
  { path: "caldav", page: () => require("../src/app/settings/caldav/page"), empty: en.settings.caldav.emptyTitle },
  { path: "local-calendars", page: () => require("../src/app/settings/local-calendars/page"), empty: en.settings.localCalendars.emptyTitle },
  { path: "calendar", page: () => require("../src/app/settings/calendar/page"), empty: en.settings.calendar.statusNoFeeds },
  { path: "homeassistant/rooms", page: () => require("../src/app/settings/homeassistant/rooms/page"), empty: en.settings.homeassistantRooms.emptyTitle },
  { path: "catalogue", page: () => require("../src/app/settings/catalogue/page"), empty: en.catalogue.notConnected },
  { path: "google", page: () => require("../src/app/settings/google/page"), empty: en.settings.google.notConnectedTitle },
  { path: "bring", page: () => require("../src/app/settings/bring/page"), empty: en.settings.bring.notConnectedTitle },
  { path: "photos", page: () => require("../src/app/settings/photos/page"), empty: en.settings.photos.immichConnectButton },
  { path: "media-players", page: () => require("../src/app/settings/media-players/page"), empty: en.media.noPlayers },
  { path: "vehicles", page: () => require("../src/app/settings/vehicles/page"), empty: en.settings.vehicles.emptyTitle },
  { path: "stonks", page: () => require("../src/app/settings/stonks/page"), empty: en.settings.stonks.emptyWatchlist },
  { path: "energy", page: () => require("../src/app/settings/energy/page"), empty: en.settings.homeassistantEnergy.notConnectedTitle },
  { path: "hints", page: () => require("../src/app/settings/hints/page"), empty: "Birthday today" },
  { path: "games", page: () => require("../src/app/settings/games/page"), empty: en.games.solitaire.name },
  { path: "notes", page: () => require("../src/app/settings/notes/page"), empty: en.settings.notes.paperTitle },
  { path: "notifications", page: () => require("../src/app/settings/notifications/page"), empty: en.settings.notifications.shoppingNewItemsLabel },
  { path: "theme", page: () => require("../src/app/settings/theme/page"), empty: en.settings.theme.monthlyThemeHeading },
  { path: "weather", page: () => require("../src/app/settings/weather/page"), empty: en.settings.weather.unitsLabel },
  { path: "pocket-money", page: () => require("../src/app/settings/pocket-money/page"), empty: en.settings.pocketMoney.noKidsHint },
  { path: "creatures", page: () => require("../src/app/settings/creatures/page"), empty: en.settings.creatures.noKidsHint },
];

for (const { path, page, empty } of PAGES) {
  test(`/settings/${path}: a failed load is an error with a retry, never "${empty}"`, async () => {
    await show(createElement(page().default));
    await settled(() => alerts().length > 0);
    expect(alerts().length).toBeGreaterThan(0);
    expect(text()).not.toContain(empty);

    down = false;
    for (const alert of alerts()) await act(async () => alert.querySelector("button")!.click());
    await settled(() => alerts().length === 0 && text().includes(empty));
    expect(alerts()).toHaveLength(0);
    expect(text()).toContain(empty);
  });
}

for (const [path, page, controls] of [
  ["videos", () => require("../src/app/settings/videos/page"), "#services details"],
  ["language", () => require("../src/app/settings/language/page"), "#week-start [role=combobox]"],
  ["holidays", () => require("../src/app/settings/holidays/page"), "#region button, #region select, #region input"],
] as [string, () => { default: ComponentType }, string][]) {
  test(`/settings/${path}: no controls until the saved value is read`, async () => {
    await show(createElement(page().default));
    await settled(() => alerts().length > 0);
    expect(alerts().length).toBeGreaterThan(0);
    expect([...dom.document.querySelectorAll(controls)].filter((el) => !el.closest("[role=alert]"))).toHaveLength(0);
    down = false;
    for (const alert of alerts()) await act(async () => alert.querySelector("button")!.click());
    await settled(() => dom.document.querySelectorAll(controls).length > 0);
    expect(dom.document.querySelectorAll(controls).length).toBeGreaterThan(0);
  });
}

test.describe("a designed Home's lists", () => {
  const homeData = (state: "failed" | "waiting" | "read"): HomeData => {
    const part = (name: string) => ({
      [name]: state === "read" ? [] : undefined,
      [`${name}Loading`]: state === "waiting",
      [`${name}Error`]: state === "failed",
    });
    return {
      today: Date.parse("2026-12-25T00:00:00Z"), zone: "UTC",
      ...part("events"), ...part("todos"), ...part("people"), ...part("birthdays"),
    } as unknown as HomeData;
  };
  const LISTS: Record<string, string> = {
    tasks: en.tasksWidget.emptyState,
    shopping: en.shoppingWidget.emptyState,
    mealPlan: en.mealPlanWidget.emptyTitle,
    notes: en.notesWidget.emptyAction,
    messages: en.messages.empty,
    birthday: en.birthdayWidget.emptyState,
    holidays: en.holidayWidget.noRegion,
    wasteCollection: en.wasteCollectionWidget.emptyState,
    countdown: en.countdownWidget.empty,
    eventCountdown: en.eventCountdownWidget.empty,
  };
  const card = (key: string, state: "failed" | "waiting" | "read") => {
    const { LISTS_WIDGETS } = require("../src/components/layouts/home-widgets/lists") as typeof import("../src/components/layouts/home-widgets/lists");
    const { EventCountdownHomeWidget } =
      require("../src/components/layouts/home-widgets/event-countdown") as typeof import("../src/components/layouts/home-widgets/event-countdown");
    const { HomeDataProvider } = require("../src/components/layouts/home-data-context") as typeof import("../src/components/layouts/home-data-context");
    const Widget = (key === "eventCountdown" ? EventCountdownHomeWidget : LISTS_WIDGETS[key as keyof typeof LISTS_WIDGETS]!) as ComponentType<unknown>;
    return createElement(HomeDataProvider, { value: homeData(state) } as never,
      createElement(Widget, { item: { id: key, widget: key }, box: { width: 400, height: 300 }, editing: false } as never));
  };
  const line = () => dom.document.querySelector("[data-home-empty]");

  for (const [key, empty] of Object.entries(LISTS)) {
    test(`${key}: failed, waiting and empty each say what they are`, async () => {
      await show(card(key, "failed"));
      expect(text()).not.toContain(empty);
      expect([en.common.loadFailed, en.countdownWidget.loadFailed]).toContain(line()?.textContent);
      await dom.render(null);
      client.clear();

      // Without a network the reads neither fail nor count as loading.
      onlineManager.setOnline(false);
      await show(card(key, "waiting"));
      expect(text()).not.toContain(empty);
      expect(line()?.textContent).toBe(en.common.loading);
      expect(line()?.getAttribute("aria-busy")).toBe("true");
      await dom.render(null);
      client.clear();

      onlineManager.setOnline(true);
      down = false;
      await show(card(key, "read"));
      expect(text()).toContain(empty);
    });
  }
});

test.describe("the photo library", () => {
  const state = async (answers: (url: string) => Response | undefined) => {
    const before = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
      answers(String(input instanceof Request ? input.url : input)) ?? before(input, init)) as typeof fetch;
    const { usePhotoLibrary } = require("../src/hooks/use-photo-library") as typeof import("../src/hooks/use-photo-library");
    const { useRotatingPhoto } = require("../src/components/widgets/photos-widget") as typeof import("../src/components/widgets/photos-widget");
    function Probe() {
      const library = usePhotoLibrary();
      const widget = useRotatingPhoto();
      return createElement("pre", null, `${library.state} widget:${widget.isError ? "error" : "ok"}`);
    }
    await show(createElement(Probe));
    await settled(() => !text().startsWith("loading"));
    return text();
  };
  const source = (id: string) => (url: string) => (url.includes("/rest/v1/settings") ? json(settingRows(url, (key) => (key === "photo_source" ? { source: id } : undefined))) : undefined);

  test("a choice or a connection that could not be read is an error, not 'connect a source'", async () => {
    expect(await state(() => undefined)).toBe("error widget:error");
    await dom.render(null);
    client.clear();
    // The choice (Immich, the default) is read, its connection is not.
    expect(await state((url) => (url.includes("/rest/v1/settings") && askedSettings(url).includes("photo_source") ? json([]) : undefined))).toBe("error widget:error");
  });

  test("an iCloud album that is no longer shared says so", async () => {
    down = false;
    const icloud = source("icloud");
    const album = (url: string) =>
      url.startsWith("/api/settings?") && url.includes("icloud") ? json({ value: { token: "t" } })
        : url.startsWith("/api/icloud/photos") ? json({ photos: [], notFound: true }) : icloud(url);
    expect(await state(album)).toBe("notFound widget:error");
  });

  test("nothing connected is still that", async () => {
    down = false;
    expect(await state(() => undefined)).toBe("empty widget:ok");
  });
});

test.describe("the settings index", () => {
  const index = async () => {
    await show(createElement((require("../src/app/settings/page") as { default: ComponentType }).default));
    await settled(() => text().includes(en.settings.statusUnknown) || text().includes(en.settings.statusNotConnected));
    await dom.wait(200);
    return text();
  };

  test("a status that could not be read is unknown, not 'Not connected'", async () => {
    const page = await index();
    expect(page).toContain(en.settings.statusUnknown);
    expect(page).not.toContain(en.settings.statusNotConnected);
  });

  test("once read, nothing connected is said, and a refused Bring! sign-in", async () => {
    down = false;
    expect(await index()).toContain(en.settings.statusNotConnected);
    expect(text()).not.toContain(en.settings.statusUnknown);
    expect(text()).not.toContain(en.settings.statusError);

    await dom.render(null);
    client.clear();
    refuseBring();
    expect(await index()).toContain(en.settings.statusError);
  });
});

/** Bring! as the server left it after a refused renewal (lib/bring-server.ts). */
function refuseBring() {
  const before = globalThis.fetch;
  const value = { credentials: { uuid: "u", email: "claude@example.invalid" }, selectedListId: "l", needs_reauth: true };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("bring_settings")) return json(url.includes("/rest/v1/") ? settingRows(url, (key) => (key === "bring_settings" ? value : undefined)) : { value });
    return before(input, init);
  }) as typeof fetch;
}

test("Bring!'s own page asks for a new sign-in instead of saying Connected", async () => {
  down = false;
  refuseBring();
  await show(createElement((require("../src/app/settings/bring/page") as { default: ComponentType }).default));
  await settled(() => text().includes(en.settings.bring.reauthTitle));
  expect(text()).toContain(en.settings.bring.reauthTitle);
  const button = (label: string) => [...dom.document.querySelectorAll("button")].filter((b) => b.textContent === label).at(-1)!;

  // An account that is gone for good can still be disconnected, after a question.
  putStatus = { status: 200, body: {} };
  await act(async () => button(en.settings.bring.disconnectButton).click());
  const question = dom.document.querySelector("[role=alertdialog]");
  expect(question?.textContent).toContain(en.settings.bring.disconnectDialogTitle);
  await act(async () => [...question!.querySelectorAll("button")].find((b) => b.textContent === en.settings.bring.disconnectButton)!.click());
  await settled(() => writes.length > 1);
  expect(writes).toEqual(["DELETE bring_settings", "PUT bring_settings"]);

  const again = button(en.settings.bring.reauthButton);
  await act(async () => again.click());
  expect(dom.document.querySelector("[role=dialog] input[type=password]")).not.toBeNull();

  // The same account keeps its chosen list, and the note is taken back.
  const { useBringLogin } = require("../src/hooks/use-bring") as typeof import("../src/hooks/use-bring");
  const before = globalThis.fetch;
  let saved: Record<string, unknown> = {};
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === "/api/bring/auth") return json({ uuid: "u", email: "e", name: "n", defaultListId: "another", expiresIn: 1 });
    if (init?.method === "PUT") {
      saved = JSON.parse(String(init.body)).value;
      return json({});
    }
    return before(input, init);
  }) as typeof fetch;
  let login!: ReturnType<typeof useBringLogin>;
  function Probe() {
    login = useBringLogin();
    return null;
  }
  await show(createElement(Probe));
  await act(async () => void (await login.mutateAsync({ email: "e", password: "p" })));
  expect(saved).toMatchObject({ selectedListId: "l", needs_reauth: false });
});

test.describe("a switch whose save fails", () => {
  const flip = async () => {
    down = false;
    const { CalendarDisplayCard } =
      require("../src/components/settings/calendar-display-card") as typeof import("../src/components/settings/calendar-display-card");
    await show(createElement(CalendarDisplayCard));
    await act(async () => dom.document.querySelector<HTMLButtonElement>("#calendar-show-tasks")!.click());
  };

  test("is said once, also when the page is gone by then", async () => {
    await flip();
    await dom.wait(50);
    expect(saveFailures).toBe(1);

    let answer!: (r: Response) => void;
    const before = globalThis.fetch;
    globalThis.fetch = ((input: string, init?: RequestInit) =>
      init?.method === "PUT" ? new Promise<Response>((resolve) => (answer = resolve)) : before(input, init)) as typeof fetch;
    await act(async () => dom.document.querySelector<HTMLButtonElement>("#calendar-show-tasks")!.click());
    await dom.render(null);
    await act(async () => answer(json({}, 500)));
    await dom.wait(50);
    expect(saveFailures).toBe(2);
  });

  test("a missing PIN is not a failure: the page asks for it", async () => {
    putStatus = { status: 403, body: { error: "pin_required", code: "pin_required" } };
    await flip();
    await dom.wait(50);
    expect(saveFailures).toBe(0);
  });

  test("a save whose page handles the error itself is left to it", async () => {
    down = false;
    const { useUpdateSetting } = require("../src/hooks/use-queries") as typeof import("../src/hooks/use-queries");
    let save!: () => Promise<unknown>;
    function Probe() {
      const update = useUpdateSetting<number>();
      save = () => update.mutateAsync({ key: "x", value: 1 });
      return null;
    }
    await show(createElement(Probe));
    await act(async () => void (await save().catch(() => undefined)));
    expect(saveFailures).toBe(0);
  });
});

test.describe("the photo sources on Settings → Photos", () => {
  const unhandled: unknown[] = [];
  const note = (reason: unknown) => void unhandled.push(reason);
  test.beforeEach(() => {
    unhandled.length = 0;
    process.on("unhandledRejection", note);
  });
  test.afterEach(() => void process.off("unhandledRejection", note));

  /** The section, with `stored` as what the family saved and `answers` for the other routes. */
  const section = async (name: "icloud" | "dlna", stored: unknown, answers: Record<string, unknown> = {}) => {
    down = false;
    const before = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith("/api/settings?") && url.includes(`key=${name}`)) return json({ value: stored });
      const route = Object.keys(answers).find((path) => url.startsWith(path));
      return route ? json(answers[route]) : before(input, init);
    }) as typeof fetch;
    const { IcloudSection } = require("../src/app/settings/photos/icloud-section") as typeof import("../src/app/settings/photos/icloud-section");
    const { DlnaSection } = require("../src/app/settings/photos/dlna-section") as typeof import("../src/app/settings/photos/dlna-section");
    await show(createElement(name === "icloud" ? IcloudSection : DlnaSection));
  };
  const press = async (label: string, within = "body") => {
    const found = [...dom.document.querySelectorAll<HTMLButtonElement>(`${within} button`)].find((b) => b.textContent === label);
    expect(found, label).toBeTruthy();
    await act(async () => found!.click());
    await dom.wait(100);
  };
  const { icloud, dlna } = en.settings.photos;
  const confirm = "[role=alertdialog]";
  const nas = { description_url: "http://nas.invalid/d.xml", control_url: "http://nas.invalid/c", friendly_name: "NAS", selected_container: "1" };

  test("an iCloud album that was not connected or disconnected is said", async () => {
    await section("icloud", null, { "/api/icloud/test": { ok: true, token: "t", streamName: "Album", photoCount: 1 } });
    await dom.type(dom.document.querySelector<HTMLInputElement>("#icloud-link")!, "https://share.icloud.com/photos/x");
    await press(icloud.connectButton);
    expect(writes).toEqual(["PUT icloud"]);
    expect(saveFailures).toBe(1);
    expect(dom.document.querySelector<HTMLInputElement>("#icloud-link")!.value).toBe("https://share.icloud.com/photos/x");

    await dom.render(null);
    client.clear();
    await section("icloud", { token: "t" });
    await press(icloud.disconnectButton);
    await press(en.common.delete, confirm);
    expect(writes).toHaveLength(2);
    expect(saveFailures).toBe(2);
    expect(unhandled).toEqual([]);
  });

  test("a NAS that was not connected or disconnected, and a folder not chosen, are said", async () => {
    await section("dlna", null, { "/api/dlna/test": { ok: true, controlUrl: "http://nas.invalid/c", friendlyName: "NAS" } });
    await dom.type(dom.document.querySelector<HTMLInputElement>("#dlna-url")!, "http://nas.invalid/d.xml");
    await press(dlna.connectButton);
    expect(writes).toEqual(["PUT dlna"]);
    expect(saveFailures).toBe(1);

    await dom.render(null);
    client.clear();
    await section("dlna", nas, { "/api/dlna/albums": { containers: [], photoCount: 3 } });
    await press(dlna.useFolder);
    expect(saveFailures).toBe(2);
    await press(dlna.disconnectButton);
    await press(en.common.delete, confirm);
    expect(writes).toHaveLength(3);
    expect(saveFailures).toBe(3);
    expect(unhandled).toEqual([]);
  });

  test("a check that got no answer at all is an error under the field", async () => {
    for (const [name, field, connect, error] of [
      ["icloud", "#icloud-link", icloud.connectButton, icloud.errorUnreachable],
      ["dlna", "#dlna-url", dlna.connectButton, dlna.connectFailed],
    ] as const) {
      await section(name, null);
      const before = globalThis.fetch;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).startsWith(`/api/${name}/test`)) throw new TypeError("Failed to fetch");
        return before(input, init);
      }) as typeof fetch;
      await dom.type(dom.document.querySelector<HTMLInputElement>(field)!, "https://share.icloud.com/photos/x");
      await press(connect);
      expect(text()).toContain(error);
      await dom.render(null);
    }
    expect(writes).toEqual([]);
    expect(unhandled).toEqual([]);
  });
});

test("a Google save without the settings PIN brings the PIN screen back and is no failure", async () => {
  down = false;
  putStatus = { status: 403, body: { error: "pin_required" } };
  const google = require("../src/hooks/use-google-calendar") as typeof import("../src/hooks/use-google-calendar");
  const { RELOCK_EVENT } = require("../src/lib/pin-session") as typeof import("../src/lib/pin-session");
  let relocked = 0;
  window.addEventListener(RELOCK_EVENT, () => relocked++);
  let saves!: (() => Promise<unknown>)[];
  function Probe() {
    const autoSync = google.useUpdateAutoSync();
    const rules = google.useUpdateMappingRules();
    saves = [() => autoSync.mutateAsync(true), () => rules.mutateAsync([])];
    return null;
  }
  await show(createElement(Probe));
  for (const [i, save] of saves.entries()) {
    let said = "";
    await act(async () => void (await save().catch((e: Error) => (said = e.message))));
    expect(said).toBe("pin_required");
    expect(relocked).toBe(i + 1);
  }
  expect(saveFailures).toBe(0);

  // Any other refusal of the switch is still said.
  putStatus = { status: 500, body: { error: "down" } };
  await act(async () => void (await saves[0]().catch(() => undefined)));
  expect(saveFailures).toBe(1);
  expect(relocked).toBe(2);
});

test.describe("the energy settings' sensor picker", () => {
  const sensor = (n: number) => ({ entity_id: `sensor.p${n}`, name: `Power ${n}`, domain: "sensor", state: "1", attributes: { device_class: "power" } });
  const picker = async (value: string, known: ReturnType<typeof sensor>[], entities = known) => {
    const { EntitySelector } =
      require("../src/plugins/energy/components/energy-form-fields") as typeof import("../src/plugins/energy/components/energy-form-fields");
    await show(createElement(EntitySelector, { label: "Grid", description: "", value, onChange() {}, entities, known } as never));
    return dom.document.querySelector("[role=combobox]")?.textContent ?? "";
  };
  const many = Array.from({ length: 80 }, (_, i) => sensor(i));

  test("shows the saved sensor past the first fifty, of another kind, or gone", async () => {
    expect(await picker("sensor.p70", many)).toContain("Power 70");
    expect(await picker("sensor.p3", many, [])).toContain("Power 3");
    const gone = await picker("sensor.old_meter", many);
    expect(gone).toContain("sensor.old_meter");
    expect(gone).toContain(en.settings.homeassistantEnergy.entityNotFound);
    // Nothing read from Home Assistant: that says nothing about the sensor.
    expect(await picker("sensor.old_meter", [])).toBe("sensor.old_meter");
  });
});
