import postgres from "postgres";
import { generateJoinCode } from "@/lib/join-code";
import { newFamiliesAllowedByEnv } from "@/lib/family-gate";

/**
 * The database half of a restore (/api/import): every row of the new family
 * in one transaction, on a connection of its own.
 *
 * It used to go through PostgREST, one request per 500 rows, each its own
 * transaction. A server that stopped in between (a restart, no memory left,
 * the database gone) kept a family with half its rows, and that family then
 * refused every further restore. Now nothing is there until all of it is: a
 * process that dies, or a connection that breaks, leaves no row behind.
 *
 * The rows are written as `service_role`, the role PostgREST used, and
 * `kinboard.restore` is on for the transaction, so that restored tasks keep
 * whose turn it is (migrations/140_todo_schedule_restore.sql).
 */

const CHUNK_SIZE = 500;
const JOIN_CODE_MAX_ATTEMPTS = 10;

/** One table's rows, in the order they have to go in. */
export interface RestoreTable {
  table: string;
  rows: Record<string, unknown>[];
}

/** A part of the backup the database refused, with which one. */
export class RestoreTableError extends Error {
  constructor(readonly table: string, readonly reason: unknown) {
    super(reason instanceof Error ? reason.message : String(reason));
    this.name = "RestoreTableError";
  }
}

/** A family was made while this one was being restored, on a server that takes one. */
export class FamilyAppearedError extends Error {}

function connect(options: { name: string; onclose?: () => void }) {
  return postgres({
    host: process.env.POSTGRES_HOST || "localhost",
    port: Number(process.env.POSTGRES_PORT || 5432),
    user: process.env.POSTGRES_USER || "postgres",
    password: process.env.POSTGRES_PASSWORD,
    database: process.env.POSTGRES_DB || "postgres",
    max: 1,
    fetch_types: false,
    connect_timeout: 10,
    connection: { application_name: options.name },
    onnotice: () => {},
    onclose: options.onclose,
  });
}

const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;

type Transaction = postgres.TransactionSql<Record<string, never>>;

/**
 * `work` in one transaction. Like the driver's own `begin`, except when it
 * fails: the driver then sends a ROLLBACK, also down a connection that is
 * already gone, which throws outside of any promise. Here the connection is
 * closed instead, and the database rolls back by itself. `alive` is to be
 * called right before every query, for the same reason.
 */
async function inTransaction<T>(work: (tx: Transaction, alive: () => void) => Promise<T>): Promise<T> {
  let closed = false;
  const alive = () => {
    if (closed) throw new Error("the connection to the database was closed");
  };
  let fail: (err: unknown) => void = () => {};
  const failed = new Promise<never>((_, reject) => (fail = reject));
  const sql = connect({ name: "tiedenwerk-restore", onclose: () => (closed = true) });
  try {
    const done = sql.begin(async (tx) => {
      try {
        const result = await work(tx, alive);
        alive();
        return result;
      } catch (err) {
        fail(err);
        return new Promise<never>(() => {});
      }
    }) as Promise<T>;
    return await Promise.race([done, failed]);
  } finally {
    await sql.end({ timeout: 0 }).catch(() => {});
  }
}

async function insertRows(tx: Transaction, alive: () => void, table: string, rows: Record<string, unknown>[]): Promise<void> {
  for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
    const chunk = rows.slice(i, i + CHUNK_SIZE);
    // Only the columns the backup has: one added since gets its default.
    const columns = [...new Set(chunk.flatMap((row) => Object.keys(row)))].map(ident).join(", ");
    const json = JSON.stringify(chunk);
    alive();
    await tx.unsafe(
      `INSERT INTO public.${ident(table)} (${columns})
       SELECT ${columns} FROM json_populate_recordset(NULL::public.${ident(table)}, $1::text::json)`,
      [json],
    );
  }
}

/** Makes the family and every row of it, or nothing. Answers its join code. */
export async function writeRestoredFamily(
  family: { id: string; name: string; setupCompleted: boolean },
  tables: RestoreTable[],
): Promise<string> {
  return inTransaction(async (tx, alive) => {
    await tx`SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true),
                    set_config('kinboard.restore', 'on', true),
                    set_config('lock_timeout', '30s', true),
                    set_config('idle_in_transaction_session_timeout', '60s', true)`;
    alive();
    await tx`SET LOCAL ROLE service_role`;
    // On a server that takes one family, two restores at once wait for each
    // other here; the later one then finds the family below.
    const onlyOne = !newFamiliesAllowedByEnv();
    alive();
    if (onlyOne) await tx`SELECT pg_advisory_xact_lock(hashtext('tiedenwerk.restore'))`;

    let joinCode = "";
    try {
      for (let attempt = 0; !joinCode; attempt++) {
        if (attempt > JOIN_CODE_MAX_ATTEMPTS) throw new Error("no free join code found");
        const code = generateJoinCode();
        alive();
        const made = await tx`INSERT INTO public.families (id, name, join_code, setup_completed)
                              VALUES (${family.id}, ${family.name}, ${code}, ${family.setupCompleted})
                              ON CONFLICT (join_code) DO NOTHING RETURNING id`;
        if (made.length > 0) joinCode = code;
      }
    } catch (err) {
      throw new RestoreTableError("families", err);
    }

    for (const { table, rows } of tables) {
      try {
        if (table === "todo_events") {
          // The family is new: every entry in its log so far is a "created"
          // the tasks above just wrote. The backup's own log replaces them.
          alive();
          await tx`DELETE FROM public.todo_events WHERE family_id = ${family.id}`;
        }
        await insertRows(tx, alive, table, rows);
      } catch (err) {
        throw new RestoreTableError(table, err);
      }
    }

    if (onlyOne) {
      alive();
      const others = await tx`SELECT 1 FROM public.families WHERE id <> ${family.id} LIMIT 1`;
      if (others.length > 0) throw new FamilyAppearedError("a family was made during the restore");
    }
    return joinCode;
  });
}

/** The newest migration this server's database has, by file name; null when it cannot be read. */
export async function databaseSchema(): Promise<string | null> {
  const sql = connect({ name: "tiedenwerk-schema" });
  try {
    const [row] = await sql<{ name: string | null }[]>`SELECT max(name) AS name FROM tiedenwerk.schema_migrations`;
    return row?.name ?? null;
  } catch (err) {
    console.error("backup: could not read the database's schema version:", err instanceof Error ? err.message : err);
    return null;
  } finally {
    await sql.end({ timeout: 5 }).catch(() => {});
  }
}

const migrationNumber = (name: unknown) => (typeof name === "string" ? Number(name.match(/^(\d+)_/)?.[1] ?? NaN) : NaN);

/** Whether a backup comes from a newer database than this server's. One made before backups named it counts as older. */
export function isNewerSchema(backup: unknown, server: unknown): boolean {
  return migrationNumber(backup) > migrationNumber(server);
}
