import { test, expect } from "@playwright/test";
import { act, createElement, type ComponentProps } from "react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import en from "../messages/en.json";
import { useFamilyStore } from "../src/stores/family-store";
import { domRender, type DomRender } from "./helpers/dom-render";
import { catchSettles } from "./helpers/settle";
import type { CatalogueItem, Family, Room } from "../src/types/database";
import type { HAEntity } from "../src/types/home-assistant";

/*
  The room screen's "No room" group: the devices with no room get the same
  status line and "All off" every room has, and the Home menu's "No room"
  section has. A family whose catalogue came over from old dashboard cards
  (migration 010) has every lamp there, and before this the room screen gave
  them no way to switch the lot off.

  The page is rendered for real in jsdom over stubbed endpoints; "All off" is
  checked by the calls that go out. A lock there that never moves is marked
  "Not confirmed" on its tile and in its details.
*/

const FAMILY = "fam-ha-unroomed";

interface Call {
  domain: string;
  service: string;
  entity_id?: string | string[];
}

const room = (id: string, name: string, position: number): Room => ({
  id,
  name,
  position,
  family_id: FAMILY,
  icon: null,
  color: null,
  created_at: "",
  updated_at: "",
});

const row = (id: string, name: string, over: Partial<CatalogueItem> = {}): CatalogueItem => ({
  id,
  name,
  kind: "ha_entity",
  entity_id: null,
  builtin_key: null,
  family_id: FAMILY,
  room: null,
  room_id: null,
  position: 0,
  favourite: false,
  favourite_position: null,
  all_off: false,
  image_url: null,
  created_at: "",
  updated_at: "",
  ...over,
});

const state = (id: string, value: string): HAEntity => ({
  entity_id: id,
  domain: id.split(".")[0],
  name: id,
  state: value,
  attributes: { friendly_name: id },
  last_changed: "2026-12-07T10:00:00Z",
});

const ROOMS = [room("r-kitchen", "Kitchen", 0)];
const CATALOGUE: CatalogueItem[] = [
  row("c-ceiling", "Ceiling", { entity_id: "light.ceiling", room_id: "r-kitchen", position: 0 }),
  // No room: two lamps on, one off, a ticked switch that is on and one that is not ticked.
  row("c-loose-a", "Loose lamp", { entity_id: "light.loose_a", position: 0 }),
  row("c-loose-b", "Desk lamp", { entity_id: "light.loose_b", position: 1 }),
  row("c-loose-c", "Shelf lamp", { entity_id: "light.loose_c", position: 2 }),
  row("c-heater", "Heater", { entity_id: "switch.heater", position: 3, all_off: true }),
  row("c-fridge", "Fridge", { entity_id: "switch.fridge", position: 4 }),
  row("c-door", "Back door", { entity_id: "lock.back", position: 5 }),
];
const STATES: HAEntity[] = [
  state("light.ceiling", "on"),
  state("light.loose_a", "on"),
  state("light.loose_b", "on"),
  state("light.loose_c", "off"),
  state("switch.heater", "on"),
  state("switch.fridge", "on"),
  state("lock.back", "unlocked"),
];

