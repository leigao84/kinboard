import { test, expect } from "@playwright/test";
import { act, createElement, type ReactNode } from "react";
import { NextRequest } from "next/server";
import { QueryClient, QueryClientProvider, environmentManager } from "@tanstack/react-query";
import { GET as newsGet } from "../src/app/api/news/route";
import { PUT as defaultsPut } from "../src/app/api/layouts/defaults/route";
import { POST as joinPost } from "../src/app/api/session/join/route";
import { FEED_FRESH_MS, FEED_RETRY_MS } from "../src/lib/news-feed-cache";
import { joinFailureFromStatus } from "../src/lib/sign-in-failures";
import { useFamilyStore } from "../src/stores/family-store";
import type { Family } from "../src/types/database";
import en from "../messages/en.json";
import { domRender, type DomRender } from "./helpers/dom-render";
import { STUB_DB_ORIGIN, STUB_FAMILY, installRouteDbStub, routeDbAnswer, rows, stubCookie } from "./helpers/route-db-stub";

/**
 * An outage is said as one (#904), instead of looking like "nothing set up"
 * or "you typed it wrong":
 *
 * - news feeds that cannot be read are not "no sources selected",
 * - a database error while joining is not a wrong family code,
 * - default layouts that were not read are not "Built-in", and changing one
 *   never writes the other.
 *
 * The routes run in process against a stand-in database, the pages in jsdom.
 * The cars and the energy page are in vehicle-card-states.spec.ts and
 * energy-page.spec.ts.
 */

const realFetch = globalThis.fetch;
const realError = console.error;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
let logged: string[];

test.beforeEach(() => {
  logged = [];
  console.error = (...args: unknown[]) => void logged.push(args.map(String).join(" "));
});
test.afterEach(() => {
  globalThis.fetch = realFetch;
  console.error = realError;
});

test.describe("the news route", () => {
  installRouteDbStub();
  const realNow = Date.now;
  let web: (url: string) => Response | Promise<Response>;
  let asked: string[];
  let n = 0;

  const rss = (title: string) =>
    new Response(
      `<rss version="2.0"><channel><title>F</title><item><title>${title}</title><link>https://example.com/${title}</link></item></channel></rss>`,
    );

  test.beforeEach(() => {
    asked = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const db = routeDbAnswer(input, init);
      if (db) return db;
      const url = String(input instanceof Request ? input.url : input);
      asked.push(url);
      return web(url);
    }) as typeof fetch;
  });
  test.afterEach(() => {
    Date.now = realNow;
  });

  /** Feeds with ids and addresses no other test has used: the route's caches live as long as the process. */
  function feeds(...names: string[]): string[] {
    const run = `${Date.now()}-${n++}`;
    const list = names.map((name) => ({ id: `custom:${name}-${run}`, url: `https://${name}-${run}.example/rss?key=s3cret`, name }));
    rows.settings = [{ family_id: STUB_FAMILY, key: "news_custom_feeds", value: list }];
    return list.map((f) => f.id);
  }
  const get = (ids: string[]) =>
    newsGet(new NextRequest(`http://localhost/api/news?sources=${encodeURIComponent(ids.join(","))}`, { headers: { cookie: stubCookie } }));
  const titles = (body: { news: Array<{ title: string }> }) => body.news.map((i) => i.title);

  test("every feed failing with nothing cached is a 503, not an empty list", async () => {
    web = () => {
      throw new TypeError("fetch failed for https://x.example/rss?key=s3cret");
    };
    const res = await get(feeds("one", "two"));
    expect(res.status).toBe(503);
    expect(logged.join("\n"), "the address stays out of the log").not.toContain("s3cret");
    expect(logged.filter((l) => l.includes("[news]"))).toHaveLength(2);
  });

  test("one feed failing leaves the others' headlines, and is named", async () => {
    const ids = feeds("good", "bad");
    web = (url) => (url.includes("//bad") ? new Response("no", { status: 500 }) : rss("fine"));
    const res = await get(ids);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(titles(body)).toEqual(["fine"]);
    expect(body.failed).toEqual([{ id: ids[1], name: "bad" }]);
  });

  test("a feed that really has no items is an empty list, not a failure", async () => {
    web = () => new Response(`<rss version="2.0"><channel><title>F</title></channel></rss>`);
    const res = await get(feeds("quiet"));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ news: [], failed: [] });
  });

  test("a failed feed is left alone for a minute, then asked again", async () => {
    const ids = feeds("flaky");
    web = () => new Response("no", { status: 502 });
    expect((await get(ids)).status).toBe(503);
    web = () => rss("back");
    expect((await get(ids)).status).toBe(503);
    expect(asked).toHaveLength(1);
    const later = realNow() + FEED_RETRY_MS + 1;
    Date.now = () => later;
    expect(titles(await (await get(ids)).json())).toEqual(["back"]);
  });

  test("a web page in a feed's place does not push out the headlines it had", async () => {
    const ids = feeds("portal");
    web = () => rss("kept");
    expect(titles(await (await get(ids)).json())).toEqual(["kept"]);
    const later = realNow() + FEED_FRESH_MS + 1;
    Date.now = () => later;
    web = () => new Response("<html><title>Sign in to the Wi-Fi</title></html>");
    const res = await get(ids);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(asked, "asked again").toHaveLength(2);
    expect(titles(body)).toEqual(["kept"]);
    expect(body.failed, "nothing is missing from the screen").toEqual([]);
  });
});

