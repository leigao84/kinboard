import type { DbClient } from "@/lib/db/postgrest";
import type { DAVClient } from "tsdav";
import {
  CaldavConflictError,
  CaldavHttpError,
  createCaldavEvent,
  updateCaldavEvent,
  type CaldavCalendarAddress,
} from "@/lib/caldav-client";
import {
  buildCaldavCalendarObject,
  caldavExternalId,
  CaldavObjectError,
  caldavUidForRow,
  caldavUidFromExternalId,
  isRecurrenceInstance,
  parseCaldavCalendarObject,
  patchCaldavCalendarObject,
} from "@/lib/caldav-serialize";
import type { ExportEvent } from "@/lib/ics-export";
import {
  columnsOf,
  listUnsentEvents,
  markNotSent,
  markSent,
  mergeUnsent,
  mergedRow,
  sentValues,
  UNSENT_FIELDS,
  type MergedChange,
  type SendResult,
  type SentFields,
  type UnsentError,
  type UnsentEvent,
} from "@/lib/event-unsent";

/**
 * Sending a change that is noted as unsent (lib/event-unsent.ts) to a CalDAV
 * server: right after it was made (/api/caldav/events) and again by every
 * sync, before it reads the calendar. The counterpart of lib/google-unsent.ts.
 */

export interface CaldavTarget {
  db: unknown;
  client: DAVClient;
  address: CaldavCalendarAddress;
  timeZone: string;
}

const exportEvent = (row: UnsentEvent): ExportEvent => ({
  id: row.id,
  title: row.title,
  description: row.description,
  location: row.location,
  start_at: row.start_at,
  end_at: row.end_at,
  all_day: !!row.all_day,
  starts_on: row.starts_on,
  ends_on: row.ends_on,
});

/** Why the server will never take it, or null when the next try may work. */
function caldavRefusal(error: unknown): UnsentError | null {
  if (error instanceof CaldavObjectError) return error.repeats ? "recurring" : "refused";
  if (error instanceof CaldavConflictError) return error.gone ? "gone" : null;
  if (error instanceof CaldavHttpError) return [400, 403, 409, 413, 415, 422].includes(error.status) ? "refused" : null;
  return null;
}

/** Send one event's change. Never throws. */
export async function sendUnsentCaldavEvent(target: CaldavTarget, row: UnsentEvent): Promise<SendResult> {
  const { client, address, timeZone } = target;
  const db = target.db as DbClient;
  const never = async (reason: UnsentError): Promise<SendResult> => {
    await markNotSent(db, row, reason);
    return { status: "never", reason };
  };
  if (isRecurrenceInstance(row.google_event_id)) return never("recurring");
  try {
    let uid = caldavUidFromExternalId(row.google_event_id);
    let href = row.caldav_href;
    if (!uid || !href) {
      uid = caldavUidForRow(row.id);
      const link = async (written: { href: string; etag: string | null }) => {
        const { error } = await db
          .from("events")
          .update({ google_event_id: caldavExternalId(uid!), caldav_href: written.href, caldav_etag: written.etag })
          .eq("id", row.id);
        if (error) throw new Error(error.message);
      };
      const create = () => createCaldavEvent(client, address.caldavUrl, uid!, buildCaldavCalendarObject(exportEvent(row), uid!, timeZone));
      try {
        await link(await create().catch((error: unknown) => {
          // Nextcloud's bin still holds the UID of an event whose delete was undone.
          if (!(error instanceof CaldavHttpError) || error.status !== 400) throw error;
          uid = caldavUidForRow(crypto.randomUUID());
          return create();
        }));
        await markSent(db, row, sentValues({ ...row }));
        return { status: "sent", fields: [...UNSENT_FIELDS], overruled: [] };
      } catch (error) {
        // There already: an earlier try arrived and its answer did not.
        if (!(error instanceof CaldavConflictError) || !error.href) throw error;
        href = error.href;
        await link({ href, etag: null });
      }
    }

    // Filled while the server's object is in hand, just before it is written.
    let change: MergedChange = { left: [], here: {}, overruled: [] };
    let theirs: Record<string, unknown> = {};
    const { etag } = await updateCaldavEvent(client, address, href, (current) => {
      const remote = parseCaldavCalendarObject(current, uid!);
      if (!remote) throw new CaldavObjectError("the calendar object on the server does not contain this event");
      change = mergeUnsent({ ...row }, { ...remote, person_id: undefined });
      theirs = Object.assign({}, ...change.overruled.map((f) => columnsOf(f, { ...remote })));
      if (change.left.length === 0) return null;
      return patchCaldavCalendarObject(current, { ...exportEvent(row), ...remote, ...change.here, id: row.id }, uid!, timeZone);
    }, null);

    const now = new Date().toISOString();
    if (change.overruled.length > 0) {
      const { error } = await db
        .from("events")
        .update({ ...mergedRow({ ...row }, theirs, change, now), caldav_etag: etag, updated_at: now })
        .eq("id", row.id)
        .eq("unsent_at", row.unsent_at!);
      if (error) throw new Error(error.message);
    } else {
      const { error } = await db.from("events").update({ caldav_etag: etag }).eq("id", row.id);
      if (error) throw new Error(error.message);
    }
    if (change.left.length > 0 || change.overruled.length === 0) await markSent(db, row, sentValues({ ...row }, change.left));
    return { status: "sent", fields: change.left, overruled: change.overruled };
  } catch (error) {
    const reason = caldavRefusal(error);
    if (reason) return never(reason);
    await markNotSent(db, row, null);
    return { status: "later", error };
  }
}

/** Send what a calendar still has unsent; stops at the first failure that may pass. */
export async function sendUnsentCaldavEvents(target: CaldavTarget, calendarId: string): Promise<SentFields> {
  const sent: SentFields = new Map();
  for (const row of await listUnsentEvents(target.db, calendarId)) {
    const result = await sendUnsentCaldavEvent(target, row);
    if (result.status === "sent") sent.set(row.id, result.fields);
    if (result.status === "never") console.warn(`[caldav-sync] Event ${row.id} cannot be sent: ${result.reason}`);
    if (result.status === "later") {
      console.warn(`[caldav-sync] Event ${row.id} not sent yet: ${(result.error as Error)?.message ?? result.error}`);
      break;
    }
  }
  return sent;
}
