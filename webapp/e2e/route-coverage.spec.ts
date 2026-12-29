import { test, expect } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { basename, join, relative } from "node:path";

// architecture rule: every API route is named by at least one spec, by its file or by its address.

/**
 * A route no spec names is one whose refusals, limits and family checks a
 * household would test first. Being named is not being tested well, but a
 * route that is not even named is not tested at all; the scans over every
 * route (api-route-auth, api-error-shape, …) name none.
 *
 * NOT_NAMED holds the ones there were when this began. It only gets shorter:
 * a new route comes with a spec, and an entry whose route has one, or is
 * gone, has to go too.
 */
const APP = join(__dirname, "..", "src", "app");

const NOT_NAMED: readonly string[] = [
  "api/bring/catalog",
  "api/calendar/sync-caldav",
  "api/catalog/match",
  "api/cron/evaluate-attention",
  "api/cron/google-contacts",
  "api/cron/sync-bring",
  "api/cron/sync-caldav",
  "api/dlna/image",
  "api/immich/photos",
  "api/news/providers",
  "api/notifications/subscription-status",
  "api/notifications/vapid-key",
  "api/oauth/metadata/authorization-server",
  "api/oauth/metadata/protected-resource",
  "api/pocket-money/catalog/avatars",
  "api/tickers/reorder",
  "api/timers/[id]/resume",
];

function routes(): string[] {
  return readdirSync(join(APP, "api"), { recursive: true, encoding: "utf8" })
    .filter((f) => basename(f) === "route.ts")
    .map((f) => relative(APP, join(APP, "api", f)).replace(/\/route\.ts$/, ""))
    .sort();
}

/** Whether `specs` imports the route's file or asks for its address, whatever stands for a [parameter]. */
function isNamed(route: string, specs: string): boolean {
  if (specs.includes(`${route}/route`)) return true;
  const address = route.split("/").map((s) => (s.startsWith("[") ? "[^/\"'`\\s]+" : s.replace(/[.*+?^${}()|\\]/g, "\\$&"))).join("/");
  return new RegExp(`/${address}(?![\\w/-])`).test(specs);
}

const self = basename(__filename);
const specs = readdirSync(__dirname)
  .filter((f) => f.endsWith(".spec.ts") && f !== self)
  .map((f) => readFileSync(join(__dirname, f), "utf8"))
  .join("\n");

test("every API route is named by a spec, but for the ones still to do", () => {
  const all = routes();
  expect(all.length).toBeGreaterThan(200);
  const notNamed = all.filter((r) => !isNamed(r, specs));
  expect(notNamed.filter((r) => !NOT_NAMED.includes(r)), "a route without a spec: call its handler in one").toEqual([]);
  expect(NOT_NAMED.filter((r) => !notNamed.includes(r)), "has a spec now, or is gone: take it off NOT_NAMED").toEqual([]);
});

test("a route counts as named by its file or its address, not by a longer one", () => {
  expect(isNamed("api/timers/[id]", 'import { DELETE } from "../src/app/api/timers/[id]/route"')).toBe(true);
  expect(isNamed("api/timers/[id]", "fetch(`/api/timers/${id}`)")).toBe(true);
  expect(isNamed("api/timers", "fetch(`/api/timers/${id}`)")).toBe(false);
  expect(isNamed("api/timers", 'get("/api/timers?all=1")')).toBe(true);
  expect(isNamed("api/timer", 'get("/api/timers")')).toBe(false);
});