test.describe("joining", () => {
  installRouteDbStub();
  const FAMILY_ROW = { id: STUB_FAMILY, name: "F", join_code: "ABC234", join_code_expires_at: null };
  let broken: string | null;

  test.beforeEach(() => {
    broken = null;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      if (url.origin !== STUB_DB_ORIGIN) throw new Error(`unexpected ${url.origin}`);
      const what = `${(init?.method ?? "GET").toUpperCase()} ${url.pathname.split("/").pop()}`;
      if (what === broken) return json({ code: "57P03", message: "the database system is starting up" }, 500);
      if (what === "GET families") return json(url.searchParams.get("join_code") === "eq.ABC234" ? [FAMILY_ROW] : []);
      return json([]);
    }) as typeof fetch;
  });

  const join = (joinCode = "ABC234") =>
    joinPost(
      new NextRequest("http://localhost/api/session/join", {
        method: "POST",
        body: JSON.stringify({ joinCode, hardwareId: "claude-outage" }),
      }),
    );

  for (const [what, status] of [["GET families", 503], ["GET devices", 503], ["POST devices", 500]] as const) {
    test(`a database error at "${what}" is the server's fault, and is logged`, async () => {
      broken = what;
      const res = await join();
      expect(res.status).toBe(status);
      expect(joinFailureFromStatus(res.status)).toBe("server");
      expect(logged.join("\n")).toMatch(/\[session\/join\].*starting up/);
      expect(logged.join("\n")).not.toContain("ABC234");
    });
  }

  test("a known device whose last visit could not be noted joins all the same, and the log says so", async () => {
    const answer = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const table = new URL(String(input instanceof Request ? input.url : input)).pathname.split("/").pop();
      const method = (init?.method ?? "GET").toUpperCase();
      if (table === "devices" && method === "GET") return json([{ id: "claude-device", hardware_id: "claude-outage" }]);
      if (table === "devices" && method === "PATCH") return json({ message: "the database is starting up", code: "57P03" }, 503);
      return answer(input, init);
    }) as typeof fetch;
    const res = await join();
    expect(res.status).toBe(200);
    expect(logged.join("\n")).toMatch(/\[session\/join\] could not note the device's last visit: .*starting up/);
  });

  test("a wrong code is still a wrong code", async () => {
    const res = await join("XXXXXX");
    expect(res.status).toBe(401);
    expect(logged).toEqual([]);
  });
});

