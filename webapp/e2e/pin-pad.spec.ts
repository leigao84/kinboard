import { test, expect } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { act, createElement, createRef, type ComponentType, type ReactNode } from "react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import en from "../messages/en.json";
import type { PinDigitsHandle } from "../src/components/settings/pin-digits";
import { useFamilyStore } from "../src/stores/family-store";
import { domRender, type DomRender } from "./helpers/dom-render";

/**
 * The settings PIN's fields and number pad (components/settings/pin-digits.tsx),
 * rendered without a browser: the pad, the real keyboard and paste fill the
 * same fields, a pressed key leaves no trace on the pad, and every place that
 * asks for the PIN takes it from the pad.
 */

const FAMILY = "11111111-1111-1111-1111-111111111111";
const words = en.components.pin;
const realFetch = globalThis.fetch;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

let dom: DomRender;
let client: QueryClient;
let posted: { url: string; body: Record<string, unknown> }[];
let answer: (url: string) => unknown;

test.beforeEach(async () => {
  posted = [];
  answer = () => ({});
  useFamilyStore.setState({ family: { id: FAMILY, name: "Test" } as never });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith("/api/session/token")) return json({ token: "t", expiresAt: 32503680000, session: "ok" });
    if (init?.method === "POST") {
      posted.push({ url, body: JSON.parse(String(init.body)) });
      return json({ error: "pin_invalid" }, 403);
    }
    return json(answer(url));
  }) as typeof fetch;
  dom = await domRender();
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
  globalThis.fetch = realFetch;
  useFamilyStore.setState({ family: null });
});

const show = async (node: ReactNode) => {
  await dom.render(
    createElement(QueryClientProvider, { client },
      createElement(NextIntlClientProvider, { locale: "en", messages: en, timeZone: "UTC" } as never, node)),
  );
  await dom.wait(30);
};
const all = (selector: string) => [...dom.document.querySelectorAll<HTMLElement>(selector)];
const fields = () => all("input[data-pin-digit]") as HTMLInputElement[];
const values = () => fields().map((f) => f.value).join("|");
/** A finger: focus stays where it is, and the click has a detail. */
async function tap(name: string) {
  const key = all('[data-testid="pin-pad"] button').find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name)!;
  expect(key, `key ${name}`).toBeTruthy();
  await act(async () => {
    const down = new dom.window.MouseEvent("mousedown", { bubbles: true, cancelable: true, detail: 1 });
    key.dispatchEvent(down);
    if (!down.defaultPrevented) key.focus();
    key.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
  });
}
const enter = async (pin: string) => {
  for (const digit of pin) await tap(digit);
  await dom.wait(30);
};

