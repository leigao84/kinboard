"use client";

import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { format } from "date-fns";
import {
  Activity,
  Check,
  Copy,
  DatabaseBackup,
  Lock,
  Pencil,
  QrCode,
  RefreshCw,
  Rss,
  Settings,
  Trash2,
  Wifi,
  X,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { BrandLogo } from "@/components/brand-logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { SettingsEntryContent } from "@/components/settings/settings-entry-content";
import { useRealtimeStatusStore } from "@/stores/realtime-status-store";
import { usePushServerConfigured } from "@/hooks/use-push-notifications";
import { forgetFamily } from "@/lib/forget-family";
import { useFamilyStore } from "@/stores/family-store";
import { useKeyboardShortcuts, useSwipeNavigation, useIsOnline, useDeleteDevice, useHomeAssistantStatus, useHomeAssistantConnectionCheck, isHaUnreachable, useHaLastReached, useGoogleCalendarStatus, useBringSettings, useImmichStatus, isImmichConnected, useUnsplashStatus, useDlnaStatus, useIcloudStatus, useRegenerateJoinCode, useRenameFamily, useCalendars
} from "@/hooks";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useVersionCheck } from "@/hooks/use-version-check";
import { useUpdateBackup, useUpdateHold, useUpdatePull, useUpdateStatus } from "@/hooks/use-update-status";
import { UpdateStatusNotice } from "@/components/settings/update-status-notice";
import { UpdatePullNotice } from "@/components/settings/update-pull-notice";
import { UpdateBackupNotice } from "@/components/settings/update-backup-notice";
import { usePushReset } from "@/hooks/use-push-reset";
import { PushResetNotice } from "@/components/settings/push-reset-notice";
import { useComposeRevision } from "@/hooks/use-compose-revision";
import { useOldDatabase } from "@/hooks/use-old-database";
import { OldDatabaseNotice } from "@/components/settings/old-database-notice";
import { NoBackupFolder, ScheduledBackupNotice, ScheduledBackupSection } from "@/components/settings/scheduled-backup-section";
import { useScheduledBackup } from "@/hooks/use-scheduled-backup";
import { ComposeHoldNotice, ComposeRevisionNotice } from "@/components/settings/compose-revision-notice";
import { InstanceCard } from "@/components/settings/instance-card";
import { InsecureTransportNotice } from "@/components/settings/insecure-transport-notice";
import { cn } from "@/lib/utils";
import { PinDigits, pinDialog, pinDialogBody, saveSettingsPin, type PinDigitsHandle } from "@/components/settings/pin-digits";
import { calendarSourceStatus } from "@/lib/calendar-source-status";
import { showsRollbackNotice, showsUpdatedLine } from "@/lib/update-status";
import { usePWA } from "@/hooks/use-pwa";
import React, { useState, useRef, useEffect, useCallback, useMemo } from "react";
import Link from "next/link";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { isPinRequired, relockSettings } from "@/lib/pin-session";
import { useMomentText } from "@/hooks/use-moment-text";
import { WhatsNewDialog } from "@/components/whats-new-dialog";
import { SettingsSearch } from "@/components/settings/settings-search";
import { LegacyImageNotice } from "@/components/settings/legacy-image-notice";
import { SETTINGS_ENTRIES, isEntryVisible, type SettingsCategory } from "@/lib/settings-search/registry";
import { PageHeader } from "@/components/page-header";
import { SettingsCategories, useOpenSettingsCategory, type SettingsCategoryItem } from "@/components/settings/settings-categories";
import { useInstanceSetup } from "@/hooks/use-instance-setup";
import { useEnabledPlugins, isPluginEnabled } from "@/hooks/use-enabled-plugins";
import { getPlugin } from "@/plugins/registry";
import { copyText } from "@/lib/clipboard";
import { useTimeFormat } from "@/hooks/use-time-format";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ConfirmDestructive } from "@/components/confirm-destructive";
import { isUnread, readFailed, type SettingRead } from "@/components/settings/settings-load-gate";
import { usePhotoSourceSetting } from "@/hooks/use-photo-source";
import { useFamilyPhotos } from "@/hooks/use-family-photos";
import { photoSourceReady } from "@/lib/photo-status";

/** Where Tiedenwerk's source lives, linked from the version line at the foot of the page. */
const SOURCE_CODE_URL = "https://github.com/svenger87/tiedenwerk";

// Diagnostics-only push status row. usePushServerConfigured() fires a fetch
// on mount — isolating it here (rendered only while "About & diagnostics"
// is open) keeps that probe from firing on every settings-page load.
function DiagnosticsPushRow({
  label,
  okLabel,
  notConfiguredLabel,
}: {
  label: string;
  okLabel: string;
  notConfiguredLabel: string;
}) {
  const pushServerConfigured = usePushServerConfigured();
  return (
    <div className="flex items-center justify-between gap-3 py-2.5 border-b border-border/50 last:border-b-0">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="flex items-center gap-2 text-sm font-medium">
        {pushServerConfigured ? (
          <span className="text-success-strong">{okLabel}</span>
        ) : (
          <span className="text-muted-foreground">{notConfiguredLabel}</span>
        )}
        <span
          className={`block size-2 shrink-0 rounded-full ${pushServerConfigured ? "bg-success" : "bg-muted-foreground/40"}`}
          aria-hidden="true"
        />
      </span>
    </div>
  );
}

