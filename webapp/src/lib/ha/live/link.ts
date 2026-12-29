/**
 * One family's live connection to Home Assistant: when to connect, when to try
 * again, and what of the changes the screens are told.
 *
 * - What the screens get is what they would have polled
 *   (lib/ha/used-entities.ts), as they would have got it (toScreenEntity),
 *   and only when that differs from what they have: a house of 2,000 entities
 *   sends a screen the twenty it shows.
 * - An alarm goes out at once, everything else gathered: a lamp or a door
 *   within half a second, readings that move all the time every few seconds.
 * - Tried again after growing waits. A refused token is not: Home Assistant
 *   bans an address that keeps sending one. A new token, or a reading that
 *   worked after all, starts it again.
 */

import { randomUUID } from "node:crypto";
import { isBurglarAlert, isSafetyAlert } from "@/lib/ha/domains";
import { toScreenEntity } from "@/lib/ha/screen-entity";
import { isShown, type UsedEntityBase } from "@/lib/ha/used-entities";
import { connectionKey } from "@/lib/ha/connection-key";
import type { Snapshot } from "@/lib/ha/snapshot";
import type { HaState } from "@/lib/home/ha-client";
import type { HAEntity } from "@/types/home-assistant";
import type { HaLiveDelta, HaLivePosition, HaLiveStatus } from "./messages";
import type { HaSocket, SocketEnd, SocketEvents } from "./socket";

export interface HaLinkIo {
  /** The family's address and token; null when none is set up. Throws when that could not be read. */
  connection: (familyId: string) => Promise<{ base: URL; token: string } | null>;
  /** What the family's screens show, read afresh. */
  used: (familyId: string) => Promise<UsedEntityBase>;
  open: (base: URL, token: string, on: SocketEvents) => HaSocket;
  status: (familyId: string, status: HaLiveStatus) => void;
  delta: (familyId: string, delta: HaLiveDelta) => void;
  reached: (familyId: string) => void;
  lost: (familyId: string) => void;
}

export interface LinkTimes {
  /** The first wait after a lost connection; doubles up to `retryMax`. */
  retryMin: number;
  retryMax: number;
  /** Home Assistant is too old to be listened to: the next look. */
  unsupported: number;
  /** A connection has to last this long before the waits start over. */
  settled: number;
  /** Between two messages about lamps, doors and the like. */
  fast: number;
  /** The same for readings (`sensor.`), many of which never stand still. */
  slow: number;
  /** How long a reader waits for a connection that is just being made. */
  soon: number;
}

export const LINK_TIMES: LinkTimes = {
  retryMin: 1_000,
  retryMax: 60_000,
  unsupported: 30 * 60_000,
  settled: 30_000,
  fast: 500,
  slow: 5_000,
  soon: 1_500,
};

/** Several changes that belong together (a scene) come as one. */
const GATHER_MS = 40;

type State = "idle" | "connecting" | "up" | "waiting" | "rejected" | "closed";

export class HaLink {
  private state: State = "idle";
  private key: string | null = null;
  private socket: HaSocket | null = null;
  /** Bumped with each attempt, so a late answer of an earlier one is ignored. */
  private generation = 0;
  private attempts = 0;
  private upSince = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private readingFailed = false;

  private link = "";
  private seq = 0;
  private base: UsedEntityBase | null = null;
  /** What the screens have, by entity, as it was sent; "" when that is not known. */
  private readonly sent = new Map<string, string>();
  private readonly pending = new Set<string>();
  private list: HaState[] | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private flushDue = Infinity;
  private flushedAt = 0;
  private readonly waiters = new Set<() => void>();

  constructor(
    private readonly familyId: string,
    private readonly io: HaLinkIo,
    private readonly times: LinkTimes = LINK_TIMES,
  ) {
    void this.connect();
  }

