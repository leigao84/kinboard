import { expect, test, type Locator, type Page } from "@playwright/test";
import { LONG, MusicPageStub, visit } from "./helpers/music-page";
import { establishSession } from "./session";
import { DEFAULT_WIDGET_VISIBILITY } from "../src/types/widgets";

/*
  How the picker, the card and the speakers' dialog are drawn, on a phone, on
  the two wall screens and in WebKit: nothing beside the edge, nothing over
  something else, touch targets of 44 px, and nothing that moves once it is
  there. What they do is in music-picker-ui.spec.ts.
*/
const code = process.env.FAMILY_CODE;
test.skip(!code, "Needs a family session");
test.use({ serviceWorkers: "block", locale: "de-DE" });

async function openMedia(page: Page, music: MusicPageStub) {
  await establishSession(page, code!, "claude-music-layout");
  await music.install(page);
  await visit(page, "/media");
  await expect(page.getByText(music.names.living, { exact: true }).first()).toBeVisible({ timeout: 60_000 });
  // The page takes its own address once more shortly after loading.
  await page.waitForTimeout(2_500);
}

/** Controls that reach over the edge of the window they are in, are too small for a finger, or cover each other. */
const misfits = (page: Page, root: string) =>
  page.evaluate((selector) => {
    const box = [...document.querySelectorAll<HTMLElement>(selector)].at(-1)!;
    const outer = box.getBoundingClientRect();
    const name = (el: Element) => el.getAttribute("aria-label") ?? el.textContent?.slice(0, 40) ?? "";
    const shown = [...box.querySelectorAll<HTMLElement>("button")].filter((el) => {
      if (!el.checkVisibility({ visibilityProperty: true })) return false;
      // What a scrolling list has out of sight, or a strip cuts at the edge, is no misfit.
      const { left, right, top, bottom } = el.getBoundingClientRect();
      for (let up = el.parentElement; up && up !== box.parentElement; up = up.parentElement) {
        const style = getComputedStyle(up);
        const clip = up.getBoundingClientRect();
        if (style.overflowY !== "visible" && (top < clip.top - 1 || bottom > clip.bottom + 1)) return false;
        if (up !== box && style.overflowX === "auto" && up.scrollWidth > up.clientWidth && (left < clip.left - 1 || right > clip.right + 1)) return false;
      }
      return true;
    });
    const wrong: string[] = [];
    for (const el of shown) {
      const r = el.getBoundingClientRect();
      if (r.left < outer.left - 1 || r.right > outer.right + 1) wrong.push("beside the edge: " + name(el));
      if (r.height < 43.5 || r.width < 39.5) wrong.push(`small (${Math.round(r.width)}x${Math.round(r.height)}): ` + name(el));
      for (const other of shown) {
        if (el === other || el.contains(other) || other.contains(el)) continue;
        const o = other.getBoundingClientRect();
        if (r.left < o.right - 1 && o.left < r.right - 1 && r.top < o.bottom - 1 && o.top < r.bottom - 1) wrong.push(`${name(el)} over ${name(other)}`);
      }
    }
    if (document.documentElement.scrollWidth > innerWidth) wrong.push("the page scrolls sideways");
    return wrong;
  }, root);

