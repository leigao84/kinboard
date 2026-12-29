import { NextRequest, NextResponse } from "next/server";
import sharp from "sharp";
import { filesRoot, putObject, type PublicBucket } from "@/lib/files/store";
import { publicStorageUrl } from "@/lib/db/public-url";
import { KeepImageError, storeScaledImage } from "@/lib/recipe-image-keep";
import { familyMatchesSession } from "@/lib/require-session";
import { randomString } from "@/lib/secure-random";
import type { SessionContext } from "@/lib/session";

/**
 * One picture uploaded for a recipe, a car, a catalogued device or a savings
 * goal: the four routes differ only in the bucket and in how large the
 * picture is kept.
 *
 * What is stored is a WebP made from the upload, never the upload itself:
 * turned upright, scaled down to `edge`, and without what a camera writes
 * beside the picture (the place, the time, the device). These buckets are
 * read by link, without a session (lib/files/store.ts).
 */

const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB
const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"];
/** What the decoder may find, whatever the browser called the file. */
const ALLOWED_FORMATS = ["jpeg", "png", "webp"];

async function toWebp(data: Uint8Array, edge: number): Promise<Uint8Array> {
  const image = sharp(data, { limitInputPixels: 80_000_000 });
  const { format } = await image.metadata();
  if (!ALLOWED_FORMATS.includes(format)) throw new Error(`a ${format} file`);
  return image
    .rotate()
    .resize(edge, edge, { fit: "inside", withoutEnlargement: true })
    .webp({ quality: 82 })
    .toBuffer();
}

/** Call with a session that requireSession has checked. */
export async function storeUploadedImage(
  request: NextRequest,
  session: SessionContext,
  { bucket, edge }: { bucket: PublicBucket; edge: number },
): Promise<NextResponse> {
  try {
    const formData = await request.formData();
    const file = formData.get("image") as File | null;
    const familyId = formData.get("family_id") as string | null;

    if (!file) {
      return NextResponse.json({ error: "No image file provided" }, { status: 400 });
    }
    if (!familyId) {
      return NextResponse.json({ error: "Family ID is required" }, { status: 400 });
    }
    // The file lands in a folder named after family_id.
    if (!familyMatchesSession(session, familyId)) {
      return NextResponse.json({ error: "not authenticated" }, { status: 401 });
    }
    if (!ALLOWED_TYPES.includes(file.type)) {
      return NextResponse.json({ error: "Invalid file type. Allowed: JPEG, PNG, WebP" }, { status: 400 });
    }
    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json({ error: "File too large. Maximum size is 5MB" }, { status: 400 });
    }
    if (!filesRoot()) {
      return NextResponse.json({ error: "Uploads need the storage volume (see UPGRADING.md)" }, { status: 503 });
    }

    let path = "";
    try {
      // Relative, like every stored URL: see lib/db/public-url.ts.
      const url = await storeScaledImage(new Uint8Array(await file.arrayBuffer()), familyId, {
        scale: toWebp,
        stamp: () => `${Date.now()}-${randomString(6)}`,
        store: (key, data) => putObject(bucket, (path = key), data),
        urlFor: (key) => publicStorageUrl(bucket, key),
      }, edge);
      return NextResponse.json({ url, path });
    } catch (error) {
      if (error instanceof KeepImageError && error.reason === "undecodable") {
        console.warn(`[upload ${bucket}] not a readable picture: ${error.message}`);
        return NextResponse.json({ error: "The file could not be read as a picture" }, { status: 400 });
      }
      console.error(`[upload ${bucket}] storage error:`, error);
      return NextResponse.json({ error: "Failed to upload image" }, { status: 500 });
    }
  } catch (error) {
    console.error(`[upload ${bucket}] error:`, error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
