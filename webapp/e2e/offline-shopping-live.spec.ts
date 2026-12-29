import { test, expect, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";
import { flakyLink, type FlakyLink } from "./helpers/flaky-link";

/**
 * The shopping app in a shop, in a real browser over a line that breaks: the
 * reception drops with the list open, the server is out of reach while the
 * phone says it is online, an answer gets lost, the app is closed and opened
 * again. What was ticked and added has to be on the screen all the way
 * through and in the database once, without anybody pressing "Sync now".
 *
 * The line is a TCP relay (helpers/flaky-link.ts), so the service worker is
 * in the picture as it is on a phone. Only psql and the app, in a family of
 * its own, `claude-offline-shopping`, removed afterwards.
 */

test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE: a running stack");
// One family for the file: one test at a time.
test.describe.configure({ mode: "default" });

const FAMILY = "c1a0de00-0903-4000-8000-00000000f001";
const JOIN_CODE = "CLAUDEOFFL";
const DEVICE = "claude-offline-shopping";

function psql(sql: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-v", "ON_ERROR_STOP=1"],
    { input: sql, encoding: "utf8" },
  ).trim();
}

function purge() {
  psql(`SELECT set_config('kinboard.hard_delete', 'on', false);
    DELETE FROM devices WHERE family_id = '${FAMILY}';
    DELETE FROM shopping_items WHERE family_id = '${FAMILY}';
    DELETE FROM settings WHERE family_id = '${FAMILY}';
    DELETE FROM families WHERE id = '${FAMILY}';`);
}

/** The list as the database has it: `name|ticked`, one entry per row. */
const rows = () =>
  psql(`SELECT name || '|' || coalesce(checked, false) FROM shopping_items WHERE family_id = '${FAMILY}'`)
    .split("\n")
    .filter(Boolean)
    .sort();

/** The open rows of one item with amount and note: `2 L fettarm`. */
const amounts = (name: string) =>
  psql(`SELECT concat_ws(' ', quantity::float, unit, notes) FROM shopping_items WHERE family_id = '${FAMILY}' AND name = '${name}' AND checked IS NOT TRUE`)
    .split("\n")
    .sort();

let link: FlakyLink;
let context: BrowserContext;

test.beforeAll(() => {
  purge();
  psql(`INSERT INTO families (id, name, join_code, setup_completed) VALUES ('${FAMILY}', 'claude-offline-shopping', '${JOIN_CODE}', true);
    INSERT INTO settings (family_id, key, value) VALUES ('${FAMILY}', 'locale', '"de"'),
      ('${FAMILY}', 'widget_visibility', '{"shopping": true}');`);
});
test.afterAll(() => {
  purge();
  expect(psql(`SELECT count(*) FROM families WHERE id = '${FAMILY}'`)).toBe("0");
});

test.beforeEach(async ({ baseURL }) => {
  test.setTimeout(240_000);
  psql(`DELETE FROM shopping_items WHERE family_id = '${FAMILY}';
    INSERT INTO shopping_items (family_id, name, category, checked, created_at) VALUES
      ('${FAMILY}', 'Milch', 'milchprodukte', false, now() - interval '3 min'),
      ('${FAMILY}', 'Gouda', 'milchprodukte', false, now() - interval '2 min'),
      ('${FAMILY}', 'Äpfel', 'obst_gemuese', false, now() - interval '1 min');`);
  link = await flakyLink(baseURL!);
});
test.afterEach(async () => {
  await context?.close();
  await link?.close();
});

/**
 * `realRadio`: the browser's own offline switch, events included (Chromium).
 * Otherwise the page is told what the phone would say: headless WebKit on
 * Linux answers navigator.onLine = false whatever the network does, and the
 * switch also cuts the channel `next dev` needs to load a page.
 */
async function phone(browser: Browser, { serviceWorkers = "allow" as "allow" | "block", realRadio = false } = {}): Promise<Page> {
  context = await browser.newContext({
    baseURL: link.url,
    viewport: { width: 390, height: 844 },
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
    serviceWorkers,
  });
  if (!realRadio) {
    await context.addInitScript(() =>
      Object.defineProperty(Navigator.prototype, "onLine", {
        get: () => localStorage.getItem("e2e-offline") === null,
        configurable: true,
      }),
    );
  }
  return context.newPage();
}

async function reception(page: Page, on: boolean) {
  link.set(on ? "pass" : "cut");
  await page.evaluate((online) => {
    if (online) localStorage.removeItem("e2e-offline");
    else localStorage.setItem("e2e-offline", "1");
    window.dispatchEvent(new Event(online ? "online" : "offline"));
  }, on);
}

