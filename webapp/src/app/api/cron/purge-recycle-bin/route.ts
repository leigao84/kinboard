import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/db/server";
import { requireCronAuth } from "@/lib/cron-auth";
import { recordJobRun } from "@/lib/job-runs";
import { sweepFilesNow } from "@/lib/files/sweep-db";
import { sweepReport } from "@/lib/files/sweep";
import { purgeTechnicalHistory } from "@/lib/technical-history";

export const dynamic = "force-dynamic";

/**
 * Empties the recycle bin of everything past its family's retention window.
 *
 * The work is a single `purge_expired()` call rather than a delete per table,
 * because a purge has to run with `kinboard.hard_delete` set for its whole
 * transaction — otherwise each cascaded child hits its own soft-delete trigger,
 * survives, and is left pointing at a parent that no longer exists. PostgREST
 * cannot set a transaction-local GUC, so the sweep lives in the database. It
 * reads `settings.recycle_bin.retentionDays` per family; 0 means keep forever.
 */
export async function POST(request: NextRequest) {
  const denied = await requireCronAuth(request);
  if (denied) return denied;
  return recordJobRun("purge-recycle-bin", () => run());
}

async function run(): Promise<Response> {
  const db = createAdminClient();

   
  const { data, error } = await db.rpc("purge_expired");
  if (error) {
    console.error("[purge-recycle-bin] purge_expired failed:", error);
    return NextResponse.json({ error: "Purge failed" }, { status: 500 });
  }

  const purged = typeof data === "number" ? data : 0;
  if (purged > 0) {
    console.log(`[purge-recycle-bin] purged ${purged} expired row(s)`);
  }

  // The task log (#341) rides along: like the bin, its retention is a
  // family's own setting about its own data -- `task_log.retentionDays`,
  // 90 by default, 0 for good -- applied by one nightly sweep.
  const { data: eventsData, error: eventsError } = await db.rpc("purge_todo_events");
  if (eventsError) {
    // Logged, not fatal: the bin was emptied, and failing the job would hide that.
    console.error("[purge-recycle-bin] purge_todo_events failed:", eventsError);
  }
  const purgedEvents = typeof eventsData === "number" ? eventsData : 0;
  if (purgedEvents > 0) {
    console.log(`[purge-recycle-bin] purged ${purgedEvents} task log entr${purgedEvents === 1 ? "y" : "ies"}`);
  }

  // What the family is done with: read messages, finished timers, answered
  // assistant requests, one-day changes to the timetable, and the task days
  // older than the log just swept
  // (migrations/157_schedule_changes_follow.sql). Logged, not fatal.
  const { data: familyData, error: familyError } = await db.rpc("purge_family_history");
  if (familyError) console.error("[purge-recycle-bin] purge_family_history failed:", familyError);
  const done = (familyData ?? {}) as { messages?: number; timers?: number; requests?: number; task_days?: number; lesson_changes?: number };
  const purgedFamily = (done.messages ?? 0) + (done.timers ?? 0) + (done.requests ?? 0) + (done.task_days ?? 0) + (done.lesson_changes ?? 0);
  if (purgedFamily > 0) {
    console.log(`[purge-recycle-bin] purged ${done.messages} read message(s), ${done.timers} finished timer(s), ${done.requests} assistant request(s), ${done.task_days} task day(s) and ${done.lesson_changes ?? 0} one-day lesson change(s)`);
  }

  // Events of subscribed calendars that are over for two years
  // (migrations/158_calendar_history.sql). Logged, not fatal.
  const { data: oldEvents, error: calendarError } = await db.rpc("purge_calendar_history");
  if (calendarError) console.error("[purge-recycle-bin] purge_calendar_history failed:", calendarError);
  const purgedEventsOld = typeof oldEvents === "number" ? oldEvents : 0;
  if (purgedEventsOld > 0) console.log(`[purge-recycle-bin] purged ${purgedEventsOld} subscribed event(s) older than two years`);

  // Resolved hints and ended sign-ins, which nothing shows. Logged, not fatal.
  const history = await purgeTechnicalHistory(db);
  for (const error of history.errors) console.error("[purge-recycle-bin] history not purged:", error);
  if (history.hints + history.sessions > 0) {
    console.log(`[purge-recycle-bin] purged ${history.hints} resolved hint(s) and ${history.sessions} ended sign-in(s)`);
  }

  // Stored files no row names any more (#705), in two phases
  // (lib/files/sweep.ts): after the purge, so a picture whose row has just
  // left the bin is written down tonight and removed a night later if
  // nothing names it by then. Logged, not fatal, like the task log; a run
  // that fails or refuses removes nothing.
  let filesRemoved = 0;
  try {
    const swept = await sweepFilesNow();
    if (swept) {
      for (const [level, line] of sweepReport(swept, Date.now())) console[level](`[purge-recycle-bin] ${line}`);
    }
    if (swept) filesRemoved = swept.removed;
  } catch (err) {
    console.error("[purge-recycle-bin] file sweep skipped, nothing removed:", err instanceof Error ? err.message : err);
  }
  return NextResponse.json({ purged, purged_task_log: purgedEvents, purged_history: history.hints + history.sessions, purged_family_history: purgedFamily, purged_calendar_history: purgedEventsOld, files_removed: filesRemoved });
}
