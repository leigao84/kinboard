import { test, expect } from "@playwright/test";
import { act, createElement, type ComponentProps } from "react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import de from "../messages/de.json";
import { useFamilyStore } from "../src/stores/family-store";
import { domRender, type DomRender } from "./helpers/dom-render";
import { homeAssistantPartsAtOnce } from "./helpers/on-demand";
import { settingRows } from "./helpers/setting-rows";
import type { Family } from "../src/types/database";
import type { HAEntity, HAServiceCall } from "../src/types/home-assistant";

/**
 * "Opening needs the PIN" on the screen: the number pad comes up in place of the
 * question, the command goes out with the PIN, and the tile claims nothing
 * before that. Every tile, sheet, favourite and scene goes through
 * useEntityAction, which is what is rendered here.
 */

const FAMILY = "fam-pin-to-open";
const entity = (id: string, state: string, attributes = {}): HAEntity => ({
  entity_id: id, domain: id.split(".")[0], name: id, state, attributes, last_changed: "2026-12-29T10:00:00Z",
});
const states = new Map(
  [entity("lock.door", "locked"), entity("cover.garage", "closed", { device_class: "garage" }), entity("cover.blind", "closed", { device_class: "blind" })].map((e) => [e.entity_id, e]),
);
type Action = ReturnType<typeof import("../src/hooks/use-entity-action").useEntityAction>;