async function open(page: Page) {
  // The app replaces its own address shortly after a load, and WebKit then
  // calls the test's navigation interrupted: ask once more.
  await expect(async () => void (await page.goto("/einkaufen", { waitUntil: "commit" }))).toPass({ timeout: 60_000 });
}
const row = (page: Page, name: string, checked: boolean) => page.getByRole("checkbox", { name: new RegExp(`^${name}`), checked });
/** Still to buy. */
const todo = (page: Page, name: string) => row(page, name, false);
/** Just ticked: struck through, still in its place. */
const struck = (page: Page, name: string) => row(page, name, true);
const banner = (page: Page) => page.getByTestId("einkaufen-header");
const OFFLINE = "Ohne Netz";
const UNREACHABLE = "Server nicht erreichbar";

/** Runs `check` on the sheet behind the counter, where ticked items go. */
async function onTicked(page: Page, check: (sheet: Locator) => Promise<void>) {
  await page.getByTestId("einkaufen-ticked").click({ timeout: 60_000 });
  const sheet = page.getByTestId("einkaufen-done");
  await check(sheet);
  await sheet.getByRole("button", { name: "Schließen" }).last().click();
  await expect(sheet).toHaveCount(0);
}
const expectDone = (page: Page, name: string) =>
  onTicked(page, (sheet) => expect(sheet.getByTestId("einkaufen-item").filter({ hasText: name })).toHaveCount(1));

async function edit(page: Page, on: boolean) {
  if (!on) return page.getByRole("button", { name: "Zurück", exact: true }).click();
  await page.getByTestId("einkaufen-more").click();
  await page.getByRole("menuitem", { name: "Liste bearbeiten" }).click();
}
const cross = (page: Page, name: string) => page.getByRole("button", { name: `${name} entfernen` });

/** The add field, opened if it is not. */
async function addField(page: Page) {
  const button = page.getByTestId("einkaufen-add");
  if (await button.isVisible()) await button.click();
  return page.getByRole("combobox");
}

async function add(page: Page, name: string) {
  const field = await addField(page);
  await field.fill(name);
  await page.getByRole("button", { name: "Artikel hinzufügen" }).click();
  await expect(todo(page, name)).toBeVisible({ timeout: 10_000 });
  // Cleared once the change is sent or given up on, 5 s at most.
  await expect(field).toHaveValue("", { timeout: 15_000 });
  await field.press("Escape");
}

/** Signed in, the list on screen, and the app kept by the service worker as on a phone that used it before. */
async function openList(page: Page, { worker = true } = {}) {
  await establishSession(page, JOIN_CODE, DEVICE);
  await open(page);
  await expect(todo(page, "Milch")).toBeVisible({ timeout: 120_000 });
  if (worker) await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 60_000 });
  await open(page);
  await expect(todo(page, "Milch")).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(4_000); // the scripts it asked for are in the cache (and a dev server has stopped compiling)
}

test("the browser goes offline with the list open: a tick shows, a new item clears the field, both go out with the network", async ({ browser, browserName }) => {
  test.skip(browserName === "webkit", "headless WebKit has no offline switch that fires the events; the next test covers it");
  const page = await phone(browser, { realRadio: true });
  await openList(page, { worker: false });
  await context.setOffline(true);
  await expect(banner(page)).toContainText(OFFLINE);
  await todo(page, "Milch").click();
  await expect(struck(page, "Milch")).toBeVisible({ timeout: 2_000 });
  await add(page, "Brot");
  expect(rows()).toEqual(["Gouda|false", "Milch|false", "Äpfel|false"]);
  await context.setOffline(false);
  await expect.poll(rows, { timeout: 60_000 }).toEqual(["Brot|false", "Gouda|false", "Milch|true", "Äpfel|false"]);
  await expectDone(page, "Milch");
});

