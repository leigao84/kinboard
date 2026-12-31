import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import de from "../messages/de.json";
import { postJoin } from "./session";
import { MusicPageStub } from "./helpers/music-page";
import { createOwnFamily, deleteOwnFamilies, type OwnFamily } from "./helpers/own-family";
import { psql, sqlText } from "./helpers/assistant-connect";
import { routeSetting } from "./helpers/route-setting";
import type { LayoutItem } from "../src/lib/layouts/types";

/**
 * What plays, on the idle screen (components/media/now-playing.tsx): it is
 * worked with a finger while the screen stays idle, a tap beside it wakes as
 * before, and it stands clear of everything else at the sizes screens have.
 * Chromium and WebKit: each has its own way with a finger that leaves what it
 * drags. The players are made up (helpers/music-page.ts), the wall screen is
 * one of a family of its own. IDLE_SHOTS names a folder for pictures.
 */

test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE and a running stack");
test.describe.configure({ mode: "default" });

const BASE = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000";
const SHOTS = process.env.IDLE_SHOTS;
let prefix = "";
let family: OwnFamily;
let session: { cookies: Awaited<ReturnType<BrowserContext["cookies"]>>; family: unknown; device: Record<string, unknown> };

test.beforeAll(async ({ playwright }, { project }) => {
  test.setTimeout(120_000);
  prefix = `e2e-idle-music-${project.name}-`;
  family = createOwnFamily(prefix);
  const f = sqlText(family.id);
  const calendar = psql(`INSERT INTO calendars (family_id, name) VALUES (${f}, 'Familie') RETURNING id`).split("\n")[0];
  const day = (n: number, h: number) => `date_trunc('day', now()) + interval '${n} days ${h} hours'`;
  psql(`INSERT INTO events (calendar_id, title, start_at, end_at) VALUES ${["Fußballtraining", "Zahnarzt Kontrolle", "Elternabend in der Aula", "Schwimmkurs", "Musikschule"]
    .map((title, i) => `(${sqlText(calendar)}, '${title}', ${day(i + 1, 16)}, ${day(i + 1, 17)})`).join(",")}`);
  psql(`INSERT INTO birthdays (family_id, name, date) VALUES (${f}, 'Oma Gerda', current_date + 4), (${f}, 'Jonas', (current_date + 9 - interval '8 years')::date)`);
  psql(`INSERT INTO settings (family_id, key, value) VALUES (${f}, 'weather_location', '{"type":"coordinates","lat":1,"lon":1}'::jsonb)`);
  const api = await playwright.request.newContext({ baseURL: BASE });
  const res = await postJoin(api, { joinCode: family.joinCode, hardwareId: `${prefix}wall`, deviceName: `${prefix}wall` });
  expect(res.ok(), await res.text()).toBe(true);
  const body = (await res.json()) as { family: unknown; device: { id: string } };
  psql(`UPDATE devices SET is_kiosk = true WHERE id = ${sqlText(body.device.id)}`);
  session = { cookies: (await api.storageState()).cookies, family: body.family, device: { ...body.device, is_kiosk: true } };
  await api.dispose();
});

test.afterAll(() => {
  if (prefix) deleteOwnFamilies(prefix);
});

const HOUR = 3_600_000;
const slots = Array.from({ length: 8 }, (_, i) => {
  const at = Math.floor(Date.now() / HOUR) * HOUR + i * 3 * HOUR;
  const sky = ["Clouds", "Rain", "Rain", "Clear"][i % 4];
  return { time: `${new Date(at).getHours()}:00`, temp: 4 + i, condition: sky, conditionMain: sky, conditionIcon: "10d", precipProbability: 20, windSpeed: 12, at };
});

