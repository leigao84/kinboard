/**
 * Milestone A security suite — asserts integration credentials never leak
 * to the browser, nor to a caller of /rest/v1, with a family's token or without.
 *
 * Context: Milestone A moved integration credentials out of the
 * anon-readable `settings` table into a server-only `integration_secrets`
 * table (REVOKEd from anon/authenticated, absent from the realtime
 * publication). `GET /api/settings` masks every secret path with the
 * sentinel string `"__secret_stored__"` (see src/lib/integration-secrets.ts,
 * SECRET_SENTINEL). The demo seed (webapp/docker/seed-demo.sql) creates
 * family id 00000000-0000-0000-0000-000000000001 (join code DEMO01) with a
 * Home Assistant `access_token` of `demo-token-not-real` stored ONLY in
 * `integration_secrets`; the corresponding `settings.home_assistant` row
 * carries the non-secret fields (e.g. `url`) but no token.
 *
 * Primarily API-level (Playwright `request` fixture) — no browser needed
 * except for the page-traffic test, which follows smoke.spec.ts's rule of
 * never using `waitForLoadState("networkidle")` (the live-update connection
 * stays open, so the network never goes idle) in favor of a fixed
 * `waitForTimeout` after `goto()`.
 *
 * Env contract:
 *   PLAYWRIGHT_BASE_URL  — Tiedenwerk webapp origin, e.g. http://localhost:3000;
 *                          it serves /rest/v1 as well
 *   FAMILY_CODE          — join code on the target stack, e.g. DEMO01
 *
 * Usage:
 *   PLAYWRIGHT_BASE_URL=http://localhost:3000 FAMILY_CODE=DEMO01 \
 *     npx playwright test e2e/secrets.spec.ts --project=desktop
 */

import { test, expect, type APIRequestContext } from "@playwright/test";
import { joinFamilyViaApi, joinFamilyViaUI } from "./helpers";

const FAMILY_ID = "00000000-0000-0000-0000-000000000001";
const FAMILY_CODE = process.env.FAMILY_CODE ?? "";
const DEVICE_NAME = process.env.PLAYWRIGHT_DEVICE_NAME ?? "Secrets Test Device";

const SECRET_SENTINEL = "__secret_stored__";
const RAW_TOKEN = "demo-token-not-real";

test.describe("Settings API secret masking", () => {
  test("GET /api/settings masks the HA access_token", async ({ request }) => {
    const joinRes = await joinFamilyViaApi(request, "DEMO01", "Secrets API Test Device");
    test.skip(joinRes.status() === 401, "demo family not present on this stack");
    expect(joinRes.status(), "join demo family").toBe(200);

    const response = await request.get(
      `/api/settings?family_id=${FAMILY_ID}&key=home_assistant`,
    );
    expect(response.status(), "GET /api/settings?key=home_assistant").toBe(200);

    const body = await response.json();
    expect(body.value?.access_token, "value.access_token is masked").toBe(SECRET_SENTINEL);
    expect(body.value?.url, "value.url (non-secret) survives").toBeTruthy();

    const raw = JSON.stringify(body);
    expect(raw, "raw token must not appear anywhere in the response body").not.toContain(
      RAW_TOKEN,
    );
  });
});

/**
 * /rest/v1 as a browser can reach it: with the demo family's own token, which
 * every one of its screens holds, and with none, which PostgREST runs as anon.
 */
