import { test, expect } from "@playwright/test";
import { NextRequest } from "next/server";
import { GET } from "../src/app/api/realtime/route";
import { RealtimeHub } from "../src/lib/realtime/hub";
import { SESSION_ROW, STUB_FAMILY, installRouteDbStub, routeDbAnswer, stubCookie } from "./helpers/route-db-stub";

/**
 * What GET /api/realtime puts on a screen's stream beside the row changes
 * (#908): how long ago each table changed, once, on connecting, and the
 * presence sensor of the screen's own device, never another's.
 */

installRouteDbStub();

const holder = globalThis as unknown as { __tiedenwerkRealtimeHub?: RealtimeHub };
const realHub = holder.__tiedenwerkRealtimeHub;
const realFetch = globalThis.fetch;
let hub: RealtimeHub;
let notify: (payload: string) => void;
let abort: AbortController;

/** The process's hub, on a connection the test drives; `refused` never gets one. */
function useHub(refused = false) {
  hub = holder.__tiedenwerkRealtimeHub = new RealtimeHub(async (handlers) => {
    if (refused) await new Promise(() => {});
    notify = handlers.onNotify;
    return { ping: async () => {}, end: async () => {} };
  });
}

test.beforeEach(() => {
  abort = new AbortController();
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const answer = routeDbAnswer(input, init);
    if (!answer) throw new Error("unexpected request");
    return answer;
  }) as typeof fetch;
});
test.afterEach(() => {
  abort.abort();
  globalThis.fetch = realFetch;
  if (realHub) holder.__tiedenwerkRealtimeHub = realHub;
  else delete holder.__tiedenwerkRealtimeHub;
});

/** Opens a stream; `events()` is what has arrived on it so far, in order. */
async function open() {
  const response = await GET(new NextRequest("http://localhost/api/realtime", { headers: { cookie: stubCookie }, signal: abort.signal }));
  expect(response.status).toBe(200);
  let text = "";
  void (async () => {
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    for (let part = await reader.read(); !part.done; part = await reader.read()) text += part.value;
  })().catch(() => {});
  return async () => {
    await new Promise((r) => setTimeout(r, 20));
    return [...text.matchAll(/event: (\w+)\ndata: (.*)\n\n/g)].map(([, name, data]) => ({ name, data: JSON.parse(data) }));
  };
}
const change = (family: string, table: string) =>
  notify(JSON.stringify({ table, op: "UPDATE", family_id: family, new: { id: "x" }, old: { id: "x" } }));

test("a new stream says right after the build which of the family's tables changed lately", async () => {
  useHub();
  // Listening since the first screen connected.
  hub.subscribe(STUB_FAMILY, () => {});
  await new Promise((r) => setTimeout(r, 0));
  change(STUB_FAMILY, "notes");
  change("c1a0de00-5e55-4000-8000-0000000fa002", "todos");

  const events = await (await open())();
  expect(events.map((e) => e.name)).toEqual(["build", "recent"]);
  expect(Object.keys(events[1].data.tables)).toEqual(["notes"]);
  expect(events[1].data.coversMs).toBeGreaterThanOrEqual(0);
});

test("a server that is not listening itself says nothing about it", async () => {
  useHub(true);
  expect((await (await open())()).map((e) => e.name)).toEqual(["build"]);
});

test("a stream carries its own device's sensor and no other device's", async () => {
  useHub();
  const events = await open();
  const presence = async () => (await events()).filter((e) => e.name === "presence");
  hub.announcePresence("c1a0de00-5e55-4000-8000-0000000fa0d2");
  expect(await presence()).toEqual([]);
  hub.announcePresence(SESSION_ROW.device_id);
  expect(await presence()).toEqual([{ name: "presence", data: {} }]);
});
