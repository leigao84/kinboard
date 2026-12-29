import { test, expect } from "@playwright/test";
import { act, createElement, Fragment, type ComponentProps, type ReactNode } from "react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import en from "../messages/en.json";
import { useFamilyStore } from "../src/stores/family-store";
import { OPTIMISTIC_SETTLE_MS } from "../src/lib/home-assistant-optimism";
import { domRender, type DomRender } from "./helpers/dom-render";
import type { Family } from "../src/types/database";
import type { HAEntity, HAServiceCall } from "../src/types/home-assistant";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { serviceErrorFrom } from "../src/lib/ha/service-error";

/*
  useEntityAction: the room screen's action machinery, as one hook a tile can
  share. A tap flips the tile at once, then one of three exits takes the guess
  away again: the poll's reading moves (its `last_changed` included), the call
  fails, or OPTIMISTIC_SETTLE_MS passes with neither. A §6 action asks first
  and guesses nothing until it is confirmed.

  Rendered for real in jsdom against a stubbed services endpoint; the settle
  timer is the only timeout of its length, so it is caught and fired by hand
  rather than waited out.
*/

const FAMILY = "fam-entity-action";
const failedWords = en.homeAutomation.controlFailed;

const entity = (id: string, state: string, changedAt = "2026-12-07T10:00:00Z"): HAEntity => ({
  entity_id: id,
  domain: id.split(".")[0],
  name: id,
  state,
  attributes: { friendly_name: id },
  last_changed: changedAt,
});
const statesOf = (...list: HAEntity[]) => new Map(list.map((e) => [e.entity_id, e]));

type Action = ReturnType<typeof import("../src/hooks/use-entity-action").useEntityAction>;

