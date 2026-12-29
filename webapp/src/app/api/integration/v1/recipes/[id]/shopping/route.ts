import { NextRequest, NextResponse } from "next/server";
import { idempotencyUnavailable, withIntegrationAuth } from "@/lib/integration-route";
import { logApiError } from "@/lib/api-error";
import {
  fingerprintRequest, onceDb, rememberSuccess, validateIdempotencyKey, withIdempotency,
} from "@/lib/integration-idempotency";
import { addRecipeToShoppingList, isUuid, parseRecipeShoppingBody, parseRecipeShoppingInput } from "@/lib/integration-recipes";

export const dynamic = "force-dynamic";

/**
 * POST /api/integration/v1/recipes/{id}/shopping
 *
 * Put a recipe's ingredients — all, or the `ingredient_ids` chosen — on the
 * shopping list, scaled to `servings`, as the recipe page's "add to shopping
 * list" does (lib/integration-recipes.ts). Each item is also put on Bring!
 * when two-way sync is on; Bring! or the catalogue failing never fails the
 * add. A create, so an Idempotency-Key is required: a retried call must not
 * put the whole recipe on the list twice.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  return withIntegrationAuth(request, "shopping:write", async (context) => {
    const key = validateIdempotencyKey(request.headers.get("idempotency-key"));
    if (!key.ok) {
      return NextResponse.json({ error: "An Idempotency-Key is required", code: "invalid_request" }, { status: 400 });
    }
    if (!isUuid(id)) {
      return NextResponse.json({ error: "no such recipe", code: "not_found" }, { status: 404 });
    }

    const parsedBody = parseRecipeShoppingBody(await request.text());
    if (!parsedBody.ok) {
      return NextResponse.json({ error: parsedBody.error, code: "invalid_request" }, { status: 400 });
    }
    const body = parsedBody.value;

    const input = parseRecipeShoppingInput(body);
    if (!input.ok) {
      return NextResponse.json({ error: input.error, code: "invalid_request" }, { status: 400 });
    }

    // The path id is in the service string, where nothing in the body can
    // overwrite it: one key reused for another recipe is a 409, not a replay.
    const service = `recipes/${id.toLowerCase()}/shopping`;
    const hash = fingerprintRequest(service, body);

    try {
      const result = await withIdempotency(
        { familyId: context.familyId, key: key.key, service, requestHash: hash, remember: rememberSuccess },
        async (markExecuting) => {
          const out = await addRecipeToShoppingList(context.familyId, id, input.value, { db: onceDb(markExecuting) });
          if (!out) {
            return { status: 404, body: { error: "no such recipe", code: "not_found" } };
          }
          if ("error" in out) {
            return {
              status: 400,
              body: { error: `these ingredient ids are not in this recipe: ${out.ids.join(", ")}`, code: "invalid_request" },
            };
          }

          return { status: 201, body: { added: out.added } };
        },
      );
      return NextResponse.json(result.body, { status: result.status, headers: result.headers });
    } catch (err) {
      const unavailable = await idempotencyUnavailable(err, "integration/recipes/shopping");
      if (unavailable) return unavailable;
      await logApiError("integration/recipes/shopping", err);
      return NextResponse.json({ error: "Could not add the ingredients", code: "internal_error" }, { status: 500 });
    }
  });
}
