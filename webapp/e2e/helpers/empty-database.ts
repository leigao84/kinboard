/**
 * What a stubbed `fetch` answers when a rendered component reads the
 * household's own settings: a sign-in, and a database with nothing in it.
 * Null for any other request.
 *
 * Without it the sign-in fails, and the database client then asks again after
 * one, two and four seconds, on its own timers: neither unmounting the
 * component nor clearing the query client stops them, so they reach the
 * `fetch` of whichever spec the worker runs next.
 */
export function emptyDatabaseAnswer(input: RequestInfo | URL): Response | null {
  const { pathname } = new URL(String(input instanceof Request ? input.url : input), "http://localhost");
  if (pathname === "/api/session/token") return Response.json({ token: "t", expiresAt: 32503680000, session: "ok" });
  if (pathname.startsWith("/rest/v1/")) return Response.json([]);
  return null;
}
