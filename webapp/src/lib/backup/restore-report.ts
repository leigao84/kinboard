/**
 * What a restore could not bring back, as /api/import answers it and the
 * restore page shows it: one notice per kind, with the real number of things
 * behind it.
 */
export type RestoreNotice =
  /** Rows left out because the row they belong to is not in the backup. */
  | { kind: "rows"; table: string; count: number }
  | { kind: RestoreNoticeKind; count: number };

const KINDS = [
  /** The default calendar is not in the backup. */
  "default_calendar",
  /** Repeating events that came back as single ones (a backup from before the rules were in it). */
  "single_events",
  /** Settings that never travel, such as the PIN. */
  "settings",
  /** Integrations whose credentials were taken out. */
  "reconnect",
  /** Pictures the backup names and does not hold. */
  "pictures",
  /** Photos whose files are neither in the backup nor on this server. */
  "photos",
  /** Pictures in the archive that are not this family's. */
  "pictures_refused",
  /** Photos of a family on this server, restored without being signed in to it. */
  "photos_sign_in",
  /** Photos this server could not hand over. */
  "photos_refused",
  /** Parts of the backup this version does not know. */
  "unknown",
] as const;
export type RestoreNoticeKind = (typeof KINDS)[number];

/** Which page of the app a table's rows are on (the names in messages `nav`); the rest are "other". */
const AREA_OF: Record<string, string> = {
  calendars: "calendar",
  event_series: "calendar",
  events: "calendar",
  todos: "todos",
  todo_point_awards: "todos",
  todo_occurrences: "todos",
  todo_events: "todos",
  shopping_items: "shopping",
  shopping_sync_items: "shopping",
  schedules: "schedule",
  schedule_changes: "schedule",
  birthday_gift_ideas: "birthdays",
  recipe_ingredients: "recipes",
  recipe_tag_assignments: "recipes",
  meal_plan_entries: "meals",
  pocket_money_accounts: "pocketMoney",
  pocket_money_goals: "pocketMoney",
  pocket_money_transactions: "pocketMoney",
  pocket_money_withdrawal_requests: "pocketMoney",
  ledger_sync_mirror: "pocketMoney",
  point_redemptions: "rewards",
  point_purchases: "rewards",
  creatures: "rewards",
};

export type RestoreLine = { kind: "rows"; area: string; count: number } | { kind: RestoreNoticeKind; count: number };

/**
 * The lines to show, from an answer read as untrusted: rows of one page
 * added up, anything unknown left out.
 */
export function restoreLines(notices: unknown): RestoreLine[] {
  const lines: RestoreLine[] = [];
  for (const n of Array.isArray(notices) ? notices : []) {
    const { kind, count, table } = (n ?? {}) as { kind?: unknown; count?: unknown; table?: unknown };
    if (typeof count !== "number" || !(count > 0)) continue;
    if (kind === "rows") {
      const area = (typeof table === "string" && AREA_OF[table]) || "other";
      const same = lines.find((l) => l.kind === "rows" && l.area === area);
      if (same) same.count += count;
      else lines.push({ kind, area, count });
    } else if ((KINDS as readonly unknown[]).includes(kind)) {
      lines.push({ kind: kind as RestoreNoticeKind, count });
    }
  }
  return lines;
}
