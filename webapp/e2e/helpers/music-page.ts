import type { Page } from "@playwright/test";
import { bestFirst, isCalled } from "../../src/plugins/media/server/hits";
import type { MediaPlayerReading, MusicNode, QueueEntry } from "../../src/plugins/media/types";

/**
 * The Media page with a Music Assistant whose every answer is given here: its
 * speakers, a small library of invented music with drawn covers, a queue. The
 * commands change it as the real one would, and `sent` holds what was asked.
 */

const COVERS: Record<string, string> = {
  hafen: `<rect width="100" height="100" fill="#d9a441"/><circle cx="66" cy="38" r="20" fill="#f4e7c8"/><path d="M0 62h100v38H0z" fill="#1d4f63"/><path d="M0 72q12-6 25 0t25 0 25 0 25 0v28H0z" fill="#163c4d"/>`,
  wald: `<rect width="100" height="100" fill="#dfe6d3"/><path d="M8 88 28 24l20 64zM38 88l24-74 26 74z" fill="#3c6b4a"/><path d="M0 84h100v16H0z" fill="#274a35"/>`,
  neon: `<rect width="100" height="100" fill="#2a1f3d"/><path d="M0 70 100 40v14L0 84z" fill="#e4577a"/><path d="M0 48 100 18v10L0 58z" fill="#f2a65a"/>`,
  klavier: `<rect width="100" height="100" fill="#f3efe6"/><path d="M12 20h12v60H12zM32 20h12v60H32zM52 20h12v60H52zM72 20h12v60H72z" fill="#25282b"/><circle cx="58" cy="50" r="11" fill="#c8553d"/>`,
  mond: `<rect width="100" height="100" fill="#22384f"/><circle cx="50" cy="50" r="28" fill="#f1ead2"/><circle cx="62" cy="43" r="25" fill="#22384f"/>`,
  berg: `<rect width="100" height="100" fill="#e9b7a0"/><path d="M0 90 34 34l22 34 14-20 30 42v10H0z" fill="#7a3f4f"/>`,
  kinder: `<rect width="100" height="100" fill="#f7d154"/><circle cx="32" cy="36" r="18" fill="#e2604b"/><rect x="52" y="48" width="34" height="34" rx="5" fill="#3d7ea6"/>`,
  wueste: `<rect width="100" height="100" fill="#f0c987"/><path d="M0 60q30-22 60-4t40 0v44H0z" fill="#c67b4e"/><path d="M0 78q36-18 60 0t40-4v26H0z" fill="#96513a"/>`,
  radio: `<rect width="100" height="100" fill="#2f6f73"/><circle cx="50" cy="50" r="9" fill="#f2ede1"/><path d="M29 71a30 30 0 0 1 0-42M71 29a30 30 0 0 1 0 42" stroke="#f2ede1" stroke-width="7" fill="none" stroke-linecap="round"/>`,
  person: `<rect width="100" height="100" fill="#b9c7bd"/><circle cx="50" cy="40" r="17" fill="#4c5f58"/><path d="M16 100q4-36 34-36t34 36z" fill="#4c5f58"/>`,
};
const thumb = (cover: string) => "/ma/thumb/" + cover;

const node = (type: MusicNode["type"], title: string, cover: string, more: Partial<MusicNode> = {}): MusicNode => ({
  id: `${type}:${title}`,
  type,
  title,
  artworkUrl: thumb(cover),
  favorite: false,
  playable: true,
  openable: type !== "track" && type !== "radio",
  ...more,
});
const DUO = "Klavierduo Nord";
const song = (title: string, cover: string, artist: string, album: string, more: Partial<MusicNode> = {}) =>
  node("track", title, cover, { artist, album, albumId: `album:${album}`, artistId: `artist:${artist}`, duration: 200, ...more });

const HARBOUR: [string, number][] = [
  ["Leinen los", 178], ["Morgens am Hafen", 240], ["Möwen über dem Dach", 201], ["Ebbe", 312], ["Der letzte Kutter", 227],
  ["Nebelhorn", 159], ["Pier Sieben", 258], ["Lichter von drüben", 235], ["Flut", 284], ["Heimweg", 188],
];
const album = (title: string, cover: string, artist: string, year: number, more: Partial<MusicNode> = {}) =>
  node("album", title, cover, { artist, year, artistId: `artist:${artist}`, ...more });
