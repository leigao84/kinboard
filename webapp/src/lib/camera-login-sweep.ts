import { createAdminClient } from "@/lib/db/server";
import { moveCameraLogins } from "@/lib/camera-login";
import { getStoredSecrets, mergeSecrets, splitSecrets, upsertSecrets } from "@/lib/integration-secrets";
import { withSettingLock } from "@/lib/setting-lock";
import { SETTINGS_KEYS } from "@/lib/settings-keys";

const KEY = SETTINGS_KEYS.cameras;

/** One pass over every family's cameras; how many settings were rewritten. */
export async function moveCameraLoginsOnce(): Promise<number> {
  const { data, error } = await createAdminClient().from("settings").select("family_id, value").eq("key", KEY);
  if (error) throw new Error("the camera settings could not be read");
  let moved = 0;
  for (const row of data ?? []) {
    if (moveCameraLogins(row.value) === row.value) continue;
    if (await withSettingLock(row.family_id, KEY, () => moveOne(row.family_id))) moved++;
  }
  return moved;
}

/** Reads the setting again: a save may have come first, and none comes in between (lib/setting-lock.ts). */
async function moveOne(familyId: string): Promise<boolean> {
  const db = createAdminClient();
  const { data: row, error } = await db.from("settings").select("value, updated_at").eq("family_id", familyId).eq("key", KEY).maybeSingle();
  if (error) throw new Error("a camera setting could not be read");
  if (!row || moveCameraLogins(row.value) === row.value) return false;
  const { publicValue, secretValue } = splitSecrets(KEY, mergeSecrets(KEY, row.value, await getStoredSecrets(familyId, KEY)));
  // The password first, the address second: a server stopped in between still
  // has both, and the next start finishes.
  await upsertSecrets(familyId, KEY, secretValue ?? {});
  let write = db.from("settings").update({ value: publicValue }).eq("family_id", familyId).eq("key", KEY);
  write = row.updated_at === null ? write.is("updated_at", null) : write.eq("updated_at", row.updated_at);
  const { error: writeError } = await write;
  if (writeError) throw new Error("a camera setting could not be saved");
  return true;
}

/**
 * Once at every server start (instrumentation.ts): a camera address saved
 * with a password in it, before saving moved it (lib/camera-login.ts), gets
 * the same treatment. Until then such a row is already read correctly, so
 * nothing waits for this. The database may still be starting: tried again
 * for a few minutes, then left to the next start.
 */
export async function moveStoredCameraLogins(tries = 10, waitMs = 30_000): Promise<void> {
  for (let i = 1; i <= tries; i++) {
    try {
      const moved = await moveCameraLoginsOnce();
      if (moved > 0) console.log(`[cameras] moved the passwords in ${moved} families' camera addresses to the protected store`);
      return;
    } catch (err) {
      if (i === tries) {
        console.warn("[cameras] camera addresses were not checked for passwords:", err instanceof Error ? err.message : "failed");
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, waitMs).unref());
    }
  }
}
