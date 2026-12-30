"use client";

import { useEffect, useRef, useState } from "react";
import { Heart, Search, X } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useMusicLibrary, useMusicSearch, useRecentMusic } from "@/hooks/use-music-library";
import type { MusicCategory, MusicNode } from "@/plugins/media/types";
import { useMusicPicker } from "./music-context";
import { FOCUS, ListFailed, MoreRows, MusicHeading, MusicRow, MusicTile, RowsWaiting, useSubtitle } from "./music-list";

const CATEGORIES: MusicCategory[] = ["playlists", "albums", "artists", "tracks", "radios"];
/** The start waits this long for what was heard lately, so that the row does not push the library down later. */
const RECENT_WAIT_MS = 1_500;
/** As useMusicSearch: fewer letters show the start. */
const SEARCH_FROM = 2;

export const SCROLLER = "min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pb-4 max-sm:px-5";

function Recent({ nodes }: { nodes: MusicNode[] }) {
  const t = useTranslations("media");
  if (!nodes.length) return null;
  return (
    <section aria-label={t("recent")}>
      <MusicHeading className="mt-1">{t("recent")}</MusicHeading>
      <ul className="scrollbar-hide -mx-6 flex gap-3.5 overflow-x-auto scroll-px-6 px-6 py-0.5 max-sm:-mx-5 max-sm:scroll-px-5 max-sm:px-5">
        {nodes.map((node) => (
          <MusicTile key={node.id} node={node} subtitle={node.artist ?? t(`kinds.${node.type}`)} className="w-[8.25rem] shrink-0" />
        ))}
      </ul>
    </section>
  );
}

function Library() {
  const t = useTranslations("media");
  const { player } = useMusicPicker();
  const subtitle = useSubtitle();
  const [category, setCategory] = useState<MusicCategory>("playlists");
  const [favorite, setFavorite] = useState(false);
  const list = useMusicLibrary(player.id, category, favorite);
  const nodes = list.data?.pages.flatMap((page) => page.nodes) ?? [];
  return (
    <section aria-label={t("yourLibrary")}>
      <div className="mt-[1.125rem] flex items-center justify-between gap-2">
        <MusicHeading className="my-0">{t("yourLibrary")}</MusicHeading>
        <Button
          variant="ghost"
          className="-mr-2 px-2 text-[0.9375rem] text-primary-strong [&_svg]:size-[1.125rem]"
          aria-pressed={favorite}
          onClick={() => setFavorite(!favorite)}
        >
          <Heart className={favorite ? "fill-current" : ""} aria-hidden="true" />
          {t("onlyFavorites")}
        </Button>
      </div>
      <div
        role="group"
        aria-label={t("yourLibrary")}
        className="scrollbar-hide -mx-6 my-1.5 flex gap-2 overflow-x-auto scroll-px-6 px-6 py-0.5 max-sm:-mx-5 max-sm:scroll-px-5 max-sm:px-5"
      >
        {CATEGORIES.map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={key === category}
            onClick={() => setCategory(key)}
            className={cn(
              "min-h-11 shrink-0 rounded-full border px-4 text-[0.9375rem] font-medium",
              FOCUS,
              key === category ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-primary/[0.06]",
            )}
          >
            {t(key)}
          </button>
        ))}
      </div>
      {list.isPending ? (
        <RowsWaiting rows={8} />
      ) : !list.data ? (
        <ListFailed onRetry={() => void list.refetch()} />
      ) : nodes.length === 0 ? (
        <p className="py-6 text-muted-foreground">{favorite ? t("noFavorites") : t("browseEmpty")}</p>
      ) : (
        <ul>
          {nodes.map((node) => (
            <MusicRow key={node.id} node={node} subtitle={subtitle(node)} />
          ))}
        </ul>
      )}
      {list.hasNextPage && (
        <MoreRows loading={list.isFetchingNextPage} failed={list.isFetchNextPageError} onMore={() => void list.fetchNextPage()} />
      )}
    </section>
  );
}

