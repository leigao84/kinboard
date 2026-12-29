import { NextRequest, NextResponse } from "next/server";
import { readOverdueJobs } from "@/lib/job-runs";
import { requireSession } from "@/lib/require-session";

export const dynamic = "force-dynamic";

/**
 * GET /api/jobs — the scheduled jobs that should have succeeded by now and
 * did not, by name, for Settings → About → Diagnostics; `overdue: null` when
 * that cannot be told. /api/health says only whether there are any: the names
 * show which services a household uses, and it answers anyone.
 */
export async function GET(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;
  return NextResponse.json({ overdue: await readOverdueJobs() });
}
