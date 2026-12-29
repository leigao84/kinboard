"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ImageIcon,
  Loader2,
  Lock,
  LockOpen,
  Minus,
  MousePointerClick,
  Pause,
  Play,
  Plus,
  Square,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { useTimeFormat } from "@/hooks/use-time-format";
import { usePendingNumber } from "@/components/home-assistant/entity-actions";
import { formatNumber } from "@/i18n/format-number";
import { NO_READING, type EntityAction } from "@/hooks/use-entity-action";
import { isRestingUnknown, isSecretText, restingUnknownCopyKey } from "@/lib/ha-entity-display";
import {
  COVER_FEATURE,
  MEDIA_PLAYER_FEATURE,
  VALVE_FEATURE,
  optionList,
  supportsFeature,
} from "@/lib/ha-features";
import {
  TONE_TOKEN,
  domainOf,
  iconFor,
  mainValue,
  stateWord,
  tileControl,
  toneFor,
  toneTint,
  type EntityLike,
  type TileControl,
  type Tone,
} from "@/lib/ha/domains";
import type { HAEntity } from "@/types/home-assistant";

/** How long the run button shows its tick after Home Assistant took the call. */
export const RUN_DONE_MS = 2_000;
/** How long a script or scene tile stays armed after its first tap, waiting for the second. */
export const RUN_ARM_MS = 3_000;

export type TileSize = "regular" | "compact";

/**
 * Is there a reading we can act against?
 *
 * `undefined` (the entity is not in the poll at all) and every member of
 * `NO_READING` mean the same thing: Home Assistant is not telling us what
 * this device is doing. A control offered in that state is a trap. The
 * service call still returns 200 — Home Assistant accepts a call for an
 * entity it cannot reach — so nothing throws, nothing reverts, and the
 * optimistic guess sits on the tile for its full timeout. A wall panel that
 * says "Locked" for twenty seconds about a door whose lock has a dead
 * battery, then silently flips back, is exactly the lie worse than a slow
 * update.
 *
 * One function for every control on the tile: the repeated predicate is how
 * the lock and cover controls once came to be missing half of it while the
 * toggle beside them had it.
 *
 * RFC-008 R1: the domains whose resting state is legitimately `unknown` are
 * exempt, and the list of them is shared with the detail sheet's own gate —
 * see {@link isRestingUnknown}. `unavailable` is exempt from nothing.
 */
