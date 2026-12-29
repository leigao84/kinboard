/**
 * Above a limit, giving a task points needs the settings PIN
 * (docker/migrations/159_task_points_limit.sql, which enforces it and says
 * what "giving" means). Here: the limit's own rules, how a refusal is told
 * from other errors, and which Integration API tokens are above it.
 */
import type { IntegrationContext } from "@/lib/integration-auth";

export const DEFAULT_TASK_POINTS_LIMIT = 100;
/** What a task can hold at all (057_todo_points.sql). */
export const MAX_TASK_POINTS_LIMIT = 10_000;

export function isTaskPointsLimit(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_TASK_POINTS_LIMIT;
}

export const readTaskPointsLimit = (value: unknown): number => (isTaskPointsLimit(value) ? value : DEFAULT_TASK_POINTS_LIMIT);

/** The limit a write was refused for, or null when it failed for another reason. */
export function refusedPointsLimit(error: unknown): number | null {
  const { hint, details } = (error ?? {}) as { hint?: unknown; details?: unknown };
  return hint === "task_points_pin" ? readTaskPointsLimit(Number(details ?? NaN)) : null;
}

/**
 * Whether this token may give a task any number of points. It cannot enter a
 * PIN, so its own permission decides: `pocket_money:manage`, which only a
 * token made by hand can hold, books money without a parent confirming, and an
 * assistant the family switched "Trust this assistant" on for does without a
 * confirmation what else waits for the PIN. Every other one is held to the
 * limit.
 */
export async function mayGiveAnyPoints(
  context: Pick<IntegrationContext, "scopes" | "assistant" | "familyId" | "tokenId">,
  body: Record<string, unknown>,
  trusted: (familyId: string, tokenId: string) => Promise<boolean>,
): Promise<boolean> {
  if (context.scopes.includes("pocket_money:manage")) return true;
  if (!context.assistant || !asksForPoints(body)) return false;
  // Unreadable is not trusted, as for everything else that trust decides.
  return trusted(context.familyId, context.tokenId).catch(() => false);
}

/** Whether a request can run into the limit at all: only then is the trust looked up. */
function asksForPoints(body: Record<string, unknown>): boolean {
  const tasks = Array.isArray(body.tasks) ? body.tasks : [body];
  return tasks.some((task) => task && typeof task === "object" && ("points" in task || "recurrence" in task));
}

/** What the API answers above the limit. */
export const pointsLimitMessage = (limit: number): string =>
  `more than ${limit} points for one task need the settings PIN: use at most ${limit}, or have a parent set them on the tasks page in Tiedenwerk`;
