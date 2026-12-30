"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, SkipForward } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useMediaQuery } from "@/hooks/use-fit-to-width";
import { useMusicFavorite, useMusicQueue, useStartMusic } from "@/hooks/use-music-library";
import type { MediaCommand, MediaPlayerState } from "@/plugins/media/types";
import type { MediaPlayer } from "@/types/database";
import { MusicPickerContext, type MusicPickerApi, type MusicView } from "./music-context";
import { Cover } from "./music-cover";
import { MusicPage } from "./music-page";
import { MusicQueue } from "./music-queue";
import { MusicStart } from "./music-start";
import { PlayingHeart } from "./playing-heart";
import { useMusicFailure } from "./use-music-failure";

interface PickerProps {
  player: MediaPlayer;
  familyId: string;
  state: MediaPlayerState;
  /** Resolves to false when it did not work. */
  send: (command: MediaCommand) => Promise<boolean>;
}

/** What plays, at the foot of the picker: choosing goes on while the music does. */
function PlayingBar({ player, state, send }: PickerProps) {
  const t = useTranslations("media");
  const can = (c: "transport" | "next") => state.capabilities.includes(c);
  return (
    <div
      role="group"
      aria-label={t("queueNow")}
      className="flex shrink-0 items-center gap-3 border-t border-border bg-card py-2.5 pl-6 pr-4 max-sm:gap-1 max-sm:pb-[max(0.625rem,env(safe-area-inset-bottom,0px))] max-sm:pl-5 max-sm:pr-2 [@media(max-height:30rem)]:hidden"
    >
      <Cover node={{ type: "track", artworkUrl: state.artworkUrl }} className="size-[3.25rem] rounded-[0.625rem]" />
      <span className="min-w-0 flex-1 max-sm:ml-2">
        <span className="line-clamp-2 font-semibold leading-tight [overflow-wrap:anywhere]">{state.title}</span>
        {state.artist && <span className="block truncate text-sm text-muted-foreground">{state.artist}</span>}
      </span>
      <PlayingHeart playerId={player.id} state={state} className="shrink-0 max-sm:w-10" />
      {can("transport") && (
        <Button variant="ghost" size="icon" className="shrink-0 max-sm:w-10 [&_svg]:size-[1.375rem]" aria-label={t("playPause")} onClick={() => void send({ kind: "playPause" })}>
          {state.status === "playing" ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
        </Button>
      )}
      {can("next") && (
        <Button variant="ghost" size="icon" className="shrink-0 max-sm:w-10 [&_svg]:size-[1.375rem]" aria-label={t("next")} onClick={() => void send({ kind: "next" })}>
          <SkipForward aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}

function PickerBody({ player, familyId, state, send: sendTo }: PickerProps) {
  const t = useTranslations("media");
  const failure = useMusicFailure();
  // The card says it, too, but lies behind the picker.
  const send = async (command: MediaCommand) => {
    const done = await sendTo(command);
    if (!done) toast.error(t("commandFailed"), { id: "music" });
    return done;
  };
  const phone = useMediaQuery("(max-width: 639px)");
  const [tab, setTab] = useState<"choose" | "queue">("choose");
  const [pages, setPages] = useState<{ key: number; view: MusicView; from: HTMLElement | null }[]>([]);
  // A speaker that goes away meanwhile takes its abilities with it; the picker keeps its shape and says what fails.
  const [couldQueue] = useState(() => state.capabilities.includes("queue"));
  const canQueue = couldQueue || state.capabilities.includes("queue");
  const queue = useMusicQueue(player.id, canQueue);
  const { mutate: begin } = useStartMusic(player.id);
  const { mutate: mark } = useMusicFavorite(player.id);
  const active = state.status === "playing" || state.status === "paused";

  const back = useRef<HTMLElement | null>(null);
  const goBack = () => {
    back.current = pages[pages.length - 1]?.from ?? null;
    setPages((was) => was.slice(0, -1));
  };
  // Only once the page below is drawn again can its button take the focus.
  useEffect(() => {
    back.current?.focus({ preventScroll: true });
    back.current = null;
  }, [pages.length]);

  const playing = active ? { title: state.title, artist: state.artist, id: queue.data?.items.find((entry) => entry.current)?.node?.id } : null;
  const { title: playingTitle, artist: playingArtist, id: playingId } = playing ?? {};
  const api = useMemo<MusicPickerApi>(
    () => ({
      player,
      familyId,
      canQueue,
      phone,
      openView: (view, from) => setPages((was) => [...was, { key: (was.at(-1)?.key ?? 0) + 1, view, from }]),
      start: (node, { mode, from, shuffle }) =>
        begin(
          { item: node.id, mode, from, shuffle },
          {
            onSuccess: () => {
              if (mode !== "now") toast.success(t(mode === "next" ? "isNext" : "isLast", { name: node.title }), { id: "music" });
            },
            onError: (error) => toast.error(failure(error), { id: "music" }),
          },
        ),
      favorite: (node, on) => mark({ node, on }, { onError: (error) => toast.error(failure(error, true), { id: "music" }) }),
      isPlaying: (node) =>
        node.id === playingId || (!!playingTitle && node.title === playingTitle && (node.artist ?? "") === (playingArtist ?? "")),
    }),
    [player, familyId, canQueue, phone, begin, mark, failure, t, playingTitle, playingArtist, playingId],
  );

  const atStart = pages.length === 0;
  const count = queue.data ? queue.data.items.length + queue.data.remaining : undefined;
  const heading = "min-w-0 flex-1 truncate font-display text-[1.3125rem] font-semibold";
  const title = t("musicOn", { name: player.nickname });
  const item = "min-h-11 gap-2 rounded-[0.5625rem] text-base text-foreground";
  return (
    <MusicPickerContext.Provider value={api}>
      <div className="relative min-h-0 flex-1">
        <div className={cn("absolute inset-0 flex flex-col", !atStart && "invisible")}>
          <div className="flex min-h-16 shrink-0 items-center pl-6 pr-16 max-sm:pl-5">
            {atStart ? <SheetTitle className={heading}>{title}</SheetTitle> : <h2 className={heading}>{title}</h2>}
          </div>
          {canQueue && (
            <SegmentedControl
              value={tab}
              onValueChange={(value) => setTab(value as typeof tab)}
              aria-label={title}
              className="mx-6 mb-3.5 grid h-auto shrink-0 grid-cols-2 rounded-xl max-sm:mx-5"
            >
              <SegmentedControlItem value="choose" className={item}>
                {t("choose")}
              </SegmentedControlItem>
              <SegmentedControlItem value="queue" className={item}>
                {t("queue")}
                {count !== undefined && <span className="tabular-nums text-muted-foreground">{count}</span>}
              </SegmentedControlItem>
            </SegmentedControl>
          )}
          <div className="relative min-h-0 flex-1">
            <div className={cn("absolute inset-0", (tab === "queue" || !atStart) && "invisible")}>
              <MusicStart />
            </div>
            {tab === "queue" && (
              <div className="absolute inset-0 flex flex-col">
                <MusicQueue queue={queue} state={state} send={send} />
              </div>
            )}
          </div>
        </div>
        {pages.map(({ key, view }, index) => (
          <MusicPage key={key} view={view} top={index === pages.length - 1} onBack={goBack} />
        ))}
      </div>
      {active && state.title && !(atStart && tab === "queue") && <PlayingBar player={player} familyId={familyId} state={state} send={send} />}
    </MusicPickerContext.Provider>
  );
}

/**
 * Music Assistant's picker: search everything, look through the library, open
 * an album, a playlist or an artist, and the queue. Pages lie over one another
 * and stay as they are, so that going back leads to the same place in the list.
 */
export function MusicPicker({
  open,
  onOpenChange,
  ...props
}: PickerProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="center"
        aria-describedby={undefined}
        // Escape puts a song that is being moved back first.
        onEscapeKeyDown={(event) => {
          if (event.target instanceof Element && event.target.closest("[data-sortable-item] [aria-pressed=true]")) event.preventDefault();
        }}
        className="flex h-[94dvh] flex-col gap-0 overflow-hidden p-0 sm:h-[min(80vh,81.25rem)] sm:max-w-[45rem] [&>button]:z-10"
      >
        <PickerBody {...props} />
      </SheetContent>
    </Sheet>
  );
}
