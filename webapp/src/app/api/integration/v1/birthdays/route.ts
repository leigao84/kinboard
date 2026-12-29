import { NextRequest, NextResponse } from "next/server";
import { idempotencyUnavailable, withIntegrationAuth } from "@/lib/integration-route";
import { logApiError } from "@/lib/api-error";
import { familyDateKey, familyTimeZone } from "@/lib/family-time";
import {
  fingerprintRequest, onceDb, rememberSuccess, validateIdempotencyKey, withIdempotency,
} from "@/lib/integration-idempotency";
import { createBirthday, listBirthdays } from "@/lib/integration-birthdays";

export const dynamic = "force-dynamic";

/**
 * GET /api/integration/v1/birthdays
 *
 * The family's birthdays that are not in the recycle bin, the next one
 * first, each with the day it next falls on and, when the birth year is
 * known, the age now and the age it turns (lib/integration-birthdays.ts).
 * "Today" is the family's, in its time zone.
 */
export async function GET(request: NextRequest) {
  return withIntegrationAuth(request, "family:read", async (context) => {
    try {
      const today = familyDateKey(new Date(), await familyTimeZone(context.familyId));
      const birthdays = await listBirthdays(context.familyId, today);
      return NextResponse.json({ today, birthdays });
    } catch (err) {
      await logApiError("integration/birthdays/list", err);
      return NextResponse.json({ error: "Could not read the birthdays", code: "internal_error" }, { status: 500 });
    }
  });
}

/**
 * POST /api/integration/v1/birthdays
 *
 * Add a birthday as the birthdays page does: `name` (at most 100
 * characters), `date` as YYYY-MM-DD with a birth year before this one, or
 * --MM-DD when the year is unknown or is this year,
 * optional `person_id` (a person of this family) and `notify_days_before`
 * 0..60 (default 7). A create, so an Idempotency-Key is required: a retried
 * "add Grandma's birthday" must not add it twice.
 */
export async function POST(request: NextRequest) {
  return withIntegrationAuth(request, "birthdays:write", async (context) => {
    const key = validateIdempotencyKey(request.headers.get("idempotency-key"));
    if (!key.ok) {
      return NextResponse.json({ error: "An Idempotency-Key is required", code: "invalid_request" }, { status: 400 });
    }

    let body: Record<string, unknown>;
    try {
      const parsed: unknown = await request.json();
      body = parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed as Record<string, unknown> : {};
    } catch {
      body = {};
    }

    const hash = fingerprintRequest("birthdays.create", body);

    try {
      const result = await withIdempotency(
        { familyId: context.familyId, key: key.key, service: "birthdays.create", requestHash: hash, remember: rememberSuccess },
        async (markExecuting) => {
          const today = familyDateKey(new Date(), await familyTimeZone(context.familyId));
          const out = await createBirthday(context.familyId, body, today, onceDb(markExecuting));
          // A refusal is a 400 and, like every 400, is not remembered against the key.
          return { status: out.status, body: out.response };
        },
      );
      return NextResponse.json(result.body, { status: result.status, headers: result.headers });
    } catch (err) {
      const unavailable = await idempotencyUnavailable(err, "integration/birthdays/create");
      if (unavailable) return unavailable;
      await logApiError("integration/birthdays/create", err);
      return NextResponse.json({ error: "Could not add the birthday", code: "internal_error" }, { status: 500 });
    }
  });
}