test.describe("the fields and the pad", () => {
  const show4 = async (props: Record<string, unknown> = {}) => {
    const { PinDigits } = require("../src/components/settings/pin-digits") as typeof import("../src/components/settings/pin-digits");
    const ref = createRef<PinDigitsHandle>();
    const done: string[] = [];
    await show(createElement(PinDigits, { ref, onComplete: (pin: string) => void done.push(pin), ...props }));
    return { ref, done };
  };

  test("four taps are one PIN; a fifth does nothing; Delete takes the last one back", async () => {
    const { done } = await show4();
    await enter("40");
    expect(values()).toBe("4|0||");
    expect(dom.document.activeElement).toBe(fields()[2]);
    await tap(words.erase);
    expect(values()).toBe("4|||");
    expect(dom.document.activeElement).toBe(fields()[1]);
    expect(done).toEqual([]);
    await enter("711");
    expect(done).toEqual(["4711"]);
    await tap("9");
    expect(values()).toBe("4|7|1|1");
    expect(done).toEqual(["4711"]);
  });

  test("the real keyboard still types, corrects and pastes, also between taps", async () => {
    const { done } = await show4();
    await dom.type(fields()[0], "4");
    expect(dom.document.activeElement).toBe(fields()[1]);
    await tap("7");
    await dom.type(fields()[2], "x");
    expect(values()).toBe("4|7||");
    // A second digit in a filled field replaces the first, from either side.
    await dom.type(fields()[1], "78");
    await dom.type(fields()[1], "98");
    expect(values()).toBe("4|9||");
    const paste = async (text: string) => {
      const event = new dom.window.Event("paste", { bubbles: true, cancelable: true });
      Object.assign(event, { clipboardData: { getData: () => text } });
      await act(async () => void fields()[2].dispatchEvent(event));
    };
    await paste("no digits");
    expect(values()).toBe("4|9||");
    await paste("PIN: 12 34");
    expect(done).toEqual(["1234"]);
  });

  test("digits typed while the focus is on a key of the pad count as well", async () => {
    const { done } = await show4();
    const key = all('[data-testid="pin-pad"] button')[0];
    key.focus();
    const type = (k: string) => act(async () => void key.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })));
    for (const k of ["1", "2", "Backspace", "3", "4", "5"]) await type(k);
    expect(done).toEqual(["1345"]);
  });

  test("while a PIN is checked nothing goes in", async () => {
    const { done } = await show4({ disabled: true });
    await enter("1234");
    expect(values()).toBe("|||");
    expect(done).toEqual([]);
  });

  test("a pressed key leaves nothing to read: not on the pad, not in the spoken line", async () => {
    const seen = new Set<string>();
    for (const digit of ["1", "5", "9"]) {
      const { ref } = await show4();
      await tap(digit);
      const copy = dom.document.getElementById("root")!.cloneNode(true) as HTMLElement;
      for (const field of copy.querySelectorAll("input")) field.removeAttribute("value");
      seen.add(copy.innerHTML);
      expect(dom.document.activeElement).toBe(fields()[1]);
      expect(all("[aria-live]").map((el) => el.textContent)).toEqual([words.entered.replace("{count}", "1")]);
      await act(async () => ref.current!.clear());
    }
    expect(seen.size, "the page looks the same whichever key it was").toBe(1);
    // Neither a hover (it sticks after a tap) nor a fade shows the key once the finger is gone.
    for (const key of all('[data-testid="pin-pad"] button')) expect(key.className).not.toMatch(/hover:|transition|duration/);
  });

  test("a wall screen's own keyboard stays away, and browsers are not offered the PIN to keep", async () => {
    await show4();
    expect(fields().map((f) => [f.type, f.inputMode || f.getAttribute("inputmode"), f.autocomplete])).toEqual(Array(4).fill(["password", "none", "off"]));
  });
});

