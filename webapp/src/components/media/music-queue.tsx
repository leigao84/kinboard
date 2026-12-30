"use client";

import { useRef, useState } from "react";
import { Trash2, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDestructive } from "@/components/confirm-destructive";
import { SortableList } from "@/components/catalogue/sortable-list";
import { playerRequest } from "@/hooks/use-media-player-state";
import type { useMusicQueue } from "@/hooks/use-music-library";
import type { MediaCommand, MediaPlayerState, QueueEntry } from "@/plugins/media/types";
import { useMusicPicker } from "./music-context";
import { Cover } from "./music-cover";
import { ListFailed, MusicHeading, RowsWaiting } from "./music-list";
import { MusicMenu } from "./music-menu";
import { SCROLLER } from "./music-start";
import { RepeatButton, ShuffleButton } from "./player-order";
import { useMusicFailure } from "./use-music-failure";

const HEIGHT = "flex min-h-[3.75rem] items-center rounded-xl";

/** Which entry was moved, and by how many places; the server moves one at a time. */
export function movedEntry(before: string[], after: string[]): { item: string; shift: number } | null {
  const at = before.findIndex((id, i) => id !== after[i]);
  if (at < 0) return null;
  // Everything after it moved up by one, or it is what came up from below.
  const item = before[at + 1] === after[at] ? before[at] : after[at];
  return { item, shift: after.indexOf(item) - before.indexOf(item) };
}

function EntryText({ entry, playing }: { entry: QueueEntry; playing?: boolean }) {
  return (
    <>
      <Cover node={{ type: entry.node?.type ?? "track", artworkUrl: entry.artworkUrl }} className="size-[3.25rem] rounded-[0.625rem]" />
      <span className="ml-3.5 min-w-0 flex-1 py-1.5">
        <span className={`line-clamp-2 font-semibold leading-snug [overflow-wrap:anywhere] ${playing ? "text-primary-strong" : ""}`}>{entry.name}</span>
        {entry.artist && <span className="line-clamp-1 text-sm text-muted-foreground">{entry.artist}</span>}
      </span>
    </>
  );
}

/** What plays and what follows: put in order by dragging or with the keyboard, taken out one by one or all at once. */
export function MusicQueue({
  queue,
  state,
  send,
}: {
  queue: ReturnType<typeof useMusicQueue>;
  state: MediaPlayerState;
  send: (command: MediaCommand) => Promise<unknown>;
}) {
  const t = useTranslations("media");
  const { player } = useMusicPicker();
  const failure = useMusicFailure();
  const list = useRef<HTMLDivElement>(null);
  const [gone, setGone] = useState<string[]>([]);
  const { mutateAsync } = useMutation({ mutationFn: (command: object) => playerRequest(player.id, command) });
  const change = async (command: object) => {
    try {
      await mutateAsync(command);
    } catch (error) {
      toast.error(failure(error), { id: "music" });
    }
    await queue.refetch();
  };
  /** Another order of playing is another queue. */
  const order = (command: MediaCommand) => send(command).then(() => void queue.refetch());

  if (queue.isPending) return <div className={SCROLLER}><RowsWaiting /></div>;
  if (!queue.data) return <div className={SCROLLER}><ListFailed message={t("queueFailed")} onRetry={() => void queue.refetch()} /></div>;

  const items = queue.data.items.filter((entry) => !gone.includes(entry.queue_item_id));
  if (!items.length) return <div className={SCROLLER}><p className="py-6 text-muted-foreground">{t("queueEmpty")}</p></div>;

  const current = items.find((entry) => entry.current);
  const waiting = items.filter((entry) => !entry.current && entry.locked);
  const loose = items.filter((entry) => !entry.current && !entry.locked).map((entry) => ({ ...entry, id: entry.queue_item_id }));
  const { remaining } = queue.data;

  const remove = (id: string) => {
    const at = loose.findIndex((entry) => entry.id === id);
    setGone((was) => [...was, id]);
    // Its button goes with the row: on at the one that takes its place.
    requestAnimationFrame(() => {
      const buttons = list.current?.querySelectorAll<HTMLElement>("[data-remove]");
      buttons?.[Math.min(at, buttons.length - 1)]?.focus();
    });
    void change({ kind: "remove", item: id }).finally(() => setGone((was) => was.filter((other) => other !== id)));
  };
  const reorder = (ids: string[]) => {
    const moved = movedEntry(loose.map((entry) => entry.id), ids);
    return moved ? change({ kind: "move", ...moved }) : undefined;
  };

  return (
    <div className={SCROLLER} ref={list}>
      <div className="mt-1.5 flex items-center gap-2">
        <ShuffleButton state={state} send={order} labelled />
        <RepeatButton state={state} send={order} labelled />
        <ConfirmDestructive
          title={t("clearQueueTitle")}
          description={t("clearQueueBody")}
          confirmLabel={t("clearQueue")}
          onConfirm={() => void change({ kind: "clear" })}
        >
          <Button variant="ghost" className="ml-auto px-1 text-[0.9375rem] text-muted-foreground max-sm:gap-1.5 [&_svg]:size-[1.125rem]">
            <Trash2 aria-hidden="true" />
            {t("clear")}
          </Button>
        </ConfirmDestructive>
      </div>
      {current && (
        <section aria-label={t("queueNow")}>
          <MusicHeading>{t("queueNow")}</MusicHeading>
          <div className={`-mx-2 min-h-[4.25rem] bg-primary/[0.08] pl-2 ${HEIGHT}`} aria-current="true">
            <EntryText entry={current} playing />
            {current.node && <MusicMenu node={current.node} playing />}
          </div>
        </section>
      )}
      {(waiting.length > 0 || loose.length > 0) && (
        <section aria-label={t("queueNext")}>
          <MusicHeading>{t("queueNext")}</MusicHeading>
          {waiting.map((entry) => (
            <div key={entry.queue_item_id} className={`mb-2 pl-8 ${HEIGHT}`}>
              <EntryText entry={entry} />
            </div>
          ))}
          <SortableList
            items={loose}
            onReorder={reorder}
            label={t("queue")}
            itemName={(entry) => entry.name}
            renderItem={(entry, handle) => (
              <div className={`-ml-3 bg-background ${HEIGHT}`}>
                {handle}
                <EntryText entry={entry} />
                <Button
                  variant="ghost"
                  size="icon"
                  className="-mr-2 shrink-0 rounded-xl [&_svg]:size-5"
                  aria-label={t("removeFromQueue", { name: entry.name })}
                  data-remove=""
                  onClick={() => remove(entry.id)}
                >
                  <X aria-hidden="true" />
                </Button>
              </div>
            )}
          />
        </section>
      )}
      {remaining > 0 && <p className="py-3 text-sm text-muted-foreground">{t("queueMore", { count: remaining })}</p>}
    </div>
  );
}
