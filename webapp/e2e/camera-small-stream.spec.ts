import { expect, test } from "@playwright/test";
import { inspect } from "node:util";
import { NextRequest } from "next/server";
import { POST as offerPost } from "../src/app/api/cameras/webrtc/route";
import { POST as testPost } from "../src/app/api/cameras/test/route";
import { GET as settingsGet, PUT as settingsPut } from "../src/app/api/settings/route";
import { savedStreams, smallSource, smallStreamOf, suggestSmallStream, withoutAway } from "../src/lib/camera-small-stream";
import { moveCameraLogin } from "../src/lib/camera-login";
import { splitSecrets } from "../src/lib/integration-secrets";
import { jpegSize } from "../src/lib/jpeg-size";
import { SESSION_ROW, STUB_FAMILY, installRouteDbStub, routeDbAnswer, rows, stubCookie } from "./helpers/route-db-stub";
import { lanPeer } from "./helpers/test-peer";
import type { CameraConfig } from "../src/types/home-assistant";

/**
 * A camera's optional small stream: what counts as one, that its login is
 * kept and used like the ones of the camera's other addresses, that the server
 * and not the browser picks the address, and the test before saving.
 */

const KEY = "cameras";
const PW = "S3cr3t-pw";
type Cam = Record<string, any>;
const cam = (over: Cam = {}): Cam => ({
  id: "door", name: "Door", stream_type: "rtsp", stream_url: "rtsp://10.0.0.5:554/Streaming/Channels/101",
  small_stream_url: "rtsp://10.0.0.5:554/Streaming/Channels/102", enabled: true, position: 0, created_at: "2026-01-01T00:00:00Z", ...over,
});

