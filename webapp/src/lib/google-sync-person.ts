import type { createAdminClient } from "@/lib/db/server";
import type { calendar_v3 } from "@/lib/google-apis";
import { jsonObject } from "@/lib/db/json";
import {
  matchPersonForEvent,
  type PersonMappingRule,
  type PersonNameCandidate,
} from "@/lib/calendar-person-matcher";

/**
 * Who a synced Google event is for.
 *
 * Tiedenwerk writes the assignee into the event's private extended property
 * `person_id` (the screens via /api/google/events, assistants via the
 * Integration API), and sync reads it back. But the property lives in
 * Google, where Tiedenwerk does not control it: anyone who can edit a shared
 * Google calendar can set it, and two families connected to the same
 * calendar each read what the other wrote. The `events.person_id` foreign
 * key only checks that the person exists *somewhere*, so an unchecked value
 * put another family's person on this family's event. Now it is used only
 * when it names one of this family's people who is not in the recycle bin;
 * anything else is ignored and the event is assigned as if the property
 * were absent: the calendar's own person, then the mapping rules, then —
 * when the caller passes the family's people — a name written in the
 * title itself (see matchPersonByName in lib/calendar-person-matcher.ts).
 * The ICS and CalDAV paths resolve the same way through the matcher:
 * their own calendar person, the rules, then the title's name.
 */

type Db = ReturnType<typeof createAdminClient>;

/** Ids of the family's people who are not in the recycle bin. Throws on a database error. */
export async function familyPersonIds(db: Db, familyId: string): Promise<Set<string>> {
  const { data, error } = await db
    .from("people")
    .select("id")
    .eq("family_id", familyId)
    .is("deleted_at", null);
  if (error) throw error;
  return new Set(((data ?? []) as { id: string }[]).map((p) => p.id));
}

/**
 * The family's people who are not in the recycle bin, with their names —
 * the candidates the title name-matching fallback chooses between.
 * Throws on a database error.
 */
export async function familyMembers(db: Db, familyId: string): Promise<PersonNameCandidate[]> {
  const { data, error } = await db
    .from("people")
    .select("id, name")
    .eq("family_id", familyId)
    .is("deleted_at", null)
    // The matcher breaks a tie by this order, so it has to be stable or a
    // re-sync could recolour an event; created_at is the app's own order.
    .order("created_at")
    .order("id");
  if (error) throw error;
  return ((data ?? []) as { id: string; name: string }[]).map((p) => ({ id: p.id, name: p.name }));
}

/**
 * The family's rules for whom an event is for. They live on the
 * `google_calendar` settings key for historical reasons (the rule editor
 * shipped with the Google integration); the ICS and CalDAV syncs share them.
 * No row means no rules. Throws on a database error: taken for "no rules", it
 * would take the person off every event that got one from a rule.
 */
export async function familyMappingRules(db: Db, familyId: string): Promise<PersonMappingRule[]> {
  const { data, error } = await db
    .from("settings")
    .select("value")
    .eq("family_id", familyId)
    .eq("key", "google_calendar")
    .maybeSingle();
  if (error) throw new Error(`Could not read the person rules: ${error.message}`);
  // The Google settings page writes mapping_rules as PersonMappingRule[];
  // read back unvalidated, as before.
  return (jsonObject(data?.value)?.mapping_rules ?? []) as unknown as PersonMappingRule[];
}

/**
 * The person of this family an event names on Google. An id from before a
 * restore, of somebody in the recycle bin or of another family on the same
 * calendar is nobody's choice: undefined, as when none is named.
 */
export function familyPersonOnGoogle(fromGoogle: unknown, familyPeople: ReadonlySet<string>): string | undefined {
  return typeof fromGoogle === "string" && familyPeople.has(fromGoogle) ? fromGoogle : undefined;
}

export function syncedEventPersonId(args: {
  /** `extendedProperties.private.person_id` as Google returned it. */
  fromGoogle: unknown;
  familyPeople: Set<string>;
  calendarPersonId: string | undefined;
  title: string | null | undefined;
  mappingRules: PersonMappingRule[];
  /** The family's people, for the title name-matching fallback. */
  people?: PersonNameCandidate[];
}): string | undefined {
  const { fromGoogle, familyPeople, calendarPersonId, title, mappingRules, people } = args;
  const named = familyPersonOnGoogle(fromGoogle, familyPeople);
  if (named) return named;
  if (calendarPersonId) return calendarPersonId;
  return matchPersonForEvent(title ?? "", mappingRules, people) || undefined;
}

/** Google's private extended property carrying the assignee. */
export function googlePersonProperty(personId: string | null): calendar_v3.Schema$Event["extendedProperties"] {
  return { private: { person_id: personId ?? "" } };
}
