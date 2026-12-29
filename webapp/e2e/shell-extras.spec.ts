import { test, expect } from "@playwright/test";
import { act, createElement, type ComponentProps } from "react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider, environmentManager } from "@tanstack/react-query";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import en from "../messages/en.json";
import { domRender, type DomRender } from "./helpers/dom-render";
import { settingRows } from "./helpers/setting-rows";
import { SETTINGS_KEYS } from "../src/lib/settings-keys";
import type { Device, Family } from "../src/types/database";

/*
  components/shell-extras.tsx as a wall screen runs it: the idle screen gets
  its screensaver, and each thing that has to stay in sight keeps it away. The
  rule itself is lib/screensaver-gate.ts; here is that the running app gives
  it every reason, which a check of the rule alone cannot see.
*/

const FAMILY = "fam-shell-extras";
const DEVICE = "dev-shell-extras";
const smoke = {
  entity_id: "binary_sensor.kitchen_smoke",
  domain: "binary_sensor",
  name: "Smoke alarm",
  state: "on",
  attributes: { device_class: "smoke", friendly_name: "Smoke alarm" },
  last_changed: "2026-12-08T10:00:00Z",
};
const door = { id: "door", name: "Front door", enabled: true, stream_url: "http://camera.invalid/stream", type: "mjpeg" };

let dom: DomRender;
let client: QueryClient;
let states: unknown[];
let cameras: unknown[];
let takeover: unknown;
let timers: unknown[];
let alerts: boolean[];
let pushed: string[];
let useFamilyStore: typeof import("../src/stores/family-store").useFamilyStore;
const realFetch = globalThis.fetch;

test.beforeEach(async () => {
  states = [];
  cameras = [door];
  takeover = null;
  timers = [];
  alerts = [];
  pushed = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
    if (url.includes("/api/session/token")) return json({ token: "t", expiresAt: Math.floor(Date.now() / 1000) + 3600, session: "ok" });
    if (url.includes("/rest/v1/settings")) {
      return json(settingRows(url, (key) => (key === SETTINGS_KEYS.screensaver ? { screensaverTimeout: 1 } : undefined)));
    }
    if (url.includes("/rest/v1/")) return json([]);
    if (url.startsWith("/api/settings")) {
      return json({ value: url.includes("cameras") ? { cameras } : { url: "http://ha.invalid", access_token: "••••" } });
    }
    if (url.startsWith("/api/camera-takeover")) return json({ takeover });
    if (url.startsWith("/api/homeassistant/family-states")) return json({ entities: states, fetchedAt: "2026-12-08T10:05:00.000Z" });
    if (url.startsWith("/api/timers")) return json({ timers });
    if (url.startsWith("/api/rooms")) return json({ rooms: [] });
    if (url.startsWith("/api/catalogue")) return json({ items: [] });
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
});

test.afterEach(async () => {
  await dom.render(null);
  await dom.wait(10);
  dom.close();
  client.clear();
  useFamilyStore.setState({ family: null, device: null });
  environmentManager.setIsServer(() => typeof window === "undefined" || "Deno" in globalThis);
  globalThis.fetch = realFetch;
});

const OnDemandPreload = () => null;
const Screensaver = () => createElement("div", { id: "saver" });
const CameraTakeover = ({ camera, onClose }: { camera: { name: string }; onClose: () => void }) =>
  createElement("button", { id: "camera", onClick: onClose }, camera.name);

/** The extras on a wall screen that has the page at `path` open. */
async function mount(path: string) {
  dom = await domRender();
  environmentManager.setIsServer(() => false);
  for (const key of Object.keys(require.cache)) {
    if (/[\\/]@radix-ui[\\/]|[\\/]src[\\/]/.test(key)) delete require.cache[key];
  }
  (dom.window as unknown as { __TIEDENWERK_DESKTOP__: unknown }).__TIEDENWERK_DESKTOP__ = {
    hello: async () => ({ version: "1.53.0", capabilities: ["alert"], kiosk_supported: true }),
    setMode: async () => {},
    setZoom: async () => {},
    reload: async () => {},
    alert: async (active: boolean) => void alerts.push(active),
  };
  // The runner cannot follow an import() of a .tsx file: what is fetched later stands here by name.
  const onDemand = require("../src/components/on-demand") as Record<string, unknown>;
  onDemand.useScreensaverReady = (wanted: boolean) => wanted;
  Object.assign(onDemand, { OnDemandPreload, Screensaver, CameraTakeover });
  ({ useFamilyStore } = require("../src/stores/family-store"));
  useFamilyStore.setState({
    family: { id: FAMILY, name: "Test" } as Family,
    device: { id: DEVICE, family_id: FAMILY, is_kiosk: true } as Device,
  });
  const { ShellExtras } = require("../src/components/shell-extras") as typeof import("../src/components/shell-extras");
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = { push: (to: string) => pushed.push(to), replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} };
  const intl = { locale: "en", messages: en, timeZone: "UTC" } as Omit<ComponentProps<typeof NextIntlClientProvider>, "children">;
  await dom.render(
    createElement(
      AppRouterContext.Provider,
      { value: router as never },
      createElement(
        PathnameContext.Provider,
        { value: path },
        createElement(
          QueryClientProvider,
          { client },
          createElement(NextIntlClientProvider, intl as ComponentProps<typeof NextIntlClientProvider>, createElement(ShellExtras)),
        ),
      ),
    ),
  );
}

