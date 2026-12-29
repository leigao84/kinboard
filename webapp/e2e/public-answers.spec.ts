import { test, expect } from "@playwright/test";
import { NextRequest } from "next/server";
import { dbDown, installRouteTables, json, wire } from "./helpers/route-tables";
import { GET as bringCatalog } from "../src/app/api/bring/catalog/route";
import { GET as newsProviders } from "../src/app/api/news/providers/route";
import { GET as vapidKey } from "../src/app/api/notifications/vapid-key/route";
import { GET as authorizationServer } from "../src/app/api/oauth/metadata/authorization-server/route";
import { GET as protectedResource } from "../src/app/api/oauth/metadata/protected-resource/route";
import { GET as avatars } from "../src/app/api/pocket-money/catalog/avatars/route";
import { forgetAssistantsEnabled } from "../src/lib/oauth/enabled";
import { NEWS_PROVIDERS } from "../src/lib/news-providers";

/*
  Routes that answer anybody, because what they say is the same for everybody:
  that they say it, and nothing more than it.
*/
installRouteTables();

const get = (path: string) => new NextRequest(`https://board.example${path}`);

test.describe("bring/catalog", () => {
  const catalog = (query = "") => bringCatalog(get(`/api/bring/catalog${query}`));

  test("the sections and their articles, in the household's language", async () => {
    let asked = "";
    wire.outside = (url) => {
      asked = url;
      return json({ language: "de-DE", catalog: { sections: [{ sectionId: "s1", name: "Milch", items: [{ itemId: "i1", name: "Butter" }] }, { sectionId: "s2", name: "Leer" }] } });
    };
    const res = await catalog("?locale=de-DE");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      sections: ["Milch", "Leer"],
      articles: [{ itemId: "i1", name: "Butter", sectionId: "s1", sectionName: "Milch" }],
      totalItems: 1,
    });
    expect(asked).toBe("https://web.getbring.com/locale/catalog.de-DE.json");
    await catalog();
    expect(asked).toBe("https://web.getbring.com/locale/catalog.en-US.json");
  });

  test("a locale that is none is refused, and nothing is asked for", async () => {
    let asked = 0;
    wire.outside = () => (asked++, json({}));
    for (const locale of ["../../secret", "de-DE/../x", "de_DE", "de-DE?x=1", "%2e%2e"]) {
      expect((await catalog(`?locale=${encodeURIComponent(locale)}`)).status, locale).toBe(400);
    }
    expect(asked).toBe(0);
  });

  test("Bring! down is an error", async () => {
    wire.outside = () => json({}, 503);
    expect((await catalog("?locale=de-DE")).status).toBe(500);
    wire.outside = () => Promise.reject(new TypeError("fetch failed"));
    expect((await catalog("?locale=de-DE")).status).toBe(500);
  });
});

test("news/providers: every source by name and language, without the address it is read from", async () => {
  const { providers } = (await (await newsProviders()).json()) as { providers: Record<string, string>[] };
  expect(providers.map((p) => p.id)).toEqual(NEWS_PROVIDERS.map((p) => p.id));
  for (const p of providers) expect(Object.keys(p).sort(), p.id).toEqual(["homepage", "id", "lang", "name"]);
});

test.describe("notifications/vapid-key", () => {
  const NAMES = ["VAPID_PUBLIC_KEY", "NEXT_PUBLIC_VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY"] as const;
  const before = Object.fromEntries(NAMES.map((n) => [n, process.env[n]]));
  test.afterEach(() => {
    for (const n of NAMES) {
      if (before[n] === undefined) delete process.env[n];
      else process.env[n] = before[n];
    }
  });

  test("a server without keys says so with a 200, one with keys gives the public one only", async () => {
    for (const n of NAMES) delete process.env[n];
    const none = await vapidKey();
    expect(none.status).toBe(200);
    expect(await none.json()).toEqual({ configured: false });

    const { publicKey, privateKey } = (await import("web-push")).default.generateVAPIDKeys();
    process.env.VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = publicKey;
    process.env.VAPID_PRIVATE_KEY = privateKey;
    const text = await (await vapidKey()).text();
    expect(JSON.parse(text)).toEqual({ configured: true, publicKey, supported: true });
    expect(text).not.toContain(privateKey);
  });
});

test.describe("oauth/metadata", () => {
  const ROUTES = { authorizationServer, protectedResource };
  test.beforeEach(() => forgetAssistantsEnabled());
  test.afterAll(() => forgetAssistantsEnabled());
  const switchedOn = () => {
    wire.table = ({ table }) => (table === "settings" ? json([{ family_id: "any" }]) : undefined);
  };

  for (const [name, route] of Object.entries(ROUTES)) {
    test(`${name}: not there until a family allows assistants, nor when nobody can say`, async () => {
      expect((await route(get("/.well-known/x"))).status).toBe(404);
      forgetAssistantsEnabled();
      wire.table = dbDown;
      expect((await route(get("/.well-known/x"))).status).toBe(404);
    });
  }

  test("with assistants allowed, both name this server's own address, for any site to read", async () => {
    switchedOn();
    const server = await authorizationServer(get("/.well-known/oauth-authorization-server"));
    const resource = await protectedResource(get("/.well-known/oauth-protected-resource"));
    for (const res of [server, resource]) {
      expect(res.status).toBe(200);
      expect(res.headers.get("access-control-allow-origin")).toBe("*");
    }
    const { issuer, token_endpoint } = await server.json();
    expect(issuer).toBe("https://board.example");
    expect(token_endpoint).toMatch(/^https:\/\/board\.example\//);
    const body = await resource.json();
    expect(body.resource).toBe("https://board.example/api/mcp");
    expect(body.authorization_servers).toEqual([issuer]);
  });
});

test("pocket-money/catalog/avatars: a picture's id is there once", async () => {
  const catalog = await (await avatars()).json();
  const ids = JSON.stringify(catalog).match(/"id":"[^"]+"/g) ?? [];
  expect(ids.length).toBeGreaterThan(5);
  expect(new Set(ids).size).toBe(ids.length);
});
