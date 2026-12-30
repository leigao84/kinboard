import { expect, test } from "@playwright/test";
import { createAdminClient } from "../src/lib/db/server";
import { withTableDb } from "./helpers/table-db";

/** helpers/table-db.ts answers like the database, or says that it cannot: a wrong "nothing found" would keep other specs green. */

const db = withTableDb();
// Tables of no family's, so any name will do.
const from = (table: string) => createAdminClient().from(table as "events");

test("numbers are compared and sorted as numbers, dates as text", async () => {
  db.tables.things = [{ id: "a", n: 10, at: "2026-10-01" }, { id: "b", n: 9, at: "2026-09-01" }, { id: "c", n: null, at: null }];
  const ids = async (query: PromiseLike<{ data: unknown }>) => ((await query).data as Array<{ id: string }>).map((r) => r.id);
  expect(await ids(from("things").select("id").gt("n" as "id", 9))).toEqual(["a"]);
  expect(await ids(from("things").select("id").lte("n" as "id", 9))).toEqual(["b"]);
  expect(await ids(from("things").select("id").gte("at" as "id", "2026-09-15"))).toEqual(["a"]);
  expect(await ids(from("things").select("id").not("n" as "id", "is", null).order("n" as "id"))).toEqual(["b", "a"]);
});

test("a filter on an embedded table's column is refused, not answered with nothing", async () => {
  db.tables.events = [{ id: "e", calendar_id: "c" }];
  const { data, error } = await from("events").select("id, calendar:calendars!inner(id)").eq("calendar.family_id" as "id", "x");
  expect(data).toBeNull();
  expect(error?.message).toContain("table-db does not know the filter calendar.family_id");
});
