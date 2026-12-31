import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";
import { MusicPageStub } from "./helpers/music-page";

/**
 * The "rest" group of Home widgets in boxes (RFC-022 step 4), drawn on
 * /dev/home-rest-widgets against the stack: every widget at its minimum box
 * and in a large one, at text sizes S and XL, in the light and the dark
 * theme. In each box nothing reaches past the box's edge, no card overflows,
 * and every link and button on Home is at least 48px both ways (§3.3).
 *
 * In a family of its own, `claude-rfc022-s4r`, removed with its devices
 * afterwards. Home Assistant (the car, the speaker), the stock quote and the
 * photo are answered in the page (service worker blocked, each route counted).
 * Set HOME_REST_SHOTS to a directory to keep a screenshot of every case.
 * Run under `--project=desktop` and `--project=webkit`.
 */

test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE: a running stack");

const ID = (n: string) => `c1a0de00-0224-4000-8000-00000000${n}`;
const FAMILY = ID("4a01");
const MIA = ID("4a11");
const BEN = ID("4a12");
const JOIN_CODE = "CLAUDES4RX";
const DEVICE = "claude-rfc022-s4r";

function psql(sql: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-v", "ON_ERROR_STOP=1"],
    { input: sql, encoding: "utf8" },
  ).trim();
}

function purge() {
  psql(`SELECT set_config('kinboard.hard_delete', 'on', false);
    DELETE FROM devices WHERE family_id = '${FAMILY}' OR hardware_id LIKE '%${DEVICE}%';
    DELETE FROM families WHERE id = '${FAMILY}';
    DELETE FROM people WHERE id IN ('${MIA}', '${BEN}');`);
}

/** Lessons all day, every day, so a lesson is always running whenever the test runs. */
const SLOTS = JSON.stringify([
  { period: 1, start: "00:00", end: "05:59", subject: "Mathe", room: "A1" },
  { period: 2, start: "06:00", end: "11:59", subject: "Deutsch", room: "B2" },
  { period: 3, start: "12:00", end: "17:59", subject: "Englisch" },
  { period: 4, start: "18:00", end: "23:59", subject: "Sport" },
]);

test.beforeAll(() => {
  purge();
  psql(`INSERT INTO families (id, name, join_code, setup_completed) VALUES ('${FAMILY}', 'claude-rfc022-s4r', '${JOIN_CODE}', true);
    INSERT INTO people (id, family_id, name, is_child, color) VALUES
      ('${MIA}', '${FAMILY}', 'claude-rfc022-s4r-Mia', true, '#56B6E8'), ('${BEN}', '${FAMILY}', 'claude-rfc022-s4r-Ben', true, '#E85656');
    INSERT INTO creatures (person_id, family_id, species, style, enabled) VALUES
      ('${MIA}', '${FAMILY}', 'dragon', 'gumdrop', true), ('${BEN}', '${FAMILY}', 'princess', 'sticker', true);
    INSERT INTO pocket_money_accounts (family_id, person_id, balance_cents, weekly_allowance_cents) VALUES ('${FAMILY}', '${MIA}', 1234, 300);
    INSERT INTO schedules (family_id, person_id, day_of_week, time_slots)
      SELECT '${FAMILY}', '${MIA}', d, '${SLOTS}'::jsonb FROM generate_series(0, 6) d;
    INSERT INTO timers (family_id, label, duration_seconds, started_at) VALUES ('${FAMILY}', 'claude-rfc022-s4r pasta', 600, now());
    INSERT INTO timers (family_id, label, duration_seconds, started_at, paused_at, paused_seconds) VALUES ('${FAMILY}', 'claude-rfc022-s4r eggs', 300, now() - interval '1 minute', now(), 0);
    INSERT INTO vehicles (family_id, vendor, nickname, config) VALUES ('${FAMILY}', 'generic-ev', 'claude-rfc022-s4r car',
      '{"battery_level":"sensor.claude_s4r_battery","battery_range":"sensor.claude_s4r_range"}');
    INSERT INTO tickers (family_id, symbol, asset_type, nickname) VALUES ('${FAMILY}', 'AAPL', 'stock', 'Apple');
    INSERT INTO media_players (family_id, driver, nickname, config) VALUES ('${FAMILY}', 'home_assistant', 'Kitchen speaker', '{"entity_id":"media_player.claude_s4r"}');
    INSERT INTO settings (family_id, key, value) VALUES ('${FAMILY}', 'photo_source', '{"source":"upload"}');
    -- No screensaver over the widgets while a test waits.
    INSERT INTO settings (family_id, key, value) VALUES ('${FAMILY}', 'screensaver', '{"screensaverTimeout":0}');`);
});

