import { NextRequest, NextResponse } from "next/server";
import { getMergedSetting } from "@/lib/integration-secrets";
import type { HomeAssistantSettings, HAServiceCall } from "@/types/home-assistant";
import { familyMatchesSession, requireSession } from "@/lib/require-session";
import { isEntityIdList, isHaIdentifier } from "@/lib/ha-ids";
import { invalidateSnapshot } from "@/lib/ha/snapshot";
import { checkVehicleCommand } from "@/lib/vehicles/control-guard";
import { refuseOpening } from "@/lib/ha/opening-guard";
import { homeAssistantBase } from "@/lib/integration-energy";
import { noteHaContact } from "@/lib/ha/contact";
import { screenMayCall, screenMayPlayMedia } from "@/lib/ha/allowed-services";

// POST: Call a Home Assistant service
// Proxies the household's own Home Assistant with the token stored for that
// family — see the note in ../route.ts. This is the verb that acts rather
// than reads: unlocking a door is a service call.
/**
 * Home Assistant's REST `/api/services/...` **blocks until the service
 * finishes**, so this timeout is a bound on the device, not on the network.
 *
 * It was 10s, which a real device beats: an LG soundbar asked to switch to a
 * radio source turned on, switched, and took longer than that to say so — and
 * Tiedenwerk told the household it had failed while they watched it work.
 *
 * 30s is long enough for a device that has to wake up and change inputs, and
 * still short enough that a genuinely unreachable Home Assistant does not hold
 * the handler open.
 */
const SERVICE_CALL_TIMEOUT_MS = 30_000;

/** `entity_id` as service_data may carry it: an entity id, a list of them, or Home Assistant's "all" / "none". */
function entityIdFieldValid(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (value === "all" || value === "none") return true;
  return isEntityIdList(value);
}

/** `service_data.entity_id` and `service_data.target.entity_id`, held to the pattern the top-level one is. */
function targetEntityIdsValid(serviceData: unknown): boolean {
  if (typeof serviceData !== "object" || serviceData === null) return true;
  const data = serviceData as Record<string, unknown>;
  if (!entityIdFieldValid(data.entity_id)) return false;
  const target = data.target;
  if (typeof target === "object" && target !== null) {
    return entityIdFieldValid((target as Record<string, unknown>).entity_id);
  }
  return true;
}

/**
 * A car's lock, climate, charge switch and other commandable entities take
 * commands only while the household has switched control on for that car
 * (`allow_control`, for every screen of the family and the assistant). The
 * screens hide the buttons while it is off; this is what makes that hold for
 * a screen that sends the command anyway. The check is the assistant's too
 * (lib/vehicles/control-guard.ts). Only the session's family's cars are read.
 * `null` = the call may go; otherwise the response to send instead.
 */
async function refuseVehicleCommand(
  familyId: string,
  domain: string,
  payload: Record<string, unknown>,
): Promise<NextResponse | null> {
  const verdict = await checkVehicleCommand(familyId, domain, payload);
  if (verdict.ok) return null;
  // A control character anywhere: no screen sends one, and Home Assistant
  // strips some from entity ids, which would spell the car's lock past the
  // check. Malformed, like a bad entity id.
  if (verdict.reason === "invalid") return NextResponse.json({ error: "invalid service data" }, { status: 400 });
  // The group domain is refused whole (lib/vehicles/control-guard.ts).
  if (verdict.reason === "group") return NextResponse.json({ error: "GROUP_SERVICES_REFUSED" }, { status: 403 });
  // Not knowing whether the car allows it is not permission.
  if (verdict.reason === "unavailable") return NextResponse.json({ error: "Vehicles could not be read" }, { status: 503 });
  // The car is named (its nickname, the family's own word for it), so the
  // screen can say which car's settings to look in.
  return NextResponse.json(
    verdict.nickname ? { error: "VEHICLE_CONTROL_OFF", vehicle: verdict.nickname } : { error: "VEHICLE_CONTROL_OFF" },
    { status: 403 },
  );
}

