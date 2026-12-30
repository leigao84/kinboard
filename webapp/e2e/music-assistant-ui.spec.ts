import { expect, test, type Page } from "@playwright/test";
import { LONG, visit } from "./helpers/music-page";
import { establishSession } from "./session";

/*
  A Music Assistant player on the Media page and the connection in the settings,
  with every answer of the server stubbed. Choosing music, the queue and the
  speakers are in music-picker-ui.spec.ts, the driver in music-assistant.spec.ts.
*/
const code = process.env.FAMILY_CODE;
test.skip(!code, "Needs a family session");
test.use({ serviceWorkers: "block", locale: "de-DE", viewport: { width: 390, height: 844 } });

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

async function open(page: Page, state: object = playing) {
  let covers = 0;
  await establishSession(page, code!, "music-ui");
  await page.route("**/api/media-players?*", (route) =>
    route.fulfill({ json: { players: [row("kitchen", "Lautsprecher")] } }));
  await page.route("**/api/media-players/states**", (route) => route.fulfill({ json: { players: [state] } }));
  await page.route("**/api/media-players/*/artwork?*", (route) => {
    covers++;
    return route.fulfill({ status: 502, json: {} });
  });
  await page.route("**/api/media-players/*/command", (route) => route.fulfill({ json: { ok: true, items: [], remaining: 0, nodes: [] } }));
  await visit(page, "/media");
  await expect(page.getByText("Lautsprecher", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  return { covers: () => covers };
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

test("a group that reaches a speaker not added here says so", async ({ page }) => {
  await open(page, { ...playing, partialGroup: true, targets: [], capabilities: ["transport", "stop", "volume"] });
  await expect(page.getByText("In einer Gruppe mit einem Gerät, das hier nicht hinzugefügt ist.", { exact: false })).toBeVisible();
  await expect(page.getByText("Nicht erreichbar")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Wiedergabe starten oder pausieren" })).toBeVisible();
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
