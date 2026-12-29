import { test, expect } from "@playwright/test";
import { NextRequest } from "next/server";
import { STUB_DB, withStubSession } from "./helpers/stub-session";
import { forgetLimits } from "./helpers/forget-limits";
import { PEER_HEADER, peerStamp } from "../src/lib/client-ip";
import { forgetAssistantsEnabled } from "../src/lib/oauth/enabled";
import { GET as authorize } from "../src/app/api/oauth/authorize/route";
import { POST as token } from "../src/app/api/oauth/token/route";
import { POST as register } from "../src/app/api/oauth/register/route";
import { POST as restore } from "../src/app/api/import/route";
import { POST as restoreArchive } from "../src/app/api/import/archive/route";

/**
 * The assistants' OAuth endpoints and both restores count an IPv6 client per
 * /64, as joining does, and pending assistant connections are capped for the
 * whole server. In process; the database is a stub.
 */

withStubSession();
const realFetch = globalThis.fetch;
let pending = 0;

test.beforeEach(() => {
  // Each test uses up a limit of its own; the caps for the whole server are shared with every spec before it.
  forgetLimits();
  forgetAssistantsEnabled();
  pending = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.origin !== STUB_DB) throw new Error(`unexpected request to ${url.hostname}`);
    const table = url.pathname.split("/").pop();
    const method = init?.method ?? "GET";
    if (table === "settings") return Response.json([{ family_id: "f", value: true }]);
    // A server that has a family refuses every restore, after counting it.
    if (table === "families") return new Response(null, { headers: { "content-range": "0-0/1" } });
    if (table === "oauth_clients" && method === "GET") {
      return Response.json([{ client_id: "kbclient_x", client_name: "X", redirect_uris: ["https://x.example/cb"] }]);
    }
    if (table === "oauth_authorization_requests" && method === "POST") {
      pending++;
      return Response.json([{ id: `request-${pending}` }], { status: 201 });
    }
    return Response.json([]);
  }) as typeof fetch;
});
test.afterEach(() => {
  globalThis.fetch = realFetch;
  forgetAssistantsEnabled();
});

const from = (ip: string, path: string, method = "POST") =>
  new NextRequest(`http://localhost:3000${path}`, {
    method,
    body: method === "GET" ? undefined : "{}",
    headers: { [PEER_HEADER]: peerStamp(ip, false) },
  });

const endpoints: [string, number, (ip: string) => Promise<Response>][] = [
  ["authorize", 30, (ip) => authorize(from(ip, "/api/oauth/authorize", "GET"))],
  ["token", 60, (ip) => token(from(ip, "/api/oauth/token"))],
  ["register", 10, (ip) => register(from(ip, "/api/oauth/register"))],
  ["restore", 3, (ip) => restore(from(ip, "/api/import"))],
  ["restore of an archive", 3, (ip) => restoreArchive(from(ip, "/api/import/archive"))],
];
endpoints.forEach(([what, limit, call], n) => {
  test(`${what}: a new address in the same /64 is the same client`, async () => {
    const net = `fd00:db8:0:${n + 1}`;
    for (let i = 1; i <= limit; i++) expect((await call(`${net}::${i.toString(16)}`)).status).not.toBe(429);
    expect((await call(`${net}:1:2:3:4`)).status).toBe(429);
    expect((await call(`fd00:db8:1:${n + 1}::1`)).status).not.toBe(429);
  });
});

test("pending assistant connections are capped for the whole server", async () => {
  const query = new URLSearchParams({
    client_id: "kbclient_x", redirect_uri: "https://x.example/cb", response_type: "code",
    code_challenge: "a".repeat(43), code_challenge_method: "S256", scope: "family:read",
  });
  const connect = (i: number) => authorize(from(`fd00:db8:2:${i.toString(16)}::1`, `/api/oauth/authorize?${query}`, "GET"));
  for (let i = 1; i <= 120; i++) expect((await connect(i)).status).toBe(302);
  expect((await connect(121)).status).toBe(429);
  expect(pending).toBe(120);
});