const saver = () => dom.document.documentElement.hasAttribute("data-screensaver");
const until = async (ready: () => boolean) => {
  for (let waited = 0; !ready() && waited < 5_000; waited += 50) await dom.wait(50);
  expect(ready()).toBe(true);
};
/** Well past the family's one second, so a screensaver that was coming has come. */
const longIdle = () => dom.wait(1_800);

test("an idle wall screen gets the screensaver, and the page knows it is covered until it goes", async () => {
  await mount("/calendar");
  expect(saver()).toBe(false);
  await until(saver);
  expect(dom.document.getElementById("saver")).not.toBeNull();
  await act(async () => void dom.document.body.dispatchEvent(new dom.window.MouseEvent("mousedown", { bubbles: true })));
  await until(() => !saver());
});

test("a smoke alarm keeps the screensaver away and holds the desktop app's display on, asked once", async () => {
  states = [smoke];
  await mount("/calendar");
  await until(() => alerts.length > 0);
  await longIdle();
  expect(saver()).toBe(false);
  expect(alerts).toEqual([true]);
});

for (const path of ["/settings", "/games", "/einkaufen"]) {
  test(`${path} goes without the screensaver, not without the alarm: the display is held on there too`, async () => {
    states = [smoke];
    await mount(path);
    await until(() => alerts.length > 0);
    await dom.wait(300);
    expect(alerts).toEqual([true]);
  });
}

test("joining has no family to watch yet: no alarm is followed there", async () => {
  states = [smoke];
  await mount("/join");
  await longIdle();
  expect(alerts).toEqual([]);
});

test("the all clear after an alarm keeps the screensaver away and the display on as well", async () => {
  states = [smoke];
  await mount("/calendar");
  await until(() => alerts.length > 0);
  states = [{ ...smoke, state: "off", last_changed: new Date().toISOString() }];
  await act(async () => void (await client.refetchQueries({ queryKey: ["ha-states"] })));
  await longIdle();
  expect(saver()).toBe(false);
  expect(alerts.at(-1)).toBe(true);
});

test("a timer that rings holds the display on; one nobody dismissed only keeps the screensaver away", async () => {
  const ranOut = (secondsAgo: number) => ({
    id: "eggs", family_id: FAMILY, label: "Eggs", duration_seconds: 60, dismissed_at: null, paused_at: null,
    started_at: new Date(Date.now() - (60 + secondsAgo) * 1000).toISOString(),
  });
  timers = [ranOut(2)];
  await mount("/calendar");
  await until(() => alerts.length > 0);
  // Half an hour on, a panel must not stay lit for it.
  timers = [ranOut(1_800)];
  await act(async () => void (await client.refetchQueries({ queryKey: ["timers"] })));
  await until(() => alerts.length > 1);
  expect(alerts).toEqual([true, false]);
  await longIdle();
  expect(saver()).toBe(false);
});

test("a camera at the door is over the page and keeps the screensaver away until it is closed", async () => {
  const now = Date.now();
  takeover = {
    family_id: FAMILY,
    camera_id: "door",
    device_ids: [DEVICE],
    started_at: new Date(now).toISOString(),
    ends_at: new Date(now + 60_000).toISOString(),
  };
  await mount("/calendar");
  await until(() => dom.document.getElementById("camera")?.textContent === "Front door");
  await longIdle();
  expect(saver()).toBe(false);
  await act(async () => dom.document.getElementById("camera")!.click());
  await until(saver);
  expect(dom.document.getElementById("camera")).toBeNull();
});

test("a camera that was removed since the bell rang shows nothing and keeps nothing awake", async () => {
  cameras = [];
  takeover = {
    family_id: FAMILY,
    camera_id: "door",
    device_ids: [DEVICE],
    started_at: new Date().toISOString(),
    ends_at: new Date(Date.now() + 60_000).toISOString(),
  };
  await mount("/calendar");
  await until(saver);
  expect(dom.document.getElementById("camera")).toBeNull();
});

for (const { what, hold } of [
  { what: "a Diashow somebody started", hold: () => (require("../src/lib/slideshow-hold") as typeof import("../src/lib/slideshow-hold")).holdForSlideshow() },
  { what: "a recipe somebody cooks from", hold: () => (require("../src/lib/cooking-hold") as typeof import("../src/lib/cooking-hold")).holdWhileCooking(dom.window) },
]) {
  test(`${what} keeps the screensaver away, and the screen on its page, until it ends`, async () => {
    // The ten minutes until a wall screen goes Home, shortened: every timer that long runs in one second and a half.
    const real = globalThis.setTimeout;
    globalThis.setTimeout = ((run: () => void, ms?: number) => real(run, ms === 600_000 ? 1_500 : ms)) as typeof setTimeout;
    try {
      await mount("/calendar");
      const letGo = hold();
      await dom.wait(2_200);
      expect(saver()).toBe(false);
      expect(pushed).toEqual([]);
      await act(async () => letGo());
      await until(saver);
      await until(() => pushed.includes("/"));
    } finally {
      globalThis.setTimeout = real;
    }
  });
}

test("the shopping app is never covered", async () => {
  await mount("/einkaufen");
  await longIdle();
  expect(saver()).toBe(false);
});
