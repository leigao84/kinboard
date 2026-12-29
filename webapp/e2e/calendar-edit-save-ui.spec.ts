import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createOwnFamily, deleteOwnFamilies } from "./helpers/own-family";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";

/**
 * Saving an edited event from the calendar page, end to end: what lands in
 * the database and what the page sends on to Google and to CalDAV.
 *
 * Both were broken before the 2026-12 redesign, and both slipped past every
 * spec because nothing ever pressed Save:
 *
 * - A timed event over several days lost its end. "Klassenfahrt Harz", Wed
 *   08:00 to Fri 16:00, renamed and saved, came back as Wed 08:00 to Wed
 *   16:00 — the form had one date for a timed event and built the end on it —
 *   and the same cut-down end went to Google with the PATCH.
 * - In a 12-hour household no timed event could be saved. The form was filled
 *   with "8:00 AM", which a time input rejects: both times showed empty, and
 *   Save threw "Invalid time value" and did nothing.
 *
 * The family is the spec's own (helpers/own-family.ts) because it switches the
 * family's clock to 12 hours. Google and CalDAV are stubbed at the page's own
 * requests; the service worker is blocked, or it would answer them first.
 */
const familyCode = process.env.FAMILY_CODE;
test.skip(!familyCode, "Set FAMILY_CODE for the local stack");
test.describe.configure({ mode: "serial" });
test.use({ serviceWorkers: "block", timezoneId: "Europe/Berlin", locale: "en-GB" });

function psql(sql: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-c", sql],
    { encoding: "utf8" },
  ).trim();
}

// Wed 9 Dec 2026 08:00 to Fri 11 Dec 16:00 in Berlin (UTC+1).
const TRIP_START = "2026-12-09T07:00:00.000Z";
const TRIP_END = "2026-12-11T15:00:00.000Z";

let prefix = "";
let joinCode = "";
let familyId = "";
let googleEventId = "";
let caldavEventId = "";
let icsEventId = "";
const ICS_CALENDAR = "School holidays (subscribed)";
const DEVICE = "claude-calendar-edit-save";

test.beforeAll(async ({}, testInfo) => {
  prefix = `e2e-calendar-edit-save-${testInfo.project.name}-`;
  const own = createOwnFamily(prefix);
  familyId = own.id;
  joinCode = own.joinCode;
  psql(`INSERT INTO settings (family_id, key, value) VALUES
    ('${familyId}', 'locale', '"en"'),
    ('${familyId}', 'timezone', '"Europe/Berlin"'),
    ('${familyId}', 'theme', '{"palette":"tiedenwerk","use24Hour":true,"showSeconds":false,"themeOverride":null}')`);
  const google = psql(`INSERT INTO calendars (family_id, name, color, google_calendar_id)
    VALUES ('${familyId}', 'Google family', '#0ea5e9', 'claude-google-calendar@group.calendar.google.com') RETURNING id`).split("\n")[0];
  const caldav = psql(`INSERT INTO calendars (family_id, name, color, caldav_url, caldav_server_url)
    VALUES ('${familyId}', 'CalDAV family', '#16a34a', 'https://dav.invalid/cal/family/', 'https://dav.invalid/') RETURNING id`).split("\n")[0];
  googleEventId = psql(`INSERT INTO events (calendar_id, title, start_at, end_at, all_day, google_event_id)
    VALUES ('${google}', 'Klassenfahrt Harz', '${TRIP_START}', '${TRIP_END}', false, 'claude-google-event') RETURNING id`).split("\n")[0];
  caldavEventId = psql(`INSERT INTO events (calendar_id, title, start_at, end_at, all_day, google_event_id)
    VALUES ('${caldav}', 'Skifreizeit Abfahrt', '${TRIP_START}', '${TRIP_END}', false, 'claude-caldav-event.ics') RETURNING id`).split("\n")[0];
  // A subscription: its next sync overwrites an edit and brings back a delete.
  const ics = psql(`INSERT INTO calendars (family_id, name, color, ics_url)
    VALUES ('${familyId}', '${ICS_CALENDAR}', '#a855f7', 'https://ics.invalid/school.ics') RETURNING id`).split("\n")[0];
  icsEventId = psql(`INSERT INTO events (calendar_id, title, start_at, end_at, all_day)
    VALUES ('${ics}', 'Elternsprechtag', '2026-12-15T15:00:00.000Z', '2026-12-15T17:00:00.000Z', false) RETURNING id`).split("\n")[0];
});