test.afterAll(() => {
  purge();
  expect(psql(`SELECT count(*) FROM families WHERE id = '${FAMILY}'`)).toBe("0");
  expect(psql(`SELECT count(*) FROM devices WHERE hardware_id LIKE '%${DEVICE}%'`)).toBe("0");
});

const PHOTO = readFileSync(join(__dirname, "../../docs/wiki/images/kitchen-wall-mounted.jpg"));

/** Home Assistant, the quote and the photo, answered in the page; counts what was asked. */
async function stub(page: Page, speaker: "playing" | "idle" = "playing") {
  const hits = { ha: 0, states: 0, quote: 0, photos: 0 };
  await page.route(/\/api\/settings\?.*key=home_assistant/, (route) => {
    hits.ha++;
    return route.fulfill({ json: { value: { url: "http://ha.invalid", access_token: "x", dashboards: [] } } });
  });
  await page.route(/\/api\/homeassistant\/family-states\?/, (route) => {
    hits.states++;
    const all: Record<string, unknown> = {
      "sensor.claude_s4r_battery": { entity_id: "sensor.claude_s4r_battery", state: "76", attributes: { unit_of_measurement: "%" } },
      "sensor.claude_s4r_range": { entity_id: "sensor.claude_s4r_range", state: "312", attributes: { unit_of_measurement: "km" } },
      "media_player.claude_s4r": {
        entity_id: "media_player.claude_s4r",
        state: speaker,
        attributes: {
          media_title: "A track with quite a long title",
          media_artist: "The Artists",
          media_position: 42,
          media_duration: 215,
          media_position_updated_at: new Date().toISOString(),
          volume_level: 0.4,
          is_volume_muted: false,
          supported_features: 0xffffff,
        },
      },
    };
    return route.fulfill({ json: { entities: Object.values(all), fetchedAt: new Date().toISOString() } });
  });
  await page.route(/\/api\/stonks\/quote\?/, (route) => {
    hits.quote++;
    return route.fulfill({
      json: { quotes: [{ symbol: "AAPL", shortName: "Apple", price: 231.47, change: 2.13, changePercent: 0.93, currency: "USD", marketState: "REGULAR", exchange: "NMS", asOf: new Date().toISOString() }] },
    });
  });
  await page.route(/\/api\/photos\?family_id=/, (route) => {
    hits.photos++;
    return route.fulfill({
      json: {
        photos: [{ id: "claude-s4r-photo", url: "/claude-s4r/photo.jpg", thumbnailUrl: "/claude-s4r/photo.jpg", width: null, height: null, takenAt: null, uploadedAt: new Date().toISOString(), byteSize: PHOTO.length }],
        totalBytes: PHOTO.length,
      },
    });
  });
  await page.route("**/claude-s4r/photo.jpg", (route) => route.fulfill({ body: PHOTO, contentType: "image/jpeg" }));
  return hits;
}

