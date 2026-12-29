import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/db/server";
import { removeScreenCopy } from "@/lib/files/screen-copy";
import { filesRoot, removeObjects } from "@/lib/files/store";
import { familyMatchesSession, requireSession } from "@/lib/require-session";
import { requireSettingsUnlock } from "@/lib/settings-pin";

export const dynamic = "force-dynamic";

const BUCKET = "family-photos" as const;

/**
 * Remove one photo from the library.
 *
 * The row is looked up by id *and* family before anything is deleted: the id
 * comes from the caller, and service_role bypasses RLS, so the family check
 * here is the only thing standing between a guessed uuid and somebody else's
 * photograph.
 *
 * Objects go first and the row second. The other order can leave a row
 * pointing at nothing, which the library would render as a broken image
 * forever; this order can at worst leave an unreferenced object, which costs
 * disk and shows nobody anything.
 *
 * A wall screen (is_kiosk) asks for the settings PIN first, as it does to
 * leave the family (api/devices/[id]): it is the family's screen, and a
 * child passing the kitchen must not be able to remove a photo for good.
 * The Photos page hides "Delete" there; this is what holds when something
 * calls the route anyway. Whether the device is one is read from its own
 * row, never from the request. Settings -> Photos on the wall still deletes
 * once Settings is unlocked, and a family without a PIN is unlocked.
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const { id } = await params;
  const familyId = request.nextUrl.searchParams.get("family_id");

  if (!familyId) return NextResponse.json({ error: "family_id_required" }, { status: 400 });
  if (!familyMatchesSession(auth.session, familyId)) {
    return NextResponse.json({ error: "not authenticated" }, { status: 401 });
  }

  const db = createAdminClient();

  if (auth.session.deviceId) {
    const { data: device, error: deviceError } = await db
      .from("devices")
      .select("is_kiosk")
      .eq("id", auth.session.deviceId)
      .eq("family_id", auth.session.familyId)
      .maybeSingle();
    if (deviceError) {
      console.error("[photos] delete device lookup failed:", deviceError);
      return NextResponse.json({ error: "lookup_failed" }, { status: 500 });
    }
    if ((device as { is_kiosk?: boolean | null } | null)?.is_kiosk === true) {
      const locked = await requireSettingsUnlock(auth.session);
      if (locked) return locked;
    }
  }

  const { data: row, error: readError } = await db
    .from("family_photos")
    .select("id, storage_path, thumbnail_path")
    .eq("id", id)
    .eq("family_id", familyId)
    .maybeSingle();

  if (readError) {
    console.error("[photos] delete lookup failed:", readError);
    return NextResponse.json({ error: "lookup_failed" }, { status: 500 });
  }
  // Deliberately indistinguishable from "not yours": a 404 either way tells a
  // caller nothing about whether the id exists in another family.
  if (!row) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const objects = [row.storage_path, row.thumbnail_path].filter(
    (p: string | null): p is string => !!p,
  );
  const removeFiles = async () => {
    await removeObjects(BUCKET, objects);
    // After the original, or a screen showing it right now would make it again.
    const root = filesRoot();
    if (root) await removeScreenCopy(row.storage_path, root);
  };
  const storageError = await removeFiles().then(() => null, (err: unknown) => err);
  if (storageError) {
    console.error("[photos] object removal failed:", storageError);
    return NextResponse.json({ error: "storage_failed" }, { status: 500 });
  }

   
  const { error: deleteError } = await db
    .from("family_photos")
    .delete()
    .eq("id", id)
    .eq("family_id", familyId);

  if (deleteError) {
    console.error("[photos] row delete failed:", deleteError);
    return NextResponse.json({ error: "delete_failed" }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
