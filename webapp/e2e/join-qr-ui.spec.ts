import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createOwnFamily, deleteOwnFamilies, type OwnFamily } from "./helpers/own-family";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";

/**
 * The QR code for the next device: Settings shows it, and the link in it
 * opens the join page with the family code filled in. Joining takes a tap,
 * and the code is in no request's address and not left in the address bar.
 */
test.skip(!process.env.FAMILY_CODE, "needs a running stack");
test.describe.configure({ mode: "serial" });
test.use({ serviceWorkers: "block", locale: "en-US" });
test.setTimeout(150_000);

let family: OwnFamily;
let prefix = "";
let code = "";
test.beforeAll(({}, testInfo) => {
  prefix = `e2e-join-qr-${testInfo.project.name}-`;
  family = createOwnFamily(prefix);
  // Six characters, as the app makes them; the helper's own codes are longer.
  code = randomBytes(3).toString("hex").toUpperCase();
  execFileSync("docker", ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-c",
    `UPDATE families SET join_code = '${code}' WHERE id = '${family.id}'`]);
});
test.afterAll(() => {
  if (prefix) deleteOwnFamilies(prefix);
});

test("the link fills the code in, takes it out of the address, and waits for Join", async ({ page }) => {
  const addresses: string[] = [];
  let joins = 0;
  page.on("request", (r) => {
    addresses.push(new URL(r.url()).pathname + new URL(r.url()).search, r.headers().referer ?? "");
    if (r.url().includes("/api/session/join")) joins++;
  });
  await page.goto(`/join#code=${code}`, { waitUntil: "domcontentloaded" });
  const cells = page.locator("input[aria-label^='Character ']");
  await expect(cells).toHaveCount(6, { timeout: 60_000 });
  expect((await cells.evaluateAll((all) => all.map((el) => (el as HTMLInputElement).value))).join("")).toBe(code);
  await expect(page.getByLabel("Device name")).toBeVisible();
  await expect(page.getByRole("button", { name: "Join", exact: true })).toBeEnabled();
  // The router must not write the old address back once it has settled.
  await page.waitForTimeout(3_000);
  expect(page.url()).toMatch(/\/join$/);
  expect(addresses.filter((a) => a.includes(code))).toEqual([]);
  expect(joins).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("Settings shows it beside the family code", async ({ page, baseURL }) => {
  await establishSession(page, code, "claude-join-qr");
  await page.goto("/settings#join-code", { waitUntil: "domcontentloaded" });
  await page.getByTestId("join-qr-open").click({ timeout: 90_000 });
  const dialog = page.getByRole("dialog", { name: "Connect another device" });
  // At localhost (CI) no other device could follow the link: it says so.
  if (/\/\/(localhost|127\.)/.test(baseURL ?? "")) {
    await expect(dialog.getByTestId("join-qr-unavailable")).toBeVisible({ timeout: 30_000 });
    return;
  }
  const qr = dialog.getByRole("img", { name: "QR code for connecting another device" });
  await expect(qr).toBeVisible({ timeout: 30_000 });
  const box = (await qr.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(200);
  expect(Math.abs(box.width - box.height)).toBeLessThan(2);
});
