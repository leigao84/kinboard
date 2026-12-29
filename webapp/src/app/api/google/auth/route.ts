import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { google } from "@/lib/google-apis";
import { familyMatchesSession, requireSession } from "@/lib/require-session";
import { requireSettingsUnlock } from "@/lib/settings-pin";
import { GOOGLE_CALLBACK_PATH, googleRedirectUri } from "@/lib/google-redirect";
import {
  GOOGLE_STATE_COOKIE,
  GOOGLE_STATE_TTL_S,
  encodeGoogleState,
  googleReturnPath,
  parseGoogleReturn,
} from "@/lib/google-return";
import { publicOrigin } from "@/lib/oauth/origin";
import { resolveGoogleClient } from "@/lib/api-keys";
import { CONTACTS_SCOPE } from "@/lib/google-contacts";


const SCOPES = [
  "https://www.googleapis.com/auth/calendar",
  "https://www.googleapis.com/auth/calendar.events",
];

// GET: Start OAuth flow - redirect to Google
//
// It's a top-level navigation from a signed-in device, so the session cookie
// is present (SameSite=Lax sends it on GET navigations); family_id must agree
// with it. What travels through Google in `state` is a random value this
// browser also keeps in a cookie, and the callback takes an answer only where
// the two match (lib/google-return.ts).
export async function GET(request: NextRequest) {
  const origin = publicOrigin(request.headers, request.nextUrl.origin);
  const moved = request.nextUrl.searchParams.get("moved") === "1";
  const auth = await requireSession(request);
  if (!auth.ok) {
    // Sent here from the address below: a page, not a JSON body.
    return moved ? NextResponse.redirect(new URL("/settings/google?error=not_authenticated", origin)) : auth.response;
  }

  // ?from=setup or setup-done: started in the first-run wizard, and back there afterwards.
  const from = parseGoogleReturn(request.nextUrl.searchParams.get("from"));

  // The callback stores the account and needs the settings PIN; asked for here
  // too, so nobody goes through Google's screens first. The page it leads back
  // to turns this error into the PIN question.
  const locked = await requireSettingsUnlock(auth.session);
  if (locked) {
    return NextResponse.redirect(
      new URL(googleReturnPath(from, "error", "pin_required"), publicOrigin(request.headers, request.nextUrl.origin))
    );
  }

  // The family's own OAuth client from Settings, else the server's
  // (lib/api-keys.ts). The session's family: a family_id that names another
  // is refused below anyway.
  const client = await resolveGoogleClient(auth.session.familyId);
  if (!client) {
    // The settings page renders ?error= codes as a toast; a JSON 500 on a
    // full-page navigation would strand the user on a raw error body.
    return NextResponse.redirect(
      new URL(googleReturnPath(from, "error", "not_configured"), publicOrigin(request.headers, request.nextUrl.origin))
    );
  }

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

  // GOOGLE_REDIRECT_URI can name another host than the one this screen uses,
  // and a cookie set here is not sent there. So the connection starts on that
  // host, which the browser comes back to anyway. Once only (`moved`): behind
  // a proxy that hides the host, the two never look the same.
  const redirectUri = googleRedirectUri(request.headers, request.nextUrl.origin);
  const callback = URL.canParse(redirectUri) ? new URL(redirectUri) : null;
  if (callback && callback.hostname !== new URL(origin).hostname && !moved) {
    const start = new URL(request.nextUrl.pathname, callback.origin);
    start.search = request.nextUrl.search;
    start.searchParams.set("moved", "1");
    return NextResponse.redirect(start);
  }

  const oauth2Client = new google.auth.OAuth2(
    client.clientId,
    client.clientSecret,
    // The same address both ways: Google refuses the token exchange otherwise.
    redirectUri,
  );

  const nonce = randomUUID();
  const state = encodeGoogleState(nonce, from);

  // Birthdays from Google Contacts (#625) need one scope more. It is asked
  // for only when the family turns that on (Settings sends ?contacts=1), so
  // a family that only wants its calendars is never asked to share its
  // contacts. include_granted_scopes keeps what was granted before: a later
  // reconnect for the calendar alone keeps the contacts permission.
  const scope = searchParams.get("contacts") === "1" ? [...SCOPES, CONTACTS_SCOPE] : SCOPES;

  const authUrl = oauth2Client.generateAuthUrl({
    access_type: "offline",
    scope,
    include_granted_scopes: true,
    state,
    prompt: "consent", // Force consent to get refresh token
  });

  const response = NextResponse.redirect(authUrl);
  response.cookies.set(GOOGLE_STATE_COOKIE, nonce, {
    httpOnly: true,
    sameSite: "lax",
    path: GOOGLE_CALLBACK_PATH,
    maxAge: GOOGLE_STATE_TTL_S,
    secure: origin.startsWith("https://"),
  });
  return response;
}
