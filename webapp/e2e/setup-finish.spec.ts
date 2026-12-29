import { test, expect } from "@playwright/test";
import { act, createElement, StrictMode, type ComponentType, type ReactNode } from "react";
import { NextRequest } from "next/server";
import { QueryClientProvider, environmentManager } from "@tanstack/react-query";
import { AppQueryClient } from "../src/lib/app-query-client";
import { useFamilyStore } from "../src/stores/family-store";
import { GET as stateGet } from "../src/app/api/setup/state/route";
import { GET as vapidKeyGet } from "../src/app/api/notifications/vapid-key/route";
import { RegionName } from "../src/components/setup/region-name";
import type { Device, Family } from "../src/types/database";
import en from "../messages/en.json";
import { domRender, type DomRender } from "./helpers/dom-render";
import { settingRows } from "./helpers/setting-rows";
import { STUB_FAMILY_ID, stubSessionCookie, withStubSession } from "./helpers/stub-session";
import { withHolidayRules } from "./helpers/holiday-rules";

withHolidayRules();

/**
 * The last steps of the setup (#914), rendered against answers made up here:
 * notifications for this device, the server's contact on the first step, and
 * the last page's list, its way to a step and back, and the devices that join.
 */

const FAMILY = "fam-setup-finish";
const realFetch = globalThis.fetch;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();

let dom: DomRender;
let client: AppQueryClient;
let state: Record<string, unknown>;
let instance: Record<string, unknown>;
let devices: Record<string, unknown>[];
let writes: { method: string; url: string; body: unknown }[];
let went: string[];
let testAnswer: () => Response;

