import { test, expect } from "@playwright/test";
import { NextRequest } from "next/server";
import { STUB_FAMILY, rows, stubCookie } from "./helpers/route-db-stub";
import { dbDown, installRouteTables, json, wire } from "./helpers/route-tables";
import { POST as syncCaldav } from "../src/app/api/calendar/sync-caldav/route";
import { POST as matchCatalog } from "../src/app/api/catalog/match/route";
import { GET as dlnaImage } from "../src/app/api/dlna/image/route";
import { GET as immichPhotos } from "../src/app/api/immich/photos/route";
import { GET as subscriptionStatus } from "../src/app/api/notifications/subscription-status/route";
import { POST as reorderTickers } from "../src/app/api/tickers/reorder/route";
import { POST as pauseTimer } from "../src/app/api/timers/[id]/pause/route";
import { POST as resumeTimer } from "../src/app/api/timers/[id]/resume/route";

/*
  Routes a signed-in screen calls for its own family: what each answers, and
  what it refuses. In process, against a stand-in database.
*/
installRouteTables();

const OTHER_FAMILY = "c1a0de00-5e55-4000-8000-0000000fa002";
const TIMER = "c1a0de00-5e55-4000-8000-0000000fa0e1";
const DEVICE = "c1a0de00-5e55-4000-8000-0000000fa0d1";

type Call = { query?: Record<string, string>; body?: unknown; signedIn?: boolean };
type Route = (call: Call) => Promise<Response>;

function request(path: string, { query = {}, body, signedIn = true }: Call, method = "POST"): NextRequest {
  return new NextRequest(`http://localhost${path}?${new URLSearchParams(query)}`, {
    method,
    headers: signedIn ? { cookie: stubCookie } : {},
    ...(method === "POST" ? { body: typeof body === "string" ? body : JSON.stringify(body ?? {}) } : {}),
  });
}

const timerParams = { params: Promise.resolve({ id: TIMER }) };
const caldav: Route = (c) => syncCaldav(request("/api/calendar/sync-caldav", c));
const match: Route = (c) => matchCatalog(request("/api/catalog/match", c));
const image: Route = (c) => dlnaImage(request("/api/dlna/image", c, "GET"));
const photos: Route = (c) => immichPhotos(request("/api/immich/photos", c, "GET"));
const pushStatus: Route = (c) => subscriptionStatus(request("/api/notifications/subscription-status", c, "GET"));
const reorder: Route = (c) => reorderTickers(request("/api/tickers/reorder", c));
const pause: Route = (c) => pauseTimer(request(`/api/timers/${TIMER}/pause`, c), timerParams);
const resume: Route = (c) => resumeTimer(request(`/api/timers/${TIMER}/resume`, c), timerParams);

/** Each route with a request that is good but for the family it names. */
const ROUTES: { name: string; route: Route; good: (family: string) => Call }[] = [
  { name: "calendar/sync-caldav", route: caldav, good: (family_id) => ({ body: { family_id } }) },
  { name: "catalog/match", route: match, good: (family_id) => ({ body: { family_id, items: ["Milk"] } }) },
  { name: "dlna/image", route: image, good: (family_id) => ({ query: { family_id, object_id: "64$1" } }) },
  { name: "immich/photos", route: photos, good: (family_id) => ({ query: { family_id } }) },
  { name: "notifications/subscription-status", route: pushStatus, good: (familyId) => ({ query: { familyId, deviceId: DEVICE } }) },
  { name: "tickers/reorder", route: reorder, good: (family_id) => ({ body: { family_id, items: [{ id: "t1", position: 0 }] } }) },
  { name: "timers/[id]/pause", route: pause, good: (family_id) => ({ body: { family_id } }) },
  { name: "timers/[id]/resume", route: resume, good: (family_id) => ({ body: { family_id } }) },
];

for (const { name, route, good } of ROUTES) {
  test(`${name}: without a session, or for another family, it reads and writes nothing`, async () => {
    const reached: string[] = [];
    wire.table = ({ table }) => void reached.push(table) as undefined;
    wire.outside = (url) => (reached.push(url), json({}));
    expect((await route({ ...good(STUB_FAMILY), signedIn: false })).status).toBe(401);
    expect((await route(good(OTHER_FAMILY))).status).toBe(401);
    expect(reached).toEqual([]);
  });
}

