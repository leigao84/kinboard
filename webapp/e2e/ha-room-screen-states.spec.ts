import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  HA_TOKEN_REJECTED,
  HaTokenRejectedError,
  isHaTokenRejected,
  statesFailure,
} from "../src/lib/ha-connection";

/**
 * The room screen (/home-automation) said "Not reachable" about devices it
 * simply had not heard about yet, and about a house whose Home Assistant had
 * refused the saved token.
 *
 * - While the first poll was on its way every tile read "Not reachable": the
 *   states defaulted to [] and nothing asked whether they were still loading.
 * - A revoked token: the states route passed Home Assistant's 401 through, the
 *   hook turned any 401 into [], and the screen showed the whole house
 *   unreachable with no banner, under a footer promising a refresh every 15 s.
 */

const SRC = join(__dirname, "..", "src");
const read = (...parts: string[]) => readFileSync(join(SRC, ...parts), "utf8");
const page = read("app", "home-automation", "page.tsx");
const route = read("app", "api", "homeassistant", "states", "route.ts");
// Every reader of entity states is a selector over the family's one poll.
const hook = read("hooks", "use-ha-states.ts");
const messages = (locale: string) =>
  JSON.parse(readFileSync(join(__dirname, "..", "messages", `${locale}.json`), "utf8")).homeAutomation;

/** The body of a function or component, from its declaration to the next top-level one. */
function slice(source: string, from: string): string {
  const start = source.indexOf(from);
  expect(start, from).toBeGreaterThan(-1);
  const next = source.indexOf("\nfunction ", start + from.length);
  return source.slice(start, next === -1 ? undefined : next);
}

test.describe("B3: tiles while the first poll is on its way", () => {
  test("the page knows when it has not heard from Home Assistant yet", () => {
    // `isPending`: no answer and no error yet. Settings still loading counts
    // too: the poll cannot start before them.
    expect(page).toMatch(/isPending:\s*statesPending/);
    expect(page).toMatch(/const awaitingFirstPoll\s*=\s*loadingSettings \|\| \(isConnected && statesPending\)/);
    expect(page).toContain("loading={awaitingFirstPoll}");
  });

  test("a loading tile shows a placeholder, not \"Not reachable\"", () => {
    // The tile moved to components/home-assistant/entity-tile.tsx; its
    // rendered behaviour is in entity-tile.spec.ts, this pins the shape.
    const tile = slice(read("components", "home-assistant", "entity-tile.tsx"), "export function EntityTile(");
    expect(read("components", "home-assistant", "entity-tile.tsx")).toMatch(/loading:\s*boolean/);
    // The reading line is a skeleton while loading; the label (which is
    // "Not reachable" for an undefined state) is only printed otherwise.
    expect(tile).toMatch(/\{loading \? \(\s*<Skeleton[^>]*\/>\s*\) : \(/);
    expect(tile).toContain("busy={loading}");
  });
});

test.describe("B4: a token Home Assistant refuses", () => {
  test("the states route says so instead of passing the 401 through", () => {
    expect(route).toContain('import { HA_TOKEN_REJECTED } from "@/lib/ha-connection"');
    // The route reads the family's shared snapshot (lib/ha/snapshot.ts),
    // where Home Assistant's 401 or 403 is `tokenRejected`.
    const branch = route.slice(route.indexOf("if (snapshot.tokenRejected)"));
    expect(branch).toContain("code: HA_TOKEN_REJECTED");
    expect(branch.slice(0, 300)).toContain("status: 502");
    // Home Assistant's own status is not passed through at all any more, so
    // the only 401s are the route's own: no session match, nothing configured.
    expect(route).not.toContain("response.status");
    expect(route.match(/status: 401/g)).toHaveLength(3);
  });

  test("the hook throws a recognisable error for it, and stops polling", () => {
    const fetcher = slice(hook, "async function fetchHaStates(");
    expect(fetcher).not.toMatch(/status === 401\) return/);
    expect(fetcher).toContain('if (failure === "not_configured") return NOTHING;');
    expect(fetcher).toContain('if (failure === "token_rejected") throw new HaTokenRejectedError();');
    const query = slice(hook, "function useHaStatesQuery<");
    expect(query).toMatch(/refetchInterval: \(query\) =>\s*\(isHaTokenRejected\(query\.state\.error\) \? false/);
  });

  test("what each answer means", () => {
    expect(statesFailure(401, { error: "Home Assistant not configured" })).toBe("not_configured");
    expect(statesFailure(502, { error: "x", code: HA_TOKEN_REJECTED })).toBe("token_rejected");
    expect(statesFailure(502, null)).toBe("failed");
    expect(statesFailure(500, { error: "Failed to connect to Home Assistant" })).toBe("failed");
    expect(isHaTokenRejected(new HaTokenRejectedError())).toBe(true);
    expect(isHaTokenRejected(new Error("Failed to fetch entity states"))).toBe(false);
    expect(isHaTokenRejected(undefined)).toBe(false);
  });

  test("the page reads the failure from the hook the Home menu reads, rather than working it out again", () => {
    /*
      What the two words mean is the hook's, and is watched there for real
      (use-ha-rooms.spec.ts: a refused token is `tokenRejected` and
      `statesError`; a failed poll over a reading is `statesError` alone; with
      Home Assistant not connected neither). A second derivation here is how
      the room screen and the menu came to disagree about a house.
    */
    expect(page).toContain("const { statesError, tokenRejected } = ha;");
    expect(page).not.toContain("isHaTokenRejected");
    expect(page).not.toMatch(/isError: statesError|error: statesErrorValue/);
  });

  test("the page shows a reconnect banner, not the unreachable one, and no refresh promise", () => {
    // The banner itself, shared with the cars and the energy page, is rendered
    // in vehicle-card-states.spec.ts and energy-page.spec.ts.
    expect(page).toMatch(/\{statesError && \(\s*<HaPollNotice tokenRejected=\{tokenRejected\}/);
    // The footer was already gated on statesError; it must stay that way.
    expect(page).toContain("{catalogue.length > 0 && isConnected && !statesError && (");
  });

  test("the banner has words in every language", () => {
    for (const locale of ["en", "de", "fr", "zh"]) {
      const m = messages(locale);
      for (const key of ["tokenRejectedTitle", "tokenRejectedBody", "tokenRejectedAction"]) {
        expect(m?.[key], `${locale}.homeAutomation.${key}`).toBeTruthy();
      }
    }
  });
});