function hasReading(domain: string, state: string | undefined): boolean {
  // Not in the poll at all is out of reach for every domain, R1's included.
  if (state === undefined) return false;
  if (isRestingUnknown(domain, state)) return true;
  return !NO_READING.has(state);
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** How many decimals a step has: 0.5 → 1, 2 → 0. Keeps 0.1 + 0.2 off the wire. */
function decimalsOf(step: number): number {
  const text = String(step);
  const dot = text.indexOf(".");
  return dot === -1 ? 0 : text.length - dot - 1;
}

/** `value + direction * step`, clamped to the range and rounded to the step's decimals. */
function stepWithin(value: number, direction: 1 | -1, step: number, min: number, max: number): number {
  const scale = 10 ** decimalsOf(step);
  return Math.round(Math.min(Math.max(value + direction * step, min), max) * scale) / scale;
}

/**
 * Is this thermostat in Fahrenheit?
 *
 * A climate entity's state carries no unit; Home Assistant's own frontend
 * takes it from the instance's unit system. Some integrations do attach one,
 * and those win. Otherwise the range says it: Home Assistant's default
 * Celsius range is 7–35, its Fahrenheit one 45–95, and no room thermostat in
 * Celsius goes past 60.
 */
function isFahrenheit(attrs: Record<string, unknown> | undefined): boolean {
  const unit = attrs?.unit_of_measurement ?? attrs?.temperature_unit;
  if (typeof unit === "string") return unit.includes("F");
  const max = finiteNumber(attrs?.max_temp);
  return max !== undefined && max > 60;
}

/** The tile's frame and paddings, per size. Kept in one place so both tiles match. */
const FRAME = {
  regular: { pad: "p-4", gap: "gap-3", circle: "size-10", icon: "size-5", name: "text-base", line: "text-sm" },
  compact: { pad: "p-3", gap: "gap-2.5", circle: "size-8", icon: "size-4", name: "text-sm", line: "text-xs" },
} as const;


function IconCircle({ icon: Icon, tone, size }: { icon: LucideIcon; tone: Tone; size: TileSize }) {
  return (
    <span
      data-tile-icon
      className={`flex ${FRAME[size].circle} shrink-0 items-center justify-center rounded-full`}
      style={{ backgroundColor: toneTint(tone), color: TONE_TOKEN[tone] }}
    >
      <Icon className={FRAME[size].icon} strokeWidth={1.75} aria-hidden="true" />
    </span>
  );
}

function Photo({ src, size }: { src: string; size: TileSize }) {
  return (
    <span className={`relative ${FRAME[size].circle} shrink-0 overflow-hidden rounded-xl bg-muted`}>
      <img src={src} alt="" className="size-full object-cover" />
    </span>
  );
}

/**
 * The shell every tile shares: the card, and — when the tile opens something —
 * one button under the whole of it.
 *
 * The open button is a *sibling* of the controls, laid under them, not a
 * parent: a `<button>` inside a `<button>` is invalid HTML and the inner one
 * stops working in some engines, which is how "the light switch does nothing
 * on the wall panel" gets reported. The content above it ignores the pointer,
 * so a tap anywhere on the tile lands on the open button — except on a
 * control, which takes its own taps.
 */
function TileFrame({
  tone,
  size,
  label,
  onOpen,
  busy,
  children,
}: {
  tone: Tone;
  size: TileSize;
  label: string;
  onOpen?: () => void;
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      data-tile
      data-tone={tone}
      data-size={size}
      aria-busy={busy || undefined}
      className="relative flex flex-col rounded-2xl border border-border bg-card text-card-foreground elev-sm"
    >
      {onOpen && (
        <button
          type="button"
          data-tile-open
          onClick={onOpen}
          aria-label={label}
          className="absolute inset-0 rounded-2xl transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      )}
      {children}
    </div>
  );
}

/**
 * The run button's answer, on the button itself and at once: a spinner while
 * the call is on its way, a tick for a moment once Home Assistant has it, and
 * back to ready. A refused call goes back to ready (the runner's toast says
 * why). Unless the household turned it off, a first tap only arms it ("Tap
 * again") for RUN_ARM_MS, so a stray tap on a wall display can't open a gate.
 *
 * One state machine for the tile's run and press buttons and the room
 * screen's scene chips, so a chip and the tile of the same scene behave alike.
 */
function useRunControl({
  entityId,
  domain,
  name,
  run,
  runTapTwice,
}: {
  entityId: string;
  domain: string;
  name: string;
  run: EntityAction["run"];
  runTapTwice: boolean;
}) {
  const [runPhase, setRunPhase] = useState<"idle" | "armed" | "sending" | "done">("idle");
  const doneTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (doneTimer.current) clearTimeout(doneTimer.current);
  }, []);
  // A button's `press` shares the run button's spinner and tick; it never arms,
  // because §6 already asks before a button is pressed.
  const runNow = async (service = "turn_on") => {
    if (runPhase === "sending") return;
    setRunPhase("sending");
    const fired = await run(entityId, null, { domain, service, entity_id: entityId }, name);
    if (doneTimer.current) clearTimeout(doneTimer.current);
    if (!fired) {
      setRunPhase("idle");
      return;
    }
    setRunPhase("done");
    doneTimer.current = setTimeout(() => setRunPhase("idle"), RUN_DONE_MS);
  };
  const tapRun = () => {
    if (runPhase === "sending") return;
    if (doneTimer.current) clearTimeout(doneTimer.current);
    if (runTapTwice && runPhase !== "armed") {
      setRunPhase("armed");
      doneTimer.current = setTimeout(() => setRunPhase("idle"), RUN_ARM_MS);
      return;
    }
    void runNow();
  };
  return { runPhase, runNow, tapRun };
}

/** A lock or an alarm panel between two states. */
const ON_ITS_WAY = new Set(["locking", "unlocking", "arming", "disarming"]);

export interface EntityTileProps {
  entityId: string;
  /** The poll's reading, or undefined when the poll does not carry this entity. */
  entity: HAEntity | undefined;
  /** What `useEntityAction.displayState` says: the guess, the reading, or undefined for none. */
  displayState: string | undefined;
  /** What `useEntityAction.unconfirmed` says: a lock or alarm command nothing confirmed. */
  unconfirmed: boolean;
  name: string;
  imageUrl?: string | null;
  size: TileSize;
  /** Home Assistant has not answered yet: no reading, but not "Not reachable" either. */
  loading: boolean;
  onOpen(): void;
  run: EntityAction["run"];
  /** Home Assistant cannot be driven right now (not configured, poll failing). */
  disabled?: boolean;
  /** The run button arms on a first tap and runs on a second (the household's setting). */
  runTapTwice?: boolean;
  /**
   * The control to offer instead of the one the domain table names
   * (`tileControl`): `"none"` for a reading that must not be driven from
   * here (a car whose control is off), `"power"` for a car's air
   * conditioning as one switch.
   */
  control?: TileControl;
}

/**
 * One tile for every device: an icon in a tone-tinted circle (or the
 * household's photo), the name, the state word or main value in the tone's
 * colour, and the control the domain table names.
 *
 * Everything it says comes from `lib/ha/domains.ts`, so the room screen and
 * the detail sheet describe a device the same way; every tap goes through the
 * page's `useEntityAction` runner — the optimism, the failure toast and the
 * §6 confirmation are not this tile's to reinvent.
 */
export function EntityTile({
  entityId,
  entity,
  displayState,
  unconfirmed,
  name,
  imageUrl,
  size,
  loading,
  onOpen,
  run,
  disabled = false,
  runTapTwice = true,
  control: controlOverride,
}: EntityTileProps) {
  const t = useTranslations("homeAutomation");
  const tState = useTranslations("homeAutomation.entityState");
  const tDetail = useTranslations("homeAutomation.entityDetail");
  const intlLocale = useIntlLocale();
  const { clockLocale } = useTimeFormat();
  const domain = domainOf(entityId);

  /*
    The entity as this tile shows it: the guess a tap has just made in front
    of the poll. With no reading at all it reads as `unavailable`, which is what
    tones it "unknown" — never as off.
  */
  const shown: EntityLike = {
    entity_id: entityId,
    state: displayState ?? entity?.state ?? "unavailable",
    attributes: entity?.attributes,
    last_changed: entity?.last_changed,
  };
  const tone = loading ? "unknown" : toneFor(shown);
  const control = controlOverride ?? tileControl(shown);
  /**
   * Every control on this tile is gated on the same thing: Home Assistant is
   * reachable *and* is currently reporting a state for this device.
   */
  /*
    The guess first, then the poll's own state. Not `displayState` alone: it
    folds `unknown` and `unavailable` into one undefined, and R1 needs them
    apart — a button nobody has pressed yet is drivable, one Home Assistant
    cannot reach is not.
  */
  const canDrive = !disabled && hasReading(domain, displayState ?? entity?.state);

  const line = ((): { text: string; value: boolean } => {
    if (displayState === undefined) {
      /*
        RFC-008 R1, on the tile as well as in the sheet. A scene after a Home
        Assistant restart is not "Not reachable" but "nobody has run it yet";
        the sheet one tap away says so, and the tile must agree. `entity`
        undefined means the poll does not carry it at all, which really is out
        of reach; `isRestingUnknown` also refuses `unavailable`.
      */
      if (entity && isRestingUnknown(domain, entity.state)) {
        return { text: tDetail(restingUnknownCopyKey(domain)), value: false };
      }
      return { text: t("unavailable"), value: false };
    }
    // RFC-008 §4.2: a password-mode text is never printed, on the tile as in the sheet.
    if (isSecretText(domain, entity?.attributes)) return { text: tDetail("hiddenValue"), value: false };
    const word = stateWord(shown);
    let said: string | null = null;
    if (word) {
      // "18:42" today, with the date otherwise — the sheet's own rule.
      const clock = word.time?.toLocaleTimeString(clockLocale, { hour: "numeric", minute: "2-digit" });
      const time = !word.time
        ? ""
        : word.time.toDateString() === new Date().toDateString()
          ? clock!
          : `${word.time.toLocaleDateString(intlLocale)} ${clock}`;
      said = t(word.key, { time, count: word.count ?? 0 });
    } else if (displayState === "on") said = tState("on");
    else if (displayState === "off") said = tState("off");
    /*
      Each figure once. Where the stepper below shows the thermostat's target
      or the number's value, the line leaves it out: "Heat · Room 20.5°" above
      "− 21° +", not "Heat · 20.5° → 21°" above it. A range thermostat has no
      stepper, so it keeps its line as it was.
    */
    const roomReading =
      control === "climate"
        ? mainValue({ ...shown, attributes: { ...shown.attributes, temperature: undefined } }, intlLocale)
        : null;
    /*
      A list's choice is in its dropdown right below, so the line leaves it
      out too ("Movie" once, not twice). The thermostat's reading says it is
      the room's, so "Heat · Room 20.5°" cannot be taken for the target.
    */
    const value =
      control === "climate"
        ? roomReading && t("tile.roomTemperature", { value: roomReading })
        : control === "number" || control === "select"
          ? null
          : mainValue(shown, intlLocale);
    const parts = [said, value].filter((p): p is string => !!p);
    if (parts.length > 0) return { text: parts.join(" · "), value: true };
    if (control === "number" || control === "select") return { text: "", value: true };
    const unit = entity?.attributes?.unit_of_measurement;
    return { text: unit ? `${displayState} ${unit}` : displayState, value: true };
  })();

  const { runPhase, runNow, tapRun } = useRunControl({ entityId, domain, name, run, runTapTwice });

  /*
    Every control states the service it calls, because that descriptor is what
    the §6 lookup reads; `unlock` is one §6 names, so the runner asks first.
  */
  const send = (expected: string | null, service: string, data?: Record<string, unknown>) =>
    run(entityId, expected, { domain, service, entity_id: entityId, ...(data && { service_data: data }) }, name);

  /*
    The thermostat's target, stepped from what was last sent rather than from
    the reading: `set_temperature` returns long before the device reports back,
    so three quick taps on a 20° thermostat would otherwise send 20.5 three
    times. Its state is the mode, so the runner's guess cannot carry this.
  */
  const attrs = entity?.attributes;
  const [target, setTarget] = usePendingNumber(control === "climate" ? finiteNumber(attrs?.temperature) : undefined);

  /**
   * Every control's own pointer and click: the wrappers around them ignore the
   * pointer, so a tap between two buttons or below them opens the tile, and a
   * tap on a control is kept from it.
   */
  const live = "pointer-events-auto";

  const actionButton = (label: string, icon: ReactNode, onClick: () => void, grow: boolean) => (
    <Button
      key={label}
      variant="outline"
      data-grow={grow || undefined}
      // In a row a button shares the tile's width, down to its 44 px floor; the
      // label is what gives way, never the target.
      className={`${live} min-h-11 min-w-11 ${grow ? "flex-1 overflow-hidden px-2" : ""}`}
      disabled={!canDrive}
      onClick={onClick}
    >
      <span data-action-icon className="contents">
        {icon}
      </span>
      <span data-label className="truncate">{label}</span>
    </Button>
  );
  /** A square 44 px button with only an icon; its name is its aria-label. */
  const iconButton = (label: string, icon: ReactNode, onClick: () => void, enabled = true) => (
    <Button
      key={label}
      variant="outline"
      size="icon"
      className={`${live} min-h-11 min-w-11 shrink-0`}
      aria-label={label}
      disabled={!canDrive || !enabled}
      onClick={onClick}
    >
      {icon}
    </Button>
  );
  const iconCls = "mr-1.5 size-4 shrink-0";
  const glyph = "size-5";

  /** − value + : a thermostat's target or a stepper number's value. */
  const stepper = (
    lower: string,
    raise: string,
    shownValue: string,
    canLower: boolean,
    canRaise: boolean,
    onStep: (direction: 1 | -1) => void,
  ) => [
    iconButton(lower, <Minus className={glyph} aria-hidden="true" />, () => onStep(-1), canLower),
    <span key="value" className="min-w-0 flex-1 truncate text-center text-base font-semibold tabular-nums">
      {shownValue}
    </span>,
    iconButton(raise, <Plus className={glyph} aria-hidden="true" />, () => onStep(1), canRaise),
  ];

  let inline: ReactNode = null;
  let below: ReactNode = null;

  if (control === "toggle") {
    inline = (
      <label className={`${live} flex min-h-11 min-w-11 cursor-pointer items-center justify-center`}>
        <Switch
          checked={displayState === "on"}
          disabled={!canDrive}
          onCheckedChange={() =>
            void send(displayState === "on" ? "off" : "on", displayState === "on" ? "turn_off" : "turn_on")
          }
          aria-label={name}
        />
      </label>
    );
  } else if (control === "power") {
    /*
      On and off for something whose state is a mode, not on/off: a car's air
      conditioning reads `heat_cool`, `cool` or `off`. On is any reading but
      `off`; switching on asks for the first mode it offers that is not off
      (the guess), or names none when it lists none.
    */
    const on = displayState !== undefined && displayState !== "off";
    const modes = Array.isArray(attrs?.hvac_modes) ? (attrs.hvac_modes as unknown[]) : [];
    const firstOn = modes.find((m): m is string => typeof m === "string" && m !== "off") ?? null;
    inline = (
      <label className={`${live} flex min-h-11 min-w-11 cursor-pointer items-center justify-center`}>
        <Switch
          checked={on}
          disabled={!canDrive}
          onCheckedChange={() => void (on ? send("off", "turn_off") : send(firstOn, "turn_on"))}
          aria-label={name}
        />
      </label>
    );
  } else if (control === "run") {
    inline = (
      <Button
        variant={runPhase === "armed" ? "default" : "outline"}
        className={`${live} min-h-11`}
        disabled={!canDrive || runPhase === "sending"}
        aria-busy={runPhase === "sending"}
        onClick={tapRun}
      >
        {runPhase === "sending" ? (
          <Loader2 className={`${iconCls} animate-spin`} aria-hidden="true" />
        ) : runPhase === "done" ? (
          <Check className={iconCls} aria-hidden="true" />
        ) : (
          <Play className={iconCls} aria-hidden="true" />
        )}
        {runPhase === "armed" ? t("tapAgain") : t("entityDetail.activateButton")}
      </Button>
    );
  } else if (control === "press") {
    // Labelled like a scene's Activate: a bare icon does not say what a tap does.
    inline = (
      <Button
        variant="outline"
        className={`${live} min-h-11`}
        disabled={!canDrive || runPhase === "sending"}
        aria-busy={runPhase === "sending"}
        onClick={() => void runNow("press")}
      >
        {runPhase === "sending" ? (
          <Loader2 className={`${iconCls} animate-spin`} aria-hidden="true" />
        ) : runPhase === "done" ? (
          <Check className={iconCls} aria-hidden="true" />
        ) : (
          <MousePointerClick className={iconCls} aria-hidden="true" />
        )}
        {t("tile.press")}
      </Button>
    );
  } else if (control === "lock") {
    // The one action the state calls for; both while it is in no plain state (jammed, no reading).
    const offerLock = displayState !== "locked" && displayState !== "locking";
    const offerUnlock = displayState !== "unlocked" && displayState !== "unlocking" && displayState !== "open";
    const lockBtn = actionButton(t("lock"), <Lock className={iconCls} aria-hidden="true" />, () => void send("locking", "lock"), offerUnlock);
    const unlockBtn = actionButton(
      t("unlock"),
      <LockOpen className={iconCls} aria-hidden="true" />,
      () => void send("unlocking", "unlock"),
      offerLock,
    );
    if (offerLock && offerUnlock) below = [lockBtn, unlockBtn];
    else inline = offerLock ? lockBtn : unlockBtn;
  } else if (control === "cover") {
    // No feature list at all (loading, stripped attributes): Open and Close,
    // which `canDrive` then holds disabled.
    const unknownFeatures = attrs?.supported_features === undefined;
    const can = (bit: number) => unknownFeatures || supportsFeature(attrs, bit);
    const buttons: ReactNode[] = [];
    if (can(COVER_FEATURE.OPEN)) {
      buttons.push(actionButton(t("open"), <ArrowUp className={iconCls} aria-hidden="true" />, () => void send("open", "open_cover"), true));
    }
    if (!unknownFeatures && supportsFeature(attrs, COVER_FEATURE.STOP)) {
      // A square: Open and Close keep the row's width for their words.
      buttons.push(
        iconButton(t("entityDetail.stopButton"), <Square className={glyph} aria-hidden="true" />, () => void send(null, "stop_cover")),
      );
    }
    if (can(COVER_FEATURE.CLOSE)) {
      buttons.push(actionButton(t("close"), <ArrowDown className={iconCls} aria-hidden="true" />, () => void send("closed", "close_cover"), true));
    }
    below = buttons;
  } else if (control === "valve") {
    // A gas valve's Open asks first (`valve.open_valve` is a §6 row for gas
    // only). No feature list yet: Open and Close, held disabled, as on a cover.
    const unknownFeatures = attrs?.supported_features === undefined;
    const can = (bit: number) => unknownFeatures || supportsFeature(attrs, bit);
    const buttons: ReactNode[] = [];
    if (can(VALVE_FEATURE.OPEN)) {
      buttons.push(actionButton(t("open"), <ArrowUp className={iconCls} aria-hidden="true" />, () => void send("open", "open_valve"), true));
    }
    if (can(VALVE_FEATURE.CLOSE)) {
      buttons.push(actionButton(t("close"), <ArrowDown className={iconCls} aria-hidden="true" />, () => void send("closed", "close_valve"), true));
    }
    below = buttons;
  } else if (control === "media") {
    /*
      Pause while it plays and can pause; Play while it is paused or idle and
      can play; nothing otherwise. Offering the other half of a bit the player
      lacks would send a call it ignores, and the guess would sit on the tile
      until the settle took it away.
    */
    const playing = displayState === "playing";
    const canPause = supportsFeature(attrs, MEDIA_PLAYER_FEATURE.PAUSE);
    const canPlay = supportsFeature(attrs, MEDIA_PLAYER_FEATURE.PLAY);
    if (playing && canPause) {
      inline = iconButton(t("tile.pause"), <Pause className={glyph} aria-hidden="true" />, () =>
        void send("paused", "media_play_pause"),
      );
    } else if ((displayState === "paused" || displayState === "idle") && canPlay) {
      inline = iconButton(t("tile.play"), <Play className={glyph} aria-hidden="true" />, () =>
        void send("playing", "media_play_pause"),
      );
    } else if (!canDrive && (canPause || canPlay)) {
      // No reading: the control it would have, disabled, rather than none.
      inline = iconButton(t("tile.play"), <Play className={glyph} aria-hidden="true" />, () => {});
    }
  } else if (control === "climate") {
    const fahrenheit = isFahrenheit(attrs);
    const rawStep = finiteNumber(attrs?.target_temp_step);
    const step = rawStep && rawStep > 0 ? rawStep : fahrenheit ? 1 : 0.5;
    const min = finiteNumber(attrs?.min_temp) ?? (fahrenheit ? 45 : 7);
    const max = finiteNumber(attrs?.max_temp) ?? (fahrenheit ? 95 : 35);
    below = stepper(
      tDetail("stepDownAria", { label: name }),
      tDetail("stepUpAria", { label: name }),
      target === undefined ? "—" : `${formatNumber(target, intlLocale, 0, decimalsOf(step))}°`,
      target !== undefined && target > min,
      target !== undefined && target < max,
      (direction) => {
        if (target === undefined) return;
        const next = stepWithin(target, direction, step, min, max);
        setTarget(next);
        // Refused: back to the thermostat's own setpoint, not a target it will never reach.
        void send(null, "set_temperature", { temperature: next }).then((fired) => {
          if (!fired) setTarget(null);
        });
      },
    );
  } else if (control === "number") {
    const min = finiteNumber(attrs?.min) ?? 0;
    const max = finiteNumber(attrs?.max) ?? 100;
    const rawStep = finiteNumber(attrs?.step);
    const step = rawStep && rawStep > 0 ? rawStep : 1;
    // The state is the value, so the runner's guess carries a quick second tap.
    const parsed = displayState === undefined ? NaN : Number(displayState);
    const current = Number.isFinite(parsed) ? parsed : undefined;
    const unit = typeof attrs?.unit_of_measurement === "string" ? ` ${attrs.unit_of_measurement}` : "";
    below = stepper(
      tDetail("stepDownAria", { label: name }),
      tDetail("stepUpAria", { label: name }),
      current === undefined ? "—" : `${formatNumber(current, intlLocale, decimalsOf(step))}${unit}`,
      // No value yet: stepping down from the minimum would go nowhere.
      current !== undefined && current > min,
      current === undefined || current < max,
      (direction) => {
        // A number that has never been set (RFC-008 R1) steps from its minimum.
        const next = stepWithin(current ?? min, direction, step, min, max);
        void send(String(next), "set_value", { value: next });
      },
    );
  } else if (control === "select") {
    const options = optionList(attrs?.options);
    const current = displayState ?? "";
    below = (
      <div className={`${live} relative min-w-0 flex-1`}>
        <select
          aria-label={t("tile.choose")}
          value={current}
          disabled={!canDrive}
          onChange={(e) => void send(e.target.value, "select_option", { option: e.target.value })}
          className="min-h-11 w-full appearance-none truncate rounded-md border border-input bg-background py-2 pl-3 pr-9 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
        >
          {/* A state outside the list (or none yet) is shown as it is, not as the first option. */}
          {!options.includes(current) && (
            <option value={current} disabled>
              {current || "—"}
            </option>
          )}
          {options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
        <ChevronDown
          className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
      </div>
    );
  }

  const f = FRAME[size];
  const Icon = iconFor(shown);

  return (
    <TileFrame tone={tone} size={size} label={name} onOpen={onOpen} busy={loading}>
      {/*
        `flex-wrap` and the name's 5rem floor: in a narrow tile (two to a room
        card on the portrait wall panel) a labelled control — Unlock, Activate,
        Press — drops to a line of its own instead of squeezing the name down
        to a letter. A switch or a 44 px icon button still fits beside it.
      */}
      <div className={`pointer-events-none relative flex flex-wrap items-center ${f.gap} ${f.pad}`}>
        {imageUrl ? <Photo src={imageUrl} size={size} /> : <IconCircle icon={Icon} tone={tone} size={size} />}
        <div className="min-w-[5rem] flex-1">
          {/* Two lines before an ellipsis: "Counter lights" is read whole, not "Counter lig…". */}
          <p className={`line-clamp-2 break-words hyphens-auto font-medium ${f.name}`}>{name}</p>
          {loading ? (
            <Skeleton className="mt-1 h-3 w-16 rounded" />
          ) : (
            // Empty only for a number or a list, whose value is in the control below.
            line.text !== "" && (
              <p
                // "Not confirmed" and "Locking…" wrap: cut short, neither can be told from the state itself.
                className={`${unconfirmed || ON_ITS_WAY.has(displayState ?? "") ? "break-words" : "truncate"} font-medium ${f.line} ${line.value ? "" : "italic"}`}
                style={{ color: TONE_TOKEN[tone] }}
              >
                {unconfirmed ? `${line.text} · ${t("notConfirmed")}` : line.text}
              </p>
            )
          )}
        </div>
        {inline && (
          <div data-tile-controls className="pointer-events-none ml-auto shrink-0">
            {inline}
          </div>
        )}
      </div>
      {below && (
        <div
          data-tile-controls
          /*
            Under 16rem — a tile two to a room card on the portrait panel — a
            row of labelled buttons (a blind's Open and Close beside its Stop
            square, a valve's Open and Close) drops the arrows and keeps the
            words, a little tighter: "Schließen" beside a Stop square needs
            the 13 px and the narrower padding to fit; "O." helped nobody.
          */
          className={`pointer-events-none relative flex items-center gap-2 [container-type:inline-size] [@container(max-width:16rem)]:[&_[data-action-icon]]:hidden [@container(max-width:16rem)]:[&>[data-grow]]:px-1 [@container(max-width:16rem)]:[&>[data-grow]]:text-[0.8125rem] ${size === "compact" ? "px-3 pb-3" : "px-4 pb-4"}`}
        >
          {below}
        </div>
      )}
    </TileFrame>
  );
}

/**
 * A scene or a script as a chip, for the row of them at the top of the room
 * screen: its name and the tile's own run control — the same second tap, the
 * same spinner and tick — in a pill a fingertip tall. Nothing to open; the
 * tile in its room still opens the sheet.
 */
export function RunChip({
  entityId,
  entity,
  displayState,
  name,
  loading,
  run,
  disabled = false,
  runTapTwice = true,
}: {
  entityId: string;
  entity: HAEntity | undefined;
  displayState: string | undefined;
  name: string;
  /** Home Assistant has not answered yet. */
  loading: boolean;
  run: EntityAction["run"];
  disabled?: boolean;
  runTapTwice?: boolean;
}) {
  const t = useTranslations("homeAutomation");
  const domain = domainOf(entityId);
  const { runPhase, tapRun } = useRunControl({ entityId, domain, name, run, runTapTwice });
  // The tile's gate: reachable, and Home Assistant reporting this scene at all.
  const canDrive = !disabled && !loading && hasReading(domain, displayState ?? entity?.state);
  const iconCls = "size-4 shrink-0";
  return (
    <Button
      data-run-chip
      variant={runPhase === "armed" ? "default" : "outline"}
      className="min-h-11 max-w-full rounded-full px-4"
      disabled={!canDrive || runPhase === "sending"}
      aria-busy={runPhase === "sending"}
      // A chip that cannot run says why to a pointer and a screen reader alike.
      title={!canDrive && !loading ? t("unavailable") : undefined}
      // Armed, the words on it are "Tap again"; the name it read a moment ago
      // stays in what a screen reader announces, after the visible words.
      aria-label={runPhase === "armed" ? t("tapAgainNamed", { name }) : undefined}
      onClick={tapRun}
    >
      {runPhase === "sending" ? (
        <Loader2 className={`${iconCls} animate-spin`} aria-hidden="true" />
      ) : runPhase === "done" ? (
        <Check className={iconCls} aria-hidden="true" />
      ) : (
        <Play className={iconCls} aria-hidden="true" />
      )}
      <span className="truncate">{runPhase === "armed" ? t("tapAgain") : name}</span>
    </Button>
  );
}

/**
 * A catalogue row with no entity behind it — a bike, a lawnmower. It gets its
 * picture and its name and no invented state, rather than being filtered out
 * or called "unavailable"; there is nothing to open, so nothing to press.
 */
export function PlainTile({ name, imageUrl, size }: { name: string; imageUrl?: string | null; size: TileSize }) {
  const f = FRAME[size];
  return (
    <TileFrame tone="idle" size={size} label={name}>
      <div className={`relative flex items-center ${f.gap} ${f.pad}`}>
        {imageUrl ? (
          <Photo src={imageUrl} size={size} />
        ) : (
          <span className={`flex ${f.circle} shrink-0 items-center justify-center rounded-full bg-muted`}>
            <ImageIcon className={`${f.icon} text-muted-foreground/60`} strokeWidth={1.75} aria-hidden="true" />
          </span>
        )}
        <p className={`line-clamp-2 min-w-0 flex-1 break-words hyphens-auto font-medium ${f.name}`}>{name}</p>
      </div>
    </TileFrame>
  );
}

/**
 * A value that is not a Home Assistant entity — an energy figure, a car's
 * status row — in the same frame and tone as the device tiles beside it.
 */
export function ValueTile({
  icon,
  label,
  value,
  tone,
  size,
  onOpen,
  detail,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  tone: Tone;
  size: TileSize;
  onOpen?(): void;
  /** A quieter line under the value: yesterday's figure beside today's. */
  detail?: string;
}) {
  const f = FRAME[size];
  return (
    <TileFrame tone={tone} size={size} label={label} onOpen={onOpen}>
      <div className={`pointer-events-none relative flex items-center ${f.gap} ${f.pad}`}>
        <IconCircle icon={icon} tone={tone} size={size} />
        <div className="min-w-0 flex-1">
          <p className={`truncate font-medium ${f.name}`}>{label}</p>
          <p className={`truncate font-medium ${f.line}`} style={{ color: TONE_TOKEN[tone] }}>
            {value}
          </p>
          {detail && <p data-tile-detail className={`truncate text-muted-foreground ${f.line}`}>{detail}</p>}
        </div>
      </div>
    </TileFrame>
  );
}