export async function POST(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  // The family whose Home Assistant the call was sent to, once it was sent.
  let sentFor: string | null = null;
  try {
    const body = await request.json();
    // The PIN is for the check below: it is not part of the call and goes nowhere else.
    const { family_id, domain, service, entity_id, service_data, pin } = body as HAServiceCall & { family_id: string; pin?: unknown };

    if (!family_id) {
      return NextResponse.json(
        { error: "family_id is required" },
        { status: 400 }
      );
    }

    if (!familyMatchesSession(auth.session, family_id)) {
      return NextResponse.json({ error: "not authenticated" }, { status: 401 });
    }

    if (!domain || !service) {
      return NextResponse.json(
        { error: "domain and service are required" },
        { status: 400 }
      );
    }

    // `domain` and `service` become two segments of a path on the household's
    // Home Assistant, requested with its long-lived token. Anything but a
    // plain identifier ("..", a slash, an encoded one) would turn this route
    // into a way to reach any other Home Assistant endpoint with that token,
    // so only identifiers pass, and the entity ids are held to the pattern the
    // camera route uses. Checked before the settings are even read.
    if (!isHaIdentifier(domain) || !isHaIdentifier(service)) {
      return NextResponse.json({ error: "invalid domain or service" }, { status: 400 });
    }
    // Only the services the screens' own controls send (lib/ha/allowed-services.ts).
    // The car guard below reads the entities a call names; a call can reach
    // the car without naming one (a sentence for the conversation agent, an
    // integration's service addressed by VIN, a shell command, a scene captured
    // and replayed), so everything else stops here, before Home Assistant is
    // contacted and before the cars are read.
    if (!screenMayCall(domain, service)) {
      return NextResponse.json({ error: "SERVICE_NOT_ALLOWED" }, { status: 403 });
    }
    // play_media's content is read by the integration: Alexa's "custom" type
    // is a spoken command. Only what the browse view hands over passes.
    if (domain === "media_player" && service === "play_media" && !screenMayPlayMedia(service_data)) {
      return NextResponse.json({ error: "SERVICE_NOT_ALLOWED" }, { status: 403 });
    }
    if (entity_id !== undefined && entity_id !== null && !isEntityIdList(entity_id)) {
      return NextResponse.json({ error: "invalid entity_id" }, { status: 400 });
    }
    // The same holds where service_data names its target. Home Assistant
    // lowercases an entity id it is given; held to the lower-case pattern
    // here, "LOCK.MODEL_Y_LOCK" cannot slip past the car guard below as a
    // different string for the same lock.
    if (!targetEntityIdsValid(service_data)) {
      return NextResponse.json({ error: "invalid entity_id" }, { status: 400 });
    }

    // Build service call payload
    const payload: Record<string, unknown> = { ...service_data };
    if (entity_id) {
      payload.entity_id = entity_id;
    }

    const refused = await refuseVehicleCommand(auth.session.familyId, domain, payload);
    if (refused) return refused;

    // Get Home Assistant settings (with secrets merged in) from the database
    const haSettings = await getMergedSetting<HomeAssistantSettings>(family_id, "home_assistant");

    if (!haSettings) {
      return NextResponse.json(
        { error: "Home Assistant not configured" },
        { status: 401 }
      );
    }

    if (!haSettings.url || !haSettings.access_token) {
      return NextResponse.json(
        { error: "Home Assistant URL or access token not configured" },
        { status: 401 }
      );
    }

    // "Opening needs the PIN", if the family has switched it on.
    const base = homeAssistantBase(haSettings.url);
    const connection = base && { base, token: haSettings.access_token };
    const locked = await refuseOpening(auth.session, { domain, service, service_data: payload }, pin, connection);
    if (locked) return locked;

    // Call Home Assistant service
    sentFor = family_id;
    const response = await fetch(
      `${haSettings.url}/api/services/${encodeURIComponent(domain)}/${encodeURIComponent(service)}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${haSettings.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(SERVICE_CALL_TIMEOUT_MS),
      }
    );

    if (!response.ok) {
      const errorText = await response.text();
      console.error("Home Assistant service call error:", response.status, errorText);
      return NextResponse.json(
        { error: `Service call failed: ${response.status}` },
        { status: response.status }
      );
    }

    // The call changed something: the family's snapshot of the states no
    // longer says so, and the screen that made the call polls next.
    invalidateSnapshot(family_id);
    noteHaContact(family_id);

    // Service calls return the new states of affected entities
    const result = await response.json();

    return NextResponse.json({
      success: true,
      affected_entities: result.length || 0,
    });
  } catch (err) {
    /*
      A timeout is not a failure, and saying so was the bug.

      The request reached Home Assistant; what ran out was our patience waiting
      for it to confirm. Reporting failure for a command the household can see
      working is the same wall-panel lie as claiming success for one that did
      nothing, just inverted — and the client already knows how to handle "we
      do not know yet": the optimistic value stands until a poll agrees with
      it, disagrees with it, or the settle elapses.

      So: 202, which `response.ok` accepts, leaving that machinery to decide.
    */
    if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
      // Delivered, and quite possibly carried out: the snapshot may be stale.
      if (sentFor) invalidateSnapshot(sentFor);
      console.warn(
        `Home Assistant did not confirm the service call within ${SERVICE_CALL_TIMEOUT_MS}ms; ` +
          `it was delivered, and the next poll decides what happened`,
      );
      return NextResponse.json({ success: true, timedOut: true }, { status: 202 });
    }
    console.error("Error calling Home Assistant service:", err);
    return NextResponse.json(
      { error: "Failed to call Home Assistant service" },
      { status: 500 }
    );
  }
}
