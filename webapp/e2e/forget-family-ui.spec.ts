import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { establishSession } from "./session";
import { createOwnFamily, deleteOwnFamilies, type OwnFamily } from "./helpers/own-family";
import { dbContainer } from "./whole-database";

/**
 * A device that leaves its family, or was removed from it, keeps nothing of
 * it: the shopping list for the shop without reception stayed in IndexedDB,
 * readable on a tablet that had been given away (lib/forget-family.ts). How
 * the device looks stays, and no change waiting to be sent reaches another
 * family.
 */
test.skip(!process.env.FAMILY_CODE, "needs a running stack");
test.use({ locale: "de-DE", serviceWorkers: "block" });

let family: OwnFamily;
let prefix: string;
const sql = (query: string) =>
  execFileSync("docker", ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-c", query], { encoding: "utf8" }).trim();

test.beforeEach(({}, info) => {
  prefix = `e2e-forget-family-${info.project.name}-`;
  family = createOwnFamily(prefix);
  sql(`INSERT INTO shopping_items (family_id, name) VALUES ('${family.id}', 'Geheimes Geschenk')`);
});
test.afterEach(() => deleteOwnFamilies(prefix));

const goTo = (page: Page, path: string) =>
  expect(async () => {
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(new RegExp(`${path}$`));
  }).toPass({ timeout: 90_000 });

/** Every offline store's rows as text, and the names of the keys in both storages. */
const kept = (page: Page) =>
  page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("FamilyCalendarOffline");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const rows: Record<string, string> = {};
    for (const store of Array.from(db.objectStoreNames)) {
      rows[store] = JSON.stringify(
        await new Promise((resolve, reject) => {
          const all = db.transaction(store).objectStore(store).getAll();
          all.onsuccess = () => resolve(all.result);
          all.onerror = () => reject(all.error);
        }),
      );
    }
    db.close();
    const pictures = [];
    if (typeof caches !== "undefined") {
      for (const name of await caches.keys()) for (const r of await (await caches.open(name)).keys()) pictures.push(new URL(r.url).pathname);
    }
    return { rows, keys: [...Object.keys(localStorage), ...Object.keys(sessionStorage)], pictures };
  });

/** A device that has been used: the list opened in the shop, choices made, a change waiting for each of two families. */
async function used(page: Page) {
  await establishSession(page, family.joinCode, `forget-family-${test.info().project.name}-${test.info().title.length}`);
  await goTo(page, "/einkaufen");
  await expect(page.getByText("Geheimes Geschenk")).toBeVisible({ timeout: 90_000 });
  await expect.poll(async () => JSON.stringify((await kept(page)).rows), { timeout: 20_000 }).toContain("Geheimes Geschenk");
  await page.evaluate(async (id) => {
    localStorage.setItem("theme", "light");
    localStorage.setItem("tiedenwerk_motion", "reduced");
    localStorage.setItem(`tiedenwerk:todos:person:${id}`, "somebody");
    localStorage.setItem("tiedenwerk.cooking.a-recipe", "{}");
    sessionStorage.setItem("tiedenwerk_setup_feed", "{}");
    if (typeof caches !== "undefined") {
      const cache = await caches.open("tiedenwerk-e2e");
      await cache.put("/storage/v1/object/public/avatars/face.webp", new Response("x"));
      await cache.put("/icons/icon-192.png", new Response("x"));
    }
    const db = await new Promise<IDBDatabase>((resolve) => {
      const open = indexedDB.open("FamilyCalendarOffline");
      open.onsuccess = () => resolve(open.result);
    });
    const tx = db.transaction("offlineQueue", "readwrite");
    // Marked as failed, so that nothing tries to send them meanwhile.
    for (const familyId of [id, "another-family"]) {
      tx.objectStore("offlineQueue").put({ id: `waiting-${familyId}`, familyId, table: "shopping_items", type: "update", status: "failed", timestamp: 1, data: { serverId: "x", payload: {} } });
    }
    await new Promise((resolve) => (tx.oncomplete = resolve));
    db.close();
  }, family.id);
}

function expectForgotten(after: Awaited<ReturnType<typeof kept>>) {
  expect(JSON.stringify(after.rows)).not.toContain("Geheimes Geschenk");
  expect(after.keys.filter((key) => /todos:person|cooking|setup_feed/.test(key))).toEqual([]);
  expect(after.keys).toEqual(expect.arrayContaining(["theme", "tiedenwerk_motion"]));
  expect(after.pictures.filter((path) => path.startsWith("/storage/"))).toEqual([]);
}

test("leaving the family takes its data off the device and keeps the device's own settings", async ({ page }) => {
  test.setTimeout(200_000);
  await used(page);
  await goTo(page, "/settings#data");
  await page.getByRole("button", { name: "Familie verlassen" }).click({ timeout: 60_000 });
  await page.getByRole("alertdialog").getByRole("button").last().click();
  await expect(page).toHaveURL(/\/join/, { timeout: 30_000 });
  const after = await kept(page);
  expectForgotten(after);
  expect(after.rows.offlineQueue).toBe("[]");
  if (after.pictures.length > 0) expect(after.pictures).toContain("/icons/icon-192.png");
});

test("a device removed elsewhere forgets it too, and keeps only its own waiting changes until it joins", async ({ page }) => {
  test.setTimeout(200_000);
  await used(page);
  sql(`DELETE FROM devices WHERE family_id = '${family.id}'`);
  await page.goto("/shopping", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: /entfernt|abgemeldet/ })).toBeVisible({ timeout: 90_000 });
  await expect.poll(async () => JSON.stringify((await kept(page)).rows)).not.toContain("Geheimes Geschenk");
  const after = await kept(page);
  expectForgotten(after);
  expect(after.rows.offlineQueue).toContain(`waiting-${family.id}`);
  expect(after.rows.offlineQueue).not.toContain("waiting-another-family");
});
