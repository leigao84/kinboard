"use client";

import { useRef, useState } from "react";
import { Disc3, EllipsisVertical, Heart, HeartOff, ListEnd, ListStart, Play, UserRound, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import type { MusicNode } from "@/plugins/media/types";
import { useMusicPicker } from "./music-context";
import { Cover } from "./music-cover";

interface Action {
  icon: LucideIcon;
  label: string;
  run: () => void;
  /** Leads to another page: done once the menu has closed, which would take the focus back. */
  leaves?: boolean;
}

export interface MenuPlace {
  /** The album or artist whose page the row is on: it is open already. */
  within?: string;
  /** On the item's own page, which has buttons for playing and the heart. */
  ownPage?: boolean;
  /** The song that plays: there is nothing to start or line up. */
  playing?: boolean;
}

function useActions(node: MusicNode, { within, ownPage, playing }: MenuPlace, from: () => HTMLElement | null): Action[] {
  const t = useTranslations("media");
  const { canQueue, start, favorite, openView } = useMusicPicker();
  const actions: Action[] = [];
  if (node.playable && !playing) {
    if (!ownPage) actions.push({ icon: Play, label: t("playNow"), run: () => start(node, { mode: "now" }) });
    if (canQueue) {
      actions.push({ icon: ListStart, label: t("playNext"), run: () => start(node, { mode: "next" }) });
      actions.push({ icon: ListEnd, label: t("playLast"), run: () => start(node, { mode: "end" }) });
    }
  }
  if (node.favorite !== undefined && !ownPage) {
    const on = !node.favorite;
    actions.push({ icon: on ? Heart : HeartOff, label: on ? t("addFavorite") : t("removeFavorite"), run: () => favorite(node, on) });
  }
  const { albumId, artistId } = node;
  if (albumId && albumId !== within && node.type === "track")
    actions.push({
      icon: Disc3,
      label: t("openAlbum"),
      leaves: true,
      run: () =>
        openView({ kind: "item", node: { id: albumId, type: "album", title: node.album ?? "", artist: node.artist, artworkUrl: node.artworkUrl } }, from()),
    });
  if (artistId && artistId !== within && node.type !== "artist")
    actions.push({
      icon: UserRound,
      label: t("openArtist"),
      leaves: true,
      run: () => openView({ kind: "item", node: { id: artistId, type: "artist", title: node.artist ?? "" } }, from()),
    });
  return actions;
}

/** The three dots: everything but the tap on the row itself. Beside the row, on a phone from the bottom edge. */
export function MusicMenu({ node, ...place }: MenuPlace & { node: MusicNode }) {
  const t = useTranslations("media");
  const { phone } = useMusicPicker();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const next = useRef<(() => void) | null>(null);
  const actions = useActions(node, place, () => trigger.current);
  if (!actions.length) return null;

  const pick = (action: Action) => {
    if (action.leaves) next.current = action.run;
    else action.run();
  };
  const closed = (event: Event) => {
    event.preventDefault();
    const leave = next.current;
    next.current = null;
    if (leave) leave();
    else trigger.current?.focus({ preventScroll: true });
  };
  const button = (
    <Button ref={trigger} variant="ghost" size="icon" className="shrink-0 rounded-xl [&_svg]:size-5" aria-label={t("menuFor", { name: node.title })}>
      <EllipsisVertical aria-hidden="true" />
    </Button>
  );
  const cover = <Cover node={node} className="size-[3.25rem] rounded-[0.625rem]" />;
  const title = "line-clamp-2 font-sans text-base font-semibold leading-tight [overflow-wrap:anywhere]";

  if (phone)
    return (
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>{button}</SheetTrigger>
        <SheetContent
          side="bottom"
          overlayClassName="bg-black/40"
          className="rounded-t-2xl bg-card p-3 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))]"
          {...(node.artist ? {} : { "aria-describedby": undefined })}
          onCloseAutoFocus={closed}
        >
          <SheetHeader className="flex-row items-center gap-3 space-y-0 border-b border-border p-2 pb-3 pr-12 text-left">
            {cover}
            <div className="min-w-0 flex-1">
              <SheetTitle className={title}>{node.title}</SheetTitle>
              {node.artist && <SheetDescription className="truncate">{node.artist}</SheetDescription>}
            </div>
          </SheetHeader>
          <div className="mt-1.5 flex flex-col">
            {actions.map((action) => (
              <Button
                key={action.label}
                variant="ghost"
                className="h-auto min-h-[3.125rem] justify-start gap-3.5 whitespace-normal px-2.5 text-left text-base font-normal [&_svg]:size-5"
                onClick={() => {
                  pick(action);
                  setOpen(false);
                }}
              >
                <action.icon aria-hidden="true" />
                {action.label}
              </Button>
            ))}
          </div>
        </SheetContent>
      </Sheet>
    );

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 max-w-[calc(100vw-2rem)] rounded-2xl bg-card p-2" onCloseAutoFocus={closed}>
        <DropdownMenuLabel className="flex items-center gap-3 pb-3 font-normal">
          {cover}
          <span className="min-w-0 flex-1">
            <span className={title}>{node.title}</span>
            {node.artist && <span className="block truncate text-sm text-muted-foreground">{node.artist}</span>}
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator className="mx-0 mb-1.5 mt-0 bg-border" />
        {actions.map((action) => (
          <DropdownMenuItem
            key={action.label}
            className="min-h-[3.125rem] gap-3.5 rounded-xl px-2.5 text-base [&>svg]:size-5"
            onSelect={() => pick(action)}
          >
            <action.icon aria-hidden="true" />
            {action.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
