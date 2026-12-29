"use client";

import { useMemo, useRef, useState } from "react";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { ChevronRight, ShieldCheck, ShieldOff, WifiOff, X } from "lucide-react";
import {
  useSafetyAlerts,
  useSafetyAllClear,
  useSafetyEntity,
  useSafetyUnwatched,
  type SafetyAlert,
  type SafetyUnwatched,
} from "@/hooks/use-safety-alerts";
import { useBannerSpace } from "@/hooks/use-banner-space";
import { useTimeFormat } from "@/hooks/use-time-format";
import { ALL_CLEAR_MAX_LINES, type AllClear, type ClearedSensor } from "@/lib/ha/safety-all-clear";
import { useHaStates } from "@/hooks/use-ha-states";
import { useEntityAction } from "@/hooks/use-entity-action";
import { EntityDetailSheet } from "@/components/on-demand";
import { iconFor } from "@/lib/ha/domains";
import type { HAEntity } from "@/types/home-assistant";

const NO_STATES: ReadonlyMap<string, HAEntity> = new Map();

/**
 * The live safety banner: one line for every smoke, leak, gas and CO detector
 * Home Assistant reports as on and every burglar alarm that has been set off (hooks/use-safety-alerts.ts), at the top of
 * every page (providers.tsx puts it above the page in PageShell). It wakes
 * the screen: the screensaver stays off while it has a line.
 *
 * It has no close button. It goes when every detector has cleared, and not
 * before: a smoke alarm that could be tapped away on a wall screen would be
 * tapped away by a child. When Home Assistant can no longer be asked, the
 * lines stay, marked as not confirmed, rather than vanish as if all were well.
 *
 * Tapping a line opens that detector's detail sheet (state, history,
 * attributes; nothing to drive, a burglar alarm is disarmed at its own panel
 * or tile).
 *
 * When the last one stops (confirmed off, lib/ha/safety-all-clear.ts), a calm
 * green "all clear" takes its place for two minutes, naming what stopped and
 * when; a tap dismisses it, and a new alert puts the red banner back at once.
 *
 * With nothing going off and Home Assistant not read for a few minutes, a
 * quiet line says the detectors aren't being watched (useSafetyUnwatched).
 */
export function SafetyBanner() {
  const t = useTranslations("homeAutomation.safety");
  const { alerts, stale } = useSafetyAlerts();
  const { allClear, dismiss } = useSafetyAllClear();
  const unwatched = useSafetyUnwatched();
  const [openId, setOpenId] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const mode = alerts.length > 0 ? "alert" : allClear ? "clear" : unwatched ? "unwatched" : null;

  // The page under it is one banner shorter (a designed Home fits the screen exactly).
  useBannerSpace(ref, mode);

  const opened = alerts.find((a) => a.entityId === openId) ?? null;

  if (mode === null) return null;

  if (mode === "clear") {
    return (
      <div
        ref={ref}
        role="status"
        data-testid="safety-all-clear"
        // Where the banner was, at its z-index, opaque over the page.
        className="sticky z-[60] border-b border-success/40 bg-background text-foreground elev-md"
        style={{ top: "var(--safe-top, 0px)" }}
      >
        <AllClearStrip allClear={allClear!} onDismiss={dismiss} />
      </div>
    );
  }

  if (mode === "unwatched") {
    return (
      <div
        ref={ref}
        role="status"
        data-testid="safety-unwatched"
        className="sticky z-[60] border-b border-warning/40 bg-background text-foreground elev-md"
        style={{ top: "var(--safe-top, 0px)" }}
      >
        <UnwatchedStrip unwatched={unwatched!} />
      </div>
    );
  }

  return (
    <>
      <div
        ref={ref}
        role="alert"
        data-testid="safety-banner"
        // z-60: above a dialog or sheet and its dimming overlay (z-50), so an
        // alarm is not greyed out behind whatever was open; under the
        // assistant prompt (z-90) and the screensaver (z-100, never up with a
        // line here). It takes no clicks from an open modal: Radix makes the
        // page under a modal inert to the pointer, the banner included.
        className="sticky z-[60] border-b border-destructive bg-destructive text-destructive-foreground elev-md"
        style={{ top: "var(--safe-top, 0px)" }}
      >
        {/* Read out with the lines, not instead of them (a label on an alert can replace its text). */}
        <h2 className="sr-only">{t("label")}</h2>
        <ul className="flex flex-col divide-y divide-destructive-foreground/20 px-2 md:px-4 lg:px-6">
          {alerts.map((alert) => (
            <li key={alert.entityId}>
              <SafetyLine alert={alert} onOpen={() => setOpenId(alert.entityId)} />
            </li>
          ))}
        </ul>
        {stale && (
          <p className="flex items-center gap-2 border-t border-destructive-foreground/20 bg-black/15 px-4 py-1.5 text-sm font-medium md:px-6 lg:px-8">
            <WifiOff className="size-4 shrink-0" aria-hidden="true" />
            {t("stale")}
          </p>
        )}
      </div>
      {opened && <SafetySheet alert={opened} onClose={() => setOpenId(null)} />}
    </>
  );
}

