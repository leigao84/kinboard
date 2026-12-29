import { sweepIdle } from "../../src/lib/rate-limit";

/**
 * Empties this process's request limits, for a spec that calls a route
 * handler itself and counts, or needs, its share of one.
 *
 * The limiter lives in the module, so every spec a worker runs shares it. An
 * address of the spec's own keeps it out of the others' per-client limits,
 * but the caps for the whole server have one key: a restore counts against
 * `global:import`, 12 a minute, whoever asks. Two specs that restore in the
 * same minute met it, and the later one failed with a 429.
 */
export function forgetLimits(): void {
  const now = Date.now;
  Date.now = () => now() + 366 * 86_400_000;
  try {
    sweepIdle(0);
  } finally {
    Date.now = now;
  }
}
