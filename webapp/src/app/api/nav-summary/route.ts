import { NextRequest, NextResponse } from "next/server";
import { apiError } from "@/lib/api-error";
import { createAdminClient } from "@/lib/db/server";
import { readNavSummary } from "@/lib/nav-summary-read";
import { requireSession } from "@/lib/require-session";

export const dynamic = "force-dynamic";

/** GET /api/nav-summary: what the navigation shows of the signed-in family's data (lib/nav-summary.ts). */
export async function GET(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;
  const summary = await readNavSummary(createAdminClient(), auth.session.familyId);
  return summary ? NextResponse.json(summary) : apiError("could not read the navigation's numbers", "internal_error");
}