/** What breaks the box rule in each box: content past its edge, an overflowing card, a target under 48px. */
async function problems(page: Page) {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const box of Array.from(document.querySelectorAll<HTMLElement>("[data-layout-item]"))) {
      const name = box.dataset.layoutItem;
      const b = box.getBoundingClientRect();
      const inside = (r: DOMRect) => r.left >= b.left - 1 && r.top >= b.top - 1 && r.right <= b.right + 1 && r.bottom <= b.bottom + 1;
      // Hidden by an overflow ancestor inside the box (a preset on a wrapped line): not drawn, not a fault.
      const hiddenWithin = (el: Element) => {
        const r = el.getBoundingClientRect();
        for (let a = el.parentElement; a && a !== box; a = a.parentElement) {
          if (getComputedStyle(a).overflow === "visible") continue;
          const p = a.getBoundingClientRect();
          if (r.bottom <= p.top + 1 || r.top >= p.bottom - 1 || r.right <= p.left + 1 || r.left >= p.right - 1) return true;
        }
        return false;
      };
      for (const el of Array.from(box.querySelectorAll<HTMLElement>("*"))) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        const style = getComputedStyle(el);
        if (style.visibility === "hidden" || style.position === "fixed") continue;
        // Absolutely placed decorations (a festival hat, the birthday cake) may sit on an edge.
        if (el.closest("svg") && el.tagName.toLowerCase() !== "svg") continue;
        if (!inside(r) && !hiddenWithin(el)) {
          out.push(`${name}: <${el.tagName.toLowerCase()} ${el.className.toString().slice(0, 40)}> reaches past the box (${Math.round(r.left - b.left)},${Math.round(r.top - b.top)} ${Math.round(r.width)}x${Math.round(r.height)} in ${Math.round(b.width)}x${Math.round(b.height)})`);
        }
      }
      for (const el of Array.from(box.querySelectorAll<HTMLElement>("[data-fills-box]"))) {
        if (el.scrollHeight > el.clientHeight + 1) out.push(`${name}: card overflows by ${el.scrollHeight - el.clientHeight}px`);
      }
      for (const el of Array.from(box.querySelectorAll<HTMLElement>("a[href], button"))) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || hiddenWithin(el) || getComputedStyle(el).visibility === "hidden") continue;
        if (r.width < 47.5 || r.height < 47.5) out.push(`${name}: target ${el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 20)} is ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
    }
    return out;
  });
}

// The PWA's service worker answers fetches before page.route sees them.
test.use({ serviceWorkers: "block" });

/**
 * A box saved smaller than today's minimum is still drawn. What does not fit
 * must hang out at the foot, where useShrinkStep sees it and drops detail,
 * not climb over the title row, where nothing noticed it.
 */
test("the car and the stock price never climb over their title, in boxes below their minimum either", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1080, height: 1920 });
  await stub(page);
  await establishSession(page, JOIN_CODE, DEVICE);
  // Again when WebKit is still busy with the app's own navigation after joining.
  await expect(async () => {
    await page.goto("/dev/home-lists?probe=1&sw=1080&sh=1840&text=XL&from=4&max=11&widgets=vehicles,stonks", { waitUntil: "domcontentloaded" });
  }).toPass({ timeout: 60_000 });
  await expect(page.locator('[data-probe="vehicles"]').first()).toContainText("76", { timeout: 90_000 });
  await expect(page.locator('[data-probe="stonks"]').first()).toContainText("231", { timeout: 90_000 });
  await page.waitForTimeout(1500);
  const { out, boxes } = await page.evaluate(() => {
    const out: string[] = [];
    let boxes = 0;
    for (const box of Array.from(document.querySelectorAll<HTMLElement>("[data-probe]"))) {
      const header = box.querySelector<HTMLElement>("[data-box-header]");
      const body = header?.nextElementSibling;
      if (!header || !body) continue;
      boxes++;
      const under = header.getBoundingClientRect().bottom;
      for (const el of Array.from(body.querySelectorAll<HTMLElement>("*"))) {
        const r = el.getBoundingClientRect();
        if (r.height === 0 || !el.checkVisibility({ visibilityProperty: true })) continue;
        if (r.top < under - 1) {
          out.push(`${box.dataset.probe} ${box.dataset.probeH} steps: <${el.tagName.toLowerCase()}> starts ${Math.round(under - r.top)}px above the foot of the title row`);
          break;
        }
      }
    }
    return { out, boxes };
  });
  expect(boxes).toBeGreaterThan(8);
  expect(out).toEqual([]);
});

for (const size of ["min", "large"] as const)
  test(`the speaker stays when nothing plays, ${size} boxes`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1080, height: 1920 });
    await stub(page, "idle");
    await establishSession(page, JOIN_CODE, DEVICE);
    await expect(async () => {
      await page.goto(`/dev/home-rest-widgets?size=${size}&text=XL`, { waitUntil: "domcontentloaded" });
    }).toPass({ timeout: 60_000 });
    const card = page.getByTestId("home-media");
    await expect(card).toBeVisible({ timeout: 90_000 });
    await expect(card).toContainText("Nothing playing");
    await expect(card.locator("button")).not.toHaveCount(0);
    await page.waitForTimeout(1500);
    expect((await problems(page)).filter((p) => p.startsWith("media"))).toEqual([]);
    const dir = process.env.HOME_REST_SHOTS;
    if (dir) await card.screenshot({ path: join(dir, `ruhe-${size}.png`) });
  });

/** Opens the media box alone and answers its commands; returns what was sent. */
async function mediaBox(page: Page, query: string, answer: { status?: number; json: unknown } = { json: { ok: true } }) {
  const sent: Record<string, unknown>[] = [];
  await page.setViewportSize({ width: 1080, height: 1920 });
  await stub(page);
  await page.route(/\/api\/homeassistant\/services/, (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill(answer);
  });
  await establishSession(page, JOIN_CODE, DEVICE);
  await expect(async () => {
    await page.goto(`/dev/home-rest-widgets?widgets=media&${query}`, { waitUntil: "domcontentloaded" });
  }).toPass({ timeout: 60_000 });
  const card = page.getByTestId("home-media");
  await expect(card).toContainText("A track with quite a long title", { timeout: 90_000 });
  await page.waitForTimeout(1500);
  return { card, sent };
}

/** Drags the knob to `share` of the track. */
async function drag(page: Page, share: number) {
  const slider = page.getByTestId("home-media-volume").locator("[data-orientation=horizontal]").first();
  const knob = await page.getByRole("slider", { name: "Volume" }).boundingBox();
  const track = await slider.boundingBox();
  if (!knob || !track) throw new Error("no slider");
  const y = track.y + track.height / 2;
  await page.mouse.move(knob.x + knob.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width * share, y, { steps: 6 });
  await page.mouse.up();
}

const volumes = (sent: Record<string, unknown>[]) =>
  sent.flatMap((body) => JSON.stringify(body).match(/"volume_level":([\d.]+)/)?.[1] ?? []).map(Number);

test("the volume has a row of its own in a media box with room", async ({ page }) => {
  test.setTimeout(180_000);
  const { card, sent } = await mediaBox(page, "size=large&text=S");
  const slider = card.getByRole("slider", { name: "Volume" });
  await expect(slider).toHaveAttribute("aria-valuetext", "40%");
  await expect(card.getByRole("button", { name: "Play or pause" })).toBeVisible();
  await drag(page, 0.75);
  await expect.poll(() => volumes(sent).length).toBe(1);
  expect(volumes(sent)[0]).toBeGreaterThan(0.65);
  expect(volumes(sent)[0]).toBeLessThan(0.85);
  await card.getByRole("button", { name: "Mute" }).click();
  await expect.poll(() => JSON.stringify(sent)).toContain('"is_volume_muted":true');
  expect((await problems(page)).filter((p) => p.startsWith("media"))).toEqual([]);
  if (process.env.HOME_REST_SHOTS) await card.screenshot({ path: join(process.env.HOME_REST_SHOTS, "volume-row.png") });
});

test("in a smaller media box the loudspeaker opens the volume in the buttons' place", async ({ page }) => {
  test.setTimeout(180_000);
  const { card, sent } = await mediaBox(page, "size=large&text=L");
  const open = card.getByRole("button", { name: "Volume" });
  const play = card.getByRole("button", { name: "Play or pause" });
  await expect(card.getByRole("slider")).toHaveCount(0);
  const before = await card.boundingBox();
  await open.click();
  await expect(card.getByRole("slider", { name: "Volume" })).toBeVisible();
  await expect(play).toHaveCount(0);
  await drag(page, 0.2);
  await expect.poll(() => volumes(sent).length).toBe(1);
  expect(volumes(sent)[0]).toBeLessThan(0.3);
  expect((await problems(page)).filter((p) => p.startsWith("media"))).toEqual([]);
  expect(await card.boundingBox()).toEqual(before);
  if (process.env.HOME_REST_SHOTS) await card.screenshot({ path: join(process.env.HOME_REST_SHOTS, "volume-open.png") });
  await card.getByRole("button", { name: "Done" }).click();
  await expect(play).toBeVisible();
  await expect(open).toBeFocused();
  // Left alone, it goes back by itself.
  await open.click();
  await expect(play).toHaveCount(0);
  await expect(play).toBeVisible({ timeout: 9_000 });
  if (process.env.HOME_REST_SHOTS) await card.screenshot({ path: join(process.env.HOME_REST_SHOTS, "volume-closed.png") });
  // The same after a key.
  await open.click();
  await card.getByRole("slider", { name: "Volume" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => volumes(sent).length).toBe(2);
  await expect(play).toHaveCount(0);
  await expect(play).toBeVisible({ timeout: 9_000 });
});

test("a volume the speaker refuses is said on the card, and the slider stays", async ({ page }) => {
  test.setTimeout(180_000);
  const { card, sent } = await mediaBox(page, "size=large&text=S", { status: 502, json: { error: "unavailable" } });
  const slider = card.getByRole("slider", { name: "Volume" });
  const before = await slider.boundingBox();
  await drag(page, 0.75);
  await expect.poll(() => volumes(sent).length).toBeGreaterThan(0);
  await expect(card).toContainText("That did not go through");
  await expect(slider).toHaveAttribute("aria-valuetext", "40%");
  expect(await slider.boundingBox()).toEqual(before);
});

/** Opens the media box with three Music Assistant players, all of them or only the living room playing, at this many steps. */
async function musicBox(page: Page, query: string, without: string[] = [], playing = ["living", "radio", "bar"]) {
  const music = new MusicPageStub();
  music.apart();
  for (const [id, state] of Object.entries(music.states)) state.status = playing.includes(id) ? "playing" : "idle";
  // The living room was started last, so it is the one shown.
  for (const state of Object.values(music.states)) state.capabilities = state.capabilities.filter((c) => !without.includes(c));
  await page.setViewportSize({ width: 1080, height: 1920 });
  await music.install(page);
  await establishSession(page, JOIN_CODE, DEVICE);
  await expect(async () => {
    await page.goto(`/dev/home-rest-widgets?widgets=media&${query}`, { waitUntil: "domcontentloaded" });
  }).toPass({ timeout: 60_000 });
  const card = page.getByTestId("home-media");
  await expect(card).toContainText("Morgens am Hafen", { timeout: 90_000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1_000);
  return { card, music };
}

const EXTRAS = ["favorite", "shuffle", "repeat"];

for (const theme of ["light", "dark"] as const)
  test(`the media box of a wall screen has the heart, shuffle and repeat beside the volume and the choice of music, ${theme}`, async ({ page }, info) => {
    test.setTimeout(180_000);
    await page.addInitScript((t) => localStorage.setItem("theme", t), theme);
    const { card, music } = await musicBox(page, "size=24x15&text=M");
    const button = (name: string | RegExp) => card.getByRole("button", { name, exact: true });
    if (process.env.HOME_REST_SHOTS) await card.screenshot({ path: join(process.env.HOME_REST_SHOTS, `musik-24x15-M-${theme}-${info.project.name}.png`) });
    await expect(button("Browse")).toBeVisible();
    await expect(card.getByRole("slider", { name: "Volume" }).or(button("Volume"))).toBeVisible();
    expect((await problems(page)).filter((p) => p.startsWith("media"))).toEqual([]);

    await expect(button("Remove from favorites")).toHaveAttribute("aria-pressed", "true");
    await button("Remove from favorites").click();
    await expect(button("Add to favorites")).toHaveAttribute("aria-pressed", "false");
    await expect(button("Shuffle")).toHaveAttribute("aria-pressed", "true");
    await button("Shuffle").click();
    await button("Repeat: off").click();
    await expect(button("Repeat: all tracks")).toBeVisible();
    await expect.poll(() => music.of("favoritePlaying", "shuffle", "repeat")).toEqual([
      { kind: "favoritePlaying", on: false }, { kind: "shuffle", on: false }, { kind: "repeat", mode: "all" },
    ]);
  });

test("a silent speaker can be chosen in the media box while another one plays", async ({ page }, info) => {
  test.setTimeout(180_000);
  const shots = process.env.HOME_REST_SHOTS;
  const { card, music } = await musicBox(page, "size=24x15&text=M", [], ["living"]);
  const chip = (name: string) => card.getByRole("button", { name: new RegExp(`${name}$`) });
  const shot = async (name: string) => shots && void (await card.screenshot({ path: join(shots, `${name}-${info.project.name}.png`) }));
  await expect(card.locator("button[aria-pressed]").filter({ hasText: /./ })).toHaveCount(3);
  await expect(chip("Wohnzimmer")).toHaveAttribute("aria-pressed", "true");
  await shot("wechseln-1-wohnzimmer-spielt");
  await chip("Internetradio").click();
  await expect(chip("Internetradio")).toHaveAttribute("aria-pressed", "true");
  await expect(card).not.toContainText("Morgens am Hafen");
  await expect(card).toContainText("Nothing playing");
  await expect(card.getByRole("button", { name: "Browse" })).toBeVisible();
  expect((await problems(page)).filter((p) => p.startsWith("media"))).toEqual([]);
  await shot("wechseln-2-internetradio-gewaehlt");
  await chip("Wohnzimmer").click();
  await expect(card).toContainText("Morgens am Hafen");
  expect(music.sent.filter((c) => !["recent", "library"].includes(c.kind))).toEqual([]);
});

test("nothing in a media box gives way to the heart, shuffle and repeat", async ({ page }) => {
  test.setTimeout(400_000);
  /** Everything else in the box, and which of the three are there. */
  const parts = async (query: string, without?: string[]) => {
    const { card } = await musicBox(page, query, without);
    expect((await problems(page)).filter((p) => p.startsWith("media")), query).toEqual([]);
    const names = await card.locator("button, [role=slider], p").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label") ?? el.textContent ?? ""));
    const cover = await card.locator("img").count();
    const extra = (name: string) => /favorites|^Shuffle|^Repeat/.test(name);
    await page.unrouteAll({ behavior: "ignoreErrors" });
    return { rest: [...names.filter((n) => !extra(n)), `${cover} cover`], extras: names.filter(extra).length };
  };
  const found: Record<string, number> = {};
  for (const query of ["size=24x15&text=M", "size=24x18&text=M", "size=24x16&text=S", "size=18x15&text=M", "size=18x12&text=XL", "size=14x12&text=S", "size=min&text=M"]) {
    const { rest, extras } = await parts(query);
    expect(rest, query).toEqual((await parts(query, EXTRAS)).rest);
    found[query] = extras;
  }
  expect(found["size=24x15&text=M"]).toBe(3);
  expect(found["size=18x15&text=M"]).toBe(1);
  expect(found["size=min&text=M"]).toBe(0);
});

const EXPECTED = ["weekOverview", "schedule", "vehicles", "energy", "stonks", "pocketMoney", "creatures", "photos", "timers", "media"];

for (const size of ["min", "large"] as const) {
  for (const text of ["S", "XL"] as const) {
    for (const theme of ["light", "dark"] as const) {
      test(`${size} boxes, text ${text}, ${theme}: nothing overflows, targets are 48px`, async ({ page }, info) => {
        test.setTimeout(300_000);
        await page.setViewportSize({ width: 1080, height: 1920 });
        await page.addInitScript((t) => {
          try {
            localStorage.setItem("theme", t);
          } catch {}
        }, theme);
        const hits = await stub(page);
        await establishSession(page, JOIN_CODE, DEVICE);
        await page.goto(`/dev/home-rest-widgets?size=${size}&text=${text}`, { waitUntil: "domcontentloaded" });
        const grid = page.getByTestId("home-rest-grid");
        await expect(grid).toBeVisible({ timeout: 90_000 });
        // The first visit of a run waits for the widgets' chunks and queries; the timers draw without any.
        await expect(page.getByTestId("home-timers")).toBeVisible({ timeout: 90_000 });
        // Every widget drew something real: the data has arrived. Soft, so the screenshot is taken either way.
        await expect.soft(page.getByTestId("home-media")).toBeVisible({ timeout: 20_000 });
        // The photo comes last on a first visit: the source setting, then the library, then the image.
        await expect.soft(page.getByTestId("home-photo")).toBeVisible({ timeout: 60_000 });
        await expect.soft(page.getByTestId("home-timer-row").first()).toBeVisible({ timeout: 20_000 });
        await expect.soft(page.getByTestId("home-creature-cell").first()).toBeVisible({ timeout: 20_000 });
        await expect.soft(page.getByTestId("home-pocket-money-child").first()).toBeVisible({ timeout: 20_000 });
        await expect.soft(page.getByTestId("home-schedule").locator("[data-box-header], [data-testid=schedule-now]").first()).toBeVisible({ timeout: 20_000 });
        await expect.soft(page.getByTestId("home-stonks")).toContainText("231", { timeout: 20_000 });
        await expect.soft(page.getByTestId("home-vehicles")).toContainText("76", { timeout: 20_000 });
        await expect.soft(page.getByTestId("week-day")).toHaveCount(7);
        await expect.soft(page.locator("html")).toHaveClass(new RegExp(theme));
        // Let the fitting settle (fonts, the photo, the last measurement).
        await page.waitForTimeout(1500);

        const dir = process.env.HOME_REST_SHOTS;
        if (dir) {
          mkdirSync(dir, { recursive: true });
          const engine = info.project.name;
          // The minimum boxes fill the top of the screen; the large ones most of it.
          await page.screenshot({ path: join(dir, `${engine}-${size}-${text}-${theme}.png`), clip: { x: 0, y: 0, width: 1080, height: size === "min" ? 1300 : 1600 } });
        }
        const items = await page.locator("[data-layout-item]").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.layoutItem));
        expect(items.sort()).toEqual([...EXPECTED].sort());
        const found = await problems(page);
        if (dir && found.length) writeFileSync(join(dir, `${info.project.name}-${size}-${text}-${theme}.txt`), found.join("\n"));
        expect(found).toEqual([]);
        expect(hits.states, "Home Assistant was never asked: the car and speaker are not under test").toBeGreaterThan(0);
        expect(hits.quote).toBeGreaterThan(0);
        expect(hits.photos).toBeGreaterThan(0);
      });
    }
  }
}
