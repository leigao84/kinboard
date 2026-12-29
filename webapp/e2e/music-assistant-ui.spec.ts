import { expect, test, type Page } from "@playwright/test";
import { establishSession } from "./session";

/*
  Music Assistant on the Media page and in the settings, with every answer of
  the server stubbed: what a family sees and what a tap or a key sends. The
  driver itself is covered in music-assistant.spec.ts.
*/
const code = process.env.FAMILY_CODE;
test.skip(!code, "Needs a family session");
test.use({ serviceWorkers: "block", locale: "de-DE", viewport: { width: 390, height: 844 } });

const LONG = "Lautsprecher im Arbeitszimmer neben dem grossen Fenster zum Garten";
const row = (id: string, nickname: string, driver = "music_assistant") => ({
  id, nickname, driver, position: 0, family_id: "f",
  config: driver === "home_assistant" ? { entity_id: "media_player." + id } : { player_id: id, server_id: "test" },
});
const playing = {
  id: "kitchen", status: "playing", title: "Morgenlicht", artist: "Klavierduo Nord", room: "Küche",
  duration: 240, position: 65, positionUpdatedAt: "2999-01-01T00:00:00.000Z", artworkUrl: "/ma/gone", volume: 0.3,
  capabilities: ["transport", "seek", "volume", "browse", "queue", "search", "favorites", "transfer"],
  targets: [{ id: "study", name: LONG, transfer: true, group: false }, { id: "bath", name: "Bad", transfer: true, group: false }],
};

/** WebKit may still be on its way to /join from taking the session, which interrupts the first try. */
const visit = (page: Page, path: string) =>
  page.goto(path, { waitUntil: "domcontentloaded" }).catch(() => page.goto(path, { waitUntil: "domcontentloaded" }));

async function open(page: Page, state: object = playing) {
  const sent: Record<string, unknown>[] = [];
  let covers = 0;
  await establishSession(page, code!, "music-ui");
  await page.route("**/api/media-players?*", (route) =>
    route.fulfill({ json: { players: [row("kitchen", "Lautsprecher")] } }));
  await page.route("**/api/media-players/states**", (route) => route.fulfill({ json: { players: [state] } }));
  await page.route("**/api/media-players/*/artwork?*", (route) => {
    covers++;
    return route.fulfill({ status: 502, json: {} });
  });
  await page.route("**/api/media-players/*/browse?*", (route) => route.fulfill({ json: { nodes: [
    { id: "1", title: "Regen", type: "track", playable: true, expandable: false },
    { id: "2", title: "Regen", type: "album", playable: true, expandable: false },
  ] } }));
  await page.route("**/api/media-players/*/command", (route) => {
    const command = route.request().postDataJSON();
    if (command.kind !== "queue") sent.push(command);
    return route.fulfill({ json: { ok: true, remaining: 13, items: [
      { queue_item_id: "a", name: "Morgenlicht", artist: "Klavierduo Nord", current: true, locked: true },
      { queue_item_id: "b", name: "Regen", artist: "Klavierduo Nord", current: false, locked: false },
      { queue_item_id: "c", name: "Heimweg", artist: "Klavierduo Nord", current: false, locked: false },
    ] } });
  });
  await visit(page, "/media");
  await expect(page.getByText("Lautsprecher", { exact: true })).toBeVisible({ timeout: 30_000 });
  return { sent, covers: () => covers };
}

test("one bar for the time, and the music sign where a cover fails", async ({ page }) => {
  const { covers } = await open(page);
  const bar = page.getByRole("slider", { name: "Wiedergabeposition" });
  await expect(bar).toHaveAttribute("aria-valuetext", "1 Minute 5 Sekunden");
  await expect(page.getByText("1:05", { exact: true })).toBeVisible();
  await expect(page.getByText("4:00", { exact: true })).toBeVisible();
  await expect(page.getByRole("slider")).toHaveCount(2);
  await expect(page.getByText("Küche", { exact: true })).toBeVisible();
  await expect.poll(covers).toBeGreaterThan(0);
  await expect(page.locator('main img[src*="artwork"]')).toHaveCount(0);
});

test("the arrow keys look through the speakers, Enter moves the music", async ({ page }) => {
  const { sent } = await open(page);
  const button = page.getByRole("button", { name: "Wiedergabe übertragen" });
  await button.focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem")).toHaveCount(2);
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Bad" })).toBeFocused();
  expect(sent).toEqual([]);
  await page.keyboard.press("Enter");
  await expect.poll(() => sent).toEqual([{ kind: "transfer", target: "bath" }]);
});

