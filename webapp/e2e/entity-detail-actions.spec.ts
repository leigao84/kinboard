import { test, expect } from "@playwright/test";
import { act, createElement, type ComponentProps, type ReactNode } from "react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import en from "../messages/en.json";
import { useFamilyStore } from "../src/stores/family-store";
import { TONE_TOKEN } from "../src/lib/ha/domains";
import { CONTROL_FAILED_TOAST_ID } from "../src/components/home-assistant/dangerous-action-gate";
import { domRender, type DomRender } from "./helpers/dom-render";
import { emptyDatabaseAnswer } from "./helpers/empty-database";
import { detailSheetAtOnce } from "./helpers/on-demand";
import { catchSettles } from "./helpers/settle";
import type { CatalogueItem, Family, Room } from "../src/types/database";
import type { HAEntity, HAServiceCall } from "../src/types/home-assistant";

/*
  The detail sheet's controls act through the surface's own runner
  (`useEntityAction`, handed in as `action`), not a runner of their own.

  Before, the sheet opened from a tile had its own confirmation, its own
  in-flight state and no optimism shared with the tile: turn a lamp off in the
  sheet and the tile behind it went on saying "On" until the next poll, and an
  Unlock asked through a second dialog the surface knew nothing about.

  Two halves, both rendered for real in jsdom:

  - the sheet on its own, over a recording `action`: which service, which
    data and which guess each control hands the runner;
  - the sheet opened from the Home screen's device menu, over stubbed
    endpoints: the tile behind it shows the guess at once, an unlock asks
    once, a refusal is one toast under the shared id.
*/

const FAMILY = "fam-ha-sheet";
const failedWords = en.homeAutomation.controlFailed;
const attrs = en.homeAutomation.entityDetail.attributes;

interface Call {
  family_id?: string;
  domain: string;
  service: string;
  entity_id?: string | string[];
  service_data?: Record<string, unknown>;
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

const state = (id: string, value: string, attributes: Record<string, unknown> = {}): HAEntity => ({
  entity_id: id,
  domain: id.split(".")[0],
  name: id,
  state: value,
  attributes: { friendly_name: id, ...attributes },
  last_changed: "2026-12-07T10:00:00Z",
});

const ROOMS = [room("r-kitchen", "Kitchen", 0), room("r-hall", "Hall", 1)];

const CATALOGUE: CatalogueItem[] = [
  row("c-ceiling", "Ceiling", { entity_id: "light.ceiling", room_id: "r-kitchen", position: 0 }),
  row("c-lock", "Front door", { entity_id: "lock.front", room_id: "r-hall", position: 0 }),
  row("c-blind", "Blind", { entity_id: "cover.blind", room_id: "r-hall", position: 1 }),
  row("c-thermostat", "Thermostat", { entity_id: "climate.hall", room_id: "r-hall", position: 2 }),
];

const LIGHT = state("light.ceiling", "on", { supported_color_modes: ["brightness"], brightness: 128 });
const LOCK = state("lock.front", "locked");
// OPEN | CLOSE | SET_POSITION | STOP
const COVER = state("cover.blind", "open", { supported_features: 15, current_position: 100 });
// TARGET_TEMPERATURE
const CLIMATE = state("climate.hall", "heat", {
  supported_features: 1,
  temperature: 20,
  target_temp_step: 0.5,
  current_temperature: 19,
  hvac_action: "idle",
  hvac_modes: ["heat", "off"],
});
const STATES: HAEntity[] = [LIGHT, LOCK, COVER, CLIMATE];

interface Run {
  entityId: string;
  expected: string | null;
  call: HAServiceCall;
  displayName: string;
}

test.describe("the detail sheet acts through the surface's runner", () => {
  let dom: DomRender;
  let client: QueryClient;
  let mounted = false;
  let calls: Call[];
  let serviceStatus: number;
  let failures: string[];
  let failureIds: Set<string>;
  let polled: HAEntity[];
  const realFetch = globalThis.fetch;
  const realError = toast.error;
  const intlProps: Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> = {
    locale: "en",
    messages: en,
    timeZone: "UTC",
  };

  /** Drops Radix and the app's components from the require cache, so they load against this document. */
  function freshModules() {
    for (const key of Object.keys(require.cache)) {
      if (/[\\/]@radix-ui[\\/]|[\\/]src[\\/](components|hooks)[\\/]/.test(key)) delete require.cache[key];
    }
  }

  async function renderTree(node: ReactNode) {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await dom.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(NextIntlClientProvider, intlProps as ComponentProps<typeof NextIntlClientProvider>, node),
      ),
    );
    await dom.wait(50);
  }