/** How long ago the detectors were last read; moves on by itself while a poll that stopped does not. */
function useLastReading({ since }: SafetyUnwatched): string {
  const format = useFormatter();
  const now = useNow({ updateInterval: 30_000 });
  return format.relativeTime(new Date(Math.min(since, now.getTime())), now);
}

function UnwatchedStrip({ unwatched }: { unwatched: SafetyUnwatched }) {
  const t = useTranslations("homeAutomation.safety.unwatched");
  const when = useLastReading(unwatched);
  return (
    <div className="flex min-h-12 items-center gap-3 bg-warning/10 px-4 py-2 md:gap-4 md:px-6 lg:px-8">
      <ShieldOff className="size-5 shrink-0 text-warning" aria-hidden="true" />
      <p className="min-w-0 flex-1 break-words text-sm">
        <span className="block font-medium md:text-base">{t("title", { what: unwatched.what })}</span>
        <span className="block text-muted-foreground">
          {t(unwatched.tokenRejected ? "tokenRejected" : "unreachable", { when })}
        </span>
      </p>
    </div>
  );
}

/**
 * The same, over the screensaver, where the banner's own line is out of
 * sight. A detector going off wakes the screen; an outage may last the night,
 * so it only leaves a faint line at the bottom edge,
 * below the clock and clear of the "Touch to unlock" hint at the top.
 */
export function SafetyUnwatchedOnScreensaver() {
  const unwatched = useSafetyUnwatched();
  return unwatched ? <UnwatchedPill unwatched={unwatched} /> : null;
}

function UnwatchedPill({ unwatched }: { unwatched: SafetyUnwatched }) {
  const t = useTranslations("homeAutomation.safety.unwatched");
  const when = useLastReading(unwatched);
  return (
    <div
      role="status"
      data-testid="safety-unwatched-screensaver"
      className="pointer-events-none fixed inset-x-0 z-[101] flex justify-center px-4"
      style={{ bottom: "calc(env(safe-area-inset-bottom, 0px) + 0.5rem)" }}
    >
      <span className="flex min-w-0 items-center gap-2 rounded-full bg-black/60 px-3 py-1 text-xs text-white/60">
        <ShieldOff className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 break-words">{t("short", { what: unwatched.what, when })}</span>
      </span>
    </div>
  );
}

/**
 * The all clear: one line per detector that stopped, or a count of them. The
 * time comes first and never shrinks, so a narrow screen cuts the words, not
 * the time. A tap anywhere dismisses it.
 */
