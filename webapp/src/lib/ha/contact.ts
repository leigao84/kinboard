/**
 * When each family's Home Assistant last gave a good answer.
 *
 * Known exactly in memory, and kept in the database
 * (migrations/161_home_assistant_contact.sql) every CONTACT_SAVE_MS and when
 * the contact is lost, so a restart of the server during an outage does not
 * forget it. Whoever talks to Home Assistant says so here: the shared
 * snapshot, the live connection, the settings page's check and a service call.
 *
 * A refused token is no contact: Home Assistant answered, but nothing was read.
 *
 * Nothing here throws. It is a note for a line of text, never a reason for a
 * reading to fail.
 */

import { createAdminClient } from "@/lib/db/server";

export const CONTACT_SAVE_MS = 5 * 60_000;
/** After a failed save. The live connection notes every message of a busy house, so the next one must not try again at once. */
export const CONTACT_RETRY_MS = 60_000;

interface Entry {
  at: number;
  /** The time last written to the database, 0 while none was. */
  savedAt: number;
  /** The time last handed to the database, whether or not it took it. */
  triedAt: number;
}

export interface ContactStore {
  save: (familyId: string, at: number) => Promise<void>;
  load: (familyId: string) => Promise<number | null>;
  remove: (familyId: string) => Promise<void>;
}

const database: ContactStore = {
  async save(familyId, at) {
    const { error } = await createAdminClient()
      .from("home_assistant_contact")
      .upsert({ family_id: familyId, reached_at: new Date(at).toISOString() }, { onConflict: "family_id" });
    if (error) throw new Error(error.message);
  },
  async load(familyId) {
    const { data, error } = await createAdminClient()
      .from("home_assistant_contact")
      .select("reached_at")
      .eq("family_id", familyId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const at = Date.parse(data?.reached_at ?? "");
    return Number.isNaN(at) ? null : at;
  },
  async remove(familyId) {
    const { error } = await createAdminClient().from("home_assistant_contact").delete().eq("family_id", familyId);
    if (error) throw new Error(error.message);
  },
};

const g = globalThis as { __tiedenwerkHaContact?: Map<string, Entry> };
const known: Map<string, Entry> = (g.__tiedenwerkHaContact ??= new Map());

function save(familyId: string, entry: Entry, store: ContactStore): Promise<void> {
  const before = entry.savedAt;
  entry.savedAt = entry.triedAt = entry.at;
  return store.save(familyId, entry.at).catch(() => {
    // Tried again with an answer CONTACT_RETRY_MS later.
    entry.savedAt = before;
  });
}

/** Home Assistant has just answered this family. */
export function noteHaContact(familyId: string, at: number = Date.now(), store: ContactStore = database): void {
  const entry = known.get(familyId) ?? { at: 0, savedAt: 0, triedAt: 0 };
  known.set(familyId, entry);
  if (at > entry.at) entry.at = at;
  if (entry.at - entry.savedAt >= CONTACT_SAVE_MS && entry.at - entry.triedAt >= CONTACT_RETRY_MS) void save(familyId, entry, store);
}

/** It has stopped answering: the exact time of the last answer goes to the database. */
export function haContactLost(familyId: string, store: ContactStore = database): void {
  const entry = known.get(familyId);
  // Once per last answer: a page that keeps asking during the outage does not repeat it.
  if (entry && entry.at > entry.triedAt) void save(familyId, entry, store);
}

/** Home Assistant was disconnected in Settings: the next one starts without a past. */
export async function forgetHaContact(familyId: string, store: ContactStore = database): Promise<void> {
  known.delete(familyId);
  await store.remove(familyId).catch(() => undefined);
}

/** Epoch ms of the last good answer, or null when none is known. */
export async function haLastReached(familyId: string, store: ContactStore = database): Promise<number | null> {
  const here = known.get(familyId)?.at;
  if (here) return here;
  return store.load(familyId).catch(() => null);
}