const ALBUMS = [
  album("Am Hafen", "hafen", DUO, 2024, { favorite: true }),
  album("Unter Bäumen", "wald", DUO, 2022),
  album("Schwarz und Weiß", "klavier", DUO, 2020),
  album("Winterstücke", "mond", DUO, 2019),
  album("Hafen bei Nacht", "mond", "Lotte Fährmann", 2021),
];
const harbour = HARBOUR.map(([title, duration], i) =>
  song(title, "hafen", DUO, "Am Hafen", { duration, track: i + 1, favorite: i === 1 }));
const SONGS = [
  harbour[1],
  song("Hafenlied", "berg", "Die Bergziegen", "Gipfelglück"),
  song("Harbour Lights", "neon", "The Synth Kids", "Night Drive"),
  song("Regen", "wald", DUO, "Unter Bäumen"),
  song("Heimweg im Wald", "wald", DUO, "Unter Bäumen"),
  song("Vierhändig", "klavier", DUO, "Schwarz und Weiß"),
  song("Schnee", "mond", DUO, "Winterstücke"),
  song("Zum alten Hafen", "kinder", "Die Kellen", "Küchenmusik"),
  song("Hafenlichter", "neon", "Lotte Fährmann", "Hafen bei Nacht"),
  song("Kleiner Hafen", "berg", "Die Bergziegen", "Gipfelglück"),
];
/** More playlists than one page holds. */
const PLAYLISTS = [
  node("playlist", "Einschlafen", "mond", { owner: "Familie", favorite: true }),
  node("playlist", "Tanzende Töpfe", "kinder", { owner: "Apple Music", favorite: true }),
  node("playlist", "Autofahrt Süden", "wueste", { owner: "Familie" }),
  node("playlist", "Ruhig arbeiten", "klavier", { owner: "Familie" }),
  node("playlist", "Sonntagsfrühstück", "berg", { owner: "Apple Music" }),
  node("playlist", "Waldspaziergang", "wald", { owner: "Familie" }),
  node("playlist", "Achtziger", "neon", { owner: "Familie" }),
  node("playlist", "Kochen", "hafen", { owner: "Apple Music" }),
  node("playlist", "Hafenbar", "wueste", { owner: "Apple Music" }),
  node("playlist", "Hafen und Meer", "klavier", { owner: "Familie" }),
  ...Array.from({ length: 50 }, (_, i) => node("playlist", `Mixtape ${i + 1}`, ["wald", "berg", "neon", "mond"][i % 4], { owner: "Familie" })),
];
const RADIOS = [node("radio", "Radio Küstenwind", "radio"), node("radio", "Hafenradio", "radio")];
const ARTISTS = [
  node("artist", "Hafenkapelle Süd", "person"),
  node("artist", DUO, "person"),
  node("artist", "Lotte Fährmann", "person"),
];
const entry = (id: string, of: MusicNode, more: Partial<QueueEntry> = {}): QueueEntry => ({
  queue_item_id: id, name: of.title, artist: of.artist, artworkUrl: of.artworkUrl, current: false, locked: false,
  node: { ...of, favorite: undefined }, ...more,
});

export const LONG = "Lautsprecher im Arbeitszimmer neben dem grossen Fenster zum Garten";
const ALL = ["power", "transport", "next", "previous", "seek", "volume", "mute", "browse", "search", "favorites", "queue", "shuffle", "repeat", "favorite", "group", "transfer"] as const;

export type Sent = Record<string, unknown> & { player: string; kind: string };

