"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, Lock, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { changeHeld, heldEvent, hold, useHeldEvent, type HeldEvent } from "@/components/calendar/event-drag-store";
import { listenForDrags, type GestureActions } from "@/components/calendar/event-drag-gestures";
import type { DragHours } from "@/components/calendar/grid-drag";
import { EventPill } from "@/components/event-pill";
import type { FamilyTime } from "@/hooks/use-family-time";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { useMoveEvent, type AskScope } from "@/hooks/use-move-event";
import { useMotion } from "@/hooks/use-motion";
import type { EventWithCalendar } from "@/hooks/use-queries";
import { useTimeFormat } from "@/hooks/use-time-format";
import { clashOf, daysBetween, minuteOfDay, onFamilyClock, sameSpan, spanMinutes, type Span } from "@/lib/calendar-drag";
import { lastCoveredInstant, type CalendarEvent } from "@/lib/calendar-event";
import { whyItStays } from "@/lib/calendar-moves";
import type { WritableCalendar } from "@/lib/calendar-write-mode";
import { formatDay } from "@/lib/format-day";
import { toLocalDateKey } from "@/lib/local-date";
import { personStrongTint, personText } from "@/lib/person-color";

/** The week or month on screen, and the day picked in it. */
export interface CalendarPlace {
  currentDate: Date;
  selectedDate: Date | null;
}

export interface EventDragLayerProps {
  /** The box around the grid as it is now: turning a kitchen screen makes a new one. */
  root: HTMLDivElement | null;
  /** Every event of the range, also those a filter hides: they can still clash. */
  events: CalendarEvent[];
  rows: EventWithCalendar[] | undefined;
  /** What the grid draws, birthdays included. */
  shown: CalendarEvent[];
  calendars: (WritableCalendar & { name: string })[] | undefined;
  people: { id: string; name: string }[] | undefined;
  familyTime: FamilyTime;
  place: CalendarPlace;
  onPlace: (place: CalendarPlace) => void;
  onTurn: (direction: 1 | -1) => void;
  onOpen: (event: CalendarEvent) => void;
  askScope: AskScope;
  setHours: (hours: DragHours | null) => void;
  setHeld: (held: boolean) => void;
  /** Events still on their way to a new place. */
  pending: ReadonlyMap<string, CalendarEvent>;
  showAt: (event: CalendarEvent) => void;
  showSaved: (event: CalendarEvent) => void;
}

const FLOATING = "rounded-xl border border-border bg-popover text-foreground shadow-[0_6px_22px_rgb(var(--shadow-rgb)/0.22)]";

/** The hour grid's numbers, as WeekView writes them on it. */
function drawnHours(root: HTMLElement | null): DragHours | null {
  const grid = root?.querySelector<HTMLElement>("[data-time-grid]");
  return grid ? { start: Number(grid.dataset.startHour), end: Number(grid.dataset.endHour), height: Number(grid.dataset.hourHeight) } : null;
}

/** How the calendar looks while an event is held: its old place, its clash, the day it is over. */
function heldStyles(held: HeldEvent): string {
  const old = `[data-event-drag] [data-event-id="${held.event.id}"]`;
  const rules = [
    held.mode === "time"
      ? `${old}{opacity:.4!important;outline:1.5px dashed currentColor;background:transparent!important}`
      : `${old}{opacity:.35!important}`,
  ];
  // The name card a mouse or the focus brings up would lie under the event in hand.
  rules.push("[data-radix-popper-content-wrapper]:has([role=tooltip]){display:none}");
  if (held.clash) rules.push(`[data-event-drag] [data-event-id="${held.clash.id}"]{box-shadow:0 0 0 2px hsl(var(--warning))}`);
  if (held.phase === "moving" && held.by !== "keys") {
    rules.push(
      "[data-event-drag] [data-event-id]{pointer-events:none!important}",
      `html,html *{cursor:${held.kind === "move" ? "grabbing" : "ns-resize"}!important;user-select:none;-webkit-user-select:none}`,
    );
  }
  if (held.mode === "day" && held.phase === "moving") {
    const days = daysBetween(held.span.start, lastCoveredInstant(held.span));
    for (let i = 0; i <= days; i++) {
      const day = new Date(held.span.start.getFullYear(), held.span.start.getMonth(), held.span.start.getDate() + i);
      rules.push(`[data-event-drag] [data-drop-day="${toLocalDateKey(day)}"]{box-shadow:inset 0 0 0 2px hsl(var(--primary));background-color:hsl(var(--primary)/.1)}`);
    }
  }
  return rules.join("\n");
}

