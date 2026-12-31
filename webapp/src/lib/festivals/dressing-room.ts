/**
 * Which of Home's cards have room at their top for dressing that hangs over
 * the card's face (Christmas's icicles, `s.padded` in kit.ts): measured, not
 * guessed from a class. A card whose first text, picture or control starts
 * DRESS_ROOM_PX or more below its top edge gets `data-dress-room`; one with
 * content right at its edge (a camera, a photo, a card that is one big
 * button or link) does not, and gets only what stays in the gap.
 */

/**
 * The cards dressing hangs on: kit.ts's CARDS, before the festival scoping.
 * Today's Home's grid, and a designed Home's frames, one lying over each card
 * (components/layouts/festival-layer.tsx).
 */
export const DRESSED_CARDS = ":is(.festival-grid > :not(button):not(.overflow-hidden), .festival-layer > *)";

/** A box's card on a designed Home: HomeCard and HomeSetUp (home-widgets/frame.tsx). */
export const CARD_FACE = "[data-home-card], [data-set-up]";

/** What `card` shows: itself, or for a designed Home's empty frame the card under it. */
function faceOf(card: Element): Element {
  const id = card.getAttribute("data-dresses");
  return (id !== null && document.querySelector(`[data-layout-id="${CSS.escape(id)}"] :is(${CARD_FACE})`)) || card;
}

/**
 * Room a card needs above its content, in CSS px from its top edge: the
 * icicles reach 5.25px under the band's underside, which sits at most a 2px
 * border into the card, and a few pixels' margin on top of that.
 */
export const DRESS_ROOM_PX = 12;

/** What counts as content: what a reader sees or a finger presses. */
const CONTENT = "img, svg, video, canvas, iframe, input, select, textarea, button, a, [role=button], [role=img], h1, h2, h3, h4, h5, h6, p, li";

/** How far below `card`'s top edge its first content starts, in CSS px; Infinity when it has none. */
export function contentTop(card: Element): number {
  const top = card.getBoundingClientRect().top;
  let first = Infinity;
  for (const el of Array.from(card.querySelectorAll("*"))) {
    const own = el.matches(CONTENT) || Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent ?? "").trim() !== "");
    if (!own) continue;
    const r = el.getBoundingClientRect();
    // Screen-reader-only text is a 1px box clipped to nothing.
    if (r.width <= 1 || r.height <= 1) continue;
    first = Math.min(first, r.top - top);
  }
  return first;
}

/**
 * Marks every dressed card in `root` with `data-dress-room` when its content
 * leaves room for it. A designed Home's frame also gets the room itself,
 * `--dress-room`, in px from inside the border: its cards' padding follows
 * the screen, so a drawing that stands in front of the face (St Nicholas's
 * boot) is made smaller to end above the content.
 */
export function markDressRoom(root: ParentNode = document): void {
  for (const card of Array.from(root.querySelectorAll(DRESSED_CARDS))) {
    const face = faceOf(card);
    const room = contentTop(face);
    const roomy = room >= DRESS_ROOM_PX;
    if (card.hasAttribute("data-dress-room") !== roomy) card.toggleAttribute("data-dress-room", roomy);
    if (face === card) continue;
    const px = Number.isFinite(room) ? `${Math.max(0, Math.floor(room - 1))}px` : "";
    const style = (card as HTMLElement).style;
    if (style.getPropertyValue("--dress-room") !== px) style.setProperty("--dress-room", px);
  }
}

/**
 * Keeps the marks while a festival is shown: on cards added or removed and
 * on any card changing size (content loading in). Returns the stop.
 */
export function watchDressRoom(): () => void {
  let frame = 0;
  const schedule = () => {
    if (!frame) frame = window.requestAnimationFrame(() => {
      frame = 0;
      markDressRoom();
      for (const card of Array.from(document.querySelectorAll(DRESSED_CARDS))) sizes.observe(faceOf(card));
    });
  };
  const sizes = new ResizeObserver(schedule);
  // Child lists only: a ticking number replaces its text in place, which needs no new measurement.
  const tree = new MutationObserver(schedule);
  tree.observe(document.body, { childList: true, subtree: true });
  schedule();
  return () => {
    window.cancelAnimationFrame(frame);
    sizes.disconnect();
    tree.disconnect();
    for (const card of Array.from(document.querySelectorAll("[data-dress-room]"))) card.removeAttribute("data-dress-room");
  };
}