for (const [name, width, height] of [["phone", 390, 844], ["portrait wall", 1080, 1920], ["landscape wall", 1920, 1080]] as const) {
  test.describe(name, () => {
    test.use({ viewport: { width, height } });

    for (const theme of ["light", "dark"] as const)
      test(`Home keeps a low card when nothing plays, ${theme}`, async ({ page }) => {
        test.setTimeout(120_000);
        const music = new MusicPageStub();
        music.apart();
        music.names.radio = LONG;
        // A station that was stopped, one with nothing lined up, one switched off.
        Object.assign(music.states.bar, { status: "idle" });
        Object.assign(music.states.living, { status: "off", title: undefined, artist: undefined, artworkUrl: undefined, capabilities: ["power", "browse"] });
        await page.emulateMedia({ colorScheme: theme });
        await page.addInitScript((t) => {
          localStorage.setItem("theme", t);
          localStorage.setItem("tiedenwerk.last_player", "bar");
        }, theme);
        // Home asks for its settings together, and this family need not have the card on.
        await page.route(/\/rest\/v1\/settings\?.*widget_visibility/, async (route) => {
          const response = await route.fetch();
          const rows = ((await response.json()) as { key: string }[]).filter((row) => row.key !== "widget_visibility");
          await route.fulfill({ response, json: [...rows, { key: "widget_visibility", value: { ...DEFAULT_WIDGET_VISIBILITY, media: true } }] });
        });
        await establishSession(page, code!, "claude-music-layout");
        await music.install(page);
        await visit(page, "/");
        const card = page.getByRole("region", { name: "Medien" });
        await expect(card).toContainText("Nichts spielt gerade", { timeout: 60_000 });
        await page.waitForTimeout(2_500);
        const shot = async (state: string) => {
          await card.scrollIntoViewIfNeeded();
          expect(await misfits(page, 'section[aria-label="Medien"]'), state).toEqual([]);
          const dir = process.env.MUSIC_HOME_SHOTS;
          if (dir) await page.screenshot({ path: `${dir}/${width}-${theme}-${state}.png` });
        };
        await expect(card).toContainText("Radio Küstenwind");
        await expect(card.getByRole("slider")).toHaveCount(0);
        await shot("gestoppt");
        await card.getByRole("button", { name: LONG }).click();
        await expect(card.getByRole("button", { name: "Musik wählen" })).toBeVisible();
        await expect(card.getByRole("button", { name: "Wiedergabe starten oder pausieren" })).toHaveCount(0);
        await shot("leer");
        await card.getByRole("button", { name: "Wohnzimmer" }).click();
        await shot("aus");
        await card.getByRole("button", { name: "Soundbar" }).click();
        const low = (await card.boundingBox())!.height;
        await card.getByRole("button", { name: "Wiedergabe starten oder pausieren" }).click();
        await expect(card.getByRole("slider")).toHaveCount(1);
        expect((await card.boundingBox())!.height).toBeGreaterThan(low);
        await shot("spielt");
      });

    test("every view fits, also with a long name", async ({ page }) => {
      test.setTimeout(120_000);
      const music = new MusicPageStub();
      music.names.living = LONG;
      music.states.living.title = "Das längste Lied vom Hafen, das je jemand an einem Morgen gesungen hat";
      await openMedia(page, music);
      expect(await misfits(page, "main"), "card").toEqual([]);

      await page.getByRole("button", { name: "2 Lautsprecher" }).first().click();
      await expect(page.getByRole("slider", { name: "Lautstärke Soundbar" })).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(400);
      expect(await misfits(page, "[role=dialog]"), "speakers").toEqual([]);
      // The box itself is 30 px; a finger may land above it or beside the name, too.
      const tick = page.getByRole("checkbox", { name: "Soundbar" });
      const name = (await page.getByRole("dialog").getByText("Soundbar", { exact: true }).boundingBox())!;
      await page.mouse.click(name.x - 40, name.y - 6);
      await expect(tick).not.toBeChecked();
      await page.keyboard.press("Escape");

      await page.getByRole("button", { name: "Musik wählen" }).first().click();
      const picker = page.getByRole("dialog").first();
      await expect(picker.getByRole("button", { name: /^Einschlafen Familie/ })).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(400);
      const box = (await picker.boundingBox())!;
      expect(await misfits(page, "[role=dialog]"), "start").toEqual([]);
      if (width > 640) {
        expect(box.width).toBe(720);
        expect(Math.abs(box.x + box.width / 2 - width / 2)).toBeLessThan(2);
      } else expect(Math.round(box.y + box.height)).toBe(height);

      await picker.getByRole("textbox").fill("hafen");
      await picker.getByRole("button", { name: "Mehr zu „Hafenlied“" }).click();
      const item = page.getByRole(width > 640 ? "menuitem" : "button", { name: "Album öffnen" });
      await expect(item).toBeVisible();
      await page.waitForTimeout(400);
      expect(await misfits(page, width > 640 ? "[role=menu]" : "[role=dialog]"), "menu").toEqual([]);
      const last = (await page.getByRole(width > 640 ? "menuitem" : "button", { name: "Interpret öffnen" }).boundingBox())!;
      expect(last.y + last.height).toBeLessThanOrEqual(height);
      await page.keyboard.press("Escape");

      await picker.getByRole("button", { name: /^Am Hafen/ }).click();
      await expect(picker.getByText("Leinen los")).toBeVisible();
      expect(await misfits(page, "[role=dialog]"), "album").toEqual([]);
      // Play, shuffle, the heart and the dots stand in one line.
      const line = await Promise.all(
        ["Abspielen", "Zufällig", "Mehr zu „Am Hafen“"].map(async (label) => {
          const r = (await picker.getByRole("button", { name: label, exact: true }).boundingBox())!;
          return r.y + r.height / 2;
        }),
      );
      expect(Math.max(...line) - Math.min(...line)).toBeLessThan(2);
      await picker.getByRole("button", { name: "Zurück" }).click();

      await picker.getByText(/^Warteschlange/).click();
      await expect(picker.getByRole("button", { name: "Leeren" })).toBeVisible();
      expect(await misfits(page, "[role=dialog]"), "queue").toEqual([]);
      expect(await picker.boundingBox()).toEqual(box);
    });
  });
}

test("nothing moves once it can be seen, however late the answers come", async ({ page }) => {
  // Its buttons stand in the middle: something that comes in beside them would push them.
  await page.setViewportSize({ width: 390, height: 844 });
  const music = new MusicPageStub();
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  music.answer = async (command) => {
    if (command.kind === "recent") await wait(2_500);
    if (command.kind === "open") await wait(600);
    return undefined;
  };
  await openMedia(page, music);
  await page.getByRole("button", { name: "Musik wählen" }).first().click();
  const picker = page.getByRole("dialog");
  const row = picker.getByRole("button", { name: /^Einschlafen Familie/ });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(300);
  const before = await row.boundingBox();
  await page.waitForTimeout(2_000);
  expect(music.of("recent").length).toBeGreaterThan(0);
  expect(await row.boundingBox()).toEqual(before);

  const settles = async (from: Locator) => {
    await from.click();
    const play = picker.getByRole("button", { name: "Abspielen" });
    await expect(play).toBeVisible();
    const at = await play.boundingBox();
    // Its own dots and those of its first song.
    await expect(picker.getByRole("button", { name: /^Mehr zu/ }).nth(1)).toBeVisible();
    expect(await play.boundingBox()).toEqual(at);
  };
  await settles(row);
  // What was heard lately does not say whose playlist it is. It was too late for the first look.
  await picker.getByRole("button", { name: "Schließen" }).click();
  await page.getByRole("button", { name: "Musik wählen" }).first().click();
  await settles(picker.getByRole("button", { name: /^Tanzende Töpfe Playlist/ }));
});
