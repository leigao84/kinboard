import { z } from "zod";
import type { Speaker } from "../drivers/music-assistant";

const text = z.string().nullish().catch(null);
const answer = z.object({
  uri: z.string(),
  item_id: z.coerce.string(),
  provider: z.string(),
  name: z.string(),
  version: text,
  favorite: z.boolean().nullish(),
  artists: z.array(z.object({ name: z.string() })).nullish().catch(null),
});
/** `players/currently_playing_track`'s answer; undefined when it knows no song. */
export function trackOf(raw: unknown) {
  const track = answer.safeParse(raw).data;
  return track && {
    uri: track.uri,
    title: track.version ? `${track.name} (${track.version})` : track.name,
    artist: track.artists?.map((a) => a.name).join(", ") || undefined,
    favorite: track.favorite === true,
    libraryId: track.provider === "library" ? track.item_id : undefined,
  };
}

type Entry = {
  /** Until it is there, the answer is on its way; null: no song Music Assistant knows. */
  song?: NonNullable<ReturnType<typeof trackOf>> | null;
  asked: Promise<void>;
  /** Somebody was answered without it. */
  missed?: boolean;
};
const KEPT = 50;
const keyOf = (p?: Speaker) => {
  const m = p?.current_media;
  return JSON.stringify([m?.uri, m?.title, m?.artist, m?.album]);
};
const changedFavorite = z.object({ uri: z.string(), media_type: z.string(), favorite: z.boolean().nullable() });

/**
 * Whether the songs that play are favourites. Music Assistant says that only
 * when asked, so it is asked once per song, and what changes afterwards is
 * heard. A song playing in two rooms is one question.
 */
export class Songs {
  /** By what the player says about the song, the latest last. */
  private readonly known = new Map<string, Entry>();

  constructor(
    private readonly lookUp: (player_id: string) => Promise<unknown>,
    private readonly player: (player_id: string) => Promise<Speaker | undefined>,
    /** The answer came after somebody had stopped waiting for it. */
    private readonly late: () => void,
    /** How long the players wait for it. */
    private readonly patience = 400,
  ) {}

  /** Undefined while nothing plays or the song cannot be told: then there is no heart. */
  async favorite(p: Speaker): Promise<boolean | undefined> {
    const m = p.current_media;
    if (!m || !p.available || p.powered === false || !["playing", "paused"].includes(p.playback_state ?? p.state ?? "")) return;
    const key = keyOf(p);
    let entry = this.known.get(key);
    if (!entry) {
      const made: Entry = (entry = { asked: Promise.resolve() });
      this.known.set(key, made);
      if (this.known.size > KEPT) this.known.delete(this.known.keys().next().value!);
      made.asked = this.ask(p, key, made);
    }
    if (entry.song === undefined) {
      let timer: ReturnType<typeof setTimeout>;
      const enough = new Promise<void>((resolve) => (timer = setTimeout(resolve, this.patience)));
      await Promise.race([entry.asked, enough]);
      clearTimeout(timer!);
      if (entry.song === undefined && this.known.get(key) === entry) entry.missed = true;
    }
    if (entry.song) return entry.song.favorite;
    // Not in the library, but a station's song has a name to look it up by once somebody likes it.
    return entry.song === null && m.artist && m.title && !/podcast|audiobook/.test(m.media_type ?? "") ? false : undefined;
  }

  private async ask(p: Speaker, key: string, entry: Entry) {
    try {
      const song = trackOf(await this.lookUp(p.player_id)) ?? null;
      // Under another title it may be the next song already.
      if (song?.title !== p.current_media?.title && keyOf(await this.player(p.player_id)) !== key) return this.forget(key, entry);
      entry.song = song;
    } catch {
      // The next reading asks again.
      return this.forget(key, entry);
    }
    if (entry.missed && this.known.get(key) === entry) this.late();
  }
  private forget(key: string, entry: Entry) {
    if (this.known.get(key) === entry) this.known.delete(key);
  }

  /** An event of Music Assistant. True when a song that was told about is another way now. */
  heard(event: string, id: unknown, data: unknown): boolean {
    let hit = false;
    if (event === "media_item_deleted") {
      for (const [key, { song }] of this.known) if (song && song.uri === id) hit = this.known.delete(key);
      return hit;
    }
    const change = event === "favorite_updated" ? changedFavorite.safeParse(data).data : undefined;
    if (change?.media_type !== "track") return false;
    const favorite = change.favorite === true;
    for (const [key, entry] of this.known) {
      if (entry.song?.uri === change.uri) {
        hit ||= entry.song.favorite !== favorite;
        entry.song.favorite = favorite;
      } else if (entry.song === undefined || (favorite && !entry.song?.libraryId)) {
        // The library may hold it only now, under an address of its own.
        this.known.delete(key);
        hit = true;
      }
    }
    return hit;
  }
  clear() {
    this.known.clear();
  }
}
