"use client";

import { onDemand } from "@/components/on-demand-part";
import { OnDemandModule } from "@/lib/on-demand";

/**
 * What is behind a tap on a player: a device's own library, Music Assistant's
 * picker with the queue, and the choice of speakers. Drawn closed with the
 * card, so the code is fetched right after it and is there by the time of a
 * tap, without being in the first load of Home.
 */
const later = { reloadWhenGone: false };

export const MediaBrowseSheet = onDemand(
  new OnDemandModule(() => import("./browse-sheet").then((m) => m.MediaBrowseSheet), later),
);
export const MusicPicker = onDemand(new OnDemandModule(() => import("./music-picker").then((m) => m.MusicPicker), later));
export const SpeakersDialog = onDemand(
  new OnDemandModule(() => import("./speakers-dialog").then((m) => m.SpeakersDialog), later),
);
