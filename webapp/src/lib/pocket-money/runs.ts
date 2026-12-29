/**
 * The scheduled pocket-money runs and a parent's decision on a withdrawal
 * request, with the database handed in — the cron routes and
 * `/api/pocket-money/withdrawal-requests/{id}` are thin wrappers, and
 * `e2e/pocket-money-runs.spec.ts` drives these with a fake client to pin what
 * each one asks the database to do.
 *
 * An account that fails does not stop the others. Each run counts them as
 * `failed`, which is how a run in which none worked is noticed
 * (lib/job-runs.ts).
 *
 * Every balance change here is one SQL call
 * (`docker/migrations/063_pocket_money_booking.sql`, the allowance's in
 * `134_allowance_pay_days.sql`):
 *
 * - the allowance: `pay_pocket_money_allowance_for()` claims the pay day and
 *   books it in one transaction;
 * - interest: `accrue_pocket_money_interest()` adds to pending as a delta,
 *   once a day; `commit_pocket_money_interest()` books what is pending under
 *   the row lock;
 * - a withdrawal request: `decide_pocket_money_withdrawal()` locks the request,
 *   checks it is still pending, books, and records the decision together.
 */

import { applyDailyAccrual } from "@/lib/pocket-money/interest";
import { allowanceDue, allowanceSchedule } from "@/lib/pocket-money/allowance";
import { familyDateKey, familyTimeZone } from "@/lib/family-time";
import { accruePendingInterest, commitPendingInterest, type RpcClient } from "@/lib/pocket-money/booking";

/** The admin client, as far as these runs use it: table reads and RPCs. */
export type PocketMoneyClient = RpcClient & { from: (table: string) => any };

/**
 * Pay every account whose allowance has fallen due, by its family's calendar:
 * today's pay day, or once for one that passed while the server was off.
 */
export async function processAllowance(client: PocketMoneyClient, now: Date): Promise<{ deposited: number; failed: number } | { error: string }> {
  const { data: accounts, error } = await client
    .from("pocket_money_accounts")
    .select("id, family_id, weekly_allowance_cents, allowance_day_of_week, allowance_interval_days, allowance_month_day, allowance_since, last_allowance_at, last_allowance_due, people!inner(deleted_at)")
    .gt("weekly_allowance_cents", 0)
    // A child in the recycle bin is paid nothing until restored.
    .is("people.deleted_at", null);

  if (error) {
    console.error("[cron/process-allowance] read error:", error);
    return { error: error.message };
  }

  const todayOf = new Map<string, string>();
  let deposited = 0;
  let failed = 0;
  for (const acct of accounts ?? []) {
    // One account that cannot be worked out must not cost the others their pay day.
    try {
      let today = todayOf.get(acct.family_id);
      if (!today) {
        today = familyDateKey(now, await familyTimeZone(acct.family_id, client as unknown as Parameters<typeof familyTimeZone>[1]));
        todayOf.set(acct.family_id, today);
      }
      // Whether a pay day is open is allowanceDue's answer
      // (lib/pocket-money/allowance.ts) — the same rule the "next allowance"
      // date on the widget, /pocket-money and the settings page is worked out
      // with, so the two cannot drift apart.
      const schedule = allowanceSchedule(acct);
      const due = allowanceDue(schedule, today);
      if (!due) continue;

      // Paid and marked paid in one transaction (pay_pocket_money_allowance_for):
      // the pay day is claimed only if last_allowance_at still holds what was
      // read above and no payment was made for it or a later one, and the
      // allowance is booked as a delta in the same call. A failure undoes both,
      // so a retry never pays twice, and a booking made at the same moment is
      // never overwritten.
      const note = schedule.monthDay !== null
        ? "Monthly allowance"
        : schedule.intervalDays === 7 ? "Weekly allowance" : `Allowance (every ${schedule.intervalDays} days)`;
      const { data: paid, error: payErr } = await client.rpc("pay_pocket_money_allowance_for", {
        p_account_id: acct.id,
        p_amount_cents: acct.weekly_allowance_cents,
        // Paid late: the history says for which day.
        p_note: due === today ? note : `${note} for ${due}`,
        p_expected_last: acct.last_allowance_at ?? null,
        p_due: due,
      });
      if (payErr) {
        console.error("[cron/process-allowance] payment error:", payErr.message);
        failed++;
        continue;
      }
      if ((paid as { ok?: unknown } | null)?.ok !== true) continue; // another run paid this day
      deposited++;
    } catch (err) {
      console.error(`[cron/process-allowance] account ${acct.id} skipped:`, err);
      failed++;
    }
  }

  return { deposited, failed };
}

