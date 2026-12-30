import { expect, test, type Browser, type Page } from "@playwright/test";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hideRealHosts, IMAGES_DIR, killAnimations, pinClockToSchoolDay, prepare, setTheme, waitForReady, expectAuthed, gotoRetry } from "./helpers";
import { musicFor, type Lang } from "./music";

/**
 * Media players with Music Assistant: the players, choosing music, the queue
 * and the speakers. The answers of Music Assistant are invented (music.ts).
 *
 *   docs/wiki/images/music-*.png     the wiki's (English, dark), cut to what they show
 *   landing/ (LANDING_DIR)           music- and speakers-{en,de}-{light,dark}.png
 *
 * Run: npm run capture -- --project=music
 */
test.describe.configure({ mode: "serial", timeout: 240_000 });

const BASE = process.env.BASE_URL || "http://localhost:3201";
const here = path.dirname(fileURLToPath(import.meta.url));
const LANDING_DIR = process.env.LANDING_DIR || path.resolve(here, "..", "out", "landing");
const SCREEN = (width: number, height: number) => ({ viewport: { width, height }, deviceScaleFactor: 1, hasTouch: true });
const words = (lang: Lang) => JSON.parse(readFileSync(path.resolve(here, `../../../../webapp/messages/${lang}.json`), "utf8")).media;

async function open(browser: Browser, lang: Lang, theme: "light" | "dark", form: object) {
  const ctx = await browser.newContext({ ...form, storageState: "./playwright/storageState.json", serviceWorkers: "block", reducedMotion: "reduce",
    locale: lang === "de" ? "de-DE" : "en-US" });
  await ctx.addCookies([{ name: "NEXT_LOCALE", value: lang, url: BASE }]);
  const page = await ctx.newPage();
  await pinClockToSchoolDay(page);
  await setTheme(page, theme);
  await killAnimations(page);
  await prepare(page);
  const music = musicFor(lang);
  await music.install(page);
  await gotoRetry(page, "/media");
  await expect(page.getByText(music.names.bath, { exact: true })).toBeVisible({ timeout: 90_000 });
  await waitForReady(page);
  await expectAuthed(page);
  return { page, music, t: words(lang) };
}

/** `around`: only this part of the page, with a little space. */
async function shoot(page: Page, out: string, around?: { x: number; y: number; width: number; height: number }) {
  mkdirSync(path.dirname(out), { recursive: true });
  await hideRealHosts(page);
  // No focus ring on the X, and no pointer over a row.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.mouse.move(0, 0);
  await page.waitForTimeout(600);
  await page.screenshot({ path: out, clip: around });
  console.log(`  ${path.relative(process.cwd(), out)}`);
}
async function dialog(page: Page, button: string | RegExp) {
  await page.getByRole("button", { name: button }).first().click();
  const box = page.getByRole("dialog").first();
  await expect(box).toBeVisible({ timeout: 60_000 });
  return box;
}

test("the wiki's pictures", async ({ browser }) => {
  const { page, music, t } = await open(browser, "en", "dark", SCREEN(1200, 1920));
  const image = (name: string) => path.join(IMAGES_DIR, name + ".png");
  const buttons = await page.getByRole("button", { name: t.speakers, exact: true }).all();
  const ends = await Promise.all(buttons.map(async (b) => { const box = (await b.boundingBox())!; return box.y + box.height; }));
  await shoot(page, image("music-players"), { x: 0, y: 0, width: 1200, height: Math.ceil(Math.max(...ends) + 40) });

  // The window grows with the screen: a lower one shows it without an empty half.
  await page.setViewportSize({ width: 1200, height: 1000 });

  const picker = await dialog(page, t.chooseMusic);
  const cut = async () => (await page.getByRole("dialog").first().boundingBox())!;
  await expect(picker.getByText("Drive South").first()).toBeVisible();
  await shoot(page, image("music-choose"), await cut());
  await picker.getByRole("textbox").fill(music.word);
  await expect(picker.getByText("Harbour Radio")).toBeVisible();
  await shoot(page, image("music-search"), await cut());
  await picker.getByRole("button", { name: t.clearSearch }).click();
  await picker.getByText(t.queue, { exact: false }).first().click();
  await expect(picker.getByText("Four Hands")).toBeVisible();
  await shoot(page, image("music-queue"), await cut());
  await page.keyboard.press("Escape");

  const speakers = await dialog(page, "2 speakers");
  await expect(speakers.getByText(music.names.bath)).toBeVisible();
  await shoot(page, image("music-speakers"), await cut());
  await page.context().close();
});

for (const lang of ["en", "de"] as const)
  for (const theme of ["light", "dark"] as const)
    test(`landing (${lang}, ${theme})`, async ({ browser }) => {
      const out = (name: string) => path.join(LANDING_DIR, `${name}-${lang}-${theme}.png`);
      const { page, music, t } = await open(browser, lang, theme, SCREEN(1440, 900));
      const speakers = await dialog(page, lang === "de" ? "2 Lautsprecher" : "2 speakers");
      await expect(speakers.getByText(music.names.bath)).toBeVisible();
      await shoot(page, out("speakers"));
      await page.keyboard.press("Escape");
      const picker = await dialog(page, t.chooseMusic);
      await expect(picker.getByText(t.yourLibrary)).toBeVisible();
      await shoot(page, out("music"));
      await page.context().close();
    });