/** At rest: no text selection or callout under a long press, and the lower edge a mouse can pull. */
const GRID_STYLES = `
[data-event-drag] [data-event-id]{user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
@media (hover:hover) and (pointer:fine){
[data-event-drag] [data-time-grid] [data-can-move]:hover{box-shadow:0 0 0 2px hsl(var(--primary)),0 8px 24px rgb(var(--shadow-rgb)/.25)}
[data-event-drag] [data-time-grid] [data-can-move]::after{content:"";position:absolute;inset:auto 0 0;height:min(8px,25%);cursor:ns-resize}
[data-event-drag] [data-time-grid] [data-can-move]:hover::after{background:linear-gradient(hsl(var(--primary)),hsl(var(--primary))) center/32px 4px no-repeat}
}`;

/** The held event in the week's hour grid, drawn by the day it is over. */
export function DragColumn({ dayKey, index, startHour, hourHeight }: { dayKey: string; index: number; startHour: number; hourHeight: number }) {
  const held = useHeldEvent();
  if (!held || held.mode !== "time" || toLocalDateKey(held.span.start) !== dayKey) return null;
  return <HeldInGrid held={held} index={index} startHour={startHour} hourHeight={hourHeight} />;
}

function HeldInGrid({ held, index, startHour, hourHeight }: { held: HeldEvent; index: number; startHour: number; hourHeight: number }) {
  const t = useTranslations("calendar.drag");
  const { formatTime } = useTimeFormat();
  const motion = useMotion();
  const ref = useRef<HTMLDivElement>(null);
  const { event, span, by, phase, kind } = held;
  const top = (minuteOfDay(span.start) / 60 - startHour) * hourHeight;
  const height = Math.max((spanMinutes(span) / 60) * hourHeight, 24);
  const byKeys = by === "keys";
  // The keys move it out of sight, and into a column of another day: the focus goes along.
  useLayoutEffect(() => {
    if (!byKeys) return;
    ref.current?.focus({ preventScroll: true });
    ref.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [byKeys, top, height]);
  const grips = by === "touch" && (phase !== "moving" || kind !== "move") ? (["start", "end"] as const) : by === "mouse" && kind === "end" ? (["end"] as const) : [];
  // Each handle is 48px to the finger; on a short event it reaches outwards, so the middle can still be held.
  const inner = Math.min(24, height / 3);
  const label = `${event.title}, ${formatTime(span.start)} - ${formatTime(span.end)}`;
  return (
    <>
      {phase === "moving" && index > 0 && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-full z-[18] border-t-[1.5px] border-dashed border-primary/55"
          style={{ top: kind === "end" ? top + height : top, width: `${index * 100}%` }}
        />
      )}
      <div
        ref={ref}
        data-drag-ghost
        data-swipe-none
        role="button"
        tabIndex={-1}
        aria-label={byKeys ? t("moving", { title: event.title }) : label}
        onClick={phase === "resting" ? held.open : undefined}
        onKeyDown={(e) => {
          if (phase === "resting" && (e.key === "Enter" || e.key === " ")) held.open();
        }}
        className={`absolute z-[19] touch-none select-none rounded p-1 outline-none [-webkit-touch-callout:none] sm:p-1.5 ${
          phase === "lifted" && motion === "full" ? "scale-[1.04] transition-transform duration-150" : ""
        }`}
        style={{
          top,
          height,
          left: 2,
          width: "calc(100% - 4px)",
          scrollMargin: "7rem 1rem 3rem 5rem",
          background: `linear-gradient(${personStrongTint(event.color)}, ${personStrongTint(event.color)}), hsl(var(--card))`,
          borderLeft: `3px solid ${event.color}`,
          color: personText(event.color),
          boxShadow: byKeys
            ? "0 0 0 3px hsl(var(--ring)), 0 8px 24px rgb(var(--shadow-rgb) / 0.3)"
            : "0 0 0 2px hsl(var(--primary)), 0 8px 24px rgb(var(--shadow-rgb) / 0.35)",
        }}
      >
        <div className="h-full overflow-hidden">
          <p className="line-clamp-3 break-words text-xs font-semibold leading-tight [overflow-wrap:anywhere]">{event.title}</p>
          {height > 40 && (
            <p className="truncate text-3xs tabular-nums opacity-80">
              {formatTime(span.start)} - {formatTime(span.end)}
            </p>
          )}
        </div>
        {grips.map((grip) => (
          <div
            key={grip}
            data-grip={grip}
            aria-hidden="true"
            className="absolute left-1/2 h-12 w-full min-w-12 -translate-x-1/2 cursor-ns-resize"
            style={grip === "start" ? { top: inner - 48 } : { bottom: inner - 48 }}
          >
            <i
              className="absolute left-1/2 h-2 w-8 -translate-x-1/2 rounded-full border-2 border-card bg-primary"
              style={grip === "start" ? { bottom: inner - 4 } : { top: inner - 4 }}
            />
          </div>
        ))}
      </div>
    </>
  );
}

