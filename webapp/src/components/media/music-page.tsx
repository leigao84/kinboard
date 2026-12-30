"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { ChevronLeft, Heart, Play, Shuffle } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { SheetTitle } from "@/components/ui/sheet";
import { mediaFailure } from "@/hooks/use-media-player-state";
import { useMusicItem, useMusicItemPart, useMusicSearch } from "@/hooks/use-music-library";
import type { MusicCategory, MusicNode } from "@/plugins/media/types";
import { useMusicPicker, type MusicHint, type MusicView } from "./music-context";
import { Cover } from "./music-cover";
import { ListFailed, MoreRows, MusicHeading, MusicRow, MusicTile, RowsWaiting, useSubtitle } from "./music-list";
import { MusicMenu } from "./music-menu";
import { SCROLLER } from "./music-start";

/** Only the page on top names the dialog: a dialog has one title. */
function Title({ top, className, children }: { top: boolean; className?: string; children: ReactNode }) {
  const style = cn("font-display font-semibold [overflow-wrap:anywhere]", className);
  return top ? <SheetTitle className={style}>{children}</SheetTitle> : <h2 className={style}>{children}</h2>;
}

function Hero({ node, item, detail, top }: { node: MusicHint; item?: MusicNode; detail?: string; top: boolean }) {
  const t = useTranslations("media");
  const { start, favorite } = useMusicPicker();
  const artist = node.type === "artist" ? undefined : (item?.artist ?? node.artist ?? (item?.owner || node.owner || undefined));
  const cover = { type: node.type, artworkUrl: item?.artworkUrl ?? node.artworkUrl };
  return (
    <div className="mb-4 flex items-center gap-6 pt-1 max-sm:flex-col max-sm:gap-3.5 max-sm:text-center">
      <Cover node={cover} large className="size-[11.5rem] rounded-2xl max-sm:size-[9.375rem]" />
      <div className="min-w-0 max-sm:w-full">
        <Title top={top} className="line-clamp-3 text-[1.6875rem] leading-[1.15]">
          {item?.title ?? node.title}
        </Title>
        {/* What is not known yet has its place already, here and beside the buttons: they stay where they are. */}
        {node.type !== "artist" && (
          <>
            <p className="mt-0.5 line-clamp-2 min-h-6 [overflow-wrap:anywhere]">{artist}</p>
            <p className="min-h-5 text-sm text-muted-foreground">{detail}</p>
          </>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-2 max-sm:justify-center max-sm:gap-1">
          {item?.playable !== false && (
            <>
              <Button className="h-auto min-h-[2.875rem] rounded-xl px-4 text-base font-semibold max-sm:px-3.5 [&_svg]:size-[1.125rem]" onClick={() => start(node, { mode: "now", shuffle: false })}>
                <Play aria-hidden="true" />
                {t("play")}
              </Button>
              <Button variant="outline" className="h-auto min-h-[2.875rem] rounded-xl px-4 text-base font-semibold max-sm:px-3.5 [&_svg]:size-[1.125rem]" onClick={() => start(node, { mode: "now", shuffle: true })}>
                <Shuffle aria-hidden="true" />
                {t("shuffle")}
              </Button>
            </>
          )}
          {item?.favorite !== undefined && (
            <Button
              variant="ghost"
              size="icon"
              aria-pressed={item.favorite}
              aria-label={item.favorite ? t("removeFavorite") : t("addFavorite")}
              onClick={() => favorite(item, !item.favorite)}
            >
              <Heart className={cn("!size-[1.375rem]", item.favorite && "fill-current text-primary-strong")} aria-hidden="true" />
            </Button>
          )}
          {item && node.type !== "artist" && <MusicMenu node={item} ownPage />}
          {!item && <span className={node.type === "artist" ? "w-11" : "w-24 max-sm:w-[5.75rem]"} aria-hidden="true" />}
        </div>
      </div>
    </div>
  );
}

function ItemPage({ node, top }: { node: MusicHint; top: boolean }) {
  const t = useTranslations("media");
  const { player, start, openView } = useMusicPicker();
  const subtitle = useSubtitle();
  const read = useMusicItem(player.id, node.id);
  const first = read.data;
  const artist = node.type === "artist";
  // The first page came with the item; a longer list goes on with pages of its own.
  const part = artist ? ("albums" as const) : ("tracks" as const);
  const firstPage = first?.[part];
  const rest = useMusicItemPart(player.id, node.id, part, firstPage?.more === true);
  const listed = rest.data ? rest.data.pages.flatMap((page) => page.nodes) : (firstPage?.nodes ?? []);
  const songs = artist ? (first?.tracks?.nodes ?? []) : listed;
  const more = firstPage?.more && (rest.isError || rest.isPending || rest.hasNextPage) && (
    <MoreRows
      loading={rest.isFetching}
      failed={rest.isError && !rest.isFetching}
      onMore={() => void (rest.data ? rest.fetchNextPage() : rest.refetch())}
    />
  );

  const seconds = songs.reduce((sum, song) => sum + (song.duration ?? 0), 0);
  const whole = !!first && !firstPage?.more && songs.length > 0;
  const detail = [
    first?.item?.year,
    whole && t("trackCount", { count: songs.length }),
    whole && songs.every((song) => song.duration) && t("minutes", { count: Math.max(1, Math.round(seconds / 60)) }),
  ]
    .filter(Boolean)
    .join(", ");

  const discs = node.type === "album" && new Set(songs.map((song) => song.disc ?? 1)).size > 1;
  const row = (song: MusicNode, index: number) =>
    node.type === "album" ? (
      <MusicRow
        key={song.id + index}
        node={song}
        number={song.track ?? index + 1}
        subtitle={song.artist !== first?.item?.artist ? song.artist : undefined}
        time
        place={{ within: node.id }}
        onPlay={() => start(node, { mode: "now", from: song.id, shuffle: false })}
      />
    ) : (
      <MusicRow
        key={song.id + index}
        node={song}
        subtitle={artist ? song.album : subtitle(song)}
        time={!artist}
        place={{ within: node.id }}
        onPlay={artist ? undefined : () => start(node, { mode: "now", from: song.id, shuffle: false })}
      />
    );

  return (
    <div className={SCROLLER}>
      <Hero node={node} item={first?.item} detail={detail} top={top} />
      {read.isPending ? (
        <RowsWaiting />
      ) : !first ? (
        <ListFailed
          message={mediaFailure(read.error) === "not_found" ? t("gone") : undefined}
          onRetry={() => void read.refetch()}
        />
      ) : artist ? (
        <>
          {songs.length > 0 && (
            <section aria-label={first.tracks?.popular ? t("popularTracks") : t("tracks")}>
              <MusicHeading>{first.tracks?.popular ? t("popularTracks") : t("tracks")}</MusicHeading>
              <ul>{songs.map(row)}</ul>
              {first.tracks?.more && (
                <Button
                  variant="link"
                  className="-ml-2 px-2 text-base font-semibold"
                  onClick={(event) => openView({ kind: "songs", node: { ...node, title: first.item?.title ?? node.title } }, event.currentTarget)}
                >
                  {t("showAll.tracks")}
                </Button>
              )}
            </section>
          )}
          {listed.length > 0 && (
            <section aria-label={t("albums")}>
              <MusicHeading>{t("albums")}</MusicHeading>
              <ul className="grid grid-cols-4 gap-3.5 max-sm:grid-cols-2">
                {listed.map((album) => (
                  <MusicTile key={album.id} node={album} subtitle={album.year ? String(album.year) : undefined} />
                ))}
              </ul>
            </section>
          )}
          {!songs.length && !listed.length && <p className="py-6 text-muted-foreground">{t("browseEmpty")}</p>}
        </>
      ) : songs.length === 0 ? (
        <p className="py-6 text-muted-foreground">{t("browseEmpty")}</p>
      ) : (
        <ul>
          {songs.flatMap((song, index) => {
            const disc = song.disc ?? 1;
            const starts = discs && (index === 0 || disc !== (songs[index - 1].disc ?? 1));
            return starts
              ? [<li key={"disc" + disc + index} className="pb-1 pt-3 text-sm font-semibold text-muted-foreground">{t("disc", { number: disc })}</li>, row(song, index)]
              : [row(song, index)];
          })}
        </ul>
      )}
      {more}
    </div>
  );
}

function HitsPage({ query, category }: { query: string; category: MusicCategory }) {
  const t = useTranslations("media");
  const { player } = useMusicPicker();
  const subtitle = useSubtitle();
  const search = useMusicSearch(player.id, query, category);
  const nodes = search.data?.groups.flatMap((group) => group.nodes);
  return (
    <div className={SCROLLER}>
      <p className="my-1.5 text-sm text-muted-foreground">{t("resultsFor", { query })}</p>
      {search.isError && !search.isWaiting ? (
        <ListFailed onRetry={() => void search.refetch()} />
      ) : !nodes ? (
        <RowsWaiting />
      ) : nodes.length === 0 ? (
        <p className="py-6">{t("nothingFound", { query })}</p>
      ) : (
        <ul>
          {nodes.map((node) => (
            <MusicRow key={node.id} node={node} subtitle={subtitle(node)} />
          ))}
        </ul>
      )}
    </div>
  );
}

function SongsPage({ node }: { node: MusicHint }) {
  const { player } = useMusicPicker();
  const list = useMusicItemPart(player.id, node.id, "tracks");
  const songs = list.data?.pages.flatMap((page) => page.nodes) ?? [];
  return (
    <div className={SCROLLER}>
      <p className="my-1.5 text-sm text-muted-foreground">{node.title}</p>
      {list.isPending ? (
        <RowsWaiting />
      ) : !list.data ? (
        <ListFailed onRetry={() => void list.refetch()} />
      ) : (
        <ul>
          {songs.map((song, index) => (
            <MusicRow key={song.id + index} node={song} subtitle={song.album} time place={{ within: node.id }} />
          ))}
        </ul>
      )}
      {list.hasNextPage && (
        <MoreRows loading={list.isFetchingNextPage} failed={list.isFetchNextPageError} onMore={() => void list.fetchNextPage()} />
      )}
    </div>
  );
}

/** A page over the start: an item, all hits of one kind, or all songs of an artist. */
export function MusicPage({ view, top, onBack }: { view: MusicView; top: boolean; onBack: () => void }) {
  const t = useTranslations("media");
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => back.current?.focus({ preventScroll: true }), []);
  return (
    <div className={cn("absolute inset-0 flex flex-col bg-background", !top && "invisible")}>
      <div className="flex min-h-16 shrink-0 items-center gap-1 pl-3 pr-16 max-sm:pl-2">
        <Button ref={back} variant="ghost" size="icon" className="shrink-0 rounded-xl [&_svg]:size-[1.375rem]" aria-label={t("browseBack")} onClick={onBack}>
          <ChevronLeft aria-hidden="true" />
        </Button>
        {view.kind !== "item" && (
          <Title top={top} className="truncate text-[1.3125rem]">
            {t(view.kind === "hits" ? view.category : "tracks")}
          </Title>
        )}
      </div>
      {view.kind === "item" ? (
        <ItemPage node={view.node} top={top} />
      ) : view.kind === "hits" ? (
        <HitsPage query={view.query} category={view.category} />
      ) : (
        <SongsPage node={view.node} />
      )}
    </div>
  );
}
