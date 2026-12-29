import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";

/**
 * The Photos page (/photos) in a browser, after the 2026-12 redesign. The
 * audit behind it found:
 *
 *  - a library of 230 photos headed "200 Fotos", with the 30 oldest
 *    nowhere, because one request without an offset was all there was;
 *  - a failed load drawn as "Noch keine Fotos. Verbinde eine Fotoquelle";
 *  - a viewer that left focus on the grid behind it, scrolled the page
 *    underneath, ignored a swipe, and left the page on Back.
 *
 * The family's library is answered by page.route (service worker blocked,
 * every route counted), 230 photos over two years and 10 without a date, so
 * nothing is uploaded. In a family of its own, removed with its devices
 * afterwards. Run it per engine: `--project=desktop` and `--project=webkit`.
 */

test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE: a running stack");

const FAMILY = "c1a0de00-0f07-4000-8000-0000000f0701";
const JOIN_CODE = "CLAUDEPHOTO";
const DEVICE = "claude-photos-page";

function psql(sql: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-v", "ON_ERROR_STOP=1"],
    { input: sql, encoding: "utf8" },
  ).trim();
}

function purge() {
  psql(`SELECT set_config('kinboard.hard_delete', 'on', false);
    DELETE FROM devices WHERE family_id = '${FAMILY}' OR hardware_id LIKE 'e2e-${DEVICE}%';
    DELETE FROM families WHERE id = '${FAMILY}';`);
}

test.beforeAll(() => {
  purge();
  psql(`INSERT INTO families (id, name, join_code, setup_completed) VALUES ('${FAMILY}', 'claude-photos-page', '${JOIN_CODE}', true);
    INSERT INTO settings (family_id, key, value) VALUES ('${FAMILY}', 'locale', '"de"');
    INSERT INTO settings (family_id, key, value) VALUES ('${FAMILY}', 'timezone', '"Europe/Berlin"');
    INSERT INTO settings (family_id, key, value) VALUES ('${FAMILY}', 'photo_source', '{"source":"upload"}');
    INSERT INTO settings (family_id, key, value) VALUES ('${FAMILY}', 'widget_visibility', '{"photos": true}');
    INSERT INTO settings (family_id, key, value) VALUES ('${FAMILY}', 'screensaver', '{"screensaverTimeout":0,"photoRotationInterval":3}');`);
});

test.afterAll(() => {
  purge();
  expect(psql(`SELECT count(*) FROM families WHERE id = '${FAMILY}'`)).toBe("0");
  expect(psql(`SELECT count(*) FROM devices WHERE hardware_id LIKE 'e2e-${DEVICE}%'`)).toBe("0");
});

test.use({ serviceWorkers: "block", timezoneId: "Europe/Berlin", locale: "de-DE" });

// A 1x1 PNG: the grid and the viewer need an image, not a particular one.
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

interface StubPhoto {
  id: string;
  url: string;
  thumbnailUrl: string;
  width: number;
  height: number;
  takenAt: string | null;
  takenAtUtcOffsetSec: number | null;
  locationName: string | null;
  uploadedAt: string;
  byteSize: number;
}

/** 230 photos, newest first: 220 a few days apart back from 20 Nov 2026, then 10 without a date. */
function library(): StubPhoto[] {
  const start = Date.UTC(2026, 10, 20, 10);
  return Array.from({ length: 230 }, (_, i) => ({
    id: `claude-photo-${String(i).padStart(3, "0")}`,
    url: `/claude-photos/${i}.png`,
    thumbnailUrl: `/claude-photos/${i}.png`,
    width: 1,
    height: 1,
    takenAt: i < 220 ? new Date(start - i * 3.3 * 86_400_000).toISOString() : null,
    takenAtUtcOffsetSec: null,
    locationName: i === 0 ? "Hannover" : null,
    uploadedAt: "2026-12-01T10:00:00Z",
    byteSize: 1000,
  }));
}

