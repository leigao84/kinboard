import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/db/server";
import { logApiError } from "@/lib/api-error";
import { requireSession } from "@/lib/require-session";
import { requireSettingsUnlock } from "@/lib/settings-pin";
import { undoAllowedOnServer } from "@/lib/pocket-money/money-page";
import { isUuid } from "@/lib/uuid";

export const dynamic = "force-dynamic";

// The reversal function and the family's accounts read untyped, as in the integration route.
type Db = any;

/**
 * POST /api/pocket-money/transactions/[id]/undo
 *
 * "Rückgängig" in the toast after a parent's booking in Settings →
 * Taschengeld: within 10 seconds (and a few more for the tap to arrive,
 * lib/pocket-money/money-page.ts) the booking goes as if it had not been
 * made. After that a mistake is fixed with a counter-booking, which the
 * history shows.
 *
 * A parent's action, so it needs the settings unlock, like the booking. The
 * transaction must be on an account of the session's family, and the
 * reversal is reverse_pocket_money_transaction() with manual_only: only a
 * hand-made deposit or withdrawal (never an allowance, interest, a goal's or
 * an approved request's), never below zero, under the account's row lock,
 * once -- a second tap finds the row gone (404).
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;
  const locked = await requireSettingsUnlock(auth.session);
  if (locked) return locked;
  if (!isUuid(id)) return NextResponse.json({ error: "not found" }, { status: 404 });

  const db: Db = createAdminClient();
  const familyId = auth.session.familyId;
  const { data: accounts, error: accountsError } = await db.from("pocket_money_accounts").select("id").eq("family_id", familyId);
  if (accountsError) {
    await logApiError("pocket-money/transactions/[id]/undo accounts", accountsError);
    return NextResponse.json({ error: "could not undo the booking" }, { status: 500 });
  }
  const accountIds = ((accounts ?? []) as { id: string }[]).map((a) => a.id);
  if (accountIds.length === 0) return NextResponse.json({ error: "not found" }, { status: 404 });

  const { data: tx, error: txError } = await db
    .from("pocket_money_transactions")
    .select("id, account_id, created_at")
    .eq("id", id)
    .in("account_id", accountIds)
    .maybeSingle();
  if (txError) {
    await logApiError("pocket-money/transactions/[id]/undo read", txError);
    return NextResponse.json({ error: "could not undo the booking" }, { status: 500 });
  }
  if (!tx) return NextResponse.json({ error: "not found" }, { status: 404 });

  if (!undoAllowedOnServer(tx.created_at as string, new Date())) {
    return NextResponse.json({ error: "too_late" }, { status: 409 });
  }

  const { data, error } = await db.rpc("reverse_pocket_money_transaction", {
    p_family_id: familyId,
    p_transaction_id: id,
    p_manual_only: true,
  });
  if (error) {
    await logApiError("pocket-money/transactions/[id]/undo reverse", error);
    return NextResponse.json({ error: "could not undo the booking" }, { status: 500 });
  }
  const answer = data as { ok?: boolean; error?: string; balance_cents?: number } | null;
  if (answer?.ok) return NextResponse.json({ ok: true, balance_cents: answer.balance_cents });
  switch (answer?.error) {
    case "not_found": return NextResponse.json({ error: "not found" }, { status: 404 });
    // Spent meanwhile: taking the deposit back would go below zero.
    case "insufficient_funds": return NextResponse.json({ error: "insufficient_funds" }, { status: 409 });
    case "not_reversible":
    case "ledger_sync": return NextResponse.json({ error: "not_reversible" }, { status: 409 });
    default: return NextResponse.json({ error: "could not undo the booking" }, { status: 500 });
  }
}
