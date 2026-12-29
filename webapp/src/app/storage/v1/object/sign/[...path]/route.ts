import { NextRequest, NextResponse } from "next/server";
import { isBucket } from "@/lib/files/store";
import { serveObject } from "@/lib/files/serve";
import { openScreenCopy } from "@/lib/files/screen-copy";
import { SCREEN_PARAM, verifySignedObject } from "@/lib/files/signed";

export const dynamic = "force-dynamic";

/**
 * GET /storage/v1/object/sign/<bucket>/<key>?exp=…&sig=…[&screen=1]
 *
 * A private object (family photos) for whoever holds a URL that
 * lib/files/signed.ts issued and that has not expired. No session is needed —
 * a screensaver page loads these as plain <img> sources — which is why the
 * URLs live an hour and no longer. A bad or stale signature is the same 404 as
 * a missing file, so the route says nothing about what exists.
 *
 * `screen=1` asks for the photo in the size a screen shows it
 * (lib/files/screen-copy.ts). Not part of the signature: whoever may see the
 * photo may see it smaller.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const { path } = await params;
  const bucket = path?.[0] ?? "";
  if (!path || path.length < 2 || !isBucket(bucket)) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  const key = path.slice(1).join("/");
  const query = request.nextUrl.searchParams;
  if (!verifySignedObject(bucket, key, query.get("exp"), query.get("sig"))) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  return serveObject(request, bucket, key, "private, max-age=3600",
    bucket === "family-photos" && query.get(SCREEN_PARAM) === "1" ? openScreenCopy : undefined);
}

export const HEAD = GET;
