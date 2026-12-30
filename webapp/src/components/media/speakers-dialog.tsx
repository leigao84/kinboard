"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Volume2 } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Slider } from "@/components/ui/slider";
import { useMediaPlayers } from "@/hooks/use-media-players";
import { useMediaCommand, useMediaPlayerStates } from "@/hooks/use-media-player-state";
import { SETTLE_MS, usePlayerControls } from "@/hooks/use-player-controls";
import type { MediaPlayerState } from "@/plugins/media/types";
import type { MediaPlayer } from "@/types/database";
import { KNOB } from "./progress";

const NONE: MediaPlayerState = { status: "unavailable", capabilities: [] };

/** A speaker's own volume, whoever it plays with. */
function Volume({ player, state: reported, onFailed }: { player: MediaPlayer; state: MediaPlayerState; onFailed: () => void }) {
  const t = useTranslations("media");
  const format = useFormatter();
  const { shown, send } = usePlayerControls(player, reported);
  const [moving, setMoving] = useState<number | null>(null);
  const volume = moving ?? (shown.muted ? 0 : Math.round((shown.volume ?? 0) * 100));
  return (
    <div className="flex w-[11.875rem] shrink-0 items-center gap-3 text-muted-foreground max-sm:w-[7.5rem] max-sm:gap-2">
      <Volume2 className="size-[1.125rem] shrink-0" aria-hidden="true" />
      <Slider
        aria-label={t("volumeOf", { name: player.nickname })}
        aria-valuetext={format.number(volume / 100, { style: "percent" })}
        value={[volume]}
        min={0}
        max={100}
        step={5}
        className={`min-h-11 flex-1 cursor-pointer ${KNOB}`}
        onValueChange={([value]) => setMoving(value)}
        onValueCommit={([value]) => {
          setMoving(null);
          void send({ kind: "setVolume", volume: value / 100 }).then((done) => done || onFailed());
        }}
      />
    </div>
  );
}

interface Row {
  player: MediaPlayer;
  state: MediaPlayerState;
  /** Plays along. */
  on: boolean;
  /** The tick can be changed. */
  open: boolean;
  status: string;
  move: boolean;
}

/** Who plays with whom, seen from the speaker that has the queue. */
function useRows(player: MediaPlayer) {
  const t = useTranslations("media");
  const { data: all = [] } = useMediaPlayers();
  const players = useMemo(() => all.filter((p) => p.driver === "music_assistant"), [all]);
  const states = useMediaPlayerStates(players, player.id);
  const own = states[player.id] ?? NONE;
  const lead = players.find((p) => p.id === own.group?.leader) ?? players.find((p) => p.id === player.id) ?? player;
  const leader = states[lead.id] ?? NONE;
  const members = new Set([lead.id, ...(own.group?.members ?? [])]);
  // Those that played along on opening stand first, and stay there: a row must not move under the finger that ticks it.
  const [first] = useState(members);
  const together = members.size > 1;
  const playing = (state: MediaPlayerState) =>
    state.status === "playing" ? t("speakerPlaying") : state.status === "paused" ? t("speakerPaused") : t("nothingPlaying");
  const others = players.filter((p) => p.id !== lead.id);
  const rows = [lead, ...others.filter((p) => first.has(p.id)), ...others.filter((p) => !first.has(p.id))].map((p): Row => {
    const state = states[p.id] ?? NONE;
    const target = leader.targets?.find((one) => one.id === p.id);
    const base = { player: p, state, on: members.has(p.id), move: target?.transfer === true };
    if (state.status === "unavailable") return { ...base, open: false, move: false, status: t("unavailable") };
    if (p.id === lead.id) return { ...base, open: false, status: playing(state) };
    if (base.on) return { ...base, open: state.capabilities.includes("ungroup"), status: t("speakerAlong") };
    if (target?.group) return { ...base, open: true, status: playing(state) };
    return { ...base, open: false, status: state.group ? t("otherGroup") : together ? t("notTogether") : t("notAlong") };
  });
  return { lead, own, rows };
}

