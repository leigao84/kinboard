import { NextRequest, NextResponse } from "next/server";
import { withIntegrationAuth } from "@/lib/integration-route";
import { readEventsAfter, currentEventCursor, eventLogEnd, settledEvents, type StoredEvent } from "@/lib/integration-store";
import { apiError, logApiError } from "@/lib/api-error";
import { eventTypeFor, parseEventNames } from "@/lib/event-names";

export const dynamic = "force-dynamic";

/**
 * Bounded so one request cannot ask the database for the entire retention
 * window. A consumer that is far behind pages forward with the cursor it gets
 * back; that is what the cursor is for.
 */
export const MAX_EVENT_LIMIT = 200;
export const DEFAULT_EVENT_LIMIT = 100;

/** Reject anything that is not a non-negative integer, rather than coercing. */
export function parseAfter(raw: string | null): { ok: true; value: number | null } | { ok: false } {
  if (raw === null || raw === "") return { ok: true, value: null };
  if (!/^\d+$/.test(raw)) return { ok: false };
  const n = Number(raw);
  return Number.isSafeInteger(n) ? { ok: true, value: n } : { ok: false };
}

export function parseLimit(raw: string | null): number {
  if (!raw || !/^\d+$/.test(raw)) return DEFAULT_EVENT_LIMIT;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n <= 0) return DEFAULT_EVENT_LIMIT;
  return Math.min(n, MAX_EVENT_LIMIT);
}

/**
 * GET /api/integration/v1/events?after=<id>&limit=<n>[&names=tiedenwerk]
 *
 * `names=tiedenwerk` sends the event types as `tiedenwerk_*`; without it they
 * are `kinboard_*`, the names every consumer from before the rename matches,
 * until 2.0 (lib/event-names.ts).
 *
 * The consumer contract for the outbox. A client stores the last id it
 * processed and asks for everything above it; on reconnect it resumes from
 * there, so a restart of either system loses nothing — RFC-001 §7, and an
 * explicit acceptance criterion.
 *
 * `cursor` in the response is the id to send next time. It is the highest id
 * *returned*, not the current head: if the page was truncated by `limit`,
 * sending back the head would silently skip everything in between.
 *
 * An event is handed out a few seconds after it happened (settledEvents), so
 * one still being committed is not skipped.
 *
 * A log that cannot be read is a 503, never an empty page: that would look
 * the same as a quiet household.
 *
 * An `after` beyond the newest event there is means the log went back, because
 * a backup was restored, or that everything up to it has expired. Echoed back
 * it would silence every event until the ids caught up, so the answer carries
 * `reset: true` and, as `cursor`, the newest id that is not held back.
 *
 * Omitting `after` deliberately returns the oldest retained events rather than
 * the newest. A consumer that has never connected should call /info first and
 * start from the head; one that asks for everything is asking to catch up, and
 * catching up starts at the beginning.
 */
export async function GET(request: NextRequest) {
  return withIntegrationAuth(request, "events:read", async (context) => {
    const url = new URL(request.url);

    const after = parseAfter(url.searchParams.get("after"));
    if (!after.ok) {
      return NextResponse.json(
        { error: "`after` must be a non-negative integer", code: "invalid_request" },
        { status: 400 },
      );
    }
    const limit = parseLimit(url.searchParams.get("limit"));
    const names = parseEventNames(url.searchParams.get("names"));
    if (!names.ok) {
      return NextResponse.json(
        { error: "`names` must be `tiedenwerk` or `kinboard`", code: "invalid_request" },
        { status: 400 },
      );
    }

    let stored: StoredEvent[];
    let head = 0;
    try {
      stored = await readEventsAfter(context.familyId, after.value, limit);
      if (after.value === null && stored.length === 0) head = await currentEventCursor(context.familyId);
    } catch (err) {
      await logApiError("integration/events", err);
      return apiError("could not read the event log — try again", "unavailable", { headers: { "retry-after": "5" } });
    }
    const settled = settledEvents(stored, new Date());
    const held = settled.length < stored.length;
    const events = settled.map((e) => ({ ...e, event_type: eventTypeFor(e.event_type, names.value) }));

    let cursor: number;
    let reset = false;
    if (events.length > 0) {
      cursor = events[events.length - 1].id;
    } else if (after.value === null) {
      // Everything there is was held back: start before it, not after it.
      cursor = held ? 0 : head;
    } else {
      cursor = after.value;
      if (!held) {
        try {
          const end = await eventLogEnd(context.familyId, new Date());
          if (end.newest < after.value) {
            cursor = end.settled;
            reset = true;
          }
        } catch (err) {
          // Not known, so not claimed: the cursor stays where it is.
          await logApiError("integration/events/newest", err);
        }
      }
    }

    return NextResponse.json({
      events,
      cursor,
      reset,
      // Tells a catching-up consumer to come back immediately rather than
      // waiting for the next poll interval.
      has_more: !held && events.length === limit,
    });
  });
}
