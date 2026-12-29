import { test, expect } from "@playwright/test";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createCaldavClient } from "../src/lib/caldav-client";
import { sendUnsentCaldavEvent } from "../src/lib/caldav-unsent";
import { mergeUnsent, readSyncNotice, unsentState, type UnsentEvent } from "../src/lib/event-unsent";
import { syncGoogleCalendarEvents } from "../src/lib/google-calendar-sync";
import { googleRefusal } from "../src/lib/google-unsent";

/**
 * A change that did not reach Google or the CalDAV server is noted on the
 * event, sent again by the next sync before it reads, and not overwritten
 * meanwhile. Before, a moved appointment jumped back to its old time within
 * fifteen minutes of a short outage, although the screen said "saved".
 *
 * The database here is a stand-in that does what the trigger of migration
 * 149 does (events-unsent-db.spec.ts checks the real one). Google is a map of
 * events, the CalDAV server a small listener on this machine.
 */

type Row = Record<string, any>;
const CAL = "cal-1";
const ID = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const GOOGLE_ID = "0a1b2c3d4e5f4a6b8c7d9e0f1a2b3c4d";
const at = (h: number) => `2026-12-10T${String(h).padStart(2, "0")}:00:00.000Z`;

function database(event: Row) {
  const tables: Record<string, Row[]> = {
    calendars: [{ id: CAL, family_id: "f", google_calendar_id: "g@cal", name: "Familie", person_id: null }],
    events: [{ id: ID, calendar_id: CAL, title: "Zahnarzt", description: null, location: null, start_at: at(9), end_at: at(10), all_day: false,
      starts_on: null, ends_on: null, person_id: null, google_event_id: GOOGLE_ID, caldav_href: null, caldav_etag: null,
      unsent_at: null, unsent_base: null, unsent_error: null, unsent_tried_at: null, sync_notice: null, ...event }],
    people: [{ id: "p-1", family_id: "f", name: "Mara", deleted_at: null }],
  };
  let ticket = 0;
  const db = {
    from(table: string) {
      const filters: Array<(r: Row) => boolean> = [];
      let verb = "select";
      let patch: Row = {};
      const run = () => {
        const rows = (tables[table] ??= []);
        if (verb === "insert") { rows.push({ id: `new-${rows.length}`, unsent_at: null, ...patch }); return rows.slice(-1); }
        const hit = rows.filter((r) => filters.every((f) => f(r)));
        if (verb === "update") hit.forEach((r) => Object.assign(r, structuredClone(patch)));
        if (verb === "delete") tables[table] = rows.filter((r) => !hit.includes(r));
        return hit.map((r) => ({ ...r }));
      };
      const chain: Row = {
        select: () => chain, order: () => chain, limit: () => chain, gte: () => chain, lte: () => chain, gt: () => chain,
        is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), chain),
        not: (c: string) => (filters.push((r) => r[c] != null), chain),
        eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), chain),
        neq: (c: string, v: unknown) => (filters.push((r) => r[c] !== v), chain),
        in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), chain),
        insert: (p: Row) => ((verb = "insert"), (patch = p), chain),
        update: (p: Row) => ((verb = "update"), (patch = p), chain),
        delete: () => ((verb = "delete"), chain),
        maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
        single: async () => ({ data: run()[0] ?? null, error: null }),
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: run(), error: null }).then(ok),
      };
      return chain;
    },
    // event_change_sent() of migration 149.
    async rpc(name: string, a: Row) {
      expect(name).toBe("event_change_sent");
      const r = tables.events.find((e) => e.id === a.p_event_id);
      if (r?.unsent_at) {
        const mine = r.unsent_at === a.p_ticket;
        Object.assign(r, { unsent_base: mine ? null : { ...r.unsent_base, ...a.p_sent }, unsent_at: mine ? null : r.unsent_at, unsent_error: null });
      }
      return { data: null, error: null };
    },
  };
  const event_ = () => tables.events.find((r) => r.id === ID)!;
  /** An edit on a screen, noted as the trigger notes it. */
  const edit = (change: Row) => {
    const row = event_();
    const before: Row = {};
    for (const f of ["title", "description", "location", "person_id"]) if (f in change && change[f] !== row[f]) before[f] = row[f];
    if ("start_at" in change || "all_day" in change) before.times = { start_at: row.start_at, end_at: row.end_at, all_day: row.all_day, starts_on: row.starts_on, ends_on: row.ends_on };
    Object.assign(row, change, { unsent_base: { ...before, ...row.unsent_base }, unsent_at: `t${++ticket}`, unsent_error: null, sync_notice: null });
  };
  return { db, tables, event: event_, edit };
}

