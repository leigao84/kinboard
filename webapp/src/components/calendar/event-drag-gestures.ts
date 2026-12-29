import { parseISO } from "date-fns";
import { changeHeld, heldEvent, type HeldEvent } from "@/components/calendar/event-drag-store";
import type { DragHours } from "@/components/calendar/grid-drag";
import { daysBetween, minuteOfDay, moveTo, resizeTo, shiftDays, spanMinutes, stepMinutes, type DragKind, type Span } from "@/lib/calendar-drag";
import { toLocalDateKey } from "@/lib/local-date";

/**
 * Pointer, touch and keys on the calendar grid, turned into the place an
 * event is held over. What it means to pick up, drop and put back is the
 * layer's (event-drag.tsx); this only reads the input and the grid's boxes.
 *
 * Touch is read from touch events, not pointer events: a finger that has held
 * an event must stop the page from scrolling under it, and only a touchmove
 * can still say so once the touch has begun.
 */

/** How long a finger rests on an event before it lifts, and how far it may stray meanwhile. */
export const HOLD_MS = 350;
const HOLD_SLOP = 8;
const MOUSE_SLOP = 5;
/** An event that is already lifted follows sooner. */
const LIFTED_SLOP = 4;
/** The part at the edges where the view scrolls, and where it moves on. */
const SCROLL_ZONE = 40;
const TURN_ZONE = 16;
/**
 * How far towards an edge the pointer must have gone for it to count: an event
 * taken hold of right under the day headers can be carried sideways without
 * the hours running away.
 */
const TOWARDS = 8;
/** Further out than this the pointer is over something else, not at the edge. */
const OUTSIDE = 60;
const FIRST_TURN_MS = 700;
const NEXT_TURN_MS = 900;
const EXTEND_MS = 500;

export interface GestureActions {
  /** Picks the event up; false when it stays (the reason has been said). */
  lift: (id: string, how: Pick<HeldEvent, "mode" | "kind" | "by" | "phase">) => boolean;
  moveTo: (span: Span, edge: HeldEvent["edge"]) => void;
  drop: () => void;
  /** Puts it back where it was. */
  putBack: () => void;
  /** Lays a lifted event down again, unchanged. */
  release: () => void;
  turn: (direction: 1 | -1) => void;
  showDay: (day: Date) => void;
  setHours: (hours: DragHours) => void;
  /** Where the pointer is, for what is drawn at it. */
  pointerAt: (x: number, y: number) => void;
}

const within = (n: number, min: number, max: number) => n >= min && n < max;

/** The hour grid as it is drawn now. */
function timeGrid(root: HTMLElement) {
  const grid = root.querySelector<HTMLElement>("[data-time-grid]");
  if (!grid) return null;
  const columns = [...grid.querySelectorAll<HTMLElement>("[data-day-column]")];
  const box = columns[0].getBoundingClientRect();
  const hours: DragHours = { start: Number(grid.dataset.startHour), end: Number(grid.dataset.endHour), height: Number(grid.dataset.hourHeight) };
  return { columns, hours, minuteAt: (y: number) => (hours.start + (y - box.top) / hours.height) * 60 };
}

/** The column under x, or the nearest one. */
function columnAt(columns: HTMLElement[], x: number): HTMLElement {
  const first = columns[0].getBoundingClientRect();
  if (x < first.left) return columns[0];
  return columns.find((c) => x < c.getBoundingClientRect().right) ?? columns[columns.length - 1];
}

/** The day under the pointer in the month, or in the week's all-day row by the column alone. */
function dayAt(root: HTMLElement, x: number, y: number): string | null {
  const week = !!root.querySelector("[data-time-grid]");
  const cells = [...root.querySelectorAll<HTMLElement>("[data-drop-day]")];
  const hit = cells.find((cell) => {
    const box = cell.getBoundingClientRect();
    return within(x, box.left, box.right) && (week || within(y, box.top, box.bottom));
  });
  return hit?.dataset.dropDay ?? null;
}