/** Hills under a sky, light or dark. */
const photo = (light: boolean, size: { width: number; height: number }) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}" viewBox="0 0 100 100" preserveAspectRatio="none"><rect width="100" height="100" fill="${light ? "#f3efe4" : "#101820"}"/><circle cx="70" cy="22" r="9" fill="${light ? "#fffdf6" : "#2b3a48"}"/><path d="M0 60q25-22 50-4t50-10v54H0z" fill="${light ? "#dfe5d2" : "#182732"}"/><path d="M0 78q30-16 55-2t45-6v30H0z" fill="${light ? "#c9d6c4" : "#1d3038"}"/></svg>`;

interface Screen {
  width: number;
  height: number;
  light?: boolean;
  touch?: boolean;
  settings?: Record<string, unknown>;
  bedtime?: unknown;
  presence?: () => boolean;
}

async function wall(context: BrowserContext, music: MusicPageStub, { light = false, settings = {}, bedtime, presence, ...size }: Screen): Promise<Page> {
  await context.addCookies([
    ...session.cookies,
    {
      name: "tiedenwerk-family", url: BASE,
      value: encodeURIComponent(JSON.stringify({ state: { family: session.family, device: { ...session.device, has_presence_sensor: !!presence } }, version: 0 })),
    },
    { name: "NEXT_LOCALE", value: "de", url: BASE },
  ]);
  const page = await context.newPage();
  await page.setViewportSize({ width: size.width, height: size.height });
  await music.install(page);
  await routeSetting(page, "photo_source", () => ({ value: { source: "upload" } }));
  await routeSetting(page, "screensaver", () => ({
    value: { screensaverTimeout: 2, showNews: true, showForecast: true, weatherEffects: false, eventCount: 5, birthdayCount: 2, ...settings },
  }));
  if (bedtime) await routeSetting(page, "creature_bedtime", () => ({ value: bedtime }));
  await page.route("**/api/photos?*", (route) => route.fulfill({ json: { photos: [{ id: "p", url: "/idle-photo.svg", ...size }], total: 1 } }));
  await page.route("**/idle-photo.svg*", (route) => route.fulfill({ contentType: "image/svg+xml", body: photo(light, size) }));
  await page.route(/\/api\/news(\?|$)/, (route) =>
    route.fulfill({
      json: {
        news: ["Neue Radwege in der Innenstadt bis zum Frühling fertig", "Stadtbücherei öffnet samstags länger", "Drei neue Stände auf dem Wochenmarkt"].map((title, i) => ({
          title, link: `https://example.org/${i}`, pubDate: new Date().toUTCString(), description: "", category: "Lokal", source: "e2e", sourceName: "E2E",
        })),
      },
    }));
  await page.route(/\/api\/weather\/forecast/, (route) => route.fulfill({ json: { location: "Hamburg", coords: { lat: 1, lon: 1 }, timezone: 3600, daily: [], hourly: slots, units: "metric" } }));
  await page.route(/\/api\/weather(\?|$)/, (route) =>
    route.fulfill({ json: { temp: 6, feelsLike: 3, condition: "Bewölkt", conditionMain: "Clouds", conditionIcon: "03d", humidity: 80, windSpeed: 9, location: "Hamburg", high: 7, low: 1, visibility: 8000, sunrise: "07:48", sunset: "16:12", timezone: 3600 } }));
  await page.route(/\/api\/quotes(\?|$)/, (route) =>
    route.fulfill({ json: { quotes: [{ q: "Man sieht nur mit dem Herzen gut. Das Wesentliche ist für die Augen unsichtbar, sagte der Fuchs zum Abschied.", a: "Antoine de Saint-Exupéry", w: "Der kleine Prinz" }] } }));
  await page.route(/\/api\/trivia(\?|$)/, (route) =>
    route.fulfill({ json: { questions: [{ q: "Welcher Planet unseres Sonnensystems hat die meisten bekannten Monde?", a: "Saturn", c: "Science: Astronomie", wrong: ["Jupiter", "Uranus", "Neptun"] }] } }));
  if (presence) {
    await page.route("**/api/presence?*", (route) => route.fulfill({ json: { detected: presence(), lastSeen: new Date().toISOString(), stale: false } }));
  }
  await page.addInitScript(() => {
    const style = document.createElement("style");
    style.textContent = "nextjs-portal{display:none!important}";
    document.addEventListener("DOMContentLoaded", () => document.head.appendChild(style));
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  return page;
}

const clock = (page: Page) => page.getByTestId("screensaver-clock-digits");
const card = (page: Page) => page.getByTestId("now-playing");
/** The idle screen is up, and what plays on it where it stays. */
async function idle(page: Page) {
  await expect(clock(page)).toBeVisible({ timeout: 60_000 });
  await expect(card(page)).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(1_200);
}
const button = (page: Page, name: string) => card(page).getByRole("button", { name, exact: true });

/** Two players of their own, the second a station that was started later. */
function two(music: MusicPageStub) {
  music.apart();
  Object.assign(music.states.bar, { status: "playing" });
  return music;
}

test.describe("used without waking the screen", () => {
  test.use({ serviceWorkers: "block", hasTouch: true });

  test("a tap on the card works the player and leaves the screen idle, a tap beside it wakes", async ({ context }) => {
    test.setTimeout(150_000);
    const music = new MusicPageStub();
    music.apart();
    const page = await wall(context, music, { width: 1080, height: 1920 });
    await idle(page);
    // The idle screen's words are fetched with it (i18n/idle-texts.ts): in this language, and only its own.
    await expect(card(page)).toContainText("Läuft gerade");
    // Asked by the page: a connection of the runner's own may be one the server has just closed.
    const words = await page.evaluate(async () => (await fetch("/api/idle-texts?locale=de")).json());
    expect(words).toEqual({ components: { screensaver: de.components.screensaver, layouts: de.components.layouts } });
    await button(page, "Wiedergabe starten oder pausieren").tap();
    await expect.poll(() => music.of("playPause").length).toBe(1);
    await button(page, "Nächster Titel").tap();
    await expect.poll(() => music.of("next").length).toBe(1);
    // The words of the card are part of it as well.
    await card(page).getByText("Morgens am Hafen").tap();
    await page.waitForTimeout(500);
    await expect(clock(page)).toBeVisible();

    await page.touchscreen.tap(540, 900);
    await expect(clock(page)).toHaveCount(0);
  });

  test("with two players a second tap on the same spot goes on with the one that was paused", async ({ context }) => {
    test.setTimeout(150_000);
    const music = two(new MusicPageStub());
    const page = await wall(context, music, { width: 1080, height: 1920 });
    await idle(page);
    const large = card(page).getByTestId("now-playing-large");
    const name = await large.getAttribute("aria-label");
    const spot = (await large.getByRole("button", { name: "Wiedergabe starten oder pausieren" }).boundingBox())!;
    const tap = () => page.touchscreen.tap(spot.x + spot.width / 2, spot.y + spot.height / 2);
    await tap();
    await expect.poll(() => music.of("playPause").length).toBe(1);
    await page.waitForTimeout(1_500);
    await expect(large).toHaveAttribute("aria-label", name!);
    await tap();
    await expect.poll(() => music.of("playPause").length).toBe(2);
    const [first, second] = music.sent.filter((c) => c.kind === "playPause").map((c) => c.player);
    expect(second).toBe(first);
  });

  test("the volume is set by dragging, also when the finger leaves the card, and goes away by itself", async ({ context }) => {
    test.setTimeout(150_000);
    const music = new MusicPageStub();
    music.apart();
    // Muted: the slider works all the same, and ends it.
    music.states.living.muted = true;
    const page = await wall(context, music, { width: 1080, height: 1920 });
    // A mouse that is on its way to the card wakes the screen, as anywhere: put it there first.
    await page.mouse.move(800, 1450);
    await idle(page);
    await card(page).getByRole("button", { name: /Lautstärke/ }).tap();
    const slider = card(page).getByRole("slider");
    const track = (await slider.locator("xpath=ancestor::*[@data-orientation][last()]").boundingBox())!;
    const middle = track.y + track.height / 2;
    await page.mouse.move(track.x + 8, middle);
    await page.mouse.down();
    await page.mouse.move(track.x + track.width / 2, middle, { steps: 5 });
    await page.mouse.move(track.x + track.width * 0.6, middle - 700, { steps: 8 });
    await expect(clock(page)).toBeVisible();
    await page.mouse.move(track.x + track.width * 0.6, middle, { steps: 5 });
    await page.mouse.up();
    await expect.poll(() => music.of("setVolume").length).toBe(1);
    expect(music.of("setVolume")[0].volume).toBeGreaterThan(0.5);
    expect(music.of("setMuted")).toEqual([{ kind: "setMuted", muted: false }]);
    // Keys on it count as using it too.
    await slider.focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => music.of("setVolume").length).toBe(2);
    await expect(clock(page)).toBeVisible();
    await expect(card(page).getByRole("slider")).toHaveCount(0, { timeout: 12_000 });
    await expect(button(page, "Nächster Titel")).toBeVisible();
    await expect(clock(page)).toBeVisible();
  });

  test("somebody the sensor sees wakes the screen, with the card on it", async ({ context }) => {
    test.setTimeout(150_000);
    let somebody = false;
    const device = sqlText(String(session.device.id));
    psql(`UPDATE devices SET has_presence_sensor = true WHERE id = ${device}`);
    const page = await wall(context, new MusicPageStub(), { width: 1080, height: 1920, settings: { presenceTimeout: 1 }, presence: () => somebody });
    await idle(page);
    somebody = true;
    await expect(clock(page)).toHaveCount(0, { timeout: 25_000 });
    psql(`UPDATE devices SET has_presence_sensor = false WHERE id = ${device}`);
  });
});

test.describe("what is shown", () => {
  test.use({ serviceWorkers: "block" });

  test("nothing at night, nothing while nothing plays, and nothing once it is switched off", async ({ context }) => {
    test.setTimeout(200_000);
    const silent = new MusicPageStub();
    silent.states.living.status = "idle";
    silent.states.bar.status = "idle";
    const page = await wall(context, silent, { width: 1080, height: 1920 });
    await expect(clock(page)).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(1_500);
    await expect(card(page)).toHaveCount(0);
    await page.close();

    const off = await wall(context, new MusicPageStub(), { width: 1080, height: 1920, settings: { showNowPlaying: false } });
    await expect(clock(off)).toBeVisible({ timeout: 60_000 });
    await off.waitForTimeout(1_500);
    await expect(card(off)).toHaveCount(0);
    await off.close();

    const night = await wall(context, new MusicPageStub(), {
      width: 1080, height: 1920, settings: { night: true }, bedtime: { sleep: "00:00", wake: "23:59" },
    });
    await expect(night.getByTestId("screensaver-night")).toBeVisible({ timeout: 60_000 });
    await night.waitForTimeout(1_500);
    await expect(card(night)).toHaveCount(0);
  });
});

/** The blocks that cover each other or leave the screen, and what is cut or too small to touch in the card. */
function flaws(): string[] {
  const out: string[] = [];
  const seen = (el: Element) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
  };
  const blocks = [...document.querySelectorAll<HTMLElement>("[data-saver-block]")].filter(seen);
  /** The clock's block may be as wide as the screen: what it draws is not. */
  const drawn = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    if (el.dataset.saverBlock !== "clock") return r;
    const text = document.createRange();
    const right = Math.max(...[...el.children].map((line) => {
      text.selectNodeContents(line);
      return text.getBoundingClientRect().right;
    }));
    return new DOMRect(r.left, r.top, right - r.left, r.height);
  };
  blocks.forEach((a, i) => {
    const r = drawn(a);
    if (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) out.push(`${a.dataset.saverBlock} leaves the screen`);
    for (const b of blocks.slice(i + 1)) {
      const s = drawn(b);
      const w = Math.min(r.right, s.right) - Math.max(r.left, s.left);
      const h = Math.min(r.bottom, s.bottom) - Math.max(r.top, s.top);
      if (w > 1 && h > 1) out.push(`${a.dataset.saverBlock} and ${b.dataset.saverBlock} overlap by ${Math.round(w)}x${Math.round(h)}`);
    }
  });
  const music = document.querySelector("[data-testid=now-playing]");
  for (const section of music?.querySelectorAll("section") ?? []) {
    const room = section.getBoundingClientRect();
    const buttons = [...section.querySelectorAll("button")].map((b) => ({ name: b.getAttribute("aria-label"), r: b.getBoundingClientRect() }));
    buttons.forEach(({ name, r }, i) => {
      if (r.width < 47.5 || r.height < 47.5) out.push(`${name} is ${Math.round(r.width)}x${Math.round(r.height)}`);
      if (r.left < room.left - 1 || r.right > room.right + 1 || r.top < room.top - 1 || r.bottom > room.bottom + 1) out.push(`${name} leaves its card`);
      if (i > 0 && buttons[i - 1].r.right > r.left + 1 && buttons[i - 1].r.bottom > r.top) out.push(`${buttons[i - 1].name} and ${name} overlap`);
    });
  }
  return out;
}