test.describe("what a small stream is", () => {
  const named = (query: string, over: Cam = {}) => cam({ stream_type: "webrtc", stream_url: `/api/cameras/webrtc?${query}`, small_stream_url: undefined, ...over });

  test("an address or a stream name; for a named camera also the &away= of its own address", () => {
    expect(smallStreamOf(cam() as never)).toBe("rtsp://10.0.0.5:554/Streaming/Channels/102");
    expect(smallStreamOf(cam({ small_stream_url: "door_small" }) as never)).toBe("door_small");
    expect(smallStreamOf(named("src=yard&away=yard_small") as never)).toBe("yard_small");
    expect(smallStreamOf(named("src=yard&away=yard_small", { small_stream_url: "yard_tiny" }) as never)).toBe("yard_tiny");
    expect(smallSource("/api/cameras/webrtc?src=yard_small")).toEqual({ name: "yard_small" });
  });
  test("none for MJPEG, for a camera played by another server, or when nothing usable is entered", () => {
    for (const camera of [
      cam({ stream_type: "mjpeg" }), cam({ small_stream_url: undefined }), cam({ small_stream_url: "" }), cam({ small_stream_url: 5 }), cam({ small_stream_url: {} }),
      cam({ small_stream_url: "exec:ffmpeg -i x" }), cam({ small_stream_url: "exec:rtsp://x/y" }), cam({ small_stream_url: "rtsp://10.0.0.5/s#transport=ws://other/" }),
      named("src=yard"), named("src=yard&away=rtsp://x/y"), named("src=yard", { stream_url: "http://10.0.0.9:1984/api/webrtc?src=yard", small_stream_url: "yard_small" }),
      // `&away=` in an RTSP camera's own address is part of that address.
      cam({ stream_url: "rtsp://10.0.0.5/live?x=1&away=small", small_stream_url: undefined }),
    ]) {
      expect(smallStreamOf(camera as never), JSON.stringify(camera)).toBeNull();
    }
  });
  test("saved without a change to them, a camera's addresses stay as they are", () => {
    const old = named("src=yard&away=yard_small") as never as CameraConfig;
    const large = withoutAway(old.stream_url);
    expect(savedStreams(old, large, "yard_small")).toEqual({ stream_url: old.stream_url, small_stream_url: undefined });
    // Changed, the small one moves to the field of its own; emptied, it is gone.
    expect(savedStreams(old, large, "yard_tiny")).toEqual({ stream_url: large, small_stream_url: "yard_tiny" });
    expect(savedStreams(old, large, "")).toEqual({ stream_url: large, small_stream_url: undefined });
    expect(savedStreams(old, "/api/cameras/webrtc?src=door", "yard_small")).toEqual({ stream_url: "/api/cameras/webrtc?src=door", small_stream_url: "yard_small" });
    expect(savedStreams(null, large, "yard_small")).toEqual({ stream_url: large, small_stream_url: "yard_small" });
  });
  test("the dialog shows a named camera's &away= in the field of its own", () => {
    expect(withoutAway("/api/cameras/webrtc?src=yard&away=yard_small")).toBe("/api/cameras/webrtc?src=yard");
    expect(withoutAway("/api/cameras/webrtc?away=yard_small&src=yard")).toBe("/api/cameras/webrtc?src=yard");
    for (const same of ["/api/cameras/webrtc?src=yard", "rtsp://10.0.0.5/live?a=1&away=b", ""]) expect(withoutAway(same)).toBe(same);
  });
  test("a suggestion only where the maker's addresses follow a pattern", () => {
    const cases: [string, string | undefined][] = [
      ["rtsp://10.0.0.5:554/Streaming/Channels/101", "rtsp://10.0.0.5:554/Streaming/Channels/102"],
      ["rtsp://u:p@10.0.0.5/Streaming/channels/1601?transportmode=unicast", "rtsp://u:p@10.0.0.5/Streaming/channels/1602?transportmode=unicast"],
      ["rtsp://10.0.0.5/cam/realmonitor?channel=1&subtype=0", "rtsp://10.0.0.5/cam/realmonitor?channel=1&subtype=1"],
      ["rtsp://10.0.0.5/cam/realmonitor?subtype=0&channel=2#backchannel=0", "rtsp://10.0.0.5/cam/realmonitor?subtype=1&channel=2#backchannel=0"],
      ["rtsp://10.0.0.5/Streaming/Channels/102", undefined], ["rtsp://10.0.0.5/Streaming/Channels/1010", undefined],
      ["rtsp://10.0.0.5/cam/realmonitor?channel=1&subtype=1", undefined], ["rtsp://10.0.0.5/cam/realmonitor?subtype=00", undefined],
      ["rtsp://10.0.0.5/live/main", undefined], ["/api/cameras/webrtc?src=door", undefined], ["", undefined],
    ];
    for (const [large, small] of cases) expect(suggestSmallStream(large)?.address, large).toBe(small);
    expect(suggestSmallStream(cases[1][0])?.channel).toEqual({ large: "1601", small: "1602" });
  });
});

test.describe("its login", () => {
  const login = { username: "admin", password: PW };
  test("typed into the address it leaves it, and is not in what is saved for every screen", () => {
    const { publicValue, secretValue } = splitSecrets(KEY, { cameras: [cam({ small_stream_url: `rtsp://sub:${PW}@10.0.0.5/s2`, auth: { username: "u", password: "p", type: "basic" } })] });
    expect(JSON.stringify(publicValue)).not.toContain(PW);
    expect(JSON.stringify(secretValue)).toContain(PW);
  });
  test("the same one in both addresses goes into the fields once", () => {
    const moved = moveCameraLogin(cam({ stream_url: `rtsp://admin:${PW}@10.0.0.5/1`, small_stream_url: `rtsp://admin:${PW}@10.0.0.5/2` }));
    expect([moved.auth.password, moved.stream_auth, moved.small_stream_auth]).toEqual([PW, undefined, undefined]);
  });
  test("the large stream's login typed again replaces the fields, as without a small stream", () => {
    const fields = { username: "u", password: "old", type: "basic" };
    for (const small_stream_url of [undefined, "rtsp://10.0.0.5/2", "door_small"]) {
      const moved = moveCameraLogin(cam({ stream_url: `rtsp://admin:${PW}@10.0.0.5/1`, small_stream_url, auth: fields }));
      expect([moved.auth, moved.stream_auth], String(small_stream_url)).toEqual([{ ...login, type: "basic" }, undefined]);
    }
  });
  test("one on another host keeps its own", () => {
    const moved = moveCameraLogin(cam({ stream_url: `rtsp://admin:${PW}@10.0.0.5/1`, small_stream_url: "rtsp://10.0.0.9/2" }));
    expect([moved.auth, moved.stream_auth]).toEqual([undefined, login]);
  });
});

