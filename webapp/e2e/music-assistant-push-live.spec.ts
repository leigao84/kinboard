import { networkInterfaces } from "node:os";
import { expect, test } from "@playwright/test";
import { createOwnFamily, deleteOwnFamilies, type OwnFamily } from "./helpers/own-family";
import { MusicStandIn } from "./helpers/music-stand-in";
import { establishSession } from "./session";
import { SKIP_WITHOUT_DATABASE } from "./whole-database";

/**
 * From Music Assistant to an open page, through the running server: a change
 * there is on the Media page about a second later, without the page asking.
 */
test.skip(SKIP_WITHOUT_DATABASE, "Needs a running stack and its database");
test.use({ serviceWorkers: "block", locale: "de-DE" });

let family: OwnFamily;
let prefix: string;
const music = new MusicStandIn();

test.beforeAll(async ({}, info) => {
  prefix = `e2e-music-push-${info.project.name}-`;
  family = createOwnFamily(prefix);
  await music.start("0.0.0.0");
  music.add("kitchen", { name: "Lautsprecher" });
});
test.afterAll(async () => {
  await music.stop();
  deleteOwnFamilies(prefix);
});

test("a change at the server shows on an open page that does not ask for it", async ({ page }) => {
  test.setTimeout(120_000);
  await establishSession(page, family.joinCode, prefix + "screen");
  // The app may run in a container: this machine under each of its addresses.
  const hosts = Object.values(networkInterfaces()).flat().filter((a) => a?.family === "IPv4").map((a) => a!.address);
  let connected = false;
  for (const host of hosts) {
    const answer = await page.request.post("/api/media-players/music-assistant", {
      data: { url: `http://${host}:${music.port}`, token: "good", save: true },
    });
    if ((connected = answer.ok())) break;
  }
  expect(connected, "the server reaches the stand-in").toBe(true);
  const added = await page.request.post("/api/media-players", {
    data: {
      family_id: family.id, driver: "music_assistant", nickname: "Lautsprecher",
      config: { player_id: "kitchen", server_id: "stand-in" },
    },
  });
  expect(added.ok()).toBe(true);

  let asked = 0;
  page.on("request", (request) => {
    if (request.url().includes("/api/media-players/states")) asked++;
  });
  await page.goto("/media", { waitUntil: "domcontentloaded" }).catch(() => page.goto("/media", { waitUntil: "domcontentloaded" }));
  await expect(page.getByText("Morgenlicht")).toBeVisible({ timeout: 60_000 });
  // While changes do not arrive by themselves the page asks every three seconds.
  await expect
    .poll(async () => { const was = asked; await page.waitForTimeout(4_500); return asked - was; }, { timeout: 60_000 })
    .toBe(0);

  const before = asked;
  music.play("kitchen", "Regen", 0);
  music.emit("player_updated", "kitchen");
  await expect(page.getByText("Regen")).toBeVisible({ timeout: 1_500 });
  music.set("kitchen", { volume_level: 65 });
  music.emit("player_updated", "kitchen");
  await expect(page.getByRole("slider", { name: "Lautstärke" })).toHaveAttribute("aria-valuetext", /^65\s%$/, { timeout: 1_500 });
  expect(asked).toBe(before);
});