test.afterAll(() => {
  psql(`DELETE FROM devices WHERE hardware_id LIKE 'e2e-${DEVICE}%' OR hardware_id LIKE '${DEVICE}%'`);
  if (prefix) deleteOwnFamilies(prefix);
});

const row = (id: string) => {
  const [title, start, end] = psql(
    `SELECT title, to_char(start_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), to_char(end_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') FROM events WHERE id = '${id}'`,
  ).split("|");
  return { title, start, end };
};

async function openEdit(page: Page, testInfo: { project: { name: string } }, id: string, when: RegExp = /Fri/) {
  await establishSession(page, joinCode, `${DEVICE}-${testInfo.project.name}`);
  await page.goto(`/calendar?event=${id}`, { waitUntil: "domcontentloaded" });
  const sheet = page.locator("[data-event-sheet]");
  await expect(sheet).toBeVisible({ timeout: 60_000 });
  // The sheet says the three days, not the first one's 08:00 – 16:00.
  await expect(sheet.locator("[data-event-when]")).toContainText(/Wed/);
  await expect(sheet.locator("[data-event-when]")).toContainText(when);
  await sheet.getByRole("button", { name: "Edit" }).click();
  const form = page.locator("[data-edit-sheet]");
  await expect(form).toBeVisible();
  return form;
}

test("a timed trip over three days keeps its end, in the database and in what goes to Google", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const patches: Record<string, unknown>[] = [];
  await page.route("**/api/google/events", async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    patches.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });

  const form = await openEdit(page, testInfo, googleEventId);
  await expect(form.locator("#edit-start-time")).toHaveValue("08:00");
  await expect(form.locator("#edit-end-time")).toHaveValue("16:00");
  await expect(form.locator("#edit-end-date")).toContainText("11");
  await form.locator("#edit-title").fill("Klassenfahrt Harz (Bus 7:15)");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toBeHidden({ timeout: 15_000 });

  await expect.poll(() => patches.length, { message: "the PATCH to Google was sent" }).toBeGreaterThan(0);
  expect(patches[0]).toMatchObject({ event_id: googleEventId, start_at: TRIP_START, end_at: TRIP_END, all_day: false });
  expect(row(googleEventId)).toEqual({ title: "Klassenfahrt Harz (Bus 7:15)", start: TRIP_START, end: TRIP_END });
});

test("an event whose first push to Google failed is sent on the next edit", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  // No google_event_id: the create never got through. Every later edit was
  // skipped, without a word.
  const unsent = psql(`INSERT INTO events (calendar_id, title, start_at, end_at, all_day)
    SELECT calendar_id, 'Schwimmkurs', start_at, end_at, false FROM events WHERE id = '${googleEventId}' RETURNING id`).split("\n")[0];
  const patches: Record<string, unknown>[] = [];
  await page.route("**/api/google/events", async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    patches.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
  const form = await openEdit(page, testInfo, unsent);
  await form.locator("#edit-title").fill("Schwimmkurs Seepferdchen");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toBeHidden({ timeout: 15_000 });
  await expect.poll(() => patches.map((p) => p.event_id), { message: "the edit was sent on" }).toEqual([unsent]);
});

