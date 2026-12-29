import type { createAdminClient } from "@/lib/db/server";
import { RULES } from "@/lib/attention/rules";

/**
 * Rows the app wrote for itself, that no screen shows and nothing reads any
 * more, removed after a while. Swept once a night with the recycle bin
 * (api/cron/purge-recycle-bin).
 *
 * Only two kinds: hints the evaluator raised and resolved, and sign-ins that
 * ended. Messages, timers, the task history and what was asked of an
 * assistant are the family's own record: purge_family_history()
 * (migrations/154_family_history_retention.sql) says when those go.
 */
export const RESOLVED_HINT_DAYS = 90;
export const ENDED_SESSION_DAYS = 30;

const daysAgo = (now: Date, days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();

export interface HistoryPurge {
  hints: number;
  sessions: number;
  /** What could not be swept; the rest was. */
  errors: string[];
}

export async function purgeTechnicalHistory(
  db: ReturnType<typeof createAdminClient>,
  now: Date = new Date(),
): Promise<HistoryPurge> {
  const errors: string[] = [];

  // A `once` rule's answer holds for good, and is read from these rows
  // (attention/runner.ts), so that rule's hints stay.
  const once = RULES.filter((r) => r.once).map((r) => `"${r.id}"`);
  let resolved = db
    .from("attention_items")
    .delete({ count: "exact" })
    .lt("resolved_at", daysAgo(now, RESOLVED_HINT_DAYS));
  if (once.length > 0) resolved = resolved.not("rule_id", "in", `(${once.join(",")})`);
  const hints = await resolved;
  if (hints.error) errors.push(`attention_items: ${hints.error.message}`);

  // A session that is gone answers as a revoked or expired one does: ended.
  const cutoff = daysAgo(now, ENDED_SESSION_DAYS);
  const sessions = await db
    .from("device_sessions")
    .delete({ count: "exact" })
    .or(`revoked_at.lt."${cutoff}",expires_at.lt."${cutoff}"`);
  if (sessions.error) errors.push(`device_sessions: ${sessions.error.message}`);

  return { hints: hints.count ?? 0, sessions: sessions.count ?? 0, errors };
}
