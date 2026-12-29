import { expect as playwrightExpect, test, type Page, type TestInfo } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createOwnFamily, deleteOwnFamilies } from "./helpers/own-family";
import { centre, dragMouse, finger, readyToDrag, weekPoint } from "./helpers/event-drag";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";

/**
 * Moving events in the calendar by hand: with the mouse, a finger and the
 * keys, in the week and in the month, and what is saved, undone or refused.
 *
 * The family is the spec's own, in Berlin, while the browser says it is in New
 * York: every time below is the family's. Google and CalDAV are stubbed at
 * the page's own requests, so the service worker is blocked.
 */
// A dev server compiles a route on its first call, and a save is only seen once it has answered.
const expect = playwrightExpect.configure({ timeout: 20_000 });
const familyCode = process.env.FAMILY_CODE;
test.skip(!familyCode, "Set FAMILY_CODE for the local stack");
test.use({ serviceWorkers: "block", timezoneId: "America/New_York", locale: "en-GB", hasTouch: true });

const psql = (sql: string) =>
  execFileSync("docker", ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-c", sql], { encoding: "utf8" }).trim();

const DEVICE = "claude-calendar-drag";
let prefix = "";
let familyId = "";
let joinCode = "";
let own = "";
let google = "";
let caldav = "";
let feed = "";
let holidays = "";
let person = "";
let made = 0;

test.beforeAll(async ({}, testInfo) => {
  prefix = `e2e-calendar-drag-${testInfo.project.name}-`;
  const family = createOwnFamily(prefix);
  familyId = family.id;
  joinCode = family.joinCode;
  psql(`INSERT INTO settings (family_id, key, value) VALUES
    ('${familyId}', 'locale', '"en"'), ('${familyId}', 'timezone', '"Europe/Berlin"'), ('${familyId}', 'screensaver', '{"screensaverTimeout":0}'),
    ('${familyId}', 'theme', '{"palette":"tiedenwerk","use24Hour":true,"showSeconds":false,"themeOverride":null}')`);
  person = psql(`INSERT INTO people (family_id, name, color, birth_date) VALUES ('${familyId}', 'Jonas', '#2f8f5b', '2015-03-19') RETURNING id`).split("\n")[0];
  const calendar = (name: string, columns = "", values = "") =>
    psql(`INSERT INTO calendars (family_id, name, color${columns}) VALUES ('${familyId}', '${name}', '#3f7fb5'${values}) RETURNING id`).split("\n")[0];
  own = calendar("Family");
  google = calendar("Google family", ", google_calendar_id", ", 'claude-drag@group.calendar.google.com'");
  caldav = calendar("CalDAV family", ", caldav_url, caldav_server_url", ", 'https://dav.invalid/cal/', 'https://dav.invalid/'");
  feed = calendar("Handball club", ", ics_url", ", 'https://ics.invalid/club.ics'");
  holidays = calendar("Public holidays", ", is_holidays", ", true");
});
// The family takes its devices with it.
test.afterAll(() => {
  if (prefix) deleteOwnFamilies(prefix);
});
test.beforeEach(() => {
  psql(`DELETE FROM events WHERE calendar_id IN (SELECT id FROM calendars WHERE family_id = '${familyId}')`);
  psql(`DELETE FROM event_series WHERE family_id = '${familyId}'`);
});

/** An event at the family's own times, "2027-03-16 14:00". */
function event(title: string, start: string, end: string, { calendar = own, who = false, allDay = false } = {}): string {
  made += 1;
  return psql(`INSERT INTO events (calendar_id, title, start_at, end_at, all_day, starts_on, ends_on, person_id${calendar === google ? ", google_event_id" : ""})
    VALUES ('${calendar}', '${title}', '${start}'::timestamp AT TIME ZONE 'Europe/Berlin', '${end}'::timestamp AT TIME ZONE 'Europe/Berlin', ${allDay},
      ${allDay ? `'${start.slice(0, 10)}', '${end.slice(0, 10)}'` : "NULL, NULL"}, ${who ? `'${person}'` : "NULL"}${calendar === google ? `, 'claude-drag-${made}'` : ""}) RETURNING id`).split("\n")[0];
}
const when = (id: string) =>
  psql(`SELECT to_char(start_at AT TIME ZONE 'Europe/Berlin', 'MM-DD HH24:MI') || ' - ' || to_char(end_at AT TIME ZONE 'Europe/Berlin', 'MM-DD HH24:MI') FROM events WHERE id = '${id}'`);
const instants = (id: string) => psql(`SELECT start_at, end_at, all_day, starts_on, ends_on FROM events WHERE id = '${id}'`);

async function open(page: Page, testInfo: TestInfo, view: "week" | "month" = "week", date = "2027-03-16") {
  test.setTimeout(240_000);
  await establishSession(page, joinCode, `${DEVICE}-${testInfo.project.name}`);
  await expect(() => page.goto(`/calendar?date=${date}`, { waitUntil: "domcontentloaded" })).toPass({ timeout: 90_000 });
  await expect(page.locator("[data-month-view]").first()).toBeVisible({ timeout: 90_000 });
  if (view === "week") {
    await page.getByRole("radio", { name: "Week" }).or(page.getByRole("button", { name: "Week", exact: true })).first().click();
    await expect(page.locator("[data-time-grid]")).toBeVisible();
  }
  await readyToDrag(page);
  // The grid's own entrance, and a second navigation to the same address.
  await page.waitForTimeout(1200);
}
const block = (page: Page, id: string) => page.locator(`[data-event-drag] [data-event-id="${id}"]`).first();
const seen = async (page: Page, id: string) => {
  await block(page, id).evaluate((el) => el.scrollIntoView({ block: "center", inline: "center" }));
  await page.waitForTimeout(150);
  return centre(block(page, id));
};
const phone = (page: Page) => page.viewportSize()!.width < 640;
const undo = (page: Page) => page.getByRole("button", { name: "Undo" });
/** The day in the pill, in the order the family's region writes it. */
const on = (day: number) => new RegExp(`${day} March|March ${day}`);
const pill = (page: Page) => page.locator("[data-drag-pill]");

test.describe("in the week", () => {
  test("mouse: another day and time in steps of 15 minutes, saved, and undone to what it was", async ({ page }, testInfo) => {
    const id = event("Dentist", "2027-03-16 14:00", "2027-03-16 15:00");
    const before = instants(id);
    await open(page, testInfo);
    const from = await seen(page, id);
    const day = phone(page) ? "2027-03-17" : "2027-03-18";
    const to = await weekPoint(page, day, 15.5);
    const zero = await weekPoint(page, "2027-03-16", 14);
    // Seven pixels off: it still lands on the quarter hour.
    await dragMouse(page, from, { x: to.x, y: to.y + (from.y - zero.y) + 6 }, false);
    await expect(pill(page)).toContainText("15:30 to 16:30");
    await expect(pill(page)).toContainText(phone(page) ? on(17) : on(18));
    await expect(page.locator("[data-drag-ghost]")).toBeVisible();
    expect(await block(page, id).evaluate((el) => getComputedStyle(el).outlineStyle), "the old place stays, dashed").toBe("dashed");
    expect(instants(id), "nothing is saved before it is dropped").toBe(before);
    await page.mouse.up();
    await expect(page.locator("[data-sonner-toast]")).toContainText(/Dentist is now on (Mar 1[78]|1[78] Mar), 15:30 to 16:30/);
    const landed = phone(page) ? "03-17 15:30 - 03-17 16:30" : "03-18 15:30 - 03-18 16:30";
    expect(when(id)).toBe(landed);
    await expect(page.locator("[data-event-sheet]"), "the click after a drag opens nothing").toHaveCount(0);

    await undo(page).click();
    await expect.poll(() => instants(id)).toBe(before);
    await expect(block(page, id)).toHaveAttribute("aria-label", /14:00 - 15:00/);
  });

  test("mouse: a click still opens the event, and Escape lets go of it", async ({ page }, testInfo) => {
    const id = event("Dentist", "2027-03-16 14:00", "2027-03-16 15:00");
    const before = instants(id);
    await open(page, testInfo);
    const from = await seen(page, id);
    await dragMouse(page, from, { x: from.x, y: from.y + 60 }, false);
    await expect(pill(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(pill(page)).toHaveCount(0);
    await page.mouse.up();
    expect(instants(id)).toBe(before);
    await page.waitForTimeout(200);
    await page.mouse.click(from.x, from.y);
    await expect(page.locator("[data-event-sheet]")).toContainText("Dentist");
  });

  test("mouse: the lower edge makes it longer, and a quarter of an hour is the least", async ({ page }, testInfo) => {
    const id = event("Dentist", "2027-03-16 14:00", "2027-03-16 15:00");
    await open(page, testInfo);
    await seen(page, id);
    const box = (await block(page, id).boundingBox())!;
    const edge = { x: box.x + box.width / 2, y: box.y + box.height - 3 };
    await dragMouse(page, edge, { x: edge.x, y: edge.y + box.height / 4 }, false);
    await expect(pill(page)).toContainText("14:00 to 15:15");
    await expect(pill(page)).toContainText("1 hour 15 minutes");
    await page.mouse.move(edge.x, edge.y - box.height * 1.2, { steps: 5 });
    await expect(pill(page)).toContainText("14:00 to 14:15");
    await expect(pill(page)).toContainText("15 minutes");
    await page.mouse.up();
    await expect.poll(() => when(id)).toBe("03-16 14:00 - 03-16 14:15");
  });

  test("finger: a hold lifts it, then it follows and the page stays still", async ({ page }, testInfo) => {
    const id = event("Dentist", "2027-03-16 14:00", "2027-03-16 15:00");
    await open(page, testInfo);
    const from = await seen(page, id);
    const height = await page.locator("[data-time-grid]").evaluate((el) => Number((el as HTMLElement).dataset.hourHeight));
    const scroll = () => page.evaluate(() => [window.scrollY, document.querySelector("[data-week-scroller]")!.scrollTop, document.querySelector("[data-week-scroller]")!.scrollLeft].map(Math.round));
    const still = await scroll();
    const hand = await finger(page);
    await hand.down(from);
    await expect(page.locator("[data-drag-ghost]")).toBeVisible();
    await expect(pill(page)).toHaveCount(0);
    await hand.move({ x: from.x, y: from.y - height * 1.25 });
    await expect(pill(page)).toContainText("12:45 to 13:45");
    expect(await scroll(), "nothing scrolls under the finger").toEqual(still);
    await hand.up();
    await expect.poll(() => when(id)).toBe("03-16 12:45 - 03-16 13:45");
    await expect(page.locator("[data-event-sheet]")).toHaveCount(0);
  });

  test("finger: a tap opens the event; a swipe that begins on it scrolls", async ({ page }, testInfo) => {
    const id = event("Dentist", "2027-03-16 14:00", "2027-03-16 15:00");
    const before = instants(id);
    await open(page, testInfo);
    const from = await seen(page, id);
    const hand = await finger(page);
    const top = () => page.locator("[data-week-scroller]").evaluate((el) => el.scrollTop);
    const at = await top();
    await hand.down(from);
    await hand.move({ x: from.x, y: from.y - 150 }, 10);
    await expect(page.locator("[data-drag-ghost]")).toHaveCount(0);
    await hand.up();
    if (hand.real) {
      const room = await page.locator("[data-week-scroller]").evaluate((el) => el.scrollHeight - el.clientHeight);
      if (room > 60) await expect.poll(top).not.toBe(at);
    }
    await page.waitForTimeout(700);
    const tap = await seen(page, id);
    await page.touchscreen.tap(tap.x, tap.y);
    await expect(page.locator("[data-event-sheet]")).toContainText("Dentist");
    expect(instants(id)).toBe(before);
  });

  test("finger: let go without moving, it has handles of 48px; the lower one makes it longer, a tap opens it", async ({ page }, testInfo) => {
    const id = event("Dentist", "2027-03-16 14:00", "2027-03-16 14:15");
    const next = event("Piano", "2027-03-16 14:15", "2027-03-16 14:30");
    await open(page, testInfo);
    const from = await seen(page, id);
    const hand = await finger(page);
    await hand.down(from);
    await expect(page.locator("[data-drag-ghost]")).toBeVisible();
    await hand.up();
    for (const grip of ["start", "end"]) {
      const box = (await page.locator(`[data-grip=${grip}]`).boundingBox())!;
      expect(Math.min(box.width, box.height), `the ${grip} handle`).toBeGreaterThanOrEqual(47.5);
    }
    const height = await page.locator("[data-time-grid]").evaluate((el) => Number((el as HTMLElement).dataset.hourHeight));
    const grip = await centre(page.locator("[data-grip=end]"));
    await hand.down(grip);
    await hand.move({ x: grip.x, y: grip.y + height / 2 });
    await expect(pill(page)).toContainText("14:00 to 14:45");
    await hand.up();
    await expect.poll(() => when(id)).toBe("03-16 14:00 - 03-16 14:45");
    await expect(page.locator("[data-grip]")).toHaveCount(0);

    // Lifted and tapped: it opens. The short one beside it was never in the way.
    const beside = await seen(page, next);
    await hand.down(beside);
    await expect(page.locator("[data-drag-ghost]")).toBeVisible();
    await hand.up();
    const tap = await centre(page.locator("[data-drag-ghost]"));
    await page.touchscreen.tap(tap.x, tap.y);
    await expect(page.locator("[data-event-sheet]")).toContainText("Piano");
    await expect(page.locator("[data-drag-ghost]")).toHaveCount(0);
  });

  test("short events next to each other: a tap opens the one that was tapped", async ({ page }, testInfo) => {
    const first = event("First", "2027-03-16 14:00", "2027-03-16 14:30");
    const second = event("Second", "2027-03-16 14:30", "2027-03-16 15:00");
    await open(page, testInfo);
    for (const [id, title] of [[first, "First"], [second, "Second"]] as const) {
      const at = await seen(page, id);
      await page.touchscreen.tap(at.x, at.y);
      await expect(page.locator("[data-event-sheet]")).toContainText(title);
      await page.keyboard.press("Escape");
      await expect(page.locator("[data-event-sheet]")).toHaveCount(0);
      await page.waitForTimeout(400);
    }
  });

  test("finger: at the edge the week moves on, and the event is dropped in the next one", async ({ page }, testInfo) => {
    const id = event("Dentist", "2027-03-21 14:00", "2027-03-21 15:00");
    await open(page, testInfo, "week", "2027-03-21");
    const from = await seen(page, id);
    const hand = await finger(page);
    await hand.down(from);
    await expect(page.locator("[data-drag-ghost]")).toBeVisible();
    const edge = await page.locator("[data-week-scroller]").evaluate((el) => Math.min(el.getBoundingClientRect().right, innerWidth) - 4);
    await hand.move({ x: edge, y: from.y });
    await expect(page.locator("[data-drag-edge=right]")).toBeVisible();
    await expect(page.locator('[data-day-column="2027-03-22"]')).toBeAttached({ timeout: 8_000 });
    const monday = (await page.locator('[data-day-column="2027-03-22"]').boundingBox())!;
    await hand.move({ x: monday.x + monday.width / 2, y: from.y });
    await expect(pill(page)).toContainText(on(22));
    await hand.up();
    await expect.poll(() => when(id)).toBe("03-22 14:00 - 03-22 15:00");
    await expect(block(page, id)).toBeVisible();
  });

  test("it can be pulled to an hour the week did not show, and stops at midnight", async ({ page }, testInfo) => {
    const id = event("Film", "2027-03-16 20:00", "2027-03-16 21:30");
    await open(page, testInfo);
    const from = await seen(page, id);
    const bottom = await page.locator("[data-week-scroller]").evaluate((el) => Math.min(el.getBoundingClientRect().bottom, innerHeight) - 4);
    await dragMouse(page, from, { x: from.x, y: bottom }, false);
    await expect(page.locator('[data-time-grid][data-end-hour="24"]')).toBeAttached({ timeout: 10_000 });
    await expect(pill(page)).toContainText("22:30 to 00:00", { timeout: 10_000 });
    await page.mouse.up();
    await expect.poll(() => when(id)).toBe("03-16 22:30 - 03-17 00:00");
    await expect(block(page, id), "still in the hours of its own day").toHaveAttribute("aria-label", /22:30 - 00:00/);
  });

  test("the person's other appointment is named, and dropping there is allowed", async ({ page }, testInfo) => {
    const id = event("Dentist", "2027-03-16 14:00", "2027-03-16 15:00", { who: true });
    const other = event("Football", "2027-03-16 17:00", "2027-03-16 18:30", { who: true });
    event("Somebody else", "2027-03-16 15:45", "2027-03-16 16:15");
    await open(page, testInfo);
    const from = await seen(page, id);
    const height = await page.locator("[data-time-grid]").evaluate((el) => Number((el as HTMLElement).dataset.hourHeight));
    await dragMouse(page, from, { x: from.x, y: from.y + height * 1.5 }, false);
    await expect(pill(page)).toContainText("15:30 to 16:30");
    await expect(pill(page), "somebody else's appointment is no clash").not.toContainText("has");
    await page.mouse.move(from.x, from.y + height * 2.25, { steps: 4 });
    await expect(pill(page)).toContainText("Jonas has Football from 17:00");
    expect(await block(page, other).evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe("none");
    await page.mouse.up();
    await expect.poll(() => when(id)).toBe("03-16 16:15 - 03-16 17:15");
  });

  test("the night the clocks change: an hour that does not exist becomes the next one that does", async ({ page }, testInfo) => {
    // 28 March 2027, 02:00 is followed by 03:00 in Berlin.
    const id = event("Shift", "2027-03-27 02:15", "2027-03-27 03:15");
    await open(page, testInfo, "week", "2027-03-27");
    await block(page, id).focus();
    await page.keyboard.press("Shift+ArrowRight");
    await expect(pill(page)).toContainText("03:15 to 04:15");
    await page.keyboard.press("Enter");
    await expect.poll(() => when(id)).toBe("03-28 03:15 - 03-28 04:15");
  });
});

test.describe("with the keys", () => {
  test("Shift and arrows, plus and minus, Enter, Escape; Enter alone opens it", async ({ page }, testInfo) => {
    const id = event("Dentist", "2027-03-16 14:05", "2027-03-16 15:00");
    const before = instants(id);
    await open(page, testInfo);
    await block(page, id).focus();
    await page.keyboard.press("Shift+ArrowDown");
    await expect(page.locator("[data-drag-ghost]")).toBeFocused();
    await expect(page.locator("[data-drag-keys]")).toContainText("save");
    await expect(pill(page), "to the quarter hour").toContainText("14:15 to 15:10");
    await page.keyboard.press("Shift+ArrowRight");
    await page.keyboard.press("+");
    await expect(pill(page)).toContainText("14:15 to 15:15");
    await expect(page.locator("[data-drag-status]"), "said to a screen reader").toContainText("14:15 to 15:15");
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-drag-ghost]")).toHaveCount(0);
    await expect(block(page, id)).toBeFocused();
    expect(instants(id)).toBe(before);

    await page.keyboard.press("Shift+ArrowDown");
    await page.keyboard.press("Shift+ArrowDown");
    await page.keyboard.press("-");
    await expect(pill(page)).toContainText("14:30 to 15:15");
    // Over the end of the week, and on.
    for (let i = 0; i < 6; i++) await page.keyboard.press("Shift+ArrowRight");
    await expect(page.locator('[data-day-column="2027-03-22"] [data-drag-ghost]')).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(() => when(id)).toBe("03-22 14:30 - 03-22 15:15");
    await expect(page.locator("[data-event-sheet]")).toHaveCount(0);
    await expect(block(page, id)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("[data-event-sheet]")).toContainText("Dentist");
  });
});

test.describe("in the month", () => {
  test("another day, the times stay; an event over several days keeps its length", async ({ page }, testInfo) => {
    const id = event("Dentist", "2027-03-16 14:00", "2027-03-16 15:00");
    const trip = event("Trip", "2027-03-09 00:00", "2027-03-11 23:59", { allDay: true });
    const before = instants(trip);
    if (phone(page)) {
      // The month is dots there: nothing to take hold of.
      test.setTimeout(240_000);
      await establishSession(page, joinCode, `${DEVICE}-${testInfo.project.name}`);
      await page.goto("/calendar?date=2027-03-16", { waitUntil: "domcontentloaded" });
      await expect(page.locator("[data-month-view]").first()).toBeVisible({ timeout: 90_000 });
      await expect(page.locator("[data-event-drag] [data-event-id]:visible")).toHaveCount(0);
      return;
    }
    await open(page, testInfo, "month");
    const cell = async (day: string) => {
      const box = (await page.locator(`[data-drop-day="${day}"]`).boundingBox())!;
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const height = page.viewportSize()!.height;
    await page.locator('[data-drop-day="2027-03-18"]').evaluate((el) => el.scrollIntoView({ block: "center" }));
    const to = await cell("2027-03-18");
    expect(to.y).toBeLessThan(height);
    await dragMouse(page, await centre(block(page, id)), to, false);
    await expect(pill(page)).toContainText(on(18));
    await expect(pill(page)).toContainText("stays 14:00 to 15:00");
    await expect(page.locator("[data-drag-chip]")).toContainText("Dentist");
    await page.mouse.up();
    await expect.poll(() => when(id)).toBe("03-18 14:00 - 03-18 15:00");

    // Taken on its middle day, carried a week and two days on.
    const middle = page.locator(`[data-drop-day="2027-03-10"] [data-event-id="${trip}"]`);
    await dragMouse(page, await centre(middle), await cell("2027-03-19"), false);
    await page.mouse.up();
    await expect.poll(() => psql(`SELECT starts_on, ends_on, all_day FROM events WHERE id = '${trip}'`)).toBe("2027-03-18|2027-03-20|t");
    await expect(page.locator("[data-sonner-toast]").first()).toContainText(/Trip is now from (18 Mar to 20 Mar|Mar 18 to Mar 20)/);
    await undo(page).first().click();
    await expect.poll(() => instants(trip)).toBe(before);
  });

  test("a finger holds a chip and carries it to another day; the keys do the same", async ({ page }, testInfo) => {
    test.skip(phone(page), "dots on a phone");
    const id = event("Dentist", "2027-03-16 14:00", "2027-03-16 15:00");
    await open(page, testInfo, "month");
    await page.locator('[data-drop-day="2027-03-18"]').evaluate((el) => el.scrollIntoView({ block: "center" }));
    const hand = await finger(page);
    await hand.down(await centre(block(page, id)));
    await expect(page.locator("[data-drag-chip]")).toBeVisible();
    await hand.move(await centre(page.locator('[data-drop-day="2027-03-17"]')));
    await expect(pill(page)).toContainText(on(17));
    await hand.up();
    await expect.poll(() => when(id)).toBe("03-17 14:00 - 03-17 15:00");
    await block(page, id).focus();
    await page.keyboard.press("Shift+ArrowDown");
    await page.keyboard.press("Shift+ArrowLeft");
    await page.keyboard.press("Enter");
    await expect.poll(() => when(id)).toBe("03-23 14:00 - 03-23 15:00");
  });
});

test.describe("what is saved, and what is not", () => {
  test("Google and CalDAV get the new times by the form's way, and say when they did not", async ({ page }, testInfo) => {
    const g = event("Google one", "2027-03-16 10:00", "2027-03-16 11:00", { calendar: google });
    const c = event("CalDAV one", "2027-03-16 14:00", "2027-03-16 15:00", { calendar: caldav });
    const sent: { to: string; body: Record<string, unknown> }[] = [];
    for (const to of ["google", "caldav"]) {
      await page.route(`**/api/${to}/events`, async (route) => {
        sent.push({ to, body: route.request().postDataJSON() });
        await route.fulfill({ status: to === "google" ? 200 : 503, contentType: "application/json", body: to === "google" ? "{}" : '{"error":"stubbed"}' });
      });
    }
    await open(page, testInfo);
    const height = await page.locator("[data-time-grid]").evaluate((el) => Number((el as HTMLElement).dataset.hourHeight));
    for (const id of [g, c]) {
      const from = await seen(page, id);
      await dragMouse(page, from, { x: from.x, y: from.y + height });
      await expect.poll(() => sent.length).toBe(id === g ? 1 : 2);
    }
    expect(sent[0]).toMatchObject({ to: "google", body: { event_id: g, start_at: "2027-03-16T10:00:00.000Z", end_at: "2027-03-16T11:00:00.000Z", all_day: false } });
    expect(sent[0].body, "only the times go out").not.toHaveProperty("title");
    expect(sent[1]).toMatchObject({ to: "caldav", body: { event_id: c } });
    expect(when(c)).toBe("03-16 15:00 - 03-16 16:00");
    await expect(page.getByText(/not sent to the CalDAV server/)).toBeVisible();
  });

  test("a save that fails puts it back and says so", async ({ page }, testInfo) => {
    const id = event("Dentist", "2027-03-16 14:00", "2027-03-16 15:00");
    let hits = 0;
    await page.route("**/rest/v1/events?**", (route) => {
      if (route.request().method() !== "PATCH") return route.fallback();
      hits += 1;
      return route.fulfill({ status: 500, contentType: "application/json", body: '{"message":"stubbed failure"}' });
    });
    await open(page, testInfo);
    const from = await seen(page, id);
    await dragMouse(page, from, { x: from.x, y: from.y + 90 });
    await expect(page.locator("[data-sonner-toast]")).toContainText("Dentist could not be saved and is back in its old place.");
    expect(hits).toBeGreaterThan(0);
    await expect(block(page, id)).toHaveAttribute("aria-label", /14:00 - 15:00/);
    await expect(undo(page)).toHaveCount(0);
  });

  test("without a network it goes back at once, instead of being saved some time later", async ({ page, context }, testInfo) => {
    const id = event("Dentist", "2027-03-16 14:00", "2027-03-16 15:00");
    await open(page, testInfo);
    const from = await seen(page, id);
    await context.setOffline(true);
    await dragMouse(page, from, { x: from.x, y: from.y + 90 });
    await expect(page.locator("[data-sonner-toast]")).toContainText("Dentist could not be saved and is back in its old place.");
    await context.setOffline(false);
    await page.waitForTimeout(1500);
    expect(when(id)).toBe("03-16 14:00 - 03-16 15:00");
  });

  test("changed on another screen meanwhile: that change stands, and undo does not undo it either", async ({ page }, testInfo) => {
    const id = event("Dentist", "2027-03-16 14:00", "2027-03-16 15:00");
    // The page does not hear of it: only the save can notice.
    await page.route("**/api/realtime**", (route) => route.abort());
    await open(page, testInfo);
    const from = await seen(page, id);
    const elsewhere = (hour: string) => psql(`UPDATE events SET start_at = '2027-03-16 ${hour}:00+01', end_at = '2027-03-16 ${hour}:30+01' WHERE id = '${id}'`);
    await dragMouse(page, from, { x: from.x, y: from.y + 60 }, false);
    elsewhere("09");
    await page.mouse.up();
    await expect(page.locator("[data-sonner-toast]").first()).toContainText("Dentist was changed somewhere else");
    expect(when(id)).toBe("03-16 09:00 - 03-16 09:30");
    await expect(block(page, id)).toHaveAttribute("aria-label", /09:00 - 09:30/);

    const again = await seen(page, id);
    await dragMouse(page, again, { x: again.x, y: again.y + 60 });
    await expect(undo(page)).toBeVisible();
    elsewhere("11");
    await undo(page).click();
    await expect(page.getByText(/Dentist was changed somewhere else/).first()).toBeVisible();
    await page.waitForTimeout(500);
    expect(when(id)).toBe("03-16 11:00 - 03-16 11:30");
  });

  test("a subscription, a holiday and a birthday stay where they are and say why", async ({ page }, testInfo) => {
    const movable = event("Dentist", "2027-03-16 09:00", "2027-03-16 10:00");
    const match = event("Match", "2027-03-16 14:00", "2027-03-16 15:00", { calendar: feed });
    const day = event("Founding day", "2027-03-16 00:00", "2027-03-16 23:59", { calendar: holidays, allDay: true });
    const before = [match, day].map(instants);
    await open(page, testInfo);
    await expect(block(page, movable)).toHaveAttribute("data-can-move", "true");
    const from = await seen(page, match);
    await dragMouse(page, from, { x: from.x, y: from.y + 60 });
    await expect(page.locator("[data-sonner-toast]")).toContainText("You can only read this event here. It comes from the calendar “Handball club”.");
    await expect(page.locator("[data-drag-lock]")).toBeVisible();
    await expect(page.locator("[data-event-sheet]")).toHaveCount(0);

    const hand = await finger(page);
    await hand.down(await seen(page, match));
    await page.waitForTimeout(450);
    await expect(page.locator("[data-drag-ghost]")).toHaveCount(0);
    await hand.up();
    await page.waitForTimeout(200);
    await expect(page.locator("[data-event-sheet]")).toHaveCount(0);

    await block(page, day).focus();
    await page.keyboard.press("Shift+ArrowRight");
    await expect(page.locator("[data-sonner-toast]")).toContainText("Holidays stay where they are.");
    const birthday = page.locator('[data-event-drag] [data-event-id^="bday:"]').first();
    await birthday.focus();
    await page.keyboard.press("Shift+ArrowRight");
    await expect(page.locator("[data-sonner-toast]")).toContainText("You change a birthday on the Birthdays page.");
    expect([match, day].map(instants)).toEqual(before);
  });
});

test.describe("a repeating event", () => {
  /** Tuesdays 15:30 to 16:30, made by the app's own route. */
  async function piano(page: Page, day = "2027-03-02", rule = "FREQ=WEEKLY;UNTIL=20270420") {
    const made = await page.request.post("/api/calendar/series", {
      data: {
        family_id: familyId, calendar_id: own, title: "Piano", start_at: `${day}T14:30:00.000Z`, end_at: `${day}T15:30:00.000Z`,
        all_day: false, person_id: person, rule, time_zone: "Europe/Berlin",
      },
    });
    expect(made.ok(), await made.text()).toBe(true);
  }
  const occurrences = () =>
    psql(`SELECT string_agg(to_char(start_at AT TIME ZONE 'Europe/Berlin', 'MM-DD HH24:MI') || '-' || to_char(end_at AT TIME ZONE 'Europe/Berlin', 'HH24:MI') || CASE WHEN series_exception THEN '!' ELSE '' END, ' ' ORDER BY start_at)
      FROM events WHERE title = 'Piano' AND calendar_id = '${own}'`);
  const series = () => psql(`SELECT rule, first_start_at, first_end_at, title, person_id, generated_through, extend_on, skipped_days FROM event_series WHERE family_id = '${familyId}'`);

  test("asks which ones; cancelling puts it back, one of them, all of them, and undo", async ({ page }, testInfo) => {
    event("Anchor", "2027-03-15 09:00", "2027-03-15 10:00");
    await establishSession(page, joinCode, `${DEVICE}-${testInfo.project.name}`);
    await piano(page);
    const id = psql(`SELECT id FROM events WHERE title = 'Piano' AND series_day = '2027-03-16' AND calendar_id = '${own}'`);
    const all = occurrences();
    const template = series();
    await open(page, testInfo);
    const height = await page.locator("[data-time-grid]").evaluate((el) => Number((el as HTMLElement).dataset.hourHeight));
    const day = "2027-03-17";
    const drag = async () => {
      const at = page.locator('[data-day-column="2027-03-16"] [data-event-id]').filter({ hasText: "Piano" });
      await at.evaluate((el) => el.scrollIntoView({ block: "center", inline: "center" }));
      await page.waitForTimeout(150);
      const from = await centre(at);
      const to = await weekPoint(page, day, 12);
      await dragMouse(page, from, { x: to.x, y: from.y - height });
      await expect(page.getByRole("alertdialog")).toBeVisible();
    };
    const dialog = page.getByRole("alertdialog");
    await drag();
    for (const button of await dialog.getByRole("button").all()) expect(await button.evaluate((el) => (el as HTMLElement).offsetHeight)).toBeGreaterThanOrEqual(48);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(block(page, id)).toHaveAttribute("aria-label", /15:30 - 16:30/);
    expect(occurrences()).toBe(all);

    await drag();
    await dialog.getByRole("button", { name: "This event" }).click();
    await expect(undo(page)).toBeVisible();
    expect(when(id)).toBe("03-17 14:30 - 03-17 15:30");
    expect(occurrences().split(" ").length).toBe(all.split(" ").length);
    await undo(page).click();
    await expect.poll(() => when(id)).toBe("03-16 15:30 - 03-16 16:30");

    // A series of its own for "all": the one above has an occurrence changed by itself.
    psql(`DELETE FROM event_series WHERE family_id = '${familyId}'`);
    await piano(page);
    await expect(page.locator('[data-day-column="2027-03-16"] [data-event-id]').filter({ hasText: "Piano" })).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    await open(page, testInfo);
    await drag();
    await dialog.getByRole("button", { name: "All events" }).click();
    await expect(undo(page)).toBeVisible();
    // One fewer: the last is now a day after the repeat's end, as when the form moves it.
    expect(occurrences().split(" ").filter((o) => o.startsWith("14:30-15:30")).length).toBe(all.split(" ").length / 2 - 1);
    expect(occurrences()).toContain("03-24 14:30-15:30");
    await undo(page).click();
    await expect.poll(occurrences).toBe(all);
    expect(series()).toBe(template);
  });

  for (const rule of ["FREQ=WEEKLY", "FREQ=DAILY"]) {
    test(`all of a ${rule} that has been going for weeks, moved two days back: undo brings back every one`, async ({ page }, testInfo) => {
      await establishSession(page, joinCode, `${DEVICE}-${testInfo.project.name}`);
      const day = (days: number) => psql(`SELECT (now() AT TIME ZONE 'Europe/Berlin')::date + ${days}`);
      await piano(page, day(-21), rule);
      const id = psql(`SELECT id FROM events WHERE title = 'Piano' AND series_day = '${day(7)}' AND calendar_id = '${own}'`);
      const all = occurrences();
      const template = series();
      await open(page, testInfo, "week", day(7));
      await block(page, id).focus();
      await page.keyboard.press("Shift+ArrowLeft");
      await page.keyboard.press("Shift+ArrowLeft");
      await page.keyboard.press("Shift+ArrowUp");
      await page.keyboard.press("Enter");
      await page.getByRole("alertdialog").getByRole("button", { name: "All events" }).click();
      await expect(undo(page)).toBeVisible();
      expect(occurrences()).not.toBe(all);
      await undo(page).click();
      await expect.poll(occurrences).toBe(all);
      expect(series()).toBe(template);
    });
  }

  /** A daily one going for three weeks, some days of it deleted, moved two days back with the keys for all. */
  async function movedBack(page: Page, testInfo: TestInfo, deleted: number[]) {
    await establishSession(page, joinCode, `${DEVICE}-${testInfo.project.name}`);
    const day = (days: number) => psql(`SELECT (now() AT TIME ZONE 'Europe/Berlin')::date + ${days}`);
    await piano(page, day(-21), "FREQ=DAILY");
    for (const days of deleted) psql(`DELETE FROM events WHERE title = 'Piano' AND series_day = '${day(days)}' AND calendar_id = '${own}'`);
    const id = psql(`SELECT id FROM events WHERE title = 'Piano' AND series_day = '${day(7)}' AND calendar_id = '${own}'`);
    const before = { all: occurrences(), template: series() };
    expect(before.template, "the deleted days are kept").toContain(day(deleted[0]));
    await open(page, testInfo, "week", day(7));
    await block(page, id).focus();
    await page.keyboard.press("Shift+ArrowLeft");
    await page.keyboard.press("Shift+ArrowLeft");
    await page.keyboard.press("Shift+ArrowUp");
    await page.keyboard.press("Enter");
    await page.getByRole("alertdialog").getByRole("button", { name: "All events" }).click();
    await expect(page.locator("[data-sonner-toast]")).toContainText("Piano is now on");
    return before;
  }

  test("all of a daily one with yesterday deleted, moved two days back: undo leaves yesterday deleted and nothing else", async ({ page }, testInfo) => {
    const before = await movedBack(page, testInfo, [-1]);
    expect(occurrences()).not.toBe(before.all);
    await undo(page).click();
    await expect.poll(occurrences).toBe(before.all);
    expect(series()).toBe(before.template);
  });

  test("where the deleted days of both sides fall together there is no way back, and it says so", async ({ page }, testInfo) => {
    await movedBack(page, testInfo, [-1, 1]);
    await expect(page.locator("[data-sonner-toast]")).toContainText("This move can't be undone in one step");
    await expect(undo(page)).toHaveCount(0);
  });
});

test("a wall screen that is turned: events still move, by hand and with the keys", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "a wall screen is no phone");
  test.setTimeout(240_000);
  const id = event("Dentist", "2027-03-16 14:00", "2027-03-16 15:00");
  const name = `${DEVICE}-wall-${testInfo.project.name}`;
  await page.setViewportSize({ width: 1920, height: 1080 });
  await establishSession(page, joinCode, name);
  psql(`UPDATE devices SET is_kiosk = true WHERE hardware_id = 'e2e-${name}'`);
  const cookie = (await page.context().cookies()).find((c) => c.name === "tiedenwerk-family")!;
  const value = JSON.parse(decodeURIComponent(cookie.value));
  value.state.device.is_kiosk = true;
  await page.context().addCookies([{ ...cookie, value: encodeURIComponent(JSON.stringify(value)) }]);
  await expect(() => page.goto("/calendar?date=2027-03-16", { waitUntil: "domcontentloaded" })).toPass({ timeout: 90_000 });
  await page.getByRole("radio", { name: "Week" }).or(page.getByRole("button", { name: "Week", exact: true })).first().click();
  await readyToDrag(page);
  await page.waitForTimeout(1200);

  const wall = page.locator("[data-calendar-page][data-wall]");
  const lifts = async () => {
    const from = await seen(page, id);
    await dragMouse(page, from, { x: from.x, y: from.y + 60 }, false);
    await expect(page.locator("[data-drag-ghost]")).toBeVisible();
  };
  const letGo = async () => {
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect(page.locator("[data-drag-ghost]")).toHaveCount(0);
  };
  await expect(wall).toHaveCount(0);
  await lifts();
  await letGo();

  await page.setViewportSize({ width: 1080, height: 1920 });
  await expect(wall).toHaveCount(1);
  await page.waitForTimeout(800);
  await lifts();
  // Turned while an event is in hand: it is laid down where it was.
  await page.setViewportSize({ width: 1920, height: 1080 });
  await expect(wall).toHaveCount(0);
  await expect(page.locator("[data-drag-ghost]")).toHaveCount(0);
  await page.mouse.up();
  await page.waitForTimeout(800);
  expect(when(id)).toBe("03-16 14:00 - 03-16 15:00");

  await seen(page, id);
  await block(page, id).focus();
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Enter");
  await expect.poll(() => when(id)).toBe("03-17 14:00 - 03-17 15:00");
});
