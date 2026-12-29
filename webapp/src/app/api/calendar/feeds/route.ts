import { NextRequest, NextResponse } from "next/server";
import { logApiError } from "@/lib/api-error";
import { createAdminClient } from "@/lib/db/server";
import { familyMatchesSession, requireSession } from "@/lib/require-session";
import { requireSettingsUnlock } from "@/lib/settings-pin";
import { familyPersonId } from "@/lib/integration-tasks";
import type { IcsTestFailure } from "@/lib/ics-failure";
import { UUID_RE } from "@/lib/uuid";
import type { TableInsert, TableUpdate } from "@/types/database";

export const dynamic = "force-dynamic";

/**
 * Adding a calendar feed (an ICS address) and changing one.
 *
 * The server fetches that address for as long as the calendar exists, so it
 * is set here, behind the settings PIN, as a CalDAV server's is
 * (/api/caldav/calendars): the database refuses `calendars.ics_url` from the
 * browser (migrations/148). Its other columns the browser may still write.
 */

const MAX_ADDRESS = 2048;

interface FeedFields {
  name?: string;
  color?: string;
  ics_url?: string;
  person_id?: string | null;
  is_holidays?: boolean;
  closes_school?: boolean;
  is_waste_collection?: boolean;
}

/** Why the sync could not read an address (lib/ics-failure.ts), or null: http(s) or webcal, without a login in it. */
function addressProblem(value: string): IcsTestFailure | null {
  if (value.length > MAX_ADDRESS || !/^(https?|webcals?):\/\//i.test(value) || !URL.canParse(value)) return "bad_url";
  const { username, password } = new URL(value);
  return username || password ? "login_in_address" : null;
}

/** `reason` is what the page shows a translated sentence for. */
const invalid = (field: string, reason?: IcsTestFailure) =>
  NextResponse.json({ error: `${field} is missing or not valid`, reason }, { status: 400 });

/** The fields sent, checked; or which one is wrong. The address itself is never repeated: it can be a private link. */
function readFields(body: Record<string, unknown>): FeedFields | NextResponse {
  const fields: FeedFields = {};
  if (body.name !== undefined) {
    if (typeof body.name !== "string" || !body.name.trim() || body.name.length > 200) return invalid("name");
    fields.name = body.name.trim();
  }
  if (body.color !== undefined) {
    if (typeof body.color !== "string" || !/^#[0-9a-f]{6}$/i.test(body.color)) return invalid("color");
    fields.color = body.color;
  }
  if (body.ics_url !== undefined) {
    if (typeof body.ics_url !== "string") return invalid("ics_url", "bad_url");
    const reason = addressProblem(body.ics_url.trim());
    if (reason) return invalid("ics_url", reason);
    fields.ics_url = body.ics_url.trim();
  }
  if (body.person_id !== undefined) {
    if (body.person_id !== null && (typeof body.person_id !== "string" || !UUID_RE.test(body.person_id))) return invalid("person_id");
    fields.person_id = body.person_id;
  }
  for (const key of ["is_holidays", "closes_school", "is_waste_collection"] as const) {
    const value = body[key];
    if (value === undefined) continue;
    if (typeof value !== "boolean") return invalid(key);
    fields[key] = value;
  }
  return fields;
}

/** The request once session, family and PIN are checked, or the answer that refuses it. */
async function authorized(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;
  const locked = await requireSettingsUnlock(auth.session);
  if (locked) return locked;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  if (typeof body.family_id !== "string" || !familyMatchesSession(auth.session, body.family_id)) {
    return NextResponse.json({ error: "not authenticated" }, { status: 401 });
  }
  const fields = readFields(body);
  if (fields instanceof NextResponse) return fields;
  const db = createAdminClient();
  if (fields.person_id) {
    // The service role is not held to the family by the database.
    const person = await familyPersonId(db, body.family_id, fields.person_id);
    if (!person.ok) return invalid("person_id");
  }
  return { db, familyId: body.family_id, body, fields };
}

export async function POST(request: NextRequest) {
  const input = await authorized(request);
  if (input instanceof NextResponse) return input;
  const { db, familyId, fields } = input;
  if (!fields.name) return invalid("name");
  if (!fields.ics_url) return invalid("ics_url");
  const row: TableInsert<"calendars"> = { ...fields, name: fields.name, family_id: familyId };
  const { data, error } = await db.from("calendars").insert(row).select().single();
  if (error) {
    await logApiError("calendar/feeds create", error);
    return NextResponse.json({ error: "Could not add the calendar" }, { status: 500 });
  }
  return NextResponse.json({ calendar: data }, { status: 201 });
}

export async function PATCH(request: NextRequest) {
  const input = await authorized(request);
  if (input instanceof NextResponse) return input;
  const { db, familyId, body, fields } = input;
  if (typeof body.calendar_id !== "string" || !UUID_RE.test(body.calendar_id)) return invalid("calendar_id");
  const { data: current, error: readError } = await db
    .from("calendars")
    .select("id, ics_url")
    .eq("id", body.calendar_id)
    .eq("family_id", familyId)
    .not("ics_url", "is", null)
    .maybeSingle();
  if (!current && !readError) return NextResponse.json({ error: "Calendar not found" }, { status: 404 });
  const update: TableUpdate<"calendars"> = { ...fields };
  // Another address: what the old one last answered says nothing about it.
  if (fields.ics_url !== undefined && fields.ics_url !== current?.ics_url) {
    update.ics_etag = null;
    update.ics_last_error = null;
    // Its past is read as a new calendar's is; lib/ics-sync.ts tells whether the old events are still its own.
    update.history_from = null;
    update.history_reads_left = null;
  }
  const { data, error } = readError
    ? { data: null, error: readError }
    : await db.from("calendars").update(update).eq("id", body.calendar_id).eq("family_id", familyId).select().single();
  if (error) {
    await logApiError("calendar/feeds update", error);
    return NextResponse.json({ error: "Could not change the calendar" }, { status: 500 });
  }
  return NextResponse.json({ calendar: data });
}
