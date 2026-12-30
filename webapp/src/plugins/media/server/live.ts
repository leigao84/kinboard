/**
 * The families' live links to Music Assistant, each held while one of its
 * screens is connected (GET /api/realtime) and for a minute after the last one,
 * and only while the family has players of it. The model is Home Assistant's
 * (lib/ha/live/live.ts), but there is one connection per family anyway
 * (socket.ts): this one listens to it and keeps it open.
 *
 * Music Assistant announces one tap in a dozen events, some with a state that
 * is over a moment later. They are gathered, then the players are read once
 * and sent to the screens, if anything these show is different.
 *
 * Kept on `globalThis` like the change feed's hub, for the same reasons.
 */

import { interpolatedPosition } from "@/components/media/progress";
import { getRealtimeHub, type RealtimeHub } from "@/lib/realtime/hub";
import type { MediaPlayerReading } from "../types";
import { readPlayers } from "./service";
import { isOpen, watchers, type Watcher } from "./socket";

export const MUSIC_TIMES = {
  /** How long the link outlives the last screen. */
  linger: 60_000,
  /** The events have to pause this long before the players are read, */
  quiet: 120,
  /** but no longer than this after the first of them. */
  most: 300,
  /** Until the next reading after one that failed although the connection stands. */
  retry: 5_000,
};

/**
 * The rest is about time, which the screens count themselves, or about nothing
 * they show. Of the library's events only those come here that are about a song
 * that plays (songs.ts).
 */
const TELLING =
  /^(player_(added|updated|removed|config_updated)|queue_(added|updated|items_updated)|favorite_updated|media_item_deleted)$/;

/** Everything a screen shows of a player but the time. */
const shown = (p: MediaPlayerReading) => JSON.stringify({ ...p, position: undefined, positionUpdatedAt: undefined });

/** Whether the two say something different to a screen, which goes on counting from the older one. */
function differs(before: MediaPlayerReading[], after: MediaPlayerReading[]): boolean {
  const now = new Date();
  return (
    before.length !== after.length ||
    after.some((p, i) => {
      const was = before[i];
      const from = interpolatedPosition(was, now);
      const to = interpolatedPosition(p, now);
      return shown(was) !== shown(p) || (from === undefined) !== (to === undefined) || Math.abs((from ?? 0) - (to ?? 0)) > 1;
    })
  );
}

class MusicLink implements Watcher {
  held = false;
  /** What the screens were told; null while changes do not arrive by themselves. */
  players: MediaPlayerReading[] | null = null;
  /** A screen has something else than was told: the next reading is told in any case. */
  private astray = false;
  /** Bumped when the connection is gone, so a reading from before says nothing. */
  private generation = 0;
  private reading = false;
  private again = false;
  private closed = false;
  private timer?: ReturnType<typeof setTimeout>;
  private firstEvent = 0;
  private readonly editedQueues = new Set<unknown>();
  /** By player: where its queue stands. */
  private queues = new Map<string, string>();

  constructor(
    private readonly family: string,
    private readonly hub: () => RealtimeHub,
    private readonly times: typeof MUSIC_TIMES,
  ) {
    void this.read();
  }

  up() {
    void this.read();
  }

  lost() {
    this.generation++;
    this.sayDown();
  }

  /** Changes do not arrive for now, and the players cannot be reached. */
  private sayDown() {
    if (!this.players) return;
    const gone = this.players.map(({ id, name, driver, room }): MediaPlayerReading => ({
      id, name, driver, room, status: "unavailable", capabilities: [],
    }));
    this.players = null;
    this.hub().announce(this.family, { kind: "media_live", up: false });
    this.hub().announce(this.family, { kind: "media", push: { players: gone, queues: [] } });
  }

  event(name: string, id: unknown) {
    if (!(this.held || this.reading) || !TELLING.test(name)) return;
    if (name === "queue_items_updated") this.editedQueues.add(id);
    this.gather();
  }

  /** It may have caught a state that is over by now, and that nobody was told of. */
  answered(players: MediaPlayerReading[]) {
    if (!this.players || !differs(this.players, players)) return;
    this.astray = true;
    this.gather();
  }