  /** The sheet alone, over a runner that records what it is handed and guesses from `guesses`. */
  async function mountSheet(entity: HAEntity, guesses: Record<string, string> = {}) {
    dom = await domRender();
    mounted = true;
    freshModules();
    const { EntityDetailSheet } = require("../src/components/home-assistant/entity-detail-sheet") as typeof import("../src/components/home-assistant/entity-detail-sheet");
    const runs: Run[] = [];
    const action = {
      run: async (entityId: string, expected: string | null, call: HAServiceCall, displayName: string) => {
        runs.push({ entityId, expected, call, displayName });
        return true;
      },
      displayState: (entityId: string) => guesses[entityId] ?? (entityId === entity.entity_id ? entity.state : undefined),
      unconfirmed: () => false,
    };
    await renderTree(
      createElement(EntityDetailSheet, {
        open: true,
        onOpenChange: () => {},
        entity,
        displayName: "The device",
        action,
      }),
    );
    return runs;
  }

  /** The Home screen's device menu, as a household opens it. */
  async function mountMenu() {
    dom = await domRender();
    mounted = true;
    freshModules();
    detailSheetAtOnce();
    const { FloatingLightsFab } = require("../src/components/floating-lights-fab") as typeof import("../src/components/floating-lights-fab");
    await renderTree(createElement(FloatingLightsFab));
  }

