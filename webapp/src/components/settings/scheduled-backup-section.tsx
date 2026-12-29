"use client";

import { useMemo, useRef, useState, type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { SaveButton, useSavedFlash } from "@/components/save-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PinDigits, pinDialog, pinDialogBody, type PinDigitsHandle } from "@/components/settings/pin-digits";
import { cn } from "@/lib/utils";
import { formatSize } from "@/components/settings/old-database-notice";
import type { ScheduledBackupStatus } from "@/lib/scheduled-backup/runner";
import type { Frequency } from "@/lib/scheduled-backup/schedule";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { useTimeFormat } from "@/hooks/use-time-format";
import { useDraft } from "@/hooks/use-draft";
import { pinWaitMinutes } from "@/lib/sign-in-failures";

/** What the route's refusals mean, as the key of their words. */
const ERRORS: Record<string, string> = {
  pin_invalid: "pinInvalid",
  pin_not_set: "pinNotSet",
  rate_limited: "rateLimited",
  busy: "busy",
  set_by_server: "setByServerError",
  no_backup: "noBackup",
  invalid_config: "invalidConfig",
};

type Action = "save" | "run" | "download";

function useWhen() {
  const { formatDateTime } = useTimeFormat();
  return (iso: string | null | undefined) => (iso ? formatDateTime(iso) : "");
}

/** The form's fields, as typed. */
interface BackupForm {
  frequency: Frequency;
  time: string;
  day: string;
  keep: string;
}

/** The form as the server has it, from the key built of its four values ("" before it loads). */
function formFromKey(key: string): BackupForm {
  const [frequency, time, day, keep] = key === "" ? [] : key.split("|");
  return {
    frequency: (frequency as Frequency | undefined) ?? "off",
    time: time ?? "03:00",
    day: day ?? "0",
    keep: keep ?? "7",
  };
}

/**
 * Settings → Data & safety, for the install's operator: the automatic backups
 * (lib/scheduled-backup/), and that there are none while they are off. Off until switched
 * on here or by the server (TIEDENWERK_BACKUP_SCHEDULE, then shown as set by
 * the server and not changeable here). Saving, "Back up now" and "Download"
 * each ask for the settings PIN, as the old database's Delete does: each
 * backup holds every family's data and the keys that sign their logins.
 */
export function ScheduledBackupSection({ status }: { status: ScheduledBackupStatus | null | undefined }) {
  const t = useTranslations("settings.scheduledBackup");
  const [justSaved, flashSaved] = useSavedFlash();
  const intlLocale = useIntlLocale();
  const when = useWhen();
  const queryClient = useQueryClient();
  const cfg = status?.config;
  const [pending, setPending] = useState<Action | null>(null);
  const [pin, setPin] = useState("");
  const pinDigits = useRef<PinDigitsHandle>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Follow what the server says until the household starts editing; a save
  // shows what the server stored.
  const serverKey = cfg ? `${cfg.frequency}|${cfg.time}|${cfg.day}|${cfg.keep}` : "";
  const form = useDraft(serverKey, formFromKey);
  const { frequency, time, day, keep } = form.value;
  const edit = (patch: Partial<BackupForm>) => form.set({ ...form.value, ...patch });

  const dayNames = useMemo(() => {
    const f = new Intl.DateTimeFormat(intlLocale, { weekday: "long", timeZone: "UTC" });
    // 2026-11-29 is a Sunday.
    return Array.from({ length: 7 }, (_, i) => f.format(new Date(Date.UTC(2026, 10, 29 + i))));
  }, [intlLocale]);

  if (!status || !cfg) return null;

  const fromServer = cfg.source === "server";
  const keepNum = Number(keep);
  const keepOk = Number.isInteger(keepNum) && keepNum >= 1 && keepNum <= 365;
  const timeOk = /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
  const changed = frequency !== cfg.frequency || time !== cfg.time || Number(day) !== cfg.day || keepNum !== cfg.keep;
  const sizeOf = (b: number) => formatSize(b, intlLocale);

  const open = (a: Action) => {
    setError(null);
    setPin("");
    setPending(a);
  };

  const submit = async () => {
    if (!pending || pin.length !== 4) return;
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, unknown> = { action: pending, pin };
      if (pending === "save") body.config = { frequency, time, day: Number(day), keep: keepNum };
      const res = await fetch("/api/scheduled-backup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const out = (await res.json().catch(() => ({}))) as { error?: string; url?: string };
      if (!res.ok) {
        setError(t(ERRORS[out.error ?? ""] ?? "failed", { minutes: pinWaitMinutes(res) }));
        pinDigits.current?.reset();
        return;
      }
      if (pending === "download" && out.url) {
        const a = document.createElement("a");
        a.href = out.url;
        a.rel = "noopener";
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
      if (pending === "save") flashSaved();
      if (pending === "run") toast.success(t("started"));
      setPending(null);
      setPin("");
      await queryClient.invalidateQueries({ queryKey: ["scheduled-backup"] });
      if (pending === "save") form.reset();
    } catch (err) {
      console.error("scheduled-backup:", err);
      setError(t("failed"));
    } finally {
      setBusy(false);
    }
  };

  const last = status.lastSuccess;
  const newest = status.newest;
  const where =
    status.location.source === "data" ? t("whereData", { dir: status.location.dir })
    : status.location.sameDiskAsData ? t("whereSameDisk", { dir: status.location.dir })
    : t("whereSeparate", { dir: status.location.dir });

  return (
    <div id="scheduled-backup" data-setting="scheduled-backup" data-testid="scheduled-backup" className="mt-4 pt-4 border-t">
      <p className="font-medium text-sm">{t("title")}</p>
      <p className="text-sm text-muted-foreground mt-1">{t("description")}</p>

      {cfg.frequency === "off" && <NoAutomaticBackup>{t("noneOff")}</NoAutomaticBackup>}
      {fromServer && (
        <p className="mt-3 rounded-md bg-muted/60 p-2 text-xs text-muted-foreground" data-testid="scheduled-backup-server">
          {t("setByServer")}
        </p>
      )}
      {cfg.error && (
        <p role="alert" className="mt-2 text-xs text-destructive" data-testid="scheduled-backup-config-error">
          {t("serverInvalid", { error: cfg.error })}
        </p>
      )}

      <fieldset disabled={fromServer} className="mt-3 space-y-3 disabled:opacity-70">
        <div>
          <p className="mb-1 text-xs font-medium" id="scheduled-backup-frequency">{t("frequencyLabel")}</p>
          <SegmentedControl
            value={frequency}
            onValueChange={(v) => edit({ frequency: v as Frequency })}
            aria-labelledby="scheduled-backup-frequency"
            className="w-full"
            disabled={fromServer}
          >
            <SegmentedControlItem value="off" className="flex-1 px-1.5">{t("off")}</SegmentedControlItem>
            <SegmentedControlItem value="daily" className="flex-1 px-1.5">{t("daily")}</SegmentedControlItem>
            <SegmentedControlItem value="weekly" className="flex-1 px-1.5">{t("weekly")}</SegmentedControlItem>
          </SegmentedControl>
        </div>
        {frequency !== "off" && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {frequency === "weekly" && (
              <div>
                <Label htmlFor="scheduled-backup-day" className="mb-1 block text-xs">{t("dayLabel")}</Label>
                <Select value={day} onValueChange={(v) => edit({ day: v })} disabled={fromServer}>
                  <SelectTrigger id="scheduled-backup-day" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {dayNames.map((n, i) => (
                      <SelectItem key={i} value={String(i)}>{n}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div>
              <Label htmlFor="scheduled-backup-time" className="mb-1 block text-xs">{t("timeLabel", { zone: status.timeZone })}</Label>
              <Input id="scheduled-backup-time" type="time" value={time} onChange={(e) => edit({ time: e.target.value })} />
            </div>
            <div>
              <Label htmlFor="scheduled-backup-keep" className="mb-1 block text-xs">{t("keepLabel")}</Label>
              <Input
                id="scheduled-backup-keep"
                type="number"
                inputMode="numeric"
                min={1}
                max={365}
                value={keep}
                onChange={(e) => edit({ keep: e.target.value.replace(/\D/g, "") })}
              />
            </div>
          </div>
        )}
        {!fromServer && (
          <SaveButton
            variant="outline"
            className="w-full"
            data-testid="scheduled-backup-save"
            saved={justSaved}
            disabled={!changed || !keepOk || !timeOk}
            onClick={() => open("save")}
          >
            {t("save")}
          </SaveButton>
        )}
      </fieldset>

      <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs" data-testid="scheduled-backup-status">
        <dt className="text-muted-foreground">{t("lastLabel")}</dt>
        <dd data-testid="scheduled-backup-last">
          {last ? t("lastValue", { date: when(last.finishedAt), size: sizeOf(last.bytes) }) : t("lastNone")}
        </dd>
        <dt className="text-muted-foreground">{t("nextLabel")}</dt>
        <dd data-testid="scheduled-backup-next">
          {status.running ? t("running") : status.nextRunAt ? when(status.nextRunAt) : t("nextOff")}
        </dd>
        <dt className="text-muted-foreground">{t("whereLabel")}</dt>
        <dd className="min-w-0 break-words">
          {where}
          {status.count > 0 && <span className="text-muted-foreground"> {t("count", { count: status.count })}</span>}
        </dd>
      </dl>

      {status.failing && status.lastAttempt?.error && (
        <p role="alert" className="mt-3 flex items-start gap-2 text-xs text-destructive" data-testid="scheduled-backup-error">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 break-words">
            {t("lastError", { date: when(status.lastAttempt.finishedAt), error: status.lastAttempt.error })}
          </span>
        </p>
      )}

      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Button variant="outline" data-testid="scheduled-backup-run" disabled={status.running} onClick={() => open("run")}>
          {status.running ? t("running") : t("runNow")}
        </Button>
        <Button variant="outline" data-testid="scheduled-backup-download" disabled={!newest} onClick={() => open("download")}>
          {newest ? t("download", { size: sizeOf(newest.bytes) }) : t("downloadNone")}
        </Button>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">{t("private")}</p>

      <Dialog open={pending !== null} onOpenChange={(o) => { if (!busy && !o) setPending(null); }}>
        <DialogContent data-scheduled-backup-dialog className={cn(pinDialog, "sm:max-w-md")}>
          <div className={pinDialogBody}>
          <DialogHeader>
            <DialogTitle>{pending ? t(`${pending}Title`) : ""}</DialogTitle>
            <DialogDescription>{pending ? t(`${pending}Body`) : ""}</DialogDescription>
          </DialogHeader>
          <form
            id="scheduled-backup-form"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <Label id="scheduled-backup-pin-label" htmlFor="scheduled-backup-pin-0">{t("pinLabel")}</Label>
            <div className="mt-3">
              <PinDigits ref={pinDigits} idPrefix="scheduled-backup-pin" labelledBy="scheduled-backup-pin-label" onChange={setPin} disabled={busy} />
            </div>
            {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
          </form>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPending(null)} disabled={busy}>
              {t("cancel")}
            </Button>
            <Button type="submit" form="scheduled-backup-form" disabled={pin.length !== 4 || busy}>
              {t("confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** The plain fact that nothing is backed up by itself, and what to do about it. */
function NoAutomaticBackup({ children }: { children: ReactNode }) {
  const t = useTranslations("settings.scheduledBackup");
  return (
    <div role="status" data-testid="scheduled-backup-none" className="mt-3 flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-strong" aria-hidden />
      <div className="min-w-0 space-y-1">
        <p className="font-medium">{t("noneTitle")}</p>
        <div className="space-y-1 text-muted-foreground">{children}</div>
      </div>
    </div>
  );
}

/** The line a compose.yml from before the backup folder needs, under the webapp's volumes: a folder of the household's own. */
const BACKUP_MOUNT_LINE = "- /srv/tiedenwerk-backups:/backups";

/**
 * In place of the section above on a one-file install whose compose.yml has
 * no backup folder: it was set up before the file had one, or an app store
 * keeps its own backups.
 */
export function NoBackupFolder() {
  const t = useTranslations("settings.scheduledBackup");
  return (
    <div id="scheduled-backup" data-setting="scheduled-backup" data-testid="scheduled-backup" className="mt-4 pt-4 border-t">
      <p className="font-medium text-sm">{t("title")}</p>
      <NoAutomaticBackup>
        <p>{t("noFolderBody")}</p>
        <code className="block overflow-x-auto rounded bg-background px-2 py-1 font-mono text-xs text-foreground" data-testid="scheduled-backup-line">{BACKUP_MOUNT_LINE}</code>
        <p>{t("noFolderStore")}</p>
      </NoAutomaticBackup>
    </div>
  );
}

/**
 * The top of Settings while the last automatic backup failed: what went
 * wrong, and since when the last good one is. Gone after the next good one.
 */
export function ScheduledBackupNotice({ status }: { status: ScheduledBackupStatus | null | undefined }) {
  const t = useTranslations("settings.scheduledBackup");
  const when = useWhen();
  if (!status?.failing || !status.lastAttempt) return null;
  const last = status.lastSuccess;
  return (
    <div
      role="alert"
      data-testid="scheduled-backup-notice"
      className="mb-4 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-foreground"
    >
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
        <div className="min-w-0 space-y-1">
          <p className="font-medium">{t("noticeTitle")}</p>
          <p className="text-muted-foreground break-words">
            {t("noticeBody", { date: when(status.lastAttempt.finishedAt), error: status.lastAttempt.error ?? "" })}
          </p>
          <p className="text-muted-foreground">
            {last ? t("noticeLastGood", { date: when(last.finishedAt) }) : t("noticeNoGood")}
          </p>
          <a href="#scheduled-backup" className="text-xs font-medium underline underline-offset-2">
            {t("noticeLink")}
          </a>
        </div>
      </div>
    </div>
  );
}
