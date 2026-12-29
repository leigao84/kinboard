import { test, expect } from "@playwright/test";
import { NextRequest } from "next/server";
import { createElement, type ComponentProps } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import { GET } from "../src/app/api/homeassistant/contact/route";
import { CONTACT_RETRY_MS, CONTACT_SAVE_MS, forgetHaContact, haContactLost, haLastReached, noteHaContact, type ContactStore } from "../src/lib/ha/contact";
import { useFamilyStore } from "../src/stores/family-store";
import { SESSION_ROW, STUB_FAMILY, installRouteDbStub, routeDbAnswer, stubCookie } from "./helpers/route-db-stub";
import { domRender } from "./helpers/dom-render";
import type { Family } from "../src/types/database";
import de from "../messages/de.json";

/**
 * When Home Assistant last answered (#904): noted by whoever talks to it, kept
 * in the database over a restart, and said where a page says that it does not
 * answer.
 */

installRouteDbStub();
const realFetch = globalThis.fetch;
test.afterEach(() => {
  globalThis.fetch = realFetch;
  useFamilyStore.setState({ family: null });
});

let n = 0;
const family = () => `c0000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;

function store(stored: number | null = null) {
  const saves: number[] = [];
  const s: ContactStore & { broken: boolean } = {
    broken: false,
    save: async (_f, at) => {
      if (s.broken) throw new Error("no database");
      saves.push(at);
    },
    load: async () => stored,
    remove: async () => {
      stored = null;
    },
  };
  return { s, saves };
}

test("the exact time is known at once, the database hears of it every few minutes and when the contact is lost", async () => {
  const id = family();
  const { s, saves } = store();
  const start = 1_000_000_000_000;
  noteHaContact(id, start, s);
  for (let i = 1; i <= 20; i++) noteHaContact(id, start + i * 10_000, s);
  expect(saves).toEqual([start]);
  expect(await haLastReached(id, s)).toBe(start + 200_000);
  noteHaContact(id, start + CONTACT_SAVE_MS, s);
  noteHaContact(id, start + CONTACT_SAVE_MS + 5_000, s);
  haContactLost(id, s);
  haContactLost(id, s);
  expect(saves).toEqual([start, start + CONTACT_SAVE_MS, start + CONTACT_SAVE_MS + 5_000]);
});

test("after a restart the stored time stands; a failed save is made up for; a disconnect forgets it", async () => {
  const id = family();
  const { s, saves } = store(123_000);
  expect(await haLastReached(id, s)).toBe(123_000);
  s.broken = true;
  noteHaContact(id, 5_000_000, s);
  await new Promise((r) => setTimeout(r, 0));
  s.broken = false;
  noteHaContact(id, 5_000_000 + CONTACT_RETRY_MS, s);
  expect(saves).toEqual([5_000_000 + CONTACT_RETRY_MS]);
  await forgetHaContact(id, s);
  expect(await haLastReached(id, s)).toBeNull();
});

test("a database that does not answer is asked once a minute, however much Home Assistant says", async () => {
  const id = family();
  const { s } = store();
  let tries = 0;
  s.save = async () => {
    tries++;
    throw new Error("no database");
  };
  const start = 1_000_000_000_000;
  // Fifty messages a second for two and a half minutes.
  for (let ms = 0; ms < 150_000; ms += 20) {
    noteHaContact(id, start + ms, s);
    if (ms % 1_000 === 0) await new Promise((r) => setTimeout(r, 0));
  }
  expect(tries).toBe(3);
  await new Promise((r) => setTimeout(r, 0));
  // The last time before an outage is worth one more try, not one per reading that fails.
  for (let i = 0; i < 5; i++) {
    haContactLost(id, s);
    await new Promise((r) => setTimeout(r, 0));
  }
  expect(tries).toBe(4);
});

test("the route answers a signed-in screen of the family, and no other", async () => {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => routeDbAnswer(input, init)!) as typeof fetch;
  const ask = (query: string, cookie = stubCookie) =>
    GET(new NextRequest(`http://localhost/api/homeassistant/contact${query}`, { headers: { cookie } }));
  // Other specs in this process are the same family.
  await forgetHaContact(STUB_FAMILY, store().s);
  expect((await ask(`?family_id=${STUB_FAMILY}`, "")).status).toBe(401);
  expect((await ask("")).status).toBe(400);
  expect((await ask(`?family_id=${SESSION_ROW.device_id}`)).status).toBe(401);
  expect(await (await ask(`?family_id=${STUB_FAMILY}`)).json()).toEqual({ last_reached: null });
  noteHaContact(STUB_FAMILY, Date.parse("2026-12-29T10:00:00Z"));
  expect(await (await ask(`?family_id=${STUB_FAMILY}`)).json()).toEqual({ last_reached: "2026-12-29T10:00:00.000Z" });
});

test("a page that says it does not answer says since when", async () => {
  useFamilyStore.setState({ family: { id: STUB_FAMILY, name: "Test" } as Family });
  let at: string | null = new Date(Date.now() - 26 * 86_400_000).toISOString();
  globalThis.fetch = (async (input: string) =>
    Response.json(String(input).startsWith("/api/homeassistant/contact") ? { last_reached: at } : { value: null, server: "Europe/Berlin" })) as typeof fetch;
  const dom = await domRender();
  try {
    // Not what an earlier spec loaded with another copy of a module it uses.
    for (const key of Object.keys(require.cache)) {
      if (/[\\/]src[\\/](components|hooks)[\\/]/.test(key)) delete require.cache[key];
    }
    const { HaPollNotice } = require("../src/components/home-assistant/ha-poll-notice") as typeof import("../src/components/home-assistant/ha-poll-notice");
    const show = async (tokenRejected: boolean) => {
      await dom.render(
        createElement(
          QueryClientProvider,
          { client: new QueryClient(), key: String(tokenRejected) + at },
          createElement(
            NextIntlClientProvider,
            { locale: "de", messages: de, timeZone: "Europe/Berlin" } as unknown as ComponentProps<typeof NextIntlClientProvider>,
            createElement(HaPollNotice, { tokenRejected, onRetry: () => {}, retrying: false }),
          ),
        ),
      );
      await dom.wait(100);
      return dom.document.querySelector('[role="alert"]')!.textContent!;
    };
    expect(await show(false)).toMatch(/nichts steuern\. Zuletzt erreicht am \d{2}\.\d{2}\.\d{4} um \d{2}:\d{2}\./);
    expect(await show(true)).toMatch(/Zuletzt erreicht am/);
    at = new Date().toISOString();
    expect(await show(false)).toMatch(/Zuletzt erreicht heute um \d{2}:\d{2}\./);
    at = null;
    expect(await show(false)).not.toContain("Zuletzt erreicht");
  } finally {
    await dom.render(null);
    dom.close();
  }
});
