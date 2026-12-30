import { test, expect } from "@playwright/test";
import { DELETE, PATCH, POST } from "../src/app/api/google/events/route";
import { connectGoogle, withGoogleAccount } from "./helpers/google-account";
import { FAMILY, OTHER_FAMILY, routeRequest, withTableDb } from "./helpers/table-db";
import { loadOwnedCalendar, loadOwnedEvent } from "../src/lib/family-event-scope";

/**
 * /api/google/events authenticates with requireSession + familyMatchesSession
 * on the family_id in the request, but event_id and calendar_id are also
 * request-supplied, and events carry no family_id of their own — they're
 * scoped through calendar_id -> calendars.family_id. The route used to look
 * both up by id alone, with no check that the calendar belonged to the
 * caller's family. A joined device of family A that knew (or guessed) an
 * event_id or calendar_id belonging to family B could make POST write B's
 * local events.google_event_id, and PATCH/DELETE would read B's
 * google_event_id/google_calendar_id and act on them — pointing A's own
 * Google credentials at B's calendar, and in any case corrupting B's local
 * row via POST's write-back, which needs no Google-side permission at all.
 *
 * Neither existing scanner catches this shape. family-scope.spec.ts's walk
 * only looks at dynamic routes (paths containing "["), and
 * /api/google/events/route.ts is static. api-route-auth.spec.ts's
 * "checks it against the session" test only requires that the route's own
 * family_id gets compared with familyMatchesSession — which this route
 * already did; the gap was a *second* id (event_id, calendar_id) read from
 * the same request and never checked against anything.
 *
 * This is a focused spec rather than an extension of either scanner: the
 * fix is a one-hop ownership check (same shape as pocket_money_goals ->
 * account_id in src/lib/family-scope.ts, and as
 * caldav/events/route.ts's loadCalendar), pulled into
 * src/lib/family-event-scope.ts so it can be tested directly instead of by
 * pattern-matching the route's source.
 */

// --- a stand-in for the database client, recording what it was asked ---
function fakeClient(rows: Record<string, Array<Record<string, unknown>>>) {
  const calls: Array<{ table: string; filters: Record<string, unknown> }> = [];
  const api = {
    calls,
    from(table: string) {
      const filters: Record<string, unknown> = {};
      calls.push({ table, filters });
      const chain = {
        select: () => chain,
        eq: (column: string, value: unknown) => {
          filters[column] = value;
          return chain;
        },
        maybeSingle: async () => {
          const match = (rows[table] ?? []).find((row) =>
            Object.entries(filters).every(([k, v]) => row[k] === v),
          );
          return { data: match ?? null };
        },
      };
      return chain;
    },
  };
  return api;
}

const OURS = "family-a";
const THEIRS = "family-b";

const DATA = {
  calendars: [
    { id: "cal-ours", family_id: OURS, google_calendar_id: "g-cal-ours" },
    { id: "cal-theirs", family_id: THEIRS, google_calendar_id: "g-cal-theirs" },
    { id: "cal-unlinked", family_id: OURS, google_calendar_id: null },
  ],
  events: [
    { id: "evt-ours", calendar_id: "cal-ours", google_event_id: "g-evt-ours" },
    { id: "evt-theirs", calendar_id: "cal-theirs", google_event_id: "g-evt-theirs" },
    { id: "evt-unlinked", calendar_id: "cal-ours", google_event_id: null },
  ],
};

test.describe("loadOwnedCalendar", () => {
  test("accepts our calendar and rejects another family's", async () => {
    const db = fakeClient(DATA);
    expect(await loadOwnedCalendar(db, OURS, "cal-ours")).toMatchObject({
      google_calendar_id: "g-cal-ours",
    });
    expect(await loadOwnedCalendar(db, OURS, "cal-theirs")).toBeNull();
  });

  test("a missing calendar is indistinguishable from a foreign one", async () => {
    const db = fakeClient(DATA);
    const missing = await loadOwnedCalendar(db, OURS, "does-not-exist");
    const foreign = await loadOwnedCalendar(db, OURS, "cal-theirs");
    expect(missing).toBeNull();
    expect(foreign).toBeNull();
  });

  test("it actually filters on family_id, not just on id", async () => {
    const db = fakeClient(DATA);
    await loadOwnedCalendar(db, OURS, "cal-ours");
    const call = db.calls.find((c) => c.table === "calendars");
    expect(call?.filters).toMatchObject({ id: "cal-ours", family_id: OURS });
  });

  test("empty ids are rejected rather than matching everything", async () => {
    const db = fakeClient(DATA);
    expect(await loadOwnedCalendar(db, OURS, "")).toBeNull();
    expect(await loadOwnedCalendar(db, "", "cal-ours")).toBeNull();
  });
});