test("a body that is not JSON, or says nothing, is refused rather than an error", async () => {
  for (const [name, route] of Object.entries({ caldav, match, reorder, pause, resume })) {
    for (const body of ["{", "null", "[]"]) expect((await route({ body })).status, `${name} ${body}`).toBe(400);
  }
});

test("what is missing from the address is named", async () => {
  for (const [route, query, says] of [
    [image, { family_id: STUB_FAMILY }, "family_id and object_id are required"],
    [photos, {}, "family_id is required"],
    [pushStatus, { familyId: STUB_FAMILY }, "deviceId and familyId are required"],
  ] as [Route, Record<string, string>, string][]) {
    const res = await route({ query });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(says);
  }
});

test.describe("calendar/sync-caldav", () => {
  test("a family without a CalDAV calendar has nothing to sync, and that is fine", async () => {
    const asked: string[] = [];
    wire.table = ({ table, query }) => void asked.push(`${table} ${query.get("family_id")}`) as undefined;
    const res = await caldav({ body: { family_id: STUB_FAMILY } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, processed: 0, succeeded: 0, failed: 0 });
    expect(asked).toEqual([`calendars eq.${STUB_FAMILY}`]);
  });

  test("a database that does not answer is a failed sync, not an empty one", async () => {
    wire.table = dbDown;
    const res = await caldav({ body: { family_id: STUB_FAMILY } });
    expect(res.status).toBe(500);
    expect((await res.json()).ok).toBe(false);
  });
});

test.describe("catalog/match", () => {
  const milk = { id: "m1", name: "Milk", category: "milchprodukte", image_url: null, thumbnail_url: "/milk.png" };

  test("the family's own catalogue answers first, and a name nothing is like comes back empty", async () => {
    wire.table = ({ table }) => (table === "item_catalog" ? json([milk]) : undefined);
    const res = await match({ body: { family_id: STUB_FAMILY, items: [" MILK ", "Zzyzx"] } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      matches: { milk: { ...milk, source: "local" }, zzyzx: null },
    });
  });

  test("with the database and Bring! both down every item is still answered for", async () => {
    wire.table = dbDown;
    const res = await match({ body: { family_id: STUB_FAMILY, items: ["Milk"] } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ matches: { milk: null } });
  });

  test("items that are not names are refused", async () => {
    for (const items of [[], "Milk", [null], ["Milk", 5]]) {
      expect((await match({ body: { family_id: STUB_FAMILY, items } })).status, JSON.stringify(items)).toBe(400);
    }
  });
});

