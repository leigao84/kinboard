import { test, expect } from "@playwright/test";
import { act, createElement, type ComponentType, type ReactNode } from "react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import en from "../messages/en.json";
import { useFamilyStore } from "../src/stores/family-store";
import { domRender, type DomRender } from "./helpers/dom-render";

/**
 * The settings PIN and a wall screen, rendered without a browser:
 *
 *  - the wizard's PIN step stays after a mistyped or unsaved PIN;
 *  - a wall screen does not leave the wizard for Home;
 *  - two PIN prompts that are up at once are answered by one entry, and a
 *    refusal by the server still locks;
 *  - photos: what is said about positions, and that none are sent until asked.
 */

const FAMILY = "11111111-1111-1111-1111-111111111111";
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

let dom: DomRender;
let client: QueryClient;
let pushed: string[];
let answer: (path: string, method: string, body: Record<string, unknown> | null) => Response;
const realFetch = globalThis.fetch;
const g = globalThis as Record<string, unknown>;
let storage: PropertyDescriptor | undefined;

test.beforeEach(async () => {
  pushed = [];
  useFamilyStore.setState({ family: { id: FAMILY, name: "Test" } as never });
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname.includes("/rest/") && !url.pathname.endsWith("/settings")) return json([]);
    return answer(url.pathname, init?.method ?? "GET", init?.body ? JSON.parse(String(init.body)) : null);
  }) as typeof fetch;
  dom = await domRender();
  storage = Object.getOwnPropertyDescriptor(g, "sessionStorage");
  Object.defineProperty(g, "sessionStorage", { value: dom.window.sessionStorage, configurable: true, writable: true });
  // Loaded only now, with a document present (see ha-device-menu.spec.ts).
  for (const key of Object.keys(require.cache)) {
    if (/[\\/]@radix-ui[\\/]|[\\/]src[\\/](components|app|hooks)[\\/]/.test(key)) delete require.cache[key];
  }
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

test.afterEach(async () => {
  await dom.render(null);
  await dom.wait(10);
  dom.close();
  client.clear();
  if (storage) Object.defineProperty(g, "sessionStorage", storage);
  else delete g.sessionStorage;
  globalThis.fetch = realFetch;
  useFamilyStore.setState({ family: null });
});

const router = { back() {}, forward() {}, refresh() {}, replace() {}, prefetch() {}, push: (href: string) => void pushed.push(href) };
const mount = (node: ReactNode, pathname = "/settings/vehicles/v1") =>
  dom.render(
    createElement(AppRouterContext.Provider, { value: router as never },
      createElement(PathnameContext.Provider, { value: pathname },
        createElement(QueryClientProvider, { client },
          createElement(NextIntlClientProvider, { locale: "en", messages: en, timeZone: "UTC" } as never, node)))),
  );
const until = async (ready: () => boolean) => {
  for (let i = 0; i < 100 && !ready(); i++) await dom.wait(25);
  expect(ready()).toBe(true);
};
const byTestId = (id: string) => dom.document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const click = async (el: HTMLElement | null) => {
  expect(el).toBeTruthy();
  await act(async () => el!.click());
  await dom.wait(30);
};
async function typePin(boxes: () => HTMLInputElement[], pin: string) {
  for (let i = 0; i < 4; i++) await dom.type(boxes()[i], pin[i]);
  await dom.wait(60);
}

test.describe("the wizard's PIN step", () => {
  let saves: number;
  const boxes = () => [...dom.document.querySelectorAll<HTMLInputElement>('input[id^="setup-pin-"]')];
  const prompt = () => byTestId("setup-pin-prompt")?.textContent;
  test.beforeEach(async () => {
    saves = 0;
    answer = (path, method) => {
      if (path === "/api/pin" && method === "POST") return saves++, json({ error: "internal" }, 500);
      return json(path === "/api/setup/state" ? { has_pin: false } : {});
    };
    const Page = (require("../src/app/setup/pin/page") as { default: ComponentType }).default;
    await mount(createElement(Page), "/setup/pin");
    await until(() => boxes().length === 4);
  });

  test("untouched, Continue goes on", async () => {
    await click(byTestId("wizard-continue"));
    expect(pushed).toHaveLength(1);
  });

  test("after two entries that differ, Continue stays and still says so", async () => {
    await typePin(boxes, "4711");
    await typePin(boxes, "4712");
    expect(prompt()).toBe(en.setup.pin.mismatch);
    await click(byTestId("wizard-continue"));
    expect(pushed).toEqual([]);
    expect(prompt()).toBe(en.setup.pin.mismatch);
    // Starting over works as before.
    await typePin(boxes, "4711");
    expect(prompt()).toBe(en.setup.pin.confirm);
  });

  test("after a save that failed, Continue stays and says so", async () => {
    await typePin(boxes, "4711");
    await typePin(boxes, "4711");
    await until(() => saves === 1 && prompt() === en.setup.pin.saveError);
    await click(byTestId("wizard-continue"));
    expect(pushed).toEqual([]);
  });
});

