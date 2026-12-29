import { NextRequest, NextResponse } from "next/server";
import { checkSession, renewSessionIfDue, sessionTokenFrom } from "@/lib/session";
import { setSessionCookie } from "@/lib/session-cookie";
import { mintFamilyToken } from "@/lib/family-jwt";

export const dynamic = "force-dynamic";

/**
 * Hand the browser a family-scoped token for its direct PostgREST connection.
 *
 * This is the hinge between the two halves of the auth model:
 *
 *  - the device session cookie (HttpOnly, server-issued, revocable) proves the
 *    caller belongs to a family;
 *  - the token minted here carries that family as a claim, which is what the
 *    row-level security policies read.
 *
 * The browser can therefore query PostgREST directly — which it must, that is
 * how the app is built — without the family id ever being something the client
 * chooses. It gets the family it was issued, or nothing.
 *
 * Deliberately not cacheable: it's a bearer credential with an expiry.
 */
export async function GET(request: NextRequest) {
  const askedAt = Date.now();
  const check = await checkSession(sessionTokenFrom(request.cookies));
  // Never let a proxy or the browser keep any of these answers.
  const headers = { "Cache-Control": "no-store, private" };

  // The lookup failed: nothing is known about the session. Said as an error,
  // so the browser keeps the token it has and asks again, rather than as "no
  // session" — which used to send a wall screen to the join page over a
  // database hiccup: no token, queries without one, a family lookup that
  // row-level security answers with nothing, and the guard taking that for a
  // deleted family.
  if (check.status === "error") {
    return NextResponse.json({ error: "session check failed", code: "session_unavailable" }, { status: 503, headers });
  }

  // No session is a normal answer here, not a failure.
  //
  // This endpoint exists to tell a client whether it has one, so 401 would be
  // answering the question with an error. It also meant every anonymous page
  // load — /join in particular — logged a console error, which is noise on a
  // path that is working exactly as intended. The smoke suite caught it.
  //
  // `session` says which kind: "none" when no session cookie came with the
  // request, "revoked" when one did and it is no longer a session — the
  // device was removed in Settings or signed out with the others. The screen
  // says so in those words (components/auth-guard.tsx). A session that only
  // ran out is "none" as well: like a screen whose browser lost the cookie,
  // it is recognised by its hardware ID and signs itself back in.
  if (check.status !== "valid") {
    return NextResponse.json(
      { token: null, expiresAt: null, familyId: null, session: check.status === "ended" ? "revoked" : "none" },
      { headers },
    );
  }

  const { token, expiresAt } = mintFamilyToken(check.session.familyId, check.session.deviceId, askedAt);

  const response = NextResponse.json({ token, expiresAt, familyId: check.session.familyId, session: "ok" }, { headers });
  // Every screen comes by here at least hourly, so this is where a session in
  // use is renewed, together with its cookie.
  const cookie = sessionTokenFrom(request.cookies);
  if (cookie && (await renewSessionIfDue(check.session.sessionId, check.expiresAt))) {
    setSessionCookie(request, response.cookies, cookie);
  }
  return response;
}
