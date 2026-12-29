import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/db/server";
import { familyMatchesSession, requireSession } from "@/lib/require-session";
import { isInstallOperator } from "@/lib/install-operator";
import { readInstanceKey, writeInstanceKey } from "@/lib/instance-settings";
import { INSTANCE_FIRST_RUN_KEY, firstRunRecord } from "@/lib/first-run";
import { apiError, logApiError } from "@/lib/api-error";
import { SETTINGS_KEYS } from "@/lib/settings-keys";

// Marks the setup wizard finished. Small, but it writes to another family's
// row if you let it name one, so it takes the same session check as the rest.
export async function POST(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => null);
  const familyId = body?.family_id;
  if (!familyId || typeof familyId !== "string") {
    return NextResponse.json({ error: "family_id required" }, { status: 400 });
  }

  if (!familyMatchesSession(auth.session, familyId)) {
    return NextResponse.json({ error: "not authenticated" }, { status: 401 });
  }

  const db = createAdminClient();
   
  // Only the first time matches: opening the last page again changes nothing.
  const { data: finished, error } = await db
    .from("families")
    .update({ setup_completed: true })
    .eq("id", familyId)
    .eq("setup_completed", false)
    .select("id");

  if (error) {
    await logApiError("setup/complete", error);
    return apiError("could not finish the setup", "internal_error");
  }

  // What was skipped stays listed on Home until it is done or hidden. Best
  // effort, like the record below: the list is a help, not the setup.
  if ((finished ?? []).length > 0) {
    const { error: listError } = await db
      .from("settings")
      .upsert({ family_id: familyId, key: SETTINGS_KEYS.setupChecklist, value: { open: true } }, { onConflict: "family_id,key" });
    if (listError) console.error("setup/complete: could not keep the checklist:", listError.message);
  }

  // Finishing the wizard also closes the install's own steps (RFC-024 §8),
  // in case the operator left them by a link rather than by Continue or Skip.
  // Best effort: the family's own record above is what this route promises.
  try {
    if ((await isInstallOperator(familyId)) && !(await readInstanceKey(INSTANCE_FIRST_RUN_KEY))) {
      await writeInstanceKey(INSTANCE_FIRST_RUN_KEY, firstRunRecord(familyId, new Date()));
    }
  } catch (err) {
    console.error("setup/complete: could not record the install's first run:", err);
  }

  return NextResponse.json({ ok: true });
}
