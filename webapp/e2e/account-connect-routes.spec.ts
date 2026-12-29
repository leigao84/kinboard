import { expect, test } from "@playwright/test";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { NextRequest } from "next/server";
import { POST as bringAuth } from "../src/app/api/bring/auth/route";
import { POST as caldavDiscover } from "../src/app/api/caldav/discover/route";
import { POST as icloudTest } from "../src/app/api/icloud/test/route";
import { SESSION_ROW, STUB_FAMILY, installRouteDbStub, routeDbAnswer, rows, stubCookie } from "./helpers/route-db-stub";

/**
 * The three "connect" steps that take an account or an address from the
 * family: the Bring! sign-in, finding a CalDAV server's calendars, and
 * checking a shared iCloud album. What each answers when it works, when the
 * password is wrong and when the other side cannot be reached; that a request
 * for another family is refused before anything is sent; and that no password
 * or token comes back in an answer.
 *
 * The handlers run in process on a stub session. Bring! and iCloud are
 * answered by a stub fetch; the CalDAV client's requests are let through, so its
 * server is a small one on 127.0.0.1.
 */
installRouteDbStub();

const OTHER_FAMILY = "c1a0de00-5e55-4000-8000-0000000fa002";
const PASSWORD = "e2e-right-password";

const realFetch = globalThis.fetch;
const realError = console.error;
const realWarn = console.warn;
const logged: string[] = [];
/** What the outside world was asked, and what it says. */
let asked: { url: string; body: string }[] = [];
let answer: (url: string) => Response = () => new Response(null, { status: 500 });
/** Bodies written to integration_secrets. */
let secrets: unknown[] = [];

test.beforeAll(() => {
  const log = (...args: unknown[]) => void logged.push(args.map((a) => (a instanceof Error ? `${a.stack}` : String(a))).join(" "));
  console.error = log;
  console.warn = log;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const method = init?.method ?? "GET";
    const db = routeDbAnswer(input, init);
    if (db) {
      if (method !== "GET" && url.includes("/integration_secrets")) secrets.push(JSON.parse(String(init?.body)));
      return db;
    }
    // The CalDAV server of these tests is a real listener on this machine.
    if (new URL(url).hostname === "127.0.0.1" || url.includes(".invalid")) return realFetch(input, init);
    asked.push({ url, body: String(init?.body ?? "") });
    return answer(url);
  }) as typeof fetch;
});
test.afterAll(() => {
  globalThis.fetch = realFetch;
  console.error = realError;
  console.warn = realWarn;
});
test.beforeEach(() => {
  asked = [];
  secrets = [];
  logged.length = 0;
});
test.afterEach(() => {
  expect(logged.join("\n"), "a password in the log").not.toContain(PASSWORD);
});

type Handler = (request: NextRequest) => Promise<Response>;
async function call(handler: Handler, body: Record<string, unknown>, cookie: string | null = stubCookie) {
  const res = await handler(
    new NextRequest("http://localhost/api/connect", {
      method: "POST",
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    }),
  );
  const text = await res.text();
  expect(text, "a password in the answer").not.toContain(PASSWORD);
  return { status: res.status, text, body: JSON.parse(text) };
}

test.describe("Bring! sign-in", () => {
  const login = { email: "e2e@example.org", password: PASSWORD, family_id: STUB_FAMILY };

  test("stores the tokens for the family and answers without them", async () => {
    answer = () =>
      Response.json({ uuid: "u1", publicUuid: "p1", email: login.email, name: "E2E", bringListUUID: "l1", access_token: "e2e-access", refresh_token: "e2e-refresh", expires_in: 3600 });
    const res = await call(bringAuth, login);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ uuid: "u1", email: login.email, name: "E2E", defaultListId: "l1", expiresIn: 3600 });
    expect(asked).toHaveLength(1);
    expect(new URLSearchParams(asked[0].body).get("password")).toBe(PASSWORD);
    expect(secrets).toHaveLength(1);
    expect(secrets[0]).toMatchObject({
      family_id: STUB_FAMILY,
      key: "bring_settings",
      value: { credentials: { accessToken: "e2e-access", refreshToken: "e2e-refresh" } },
    });
  });

  test("a wrong password is 401, a Bring! that fails or is unreachable 500, and nothing is stored", async () => {
    answer = () => new Response("no", { status: 401 });
    const wrong = await call(bringAuth, login);
    expect([wrong.status, wrong.body.error]).toEqual([401, "Invalid credentials"]);
    answer = () => new Response("busy", { status: 503 });
    expect((await call(bringAuth, login)).status).toBe(500);
    answer = () => {
      throw new TypeError("fetch failed");
    };
    const down = await call(bringAuth, login);
    expect([down.status, down.body.error]).toEqual([500, "Authentication failed"]);
    expect(asked).toHaveLength(3);
    expect(secrets).toEqual([]);
  });

  test("another family, a missing field or no session is refused before Bring! is asked", async () => {
    expect((await call(bringAuth, { ...login, family_id: OTHER_FAMILY })).status).toBe(401);
    expect((await call(bringAuth, login, null)).status).toBe(401);
    for (const field of ["email", "password", "family_id"]) {
      expect((await call(bringAuth, { ...login, [field]: "" })).status, field).toBe(400);
    }
    expect(asked).toEqual([]);
    expect(secrets).toEqual([]);
  });
});

