/**
 * The server's live connections to Home Assistant, one per family, open only
 * while one of its screens is connected (GET /api/realtime takes a hold per
 * stream) and for a minute after the last one, so that a reload does not
 * start over.
 *
 * Without a screen nothing listens: the hints that look at Home Assistant
 * (lib/attention) run every few minutes and read it once when they do, and
 * a doorbell is Home Assistant's own call to `show_camera`.
 *
 * Every reader on the server goes on asking `getSnapshot`
 * (lib/ha/snapshot.ts), which answers out of the live states while there are
 * any and asks Home Assistant itself when there are none.
 *
 * Kept on `globalThis` like the change feed's hub, for the same reasons.
 */

import { getMergedSettingOrThrow } from "@/lib/integration-secrets";
import { HomeUnavailable } from "@/lib/home/errors";
import { haConnection } from "@/lib/home/ha-client";
import { haContactLost, noteHaContact } from "@/lib/ha/contact";
import { invalidateUsedEntities, usedEntityBase } from "@/lib/ha/used-entities";
import { getRealtimeHub, type RealtimeHub } from "@/lib/realtime/hub";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import type { Snapshot } from "@/lib/ha/snapshot";
import type { HomeAssistantSettings } from "@/types/home-assistant";
import { HaLink, LINK_TIMES, type HaLinkIo, type LinkTimes } from "./link";
import type { HaLiveStatus } from "./messages";
import { openHaSocket } from "./socket";

/** How long a connection outlives the last screen. */
export const LINGER_MS = 60_000;

/** The tables that decide which entities the screens show (lib/ha/used-entities.ts). */
const USED_TABLES = new Set(["catalogue_items", "vehicles", "media_players"]);
const USED_SETTINGS = new Set<unknown>([SETTINGS_KEYS.haSafetyAlerts, SETTINGS_KEYS.haBurglarAlerts]);

/** The family's address and token, or null when Home Assistant is not set up; throws when that is not known. */
async function storedConnection(familyId: string): Promise<{ base: URL; token: string } | null> {
  const settings = await getMergedSettingOrThrow<HomeAssistantSettings>(familyId, SETTINGS_KEYS.homeAssistant);
  try {
    return await haConnection(familyId, { loadSettings: async () => settings });
  } catch (err) {
    if (err instanceof HomeUnavailable) return null;
    throw err;
  }
}

/** The real wiring; a spec replaces what it needs to. */
export function linkIo(hub: () => RealtimeHub = getRealtimeHub): HaLinkIo {
  return {
    connection: storedConnection,
    used: (familyId) => {
      invalidateUsedEntities(familyId);
      return usedEntityBase(familyId);
    },
    open: openHaSocket,
    status: (familyId, status) => hub().announce(familyId, { kind: "ha_live", status }),
    delta: (familyId, delta) => hub().announce(familyId, { kind: "ha", delta }),
    reached: (familyId) => noteHaContact(familyId),
    lost: (familyId) => haContactLost(familyId),
  };
}

interface Held {
  link: HaLink;
  screens: number;
  linger: ReturnType<typeof setTimeout> | null;
  unwatch: () => void;
}

export class HaLive {
  private readonly families = new Map<string, Held>();

  constructor(
    private readonly io: HaLinkIo = linkIo(),
    private readonly hub: () => RealtimeHub = getRealtimeHub,
    private readonly lingerMs: number = LINGER_MS,
    private readonly times: LinkTimes = LINK_TIMES,
  ) {}

  /** A screen has connected. The returned function says it has gone. */
  addScreen(familyId: string): () => void {
    let held = this.families.get(familyId);
    if (!held) {
      held = { link: new HaLink(familyId, this.io, this.times), screens: 0, linger: null, unwatch: this.watch(familyId) };
      this.families.set(familyId, held);
    }
    const mine = held;
    mine.screens++;
    if (mine.linger) clearTimeout(mine.linger);
    mine.linger = null;

    let gone = false;
    return () => {
      if (gone) return;
      gone = true;
      if (--mine.screens > 0) return;
      mine.linger = setTimeout(() => this.release(familyId, mine), this.lingerMs);
      mine.linger.unref?.();
    };
  }

  status(familyId: string): HaLiveStatus {
    return this.families.get(familyId)?.link.status() ?? { up: false };
  }

  snapshot(familyId: string, key: string): Promise<Snapshot | null> {
    return this.families.get(familyId)?.link.soon(key) ?? Promise.resolve(null);
  }

  settingsChanged(familyId: string): void {
    this.families.get(familyId)?.link.settingsChanged();
  }

  readingWorked(familyId: string, key: string, worked: boolean): void {
    this.families.get(familyId)?.link.readingWorked(key, worked);
  }

  /** How many families are listened to. */
  size(): number {
    return this.families.size;
  }

  /** The server is stopping: say goodbye to every Home Assistant. */
  closeAll(): void {
    for (const [familyId, held] of [...this.families]) this.release(familyId, held);
  }

  private release(familyId: string, held: Held): void {
    if (this.families.get(familyId) !== held) return;
    this.families.delete(familyId);
    if (held.linger) clearTimeout(held.linger);
    held.unwatch();
    held.link.close();
  }

  /** Follows the family's own changes: another token, another device in the catalogue. */
  private watch(familyId: string): () => void {
    return this.hub().subscribe(familyId, (message) => {
      const link = this.families.get(familyId)?.link;
      if (!link) return;
      // Whatever was changed while the database was not heard.
      if (message.kind === "resync") return link.settingsChanged();
      if (message.kind !== "change") return;
      const { table, new: row } = message.change;
      if (USED_TABLES.has(table)) return link.usedChanged();
      if (table !== "settings") return;
      const key = row?.key ?? null;
      if (key === null || key === SETTINGS_KEYS.homeAssistant) link.settingsChanged();
      else if (USED_SETTINGS.has(key)) link.usedChanged();
    });
  }
}

const g = globalThis as { __tiedenwerkHaLive?: HaLive };

/**
 * On a stop the sockets are closed rather than cut. Next's own handler ends
 * the process; where nothing else listens for the signal, it is passed on, as
 * a listener alone would otherwise keep the process alive.
 */
function closeOnStop(live: HaLive): void {
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, () => {
      live.closeAll();
      if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
    });
  }
}

/** The process's live connections. */
export function getHaLive(): HaLive {
  if (!g.__tiedenwerkHaLive) {
    g.__tiedenwerkHaLive = new HaLive();
    closeOnStop(g.__tiedenwerkHaLive);
  }
  return g.__tiedenwerkHaLive;
}