test.describe("/rest/v1 keeps the credentials in", () => {
  const HOME_ASSISTANT = `/rest/v1/settings?family_id=eq.${FAMILY_ID}&key=eq.home_assistant`;

  /** The headers of a screen signed in to the demo family. */
  async function familyHeaders(request: APIRequestContext): Promise<Record<string, string>> {
    const joined = await joinFamilyViaApi(request, "DEMO01", "Secrets REST Test Device");
    test.skip(joined.status() === 401, "demo family not present on this stack");
    expect(joined.status(), "join demo family").toBe(200);
    const { token } = await (await request.get("/api/session/token")).json();
    expect(token, "the session's token for /rest/v1").toBeTruthy();
    return { Authorization: `Bearer ${token}` };
  }

  test("the family's Home Assistant row reads without its token", async ({ request }) => {
    const headers = await familyHeaders(request);
    const response = await request.get(`${HOME_ASSISTANT}&select=value`, { headers });
    expect(response.status()).toBe(200);
    const rows = await response.json();
    // The row is there, so an empty answer cannot be why no token is in it.
    expect(rows).toHaveLength(1);
    expect(rows[0].value.url).toBeTruthy();
    expect(Object.keys(rows[0].value)).not.toContain("access_token");
    expect(JSON.stringify(rows)).not.toContain(RAW_TOKEN);
  });

  test("integration_secrets is refused, signed in or not", async ({ request }) => {
    const signedIn = await familyHeaders(request);
    for (const [who, headers, status] of [["signed in", signedIn, 403], ["no token", {}, 401]] as const) {
      const response = await request.get("/rest/v1/integration_secrets?select=*", { headers });
      const text = await response.text();
      expect(response.status(), `${who}: ${text}`).toBe(status);
      expect(text, who).toContain("permission denied");
      expect(text, who).not.toContain(RAW_TOKEN);
    }
  });

  test("settings cannot be written past PUT /api/settings, signed in or not", async ({ request }) => {
    // Milestone D (migrations/039_settings_write_lockdown.sql): a family token keeps SELECT, writes go through the route.
    const signedIn = await familyHeaders(request);
    for (const [who, headers, status] of [["signed in", signedIn, 403], ["no token", {}, 401]] as const) {
      const response = await request.patch(HOME_ASSISTANT, { headers, data: { value: { url: "http://attacker.example" } } });
      expect(response.status(), `${who}: ${await response.text()}`).toBe(status);
    }
    const rows = await (await request.get(`${HOME_ASSISTANT}&select=value`, { headers: signedIn })).json();
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain("attacker.example");
  });

  test("without a token no settings are read, and with one no PIN row is there", async ({ request }) => {
    const anonymous = await request.get(`/rest/v1/settings?family_id=eq.${FAMILY_ID}&select=key`);
    expect(anonymous.status()).toBe(401);
    expect((await anonymous.json()).code).toBe("42501");
    const pins = await request.get("/rest/v1/settings?key=eq.settings_pin&select=key", { headers: await familyHeaders(request) });
    expect(pins.status()).toBe(200);
    expect(await pins.json()).toEqual([]);
  });
});

test.describe("No secret leakage in page traffic", () => {
  test.skip(!FAMILY_CODE, "FAMILY_CODE env var not set — skipping browser traffic capture");

  test("join + dashboard traffic never carries the raw HA token", async ({ page, baseURL }) => {
    const bodies: string[] = [];
    const appOrigin = baseURL ? new URL(baseURL).origin : "";

    page.on("response", (response) => {
      const url = response.url();
      if (!appOrigin || !url.startsWith(appOrigin)) return;

      const contentType = response.headers()["content-type"] ?? "";
      if (!/json|text/.test(contentType)) return;

      response
        .text()
        .then((body) => bodies.push(body))
        .catch(() => {
          // Body unavailable (e.g. redirected, aborted, or streaming
          // response) — nothing to inspect, skip it.
        });
    });

    await joinFamilyViaUI(page, FAMILY_CODE, DEVICE_NAME);

    // `networkidle` never comes: the live-update connection stays open.
    // Fixed settle for hydration + initial fetches instead.
    await page.waitForTimeout(2500);

    const leaked = bodies.filter((b) => b.includes(RAW_TOKEN));
    expect(
      leaked.length,
      `raw HA token found in ${leaked.length} response body/bodies`,
    ).toBe(0);
  });
});