for (const provider of ["google", "caldav"] as const) {
  test(`a change ${provider} did not get says so in the event, and what became of it`, async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    const id = provider === "google" ? googleEventId : caldavEventId;
    let answer = { status: 503, body: '{"error":"stubbed"}' };
    await page.route(`**/api/${provider}/events`, (route) => route.fulfill({ ...answer, contentType: "application/json" }));
    const save = async (location: string) => {
      const form = await openEdit(page, testInfo, id);
      await form.locator("#edit-location").fill(location);
      await form.getByRole("button", { name: "Save" }).click();
      await expect(form).toBeHidden({ timeout: 15_000 });
    };
    const reopen = async () => {
      await expect(() => page.goto(`/calendar?event=${id}`, { waitUntil: "domcontentloaded" })).toPass({ timeout: 60_000 });
      await expect(page.locator("[data-event-sheet]")).toBeVisible({ timeout: 60_000 });
      return page.locator("[data-event-sheet]");
    };
    await save("Praxis Nord");
    await expect(page.getByText("The next sync sends it.", { exact: true })).toBeVisible();
    expect(psql(`SELECT unsent_at IS NOT NULL, unsent_base ? 'location' FROM events WHERE id = '${id}'`)).toBe("t|t");
    let sheet = await reopen();
    await expect(sheet.locator('[data-event-unsent="waiting"]')).toContainText("Not sent to its calendar yet");

    answer = { status: 409, body: '{"error":"stubbed","never_sent":"refused"}' };
    await save("Praxis Süd");
    await expect(page.getByText(/It is kept here and marked/)).toBeVisible();
    psql(`UPDATE events SET unsent_error = 'refused' WHERE id = '${id}'`);
    sheet = await reopen();
    await expect(sheet.locator('[data-event-unsent="refused"]')).toContainText("does not accept the change");

    answer = { status: 200, body: '{"overruled":["location"]}' };
    await save("Praxis West");
    await expect(page.getByText(/That version was kept/).first()).toBeVisible();
    psql(`UPDATE events SET unsent_at = NULL, unsent_base = NULL, sync_notice = '{"fields":["location","times"],"at":"2026-12-08T10:00:00Z"}' WHERE id = '${id}'`);
    sheet = await reopen();
    await expect(sheet.locator("[data-event-unsent]")).toHaveCount(0);
    await expect(sheet.locator("[data-event-sync-notice]")).toContainText(/location, time/);
    psql(`UPDATE events SET sync_notice = NULL, location = NULL WHERE id = '${id}'`);
  });

  test(`undoing a delete makes the event on ${provider} again, and says when that failed`, async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    const link = provider === "google"
      ? "google_event_id = 'claude-undo-google'"
      : "google_event_id = 'caldav:claude-undo', caldav_href = 'https://dav.invalid/cal/family/claude-undo.ics', caldav_etag = '\"1\"'";
    const id = psql(`INSERT INTO events (calendar_id, title, description, start_at, end_at, all_day)
      SELECT calendar_id, 'Zahnarzt', 'Karte mitnehmen', start_at, end_at, false FROM events WHERE id = '${provider === "google" ? googleEventId : caldavEventId}' RETURNING id`).split("\n")[0];
    psql(`UPDATE events SET ${link} WHERE id = '${id}'`);
    const sent: { method: string; body: Record<string, unknown> }[] = [];
    let accepts = true;
    await page.route(`**/api/${provider}/events`, async (route) => {
      const method = route.request().method();
      sent.push({ method, body: route.request().postDataJSON() });
      await route.fulfill(method === "POST" && !accepts
        ? { status: 502, contentType: "application/json", body: '{"error":"stubbed"}' }
        : { status: 200, contentType: "application/json", body: "{}" });
    });
    await establishSession(page, joinCode, `${DEVICE}-${testInfo.project.name}`);

    for (accepts of [true, false]) {
      sent.length = 0;
      // WebKit refuses a goto that meets the app's own navigation after a load.
      await expect(() => page.goto(`/calendar?event=${id}`, { waitUntil: "domcontentloaded" })).toPass({ timeout: 60_000 });
      const sheet = page.locator("[data-event-sheet]");
      await expect(sheet).toBeVisible({ timeout: 60_000 });
      await page.waitForLoadState("load");
      await sheet.getByRole("button", { name: "Delete" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
      const undo = page.getByRole("button", { name: "Undo" });
      await expect(undo).toBeVisible({ timeout: 15_000 });
      expect(psql(`SELECT count(*) FROM events WHERE id = '${id}'`)).toBe("0");
      await undo.click();
      await expect.poll(() => sent.map((s) => s.method), { message: "the undo went to the provider" }).toEqual(["DELETE", "POST"]);
      expect(sent[1].body).toMatchObject({ event_id: id });
      // The same row, without links to what was deleted.
      expect(psql(`SELECT title, description, google_event_id IS NULL AND caldav_href IS NULL AND caldav_etag IS NULL FROM events WHERE id = '${id}'`))
        .toBe("Zahnarzt|Karte mitnehmen|t");
      await expect(page.getByText(/Event saved, but not sent to/)).toHaveCount(accepts ? 0 : 1);
    }
  });
}

