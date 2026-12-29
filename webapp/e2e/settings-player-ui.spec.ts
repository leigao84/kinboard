import { expect, test } from "@playwright/test";
import { establishSession } from "./session";

const code = process.env.FAMILY_CODE;
/** The saved Home Assistant connection, as the settings route answers it. */
const CONNECTION = /\/api\/settings\?.*key=home_assistant(&|$)/;
test.skip(!code, "Needs a family session");
test.use({ serviceWorkers: "block", locale: "de-DE", viewport: { width: 320, height: 844 } });

test("a failed add keeps the player selected for a retry, success clears it", async ({ page }) => {
  await establishSession(page, code!, "player-settings");
  const entity = {
    entity_id: "media_player.study",
    domain: "media_player",
    attributes: { friendly_name: "Lautsprecher im Arbeitszimmer unter dem Dach" },
  };
  await page.route(CONNECTION, route =>
    route.fulfill({ json: { value: { url: "https://example.invalid", access_token: "__secret__" } } }));
  await page.route("**/api/homeassistant/states?*", route =>
    route.fulfill({ json: { entities: [entity] } }));
  await page.route("**/api/media-players/music-assistant", route => route.fulfill({ json: { url: "" } }));
  await page.route("**/api/media-players?*", route => route.fulfill({ json: { players: [] } }));
  const submitted: string[] = [];
  await page.route("**/api/media-players", route => {
    const player = route.request().postDataJSON();
    submitted.push(player.config.entity_id);
    return submitted.length === 1
      ? route.fulfill({ status: 503, json: {} })
      : route.fulfill({ json: { player } });
  });
  await page.goto("/settings/media-players");
  const picker = page.locator("main select");
  await picker.selectOption(entity.entity_id);
  const add = page.locator("main").getByRole("button", { name: "Gerät hinzufügen" });
  await add.click();
  await expect.poll(() => submitted.length).toBe(1);
  await expect(add).toBeEnabled();
  await expect(picker).toHaveValue(entity.entity_id);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await add.click();
  await expect(picker).toHaveValue("");
  await expect(add).toBeDisabled();
  expect(submitted).toEqual([entity.entity_id, entity.entity_id]);
});

test("a Home Assistant connection that cannot be read is said, and does not hide the players", async ({ page }) => {
  await establishSession(page, code!, "player-settings-unread");
  let broken = true;
  await page.route(CONNECTION, (route) =>
    broken ? route.fulfill({ status: 500, json: {} }) : route.fulfill({ json: { value: { url: "", access_token: "" } } }));
  await page.route("**/api/media-players/music-assistant", (route) => route.fulfill({ json: { url: "" } }));
  await page.route("**/api/media-players?*", (route) =>
    route.fulfill({ json: { players: [{ id: "p1", driver: "home_assistant", nickname: "Küche", position: 0, config: { entity_id: "media_player.kitchen" } }] } }));
  await page.goto("/settings/media-players");
  const main = page.locator("main");
  await expect(main.getByText("Küche")).toBeVisible();
  const retry = main.getByRole("button", { name: "Erneut versuchen" });
  await expect(retry).toBeVisible({ timeout: 20_000 });
  await expect(main.locator("select")).toHaveCount(0);
  broken = false;
  await retry.click();
  await expect(main.locator("select")).toBeVisible();
});