test.describe("PUT /api/layouts/defaults", () => {
  installRouteDbStub();
  const TALL = "11111111-0000-4000-8000-000000000001";
  const WIDE = "11111111-0000-4000-8000-000000000002";
  const GONE = "11111111-0000-4000-8000-000000000003";
  let stored: unknown;
  let saved: unknown[];
  let settingsBroken: boolean;

  test.beforeEach(() => {
    stored = { portrait: null, landscape: WIDE };
    saved = [];
    settingsBroken = false;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      const table = url.pathname.split("/").pop();
      const method = (init?.method ?? "GET").toUpperCase();
      if (table === "layouts") {
        const size = { [`eq.${TALL}`]: [1080, 1920], [`eq.${WIDE}`]: [1920, 1080] }[url.searchParams.get("id")!];
        return json(size ? [{ width: size[0], height: size[1], grid: 48 }] : []);
      }
      if (table === "settings" && url.searchParams.get("key") === "eq.layout_defaults") {
        return settingsBroken ? json({ message: "down" }, 500) : json(stored === undefined ? [] : [{ value: stored }]);
      }
      if (table === "settings" && method === "POST") saved.push(JSON.parse(String(init?.body)).value);
      return routeDbAnswer(input, init) ?? json([], 500);
    }) as typeof fetch;
  });

  const put = (body: unknown) =>
    defaultsPut(
      new NextRequest("http://localhost/api/layouts/defaults", { method: "PUT", body: JSON.stringify(body), headers: { cookie: stubCookie } }),
    );

  test("one slot sent leaves the other as it is stored", async () => {
    const res = await put({ portrait: TALL });
    expect(res.status).toBe(200);
    expect((await res.json()).defaults).toEqual({ portrait: TALL, landscape: WIDE });
    expect(saved).toEqual([{ portrait: TALL, landscape: WIDE }]);
  });

  test("one slot with nothing stored yet", async () => {
    stored = undefined;
    expect((await (await put({ landscape: WIDE })).json()).defaults).toEqual({ portrait: null, landscape: WIDE });
  });

  test("a stored slot whose layout is gone is cleared and does not block the other", async () => {
    stored = { portrait: null, landscape: GONE };
    expect((await (await put({ portrait: TALL })).json()).defaults).toEqual({ portrait: TALL, landscape: null });
    stored = { portrait: "no id", landscape: WIDE };
    expect((await (await put({ landscape: null })).json()).defaults).toEqual({ portrait: null, landscape: null });
  });

  test("nothing is saved when the stored slot cannot be read, or no slot is sent", async () => {
    settingsBroken = true;
    expect((await put({ portrait: TALL })).status).toBe(500);
    settingsBroken = false;
    expect((await put({})).status).toBe(400);
    expect(saved).toEqual([]);
  });

  test("both slots, as before", async () => {
    expect((await (await put({ portrait: null, landscape: null })).json()).defaults).toEqual({ portrait: null, landscape: null });
    expect((await put({ portrait: WIDE, landscape: null })).status).toBe(400);
  });
});

