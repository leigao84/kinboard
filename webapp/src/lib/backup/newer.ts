import { NextResponse } from "next/server";
import { databaseSchema, isNewerSchema } from "@/lib/backup/restore-db";
import { BUILD_VERSION } from "@/lib/user-agent";
import { isNewerVersion } from "@/lib/version-order";

/** What `format` a family backup names: the second is from before the rename. */
export const BACKUP_FORMATS = ["tiedenwerk-export", "kinboard-export"];
/** The shapes of a backup document this version reads. */
export const BACKUP_VERSIONS = [1, 2];

const isRelease = (v: unknown): v is string => typeof v === "string" && /^v?\d+\.\d+\.\d+/.test(v);

/**
 * Whether a family backup was written by a newer Tiedenwerk than this one: by
 * the version it names, by its database's newest migration (a build between
 * two releases keeps the version), or by a document shape this version does
 * not know. Asked before anything else about the document, because a newer one
 * may look odd in any way. One that names nothing is an older one.
 */
export function isNewerBackup(doc: unknown, server: { version: string; schema: string | null }): boolean {
  if (!doc || typeof doc !== "object") return false;
  const { format, version, app_version, schema } = doc as Record<string, unknown>;
  if (typeof format !== "string" || !BACKUP_FORMATS.includes(format)) return false;
  if (typeof version === "number" && version > Math.max(...BACKUP_VERSIONS)) return true;
  if (isRelease(app_version) && isRelease(server.version) && isNewerVersion(app_version, server.version)) return true;
  return isNewerSchema(schema, server.schema);
}

/** The refusal of a backup from a newer version, or null. The join page says it in the family's language. */
export async function newerBackupRefusal(doc: unknown): Promise<NextResponse | null> {
  if (!isNewerBackup(doc, { version: BUILD_VERSION, schema: await databaseSchema() })) return null;
  const named = (doc as Record<string, unknown>).app_version;
  const version = typeof named === "string" ? named.slice(0, 40) : "";
  return NextResponse.json(
    {
      error: "backup_newer",
      message: `This backup was made with ${version ? `version ${version}` : "a newer version"} of Tiedenwerk, which is newer than this server. Update this server first, then restore again.`,
      version,
    },
    { status: 409, headers: { "Cache-Control": "no-store" } },
  );
}
