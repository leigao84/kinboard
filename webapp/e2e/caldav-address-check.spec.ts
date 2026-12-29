import { test, expect } from "@playwright/test";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { discoverCaldavCalendars } from "../src/lib/caldav-client";
import { BlockedAddressError, caldavFetch, isBlockedAddressError } from "../src/lib/safe-fetch";

/**
 * A CalDAV server may be on the home network or on this machine; a link-local
 * address (where no calendar lives) is refused, typed in or reached through a
 * redirect, before anything is sent. The same check an ICS feed gets.
 */

const realFetch = globalThis.fetch;
const connection = (serverUrl: string) => ({ serverUrl, username: "claude", password: "claude-secret" });
test.afterEach(() => { globalThis.fetch = realFetch; });

async function listener(answer: (path: string) => { status: number; location?: string }) {
  const seen: Array<{ method: string; path: string; body: string; auth?: string }> = [];
  const server: Server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ method: req.method!, path: req.url!, body, auth: req.headers.authorization });
      const { status, location } = answer(req.url!);
      res.writeHead(status, location ? { location } : {}).end();
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { server, seen, origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

test("a link-local server address is refused before a request is made", async () => {
  let requests = 0;
  globalThis.fetch = (async () => { requests++; return new Response("", { status: 404 }); }) as typeof fetch;
  for (const host of ["169.254.169.254", "169.254.1.1:5232", "[fe80::1]", "[::ffff:169.254.169.254]"]) {
    const error = await discoverCaldavCalendars(connection(`http://${host}/dav/`)).then(() => null, (e: unknown) => e);
    expect(isBlockedAddressError(error), `${host}: ${error}`).toBe(true);
    expect(String(error)).not.toContain("claude-secret");
  }
  expect(requests).toBe(0);
});

test("the home network and this machine are not refused", async () => {
  const asked: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => { asked.push(String(input)); return new Response("", { status: 207 }); }) as typeof fetch;
  for (const host of ["192.168.178.20:5232", "10.0.0.5", "172.16.3.4", "100.64.0.9", "[fd12:3456::1]", "127.0.0.1:5232"]) {
    await caldavFetch(`http://${host}/dav/`, { method: "PROPFIND" });
  }
  expect(asked).toHaveLength(6);
});

test("a redirect to a link-local address is not followed", async () => {
  const dav = await listener(() => ({ status: 301, location: "http://169.254.169.254/latest/" }));
  try {
    await expect(caldavFetch(`${dav.origin}/dav/`, { method: "PROPFIND" })).rejects.toBeInstanceOf(BlockedAddressError);
    expect(dav.seen).toHaveLength(1);
  } finally {
    dav.server.close();
  }
});

test("a redirect on the server keeps the request's method, body and login, and can be handed back", async () => {
  const dav = await listener((path) => (path === "/old/" ? { status: 301, location: "/dav/" } : { status: 207 }));
  try {
    const init = { method: "PROPFIND", body: "<propfind/>", headers: new Headers({ authorization: "Basic Yzpj" }) };
    const response = await caldavFetch(`${dav.origin}/old/`, init);
    expect(response.url).toBe(`${dav.origin}/dav/`);
    expect(dav.seen).toEqual(["/old/", "/dav/"].map((path) => ({ method: "PROPFIND", path, body: "<propfind/>", auth: "Basic Yzpj" })));
    expect((await caldavFetch(`${dav.origin}/old/`, { ...init, redirect: "manual" })).status).toBe(301);
  } finally {
    dav.server.close();
  }
});