export class MusicPageStub {
  readonly sent: Sent[] = [];
  readonly artwork: string[] = [];
  readonly names: Record<string, string> = { living: "Wohnzimmer", radio: "Internetradio", bar: "Soundbar" };
  recent: MusicNode[] = [
    node("album", "Morgens am Hafen", "hafen", { favorite: undefined, artist: DUO, artistId: `artist:${DUO}` }),
    node("playlist", "Tanzende Töpfe", "kinder", { favorite: undefined }),
    node("radio", "Radio Küstenwind", "radio", { favorite: undefined }),
    node("album", "Night Drive", "neon", { favorite: undefined, artist: "The Synth Kids" }),
    node("playlist", "Einschlafen", "mond", { favorite: undefined }),
    node("playlist", "Autofahrt Süden", "wueste", { favorite: undefined }),
  ];
  services = ["Apple Music"];
  /** No source of its has stations. */
  stationless = false;
  queue: QueueEntry[] = [
    entry("q0", harbour[1], { current: true, locked: true }),
    entry("q1", SONGS[3]), entry("q2", song("Night Drive", "neon", "The Synth Kids", "Night Drive")), entry("q3", SONGS[1]),
    entry("q4", SONGS[6]), entry("q5", song("Lange Straße", "wueste", "Lotte Fährmann", "Hafen bei Nacht")),
    entry("q6", SONGS[5]), entry("q7", song("Topfkonzert", "kinder", "Die Kellen", "Küchenmusik")),
  ];
  remaining = 6;
  states: Record<string, MediaPlayerReading> = {
    living: {
      id: "living", name: "", driver: "music_assistant", status: "playing", title: "Morgens am Hafen", artist: DUO, album: "Am Hafen",
      artworkUrl: "/ma/hafen", position: 65, duration: 240, positionUpdatedAt: "2999-01-01T00:00:00.000Z", volume: 0.2, muted: false,
      shuffle: true, repeat: "off", favorite: true, capabilities: [...ALL], group: { leader: "living", members: ["living", "bar"] },
      targets: [{ id: "radio", name: "Internetradio", group: false, transfer: true }],
    },
    radio: {
      id: "radio", name: "", driver: "music_assistant", status: "idle", volume: 0.35, muted: false,
      capabilities: ["power", "volume", "mute", "browse", "search", "favorites", "queue", "group"],
      targets: [{ id: "bar", name: "Soundbar", group: true, transfer: false }],
    },
    bar: {
      id: "bar", name: "", driver: "music_assistant", status: "playing", title: "Morgens am Hafen", artist: DUO, artworkUrl: "/ma/hafen",
      volume: 0.25, muted: false, capabilities: ["power", "volume", "mute", "ungroup"], targets: [],
      group: { leader: "living", members: ["living", "bar"] },
    },
  };
  /** Answers a command itself: an error, or something that takes its time. */
  answer?: (command: Sent) => Promise<{ status?: number; json: unknown } | undefined> | { status?: number; json: unknown } | undefined;

  /** The soundbar on its own with a station, as the Media page is drawn. */
  apart() {
    const { living, bar } = this.states;
    delete living.group;
    living.targets = [{ id: "bar", name: "Soundbar", group: true, transfer: true }, ...living.targets!];
    this.states.bar = {
      ...bar, status: "paused", title: "Radio Küstenwind", artist: undefined, artworkUrl: "/ma/radio", volume: 0.2, favorite: false,
      capabilities: ["power", "transport", "volume", "mute", "browse", "search", "favorites", "queue", "favorite", "transfer"], group: undefined,
      targets: [{ id: "living", name: "Wohnzimmer", group: true, transfer: true }],
    };
  }