const SIZES = [
  { width: 1080, height: 1920 },
  { width: 1920, height: 1080 },
  { width: 390, height: 844 },
];
/** The designer's kitchen screen: what plays has the right half above the clock. */
const KITCHEN: LayoutItem[] = [
  { id: "news", widget: "news", x: 0, y: 0, w: 20, h: 24, text: "M" },
  { id: "weatherNow", widget: "weatherNow", x: 28, y: 0, w: 20, h: 4, text: "M" },
  { id: "forecast", widget: "forecast", x: 28, y: 4, w: 20, h: 12, text: "M" },
  { id: "events", widget: "events", x: 0, y: 44, w: 24, h: 16, text: "M" },
  { id: "birthdays", widget: "birthdays", x: 0, y: 60, w: 24, h: 12, text: "M" },
  { id: "clock", widget: "clock", x: 0, y: 72, w: 24, h: 12, text: "M" },
  { id: "date", widget: "date", x: 0, y: 84, w: 24, h: 4, text: "M" },
  { id: "nowPlaying", widget: "nowPlaying", x: 24, y: 44, w: 24, h: 28, text: "M" },
];

test.describe("where it stands", () => {
  test.use({ serviceWorkers: "block", contextOptions: { reducedMotion: "reduce" } });

  for (const size of SIZES) {
    for (const light of SHOTS ? [false, true] : [false]) {
      test(`${size.width}x${size.height}${light ? ", light photo" : ""}: one, two and the volume, clear of everything`, async ({ context }, { project }) => {
        test.setTimeout(200_000);
        const music = new MusicPageStub();
        music.apart();
        Object.assign(music.states.bar, { status: "idle" });
        music.states.living.volume = 0.35;
        const page = await wall(context, music, { ...size, light, settings: { showLessons: false } });
        const shot = (name: string) =>
          SHOTS ? page.screenshot({ path: `${SHOTS}/${name}-${size.width}x${size.height}-${light ? "hell" : "dunkel"}-${project.name}.png` }) : undefined;
        await idle(page);
        await shot("eins");
        expect(await page.evaluate(flaws)).toEqual([]);
        const before = (await card(page).getByTestId("now-playing-large").boundingBox())!;

        await card(page).getByRole("button", { name: /Lautstärke/ }).click();
        await expect(card(page).getByRole("slider")).toBeVisible();
        await shot("lautstaerke");
        expect(await page.evaluate(flaws)).toEqual([]);
        // The slider takes the buttons' place: nothing moves.
        expect((await card(page).getByTestId("now-playing-large").boundingBox())!).toEqual(before);
        await button(page, "Fertig").click();
        await expect(button(page, "Nächster Titel")).toBeVisible();

        Object.assign(music.states.bar, { status: "playing" });
        // A small upright screen keeps its lists: there the second player is a line that says so.
        if (size.width < 600) await expect(card(page).getByText("+1 weitere")).toBeVisible({ timeout: 90_000 });
        else await expect(card(page).locator("section")).toHaveCount(2, { timeout: 90_000 });
        await page.waitForTimeout(800);
        await shot("zwei");
        expect(await page.evaluate(flaws)).toEqual([]);
        await expect(clock(page)).toBeVisible();
      });
    }
  }

  test("clear of everything on the smaller tablets, and with large details", async ({ context }) => {
    test.setTimeout(400_000);
    for (const [width, height, largeDetails] of [[1024, 600], [960, 600], [1280, 800], [800, 1280], [1080, 1920, true], [1920, 1080, true]] as [number, number, boolean?][]) {
      const page = await wall(context, two(new MusicPageStub()), { width, height, settings: { largeDetails: !!largeDetails, showLessons: false } });
      await idle(page);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/weitere-${width}x${height}${largeDetails ? "-gross" : ""}.png` });
      expect.soft(await page.evaluate(flaws), `${width}x${height}`).toEqual([]);
      await page.close();
    }
  });

  /**
   * Under the news stands a quote or a question, and small screens. `seen`:
   * the block has room as well. `tight`: too small for its own blocks already,
   * so what plays only must not make it worse. `none`: no room for a card.
   */
  const BLOCKS: [number, number, string, { seen?: boolean; largeDetails?: boolean; tight?: boolean; none?: boolean }?][] = [
    [800, 1280, "quotes", { seen: true }],
    [768, 1024, "quotes", { seen: true }],
    [390, 844, "quotes"],
    [390, 844, "trivia"],
    [1024, 600, "quotes"],
    [1024, 600, "trivia"],
    [1024, 768, "trivia", { largeDetails: true }],
    [1280, 800, "trivia", { seen: true }],
    [1080, 1920, "trivia", { seen: true }],
    [800, 480, ""],
    [800, 480, "quotes"],
    [800, 480, "", { largeDetails: true }],
    [600, 1024, ""],
    [640, 360, "", { none: true }],
  ];
  for (const [width, height, block, { seen = false, largeDetails = false, tight = false, none = false } = {}] of BLOCKS) {
    test(`${width}x${height}${block && ` with ${block}`}${largeDetails ? ", large details" : ""}: nothing is covered by what plays`, async ({ context }, { project }) => {
      test.setTimeout(150_000);
      const open = async (showNowPlaying: boolean) => {
        const page = await wall(context, two(new MusicPageStub()), {
          width, height, settings: { largeDetails, showNowPlaying, showLessons: false, saverBlocks: block ? [block] : [] },
        });
        await expect(clock(page)).toBeVisible({ timeout: 60_000 });
        await expect(page.getByTestId("screensaver-forecast")).toBeVisible({ timeout: 20_000 });
        await expect(page.locator("[data-saver-block=events]")).toContainText("Fußballtraining", { timeout: 20_000 });
        if (block) await expect(page.getByTestId(`screensaver-${block}`)).toBeAttached({ timeout: 20_000 });
        if (showNowPlaying && !none) await idle(page);
        else await page.waitForTimeout(3_000);
        return page;
      };
      const page = await open(true);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/block-${width}x${height}-${block || "ohne"}${largeDetails ? "-gross" : ""}-${project.name}.png` });
      if (none) await expect(card(page)).toHaveCount(0);
      const found = await page.evaluate(flaws);
      if (seen) await expect(page.getByTestId(`screensaver-${block}`)).toBeVisible();
      await page.close();
      expect(found).toEqual(tight ? await (await open(false)).evaluate(flaws) : []);
    });
  }

  test("in a low box on a drawn layout the volume stands beside the buttons, for a song and for a station", async ({ context }, { project }) => {
    test.setTimeout(200_000);
    const low: LayoutItem[] = [
      { id: "clock", widget: "clock", x: 0, y: 76, w: 16, h: 8, text: "M" },
      { id: "nowPlaying", widget: "nowPlaying", x: 25, y: 75, w: 23, h: 13, text: "S" },
    ];
    const shows = async (name: string, music: MusicPageStub, players: number) => {
      const page = await wall(context, music, { width: 1080, height: 1920, settings: { screensaverTimeout: 600 } });
      await expect(page.locator("main")).toBeVisible({ timeout: 60_000 });
      // A page that has only just come up does not hear it yet.
      await expect(async () => {
        await page.evaluate((items) => window.dispatchEvent(new CustomEvent("tiedenwerk:preview-screensaver", { detail: { width: 1080, height: 1920, items } })), low);
        await expect(card(page).locator("section")).toHaveCount(players, { timeout: 5_000 });
      }).toPass({ timeout: 60_000 });
      await page.waitForTimeout(800);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/niedrig-${name}-${project.name}.png`, clip: { x: 540, y: 1560, width: 540, height: 330 } });
      expect(await page.evaluate(flaws), name).toEqual([]);
      return page;
    };
    const song = new MusicPageStub();
    song.apart();
    song.states.bar.status = "idle";
    song.states.bar.capabilities = [];
    let page = await shows("song", song, 1);
    await expect(button(page, de.media.next)).toBeVisible();
    const knob = page.getByRole("slider");
    const from = (await knob.boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 60, from.y + from.height / 2, { steps: 5 });
    await page.mouse.up();
    await expect.poll(() => song.of("setVolume").length).toBe(1);
    await expect(card(page)).toBeVisible();
    await page.close();

    const station = new MusicPageStub();
    station.apart();
    station.states.living.status = "idle";
    station.states.living.capabilities = [];
    station.states.bar.status = "playing";
    page = await shows("sender", station, 1);
    await expect(page.getByRole("slider")).toBeVisible();
    await expect(button(page, de.media.next)).toHaveCount(0);
    await page.close();
    await (await shows("zwei", two(new MusicPageStub()), 1)).close();
  });

  for (const light of SHOTS ? [false, true] : [false]) {
    test(`on a drawn layout${light ? ", light photo" : ""} it fills its box from the foot, and the box beside it wakes`, async ({ context }, { project }) => {
      test.setTimeout(150_000);
      const music = two(new MusicPageStub());
      const page = await wall(context, music, { width: 1080, height: 1920, light, settings: { screensaverTimeout: 600 } });
      await expect(page.locator("main")).toBeVisible({ timeout: 60_000 });
      await page.waitForTimeout(3_000);
      await page.evaluate((items) => window.dispatchEvent(new CustomEvent("tiedenwerk:preview-screensaver", { detail: { width: 1080, height: 1920, items } })), KITCHEN);
      await expect(card(page).locator("section")).toHaveCount(2, { timeout: 60_000 });
      await page.waitForTimeout(1_000);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/entworfen-1080x1920-${light ? "hell" : "dunkel"}-${project.name}.png` });
      expect(await page.evaluate(flaws)).toEqual([]);
      const cards = (await card(page).boundingBox())!;
      const slot = (await page.locator('[data-layout-item="nowPlaying"]').boundingBox())!;
      expect(Math.abs(cards.y + cards.height - (slot.y + slot.height))).toBeLessThan(2);
      await card(page).getByText("Morgens am Hafen").click();
      await expect(card(page)).toBeVisible();
      // Its box is empty above the cards: that is beside them.
      await page.mouse.click(slot.x + slot.width / 2, slot.y + 30);
      await expect(card(page)).toHaveCount(0);
    });
  }
});