function SpeakerRow({
  row: { player, state, on, open, status, move },
  failed,
  onTick,
  onMove,
  onFailed,
}: {
  row: Row;
  failed: boolean;
  onTick: (on: boolean) => void;
  onMove: () => void;
  onFailed: () => void;
}) {
  const t = useTranslations("media");
  const id = useId();
  return (
    <li className="flex min-h-[4.75rem] items-center gap-3.5">
      <Checkbox
        id={id}
        checked={on}
        // The one that has the queue plays in any case; it is not greyed out for it.
        aria-disabled={!open || undefined}
        aria-describedby={id + "-status"}
        className={cn("size-[1.875rem] rounded-[0.5625rem] border-border [&_svg]:size-[1.125rem]", on && "border-primary bg-primary", !open && !on && "opacity-60")}
        onCheckedChange={(value) => open && onTick(value)}
      />
      <span className="relative flex min-w-0 flex-1 flex-col justify-center self-stretch py-2">
        {/* A tap anywhere from the box to the end of the text counts: the box alone is small for a finger. */}
        <label htmlFor={id} className={cn("after:absolute after:inset-y-0 after:-left-11 after:right-0", open && "cursor-pointer")}>
          <span className="line-clamp-2 font-semibold leading-snug [overflow-wrap:anywhere]">{player.nickname}</span>
        </label>
        <span id={id + "-status"} role="status" className={cn("block text-sm leading-snug", failed ? "text-destructive" : "text-muted-foreground")}>
          {failed ? t("commandFailed") : status}
        </span>
      </span>
      {on && state.capabilities.includes("volume") ? (
        <Volume player={player} state={state} onFailed={onFailed} />
      ) : move && !on ? (
        <Button variant="outline" className="h-auto min-h-[2.875rem] shrink-0 rounded-xl px-3 font-semibold max-sm:max-w-[50%] max-sm:whitespace-normal" aria-label={t("moveTo", { name: player.nickname })} onClick={onMove}>
          {t("moveHere")}
        </Button>
      ) : null}
    </li>
  );
}

function Speakers({ player, onClose }: { player: MediaPlayer; onClose: () => void }) {
  const t = useTranslations("media");
  const { run } = useMediaCommand();
  const { lead, own, rows } = useRows(player);
  /** Ticks on their way: they show at once, until the speakers say so themselves. */
  const [wanted, setWanted] = useState<Record<string, { on: boolean; tick: number }>>({});
  const [failed, setFailed] = useState<string | null>(null);
  const ticks = useRef(0);
  const underWay = useRef(new Set<string>());
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const all = timers.current;
    return () => all.forEach(clearTimeout);
  }, []);

  const tick = async ({ player: other }: Row, on: boolean) => {
    if (underWay.current.has(other.id)) return;
    underWay.current.add(other.id);
    const mine = ++ticks.current;
    const forget = () =>
      setWanted((was) => {
        const { [other.id]: entry, ...rest } = was;
        return entry?.tick === mine ? rest : was;
      });
    setFailed(null);
    setWanted((was) => ({ ...was, [other.id]: { on, tick: mine } }));
    try {
      await (on ? run(lead, { kind: "group", target: other.id }) : run(other, { kind: "ungroup" }));
      const timer = setTimeout(forget, SETTLE_MS);
      timers.current.add(timer);
    } catch {
      forget();
      setFailed(other.id);
    } finally {
      underWay.current.delete(other.id);
    }
  };
  const move = async ({ player: other }: Row) => {
    setFailed(null);
    try {
      await run(lead, { kind: "transfer", target: other.id });
      toast.success(t("movedTo", { name: other.nickname }), { id: "music" });
      onClose();
    } catch {
      setFailed(other.id);
    }
  };
  /** Who leads it was not added here, so there is no tick to take off: it goes by itself. */
  const stuck = own.partialGroup && !own.group?.leader && own.capabilities.includes("ungroup");
  const leave = async () => {
    setFailed(null);
    await run(player, { kind: "ungroup" }).catch(() => setFailed(player.id));
  };

  return (
    <>
      <ul className="mt-1">
        {rows.map((row) => {
          const on = wanted[row.player.id]?.on ?? row.on;
          return (
            <SpeakerRow
              key={row.player.id}
              row={on === row.on ? row : { ...row, on, status: on ? t("speakerAlong") : row.status }}
              failed={failed === row.player.id}
              onTick={(value) => void tick(row, value)}
              onMove={() => void move(row)}
              onFailed={() => setFailed(row.player.id)}
            />
          );
        })}
      </ul>
      {own.partialGroup && <p className="pt-2 text-sm text-muted-foreground">{t("partialGroup")}</p>}
      {stuck && (
        <Button variant="outline" className="mt-3 h-auto min-h-[2.875rem] rounded-xl px-4 font-semibold" onClick={() => void leave()}>
          {t("leaveGroup")}
        </Button>
      )}
    </>
  );
}

/** Where the music plays: speakers that play along, each with its volume, and the move to another one. */
export function SpeakersDialog({ player, open, onOpenChange }: { player: MediaPlayer; open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("media");
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="center" className="px-6 pb-[max(1rem,env(safe-area-inset-bottom,0px))] pt-4 max-sm:px-5 sm:max-w-[45rem]">
        <SheetHeader className="space-y-2.5 pr-0 text-left">
          <SheetTitle className="pr-12 font-display text-[1.3125rem] leading-tight">{t("whereTitle")}</SheetTitle>
          <SheetDescription>{t("whereHint")}</SheetDescription>
        </SheetHeader>
        <Speakers player={player} onClose={() => onOpenChange(false)} />
      </SheetContent>
    </Sheet>
  );
}