/** Move pending interest into the balance, at most once per ~24 hours per account. */
export async function commitInterest(client: PocketMoneyClient, now: Date): Promise<{ committed: number; failed: number } | { error: string }> {
  // Commit interest *daily* — cron fires hourly, but the per-account
  // 23h dedup guard below restricts to one commit per ~24h window.
  // The legacy `interest_committed_day_of_week` column stays on the
  // table for backwards-compat but is no longer consulted; weekly
  // commits felt like "interest is broken" to parents because accrued
  // cents sat invisible in pending_interest_cents for up to 6 days
  // before showing up in the balance the kid sees.
  const { data: accounts, error } = await client
    .from("pocket_money_accounts")
    .select("id, pending_interest_cents, people!inner(deleted_at)")
    .gt("pending_interest_cents", 0)
    // A child in the recycle bin: what is pending waits for the restore.
    .is("people.deleted_at", null);

  if (error) {
    console.error("[cron/commit-interest] read error:", error);
    return { error: error.message };
  }

  // 23h window — slightly less than a day so an off-by-an-hour re-fire
  // on the same UTC day doesn't double-commit, but the *next* day's
  // run is allowed through.
  const recentSinceIso = new Date(now.getTime() - 23 * 60 * 60 * 1000).toISOString();

  let committed = 0;
  let failed = 0;
  for (const acct of accounts ?? []) {
    const amount = acct.pending_interest_cents;
    if (amount <= 0) continue;

    // At most one commit per ~24h. (The commit itself is one transaction
    // now, so a half-finished earlier run can no longer be what trips this;
    // it stays as the once-a-day limit it also always was.)
    const { count: recentTxnCount } = await client
      .from("pocket_money_transactions")
      .select("id", { count: "exact", head: true })
      .eq("account_id", acct.id)
      .eq("type", "interest")
      .gte("created_at", recentSinceIso);
    if ((recentTxnCount ?? 0) > 0) {
      console.warn(
        `[cron/commit-interest] account ${acct.id} has an interest txn in the last 23h — skipping until tomorrow`,
      );
      continue;
    }

    // The amount is read afresh under the account's row lock and booked as
    // a delta, then exactly that much is taken off pending — all in
    // commit_pocket_money_interest(). The `amount` read above only decides
    // whether to try; a booking or an accrual alongside keeps its part.
    const result = await commitPendingInterest(client, acct.id, "Daily interest");
    if (!result.ok) {
      if (result.error === "failed") console.error("[cron/commit-interest] commit error:", result.message);
      else if (result.error !== "nothing_pending") console.error("[cron/commit-interest] commit refused:", result.error);
      // Nothing pending any more: another run booked it.
      if (result.error !== "nothing_pending") failed++;
      continue;
    }
    committed++;
  }

  return { committed, failed };
}

/** Accrue one day's interest into pending, once per UTC date. */
export async function accrueInterest(
  client: PocketMoneyClient, now: Date,
): Promise<{ updated: number; processed: number; failed: number } | { error: string }> {
  const today = now.toISOString().slice(0, 10); // YYYY-MM-DD UTC

  const { data: accounts, error } = await client
    .from("pocket_money_accounts")
    .select("id, balance_cents, max_balance_eligible_cents, apr_bps, pending_interest_cents, pending_interest_micros, last_accrued_date, people!inner(deleted_at)")
    // A child in the recycle bin earns no interest while there.
    .is("people.deleted_at", null);

  if (error) {
    console.error("[cron/accrue-interest] read error:", error);
    return { error: error.message };
  }

  let updated = 0;
  let failed = 0;
  for (const acct of accounts ?? []) {
    if (acct.last_accrued_date === today) continue; // already done
    // Carry the sub-cent fraction instead of flooring it away each day.
    // Flooring meant any balance under ~EUR 36.50 accrued nothing at all,
    // ever — see migrations/033_pocket_money_interest_carry.sql.
    const { addCents, carryMicros } = applyDailyAccrual({
      balanceCents: acct.balance_cents,
      maxBalanceEligibleCents: acct.max_balance_eligible_cents,
      aprBps: acct.apr_bps,
      carryMicros: acct.pending_interest_micros ?? 0,
    });
    // Added to pending as a delta, once for `today`, by
    // accrue_pocket_money_interest() — never written back as an absolute
    // value read above, which would undo a commit that ran in between.
    const accrued = await accruePendingInterest(client, {
      accountId: acct.id, addCents, carryMicros, today,
    });
    if (!accrued.ok) {
      console.error("[cron/accrue-interest] update error:", accrued.message);
      failed++;
      continue;
    }
    if (!accrued.accrued) continue; // another run accrued today meanwhile
    updated++;
  }

  return { updated, processed: accounts?.length ?? 0, failed };
}