/** Whether the scheduled jobs run, and by name the ones that have not succeeded lately (/api/jobs). */
function DiagnosticsJobsRow({ label, okLabel, overdueLabel }: { label: string; okLabel: string; overdueLabel: (jobs: string) => string }) {
  const { data } = useQuery({
    queryKey: ["overdue-jobs"],
    queryFn: async (): Promise<{ overdue: string[] | null }> => {
      const res = await fetch("/api/jobs");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
  });
  const overdue = data?.overdue;
  return (
    <div className="flex items-center justify-between gap-3 py-2.5 border-b border-border/50 last:border-b-0" data-testid="diagnostics-jobs">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="flex min-w-0 items-center gap-2 text-right text-sm font-medium">
        {!overdue ? (
          <span className="font-normal text-muted-foreground">—</span>
        ) : overdue.length > 0 ? (
          <span className="min-w-0 break-words text-warning-strong">{overdueLabel(overdue.join(", "))}</span>
        ) : (
          <span className="text-success-strong">{okLabel}</span>
        )}
        <span
          className={`block size-2 shrink-0 rounded-full ${!overdue ? "bg-muted-foreground/40" : overdue.length > 0 ? "bg-warning" : "bg-success"}`}
          aria-hidden="true"
        />
      </span>
    </div>
  );
}

/** Fetched when its dialog opens: the QR encoder is of no use to the rest of the page. */
const JoinQr = dynamic(() => import("@/components/join-qr").then((m) => m.JoinQr), { ssr: false });

export default function SettingsPage() {
  useKeyboardShortcuts();
  useSwipeNavigation();
  const t = useTranslations("settings");
  const tCommon = useTranslations("common");
  // Registry keys are full paths ("media.settingsTitle"), across namespaces.
  const tAll = useTranslations();
  const { family, device, clearSession } = useFamilyStore();
  const deleteDevice = useDeleteDevice();
  const isOnline = useIsOnline();
  const { data: version } = useVersionCheck();
  const { data: updateStatus } = useUpdateStatus();
  const { data: updatePull } = useUpdatePull();
  const { data: updateBackup } = useUpdateBackup();
  const { data: updateHold } = useUpdateHold();
  const { data: pushReset } = usePushReset(!!family);
  const { data: composeRevision } = useComposeRevision();
  const { data: oldDatabase } = useOldDatabase();
  const { data: backupAnswer } = useScheduledBackup();
  const scheduledBackup = backupAnswer?.status;
  const realtimeStatus = useRealtimeStatusStore((s) => s.status);
  const { data: instanceSetup } = useInstanceSetup();
  const { open: openCategory, toggle: toggleCategory } = useOpenSettingsCategory();

  // Baked into the bundle at build time (next.config.mjs), so it is whatever
  // build this tab loaded — not what the server is serving now.
  const bundleVersion = process.env.NEXT_PUBLIC_APP_VERSION ?? "—";
  const { updateServiceWorker } = usePWA();
  const bundleIsStale =
    !!version?.current && bundleVersion !== "—" && bundleVersion !== version.current;
  const haQuery = useHomeAssistantStatus();
  const { data: haStatus } = haQuery;
  const haConnected = !!haStatus?.url && !!haStatus?.access_token;
  const haCheck = useHomeAssistantConnectionCheck(haConnected);
  const haNeedsReauth = haConnected && haCheck.data === "unauthorized";
  const haUnreachable = haConnected && isHaUnreachable(haCheck);
  const haLastReached = useHaLastReached(haConnected && openCategory === "about").data;
  const moment = useMomentText();
  const googleQuery = useGoogleCalendarStatus();
  const { data: googleStatus } = googleQuery;
  // Any source counts, not just Google. Reported by a tester on discussion
  // #18: a household syncing via CalDAV — or ICS before that — saw "not
  // connected" permanently, with nothing wrong at their end and no way to
  // tell the label was lying.
  const calendarsQuery = useCalendars();
  const { data: calendarRows } = calendarsQuery;
  const calendarStatus = calendarSourceStatus(googleStatus, calendarRows);
  const bringQuery = useBringSettings();
  const { data: bringSettings } = bringQuery;
  const bringConnected = !!bringSettings?.credentials;
  const bringNeedsReauth = bringConnected && !!bringSettings?.needs_reauth;
  const immichQuery = useImmichStatus();
  const { data: immichStatus } = immichQuery;
  const unsplashQuery = useUnsplashStatus();
  const { data: unsplashStatus } = unsplashQuery;
  const dlnaQuery = useDlnaStatus();
  const { data: dlnaSettings } = dlnaQuery;
  const icloudQuery = useIcloudStatus();
  const { data: icloudSettings } = icloudQuery;
  // "Photos are set up", from what the browser can actually see. The keys for
  // Immich and Unsplash live in `integration_secrets` and are merged in
  // server-side, so testing for them here is false on every correctly
  // configured install. DLNA and iCloud are counted too: this row speaks for
  // the Photos settings page, which has offered four sources since 1.9.0-rc.7
  // while this line knew about two. Asked of the source the family chose:
  // another one being connected shows nobody a photo. Its own uploads need no
  // connection, only a photo.
  const photoSourceQuery = usePhotoSourceSetting();
  const { data: photoSource } = photoSourceQuery;
  const { data: uploads } = useFamilyPhotos(photoSource === "upload", { pageSize: 1 });
  const photosConnected = photoSourceReady(photoSource, {
    immich: isImmichConnected(immichStatus),
    unsplash: !!unsplashStatus,
    dlna: !!dlnaSettings?.control_url,
    icloud: !!icloudSettings?.token,
    uploadedPhotos: uploads?.total ?? 0,
  });
  const photoQueries = [photoSourceQuery, immichQuery, unsplashQuery, dlnaQuery, icloudQuery];
  const [copied, setCopied] = useState(false);
  const queryClient = useQueryClient();
  const { data: pinStatus } = useQuery({
    queryKey: ["pin-status", family?.id],
    queryFn: async (): Promise<{ set: boolean }> => {
      const res = await fetch(`/api/pin?family_id=${family!.id}`);
      if (!res.ok) throw new Error("Failed to load PIN status");
      return res.json();
    },
    enabled: !!family?.id,
  });
  const pinIsSet = !!pinStatus?.set;
  const [pinSaving, setPinSaving] = useState(false);
  // The menu's visibility rule, shared with the search: a plugin switched
  // off hides its page in both. Same policy as useIsPluginEnabled: the saved
  // choice wins, and until one exists (or while it loads) the plugin
  // manifest's default decides, so an opt-in plugin's page neither flashes
  // in while loading nor shows until the family switches the plugin on.
  const { data: enabledPlugins, isPending: pluginsPending } = useEnabledPlugins();
  const pluginEnabled = useCallback(
    (id: string) =>
      isPluginEnabled(pluginsPending ? null : enabledPlugins, id, getPlugin(id)?.defaultEnabled ?? true),
    [pluginsPending, enabledPlugins],
  );
  const menuVisibility = useMemo(() => ({ pluginEnabled }), [pluginEnabled]);
  const [pinDialogOpen, setPinDialogOpen] = useState(false);
  const pinDigitsRef = useRef<PinDigitsHandle>(null);
  // The join-code confirmation opens from the TTL picker, which is gone by
  // then; focus goes back to the button that started it.
  const regenButtonRef = useRef<HTMLButtonElement>(null);
  const { formatDateTime } = useTimeFormat();
  const regenerateJoinCode = useRegenerateJoinCode();
  const renameFamily = useRenameFamily();
  const [regenDialogOpen, setRegenDialogOpen] = useState(false);
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const [regenConfirmOpen, setRegenConfirmOpen] = useState(false);
  const [selectedTtl, setSelectedTtl] = useState<number | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [feedEnabled, setFeedEnabled] = useState(false);
  const [feedUrl, setFeedUrl] = useState<string | null>(null);
  const [feedLoading, setFeedLoading] = useState(false);
  const [feedCopied, setFeedCopied] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [deleteFamilyOpen, setDeleteFamilyOpen] = useState(false);
  const [deleteConfirmName, setDeleteConfirmName] = useState("");
  const [isDeletingFamily, setIsDeletingFamily] = useState(false);

  useEffect(() => {
    if (!family?.id) return;
    let cancelled = false;
    fetch(`/api/calendar/feed/status?family_id=${family.id}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) setFeedEnabled(!!data.enabled);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [family?.id]);

  // "show" fetches the link in use, "enable" does too and makes one only when
  // there is none (the status above may not have loaded), "rotate" replaces
  // it, "off" ends it. All behind the settings PIN on the server.
  const handleFeed = async (action: "show" | "enable" | "rotate" | "off") => {
    if (!family?.id || feedLoading) return;
    setFeedLoading(true);
    try {
      const request = (method: "POST" | "DELETE", show?: true) =>
        fetch("/api/calendar/feed", {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ family_id: family.id, show }),
        });
      let res =
        action === "off" ? await request("DELETE") : await request("POST", action === "rotate" ? undefined : true);
      if (action === "enable" && res.status === 404) res = await request("POST");
      if (await isPinRequired(res)) {
        relockSettings();
        return;
      }
      if (action === "show" && res.status === 404) {
        // Switched off on another screen in the meantime.
        setFeedEnabled(false);
        return;
      }
      if (!res.ok) throw new Error(`Feed request failed: ${res.status}`);
      const data = await res.json();
      setFeedUrl(action === "off" ? null : data.url);
      setFeedEnabled(action !== "off");
    } catch (err) {
      console.error("settings: calendar feed failed:", err);
      toast.error(t(action === "off" ? "feedOffFailed" : action === "show" ? "feedShowFailed" : "feedFailed"));
    } finally {
      setFeedLoading(false);
    }
  };

  const handleFeedCopy = async () => {
    if (!feedUrl) return;
    if (await copyText(feedUrl)) {
      setFeedCopied(true);
      setTimeout(() => setFeedCopied(false), 2000);
    } else {
      toast.error(tCommon("copyFailed"));
    }
  };

  // One .zip with the document and every uploaded file (/api/export/archive),
  // streamed straight to the browser's own download, which shows its
  // progress: a photo library is gigabytes, and a fetch would hold all of it
  // in memory first. The button stays busy for a moment so it isn't pressed
  // twice while the download starts. Asked first (HEAD) whether it would
  // work: of a download that is refused the browser shows no reason.
  const handleExport = async () => {
    if (!family?.id || isExporting) return;
    setIsExporting(true);
    const href = `/api/export/archive?family_id=${encodeURIComponent(family.id)}`;
    const status = await fetch(href, { method: "HEAD" }).then((r) => r.status, () => 0);
    if (status !== 200) {
      toast.error(t(status === 413 ? "exportTooLarge" : "exportFailed"), { duration: 20_000 });
      setIsExporting(false);
      return;
    }
    const a = document.createElement("a");
    a.href = href;
    a.download = `tiedenwerk-backup-${format(new Date(), "yyyy-MM-dd")}.zip`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast(t("exportStarted"));
    setTimeout(() => setIsExporting(false), 5000);
  };

  const statusDot = (color: string) => (
    <span className={`block size-2 shrink-0 rounded-full ${color}`} aria-hidden="true" />
  );
  const integrationStatus = (
    connected: boolean,
    needsReauth: boolean,
    unreachable = false,
    /** What the answer was read from: "Not connected" is only said once all of it was. */
    reads: SettingRead[] = []
  ): { node: React.ReactNode; right: React.ReactNode } => {
    if (needsReauth) {
      return {
        node: <span className="text-destructive font-medium">{t("statusError")}</span>,
        right: statusDot("bg-destructive"),
      };
    }
    if (connected && unreachable) {
      return {
        node: <span className="text-warning-strong font-medium">{t("statusUnreachable")}</span>,
        right: statusDot("bg-warning"),
      };
    }
    if (connected) {
      return {
        node: <span className="text-success-strong font-medium">{t("statusConnected")}</span>,
        right: statusDot("bg-success"),
      };
    }
    if (reads.some(isUnread)) {
      const failed = reads.some(readFailed);
      return {
        node: <span className="text-muted-foreground">{failed ? t("statusUnknown") : tCommon("loading")}</span>,
        right: statusDot(failed ? "bg-warning" : "bg-muted-foreground/40"),
      };
    }
    return {
      node: <span className="text-muted-foreground">{t("statusNotConnected")}</span>,
      right: statusDot("bg-muted-foreground/40"),
    };
  };

  // Diagnostics card row: label + colored dot + status text. Reuses the
  // statusDot()/integrationStatus() pattern above rather than a heavier
  // component — this card renders zero new queries, only existing hooks.
  const diagRow = (label: string, status: React.ReactNode, dot: React.ReactNode, detail?: string) => (
    <div className="flex items-center justify-between gap-3 py-2.5 border-b border-border/50 last:border-b-0">
      <span className="min-w-0 text-sm text-muted-foreground">
        {label}
        {detail && <span className="block text-xs">{detail}</span>}
      </span>
      <span className="flex shrink-0 items-center gap-2 text-sm font-medium">
        {status}
        {dot}
      </span>
    </div>
  );

  const copyJoinCode = async () => {
    if (!family?.join_code) return;
    if (await copyText(family.join_code)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } else {
      toast.error(tCommon("copyFailed"));
    }
  };

  const startEditingName = () => {
    setNameDraft(family?.name ?? "");
    setEditingName(true);
  };

  const cancelEditingName = () => {
    setEditingName(false);
    setNameDraft(family?.name ?? "");
  };

  const handleSaveName = () => {
    const trimmed = nameDraft.trim();
    if (!trimmed || trimmed === family?.name) {
      // No-op: unchanged or empty name never fires the mutation.
      setEditingName(false);
      setNameDraft(family?.name ?? "");
      return;
    }
    renameFamily.mutate(
      { name: trimmed },
      {
        onSuccess: () => {
          toast.success(t("familyRenamed"));
          setEditingName(false);
        },
        onError: (err) => {
          console.error("settings: rename family failed:", err);
          toast.error(t("renameFailed"));
        },
      }
    );
  };

  const handleDeleteFamily = async () => {
    if (!family?.id || isDeletingFamily) return;
    setIsDeletingFamily(true);
    try {
      const res = await fetch("/api/family", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          family_id: family.id,
          confirm_name: deleteConfirmName,
        }),
      });
      if (await isPinRequired(res)) {
        setIsDeletingFamily(false);
        relockSettings();
        return;
      }
      if (!res.ok) throw new Error(`Delete failed: ${res.status}`);
      await forgetFamily();
      clearSession();
      window.location.href = "/join";
    } catch (err) {
      console.error("settings: delete family failed:", err);
      toast.error(t("deleteFamilyFailed"));
      setIsDeletingFamily(false);
    }
  };

  // The four boxes are shared with the setup wizard's PIN step (RFC-024 §8).
  const handlePinComplete = (entered: string) => {
    if (!family?.id || pinSaving) return;
    setPinSaving(true);
    saveSettingsPin(family.id, entered)
      .then((result) => {
        if (result === "pin_required") {
          setPinDialogOpen(false);
          relockSettings();
          return;
        }
        toast.success(t("pinSavedToastTitle"), { description: t("pinSavedToastDescription") });
        setPinDialogOpen(false);
        queryClient.invalidateQueries({ queryKey: ["pin-status", family.id] });
        queryClient.invalidateQueries({ queryKey: ["setup-state"] });
      })
      .catch((err) => {
        console.error("settings: PIN save failed:", err);
        toast.error(t("pinSaveFailed"));
        pinDigitsRef.current?.reset();
      })
      .finally(() => setPinSaving(false));
  };

  const handleRemovePin = () => {
    if (!family?.id) return;
    fetch("/api/pin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ family_id: family.id, action: "remove" }),
    })
      .then(async (res) => {
        if (await isPinRequired(res)) {
          setPinDialogOpen(false);
          relockSettings();
          return;
        }
        if (!res.ok) throw new Error(`PIN remove failed: ${res.status}`);
        try { sessionStorage.removeItem("tiedenwerk_settings_unlock"); } catch { /* noop */ }
        toast.success(t("pinRemovedToastTitle"), { description: t("pinRemovedToastDescription") });
        setPinDialogOpen(false);
        queryClient.invalidateQueries({ queryKey: ["pin-status", family.id] });
      })
      .catch((err) => {
        console.error("settings: PIN remove failed:", err);
        toast.error(t("pinRemoveFailed"));
      });
  };

  // Descriptions the registry cannot know: this device's own name.
  const descriptionOverrides = useMemo<Record<string, string>>(
    () => (device?.name ? { devices: device.name } : ({} as Record<string, string>)),
    [device?.name],
  );
  const integrationStatusByHref: Record<string, { connected: boolean; needsReauth: boolean; unreachable?: boolean; reads: SettingRead[] }> = {
    "/settings/calendar": { connected: calendarStatus.connected, needsReauth: calendarStatus.failing, reads: [googleQuery, calendarsQuery] },
    "/settings/bring": { connected: bringConnected, needsReauth: bringNeedsReauth, reads: [bringQuery] },
    "/settings/photos": { connected: photosConnected, needsReauth: false, reads: photoQueries },
    "/settings/homeassistant": { connected: haConnected, needsReauth: haNeedsReauth, unreachable: haUnreachable, reads: [haQuery] },
  };

  // A page's link in its category, from the registry: the same rule (and
  // order) the search uses, so the two cannot disagree about what exists.
  const menuOf = (category: SettingsCategory) =>
    SETTINGS_ENTRIES.filter((e) => e.menu && e.category === category && isEntryVisible(e, menuVisibility)).map((e) => ({
      id: e.id,
      icon: e.icon,
      label: tAll(e.labelKey),
      description: descriptionOverrides[e.id] ?? (e.descriptionKey ? tAll(e.descriptionKey) : ""),
      href: e.href,
    }));
  const menuLinks = (category: SettingsCategory) => {
    const items = menuOf(category);
    if (items.length === 0) return null;
    return (
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {items.map((item) => {
          const status = integrationStatusByHref[item.href];
          const connection = status && integrationStatus(status.connected, status.needsReauth, status.unreachable, status.reads);
          return (
            <Link key={item.id} href={item.href} className="settings-entry">
              <SettingsEntryContent
                icon={item.icon}
                label={item.label}
                description={connection?.node ?? item.description}
                statusDot={connection?.right}
              />
            </Link>
          );
        })}
      </div>
    );
  };
  const menuNames = (category: SettingsCategory) => menuOf(category).map((i) => i.label);
  const summary = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" · ");

  const joinCodeCard = family && (
    <Card id="join-code" data-setting="join-code" className="p-5">
      <div className="flex items-center justify-between gap-3 pb-4 mb-4 border-b border-border">
        {editingName ? (
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Input
              aria-label={t("renameFamilyAria")}
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              className="h-9"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === "Enter") handleSaveName();
                if (e.key === "Escape") cancelEditingName();
              }}
            />
            <Button
              size="icon"
              variant="outline"
              className="size-9 shrink-0"
              onClick={handleSaveName}
              disabled={renameFamily.isPending}
              aria-label={t("saveFamilyNameAria")}
            >
              <Check className="size-4" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="size-9 shrink-0"
              onClick={cancelEditingName}
              disabled={renameFamily.isPending}
              aria-label={t("cancelRenameAria")}
            >
              <X className="size-4" />
            </Button>
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <p className="truncate text-lg font-semibold">{family.name}</p>
            <Button
              size="icon"
              variant="ghost"
              className="size-7 shrink-0"
              aria-label={t("renameFamilyAria")}
              onClick={startEditingName}
            >
              <Pencil className="size-3.5" />
            </Button>
          </div>
        )}
      </div>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground mb-1">{t("joinCodeLabel")}</p>
          {/* A stored family without its code is repaired by the
              family check in AuthGuard within one round trip, so
              hold the code's place rather than drawing a blank that
              reads as "this family has no code". */}
          {family.join_code ? (
            <p className="text-3xl font-mono tracking-[0.3em] font-medium" data-testid="family-join-code">
              {family.join_code}
            </p>
          ) : (
            <Skeleton className="h-9 w-48 my-px" aria-hidden data-testid="family-join-code-pending" />
          )}
          <p className="text-xs text-muted-foreground mt-1">
            {family.join_code_expires_at
              ? t("joinCodeExpiresAt", {
                  date: formatDateTime(family.join_code_expires_at),
                })
              : t("joinCodeNoExpiry")}
          </p>
          <p className="text-xs text-muted-foreground mt-1">{t("joinCodeHint")}</p>
          {family.join_code && (
            <Dialog>
              <DialogTrigger asChild>
                <Button variant="outline" className="mt-3 min-h-11" data-testid="join-qr-open">
                  <QrCode className="size-4" aria-hidden="true" />
                  {t("joinQrButton")}
                </Button>
              </DialogTrigger>
              <DialogContent className="sm:max-w-sm" aria-describedby={undefined}>
                <DialogHeader>
                  <DialogTitle>{t("joinQrTitle")}</DialogTitle>
                </DialogHeader>
                <JoinQr code={family.join_code} />
              </DialogContent>
            </Dialog>
          )}
        </div>
        <div className="flex shrink-0 gap-2">
          <Button
            variant="outline"
            size="icon"
            aria-label={t("copyJoinCodeAria")}
            onClick={copyJoinCode}
            disabled={!family.join_code}
          >
            {copied ? <Check className="size-4 text-success" /> : <Copy className="size-4" />}
          </Button>
          {/* Regenerate trigger — opens the TTL picker */}
          <Button
            ref={regenButtonRef}
            variant="outline"
            size="icon"
            title={t("regenerateCode")}
            aria-label={t("regenerateCode")}
            onClick={() => setRegenDialogOpen(true)}
          >
            <RefreshCw className="size-4" />
          </Button>
        </div>
      </div>
    </Card>
  );

  const feedCard = (
    <Card id="calendar-feed" data-setting="calendar-feed" className="p-4">
      <div className="flex items-center gap-3">
        <div className="p-2 rounded-lg bg-primary/10">
          <Rss className="size-5 text-primary" strokeWidth={1.75} />
        </div>
        <div className="flex-1 min-w-0">
          <p className="font-medium">{t("feedTitle")}</p>
          <p className="text-sm text-muted-foreground">{t("feedDescription")}</p>
        </div>
      </div>

      {feedUrl && (
        <div className="mt-3 flex items-center gap-2">
          <Input aria-label={t("feedTitle")} readOnly value={feedUrl} className="text-xs" onFocus={(e) => e.currentTarget.select()} />
          <Button variant="outline" size="icon" aria-label={t("feedCopy")} onClick={handleFeedCopy} className="shrink-0">
            {feedCopied ? (
              <Check className="size-4 text-success" strokeWidth={1.75} />
            ) : (
              <Copy className="size-4" strokeWidth={1.75} />
            )}
          </Button>
        </div>
      )}

      {/* Rotating the link revokes the calendar feed for every family
          member and every subscribed app. It used to look exactly like
          the benign "download a backup" button 12px above it — same
          variant, same width, no warning until after the click (audit
          KB-64). The consequence now precedes the control, and the
          control reads as destructive, and asks once more. Enabling for
          the first time is not destructive, and neither is showing the
          link again for a second phone. */}
      {feedEnabled && <p className="mt-3 text-xs text-muted-foreground">{t("feedHint")}</p>}

      {feedEnabled ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {!feedUrl && (
            <Button variant="outline" className="flex-1" onClick={() => handleFeed("show")} disabled={feedLoading}>
              {t("feedShow")}
            </Button>
          )}
          <ConfirmDestructive
            title={t("feedRotateConfirmTitle")}
            description={t("feedRotateConfirmDescription")}
            confirmLabel={t("feedRotate")}
            onConfirm={() => handleFeed("rotate")}
          >
            <Button variant="destructive" className="flex-1" disabled={feedLoading}>
              {t("feedRotate")}
            </Button>
          </ConfirmDestructive>
          <ConfirmDestructive
            title={t("feedOffConfirmTitle")}
            description={t("feedOffConfirmDescription")}
            confirmLabel={t("feedOff")}
            onConfirm={() => handleFeed("off")}
          >
            <Button variant="outline" className="flex-1" disabled={feedLoading}>
              {t("feedOff")}
            </Button>
          </ConfirmDestructive>
        </div>
      ) : (
        <Button
          variant="outline"
          className="mt-3 w-full"
          onClick={() => handleFeed("enable")}
          disabled={feedLoading || !family?.id}
        >
          {t("feedEnable")}
        </Button>
      )}
    </Card>
  );

  const pinCard = (
    <Card id="pin" data-setting="pin" className="p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="p-2 rounded-lg bg-primary/10">
            <Lock className="size-5 text-primary" strokeWidth={1.75} />
          </div>
          <div className="min-w-0">
            <p className="font-medium">{t("pinLabel")}</p>
            <p className="text-sm text-muted-foreground">{pinIsSet ? t("pinProtected") : t("pinNotSet")}</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {pinIsSet && (
            <Button variant="ghost" size="icon" onClick={handleRemovePin} aria-label={t("pinRemoveAria")} className="text-destructive hover:text-destructive">
              <Trash2 className="size-4" />
            </Button>
          )}
          <Dialog open={pinDialogOpen} onOpenChange={(open) => {
            setPinDialogOpen(open);
            if (open) setTimeout(() => pinDigitsRef.current?.reset(), 100);
          }}>
            <DialogTrigger asChild>
              <Button variant="outline" size="sm">
                {pinIsSet ? t("pinChangeButton") : t("pinSetButton")}
              </Button>
            </DialogTrigger>
            <DialogContent className={cn(pinDialog, "sm:max-w-sm")}>
              <DialogHeader>
                <DialogTitle>{pinIsSet ? t("pinDialogTitleChange") : t("pinDialogTitleSet")}</DialogTitle>
              </DialogHeader>
              <div className={cn(pinDialogBody, "items-center")}>
                <p className="text-sm text-muted-foreground text-center">{t("pinDialogDescription")}</p>
                <PinDigits ref={pinDigitsRef} onComplete={handlePinComplete} disabled={pinSaving} />
              </div>
            </DialogContent>
          </Dialog>
        </div>
      </div>
    </Card>
  );

  const exportCard = (
    <Card id="data-export" data-setting="data-export" className="p-4">
      <div className="flex items-center gap-3">
        <div className="p-2 rounded-lg bg-primary/10">
          <DatabaseBackup className="size-5 text-primary" strokeWidth={1.75} />
        </div>
        <div className="flex-1 min-w-0">
          <p className="font-medium">{t("dataCardTitle")}</p>
          <p className="text-sm text-muted-foreground">{t("dataCardDescription")}</p>
        </div>
      </div>
      <Button variant="outline" className="mt-4 w-full" onClick={handleExport} disabled={isExporting || !family?.id}>
        {t("exportButton")}
      </Button>

      {/* The automatic backups, or that there are none, for the install's operator (lib/scheduled-backup/). */}
      {backupAnswer?.noFolder ? <NoBackupFolder /> : <ScheduledBackupSection status={scheduledBackup} />}
    </Card>
  );

  const familyExits = (
    <div className="flex flex-wrap justify-center gap-2">
      <ConfirmDestructive
        title={t("leaveFamilyTitle")}
        description={t("leaveFamilyDescription", { name: family?.name ?? "" })}
        confirmLabel={t("leaveFamilyConfirm")}
        onConfirm={async () => {
          // Delete the device row server-side BEFORE clearing the
          // local cookie — otherwise the next visit to /join
          // re-recognizes this device by fingerprint and shows a
          // "Welcome back" rejoin card, making "leave" feel
          // broken. A wall screen leaving needs the settings PIN
          // (DELETE /api/devices/[id]): "pin_required" puts the PIN
          // screen back up and the screen stays in the family. Any
          // other failure is swallowed so the local cookie still
          // clears (better to be logged out client-side than stuck).
          if (device?.id) {
            try {
              await deleteDevice.mutateAsync(device.id);
            } catch (err) {
              if (err instanceof Error && err.message === "pin_required") return;
              console.error("leave-family: device delete failed:", err);
            }
          }
          await forgetFamily();
          clearSession();
          window.location.href = "/join";
        }}
      >
        <Button variant="ghost" className="text-destructive hover:text-destructive">
          {t("leaveFamilyButton")}
        </Button>
      </ConfirmDestructive>

      {/* Danger zone: delete family */}
      <ConfirmDestructive
        open={deleteFamilyOpen}
        onOpenChange={(open) => {
          setDeleteFamilyOpen(open);
          if (!open) setDeleteConfirmName("");
        }}
        title={t("deleteFamilyTitle")}
        description={t("deleteFamilyDescription")}
        body={
          <Input
            aria-label={t("deleteFamilyNameLabel")}
            value={deleteConfirmName}
            onChange={(e) => setDeleteConfirmName(e.target.value)}
            placeholder={family?.name ?? ""}
            autoComplete="off"
          />
        }
        confirmDisabled={!family?.name || deleteConfirmName !== family.name || isDeletingFamily}
        confirmLabel={t("deleteFamilyConfirm")}
        onConfirm={() => void handleDeleteFamily()}
      >
        <Button variant="ghost" className="text-destructive hover:text-destructive">
          {t("deleteFamilyButton")}
        </Button>
      </ConfirmDestructive>
    </div>
  );

  const diagnosticsCard = (
    <Card id="diagnostics" data-setting="diagnostics" className="p-4">
      <div className="flex items-center gap-3 pb-2">
        <div className="p-2 rounded-lg bg-primary/10">
          <Activity className="size-5 text-primary" strokeWidth={1.75} />
        </div>
        <div className="flex-1 min-w-0">
          <p className="font-medium">{t("diagnosticsTitle")}</p>
          <p className="text-sm text-muted-foreground">{t("diagnosticsDescription")}</p>
        </div>
      </div>
      {diagRow(
        t("diagnosticsVersionLabel"),
        <span className="text-muted-foreground font-normal">{version?.current ?? "—"}</span>,
        statusDot("bg-muted-foreground/40")
      )}
      {/* What this tab is actually running, as opposed to what the
          server is. They differ when a page has been open across an
          update — the service worker waits for the user to accept it
          — and until now nothing said so, which made every "broken
          after updating" report impossible to check (issue #185). */}
      {diagRow(
        t("diagnosticsBundleLabel"),
        bundleIsStale ? (
          <button onClick={updateServiceWorker} className="text-warning-strong underline underline-offset-2">
            {t("diagnosticsBundleStale", { version: bundleVersion })}
          </button>
        ) : (
          <span className="text-muted-foreground font-normal">{bundleVersion}</span>
        ),
        statusDot(bundleIsStale ? "bg-warning" : "bg-muted-foreground/40")
      )}
      {diagRow(
        t("diagnosticsNetworkLabel"),
        isOnline ? (
          <span className="text-success-strong">{t("diagnosticsStatusOk")}</span>
        ) : (
          <span className="text-destructive">{t("diagnosticsStatusOffline")}</span>
        ),
        statusDot(isOnline ? "bg-success" : "bg-destructive")
      )}
      {diagRow(
        t("diagnosticsRealtimeLabel"),
        realtimeStatus === "connected" ? (
          <span className="text-success-strong">{t("diagnosticsStatusOk")}</span>
        ) : realtimeStatus === "connecting" ? (
          <span className="text-warning-strong">{t("diagnosticsStatusReconnecting")}</span>
        ) : (
          <span className="text-destructive">{t("diagnosticsStatusOffline")}</span>
        ),
        statusDot(
          realtimeStatus === "connected"
            ? "bg-success"
            : realtimeStatus === "connecting"
              ? "bg-warning"
              : "bg-destructive"
        )
      )}
      {/* Mounted only while this category is open: it probes the server. */}
      {openCategory === "about" && (
        <DiagnosticsPushRow
          label={t("diagnosticsPushLabel")}
          okLabel={t("diagnosticsStatusOk")}
          notConfiguredLabel={t("diagnosticsStatusNotConfigured")}
        />
      )}
      {openCategory === "about" && (
        <DiagnosticsJobsRow
          label={t("diagnosticsJobsLabel")}
          okLabel={t("diagnosticsStatusOk")}
          overdueLabel={(jobs) => t("diagnosticsJobsOverdue", { jobs })}
        />
      )}
      {(() => {
        const ha = integrationStatus(haConnected, haNeedsReauth, haUnreachable, [haQuery]);
        const calendars = integrationStatus(calendarStatus.connected, calendarStatus.failing, false, [googleQuery, calendarsQuery]);
        const bring = integrationStatus(bringConnected, bringNeedsReauth, false, [bringQuery]);
        const photos = integrationStatus(photosConnected, false, false, photoQueries);
        return (
          <>
            {diagRow(t("itemHomeAssistantLabel"), ha.node, ha.right, haLastReached ? `${t("homeassistant.lastReachedLabel")} ${moment(haLastReached)}` : undefined)}
            {diagRow(t("itemCalendarLabel"), calendars.node, calendars.right)}
            {diagRow(t("itemBringLabel"), bring.node, bring.right)}
            {diagRow(t("itemPhotosLabel"), photos.node, photos.right)}
          </>
        );
      })()}
    </Card>
  );

  const networkCard = (
    <Card className="p-4" data-testid="settings-network-card">
      <div className="flex items-center gap-3">
        <Wifi className={`size-5 ${isOnline ? "text-success" : "text-destructive"}`} />
        <div className="flex-1">
          <p className="text-sm font-medium">{isOnline ? t("networkConnected") : t("networkOffline")}</p>
          <p className="text-xs text-muted-foreground">
            {isOnline ? t("networkConnectedDescription") : t("networkOfflineDescription")}
          </p>
        </div>
        <div className={`size-2 rounded-full ${isOnline ? "bg-success animate-pulse" : "bg-destructive"}`} />
      </div>
    </Card>
  );

  const installNeedsAttention =
    !!composeRevision?.outdated ||
    updateHold?.status === "held_compose" ||
    !!oldDatabase ||
    !!updatePull ||
    !!updateBackup ||
    showsRollbackNotice(updateStatus);

  const categories: SettingsCategoryItem[] = [
    {
      id: "family",
      summary: summary(family?.join_code && `${t("joinCodeLabel")} ${family.join_code}`, ...menuNames("family")),
      content: (
        <>
          {joinCodeCard}
          {menuLinks("family")}
        </>
      ),
    },
    {
      id: "calendars",
      summary: summary(...menuNames("calendars"), t("feedTitle")),
      attention: calendarStatus.failing ? "error" : undefined,
      content: (
        <>
          {menuLinks("calendars")}
          {feedCard}
        </>
      ),
    },
    { id: "board", summary: summary(...menuNames("board")), content: menuLinks("board") },
    {
      id: "screens",
      summary: summary(...menuNames("screens")),
      // Push has to be switched on again on some screens (the notice above).
      attention: pushReset && pushReset.length > 0 ? "warning" : undefined,
      content: menuLinks("screens"),
    },
    { id: "look", summary: summary(...menuNames("look")), content: menuLinks("look") },
    {
      id: "connections",
      summary: summary(...menuNames("connections")),
      attention: haNeedsReauth ? "error" : undefined,
      content: menuLinks("connections"),
    },
    {
      id: "data",
      summary: summary(t("pinLabel"), t("dataCardTitle"), ...menuNames("data")),
      attention: scheduledBackup?.failing ? "error" : undefined,
      content: (
        <>
          {pinCard}
          {exportCard}
          {menuLinks("data")}
          {familyExits}
        </>
      ),
    },
    {
      id: "install",
      hidden: !instanceSetup?.operator,
      summary: t("categories.installSummary"),
      attention: installNeedsAttention ? "warning" : undefined,
      content: <InstanceCard />,
    },
    {
      id: "about",
      summary: summary(
        version?.current ? t("appVersionDynamic", { version: version.current }) : t("appVersion"),
        t("diagnosticsTitle"),
      ),
      attention: !isOnline || bundleIsStale ? "warning" : undefined,
      content: (
        <>
          {diagnosticsCard}
          {networkCard}
        </>
      ),
    },
  ];

  return (
    // Two siblings here (the page and the regenerate-code dialog); the PIN
    // guard that used to wrap them now lives in the layout, so every
    // settings sub-page is covered rather than just this index.
    <>
    {/* A screen no taller than 960 px (a 1440×900 laptop, a phone) gets less
        air above and below, and the rows lose 8 px, so every category fits
        above the bottom bar without scrolling. */}
    <main
      id="main-content"
      className="min-h-page p-4 md:p-8 [@media(min-width:768px)_and_(max-height:960px)]:pt-8 [@media(min-width:768px)_and_(max-height:960px)]:pb-2 relative safe-area-inset"
    >
      <div className="relative z-10 max-w-3xl mx-auto">
        <PageHeader
          icon={Settings}
          title={t("title")}
          backHref="/"
          className="mb-5"
          subtitle={[family?.name || t("subtitleNoFamily"), device?.name].filter(Boolean).join(" · ")}
        />

        {/* Everything that needs someone, above the categories and never
            inside one, so closing a category can't hide it. */}
        <div data-testid="settings-notices">
          {/* This page came over plain http from the internet (lib/transport-guard.ts). */}
          <InsecureTransportNotice />
          {/* An automatic update that did not start and was rolled back (RFC-023 §4.11.4). */}
          <UpdateStatusNotice status={updateStatus} />
          <UpdatePullNotice failure={updatePull} />
          <UpdateBackupNotice failure={updateBackup} />
          <ScheduledBackupNotice status={scheduledBackup} />
          {/* The server's push key changed: devices that need push turned on again (RFC-023 §6.4). */}
          <PushResetNotice devices={pushReset} currentDeviceId={device?.id} />
          {/* These three were written for the page's footer; up here they take the notices' width. */}
          <div className="[&>*]:mx-0 [&>*]:mt-0 [&>*]:mb-4 [&>*]:max-w-none">
            {/* The one-file install's compose.yml is older than this image needs (RFC-023 §4.6). */}
            <ComposeRevisionNotice status={composeRevision} />
            {/* kinboard-updater held a release that needs a newer compose.yml (RFC-023 §4.11.3). */}
            <ComposeHoldNotice status={updateHold} />
            {/* The all-in-one image kept the database from before a PostgreSQL upgrade (RFC-024 §4.3). */}
            <OldDatabaseNotice status={oldDatabase} />
          </div>
          {!isOnline && (
            <div
              role="status"
              data-testid="settings-offline-notice"
              className="mb-4 flex items-start gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 px-4 py-3"
            >
              <Wifi className="mt-0.5 size-5 shrink-0 text-destructive" strokeWidth={1.75} aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-sm font-medium">{t("networkOffline")}</p>
                <p className="text-xs text-muted-foreground">{t("networkOfflineDescription")}</p>
              </div>
            </div>
          )}
        </div>

        {/* Once per device, only on an install whose compose file names the
            image by its old name. Above the search and the categories, so it
            is seen before anything is opened. */}
        <LegacyImageNotice />

        {/* The search box. While it holds a query, its results take the place
            of the categories below it. */}
        <SettingsSearch visibility={menuVisibility} descriptionOverrides={descriptionOverrides}>
          <SettingsCategories items={categories} open={openCategory} onToggle={toggleCategory} />
        </SettingsSearch>

        {/* App info footer */}
        <div className="mt-6 [@media(max-height:960px)]:mt-3 pb-4 [@media(max-height:960px)]:pb-1 text-center text-2xs text-muted-foreground space-y-0.5">
          {/* The mark beside the name and version; 24px, the brand's
              smallest size for it. alt is empty: the text names it. */}
          <BrandLogo variant="mark" alt="" className="mx-auto mb-1.5 size-6" />
          <p>
            <button
              type="button"
              onClick={() => setWhatsNewOpen(true)}
              aria-label={t("whatsNewButtonLabel")}
              className="hover:text-foreground hover:underline transition-colors"
            >
              {version?.current
                ? t("appVersionDynamic", { version: version.current })
                : t("appVersion")}
            </button>
            {version?.updateAvailable && version.releaseUrl && (
              <>
                {" · "}
                <a
                  href={version.releaseUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary hover:underline"
                >
                  {t("updateAvailable", { version: version.latest ?? "" })}
                </a>
              </>
            )}
            {" · "}
            {/* The repository root: the version above is package.json's,
                which a build from main shares with the release before it,
                and no commit reaches the client, so a tag link could name
                code this build doesn't run. */}
            <a
              href={SOURCE_CODE_URL}
              target="_blank"
              rel="noopener"
              data-testid="settings-source-code"
              className="hover:text-foreground hover:underline transition-colors"
            >
              {t("sourceCode")}
            </a>
            {" · "}
            <Link href="/" data-way-back="" className="hover:text-foreground hover:underline transition-colors">
              {t("backToDashboard")}
            </Link>
          </p>
          {updateStatus && showsUpdatedLine(updateStatus, new Date()) && (
            <p data-testid="settings-updated-line">
              {t("updateStatus.updatedLine", {
                version: updateStatus.to,
                date: formatDateTime(updateStatus.at),
              })}
            </p>
          )}
          {device && <p>{t("deviceLabel", { name: device.name || device.id.slice(0, 8) })}</p>}
        </div>
      </div>
    </main>

    <WhatsNewDialog open={whatsNewOpen} onOpenChange={setWhatsNewOpen} />

    {/* TTL picker — sibling root, no nesting with AlertDialog */}
    <Dialog open={regenDialogOpen} onOpenChange={setRegenDialogOpen}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{t("regenerateCode")}</DialogTitle>
          <DialogDescription>{t("ttlQuestion")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3 py-2">
          {(
            [
              { label: t("ttlNever"), value: null },
              { label: t("ttl1h"), value: 1 },
              { label: t("ttl24h"), value: 24 },
              { label: t("ttl7d"), value: 168 },
            ] as { label: string; value: number | null }[]
          ).map(({ label, value }) => (
            <Button
              key={String(value)}
              variant={selectedTtl === value ? "default" : "outline"}
              className="w-full justify-start"
              onClick={() => {
                setSelectedTtl(value);
                setRegenDialogOpen(false);
                setRegenConfirmOpen(true);
              }}
            >
              {label}
            </Button>
          ))}
        </div>
      </DialogContent>
    </Dialog>

    {/* Confirm dialog — sibling root, no nesting with Dialog */}
    <ConfirmDialog
      open={regenConfirmOpen}
      onOpenChange={setRegenConfirmOpen}
      title={t("regenerateCode")}
      description={t("regenerateConfirm")}
      confirmLabel={t("regenerateCode")}
      returnFocusTo={regenButtonRef}
      onConfirm={() => {
        setRegenConfirmOpen(false);
        regenerateJoinCode.mutate(
          { ttlHours: selectedTtl },
          {
            onSuccess: () => {
              toast.success(t("regenerateSuccess"));
            },
            onError: (err) => {
              // pin_required puts the PIN screen back up on its own.
              if (err.message !== "pin_required") toast.error(t("regenerateFailed"));
            },
          }
        );
      }}
    />
    </>
  );
}