const refusal = (status: number, reason?: string) =>
  Object.assign(new Error(`HTTP ${status}`), { response: { status, data: { error: { errors: reason ? [{ reason }] : [] } } } });

function googleCalendar(events: Record<string, Row>) {
  const calls: string[] = [];
  const g = { events, calls, down: null as Error | null, onPatch: null as (() => void) | null, listed: null as Row[] | null };
  const call = (name: string) => { calls.push(name); if (g.down) throw g.down; };
  const sender = {
    async get({ eventId }: Row) { call("get"); if (!events[eventId]) throw refusal(404); return { data: structuredClone(events[eventId]) }; },
    async patch({ eventId, requestBody }: Row) { call("patch"); Object.assign(events[eventId], requestBody); g.onPatch?.(); return {}; },
    async insert({ requestBody }: Row) {
      call("insert");
      if (events[requestBody.id]) throw refusal(409);
      events[requestBody.id] = { ...requestBody };
      return { data: { id: requestBody.id } };
    },
  };
  return {
    ...g, state: g, sender,
    reader: {
      events: { list: async () => { if (g.down) throw g.down; calls.push("list"); return { data: { items: structuredClone(g.listed ?? Object.values(events)) } }; } },
      calendarList: { get: async () => ({ data: { summary: "Familie" } }) },
    },
  };
}
const onGoogle = (over: Row = {}): Record<string, Row> => ({
  [GOOGLE_ID]: { id: GOOGLE_ID, summary: "Zahnarzt", start: { dateTime: at(9) }, end: { dateTime: at(10) }, ...over },
});
const sync = (db: unknown, g: ReturnType<typeof googleCalendar>) =>
  syncGoogleCalendarEvents({
    db, calendar: g.reader as never, sender: g.sender as never, familyId: "f", enabledCalendars: ["g@cal"], mappingRules: [], logTag: "spec",
    now: () => Date.parse("2026-12-01T00:00:00Z"), timeZone: "Europe/Berlin",
  });

