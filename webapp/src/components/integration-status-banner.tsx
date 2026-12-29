"use client";

import { motion } from "framer-motion";
import { Check, Unplug } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDestructive } from "@/components/confirm-destructive";
import { cn } from "@/lib/utils";

export interface IntegrationStatusBannerMeta {
  label: string;
  value: string;
}

export interface IntegrationStatusBannerProps {
  /** Connected to the service (token/credentials present AND not rejected). */
  connected: boolean;
  /** Saved credential was rejected — show the destructive reconnect state. */
  needsReauth?: boolean;
  /**
   * Connected, but the service does not answer right now. Pass the sentences
   * for it; the saved address, the retry and Disconnect stay on the banner.
   */
  unreachable?: { title: string; body: string; retryLabel: string; onRetry: () => void; retrying?: boolean };
  /** Service glyph (a lucide icon element or brand SVG). Sized by the caller. */
  icon: ReactNode;
  /** e.g. "Home Assistant" — used by the disconnected/reauth title. */
  serviceName: string;
  /** Subtitle under "Connected" (e.g. server URL or account email). */
  connectedSubtitle?: string;
  /** Extra rows under the subtitle (e.g. version, entity count). */
  meta?: IntegrationStatusBannerMeta[];
  /** Last-sync line, rendered as a meta row when connected. */
  lastSync?: string;
  /** Disconnected CTA. Omit to hide the connect button. */
  onConnect?: () => void;
  /** Connected/destructive disconnect handler. Omit to hide the disconnect button. */
  onDisconnect?: () => void;
  /** Localized "Verbunden" headline (connected state). */
  connectedLabel: string;
  /** Localized connect CTA. */
  connectLabel: string;
  /** Localized disconnect CTA. */
  disconnectLabel: string;
  /**
   * Title and body of the confirmation asked before disconnecting. Required:
   * a disconnect drops the saved credentials (and for Home Assistant the
   * dashboards with them), so it is never a single tap.
   */
  disconnectDialogTitle: string;
  disconnectDialogDescription: string;
  /** Localized reconnect CTA (reauth state). Falls back to connectLabel. */
  reauthLabel?: string;
  /** Localized reauth headline (e.g. "Reconnect needed"). */
  reauthTitle?: string;
  /** Localized reauth body copy. */
  reauthBody?: string;
  /** Localized "Not connected" headline (disconnected state). */
  disconnectedTitle?: string;
  /** Localized disconnected body copy. */
  disconnectedBody?: string;
  className?: string;
}

/**
 * Flat connection-status banner for credential integrations.
 * - connected           → success-tint, big Check, subtitle + meta, Disconnect.
 * - connected, but unreachable → warning-tint, what it means, retry, Disconnect.
 * - needsReauth          → destructive-tint, reconnect CTA, Disconnect.
 * - disconnected (else)  → neutral, muted icon, Connect CTA.
 * No glass/backdrop-blur. All copy is supplied by the caller.
 */
