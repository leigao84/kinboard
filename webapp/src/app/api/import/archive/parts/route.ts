import { NextRequest, NextResponse } from "next/server";
import { POST as restoreArchive } from "../route";
import { MAX_ARCHIVE_BYTES } from "@/lib/backup/archive";
import { ArchiveUpload, PART_BYTES, findUpload, keepUpload } from "@/lib/backup/upload";

// POST /api/import/archive/parts?upload=<id>&offset=<n>&size=<total>
//
// One part of a backup archive (lib/backup/upload.ts has the why). The first
// part starts /api/import/archive's own handler in process, with this
// request's headers and a body fed by the parts: who may restore, the meter,
// the room on the disk, one restore at a time and everything about the
// archive itself are decided there, once, for the whole upload. Later parts
// need the upload's id, which only whoever started it has.
//
// Answers 200 { received } while there is more to come, and the restore's own
// answer once it has one: at the end, or as soon as it refuses.

const json = (body: unknown, status: number) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const id = params.get("upload") ?? "";
  const offset = Number(params.get("offset") ?? NaN);
  const size = Number(params.get("size") ?? NaN);
  if (!/^[0-9a-f]{32}$/.test(id) || !Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(size) || size <= 0) {
    return json({ error: "Not a part of a backup archive" }, 400);
  }
  if (size > MAX_ARCHIVE_BYTES) return json({ error: "The backup archive is larger than this server accepts" }, 413);
  if (Number(request.headers.get("content-length") ?? 0) > PART_BYTES) return json({ error: "This part of the backup is too large" }, 413);

  let upload = findUpload(id);
  if (!upload && offset > 0) {
    // This server was restarted in between, or gave the upload up.
    return json({ error: "upload_unknown", message: "The upload was interrupted on the server. Start the restore again." }, 410);
  }
  if (upload && upload.size !== size) return json({ error: "Not a part of a backup archive" }, 400);

  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await request.arrayBuffer());
  } catch {
    return json({ error: "This part of the backup did not arrive whole" }, 400);
  }
  if (bytes.length === 0 || bytes.length > PART_BYTES || offset + bytes.length > size) {
    return json({ error: "Not a part of a backup archive" }, 400);
  }

  // The same first part twice at once: the one that got here first counts.
  upload = findUpload(id);
  if (!upload) {
    if (offset > 0) return json({ error: "upload_unknown", message: "The upload was interrupted on the server. Start the restore again." }, 410);
    const headers = new Headers(request.headers);
    headers.set("content-type", "application/zip");
    headers.set("content-length", String(size));
    const url = new URL("/api/import/archive", request.url);
    upload = new ArchiveUpload(size, async (body) => {
      // Node's Request needs `duplex` for a streamed body; the types don't know it.
      const init = { method: "POST", headers, body, duplex: "half" };
      const answer = await restoreArchive(new NextRequest(url, init as ConstructorParameters<typeof NextRequest>[1]));
      return { status: answer.status, body: await answer.text() };
    });
    keepUpload(id, upload);
  }

  const answer = await upload.part(offset, bytes);
  if ("received" in answer) return json({ received: answer.received }, 200);
  if ("outOfOrder" in answer) return json({ error: "part_out_of_order", received: answer.outOfOrder }, 409);
  return new NextResponse(answer.result.body, {
    status: answer.result.status,
    // Says that the restore is over, also when its answer is a refusal a
    // retry could be meant for (429, 503).
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Restore-Finished": "1" },
  });
}