test.describe("CalDAV discovery", () => {
  let server: Server;
  let base = "";
  let requests = 0;

  const multistatus = (responses: string) =>
    `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/">${responses}</d:multistatus>`;
  const item = (href: string, props: string) =>
    `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
  const calendar = (href: string, name: string, component: string, extra: string) =>
    item(href, `<d:displayname>${name}</d:displayname><d:resourcetype><d:collection/><c:calendar/></d:resourcetype><c:supported-calendar-component-set><c:comp name="${component}"/></c:supported-calendar-component-set>${extra}`);

  test.beforeAll(async () => {
    server = createServer((req, res) => {
      requests++;
      const expected = `Basic ${Buffer.from(`e2e:${PASSWORD}`).toString("base64")}`;
      if (req.headers.authorization !== expected) return void res.writeHead(401).end("Unauthorized");
      let body = "";
      req.on("data", (d) => (body += d));
      req.on("end", () => {
        res.writeHead(207, { "content-type": "application/xml" });
        if (body.includes("current-user-principal")) {
          res.end(multistatus(item("/", "<d:current-user-principal><d:href>/me/</d:href></d:current-user-principal>")));
        } else if (body.includes("calendar-home-set")) {
          res.end(multistatus(item("/me/", "<c:calendar-home-set><d:href>/me/calendars/</d:href></c:calendar-home-set>")));
        } else {
          res.end(multistatus(
            calendar("/me/calendars/family/", "Family", "VEVENT", "<a:calendar-color>#12AB34FF</a:calendar-color>") +
              calendar("/me/calendars/tasks/", "Tasks", "VTODO", ""),
          ));
        }
      });
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  test.afterAll(() => new Promise((done) => server.close(done)));
  test.beforeEach(() => {
    requests = 0;
  });

  const connect = () => ({ family_id: STUB_FAMILY, server_url: `${base}/`, username: "e2e", password: PASSWORD });

  test("lists the calendars that hold events, not the task list", async () => {
    const res = await call(caldavDiscover, connect());
    expect(res.status).toBe(200);
    expect(res.body.ok, res.text).toBe(true);
    expect(res.body.calendars).toHaveLength(1);
    expect(res.body.calendars[0]).toMatchObject({ url: `${base}/me/calendars/family/`, displayName: "Family", components: ["VEVENT"] });
    expect(res.body.calendars[0].color).toMatch(/^#12AB34$/i);
    expect(secrets, "nothing is stored by looking").toEqual([]);
  });

  test("says which failure it was: password, nobody listening, no such host, not an address", async () => {
    const wrong = await call(caldavDiscover, { ...connect(), password: "e2e-wrong-password" });
    expect([wrong.status, wrong.body.ok, wrong.body.reason], wrong.text).toEqual([200, false, "auth"]);
    // A port that was just closed: nothing listens there.
    const gone = createServer();
    await new Promise<void>((done) => gone.listen(0, "127.0.0.1", done));
    const port = (gone.address() as AddressInfo).port;
    await new Promise((done) => gone.close(done));
    const refused = await call(caldavDiscover, { ...connect(), server_url: `http://127.0.0.1:${port}/` });
    expect([refused.body.ok, refused.body.reason], refused.text).toEqual([false, "refused"]);
    const nowhere = await call(caldavDiscover, { ...connect(), server_url: "http://caldav.e2e.invalid/" });
    expect([nowhere.body.ok, nowhere.body.reason], nowhere.text).toEqual([false, "dns"]);
    requests = 0;
    for (const server_url of ["file:///etc/passwd", "not an address"]) {
      const res = await call(caldavDiscover, { ...connect(), server_url });
      expect(res.body.ok, server_url).toBe(false);
    }
    expect(requests).toBe(0);
  });

  test("digits in the address are not read as the server's answer", async () => {
    // Ports below 1024: nothing on a test machine listens on 401 or 404.
    for (const [server_url, reason] of [
      ["http://127.0.0.1:401/", "refused"],
      ["http://127.0.0.1:404/", "refused"],
      ["http://cloud401.e2e.invalid/", "dns"],
      ["http://cloud404.e2e.invalid/", "dns"],
    ]) {
      const res = await call(caldavDiscover, { ...connect(), server_url });
      expect([res.body.ok, res.body.reason], `${server_url}: ${res.text}`).toEqual([false, reason]);
    }
  });

  test("https:// to a server that only speaks http is not called a certificate problem", async () => {
    const res = await call(caldavDiscover, { ...connect(), server_url: `${base.replace("http:", "https:")}/` });
    expect([res.body.ok, res.body.reason], res.text).toEqual([false, "unknown"]);
  });

  test("a failure names its reason only, and the address stays out of the answer and the log", async () => {
    const address = "claude-user:claude-pw@127.0.0.1";
    for (const server_url of [`http://${address}/claude-path`, `ftp://${address}/claude-path`, `${base}/claude-path?key=claude-query`]) {
      logged.length = 0;
      const res = await call(caldavDiscover, { ...connect(), server_url, password: "e2e-wrong-password" });
      expect(Object.keys(res.body).sort(), server_url).toEqual(["ok", "reason"]);
      expect(logged).toHaveLength(1);
      expect(logged[0], server_url).not.toMatch(/claude-/);
    }
  });

  test("a family with a PIN is asked for it first, and the twenty-first try within a minute waits", async () => {
    const family_id = "c1a0de00-5e55-4000-8000-0000000fa003";
    SESSION_ROW.family_id = family_id;
    try {
      rows.integration_secrets = [{ family_id, key: "settings_pin", value: { pin: "1234" } }];
      const locked = await call(caldavDiscover, { ...connect(), family_id });
      expect([locked.status, locked.body]).toEqual([403, { error: "pin_required" }]);
      rows.integration_secrets = [];
      expect(requests).toBe(0);
      for (let i = 0; i < 20; i++) expect((await call(caldavDiscover, { ...connect(), family_id })).status).toBe(200);
      requests = 0;
      const waits = await call(caldavDiscover, { ...connect(), family_id });
      expect([waits.status, waits.body.reason, requests]).toEqual([429, "rate_limited", 0]);
    } finally {
      SESSION_ROW.family_id = STUB_FAMILY;
    }
  });

  test("another family, a missing field or no session is refused before the server is asked", async () => {
    expect((await call(caldavDiscover, { ...connect(), family_id: OTHER_FAMILY })).status).toBe(401);
    expect((await call(caldavDiscover, connect(), null)).status).toBe(401);
    for (const field of ["family_id", "server_url", "username", "password"]) {
      expect((await call(caldavDiscover, { ...connect(), [field]: "" })).status, field).toBe(400);
    }
    expect(requests).toBe(0);
  });
});