/** A JPEG header of this size, and nothing behind it. */
const jpeg = (width: number, height: number) =>
  new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1, 0xff, 0xc0, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 17, 0]);

test("a JPEG's size is read from its header", () => {
  expect(jpegSize(jpeg(2560, 1440))).toEqual({ width: 2560, height: 1440 });
  for (const bad of [new Uint8Array(), new Uint8Array([0xff, 0xd8]), jpeg(0, 9), new TextEncoder().encode("<html>not a picture</html>")]) expect(jpegSize(bad)).toBeNull();
});

test.describe("the routes", () => {
  installRouteDbStub();
  const real = { fetch: globalThis.fetch, warn: console.warn, error: console.error, log: console.log, go: process.env.GO2RTC_URL };
  /** What go2rtc was asked, as "POST webrtc <source>". */
  let asked: string[] = [];
  let bridge: (what: string, src: string) => Response;
  let logged = "";
  let family = 0;

  test.beforeEach(() => {
    process.env.GO2RTC_URL = "http://go2rtc.small-stream.invalid";
    // Its own family per test: the limit counts per family, in this process.
    SESSION_ROW.family_id = `c1a0de00-5e55-4000-8000-0000000fc${String(++family).padStart(3, "0")}`;
    SESSION_ROW.settings_unlocked_until = null;
    asked = [];
    logged = "";
    bridge = (what) => (what === "webrtc" ? Response.json({ type: "answer", sdp: "v=0" }) : new Response(null));
    console.warn = console.error = console.log = (...args: unknown[]) => { logged += args.map((a) => (typeof a === "string" ? a : inspect(a, { depth: 9 }))).join(" ") + "\n"; };
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      const table = url.pathname.split("/").pop() ?? "";
      if ((init?.method ?? "GET") !== "GET" && (table === "settings" || table === "integration_secrets")) {
        const { value } = JSON.parse(String(init?.body)) as Cam;
        rows[table] = [...rows[table].filter((r) => r.key !== KEY), { family_id: SESSION_ROW.family_id, key: KEY, value }];
        return Response.json({ key: KEY, value }, { status: 201 });
      }
      const db = routeDbAnswer(input, init);
      if (db && new Headers(init?.headers).get("accept")?.includes("pgrst.object")) return Response.json((await db.json())[0]);
      if (db) return db;
      const src = url.searchParams.get("src") ?? "";
      asked.push(`${init?.method ?? "GET"} ${table} ${src}`);
      return bridge(table, src);
    }) as typeof fetch;
  });
  test.afterEach(() => {
    globalThis.fetch = real.fetch;
    Object.assign(console, { warn: real.warn, error: real.error, log: real.log });
    if (real.go === undefined) delete process.env.GO2RTC_URL;
    else process.env.GO2RTC_URL = real.go;
    SESSION_ROW.family_id = STUB_FAMILY;
  });

  const request = (path: string, method: string, body?: unknown, headers: Record<string, string> = {}) =>
    new NextRequest(`http://localhost:3000${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { cookie: stubCookie, "content-type": "application/json", ...headers } });
  const save = (...cameras: Cam[]) => settingsPut(request("/api/settings", "PUT", { family_id: SESSION_ROW.family_id, key: KEY, value: { cameras } }));
  const shown = async (): Promise<Cam[]> => (await (await settingsGet(request(`/api/settings?family_id=${SESSION_ROW.family_id}&key=${KEY}`, "GET"))).json()).value.cameras;
  const offer = (query: string, headers?: Record<string, string>) => offerPost(request(`/api/cameras/webrtc?${query}`, "POST", { type: "offer", sdp: "v=0" }, headers));
  const auth = { username: "admin", password: PW, type: "digest" };
  const LARGE = `rtsp://admin:${PW}@10.0.0.5:554/Streaming/Channels/101`;
  const SMALL = `rtsp://admin:${PW}@10.0.0.5:554/Streaming/Channels/102`;

  test.describe("which stream is played", () => {
    test("the server picks the address for the quality asked for, and says which it was", async () => {
      await save(cam({ auth }));
      for (const [quality, headers, src, stream] of [
        ["high", {}, LARGE, "large"], ["low", lanPeer(), SMALL, "small"], ["auto", lanPeer(), LARGE, "large"], ["auto", {}, SMALL, "small"],
      ] as const) {
        asked = [];
        const res = await offer(`camera_id=door&quality=${quality}`, headers);
        expect(asked, quality).toEqual([`POST webrtc ${src}`]);
        const text = await res.text();
        expect(JSON.parse(text)).toEqual({ type: "answer", sdp: "v=0", stream });
        expect(text).not.toContain("10.0.0.5");
      }
    });
    test("a camera without a small stream is played as before, whatever is asked for", async () => {
      await save(cam({ auth, small_stream_url: undefined }));
      for (const query of ["", "&quality=low", "&quality=auto"]) {
        asked = [];
        expect(await (await offer(`camera_id=door${query}`)).json(), query).toEqual({ type: "answer", sdp: "v=0" });
        expect(asked, query).toEqual([`POST webrtc ${LARGE}`]);
      }
      // Also when go2rtc does not know it: nothing more is asked of it than before.
      bridge = () => new Response("stream not found", { status: 404 });
      asked = [];
      expect((await offer("camera_id=door")).status).toBe(404);
      expect(asked).toHaveLength(1);
    });
    test("a named camera plays its names, also the one from &away=", async () => {
      await save(cam({ stream_type: "webrtc", stream_url: "/api/cameras/webrtc?src=yard&away=yard_small", small_stream_url: undefined }));
      await offer("camera_id=door&quality=high");
      await offer("camera_id=door&quality=low");
      expect(asked).toEqual(["POST webrtc yard", "POST webrtc yard_small"]);
    });
    test("an address go2rtc has not opened yet is announced to it, without writing its config", async () => {
      await save(cam({ auth }));
      let known = false;
      bridge = (what) => {
        if (what === "streams") known = true;
        return known ? Response.json({ type: "answer", sdp: "v=0" }) : new Response("stream not found", { status: 404 });
      };
      expect((await offer("camera_id=door&quality=low")).status).toBe(200);
      expect(asked).toEqual([`POST webrtc ${SMALL}`, `PATCH streams ${SMALL}`, `POST webrtc ${SMALL}`]);
      expect(logged).not.toContain(PW);
    });
    test("a stream that does not come is named in the refusal, and nothing of the address", async () => {
      await save(cam({ auth }));
      bridge = () => new Response(`dial ${SMALL}: refused`, { status: 500 });
      const res = await offer("camera_id=door&quality=low");
      expect(await res.json()).toEqual({ error: "Streaming bridge returned 500", stream: "small" });
      expect(logged).not.toContain(PW);
    });
    test("anything but the three qualities, and a camera this family does not have, are refused", async () => {
      await save(cam({ auth }));
      expect((await offer("camera_id=door&quality=rtsp://10.0.0.9/x")).status).toBe(400);
      rows.settings.push({ family_id: STUB_FAMILY, key: KEY, value: { cameras: [cam({ id: "theirs" })] } });
      expect((await offer("camera_id=theirs&quality=low")).status).toBe(404);
      expect(asked).toEqual([]);
    });
    test("a restored small stream that could send the login elsewhere is not played", async () => {
      rows.settings.push({ family_id: SESSION_ROW.family_id, key: KEY, value: { cameras: [cam({ small_stream_url: "rtsp://10.0.0.5/2#transport=ws://10.0.0.9/", auth: { username: "admin", type: "digest" } })] } });
      rows.integration_secrets.push({ family_id: SESSION_ROW.family_id, key: KEY, value: { cameras: { door: { auth: { password: PW } } } } });
      await offer("camera_id=door&quality=low");
      expect(asked).toEqual([`POST webrtc ${LARGE}`]);
    });
  });

  test.describe("saving", () => {
    test("keeps its own login apart, shows it masked, and signs in with it", async () => {
      expect((await save(cam({ small_stream_url: `rtsp://sub:${PW}@10.0.0.9/2`, auth: { ...auth, password: "large-pw" } }))).status).toBe(200);
      expect(JSON.stringify(rows.settings)).not.toContain(PW);
      const [camera] = await shown();
      expect(JSON.stringify(camera)).not.toContain(PW);
      expect(camera.small_stream_auth.username).toBe("sub");
      expect((await save({ ...camera, name: "Gate" })).status).toBe(200);
      await offer("camera_id=door&quality=low");
      expect(asked).toEqual([`POST webrtc rtsp://sub:${PW}@10.0.0.9/2`]);
      // Another host: that login was not entered for it, and neither was the fields'.
      const before = structuredClone(rows);
      expect((await save({ ...camera, small_stream_url: "rtsp://10.0.0.77/2" })).status).toBe(400);
      expect(rows).toEqual(before);
    });
    test("on the large stream's machine it signs in with that one's own login", async () => {
      await save(cam({ stream_url: LARGE, snapshot_url: "http://10.0.0.99/s.jpg" }));
      expect((await shown())[0].stream_auth.username).toBe("admin");
      await offer("camera_id=door&quality=low");
      expect(asked).toEqual([`POST webrtc ${SMALL}`]);
    });
    test("a stored password does not go to a small stream on another host", async () => {
      await save(cam({ small_stream_url: undefined, auth }));
      const [camera] = await shown();
      const before = structuredClone(rows);
      const res = await save({ ...camera, small_stream_url: "rtsp://10.0.0.77/2" });
      expect([res.status, (await res.text()).includes("10.0.0.77")]).toEqual([400, false]);
      expect(rows).toEqual(before);
      for (const small_stream_url of ["rtsp://10.0.0.5/2", "door_small", "/api/cameras/webrtc?src=door_small"]) {
        expect((await save({ ...camera, small_stream_url })).status, small_stream_url).toBe(200);
      }
    });
    test("refuses what go2rtc is not asked to play", async () => {
      for (const small_stream_url of ["exec:ls", "ffmpeg:virtual?x", "10.0.0.5/live", "rtsp://name:12/34@cam/2", "rtsp://cam\\x/2", 7]) {
        const res = await save(cam({ small_stream_url }));
        expect(res.status, String(small_stream_url)).toBe(400);
      }
      expect(rows.settings).toEqual([]);
    });
  });

  test.describe("the test before saving", () => {
    const tryIt = async (camera: unknown) => {
      asked = [];
      const res = await testPost(request("/api/cameras/test", "POST", { camera }));
      return { status: res.status, body: (await res.json()) as Cam };
    };
    const pictures = (small: BodyInit | null, large: BodyInit | null = jpeg(2560, 1440)) => {
      bridge = (_, src) => new Response(src.endsWith("102") ? small : large);
    };

    test("a smaller picture: both sizes and the picture", async () => {
      pictures(jpeg(640, 360));
      const { status, body } = await tryIt(cam({ id: undefined, auth }));
      expect(status).toBe(200);
      expect(body).toEqual({ outcome: "ok", size: { width: 640, height: 360 }, large: { width: 2560, height: 1440 }, image: expect.stringMatching(/^data:image\/jpeg;base64,/) });
      expect(asked.sort()).toEqual([`GET frame.jpeg ${LARGE}`, `GET frame.jpeg ${SMALL}`]);
    });
    test("the same size, no answer, something that is no picture, and a large stream that is away", async () => {
      pictures(jpeg(2560, 1440));
      expect((await tryIt(cam({ id: undefined }))).body).toEqual({ outcome: "same", size: { width: 2560, height: 1440 }, large: { width: 2560, height: 1440 } });
      for (const nothing of [null, "rtsp: wrong user/pass for rtsp://admin:x@10.0.0.5"]) {
        pictures(nothing);
        expect((await tryIt(cam({ id: undefined }))).body).toEqual({ outcome: "none" });
      }
      bridge = () => { throw new Error(`connect ${SMALL}`); };
      expect((await tryIt(cam({ id: undefined, auth }))).body).toEqual({ outcome: "none" });
      expect(logged).not.toMatch(/S3cr3t|10\.0\.0/);
      pictures(jpeg(640, 360), null);
      expect((await tryIt(cam({ id: undefined }))).body.large).toBeNull();
    });
    test("a stored password is used for its own host only", async () => {
      await save(cam({ small_stream_url: undefined, auth }));
      const [camera] = await shown();
      pictures(jpeg(640, 360));
      await tryIt({ ...camera, small_stream_url: "rtsp://10.0.0.5:554/Streaming/Channels/102" });
      expect(asked).toContain(`GET frame.jpeg ${SMALL}`);
      const other = await tryIt({ ...camera, small_stream_url: "rtsp://10.0.0.77/102" });
      expect([other.status, other.body]).toEqual([400, { error: "password_again" }]);
      expect(asked).toEqual([]);
      // The mask sent for a camera that is not stored is no password.
      await tryIt({ ...camera, id: undefined, stream_url: "rtsp://10.0.0.77/101", small_stream_url: "rtsp://10.0.0.77/102" });
      expect(asked.join()).not.toMatch(/S3cr3t|secret_stored/);
    });
    test("another family's camera, an MJPEG one and an unusable address are refused before anything is asked", async () => {
      rows.settings.push({ family_id: STUB_FAMILY, key: KEY, value: { cameras: [cam({ id: "theirs" })] } });
      expect((await tryIt(cam({ id: "theirs" }))).status).toBe(404);
      const bad = [cam({ stream_type: "mjpeg" }), cam({ small_stream_url: undefined }), cam({ small_stream_url: "exec:ls" }), cam({ small_stream_url: "rtsp://u:1/2@cam/s" }), cam({ small_stream_url: "x".repeat(5000) }), cam({ auth: { password: {} } }), null, "x"];
      for (const camera of bad.map((c) => (c && typeof c === "object" ? { ...c, id: undefined } : c))) expect((await tryIt(camera)).status, JSON.stringify(camera)?.slice(0, 90)).toBe(400);
      expect(asked).toEqual([]);
    });
    test("needs a session and the settings PIN, and stops after twenty in a minute", async () => {
      const without = await testPost(new NextRequest("http://localhost:3000/api/cameras/test", { method: "POST", body: "{}" }));
      expect(without.status).toBe(401);
      pictures(jpeg(640, 360));
      for (let i = 0; i < 20; i++) expect((await tryIt(cam({ id: undefined }))).status).toBe(200);
      expect((await tryIt(cam({ id: undefined }))).status).toBe(429);
      rows.integration_secrets.push({ family_id: SESSION_ROW.family_id, key: "settings_pin", value: { pin: "1234" } });
      expect(await tryIt(cam({ id: undefined }))).toEqual({ status: 403, body: { error: "pin_required" } });
      expect(asked).toEqual([]);
    });
  });
});
