import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/db/server";
import { familyIdFrom } from "@/lib/family-scope";
import { familyMatchesSession, requireSession } from "@/lib/require-session";
import { apiError, logApiError } from "@/lib/api-error";

export const dynamic = "force-dynamic";

interface ReorderItem {
  id: string;
  position: number;
}

// POST /api/tickers/reorder  body: { items: [{id, position}, ...] }
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { items?: (ReorderItem | null)[]; family_id?: string } | null;
  const items = body?.items;
  if (!Array.isArray(items) || items.length === 0) {
    return NextResponse.json({ error: "items[] required" }, { status: 400 });
  }

  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  // Without this the route updated any row whose id was supplied, using
  // the service-role client — so a caller who knew a ticker's UUID could
  // reorder another family's watchlist. RLS is off, so the filter here is
  // the only thing standing between the two.
  const familyId = familyIdFrom(request, body ?? {});
  if (!familyId) {
    return NextResponse.json({ error: "family_id required" }, { status: 400 });
  }

  if (!familyMatchesSession(auth.session, familyId)) {
    return NextResponse.json({ error: "not authenticated" }, { status: 401 });
  }

  const db = createAdminClient();

  let updated = 0;
  for (const item of items) {
    if (!item?.id || !Number.isSafeInteger(item.position)) continue;
    const { error } = await db
      .from("tickers")
      .update({ position: item.position })
      .eq("id", item.id)
      .eq("family_id", familyId);
    if (error) {
      await logApiError("tickers/reorder", error);
      return apiError("could not save the order", "internal_error");
    }
    updated++;
  }

  return NextResponse.json({ ok: true, updated });
}