  private all(): MusicNode[] {
    return [...harbour, ...SONGS, ...ALBUMS, ...ARTISTS, ...PLAYLISTS, ...RADIOS];
  }
  private list(category: string): MusicNode[] {
    return { tracks: [...SONGS, ...harbour.filter((s) => s !== harbour[1])], albums: ALBUMS, artists: ARTISTS, playlists: PLAYLISTS, radios: RADIOS }[category]!;
  }
  private page(all: MusicNode[], offset = 0, size = 50) {
    return { nodes: all.slice(offset, offset + size), more: all.length > offset + size };
  }
  private reply(command: Sent): unknown {
    const state = this.states[command.player];
    const queued = (id: unknown) => this.queue.findIndex((e) => e.queue_item_id === id);
    switch (command.kind) {
      case "recent":
        return { nodes: this.recent };
      case "library":
        return this.page(this.list(String(command.category)).filter((n) => !command.favorite || n.favorite), Number(command.offset ?? 0));
      case "search": {
        const wanted = command.category ? [String(command.category)] : ["tracks", "albums", "artists", "playlists", "radios"];
        const query = String(command.query).toLowerCase();
        const size = command.category ? 50 : 5;
        const groups = wanted
          .map((category) => ({ category, ...this.page(bestFirst(query, this.list(category).filter((n) => (query === "hafen" && /harbour/i.test(n.title)) || n.title.toLowerCase().includes(query))), 0, size) }))
          .filter((g) => g.nodes.length)
          .sort((a, b) => Number(b.nodes.some((n) => isCalled(n, query))) - Number(a.nodes.some((n) => isCalled(n, query))));
        return { groups, services: this.services, noStations: this.stationless && !command.category && !groups.some((g) => g.category === "radios") };
      }
      case "open": {
        const item = this.all().find((n) => n.id === command.item);
        if (!item) return undefined;
        const by = (list: MusicNode[]) => list.filter((n) => n.artist === item.title);
        if (item.type === "artist") {
          const songs = by([harbour[1], ...SONGS.slice(1)]);
          if (command.part === "tracks") return { tracks: this.page([...songs, ...harbour.slice(2)], Number(command.offset ?? 0)) };
          return { item, tracks: { ...this.page(songs, 0, 5), more: true, popular: true }, albums: this.page(by(ALBUMS)) };
        }
        const tracks = this.page(item.type === "album" ? (item.title === "Am Hafen" ? harbour : SONGS.slice(3, 5)) : [...SONGS, ...harbour.slice(2)], Number(command.offset ?? 0));
        return command.part ? { tracks } : { item, tracks };
      }
      case "upNext":
        return { items: this.queue, remaining: this.remaining };
      case "move": {
        const at = queued(command.item);
        const [moved] = this.queue.splice(at, 1);
        this.queue.splice(at + Number(command.shift), 0, moved);
        break;
      }
      case "remove":
        this.queue.splice(queued(command.item), 1);
        break;
      case "clear":
        this.queue = [];
        this.remaining = 0;
        break;
      case "favorite":
        for (const n of this.all()) if (n.id === command.item) n.favorite = command.on === true;
        break;
      case "favoritePlaying":
        state.favorite = command.on === true;
        return { ok: true, favorite: command.on, song: { title: state.title === "Radio Küstenwind" ? "Seewind" : state.title!, artist: DUO } };
      case "shuffle":
        state.shuffle = command.on === true;
        break;
      case "repeat":
        state.repeat = command.mode as "off";
        break;
      case "setVolume":
        state.volume = Number(command.volume);
        break;
      case "playPause":
        state.status = state.status === "playing" ? "paused" : "playing";
        break;
    }
    return { ok: true };
  }

  async install(page: Page) {
    await page.route("**/api/media-players?*", (route) =>
      route.fulfill({
        json: {
          players: Object.keys(this.states).map((id, position) => ({
            id, nickname: this.names[id], driver: "music_assistant", position, family_id: "f", config: { player_id: id, server_id: "test" },
          })),
        },
      }));
    await page.route("**/api/media-players/states**", (route) => route.fulfill({ json: { players: Object.values(this.states) } }));
    await page.route("**/api/media-players/*/artwork?*", (route) => {
      const src = new URL(route.request().url()).searchParams.get("src") ?? "";
      this.artwork.push(src);
      const drawing = COVERS[src.split("/").pop()!];
      return drawing
        ? route.fulfill({ contentType: "image/svg+xml", body: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${drawing}</svg>` })
        : route.fulfill({ status: 404, body: "" });
    });
    await page.route("**/api/media-players/*/command", async (route) => {
      const player = new URL(route.request().url()).pathname.split("/")[3];
      const command = { ...(route.request().postDataJSON() as { kind: string }), player } as Sent;
      this.sent.push(command);
      const own = await this.answer?.(command);
      if (own) return route.fulfill(own).catch(() => {});
      const json = this.reply(command);
      return route.fulfill(json ? { json } : { status: 409, json: { error: "not_found" } }).catch(() => {});
    });
  }

  /** The commands of these kinds that were sent, without the player. */
  of(...kinds: string[]) {
    return this.sent.filter((c) => kinds.includes(c.kind)).map(({ player: _player, ...command }) => command);
  }
}

/** WebKit may still be on its way to /join from taking the session, which interrupts the first try. */
export const visit = (page: Page, path: string) =>
  page.goto(path, { waitUntil: "domcontentloaded" }).catch(() => page.goto(path, { waitUntil: "domcontentloaded" }));