test.describe("iCloud album check", () => {
  const link = "https://www.icloud.com/sharedalbum/#B0x5CjqPFhOZ1B";

  test("names the album and counts its photos", async () => {
    answer = () =>
      Response.json({ streamName: "Summer", photos: [{ photoGuid: "g1", derivatives: { "1": { checksum: "c1", width: 10, height: 10, fileSize: 1 } } }] });
    const res = await call(icloudTest, { family_id: STUB_FAMILY, link });
    expect(res.body).toMatchObject({ ok: true, token: "B0x5CjqPFhOZ1B", streamName: "Summer", photoCount: 1 });
    expect(new URL(asked[0].url).hostname).toMatch(/\.icloud\.com$/);
  });

  test("a switched-off album and an unreachable Apple answer ok: false with the reason", async () => {
    answer = () => new Response(null, { status: 404 });
    expect((await call(icloudTest, { family_id: STUB_FAMILY, link })).body).toEqual({ ok: false, error: expect.stringContaining("public website") });
    answer = () => {
      throw new TypeError("fetch failed");
    };
    expect((await call(icloudTest, { family_id: STUB_FAMILY, link })).body).toEqual({ ok: false, error: "fetch failed" });
  });

  test("another site's link, another family, a missing field or no session: Apple is never asked", async () => {
    const elsewhere = await call(icloudTest, { family_id: STUB_FAMILY, link: "https://evilicloud.com/sharedalbum/#B0x5CjqPFhOZ1B" });
    expect(elsewhere.body).toEqual({ ok: false, error: "not_an_icloud_link" });
    expect((await call(icloudTest, { family_id: OTHER_FAMILY, link })).status).toBe(401);
    expect((await call(icloudTest, { family_id: STUB_FAMILY, link }, null)).status).toBe(401);
    expect((await call(icloudTest, { family_id: STUB_FAMILY })).status).toBe(400);
    expect((await call(icloudTest, { link })).status).toBe(400);
    expect(asked).toEqual([]);
  });
});
