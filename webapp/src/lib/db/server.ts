import { serverApiFetch, serverApiBase } from "@/lib/db/api-base";
import { createPostgrestClient, type DbClient } from "@/lib/db/postgrest";
import { serviceRoleKey } from "@/lib/env";

// The cookie-bound anon client (`createClient`, from `@supabase/ssr`) is gone:
// it had no importers since Tiedenwerk stopped using Supabase Auth, and the
// cookies it bound were Supabase sessions that never existed. Server code
// reads with the service role below; the browser has lib/db/client.ts.

// Admin client with service role key - bypasses RLS
// Use for API routes that need direct database access.
//
// `actor` names who is acting, for the task log: the Integration API passes
// "integration", which the database reads from the request headers
// (todo_actor() in migrations/066_todo_turns.sql). Without it a write
// with this key is logged as the server's. `anyPoints`: this token may give a
// task more points than the family's limit (lib/task-points-limit.ts).
export function createAdminClient(options?: { actor?: "integration"; anyPoints?: boolean }): DbClient {
  const apiBase = serverApiBase();
  // KINBOARD_SERVICE_ROLE_KEY, then its older names, then derived (lib/env.ts).
  const key = serviceRoleKey();

  return createPostgrestClient(apiBase, key, {
    fetch: serverApiFetch(),
    ...(options?.actor
      ? { headers: { "x-tiedenwerk-actor": options.actor, ...(options.anyPoints ? { "x-tiedenwerk-points": "any" } : {}) } }
      : {}),
  });
}