test("a CalDAV event keeps its end too: the server re-reads the row it pushes", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const pushes: Record<string, unknown>[] = [];
  await page.route("**/api/caldav/events", async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    pushes.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });

  const form = await openEdit(page, testInfo, caldavEventId);
  await form.locator("#edit-title").fill("Skifreizeit Abfahrt Busbahnhof");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toBeHidden({ timeout: 15_000 });

  await expect.poll(() => pushes.length, { message: "the CalDAV push was sent" }).toBeGreaterThan(0);
  expect(pushes[0]).toMatchObject({ event_id: caldavEventId });
  // What the CalDAV route reads and sends on.
  expect(row(caldavEventId)).toEqual({ title: "Skifreizeit Abfahrt Busbahnhof", start: TRIP_START, end: TRIP_END });
});

/*
  Three of the smaller fixes, each of which a revert would otherwise leave green.
*/
test("a subscribed calendar's event is read only, and the calendar is not offered for a new one", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await establishSession(page, joinCode, `${DEVICE}-${testInfo.project.name}`);
  await page.goto(`/calendar?event=${icsEventId}`, { waitUntil: "domcontentloaded" });
  const sheet = page.locator("[data-event-sheet]");
  await expect(sheet).toBeVisible({ timeout: 60_000 });
  await expect(sheet.locator("[data-read-only]")).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Edit" })).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: "Delete" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);

  await page.getByRole("button", { name: "New event", exact: true }).first().click();
  const add = page.locator("[data-add-sheet]");
  await expect(add).toBeVisible();
  await add.locator("[data-calendar-select]").click();
  const options = page.getByRole("option");
  await expect(options.filter({ hasText: "Google family" })).toBeVisible();
  await expect(options.filter({ hasText: ICS_CALENDAR })).toHaveCount(0);
});

test("New event starts on the day that was tapped, not on today", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await establishSession(page, joinCode, `${DEVICE}-${testInfo.project.name}`);
  await page.goto("/calendar?date=2026-12-01", { waitUntil: "domcontentloaded" });
  // Thursday 17 December 2026: never today while this spec matters, and its number is unique in the grid.
  const day = page.getByRole("button", { name: /^Thursday,? (?:17 December|December 17)/ });
  await expect(day).toBeVisible({ timeout: 60_000 });
  await day.dispatchEvent("click");
  await expect(page.locator("[data-day-panel] h2")).toContainText("17");
  await page.getByRole("button", { name: "New event", exact: true }).first().click();
  const start = page.locator("[data-add-sheet] #add-start-date");
  await expect(start).toBeVisible();
  await expect(start).toHaveAttribute("aria-label", /Thursday,? (?:17 December|December 17)/);
});

test("a day whose events failed to load says so, not that it has none", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  let hits = 0;
  await establishSession(page, joinCode, `${DEVICE}-${testInfo.project.name}`);
  await page.route("**/rest/v1/events?**", async (route) => {
    hits++;
    await route.fulfill({ status: 500, contentType: "application/json", body: '{"message":"stubbed failure"}' });
  });
  await page.goto("/calendar?date=2026-12-09", { waitUntil: "domcontentloaded" });
  const panel = page.locator("[data-day-panel]");
  // The query retries before it gives up.
  await expect(panel).toContainText("This day's events couldn't be loaded.", { timeout: 60_000 });
  await expect(panel).not.toContainText("No events on this day");
  expect(hits, "the events stub was used").toBeGreaterThan(0);
});