test.describe("the number pad before something opens", () => {
  let dom: DomRender;
  let client: QueryClient;
  let calls: Array<HAServiceCall & { pin?: string }>;
  let failures: string[];
  let on: boolean;
  let pinSet: boolean;
  let answer: (pin: string | undefined) => Response;
  let action: Action;
  const realFetch = globalThis.fetch;
  const realError = toast.error;
  const refused = (error: string, status = 403, headers = {}) => Response.json({ error }, { status, headers });

  test.beforeEach(async () => {
    calls = [];
    failures = [];
    on = true;
    pinSet = true;
    answer = (pin) => (pin === "4711" ? Response.json({ success: true }) : refused(pin ? "pin_wrong" : "pin_required"));
    useFamilyStore.setState({ family: { id: FAMILY, name: "Test" } as Family });
    (toast as { error: unknown }).error = (message: unknown) => void failures.push(String(message));
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/homeassistant/services")) {
        const body = JSON.parse(String(init?.body));
        calls.push(body);
        return answer(body.pin);
      }
      if (url.includes("/api/session/token")) return Response.json({ token: "t", expiresAt: Math.floor(Date.now() / 1000) + 3600, session: "ok" });
      if (url.startsWith("/api/pin")) return Response.json({ set: pinSet });
      if (url.startsWith("/api/settings")) return Response.json({ value: { url: "http://ha.local", access_token: "••••" } });
      if (url.includes("/settings")) return Response.json(settingRows(url, (key) => (key === "ha_pin_to_open" ? on : undefined)));
      return Response.json({ error: "not stubbed" }, { status: 404 });
    }) as typeof fetch;
    client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    dom = await domRender();
    // Radix decides at load time whether layout effects run: load it with a document there.
    for (const key of Object.keys(require.cache)) {
      if (/[\\/]@radix-ui[\\/]|[\\/]src[\\/](components|hooks)[\\/]/.test(key)) delete require.cache[key];
    }
    homeAssistantPartsAtOnce();
    const { useEntityAction } = require("../src/hooks/use-entity-action") as typeof import("../src/hooks/use-entity-action");
    function Probe() {
      action = useEntityAction(states);
      return createElement("div", null, createElement("pre", null, action.displayState("cover.garage") ?? "none"), action.dialog);
    }
    await dom.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(NextIntlClientProvider, { locale: "de", messages: de, timeZone: "UTC" } as unknown as ComponentProps<typeof NextIntlClientProvider>, createElement(Probe)),
      ),
    );
  });
  test.afterEach(async () => {
    await dom.render(null);
    await dom.wait(10);
    dom.close();
    client.clear();
    globalThis.fetch = realFetch;
    (toast as { error: unknown }).error = realError;
    useFamilyStore.setState({ family: null });
  });

  const until = async (ready: () => boolean) => {
    for (let waited = 0; !ready() && waited < 4_000; waited += 25) await dom.wait(25);
    expect(ready()).toBe(true);
  };
  const known = async () => {
    await until(() => client.getQueryData(["pin-status", FAMILY]) !== undefined);
    await dom.wait(50);
  };
  const pad = () => dom.document.querySelector('[data-testid="pin-pad"]');
  const question = () => dom.document.querySelector('[role="alertdialog"]');
  const button = (text: string, within: ParentNode = dom.document) =>
    Array.from(within.querySelectorAll("button")).find((b) => b.textContent === text || b.getAttribute("aria-label") === text)!;
  const click = (el: HTMLElement) => act(async () => el.click());
  const type = async (pin: string) => {
    await until(() => !!pad() && !button("1", pad()!).disabled);
    for (const digit of pin) await click(button(digit, pad()!));
  };
  const run = (entity_id: string, domain: string, service: string, expected: string | null = null) =>
    action.run(entity_id, expected, { domain, service, entity_id }, "Garage");

  test("the pad stands in for the question, a wrong PIN can be corrected, and the tile waits", async () => {
    await known();
    const done = run("cover.garage", "cover", "open_cover", "open");
    await until(() => !!pad());
    expect(question()).toBeNull();
    expect(dom.document.body.textContent).toContain("Für Garage wird die Einstellungs-PIN gebraucht.");
    expect(dom.document.querySelector("pre")!.textContent).toBe("closed");
    expect(calls).toEqual([]);
    await type("1234");
    await until(() => dom.document.body.textContent!.includes(de.components.pin.incorrect));
    await type("4711");
    expect(await done).toBe(true);
    expect(calls.map((c) => c.pin)).toEqual(["1234", "4711"]);
    expect(calls[1]).toMatchObject({ domain: "cover", service: "open_cover", entity_id: "cover.garage" });
    await until(() => !pad());
    expect(dom.document.querySelector("pre")!.textContent).toBe("open");
    expect(failures).toEqual([]);
  });

  test("cancelled, nothing is sent", async () => {
    await known();
    const done = run("lock.door", "lock", "unlock");
    await until(() => !!pad());
    await click(button(de.components.pin.cancel));
    expect(await done).toBe(false);
    expect(calls).toEqual([]);
  });

  test("closing, locking and a blind go straight out", async () => {
    await known();
    answer = () => Response.json({ success: true });
    expect(await run("cover.garage", "cover", "close_cover")).toBe(true);
    expect(await run("lock.door", "lock", "lock")).toBe(true);
    expect(await run("cover.blind", "cover", "open_cover")).toBe(true);
    expect(calls.map((c) => c.pin)).toEqual([undefined, undefined, undefined]);
    expect(pad()).toBeNull();
  });

  test("a scene the server finds to open something brings the pad up then", async () => {
    await known();
    const done = run("scene.home", "scene", "turn_on");
    await type("4711");
    expect(await done).toBe(true);
    expect(calls.map((c) => c.pin)).toEqual([undefined, "4711"]);
    expect(failures).toEqual([]);
  });

  test("too many wrong tries say how long to wait; what Home Assistant refuses is said as always", async () => {
    await known();
    answer = () => refused("rate_limited", 429, { "retry-after": "600" });
    const done = run("lock.door", "lock", "unlock");
    await type("0000");
    await until(() => dom.document.body.textContent!.includes("10 Minuten"));
    answer = () => refused("Service call failed: 500", 500);
    await type("4711");
    expect(await done).toBe(false);
    expect(failures).toEqual([de.homeAutomation.controlFailed]);
  });
});
