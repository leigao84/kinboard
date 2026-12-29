import { test, expect } from "@playwright/test";
import { hasServiceKey } from "./helpers/service-key";
import { createOwnFamily, deleteOwnFamilies } from "./helpers/own-family";
import { createAdminClient } from "../src/lib/db/server";
import { searchCalendarEvents } from "../src/lib/calendar-search";

/**
 * The calendar page's search against PostgreSQL through PostgREST: the order,
 * and that what somebody types is looked for as it stands and never becomes
 * part of the filter.
 *
 * Needs a stack, like event-search-live.spec.ts, and like it makes a family
 * of its own and deletes it afterwards. Every probe carries a word no real event has.
 */
const HAS_STACK = hasServiceKey() && !!(process.env.POSTGREST_URL || process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL);
test.skip(!HAS_STACK && !process.env.FAMILY_CODE, "needs KINBOARD_SERVICE_ROLE_KEY and POSTGREST_URL for a running stack");
test.describe.configure({ mode: "serial" });

const PREFIX = "e2e-calendar-search-live-";
const NOW = new Date("2026-12-08T10:00:00Z");
const WORD = "Qxzprobe";

let db: ReturnType<typeof createAdminClient>;
let familyId = "";

const event = (title: string, start: string, more: { location?: string; description?: string } = {}) => ({
  title,
  start_at: start,
  end_at: new Date(Date.parse(start) + 3_600_000).toISOString(),
  location: more.location ?? null,
  description: more.description ?? null,
});

const LITERAL = ["50% off", "a*b", "a_b", "a\\b", 'say "hi"', "(x),y", "c.d"];

test.beforeAll(async () => {
  db = createAdminClient();
  familyId = createOwnFamily(PREFIX).id;
  const { data: calendar, error } = await db.from("calendars").insert({ family_id: familyId, name: "Search" }).select("id").single();
  if (error) throw error;
  const rows = [
    ...Array.from({ length: 24 }, (_, i) => event(`${WORD} visit ${i}`, new Date(Date.UTC(2024, i, 10, 8)).toISOString())),
    event(`${WORD} visit today`, "2026-12-08T07:30:00Z"),
    event(`${WORD} visit now`, "2026-12-08T09:30:00Z"),
    event(`${WORD} visit next`, "2027-01-12T08:00:00Z"),
    event("Somewhere", "2026-12-09T08:00:00Z", { location: `${WORD} Lange Straße` }),
    event("Something", "2026-12-09T08:00:00Z", { description: `${WORD}: Müllabfuhr` }),
    ...LITERAL.map((text) => event(`${WORD} literal ${text}`, "2026-12-10T08:00:00Z")),
    event(`${WORD} literal 50x off, axxb, say hi, x y, cxd`, "2026-12-10T08:00:00Z"),
  ].map((row) => ({ ...row, calendar_id: calendar.id }));
  const { error: insertError } = await db.from("events").insert(rows);
  if (insertError) throw insertError;
});

test.afterAll(() => deleteOwnFamilies(PREFIX));

// The service client answers the same calls the browser's client does.
const search = (query: string, limit = 20) =>
  searchCalendarEvents<{ title: string }>(db as never, familyId, query, NOW, limit);
const titles = async (query: string) => (await search(query)).hits.map((h) => h.row.title);

test("what's coming comes first, soonest first, then the past, newest first", async () => {
  const { hits, total } = await search(`${WORD} visit`);
  expect(total).toBe(27);
  expect(hits).toHaveLength(20);
  expect(hits.slice(0, 4).map((h) => [h.row.title.replace(`${WORD} visit `, ""), h.past])).toEqual([
    ["now", false],
    ["next", false],
    ["today", true],
    ["23", true],
  ]);
  expect((await search(`${WORD} visit`, 40)).hits).toHaveLength(27);
});

test("place and description count too, and case does not", async () => {
  expect(await titles(`${WORD.toUpperCase()} LANGE`)).toEqual(["Somewhere"]);
  expect(await titles(`${WORD.toLowerCase()}: MÜLL`)).toEqual(["Something"]);
});

test("what is typed is looked for as it stands", async () => {
  for (const text of LITERAL) expect(await titles(`literal ${text}`), text).toEqual([`${WORD} literal ${text}`]);
});

test("nothing typed widens the search", async () => {
  for (const text of ['x"),id.not.is.null', 'x",title.imatch.".', "x),title.not.is.null", `${WORD}.*`, "x|" + WORD, '\\",id.not.is.null,title.eq."']) {
    expect((await search(text)).total, text).toBe(0);
  }
});
