import { test, expect } from "@playwright/test";
import { GET as haCamera } from "../src/app/api/homeassistant/camera/route";
import { GET as immichImage } from "../src/app/api/immich/image/route";
import { FAMILY, routeRequest, withTableDb } from "./helpers/table-db";

/**
 * Both proxies build their URL as `<trusted base from settings>/<path>/<id>`,
 * where the id comes straight off the query string. The host is safe — it's
 * the family's stored, PIN-protected Home Assistant / Immich address — but
 * the path wasn't: an id like "../../states" walks out of the intended
 * endpoint and reaches others on that same service, carrying the family's
 * token or API key with it.
 *
 * Bounded (same host, GET, the family's own credentials) but the app was
 * letting a request reach endpoints it never meant to expose.
 */

const db = withTableDb();
const picture = () => new Response(new Uint8Array([255, 216, 255]), { headers: { "content-type": "image/jpeg" } });

test.beforeEach(() => {
  db.elsewhere = picture;
  db.tables.settings = [
    { family_id: FAMILY, key: "home_assistant", value: { url: "http://ha.invalid:8123" } },
    { family_id: FAMILY, key: "immich", value: { url: "http://immich.invalid:2283" } },
  ];
  db.tables.integration_secrets = [
    { family_id: FAMILY, key: "home_assistant", value: { access_token: "ha-token" } },
    { family_id: FAMILY, key: "immich", value: { api_key: "immich-key" } },
  ];
});

/** Asks a proxy, and says what it answered and which address it fetched. */
async function ask(route: typeof haCamera, path: string, query: Record<string, string>) {
  db.outside = [];
  const res = await route(routeRequest("GET", `${path}?${new URLSearchParams({ family_id: FAMILY, ...query })}`));
  return { status: res.status, fetched: db.outside.map((r) => r.url) };
}
const camera = (entity_id: string, more = {}) => ask(haCamera, "/api/homeassistant/camera", { entity_id, ...more });
const image = (asset_id: string, more = {}) => ask(immichImage, "/api/immich/image", { asset_id, ...more });

test.describe("Home Assistant entity ids", () => {
  test("real entity ids still pass", async () => {
    // The first is straight off the live install.
    for (const id of ["sensor.roborock_s7_maxv_batterie", "camera.front_door", "binary_sensor.motion_1", "light.kitchen_2"]) {
      expect(await camera(id)).toEqual({ status: 200, fetched: [`http://ha.invalid:8123/api/camera_proxy/${id}`] });
    }
    expect(db.outside[0].headers.get("authorization")).toBe("Bearer ha-token");
    expect((await camera("camera.front_door", { type: "stream" })).fetched).toEqual(["http://ha.invalid:8123/api/camera_proxy_stream/camera.front_door"]);
  });

  test("anything else is refused, and nothing is fetched with the family's token", async () => {
    for (const id of [
      "../../states",
      "camera.front/../../states",
      "camera.front_door/extra",
      "camera.front_door?foo=bar",
      "camera.front_door#frag",
      "camera.front_door%2f..",
      "..%2f..%2fstates",
      "@evil.example.com/",
      "camera.front_door ",
      "",
      // Uppercase and dots beyond one are not entity ids either.
      "Camera.Front",
      "a.b.c",
      "nodot",
    ]) {
      for (const type of ["snapshot", "stream"]) {
        expect(await camera(id, { type }), JSON.stringify(id)).toEqual({ status: 400, fetched: [] });
      }
    }
  });
});

test.describe("Immich asset ids", () => {
  const ID = "29b63c67-59c2-4bda-aeee-2e89915b4a01";

  test("a real UUID passes", async () => {
    for (const id of [ID, ID.toUpperCase()]) {
      expect(await image(id)).toEqual({ status: 200, fetched: [`http://immich.invalid:2283/api/assets/${id}/thumbnail?size=preview`] });
    }
  });

  test("anything that could leave the path is refused, and nothing is fetched with the family's key", async () => {
    for (const id of ["../../users", `${ID}/../../users`, `${ID}?x=1`, "not-a-uuid", ""]) {
      expect(await image(id), JSON.stringify(id)).toEqual({ status: 400, fetched: [] });
    }
  });

  test("size is restricted to the three Immich understands", async () => {
    // It lands in the query string, so an unchecked value could append
    // parameters of the caller's choosing.
    const at = async (size: string) => (await image(ID, { size })).fetched[0].split(ID)[1];
    expect(await at("original")).toBe("/original");
    expect(await at("thumbnail")).toBe("/thumbnail?size=thumbnail");
    expect(await at("preview&foo=bar")).toBe("/thumbnail?size=preview");
    expect(await at("../../")).toBe("/thumbnail?size=preview");
  });
});
