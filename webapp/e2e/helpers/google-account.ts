import { test } from "@playwright/test";
import { google } from "../../src/lib/google-apis";
import { FAMILY, type Row, type TableDb } from "./table-db";

/** An event as Google lists it. */
export interface GoogleItem {
  id: string;
  summary: string;
  status?: string;
  start?: { dateTime: string };
  end?: { dateTime: string };
  extendedProperties?: { private: Record<string, string> };
}

export interface GoogleAccount {
  /** The pages Google lists for a calendar, one after the other; an Error is thrown at its place. */
  pages: Record<string, Array<GoogleItem[] | Error>>;
  /** Every change sent to Google. */
  sent: Array<{ call: "insert" | "patch" | "delete"; calendarId?: string; eventId?: string }>;
}

/** An event `days` from today, an hour long. */
export const googleItem = (id: string, summary: string, days = 3, more: Partial<GoogleItem> = {}): GoogleItem => {
  const start = Date.now() + days * 86_400_000;
  return { id, summary, start: { dateTime: new Date(start).toISOString() }, end: { dateTime: new Date(start + 3_600_000).toISOString() }, ...more };
};

/**
 * The family's Google account for a file's tests: connected (connectGoogle),
 * with what `pages` holds in its calendars, and every change sent to it noted.
 * The server's own Google client is replaced, so nothing leaves the machine.
 */
export function withGoogleAccount(): GoogleAccount {
  const account: GoogleAccount = { pages: {}, sent: [] };
  const real = google.calendar;
  test.beforeEach(() => {
    account.pages = {};
    account.sent = [];
    const change = (call: "insert" | "patch" | "delete") => async (params: { calendarId?: string; eventId?: string; requestBody?: { id?: string } }) => {
      account.sent.push({ call, calendarId: params.calendarId, ...(params.eventId ? { eventId: params.eventId } : {}) });
      return { data: { id: params.eventId ?? params.requestBody?.id ?? "made-by-google" } };
    };
    const calendar = {
      events: {
        list: async ({ calendarId, pageToken }: { calendarId: string; pageToken?: string }) => {
          const pages = account.pages[calendarId] ?? [[]];
          const at = Number(pageToken ?? 0);
          const page = pages[at];
          if (page instanceof Error) throw page;
          return { data: { items: page, ...(at + 1 < pages.length ? { nextPageToken: String(at + 1) } : {}) } };
        },
        insert: change("insert"),
        patch: change("patch"),
        delete: change("delete"),
        get: async () => ({ data: {} }),
      },
      calendarList: { get: async ({ calendarId }: { calendarId: string }) => ({ data: { summary: calendarId } }) },
    };
    Object.assign(google, { calendar: () => calendar });
  });
  test.afterEach(() => void Object.assign(google, { calendar: real }));
  return account;
}

/** Google is connected for a family, with these calendars ticked. */
export function connectGoogle(db: TableDb, enabled_calendars: string[], more: Row = {}, family: string = FAMILY): void {
  db.rows("settings").push({ family_id: family, key: "google_calendar", value: { enabled_calendars, auto_sync: true, email: "familie@example.invalid", ...more } });
  db.rows("integration_secrets").push({ family_id: family, key: "google_calendar", value: { access_token: "access", refresh_token: "refresh" } });
}
