import { test, expect } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { codeOnly } from "./source-helpers";
import { pointTotals, pointsMissing } from "../src/lib/pocket-money/points";
import {
  decideErrorKey,
  redeemErrorKey,
  requestDay,
  rewardCardState,
  withdrawErrorKey,
} from "../src/lib/pocket-money/reward-requests";
import { withdrawRedemption, type WithdrawStore } from "../src/lib/pocket-money/rewards";
import { shopSuggestions } from "../src/lib/pocket-money/creatures/shop";
import { requireSettingsUnlock, requireUnlockOrPin, verifySettingsPin } from "../src/lib/settings-pin";
import type { SessionContext } from "../src/lib/session";

/**
 * The Rewards page: the points a child can actually spend, what a reward
 * still needs with owed points counted, the request list's days and messages,
 * and a child's withdrawal of a waiting request. No stack:
 * rewards-withdraw-live.spec.ts proves the database half, the PIN on a
 * decision and the race against an approval.
 */

const ROOT = join(__dirname, "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const LOCALES = ["de", "en", "fr", "zh"] as const;
const messages = Object.fromEntries(LOCALES.map((l) => [l, JSON.parse(read(`messages/${l}.json`))])) as Record<string, any>;

test.describe("the points a child sees", () => {
  // Lena: 340 earned, 30 spent on a reward, 85 in the shop, 40 waiting.
  const lena = pointTotals(
    340,
    [{ cost_points: 30, status: "approved" }, { cost_points: 40, status: "pending" }, { cost_points: 60, status: "denied" }],
    [{ cost: 25 }, { cost: 60 }],
  );
  // Emma: 80 earned, a 100-point reward approved: 20 owed.
  const emma = pointTotals(80, [{ cost_points: 100, status: "approved" }]);

  test("the big number is what can be spent now, with what waits for a parent beside it", () => {
    expect(lena).toMatchObject({ balance: 225, pending: 40, available: 185, owed: 0 });
    // The panel shows `available`, not `balance`: 225 was the number a child could not add up to the cards.
    const panel = codeOnly(read("src/components/pocket-money/rewards-panel.tsx"));
    expect(panel).toMatch(/data-testid="points-balance"[\s\S]{0,200}\{totals\.available\}/);
    expect(panel).not.toMatch(/\{totals\.balance\}/);
  });

  test("what a reward still needs counts the points owed", () => {
    expect(emma).toMatchObject({ balance: 0, available: 0, owed: 20 });
    // "Eis essen gehen" (30): she must collect 50, not 30.
    expect(pointsMissing(emma, 30)).toBe(50);
    expect(pointsMissing(lena, 30)).toBe(0);
    expect(pointsMissing(lena, 500)).toBe(315);
    expect(pointsMissing(pointTotals(25, []), 30)).toBe(5);
    // Owed and pending together: the pending hold is part of what is short.
    expect(pointsMissing(pointTotals(10, [{ cost_points: 40, status: "approved" }, { cost_points: 5, status: "pending" }]), 10)).toBe(40);
  });

  test("the shop counts owed points the same way", () => {
    const shop = codeOnly(read("src/components/pocket-money/creature-shop.tsx"));
    expect(shop).toContain("pointsMissing(totals, price(item))");
    expect(shop).not.toContain("price(item) - totals.available");
  });

  test("a reward card: asked already, enough, or how many more", () => {
    const pending = new Set(["r-asked"]);
    expect(rewardCardState({ id: "r-asked", cost_points: 10 }, lena, pending)).toEqual({ kind: "requested" });
    expect(rewardCardState({ id: "r-ice", cost_points: 30 }, lena, pending)).toEqual({ kind: "affordable" });
    expect(rewardCardState({ id: "r-park", cost_points: 500 }, lena, pending)).toEqual({ kind: "missing", count: 315 });
    expect(rewardCardState({ id: "r-ice", cost_points: 30 }, emma, pending)).toEqual({ kind: "missing", count: 50 });
  });
});

test.describe("the Shop card", () => {
  test("three ideas: not owned, affordable first, one per slot before a second from the same", () => {
    const ideas = shopSuggestions(new Set(["cap", "starry_sky"]), {}, 185);
    expect(ideas.map((i) => i.id)).toEqual(["heart_glasses", "scarf", "headphones"]);
    expect(new Set(ideas.map((i) => i.slot)).size).toBe(3);
    // Nothing affordable: the nearest first.
    expect(shopSuggestions(new Set(), {}, 0).map((i) => i.id)).toEqual(["heart_glasses", "scarf", "cap"]);
    // The family's own prices count.
    expect(shopSuggestions(new Set(), { outer_space: 1 }, 0)[0].id).toBe("outer_space");
  });

  test("the page: a card, and the whole shop in a sheet: a bottom sheet on a phone, the centred dialog elsewhere", () => {
    const page = codeOnly(read("src/app/rewards/page.tsx"));
    expect(page).toContain("<ShopCard");
    expect(page).toMatch(/<DialogContent[\s\S]*?\$\{BOTTOM_SHEET\}`[\s\S]*?<CreatureShop/);
  });

  test("no sheet docks to the side of a wide screen: new, edited and device sheets are centred dialogs (owner, 2026-12-10)", () => {
    // A dialog pinned to the right edge on a landscape screen is how the panel was built.
    const docked = spawnSync("git", ["grep", "-l", "-F", "-e", "landscape)]:right-0", "-e", "DOCKED_PANEL", "--", "src"], { encoding: "utf8" }).stdout.trim();
    expect(docked).toBe("");
  });
});

test.describe("the request list", () => {
  const tz = "Europe/Berlin";
  const now = new Date("2026-12-09T07:30:00Z"); // 08:30 in Berlin

  test("days by the family's calendar", () => {
    expect(requestDay("2026-12-09T06:00:00Z", now, tz)).toEqual({ kind: "today" });
    expect(requestDay("2026-12-08T17:00:00Z", now, tz)).toEqual({ kind: "yesterday" });
    // 23:30 UTC on the 8th is 00:30 on the 9th in Berlin: today there.
    expect(requestDay("2026-12-08T23:30:00Z", now, tz)).toEqual({ kind: "today" });
    const older = requestDay("2026-11-28T15:00:00Z", now, tz);
    expect(older.kind).toBe("date");
  });

  test("an error a child cannot fix by trying again says what happened", () => {
    expect(redeemErrorKey("no_reward")).toBe("rewardGone");
    expect(redeemErrorKey("no_creature")).toBe("rewardNoCreature");
    expect(redeemErrorKey("insufficient_points")).toBe("rewardNotEnoughPoints");
    expect(redeemErrorKey("redeem: 500")).toBe("rewardRequestFailed");
    expect(withdrawErrorKey("already_decided")).toBe("requestAnsweredMeanwhile");
    expect(withdrawErrorKey("not found")).toBe("requestAnsweredMeanwhile");
    expect(withdrawErrorKey("withdraw: 500")).toBe("requestWithdrawFailed");
    // Refused for the PIN after all: a toast that says so, not silence (re-review).
    expect(decideErrorKey("pin_required")).toBe("decidePinRefused");
    expect(decideErrorKey("pin_wrong")).toBe("decidePinRefused");
    expect(decideErrorKey("rate_limited")).toBe("decidePinRefused");
    expect(decideErrorKey("already_decided")).toBe("requestAnsweredMeanwhile");
    expect(decideErrorKey("insufficient_points")).toBe("decideNotEnoughPoints");
    expect(decideErrorKey("decide: 500")).toBe("decideFailed");
  });
});

test.describe("withdrawing a waiting request", () => {
  const ID = "c1a0de00-0010-4000-8000-00000000bbbb";
  const FAM = "c1a0de00-0010-4000-8000-00000000ffff";

  function store(rows: Map<string, string>): WithdrawStore & { pushesDropped: string[] } {
    const pushesDropped: string[] = [];
    return {
      pushesDropped,
      deletePending: async (familyId, id) => {
        if (familyId !== FAM || rows.get(id) !== "pending") return false;
        rows.delete(id);
        return true;
      },
      statusOf: async (familyId, id) => (familyId === FAM ? rows.get(id) ?? null : null),
      cancelRequestPush: async (_f, id) => {
        pushesDropped.push(id);
      },
    };
  }

  test("pending: gone, once; the parents' push that has not gone out is dropped", async () => {
    const rows = new Map([[ID, "pending"]]);
    const s = store(rows);
    expect(await withdrawRedemption(s, { familyId: FAM, redemptionId: ID })).toEqual({ status: 200, body: { ok: true } });
    expect(rows.has(ID)).toBe(false);
    expect(s.pushesDropped).toEqual([ID]);
    // A second tap: nothing left to give back.
    expect((await withdrawRedemption(s, { familyId: FAM, redemptionId: ID })).status).toBe(404);
    expect(s.pushesDropped).toEqual([ID]);
  });

  test("answered already: 409 and nothing changes", async () => {
    for (const status of ["approved", "denied"]) {
      const rows = new Map([[ID, status]]);
      expect(await withdrawRedemption(store(rows), { familyId: FAM, redemptionId: ID })).toEqual({ status: 409, body: { error: "already_decided", status } });
      expect(rows.get(ID)).toBe(status);
    }
  });

  test("another family's request is the same 404 as none", async () => {
    const rows = new Map([[ID, "pending"]]);
    expect((await withdrawRedemption(store(rows), { familyId: "c1a0de00-0010-4000-8000-000000000000", redemptionId: ID })).status).toBe(404);
    expect(rows.get(ID)).toBe("pending");
  });

  test("an id that is not a uuid never reaches the database", async () => {
    const calls: string[] = [];
    const spy: WithdrawStore = {
      deletePending: async () => (calls.push("delete"), true),
      statusOf: async () => (calls.push("status"), null),
      cancelRequestPush: async () => void calls.push("push"),
    };
    expect((await withdrawRedemption(spy, { familyId: FAM, redemptionId: "1 or 1=1" })).status).toBe(404);
    expect(calls).toEqual([]);
  });

  test("the route: a session, no PIN, the family from the session, one DELETE that matches only a pending row", () => {
    const route = codeOnly(read("src/app/api/rewards/redemptions/[id]/withdraw/route.ts"));
    expect(route).toContain("const auth = await requireSession(request);");
    expect(route).not.toContain("requireSettingsUnlock");
    expect(route).toContain("familyId: auth.session.familyId,");
    expect(route).toMatch(/\.delete\(\)\s*\.eq\("id", redemptionId\)\s*\.eq\("family_id", familyId\)\s*\.eq\("status", "pending"\)/);
    // Its own file, not a DELETE beside the parent's PATCH: the PIN scan reads that file as wholly the parent's.
    const decide = codeOnly(read("src/app/api/rewards/redemptions/[id]/route.ts"));
    expect(decide).not.toMatch(/export async function (DELETE|POST)/);
    expect(decide).toMatch(/const locked = await requireUnlockOrPin\(auth\.session, body\?\.pin\);\s*if \(locked\) return locked;/);
  });
});

test.describe("deciding on the Rewards page", () => {
  test("asks for the PIN before every decision, and the server checks it again", () => {
    const panel = codeOnly(read("src/components/pocket-money/rewards-panel.tsx"));
    // The client asks first, always: a server unlock left by a parent's Settings visit on the
    // same wall screen must not let a child's tap through without the PIN being typed.
    expect(panel).toMatch(/else if \(!\(await withPin\(withTypedPin\)\)\)/);
    expect(read("src/app/api/rewards/redemptions/[id]/route.ts")).toContain("requireUnlockOrPin");
  });
});

test.describe("a PIN typed for a decision opens that decision, not Settings (review B1, re-review R1)", () => {
  const NOW = new Date("2026-12-09T10:00:00Z");
  const locked: SessionContext = { familyId: "fam-b1", deviceId: "dev-b1", sessionId: "ses-b1", settingsUnlockedUntil: null };
  const unlocked: SessionContext = { ...locked, settingsUnlockedUntil: "2026-12-09T10:10:00Z" };
  const hasPin = async () => true;
  const status = async (res: Response | null) => (res ? [res.status, (await res.json()).error] : null);

  test("the decide route: a Settings unlock as before, else the PIN in the request; nothing is stored", async () => {
    const calls: string[] = [];
    const verify = async (_f: string, pin: string) => (calls.push(pin), pin === "2468" ? ("valid" as const) : ("invalid" as const));
    // A device unlocked for Settings decides without the PIN, as in Settings' inbox.
    expect(await requireUnlockOrPin(unlocked, undefined, { hasPin, verify, now: NOW })).toBeNull();
    // A family with no PIN: open, as Settings is.
    expect(await requireUnlockOrPin(locked, undefined, { hasPin: async () => false, verify, now: NOW })).toBeNull();
    expect(calls).toEqual([]);
    // Locked: no PIN sent -> pin_required; a wrong one -> pin_wrong; the right one -> this request.
    expect(await status(await requireUnlockOrPin(locked, undefined, { hasPin, verify, now: NOW }))).toEqual([403, "pin_required"]);
    expect(await status(await requireUnlockOrPin(locked, "12ab", { hasPin, verify, now: NOW }))).toEqual([403, "pin_required"]);
    expect(await status(await requireUnlockOrPin(locked, "1111", { hasPin, verify, now: NOW }))).toEqual([403, "pin_wrong"]);
    expect(await requireUnlockOrPin(locked, "2468", { hasPin, verify, now: NOW })).toBeNull();
    // ...and only this request: the session is as locked as before for everything behind requireSettingsUnlock.
    expect(locked.settingsUnlockedUntil).toBeNull();
    expect(await status(await requireSettingsUnlock(locked, hasPin, NOW))).toEqual([403, "pin_required"]);
    expect(await status(await requireUnlockOrPin(locked, undefined, { hasPin, verify, now: NOW }))).toEqual([403, "pin_required"]);
  });

  test("wrong PINs count with /api/pin's: the same verifySettingsPin, the same lockout", async () => {
    const load = async () => "2468";
    const verify = (f: string, pin: string) => verifySettingsPin(f, pin, load);
    const fam = { ...locked, familyId: `fam-b1-rate-${Date.now()}` };
    const answers: unknown[] = [];
    for (let i = 0; i < 6; i++) answers.push(await status(await requireUnlockOrPin(fam, "0000", { hasPin, verify, now: NOW })));
    expect(answers.slice(0, 5)).toEqual(Array(5).fill([403, "pin_wrong"]));
    expect(answers[5]).toEqual([429, "rate_limited"]);
    // /api/pin's verify for that family is locked out by the same tries, the right PIN included.
    expect(await verifySettingsPin(fam.familyId, "2468", load)).toBe("rate_limited");
  });

  test("the sources: the decide route uses it, nothing writes an unlock for a decision, the screen never calls /api/pin for one", () => {
    const route = codeOnly(read("src/app/api/rewards/redemptions/[id]/route.ts"));
    expect(route).toMatch(/requireUnlockOrPin\(auth\.session, body\?\.pin\)[\s\S]*?if \(locked\) return locked;[\s\S]*?decideRedemption\(/);
    expect(route).not.toContain("requireSettingsUnlock(");
    const lib = codeOnly(read("src/lib/settings-pin.ts"));
    const fn = lib.slice(lib.indexOf("export async function requireUnlockOrPin"));
    expect(fn).not.toMatch(/unlockSettings|settings_unlocked_until|grantUnlock/);
    expect(lib).not.toMatch(/decisionUnlockUntil|DECISION_UNLOCK|unlockSettingsUntil/);
    expect(codeOnly(read("src/app/api/pin/route.ts"))).not.toContain("scope");
    const retry = codeOnly(read("src/components/settings/settings-pin-retry.tsx"));
    const dialog = retry.slice(retry.indexOf("function SettingsPinDialog"));
    // The browser unlock only after /api/pin's verify, never after a submit of the caller's.
    expect(dialog).toMatch(/if \(!submit\) grantUnlock\(familyId\)/);
    expect(dialog.match(/grantUnlock\(/g)).toHaveLength(1);
    const prompt = retry.slice(retry.indexOf("export function useSettingsPinPrompt"), retry.indexOf("function SettingsPinDialog"));
    expect(prompt).toContain("submit={");
    expect(prompt).not.toContain("/api/pin\"");
    const panel = codeOnly(read("src/components/pocket-money/rewards-panel.tsx"));
    expect(panel).toMatch(/decide\.mutateAsync\(\{ id: r\.id, status, pin \}\)/);
    expect(panel).toMatch(/withPin\(withTypedPin\)/);
  });
});

test.describe("the same number on Home (review S2)", () => {
  test("a child's profile tile shows the points free to spend, not the balance with waiting points in it", () => {
    const tile = codeOnly(read("src/components/widgets/family-members.tsx"));
    expect(tile).toMatch(/value: totalsFor\(selectedPerson\.id\)\.available,\s*spendable: true/);
  });
});

test.describe("copy", () => {
  test("the empty catalogue's link names the page it opens, in every language", () => {
    for (const l of LOCALES) {
      const pm = messages[l].pocketMoney;
      expect(pm.rewardsEmptyLink, l).toContain(messages[l].rewardsPage.emptyCta);
    }
    expect(codeOnly(read("src/components/pocket-money/rewards-panel.tsx"))).toContain('href="/settings/creatures#rewards"');
  });

  test("every new string is in all four languages", () => {
    const keys = (o: Record<string, unknown>, prefix = ""): string[] =>
      Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? keys(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`]));
    const fresh = [
      "pocketMoney.pointsFree", "pocketMoney.pointsWaiting", "pocketMoney.requestsHeading", "pocketMoney.requestWaitingToday",
      "pocketMoney.requestWaitingYesterday", "pocketMoney.requestWaitingSince", "pocketMoney.requestApprovedOn",
      "pocketMoney.requestDeniedOn", "pocketMoney.requestApprovedToday", "pocketMoney.requestDeniedToday",
      "pocketMoney.requestApprovedYesterday", "pocketMoney.requestDeniedYesterday",
      "pocketMoney.withdraw", "pocketMoney.withdrawAria", "pocketMoney.withdrawn",
      "pocketMoney.approveShort", "pocketMoney.decidePinDescription", "pocketMoney.denyShort", "pocketMoney.approveAria", "pocketMoney.denyAria", "pocketMoney.parentsOnly",
      "pocketMoney.requestApproved", "pocketMoney.requestDenied", "pocketMoney.requestAnsweredMeanwhile", "pocketMoney.requestWithdrawFailed",
      "pocketMoney.decideNotEnoughPoints", "pocketMoney.decideFailed", "pocketMoney.decidePinRefused", "pocketMoney.rewardRequestedBadge", "pocketMoney.rewardGone",
      "pocketMoney.rewardNoCreature", "pocketMoney.loadFailed", "pocketMoney.rewardsLoadFailed",
      "rewardsPage.shopCardTitle", "rewardsPage.shopCardWearing", "rewardsPage.shopCardIdeas", "rewardsPage.shopSeeAll",
      "rewardsPage.shopSheetTitle", "rewardsPage.loadFailed", "rewardsPage.festiveCovers", "rewardsPage.festiveOff",
      "rewardsPage.festiveCoversNow", "rewardsPage.festiveOffFailed",
    ];
    for (const l of LOCALES) {
      const have = new Set(keys(messages[l]));
      expect(fresh.filter((k) => !have.has(k)), l).toEqual([]);
    }
  });
});