test.describe("on screen", () => {
  test.beforeEach(async () => {
    writes = [];
    went = [];
    testAnswer = () => json({ success: true });
    devices = [{ id: "dev", family_id: FAMILY, name: "Kitchen", created_at: minutesAgo(60) }];
    instance = { operator: false };
    state = {
      setup_completed: false, has_family: true, has_holiday_region: true, has_people: true, has_calendar: true, has_home_assistant: false,
      has_weather_location: true, has_push: true, push_here: false, has_pin: false, checklist_open: true,
    };
    family({ setup_completed: false });
    dom = await domRender();
    for (const name of ["localStorage", "sessionStorage"] as const) Object.defineProperty(globalThis, name, { value: dom.window[name], configurable: true });
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      const method = init?.method ?? "GET";
      if (url.startsWith("/api/session/token")) return json({ token: "t", expiresAt: 32503680000, session: "ok" });
      if (!["GET", "HEAD"].includes(method)) {
        writes.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : null });
        if (url === "/api/notifications/send-test") return testAnswer();
        if (url === "/api/desktop/notifications") return json({ enabled: method === "PUT" });
        return json({ ok: true });
      }
      if (url.startsWith("/api/setup/state")) return json(state);
      if (url.startsWith("/api/setup/instance")) return json(instance);
      if (url.startsWith("/api/notifications/vapid-key")) return json({ configured: true, publicKey: "AAAA" });
      if (url.startsWith("/api/desktop/notifications")) return json({ enabled: false });
      if (url.startsWith("/api/google/configured")) return json({ configured: true });
      if (url.includes("/rest/v1/devices")) return json(devices);
      if (url.includes("/rest/v1/people")) return json([{ id: "a", name: "Mia", color: "#ff0000" }, { id: "b", name: "Jonas", color: "#00ff00" }]);
      if (url.includes("/rest/v1/calendars")) return json([{ id: "1", name: "A" }, { id: "2", name: "B" }]);
      if (url.includes("/rest/v1/settings")) {
        return json(settingRows(url, (key) => ({ holiday_region: { code: "DE-NI", chosen: true }, weather_location: { type: "city", city: "Papenburg" } })[key]));
      }
      return json(url.includes("/rest/v1/") ? [] : {});
    }) as typeof fetch;
    environmentManager.setIsServer(() => false);
    client = new AppQueryClient(() => undefined, () => undefined);
    client.setDefaultOptions({ queries: { ...client.getDefaultOptions().queries, retry: false } });
  });

  test.afterEach(async () => {
    await dom.render(null);
    dom.close();
    for (const name of ["localStorage", "sessionStorage"]) delete (globalThis as Record<string, unknown>)[name];
    client.clear();
    environmentManager.setIsServer(() => typeof window === "undefined" || "Deno" in globalThis);
    globalThis.fetch = realFetch;
    useFamilyStore.setState({ family: null, device: null });
  });

  function family(of: Partial<Family>, device: Partial<Device> = {}) {
    useFamilyStore.setState({
      family: { id: FAMILY, name: "Test", join_code: "ABC234", ...of } as Family,
      device: { id: "dev", family_id: FAMILY, name: "Kitchen", ...device } as Device,
    });
  }

  async function show(node: ReactNode) {
    const { NextIntlClientProvider } = require("next-intl") as typeof import("next-intl");
    const { AppRouterContext } =
      require("next/dist/shared/lib/app-router-context.shared-runtime") as typeof import("next/dist/shared/lib/app-router-context.shared-runtime");
    const { PathnameContext, SearchParamsContext } =
      require("next/dist/shared/lib/hooks-client-context.shared-runtime") as typeof import("next/dist/shared/lib/hooks-client-context.shared-runtime");
    const { SetupShell } = require("../src/app/setup/setup-shell") as typeof import("../src/app/setup/setup-shell");
    const go = (to: string) => void went.push(to);
    const router = { push: go, replace: go, back() {}, forward() {}, refresh() {}, prefetch: async () => undefined };
    await dom.render(
      createElement(NextIntlClientProvider, { locale: "en", messages: en, timeZone: "UTC", onError() {} } as never,
        createElement(AppRouterContext.Provider, { value: router as never },
          createElement(PathnameContext.Provider, { value: "/setup" },
            createElement(SearchParamsContext.Provider, { value: new URLSearchParams(dom.window.location.search) },
              createElement(QueryClientProvider, { client }, createElement(SetupShell, null, node)))))),
    );
    await dom.wait(200);
  }
  const page = (step: string) => {
    const m = require(`../src/app/setup/${step}/page`) as { default: ComponentType };
    return createElement(m.default, { key: step } as never);
  };
  const byId = (id: string) => dom.document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const press = async (el: HTMLElement | null) => {
    expect(el).toBeTruthy();
    await act(async () => el!.click());
    await dom.wait(200);
  };
  const type = (selector: string, value: string) => dom.type(dom.document.querySelector(selector) as HTMLInputElement, value);

  test.describe("the last page", () => {
    const step = (key: string) => byId("setup-summary")!.querySelector<HTMLElement>(`[data-step="${key}"]`)!;

    test("lists what is set, with its value, and what is open, with the way there", async () => {
      await show(page("done"));
      expect(step("region").dataset.done).toBe("true");
      expect(step("people").querySelectorAll('[role="img"][aria-label="Mia"], [role="img"][aria-label="Jonas"]')).toHaveLength(2);
      expect(step("calendar").textContent).toContain("2 connected");
      expect(step("weather").textContent).toContain("Papenburg");
      expect(step("push").textContent).toContain(en.setup.done.onElsewhere);
      expect([...byId("setup-summary")!.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["/setup/homeassistant?from=done", "/setup/pin?from=done"]);
      expect(byId("wizard-progress")!.textContent).toContain("Step 8 of 8");
    });

    test("the region is named, a whole country as well", async () => {
      await show(createElement("p", { "data-testid": "names" }, createElement(RegionName, { code: "DE-NI" }), "|", createElement(RegionName, { code: "NL" }), "|", createElement(RegionName, { code: "XX" })));
      expect(byId("names")!.textContent).toMatch(/^(Niedersachsen|Lower Saxony)\|Netherlands\|$/);
    });

    test("what could not be read is left out rather than called open", async () => {
      state = { ...state, has_push: undefined, has_pin: undefined };
      await show(page("done"));
      expect([...byId("setup-summary")!.querySelectorAll("li")].map((li) => li.dataset.step)).toEqual(["region", "people", "calendar", "homeassistant", "weather"]);
    });

    test("a device that joins appears under the code", async () => {
      await show(page("done"));
      expect(byId("setup-join-code")!.textContent).toBe("ABC234");
      expect(byId("setup-devices")!.textContent).toBe("Kitchen (this device)");
      devices = [...devices, { id: "d2", family_id: FAMILY, name: "Dad's phone", created_at: minutesAgo(0) }];
      // What the change feed does for a new row (hooks/use-realtime.ts).
      await act(async () => client.invalidateQueries({ queryKey: ["devices", FAMILY] }));
      await dom.wait(100);
      expect(byId("setup-devices")!.textContent).toBe("Kitchen (this device)Dad's phone, just now");
    });

    test("back from a step the code is still there; opened again later it is not", async () => {
      await show(page("done"));
      expect(useFamilyStore.getState().family!.setup_completed).toBe(true);
      await show(page("pin"));
      await show(page("done"));
      expect(byId("setup-join-code")).toBeTruthy();
      // The wizard was left in between: its shell is a new one.
      await dom.render(null);
      await show(page("done"));
      expect(byId("setup-summary")).toBeTruthy();
      expect(byId("setup-join-code")).toBeNull();
      expect(byId("setup-devices")).toBeNull();
    });

    for (const answer of ["success=true", "error=access_denied"]) {
      test(`Google connected from a step caught up on leads back to the last page, the code still there (${answer})`, async () => {
        await show(page("done"));
        dom.window.history.replaceState({}, "", "/setup/calendar?from=done");
        await show(page("calendar"));
        await press([...dom.document.querySelectorAll("button")].find((b) => b.textContent === en.setup.calendar.googleButton)!);
        // Google's pages: everything is loaded anew, only the tab's storage is as it was left.
        const kept = { ...dom.window.sessionStorage };
        await dom.render(null);
        expect(dom.window.sessionStorage).toHaveLength(0);
        for (const [key, value] of Object.entries(kept)) dom.window.sessionStorage.setItem(key, value);
        dom.window.history.replaceState({}, "", `/setup/calendar?from=done&${answer}`);
        await show(page("calendar"));
        expect(dom.window.location.pathname + dom.window.location.search).toBe("/setup/calendar?from=done");
        await press(byId("wizard-continue"));
        expect(went).toEqual(["/setup/done"]);
        await show(page("done"));
        expect(byId("setup-join-code")!.textContent).toBe("ABC234");
        // Good for that one way back.
        await dom.render(null);
        await show(page("done"));
        expect(byId("setup-join-code")).toBeNull();
      });
    }

    test("it finishes when React mounts it twice, as it does in development", async () => {
      await show(createElement(StrictMode, null, page("done")));
      expect(byId("setup-summary")).toBeTruthy();
    });
  });

  for (const button of ["wizard-continue", "wizard-skip", "wizard-back"]) {
    test(`a step opened from the last page goes back there (${button}), otherwise on in order`, async () => {
      await show(page("push"));
      await press(byId(button));
      dom.window.history.replaceState({}, "", "/setup/push?from=done");
      await press(byId(button));
      expect(went).toEqual([button === "wizard-back" ? "/setup/weather" : "/setup/pin", "/setup/done"]);
    });
  }

  test.describe("notifications", () => {
    /** A browser that can do web push; `ask` is what the person answers. */
    function browser(ask: NotificationPermission) {
      let subscription: object | null = null;
      const registration = {
        active: { postMessage() {} },
        pushManager: {
          getSubscription: async () => subscription,
          subscribe: async () =>
            (subscription = { toJSON: () => ({ endpoint: "https://push.invalid/1", keys: { p256dh: "p", auth: "a" } }), unsubscribe: async () => ((subscription = null), true), endpoint: "https://push.invalid/1" }),
        },
      };
      const asked = { times: 0 };
      const Notification = { permission: "default" as NotificationPermission, requestPermission: async () => (asked.times++, (Notification.permission = ask)) };
      Object.assign(dom.window, { isSecureContext: true, PushManager: class {}, Notification, atob: (s: string) => Buffer.from(s, "base64").toString("binary") });
      (globalThis as Record<string, unknown>).Notification = Notification;
      Object.defineProperty(dom.window.navigator, "serviceWorker", { value: { ready: Promise.resolve(registration) }, configurable: true });
      return asked;
    }
    test.afterEach(() => void delete (globalThis as Record<string, unknown>).Notification);
    const subscribed = () => writes.filter((w) => w.url === "/api/notifications/subscribe").length;

    test("off until the switch is tapped; then this device is signed up and a test can be sent", async () => {
      const asked = browser("granted");
      await show(page("push"));
      expect(byId("setup-push-state")!.textContent).toBe(en.setup.push.off);
      expect(byId("setup-push-test")).toBeNull();
      expect([asked.times, writes.length]).toEqual([0, 0]);
      await press(byId("setup-push-switch"));
      expect(asked.times).toBe(1);
      expect(subscribed()).toBeGreaterThan(0);
      expect(byId("setup-push-state")!.textContent).toBe(en.setup.push.on);
      await press(byId("setup-push-test"));
      expect(dom.document.body.textContent).toContain(en.settings.notifications.testSuccess);
      testAnswer = () => json({ success: false, error: "410 Gone from push.invalid" });
      await press(byId("setup-push-test"));
      expect(dom.document.body.textContent).toContain(en.setup.push.testFailed);
      expect(dom.document.body.textContent).not.toContain("410");
      await press(byId("setup-push-switch"));
      expect(writes.at(-1)!.url).toBe("/api/notifications/unsubscribe");
      expect(byId("setup-push-state")!.textContent).toBe(en.setup.push.off);
    });

    test("skipped, nothing is asked and nothing is on", async () => {
      const asked = browser("granted");
      await show(page("push"));
      await press(byId("wizard-skip"));
      expect([asked.times, writes.length]).toEqual([0, 0]);
      expect(went).toEqual(["/setup/pin"]);
    });

    test("refused in the browser: said, with the way to change it", async () => {
      browser("denied");
      await show(page("push"));
      await press(byId("setup-push-switch"));
      expect(byId("push-blocked")!.textContent).toContain(en.setup.push.blocked);
      expect(byId("setup-push-switch")).toBeNull();
      expect(subscribed()).toBe(0);
    });

    test("without https: said, with the guide, and Continue goes on", async () => {
      Object.assign(dom.window, { isSecureContext: false });
      await show(page("push"));
      expect(byId("push-needs-https")!.querySelector("a")!.textContent).toContain(en.common.httpsGuide);
      expect(byId("setup-push-switch")).toBeNull();
      await press(byId("wizard-continue"));
      expect(went).toEqual(["/setup/pin"]);
    });

    test("on a wall screen the phones are pointed out; the switch is there all the same", async () => {
      browser("granted");
      family({ setup_completed: false }, { is_kiosk: true });
      await show(page("push"));
      expect(byId("setup-push-wall")).toBeTruthy();
      expect(byId("setup-push-switch")).toBeTruthy();
    });

    test("in the desktop app its own switch is used, without https and without the browser's question", async () => {
      Object.assign(dom.window, { isSecureContext: false, __TIEDENWERK_DESKTOP__: { version: 1, notifications: async () => ({ background: "tray" }) } });
      await show(page("push"));
      await press(byId("setup-push-switch"));
      expect(writes.map((w) => `${w.method} ${w.url}`)).toEqual(["PUT /api/desktop/notifications"]);
      expect(byId("setup-push-state")!.textContent).toBe(en.setup.push.on);
    });

    test("open as the old second step during an update: back to the start of the setup", async () => {
      browser("granted");
      state = { ...state, has_holiday_region: false, has_people: false };
      instance = { operator: true, firstRunDone: false };
      await show(page("push"));
      expect(went).toEqual(["/setup"]);
    });
  });

  test.describe("the server's contact is on the install's step", () => {
    test.beforeEach(() => {
      instance = {
        operator: true, firstRunDone: false, siteUrl: { value: "http://home.example:3000", source: "install" },
        pushContact: { value: null, source: "none" }, pushReady: true, aio: true,
      };
    });
    const saved = () => writes.filter((w) => w.url === "/api/setup/instance").map((w) => [w.method, w.body]);

    test("checked, saved with Continue, and the step is closed for good", async () => {
      await show(page("install"));
      await type("#instance-push-contact", "me@");
      await press(byId("wizard-continue"));
      expect(byId("instance-push-contact")!.textContent).toContain(en.setup.push.contactInvalid);
      expect([saved(), went]).toEqual([[], []]);
      await type("#instance-push-contact", "me@example.org");
      await press(byId("wizard-continue"));
      expect(saved()).toEqual([["PUT", { vapid_subject: "mailto:me@example.org" }], ["POST", { action: "done" }]]);
      expect(went).toEqual(["/setup/region"]);
    });

    test("Skip saves nothing and closes it as well", async () => {
      await show(page("install"));
      await type("#instance-push-contact", "me@example.org");
      await press(byId("wizard-skip"));
      expect(saved()).toEqual([["POST", { action: "done" }]]);
    });
  });
});

