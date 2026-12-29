"use client";

import { onDemand } from "@/components/on-demand-part";
import { OnDemandModule } from "@/lib/on-demand";

/**
 * The library and the queue behind a tap on a player. Drawn closed with the
 * card, so the code is fetched right after it and is there by the time of a
 * tap, without being in the first load of Home.
 */
const browseSheet = new OnDemandModule(() => import("./browse-sheet").then((m) => m.MediaBrowseSheet), {
  reloadWhenGone: false,
});

export const MediaBrowseSheet = onDemand(browseSheet);
