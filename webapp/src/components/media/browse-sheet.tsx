"use client";

import { Queue } from "./queue";
import { playerRequest } from "@/hooks/use-media-player-state";
import { useMutation } from "@tanstack/react-query";
import { Input } from "@/components/ui/input";
import { useCallback, useEffect, useState, useRef } from "react";
import { useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight, Loader2, Play, Plus } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import type { BrowseNode } from "@/plugins/media/types";
import type { MediaPlayer } from "@/types/database";
import { Artwork } from "./artwork";
import { artworkSrc } from "./artwork-src";

/** What a search result is: a song, an album and an artist may share a name. */
const KINDS = ["track", "album", "artist", "playlist", "radio", "podcast", "audiobook"] as const;

/** One step of where we are, so Back is a step rather than a reload. */
interface Crumb {
  id?: string;
  type?: string;
  title: string;
  query?: string;
  category?: string;
  favorite?: boolean;
  offset?: number;
}

/**
 * Pick something to play (RFC-003 M3).
 *
 * Until this existed Tiedenwerk could only control what was already playing —
 * somebody had to start it from the speaker's own app first. One level is
 * fetched at a time, because Home Assistant returns a level at a time and a
 * household with a large library should not wait for a tree nobody asked for.
 *
 * Artwork goes through the player's artwork proxy: `thumbnail` is a path on
 * the Home Assistant host that needs the access token, which the browser does
 * not have and must not be given.
 */
