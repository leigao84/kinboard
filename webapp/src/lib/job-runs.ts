import { errorText } from "@/lib/api-error";
import { createAdminClient } from "@/lib/db/server";
import { nextRun, parseSchedule } from "@/lib/schedule/cron";
import { JOBS, type ScheduledJob } from "@/lib/schedule/jobs";

/**
 * What each scheduled job (lib/schedule/jobs.ts) last did, one row per job in
 * `system_heartbeats`. Written by the routes themselves, so it is the same
 * whether ofelia or the internal scheduler calls them. Read by the reminder
 * jobs (what came due since their last good run), by the internal scheduler
 * (which daily jobs it missed while it was down), by /api/health and by
 * Settings → About → Diagnostics.
 */
export interface JobRun {
  job: string;
  last_run_at: string;
  last_ok_at: string | null;
  last_error: string | null;
}

type Db = ReturnType<typeof createAdminClient>;

/**
 * Why an answer counts as a failed run, or null. Besides an error status:
 * the jobs that go through families, calendars or accounts one by one answer
 * 200 with how many worked and failed, and none working is the job failing.
 * The notification queue counts pushes as `failed`, which say nothing about
 * the job, and what it could not work on at all as `errors`.
 */
async function failureOf(res: Response): Promise<string | null> {
  // The status only, as for a throw below: the log has the reason.
  if (!res.ok) return `HTTP ${res.status}`;
  const body = (await res.clone().json().catch(() => null)) as Record<string, unknown> | null;
  const [worked, failed] = typeof body?.errors === "number"
    ? [body.processed, body.errors]
    : [body?.succeeded ?? body?.synced, body?.failed];
  if (worked === 0 && typeof failed === "number" && failed > 0) return `all ${failed} failed`;
  return null;
}

/**
 * Run a job's work and note how it went. The answer (or the throw) passes
 * through untouched, and a note that cannot be written is only logged: the
 * work was done either way.
 */
export async function recordJobRun(job: string, work: () => Promise<Response>): Promise<Response> {
  const started = new Date().toISOString();
  const note = async (error: string | null) => {
    try {
      const { error: writeError } = await createAdminClient()
        .from("system_heartbeats")
        .upsert(
          { job, last_run_at: started, last_error: error, ...(error === null ? { last_ok_at: started } : {}) },
          { onConflict: "job" },
        );
      if (writeError) console.warn(`[job-runs] could not note the run of ${job}: ${errorText(writeError)}`);
    } catch (err) {
      console.warn(`[job-runs] could not note the run of ${job}: ${errorText(err)}`);
    }
  };
  let res: Response;
  try {
    res = await work();
  } catch (err) {
    // The kind of error only: a message can quote an address somebody typed.
    await note(`threw ${err instanceof Error ? err.name : "an error"}`);
    throw err;
  }
  await note(await failureOf(res));
  return res;
}

/** Every job's row. Throws when they cannot be read. */
export async function readJobRuns(db: Db = createAdminClient()): Promise<JobRun[]> {
  const { data, error } = await db.from("system_heartbeats").select("job, last_run_at, last_ok_at, last_error");
  if (error) throw new Error(`could not read the job runs: ${errorText(error)}`);
  return (data ?? []) as JobRun[];
}

/** When the job last succeeded, null when it never has. Throws when unreadable: that is not "never". */
export async function lastOkRun(job: string, db: Db = createAdminClient()): Promise<Date | null> {
  const { data, error } = await db.from("system_heartbeats").select("last_ok_at").eq("job", job).maybeSingle();
  if (error) throw new Error(`could not read the last run of ${job}: ${errorText(error)}`);
  return data?.last_ok_at ? new Date(data.last_ok_at) : null;
}

/** Slack on top of two missed runs, so a slow run or a restart is not a fault. */
const GRACE_MS = 3_600_000;

/**
 * The jobs that should have succeeded by now and did not: two runs were due
 * since the last good one, and an hour more has passed. A job with no row has
 * not had its first run and is not judged; one that has only ever failed is
 * reported.
 *
 * `serverSince` is when this server process started. A server that was off
 * for a week is not at fault for the runs of that week, so a job that has not
 * been tried again is given until an hour after its first run since then.
 */
export function overdueJobs(
  runs: readonly JobRun[],
  now: number,
  serverSince: number,
  jobs: readonly ScheduledJob[] = JOBS,
): string[] {
  const byJob = new Map(runs.map((r) => [r.job, r]));
  return jobs
    .filter((job) => {
      const run = byJob.get(job.name);
      if (!run) return false;
      if (!run.last_ok_at) return run.last_error !== null;
      const schedule = parseSchedule(job.schedule);
      const after = (t: number) => nextRun(schedule, t, t);
      const ok = Date.parse(run.last_ok_at);
      if (now <= after(after(ok)) + GRACE_MS) return false;
      return Date.parse(run.last_run_at) > ok || now > after(serverSince) + GRACE_MS;
    })
    .map((job) => job.name);
}

/** overdueJobs, as things are now; null when that cannot be told. */
export async function readOverdueJobs(): Promise<string[] | null> {
  try {
    const runs = await readJobRuns();
    // No row of any job yet: a new install, or the first minutes after an update.
    if (!runs.some((r) => JOBS.some((j) => j.name === r.job))) return null;
    return overdueJobs(runs, Date.now(), Date.now() - process.uptime() * 1000);
  } catch (err) {
    console.warn(`[job-runs] ${errorText(err)}`);
    return null;
  }
}
