import { z } from "zod";
import type { Speaker } from "../drivers/music-assistant";
import { plain } from "./hits";

const found = z.object({
  tracks: z.array(
    z.object({
      name: z.string(),
      artists: z.array(z.object({ name: z.string() })).nullish().catch(null),
      image: z.unknown().optional(),
      metadata: z.unknown().optional(),
      album: z.object({ image: z.unknown().optional(), metadata: z.unknown().optional() }).nullish().catch(null),
    }).nullable().catch(null),
  ),
});

/** "Song (feat. Somebody) [Radio Edit]" is "Song": a station and a catalogue add different things. */
const bare = (title: string) => plain(title.replace(/\s*[([].*?[)\]]/g, "").replace(/\s+(feat|ft)\.? .*$/i, "")) || plain(title);
/** "A & B" and "A, B" have A in common; the first name is the one both give. */
const first = (artist: string) => plain(artist.split(/\s*(?:,|;|&|\/|\bfeat\.?|\bft\.?|\bx\b)\s+/i)[0]) || plain(artist);

type Entry = { images?: unknown[]; asked: Promise<void>; missed?: boolean };
const KEPT = 50;

/**
 * The cover of the song a radio station plays. The station's stream names the
 * song but has no picture of it, so Music Assistant goes on showing the
 * station's own. Its music sources are searched for the song once, and only a
 * hit with the same title and artist counts; otherwise the station's stays.
 */
export class StationCovers {
  /** By artist and title, the latest last. */
  private readonly known = new Map<string, Entry>();

  constructor(
    private readonly search: (query: string) => Promise<unknown>,
    /** The answer came after somebody had stopped waiting for it. */
    private readonly late: () => void,
    private readonly patience = 400,
  ) {}

  /** Where the song's cover may be found, for handles.ts's thumbOf; empty when there is none, or not yet. */
  async of(p: Speaker): Promise<unknown[]> {
    const m = p.current_media;
    if (m?.media_type !== "radio" || !m.artist || !m.title || !p.available || p.powered === false) return [];
    if (!["playing", "paused"].includes(p.playback_state ?? p.state ?? "")) return [];
    const { artist, title } = m;
    const key = JSON.stringify([artist, title]);
    let entry = this.known.get(key);
    if (!entry) {
      const made: Entry = (entry = { asked: Promise.resolve() });
      this.known.set(key, made);
      if (this.known.size > KEPT) this.known.delete(this.known.keys().next().value!);
      made.asked = this.ask(artist, title).then((images) => {
        made.images = images;
        if (made.missed && images.length && this.known.get(key) === made) this.late();
      });
    }
    if (!entry.images) {
      let timer: ReturnType<typeof setTimeout>;
      const enough = new Promise<void>((resolve) => (timer = setTimeout(resolve, this.patience)));
      await Promise.race([entry.asked, enough]);
      clearTimeout(timer!);
      if (!entry.images) entry.missed = true;
    }
    return entry.images ?? [];
  }

  private async ask(artist: string, title: string): Promise<unknown[]> {
    // A search that failed is not repeated for this song: the station's picture will do.
    const tracks = await this.search(`${artist} - ${title}`).then((raw) => found.safeParse(raw).data?.tracks ?? [], () => []);
    const same = tracks.filter(
      (track) => track && bare(track.name) === bare(title) && track.artists?.some((a) => first(a.name) === first(artist)),
    );
    return same.flatMap((track) => [track!.image, track!.metadata, track!.album?.image, track!.album?.metadata]).filter(Boolean);
  }

  clear() {
    this.known.clear();
  }
}