export interface WithdrawalDecision {
  familyId: string;
  requestId: string;
  decision: "approved" | "denied";
  personId: string | null;
}

/**
 * Decide a withdrawal request in one transaction
 * (`decide_pocket_money_withdrawal()`), answered as the route always has:
 * 200 `{ ok: true }`; 404 not found; 409 `already_decided`; 409
 * `insufficient_funds_at_decide_time` (the request is then denied); 400 for a
 * goal that is not on the account or a decider who is not in the family.
 */
export async function decideWithdrawal(
  client: RpcClient, input: WithdrawalDecision,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const { data, error } = await client.rpc("decide_pocket_money_withdrawal", {
    p_family_id: input.familyId,
    p_request_id: input.requestId,
    p_decision: input.decision,
    p_person_id: input.personId,
  });
  if (error) return { status: 500, body: { error: error.message } };
  const answer = data as { ok?: unknown; error?: unknown } | null;
  if (answer?.ok === true) return { status: 200, body: { ok: true } };
  switch (answer?.error) {
    case "not_found": return { status: 404, body: { error: "not found" } };
    case "already_decided": return { status: 409, body: { error: "already_decided" } };
    case "insufficient_funds": return { status: 409, body: { error: "insufficient_funds_at_decide_time" } };
    case "invalid_goal": return { status: 400, body: { error: "the request's goal is not one of this account's goals" } };
    case "invalid_person": return { status: 400, body: { error: "parent_decided_by_person_id is not a person of this family" } };
    default: return { status: 500, body: { error: "unexpected answer from decide_pocket_money_withdrawal" } };
  }
}

/** A goal a request can still buy: what the request route accepts. */
const OPEN_GOAL = ["active", "ready_to_buy"] as const;

/**
 * `decideWithdrawal`, refusing to buy a goal twice.
 *
 * `decide_pocket_money_withdrawal()` checks only that a request's goal is on
 * the account, not that it is still open. So two pending requests for one goal
 * (made from two screens at once, or left from before the request route
 * refused a second) would both book the price when a parent approved both, as
 * long as the balance covered it twice. Before an approval with a goal, the
 * goal is claimed here with a compare-and-set (`status` from what was read to
 * `bought`). The second approval finds it bought and gets 409 `goal_closed`,
 * and two approvals at the same moment cannot both claim it. If the decision
 * then fails (not enough money, decided meanwhile), the goal is put back as
 * it was. No migration: the function stays as it is.
 *
 * Reads are scoped to the family's own accounts, so an id from another family
 * claims nothing and falls through to the function's own 404.
 */
export async function decideWithdrawalOnce(
  client: PocketMoneyClient, input: WithdrawalDecision,
): Promise<{ status: number; body: Record<string, unknown> }> {
  if (input.decision !== "approved") return decideWithdrawal(client, input);

  const { data: accounts, error: accountsError } = await client
    .from("pocket_money_accounts").select("id").eq("family_id", input.familyId);
  if (accountsError) return { status: 500, body: { error: accountsError.message } };
  const accountIds = ((accounts ?? []) as { id: string }[]).map((a) => a.id);
  if (accountIds.length === 0) return decideWithdrawal(client, input);

  const { data: req } = await client
    .from("pocket_money_withdrawal_requests").select("related_goal_id, account_id, status")
    .eq("id", input.requestId).in("account_id", accountIds).maybeSingle();
  const goalId = (req as { related_goal_id?: string | null } | null)?.related_goal_id;
  // No goal, or not this family's: the function answers as it always has.
  if (!req || !goalId || (req as { status?: string }).status !== "pending") return decideWithdrawal(client, input);

  const { data: goal } = await client
    .from("pocket_money_goals").select("status")
    .eq("id", goalId).eq("account_id", (req as { account_id: string }).account_id)
    .is("deleted_at", null).maybeSingle();
  // No live goal of this account (in the recycle bin, or never the account's):
  // there is nothing left to buy, and the function would not notice.
  if (!goal) return { status: 409, body: { error: "goal_closed" } };
  const was = (goal as { status: string }).status;
  if (!(OPEN_GOAL as readonly string[]).includes(was)) return { status: 409, body: { error: "goal_closed" } };

  const { data: claimed, error: claimError } = await client
    .from("pocket_money_goals").update({ status: "bought" })
    .eq("id", goalId).eq("status", was).is("deleted_at", null).select("id");
  if (claimError) return { status: 500, body: { error: claimError.message } };
  if (!claimed || (claimed as unknown[]).length === 0) return { status: 409, body: { error: "goal_closed" } };

  const result = await decideWithdrawal(client, input);
  if (result.status !== 200) {
    await client.from("pocket_money_goals").update({ status: was }).eq("id", goalId).eq("status", "bought");
  }
  return result;
}
