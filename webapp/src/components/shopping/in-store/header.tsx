"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { AlertCircle, CloudOff, RefreshCw } from "lucide-react";
import { useOfflineQueue } from "@/hooks/use-offline-queue";
import { useServerConnection } from "@/hooks/use-online-status";
import { shownItemId } from "@/lib/shopping-sync";
import type { OfflineQueueOperation } from "@/types/offline";

const TEXT_BUTTON =
  "min-h-11 rounded-lg px-2 font-semibold text-primary-strong underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** The round, outlined button at the top right: "Fertig", and "Zurück" while editing. */
export function OutButton({ onClick, disabled, children, testId }: { onClick: () => void; disabled?: boolean; children: ReactNode; testId?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="min-h-12 shrink-0 rounded-full border border-primary/45 px-5 text-base font-semibold text-primary-strong transition-colors hover:bg-primary/[0.08] active:bg-primary/[0.14] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
      data-testid={testId}
    >
      {children}
    </button>
  );
}

interface StoreHeaderProps {
  title: string;
  /** Share of the list that is ticked, 0 to 1. */
  progress: number;
  /** The connection's line, under the title. */
  note?: ReactNode;
  /** Something to decide about, below both. */
  notice?: ReactNode;
  children: ReactNode;
}

export function StoreHeader({ title, progress, note, notice, children }: StoreHeaderProps) {
  return (
    <header
      // Below an alarm, not behind it.
      className="sticky top-[var(--safety-banner-offset,var(--safe-top,0px))] z-40 -mx-4 bg-background px-4 pb-0.5"
      data-testid="einkaufen-header"
    >
      <div className="mx-auto max-w-[40rem]">
        <div className="flex min-h-[72px] items-center gap-1 pt-2">
          <div className="mr-auto min-w-0">
            <h1 className="text-xl font-semibold leading-tight" aria-live="polite">{title}</h1>
            {note}
          </div>
          {children}
        </div>
        {notice}
        <div className="h-1 overflow-hidden rounded-full bg-primary/[0.13]" aria-hidden="true">
          <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${progress * 100}%` }} />
        </div>
      </div>
    </header>
  );
}

const isTick = (op: OfflineQueueOperation) => op.type === "update" && Object.keys(op.data.payload).every((key) => key === "checked");

/** One quiet line while there is no way to the server, until everything is sent. */
export function ConnectionLine() {
  const t = useTranslations("einkaufen");
  const { isOnline, isConnected } = useServerConnection();
  const { operations } = useOfflineQueue();
  const waiting = operations.filter((op) => op.status === "pending");
  const count = new Set(waiting.map(shownItemId)).size;

  let text: string | null = null;
  if (!isConnected) {
    const state = t(isOnline ? "netUnreachable" : "netOffline");
    text = count === 0 ? state : t(waiting.every(isTick) ? "netTicksWait" : "netChangesWait", { state, count });
  } else if (count > 0) {
    text = t("netSending", { count });
  }
  const Icon = isConnected ? RefreshCw : CloudOff;
  return (
    <p role="status" className={text ? "mt-0.5 flex items-center gap-1.5 text-sm leading-snug text-muted-foreground" : "sr-only"} data-testid="einkaufen-connection">
      {text && (
        <>
          <Icon className="size-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0">{text}</span>
        </>
      )}
    </p>
  );
}

/** Changes the server keeps refusing: named, with the two things that can be done about them. */
export function RefusedChanges({ names, onRetry, onDiscard }: { names: readonly string[]; onRetry: () => void; onDiscard: () => void }) {
  const t = useTranslations("components.offline");
  const { queueStats } = useOfflineQueue();
  const { isConnected } = useServerConnection();
  if (queueStats.failedCount === 0 || !isConnected) return null;
  return (
    <div role="alert" className="flex flex-wrap items-center gap-x-2 pb-1 text-sm">
      <AlertCircle className="size-4 shrink-0 text-destructive" aria-hidden="true" />
      <span className="min-w-0 flex-1 basis-56 [overflow-wrap:anywhere]">
        {t("failed", { count: queueStats.failedCount })}
        {names.length > 0 && `: ${names.join(", ")}`}
      </span>
      <span className="-mr-2 ml-auto flex">
        <button type="button" className={TEXT_BUTTON} onClick={onRetry}>{t("retry")}</button>
        <button type="button" className={TEXT_BUTTON} onClick={onDiscard}>{t("discard")}</button>
      </span>
    </div>
  );
}
