import { test, expect } from "@playwright/test";
import { createElement, type ReactElement } from "react";
import en from "../messages/en.json";
import {
  FamilySessionUnavailableError,
  clearFamilyToken,
  familySessionState,
  getFamilyToken,
  onFamilySessionRevoked,
  primeFamilyToken,
} from "../src/lib/db/family-token";
import { checkWithoutToken, screenWasRemoved } from "../src/lib/stored-family-check";
import {
  JoinFailedError,
  joinFailureFromStatus,
  joinFailureMessageKey,
  readPinCheck,
} from "../src/lib/sign-in-failures";
import { useFamilyStore } from "../src/stores/family-store";
import { appProbe, type AppProbe } from "./helpers/hook-probe";
import { FAMILY, withTableDb } from "./helpers/table-db";

/**
 * The browser's half of "what is this screen's session?" — see
 * session-states-live.spec.ts for the server's.
 *
 * The chain that signed a wall screen out over a database hiccup ran through
 * here: the token request failed, the cached token was dropped, every query
 * went out without one, row-level security answered the family lookup with
 * nothing, and the auth guard took "nothing" for "the family is gone". Each
 * link is held below: a failed token request keeps the token, a request with
 * no token at hand fails instead of going out anonymously, and the family
 * check never reads an anonymous empty answer as a verdict.
 */

const realFetch = globalThis.fetch;

/** Answer /api/session/token with `answer` and count the requests. */
function serveToken(answer: () => Response) {
  const calls = { n: 0 };
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.endsWith("/api/session/token")) throw new Error(`unexpected request to ${url}`);
    calls.n++;
    return answer();
  }) as typeof fetch;
  return calls;
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test.describe("the family token", () => {
  test.beforeEach(() => clearFamilyToken());
  test.afterEach(() => {
    globalThis.fetch = realFetch;
    clearFamilyToken();
  });

  test("a 503 from the token route keeps the token the screen has", async () => {
    // Close to expiry, so the next call asks the server for a new one.
    primeFamilyToken("still-mine", Math.floor(Date.now() / 1000) + 5);
    const calls = serveToken(() => json({ error: "session check failed" }, 503));
    expect(await getFamilyToken()).toBe("still-mine");
    expect(calls.n).toBe(1);
    expect(familySessionState()).toBe("unavailable");
  });

  test("a demo recheck confirms revocation early but keeps a fresh token on a transient error", async () => {
    primeFamilyToken("sample", Math.floor(Date.now() / 1000) + 3600);
    const calls = serveToken(() => json({ error: "session check failed" }, 503));
    expect(await getFamilyToken()).toBe("sample");
    expect(calls.n).toBe(0);
    expect(await getFamilyToken({ refresh: true })).toBe("sample");
    expect(calls.n).toBe(1);
    serveToken(() => json({ token: null, expiresAt: null, session: "revoked" }));
    expect(await getFamilyToken({ refresh: true })).toBeNull();
    expect(familySessionState()).toBe("revoked");
  });

  test("with no token at hand, a 503 fails the request instead of sending it without one", async () => {
    serveToken(() => json({ error: "session check failed" }, 503));
    await expect(getFamilyToken()).rejects.toBeInstanceOf(FamilySessionUnavailableError);
  });

  test("a removed device hears 'revoked' and its listeners are told; no session is 'none'", async () => {
    let told = 0;
    const off = onFamilySessionRevoked(() => told++);
    try {
      serveToken(() => json({ token: null, expiresAt: null, familyId: null, session: "revoked" }));
      expect(await getFamilyToken()).toBeNull();
      expect(familySessionState()).toBe("revoked");
      expect(told).toBe(1);

      clearFamilyToken();
      serveToken(() => json({ token: null, expiresAt: null, familyId: null, session: "none" }));
      expect(await getFamilyToken()).toBeNull();
      expect(familySessionState()).toBe("none");

      // A server from before `session` existed meant "none".
      clearFamilyToken();
      serveToken(() => json({ token: null, expiresAt: null, familyId: null }));
      expect(await getFamilyToken()).toBeNull();
      expect(familySessionState()).toBe("none");
      expect(told).toBe(1);
    } finally {
      off();
    }
  });

  test("a token is a session", async () => {
    serveToken(() => json({ token: "t", expiresAt: Math.floor(Date.now() / 1000) + 3600, familyId: "f", session: "ok" }));
    expect(await getFamilyToken()).toBe("t");
    expect(familySessionState()).toBe("ok");
  });
});