/** The family's library, served by offset as /api/photos does; deletes taken out of it. */
async function stubLibrary(page: Page, { fail = false, failFrom = Infinity } = {}) {
  const photos = library();
  const hits = { pages: 0, offsets: [] as number[], limits: [] as number[], deletes: 0, images: 0 };
  await page.route(/\/claude-photos\//, (route) => {
    hits.images++;
    return route.fulfill({ body: PIXEL, contentType: "image/png" });
  });
  await page.route(/\/api\/photos\?family_id=/, (route) => {
    hits.pages++;
    if (fail) return route.fulfill({ status: 500, json: { error: "list_failed" } });
    const url = new URL(route.request().url());
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const limit = Number(url.searchParams.get("limit") ?? 200);
    hits.offsets.push(offset);
    hits.limits.push(limit);
    if (offset >= failFrom) return route.fulfill({ status: 500, json: { error: "list_failed" } });
    return route.fulfill({ json: { photos: photos.slice(offset, offset + limit), total: photos.length, totalBytes: 0 } });
  });
  await page.route(/\/api\/photos\/claude-photo-\d+\?family_id=/, (route) => {
    if (route.request().method() !== "DELETE") return route.continue();
    hits.deletes++;
    const id = new URL(route.request().url()).pathname.split("/").pop();
    const at = photos.findIndex((p) => p.id === id);
    if (at >= 0) photos.splice(at, 1);
    return route.fulfill({ json: { ok: true } });
  });
  return hits;
}

/** Joined as its own device; `kiosk` makes it the family's wall screen, in the database and in the store. */
async function join(page: Page, name: string, { kiosk = false } = {}) {
  await establishSession(page, JOIN_CODE, name);
  if (!kiosk) return;
  psql(`UPDATE devices SET is_kiosk = true WHERE hardware_id = 'e2e-${name}'`);
  const cookies = await page.context().cookies();
  const store = cookies.find((c) => c.name === "tiedenwerk-family");
  expect(store, "the client store cookie").toBeTruthy();
  const value = JSON.parse(decodeURIComponent(store!.value));
  value.state.device.is_kiosk = true;
  await page.context().addCookies([{ ...store!, value: encodeURIComponent(JSON.stringify(value)) }]);
}

async function openPage(page: Page, url = "/photos") {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("photo-grid")).toBeVisible({ timeout: 90_000 });
  // The app replaces the address once after a load (CLAUDE.md); let it.
  await page.waitForTimeout(2500);
}

test("all 230 photos, under month headings, a page at a time", async ({ page }) => {
  test.setTimeout(180_000);
  const hits = await stubLibrary(page);
  await join(page, DEVICE);
  await openPage(page);

  // The real total, not the 200 the first page holds.
  await expect(page.locator("main")).toContainText("230 Fotos");
  await expect(page.getByTestId("photo-month-heading").first()).toHaveText("November 2026");
  // A month is a section heading (TYPE.section, the Home Assistant rooms'
  // size), the same on every screen: both projects here are 1280+ wide, where
  // .text-kiosk-label used to step up to 15px.
  expect(await page.getByTestId("photo-month-heading").first().evaluate((el) => getComputedStyle(el).fontSize)).toBe("18px");
  await expect(page.getByTestId("photo-tile").first()).toHaveAttribute("aria-label", /^Foto vom 20\. November 2026$/);

  // Scrolling to the end reads the next page.
  await page.getByTestId("photo-load-more").scrollIntoViewIfNeeded();
  await expect(page.getByTestId("photo-tile")).toHaveCount(230, { timeout: 30_000 });
  await expect(page.getByTestId("photo-load-more")).toHaveCount(0);
  expect(hits.offsets).toContain(0);
  expect(hits.offsets).toContain(200);
  // The photos without a date come last, under their own heading.
  await expect(page.getByTestId("photo-month-heading").last()).toHaveText("Ohne Datum");
});

test("the viewer: focus inside, no scrolling behind, swipe, Back closes, focus returns", async ({ page }) => {
  test.setTimeout(180_000);
  await stubLibrary(page);
  await join(page, DEVICE);
  await openPage(page);

  const third = page.getByTestId("photo-tile").nth(2);
  await third.click();
  const viewer = page.getByTestId("photo-viewer");
  await expect(viewer).toBeVisible();
  await expect(page).toHaveURL(/[?&]photo=claude-photo-002/);
  await expect(page.getByTestId("photo-viewer-position")).toHaveText("3 von 230");
  // Focus is in the viewer, and Tab keeps it there.
  expect(await viewer.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  for (let i = 0; i < 6; i++) await page.keyboard.press("Tab");
  expect(await viewer.evaluate((el) => el.contains(document.activeElement))).toBe(true);

  // The page behind does not move.
  const before = await page.evaluate(() => window.scrollY);
  await page.mouse.move(200, 400);
  await page.mouse.wheel(0, 2000);
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => window.scrollY)).toBe(before);

  // A swipe to the left is the next photo; one to the right the previous.
  const stage = await page.getByTestId("photo-viewer-stage").boundingBox();
  const y = stage!.y + stage!.height * 0.7;
  await page.mouse.move(stage!.x + stage!.width * 0.8, y);
  await page.mouse.down();
  await page.mouse.move(stage!.x + stage!.width * 0.2, y, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByTestId("photo-viewer-position")).toHaveText("4 von 230");
  await expect(viewer).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId("photo-viewer-position")).toHaveText("3 von 230");

  // ‹ › sit on a dark disc, like ✕.
  const next = page.getByRole("button", { name: "Nächstes Foto" });
  expect(await next.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");

  // Back closes the photo and stays on the page.
  await page.goBack();
  await expect(viewer).toHaveCount(0);
  await expect(page).toHaveURL(/\/photos$/);
  // Focus is back on the photo that was open.
  await expect(third).toBeFocused();
});

