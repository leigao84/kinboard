import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import en from "../messages/en.json";
import { appProbe } from "./helpers/hook-probe";
import { FAMILY, withTableDb } from "./helpers/table-db";

/**
 * Events on a Google-linked calendar are pushed to Google after the local
 * save. Every failure on that path was logged to the console and nothing
 * more — so an event that never reached your phone looked exactly like one
 * that did.
 *
 * The CalDAV branch sitting right beside it already toasts on all three
 * verbs, and its delete comment spells out why a failed remote delete must
 * not proceed locally. Google just never got the same treatment.
 */

const db = withTableDb();
const words = en.calendar;
const EVENT = { id: "evt-1", calendar_id: "cal-g", title: "Zahnarzt", google_event_id: "g-1", start_at: "2026-12-01T10:00:00Z", end_at: "2026-12-01T11:00:00Z" };
const retry = words.unsent.retry;

/** Runs a change on the calendar page while Google answers with `answer`. */
async function change(answer: () => Response, which: "create" | "update" | "remove") {
  db.tables.events = which === "create" ? [] : [{ ...EVENT }];
  db.elsewhere = answer;
  const app = await appProbe(db);
  const warn = console.warn;
  console.warn = () => undefined;
  try {
    app.client.setQueryData(["calendars", FAMILY], [{ id: "cal-g", family_id: FAMILY, google_calendar_id: "g" }]);
    const queries = require("../src/hooks/use-queries") as typeof import("../src/hooks/use-queries");
    const hook = await app.hook(() => ({ create: queries.useCreateEvent(), update: queries.useUpdateEvent(), remove: queries.useDeleteEvent() }));
    let failure: unknown = null;
    await app.act(() => {
      const { create, update, remove } = hook();
      const { calendar_id, title, start_at, end_at } = EVENT;
      const run: Promise<unknown> =
        which === "create" ? create.mutateAsync({ calendar_id, title, start_at, end_at })
        : which === "update" ? update.mutateAsync({ id: EVENT.id, title: "Zahnarzt 2" })
        : remove.mutateAsync(EVENT.id);
      return run.catch((error) => void (failure = error));
    });
    expect(db.outside.map((r) => [r.method, r.url])).toEqual([[{ create: "POST", update: "PATCH", remove: "DELETE" }[which], "/api/google/events"]]);
    return { said: app.said, failure };
  } finally {
    console.warn = warn;
    await app.close();
  }
}
const refused = () => Response.json({ error: "no" }, { status: 500 });
const unreachable = () => {
  throw new TypeError("Failed to fetch");
};
const messages = (locale: string) =>
  JSON.parse(readFileSync(join(__dirname, "..", "messages", `${locale}.json`), "utf8"));

test("a new or changed event Google did not take is saved here, and the family is told", async () => {
  for (const [name, answer] of Object.entries({ refused, unreachable })) {
    expect(await change(answer, "create"), name).toEqual({ said: [["warning", words.googleToast.pushFailed, retry]], failure: null });
    expect(db.rows("events").map((e) => e.title), name).toEqual(["Zahnarzt"]);
    db.outside = [];
    expect(await change(answer, "update"), name).toEqual({ said: [["warning", words.googleToast.updateFailed, retry]], failure: null });
    expect(db.rows("events").map((e) => e.title), name).toEqual(["Zahnarzt 2"]);
    db.outside = [];
  }
});

test("a failed delete says so and keeps the local event, matching CalDAV", async () => {
  // Deleting locally while it survives on Google means the next sync pulls
  // it straight back — the delete appears to undo itself.
  for (const [answer, why] of [[refused, "Google Calendar returned 500"], [unreachable, "Failed to fetch"]] as const) {
    db.outside = [];
    const { said, failure } = await change(answer, "remove");
    expect(said).toEqual([["error", words.googleToast.deleteFailed, why]]);
    expect((failure as Error).message).toBe(why);
    expect(db.rows("events").map((e) => e.id)).toEqual([EVENT.id]);
  }
});

test("all three strings exist in all three languages", () => {
  for (const locale of ["en", "de", "fr"]) {
    const google = messages(locale).calendar.googleToast;
    for (const key of ["pushFailed", "updateFailed", "deleteFailed"]) {
      expect(google?.[key], `${locale}.${key}`).toBeTruthy();
    }
  }
});

test("the wording matches the CalDAV equivalents, only naming the other service", () => {
  // These two branches do the same job; a user shouldn't have to learn two
  // vocabularies depending on which calendar backend they picked.
  const en = messages("en").calendar;
  expect(en.googleToast.pushFailed).toBe(en.caldavToast.pushFailed.replace("the CalDAV server", "Google Calendar"));
  expect(en.googleToast.updateFailed).toBe(en.caldavToast.updateFailed.replace("the CalDAV server", "Google Calendar"));
});

test("a change Google took says nothing, and a deleted event is gone here too", async () => {
  for (const which of ["create", "update", "remove"] as const) {
    db.outside = [];
    expect(await change(() => Response.json({ success: true, google_event_id: "g-2" }), which), which).toEqual({ said: [], failure: null });
  }
  expect(db.rows("events")).toEqual([]);
});
