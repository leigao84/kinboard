import { NextRequest } from "next/server";
import { storeUploadedImage } from "@/lib/files/image-upload";
import { requireSession } from "@/lib/require-session";

export const dynamic = "force-dynamic";

/** A recipe's picture. */
export async function POST(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;
  return storeUploadedImage(request, auth.session, { bucket: "recipe-images", edge: 1600 });
}
