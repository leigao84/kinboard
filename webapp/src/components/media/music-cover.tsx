"use client";

import { Disc3, ListMusic, Music, Radio, UserRound } from "lucide-react";
import { cn } from "@/lib/utils";
import type { MusicNode } from "@/plugins/media/types";
import { Artwork } from "./artwork";
import { artworkSrc, largeArtwork } from "./artwork-src";
import { useMusicPicker } from "./music-context";

const SIGNS = { track: Music, album: Disc3, artist: UserRound, playlist: ListMusic, radio: Radio };

/** An item's cover, round for an artist, and a sign of its kind where there is none. `className` gives size and corners. */
export function Cover({
  node,
  large,
  className,
}: {
  node: Pick<MusicNode, "type" | "artworkUrl">;
  large?: boolean;
  className: string;
}) {
  const { player, familyId } = useMusicPicker();
  const Sign = SIGNS[node.type];
  const shape = cn("shrink-0", className, node.type === "artist" && "rounded-full");
  const url = large ? largeArtwork(node.artworkUrl) : node.artworkUrl;
  return (
    <Artwork src={artworkSrc(player.id, familyId, url)} className={cn("bg-muted object-cover", shape)}>
      <span className={cn("flex items-center justify-center bg-primary/10 text-primary-strong", shape)} aria-hidden="true">
        <Sign className="size-2/5" strokeWidth={1.75} />
      </span>
    </Artwork>
  );
}
