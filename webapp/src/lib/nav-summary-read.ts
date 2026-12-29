import { logApiError } from "@/lib/api-error";
import type { DbClient } from "@/lib/db/postgrest";
import { TASK_COLUMNS, type NavSummary } from "@/lib/nav-summary";
import { isRecurring, type RecurringFields } from "@/lib/todo-recurrence";

/**
 * A family's NavSummary, read with the server's own client. That client is
 * not held to the row policies, so the family, the recycle bin and what
 * belongs to a person in it are left out by hand, as the policies do. Null
 * when nothing at all could be read.
 */
export async function readNavSummary(db: DbClient, familyId: string): Promise<NavSummary | null> {
  const only = { count: "exact", head: true } as const;

  // One table that cannot be read leaves its own number unknown, not the whole navigation.
  let failures = 0;
  const seen = async <T>(what: string, read: PromiseLike<T & { error: unknown }>): Promise<T | null> => {
    const answer = await read;
    if (!answer.error) return answer;
    failures += 1;
    await logApiError(`nav-summary ${what}`, answer.error);
    return null;
  };
  const count = async (what: string, read: PromiseLike<{ count: number | null; error: unknown }>) => (await seen(what, read))?.count ?? null;

  const reads = [
    count("subjects", db.from("subjects").select("id", only).eq("family_id", familyId).is("deleted_at", null)),
    count("schedules", db.from("schedules").select("id, people!inner(id)", only).eq("family_id", familyId).is("people.deleted_at", null)),
    count(
      "creatures",
      db.from("creatures").select("person_id, people!inner(id)", only).eq("family_id", familyId).eq("enabled", true).is("people.deleted_at", null),
    ),
    count("tickers", db.from("tickers").select("id", only).eq("family_id", familyId)),
    count("vehicles", db.from("vehicles").select("id", only).eq("family_id", familyId)),
    count("media_players", db.from("media_players").select("id", only).eq("family_id", familyId)),
    count(
      "pocket_money_accounts",
      db.from("pocket_money_accounts").select("id, people!inner(id)", only).eq("family_id", familyId).is("people.deleted_at", null),
    ),
    count(
      "pocket_money_withdrawal_requests",
      db
        .from("pocket_money_withdrawal_requests")
        .select("id, pocket_money_accounts!inner(id, people!inner(id))", only)
        .eq("status", "pending")
        .eq("pocket_money_accounts.family_id", familyId)
        .is("pocket_money_accounts.people.deleted_at", null),
    ),
    count(
      "point_redemptions",
      db.from("point_redemptions").select("id, people!inner(id)", only).eq("family_id", familyId).eq("status", "pending").is("people.deleted_at", null),
    ),
  ] as const;
  const [counts, todos, birthdays, people] = await Promise.all([
    Promise.all(reads),
    seen("todos", db.from("todos").select(TASK_COLUMNS).eq("family_id", familyId).is("deleted_at", null).not("completed", "is", true)),
    seen("birthdays", db.from("birthdays").select("id, name, date, person_id, year_known").eq("family_id", familyId).is("deleted_at", null)),
    seen("people", db.from("people").select("id, name, birth_date").eq("family_id", familyId).is("deleted_at", null).not("birth_date", "is", null)),
  ]);
  if (failures === reads.length + 3) return null;

  const [subjects, schedules, creatures, tickers, vehicles, mediaPlayers, pocketMoneyAccounts, pendingWithdrawals, pendingRedemptions] = counts;
  const open = (todos?.data ?? []) as unknown as RecurringFields[];
  const repeating = open.filter(isRecurring);
  return {
    subjects,
    schedules,
    creatures,
    tickers,
    vehicles,
    mediaPlayers,
    pocketMoneyAccounts,
    pendingWithdrawals,
    pendingRedemptions,
    openTasks: todos ? open.length - repeating.length : null,
    repeatingTasks: todos ? repeating : null,
    birthdays: (birthdays?.data ?? null) as NavSummary["birthdays"],
    members: (people?.data ?? null) as NavSummary["members"],
  };
}