test.describe("Google", () => {
  test("an event moved during an outage stays moved, and the next sync sends it", async () => {
    const { db, event, edit } = database({});
    const g = googleCalendar(onGoogle());
    edit({ start_at: at(14), end_at: at(15) });
    // Writing fails, reading works: the case that put the old time back.
    g.state.onPatch = null;
    const patch = g.sender.patch;
    g.sender.patch = async () => { throw refusal(503); };
    await sync(db, g);
    expect(event()).toMatchObject({ start_at: at(14), unsent_error: null });
    expect(event().unsent_at).toBeTruthy();
    g.sender.patch = patch;
    await sync(db, g);
    expect(Date.parse(g.events[GOOGLE_ID].start.dateTime)).toBe(Date.parse(at(14)));
    expect(event()).toMatchObject({ start_at: at(14), unsent_at: null, unsent_base: null });
    expect(g.calls.indexOf("patch"), "sent before the calendar is read").toBeLessThan(g.calls.lastIndexOf("list"));
  });

  test("an event that was never created there is, and only once, also when an answer got lost", async () => {
    const { db, tables, event } = database({ google_event_id: null, unsent_at: "t0", unsent_base: {} });
    const g = googleCalendar({});
    const insert = g.sender.insert;
    g.sender.insert = async (p: Row) => { await insert(p); throw new Error("socket hang up"); };
    await sync(db, g);
    await sync(db, g);
    expect(Object.keys(g.events)).toEqual([GOOGLE_ID]);
    expect(tables.events).toHaveLength(1);
    expect(event()).toMatchObject({ google_event_id: GOOGLE_ID, unsent_at: null });
  });

  test("changed on both sides: another field is taken over, the same one is the other calendar's, and the event says so", async () => {
    const { db, event, edit } = database({});
    const g = googleCalendar(onGoogle());
    edit({ title: "Zahnarzt Mara", location: "Praxis Nord", start_at: at(11), end_at: at(12) });
    Object.assign(g.events[GOOGLE_ID], { summary: "Kieferorthopäde", description: "Karte mitbringen" });
    await sync(db, g);
    expect(g.events[GOOGLE_ID]).toMatchObject({ summary: "Kieferorthopäde", description: "Karte mitbringen", location: "Praxis Nord" });
    expect(Date.parse(g.events[GOOGLE_ID].start.dateTime)).toBe(Date.parse(at(11)));
    expect(event()).toMatchObject({ title: "Kieferorthopäde", description: "Karte mitbringen", location: "Praxis Nord", start_at: at(11), unsent_at: null });
    expect(event().sync_notice.fields).toEqual(["title"]);
  });

  test("a change Google does not accept keeps the board's version, marked, and is not tried again until it is edited", async () => {
    const { db, event, edit } = database({});
    const g = googleCalendar(onGoogle());
    edit({ title: "Zahnarzt Mara" });
    g.sender.patch = async () => { g.calls.push("patch"); throw refusal(403, "forbiddenForNonOrganizer"); };
    for (let i = 0; i < 3; i++) await sync(db, g);
    expect(event()).toMatchObject({ title: "Zahnarzt Mara", unsent_error: "refused" });
    expect(g.calls.filter((c) => c === "patch")).toHaveLength(1);
    // The rest of the event still follows Google.
    g.events[GOOGLE_ID].location = "Praxis Nord";
    await sync(db, g);
    expect(event()).toMatchObject({ title: "Zahnarzt Mara", location: "Praxis Nord", unsent_error: "refused" });
    edit({ title: "Zahnarzt Mara 9 Uhr" });
    await sync(db, g);
    expect(g.calls.filter((c) => c === "patch")).toHaveLength(2);
  });

  test("deleted there while a change waited: kept here and marked; without one it goes", async () => {
    for (const there of [{}, onGoogle({ status: "cancelled" })]) {
      const { db, tables, event, edit } = database({});
      edit({ title: "Zahnarzt Mara" });
      await sync(db, googleCalendar(structuredClone(there)));
      expect(event()).toMatchObject({ title: "Zahnarzt Mara", unsent_error: "gone" });
      Object.assign(event(), { unsent_at: null, unsent_base: null, unsent_error: null });
      await sync(db, googleCalendar(structuredClone(there)));
      expect(tables.events).toHaveLength(0);
    }
  });

  test("changed again while it was being sent: the newer change stays noted, against what Google has now", async () => {
    const { db, event, edit } = database({});
    const g = googleCalendar(onGoogle());
    edit({ title: "B" });
    g.state.onPatch = () => { g.state.onPatch = null; edit({ title: "C" }); };
    await sync(db, g);
    expect(event()).toMatchObject({ title: "C" });
    expect(event().unsent_base.title).toBe("B");
    await sync(db, g);
    expect(g.events[GOOGLE_ID].summary).toBe("C");
    expect(event()).toMatchObject({ title: "C", unsent_at: null, sync_notice: null });
  });

  test("a list that is behind does not undo what was just sent", async () => {
    const { db, event, edit } = database({});
    const g = googleCalendar(onGoogle());
    g.state.listed = structuredClone(Object.values(g.events));
    edit({ title: "Zahnarzt Mara" });
    await sync(db, g);
    expect(event()).toMatchObject({ title: "Zahnarzt Mara", unsent_at: null });
  });

  test("the person goes along, and Google saying nothing about one is no change there", async () => {
    const { db, event, edit } = database({});
    const g = googleCalendar(onGoogle());
    edit({ person_id: "p-1" });
    await sync(db, g);
    expect(g.events[GOOGLE_ID].extendedProperties).toEqual({ private: { person_id: "p-1" } });
    expect(event()).toMatchObject({ person_id: "p-1", unsent_at: null, sync_notice: null });
  });

  // An import gives every person a new id, a person can be in the recycle bin,
  // and another family on the same Google calendar writes its own people there.
  test("an id on Google that is nobody in this family is no choice made there: the board's person is sent and kept", async () => {
    for (const before of [null, "p-2"]) {
      const { db, tables, event, edit } = database({ person_id: before });
      tables.people.push({ id: "p-2", family_id: "f", name: "Jan", deleted_at: null });
      // Without a name on Google that counts, the calendar's own person is taken.
      tables.calendars[0].person_id = before;
      const g = googleCalendar(onGoogle({ extendedProperties: { private: { person_id: "p-from-before-the-restore" } } }));
      await sync(db, g);
      expect(event().person_id).toBe(before);
      edit({ person_id: "p-1" });
      // First while Google cannot be written to: the sync's own merge.
      const patch = g.sender.patch;
      g.sender.patch = async () => { throw refusal(503); };
      await sync(db, g);
      expect(event()).toMatchObject({ person_id: "p-1", sync_notice: null });
      expect(event().unsent_at).toBeTruthy();
      g.sender.patch = patch;
      await sync(db, g);
      expect(g.events[GOOGLE_ID].extendedProperties).toEqual({ private: { person_id: "p-1" } });
      expect(event()).toMatchObject({ person_id: "p-1", unsent_at: null, sync_notice: null });
    }
  });

  test("somebody else of the family named on Google meanwhile is a choice made there", async () => {
    const { db, tables, event, edit } = database({});
    tables.people.push({ id: "p-2", family_id: "f", name: "Jan", deleted_at: null });
    const g = googleCalendar(onGoogle({ extendedProperties: { private: { person_id: "p-2" } } }));
    edit({ person_id: "p-1" });
    await sync(db, g);
    expect(g.calls).not.toContain("patch");
    expect(event()).toMatchObject({ person_id: "p-2", unsent_at: null });
    expect(event().sync_notice.fields).toEqual(["person_id"]);
  });

  test("which answers are final", () => {
    expect(googleRefusal(refusal(403, "forbidden"))).toBe("refused");
    expect(googleRefusal(refusal(400))).toBe("refused");
    for (const passing of [refusal(403, "rateLimitExceeded"), refusal(403, "quotaExceeded"), refusal(429), refusal(401), refusal(500), new Error("socket hang up")]) {
      expect(googleRefusal(passing), passing.message).toBeNull();
    }
  });
});