test("the slideshow advances at the screensaver's interval, and a tap stops it", async ({ page }) => {
  test.setTimeout(180_000);
  await stubLibrary(page);
  await join(page, DEVICE);
  await openPage(page);

  await page.getByTestId("photo-tile").first().click();
  await page.getByTestId("photo-slideshow").click();
  await expect(page.getByTestId("photo-viewer")).toHaveAttribute("data-playing", "");
  // photoRotationInterval is 3 s for this family.
  await expect(page.getByTestId("photo-viewer-position")).toContainText("2 von 230", { timeout: 8_000 });
  await expect(page.getByTestId("photo-viewer-position")).toContainText("3 von 230", { timeout: 8_000 });

  // A tap on the photo stops it, and does nothing else: no step, no close.
  await page.getByTestId("photo-viewer-image").click();
  await expect(page.getByTestId("photo-viewer")).not.toHaveAttribute("data-playing", "");
  const stoppedAt = await page.getByTestId("photo-viewer-position").textContent();
  await page.waitForTimeout(4_000);
  await expect(page.getByTestId("photo-viewer-position")).toHaveText(stoppedAt!);
  await expect(page.getByTestId("photo-viewer")).toBeVisible();
});

test("delete asks first, then the next photo takes its place", async ({ page }) => {
  test.setTimeout(180_000);
  const hits = await stubLibrary(page);
  await join(page, DEVICE);
  await openPage(page);

  await page.getByTestId("photo-tile").first().click();
  await page.getByTestId("photo-viewer-delete").click();
  // Nothing is deleted until the confirm.
  expect(hits.deletes).toBe(0);
  await page.getByTestId("photo-viewer-delete-confirm").click();
  await expect.poll(() => hits.deletes).toBe(1);
  await expect(page).toHaveURL(/[?&]photo=claude-photo-001/);
  await expect(page.getByTestId("photo-viewer-position")).toHaveText("1 von 229");
});

test("the wall screen has no Delete, and its add button is still there", async ({ page }) => {
  test.setTimeout(180_000);
  await stubLibrary(page);
  await join(page, `${DEVICE}-kiosk`, { kiosk: true });
  await openPage(page);

  await expect(page.getByTestId("photos-add")).toBeVisible();
  await page.getByTestId("photo-tile").first().click();
  await expect(page.getByTestId("photo-viewer")).toBeVisible();
  await expect(page.getByTestId("photo-slideshow")).toBeVisible();
  await expect(page.getByTestId("photo-viewer-delete")).toHaveCount(0);
});

test("the server asks a wall screen for the PIN before deleting a photo; a phone is not asked", async ({ page }) => {
  // Until now a kiosk session could call DELETE /api/photos/:id directly:
  // the route checked the family and nothing else.
  test.setTimeout(120_000);
  psql(`INSERT INTO integration_secrets (family_id, key, value) VALUES ('${FAMILY}', 'settings_pin', '{"pin":"not-a-real-hash"}')`);
  try {
    // An id that is nobody's: past the PIN check the answer is 404, so
    // nothing is removed either way.
    const url = `/api/photos/00000000-0000-4000-8000-00000000f0f0?family_id=${FAMILY}`;
    await join(page, `${DEVICE}-kiosk`, { kiosk: true });
    await page.goto("/join", { waitUntil: "domcontentloaded" });
    const wall = await page.request.delete(url, { headers: { origin: new URL(page.url()).origin } });
    expect(wall.status()).toBe(403);
    expect(await wall.json()).toMatchObject({ error: "pin_required" });

    await page.context().clearCookies();
    await join(page, DEVICE);
    const phone = await page.request.delete(url, { headers: { origin: new URL(page.url()).origin } });
    expect(phone.status()).toBe(404);
  } finally {
    psql(`DELETE FROM integration_secrets WHERE family_id = '${FAMILY}' AND key = 'settings_pin'`);
  }
});

