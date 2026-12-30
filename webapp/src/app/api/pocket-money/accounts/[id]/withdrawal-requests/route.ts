import { NextRequest, NextResponse } from "next/server";
import { apiError, logApiError } from "@/lib/api-error";
import { createAdminClient } from "@/lib/db/server";
import type { PocketMoneyWithdrawalRequestInsert } from "@/types/database";
import type { WithdrawalStatus } from "@/lib/pocket-money/types";
import { familyIdFrom, accountInFamily } from "@/lib/family-scope";
import { familyMatchesSession, requireSession } from "@/lib/require-session";
import { validCents } from "@/lib/pocket-money/amount-input";

/** "Wofür?" on a child's request. */
const MAX_REASON_LENGTH = 200;

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const status = request.nextUrl.searchParams.get("status");

  const db = createAdminClient();

  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  // The account must belong to the caller's family. RLS is off, so this
  // check is the boundary — see lib/family-scope.
  const familyId = familyIdFrom(request);
  if (!familyId) {
    return NextResponse.json({ error: "family_id required" }, { status: 400 });
  }

  if (!familyMatchesSession(auth.session, familyId)) {
    return NextResponse.json({ error: "not authenticated" }, { status: 401 });
  }

  if (!(await accountInFamily(db, id, familyId))) {
    // Same answer as "doesn't exist", so ids can't be probed.
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  let q = db
    .from("pocket_money_withdrawal_requests")
    .select("*")
    .eq("account_id", id);
  // "decided": approved or denied, for the page's short list of answers.
  // Otherwise not checked against the three statuses: an unknown one matches
  // no row and the list comes back empty, as it always has.
  if (status === "decided") q = q.in("status", ["approved", "denied"]);
  else if (status) q = q.eq("status", status as WithdrawalStatus);
  // The newest `limit` (1 to 200); none means all, as before. The page asks
  // for 5 answered ones rather than every request the account ever had.
  const limitParam = Number(request.nextUrl.searchParams.get("limit"));
  const limit = Number.isInteger(limitParam) && limitParam >= 1 ? Math.min(limitParam, 200) : null;
  // Answered ones newest answer first; the rest newest asked first.
  const ordered = status === "decided"
    ? q.order("parent_decided_at", { ascending: false, nullsFirst: false })
    : q.order("created_at", { ascending: false });
  const { data, error } = await (limit === null ? ordered : ordered.limit(limit));

  if (error) {
    await logApiError("pocket-money/accounts/[id]/withdrawal-requests GET", error);
    return apiError("could not load the withdrawal requests", "internal_error");
  }
  return NextResponse.json({ requests: data ?? [] });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: accountId } = await params;
  const body = (await request.json()) as Partial<PocketMoneyWithdrawalRequestInsert> & { family_id?: string };

  const amountCents = body.amount_cents;
  if (!validCents(amountCents)) {
    return NextResponse.json(
      { error: "positive integer amount_cents within the limit required" },
      { status: 400 },
    );
  }
  if (body.reason != null && (typeof body.reason !== "string" || body.reason.length > MAX_REASON_LENGTH)) {
    return NextResponse.json({ error: "reason must be text of at most 200 characters" }, { status: 400 });
  }

  const db = createAdminClient();

  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  // The account must belong to the caller's family. RLS is off, so this
  // check is the boundary — see lib/family-scope.
  const familyId = familyIdFrom(request, body);
  if (!familyId) {
    return NextResponse.json({ error: "family_id required" }, { status: 400 });
  }

  if (!familyMatchesSession(auth.session, familyId)) {
    return NextResponse.json({ error: "not authenticated" }, { status: 401 });
  }

  if (!(await accountInFamily(db, accountId, familyId))) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  // A request can only be for one of this account's own goals, still open:
  // approving it marks that goal bought, and the booking refuses any other goal.
  if (body.related_goal_id) {
    const { data: goal, error: goalErr } = await db
      .from("pocket_money_goals")
      .select("id")
      .eq("id", body.related_goal_id)
      .eq("account_id", accountId)
      .in("status", ["active", "ready_to_buy"])
      .is("deleted_at", null)
      .maybeSingle();
    if (goalErr || !goal) {
      return NextResponse.json({ error: "related_goal_id is not an open goal of this account" }, { status: 400 });
    }
    // One waiting request per goal: a double tap on "Das kannst du dir
    // kaufen!" must not leave two, which could both be approved. The screen
    // drops the second tap; this refuses a second request from another screen,
    // or one that got past it. It is a read before the insert, not a lock: two
    // screens in the same instant can still both get through. The approval
    // is what makes that harmless: decideWithdrawalOnce refuses to buy a goal
    // that is already bought (409 goal_closed).
    const { data: waiting, error: waitingErr } = await db
      .from("pocket_money_withdrawal_requests")
      .select("id")
      .eq("account_id", accountId)
      .eq("related_goal_id", body.related_goal_id)
      .eq("status", "pending")
      .limit(1);
    if (waitingErr) {
      await logApiError("pocket-money/accounts/[id]/withdrawal-requests POST (waiting)", waitingErr);
      return apiError("could not save the withdrawal request", "internal_error");
    }
    if ((waiting ?? []).length > 0) {
      return NextResponse.json({ error: "already_requested" }, { status: 409 });
    }
  }

  const { data, error } = await db
    .from("pocket_money_withdrawal_requests")
    .insert({
      account_id: accountId,
      amount_cents: amountCents,
      reason: typeof body.reason === "string" ? body.reason.trim() : "",
      related_goal_id: body.related_goal_id ?? null,
    })
    .select()
    .single();

  if (error) {
    await logApiError("pocket-money/accounts/[id]/withdrawal-requests POST", error);
    return apiError("could not save the withdrawal request", "internal_error");
  }
  return NextResponse.json({ request: data }, { status: 201 });
}