/** What the held event says about its new place. */
function useHeldText(held: HeldEvent | null, before: Span | null, people: EventDragLayerProps["people"]) {
  const t = useTranslations("calendar.drag");
  const intlLocale = useIntlLocale();
  const { formatTime } = useTimeFormat();
  if (!held || !before) return null;
  const { event, span, mode, kind, clash } = held;
  const times = { start: formatTime(span.start), end: formatTime(span.end) };
  const day = formatDay(span.start, intlLocale, "weekdayDayMonthLong");
  const minutes = spanMinutes(span);
  const length = [
    minutes >= 60 ? t("hours", { count: Math.floor(minutes / 60) }) : "",
    minutes % 60 > 0 || minutes < 60 ? t("minutes", { count: minutes % 60 }) : "",
  ].filter(Boolean).join(" ");
  const person = people?.find((p) => p.id === event.person_id)?.name;
  return {
    first: mode === "day" ? day : t("range", times),
    second: mode === "day" ? (event.allDay ? null : t("keepsTime", times)) : kind === "move" ? day : length,
    clash: clash && person ? t("clash", { name: person, time: formatTime(clash.start), title: clash.title }) : null,
  };
}

function KeyHints({ mode }: { mode: HeldEvent["mode"] }) {
  const t = useTranslations("calendar.drag");
  const key = "mr-1 inline-block min-w-[1.7rem] rounded-md border border-border bg-muted px-1.5 py-0.5 text-center font-sans text-sm font-semibold text-foreground";
  return (
    <div
      data-drag-keys
      className={`fixed bottom-[calc(var(--nav-spacing)+1rem)] left-1/2 z-[75] flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-wrap items-center gap-x-6 gap-y-2 px-5 py-2.5 text-muted-foreground ${FLOATING}`}
    >
      <span>
        <kbd className={key}>{t("keyShift")}</kbd>+ {["↑", "↓", "←", "→"].map((arrow) => <kbd key={arrow} className={key}>{arrow}</kbd>)}
        {t("keyMove")}
      </span>
      {mode === "time" && (
        <span>
          <kbd className={key}>+</kbd>
          <kbd className={key}>−</kbd>
          {t("keyLength")}
        </span>
      )}
      <span>
        <kbd className={key}>{t("keyEnter")}</kbd>
        {t("keySave")}
      </span>
      <span>
        <kbd className={key}>{t("keyEscape")}</kbd>
        {t("keyCancel")}
      </span>
    </div>
  );
}

/** Says why an event stays, and shows a lock on it for as long as that is read. */
function useStays(root: EventDragLayerProps["root"]) {
  const t = useTranslations("calendar.drag");
  const [lock, setLock] = useState<{ left: number; top: number } | null>(null);
  useEffect(() => {
    if (!lock) return;
    const gone = () => setLock(null);
    const timer = setTimeout(gone, 3000);
    window.addEventListener("scroll", gone, { capture: true, once: true });
    return () => {
      clearTimeout(timer);
      window.removeEventListener("scroll", gone, { capture: true });
    };
  }, [lock]);
  const say = (event: CalendarEvent, reason: NonNullable<ReturnType<typeof whyItStays>>) => {
    const calendar = event.calendar_name ?? "";
    toast(reason === "birthday" ? t("birthday") : t(reason, { calendar }), { id: "event-stays" });
    const box = root?.querySelector(`[data-event-id="${CSS.escape(event.id)}"]`)?.getBoundingClientRect();
    if (box) setLock({ left: box.right - 24, top: Math.max(box.top + 2, box.bottom - 24) });
  };
  const mark = lock && (
    <span data-drag-lock className="pointer-events-none fixed z-[20] rounded bg-card/80 p-0.5" style={lock}>
      <Lock className="size-4" aria-hidden="true" />
    </span>
  );
  return { say, mark };
}

/**
 * Moving events by hand on the calendar page: listens on the grid, draws what
 * floats over it, and saves where the event is dropped (use-move-event.ts).
 * The gestures themselves are in event-drag-gestures.ts.
 */