test("Home asks for a dozen photos and the nav for one, and the Home photo opens that photo", async ({ page }) => {
  test.setTimeout(180_000);
  const hits = await stubLibrary(page);
  await join(page, DEVICE);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const photo = page.locator('[data-testid="home-photos"][href^="/photos?photo="], a[href^="/photos?photo="]:has(img)').first();
  await expect(photo).toBeVisible({ timeout: 90_000 });
  // Not the page's 200: the nav entry only needs to know there is one, and
  // the Home photo rotates through the newest dozen.
  expect(hits.limits).toContain(1);
  expect(hits.limits).toContain(12);
  expect(hits.limits).not.toContain(200);
  await page.waitForTimeout(2500);

  const href = await photo.getAttribute("href");
  const id = new URL(href!, "http://x").searchParams.get("photo")!;
  await photo.click();
  // Next changes the address once the route is in: on a dev server that
  // may first mean compiling /photos.
  await expect(page).toHaveURL(new RegExp(`/photos\\?photo=${id}$`), { timeout: 90_000 });
  await expect(page.getByTestId("photo-viewer")).toBeVisible({ timeout: 90_000 });
  const n = Number(id.slice(-3)) + 1;
  await expect(page.getByTestId("photo-viewer-position")).toHaveText(`${n} von 230`);
  // Closed, the address no longer promises a photo.
  await page.getByRole("button", { name: "Schließen" }).click();
  await expect(page.getByTestId("photo-viewer")).toHaveCount(0);
  await expect(page).toHaveURL(/\/photos$/);
});

test("the viewer steps past the photos loaded so far, and wraps only at the library's end", async ({ page }) => {
  test.setTimeout(180_000);
  const hits = await stubLibrary(page);
  await join(page, DEVICE);
  await openPage(page, "/photos?photo=claude-photo-199");
  await expect(page.getByTestId("photo-viewer-position")).toHaveText("200 von 230");
  expect(hits.offsets).not.toContain(200);
  // › on the last loaded photo reads the next page: it was "1 von 230".
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("photo-viewer-position")).toHaveText("201 von 230", { timeout: 30_000 });
  expect(hits.offsets).toContain(200);
  // And back across the page boundary.
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId("photo-viewer-position")).toHaveText("199 von 230");
});

test("‹ on the first photo loads the rest and lands on the last, not on photo 200", async ({ page }) => {
  test.setTimeout(180_000);
  await stubLibrary(page);
  await join(page, DEVICE);
  await openPage(page, "/photos?photo=claude-photo-000");
  await expect(page.getByTestId("photo-viewer-position")).toHaveText("1 von 230");
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId("photo-viewer-position")).toHaveText("230 von 230", { timeout: 30_000 });
});

test("a ?photo= link whose page fails stops asking and says so", async ({ page }) => {
  test.setTimeout(180_000);
  const hits = await stubLibrary(page, { failFrom: 200 });
  await join(page, DEVICE);
  await page.goto("/photos?photo=claude-photo-210", { waitUntil: "domcontentloaded" });
  await expect(page.getByText("Fotos konnten nicht geladen werden")).toBeVisible({ timeout: 90_000 });
  const asked = hits.offsets.filter((o) => o === 200).length;
  // One request and react-query's own retries, then nothing more.
  expect(asked).toBeGreaterThan(0);
  expect(asked).toBeLessThanOrEqual(4);
  await page.waitForTimeout(8_000);
  expect(hits.offsets.filter((o) => o === 200).length).toBe(asked);
  // The photos that did load are still there.
  await expect(page.getByTestId("photo-tile").first()).toBeVisible();
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true });

  test("a swipe with a finger does not eat the next tap", async ({ page, browserName }) => {
    test.setTimeout(180_000);
    await stubLibrary(page);
    await join(page, DEVICE);
    await openPage(page);
    await page.getByTestId("photo-tile").nth(2).click();
    await expect(page.getByTestId("photo-viewer-position")).toHaveText("3 von 230");

    const stage = (await page.getByTestId("photo-viewer-stage").boundingBox())!;
    const y = stage.y + stage.height * 0.7;
    const from = stage.x + stage.width * 0.8;
    const to = stage.x + stage.width * 0.2;
    if (browserName === "chromium") {
      // A real finger, through the DevTools protocol.
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from, y }] });
      for (let i = 1; i <= 8; i++) {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from + ((to - from) * i) / 8, y }] });
      }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } else {
      // WebKit has no touch-move input in Playwright: the swipe is the
      // pointer events a finger sends (touch, down, up, and no click).
      await page.getByTestId("photo-viewer-stage").evaluate(
        (el, { from, to, y }) => {
          const opts = { bubbles: true, cancelable: true, composed: true, pointerType: "touch", pointerId: 7, isPrimary: true, clientY: y };
          el.dispatchEvent(new PointerEvent("pointerdown", { ...opts, clientX: from }));
          el.dispatchEvent(new PointerEvent("pointerup", { ...opts, clientX: to }));
        },
        { from, to, y },
      );
    }
    await expect(page.getByTestId("photo-viewer-position")).toHaveText("4 von 230");

    // The next tap, a real one, on ✕: it closes. It was swallowed.
    const close = (await page.getByRole("button", { name: "Schließen" }).boundingBox())!;
    await page.touchscreen.tap(close.x + close.width / 2, close.y + close.height / 2);
    await expect(page.getByTestId("photo-viewer")).toHaveCount(0);
  });
});