export function listenForDrags(root: HTMLElement, actions: GestureActions): () => void {
  /** The finger or button that is down on an event, held or about to be. */
  let press: {
    target: EventTarget;
    x: number;
    y: number;
    by: "mouse" | "touch";
    id: string | null;
    kind: DragKind;
    mode: HeldEvent["mode"];
    /** Where on the event it was taken: the minute of the grid, or the day. */
    minute: number;
    day: string | null;
    before: Span | null;
    /** Picked up, or refused: either way the click that follows is not a tap. */
    taken: "held" | "refused" | null;
    timer?: ReturnType<typeof setTimeout>;
  } | null = null;
  let frame = 0;
  let last = { x: 0, y: 0 };
  let turnAt = 0;
  let extendAt = 0;

  const endPress = () => {
    clearTimeout(press?.timer);
    cancelAnimationFrame(frame);
    frame = 0;
    press = null;
  };

  const begin = (target: EventTarget | null, x: number, y: number, by: "mouse" | "touch") => {
    if (!(target instanceof Element)) return false;
    const base = { target, x, y, by, minute: timeGrid(root)?.minuteAt(y) ?? 0, before: null, taken: null };
    const ghost = target.closest("[data-drag-ghost]");
    if (ghost && heldEvent()?.phase === "resting") {
      const grip = target.closest<HTMLElement>("[data-grip]")?.dataset.grip;
      press = { ...base, id: null, kind: grip === "start" || grip === "end" ? grip : "move", mode: "time", day: null };
      return true;
    }
    const el = target.closest<HTMLElement>("[data-event-id]");
    if (!el || !root.contains(el) || heldEvent()?.phase === "moving") return false;
    const inGrid = !!el.closest("[data-time-grid]");
    const box = el.getBoundingClientRect();
    // A mouse takes the lower edge; a finger gets handles once the event is lifted.
    const atEdge = by === "mouse" && inGrid && y > box.bottom - Math.min(8, box.height / 4);
    press = {
      ...base,
      id: el.dataset.eventId!,
      kind: atEdge ? "end" : "move",
      mode: inGrid ? "time" : "day",
      day: el.closest<HTMLElement>("[data-drop-day]")?.dataset.dropDay ?? null,
    };
    return true;
  };

  const lift = (phase: "lifted" | "moving") => {
    if (!press) return;
    if (press.id !== null) press.taken = actions.lift(press.id, { mode: press.mode, kind: press.kind, by: press.by, phase }) ? "held" : "refused";
    else {
      changeHeld({ kind: press.kind, phase });
      press.taken = "held";
    }
    press.before = heldEvent()?.span ?? null;
  };

  const follow = (x: number, y: number) => {
    const held = heldEvent();
    if (!press?.before || !held) return;
    last = { x, y };
    actions.pointerAt(x, y);
    if (press.mode === "day") {
      const day = dayAt(root, x, y);
      // Over nothing it would land on: back to where it was.
      const days = day && press.day ? daysBetween(parseISO(press.day), parseISO(day)) : 0;
      actions.moveTo(shiftDays(press.before, days), edgeAt(x));
      return;
    }
    const grid = timeGrid(root);
    if (!grid) return;
    const delta = grid.minuteAt(y) - press.minute;
    const span =
      press.kind === "move"
        ? moveTo(press.before, parseISO(columnAt(grid.columns, x).dataset.dayColumn!), delta)
        : resizeTo(press.before, press.kind, delta);
    actions.moveTo(span, press.kind === "move" ? edgeAt(x) : null);
  };

  /** The week's box that is seen: between the hour column and the right edge. */
  const seen = () => {
    const scroller = root.querySelector<HTMLElement>("[data-week-scroller]");
    if (!scroller) return null;
    const box = scroller.getBoundingClientRect();
    const gutter = scroller.querySelector("[data-hour-gutter]")?.getBoundingClientRect();
    const head = scroller.querySelector("[data-week-head]")?.getBoundingClientRect();
    return {
      scroller,
      left: gutter?.right ?? box.left,
      outerLeft: box.left,
      right: Math.min(box.right, window.innerWidth),
      top: head?.bottom ?? box.top,
      bottom: Math.min(box.bottom, window.innerHeight),
    };
  };

  function edgeAt(x: number): HeldEvent["edge"] {
    const box = seen();
    if (!box || !press || Math.abs(x - press.x) < TOWARDS) return null;
    const pans = box.scroller.scrollWidth > box.scroller.clientWidth + 1;
    if (x > press.x && x > box.right - (pans ? SCROLL_ZONE : TURN_ZONE) && x < box.right + OUTSIDE) return "right";
    if (x < press.x && x < box.left && x > box.outerLeft - OUTSIDE) return "left";
    return null;
  }

  /** While the pointer rests at an edge: scroll, then turn the week or show more hours. */
  const atEdges = (time: number) => {
    frame = requestAnimationFrame(atEdges);
    const held = heldEvent();
    if (!press?.before || !held) return;
    const { x, y } = last;
    const box = seen();
    if (!box) {
      // The month is part of the page, and the page scrolls.
      const up = press.y - y > TOWARDS ? 64 - y : 0;
      const down = y - press.y > TOWARDS ? y - (window.innerHeight - 96) : 0;
      if (up > 0) window.scrollBy(0, -Math.min(12, 2 + up / 4));
      else if (down > 0) window.scrollBy(0, Math.min(12, 2 + down / 4));
      if (up > 0 || down > 0) follow(x, y);
      return;
    }
    const { scroller } = box;

    if (press.mode === "time") {
      const up = press.y - y > TOWARDS ? box.top + SCROLL_ZONE - y : 0;
      const down = y - press.y > TOWARDS ? y - (box.bottom - SCROLL_ZONE) : 0;
      if (up > 0 || down > 0) {
        const before = scroller.scrollTop;
        scroller.scrollTop += up > 0 ? -Math.min(7, 1 + up / 6) : Math.min(7, 1 + down / 6);
        const stuck = Math.abs(scroller.scrollTop - before) < 1;
        const hours = timeGrid(root)?.hours;
        const more = up > SCROLL_ZONE - TURN_ZONE ? -1 : down > SCROLL_ZONE - TURN_ZONE ? 1 : 0;
        if (stuck && hours && more !== 0 && (more < 0 ? hours.start > 0 : hours.end < 24)) {
          extendAt ||= time + EXTEND_MS;
          if (time >= extendAt) {
            extendAt = time + EXTEND_MS;
            actions.setHours(more < 0 ? { ...hours, start: hours.start - 1 } : { ...hours, end: hours.end + 1 });
          }
        } else extendAt = 0;
        if (!stuck) follow(x, y);
      } else extendAt = 0;
    }

    const edge = press.kind === "move" ? edgeAt(x) : null;
    if (!edge) {
      turnAt = 0;
      return;
    }
    const left = scroller.scrollLeft;
    const depth = edge === "right" ? x - (box.right - SCROLL_ZONE) : box.left - x;
    scroller.scrollLeft += (edge === "right" ? 1 : -1) * Math.min(4, 1 + depth / 10);
    if (Math.abs(scroller.scrollLeft - left) >= 1) {
      turnAt = 0;
      follow(x, y);
      return;
    }
    if (edge === "right" && x < box.right - TURN_ZONE) return;
    turnAt ||= time + FIRST_TURN_MS;
    if (time < turnAt) return;
    turnAt = time + NEXT_TURN_MS;
    actions.turn(edge === "right" ? 1 : -1);
    requestAnimationFrame(() => {
      // A phone goes on from the side the new week comes in on.
      const now = seen()?.scroller;
      if (now) now.scrollLeft = edge === "right" ? 0 : now.scrollWidth;
      follow(last.x, last.y);
    });
  };

  const startMoving = (x: number, y: number) => {
    changeHeld({ phase: "moving" });
    turnAt = extendAt = 0;
    follow(x, y);
    if (!frame) frame = requestAnimationFrame(atEdges);
  };

  // --- mouse -----------------------------------------------------------
  const swallowClick = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };
  const mouseMove = (e: PointerEvent) => {
    if (!press || e.pointerType !== "mouse") return;
    // Let go outside the window.
    if (e.buttons === 0) return cancel();
    if (!press.taken) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < MOUSE_SLOP) return;
      lift("moving");
      if (press.taken === "held") {
        window.getSelection()?.removeAllRanges();
        startMoving(e.clientX, e.clientY);
      }
      return;
    }
    if (press.taken === "held") follow(e.clientX, e.clientY);
  };
  const stopMouse = () => {
    window.removeEventListener("pointermove", mouseMove);
    window.removeEventListener("pointerup", mouseUp);
    window.removeEventListener("pointercancel", cancel);
  };
  function mouseUp() {
    const taken = press?.taken;
    stopMouse();
    endPress();
    if (!taken) return;
    // The click that belongs to this release, and no later one.
    window.addEventListener("click", swallowClick, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", swallowClick, { capture: true }), 50);
    if (taken === "held" && heldEvent()) actions.drop();
  }
  const pointerDown = (e: PointerEvent) => {
    if (e.pointerType !== "mouse" || e.button !== 0 || !begin(e.target, e.clientX, e.clientY, "mouse")) return;
    window.addEventListener("pointermove", mouseMove);
    window.addEventListener("pointerup", mouseUp);
    window.addEventListener("pointercancel", cancel);
  };

  // --- touch -----------------------------------------------------------
  const touchMove = (e: TouchEvent) => {
    if (!press || press.by !== "touch") return;
    const { clientX: x, clientY: y } = e.touches[0];
    const strayed = Math.hypot(x - press.x, y - press.y);
    if (press.taken) {
      if (e.cancelable) e.preventDefault();
      if (press.taken !== "held") return;
      if (heldEvent()?.phase === "moving") follow(x, y);
      else if (strayed > LIFTED_SLOP) startMoving(x, y);
      return;
    }
    if (press.id === null) {
      // On the lifted event or a handle: it is up already.
      if (e.cancelable) e.preventDefault();
      if (strayed > LIFTED_SLOP) {
        lift("moving");
        startMoving(x, y);
      }
    } else if (strayed > HOLD_SLOP) stopTouch(); // a scroll or a swipe
  };
  const touchEnd = (e: TouchEvent) => {
    if (!press || press.by !== "touch") return;
    const { taken, mode } = press;
    stopTouch();
    if (!taken) return; // a tap: its click opens the event
    if (e.cancelable) e.preventDefault();
    if (taken !== "held" || !heldEvent()) return;
    if (heldEvent()?.phase === "moving") actions.drop();
    else if (mode === "time") changeHeld({ phase: "resting" });
    else actions.release();
  };
  const touchCancel = () => cancel();
  /*
    The events of a touch go to the element it began on, wherever the finger
    is by now, and stay there when that element is gone: the week has turned
    and the event is no longer in it. So it is listened to itself.
  */
  let touched: EventTarget | null = null;
  const stopTouch = () => {
    touched?.removeEventListener("touchmove", detachedMove as EventListener);
    touched?.removeEventListener("touchend", detachedEnd as EventListener);
    touched?.removeEventListener("touchcancel", detachedCancel);
    touched = null;
    endPress();
  };
  const detached = () => !(touched instanceof Node && root.contains(touched));
  const detachedMove = (e: TouchEvent) => detached() && touchMove(e);
  const detachedEnd = (e: TouchEvent) => detached() && touchEnd(e);
  const detachedCancel = () => detached() && touchCancel();
  const touchStart = (e: TouchEvent) => {
    if (e.touches.length !== 1) return void (press && cancel());
    const { clientX, clientY } = e.touches[0];
    if (!begin(e.target, clientX, clientY, "touch")) return;
    touched = e.target;
    touched?.addEventListener("touchmove", detachedMove as EventListener, { passive: false });
    touched?.addEventListener("touchend", detachedEnd as EventListener, { passive: false });
    touched?.addEventListener("touchcancel", detachedCancel);
    if (press!.id !== null) {
      press!.timer = setTimeout(() => lift("lifted"), HOLD_MS);
    }
  };
  // A long press opens the browser's own menu, which ends the touch.
  const contextMenu = (e: Event) => {
    if (press?.by === "touch") e.preventDefault();
  };

  function cancel() {
    const held = press?.taken === "held";
    stopMouse();
    stopTouch();
    if (held && heldEvent()) actions.putBack();
  }

  // --- keys ------------------------------------------------------------
  const keyed = (e: KeyboardEvent): { days: number; minutes: 0 | 1 | -1; length: 0 | 1 | -1 } | null => {
    if (e.ctrlKey || e.altKey || e.metaKey) return null;
    if (e.shiftKey && e.key.startsWith("Arrow")) {
      return {
        days: e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0,
        minutes: e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0,
        length: 0,
      };
    }
    if (e.key === "+" || e.key === "=") return { days: 0, minutes: 0, length: 1 };
    if (e.key === "-" || e.key === "_") return { days: 0, minutes: 0, length: -1 };
    return null;
  };

  const step = ({ days, minutes, length }: NonNullable<ReturnType<typeof keyed>>) => {
    const held = heldEvent()!;
    const { span } = held;
    let next = span;
    if (held.mode === "day") {
      const month = !root.querySelector("[data-time-grid]");
      next = shiftDays(span, days + (month ? minutes * 7 : 0));
    } else if (length !== 0) {
      next = resizeTo(span, "end", stepMinutes(minuteOfDay(span.start) + spanMinutes(span), length));
    } else {
      const day = shiftDays(span, days).start;
      next = moveTo(span, day, minutes === 0 ? 0 : stepMinutes(minuteOfDay(span.start), minutes));
    }
    const key = toLocalDateKey(next.start);
    if (!root.querySelector(`[data-day-column="${key}"],[data-drop-day="${key}"]`)) actions.showDay(next.start);
    const hours = held.mode === "time" ? timeGrid(root)?.hours : null;
    if (hours) {
      const from = Math.floor(minuteOfDay(next.start) / 60);
      const to = Math.ceil((minuteOfDay(next.start) + spanMinutes(next)) / 60);
      if (from < hours.start || to > hours.end) actions.setHours({ ...hours, start: Math.min(from, hours.start), end: Math.max(to, hours.end) });
    }
    changeHeld({ kind: length !== 0 ? "end" : "move" });
    actions.moveTo(next, null);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const held = heldEvent();
    if (held && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (held.phase === "resting") actions.release();
      else {
        const taken = press?.taken;
        cancel();
        if (!taken) actions.putBack();
      }
      return;
    }
    if (held?.by === "keys") {
      const keys = keyed(e);
      if (e.key === "Tab") return actions.putBack();
      if (keys) step(keys);
      else if (e.key === "Enter") actions.drop();
      else if (!e.key.startsWith("Arrow") && e.key !== " ") return;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (held || !(e.target instanceof Element)) return;
    const el = e.target.closest<HTMLElement>("[data-event-id]");
    const keys = keyed(e);
    if (!el || !root.contains(el) || !keys) return;
    const mode = el.closest("[data-time-grid]") ? "time" : "day";
    if (mode === "day" && keys.length !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (actions.lift(el.dataset.eventId!, { mode, kind: "move", by: "keys", phase: "moving" })) step(keys);
  };

  /** A press anywhere else lays the event down. */
  const elsewhere = (e: PointerEvent) => {
    const held = heldEvent();
    if (!held || press || (e.target instanceof Element && e.target.closest("[data-drag-ghost]"))) return;
    if (held.phase === "resting") actions.release();
    else if (held.by === "keys") actions.putBack();
  };
  const hidden = () => {
    if (document.hidden) cancel();
  };

  window.addEventListener("pointerdown", elsewhere, true);
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("blur", cancel);
  document.addEventListener("visibilitychange", hidden);
  root.addEventListener("pointerdown", pointerDown);
  root.addEventListener("touchstart", touchStart, { passive: true });
  root.addEventListener("touchmove", touchMove, { passive: false });
  root.addEventListener("touchend", touchEnd, { passive: false });
  root.addEventListener("touchcancel", touchCancel);
  root.addEventListener("contextmenu", contextMenu);
  return () => {
    stopMouse();
    stopTouch();
    window.removeEventListener("pointerdown", elsewhere, true);
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("blur", cancel);
    document.removeEventListener("visibilitychange", hidden);
    root.removeEventListener("pointerdown", pointerDown);
    root.removeEventListener("touchstart", touchStart);
    root.removeEventListener("touchmove", touchMove);
    root.removeEventListener("touchend", touchEnd);
    root.removeEventListener("touchcancel", touchCancel);
    root.removeEventListener("contextmenu", contextMenu);
  };
}
