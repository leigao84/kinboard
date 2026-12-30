import type { Speaker } from "../drivers/music-assistant";

/**
 * Speakers that go silent when told to, and go on saying they are not muted.
 * Some radios do. Taken at their word, the button would only ever mute them
 * again, and a new volume would not be heard.
 *
 * So a mute sent from here counts until it is ended from here, unless the
 * speaker says "muted" itself: then it can be believed, also when somebody
 * ends the mute elsewhere.
 *
 * On `globalThis`: App Router may bundle this module once per route.
 */
const shared = globalThis as typeof globalThis & { musicHeldMutes?: Set<string> };
const held = (shared.musicHeldMutes ??= new Set<string>());
const keyOf = (family: string, server: string | undefined, player: string) => JSON.stringify([family, server, player]);

/** Music Assistant has passed this on to the speaker. */
export function muteSent(family: string, server: string | undefined, player: string, muted: boolean) {
  if (muted) held.add(keyOf(family, server, player));
  else held.delete(keyOf(family, server, player));
}

/** The speakers as they are, with the mutes they keep to themselves. */
export function withHeldMutes(family: string, server: string | undefined, all: Speaker[]): Speaker[] {
  return all.map((p) => {
    const key = keyOf(family, server, p.player_id);
    if (!held.has(key)) return p;
    if (p.volume_muted) held.delete(key);
    return { ...p, volume_muted: true };
  });
}