test.describe("every place that asks takes the PIN from the pad", () => {
  test("a garage or lock action an assistant asked for", async () => {
    const { AssistantActionCard } = require("../src/components/assistant-action-prompt") as typeof import("../src/components/assistant-action-prompt");
    const now = new Date();
    await show(createElement(AssistantActionCard, {
      now,
      request: { id: "r1", client_name: "Helper", description: "open the garage", kind: "device", data: null, expires_at: new Date(now.getTime() + 60_000).toISOString() } as never,
    }));
    const allow = () => all("button").find((b) => b.textContent === en.assistantActions.allow) as HTMLButtonElement;
    await enter("471");
    expect(allow().disabled).toBe(true);
    await enter("1");
    await act(async () => allow().click());
    await dom.wait(50);
    expect(posted.map((p) => p.body.pin)).toEqual(["4711"]);
    // Refused: empty again, for the next try.
    expect(values()).toBe("|||");
    expect(allow().disabled).toBe(true);
  });

  test("deleting the old database", async () => {
    const { OldDatabaseNotice } = require("../src/components/settings/old-database-notice") as typeof import("../src/components/settings/old-database-notice");
    await show(createElement(OldDatabaseNotice, {
      status: { sizeBytes: 1000, fromMajor: 15, toMajor: 17, upgradedAt: null, rollbackOpen: false, rollbackUntil: null, previousVersion: null, interrupted: false } as never,
    }));
    await act(async () => all('[data-testid="old-database-delete"]')[0].click());
    await dom.wait(30);
    await enter("4711");
    await act(async () => (all('[data-old-database-dialog] button[type="submit"]')[0] as HTMLButtonElement).click());
    await dom.wait(50);
    expect(posted).toEqual([{ url: "/api/old-database", body: { pin: "4711" } }]);
    expect(values()).toBe("|||");
  });

  test("an automatic backup", async () => {
    const { ScheduledBackupSection } = require("../src/components/settings/scheduled-backup-section") as { ScheduledBackupSection: ComponentType<{ status: unknown }> };
    await show(createElement(ScheduledBackupSection, {
      status: {
        config: { frequency: "daily", time: "03:00", day: 0, keep: 7, source: "settings" }, running: false, lastSuccess: null, lastFailure: null, newest: null,
        location: { source: "backups", dir: "/backups", sameDiskAsData: false }, backups: [], nextRun: null,
      },
    }));
    await act(async () => all('[data-testid="scheduled-backup-run"]')[0].click());
    await dom.wait(30);
    await enter("4711");
    await act(async () => (all('[data-scheduled-backup-dialog] button[type="submit"]')[0] as HTMLButtonElement).click());
    await dom.wait(50);
    expect(posted).toEqual([{ url: "/api/scheduled-backup", body: { action: "run", pin: "4711" } }]);
  });

  test("letting an assistant in: with the PIN, or with a first one typed twice on the same pad", async () => {
    const { default: ConsentPage } = require("../src/app/oauth/consent/[request]/page") as { default: ComponentType<{ params: Promise<{ request: string }> }> };
    const details = { clientName: "Helper", verified: true, clientHost: "helper.example", redirectHost: "helper.example", loopbackOnly: false, scopes: ["family:read"] };
    const approve = () => all("button").find((b) => b.textContent === en.oauthConsent.approve) as HTMLButtonElement;
    for (const pinSet of [true, false]) {
      client.clear();
      posted = [];
      answer = () => ({ ...details, pinSet });
      const { Suspense } = require("react") as typeof import("react");
      await show(createElement(Suspense, { key: String(pinSet) }, createElement(ConsentPage, { params: Promise.resolve({ request: "q" }) })));
      await dom.wait(100);
      expect(all('[data-testid="pin-pad"]')).toHaveLength(1);
      await enter("4711");
      expect(approve().disabled).toBe(!pinSet);
      if (!pinSet) {
        await enter("4712");
        await tap(words.erase);
        await enter("1");
      }
      await act(async () => approve().click());
      await dom.wait(50);
      expect(posted[0].body).toMatchObject(pinSet ? { pin: "4711" } : { newPin: "4711" });
      // Refused: empty again, so that the pad takes the next try.
      expect(values()).toBe(pinSet ? "|||" : "|||||||");
      expect(dom.document.activeElement).toBe(fields()[0]);
      expect(approve().disabled).toBe(true);
      if (!pinSet) {
        await enter("08150816");
        await act(async () => approve().click());
        await dom.wait(50);
        expect(posted, "two that differ are not sent").toHaveLength(1);
        expect(dom.document.querySelector('[role="alert"]')!.textContent).toBe(en.oauthConsent.pinMismatch);
        expect(values()).toBe("|||||||");
        expect(dom.document.activeElement).toBe(fields()[0]);
      }
      await enter(pinSet ? "0815" : "08150815");
      await act(async () => approve().click());
      await dom.wait(50);
      expect(posted[1].body).toMatchObject(pinSet ? { pin: "0815" } : { newPin: "0815" });
    }
  });

  // architecture rule: only PinDigits has the PIN's fields. A prompt added later with a field of its own would have no pad, and no rendered test would know of it.
  test("no other field in the app asks for it", () => {
    const src = join(process.cwd(), "src");
    const own = (readdirSync(src, { recursive: true }) as string[])
      .filter((f) => f.endsWith(".tsx"))
      .filter((f) => (readFileSync(join(src, f), "utf8").match(/<(?:input|Input)\b[^]*?\/>/g) ?? []).some((tag) => /type="password"/.test(tag) && /inputMode=/.test(tag)));
    expect(own.map((f) => relative(".", f))).toEqual(["components/settings/pin-digits.tsx"]);
  });
});
