import { expect, request as pwRequest, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { postJoin } from "../session";
import { createOwnFamily, deleteOwnFamilies } from "./own-family";
import { psql, psqlRow, sqlText } from "./assistant-connect";
import type { HomeLayoutItem } from "../../src/lib/layouts/types";

/**
 * A family of the spec's own, invented, with a wall screen that draws a
 * designed Home: something in every box, so a check of what lies over the
 * content has content to look at. The weather and Home Assistant are
 * answered in the page. Removed with close().
 */

type Box = [widget: HomeLayoutItem["widget"], x: number, y: number, w: number, h: number, text: HomeLayoutItem["text"]];
const items = (boxes: Box[]): HomeLayoutItem[] => boxes.map(([widget, x, y, w, h, text]) => ({ id: widget, widget, x, y, w, h, text }));

/** A kitchen wall's Home at 1080x1920, with the tasks and a photo in it. */
export const PORTRAIT_HOME = items([
  ["clock", 0, 0, 48, 6, "S"],
  ["date", 0, 6, 48, 4, "M"],
  ["greeting", 0, 10, 48, 3, "M"],
  ["familyMembers", 0, 13, 48, 5, "M"],
  ["todayStrip", 0, 18, 48, 4, "M"],
  ["weather", 0, 22, 24, 15, "L"],
  ["weekOverview", 24, 22, 24, 15, "M"],
  ["schedule", 0, 37, 24, 15, "M"],
  ["upcomingEvents", 24, 37, 24, 15, "M"],
  ["birthday", 0, 52, 14, 17, "M"],
  ["wasteCollection", 14, 52, 17, 17, "M"],
  ["vehicles", 31, 52, 17, 17, "L"],
  ["tasks", 0, 69, 24, 15, "M"],
  ["holidays", 24, 69, 24, 15, "M"],
]);

export const LANDSCAPE_HOME = items([
  ["clock", 0, 0, 16, 6, "M"],
  ["weather", 16, 0, 16, 12, "M"],
  ["tasks", 32, 0, 16, 12, "M"],
  ["birthday", 0, 6, 8, 6, "M"],
  ["wasteCollection", 8, 6, 8, 6, "M"],
  ["weekOverview", 0, 12, 24, 12, "M"],
  ["upcomingEvents", 24, 12, 12, 12, "M"],
  ["holidays", 36, 12, 12, 6, "M"],
  ["photos", 36, 18, 12, 6, "M"],
]);

const LESSONS = JSON.stringify(
  ["Deutsch", "Mathe", "Sport", "Kunst", "Musik"].map((subject, i) => ({
    period: i + 1, start: `${String(8 + i).padStart(2, "0")}:00`, end: `${String(8 + i).padStart(2, "0")}:45`, subject, room: `A${i + 1}`,
  })),
);

export interface DesignedHome {
  /** The wall screen at this size, its designed Home asked for with `query` ("?festival-preview=…"). */
  open: (browser: Browser, opts: { width: number; height: number; query?: string; theme?: "light" | "dark"; motion?: string; init?: () => void }) => Promise<{ ctx: BrowserContext; page: Page }>;
  close: () => void;
}

/** `prefix` as ownFamily's: `e2e-<spec>-`. One layout per orientation, each on a screen of its own. */
export async function designedHome(prefix: string, baseURL: string, homes: { portrait: HomeLayoutItem[]; landscape: HomeLayoutItem[] }): Promise<DesignedHome> {
  const family = createOwnFamily(prefix);
  const person = (name: string, child: boolean, color: string) =>
    psqlRow(`INSERT INTO people (family_id, name, is_child, color) VALUES ('${family.id}', '${name}', ${child}, '${color}') RETURNING id`);
  const lena = person("Lena", true, "#56B6E8");
  person("Jonas", true, "#E8A756");
  const paula = person("Paula", false, "#8E6BE8");
  const calendar = (name: string, color: string, waste = false) =>
    psqlRow(`INSERT INTO calendars (family_id, name, color, is_waste_collection) VALUES ('${family.id}', '${name}', '${color}', ${waste}) RETURNING id`);
  const own = calendar("Familie", "#56B6E8");
  const bins = calendar("Abfuhr", "#22c55e", true);
  const event = (cal: string, title: string, day: number, hour: number | null) =>
    psql(
      hour === null
        ? `INSERT INTO events (calendar_id, title, start_at, end_at, all_day, starts_on, ends_on)
           VALUES ('${cal}', '${title}', current_date + ${day}, current_date + ${day + 1}, true, current_date + ${day}, current_date + ${day + 1})`
        : `INSERT INTO events (calendar_id, title, start_at, end_at, person_id)
           VALUES ('${cal}', '${title}', current_date + ${day} + interval '${hour} hours', current_date + ${day} + interval '${hour + 1} hours', '${lena}')`,
    );
  ([["Flötenunterricht", 0, 15], ["Kinderturnen", 1, 16], ["Elternabend", 2, 19], ["Zahnarzt", 3, 10], ["Besuch bei Oma", 4, 14], ["Schwimmkurs", 5, 17]] as const).forEach(([title, day, hour]) => event(own, title, day, hour));
  ([["Restmüll", 1], ["Biotonne", 3], ["Papiertonne", 6], ["Gelber Sack", 8]] as const).forEach(([title, day]) => event(bins, title, day, null));
  psql(`INSERT INTO todos (family_id, title, person_id) VALUES ('${family.id}', 'Spülmaschine ausräumen', '${lena}'), ('${family.id}', 'Blumen gießen', '${paula}'),
      ('${family.id}', 'Altglas wegbringen', NULL), ('${family.id}', 'Fahrrad aufpumpen', '${lena}');
    INSERT INTO birthdays (family_id, name, date) VALUES ('${family.id}', 'Tante Ida', (current_date + 5 - interval '41 years')::date), ('${family.id}', 'Emil', (current_date + 19 - interval '8 years')::date);
    INSERT INTO schedules (family_id, person_id, day_of_week, time_slots) SELECT '${family.id}', '${lena}', d, '${LESSONS}'::jsonb FROM generate_series(0, 6) d;
    INSERT INTO vehicles (family_id, vendor, nickname, config) VALUES ('${family.id}', 'generic-ev', 'Familienauto', '{"battery_level":"sensor.e2e_battery","battery_range":"sensor.e2e_range"}');
    INSERT INTO settings (family_id, key, value) VALUES ('${family.id}', 'screensaver', '{"screensaverTimeout":0}'), ('${family.id}', 'holiday_region', '{"code":"DE-HE","chosen":true}'),
      ('${family.id}', 'photo_source', '{"source":"upload"}'), ('${family.id}', 'weather_location', '{"name":"Musterstadt","lat":50.1,"lon":9.1}')`);

  const screens: Record<string, { state: Awaited<ReturnType<BrowserContext["storageState"]>>; store: string }> = {};
  for (const [name, width, height, home] of [["portrait", 1080, 1920, homes.portrait], ["landscape", 1920, 1080, homes.landscape]] as const) {
    const layout = psqlRow(`INSERT INTO layouts (family_id, name, width, height, grid, home)
      VALUES ('${family.id}', '${prefix}${name}', ${width}, ${height}, 48, ${sqlText(JSON.stringify(home))}::jsonb) RETURNING id`);
    const api = await pwRequest.newContext({ baseURL });
    const res = await postJoin(api, { joinCode: family.joinCode, hardwareId: `${prefix}${name}-${Date.now()}`, deviceName: `${prefix}${name}` });
    expect(res.ok(), await res.text()).toBe(true);
    const body = (await res.json()) as { family: unknown; device: { id: string } };
    psql(`UPDATE devices SET is_kiosk = true, layout_id = '${layout}' WHERE id = '${body.device.id}'`);
    screens[name] = { state: await api.storageState(), store: encodeURIComponent(JSON.stringify({ state: { family: body.family, device: { ...body.device, is_kiosk: true } }, version: 0 })) };
    await api.dispose();
  }

  return {
    async open(browser, { width, height, query = "", theme = "light", motion = "auto", init }) {
      const screen = screens[height > width ? "portrait" : "landscape"];
      const ctx = await browser.newContext({ baseURL, viewport: { width, height }, serviceWorkers: "block", locale: "de-DE", storageState: screen.state });
      await ctx.addCookies([{ name: "tiedenwerk-family", value: screen.store, url: baseURL }, { name: "NEXT_LOCALE", value: "de", url: baseURL }]);
      const page = await ctx.newPage();
      await page.addInitScript(([theme, motion]) => {
        localStorage.setItem("theme", theme);
        localStorage.setItem("tiedenwerk_motion", motion);
        localStorage.setItem("tiedenwerk_effects", "full");
        document.addEventListener("DOMContentLoaded", () => {
          const style = document.createElement("style");
          style.textContent = "nextjs-portal{display:none!important}";
          document.head.appendChild(style);
        });
      }, [theme, motion]);
      if (init) await page.addInitScript(init);
      await answer(page);
      await page.goto(`/${query}`, { waitUntil: "domcontentloaded" });
      await expect(page.getByTestId("designed-home")).toBeVisible({ timeout: 90_000 });
      await expect(page.getByTestId("designed-home")).toContainText("Bewölkt", { timeout: 60_000 });
      await expect(page.locator("[data-layout-id=tasks]")).toContainText("Blumen gießen", { timeout: 30_000 });
      // The app loads the same address once more, some seconds after the first load and later on a busy
      // stack: Home is at rest when one document has stayed for four seconds, its boxes fitted by then.
      await expect(async () => {
        await page.evaluate(() => (document.documentElement.dataset.stays = "yes"));
        await page.waitForTimeout(4_000);
        expect(await page.evaluate(() => document.documentElement.dataset.stays)).toBe("yes");
        await expect(page.locator("[data-layout-id=tasks]")).toContainText("Blumen gießen", { timeout: 10_000 });
      }).toPass({ timeout: 60_000 });
      return { ctx, page };
    },
    close: () => deleteOwnFamilies(prefix),
  };
}

const PHOTO = readFileSync(join(__dirname, "../../../docs/wiki/images/kitchen-wall-mounted.jpg"));

/** The weather, the photo and Home Assistant, answered in the page. */
async function answer(page: Page) {
  const photo = { id: "e2e-photo", url: "/e2e-designed-home/photo.jpg", thumbnailUrl: "/e2e-designed-home/photo.jpg", width: null, height: null, takenAt: null, byteSize: PHOTO.length };
  await page.route(/\/api\/photos\?family_id=/, (r) => r.fulfill({ json: { photos: [{ ...photo, uploadedAt: new Date().toISOString() }], totalBytes: PHOTO.length } }));
  await page.route("**/e2e-designed-home/photo.jpg", (r) => r.fulfill({ body: PHOTO, contentType: "image/jpeg" }));
  const day = (i: number) => new Date(Date.now() + 3600_000 + i * 86_400_000).toISOString().slice(0, 10);
  await page.route(/\/api\/weather\/forecast\?/, (r) =>
    r.fulfill({
      json: {
        location: "Musterstadt", coords: { lat: 50.1, lon: 9.1 }, timezone: 3600, units: "metric", hourly: [],
        daily: [4, 3, 6, 5, 2, 1].map((max, i) => ({
          date: day(i), dayName: ["Heute", "Mo", "Di", "Mi", "Do", "Fr"][i], tempMax: max, tempMin: max - 5, condition: "Bewölkt", conditionMain: "Clouds", conditionIcon: "03d",
          humidity: 80, windSpeed: 10, precipProbability: 20, rainAmount: 0, snowAmount: 0,
        })),
      },
    }),
  );
  await page.route(/\/api\/weather\?/, (r) =>
    r.fulfill({
      json: {
        temp: 4, feelsLike: 1, condition: "Bewölkt", conditionMain: "Clouds", conditionIcon: "03d", humidity: 81, windSpeed: 12, windDeg: 270, location: "Musterstadt",
        high: 4, low: -1, visibility: 10, sunrise: "08:16", sunset: "16:29", timezoneOffset: 3600, units: "metric", airQuality: 1,
      },
    }),
  );
  await page.route(/\/api\/settings\?.*key=home_assistant/, (r) => r.fulfill({ json: { value: { url: "http://ha.invalid", access_token: "x", dashboards: [] } } }));
  const states = [["sensor.e2e_battery", "76", "%"], ["sensor.e2e_range", "312", "km"]].map(([entity_id, state, unit]) => ({ entity_id, state, attributes: { unit_of_measurement: unit } }));
  await page.route(/\/api\/homeassistant\/family-states\?/, (r) => r.fulfill({ json: { entities: states, fetchedAt: new Date().toISOString() } }));
}