test("reception drops with the list open: ticks and new items stay, survive a reload, and go out when the app is opened again", async ({ browser }) => {
  let page = await phone(browser);
  await openList(page);
  await reception(page, false);
  await expect(banner(page)).toContainText(OFFLINE);

  await todo(page, "Milch").click();
  await expect(struck(page, "Milch")).toBeVisible({ timeout: 5_000 });
  await add(page, "Brot");
  // A tick on an item the server has never seen.
  await todo(page, "Brot").click();
  await expectDone(page, "Brot");
  expect(rows()).toEqual(["Gouda|false", "Milch|false", "Äpfel|false"]);

  await page.reload({ waitUntil: "commit" });
  await expectDone(page, "Milch");
  await expectDone(page, "Brot");

  // Closed in the shop, opened again at home: nobody touches the banner.
  await page.evaluate(() => localStorage.removeItem("e2e-offline"));
  await page.close();
  link.set("pass");
  page = await context.newPage();
  await open(page);
  await expect.poll(rows, { timeout: 60_000 }).toEqual(["Brot|true", "Gouda|false", "Milch|true", "Äpfel|false"]);
  await expectDone(page, "Milch");
  await expectDone(page, "Brot");
  await expect(banner(page)).not.toContainText(/warte|übertragen/);
});

test("the phone is online but the server does not answer: changes are kept, and sent once it does", async ({ browser }) => {
  const page = await phone(browser);
  await openList(page);
  link.set("hang");

  await todo(page, "Milch").click();
  await expect(struck(page, "Milch")).toBeVisible({ timeout: 2_000 });
  await expect(banner(page)).toContainText(UNREACHABLE, { timeout: 20_000 });
  await expectDone(page, "Milch");
  await add(page, "Brot");
  await edit(page, true);
  await cross(page, "Gouda").click();
  await edit(page, false);
  await expect(todo(page, "Gouda")).toHaveCount(0);
  expect(rows()).toEqual(["Gouda|false", "Milch|false", "Äpfel|false"]);

  link.set("pass");
  await expect.poll(rows, { timeout: 60_000 }).toEqual(["Brot|false", "Milch|true", "Äpfel|false"]);
  await expect(banner(page)).not.toContainText(UNREACHABLE);
  await expectDone(page, "Milch");
});

test("the app opens with its list while the server does not answer", async ({ browser }) => {
  let page = await phone(browser);
  await openList(page);
  await page.close();
  link.set("hang");
  page = await context.newPage();
  await open(page);
  // 5 s for the page, 3 s for the check of the family. It used to be a blank
  // screen, then a skeleton, for as long as the browser cared to wait.
  await expect(todo(page, "Milch")).toBeVisible({ timeout: 20_000 });
  await todo(page, "Milch").click();
  await expect(struck(page, "Milch")).toBeVisible({ timeout: 2_000 });
  link.set("pass");
  await expect.poll(rows, { timeout: 60_000 }).toEqual(["Gouda|false", "Milch|true", "Äpfel|false"]);
});

test("an item whose answer was lost is on the list once", async ({ browser }) => {
  const page = await phone(browser);
  await openList(page);
  link.set("swallow");
  await add(page, "Butter");
  await expect.poll(rows, { timeout: 15_000 }).toContain("Butter|false"); // it did arrive
  await todo(page, "Butter").click();
  await expectDone(page, "Butter");

  link.set("pass");
  await expect.poll(rows, { timeout: 60_000 }).toEqual(["Butter|true", "Gouda|false", "Milch|false", "Äpfel|false"]);
  await expectDone(page, "Butter");
});

test("a delete can be undone, in reach of the server and out of it", async ({ browser }) => {
  const page = await phone(browser, { serviceWorkers: "block" });
  await openList(page, { worker: false });
  const undo = page.getByRole("button", { name: "Rückgängig" });

  await edit(page, true);
  await cross(page, "Milch").click();
  await expect.poll(rows).toEqual(["Gouda|false", "Äpfel|false"]);
  await undo.click();
  await expect.poll(rows).toEqual(["Gouda|false", "Milch|false", "Äpfel|false"]);
  await expect(cross(page, "Milch")).toBeEnabled();
  await expect(undo).toHaveCount(0);

  link.set("hang");
  await cross(page, "Gouda").click();
  await expect(cross(page, "Gouda")).toHaveCount(0, { timeout: 10_000 });
  await undo.click({ timeout: 15_000 });
  await expect(cross(page, "Gouda")).toBeEnabled({ timeout: 10_000 });
  link.set("pass");
  await expect(banner(page).getByTestId("einkaufen-connection")).toHaveText("", { timeout: 60_000 });
  await expect.poll(rows, { timeout: 30_000 }).toEqual(["Gouda|false", "Milch|false", "Äpfel|false"]);
  await edit(page, false);
  await expect(todo(page, "Gouda")).toHaveCount(1);
});

