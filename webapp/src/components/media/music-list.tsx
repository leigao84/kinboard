"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRight, Heart, Loader2, Volume2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { MusicNode } from "@/plugins/media/types";
import { useMusicPicker } from "./music-context";
import { Cover } from "./music-cover";
import { MusicMenu, type MenuPlace } from "./music-menu";
import { clock } from "./progress";

export const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
/** Rows reach a little past the text's edge, so that their covers and the headings stand in one line. */
const ROW = "-mx-2 flex min-h-[4.25rem] items-center rounded-xl";

export function MusicHeading({ children, className }: { children: ReactNode; className?: string }) {
  return <h3 className={cn("mb-2 mt-[1.125rem] font-display text-[1.0625rem] font-semibold leading-snug", className)}>{children}</h3>;
}

/** What stands under an item's name: the artists, with the year for an album; whose playlist it is. */
export function useSubtitle() {
  return (node: MusicNode) =>
    node.type === "album"
      ? [node.artist, node.year].filter(Boolean).join(", ")
      : node.type === "playlist"
        ? node.owner
        : node.type === "track"
          ? node.artist
          : undefined;
}

/** One song, album, artist, playlist or station. A tap plays it or opens it; the rest is in its menu. */
export function MusicRow({
  node,
  subtitle,
  number,
  time,
  onPlay,
  place,
}: {
  node: MusicNode;
  subtitle?: string;
  /** Its place on the album, instead of a cover that is the same in every row. */
  number?: number;
  time?: boolean;
  /** For a song that is played as part of what it is in; else it is played alone. */
  onPlay?: () => void;
  place?: MenuPlace;
}) {
  const t = useTranslations("media");
  const { openView, start, isPlaying } = useMusicPicker();
  const playing = !node.openable && isPlaying(node);
  const off = !node.openable && !node.playable;
  const under = off ? t("notPlayable") : subtitle;
  return (
    <li className={cn(ROW, playing ? "bg-primary/[0.08]" : !off && "[&:has(>button:hover)]:bg-primary/[0.06]")} aria-current={playing || undefined}>
      <button
        type="button"
        className={cn("flex min-h-[4.25rem] min-w-0 flex-1 items-center gap-3.5 rounded-xl px-2 py-1.5 text-left", FOCUS, off && "opacity-60")}
        aria-disabled={off || undefined}
        onClick={(event) => {
          if (node.openable) openView({ kind: "item", node }, event.currentTarget);
          else if (!off) (onPlay ?? (() => start(node, { mode: "now" })))();
        }}
      >
        {number === undefined ? (
          <Cover node={node} className="size-[3.25rem] rounded-[0.625rem]" />
        ) : (
          <span className={cn("flex w-7 shrink-0 justify-center tabular-nums", playing ? "text-primary-strong" : "text-muted-foreground")}>
            {playing ? <Volume2 className="size-[1.125rem]" aria-hidden="true" /> : number}
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className={cn("line-clamp-2 font-semibold leading-snug [overflow-wrap:anywhere]", playing && "text-primary-strong")}>{node.title}</span>
          {under && <span className="line-clamp-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">{under}</span>}
        </span>
        {node.favorite && (
          <>
            <Heart className="size-[1.125rem] shrink-0 fill-current text-primary-strong" aria-hidden="true" />
            <span className="sr-only">{t("isFavorite")}</span>
          </>
        )}
        {time && node.duration !== undefined && <span className="shrink-0 text-sm tabular-nums text-muted-foreground">{clock(node.duration)}</span>}
        {node.openable && <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />}
      </button>
      {!node.openable && <MusicMenu node={node} {...place} />}
    </li>
  );
}

/** A cover with its name below, for a strip or a grid. */
export function MusicTile({ node, subtitle, className }: { node: MusicNode; subtitle?: string; className?: string }) {
  const { openView, start } = useMusicPicker();
  return (
    <li className={cn("min-w-0", className)}>
      <button
        type="button"
        className={cn("flex w-full flex-col rounded-[0.625rem] text-left", FOCUS)}
        onClick={(event) => (node.openable ? openView({ kind: "item", node }, event.currentTarget) : start(node, { mode: "now" }))}
      >
        <Cover node={node} className="aspect-square h-auto w-full rounded-[0.625rem]" />
        <span className="mt-2 line-clamp-2 text-[0.9375rem] font-semibold leading-snug [overflow-wrap:anywhere]">{node.title}</span>
        {subtitle && <span className="line-clamp-1 text-sm text-muted-foreground">{subtitle}</span>}
      </button>
    </li>
  );
}

/** As high as the rows that will take their place. */
export function RowsWaiting({ rows = 6 }: { rows?: number }) {
  const t = useTranslations("media");
  return (
    <div role="status">
      <span className="sr-only">{t("browseLoading")}</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-[4.25rem] items-center gap-3.5">
          <Skeleton className="size-[3.25rem] shrink-0 rounded-[0.625rem]" />
          <Skeleton className="h-4 w-2/5" />
        </div>
      ))}
    </div>
  );
}

export function ListFailed({ message, onRetry }: { message?: string; onRetry: () => void }) {
  const t = useTranslations("media");
  const tc = useTranslations("components");
  return (
    <div role="alert" className="flex flex-col items-start gap-3 py-6">
      <p>{message ?? t("libraryFailed")}</p>
      <Button variant="outline" onClick={onRetry}>
        {tc("retry")}
      </Button>
    </div>
  );
}

/** The next page of a list: by itself when its end comes into sight, and by the button. */
export function MoreRows({ loading, failed, onMore }: { loading: boolean; failed: boolean; onMore: () => void }) {
  const t = useTranslations("media");
  const end = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!end.current) return;
    const watch = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), { rootMargin: "400px" });
    watch.observe(end.current);
    return () => watch.disconnect();
  }, []);
  // After a failure only the button asks again.
  const due = near && !loading && !failed;
  const more = useRef(onMore);
  useEffect(() => {
    more.current = onMore;
  });
  useEffect(() => {
    if (due) more.current();
  }, [due]);
  return (
    <div ref={end}>
      {failed && <p role="status" className="pt-2 text-sm">{t("libraryFailed")}</p>}
      <Button variant="link" className="-ml-2 px-2 text-base font-semibold" aria-disabled={loading} onClick={() => !loading && onMore()}>
        {loading && <Loader2 className="animate-spin" aria-hidden="true" />}
        {t("loadMore")}
      </Button>
    </div>
  );
}
