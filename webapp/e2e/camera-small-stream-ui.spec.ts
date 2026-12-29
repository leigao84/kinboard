import { expect, test, type Page } from "@playwright/test";
import { establishSession } from "./session";

/**
 * The small stream in a camera's dialog: suggested, entered with one tap,
 * tested, saved. And the X of a dialog, which every dialog shares: large
 * enough to hit, in a real browser, because the width it asks for in its
 * classes was overruled by the panel's.
 *
 * The camera list and the test's answer are served to the page and the save is
 * caught, so no family's data is touched. Needs FAMILY_CODE (a running stack).
 */
const familyCode = process.env.FAMILY_CODE;
test.skip(!familyCode, "Set FAMILY_CODE for the local stack");
test.use({ serviceWorkers: "block" });

type Cam = Record<string, unknown>;
const HIKVISION = "rtsp://192.0.2.20:554/Streaming/Channels/101";
const camera = (over: Cam): Cam => ({ id: "cam-e2e", name: "E2E driveway", stream_type: "rtsp", stream_url: HIKVISION, enabled: true, position: 0, created_at: "2026-12-01T00:00:00Z", ...over });
const PICTURE = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";

async function openDialog(page: Page, saved: Cam) {
  const saves: Cam[] = [];
  const tests: Cam[] = [];
  await page.route(/\/api\/settings\?.*key=cameras(&|$)/, (route) => route.fulfill({ json: { key: "cameras", value: { cameras: [saved] } } }));
  await page.route("**/api/settings", async (route) => {
    if (route.request().method() !== "PUT" || route.request().postDataJSON().key !== "cameras") return route.fallback();
    saves.push(route.request().postDataJSON().value.cameras[0]);
    return route.fulfill({ json: { key: "cameras", value: route.request().postDataJSON().value } });
  });
  await page.route("**/api/cameras/test", async (route) => {
    tests.push(route.request().postDataJSON().camera);
    return route.fulfill({ json: { outcome: "ok", size: { width: 640, height: 360 }, large: { width: 2560, height: 1440 }, image: PICTURE } });
  });
  await establishSession(page, familyCode!, "claude-small-stream");
  await page.goto("/settings/cameras", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Edit E2E driveway", exact: true }).click({ timeout: 60_000 });
  await expect(page.getByRole("dialog")).toBeVisible();
  return { saves, tests, dialog: page.getByRole("dialog") };
}

test("suggested, entered and tested with one tap, and saved", async ({ page }) => {
  const { dialog, saves, tests } = await openDialog(page, camera({}));
  const field = dialog.getByLabel("Small stream (optional)");
  await expect(field).toHaveValue("");
  await expect(dialog.getByText("Hikvision detected")).toBeVisible();
  expect(tests).toEqual([]);
  await dialog.getByRole("button", { name: "Use and test" }).click();
  await expect(field).toHaveValue("rtsp://192.0.2.20:554/Streaming/Channels/102");
  await expect(dialog.getByRole("status")).toContainText("2560");
  expect(tests).toHaveLength(1);
  expect(tests[0]).toMatchObject({ id: "cam-e2e", stream_url: HIKVISION, small_stream_url: "rtsp://192.0.2.20:554/Streaming/Channels/102" });
  // A result is about the address it was asked for.
  await field.fill("rtsp://192.0.2.20:554/other");
  await expect(dialog.getByRole("status")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  expect(saves[0]).toMatchObject({ small_stream_url: "rtsp://192.0.2.20:554/other", stream_url: HIKVISION });
});

test("a named camera's &away= is in the field, and stays its small stream when saved", async ({ page }) => {
  const { dialog, saves } = await openDialog(page, camera({ stream_type: "webrtc", stream_url: "/api/cameras/webrtc?src=yard&away=yard_small" }));
  await expect(dialog.getByLabel("Small stream (optional)")).toHaveValue("yard_small");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  // Not rewritten: an older version, after going back to one, knows it only from there.
  expect(saves[0].stream_url).toBe("/api/cameras/webrtc?src=yard&away=yard_small");
  expect(saves[0].small_stream_url).toBeUndefined();
});

test("and moves to the field of its own when it is changed there", async ({ page }) => {
  const { dialog, saves } = await openDialog(page, camera({ stream_type: "webrtc", stream_url: "/api/cameras/webrtc?src=yard&away=yard_small" }));
  await dialog.getByLabel("Small stream (optional)").fill("yard_tiny");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  expect(saves[0]).toMatchObject({ stream_url: "/api/cameras/webrtc?src=yard", small_stream_url: "yard_tiny" });
});

test("no field for an MJPEG camera", async ({ page }) => {
  const { dialog } = await openDialog(page, camera({ stream_type: "mjpeg", stream_url: "http://192.0.2.20/mjpeg" }));
  await expect(dialog.getByLabel("Stream URL")).toBeVisible();
  await expect(dialog.getByLabel("Small stream (optional)")).toHaveCount(0);
});

test("the X of a dialog is 44 pixels wide and high", async ({ page }) => {
  const { dialog } = await openDialog(page, camera({}));
  // The opening animation scales the panel.
  await expect.poll(async () => Math.round((await dialog.getByRole("button", { name: "Close" }).boundingBox())!.width)).toBeGreaterThanOrEqual(44);
  expect((await dialog.getByRole("button", { name: "Close" }).boundingBox())!.height).toBeGreaterThanOrEqual(43.9);
});
