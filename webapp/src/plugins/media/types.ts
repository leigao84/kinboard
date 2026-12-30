/**
 * What a media player can do, right now.
 *
 * Declared per read rather than per driver, because it is genuinely dynamic:
 * a radio can seek inside a podcast and not in live DAB, and reports
 * differently minute to minute. The UI draws a control only when the current
 * state lists it, which is what lets protocols that disagree about what a
 * "source" is share one interface without anybody faking a response.
 * RFC-003 §2.4.
 */
export type Capability =
  | "power"
  | "transport"
  | "next"
  | "previous"
  | "seek"
  | "volume"
  | "mute"
  | "sources"
  | "browse"
  | "search" | "favorites" | "queue" | "group" | "transfer" | "ungroup" | "stop"
  | "shuffle"
  | "repeat"
  /** The song that plays can be told, so it can be a favourite. `favorites` is the library's list. */
  | "favorite"
  | "playUrl";

export type RepeatMode = "off" | "all" | "one";

export type MediaStatus = "playing" | "paused" | "idle" | "off" | "unavailable";

export interface MediaPlayerState {
  status: MediaStatus;
  title?: string;
  artist?: string;
  album?: string;
  /** Driver-relative; the client renders it through the artwork proxy. */
  artworkUrl?: string;
  /** Seconds into the track at `positionUpdatedAt`. */
  position?: number;
  duration?: number;
  /** ISO timestamp. The progress bar interpolates from here — RFC-003 §2.2. */
  positionUpdatedAt?: string;
  /** 0..1 */
  volume?: number;
  muted?: boolean;
  source?: string;
  sourceList?: string[];
  capabilities: Capability[];
  /** This screen has not been told yet: "unavailable" then says nothing about the player. */
  unread?: boolean;
  /** The name of the room it stands in. */
  room?: string;
  /** Grouped with a player the family did not add, so the group cannot be changed from here. */
  partialGroup?: boolean;
  targets?: { id: string; name: string; group: boolean; transfer: boolean }[];
  shuffle?: boolean;
  repeat?: RepeatMode;
  /** Whether the song that plays is a favourite; there is one exactly with the capability `favorite`. */
  favorite?: boolean;
  /**
   * The chosen speakers that play together, itself among them; absent when it
   * plays alone. `leader` has the queue, and is missing when it was not chosen.
   */
  group?: { leader?: string; members: string[] };
}

/** One Music Assistant player as GET /api/media-players/states answers it. */
export type MediaPlayerReading = MediaPlayerState & { id: string; name: string; driver: string };

/** The family's players after a change, sent over GET /api/realtime. */
export interface MediaLivePush {
  players: MediaPlayerReading[];
  /** The players whose queue has changed. */
  queues: string[];
}

/**
 * One level of a player's library, flattened into a shape every driver can
 * produce. RFC-003 §7: "Browse is one uniform tree ... with each driver
 * mapping its own concept in."
 *
 * `expandable` is here beyond the RFC's five fields because Home Assistant
 * reports `can_play` and `can_expand` independently and an album is usually
 * both: collapsing them into `type` would lose the difference between "play
 * this" and "open this", which is the one decision the UI has to make per row.
 */
export interface BrowseNode {
  /** Driver-relative handle for this node — HA's `media_content_id`. */
  id: string;
  title: string;
  /** HA's `media_content_type`; opaque to the UI beyond grouping. */
  type: string;
  /** Driver-relative; the client renders it through the artwork proxy. */
  artworkUrl?: string;
  playable: boolean;
  expandable: boolean;
}

/** Something in Music Assistant's library or services, as the screens are given it. */
export interface MusicNode {
  /** The server's signed handle: what every operation on this item takes. */
  id: string;
  type: "track" | "album" | "artist" | "playlist" | "radio";
  title: string;
  /** Its artists, by name. */
  artist?: string;
  album?: string;
  year?: number;
  /** Seconds. */
  duration?: number;
  /** Its place on the album. */
  track?: number;
  disc?: number;
  /** Whose playlist it is. */
  owner?: string;
  /** For artworkSrc(); largeArtwork() gives the size for the top of a page. */
  artworkUrl?: string;
  /** Absent where Music Assistant does not say: what was played lately, and the queue. */
  favorite?: boolean;
  playable: boolean;
  /** An album, a playlist or an artist. */
  openable: boolean;
  /** To open what it belongs to. */
  albumId?: string;
  artistId?: string;
}
export interface MusicPage {
  nodes: MusicNode[];
  /** Another page follows, at the offset asked for plus the page's size. */
  more: boolean;
}
export type MusicCategory = "tracks" | "albums" | "artists" | "playlists" | "radios";
export interface QueueEntry {
  queue_item_id: string;
  name: string;
  artist?: string;
  duration?: number;
  artworkUrl?: string;
  current: boolean;
  /** Plays or is lined up already, so it can be neither moved nor removed. */
  locked: boolean;
  /** For its menu; absent for what is no song or station of the library. */
  node?: MusicNode;
}
/** What the command route answers to the screens' own operations, by their kind. */
export interface MusicAnswers {
  recent: { nodes: MusicNode[] };
  library: MusicPage;
  /**
   * `services`: the music services that were searched beside the library; empty when that is not known.
   * `noStations`: no station was found, and no source is there that could find one; false when that cannot be told.
   */
  search: { groups: (MusicPage & { category: MusicCategory })[]; services: string[]; noStations: boolean };
  /**
   * Without `part`, the item itself and the first page of what it holds. For an
   * artist, `tracks` are up to five songs, the best known if `popular`, and
   * `part: "tracks"` lists them all.
   */
  open: { item?: MusicNode; tracks?: MusicPage & { popular?: boolean }; albums?: MusicPage };
  upNext: { items: QueueEntry[]; remaining: number };
  start: { ok: true };
  favorite: { ok: true };
  /** `song`: the one that was saved or removed. On a station it was looked up by its announced name. */
  favoritePlaying: { ok: true; favorite: boolean; song?: { title: string; artist?: string } };
  shuffle: { ok: true };
  repeat: { ok: true };
}
/**
 * Why the command route did not do it. `not_allowed`: the access key may not do
 * this, for favourites the right to change the library is missing. `song_unknown`:
 * the song that plays could not be found. `not_found`: Music Assistant has nothing
 * to play or show there any more.
 */
export type MediaFailure = "not_allowed" | "song_unknown" | "not_found" | "unavailable";

/** The commands a driver may be asked to perform. */
export type MediaCommand =
  | { kind: "power"; on: boolean }
  | { kind: "stop" | "ungroup" }
  | { kind: "group" | "transfer"; target: string }
  | { kind: "playPause" }
  | { kind: "next" }
  | { kind: "previous" }
  | { kind: "seek"; position: number }
  | { kind: "setVolume"; volume: number }
  | { kind: "setMuted"; muted: boolean }
  | { kind: "selectSource"; source: string }
  | { kind: "shuffle"; on: boolean }
  | { kind: "repeat"; mode: RepeatMode }
  | { kind: "playMedia"; contentId: string; contentType: string };