export function IntegrationStatusBanner({
  connected,
  needsReauth = false,
  unreachable,
  icon,
  serviceName,
  connectedSubtitle,
  meta,
  lastSync,
  onConnect,
  onDisconnect,
  connectedLabel,
  connectLabel,
  disconnectLabel,
  disconnectDialogTitle,
  disconnectDialogDescription,
  reauthLabel,
  reauthTitle,
  reauthBody,
  disconnectedTitle,
  disconnectedBody,
  className,
}: IntegrationStatusBannerProps) {
  const metaRows: IntegrationStatusBannerMeta[] = [
    ...(lastSync ? [{ label: "", value: lastSync }] : []),
    ...(meta ?? []),
  ];

  const disconnect = onDisconnect && (
    <ConfirmDestructive
      title={disconnectDialogTitle}
      description={disconnectDialogDescription}
      confirmLabel={disconnectLabel}
      onConfirm={onDisconnect}
    >
      <Button
        variant="outline"
        className="ml-auto min-h-11 max-w-full shrink-0 whitespace-normal border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
      >
        {disconnectLabel}
      </Button>
    </ConfirmDestructive>
  );

  // ── Reconnect needed (destructive) ──
  if (needsReauth) {
    return (
      <motion.div
        initial={{ opacity: 0, y: -10 }}
        animate={{ opacity: 1, y: 0 }}
        className={cn(
          "flex flex-wrap items-center gap-4 rounded-2xl border border-destructive/30 bg-destructive/10 p-4",
          className
        )}
      >
        <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-destructive/15 text-destructive">
          {icon}
        </span>
        <div className="min-w-0 flex-1 basis-40 [overflow-wrap:anywhere]">
          <p className="font-display font-semibold text-foreground">
            {reauthTitle ?? serviceName}
          </p>
          {reauthBody && (
            <p className="mt-0.5 text-sm text-muted-foreground">{reauthBody}</p>
          )}
        </div>
        <div className="ml-auto flex max-w-full flex-wrap justify-end gap-3">
          {onConnect && (
            <Button onClick={onConnect} className="min-h-11 max-w-full whitespace-normal">
              {reauthLabel ?? connectLabel}
            </Button>
          )}
          {disconnect}
        </div>
      </motion.div>
    );
  }

  // ── Connected (success) ──
  if (connected) {
    return (
      <motion.div
        initial={{ opacity: 0, y: -10 }}
        animate={{ opacity: 1, y: 0 }}
        className={cn(
          "flex flex-wrap items-center gap-4 rounded-2xl border p-4",
          unreachable ? "border-warning/40 bg-warning/10" : "border-success/30 bg-success/10",
          className
        )}
      >
        <span
          className={cn(
            "grid size-12 shrink-0 place-items-center rounded-xl",
            unreachable ? "bg-warning/15 text-warning-strong" : "bg-success text-success-foreground"
          )}
        >
          {unreachable ? (
            <Unplug className="size-6" strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <Check className="size-6" strokeWidth={1.75} aria-hidden="true" />
          )}
        </span>
        <div className="min-w-0 flex-1 basis-40 [overflow-wrap:anywhere]">
          <p className="font-display font-semibold text-foreground">{unreachable?.title ?? connectedLabel}</p>
          {connectedSubtitle && (
            <p className={cn("text-sm", unreachable ? "text-muted-foreground" : "text-success-strong")}>{connectedSubtitle}</p>
          )}
          {unreachable && <p className="mt-0.5 text-sm text-muted-foreground">{unreachable.body}</p>}
          {metaRows.length > 0 && (
            <p className="mt-0.5 text-sm text-success-strong">
              {metaRows
                .map((m) => (m.label ? `${m.label} ${m.value}` : m.value))
                .join(" · ")}
            </p>
          )}
        </div>
        {unreachable ? (
          <div className="col-span-full ml-auto flex flex-wrap justify-end gap-3">
            <Button
              variant="outline"
              onClick={unreachable.onRetry}
              disabled={unreachable.retrying}
              className="min-h-11 max-w-full whitespace-normal"
            >
              {unreachable.retryLabel}
            </Button>
            {disconnect}
          </div>
        ) : (
          disconnect
        )}
      </motion.div>
    );
  }

  // ── Disconnected (neutral) ──
  return (
    <motion.div
      initial={{ opacity: 0, y: -10 }}
      animate={{ opacity: 1, y: 0 }}
      className={cn(
        "flex flex-wrap items-center gap-4 rounded-2xl border border-border bg-card p-4 elev-sm",
        className
      )}
    >
      <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-muted text-muted-foreground">
        {icon}
      </span>
      <div className="min-w-0 flex-1 basis-40 [overflow-wrap:anywhere]">
        <p className="font-display font-semibold text-foreground">
          {disconnectedTitle ?? serviceName}
        </p>
        {disconnectedBody && (
          <p className="mt-0.5 text-sm text-muted-foreground">{disconnectedBody}</p>
        )}
      </div>
      {onConnect && (
        <Button onClick={onConnect} className="ml-auto min-h-11 max-w-full shrink-0 whitespace-normal">
          {connectLabel}
        </Button>
      )}
    </motion.div>
  );
}

export default IntegrationStatusBanner;
