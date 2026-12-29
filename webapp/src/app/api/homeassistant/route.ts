import { NextRequest, NextResponse } from "next/server";
import { getMergedSetting } from "@/lib/integration-secrets";
import type { HomeAssistantSettings, HAConfig } from "@/types/home-assistant";
import { hitLimit } from "@/lib/rate-limit";
import { familyMatchesSession, requireSession } from "@/lib/require-session";
import { fetchErrorForLog, homeNetworkFetch } from "@/lib/safe-fetch";
import { requireSettingsUnlock } from "@/lib/settings-pin";
import { noteHaContact } from "@/lib/ha/contact";

// GET: Test connection and return HA config
// Every one of these proxies a request to the household's own Home Assistant,
// signed with the long-lived access token stored for that family. Without a
// session, a family id was enough to read the house's sensors — and, via
// /services, to unlock a door or open a garage.
export async function GET(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const searchParams = request.nextUrl.searchParams;
  const familyId = searchParams.get("family_id");

  if (!familyId) {
    return NextResponse.json(
      { error: "family_id is required" },
      { status: 400 }
    );
  }

  if (!familyMatchesSession(auth.session, familyId)) {
    return NextResponse.json({ error: "not authenticated" }, { status: 401 });
  }

  // Get Home Assistant settings (with secrets merged in) from the database
  const haSettings = await getMergedSetting<HomeAssistantSettings>(familyId, "home_assistant");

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

  try {
    // Fetch config from Home Assistant API
    const response = await fetch(`${haSettings.url}/api/config`, {
      headers: {
        Authorization: `Bearer ${haSettings.access_token}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error("Home Assistant API error:", response.status, errorText);
      return NextResponse.json(
        { error: "Failed to connect to Home Assistant" },
        { status: response.status }
      );
    }

    const config: HAConfig = await response.json();
    noteHaContact(familyId);

    return NextResponse.json({
      connected: true,
      config: {
        location_name: config.location_name,
        version: config.version,
        state: config.state,
      },
      last_connected: haSettings.last_connected,
    });
  } catch (err) {
    console.error("Error connecting to Home Assistant:", err);
    return NextResponse.json(
      { error: "Failed to connect to Home Assistant" },
      { status: 500 }
    );
  }
}

// POST: Test connection with provided credentials (before saving)
//
// No family_id — the credentials to test are in the body, not in storage — so
// there is nothing to match. It takes a session, the settings PIN like saving
// the connection does, and a handful of tries a minute, and answers only
// whether Home Assistant accepted the token.
export async function POST(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;
  const locked = await requireSettingsUnlock(auth.session);
  if (locked) return locked;
  if (hitLimit(`connection-test:${auth.session.familyId}`, 20, 60_000).limited) {
    return NextResponse.json({ error: "Too many tests" }, { status: 429 });
  }

  try {
    const { url, access_token } = await request.json();

    if (!url || !access_token) {
      return NextResponse.json(
        { error: "URL and access token are required" },
        { status: 400 }
      );
    }

    // Normalize URL (remove trailing slash)
    const normalizedUrl = url.replace(/\/$/, "");

    // Test connection by fetching config
    const response = await homeNetworkFetch(`${normalizedUrl}/api/config`, {
      headers: {
        Authorization: `Bearer ${access_token}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(10_000),
      ownMachine: true,
    });

    if (!response.ok) {
      if (response.status === 401) {
        return NextResponse.json(
          { error: "Invalid access token" },
          { status: 401 }
        );
      }
      console.error("Home Assistant connection test answered", response.status);
      return NextResponse.json(
        { error: "Failed to connect to Home Assistant" },
        { status: 502 }
      );
    }

    const config: HAConfig = await response.json();

    return NextResponse.json({
      success: true,
      config: {
        location_name: config.location_name,
        version: config.version,
      },
    });
  } catch (err) {
    console.error("Error testing Home Assistant connection:", fetchErrorForLog(err));
    return NextResponse.json(
      { error: "Failed to connect to Home Assistant. Check the URL." },
      { status: 502 }
    );
  }
}