test.describe("the room screen's No room group", () => {
  let dom: DomRender;
  let client: QueryClient;
  let calls: Call[];
  const realFetch = globalThis.fetch;

  test.beforeEach(async () => {
    calls = [];
    useFamilyStore.setState({ family: { id: FAMILY, name: "Test" } as Family });
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
      const url = String(input);
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
      if (url.startsWith("/api/settings")) {
        return json({ value: { url: "http://ha.local:8123", access_token: "••••", tile_run_tap_twice: false } });
      }
      if (url.startsWith("/api/rooms")) return json({ rooms: ROOMS });
      if (url.startsWith("/api/catalogue")) return json({ items: CATALOGUE });
      if (url.startsWith("/api/homeassistant/family-states")) {
        return json({ entities: STATES, fetchedAt: "2026-12-07T10:00:05.000Z" });
      }
      if (url.startsWith("/api/homeassistant/services")) {
        calls.push(JSON.parse(String(init?.body)) as Call);
        return json({ success: true });
      }
      return json({ error: "not stubbed" }, 404);
    }) as typeof fetch;
    dom = await domRender();
    for (const key of Object.keys(require.cache)) {
      if (/[\\/]@radix-ui[\\/]|[\\/]src[\\/](app|components|hooks)[\\/]/.test(key)) delete require.cache[key];
    }
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  test.afterEach(async () => {
    await dom.render(null);
    await dom.wait(10);
    dom.close();
    client.clear();
    globalThis.fetch = realFetch;
    useFamilyStore.setState({ family: null });
  });

  const group = () =>
    Array.from(dom.document.querySelectorAll("[data-room-card]")).find((el) =>
      Array.from(el.querySelectorAll("h2")).some((h) => h.textContent === en.homeAutomation.unroomed),
    );

  async function mountPage() {
    const Page = (require("../src/app/home-automation/page") as typeof import("../src/app/home-automation/page")).default;
    const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
    await dom.render(
      createElement(
        AppRouterContext.Provider,
        { value: router as unknown as ComponentProps<typeof AppRouterContext.Provider>["value"] },
        createElement(
          PathnameContext.Provider,
          { value: "/home-automation" },
          createElement(
            QueryClientProvider,
            { client },
            createElement(
              NextIntlClientProvider,
              { locale: "en", messages: en, timeZone: "UTC" } as unknown as ComponentProps<typeof NextIntlClientProvider>,
              createElement(Page),
            ),
          ),
        ),
      ),
    );
    for (let waited = 0; !group()?.querySelector("[data-room-status]") && waited < 3_000; waited += 25) await dom.wait(25);
  }

  test("has the status line and All off a room has: one call for its lit lamps, one for its ticked switches", async () => {
    await mountPage();
    const unroomed = group()!;
    expect(unroomed, "the No room group").toBeTruthy();
    const status = unroomed.querySelector("[data-room-status]");
    expect(status, "its status line").not.toBeNull();
    expect(status!.textContent).toContain("2 lights on");
    const allOff = Array.from(status!.querySelectorAll("button")).filter(
      (b) => b.textContent?.trim() === en.homeAutomation.room.allOff,
    );
    expect(allOff).toHaveLength(1);
    await act(async () => void allOff[0].click());
    await dom.wait(50);
    expect(calls.map(({ domain, service, entity_id }) => ({ domain, service, entity_id }))).toEqual([
      { domain: "light", service: "turn_off", entity_id: ["light.loose_a", "light.loose_b"] },
      { domain: "switch", service: "turn_off", entity_id: ["switch.heater"] },
    ]);
  });

  test("a lock that never moves after Lock: Not confirmed on its tile and in its details", async () => {
    const settles = catchSettles();
    try {
      await mountPage();
      const open = () => group()!.querySelector<HTMLElement>('[data-tile-open][aria-label="Back door"]')!;
      const tile = () => open().closest("[data-tile]")!;
      const lock = Array.from(tile().querySelectorAll("button")).find((b) => b.textContent?.trim() === en.homeAutomation.lock)!;
      await act(async () => void lock.click());
      await dom.wait(50);
      expect(calls).toMatchObject([{ domain: "lock", service: "lock", entity_id: "lock.back" }]);
      expect(tile().textContent).toContain(en.homeAutomation.lockState.locking);
      expect(tile().textContent).not.toContain(en.homeAutomation.notConfirmed);
      expect(settles.count()).toBe(1);
      await act(async () => settles.runOut());
      expect(tile().textContent).toContain(en.homeAutomation.notConfirmed);
      await act(async () => void open().click());
      await dom.wait(50);
      expect(dom.document.querySelector('[role="dialog"]')?.textContent).toContain(en.homeAutomation.notConfirmed);
    } finally {
      settles.restore();
    }
  });
});