test("a change the server keeps refusing stays visible, is named, and can be discarded", async ({ browser }) => {
  const page = await phone(browser, { serviceWorkers: "block" });
  await openList(page, { worker: false });
  let refused = 0;
  await page.route("**/rest/v1/shopping_items?*", (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    refused++;
    return route.fulfill({ status: 400, json: { message: "refused", code: "22000", details: null, hint: null } });
  });

  await reception(page, false);
  await expect(banner(page)).toContainText(OFFLINE);
  await todo(page, "Milch").click();
  await expect(struck(page, "Milch")).toBeVisible({ timeout: 5_000 });
  await reception(page, true);

  await expect(banner(page)).toContainText("Milch", { timeout: 40_000 });
  expect(refused).toBe(3);
  // The list was fetched again meanwhile; the change is still shown.
  await expectDone(page, "Milch");
  // Asked to sync, it tries once more, and does not call the list up to date.
  await page.getByTestId("einkaufen-more").click();
  await page.getByRole("menuitem", { name: "Jetzt abgleichen" }).click();
  await expect.poll(() => refused).toBe(4);
  await expect(banner(page).getByRole("button", { name: "Verwerfen" })).toBeVisible();
  const said = await page.getByText("Die Liste ist aktuell.").waitFor({ timeout: 6_000 }).then(() => true, () => false);
  expect(said).toBe(false);
  await banner(page).getByRole("button", { name: "Verwerfen" }).click();
  await expect(todo(page, "Milch")).toBeVisible();
  await expect(banner(page)).not.toContainText("Verwerfen");
  expect(rows()).toContain("Milch|false");
});

test("a tick the server refuses while online is undone and said", async ({ browser }) => {
  const page = await phone(browser, { serviceWorkers: "block" });
  await openList(page, { worker: false });
  let refused = 0;
  await page.route("**/rest/v1/shopping_items?*", (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    refused++;
    return route.fulfill({ status: 400, json: { message: "refused", code: "22000", details: null, hint: null } });
  });
  await todo(page, "Milch").click();
  await expect(page.locator("[data-sonner-toast]")).toBeVisible({ timeout: 10_000 });
  await expect(todo(page, "Milch")).toBeVisible();
  expect(refused).toBe(1);
});

test("a newer change that arrives is not undone by an older one that had failed", async ({ browser }) => {
  const page = await phone(browser, { serviceWorkers: "block" });
  await openList(page, { worker: false });
  let refused = 0;
  await page.route("**/rest/v1/shopping_items?*", (route) => {
    if (route.request().method() !== "PATCH" || route.request().postDataJSON().checked !== true) return route.fallback();
    refused++;
    return route.fulfill({ status: 400, json: { message: "refused", code: "22000", details: null, hint: null } });
  });
  await reception(page, false);
  await expect(banner(page)).toContainText(OFFLINE);
  await todo(page, "Milch").click();
  await expect(struck(page, "Milch")).toBeVisible({ timeout: 5_000 });
  await reception(page, true);
  await expect(banner(page)).toContainText("Milch", { timeout: 40_000 });
  expect(refused).toBe(3);

  // Marks the row, so the arrival of the untick can be seen in the database.
  psql(`UPDATE shopping_items SET checked = true WHERE family_id = '${FAMILY}' AND name = 'Milch'`);
  await onTicked(page, (sheet) => sheet.getByRole("checkbox", { name: "Milch" }).click());
  await expect.poll(rows, { timeout: 30_000 }).toContain("Milch|false");
  await expect(banner(page)).not.toContainText("Verwerfen", { timeout: 10_000 });
  await expect(todo(page, "Milch")).toBeVisible();
  await page.waitForTimeout(2_000); // the list has been fetched again
  await expect(todo(page, "Milch")).toBeVisible();
  expect(refused).toBe(3);
});

test("Home shows the changes that are still waiting, and a tick there waits with them", async ({ browser }) => {
  const page = await phone(browser, { serviceWorkers: "block" });
  await openList(page, { worker: false });
  let held = 0;
  // Only changes get no answer, so that Home itself can be opened.
  await page.route("**/rest/v1/shopping_items*", (route) => {
    if (route.request().method() === "GET") return route.fallback();
    held++;
    return route.abort();
  });
  await todo(page, "Milch").click();
  await expect(struck(page, "Milch")).toBeVisible({ timeout: 5_000 });
  await add(page, "Brot");

  await expect(async () => void (await page.goto("/", { waitUntil: "commit" }))).toPass({ timeout: 60_000 });
  const onHome = (name: string) => page.locator("main").getByRole("checkbox", { name });
  await expect(onHome("Gouda")).toBeVisible({ timeout: 120_000 });
  await expect(onHome("Brot")).toBeVisible();
  await expect(onHome("Milch")).toHaveCount(0);
  await page.locator("main").getByText("Brot", { exact: true }).click(); // the box itself is visually hidden
  await expect(onHome("Brot")).toHaveCount(0);
  expect(held).toBeGreaterThan(1);
  expect(rows()).toEqual(["Gouda|false", "Milch|false", "Äpfel|false"]);

  await page.unroute("**/rest/v1/shopping_items*");
  await expect.poll(rows, { timeout: 90_000 }).toEqual(["Brot|true", "Gouda|false", "Milch|true", "Äpfel|false"]);
  await expect(onHome("Brot")).toHaveCount(0);
  await expect(onHome("Gouda")).toBeVisible();
});

