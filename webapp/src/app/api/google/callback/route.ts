import { NextRequest, NextResponse } from "next/server";
import { google } from "@/lib/google-apis";
import { createAdminClient } from "@/lib/db/server";
import { splitSecrets, upsertSecrets } from "@/lib/integration-secrets";
import { withSettingLock } from "@/lib/setting-lock";
import { requireSession } from "@/lib/require-session";
import { requireSettingsUnlock } from "@/lib/settings-pin";
import { GOOGLE_CALLBACK_PATH, googleRedirectUri } from "@/lib/google-redirect";
import { GOOGLE_STATE_COOKIE, decodeGoogleState, googleReturnPath } from "@/lib/google-return";
import { publicOrigin } from "@/lib/oauth/origin";
import { mergeReconnectedGoogleSettings } from "@/lib/google-calendar-reconcile";
import { resolveGoogleClient } from "@/lib/api-keys";

// GET: Handle OAuth callback from Google
//
// Google returns here as a top-level navigation, which carries the session
// cookie, and the family the tokens are written against is the signed-in
// device's. The answer counts only in the browser that started the
// connection: the random value in `state` must be the one /api/google/auth
// put into this browser's cookie (lib/google-return.ts).
//
// Failures redirect rather than returning JSON: this is a page navigation,
// and the settings screen turns ?error= into a toast. Every redirect goes to
// the address the browser came in on (publicOrigin), never request.url: in
// the all-in-one image that is the server's own bind address,
// http://0.0.0.0:3000, which no browser can open.
export async function GET(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) {
    return NextResponse.redirect(
      new URL("/settings/google?error=not_authenticated", publicOrigin(request.headers, request.nextUrl.origin))
    );
  }

  const searchParams = request.nextUrl.searchParams;
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  const error = searchParams.get("error");
  // Back to where Connect was pressed: Settings, or the first-run wizard.
  const stateData = decodeGoogleState(state);
  const from = stateData?.from ?? null;

  // Connecting an account needs the settings PIN, as disconnecting it does
  // (DELETE /api/settings).
  const locked = await requireSettingsUnlock(auth.session);
  if (locked) {
    return NextResponse.redirect(
      new URL(googleReturnPath(from, "error", "pin_required"), publicOrigin(request.headers, request.nextUrl.origin))
    );
  }

  // Handle OAuth errors
  if (error) {
    console.error("Google OAuth error:", error);
    return NextResponse.redirect(
      new URL(googleReturnPath(from, "error", error), publicOrigin(request.headers, request.nextUrl.origin))
    );
  }

  if (!code || !state) {
    return NextResponse.redirect(
      new URL(googleReturnPath(from, "error", "missing_params"), publicOrigin(request.headers, request.nextUrl.origin))
    );
  }

  if (!stateData || stateData.nonce !== request.cookies.get(GOOGLE_STATE_COOKIE)?.value) {
    return NextResponse.redirect(
      new URL(googleReturnPath(from, "error", "invalid_state"), publicOrigin(request.headers, request.nextUrl.origin))
    );
  }
  const familyId = auth.session.familyId;

  // The same client the Connect started with: the family's own from
  // Settings, else the server's (lib/api-keys.ts).
  const client = await resolveGoogleClient(familyId);
  if (!client) {
    return NextResponse.redirect(
      new URL(googleReturnPath(from, "error", "not_configured"), publicOrigin(request.headers, request.nextUrl.origin))
    );
  }

  try {
    const oauth2Client = new google.auth.OAuth2(
      client.clientId,
      client.clientSecret,
      // The same address both ways: Google refuses the token exchange otherwise.
      googleRedirectUri(request.headers, request.nextUrl.origin),
    );

    // Exchange code for tokens
    const { tokens } = await oauth2Client.getToken(code);

    if (!tokens.access_token) {
      throw new Error("No access token received");
    }

    // Set credentials with token_type
    oauth2Client.setCredentials({
      ...tokens,
      token_type: tokens.token_type || "Bearer",
    });

    // Try to get user info (optional - don't fail if it doesn't work)
    let userEmail: string | undefined;
    try {
      const oauth2 = google.oauth2({ version: "v2", auth: oauth2Client });
      const { data: userInfo } = await oauth2.userinfo.get();
      userEmail = userInfo.email || undefined;
    } catch (userInfoError) {
      console.warn("Could not fetch user info:", userInfoError);
      // Continue without email - not critical
    }

    // Store tokens in the settings table
    const db = createAdminClient();

    // One at a time with a sync that is writing its status to the same setting.
    const saved = await withSettingLock(familyId, "google_calendar", async (): Promise<boolean> => {
      // A reconnect keeps what the family chose -- ticked calendars, mapping
      // rules, auto-sync -- and replaces only the connection. Replacing the
      // whole setting made the first tick after a reconnect untick every other
      // calendar (lib/google-calendar-reconcile.ts).
      const { data: existing, error: existingError } = await db
        .from("settings")
        .select("value")
        .eq("family_id", familyId)
        .eq("key", "google_calendar")
        .maybeSingle();
      if (existingError) {
        console.error("Error reading Google settings:", existingError);
        return false;
      }

      const googleSettings = mergeReconnectedGoogleSettings(existing?.value, {
        access_token: tokens.access_token!,
        refresh_token: tokens.refresh_token,
        expiry_date: tokens.expiry_date,
        token_type: tokens.token_type || "Bearer",
        email: userEmail,
        connected_at: new Date().toISOString(),
        // What Google granted, as it says: the contacts sync (#625) reads
        // "contacts.readonly" here before it calls the People API at all.
        scopes: typeof tokens.scope === "string" ? tokens.scope.split(/\s+/).filter(Boolean) : [],
      });

      // Split tokens into the secrets table; everything else stays in settings.
      const { publicValue, secretValue } = splitSecrets("google_calendar", googleSettings);

      try {
        if (secretValue) {
          await upsertSecrets(familyId, "google_calendar", secretValue);
        }
      } catch (secretsError) {
        console.error("Error saving Google secrets:", secretsError);
        return false;
      }

      const { error: upsertError } = await db
        .from("settings")
        .upsert(
          {
            family_id: familyId,
            key: "google_calendar",
            value: publicValue,
            updated_at: new Date().toISOString(),
          },
          {
            onConflict: "family_id,key",
          }
        );
      if (upsertError) console.error("Error saving Google credentials:", upsertError);
      return !upsertError;
    });

    if (!saved) {
      return NextResponse.redirect(
        new URL(googleReturnPath(from, "error", "save_failed"), publicOrigin(request.headers, request.nextUrl.origin))
      );
    }

    // Success - back to where it started
    const done = NextResponse.redirect(
      new URL(googleReturnPath(from, "success", "true"), publicOrigin(request.headers, request.nextUrl.origin))
    );
    done.cookies.set(GOOGLE_STATE_COOKIE, "", { path: GOOGLE_CALLBACK_PATH, maxAge: 0 });
    return done;
  } catch (err) {
    console.error("Google OAuth callback error:", err);
    return NextResponse.redirect(
      new URL(googleReturnPath(from, "error", "token_exchange_failed"), publicOrigin(request.headers, request.nextUrl.origin))
    );
  }
}