test.describe("the stored-family check", () => {
  test("without a token only the server's word counts; an unknown state signs nobody out", () => {
    expect(checkWithoutToken("revoked")).toBe("removed");
    expect(checkWithoutToken("none")).toBe("signed-out");
    expect(checkWithoutToken("unavailable")).toBeNull();
    expect(checkWithoutToken(null)).toBeNull();
    expect(checkWithoutToken("ok")).toBeNull();
  });

  test("the removed screen is shown for a removed device or a family that is gone, and nothing else", () => {
    expect(screenWasRemoved("removed")).toBe(true);
    expect(screenWasRemoved("gone")).toBe(true);
    for (const other of ["ok", "signed-out", null, undefined] as const) expect(screenWasRemoved(other)).toBe(false);
  });

  test.describe("a stored family, in the app", () => {
  const db = withTableDb();
  let app: AppProbe;
  const signedInAs = (session: string) => Response.json({ token: null, expiresAt: null, familyId: null, session });
  let session: () => Response;

  test.beforeEach(async () => {
    session = () => signedInAs("none");
    db.elsewhere = (url) => (url.endsWith("/api/session/token") ? session() : Response.json({}));
    app = await appProbe(db);
  });
  test.afterEach(() => app.close());

  const open = async (path = "/calendar") => {
    const { AuthGuard } = require("../src/components/auth-guard") as typeof import("../src/components/auth-guard");
    await app.show(createElement(AuthGuard, null, createElement("p", null, "the calendar")), path);
  };
  const checked = () => app.until(() => app.client.getQueryState(["family", "validate", FAMILY])?.status === "success", "the family check");

  test("a session the server cannot check is not a sign-out, and nothing is read without a token", async () => {
    clearFamilyToken();
    session = () => Response.json({ error: "session check failed" }, { status: 503 });
    await open();
    await checked();
    expect(app.client.getQueryData(["family", "validate", FAMILY])).toBeNull();
    expect(db.reads).not.toContain("families");
    await app.until(() => app.text() === "the calendar", "the page behind the guard");
    expect(app.went).toEqual([]);
    expect(useFamilyStore.getState().family?.id).toBe(FAMILY);
  });

  test("a device that lost its session goes to the join page, without looking the family up", async () => {
    clearFamilyToken();
    await open();
    await app.until(() => app.went.length > 0, "the join page");
    expect(app.went[0]).toBe("/join");
    expect(useFamilyStore.getState().family).toBeNull();
    expect(db.reads).not.toContain("families");
    expect(app.said).toEqual([]);
  });

  test("a removed device is told so at once, on its own screen, and joins again when somebody taps", async () => {
    await open();
    await app.until(() => app.text() === "the calendar");
    // The next token request is where it hears it; no five-minute wait.
    clearFamilyToken();
    session = () => signedInAs("revoked");
    await app.act(() => getFamilyToken());
    const words = en.common;
    await app.until(() => app.text() === words.screenRemovedTitle + words.screenRemovedBody + words.screenRemovedJoin, "the removed screen");
    expect([app.went, app.said]).toEqual([[], []]);
    await app.press(words.screenRemovedJoin);
    expect(app.went[0]).toBe("/join");
    expect(useFamilyStore.getState().family).toBeNull();
  });
});
});

