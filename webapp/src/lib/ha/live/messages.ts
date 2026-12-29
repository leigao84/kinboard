import type { HAEntity } from "@/types/home-assistant";

/*
  What the live connection to Home Assistant tells the screens, over
  GET /api/realtime. Types only: the browser reads these too.
*/

/** Where the server's reading stands: `link` is new with every connection, `seq` counts its messages. */
export interface HaLivePosition {
  link: string;
  seq: number;
}

/** Whether changes arrive by themselves. While they do not, the screens ask as they always did. */
export type HaLiveStatus = ({ up: true } & HaLivePosition) | { up: false };

/** The entities of this family's screens that changed, and only those. */
export interface HaLiveDelta extends HaLivePosition {
  entities: HAEntity[];
  /** Entities Home Assistant no longer has. */
  removed: string[];
  /** When, ISO. */
  at: string;
}