test.describe("loadOwnedEvent", () => {
  test("accepts our event and rejects another family's, one hop through its calendar", async () => {
    const db = fakeClient(DATA);
    expect(await loadOwnedEvent(db, OURS, "evt-ours")).toMatchObject({
      google_event_id: "g-evt-ours",
      google_calendar_id: "g-cal-ours",
    });
    // evt-theirs exists — it just hangs off family B's calendar.
    expect(await loadOwnedEvent(db, OURS, "evt-theirs")).toBeNull();
  });

  test("a missing event is indistinguishable from a foreign one", async () => {
    const db = fakeClient(DATA);
    const missing = await loadOwnedEvent(db, OURS, "does-not-exist");
    const foreign = await loadOwnedEvent(db, OURS, "evt-theirs");
    expect(missing).toBeNull();
    expect(foreign).toBeNull();
  });

  test("an unlinked event resolves, so callers can still say 'not linked' rather than 'not found'", async () => {
    const db = fakeClient(DATA);
    const owned = await loadOwnedEvent(db, OURS, "evt-unlinked");
    expect(owned).toMatchObject({ google_event_id: null });
  });

  test("empty ids are rejected rather than matching everything", async () => {
    const db = fakeClient(DATA);
    expect(await loadOwnedEvent(db, OURS, "")).toBeNull();
    expect(await loadOwnedEvent(db, "", "evt-ours")).toBeNull();
  });
});

test.describe("the route, asked about another family's calendar or event", () => {
  const db = withTableDb();
  const google = withGoogleAccount();
  const theirs = { id: "evt-theirs", calendar_id: "cal-theirs", title: "Nachbarn", google_event_id: "g-theirs" };

  test.beforeEach(() => {
    connectGoogle(db, ["g-ours"]);
    db.tables.calendars = [
      { id: "cal-ours", family_id: FAMILY, google_calendar_id: "g-ours" },
      { id: "cal-theirs", family_id: OTHER_FAMILY, google_calendar_id: "g-theirs" },
    ];
    db.tables.events = [{ id: "evt-ours", calendar_id: "cal-ours", title: "Wir", google_event_id: "g-1" }, { ...theirs }];
  });
  const times = { title: "Neu", start_at: "2026-12-01T10:00:00Z", end_at: "2026-12-01T11:00:00Z" };
  const answer = async (call: typeof POST, method: string, body: object) => {
    const res = await call(routeRequest(method, "/api/google/events", { family_id: FAMILY, ...body }));
    return [res.status, await res.json()];
  };
  const unchanged = () => {
    expect(google.sent).toEqual([]);
    expect(db.rows("events").find((e) => e.id === "evt-theirs")).toEqual(theirs);
  };

  test("creating on their calendar is answered like a missing calendar", async () => {
    const theirCalendar = await answer(POST, "POST", { ...times, calendar_id: "cal-theirs" });
    expect(theirCalendar).toEqual(await answer(POST, "POST", { ...times, calendar_id: "nowhere" }));
    expect(theirCalendar[0]).toBe(400);
    unchanged();
  });

  test("changing or deleting their event is answered like a missing event", async () => {
    for (const [method, call] of [["PATCH", PATCH], ["DELETE", DELETE]] as const) {
      const theirEvent = await answer(call, method, { ...times, event_id: "evt-theirs" });
      expect(theirEvent, method).toEqual(await answer(call, method, { ...times, event_id: "nowhere" }));
      if (method === "PATCH") expect(theirEvent[0]).toBe(404);
    }
    unchanged();
    // Our own goes through, to our own calendar.
    expect((await answer(DELETE, "DELETE", { event_id: "evt-ours" }))[0]).toBe(200);
    expect(google.sent).toEqual([{ call: "delete", calendarId: "g-ours", eventId: "g-1" }]);
  });

  test("a new event is linked to our row, never to theirs", async () => {
    expect((await answer(POST, "POST", { ...times, calendar_id: "cal-ours", event_id: "evt-theirs" }))[0]).toBe(200);
    expect(db.writes).toEqual([]);
    db.rows("events").push({ id: "evt-new", calendar_id: "cal-ours", title: "Neu", google_event_id: null });
    expect((await answer(POST, "POST", { ...times, calendar_id: "cal-ours", event_id: "evt-new" }))[0]).toBe(200);
    expect(db.writes.map((w) => w.touched.map((e) => e.id))).toEqual([["evt-new"]]);
    expect(db.rows("events").find((e) => e.id === "evt-new")!.google_event_id).toBeTruthy();
  });
});
