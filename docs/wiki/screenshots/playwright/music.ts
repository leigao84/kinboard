import type { Page } from "@playwright/test";
import type { MediaPlayerReading, MusicCategory, MusicNode, MusicPage, QueueEntry } from "../../../../webapp/src/plugins/media/types";

/**
 * Music Assistant for the pictures: four speakers and a small library, answered
 * in the browser. Every name is invented and every cover drawn here; no music
 * service is named. In English or German, like the picture's screen.
 */
export type Lang = "en" | "de";

const COVERS = {
  harbour: `<rect width="100" height="100" fill="#d9a441"/><circle cx="66" cy="38" r="20" fill="#f4e7c8"/><path d="M0 62h100v38H0z" fill="#1d4f63"/><path d="M0 72q12-6 25 0t25 0 25 0 25 0v28H0z" fill="#163c4d"/>`,
  night: `<rect width="100" height="100" fill="#1b2a41"/><circle cx="28" cy="28" r="11" fill="#f1ead2"/><path d="M0 66h100v34H0z" fill="#0f1a2b"/><path d="M58 66V44h8v22M72 66V36h6v30" stroke="#e9b45c" stroke-width="3" fill="none"/><path d="M52 74h32M58 82h20" stroke="#e9b45c" stroke-width="3" stroke-linecap="round"/>`,
  wood: `<rect width="100" height="100" fill="#dfe6d3"/><path d="M8 88 28 24l20 64zM38 88l24-74 26 74z" fill="#3c6b4a"/><path d="M0 84h100v16H0z" fill="#274a35"/>`,
  drive: `<rect width="100" height="100" fill="#2a1f3d"/><path d="M0 70 100 40v14L0 84z" fill="#e4577a"/><path d="M0 48 100 18v10L0 58z" fill="#f2a65a"/>`,
  piano: `<rect width="100" height="100" fill="#f3efe6"/><path d="M12 20h12v60H12zM32 20h12v60H32zM52 20h12v60H52zM72 20h12v60H72z" fill="#25282b"/><circle cx="58" cy="50" r="11" fill="#c8553d"/>`,
  moon: `<rect width="100" height="100" fill="#22384f"/><circle cx="50" cy="50" r="28" fill="#f1ead2"/><circle cx="62" cy="43" r="25" fill="#22384f"/>`,
  hills: `<rect width="100" height="100" fill="#e9b7a0"/><path d="M0 90 34 34l22 34 14-20 30 42v10H0z" fill="#7a3f4f"/>`,
  blocks: `<rect width="100" height="100" fill="#f7d154"/><circle cx="32" cy="36" r="18" fill="#e2604b"/><rect x="52" y="48" width="34" height="34" rx="5" fill="#3d7ea6"/>`,
  dunes: `<rect width="100" height="100" fill="#f0c987"/><path d="M0 60q30-22 60-4t40 0v44H0z" fill="#c67b4e"/><path d="M0 78q36-18 60 0t40-4v26H0z" fill="#96513a"/>`,
  waves: `<rect width="100" height="100" fill="#2f6f73"/><circle cx="50" cy="50" r="9" fill="#f2ede1"/><path d="M29 71a30 30 0 0 1 0-42M71 29a30 30 0 0 1 0 42" stroke="#f2ede1" stroke-width="7" fill="none" stroke-linecap="round"/>`,
  person: `<rect width="100" height="100" fill="#b9c7bd"/><circle cx="50" cy="40" r="17" fill="#4c5f58"/><path d="M16 100q4-36 34-36t34 36z" fill="#4c5f58"/>`,
};
type Cover = keyof typeof COVERS;