export function MediaBrowseSheet({
  player,
  familyId,
  open,
  onOpenChange,
  onPlay,
}: {
  player: MediaPlayer;
  familyId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPlay: (node: BrowseNode) => void;
}) {
  const t = useTranslations("media");
  const [trail, setTrail] = useState<Crumb[]>([]);
  const [nodes, setNodes] = useState<BrowseNode[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  const native = player.driver === "music_assistant";
  const [queue, setQueue] = useState(false);
  const [more, setMore] = useState(false);
  const [term, setTerm] = useState("");
  const latest = useRef(0);
  const add = useMutation({ mutationFn: (item: string) => playerRequest(player.id, { kind: "add", item }) });
  const { status: added, reset: forgetAdded } = add;
  useEffect(() => {
    if (added !== "success") return;
    const id = setTimeout(forgetAdded, 4000);
    return () => clearTimeout(id);
  }, [added, forgetAdded]);
  const here = trail[trail.length - 1];

  const load = useCallback(
    async (crumb: Crumb | undefined) => {
      const version = ++latest.current;
      setLoading(true);
      setFailed(false);
      try {
        const qs = new URLSearchParams({ family_id: familyId });
        if (crumb?.id) qs.set("media_content_id", crumb.id);
        if (crumb?.type) qs.set("media_content_type", crumb.type);
        if (crumb?.query) qs.set("query", crumb.query);
        if (crumb?.category) qs.set("category", crumb.category);
        if (crumb?.favorite) qs.set("favorite", "true");
        if (crumb?.offset) qs.set("offset", String(crumb.offset));
        const res = await fetch(`/api/media-players/${player.id}/browse?${qs}`);
        if (!res.ok) throw new Error();
        const data = (await res.json()) as { nodes: BrowseNode[]; more?: boolean };
        if (latest.current !== version) return;
        setNodes(data.nodes ?? []);
        setMore(!!data.more);
      } catch {
        if (latest.current !== version) return;
        setFailed(true);
        setNodes([]);
      } finally {
        if (latest.current === version) setLoading(false);
      }
    },
    [familyId, player.id],
  );

  // Start at the player's own root each time it opens, rather than wherever
  // somebody left off — a wall panel is used by whoever walks up to it. The
  // trail is cleared during render, the root fetched by the effect.
  const rootKey = open ? `${familyId}:${player.id}` : null;
  const [rootFor, setRootFor] = useState<string | null>(null);
  if (rootKey !== rootFor) {
    setRootFor(rootKey);
    if (rootKey !== null) {
      setTrail([]);
      setQueue(false);
      setTerm("");
    }
  }
  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- asks Home Assistant for the root level; loading is shown until it answers
    void load(undefined);
  }, [open, load]);

  const show = (crumb: Crumb) => {
    setQueue(false);
    setTrail([crumb]);
    void load(crumb);
  };
  const openNode = (node: BrowseNode) => {
    const crumb = { id: node.id, type: node.type, title: node.title };
    setTrail((prev) => [...prev, crumb]);
    void load(crumb);
  };

  const goBack = () => {
    const next = trail.slice(0, -1);
    setTrail(next);
    void load(next[next.length - 1]);
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="center" className="max-h-[min(80vh,var(--bottom-sheet-ceiling))] sm:h-[80vh]">
        <SheetHeader>
          <SheetTitle>{queue ? t("queue") : (here?.title ?? t("browseTitle", { name: player.nickname }))}</SheetTitle>
          <SheetDescription>{player.nickname}</SheetDescription>
        </SheetHeader>

        {native && (
          <>
            <form
              className="flex gap-2 my-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (term.trim()) show({ query: term.trim(), title: t("search") });
              }}
            >
              <Input
                aria-label={t("search")}
                maxLength={150}
                value={term}
                onChange={(e) => setTerm(e.target.value)}
              />
              <Button className="min-h-11">{t("search")}</Button>
            </form>
            <div className="flex flex-wrap gap-2 mb-3">
              <select
                className="rounded-xl border bg-background px-2 min-h-11"
                aria-label={t("library")}
                value={queue || here?.query ? "" : (here?.category ?? "tracks")}
                onChange={(e) => {
                  const category = e.target.value;
                  show({ category, favorite: here?.favorite, title: t("library") });
                }}
              >
                <option value="" disabled>
                  {t("library")}
                </option>
                {(["tracks", "albums", "artists", "playlists", "radios"] as const).map((key) => (
                  <option key={key} value={key}>
                    {t(key)}
                  </option>
                ))}
              </select>
              <Button
                className="min-h-11"
                variant={here?.favorite && !queue ? "default" : "outline"}
                aria-pressed={!!here?.favorite && !queue}
                onClick={() =>
                  show({ category: here?.category, favorite: !here?.favorite, title: t("library") })
                }
              >
                {t("favorites")}
              </Button>
              <Button
                className="min-h-11"
                variant={queue ? "default" : "outline"}
                aria-pressed={queue}
                onClick={() => setQueue(!queue)}
              >
                {t("queue")}
              </Button>
            </div>
            {add.isError && <p role="status">{t("commandFailed")}</p>}
            {add.isSuccess && <p role="status">{t("queued")}</p>}
          </>
        )}
        {queue ? (
          <Queue id={player.id} />
        ) : (
          <>
            {!native && trail.length > 0 && (
              <Button variant="ghost" size="sm" className="mt-2 min-h-[44px]" onClick={goBack}>
                <ChevronLeft className="mr-1 size-4" />
                {t("browseBack")}
              </Button>
            )}

            {loading && (
              <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                {t("browseLoading")}
              </p>
            )}

            {/* Three outcomes, told apart: could not read it, read it and it is
            empty, and here it is. An unreachable speaker and an empty folder
            look the same otherwise. */}
            {!loading && failed && <p className="py-6 text-sm">{t("browseFailed")}</p>}
            {!loading && !failed && nodes.length === 0 && (
              <p className="py-6 text-sm text-muted-foreground">{t("browseEmpty")}</p>
            )}

            {!loading && !failed && nodes.length > 0 && (
              <ul className="mt-2 flex flex-col">
                {nodes.map((node) => (
                  <li className="flex items-center" key={`${node.type}:${node.id}`}>
                    <button
                      type="button"
                      className="flex w-full min-w-0 items-center gap-3 rounded-lg px-2 py-3 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={() => (node.expandable ? openNode(node) : onPlay(node))}
                    >
                      <Artwork
                        src={artworkSrc(player.id, familyId, node.artworkUrl)}
                        className="size-10 shrink-0 rounded object-cover"
                      >
                        <div className="size-10 shrink-0 rounded bg-muted" />
                      </Artwork>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{node.title}</span>
                        {native && here?.query && KINDS.some((kind) => kind === node.type) && (
                          <span className="block text-xs text-muted-foreground">
                            {t(`kinds.${node.type as (typeof KINDS)[number]}`)}
                          </span>
                        )}
                      </span>
                      {node.expandable ? (
                        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                      ) : (
                        <Play className="size-4 shrink-0 text-muted-foreground" />
                      )}
                    </button>
                    {native && (
                      <Button
                        size="icon"
                        className="shrink-0"
                        variant="ghost"
                        disabled={add.isPending}
                        aria-label={t("enqueue")}
                        onClick={() => add.mutate(node.id)}
                      >
                        <Plus />
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {native && !loading && !failed && (
              <div className="flex gap-2">
                {!!here?.offset && (
                  <Button onClick={() => show({ ...here, offset: here.offset! - 50 })}>
                    {t("browseBack")}
                  </Button>
                )}
                {more && (
                  <Button
                    onClick={() => show({ ...here, title: t("library"), offset: (here?.offset ?? 0) + 50 })}
                  >
                    {t("more")}
                  </Button>
                )}
              </div>
            )}
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