test.describe("on screen", () => {
  let dom: DomRender;
  let client: QueryClient;
  let answer: (url: URL, init?: RequestInit) => Response | undefined;

  test.beforeEach(async () => {
    useFamilyStore.setState({ family: { id: STUB_FAMILY, name: "Test" } as Family });
    dom = await domRender();
    Object.defineProperty(globalThis, "localStorage", { value: dom.window.localStorage, configurable: true });
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input instanceof Request ? input.url : input), "http://localhost");
      if (url.pathname === "/api/session/token") return json({ token: "t", expiresAt: 32503680000, session: "ok" });
      return answer(url, init) ?? json(url.pathname.includes("/rest/v1/") ? [] : {});
    }) as typeof fetch;
    environmentManager.setIsServer(() => false);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    // Radix decides at load time whether its layout effects run.
    for (const key of Object.keys(require.cache)) {
      if (/[\\/]@radix-ui[\\/]|[\\/]src[\\/](app|components|hooks)[\\/]/.test(key)) delete require.cache[key];
    }
  });
  test.afterEach(async () => {
    await dom.render(null);
    await dom.wait(10);
    dom.close();
    delete (globalThis as { localStorage?: Storage }).localStorage;
    client.clear();
    environmentManager.setIsServer(() => typeof window === "undefined" || "Deno" in globalThis);
    useFamilyStore.setState({ family: null });
  });

  async function show(node: ReactNode) {
    const { NextIntlClientProvider } = require("next-intl") as typeof import("next-intl");
    const { AppRouterContext } =
      require("next/dist/shared/lib/app-router-context.shared-runtime") as typeof import("next/dist/shared/lib/app-router-context.shared-runtime");
    const { PathnameContext } =
      require("next/dist/shared/lib/hooks-client-context.shared-runtime") as typeof import("next/dist/shared/lib/hooks-client-context.shared-runtime");
    const router = { push() {}, replace() {}, back() {}, forward() {}, refresh() {}, prefetch: async () => undefined };
    await dom.render(
      createElement(NextIntlClientProvider, { locale: "en", messages: en, timeZone: "UTC", onError() {} } as never,
        createElement(AppRouterContext.Provider, { value: router as never },
          createElement(PathnameContext.Provider, { value: "/" },
            createElement(QueryClientProvider, { client }, node)))),
    );
    await dom.wait(200);
  }
  const text = () => dom.document.body.textContent ?? "";
  const byTestId = (id: string) => dom.document.querySelector(`[data-testid="${id}"]`);
  const click = async (el: Element | null | undefined) => {
    expect(el, "the element to click").toBeTruthy();
    await act(async () => {
      el!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    });
    await dom.wait(150);
  };
  const newsPage = () => createElement((require("../src/app/news/page") as typeof import("../src/app/news/page")).default);
  const layoutsPage = () =>
    createElement((require("../src/app/settings/layouts/page") as typeof import("../src/app/settings/layouts/page")).default);

  test("the news page says loading failed, not that no sources are selected", async () => {
    answer = (url) => (url.pathname === "/api/news" ? json({ error: "x", code: "unavailable" }, 503) : undefined);
    await show(newsPage());
    expect(text()).toContain(en.news.loadFailed);
    expect(text()).not.toContain(en.news.emptyNoSources);
  });

  test("the news page keeps the headlines it has through an outage, and names a source that is missing", async () => {
    const item = { title: "Still here", link: "https://example.com/1", pubDate: "", source: "a", sourceName: "A" };
    let down = false;
    answer = (url) =>
      url.pathname !== "/api/news" ? undefined : down ? json({ error: "x" }, 503) : json({ news: [item], failed: [{ id: "b", name: "Village paper" }] });
    await show(newsPage());
    expect(byTestId("news-failed-sources")?.textContent).toBe("Not reachable right now: Village paper");
    down = true;
    await click(dom.document.querySelector(`button[aria-label="${en.news.refresh}"]`));
    expect(client.getQueryCache().findAll({ queryKey: ["news"] })[0].state.status).toBe("error");
    expect(text()).toContain("Still here");
  });

  test("default layouts that could not be read offer Try again, not Built-in", async () => {
    let down = true;
    const layout = { id: "l1", name: "Kitchen", width: 1080, height: 1920, grid: 48, home: [], screensaver: [], updated_at: "", created_at: "" };
    answer = (url) => {
      if (url.pathname.endsWith("/rest/v1/layouts")) return json([layout]);
      if (url.pathname.endsWith("/rest/v1/settings") && url.searchParams.get("key")?.includes("layout_defaults")) {
        return down ? json({ message: "down" }, 500) : json([{ key: "layout_defaults", value: { portrait: "l1", landscape: null } }]);
      }
      return undefined;
    };
    await show(layoutsPage());
    expect(byTestId("defaults-failed")?.textContent).toContain(en.settings.layouts.defaults.loadFailed);
    expect(byTestId("default-portrait")).toBeNull();
    down = false;
    await click(byTestId("defaults-failed")!.querySelector("button"));
    expect(byTestId("defaults-failed")).toBeNull();
    expect(byTestId("default-portrait")?.textContent).toContain("Kitchen");
  });
});