function AllClearStrip({ allClear, onDismiss }: { allClear: AllClear; onDismiss: () => void }) {
  const t = useTranslations("homeAutomation.safety");
  const { formatTime } = useTimeFormat();
  const { sensors } = allClear;
  const last = sensors[sensors.length - 1];
  const text = (s: ClearedSensor) => {
    const kind = t(`kind.${s.deviceClass}`);
    if (s.room) return t("allClear.line", { kind, room: s.room });
    // "Washer leak" already says leak: no "Leak — Washer leak".
    return s.name.toLocaleLowerCase().includes(kind.toLocaleLowerCase())
      ? t("allClear.lineNamed", { name: s.name })
      : t("allClear.lineKindNamed", { kind, name: s.name });
  };
  const row = (time: string, words: string, attrs: Record<string, string>) => (
    <span {...attrs} className="flex min-w-0 items-baseline gap-2 text-sm md:text-base">
      <span data-all-clear-time className="shrink-0 font-medium tabular-nums">{time}</span>
      <span aria-hidden="true" className="shrink-0 opacity-60">·</span>
      <span data-all-clear-text className="min-w-0 break-words line-clamp-2">{words}</span>
    </span>
  );

  return (
    <button
      type="button"
      onClick={onDismiss}
      className="flex min-h-12 w-full items-center gap-3 bg-success/15 px-4 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-success md:gap-4 md:px-6 lg:px-8"
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-success text-success-foreground">
        <ShieldCheck className="size-5" strokeWidth={2} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-base font-semibold text-success-strong md:text-lg lg:text-xl">{t("allClear.title")}</span>
        {sensors.length <= ALL_CLEAR_MAX_LINES ? (
          sensors.map((s) => (
            <span key={s.entityId} className="block">
              {row(formatTime(s.at), text(s), { "data-all-clear-line": "" })}
            </span>
          ))
        ) : (
          <span className="block">{row(formatTime(last.at), t("allClear.many", { count: sensors.length }), { "data-all-clear-count": "" })}</span>
        )}
      </span>
      <X className="size-5 shrink-0 opacity-60" aria-hidden="true" />
      <span className="sr-only">{t("allClear.dismiss")}</span>
    </button>
  );
}

function SafetyLine({ alert, onOpen }: { alert: SafetyAlert; onOpen: () => void }) {
  const t = useTranslations("homeAutomation.safety");
  const format = useFormatter();
  const now = useNow({ updateInterval: 30_000 });
  const Icon = useMemo(
    () => iconFor({ entity_id: alert.entityId, state: "on", attributes: { device_class: alert.deviceClass } }),
    [alert.entityId, alert.deviceClass],
  );

  const since = alert.since ? new Date(alert.since) : null;
  // A clock a little behind Home Assistant's must not say "in 5 seconds".
  const when = since && !Number.isNaN(since.getTime()) ? format.relativeTime(since < now ? since : now, now) : null;

  return (
    <button
      type="button"
      data-safety-line
      onClick={onOpen}
      className="flex min-h-12 w-full items-center gap-3 px-2 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-destructive-foreground/80 md:gap-4 md:px-2"
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-destructive-foreground/15">
        {/* eslint-disable-next-line react-hooks/static-components -- iconFor() hands back one of a fixed set of module-level icons, never a new component */}
        <Icon className="size-5" strokeWidth={2} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span data-safety-title className="break-words line-clamp-2 text-base font-semibold md:text-lg lg:text-xl">
          {/* Every AlertKind has its word. */}
          {t(`kind.${alert.deviceClass}`)}
          <span aria-hidden="true"> — </span>
          <span className="font-medium">{alert.name}</span>
        </span>
        {(alert.room || when) && (
          <span className="block truncate text-sm text-destructive-foreground/85">
            {[alert.room, when].filter(Boolean).join(" · ")}
          </span>
        )}
      </span>
      <ChevronRight className="size-5 shrink-0 opacity-80" aria-hidden="true" />
    </button>
  );
}

/** The detail sheet, read only: a detector has nothing to drive, and disarming is not offered from an alert. */
function SafetySheet({ alert, onClose }: { alert: SafetyAlert; onClose: () => void }) {
  const entity = useSafetyEntity(alert.entityId);
  const states = useHaStates(false);
  const action = useEntityAction(states.data?.byId ?? NO_STATES);
  if (!entity) return null;
  return (
    <>
      <EntityDetailSheet
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        entity={entity}
        displayName={alert.name}
        roomName={alert.room}
        action={action}
        readOnly
      />
      {action.dialog}
    </>
  );
}