test("a group that reaches a speaker not added here says so", async ({ page }) => {
  await open(page, { ...playing, partialGroup: true, targets: [], capabilities: ["transport", "stop", "volume"] });
  await expect(page.getByText("In einer Gruppe mit einem Gerät, das hier nicht hinzugefügt ist.", { exact: false })).toBeVisible();
  await expect(page.getByText("Nicht erreichbar")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Stopp" })).toBeVisible();
});

test("the queue marks what plays, names its buttons, keeps the focus and asks before it is emptied", async ({ page }) => {
  const { sent } = await open(page);
  await page.getByRole("button", { name: "Durchsuchen" }).click();
  const dialog = page.getByRole("dialog");
  const queue = dialog.getByRole("button", { name: "Warteschlange", exact: true });
  await expect(queue).toHaveAttribute("aria-pressed", "false");
  await queue.click();
  await expect(queue).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByRole("heading", { name: "Warteschlange" })).toBeVisible();
  const current = dialog.locator('li[aria-current="true"]');
  await expect(current).toContainText("Morgenlicht");
  await expect(current.getByRole("button")).toHaveCount(0);
  await expect(dialog.getByText("Danach folgen noch 13 Titel.")).toBeVisible();
  // First of those that can move: up is there, but does nothing.
  await dialog.getByRole("button", { name: "„Regen“ nach oben" }).click({ force: true });
  const down = dialog.getByRole("button", { name: "„Regen“ nach unten" });
  await down.click();
  await expect.poll(() => sent).toEqual([{ kind: "move", item: "b", shift: 1 }]);
  await expect(down).toBeFocused();
  await dialog.getByRole("button", { name: "Warteschlange leeren" }).click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toBeVisible();
  expect(sent).toHaveLength(1);
  await ask.getByRole("button", { name: "Warteschlange leeren" }).click();
  await expect.poll(() => sent.at(-1)).toEqual({ kind: "clear" });
});

test("search results say what they are, and the note about an added song goes away", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Durchsuchen" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Suchen" }).fill("Regen");
  await dialog.getByRole("button", { name: "Suchen" }).click();
  await expect(dialog.getByRole("listitem")).toHaveText([/Titel/, /Album/]);
  const plus = dialog.getByRole("button", { name: "Zur Warteschlange hinzufügen" }).first();
  expect((await plus.boundingBox())!.width).toBeGreaterThanOrEqual(44);
  await plus.click();
  const note = dialog.getByText("Zur Warteschlange hinzugefügt");
  await expect(note).toBeVisible();
  await expect(note).toBeHidden({ timeout: 10_000 });
});

test.describe("the connection in the settings", () => {
  async function openSettings(page: Page, answer: () => { status?: number; json: object }) {
    const calls: string[] = [];
    await establishSession(page, code!, "music-ui");
    await page.route("**/api/media-players?*", (route) => route.fulfill({ json: { players: [] } }));
    await page.route("**/api/media-players/music-assistant", (route) => {
      const method = route.request().method();
      if (method !== "GET") calls.push(method);
      return route.fulfill(method === "GET" ? answer() : method === "DELETE" ? { json: { ok: true } } : calls.length === 1
        ? { status: 400, json: { error: "token_refused" } }
        : { json: { url: "http://music.local:8095", players: [{ id: "study", name: LONG, server_id: "test" }] } });
    });
    await visit(page, "/settings/media-players");
    await expect(page.getByRole("heading", { name: "Music Assistant" })).toBeVisible({ timeout: 30_000 });
    return calls;
  }

  test("says beside the fields what is wrong, and fits with a long name", async ({ page }) => {
    await openSettings(page, () => ({ json: { url: "http://music.local:8095" } }));
    await expect(page.getByLabel("Adresse des Servers")).toHaveValue("http://music.local:8095");
    await page.getByLabel("Zugangsschlüssel (Token)").fill("x");
    const find = page.getByRole("button", { name: "Speichern und Geräte suchen" });
    await find.click();
    await expect(page.getByText("Music Assistant nimmt diesen Zugangsschlüssel nicht an.", { exact: false })).toBeVisible();
    await find.click();
    await expect(page.locator("main select").last().locator("option")).toHaveText(["Gerät auswählen", LONG]);
    await expect(page.getByText("Music Assistant nimmt", { exact: false })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  });

  test("asks before it disconnects", async ({ page }) => {
    const calls = await openSettings(page, () => ({ json: { url: "http://music.local:8095" } }));
    await page.getByRole("button", { name: "Verbindung trennen" }).click();
    const ask = page.getByRole("alertdialog");
    await expect(ask).toContainText("Lautsprecher bleiben in der Liste");
    expect(calls).toEqual([]);
    await ask.getByRole("button", { name: "Verbindung trennen" }).click();
    await expect(page.getByText("Verbindung getrennt")).toBeVisible();
    expect(calls).toEqual(["DELETE"]);
  });

  test("a connection that could not be read does not look like none", async ({ page }) => {
    let status = 403;
    await openSettings(page, () => (status === 200 ? { json: { url: "http://music.local:8095" } } : { status, json: {} }));
    const retry = page.getByRole("button", { name: "Erneut versuchen" });
    await expect(retry).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel("Adresse des Servers")).toHaveCount(0);
    status = 200;
    await retry.click();
    await expect(page.getByLabel("Adresse des Servers")).toHaveValue("http://music.local:8095");
  });
});