/** What was heard lately stays as it is until the picker is opened again: it must not move under a finger. */
function Start() {
  const { player } = useMusicPicker();
  const recent = useRecentMusic(player.id);
  const [waited, setWaited] = useState(false);
  const [shown, setShown] = useState<MusicNode[] | null>(null);
  useEffect(() => {
    const id = setTimeout(() => setWaited(true), RECENT_WAIT_MS);
    return () => clearTimeout(id);
  }, []);
  if (!shown && (recent.isFetchedAfterMount || waited)) setShown(recent.data ?? []);
  if (!shown)
    return (
      <div>
        <Skeleton className="mb-3 mt-2 h-4 w-32" />
        <div className="flex gap-3.5 overflow-hidden">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="mb-12 size-[8.25rem] shrink-0 rounded-[0.625rem]" />
          ))}
        </div>
        <RowsWaiting />
      </div>
    );
  return (
    <>
      <Recent nodes={shown} />
      <Library />
    </>
  );
}

function Results({ text, search }: { text: string; search: ReturnType<typeof useMusicSearch> }) {
  const t = useTranslations("media");
  const format = useFormatter();
  const { openView } = useMusicPicker();
  const subtitle = useSubtitle();
  if (search.isError && !search.isWaiting) return <ListFailed onRetry={() => void search.refetch()} />;
  if (!search.data) return <RowsWaiting />;
  const { groups, services, noStations } = search.data;
  const found = groups.reduce((sum, group) => sum + group.nodes.length, 0);
  return (
    <div aria-busy={search.isWaiting}>
      <p role="status" className="my-1.5 text-sm text-muted-foreground">
        {services.length ? t("searchedAt", { services: format.list(services) }) : t("searchedEverywhere")}
        {!search.isWaiting && <span className="sr-only">. {t("found", { count: found })}</span>}
      </p>
      {noStations && <p className="mb-1.5 text-sm text-muted-foreground">{t("noStations")}</p>}
      {found === 0 && !search.isWaiting && <p className="py-6">{t("nothingFound", { query: text.trim() })}</p>}
      {groups.map(({ category, nodes, more }) => (
        <section key={category} aria-label={t(category)}>
          <MusicHeading>{t(category)}</MusicHeading>
          <ul>
            {nodes.map((node) => (
              <MusicRow key={node.id} node={node} subtitle={subtitle(node)} />
            ))}
          </ul>
          {more && (
            <Button
              variant="link"
              className="-ml-2 px-2 text-base font-semibold"
              onClick={(event) => openView({ kind: "hits", query: text.trim(), category }, event.currentTarget)}
            >
              {t(`showAll.${category}`)}
            </Button>
          )}
        </section>
      ))}
    </div>
  );
}

/** The search over everything and, while nothing is typed, what was heard lately and the library. */
export function MusicStart() {
  const t = useTranslations("media");
  const { player } = useMusicPicker();
  const [text, setText] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const search = useMusicSearch(player.id, text);
  const searching = text.trim().length >= SEARCH_FROM;
  const change = (value: string) => {
    setText(value);
    results.current?.scrollTo?.({ top: 0 });
  };
  return (
    <div className="flex h-full flex-col">
      <form
        role="search"
        className="relative mx-6 mb-3 shrink-0 max-sm:mx-5"
        onSubmit={(event) => {
          event.preventDefault();
          // The results are there already: put the phone's keyboard away.
          if (window.matchMedia("(pointer: coarse)").matches) field.current?.blur();
        }}
      >
        <Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2" aria-hidden="true" />
        <Input
          ref={field}
          aria-label={t("searchAll")}
          placeholder={t("searchAll")}
          enterKeyHint="search"
          autoComplete="off"
          autoCorrect="off"
          maxLength={150}
          value={text}
          onChange={(event) => change(event.target.value)}
          className="h-[3.25rem] rounded-[0.875rem] border-border bg-card pl-12 pr-12 text-base focus-visible:border-primary focus-visible:ring-1 focus-visible:ring-primary focus-visible:ring-offset-0"
        />
        {text && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="absolute right-1 top-1 rounded-xl [&_svg]:size-[1.125rem]"
            aria-label={t("clearSearch")}
            onClick={() => {
              change("");
              field.current?.focus();
            }}
          >
            <X aria-hidden="true" />
          </Button>
        )}
      </form>
      <div className="relative min-h-0 flex-1">
        {/* Kept under the results, so that it is where it was when the field is empty again. */}
        <div className={cn("absolute inset-0 flex flex-col", searching && "invisible")}>
          <div className={SCROLLER}>
            <Start />
          </div>
        </div>
        {searching && (
          <div className="absolute inset-0 flex flex-col">
            <div ref={results} className={SCROLLER}>
              <Results text={text} search={search} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