  test.beforeEach(() => {
    calls = [];
    serviceStatus = 200;
    failures = [];
    failureIds = new Set();
    polled = STATES;
    useFamilyStore.setState({ family: { id: FAMILY, name: "Test" } as Family });
    (toast as { error: unknown }).error = (message: unknown, options?: { id?: string }) => {
      failures.push(String(message));
      failureIds.add(options?.id ?? `anonymous-${failures.length}`);
      return 0;
    };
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
        return json({ entities: polled, fetchedAt: "2026-12-07T10:00:05.000Z" });
      }
      if (url.startsWith("/api/homeassistant/services")) {
        calls.push(JSON.parse(String(init?.body)) as Call);
        return serviceStatus === 200
          ? json({ success: true })
          : json({ error: `Service call failed: ${serviceStatus}` }, serviceStatus);
      }
      return emptyDatabaseAnswer(input) ?? json({ error: "not stubbed" }, 404);
    }) as typeof fetch;
  });

  test.afterEach(async () => {
    if (mounted) {
      await dom.render(null);
      await dom.wait(10);
      dom.close();
      client.clear();
      mounted = false;
    }
    globalThis.fetch = realFetch;
    (toast as { error: unknown }).error = realError;
    useFamilyStore.setState({ family: null });
  });

  const click = (el: Element) => act(async () => void (el as HTMLElement).click());
  const until = async (ready: () => boolean) => {
    for (let waited = 0; !ready() && waited < 2_000; waited += 25) await dom.wait(25);
  };
  /** A keyboard step on a slider: Radix commits it at once, as a drag does on release. */
  const key = (el: Element, name: string) =>
    act(async () => {
      el.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: name, bubbles: true }));
    });
  const sheet = () =>
    Array.from(dom.document.querySelectorAll('[role="dialog"]')).find((d) => d.id !== "lights-control-panel")!;
  const button = (root: Element, words: string) =>
    Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent?.trim() === words)!;
  /** The slider under a label in the sheet, by the label's words. */
  const slider = (label: string) => {
    const caption = Array.from(sheet().querySelectorAll("span")).find((s) => s.textContent === label)!;
    return caption.closest("div.flex-col")!.querySelector('[role="slider"]')!;
  };

  test.describe("on its own, over a recording runner", () => {
    test("brightness hands the runner light.turn_on with the brightness, and the guess on", async () => {
      const runs = await mountSheet(LIGHT);
      await key(slider(attrs.brightness), "ArrowRight");
      await dom.wait(20);
      // 50 % → 55 %, i.e. 140 of 255.
      expect(runs).toEqual([
        {
          entityId: "light.ceiling",
          expected: "on",
          call: { domain: "light", service: "turn_on", entity_id: "light.ceiling", service_data: { brightness: 140 } },
          displayName: "The device",
        },
      ]);
    });

    test("Turn off hands the runner light.turn_off and the guess off", async () => {
      const runs = await mountSheet(LIGHT);
      await click(button(sheet(), en.homeAutomation.entityDetail.turnOffButton));
      await dom.wait(20);
      expect(runs.map((r) => [r.expected, r.call])).toEqual([
        ["off", { domain: "light", service: "turn_off", entity_id: "light.ceiling" }],
      ]);
    });

    test("a cover's position hands the runner set_cover_position with the position", async () => {
      const runs = await mountSheet(COVER);
      await key(slider(attrs.current_position), "ArrowLeft");
      await dom.wait(20);
      expect(runs.map((r) => [r.expected, r.call])).toEqual([
        ["open", { domain: "cover", service: "set_cover_position", entity_id: "cover.blind", service_data: { position: 95 } }],
      ]);
    });

    test("Close on a cover hands the runner close_cover and the guess closed", async () => {
      const runs = await mountSheet(COVER);
      await click(button(sheet(), en.homeAutomation.close));
      await dom.wait(20);
      expect(runs.map((r) => [r.expected, r.call])).toEqual([
        ["closed", { domain: "cover", service: "close_cover", entity_id: "cover.blind" }],
      ]);
    });

    test("a thermostat's + hands the runner set_temperature one step up", async () => {
      const runs = await mountSheet(CLIMATE);
      const raise = en.homeAutomation.entityDetail.stepUpAria.replace("{label}", attrs.temperature);
      await click(sheet().querySelector(`button[aria-label="${raise}"]`)!);
      await dom.wait(20);
      expect(runs.map((r) => [r.expected, r.call])).toEqual([
        [null, { domain: "climate", service: "set_temperature", entity_id: "climate.hall", service_data: { temperature: 20.5 } }],
      ]);
    });

    test("the sheet reads the runner's guess, not only the poll", async () => {
      await mountSheet(LIGHT, { "light.ceiling": "off" });
      const card = sheet().querySelector(".text-2xl")!;
      expect(card.textContent).toBe(en.homeAutomation.entityState.off);
      // The controls too: Turn off is the filled half, Turn on the outlined one.
      expect(button(sheet(), en.homeAutomation.entityDetail.turnOffButton).className).toContain("text-primary-foreground");
      expect(button(sheet(), en.homeAutomation.entityDetail.turnOnButton).className).not.toContain("text-primary-foreground");
    });

    test("the header is tinted in the tile's tone", async () => {
      await mountSheet(LIGHT);
      const icon = sheet().querySelector<HTMLElement>("[data-sheet-icon]")!;
      expect(icon.getAttribute("data-tone")).toBe("active");
      expect(icon.style.color).toBe(TONE_TOKEN.active);
      // The reading under it in the same tone, as the tile prints its own.
      expect(sheet().querySelector<HTMLElement>(".text-2xl")!.style.color).toBe(TONE_TOKEN.active);
      await dom.render(null);
      await mountSheetAgain(LOCK);
      const lockIcon = sheet().querySelector<HTMLElement>("[data-sheet-icon]")!;
      expect(lockIcon.getAttribute("data-tone")).toBe("idle");
      expect(lockIcon.style.color).toBe(TONE_TOKEN.idle);
    });

    const note = en.homeAutomation.entityDetail.codeNote;
    for (const [what, entity, shown] of [
      ["a lock with a code", state("lock.front", "locked", { code_format: "^\\d{4}$" }), true],
      ["a lock without one", LOCK, false],
      // ARM_HOME | ARM_AWAY
      ["a panel that disarms by code", state("alarm_control_panel.house", "armed_away", { supported_features: 3, code_format: "number", code_arm_required: false }), true],
      ["a panel that arms by code", state("alarm_control_panel.house", "disarmed", { supported_features: 3, code_format: null, code_arm_required: true }), true],
      ["a panel without codes", state("alarm_control_panel.house", "disarmed", { supported_features: 3, code_format: null, code_arm_required: false }), false],
    ] as const) {
      test(`${what}: ${shown ? "says what its buttons depend on" : "no note"}, and they stay usable`, async () => {
        await mountSheet(entity);
        expect(sheet().textContent?.includes(note)).toBe(shown);
        const words = entity.entity_id.startsWith("lock.") ? en.homeAutomation.unlock : en.homeAutomation.entityDetail.disarmButton;
        // Home Assistant may hold a default code, which the attributes do not tell.
        expect(button(sheet(), words).disabled).toBe(false);
      });
    }

    /** A second sheet in the same document. */
    async function mountSheetAgain(entity: HAEntity) {
      const { EntityDetailSheet } = require("../src/components/home-assistant/entity-detail-sheet") as typeof import("../src/components/home-assistant/entity-detail-sheet");
      await renderTree(
        createElement(EntityDetailSheet, {
          open: true,
          onOpenChange: () => {},
          entity,
          action: { run: async () => true, displayState: () => entity.state, unconfirmed: () => false },
        }),
      );
    }
  });

  test.describe("opened from the Home screen's device menu", () => {
    const fabAria = en.homeAutomation.fab.fabAria;
    const panel = () => dom.document.getElementById("lights-control-panel")!;
    const tileOf = (name: string) =>
      Array.from(panel().querySelectorAll<HTMLElement>("[data-tile]")).find(
        (t) => t.querySelector("[data-tile-open]")?.getAttribute("aria-label") === name,
      )!;
    const alertDialogs = () => dom.document.querySelectorAll('[role="alertdialog"]');

    async function openSheet(name: string) {
      await mountMenu();
      await until(() => dom.document.querySelector(`button[aria-label="${fabAria}"]`) !== null);
      await click(dom.document.querySelector(`button[aria-label="${fabAria}"]`)!);
      await until(() => !!dom.document.getElementById("lights-control-panel")?.querySelector("[data-menu-content]"));
      await click(tileOf(name).querySelector("[data-tile-open]")!);
      await until(() => sheet() !== undefined);
      expect(sheet(), "the detail sheet").toBeTruthy();
    }

    test("Turn off in the sheet turns the tile behind it off at once", async () => {
      await openSheet("Ceiling");
      const toggle = tileOf("Ceiling").querySelector('button[role="switch"]')!;
      expect(toggle.getAttribute("aria-checked")).toBe("true");
      await click(button(sheet(), en.homeAutomation.entityDetail.turnOffButton));
      await dom.wait(20);
      expect(calls).toEqual([{ family_id: FAMILY, domain: "light", service: "turn_off", entity_id: "light.ceiling" }]);
      // The poll still says on; the tile shows the sheet's guess.
      expect(toggle.getAttribute("aria-checked"), "the tile shares the sheet's guess").toBe("false");
      expect(sheet().querySelector(".text-2xl")!.textContent).toBe(en.homeAutomation.entityState.off);
    });

    test("Unlock in the sheet asks once, sends nothing until confirmed, then the tile reads Unlocking…", async () => {
      await openSheet("Front door");
      await click(button(sheet(), en.homeAutomation.unlock));
      await until(() => alertDialogs().length > 0);
      expect(alertDialogs(), "one question, the surface's").toHaveLength(1);
      expect(calls).toEqual([]);
      expect(tileOf("Front door").textContent, "no guess under an open question").toContain(en.homeAutomation.lockState.locked);
      const confirm = Array.from(alertDialogs()[0].querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === en.homeAutomation.unlock,
      )!;
      await click(confirm);
      await until(() => calls.length > 0);
      expect(calls).toEqual([{ family_id: FAMILY, domain: "lock", service: "unlock", entity_id: "lock.front" }]);
      await dom.wait(20);
      expect(tileOf("Front door").textContent).toContain(en.homeAutomation.lockState.unlocking);
    });

    test("Lock in the sheet, and the lock never moves: Not confirmed in the sheet and on the tile behind it", async () => {
      polled = [LIGHT, state("lock.front", "unlocked"), COVER, CLIMATE];
      const settles = catchSettles();
      try {
        await openSheet("Front door");
        await click(button(sheet(), en.homeAutomation.lock));
        await until(() => calls.length > 0);
        await dom.wait(50);
        expect(calls).toMatchObject([{ domain: "lock", service: "lock", entity_id: "lock.front" }]);
        for (const surface of [tileOf("Front door"), sheet()]) {
          expect(surface.textContent).toContain(en.homeAutomation.lockState.locking);
          expect(surface.textContent).not.toContain(en.homeAutomation.notConfirmed);
        }
        expect(settles.count()).toBe(1);
        await act(async () => settles.runOut());
        for (const surface of [tileOf("Front door"), sheet()]) {
          expect(surface.textContent).toContain(en.homeAutomation.lockState.unlocked);
          expect(surface.textContent).toContain(en.homeAutomation.notConfirmed);
        }
      } finally {
        settles.restore();
      }
    });

    for (const [status, code_format, reason] of [
      [400, "^\\d{4}$", "code"],
      [500, "^\\d{4}$", "code"],
      // Not Home Assistant turning the call down for want of a code.
      [502, "^\\d{4}$", "plain"],
      [400, undefined, "plain"],
    ] as const) {
      test(`a lock ${code_format ? "with" : "without"} a code that answers ${status}: the ${reason} toast`, async () => {
        serviceStatus = status;
        polled = [LIGHT, state("lock.front", "locked", { code_format }), COVER, CLIMATE];
        await openSheet("Front door");
        await click(button(sheet(), en.homeAutomation.unlock));
        await until(() => alertDialogs().length > 0);
        await click(
          Array.from(alertDialogs()[0].querySelectorAll("button")).find((b) => b.textContent?.trim() === en.homeAutomation.unlock)!,
        );
        await until(() => failures.length > 0);
        expect(failures).toEqual([
          reason === "code" ? en.homeAutomation.controlFailedCode.replace("{name}", "Front door") : failedWords,
        ]);
      });
    }

    test("a refusal from the sheet is one toast under the shared id, and the tile goes back", async () => {
      serviceStatus = 502;
      await openSheet("Ceiling");
      const toggle = tileOf("Ceiling").querySelector('button[role="switch"]')!;
      await click(button(sheet(), en.homeAutomation.entityDetail.turnOffButton));
      await dom.wait(50);
      expect(calls).toHaveLength(1);
      expect(failures).toEqual([failedWords]);
      expect([...failureIds]).toEqual([CONTROL_FAILED_TOAST_ID]);
      expect(toggle.getAttribute("aria-checked")).toBe("true");
    });
  });
});
