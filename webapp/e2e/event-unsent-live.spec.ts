import { test, expect } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { hasServiceKey } from "./helpers/service-key";
import { createAdminClient } from "../src/lib/db/server";
import { serverApiBase, serverApiFetch } from "../src/lib/db/api-base";
import { NO_KEY, createPostgrestClient } from "../src/lib/db/postgrest";
import { mintFamilyToken } from "../src/lib/family-jwt";
import { listUnsentEvents } from "../src/lib/event-unsent";
import { syncGoogleCalendarEvents } from "../src/lib/google-calendar-sync";

/**
 * event-unsent.spec.ts against a real PostgREST and the trigger of migration
 * 149: an edit with a family's token, as a screen makes it, is noted, sent by
 * the sync and cleared, and the queries the syncs use are valid ones. Google
 * is a map of events; nothing talks to it.
 *
 * Needs a stack: the service key, POSTGREST_URL and JWT_SECRET. In a family
 * of its own, `claude-unsent-live-*`, removed afterwards.
 */
const URL = process.env.POSTGREST_URL;
test.skip(!hasServiceKey() || !URL || !(process.env.JWT_SECRET || process.env.PGRST_JWT_SECRET), "needs the service key, POSTGREST_URL and JWT_SECRET of a running stack");

const PREFIX = "claude-unsent-live";
let db: any;
let familyId = "";
let calendarId = "";

const removeFamilies = () => db.from("families").delete().like("name", `${PREFIX}%`);
test.beforeAll(async () => {
  db = createAdminClient();
  await removeFamilies();
  const made = await db.from("families").insert({ name: `${PREFIX}-1`, join_code: `CL${randomBytes(4).toString("hex").toUpperCase()}` }).select("id").single();
  expect(made.error).toBeNull();
  familyId = made.data.id;
  const calendar = await db.from("calendars").insert({ family_id: familyId, name: "claude", color: "#112233", google_calendar_id: `${PREFIX}@g` }).select("id").single();
  expect(calendar.error).toBeNull();
  calendarId = calendar.data.id;
});
test.afterAll(removeFamilies);

test("edited on a screen while Google is out of reach: kept through a sync, sent by the next, then in step", async () => {
  const google: Record<string, any> = {};
  let down = true;
  const day = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
  const refuse = () => { if (down) throw Object.assign(new Error("HTTP 503"), { response: { status: 503 } }); };
  const sync = () => syncGoogleCalendarEvents({
    db, familyId, enabledCalendars: [`${PREFIX}@g`], mappingRules: [], logTag: "spec", timeZone: "Europe/Berlin",
    calendar: {
      events: { list: async () => ({ data: { items: structuredClone(Object.values(google)) } }) },
      calendarList: { get: async () => ({ data: { summary: "claude" } }) },
    } as never,
    sender: {
      get: async ({ eventId }: any) => ({ data: structuredClone(google[eventId]) }),
      insert: async ({ requestBody }: any) => { refuse(); google[requestBody.id] = requestBody; return { data: { id: requestBody.id } }; },
      patch: async ({ eventId, requestBody }: any) => { refuse(); Object.assign(google[eventId], requestBody); },
    } as never,
  });
  const screen = createPostgrestClient(serverApiBase(), NO_KEY, { fetch: serverApiFetch(), headers: { Authorization: `Bearer ${mintFamilyToken(familyId).token}` } }) as any;
  const row = async (id: string) => (await db.from("events").select("*").eq("id", id).single()).data;

  const added = await screen.from("events").insert({ calendar_id: calendarId, title: "Zahnarzt", start_at: `${day}T09:00:00Z`, end_at: `${day}T10:00:00Z`, all_day: false }).select().single();
  expect(added.error).toBeNull();
  const id = added.data.id;
  expect((await listUnsentEvents(db, calendarId)).map((e) => e.id)).toEqual([id]);
  expect((await sync()).failed).toEqual([]);
  expect(await row(id)).toMatchObject({ title: "Zahnarzt", google_event_id: null });
  expect((await row(id)).unsent_tried_at).not.toBeNull();

  down = false;
  expect((await sync()).failed).toEqual([]);
  expect(await row(id)).toMatchObject({ unsent_at: null, unsent_base: null, google_event_id: id.replaceAll("-", "") });
  expect(Object.keys(google)).toHaveLength(1);

  down = true;
  const edited = await screen.from("events").update({ title: "Zahnarzt Mara", start_at: `${day}T14:00:00Z`, end_at: `${day}T15:00:00Z` }).eq("id", id);
  expect(edited.error).toBeNull();
  Object.assign(Object.values(google)[0], { location: "Praxis Nord" });
  await sync();
  expect(await row(id)).toMatchObject({ title: "Zahnarzt Mara", location: "Praxis Nord", unsent_base: { title: "Zahnarzt" } });

  down = false;
  await sync();
  expect(Object.values(google)[0]).toMatchObject({ summary: "Zahnarzt Mara", location: "Praxis Nord" });
  const settled = await row(id);
  expect(settled).toMatchObject({ title: "Zahnarzt Mara", unsent_at: null, sync_notice: null });
  expect(Date.parse(settled.start_at)).toBe(Date.parse(`${day}T14:00:00Z`));
  await sync();
  expect((await row(id)).updated_at, "in step: nothing is written").toBe(settled.updated_at);
});
