import { NextRequest, NextResponse } from "next/server";
import { apiError, logApiError } from "@/lib/api-error";
import { createAdminClient } from "@/lib/db/server";
import { requireSession } from "@/lib/require-session";
import { requireUnlockOrPin } from "@/lib/settings-pin";
import { MAX_TASK_POINTS_LIMIT } from "@/lib/task-points-limit";

export const dynamic = "force-dynamic";

/** How long the PIN entered for a task counts: the screen saves it at once. */
const APPROVED_FOR_MS = 2 * 60_000;

/**
 * POST /api/points/task-approval  body: { points, pin }
 *
 * The settings PIN entered for one task with more points than the family's
 * limit. The screen writes the task itself, straight to the database, which
 * asks for this (migrations/159_task_points_limit.sql). The PIN is checked and
 * limited as everywhere (requireUnlockOrPin) and unlocks nothing: noted is
 * only that this device may give one task up to this many points, within two
 * minutes.
 */
export async function POST(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const body = (await request.json().catch(() => null)) as { points?: unknown; pin?: unknown } | null;
  const points = body?.points;
  if (typeof points !== "number" || !Number.isInteger(points) || points < 1 || points > MAX_TASK_POINTS_LIMIT) {
    return NextResponse.json({ error: "bad_points" }, { status: 400 });
  }
  const locked = await requireUnlockOrPin(auth.session, body?.pin);
  if (locked) return locked;

  const { error } = await createAdminClient()
    .from("device_sessions")
    .update({ task_points_approved: points, task_points_approved_until: new Date(Date.now() + APPROVED_FOR_MS).toISOString() })
    .eq("id", auth.session.sessionId)
    .eq("family_id", auth.session.familyId);
  if (error) {
    await logApiError("points/task-approval", error);
    return apiError("could not note the approval", "internal_error");
  }
  return NextResponse.json({ ok: true });
}
