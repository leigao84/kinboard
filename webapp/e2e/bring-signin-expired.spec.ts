import { test, expect } from "@playwright/test";
import { BringAuthError, withBringAccess, type ServerBringSettings } from "../src/lib/bring-server";
import { getMergedSetting } from "../src/lib/integration-secrets";
import { installRouteDbStub, rows, routeDbAnswer, STUB_DB_ORIGIN, STUB_FAMILY } from "./helpers/route-db-stub";

/**
 * Bring! refusing the saved sign-in for good used to be one line in the server
 * log every two minutes, with "Connected" in Settings (#904). It is recorded in
 * the family's bring_settings now, and taken back once a call goes through.
 * Bring! being down records nothing.
 */
installRouteDbStub();

const realFetch = globalThis.fetch;
let patches: { value: Record<string, unknown> }[];
let refresh: () => Response;
let refreshes: number;
const answer = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });

test.beforeEach(() => {
  patches = [];
  refreshes = 0;
  refresh = () => answer(401);
  store({});
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith(STUB_DB_ORIGIN) && init?.method === "PATCH") {
      const body = JSON.parse(String(init.body));
      patches.push(body);
      rows.settings[0].value = body.value;
    }
    if (url.includes("/bringauth/token")) {
      refreshes++;
      return refresh();
    }
    return routeDbAnswer(input, init) ?? answer(500);
  }) as typeof fetch;
});
test.afterEach(() => {
  globalThis.fetch = realFetch;
});

function store(extra: Record<string, unknown>) {
  rows.settings = [{ family_id: STUB_FAMILY, key: "bring_settings", value: { credentials: { uuid: "u", email: "e" }, selectedListId: "l", autoSync: true, ...extra } }];
  rows.integration_secrets = [{ family_id: STUB_FAMILY, key: "bring_settings", value: { credentials: { accessToken: "old", refreshToken: "r" } } }];
}
const refused = async () => {
  throw new BringAuthError();
};
const run = (call: (token: string) => Promise<string>) =>
  getMergedSetting<ServerBringSettings>(STUB_FAMILY, "bring_settings").then((s) => withBringAccess(STUB_FAMILY, s, call)).catch((e: Error) => e);

test("a sign-in Bring! refuses is recorded once, with the other settings kept and no token in the row", async () => {
  for (const status of [400, 401, 403]) {
    patches = [];
    store({});
    refresh = () => answer(status);
    expect(await run(refused)).toBeInstanceOf(BringAuthError);
    expect(patches).toHaveLength(1);
    expect(patches[0].value).toMatchObject({ needs_reauth: true, selectedListId: "l", autoSync: true, credentials: { uuid: "u" } });
    expect(JSON.stringify(patches)).not.toMatch(/accessToken|refreshToken|"old"|"r"/);
    // The next scheduled sync comes to the same answer and writes nothing.
    expect(await run(refused)).toBeInstanceOf(BringAuthError);
    expect(patches).toHaveLength(1);
  }
});

test("Bring! being down says nothing about the sign-in", async () => {
  for (const down of [() => answer(500), () => answer(429), () => answer(200, {})]) {
    refresh = down;
    const result = await run(refused);
    expect(result).toBeInstanceOf(Error);
    expect(result).not.toBeInstanceOf(BringAuthError);
  }
  expect(refreshes).toBe(3);
  expect(patches).toEqual([]);
});

test("a call that goes through takes it back; one without the note writes nothing", async () => {
  expect(await run(async () => "ok")).toBe("ok");
  expect(patches).toEqual([]);
  store({ needs_reauth: true });
  expect(await run(async () => "ok")).toBe("ok");
  expect(patches.map((p) => p.value.needs_reauth)).toEqual([false]);

  // Also when it took a renewed token.
  store({ needs_reauth: true });
  patches = [];
  refresh = () => answer(200, { access_token: "new" });
  expect(await run(async (token) => (token === "new" ? "ok" : refused()))).toBe("ok");
  expect(patches.map((p) => p.value.needs_reauth)).toEqual([false]);
});