  private gather() {
    const now = Date.now();
    this.firstEvent ||= now;
    this.readIn(Math.min(this.times.quiet, Math.max(0, this.firstEvent + this.times.most - now)));
  }

  changed() {
    void this.read();
  }

  close() {
    this.closed = true;
    this.held = false;
    clearTimeout(this.timer);
  }

  private readIn(ms: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.read(), ms);
    this.timer.unref?.();
  }

  private async read() {
    this.again = true;
    if (this.reading) return;
    this.reading = true;
    while (this.again && !this.closed) {
      this.again = false;
      clearTimeout(this.timer);
      this.firstEvent = 0;
      await this.readOnce();
    }
    this.reading = false;
  }

  private async readOnce() {
    const { generation } = this;
    const edited = new Set(this.editedQueues);
    this.editedQueues.clear();
    const answer = await readPlayers(this.family, false).catch(() => null);
    if (this.closed || generation !== this.generation) return;
    this.held = answer?.chosen ?? this.held;
    if (answer && !answer.chosen) return this.sayDown();
    if (!answer?.complete) {
      for (const id of edited) this.editedQueues.add(id);
      if (answer && !answer.devices) this.sayDown();
      // Without a connection the next one asks for a reading, and socket.ts decides when to try.
      // An event since then has asked for one already.
      if (!this.firstEvent && (!answer || isOpen(this.family))) this.readIn(this.times.retry);
      return;
    }

    const { players, devices = [] } = answer;
    const before = this.queues;
    this.queues = new Map(
      devices.map(({ row, queue: q }) => [
        row.id,
        JSON.stringify([q?.items, q?.current_index, q?.last_locked_index, q?.ended]),
      ]),
    );
    const queues = devices
      .filter(({ row, p }) => edited.has(p.player_id) || before.get(row.id) !== this.queues.get(row.id))
      .map(({ row }) => row.id);
    const last = this.players;
    if (last && !this.astray && !queues.length && !differs(last, players)) return;
    this.players = players;
    this.astray = false;
    if (!last) this.hub().announce(this.family, { kind: "media_live", up: true });
    this.hub().announce(this.family, { kind: "media", push: { players, queues } });
  }
}

interface Held {
  link: MusicLink;
  screens: number;
  linger?: ReturnType<typeof setTimeout>;
  unwatch: () => void;
}

export class MusicLive {
  private readonly families = new Map<string, Held>();

  constructor(
    private readonly hub: () => RealtimeHub = getRealtimeHub,
    private readonly times: typeof MUSIC_TIMES = MUSIC_TIMES,
  ) {}

  /** A screen has connected. The returned function says it has gone. */
  addScreen(family: string): () => void {
    const held = this.families.get(family) ?? this.start(family);
    held.screens++;
    clearTimeout(held.linger);

    let gone = false;
    return () => {
      if (gone) return;
      gone = true;
      if (--held.screens > 0) return;
      held.linger = setTimeout(() => this.release(family, held), this.times.linger);
      held.linger.unref?.();
    };
  }

  /** The family's players as its screens have them, or null while changes do not arrive by themselves. */
  players(family: string): MediaPlayerReading[] | null {
    return this.families.get(family)?.link.players ?? null;
  }

  private start(family: string): Held {
    const link = new MusicLink(family, this.hub, this.times);
    watchers.set(family, link);
    // The address and the token have no change feed: socket.ts says when they changed.
    const unwatch = this.hub().subscribe(family, (message) => {
      if (
        message.kind === "resync" ||
        (message.kind === "change" && ["media_players", "rooms"].includes(message.change.table))
      )
        link.changed();
    });
    const held: Held = { link, screens: 0, unwatch };
    this.families.set(family, held);
    return held;
  }

  private release(family: string, held: Held) {
    this.families.delete(family);
    held.unwatch();
    held.link.close();
    if (watchers.get(family) === held.link) watchers.delete(family);
  }
}

const g = globalThis as { __tiedenwerkMusicLive?: MusicLive };

/** The process's live links. */
export function getMusicLive(): MusicLive {
  return (g.__tiedenwerkMusicLive ??= new MusicLive());
}