  /** The whole house as it is now, for a reader with this address and token; null when it has to ask itself. */
  snapshot(key: string): Snapshot | null {
    if (this.state !== "up" || key !== this.key || !this.socket) return null;
    this.list ??= Array.from(this.socket.states.values());
    // This reading is ahead of the stream. Whoever gets it has to hear of what is
    // still waiting even if that goes back before it is sent. Not forgotten but
    // blanked: one that is gone by then is told as removed.
    for (const id of this.pending) this.sent.set(id, "");
    const position = this.position();
    return { states: this.list, fetchedAt: Date.now(), tokenRejected: false, ...(position ? { live: position } : {}) };
  }

  /** `snapshot`, waiting a moment while the first connection is being made rather than asking twice. */
  async soon(key: string): Promise<Snapshot | null> {
    const connecting = () => this.state === "idle" || (this.state === "connecting" && this.attempts === 0);
    if (connecting()) {
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          this.waiters.delete(done);
          resolve();
        };
        const timer = setTimeout(done, this.times.soon);
        this.waiters.add(done);
      });
    }
    return this.snapshot(key);
  }

  /** What a screen that has just connected is told. */
  status(): HaLiveStatus {
    const position = this.position();
    return position ? { up: true, ...position } : { up: false };
  }

  /** The Home Assistant setting was written: another address or token, or none. */
  settingsChanged(): void {
    if (this.state === "closed") return;
    void this.reconsider();
  }

  /** What the screens show has changed: read it again and send what is new to them. */
  usedChanged(): void {
    if (this.state === "up") void this.readUsed(this.generation);
  }

  /**
   * A reading with this address and token has just worked, or failed. One that
   * works again after an outage, or in spite of a refusal, says that it is
   * worth connecting now. One that merely works says nothing: where a proxy
   * lets no socket through, the waits stay as they are.
   */
  readingWorked(key: string, worked: boolean): void {
    if (key !== this.key) return;
    const back = worked && (this.state === "rejected" || (this.state === "waiting" && this.readingFailed));
    this.readingFailed = !worked;
    if (back) this.retryIn(0);
  }

  close(): void {
    this.drop();
    this.state = "closed";
    this.wake();
  }

  private position(): HaLivePosition | null {
    return this.state === "up" && this.base ? { link: this.link, seq: this.seq } : null;
  }

  private wake(): void {
    for (const waiter of [...this.waiters]) waiter();
  }

  /** Ends whatever runs, says so to the screens when they relied on it. */
  private drop(): void {
    this.generation++;
    const wasUp = this.position() !== null;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.retryTimer = this.flushTimer = null;
    this.flushDue = Infinity;
    this.socket?.close();
    this.socket = null;
    this.base = null;
    this.list = null;
    this.sent.clear();
    this.pending.clear();
    this.state = "waiting";
    if (wasUp) this.io.status(this.familyId, { up: false });
  }

  private retryIn(ms: number): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => void this.connect(), ms);
    this.retryTimer.unref?.();
  }

  private retryLater(): void {
    const wait = Math.min(this.times.retryMax, this.times.retryMin * 2 ** this.attempts);
    this.attempts++;
    // Up to a fifth less, so that several families do not all knock at once.
    this.retryIn(wait * (1 - Math.random() / 5));
  }

  private async reconsider(): Promise<void> {
    const generation = this.generation;
    let next: { base: URL; token: string } | null;
    try {
      next = await this.io.connection(this.familyId);
    } catch {
      return; // Unreadable just now: what runs keeps running, and a wait keeps waiting.
    }
    if (generation !== this.generation || this.state === "closed") return;
    const key = next && connectionKey(next.base.href, next.token);
    if (key === this.key && (this.state === "up" || this.state === "connecting")) return this.usedChanged();
    this.drop();
    this.attempts = 0;
    void this.connect();
  }

  private async connect(): Promise<void> {
    const generation = ++this.generation;
    this.state = "connecting";
    let connection: { base: URL; token: string } | null;
    try {
      connection = await this.io.connection(this.familyId);
    } catch {
      if (generation !== this.generation) return;
      this.state = "waiting";
      this.wake();
      return this.retryLater();
    }
    if (generation !== this.generation) return;
    if (!connection) {
      // Nothing set up. settingsChanged() is how that ends.
      this.key = null;
      this.state = "waiting";
      return this.wake();
    }
    this.key = connectionKey(connection.base.href, connection.token);
    const current = () => generation === this.generation;
    this.socket = this.io.open(connection.base, connection.token, {
      onHeard: () => current() && this.io.reached(this.familyId),
      onReady: () => current() && this.ready(),
      onChange: (ids) => current() && this.changed(ids),
      onEnd: (why) => current() && this.ended(why),
    });
  }

  private ready(): void {
    this.state = "up";
    this.upSince = Date.now();
    this.link = randomUUID().slice(0, 8);
    this.seq = 0;
    if (this.attempts > 0) console.info("[home-assistant] listening again");
    void this.readUsed(this.generation);
    this.wake();
  }

  private ended(why: SocketEnd): void {
    const settled = this.state === "up" && Date.now() - this.upSince >= this.times.settled;
    this.drop();
    this.io.lost(this.familyId);
    if (why === "rejected") {
      this.state = "rejected";
      console.warn("[home-assistant] the saved token was refused; not trying again with it");
    } else if (why === "unsupported") {
      this.retryIn(this.times.unsupported);
    } else {
      if (settled) this.attempts = 0;
      // Once per outage, not once per attempt.
      if (this.attempts === 0) console.warn("[home-assistant] no live connection; reading at intervals meanwhile");
      this.retryLater();
    }
    this.wake();
  }

  /** Reads what the screens show. The first time that is what puts the family on live updates. */
  private async readUsed(generation: number): Promise<void> {
    let base: UsedEntityBase;
    try {
      base = await this.io.used(this.familyId);
    } catch {
      if (generation !== this.generation) return;
      // The screens' own reading fails the same way meanwhile, and says so.
      setTimeout(() => generation === this.generation && void this.readUsed(generation), this.times.slow).unref?.();
      return;
    }
    if (generation !== this.generation || !this.socket) return;
    const first = this.base === null;
    this.base = base;
    if (first) {
      // Where the screens start from: they read it once they hear this.
      this.pending.clear();
      for (const state of this.socket.states.values()) {
        if (isShown(base, state)) this.sent.set(state.entity_id, JSON.stringify(toScreenEntity(state)));
      }
      this.io.status(this.familyId, this.status());
      return;
    }
    for (const id of this.socket.states.keys()) this.pending.add(id);
    this.flush();
  }

  private changed(ids: string[]): void {
    this.list = null;
    const { base, socket } = this;
    if (!base || !socket) return;
    let wait = Infinity;
    for (const id of ids) {
      const state = socket.states.get(id);
      if (state ? !isShown(base, state) : !this.sent.has(id)) continue;
      this.pending.add(id);
      if (state && (isSafetyAlert(state) || isBurglarAlert(state))) wait = 0;
      else wait = Math.min(wait, id.startsWith("sensor.") ? this.times.slow : this.times.fast);
    }
    if (wait === 0) return this.flush();
    if (wait === Infinity) return;
    const now = Date.now();
    const due = Math.max(now + Math.min(GATHER_MS, wait), this.flushedAt + wait);
    if (due >= this.flushDue) return;
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushDue = due;
    this.flushTimer = setTimeout(() => this.flush(), due - now);
    this.flushTimer.unref?.();
  }

  private flush(): void {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    this.flushDue = Infinity;
    const { base, socket } = this;
    if (!base || !socket) return;
    const entities: HAEntity[] = [];
    const removed: string[] = [];
    for (const id of this.pending) {
      const state = socket.states.get(id);
      if (!state) {
        if (this.sent.delete(id)) removed.push(id);
        continue;
      }
      if (!isShown(base, state)) continue;
      const entity = toScreenEntity(state);
      const text = JSON.stringify(entity);
      if (this.sent.get(id) === text) continue;
      this.sent.set(id, text);
      entities.push(entity);
    }
    this.pending.clear();
    if (entities.length === 0 && removed.length === 0) return;
    this.flushedAt = Date.now();
    this.seq++;
    this.io.delta(this.familyId, {
      link: this.link,
      seq: this.seq,
      entities,
      removed,
      at: new Date(this.flushedAt).toISOString(),
    });
  }
}
