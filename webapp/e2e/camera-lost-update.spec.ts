import { test, expect } from "@playwright/test";
import { GET as readSetting, PUT as saveSetting } from "../src/app/api/settings/route";
import { appProbe, type AppProbe } from "./helpers/hook-probe";
import { FAMILY, routeRequest, withTableDb } from "./helpers/table-db";

/**
 * Every camera mutation rewrites the whole `cameras` array, and each read
 * that array out of `useCameraSettings()` — a value captured when the
 * component last rendered.
 *
 * So two changes in quick succession both computed from the same starting
 * list, and the second overwrote the first. Delete two cameras and the one
 * you deleted first comes back, because the second write still had it.
 * `staleTime: 30000` widened that window a great deal.
 *
 * Here the real hooks run against the real settings route. That a change
 * starts from the list as it is on the server, and stops when it cannot be
 * read, is in settings-no-blind-write.spec.ts.
 */

const db = withTableDb();
let app: AppProbe;
const camera = (id: string, position: number) => ({ id, name: id, position, enabled: true, stream_type: "rtsp", stream_url: `rtsp://10.0.0.5/${id}` });
const stored = () => (db.setting("cameras") as { cameras: { id: string; name: string; position: number }[] }).cameras;

test.beforeEach(async () => {
  db.tables.settings = [{ family_id: FAMILY, key: "cameras", value: { cameras: [camera("a", 0), camera("b", 1), camera("c", 2)] } }];
  db.elsewhere = (url, init) => {
    const method = init?.method ?? "GET";
    const request = routeRequest(method, url, init?.body ?? undefined);
    return method === "PUT" ? saveSetting(request) : readSetting(request);
  };
  app = await appProbe(db);
});
test.afterEach(() => app.close());

const mount = async () => {
  const cameras = require("../src/hooks/use-cameras") as typeof import("../src/hooks/use-cameras");
  const hook = await app.hook(() => ({ list: cameras.useCameraSettings(), add: cameras.useAddCamera(), remove: cameras.useDeleteCamera(), update: cameras.useUpdateCamera(), reorder: cameras.useReorderCameras() }));
  await app.until(() => hook().list.isSuccess, "the cameras");
  return hook;
};

test("two cameras deleted one after the other are both gone, and the positions close up", async () => {
  const hook = await mount();
  // From one render, as two quick taps come: neither sees the other's result.
  const { remove } = hook();
  await app.act(async () => {
    await remove.mutateAsync("a");
    await remove.mutateAsync("b");
  });
  expect(stored().map((c) => [c.id, c.position])).toEqual([["c", 0]]);
});

test("two cameras added one after the other are both kept", async () => {
  const { add } = (await mount())();
  await app.act(async () => {
    await add.mutateAsync({ name: "x", stream_type: "rtsp", stream_url: "rtsp://10.0.0.5/x", enabled: true } as never);
    await add.mutateAsync({ name: "y", stream_type: "rtsp", stream_url: "rtsp://10.0.0.5/y", enabled: true } as never);
  });
  expect(stored().map((c) => [c.name, c.position])).toEqual([["a", 0], ["b", 1], ["c", 2], ["x", 3], ["y", 4]]);
});

test("a camera changed or moved right after another was deleted does not bring that one back", async () => {
  const { remove, update, reorder } = (await mount())();
  await app.act(async () => {
    await remove.mutateAsync("a");
    await update.mutateAsync({ cameraId: "b", updates: { name: "Garten" } });
  });
  expect(stored().map((c) => c.name)).toEqual(["Garten", "c"]);
  await app.act(async () => {
    await update.mutateAsync({ cameraId: "c", updates: { name: "Tor" } });
    await reorder.mutateAsync(["c", "b"]);
  });
  expect(stored().map((c) => [c.name, c.position]).sort()).toEqual([["Garten", 1], ["Tor", 0]]);
});

test("the list on screen has the change at once, not only after it was read again", async () => {
  const hook = await mount();
  const answer = db.elsewhere;
  db.elsewhere = (url, init) => (init?.method === "PUT" || db.writes.length === 0 ? answer(url, init) : new Promise(() => {}));
  await app.act(() => hook().remove.mutateAsync("a"));
  await app.until(() => hook().list.data?.cameras.length === 2, "the shorter list");
  expect(hook().list.data?.cameras.map((c) => c.id)).toEqual(["b", "c"]);
});