test.describe("useEntityAction", () => {
  let dom: DomRender;
  let client: QueryClient;
  let calls: HAServiceCall[];
  let serviceStatus: number;
  let failures: string[];
  let failureIds: unknown[];
  let refusal: { status: number; body: unknown } | null;
  let settles: Array<() => void>;
  let action: Action;
  let Probe: (props: { states: ReadonlyMap<string, HAEntity> }) => ReactNode;
  const realFetch = globalThis.fetch;
  const realError = toast.error;
  const realSetTimeout = globalThis.setTimeout;
  const intlProps: Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> = {
    locale: "en",
    messages: en,
    timeZone: "UTC",
  };

  test.beforeEach(async () => {
    calls = [];
    serviceStatus = 200;
    failures = [];
    failureIds = [];
    refusal = null;
    settles = [];
    useFamilyStore.setState({ family: { id: FAMILY, name: "Test" } as Family });
    (toast as { error: unknown }).error = (message: unknown, options?: { id?: unknown }) => {
      failures.push(String(message));
      failureIds.push(options?.id);
      return 0;
    };
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
      const url = String(input);
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
      if (url.startsWith("/api/homeassistant/services")) {
        calls.push(JSON.parse(String(init?.body)) as HAServiceCall);
        if (refusal) return json(refusal.body, refusal.status);
        return serviceStatus === 200
          ? json({ success: true })
          : json({ error: `Service call failed: ${serviceStatus}` }, serviceStatus);
      }
      return json({ error: "not stubbed" }, 404);
    }) as typeof fetch;
    // The settle is caught, not waited out: nothing else here waits that long.
    globalThis.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => {
      if (ms === OPTIMISTIC_SETTLE_MS) {
        let live = true;
        settles.push(() => live && fn());
        return { cancel: () => (live = false) } as unknown as ReturnType<typeof setTimeout>;
      }
      return realSetTimeout(fn, ms, ...rest);
    }) as typeof setTimeout;

    client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    dom = await domRender();
    // Radix decides at load time whether layout effects run; without a
    // document then, the confirmation's portal never mounts. Load it again.
    for (const key of Object.keys(require.cache)) {
      if (/[\\/]@radix-ui[\\/]|[\\/]src[\\/](components|hooks)[\\/]/.test(key)) delete require.cache[key];
    }
    const { useEntityAction } = require("../src/hooks/use-entity-action") as typeof import("../src/hooks/use-entity-action");
    Probe = function Probe({ states }) {
      action = useEntityAction(states);
      return createElement(
        Fragment,
        null,
        createElement("pre", { "data-probe": "light.a" }, action.displayState("light.a") ?? "none"),
        createElement("pre", { "data-probe": "light.b" }, action.displayState("light.b") ?? "none"),
        createElement("pre", { "data-probe": "lock.door" }, action.displayState("lock.door") ?? "none"),
        action.dialog,
      );
    };
  });

  test.afterEach(async () => {
    await dom.render(null);
    await dom.wait(10);
    dom.close();
    client.clear();
    globalThis.fetch = realFetch;
    globalThis.setTimeout = realSetTimeout;
    (toast as { error: unknown }).error = realError;
    useFamilyStore.setState({ family: null });
  });

  const mount = (states: ReadonlyMap<string, HAEntity>) =>
    dom.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(
          NextIntlClientProvider,
          intlProps as ComponentProps<typeof NextIntlClientProvider>,
          createElement(Probe, { states }),
        ),
      ),
    );
  const shown = (id: string) => dom.document.querySelector(`[data-probe="${id}"]`)?.textContent;
  const until = async (ready: () => boolean) => {
    for (let waited = 0; !ready() && waited < 2_000; waited += 25) await dom.wait(25);
  };
  const turnOn = { domain: "light", service: "turn_on", entity_id: "light.a" };
  const unlock = { domain: "lock", service: "unlock", entity_id: "lock.door" };
  const dialogButton = (text: string) =>
    Array.from(dom.document.querySelectorAll('[role="alertdialog"] button')).find(
      (b) => b.textContent?.trim() === text,
    ) as HTMLButtonElement | undefined;

  test("a tap shows the expected state at once, before the call has answered", async () => {
    await mount(statesOf(entity("light.a", "off")));
    expect(shown("light.a")).toBe("off");
    let fired: Promise<boolean> | undefined;
    await act(async () => {
      fired = action.run("light.a", "on", turnOn, "Lamp");
    });
    expect(shown("light.a")).toBe("on");
    expect(await fired).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject(turnOn);
  });

  test("the poll moving takes the guess away — last_changed counts, not only the state", async () => {
    await mount(statesOf(entity("light.a", "off")));
    await act(async () => void (await action.run("light.a", "on", turnOn, "Lamp")));
    expect(shown("light.a")).toBe("on");
    // Off, and off again, but it moved in between: the poll is the truth now.
    await mount(statesOf(entity("light.a", "off", "2026-12-07T10:00:03Z")));
    await until(() => shown("light.a") === "off");
    expect(shown("light.a")).toBe("off");
  });

  test("a call Home Assistant refuses reverts the tile and says so once", async () => {
    serviceStatus = 500;
    await mount(statesOf(entity("light.a", "off")));
    let fired: boolean | undefined;
    await act(async () => {
      fired = await action.run("light.a", "on", turnOn, "Lamp");
    });
    expect(fired).toBe(false);
    expect(shown("light.a")).toBe("off");
    expect(failures).toEqual([failedWords]);
  });

  test("a 200 that changes nothing reverts when the settle passes", async () => {
    await mount(statesOf(entity("light.a", "off")));
    await act(async () => void (await action.run("light.a", "on", turnOn, "Lamp")));
    expect(shown("light.a")).toBe("on");
    expect(settles).toHaveLength(1);
    await act(async () => settles[0]());
    expect(shown("light.a")).toBe("off");
  });

  test("a §6 action guesses nothing while it asks, and a cancel sends nothing", async () => {
    await mount(statesOf(entity("lock.door", "locked")));
    let fired: Promise<boolean> | undefined;
    await act(async () => {
      fired = action.run("lock.door", "unlocking", unlock, "Front door");
    });
    await until(() => dialogButton(en.common.cancel) !== undefined);
    expect(dialogButton(en.common.cancel), "the confirmation is up").toBeDefined();
    expect(shown("lock.door"), "no guess under an open question").toBe("locked");
    await act(async () => dialogButton(en.common.cancel)!.click());
    expect(await fired).toBe(false);
    expect(calls).toEqual([]);
    expect(shown("lock.door")).toBe("locked");
    expect(settles).toHaveLength(0);
  });

  test("a confirmed §6 action is sent, and only then shown", async () => {
    await mount(statesOf(entity("lock.door", "locked")));
    let fired: Promise<boolean> | undefined;
    await act(async () => {
      fired = action.run("lock.door", "unlocking", unlock, "Front door");
    });
    await until(() => dialogButton(en.homeAutomation.unlock) !== undefined);
    expect(shown("lock.door")).toBe("locked");
    await act(async () => dialogButton(en.homeAutomation.unlock)!.click());
    expect(await fired).toBe(true);
    await until(() => shown("lock.door") === "unlocking");
    expect(shown("lock.door")).toBe("unlocking");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject(unlock);
  });

  test.describe("a lock or alarm command", () => {
    const lock = { domain: "lock", service: "lock", entity_id: "lock.door" };
    let fired: Promise<boolean> | undefined;
    const tapLock = () => act(async () => void (await action.run("lock.door", "locking", lock, "Front door")));

    test("reads Locking until Home Assistant says Locked", async () => {
      await mount(statesOf(entity("lock.door", "unlocked")));
      await tapLock();
      expect(shown("lock.door")).toBe("locking");
      expect(action.unconfirmed("lock.door")).toBe(false);
      await mount(statesOf(entity("lock.door", "locked", "2026-12-07T10:00:03Z")));
      await until(() => shown("lock.door") === "locked");
      expect(shown("lock.door")).toBe("locked");
      expect(settles).toHaveLength(1);
      await act(async () => settles[0]());
      expect(action.unconfirmed("lock.door")).toBe(false);
    });

    test("nothing moves within the settle: the old reading, marked not confirmed until it moves", async () => {
      await mount(statesOf(entity("lock.door", "unlocked")));
      await tapLock();
      await act(async () => settles[0]());
      expect(shown("lock.door")).toBe("unlocked");
      expect(action.unconfirmed("lock.door")).toBe(true);
      // The same reading polled again confirms nothing.
      await mount(statesOf(entity("lock.door", "unlocked")));
      expect(action.unconfirmed("lock.door")).toBe(true);
      // Late, but there.
      await mount(statesOf(entity("lock.door", "locked", "2026-12-07T10:01:00Z")));
      await until(() => !action.unconfirmed("lock.door"));
      expect(action.unconfirmed("lock.door")).toBe(false);
      expect(shown("lock.door")).toBe("locked");
    });

    test("a second try starts over, and a refusal is not left as not confirmed", async () => {
      await mount(statesOf(entity("lock.door", "unlocked")));
      await tapLock();
      await act(async () => settles[0]());
      serviceStatus = 500;
      await tapLock();
      expect(action.unconfirmed("lock.door")).toBe(false);
      expect(shown("lock.door")).toBe("unlocked");
    });

    test("locking a locked door waits for nothing", async () => {
      await mount(statesOf(entity("lock.door", "locked")));
      await tapLock();
      expect(calls).toHaveLength(1);
      expect(shown("lock.door")).toBe("locked");
      expect(settles).toHaveLength(0);
    });

    test("Lock right after Unlock reads Locking, and a door that never moved is simply Locked", async () => {
      await mount(statesOf(entity("lock.door", "locked")));
      await act(async () => void (fired = action.run("lock.door", "unlocking", unlock, "Front door")));
      await until(() => dialogButton(en.homeAutomation.unlock) !== undefined);
      await act(async () => dialogButton(en.homeAutomation.unlock)!.click());
      await until(() => shown("lock.door") === "unlocking");
      expect(await fired).toBe(true);
      await tapLock();
      expect(shown("lock.door")).toBe("locking");
      await act(async () => settles.at(-1)!());
      expect(shown("lock.door")).toBe("locked");
      expect(action.unconfirmed("lock.door")).toBe(false);
    });

    test("a command with no state to wait for clears the old mark", async () => {
      await mount(statesOf(entity("lock.door", "unlocked")));
      await tapLock();
      await act(async () => settles[0]());
      expect(action.unconfirmed("lock.door")).toBe(true);
      await act(async () => void (await action.run("lock.door", null, { ...lock, service: "refresh" }, "Front door")));
      expect(action.unconfirmed("lock.door")).toBe(false);
    });

    test("a lamp that did nothing is not marked", async () => {
      await mount(statesOf(entity("light.a", "off")));
      await act(async () => void (await action.run("light.a", "on", turnOn, "Lamp")));
      await act(async () => settles[0]());
      expect(action.unconfirmed("light.a")).toBe(false);
    });
  });

  test("an entity with no reading and no guess shows nothing, never a state", async () => {
    await mount(statesOf(entity("light.a", "unavailable")));
    expect(shown("light.a")).toBe("none");
    expect(shown("lock.door")).toBe("none");
  });

  /*
    §6 asks about a gas valve, never a water one. The tiles name no entity at
    mount, so the runner reads the polled attributes for each call; before,
    it had none and every valve asked.
  */
  const valve = (id: string, deviceClass: string): HAEntity => ({
    ...entity(id, "closed"),
    attributes: { friendly_name: id, device_class: deviceClass, supported_features: 3 },
  });
  const openValve = (id: string) => ({ domain: "valve", service: "open_valve", entity_id: id });

  test("a water valve opens on one tap: no question, one call, the guess at once", async () => {
    await mount(statesOf(valve("valve.garden", "water")));
    let fired: Promise<boolean> | undefined;
    await act(async () => {
      fired = action.run("valve.garden", "open", openValve("valve.garden"), "Garden");
    });
    expect(await fired).toBe(true);
    expect(dom.document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject(openValve("valve.garden"));
  });

  test("a gas valve asks first, and a cancel sends nothing", async () => {
    await mount(statesOf(valve("valve.boiler", "gas")));
    let fired: Promise<boolean> | undefined;
    await act(async () => {
      fired = action.run("valve.boiler", "open", openValve("valve.boiler"), "Boiler");
    });
    await until(() => dialogButton(en.common.cancel) !== undefined);
    expect(dialogButton(en.common.cancel), "the confirmation is up").toBeDefined();
    await act(async () => dialogButton(en.common.cancel)!.click());
    expect(await fired).toBe(false);
    expect(calls).toEqual([]);
  });

  test("a valve the poll does not carry asks: not knowing is the safe side", async () => {
    await mount(statesOf());
    let fired: Promise<boolean> | undefined;
    await act(async () => {
      fired = action.run("valve.unknown", "open", openValve("valve.unknown"), "Valve");
    });
    await until(() => dialogButton(en.common.cancel) !== undefined);
    expect(dialogButton(en.common.cancel)).toBeDefined();
    await act(async () => dialogButton(en.common.cancel)!.click());
    expect(await fired).toBe(false);
    expect(calls).toEqual([]);
  });

  /*
    "All off": one service call for several lights, a guess for each. One
    call, so Home Assistant runs it as one and one unreachable bulb cannot
    stop the rest; one toast when it fails, and every guess dropped with it.
  */
  const allOff = { domain: "light", service: "turn_off", entity_id: ["light.a", "light.b"] };

  test("runMany sends one call for every id and shows each expected state at once", async () => {
    await mount(statesOf(entity("light.a", "on"), entity("light.b", "on")));
    let fired: Promise<boolean> | undefined;
    await act(async () => {
      fired = action.runMany(["light.a", "light.b"], "off", allOff, "Kitchen");
    });
    expect(shown("light.a")).toBe("off");
    expect(shown("light.b")).toBe("off");
    expect(await fired).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject(allOff);
  });

  test.describe("a refusal says why, in the one failure toast", () => {
    const refuse = async (body: unknown) => {
      refusal = { status: 403, body };
      await mount(statesOf(entity("light.a", "off")));
      let fired: boolean | undefined;
      await act(async () => {
        fired = await action.run("light.a", "on", turnOn, "Lamp");
      });
      expect(fired).toBe(false);
      expect(failureIds).toEqual(["ha-control-failed"]);
      return failures;
    };

    test("a car with control off is named, with where to switch it on", async () => {
      expect(await refuse({ error: "VEHICLE_CONTROL_OFF", vehicle: "Model Y" })).toEqual([
        en.homeAutomation.controlFailedVehicleOff.replace("{name}", "Model Y"),
      ]);
      expect(failures[0]).toContain("Model Y");
    });

    test("a car the server did not name is 'this car'", async () => {
      expect(await refuse({ error: "VEHICLE_CONTROL_OFF" })).toEqual([en.homeAutomation.controlFailedVehicleOffUnnamed]);
    });

    for (const code of ["SERVICE_NOT_ALLOWED", "GROUP_SERVICES_REFUSED"]) {
      test(`${code} is a plain "screens can't send that"`, async () => {
        expect(await refuse({ error: code })).toEqual([en.homeAutomation.controlFailedNotAllowed]);
      });
    }

    test("anything else keeps the general words", async () => {
      expect(await refuse({ error: "Forbidden" })).toEqual([failedWords]);
    });
  });

  test("runMany refused: every guess goes and the toast says so once", async () => {
    serviceStatus = 500;
    await mount(statesOf(entity("light.a", "on"), entity("light.b", "on")));
    let fired: boolean | undefined;
    await act(async () => {
      fired = await action.runMany(["light.a", "light.b"], "off", allOff, "Kitchen");
    });
    expect(fired).toBe(false);
    expect(shown("light.a")).toBe("on");
    expect(shown("light.b")).toBe("on");
    expect(calls).toHaveLength(1);
    expect(failures).toEqual([failedWords]);
  });
});

test.describe("a refusal's body, read", () => {
  test("only a string is an error code; anything else is the generic failure", () => {
    for (const body of [null, undefined, {}, { error: 42 }, { error: { code: "VEHICLE_CONTROL_OFF" } }, { error: ["x"] }, { error: "" }, "text"]) {
      const error = serviceErrorFrom(body);
      expect(typeof error.code, JSON.stringify(body)).toBe("string");
      expect(error.code, JSON.stringify(body)).toBe("Service call failed");
      expect(error.vehicle).toBeNull();
    }
  });

  test("a string code and a string car name are kept", () => {
    const error = serviceErrorFrom({ error: "VEHICLE_CONTROL_OFF", vehicle: "Model Y" });
    expect(error.code).toBe("VEHICLE_CONTROL_OFF");
    expect(error.vehicle).toBe("Model Y");
    expect(serviceErrorFrom({ error: "SERVICE_NOT_ALLOWED", vehicle: { name: "x" } }).vehicle).toBeNull();
  });

  test("the service hook reads a refusal through it", () => {
    const hook = readFileSync(join(__dirname, "..", "src", "hooks", "use-home-assistant.ts"), "utf8");
    expect(hook).toContain("throw serviceErrorFrom(await response.json().catch(() => null));");
  });
});
