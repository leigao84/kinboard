"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useShowSaved } from "@/hooks/use-show-saved";
import { presetColorName } from "@/lib/preset-colors";
import { Rss, Plus, Copy, Check, AlertTriangle, Loader2, Info, RefreshCw, Users, ChevronRight } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PageHeader } from "@/components/page-header";
import { toast } from "sonner";
import {
  useCalendars,
  useCreateIcsCalendar,
  useUpdateIcsCalendar,
  useDeleteCalendar,
  useIcsSync,
  usePeople,
} from "@/hooks";
import type { Calendar } from "@/types/database";
import { copyText } from "@/lib/clipboard";
import { icsTestReasonKey } from "@/lib/ics-failure";
import { closesSchool } from "@/lib/no-school-calendars";
import { RequestError } from "@/lib/user-error";
import { isPinRequired, relockSettings } from "@/lib/pin-session";
import { useTimeFormat } from "@/hooks/use-time-format";
import { CalendarSourceList } from "@/components/settings/calendar-source-list";
import { ANNOUNCE_FAILURE } from "@/lib/app-query-client";
import { isUnread, SettingsLoadGate } from "@/components/settings/settings-load-gate";

const PRESET_COLORS = [
  "#3b82f6",
  "#ec4899",
  "#a855f7",
  "#22c55e",
  "#f97316",
  "#06b6d4",
  "#eab308",
  "#ef4444",
  "#64748b",
];

interface FeedFormState {
  name: string;
  url: string;
  color: string;
  person_id: string | null;
  is_holidays: boolean;
  closes_school: boolean;
  is_waste_collection: boolean;
}

interface TestResult {
  ok: boolean;
  eventCount?: number;
  firstEventTitle?: string | null;
  reason?: string;
}

const emptyForm = (): FeedFormState => ({
  name: "",
  url: "",
  color: PRESET_COLORS[0],
  person_id: null,
  is_holidays: false,
  closes_school: false,
  is_waste_collection: false,
});