export function EventDragLayer(props: EventDragLayerProps) {
  const t = useTranslations("calendar.drag");
  const held = useHeldEvent();
  const [before, setBefore] = useState<Span | null>(null);
  const [said, setSaid] = useState("");
  const stays = useStays(props.root);
  const pill = useRef<HTMLDivElement>(null);
  const chip = useRef<HTMLDivElement>(null);
  const pointer = useRef({ x: 0, y: 0 });
  /** Where the page was when the event was picked up. */
  const home = useRef<CalendarPlace | null>(null);
  const focusOn = useRef<string | null>(null);

  const putDown = (homeAgain: boolean) => {
    const byKeys = heldEvent()?.by === "keys";
    if (byKeys) focusOn.current = heldEvent()!.event.id;
    hold(null);
    setBefore(null);
    props.setHours(null);
    props.setHeld(false);
    if (homeAgain && home.current && home.current.currentDate !== props.place.currentDate) props.onPlace(home.current);
  };

  const move = useMoveEvent({
    familyTime: props.familyTime,
    askScope: props.askScope,
    showAt: props.showAt,
    showSaved: props.showSaved,
    onSettled: (event, putBack) => {
      if (!putBack) return;
      if (home.current) props.onPlace(home.current);
      setSaid(t("putBack", { title: event.title }));
    },
  });

  // The listeners stay as long as the grid's box does and use what the last render knows.
  const latest = useRef<GestureActions>(null!);
  const actions: GestureActions = {
    lift: (id, how) => {
      const event = props.shown.find((e) => e.id === id);
      // One that is still being saved has no row to start from yet.
      if (!event || props.pending.has(id)) return false;
      const reason = whyItStays(event, props.calendars);
      const row = props.rows?.find((r) => r.id === id);
      if (reason || !row) {
        if (reason) stays.say(event, reason);
        return false;
      }
      const span = { start: event.start, end: event.end };
      home.current = props.place;
      setBefore(span);
      props.setHours(drawnHours(props.root));
      props.setHeld(true);
      const open = () => {
        latest.current.release();
        props.onOpen(event);
      };
      hold({ event, row, span, clash: null, edge: null, open, ...how });
      return true;
    },
    moveTo: (to, edge) => {
      const now = heldEvent();
      if (!now) return;
      const span = now.event.allDay ? to : onFamilyClock(to, props.familyTime);
      if (sameSpan(span, now.span) && edge === now.edge) return;
      changeHeld({ span, edge, clash: clashOf(props.events, now.event, span) });
    },
    drop: () => {
      const now = heldEvent();
      if (!now) return;
      const moved = !sameSpan(now.span, now.event);
      putDown(!moved);
      if (moved) move({ event: now.event, row: now.row, after: now.span });
    },
    putBack: () => {
      const now = heldEvent();
      if (now) setSaid(t("putBack", { title: now.event.title }));
      putDown(true);
    },
    release: () => putDown(true),
    turn: props.onTurn,
    showDay: (day) => props.onPlace({ currentDate: day, selectedDate: day }),
    setHours: (hours) => {
      const now = drawnHours(props.root);
      const scroller = props.root?.querySelector("[data-week-scroller]");
      props.setHours(hours);
      // Hours put on top push the rest down; what was in view stays in view.
      if (now && scroller && hours.start < now.start) {
        requestAnimationFrame(() => {
          scroller.scrollTop += (now.start - hours.start) * hours.height;
        });
      }
    },
    pointerAt: (x, y) => {
      pointer.current = { x, y };
      place();
    },
  };

  /** The pill beside the event and, in the month, the chip at the pointer. */
  const place = useCallback(() => {
    const now = heldEvent();
    if (!now) return;
    let anchor = document.querySelector("[data-drag-ghost]")?.getBoundingClientRect();
    const cell = document.querySelector(`[data-event-drag] [data-drop-day="${toLocalDateKey(now.span.start)}"]`)?.getBoundingClientRect();
    if (now.mode === "day" && chip.current) {
      const at = now.by === "keys" || now.phase !== "moving" ? cell && { x: cell.left + 6, y: cell.top + Math.min(cell.height / 2, 56) } : { x: pointer.current.x - 24, y: pointer.current.y - 14 };
      if (cell) chip.current.style.width = `${Math.min(cell.width - 8, 260)}px`;
      if (at) chip.current.style.transform = `translate(${at.x}px, ${at.y}px)`;
      anchor = chip.current.getBoundingClientRect();
    }
    if (!pill.current || !anchor) return;
    const { offsetWidth: width, offsetHeight: height } = pill.current;
    const left = Math.max(12, Math.min(window.innerWidth - width - 12, anchor.left + anchor.width / 2 - width / 2));
    const above = anchor.top - height - 16;
    // Under the day it is over, whose number and other events stay readable; in the hours above the event, clear of the finger.
    const below = (now.mode === "day" ? Math.max(anchor.bottom, (cell?.bottom ?? 0) - 4) : anchor.bottom) + 16;
    const fitsBelow = below + height <= window.innerHeight - 8;
    const top = now.mode === "day" ? (fitsBelow ? below : above) : above >= 8 ? above : Math.min(below, window.innerHeight - height - 8);
    pill.current.style.transform = `translate(${left}px, ${top}px)`;
  }, []);

  // After every render: the grid may have turned to another week, or grown.
  useLayoutEffect(() => {
    place();
    const id = focusOn.current;
    if (!id || held) return;
    const el = props.root?.querySelector<HTMLElement>(`[data-event-id="${CSS.escape(id)}"]`);
    if (!el || document.querySelector("[role=alertdialog]")) return;
    focusOn.current = null;
    el.focus();
  });
  useEffect(() => {
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [place]);

  useLayoutEffect(() => {
    latest.current = actions;
  });
  const { root } = props;
  useEffect(() => {
    if (!root) return;
    const stop = listenForDrags(root, {
      lift: (...a) => latest.current.lift(...a),
      moveTo: (...a) => latest.current.moveTo(...a),
      drop: () => latest.current.drop(),
      putBack: () => latest.current.putBack(),
      release: () => latest.current.release(),
      turn: (...a) => latest.current.turn(...a),
      showDay: (...a) => latest.current.showDay(...a),
      setHours: (...a) => latest.current.setHours(...a),
      pointerAt: (...a) => latest.current.pointerAt(...a),
    });
    return () => {
      stop();
      if (heldEvent()) latest.current.release();
    };
  }, [root]);

  // Changed on another screen while it is held: there is nothing to put down any more.
  const rowNow = held ? props.rows?.find((r) => r.id === held.row.id) : undefined;
  const movedElsewhere = !!held && !!rowNow && (rowNow.start_at !== held.row.start_at || rowNow.end_at !== held.row.end_at);
  useEffect(() => {
    if (!movedElsewhere || !heldEvent()) return;
    toast(t("changed", { title: heldEvent()!.event.title }));
    latest.current.release();
  }, [movedElsewhere, t]);

  const text = useHeldText(held, before, props.people);
  const showsText = !!text && held?.phase === "moving";
  const edgeBox = held?.edge ? props.root?.querySelector("[data-week-scroller]")?.getBoundingClientRect() : undefined;
  return createPortal(
    <>
      <style>{GRID_STYLES + (held ? heldStyles(held) : "")}</style>
      <div role="status" className="sr-only" data-drag-status>
        {showsText ? [text.first, text.second, text.clash].filter(Boolean).join(", ") : said}
      </div>
      {stays.mark}
      {held?.mode === "day" && (
        <div ref={chip} data-drag-chip className="pointer-events-none fixed left-0 top-0 z-[72] overflow-hidden rounded-md bg-card shadow-[0_8px_22px_rgb(var(--shadow-rgb)/0.35)]">
          <EventPill title={held.event.title} color={held.event.color} />
        </div>
      )}
      {edgeBox && (
        <div
          aria-hidden="true"
          data-drag-edge={held!.edge}
          className={`pointer-events-none fixed z-[70] grid w-11 place-items-center text-primary-strong ${
            held!.edge === "right" ? "rounded-r-2xl bg-gradient-to-r from-transparent to-primary/30" : "rounded-l-2xl bg-gradient-to-l from-transparent to-primary/30"
          }`}
          style={{ top: edgeBox.top, height: edgeBox.height, left: held!.edge === "right" ? edgeBox.right - 44 : edgeBox.left }}
        >
          {held!.edge === "right" ? <ChevronRight className="size-6" strokeWidth={2.5} /> : <ChevronLeft className="size-6" strokeWidth={2.5} />}
        </div>
      )}
      {showsText && (
        <div ref={pill} data-drag-pill aria-hidden="true" className={`pointer-events-none fixed left-0 top-0 z-[75] max-w-[calc(100vw-1.5rem)] px-3 py-1.5 text-sm ${FLOATING}`}>
          <b className="block font-semibold tabular-nums">{text.first}</b>
          {text.second && <span className="text-muted-foreground">{text.second}</span>}
          {text.clash && (
            <span className="mt-0.5 flex items-center gap-1.5 font-semibold text-warning-strong">
              <TriangleAlert className="size-4 shrink-0" />
              {text.clash}
            </span>
          )}
        </div>
      )}
      {held?.by === "keys" && <KeyHints mode={held.mode} />}
    </>,
    document.body,
  );
}