test.describe("dlna/image", () => {
  const SERVER = "http://192.168.1.10:8200";
  const didl = (res: string) =>
    `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><u:BrowseResponse xmlns:u="urn:schemas-upnp-org:service:ContentDirectory:1"><Result>${`<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">${res}</DIDL-Lite>`
      .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</Result><NumberReturned>1</NumberReturned><TotalMatches>1</TotalMatches></u:BrowseResponse></s:Body></s:Envelope>`;
  const beach = `<item id="64$1" parentID="64"><dc:title>Beach</dc:title><upnp:class>object.item.imageItem.photo</upnp:class><res protocolInfo="http-get:*:image/jpeg:*">${SERVER}/MediaItems/1.jpg</res></item>`;
  const good = { query: { family_id: STUB_FAMILY, object_id: "64$1" } };
  let picture: () => Response;
  let described: string;

  test.beforeEach(() => {
    rows.settings.push({ family_id: STUB_FAMILY, key: "dlna", value: { description_url: `${SERVER}/rootDesc.xml`, control_url: `${SERVER}/ctl`, friendly_name: "NAS" } });
    described = didl(beach);
    picture = () => new Response(new Uint8Array([0xff, 0xd8]), { headers: { "content-type": "image/jpeg" } });
    wire.outside = (url) => {
      if (url === `${SERVER}/ctl`) return new Response(described, { headers: { "content-type": "text/xml" } });
      if (url === `${SERVER}/MediaItems/1.jpg`) return picture();
      throw new Error(`asked for ${url}`);
    };
  });

  test("the picture the family's server describes comes through, privately", async () => {
    const res = await image(good);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(res.headers.get("cache-control")).toBe("private, max-age=300");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([0xff, 0xd8]));
  });

  test("a film and an SVG are not passed on", async () => {
    for (const type of ["video/mp4", "image/svg+xml", "Image/SVG+XML; charset=utf-8"]) {
      picture = () => new Response("<svg/>", { headers: { "content-type": type } });
      expect((await image(good)).status, type).toBe(415);
    }
  });

  test("an object the server does not know is a 404, and a server that fails a 502", async () => {
    described = didl("");
    expect((await image(good)).status).toBe(404);
    described = didl(beach);
    picture = () => new Response(null, { status: 500 });
    expect((await image(good)).status).toBe(502);
    wire.outside = () => Promise.reject(new TypeError("fetch failed"));
    expect((await image(good)).status).toBe(502);
  });

  test("a family without a media server is told so", async () => {
    rows.settings = [];
    expect((await image(good)).status).toBe(400);
  });
});

test.describe("immich/photos", () => {
  const IMMICH = "http://immich.family-routes.invalid";
  const asset = (id: string, type = "IMAGE") => ({ id, type, originalFileName: `${id}.jpg`, localDateTime: "2026-08-01T10:00:00", isFavorite: false });
  const good = { query: { family_id: STUB_FAMILY } };
  test.beforeEach(() => {
    rows.settings.push({ family_id: STUB_FAMILY, key: "immich", value: { url: IMMICH, api_key: "immich-key" } });
  });

  test("pictures only, addressed through this server, and no more than asked for", async () => {
    wire.outside = () => json([asset("a"), asset("film", "VIDEO"), asset("b"), asset("c")]);
    const res = await photos({ query: { family_id: STUB_FAMILY, limit: "2" } });
    expect(res.status).toBe(200);
    const list = (await res.json()).photos as { id: string; url: string }[];
    expect(list.map((p) => p.id)).toEqual(["a", "b"]);
    expect(list[0].url).toBe(`/api/immich/image?family_id=${STUB_FAMILY}&asset_id=a&size=preview`);
    expect(JSON.stringify(list)).not.toContain("immich-key");
  });

  test("the albums asked for are read, not the whole library", async () => {
    const asked: string[] = [];
    wire.outside = (url) => (asked.push(new URL(url).pathname), json({ assetCount: 1, assets: [asset(url.split("/").pop()!.split("?")[0])] }));
    const res = await photos({ query: { family_id: STUB_FAMILY, album_ids: "one,two" } });
    expect(((await res.json()).photos as { id: string }[]).map((p) => p.id)).toEqual(["one", "two"]);
    expect(asked).toEqual(["/api/albums/one", "/api/albums/two"]);
  });

  test("a place is a name and nothing more, and only once the family turned place names on", async () => {
    const asked: string[] = [];
    const placed = { ...asset("placed"), exifInfo: { latitude: 34.0259, longitude: -118.7798, city: "Malibu", country: "United States" } };
    // A place without a position: named without asking a map service.
    const named = { ...asset("named"), exifInfo: { latitude: null, longitude: null, city: "Paris", country: "France" } };
    let assets: unknown[] = [placed, named];
    wire.outside = (url) => (asked.push(new URL(url).hostname), json(assets));
    const off = await (await photos(good)).text();
    expect(JSON.parse(off).photos.map((p: { locationName: unknown }) => p.locationName)).toEqual([null, null]);
    expect(off).not.toMatch(/Malibu|34\.0|118\.7|exif/i);

    rows.settings.push({ family_id: STUB_FAMILY, key: "screensaver", value: { photoPlaceNames: true } });
    assets = [named];
    expect((await (await photos(good)).json()).photos[0].locationName).toBe("Paris, France");
    expect(new Set(asked)).toEqual(new Set([new URL(IMMICH).hostname]));
  });

  test("Immich out of order is an error, so a screen keeps the photos it has", async () => {
    wire.outside = () => json({}, 503);
    expect((await photos({ query: { family_id: STUB_FAMILY, album_id: "one" } })).status).toBe(500);
  });

  test("a family without Immich is told so", async () => {
    rows.settings = [];
    const res = await photos(good);
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe("Immich not configured");
  });
});

test.describe("notifications/subscription-status", () => {
  const good = { query: { familyId: STUB_FAMILY, deviceId: DEVICE } };

  test("on, off, and a database that cannot say", async () => {
    let answer = json([{ id: "s1", is_active: true }]);
    let query = new URLSearchParams();
    wire.table = (r) => ((query = r.query), answer);
    expect(await (await pushStatus(good)).json()).toEqual({ isActive: true });
    expect([query.get("family_id"), query.get("device_id"), query.get("is_active")]).toEqual([`eq.${STUB_FAMILY}`, `eq.${DEVICE}`, "eq.true"]);
    answer = json([]);
    expect(await (await pushStatus(good)).json()).toEqual({ isActive: false });
    answer = dbDown();
    expect((await pushStatus(good)).status).toBe(500);
  });
});

test.describe("tickers/reorder", () => {
  test("each row gets its place, in this family only; what is no place is left out", async () => {
    const items = [{ id: "a", position: 1 }, null, { id: "b" }, { position: 3 }, { id: "c", position: 1.5 }, { id: "d", position: 0 }];
    const res = await reorder({ body: { family_id: STUB_FAMILY, items } });
    expect(await res.json()).toEqual({ ok: true, updated: 2 });
    expect(wire.writes.map((w) => [w.table, w.method, w.query.get("id"), w.query.get("family_id"), w.body])).toEqual([
      ["tickers", "PATCH", "eq.a", `eq.${STUB_FAMILY}`, { position: 1 }],
      ["tickers", "PATCH", "eq.d", `eq.${STUB_FAMILY}`, { position: 0 }],
    ]);
  });

  test("an order that could not be saved is an error, without the database's words", async () => {
    wire.table = ({ table }) => (table === "tickers" ? dbDown() : undefined);
    const res = await reorder({ body: { family_id: STUB_FAMILY, items: [{ id: "a", position: 1 }] } });
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("starting up");
  });
});

test.describe("timers: pause and resume", () => {
  const paused = {
    id: TIMER, family_id: STUB_FAMILY, label: "Eggs", duration_seconds: 300, started_at: new Date(Date.now() - 120_000).toISOString(),
    paused_at: new Date(Date.now() - 60_000).toISOString(), paused_seconds: 0, dismissed_at: null,
  };
  const good = { body: { family_id: STUB_FAMILY } };
  let row: typeof paused | (Omit<typeof paused, "paused_at"> & { paused_at: null }) | null;
  test.beforeEach(() => {
    row = paused;
    wire.table = ({ table, method, body }) => {
      if (table !== "timers") return undefined;
      return method === "PATCH" ? json({ ...row, ...(body as object) }) : json(row ? [row] : []);
    };
  });

  test("a paused timer runs on with the time it stood still added", async () => {
    const res = await resume(good);
    expect(res.status).toBe(200);
    expect((await res.json()).timer).toMatchObject({ id: TIMER, paused_at: null });
    const write = wire.writes.find((w) => w.table === "timers")!;
    expect(write.query.get("family_id")).toBe(`eq.${STUB_FAMILY}`);
    expect((write.body as { paused_seconds: number }).paused_seconds).toBeGreaterThanOrEqual(60);
  });

  test("one that is not paused is a 409, and one that is not the family's a 404", async () => {
    row = { ...paused, paused_at: null };
    expect((await resume(good)).status).toBe(409);
    row = null;
    expect((await resume(good)).status).toBe(404);
    expect(wire.writes).toEqual([]);
  });

  test("a timer that could not be saved is an error", async () => {
    const read = wire.table;
    wire.table = (r) => (r.table === "timers" && r.method === "PATCH" ? dbDown() : read(r));
    expect((await resume(good)).status).toBe(500);
  });
});