const typeItem = async (page: Page, text: string) => {
  const field = await addField(page);
  await field.fill(text);
  await page.getByRole("button", { name: "Artikel hinzufügen" }).click();
  await expect(field).toHaveValue("", { timeout: 15_000 });
};

test("typing an item that is on the list adds its amount to the one there, and that can be undone", async ({ browser }) => {
  const page = await phone(browser, { serviceWorkers: "block" });
  await openList(page, { worker: false });
  const toast = page.locator("[data-sonner-toast]");

  await typeItem(page, "2 L Milch");
  await expect(toast.filter({ hasText: "Milch steht schon auf der Liste, jetzt 2 L" })).toBeVisible();
  expect(amounts("Milch")).toEqual(["2 L"]);
  await typeItem(page, "1 L Milch");
  await expect(toast.filter({ hasText: "jetzt 3 L" })).toBeVisible();
  expect(amounts("Milch")).toEqual(["3 L"]);
  await expect(todo(page, "Milch")).toContainText("3 L");
  await toast.filter({ hasText: "jetzt 3 L" }).getByRole("button", { name: "Rückgängig" }).click();
  await expect.poll(() => amounts("Milch")).toEqual(["2 L"]);
  await expect(todo(page, "Milch")).toContainText("2 L");

  await typeItem(page, "Milch");
  await expect(toast.filter({ hasText: /Milch steht schon auf der Liste$/ })).toBeVisible();
  expect(amounts("Milch")).toEqual(["2 L"]);

  // Another note is another thing to buy.
  await typeItem(page, "1 L Milch (bio)");
  expect(amounts("Milch")).toEqual(["1 L bio", "2 L"]);
});

test("an amount typed onto an item that somebody else has just changed, bought or deleted is not lost", async ({ browser }) => {
  const page = await phone(browser, { serviceWorkers: "block" });
  await openList(page, { worker: false });
  // This phone has not heard of the change yet: it keeps getting the old list.
  let old: { body: string; contentType: string } | null = null;
  let served = 0;
  await page.route("**/rest/v1/shopping_items?*", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    if (!old) {
      const response = await route.fetch();
      old = { body: await response.text(), contentType: "application/json" };
    }
    served++;
    return route.fulfill(old);
  });
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  psql(`UPDATE shopping_items SET created_at = created_at WHERE family_id = '${FAMILY}'`);
  await expect.poll(() => served, { timeout: 15_000 }).toBeGreaterThan(0);

  psql(`UPDATE shopping_items SET quantity = 3, unit = 'Stück' WHERE family_id = '${FAMILY}' AND name = 'Milch';
    UPDATE shopping_items SET checked = true WHERE family_id = '${FAMILY}' AND name = 'Gouda';
    DELETE FROM shopping_items WHERE family_id = '${FAMILY}' AND name = 'Äpfel';`);
  await typeItem(page, "2 Milch");
  await typeItem(page, "Gouda");
  await typeItem(page, "4 Äpfel");
  expect(amounts("Milch")).toEqual(["2 Stück", "3 Stück"]);
  expect(rows().filter((r) => r.startsWith("Gouda"))).toEqual(["Gouda|false", "Gouda|true"]);
  expect(amounts("Äpfel")).toEqual(["4 Stück"]);
});

test("without the server an item typed again waits as one of its own", async ({ browser }) => {
  const page = await phone(browser, { serviceWorkers: "block" });
  await openList(page, { worker: false });
  await reception(page, false);
  await expect(banner(page)).toContainText(OFFLINE);
  await typeItem(page, "2 Milch");
  await expect(todo(page, "Milch")).toHaveCount(2);
  psql(`UPDATE shopping_items SET quantity = 3, unit = 'Stück' WHERE family_id = '${FAMILY}' AND name = 'Milch'`);
  await reception(page, true);
  await expect.poll(() => amounts("Milch"), { timeout: 60_000 }).toEqual(["2 Stück", "3 Stück"]);
});

