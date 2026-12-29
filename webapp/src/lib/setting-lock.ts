/**
 * One save at a time for a setting that holds a secret.
 *
 * Such a setting is two rows, the value and its secrets, each written on its
 * own from what was read before. Two saves at once, or a save during the
 * start-up move of camera logins (lib/camera-login-sweep.ts), could leave the
 * value of one with the password of the other. One server process writes them
 * (there is one webapp), so waiting in it is enough. On globalThis, because
 * Next bundles instrumentation and routes apart, each with its own module.
 */
const KEY = Symbol.for("tiedenwerk.setting-lock");
const waiting = ((globalThis as Record<symbol, unknown>)[KEY] ??= new Map<string, Promise<unknown>>()) as Map<string, Promise<unknown>>;

export async function withSettingLock<T>(familyId: string, key: string, work: () => Promise<T>): Promise<T> {
  const name = `${familyId}:${key}`;
  const turn = (waiting.get(name) ?? Promise.resolve()).then(work, work);
  waiting.set(name, turn);
  try {
    return await turn;
  } finally {
    if (waiting.get(name) === turn) waiting.delete(name);
  }
}
