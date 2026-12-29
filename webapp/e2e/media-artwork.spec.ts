import { test, expect } from "@playwright/test";
import { NextRequest } from "next/server";
import { installRouteDbStub, routeDbAnswer, rows, STUB_DB_ORIGIN, STUB_FAMILY, stubCookie } from "./helpers/route-db-stub";
import { GET } from "../src/app/api/media-players/[id]/artwork/route";

/**
 * The media artwork route fetches from Home Assistant with the household's
 * token: only from the paths Home Assistant serves pictures under, and only a
 * picture is passed on. No stack; Home Assistant is a stub that records what
 * it was asked for.
 */

installRouteDbStub();

const PLAYER = "c1a0de00-a270-4000-8000-000000000001";
const HA = "http://homeassistant.invalid:8123";
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const realFetch = globalThis.fetch;
let asked: string[] = [];
let answer: () => Response;

test.beforeEach(() => {
  rows.settings = [{ family_id: STUB_FAMILY, key: "home_assistant", value: { url: HA } }];
  rows.integration_secrets = [{ family_id: STUB_FAMILY, key: "home_assistant", value: { access_token: "claude-test" } }];
  asked = [];
  answer = () => new Response(PNG, { headers: { "content-type": "image/png" } });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith(`${STUB_DB_ORIGIN}/`) && new URL(url).pathname.endsWith("/media_players")) {
      return new Response(JSON.stringify([{ id: PLAYER, family_id: STUB_FAMILY, driver: "home_assistant" }]), { headers: { "content-type": "application/json" } });
    }
    const db = routeDbAnswer(input, init);
    if (db) return db;
    asked.push(url);
    return answer();
  }) as typeof fetch;
});
test.afterEach(() => {
  globalThis.fetch = realFetch;
});

const get = (src: string) =>
  GET(
    new NextRequest(
      `http://localhost:3000/api/media-players/${PLAYER}/artwork?family_id=${STUB_FAMILY}&src=${encodeURIComponent(src)}`,
      { headers: { cookie: stubCookie } },
    ),
    { params: Promise.resolve({ id: PLAYER }) },
  );

test("artwork paths go through, query and encoded ids included", async () => {
  for (const src of [
    "/api/media_player_proxy/media_player.kitchen?token=abc&cache=1",
    "/api/media_player_proxy/media_player.kitchen/browse_media/album/library%253A%252F%252Falbum%252F1",
    "/api/image_proxy/image.cover?token=abc",
    "/api/image/serve/0123abcd/512x512",
    "/api/camera_proxy/camera.door",
    "/api/brands/integration/tts/logo.png",
    "/local/covers/radio.png",
  ]) {
    const res = await get(src);
    expect(res.status, src).toBe(200);
    expect(res.headers.get("content-type"), src).toBe("image/png");
    expect(asked.pop(), src).toBe(`${HA}${src}`);
  }
});

test("any other path is refused without asking Home Assistant", async () => {
  for (const src of [
    "/api/config",
    "/api/states",
    "/api/",
    "/",
    "/local/../api/config",
    "/local/%2e%2e/api/config",
    "/local/..%2fapi/config",
    "/local/..%252fapi/config",
    "/local/..%5capi/config",
    "/LOCAL/x.png",
    "/api/image_proxy_other/x",
  ]) {
    expect((await get(src)).status, src).toBe(400);
  }
  expect(asked).toEqual([]);
});

test("an answer that is not a picture is not passed on", async () => {
  for (const [type, body] of [
    ["application/json", "{}"],
    ["text/html", "<p>x</p>"],
    ["image/svg+xml", "<svg/>"],
    ["application/octet-stream", "plain text"],
  ]) {
    answer = () => new Response(body, { headers: { "content-type": type } });
    const res = await get("/local/x");
    expect(res.status, type).toBe(502);
    expect(await res.json(), type).toEqual({ error: "artwork unavailable" });
  }
});

test("a picture the player gave no type for is recognised by its bytes", async () => {
  answer = () => new Response(PNG, { headers: { "content-type": "application/octet-stream" } });
  const res = await get("/api/media_player_proxy/media_player.kitchen");
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("image/png");
  expect(Buffer.from(await res.arrayBuffer()).equals(PNG)).toBe(true);
});