test("ticks in quick succession stay while an older read of the list is still on its way", async ({ browser }) => {
  const page = await phone(browser, { serviceWorkers: "block" });
  await openList(page, { worker: false });
  let slow = 0;
  await page.route("**/rest/v1/shopping_items?*", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch(); // read now, delivered late
    const body = await response.text();
    slow++;
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    await route.fulfill({ body, contentType: "application/json" }).catch(() => {}); // given up on
  });
  await todo(page, "Milch").click();
  await expect.poll(rows).toContain("Milch|true");
  await expect.poll(() => slow).toBeGreaterThan(0);
  await todo(page, "Gouda").click();
  await expect.poll(rows).toContain("Gouda|true");
  for (let i = 0; i < 60; i++) {
    expect(await todo(page, "Milch").count(), `Milch after ${i * 100} ms`).toBe(0);
    expect(await todo(page, "Gouda").count(), `Gouda after ${i * 100} ms`).toBe(0);
    await page.waitForTimeout(100);
  }
});

/** Three items in the queue, then a slow line on which every one sent is counted. */
async function fillQueue(page: Page) {
  const sent: string[] = [];
  let hold = true;
  await context.route("**/rest/v1/shopping_items?*", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    if (hold) return route.abort();
    const body = route.request().postDataJSON();
    sent.push((Array.isArray(body) ? body[0] : body).name);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    return route.continue();
  });
  for (const name of ["Brot", "Butter", "Honig"]) await add(page, name);
  return { sent, letGo: () => void (hold = false) };
}
const cameBack = (page: Page) => page.evaluate(() => void document.dispatchEvent(new Event("visibilitychange")));

test("two open tabs send the waiting changes once", async ({ browser }) => {
  const page = await phone(browser, { serviceWorkers: "block" });
  await openList(page, { worker: false });
  const { sent, letGo } = await fillQueue(page);
  const other = await context.newPage();
  await open(other);
  await expect(todo(other, "Honig")).toBeVisible({ timeout: 60_000 });
  letGo();
  await Promise.all([cameBack(page), cameBack(other)]);
  await expect.poll(rows, { timeout: 60_000 }).toEqual(["Brot|false", "Butter|false", "Gouda|false", "Honig|false", "Milch|false", "Äpfel|false"]);
  await page.waitForTimeout(3_000);
  expect(sent.sort()).toEqual(["Brot", "Butter", "Honig"]);
});

test("one tab sends the waiting changes once, also where the browser has no locks", async ({ browser }) => {
  const page = await phone(browser, { serviceWorkers: "block" });
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "locks", { get: () => undefined, configurable: true }));
  await openList(page, { worker: false });
  const { sent, letGo } = await fillQueue(page);
  letGo();
  // Coming back to the front asks for the queue to be sent, each time.
  for (let i = 0; i < 12; i++) {
    await cameBack(page);
    await page.waitForTimeout(300);
  }
  await expect.poll(rows, { timeout: 60_000 }).toEqual(["Brot|false", "Butter|false", "Gouda|false", "Honig|false", "Milch|false", "Äpfel|false"]);
  await page.waitForTimeout(3_000);
  expect(sent.sort()).toEqual(["Brot", "Butter", "Honig"]);
});

test("the screen is kept on again after another app was in front", async ({ browser }) => {
  const page = await phone(browser, { serviceWorkers: "block" });
  await page.addInitScript(() => {
    const locks: { released: boolean; release: () => Promise<void> }[] = [];
    Object.assign(window, { e2eLocks: locks });
    Object.defineProperty(navigator, "wakeLock", {
      configurable: true,
      value: {
        request: async () => {
          const lock = { released: false, release: async () => void (lock.released = true) };
          locks.push(lock);
          return lock;
        },
      },
    });
  });
  await openList(page, { worker: false });
  const held = () =>
    page.evaluate(() => (window as unknown as { e2eLocks: { released: boolean }[] }).e2eLocks.filter((l) => !l.released).length);
  await expect.poll(held).toBeGreaterThan(0);
  // What a browser does when the page is hidden.
  await page.evaluate(() => (window as unknown as { e2eLocks: { released: boolean }[] }).e2eLocks.forEach((l) => (l.released = true)));
  expect(await held()).toBe(0);
  await cameBack(page);
  await expect.poll(held).toBeGreaterThan(0);
});
