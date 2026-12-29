/**
 * The browser's half of the live connection to Home Assistant: the changes
 * the server sends over GET /api/realtime, laid over the family's one reading
 * (`["ha-states", familyId]`, hooks/use-ha-states.ts).
 *
 * The reading says where the server stood when it was answered (`live`); each
 * message says where it stands now. So a change that overtakes a reading
 * still on its way is not lost under it, and a missing message is noticed and
 * read again rather than guessed at.
 */

import type { HaLiveDelta, HaLivePosition, HaLiveStatus } from "@/lib/ha/live/messages";
import type { HAEntity } from "@/types/home-assistant";

/** The family's answer, as it sits in the query cache. */
export interface HaSnapshot {
  byId: Map<string, HAEntity>;
  fetchedAt: string;
  live?: HaLivePosition;
}

/** Longer than any reading is under way. */
const KEEP = 100;

/** The last messages, oldest first. */
let recent: HaLiveDelta[] = [];

/** Null: the reading in hand and the messages do not join up; it has to be read again. */
export function withChanges(snapshot: HaSnapshot): HaSnapshot | null {
  const from = snapshot.live;
  const last = recent.at(-1);
  if (!last) return snapshot;
  if (!from || from.link !== last.link) return null;
  const newer = recent.filter((d) => d.seq > from.seq);
  if (newer.length === 0) return snapshot;
  if (newer[0].seq !== from.seq + 1) return null;
  const byId = new Map(snapshot.byId);
  for (const delta of newer) {
    for (const entity of delta.entities) byId.set(entity.entity_id, entity);
    for (const id of delta.removed) byId.delete(id);
  }
  return { byId, fetchedAt: last.at, live: { link: last.link, seq: last.seq } };
}

/** Takes a message in; `joined` is false when one before it is missing. */
export function rememberDelta(delta: HaLiveDelta): { joined: boolean } {
  const last = recent.at(-1);
  const joined = !last || (last.link === delta.link && last.seq + 1 === delta.seq);
  recent = joined ? [...recent.slice(1 - KEEP), delta] : [delta];
  return { joined };
}

/** The connection is new, or gone: what came before it is of no use. */
export function forgetDeltas(): void {
  recent = [];
}

export function parseLive<T extends HaLiveStatus | HaLiveDelta>(data: string): T | null {
  try {
    const value = JSON.parse(data) as T | null;
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}