test.describe("the PIN prompt and the join page say what went wrong", () => {
  test("only a `valid: false` answer is a wrong PIN", async () => {
    expect(await readPinCheck(json({ valid: true }))).toBe("valid");
    expect(await readPinCheck(json({ valid: false }))).toBe("wrong");
    expect(await readPinCheck(json({ error: "rate_limited" }, 429))).toBe("rateLimited");
    expect(await readPinCheck(json({ error: "Failed to verify PIN" }, 500))).toBe("unavailable");
    expect(await readPinCheck(json({ error: "not authenticated" }, 401))).toBe("unavailable");
    expect(await readPinCheck(new Response("<html>bad gateway</html>", { status: 200 }))).toBe("unavailable");
  });

  test("a join failure names the code only when the code was the problem", () => {
    expect(joinFailureFromStatus(401)).toBe("code");
    expect(joinFailureFromStatus(400)).toBe("code");
    expect(joinFailureFromStatus(429)).toBe("rateLimited");
    expect(joinFailureFromStatus(500)).toBe("server");
    expect(joinFailureFromStatus(502)).toBe("server");
    expect(joinFailureMessageKey(new JoinFailedError("code"))).toBe("joinError");
    expect(joinFailureMessageKey(new JoinFailedError("rateLimited"))).toBe("joinRateLimited");
    expect(joinFailureMessageKey(new JoinFailedError("server"))).toBe("joinServerError");
    // A request that never got an answer is not a wrong code either.
    expect(joinFailureMessageKey(new TypeError("Failed to fetch"))).toBe("joinServerError");
  });

  test.describe("on the page itself", () => {
  const db = withTableDb();
  let app: AppProbe;
  test.beforeEach(async () => void (app = await appProbe(db)));
  test.afterEach(() => app.close());
  const alert = () => app.dom.document.querySelector('[role="alert"]')?.textContent;

  test("the PIN prompt calls a PIN wrong only when the server did", async () => {
    let answer: () => Response = () => json({ valid: false });
    db.elsewhere = (_url, init) => (init?.method === "POST" ? answer() : json({ set: true }));
    const { PinGuard } = require("../src/components/pin-guard") as typeof import("../src/components/pin-guard");
    await app.show(createElement(PinGuard, null, createElement("p", null, "the settings")), "/settings");
    const boxes = () => [...app.dom.document.querySelectorAll<HTMLInputElement>("input")];
    await app.until(() => boxes().length === 4, "the PIN prompt");
    const words = en.components.pin;
    for (const [given, said] of [
      [() => json({ valid: false }), words.incorrect],
      [() => json({ error: "Failed to verify PIN" }, 500), words.pinUnavailable],
      [() => { throw new TypeError("Failed to fetch"); }, words.pinUnavailable],
    ] as Array<[() => Response, string]>) {
      answer = given;
      await app.until(() => boxes().every((b) => b.value === "" && !b.disabled), "empty boxes");
      const quiet = console.error;
      console.error = () => undefined;
      try {
        for (let i = 0; i < 4; i++) await app.dom.type(boxes()[i], String(i));
        await app.until(() => alert() === said, said);
      } finally {
        console.error = quiet;
      }
      expect(app.text()).not.toContain("the settings");
    }
  });

  test("the join hook says why it failed, not \"wrong code\" for everything", async () => {
    const { useJoinFamily } = require("../src/hooks/use-queries") as typeof import("../src/hooks/use-queries");
    const join = await app.hook(() => useJoinFamily());
    for (const [status, reason] of [[401, "code"], [429, "rateLimited"], [500, "server"]] as const) {
      db.elsewhere = () => json({ error: "no" }, status);
      const failure = await app.act(() => join().mutateAsync({ joinCode: "ABC123", deviceName: "claude-spec", wallScreen: false }).catch((e: unknown) => e));
      expect((failure as JoinFailedError).reason, String(status)).toBe(reason);
    }
  });

  test("the join page shows that reason", async () => {
    useFamilyStore.setState({ family: null, device: null });
    let status = 500;
    db.elsewhere = (url) =>
      url.endsWith("/api/session/join") ? json({ error: "no" }, status) : url.endsWith("/api/demo") ? json({ code: "ABC123" }) : json({}, 404);
    const JoinPage = (require("../src/app/join/page") as { default: () => ReactElement }).default;
    await app.show(createElement(JoinPage), "/join");
    await app.until(() => app.text().includes(en.join.demoStart), "the way in");
    for (const [answer, said] of [[500, en.join.joinServerError], [401, en.join.joinError], [429, en.join.joinRateLimited]] as const) {
      status = answer;
      await app.press(en.join.demoStart);
      await app.until(() => alert() === said, said);
    }
  });
});
});