export function musicFor(lang: Lang) {
  const w = (en: string, de: string) => (lang === "de" ? de : en);
  const node = (type: MusicNode["type"], title: string, cover: Cover, more: Partial<MusicNode> = {}): MusicNode => ({
    id: `${type}:${title}`, type, title, artworkUrl: "/cover/" + cover, favorite: false, playable: true,
    openable: type !== "track" && type !== "radio", ...more,
  });

  const duo = w("Piano Duo Northbank", "Klavierduo Nordufer");
  const lotte = "Lotte Fährmann";
  const kitchen = w("The Kitchen Orchestra", "Das Küchenorchester");
  const pines = w("Nine Pines", "Neun Kiefern");
  const harbour = w("At the Harbour", "Am Hafen");
  const morning = w("Morning at the Harbour", "Morgens am Hafen");
  const family = w("Family", "Familie");

  const album = (title: string, cover: Cover, artist: string, year: number, more: Partial<MusicNode> = {}) =>
    node("album", title, cover, { artist, year, artistId: "artist:" + artist, ...more });
  const albums = [
    album(w("Harbour by Night", "Hafen bei Nacht"), "night", lotte, 2021),
    album(harbour, "harbour", duo, 2024, { favorite: true }),
    album(w("Under Trees", "Unter Bäumen"), "wood", pines, 2022),
    album(w("Black and White", "Schwarz und Weiß"), "piano", duo, 2020),
    album(w("Winter Pieces", "Winterstücke"), "moon", duo, 2019),
  ];
  const song = (title: string, cover: Cover, artist: string, of: string, duration: number, more: Partial<MusicNode> = {}) =>
    node("track", title, cover, { artist, album: of, albumId: "album:" + of, artistId: "artist:" + artist, duration, ...more });
  const onAlbum = ([
    [w("Casting Off", "Leinen los"), 178], [morning, 240], [w("Gulls above the Roof", "Möwen über dem Dach"), 201],
    [w("Low Tide", "Ebbe"), 312], [w("The Last Cutter", "Der letzte Kutter"), 227], [w("Foghorn", "Nebelhorn"), 159],
    [w("Pier Seven", "Pier Sieben"), 258], [w("Lights Across the Water", "Lichter von drüben"), 235],
    [w("High Tide", "Flut"), 284], [w("The Way Home", "Heimweg"), 188],
  ] as [string, number][]).map(([title, duration], i) =>
    song(title, "harbour", duo, harbour, duration, { track: i + 1, favorite: i === 1 || i === 6 }));
  // As the search answers: what begins with the word before what holds it.
  const songs = [
    song(w("Harbour Song", "Hafenlied"), "hills", kitchen, w("Pots and Pans", "Töpfe und Pfannen"), 194),
    song(w("Harbour Lights at Four", "Hafenlichter um vier"), "night", lotte, w("Harbour by Night", "Hafen bei Nacht"), 221, { favorite: true }),
    onAlbum[1],
    song(w("Rain on the Leaves", "Regen auf den Blättern"), "wood", pines, w("Under Trees", "Unter Bäumen"), 205),
    song(w("The Long Road South", "Die lange Straße nach Süden"), "dunes", lotte, w("Harbour by Night", "Hafen bei Nacht"), 246),
    song(w("Four Hands", "Vierhändig"), "piano", duo, w("Black and White", "Schwarz und Weiß"), 187),
    song(w("First Snow", "Erster Schnee"), "moon", duo, w("Winter Pieces", "Winterstücke"), 233),
    song(w("Concerto for Two Saucepans", "Konzert für zwei Töpfe"), "blocks", kitchen, w("Pots and Pans", "Töpfe und Pfannen"), 164),
  ];
  const playlists = [
    node("playlist", w("Falling Asleep", "Einschlafen"), "moon", { owner: family, favorite: true }),
    node("playlist", w("Dancing Pots", "Tanzende Töpfe"), "blocks", { owner: family, favorite: true }),
    node("playlist", w("Drive South", "Autofahrt Süden"), "dunes", { owner: family }),
    node("playlist", w("Quiet Work", "Ruhig arbeiten"), "piano", { owner: family }),
    node("playlist", w("Sunday Breakfast", "Sonntagsfrühstück"), "hills", { owner: family }),
    node("playlist", w("A Walk in the Woods", "Waldspaziergang"), "wood", { owner: family }),
    node("playlist", w("Evening Lights", "Lichter am Abend"), "drive", { owner: family }),
    node("playlist", w("Harbour Bar", "Hafenbar"), "harbour", { owner: family }),
  ];
  const radios = [
    node("radio", w("Harbour Radio", "Hafenradio"), "waves"),
    node("radio", w("Coastal Breeze Radio", "Radio Küstenwind"), "waves", { favorite: true }),
  ];
  const artists = [duo, lotte, kitchen, pines].map((name) => node("artist", name, "person"));
  const library: Record<MusicCategory, MusicNode[]> = { tracks: songs, albums, artists, playlists, radios };

  const entry = (of: MusicNode, i: number): QueueEntry => ({
    queue_item_id: "q" + i, name: of.title, artist: of.artist, artworkUrl: of.artworkUrl, current: i === 0, locked: i === 0,
    node: { ...of, favorite: undefined },
  });
  const queue = [onAlbum[1], songs[3], songs[0], songs[4], songs[5], songs[6], songs[7], onAlbum[7]].map(entry);

  const names: Record<string, string> = {
    living: w("Living room", "Wohnzimmer"), kitchen: w("Kitchen", "Küche"), kids: w("Children's room", "Kinderzimmer"), bath: w("Bathroom", "Bad"),
  };
  const together = { leader: "living", members: ["living", "kitchen"] };
  const others = (...ids: string[]) => ids.map((id) => ({ id, name: names[id], group: true, transfer: true }));
  const plain = ["power", "volume", "mute", "browse", "search", "favorites", "queue", "group"] as const;
  const player = (id: string, more: Partial<MediaPlayerReading>): MediaPlayerReading =>
    ({ id, name: names[id], driver: "music_assistant", status: "idle", muted: false, capabilities: [...plain], targets: [], ...more });
  const playing = { status: "playing", title: morning, artist: duo, album: harbour, artworkUrl: "/cover/harbour" } as const;
  const states = [
    player("living", {
      ...playing, position: 65, duration: 240, positionUpdatedAt: "2999-01-01T00:00:00.000Z", volume: 0.3, favorite: true,
      shuffle: false, repeat: "off", group: together, targets: others("kids", "bath"),
      capabilities: [...plain, "transport", "next", "previous", "seek", "shuffle", "repeat", "favorite", "transfer"],
    }),
    player("kitchen", { ...playing, volume: 0.2, group: together, capabilities: ["power", "volume", "mute", "ungroup"] }),
    player("kids", {
      status: "paused", title: w("Coastal Breeze Radio", "Radio Küstenwind"), artworkUrl: "/cover/waves", volume: 0.15,
      capabilities: [...plain, "transport", "transfer"], targets: others("living", "bath"),
    }),
    player("bath", { volume: 0.25, targets: others("living", "kids") }),
  ];

  const page = (nodes: MusicNode[]): MusicPage => ({ nodes, more: false });
  function answer(command: Record<string, unknown>): unknown {
    switch (command.kind) {
      case "recent":
        return { nodes: [albums[1], playlists[1], radios[1], albums[2], playlists[0], playlists[2]].map((n) => ({ ...n, favorite: undefined })) };
      case "library":
        return page(library[command.category as MusicCategory].filter((n) => !command.favorite || n.favorite));
      case "search": {
        const wanted = String(command.query).toLowerCase();
        const groups = (Object.keys(library) as MusicCategory[])
          .map((category) => ({ category, ...page(library[category].filter((n) => n.title.toLowerCase().includes(wanted))) }))
          .filter((g) => g.nodes.length);
        return { groups, services: [] };
      }
      case "open":
        return { item: albums.find((a) => a.id === command.item), tracks: page(onAlbum) };
      case "upNext":
        return { items: queue, remaining: 0 };
      default:
        return { ok: true };
    }
  }

  return {
    names,
    word: w("harbour", "hafen"),
    album: harbour,
    async install(p: Page) {
      await p.route("**/api/media-players?*", (r) =>
        r.fulfill({
          json: {
            players: states.map(({ id }, position) => ({
              id, nickname: names[id], driver: "music_assistant", position, family_id: "f", config: { player_id: id, server_id: "demo" },
            })),
          },
        }));
      await p.route("**/api/media-players/states**", (r) => r.fulfill({ json: { players: states } }));
      await p.route("**/api/media-players/*/artwork?*", (r) => {
        const cover = COVERS[new URL(r.request().url()).searchParams.get("src")?.split("/").pop() as Cover];
        return r.fulfill({ contentType: "image/svg+xml", body: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${cover}</svg>` });
      });
      await p.route("**/api/media-players/*/command", (r) => r.fulfill({ json: answer(r.request().postDataJSON()) }));
    },
  };
}