export default function IcsSettingsPage() {
  const t = useTranslations("settings.ics");
  const tColorNames = useTranslations("colorNames");
  const tReasons = useTranslations("settings.ics.testReasons");
  const tCommon = useTranslations("common");
  const { clockLocale } = useTimeFormat();

  const calendarsQuery = useCalendars();
  const { data: allCalendars = [] } = calendarsQuery;
  const { data: people = [] } = usePeople();
  const showSaved = useShowSaved();
  const createIcs = useCreateIcsCalendar();
  const updateCalendar = useUpdateIcsCalendar();
  const deleteCalendar = useDeleteCalendar({ meta: ANNOUNCE_FAILURE });
  const icsSync = useIcsSync();

  async function handleSyncNow() {
    try {
      const result = await icsSync.mutateAsync();
      // Some or all feeds failed: each row says why.
      const partly = result.failed > 0;
      toast[partly ? "warning" : "success"](t(partly ? "syncPartialTitle" : "syncSuccessTitle"), {
        description: t("syncSuccessBody", {
          succeeded: result.succeeded,
          failed: result.failed,
        }),
      });
    } catch (err) {
      console.error("ICS sync failed", err);
      toast.error(t("syncErrorTitle"));
    }
  }

  const icsCalendars = allCalendars.filter(
    (c) => c.ics_url != null
  );

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingCalendar, setEditingCalendar] = useState<Calendar | null>(null);
  const [form, setForm] = useState<FeedFormState>(emptyForm());
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [isTesting, setIsTesting] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const isSaving = createIcs.isPending || updateCalendar.isPending;

  const openAddDialog = () => {
    setEditingCalendar(null);
    setForm(emptyForm());
    setTestResult(null);
    setDialogOpen(true);
  };

  const openEditDialog = (cal: Calendar) => {
    setEditingCalendar(cal);
    setForm({
      name: cal.name,
      url: cal.ics_url ?? "",
      color: cal.color,
      person_id: cal.person_id,
      is_holidays: cal.is_holidays ?? false,
      closes_school: closesSchool(cal),
      is_waste_collection: cal.is_waste_collection ?? false,
    });
    setTestResult(null);
    setDialogOpen(true);
  };

  const handleTest = async () => {
    if (!form.url.trim()) return;
    setIsTesting(true);
    setTestResult(null);
    try {
      const res = await fetch("/api/calendar/test-ics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: form.url.trim() }),
      });
      if (await isPinRequired(res)) return relockSettings();
      const data = (await res.json()) as TestResult;
      setTestResult(data);
    } catch (err) {
      console.error("ICS feed test failed", err);
      setTestResult({ ok: false });
    } finally {
      setIsTesting(false);
    }
  };

  const handleSaveError = (err: Error) => {
    // The PIN screen is back up.
    if (err.message === "pin_required") return;
    const reason = err instanceof RequestError ? err.reason : undefined;
    if (reason) setTestResult({ ok: false, reason });
    else toast.error(t("toastError"));
  };

  const handleSave = async () => {
    if (!form.name.trim() || !form.url.trim()) return;

    if (editingCalendar) {
      updateCalendar.mutate(
        {
          calendar_id: editingCalendar.id,
          name: form.name.trim(),
          color: form.color,
          person_id: form.person_id,
          is_holidays: form.is_holidays,
          closes_school: form.closes_school,
          is_waste_collection: form.is_waste_collection,
          ...(form.url.trim() !== editingCalendar.ics_url ? { ics_url: form.url.trim() } : {}),
        },
        {
          onSuccess: () => {
            showSaved(editingCalendar.id, t("toastUpdated"));
            setDialogOpen(false);
          },
          onError: handleSaveError,
        }
      );
    } else {
      createIcs.mutate(
        {
          name: form.name.trim(),
          color: form.color,
          ics_url: form.url.trim(),
          person_id: form.person_id,
          is_holidays: form.is_holidays,
          closes_school: form.closes_school,
          is_waste_collection: form.is_waste_collection,
        },
        {
          onSuccess: (calendar) => {
            showSaved(calendar.id, t("toastAdded"));
            setDialogOpen(false);
          },
          onError: handleSaveError,
        }
      );
    }
  };

  const handleDelete = (calId: string) => {
    deleteCalendar.mutate(calId, {
      onSuccess: () => {
        toast.success(t("toastDeleted"));
      },
    });
  };

  const copyUrl = async (cal: Calendar) => {
    if (!cal.ics_url) return;
    if (await copyText(cal.ics_url)) {
      setCopiedId(cal.id);
      setTimeout(() => setCopiedId(null), 2000);
    } else {
      toast.error(tCommon("copyFailed"));
    }
  };

  const formatLastSynced = (ts: string | null) => {
    if (!ts) return t("neverSynced");
    const d = new Date(ts);
    return t("lastSynced", { time: d.toLocaleString(clockLocale) });
  };

  return (
    <main
      id="main-content"
      className="min-h-page p-4 md:p-8 md:pt-20 relative safe-area-inset"
    >
      <div className="relative z-10 max-w-2xl mx-auto flex flex-col gap-6">
        <PageHeader
          icon={Rss}
          title={t("title")}
          subtitle={t("subtitle")}
          actions={
            <>
              {icsCalendars.length > 0 && (
                <Button
                  onClick={handleSyncNow}
                  size="sm" className="min-h-11"
                  variant="outline"
                  disabled={icsSync.isPending}
                  aria-label={t("syncNow")}
                >
                  <RefreshCw
                    className={`size-4 mr-2 ${icsSync.isPending ? "animate-spin" : ""}`}
                  />
                  {icsSync.isPending ? t("syncing") : t("syncNow")}
                </Button>
              )}
              <Button onClick={openAddDialog} size="sm" className="min-h-11">
                <Plus className="size-4 mr-2" />
                {t("addButton")}
              </Button>
            </>
          }
        />

        {isUnread(calendarsQuery) ? (
          <SettingsLoadGate queries={[calendarsQuery]} />
        ) : (
          <CalendarSourceList
            t={t}
            icon={Rss}
            calendars={icsCalendars}
            onAdd={openAddDialog}
            onEdit={openEditDialog}
            onDelete={handleDelete}
            badges={(cal) => (
              <>
                {cal.is_holidays && (
                  <Badge variant="secondary" className="text-xs shrink-0">
                    {t("holidaysBadge")}
                  </Badge>
                )}
                {closesSchool(cal) && (
                  <Badge variant="secondary" className="text-xs shrink-0">
                    {t("noSchoolBadge")}
                  </Badge>
                )}
                {cal.is_waste_collection && (
                  <Badge variant="secondary" className="text-xs shrink-0">
                    {t("wasteBadge")}
                  </Badge>
                )}
              </>
            )}
            details={(cal) => (
              <>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {formatLastSynced(cal.last_synced_at)}
                </p>
                <p className="text-xs text-muted-foreground truncate mt-0.5 font-mono">
                  {cal.ics_url}
                </p>
                {cal.ics_last_error && (
                  <p data-sync-error className="text-xs text-destructive mt-1 flex items-start gap-1.5">
                    <AlertTriangle className="size-3.5 shrink-0 mt-px" />
                    <span className="min-w-0">
                      {t("syncProblem", { reason: tReasons(icsTestReasonKey(cal.ics_last_error)) })}
                    </span>
                  </p>
                )}
              </>
            )}
            actions={(cal) => (
              <Button
                variant="ghost"
                size="icon"
                className="size-11"
                onClick={() => copyUrl(cal)}
                title={t("copyUrlTitle")}
              >
                {copiedId === cal.id ? (
                  <Check className="size-4 text-success" />
                ) : (
                  <Copy className="size-4" />
                )}
              </Button>
            )}
          />
        )}

        {/* Person assignment is family-wide, not per source: a name in an
            event's title is matched automatically, and the shared mapping
            rules apply to ICS events exactly as to Google and CalDAV ones.
            The rules editor lives on the Google settings page, outside its
            connected gate, so ICS households can use it too — point there
            rather than growing a second editor here. */}
        <Link
          href="/settings/google#person-mapping"
          className="block group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:ring-offset-4 focus-visible:ring-offset-background rounded-lg"
        >
          <Card
            id="person-mapping"
            data-setting="person-mapping"
            className="p-5 flex items-center gap-4 group-hover:bg-muted/30 transition-colors"
          >
            <div className="p-3 rounded-xl bg-primary/10 shrink-0">
              <Users className="size-6 text-primary" />
            </div>
            <div className="flex-1 min-w-0">
              <h2 className="font-medium mb-1">{t("peopleHeading")}</h2>
              <p className="text-sm text-muted-foreground">{t("peopleDescription")}</p>
            </div>
            <ChevronRight className="size-5 text-muted-foreground shrink-0" />
          </Card>
        </Link>
      </div>

      {/* Add / Edit dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {editingCalendar ? t("dialogEditTitle") : t("dialogAddTitle")}
            </DialogTitle>
          </DialogHeader>

          <div className="flex flex-col gap-4 py-2">
            {/* Name */}
            <div className="grid gap-1.5">
              <Label htmlFor="ics-name">{t("nameLabel")}</Label>
              <Input
                id="ics-name"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder={t("namePlaceholder")}
              />
            </div>

            {/* URL */}
            <div className="grid gap-1.5">
              <Label htmlFor="ics-url">{t("urlLabel")}</Label>
              <Input
                id="ics-url"
                value={form.url}
                onChange={(e) => {
                  setForm((f) => ({ ...f, url: e.target.value }));
                  setTestResult(null);
                }}
                placeholder={t("urlPlaceholder")}
              />
              <p className="text-xs text-muted-foreground">{t("urlHint")}</p>

              {/* iCloud tip */}
              <div className="flex items-start gap-2 rounded-lg bg-primary/5 border border-primary/10 p-3 text-xs text-muted-foreground">
                <Info className="size-3.5 mt-0.5 text-primary shrink-0" />
                <span>{t("icloudTip")}</span>
              </div>

              {/* Test button + result */}
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm" className="min-h-11"
                  onClick={handleTest}
                  disabled={!form.url.trim() || isTesting}
                >
                  {isTesting ? (
                    <>
                      <Loader2 className="size-4 mr-2 animate-spin" />
                      {t("testingLabel")}
                    </>
                  ) : (
                    t("testButton")
                  )}
                </Button>

                {testResult && (
                  <span
                    className={`text-sm ${testResult.ok ? "text-success-strong" : "text-destructive"}`}
                  >
                    {testResult.ok
                      ? testResult.eventCount === 0
                        ? t("testNoEvents")
                        : t("testSuccess", { count: testResult.eventCount ?? 0 })
                      : t("testFailed", { error: tReasons(icsTestReasonKey(testResult.reason)) })}
                  </span>
                )}
              </div>
            </div>

            {/* Color */}
            <div className="grid gap-1.5">
              <Label>{t("colorLabel")}</Label>
              <div className="flex flex-wrap gap-2">
                {PRESET_COLORS.map((c) => (
                  <button aria-label={tColorNames(presetColorName(c))} aria-pressed={form.color === c}
                    key={c}
                    type="button"
                    onClick={() => setForm((f) => ({ ...f, color: c }))}
                    className="size-10 rounded-full ring-offset-2 ring-offset-background transition-all"
                    style={{
                      backgroundColor: c,
                      outline: form.color === c ? `3px solid ${c}` : "3px solid transparent",
                    }}
                  />
                ))}
                {/* Custom color */}
                <input
                  type="color"
                  value={form.color}
                  onChange={(e) => setForm((f) => ({ ...f, color: e.target.value }))}
                  className="size-10 rounded-full border border-border cursor-pointer bg-transparent p-0"
                  title={t("customColorTitle")}
                />
              </div>
            </div>

            {/* Person assignment */}
            <div className="grid gap-1.5">
              <Label htmlFor="ics-person">{t("personLabel")}</Label>
              <Select
                value={form.person_id ?? "none"}
                onValueChange={(v) =>
                  setForm((f) => ({ ...f, person_id: v === "none" ? null : v }))
                }
              >
                <SelectTrigger id="ics-person">
                  <SelectValue placeholder={t("personPlaceholder")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t("personPlaceholder")}</SelectItem>
                  {people.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Toggles */}
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-4">
                <Label htmlFor="ics-holidays" className="font-normal">
                  {t("isHolidaysLabel")}
                </Label>
                <Switch
                  aria-label={t("isHolidaysLabel")}
                  id="ics-holidays"
                  checked={form.is_holidays}
                  onCheckedChange={(v) => setForm((f) => ({ ...f, is_holidays: v }))}
                />
              </div>
              <p className="text-xs text-muted-foreground">{t("isHolidaysHint")}</p>
              <div className="flex items-center justify-between gap-4">
                <Label htmlFor="ics-no-school" className="font-normal">
                  {t("closesSchoolLabel")}
                </Label>
                <Switch
                  aria-label={t("closesSchoolLabel")}
                  id="ics-no-school"
                  checked={form.closes_school}
                  onCheckedChange={(v) => setForm((f) => ({ ...f, closes_school: v }))}
                />
              </div>
              <p className="text-xs text-muted-foreground">{t("closesSchoolHint")}</p>
              <div className="flex items-center justify-between gap-4">
                <Label htmlFor="ics-waste" className="font-normal">
                  {t("isWasteLabel")}
                </Label>
                <Switch
                  aria-label={t("isWasteLabel")}
                  id="ics-waste"
                  checked={form.is_waste_collection}
                  onCheckedChange={(v) =>
                    setForm((f) => ({ ...f, is_waste_collection: v }))
                  }
                />
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              {tCommon("cancel")}
            </Button>
            <Button
              onClick={handleSave}
              disabled={!form.name.trim() || !form.url.trim() || isSaving}
            >
              {isSaving ? (
                <>
                  <Loader2 className="size-4 mr-2 animate-spin" />
                  {t("savingLabel")}
                </>
              ) : (
                t("saveButton")
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
