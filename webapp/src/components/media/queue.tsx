"use client";
import type { MouseEvent, ReactNode } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { ArrowUp, ArrowDown, Trash2, Volume2 } from "lucide-react";
import { LIVE_POLL_MS, playerRequest, useMediaLive } from "@/hooks/use-media-player-state";
import { Button } from "@/components/ui/button";
import { ConfirmDestructive } from "@/components/confirm-destructive";

type Item = { queue_item_id: string; name: string; artist?: string; current: boolean; locked: boolean };

export function Queue({ id }: { id: string }) {
  const t = useTranslations("media");
  const live = useMediaLive();
  const queue = useQuery<{ items: Item[]; remaining: number }>({
    queryKey: ["media-queue", id],
    queryFn: () => playerRequest(id, { kind: "queue" }),
    refetchInterval: (q) => (live && !q.state.error ? LIVE_POLL_MS : 10_000),
  });
  const edit = useMutation({
    mutationFn: (command: object) => playerRequest(id, command),
    onSettled: () => queue.refetch(),
  });
  if (queue.isLoading) return <p>{t("browseLoading")}</p>;
  if (queue.isError || !queue.data) return <p>{t("browseFailed")}</p>;
  const { items, remaining } = queue.data;
  if (!items.length) return <p>{t("browseEmpty")}</p>;

  // aria-disabled instead of disabled, which would take the focus off the button that was pressed.
  const action = (label: string, icon: ReactNode, allowed: boolean, onClick: (e: MouseEvent<HTMLElement>) => void, remove = false) => (
    <Button
      size="icon"
      variant="ghost"
      className="shrink-0 aria-disabled:opacity-50"
      aria-label={label}
      aria-disabled={!allowed || edit.isPending}
      data-remove={remove || undefined}
      onClick={(e) => allowed && !edit.isPending && onClick(e)}
    >
      {icon}
    </Button>
  );
  const remove = (item: string, row: number, list: HTMLElement | null) =>
    edit.mutate(
      { kind: "remove", item },
      {
        // The button went with its row: go on at the next one.
        onSuccess: () => {
          const buttons = list?.querySelectorAll<HTMLElement>("[data-remove]");
          buttons?.[Math.min(row, buttons.length - 1)]?.focus();
        },
      },
    );
  const first = items.findIndex((item) => !item.locked);
  return (
    <>
      <ConfirmDestructive
        title={t("clearQueueTitle")}
        description={t("clearQueueBody")}
        confirmLabel={t("clearQueue")}
        onConfirm={() => edit.mutate({ kind: "clear" })}
      >
        <Button className="min-h-11" variant="outline" disabled={edit.isPending}>
          {t("clearQueue")}
        </Button>
      </ConfirmDestructive>
      {edit.isError && <p role="status">{t("commandFailed")}</p>}
      <ol className="mt-2 flex flex-col">
        {items.map(({ name, artist, current, locked, queue_item_id: item }, index) => (
          <li
            className={`flex min-h-14 items-center gap-1 rounded-lg px-2 ${current ? "bg-primary/10" : ""}`}
            key={item}
            aria-current={current || undefined}
          >
            <span className="min-w-0 flex-1 py-1.5">
              <span className={`line-clamp-2 [overflow-wrap:anywhere] ${current ? "font-semibold" : ""}`}>{name}</span>
              {artist && <span className="block truncate text-xs text-muted-foreground">{artist}</span>}
            </span>
            {current && (
              <span className="flex shrink-0 items-center gap-1 text-xs text-primary-strong">
                <Volume2 className="size-4" aria-hidden="true" />
                {t("nowPlaying")}
              </span>
            )}
            {!locked && (
              <>
                {action(t("up", { name }), <ArrowUp />, index > first, () =>
                  edit.mutate({ kind: "move", item, shift: -1 }))}
                {action(t("down", { name }), <ArrowDown />, index < items.length - 1 || remaining > 0, () =>
                  edit.mutate({ kind: "move", item, shift: 1 }))}
                {action(t("removeFromQueue", { name }), <Trash2 />, true, (e) =>
                  remove(item, index - first, e.currentTarget.closest("ol")), true)}
              </>
            )}
          </li>
        ))}
      </ol>
      {remaining > 0 && <p className="px-2 py-3 text-sm text-muted-foreground">{t("queueMore", { count: remaining })}</p>}
    </>
  );
}