test("day timeline separates overlapping appointments and adds in the free hour", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const calendar = psql(`SELECT calendar_id FROM events WHERE id = '${googleEventId}'`);
  psql(`INSERT INTO events (calendar_id, title, location, start_at, end_at, all_day) VALUES
    ('${calendar}', 'Dentist appointment', 'Dr. Becker', '2026-12-14 14:00+01', '2026-12-14 15:30+01', false),
    ('${calendar}', 'Soccer practice', 'School field', '2026-12-14 14:30+01', '2026-12-14 16:00+01', false),
    ('${calendar}', 'Piano lesson', 'Mrs. Lin', '2026-12-14 17:00+01', '2026-12-14 18:30+01', false)`);
  await establishSession(page, joinCode, `${DEVICE}-${testInfo.project.name}`);
  await page.goto("/calendar?date=2026-12-14", { waitUntil: "domcontentloaded" });
  const phone = (page.viewportSize()?.width ?? 0) < 640;
  if (phone) {
    const day = page.getByRole("button", { name: /^Monday,? (?:14 December|December 14)/ });
    await day.dispatchEvent("click", undefined, { timeout: 60000 });
  }
  const timeline = page.locator(phone ? "[data-day-sheet] [data-day-timeline]" : "[data-day-timeline]");
  await expect(timeline).toContainText("Overlap 14:30–15:30", { timeout: 60000 });
  const dentist = timeline.getByRole("button", { name: /Dentist appointment/ });
  const soccer = timeline.getByRole("button", { name: /Soccer practice/ });
  await expect(dentist).toContainText("Dr. Becker");
  await expect(soccer).toContainText("School field");
  const a = (await dentist.boundingBox())!;
  const b = (await soccer.boundingBox())!;
  expect(a.x + a.width).toBeLessThanOrEqual(b.x);
  expect(b.y).toBeGreaterThan(a.y);
  expect(b.y).toBeLessThan(a.y + a.height);
  expect(await timeline.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await timeline.getByRole("button", { name: /Free 16:00–17:00/ }).click();
  const add = page.locator("[data-add-sheet]");
  await expect(add.locator("#add-start-date")).toHaveAttribute("aria-label", /Monday,? (?:14 December|December 14)/);
  await expect(add.locator("#add-start-time")).toHaveValue("16:00");
  await expect(add.locator("#add-end-time")).toHaveValue("17:00");
});

test("a 12-hour household can edit and save a timed event", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  psql(`UPDATE settings SET value = '{"palette":"tiedenwerk","use24Hour":false,"showSeconds":false,"themeOverride":null}' WHERE family_id = '${familyId}' AND key = 'theme'`);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.route("**/api/google/events", (route) =>
    route.request().method() === "PATCH" ? route.fulfill({ status: 200, contentType: "application/json", body: "{}" }) : route.continue(),
  );

  // The sheet speaks the family's clock, the form what a time input takes: both times were empty.
  const form = await openEdit(page, testInfo, googleEventId, /Fri.*4:00\sPM/i);
  await expect(form.locator("#edit-start-time")).toHaveValue("08:00");
  await expect(form.locator("#edit-end-time")).toHaveValue("16:00");
  await form.locator("#edit-title").fill("Klassenfahrt Harz, 12-hour clock");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toBeHidden({ timeout: 15_000 });

  await expect.poll(() => row(googleEventId).title).toBe("Klassenfahrt Harz, 12-hour clock");
  expect(row(googleEventId)).toMatchObject({ start: TRIP_START, end: TRIP_END });
  expect(errors.filter((e) => /Invalid time value/.test(e)), "Save threw").toEqual([]);
});