test.describe("what the server says about notifications", () => {
  withStubSession();
  test.afterEach(() => {
    globalThis.fetch = realFetch;
  });
  const read = async (rows: Response) => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("/push_subscriptions")) {
        expect(url).toContain("is_active=eq.true");
        expect(url).toContain(`family_id=eq.${STUB_FAMILY_ID}`);
        return rows;
      }
      if (url.includes("/device_sessions")) {
        return json([{ id: "s", family_id: STUB_FAMILY_ID, device_id: "d", expires_at: "2999-01-01T00:00:00Z", revoked_at: null, last_used_at: new Date().toISOString(), settings_unlocked_until: null }]);
      }
      return json([]);
    }) as typeof fetch;
    const res = await stateGet(new NextRequest(`http://localhost:3000/api/setup/state?family_id=${STUB_FAMILY_ID}`, { headers: { cookie: stubSessionCookie } }));
    const { has_push, push_here } = (await res.json()) as { has_push?: boolean; push_here?: boolean };
    return [has_push, push_here];
  };
  test("on for this device, for another one, for none, and not known", async () => {
    expect(await read(json([{ device_id: "d" }, { device_id: "e" }]))).toEqual([true, true]);
    expect(await read(json([{ device_id: "e" }]))).toEqual([true, false]);
    expect(await read(json([]))).toEqual([false, false]);
    expect(await read(json({ message: "down" }, 500))).toEqual([undefined, undefined]);
  });
});

test("the public push key is handed out only with its private half set, which is never in the answer", async () => {
  const names = ["VAPID_PUBLIC_KEY", "NEXT_PUBLIC_VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY"];
  const before = names.map((name) => process.env[name]);
  const answer = async (publicKey?: string, privateKey?: string) => {
    for (const name of names) delete process.env[name];
    if (publicKey) process.env.VAPID_PUBLIC_KEY = publicKey;
    if (privateKey) process.env.VAPID_PRIVATE_KEY = privateKey;
    return (await vapidKeyGet()).json();
  };
  try {
    expect(await answer("public", "private")).toEqual({ configured: true, publicKey: "public", supported: true });
    expect(await answer("public")).toEqual({ configured: false });
    expect(await answer()).toEqual({ configured: false });
  } finally {
    names.forEach((name, i) => {
      if (before[i] === undefined) delete process.env[name];
      else process.env[name] = before[i];
    });
  }
});
