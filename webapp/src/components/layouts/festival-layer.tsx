"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useFestival } from "@/hooks/use-festival";
import { useMotion } from "@/hooks/use-motion";
import { CARD_FACE } from "@/lib/festivals/dressing-room";
import type { Grid } from "@/lib/layouts/grid";
import type { HomeLayoutItem } from "@/lib/layouts/types";
import { itemBox } from "./layout-grid";

/**
 * The festival's card dressing on a designed Home (RFC-020 §2.2, RFC-022
 * §3.4). A box and the card in it both clip what reaches past them, which is
 * what keeps a widget inside its box, so nothing can hang on them. Instead
 * an empty frame lies over every card, exactly as large, with the card's 1px
 * border (transparent) and no clipping, and the kits' CSS dresses the frames
 * as it dresses today's Home's cards: `.festival-layer`'s children are in
 * `s.cards`, the Tasks widget's is `s.tasks` (lib/festivals/dressing-room.ts).
 * The boxes themselves are not touched, so no size and no shrink step changes.
 *
 * Only over what has a card's face: the clock, the date, the greeting, the
 * members, the today strip and a photo have none. Read from the page, since
 * a widget may draw its card only once its data is there.
 */
export function FestivalLayer({ grid, items }: { grid: Grid; items: HomeLayoutItem[] }) {
  const festival = useFestival();
  const motion = useMotion();
  if (!festival?.kit.dressing || motion === "off") return null;
  return <Frames grid={grid} items={items} />;
}

function Frames({ grid, items }: { grid: Grid; items: HomeLayoutItem[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [faces, setFaces] = useState("");
  // Row by row, so what a kit alternates card to card does so across the screen whatever order the boxes were placed in.
  const inOrder = useMemo(() => [...items].sort((a, b) => a.y - b.y || a.x - b.x), [items]);

  useLayoutEffect(() => {
    const home = ref.current?.parentElement;
    if (!home) return;
    const read = () => {
      const boxes = Array.from(home.querySelectorAll<HTMLElement>("[data-layout-id]"));
      setFaces(JSON.stringify(boxes.filter((box) => box.querySelector(CARD_FACE)).map((box) => box.dataset.layoutId)));
    };
    read();
    const tree = new MutationObserver(read);
    tree.observe(home, { childList: true, subtree: true });
    return () => tree.disconnect();
  }, [items]);

  const dressed = useMemo(() => new Set<string>(faces ? JSON.parse(faces) : []), [faces]);
  return (
    <div ref={ref} className="festival-layer pointer-events-none absolute inset-0" aria-hidden="true" data-testid="festival-layer">
      {inOrder
        .filter((item) => dressed.has(item.id))
        .map((item) => (
          <div
            key={item.id}
            data-dresses={item.id}
            className={item.widget === "tasks" ? "festival-tasks" : undefined}
            style={{ position: "absolute", ...itemBox(item, grid), border: "1px solid transparent" }}
          />
        ))}
    </div>
  );
}
