import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withIntegrationAuth, idempotencyUnavailable } from "@/lib/integration-route";
import {
  fingerprintRequest,
  rememberHomeAction,
  validateIdempotencyKey,
  withIdempotency,
} from "@/lib/integration-idempotency";
import { action, read, player_id } from "@/plugins/media/server/protocol";
import { listPlayers, operate } from "@/plugins/media/server/service";
import { Denied, Unavailable } from "@/plugins/media/server/native";
const invalid = () =>
  NextResponse.json({ error: "Invalid media request", code: "invalid_request" }, { status: 400 });
/** 503: nothing was sent, so the key is free for another try. 502: it was, and no confirmation came. */
function failure(e: unknown) {
  if (e instanceof Denied)
    return { status: 404, body: { error: "Player or action unavailable", code: "not_found" } };
  return e instanceof Unavailable
    ? { status: 503, body: { error: "Media service not reachable", code: "unavailable" } }
    : { status: 502, body: { error: "Media service unavailable", code: "upstream_unavailable" } };
}
export async function GET(request: NextRequest) {
  return withIntegrationAuth(request, "home:read", async (ctx) => {
    try {
      const params = request.nextUrl.searchParams;
      if (!params.size) return NextResponse.json(await listPlayers(ctx.familyId, true));
      const id = player_id.safeParse(params.get("player_id"));
      const operation = read.safeParse(JSON.parse(params.get("operation") ?? "null"));
      if (!id.success || !operation.success) return invalid();
      const result = await operate(ctx.familyId, id.data, operation.data, ctx);
      return NextResponse.json(result.body, { status: result.status });
    } catch (e) {
      if (e instanceof SyntaxError) return invalid();
      const result = failure(e);
      return NextResponse.json(result.body, { status: result.status });
    }
  });
}
export async function POST(request: NextRequest) {
  return withIntegrationAuth(request, "home:control", async (ctx) => {
    const key = validateIdempotencyKey(request.headers.get("idempotency-key"));
    const parsed = z
      .strictObject({ player_id, operation: action })
      .safeParse(await request.json().catch(() => null));
    if (!key.ok || !parsed.success) return invalid();
    const body = parsed.data;
    try {
      const result = await withIdempotency(
        {
          familyId: ctx.familyId,
          key: key.key,
          service: "media",
          requestHash: fingerprintRequest("media", body),
          remember: rememberHomeAction,
        },
        async (mark) => {
          mark();
          try {
            return await operate(ctx.familyId, body.player_id, body.operation, ctx);
          } catch (e) {
            return failure(e);
          }
        },
      );
      return NextResponse.json(result.body, { status: result.status, headers: result.headers });
    } catch (e) {
      return (
        (await idempotencyUnavailable(e, "integration/media")) ??
        NextResponse.json({ error: "Unavailable", code: "internal_error" }, { status: 500 })
      );
    }
  });
}
