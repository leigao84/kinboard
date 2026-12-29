import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { codeOnly } from "./source-helpers";
import { formatAmountForInput, MAX_AMOUNT_CENTS, parseMoneyInput, validAllowanceCents } from "../src/lib/pocket-money/amount-input";
import {
  canStillUndo,
  createInFlightGuard,
  historyEntry,
  moneyDecideErrorKey,
  pickAccount,
  pocketMoneyHref,
  requestedGoalIds,
  todayInterestCents,
  UNDO_GRACE_MS,
  UNDO_WINDOW_MS,
  undoAllowedOnServer,
} from "../src/lib/pocket-money/money-page";
import { withdrawRedemption, type WithdrawStore } from "../src/lib/pocket-money/rewards";
import { decideWithdrawalOnce, type PocketMoneyClient } from "../src/lib/pocket-money/runs";

/**
 * The Taschengeld page redesign (page audit 2026-12-11), the parts that are
 * rules rather than looks: how a typed amount becomes cents, today's interest
 * by the family's day, the 10 s undo of a parent's booking, the guard against
 * a double tap asking twice, `?child=` from Home, and the PIN on a parent's
 * Ja / Nein. No stack: pocket-money-redesign-ui.spec.ts proves the stored
 * values in a browser.
 */

const ROOT = join(__dirname, "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const LOCALES = ["de", "en", "fr", "zh"] as const;
const messages = Object.fromEntries(LOCALES.map((l) => [l, JSON.parse(read(`messages/${l}.json`))])) as Record<string, any>;

test.describe("a typed amount becomes cents (the German comma was ×100 in Chromium)", () => {
  const cents = (text: string) => {
    const r = parseMoneyInput(text);
    return r.ok ? r.cents : r.reason;
  };

  test("the six amounts from the audit", () => {
    expect(cents("5,50")).toBe(550);
    expect(cents("5.50")).toBe(550);
    expect(cents("5")).toBe(500);
    expect(cents("0,10")).toBe(10);
    expect(cents("12,99")).toBe(1299);
    expect(cents("1.299,00")).toBe(129900);
  });

  test("other ways people write money", () => {
    expect(cents("1,299.00")).toBe(129900);
    expect(cents("1.299")).toBe(129900); // a German thousands point: no money has three decimals
    expect(cents("1'299.50")).toBe(129950); // Swiss
    expect(cents("1 299,50")).toBe(129950);
    expect(cents(" 7,5 ")).toBe(750);
    expect(cents("7,")).toBe(700);
    expect(cents("5,50 €")).toBe(550);
    expect(cents("€5.50")).toBe(550);
    expect(cents("0,01")).toBe(1);
    expect(cents("1.000.000")).toBe(100000000 > MAX_AMOUNT_CENTS ? "too_large" : 100000000);
  });

  test("anything that is not clearly an amount is refused, never guessed", () => {
    expect(cents("")).toBe("empty");
    expect(cents("   ")).toBe("empty");
    expect(cents("0")).toBe("zero");
    expect(cents("0,00")).toBe("zero");
    expect(cents("-5")).toBe("invalid");
    expect(cents("5,555")).toBe("invalid"); // three decimals after a single 5 is not a thousands group
    expect(cents("0,125")).toBe("invalid");
    expect(cents("1,2,3")).toBe("invalid");
    expect(cents("12.34,5.6")).toBe("invalid");
    expect(cents("1.29,00")).toBe("invalid"); // a thousands group must be three digits
    expect(cents("abc")).toBe("invalid");
    expect(cents("5e2")).toBe("invalid");
    expect(cents("0x10")).toBe("invalid");
    expect(cents("Infinity")).toBe("invalid");
    expect(cents("99999999999")).toBe("too_large");
  });

  test("a lone separator with three digits after it is the screen's thousands separator, or refused", () => {
    // German: "." groups thousands, "," is the decimal comma.
    expect(parseMoneyInput("1.299", { locale: "de-DE" })).toEqual({ ok: true, cents: 129900 });
    expect(parseMoneyInput("5,555", { locale: "de-DE" })).toEqual({ ok: false, reason: "invalid" });
    // English: the other way round.
    expect(parseMoneyInput("5,555", { locale: "en-GB" })).toEqual({ ok: true, cents: 555500 });
    expect(parseMoneyInput("1.299", { locale: "en-GB" })).toEqual({ ok: false, reason: "invalid" });
    // Two digits after either one is a decimal on every screen: "5.50" on a German one is 5,50.
    expect(parseMoneyInput("5.50", { locale: "de-DE" })).toEqual({ ok: true, cents: 550 });
    expect(parseMoneyInput("5,50", { locale: "en-GB" })).toEqual({ ok: true, cents: 550 });
  });

  test("zero only where a field allows it (an allowance switched off)", () => {
    expect(parseMoneyInput("0", { allowZero: true })).toEqual({ ok: true, cents: 0 });
    expect(parseMoneyInput("", { allowZero: true })).toEqual({ ok: false, reason: "empty" });
  });

  test("an amount shown back in a field reads the same way when saved again", () => {
    for (const locale of ["de-DE", "en-GB", "fr-FR", "zh-CN", "de-CH"]) {
      for (const c of [1, 10, 550, 750, 1299, 129900]) {
        const shown = formatAmountForInput(c, locale);
        expect(parseMoneyInput(shown, { locale }), `${locale} ${c} "${shown}"`).toEqual({ ok: true, cents: c });
      }
    }
    expect(formatAmountForInput(750, "de-DE")).toBe("7,50");
    expect(formatAmountForInput(500, "de-DE")).toBe("5");
  });

  test("no money field is a number input any more, and every one reads through parseMoneyInput", () => {
    for (const file of [
      "src/components/pocket-money/amount-dialog.tsx",
      "src/components/pocket-money/goal-add-dialog.tsx",
      "src/app/settings/pocket-money/page.tsx",
    ]) {
      const src = codeOnly(read(file));
      expect(src, file).not.toMatch(/type="number"/);
      expect(src, file).not.toMatch(/Number\([^)]*\)\s*\*\s*100/);
      expect(src, file).toMatch(/parseMoneyInput\(|<MoneyInput/);
    }
    const input = codeOnly(read("src/components/pocket-money/money-input.tsx"));
    expect(input).toContain('inputMode="decimal"');
    expect(input).toContain('type="text"');
    expect(input).toContain("parseMoneyInput(");
  });

  test("the server takes whole cents only, within the cap", () => {
    for (const file of [
      "src/app/api/pocket-money/accounts/[id]/transactions/route.ts",
      "src/app/api/pocket-money/accounts/[id]/withdrawal-requests/route.ts",
      "src/app/api/pocket-money/accounts/[id]/goals/route.ts",
      "src/app/api/pocket-money/goals/[id]/route.ts",
    ]) {
      expect(codeOnly(read(file)), file).toMatch(/validCents\(/);
    }
  });
});

test.describe("the clearing of the allowance field (it used to save 0 €)", () => {
  test("Settings saves on Speichern per child, never on blur, and an empty field is refused", () => {
    const src = codeOnly(read("src/app/settings/pocket-money/page.tsx"));
    expect(src).not.toMatch(/onBlur=/);
    expect(src).toMatch(/parseMoneyInput\(draft\.amount, \{ allowZero: true/);
    expect(src).toContain('data-testid="allowance-save"');
  });
});

test.describe("today's interest by the family's day, not UTC", () => {
  const tz = "Europe/Berlin";
  const tx = (created_at: string, amount_cents: number, type = "interest") => ({ created_at, amount_cents, type });
  const rows = [
    tx("2026-12-10T23:30:00Z", 2), // 00:30 on the 11th in Berlin
    tx("2026-12-10T22:30:00Z", 3), // 23:30 on the 10th in Berlin
    tx("2026-12-11T08:00:00Z", 500, "allowance"),
  ];

  test("00:30 in Berlin: the interest booked half an hour ago is today's", () => {
    expect(todayInterestCents(rows, new Date("2026-12-10T23:40:00Z"), tz)).toBe(2);
  });

  test("by UTC it would have counted yesterday's too, at 00:40 Berlin", () => {
    // Both rows are on the 10th by UTC; the old rule would have shown 5.
    expect(todayInterestCents(rows, new Date("2026-12-10T23:40:00Z"), "UTC")).toBe(5);
  });

  test("only interest counts", () => {
    expect(todayInterestCents(rows, new Date("2026-12-11T09:00:00Z"), tz)).toBe(2);
  });
});

test.describe("a parent's booking can be undone for 10 seconds", () => {
  const at = "2026-12-11T10:00:00.000Z";
  test("the toast offers it for 10 s", () => {
    expect(UNDO_WINDOW_MS).toBe(10_000);
    expect(canStillUndo(at, new Date("2026-12-11T10:00:09.900Z"))).toBe(true);
    expect(canStillUndo(at, new Date("2026-12-11T10:00:10.100Z"))).toBe(false);
  });

  test("the server allows a few seconds more for the tap to arrive, never more", () => {
    expect(UNDO_GRACE_MS).toBeLessThanOrEqual(5_000);
    expect(undoAllowedOnServer(at, new Date("2026-12-11T10:00:14.000Z"))).toBe(true);
    expect(undoAllowedOnServer(at, new Date("2026-12-11T10:00:15.001Z"))).toBe(false);
    expect(undoAllowedOnServer(at, new Date("2026-12-11T11:00:00Z"))).toBe(false);
    // A booking a little in the future (two clocks) is still undoable, an unreadable date is not.
    expect(undoAllowedOnServer(at, new Date("2026-12-11T09:59:58Z"))).toBe(true);
    expect(undoAllowedOnServer("not a date", new Date(at))).toBe(false);
  });

  test("the undo route: the settings PIN, the window, and the reversal that refuses anything but a hand booking", () => {
    const route = codeOnly(read("src/app/api/pocket-money/transactions/[id]/undo/route.ts"));
    const gate = route.indexOf("await requireSettingsUnlock(auth.session)");
    expect(gate).toBeGreaterThan(-1);
    expect(gate).toBeLessThan(route.indexOf("undoAllowedOnServer("));
    expect(route.indexOf("undoAllowedOnServer(")).toBeLessThan(route.indexOf('rpc("reverse_pocket_money_transaction"'));
    expect(route).toMatch(/p_manual_only: true/);
    // Only a transaction on one of the session family's accounts (the function checks the family again).
    expect(route).toMatch(/\.in\("account_id", accountIds\)/);
    expect(route).toContain("p_family_id: familyId");
  });
});

test.describe("a double tap asks once", () => {
  test("the in-flight guard runs one call per key at a time", async () => {
    const guard = createInFlightGuard();
    let calls = 0;
    let release!: () => void;
    const slow = () => new Promise<void>((r) => { calls++; release = r; });
    const first = guard.run("goal-1", slow);
    const second = guard.run("goal-1", slow);
    expect(second).toBeNull();
    expect(guard.busy("goal-1")).toBe(true);
    expect(guard.run("goal-2", async () => { calls++; })).not.toBeNull();
    release();
    await first;
    expect(guard.busy("goal-1")).toBe(false);
    expect(calls).toBe(2);
    // Free again once it settled, a failure too.
    await guard.run("goal-1", async () => { throw new Error("x"); })?.catch(() => {});
    expect(guard.busy("goal-1")).toBe(false);
  });

  test("a goal already asked for says Angefragt", () => {
    const ids = requestedGoalIds([
      { related_goal_id: "g1", status: "pending" },
      { related_goal_id: "g2", status: "denied" },
      { related_goal_id: null, status: "pending" },
    ]);
    expect([...ids]).toEqual(["g1"]);
  });

  test("the server refuses a second waiting request for the same goal", () => {
    const route = codeOnly(read("src/app/api/pocket-money/accounts/[id]/withdrawal-requests/route.ts"));
    expect(route).toMatch(/\.eq\("related_goal_id", body\.related_goal_id\)\s*\.eq\("status", "pending"\)/);
    expect(route).toContain('error: "already_requested"');
    expect(route).toMatch(/\.in\("status", \["active", "ready_to_buy"\]\)/);
  });
});

test.describe("?child= from Home", () => {
  const accounts = [
    { id: "a-jonas", person_id: "jonas" },
    { id: "a-max", person_id: "max" },
  ];
  test("the card's link names the child", () => {
    expect(pocketMoneyHref("max")).toBe("/pocket-money?child=max");
    const widget = codeOnly(read("src/components/widgets/pocket-money-widget.tsx"));
    expect(widget).toMatch(/child\.account \? pocketMoneyHref\(child\.personId\)/);
  });
  test("the page opens that child, a tap on another tab wins, and an unknown child falls back to the first", () => {
    expect(pickAccount(accounts, null, "max")?.id).toBe("a-max");
    expect(pickAccount(accounts, "a-jonas", "max")?.id).toBe("a-jonas");
    expect(pickAccount(accounts, null, "nobody")?.id).toBe("a-jonas");
    expect(pickAccount([], null, "max")).toBeUndefined();
  });
});

test.describe("Ja / Nein on the page, behind the settings PIN", () => {
  test("the decide route takes a Settings unlock or the PIN with the request, before anything is decided", () => {
    const route = codeOnly(read("src/app/api/pocket-money/withdrawal-requests/[id]/route.ts"));
    expect(route).toMatch(/const locked = await requireUnlockOrPin\(auth\.session, body\.pin\);\s*if \(locked\) return locked;/);
    expect(route.indexOf("requireUnlockOrPin(")).toBeLessThan(route.indexOf("decideWithdrawalOnce("));
    expect(route).not.toContain("requireSettingsUnlock(");
  });

  test("the page asks for the PIN every time and sends it with the decision", () => {
    const list = codeOnly(read("src/components/pocket-money/money-requests.tsx"));
    expect(list).toMatch(/else if \(!\(await withPin\(withTypedPin\)\)\)/);
    expect(list).toMatch(/decide\.mutateAsync\(\{ id: r\.id, status, pin \}\)/);
  });

  test("a child takes back their own waiting request without a PIN, through the same one-statement withdrawal", async () => {
    const route = codeOnly(read("src/app/api/pocket-money/withdrawal-requests/[id]/withdraw/route.ts"));
    expect(route).not.toMatch(/requireSettingsUnlock|requireUnlockOrPin/);
    expect(route).toContain("withdrawRedemption(");
    expect(route).toMatch(/\.eq\("status", "pending"\)/);
    // The shared rule: gone once, an answered one is 409, another family's 404.
    const rows = new Map([["11111111-1111-4111-8111-111111111111", "pending"], ["22222222-2222-4222-8222-222222222222", "approved"]]);
    const store: WithdrawStore = {
      deletePending: async (_f, id) => rows.get(id) === "pending" && rows.delete(id),
      statusOf: async (_f, id) => rows.get(id) ?? null,
      cancelRequestPush: async () => {},
    };
    expect((await withdrawRedemption(store, { familyId: "f", redemptionId: "11111111-1111-4111-8111-111111111111" })).status).toBe(200);
    expect((await withdrawRedemption(store, { familyId: "f", redemptionId: "11111111-1111-4111-8111-111111111111" })).status).toBe(404);
    expect((await withdrawRedemption(store, { familyId: "f", redemptionId: "22222222-2222-4222-8222-222222222222" })).status).toBe(409);
  });

  test("errors a parent cannot fix by trying again say what happened", () => {
    expect(moneyDecideErrorKey("already_decided")).toBe("requestAnsweredMeanwhile");
    expect(moneyDecideErrorKey("not found")).toBe("requestAnsweredMeanwhile");
    expect(moneyDecideErrorKey("insufficient_funds")).toBe("moneyDecideNotEnough");
    expect(moneyDecideErrorKey("pin_wrong")).toBe("decidePinRefused");
    expect(moneyDecideErrorKey("boom")).toBe("decideFailed");
  });
});

test.describe("the history", () => {
  test("a booking reads like a passbook line: its note, else its kind, and a signed amount", () => {
    expect(historyEntry({ type: "withdrawal", amount_cents: -1250, note: "Kino mit Mia" })).toEqual({ label: { note: "Kino mit Mia" }, cents: -1250 });
    expect(historyEntry({ type: "allowance", amount_cents: 500, note: null })).toEqual({ label: { key: "txTypeAllowance" }, cents: 500 });
    expect(historyEntry({ type: "manual_deposit", amount_cents: 2000, note: "  " })).toEqual({ label: { key: "txTypeDeposit" }, cents: 2000 });
  });
});

test.describe("sheets", () => {
  test("stages and Aussehen are a bottom sheet on a phone and the centred dialog elsewhere, here and on /rewards", () => {
    const stages = codeOnly(read("src/components/pocket-money/stages-sheet.tsx"));
    expect(stages).toMatch(/<DialogContent[\s\S]*?\$\{BOTTOM_SHEET\}/);
    expect(stages).not.toContain("<SheetContent");
    for (const page of ["src/app/pocket-money/page.tsx", "src/app/rewards/page.tsx"]) {
      const src = codeOnly(read(page));
      expect(src, page).toMatch(/<DialogContent[\s\S]*?\$\{BOTTOM_SHEET\}[\s\S]*?<CreatureLookEditor/);
      expect(src, page).not.toContain('<SheetContent side="bottom"');
    }
  });
});

test.describe("copy", () => {
  test("the allowance and the goal say the real currency, not a hard-coded €", () => {
    for (const l of LOCALES) {
      expect(messages[l].settings.pocketMoney.allowanceLabel, l).not.toMatch(/€/);
      expect(messages[l].pocketMoney.goalTargetLabel, l).toContain("{currency}");
      expect(messages[l].settings.pocketMoney.allowanceLabel, l).toContain("{currency}");
    }
  });

  test("days are said, not abbreviated, and 1 is tomorrow", () => {
    for (const l of LOCALES) {
      expect(messages[l].pocketMoney.nextAllowanceShort, l).toMatch(/plural/);
      expect(messages[l].settings.pocketMoney.nextAllowanceSummary, l).toMatch(/=1/);
    }
    expect(messages.de.pocketMoney.nextAllowanceShort).not.toMatch(/ T\b/);
  });

  test("editing a goal saves, it does not create", () => {
    const dialog = codeOnly(read("src/components/pocket-money/goal-add-dialog.tsx"));
    expect(dialog).toMatch(/isEditing \? t\("goalSave"\) : t\("createGoal"\)/);
  });

  test("every new string is in all four languages", () => {
    const keys = (o: Record<string, unknown>, prefix = ""): string[] =>
      Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? keys(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`]));
    const fresh = [
      "pocketMoney.historyHeading", "pocketMoney.historyEmpty", "pocketMoney.historyMore", "pocketMoney.historyLoadFailed",
      "pocketMoney.moneyRequestsHeading", "pocketMoney.moneyRequestWithdrawn", "pocketMoney.moneyApproveAria", "pocketMoney.moneyDenyAria",
      "pocketMoney.moneyWithdrawAria", "pocketMoney.moneyRequestApproved", "pocketMoney.moneyRequestDenied", "pocketMoney.moneyDecideNotEnough",
      "pocketMoney.goalRequested", "pocketMoney.goalAlreadyRequested", "pocketMoney.spendSent", "pocketMoney.spendOverBalance",
      "pocketMoney.amountInvalid", "pocketMoney.amountTooLarge", "pocketMoney.amountPreview", "pocketMoney.goalSave",
      "pocketMoney.accountsLoadFailed", "pocketMoney.goalProgressAria", "pocketMoney.noReason",
      "settings.pocketMoney.requestsFor", "settings.pocketMoney.giveMoney", "settings.pocketMoney.payOut", "settings.pocketMoney.bookingNoteLabel",
      "settings.pocketMoney.bookingNotePlaceholder", "settings.pocketMoney.booked", "settings.pocketMoney.undo", "settings.pocketMoney.undone",
      "settings.pocketMoney.undoTooLate", "settings.pocketMoney.save", "settings.pocketMoney.allowanceEmpty",
      "settings.pocketMoney.confirmDeleteWithBalance",
      "pocketMoney.moneyDecideGoalClosed", "pocketMoney.requestsLoadFailed",
      "settings.pocketMoney.errorGoalClosed", "settings.pocketMoney.undoSpent",
    ];
    for (const l of LOCALES) {
      const have = new Set(keys(messages[l]));
      expect(fresh.filter((k) => !have.has(k)), l).toEqual([]);
    }
  });
});

test("the goal's buy button and the stage chip use a colour that exists: there is no --month-primary-foreground", () => {
  // The class compiled to a variable nobody defines, so the text inherited the page's: dark on dark green in light mode.
  const css = readFileSync(join(__dirname, "..", "src/app/globals.css"), "utf8");
  expect(css).not.toContain("--month-primary-foreground");
  for (const f of ["src/components/pocket-money/goal-card.tsx", "src/components/pocket-money/stages-sheet.tsx"]) {
    const src = readFileSync(join(__dirname, "..", f), "utf8");
    expect(src, f).not.toContain("text-month-primary-foreground");
    expect(src, f).toContain("bg-month-primary");
  }
});

// ---------------------------------------------------------------------------
// Review of #883.

/**
 * A database for decideWithdrawalOnce: three tables in memory, the query
 * builder calls the function makes (select/update with eq, in, maybeSingle),
 * and the RPC's answer handed in. Records what it was asked.
 */
function fakeDb(opts: { goalStatus: string; goalDeleted?: boolean; rpc: Record<string, unknown> }) {
  const tables: Record<string, Record<string, unknown>[]> = {
    pocket_money_accounts: [{ id: "acc-1", family_id: "fam-1" }, { id: "acc-x", family_id: "fam-x" }],
    pocket_money_withdrawal_requests: [
      { id: "req-1", account_id: "acc-1", related_goal_id: "goal-1", status: "pending" },
      { id: "req-x", account_id: "acc-x", related_goal_id: "goal-x", status: "pending" },
    ],
    pocket_money_goals: [
      { id: "goal-1", account_id: "acc-1", status: opts.goalStatus, deleted_at: opts.goalDeleted ? "2026-12-11T08:00:00Z" : null },
      { id: "goal-x", account_id: "acc-x", status: "active" },
    ],
  };
  const rpcCalls: unknown[] = [];
  const builder = (table: string) => {
    const filters: ((row: Record<string, unknown>) => boolean)[] = [];
    let patch: Record<string, unknown> | null = null;
    const rows = () => tables[table].filter((r) => filters.every((f) => f(r)));
    const run = () => {
      const hit = rows();
      if (patch) for (const r of hit) Object.assign(r, patch);
      return { data: hit.map((r) => ({ ...r })), error: null };
    };
    const q: Record<string, unknown> = {
      select: () => q,
      update: (p: Record<string, unknown>) => { patch = p; return q; },
      eq: (col: string, v: unknown) => { filters.push((r) => r[col] === v); return q; },
      in: (col: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[col])); return q; },
      is: (col: string, v: unknown) => { filters.push((r) => (r[col] ?? null) === v); return q; },
      maybeSingle: async () => { const { data } = run(); return { data: data[0] ?? null, error: null }; },
      then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, bad),
    };
    return q;
  };
  const client = {
    from: builder,
    rpc: async (_fn: string, args: unknown) => { rpcCalls.push(args); return { data: opts.rpc, error: null }; },
  } as unknown as PocketMoneyClient;
  return { client, tables, rpcCalls };
}

const goalOf = (t: Record<string, Record<string, unknown>[]>, id: string) => t.pocket_money_goals.find((g) => g.id === id)?.status;
const approve = { familyId: "fam-1", requestId: "req-1", decision: "approved" as const, personId: null };

test.describe("S1: a goal already bought is not bought again", () => {
  test("a second request for a bought goal is refused with goal_closed, and nothing is booked", async () => {
    const db = fakeDb({ goalStatus: "bought", rpc: { ok: true, status: "approved" } });
    expect(await decideWithdrawalOnce(db.client, approve)).toEqual({ status: 409, body: { error: "goal_closed" } });
    expect(db.rpcCalls).toHaveLength(0);
  });
  test("an open goal is claimed, then booked", async () => {
    const db = fakeDb({ goalStatus: "ready_to_buy", rpc: { ok: true, status: "approved" } });
    expect((await decideWithdrawalOnce(db.client, approve)).status).toBe(200);
    expect(db.rpcCalls).toHaveLength(1);
    expect(goalOf(db.tables, "goal-1")).toBe("bought");
  });
  test("two approvals of two requests for one goal: the second finds it claimed", async () => {
    const db = fakeDb({ goalStatus: "active", rpc: { ok: true, status: "approved" } });
    db.tables.pocket_money_withdrawal_requests.push({ id: "req-2", account_id: "acc-1", related_goal_id: "goal-1", status: "pending" });
    expect((await decideWithdrawalOnce(db.client, approve)).status).toBe(200);
    expect(await decideWithdrawalOnce(db.client, { ...approve, requestId: "req-2" })).toEqual({ status: 409, body: { error: "goal_closed" } });
    expect(db.rpcCalls).toHaveLength(1);
  });
  test("a goal in the recycle bin is not bought: refused, nothing booked, the goal untouched", async () => {
    const db = fakeDb({ goalStatus: "active", goalDeleted: true, rpc: { ok: true, status: "approved" } });
    expect(await decideWithdrawalOnce(db.client, approve)).toEqual({ status: 409, body: { error: "goal_closed" } });
    expect(db.rpcCalls).toHaveLength(0);
    expect(goalOf(db.tables, "goal-1")).toBe("active");
  });
  test("a decision that fails (not enough money) puts the goal back as it was", async () => {
    const db = fakeDb({ goalStatus: "active", rpc: { ok: false, error: "insufficient_funds" } });
    expect((await decideWithdrawalOnce(db.client, approve)).status).toBe(409);
    expect(goalOf(db.tables, "goal-1")).toBe("active");
  });
  test("a no and another family's request touch no goal", async () => {
    const db = fakeDb({ goalStatus: "bought", rpc: { ok: true, status: "denied" } });
    expect((await decideWithdrawalOnce(db.client, { ...approve, decision: "denied" })).status).toBe(200);
    const other = fakeDb({ goalStatus: "active", rpc: { ok: false, error: "not_found" } });
    expect((await decideWithdrawalOnce(other.client, { ...approve, requestId: "req-x" })).status).toBe(404);
    expect(goalOf(other.tables, "goal-x")).toBe("active");
  });
  test("the route decides through it, and the page and Settings say why", () => {
    const route = codeOnly(read("src/app/api/pocket-money/withdrawal-requests/[id]/route.ts"));
    expect(route).toContain("decideWithdrawalOnce(");
    expect(route).not.toMatch(/\bdecideWithdrawal\(/);
    expect(moneyDecideErrorKey("goal_closed")).toBe("moneyDecideGoalClosed");
    expect(read("src/app/settings/pocket-money/page.tsx")).toContain('raw.includes("goal_closed")');
  });
});

test("S2: the allowance takes whole cents from 0 to the cap, on PATCH and on a new account", () => {
  for (const ok of [0, 1, 750, MAX_AMOUNT_CENTS]) expect(validAllowanceCents(ok), String(ok)).toBe(true);
  for (const bad of [-500, 5.5, 1e12, MAX_AMOUNT_CENTS + 1, "750", null, NaN]) expect(validAllowanceCents(bad), String(bad)).toBe(false);
  const checks: [string, string][] = [
    ["src/app/api/pocket-money/accounts/[id]/route.ts", "update.weekly_allowance_cents = body.weekly_allowance_cents"],
    ["src/app/api/pocket-money/accounts/route.ts", ".insert("],
  ];
  for (const [f, write] of checks) {
    const src = codeOnly(read(f));
    const check = src.indexOf("validAllowanceCents(body.weekly_allowance_cents)");
    expect(check, f).toBeGreaterThan(-1);
    // Checked before the row is written.
    expect(check, f).toBeLessThan(src.indexOf(write));
  }
});

test("S3: no comment says the server stops a ×100 amount; only the field can", () => {
  const routes = [
    "src/app/api/pocket-money/accounts/[id]/transactions/route.ts",
    "src/app/api/pocket-money/goals/[id]/route.ts",
    "src/app/api/pocket-money/accounts/[id]/goals/route.ts",
    "src/app/api/pocket-money/accounts/[id]/withdrawal-requests/route.ts",
  ];
  for (const f of routes) {
    const src = read(f);
    expect(src, f).not.toMatch(/typed ×100[^\n]*stops here|"12,99" stops here/);
  }
  expect(read("src/app/api/pocket-money/accounts/[id]/transactions/route.ts")).toContain("The ×100 comma bug is\n  // fixed in the field (amount-input.ts)");
});

test("N1, N2: the undo window starts when the answer arrived on this device; spent money is said", () => {
  const page = read("src/app/settings/pocket-money/page.tsx");
  expect(page).toContain("canStillUndo(receivedAt, new Date())");
  expect(page).not.toContain("canStillUndo(createdAt");
  expect(page).toContain('code === "insufficient_funds"');
  expect(page).toContain('t("undoSpent")');
});

test("N4, N5, N6: the page asks for waiting and five answered requests, says when they failed, and keeps the history while more loads", () => {
  const page = codeOnly(read("src/app/pocket-money/page.tsx"));
  expect(page).toContain('useWithdrawalRequests(active?.id, "pending")');
  expect(page).toContain('useWithdrawalRequests(active?.id, "decided", 5)');
  expect(page).toContain("failed={requestsFailed}");
  const route = codeOnly(read("src/app/api/pocket-money/accounts/[id]/withdrawal-requests/route.ts"));
  expect(route).toContain('if (status === "decided") q = q.in("status", ["approved", "denied"])');
  expect(route).toContain("ordered.limit(limit)");
  expect(read("src/components/pocket-money/money-requests.tsx")).toContain('t("requestsLoadFailed")');
  expect(read("src/hooks/use-pocket-money-accounts.ts")).toContain("previousQuery?.queryKey[2] === accountId ? previous : undefined");
});

test("N3: the withdraw route says it is the family's, not only the child's", () => {
  expect(read("src/app/api/pocket-money/withdrawal-requests/[id]/withdraw/route.ts")).toContain("It is scoped to the family, not to the child");
});