test.describe("CalDAV", () => {
  let server: Server;
  let base = "";
  let objects: Record<string, string> = {};
  let answers: { PUT?: number; GET?: number } = {};
  let puts: Array<{ path: string; ifMatch?: string; ifNoneMatch?: string }> = [];
  const ics = (uid: string, over: Row = {}) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//phone//EN", "BEGIN:VEVENT", `UID:${uid}`, "DTSTAMP:20261201T000000Z",
    `DTSTART:${over.start ?? "20261210T090000Z"}`, "DTEND:20261210T100000Z", `SUMMARY:${over.title ?? "Zahnarzt"}`, ...(over.location ? [`LOCATION:${over.location}`] : []), ...(over.rrule ? ["RRULE:FREQ=WEEKLY"] : []),
    "BEGIN:VALARM", "TRIGGER:-PT30M", "ACTION:DISPLAY", "DESCRIPTION:r", "END:VALARM", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");

  test.beforeAll(async () => {
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const path = req.url!;
        if (req.method === "PROPFIND") {
          return void res.writeHead(207, { "content-type": "application/xml" }).end(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:response><d:href>${path}</d:href><d:propstat><d:prop><d:current-user-principal><d:href>/dav/me/</d:href></d:current-user-principal><c:calendar-home-set><d:href>/dav/</d:href></c:calendar-home-set></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`);
        }
        if (req.method === "GET") return void (answers.GET ? res.writeHead(answers.GET).end() : objects[path] ? res.writeHead(200, { etag: `"${objects[path].length}"` }).end(objects[path]) : res.writeHead(404).end());
        if (req.method !== "PUT") return void res.writeHead(405).end();
        puts.push({ path, ifMatch: req.headers["if-match"], ifNoneMatch: req.headers["if-none-match"] as string });
        if (answers.PUT) return void res.writeHead(answers.PUT).end("no");
        if (req.headers["if-none-match"] === "*" && objects[path]) return void res.writeHead(412).end();
        objects[path] = body;
        res.writeHead(201, { etag: `"${body.length}"` }).end();
      });
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  test.afterAll(() => void server.close());
  test.beforeEach(() => { objects = {}; answers = {}; puts = []; });

  const send = async (stored: ReturnType<typeof database>) => {
    const client = await createCaldavClient({ serverUrl: `${base}/dav/`, username: "u", password: "p" });
    return sendUnsentCaldavEvent({ db: stored.db, client, address: { caldavUrl: `${base}/dav/cal/`, serverUrl: `${base}/dav/` }, timeZone: "Europe/Berlin" }, { ...stored.event() } as UnsentEvent);
  };
  const linked = () => ({ google_event_id: "caldav:abc", caldav_href: `${base}/dav/cal/abc.ics`, caldav_etag: '"old"' });

  test("a change is written into the server's object, whatever its ETag was, and only what changed here", async () => {
    const stored = database(linked());
    objects["/dav/cal/abc.ics"] = ics("abc", { location: "Praxis Nord" });
    stored.edit({ title: "Zahnarzt Mara" });
    expect(await send(stored)).toMatchObject({ status: "sent", overruled: [] });
    expect(objects["/dav/cal/abc.ics"]).toMatch(/SUMMARY:Zahnarzt Mara\r\n/);
    expect(objects["/dav/cal/abc.ics"]).toMatch(/LOCATION:Praxis Nord\r\n/);
    expect(objects["/dav/cal/abc.ics"]).toContain("BEGIN:VALARM");
    expect(stored.event()).toMatchObject({ unsent_at: null, unsent_base: null });
    expect(stored.event().caldav_etag).not.toBe('"old"');
  });

  test("the same field changed on the server: its version is kept, and nothing is written there", async () => {
    const stored = database(linked());
    objects["/dav/cal/abc.ics"] = ics("abc", { title: "Kieferorthopäde" });
    stored.edit({ title: "Zahnarzt Mara" });
    expect(await send(stored)).toMatchObject({ status: "sent", overruled: ["title"] });
    expect(puts).toEqual([]);
    expect(stored.event()).toMatchObject({ title: "Kieferorthopäde", unsent_at: null, sync_notice: { fields: ["title"] } });
  });

  test("a create whose answer got lost leaves one object, and is linked at the next try", async () => {
    const stored = database({ google_event_id: null, unsent_at: "t0", unsent_base: {} });
    objects[`/dav/cal/${encodeURIComponent(`${ID}@tiedenwerk`)}.ics`] = ics(`${ID}@tiedenwerk`);
    expect(await send(stored)).toMatchObject({ status: "sent" });
    expect(Object.keys(objects)).toHaveLength(1);
    expect(stored.event()).toMatchObject({ google_event_id: `caldav:${ID}@tiedenwerk`, unsent_at: null });
  });

  test("a server that keeps a deleted event's id in its bin gets another one", async () => {
    const stored = database({ google_event_id: null, unsent_at: "t0", unsent_base: {} });
    answers.PUT = 400;
    expect(await send(stored)).toMatchObject({ status: "never", reason: "refused" });
    expect(puts).toHaveLength(2);
    expect(puts[1].path).not.toBe(puts[0].path);
  });

  test("what passes stays to be sent, what never will is marked", async () => {
    const outcome = async (over: Row, set: () => void) => {
      const stored = database({ ...linked(), ...over });
      objects["/dav/cal/abc.ics"] = ics("abc");
      answers = {};
      set();
      stored.edit({ title: "Zahnarzt Mara" });
      const result = await send(stored);
      expect(stored.event().title, "never lost here").toBe("Zahnarzt Mara");
      expect(stored.event().unsent_at).toBeTruthy();
      return [result.status, stored.event().unsent_error];
    };
    expect(await outcome({}, () => { answers.PUT = 503; })).toEqual(["later", null]);
    expect(await outcome({}, () => { answers.GET = 401; })).toEqual(["later", null]);
    expect(await outcome({}, () => { answers.PUT = 412; }), "changed in that very moment").toEqual(["later", null]);
    expect(await outcome({}, () => { answers.PUT = 403; })).toEqual(["never", "refused"]);
    expect(await outcome({}, () => { delete objects["/dav/cal/abc.ics"]; })).toEqual(["never", "gone"]);
    expect(await outcome({ google_event_id: "caldav:abc__2026-12-10T09:00:00.000Z" }, () => {})).toEqual(["never", "recurring"]);
  });
});

test("field by field: what counts as changed", () => {
  const row = { title: "B", description: null, location: "X", start_at: at(9), end_at: at(10), all_day: false, starts_on: null, ends_on: null };
  const merge = (base: Row, remote: Row) => { const { left, overruled } = mergeUnsent({ ...row, unsent_base: base }, { ...row, ...remote }); return { left, overruled }; };
  expect(merge({ title: "A" }, { title: "A" })).toEqual({ left: ["title"], overruled: [] });
  expect(merge({ title: "A" }, { title: "B" }), "arrived after all").toEqual({ left: [], overruled: [] });
  expect(merge({ title: "A" }, { title: "Z" })).toEqual({ left: [], overruled: ["title"] });
  expect(merge({ location: "X" }, { location: "Y" }), "changed back here, changed there").toEqual({ left: [], overruled: [] });
  expect(merge({ title: " A\r\n" }, { title: "A" }), "a server's own spacing is no change").toEqual({ left: ["title"], overruled: [] });
  // All day by its dates, whatever instants either side writes for them.
  const days = { start_at: "2026-12-09T23:00:00+00:00", end_at: "2026-12-10T22:59:59.999+00:00", all_day: true, starts_on: "2026-12-10", ends_on: "2026-12-10" };
  expect(merge({ times: days }, { ...days, start_at: "2026-12-10T12:00:00Z", end_at: "2026-12-10T12:00:00Z" })).toEqual({ left: ["times"], overruled: [] });
  expect(merge({ times: days }, { ...days, ends_on: "2026-12-11" })).toEqual({ left: [], overruled: ["times"] });
});

test("what a screen reads off a row, whatever is in it", () => {
  expect(unsentState({ unsent_at: null, unsent_error: "gone" })).toBeNull();
  expect(unsentState({ unsent_at: "2026-12-10T00:00:00Z" })).toBe("waiting");
  expect(unsentState({ unsent_at: "2026-12-10T00:00:00Z", unsent_error: "something new" })).toBe("refused");
  expect(readSyncNotice({ fields: ["title", "x"], at: "2026-12-10T00:00:00Z" })).toEqual({ fields: ["title"], at: "2026-12-10T00:00:00Z" });
  for (const bad of [null, "x", {}, { fields: "title", at: "2026-12-10" }, { fields: ["title"], at: "never" }, { fields: [], at: "2026-12-10" }]) expect(readSyncNotice(bad)).toBeNull();
});
