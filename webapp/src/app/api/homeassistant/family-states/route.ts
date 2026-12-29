import { NextRequest, NextResponse } from "next/server";
import { getMergedSettingOrThrow } from "@/lib/integration-secrets";
import type { HomeAssistantSettings } from "@/types/home-assistant";
import { familyMatchesSession, requireSession } from "@/lib/require-session";
import { HA_TOKEN_REJECTED } from "@/lib/ha-connection";
import { getSnapshot, type Snapshot } from "@/lib/ha/snapshot";
import { usedEntityBase, withSafety, UsedEntitiesUnavailable, type UsedEntityBase } from "@/lib/ha/used-entities";
import { HomeUnavailable, HomeUpstreamError } from "@/lib/home/errors";
import { logApiError } from "@/lib/api-error";
import { toScreenEntity } from "@/lib/ha/screen-entity";

export const dynamic = "force-dynamic";

/**
 * GET: the states of the entities this family's screens show, out of the
 * family's shared snapshot. Every screen polls this; it answers only what the
 * family's catalogue, cars, media players and energy settings name, and its
 * smoke, leak, gas and CO detectors while the safety banner is on
 * (lib/ha/used-entities.ts) — never the whole house, and never a position.
 */
export async function GET(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const familyId = request.nextUrl.searchParams.get("family_id");
  if (!familyId) {
    return NextResponse.json({ error: "family_id is required" }, { status: 400 });
  }
  if (!familyMatchesSession(auth.session, familyId)) {
    return NextResponse.json({ error: "not authenticated" }, { status: 401 });
  }

  // Read once per poll, and handed to both readers below. A read that failed
  // is a 500, never the not-configured 401: a screen reads that 401 as "no
  // Home Assistant, nothing going off" and would clear a live smoke alarm.
  // A 500 keeps the last alerts up, marked as not confirmed.
  let haSettings: HomeAssistantSettings | null;
  try {
    haSettings = await getMergedSettingOrThrow<HomeAssistantSettings>(familyId, "home_assistant");
  } catch (err) {
    await logApiError("homeassistant/family-states", err);
    return NextResponse.json({ error: "Could not read the Home Assistant settings" }, { status: 500 });
  }
  if (!haSettings) {
    return NextResponse.json({ error: "Home Assistant not configured" }, { status: 401 });
  }
  if (!haSettings.url || !haSettings.access_token) {
    return NextResponse.json({ error: "Home Assistant URL or access token not configured" }, { status: 401 });
  }
  const connection = { url: haSettings.url, token: haSettings.access_token };

  let snapshot: Snapshot;
  let base: UsedEntityBase;
  try {
    [snapshot, base] = await Promise.all([
      getSnapshot(familyId, { settings: async () => connection }),
      usedEntityBase(familyId, { settings: haSettings }),
    ]);
  } catch (err) {
    // Not connected after all (an address that is not http(s), or settings
    // that could not be read): the not-configured answer above, not a fault.
    if (err instanceof HomeUnavailable) {
      return NextResponse.json({ error: "Home Assistant not configured" }, { status: 401 });
    }
    await logApiError("homeassistant/family-states", err);
    if (err instanceof HomeUpstreamError) {
      return NextResponse.json({ error: "Failed to fetch entities from Home Assistant" }, { status: 502 });
    }
    if (err instanceof UsedEntitiesUnavailable) {
      return NextResponse.json({ error: "Could not read which entities are shown" }, { status: 500 });
    }
    return NextResponse.json({ error: "Failed to connect to Home Assistant" }, { status: 500 });
  }

  // A refused token: 502 with its code, as the states route answers it, so a
  // screen can say why rather than show every tile as unreachable.
  if (snapshot.tokenRejected) {
    return NextResponse.json(
      { error: "Home Assistant refused the saved token", code: HA_TOKEN_REJECTED },
      { status: 502 }
    );
  }

  // The used set, plus every smoke, leak, gas and CO detector of the snapshot
  // while the family has the safety banner on (lib/ha/used-entities.ts).
  const used = withSafety(base, snapshot.states);

  // Filtered into a new list: the snapshot is shared, never changed here.
  const entities = snapshot.states.filter((s) => used.has(s.entity_id)).map(toScreenEntity);
  entities.sort((a, b) => (a.domain !== b.domain ? a.domain.localeCompare(b.domain) : a.name.localeCompare(b.name)));

  return NextResponse.json({ entities, fetchedAt: new Date(snapshot.fetchedAt).toISOString(), live: snapshot.live });
}