test.describe("a running Diashow", () => {
  test.beforeAll(() => {
    psql(`UPDATE settings SET value = '{"screensaverTimeout":4,"photoRotationInterval":3}' WHERE family_id = '${FAMILY}' AND key = 'screensaver';`);
  });
  test.afterAll(() => {
    psql(`UPDATE settings SET value = '{"screensaverTimeout":0,"photoRotationInterval":3}' WHERE family_id = '${FAMILY}' AND key = 'screensaver';`);
  });

  test("holds the screensaver off, and lets go when it stops", async ({ page }) => {
    test.setTimeout(180_000);
    await stubLibrary(page);
    await join(page, DEVICE);
    await openPage(page);
    await page.getByTestId("photo-tile").first().click();
    await page.getByTestId("photo-slideshow").click();
    await expect(page.getByTestId("photo-viewer")).toHaveAttribute("data-playing", "");
    // Twice the 4 s timeout, without a touch: the Diashow is still in view.
    await page.waitForTimeout(9_000);
    await expect(page.locator("html[data-screensaver]")).toHaveCount(0);
    await expect(page.getByTestId("photo-viewer-position")).not.toContainText(/^1 von/);

    // Stopped, the screen is idle again and the screensaver comes.
    await page.getByTestId("photo-viewer-image").click();
    await expect(page.getByTestId("photo-viewer")).not.toHaveAttribute("data-playing", "");
    await expect(page.locator("html[data-screensaver]")).toHaveCount(1, { timeout: 15_000 });
  });
});

test("a failed load says so, with a retry, and keeps the nav entry", async ({ page }) => {
  test.setTimeout(180_000);
  const hits = await stubLibrary(page, { fail: true });
  await join(page, DEVICE);
  await page.goto("/photos", { waitUntil: "domcontentloaded" });
  // React Query's retries come first.
  await expect(page.getByText("Fotos konnten nicht geladen werden")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByRole("button", { name: "Erneut versuchen" })).toBeVisible();
  await expect(page.getByText("Verbinde eine Fotoquelle")).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText("0 Fotos");
  expect(hits.pages).toBeGreaterThan(0);
  await expect(page.locator('nav a[href="/photos"]').first()).toBeAttached();
});

test("a photo added here: the page says that a display copy is kept, not the original", async ({ page }) => {
  test.setTimeout(180_000);
  await stubLibrary(page);
  let uploads = 0;
  await page.route("**/api/photos/duplicates", (route) => route.fulfill({ json: { existing: [] } }));
  await page.route("**/api/photos/upload", (route) => {
    uploads++;
    return route.fulfill({ json: { ok: true } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await join(page, DEVICE);
  await openPage(page);
  await page.getByTestId("photos-add-input").setInputFiles({ name: "strand.png", mimeType: "image/png", buffer: PIXEL });
  await expect(page.getByTestId("photo-upload-row")).toHaveAttribute("data-status", "done", { timeout: 30_000 });
  expect(uploads).toBe(1);
  await expect(page.getByTestId("photo-display-copy")).toContainText("nicht die Originaldatei");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