test.describe("a wall screen left alone", () => {
  for (const [path, home] of [["/recipes", ["/"]], ["/setup-help", ["/"]], ["/setup", []], ["/setup/google", []], ["/", []]] as const) {
    test(`on ${path}: ${home.length ? "goes back to Home" : "stays"}`, async () => {
      answer = () => json({});
      const { useReturnToDashboard } = require("../src/hooks/use-return-to-dashboard") as typeof import("../src/hooks/use-return-to-dashboard");
      const Wall = () => (useReturnToDashboard({ enabled: true, afterMs: 30 }), null);
      await mount(createElement(Wall), path);
      await dom.wait(120);
      expect(pushed).toEqual([...home]);
    });
  }
});

test.describe("the PIN was changed on another device: a refused save and the lock both ask", () => {
  /** The server's own unlock, which is what counts. */
  let unlocked: boolean;
  let results: string[];
  const cover = () => byTestId("pin-cover");
  const dialog = () =>
    [...dom.document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((d) => d.textContent?.includes(en.components.pin.retryDescription)) ?? null;
  const boxesIn = (scope: () => HTMLElement | null) => () => [...scope()!.querySelectorAll<HTMLInputElement>("input")];
  const session = () => require("../src/lib/pin-session") as typeof import("../src/lib/pin-session");

  test.beforeEach(async () => {
    unlocked = false;
    results = [];
    answer = (path, method, body) => {
      if (path === "/api/pin" && method === "POST") return json({ valid: (unlocked = body?.pin === "1234") });
      return json(path === "/api/pin" ? { set: true } : []);
    };
    session().grantUnlock(FAMILY);
    const { PinGuard } = require("../src/components/pin-guard") as typeof import("../src/components/pin-guard");
    const { useSettingsPinRetry } = require("../src/components/settings/settings-pin-retry") as typeof import("../src/components/settings/settings-pin-retry");
    const Form = () => {
      const { withSettingsPin, pinPrompt } = useSettingsPinRetry();
      const save = () =>
        withSettingsPin(async () => {
          if (!unlocked) throw new Error("pin_required");
        }).then(() => results.push("saved"), (err: Error) => results.push(err.message));
      return createElement("div", null, createElement("button", { "data-testid": "save", onClick: () => void save() }, "Save"), pinPrompt);
    };
    await mount(createElement(PinGuard, null, createElement(Form)));
    await until(() => !!byTestId("save"));
    await click(byTestId("save"));
    await act(async () => session().relockSettings());
    await until(() => !!cover() && !!dialog());
  });

  for (const [where, scope] of [["the dialog", dialog], ["the lock", cover]] as const) {
    test(`entered in ${where}, both are gone and the save went through`, async () => {
      await typePin(boxesIn(scope), "1234");
      await until(() => !cover() && !dialog());
      expect(results).toEqual(["saved"]);
    });

    test(`a wrong PIN in ${where} opens neither`, async () => {
      await typePin(boxesIn(scope), "9999");
      expect([!!cover(), !!dialog()]).toEqual([true, true]);
      expect(results).toEqual([]);
    });
  }

  test("a refusal after that locks again", async () => {
    await typePin(boxesIn(dialog), "1234");
    await until(() => !cover());
    await act(async () => session().relockSettings());
    await until(() => !!cover());
  });
});

test.describe("what is said about a photo's position", () => {
  for (const [value, shown] of [[undefined, false], [{ showPhotoInfo: true }, false], [{ photoPlaceNames: true }, true], [{ photoPlaceNames: true, showPhotoInfo: false }, false]] as const) {
    test(`screensaver setting ${JSON.stringify(value) ?? "never saved"}: ${shown ? "said" : "that nothing is sent"}`, async () => {
      answer = (path) => json(path.endsWith("/settings") && value ? [{ key: "screensaver", value }] : []);
      const { PhotoPositionNotice } = require("../src/components/photo-position-notice") as typeof import("../src/components/photo-position-notice");
      await mount(createElement(PhotoPositionNotice, { sayWhenOff: true }));
      expect(byTestId("photo-place-names-off")).toBeNull(); // not read yet
      await until(() => !!byTestId(shown ? "photo-position-notice" : "photo-place-names-off"));
      expect(!!byTestId("photo-position-notice")).toBe(shown);
      expect(dom.document.querySelector("a")?.getAttribute("href")).toBe("/settings/screensaver#photo-place-names");
    });
  }
});
