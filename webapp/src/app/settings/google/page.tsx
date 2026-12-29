"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { motion } from "framer-motion";
import { useTranslations } from "next-intl";
import {
  Calendar,
  RefreshCw,
  AlertCircle,
  Clock,
  Plus,
  Trash2,
  Users,
  TestTube2,
  Loader2,
  PartyPopper,
  School,
  Recycle,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { IntegrationStatusBanner } from "@/components/integration-status-banner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/page-header";
import { GoogleClientCard } from "@/components/settings/install-key-cards";
import { GoogleRedirectHint } from "@/components/settings/google-redirect-hint";
import { GoogleContactsCard } from "@/components/settings/google-contacts-card";
import { toast } from "sonner";
import {
  PersonMappingRule,
  MatchType,
  testRules,
} from "@/lib/calendar-person-matcher";
import {
  useGoogleConfigured,
  useGoogleSetup,
  useGoogleCalendarStatus,
  useGoogleCalendars,
  useUpdateEnabledCalendars,
  useGoogleCalendarSync,
  useDisconnectGoogleCalendar,
  useUpdateMappingRules,
  useUpdateAutoSync,
  getGoogleAuthUrl,
  usePeople,
  useCalendars,
  useUpdateCalendar,
  useEvents,
} from "@/hooks";
import { useFamilyStore } from "@/stores/family-store";
import { useDraft } from "@/hooks/use-draft";

import { addDays, startOfDay } from "date-fns";
import { ANNOUNCE_FAILURE } from "@/lib/app-query-client";
import { closesSchool } from "@/lib/no-school-calendars";
import { isUnread, SettingsLoadGate } from "@/components/settings/settings-load-gate";

export default function GoogleSettingsPage() {
  const t = useTranslations("settings.google");
  const searchParams = useSearchParams();
  const { family } = useFamilyStore();

  // Query hooks
  const { data: googleConfigured } = useGoogleConfigured();
  const { data: googleSetup } = useGoogleSetup();
  const isUnconfigured = googleConfigured === false;
  const statusQuery = useGoogleCalendarStatus();
  const { data: googleStatus } = statusQuery;
  const isConnected = !!googleStatus?.access_token;
  const { data: calendars, isLoading: calendarsLoading } = useGoogleCalendars(isConnected);
  const { data: people } = usePeople();
  const { data: localCalendars } = useCalendars();

  // Fetch recent events for testing rules - memoized to prevent infinite refetches
  const { startDate, endDate } = useMemo(() => {
    const today = new Date();
    return {
      startDate: startOfDay(today).toISOString(),
      endDate: addDays(today, 30).toISOString(),
    };
  }, []);
  const { data: events } = useEvents(startDate, endDate);

  // Get unique event titles for testing
  const eventTitles = events?.map((e) => e.title).slice(0, 10) || [];

  // Mutation hooks
  const updateEnabledCalendars = useUpdateEnabledCalendars();
  const syncCalendar = useGoogleCalendarSync();
  const disconnectGoogle = useDisconnectGoogleCalendar();
  const updateMappingRules = useUpdateMappingRules();
  const updateCalendar = useUpdateCalendar({ meta: ANNOUNCE_FAILURE });
  const updateAutoSync = useUpdateAutoSync();

  // Local state
  // Each change is saved at once; the copy here shows it while the save runs,
  // so a refetch landing meanwhile (a window focus) cannot flip it back.
  const enabledDraft = useDraft(googleStatus?.enabled_calendars, (ids) => ids ?? []);
  const enabledCalendarIds = enabledDraft.value;
  const rulesDraft = useDraft(googleStatus?.mapping_rules, (rules) => rules ?? []);
  const mappingRules = rulesDraft.value;
  const [ruleDialogOpen, setRuleDialogOpen] = useState(false);
  const [newRulePattern, setNewRulePattern] = useState("");
  const [newRulePerson, setNewRulePerson] = useState("");
  const [newRuleMatchType, setNewRuleMatchType] = useState<MatchType>("contains");
  const [showTestResults, setShowTestResults] = useState(false);
  const [syncProgress, setSyncProgress] = useState(0);

  // Handle OAuth callback messages
  useEffect(() => {
    const success = searchParams.get("success");
    const error = searchParams.get("error");

    if (success) {
      toast.success(t("connectedToastTitle"), {
        description: t("connectedToastDescription"),
      });
      // Clear URL params
      window.history.replaceState({}, "", "/settings/google");
    } else if (error && error !== "pin_required") {
      // PinGuard answers pin_required, before it asks for the PIN.
      toast.error(t("errorToastTitle"), {
        description: t("errorToastDescriptionPrefix", { error }),
      });
      window.history.replaceState({}, "", "/settings/google");
    }
  }, [searchParams, t]);

  const handleConnect = () => {
    if (!family?.id) return;
    window.location.href = getGoogleAuthUrl(family.id);
  };

  const handleDisconnect = async () => {
    try {
      await disconnectGoogle.mutateAsync();
      toast.success(t("disconnectedToastTitle"), {
        description: t("disconnectedToastDescription"),
      });
    } catch {
      toast.error(t("errorToastTitle"), {
        description: t("disconnectFailedToast"),
      });
    }
  };

  // A calendar just ticked has no events until a sync has run. One sync at a
  // time: another tick meanwhile asks for one more after it.
  const tickSync = useRef({ running: false, again: false });
  const syncAfterTick = async () => {
    const state = tickSync.current;
    state.again = true;
    if (state.running) return;
    state.running = true;
    try {
      while (state.again) {
        state.again = false;
        const result = await syncCalendar.mutateAsync();
        if (!state.again) warnAboutFailedCalendars(result.failed_calendars);
      }
    } catch {
      toast.error(t("syncFailedToastTitle"), {
        description: t("syncFailedToastDescription"),
      });
    } finally {
      state.running = false;
    }
  };

  /** True when there was something to warn about. */
  const warnAboutFailedCalendars = (names?: string[]) => {
    if (!names?.length) return false;
    toast.warning(t("syncPartialToastTitle"), {
      description: t("calendarsFailed", { names: names.join(", ") }),
    });
    return true;
  };

  const handleToggleCalendar = async (id: string) => {
    const newEnabled = enabledCalendarIds.includes(id)
      ? enabledCalendarIds.filter((c) => c !== id)
      : [...enabledCalendarIds, id];

    enabledDraft.set(newEnabled);

    try {
      await updateEnabledCalendars.mutateAsync(newEnabled);
      enabledDraft.settle();
      if (newEnabled.includes(id)) void syncAfterTick();
    } catch (err) {
      // Revert on error
      enabledDraft.reset();
      if (err instanceof Error && err.message === "pin_required") return;
      toast.error(t("errorToastTitle"), {
        description: t("toggleFailedToast"),
      });
    }
  };

  const handleAddRule = async () => {
    if (!newRulePattern.trim() || !newRulePerson) return;

    const newRule: PersonMappingRule = {
      id: Date.now().toString(),
      person_id: newRulePerson,
      match_type: newRuleMatchType,
      pattern: newRulePattern.trim(),
      priority: mappingRules.length > 0 ? Math.max(...mappingRules.map((r) => r.priority)) + 1 : 1,
    };

    const newRules = [...mappingRules, newRule];
    rulesDraft.set(newRules);
    setNewRulePattern("");
    setNewRulePerson("");
    setNewRuleMatchType("contains");
    setRuleDialogOpen(false);

    try {
      await updateMappingRules.mutateAsync(newRules);
      rulesDraft.settle();
    } catch (err) {
      rulesDraft.reset();
      if (err instanceof Error && err.message === "pin_required") return; // the page asks for the PIN
      toast.error(t("errorToastTitle"), {
        description: t("ruleAddFailedToast"),
      });
    }
  };

  const handleDeleteRule = async (id: string) => {
    const newRules = mappingRules.filter((r) => r.id !== id);
    rulesDraft.set(newRules);

    try {
      await updateMappingRules.mutateAsync(newRules);
      rulesDraft.settle();
    } catch (err) {
      rulesDraft.reset();
      if (err instanceof Error && err.message === "pin_required") return; // the page asks for the PIN
      toast.error(t("errorToastTitle"), {
        description: t("ruleDeleteFailedToast"),
      });
    }
  };

  const getPersonById = (id: string) => people?.find((p) => p.id === id);

  const handleSync = async () => {
    setSyncProgress(0);

    // Simulate progress
    const interval = setInterval(() => {
      setSyncProgress((prev) => Math.min(prev + 10, 90));
    }, 200);

    try {
      const result = await syncCalendar.mutateAsync();
      clearInterval(interval);
      setSyncProgress(100);

      if (!warnAboutFailedCalendars(result.failed_calendars)) {
        toast.success(t("syncedToastTitle"), {
          description: t("syncedToastDescription", {
            created: result.created,
            updated: result.updated,
            deleted: result.deleted,
          }),
        });
      }

      setTimeout(() => setSyncProgress(0), 1000);
    } catch {
      clearInterval(interval);
      setSyncProgress(0);
      toast.error(t("syncFailedToastTitle"), {
        description: t("syncFailedToastDescription"),
      });
    }
  };

  // "Synced n minutes ago" reads this clock, not Date.now() during render:
  // read there, the label froze at whatever it said when the page last
  // happened to re-render.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(tick);
  }, []);

  const formatLastSync = (dateStr?: string) => {
    if (!dateStr) return t("syncNever");
    const date = new Date(dateStr);
    const diffMs = now - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    if (diffMins < 1) return t("syncJustNow");
    if (diffMins < 60) return t("syncMinutes", { minutes: diffMins });
    return t("syncHours", { hours: Math.floor(diffMins / 60) });
  };

  const matchTypeLabel = (matchType: MatchType): string => {
    return t(`matchType_${matchType}`);
  };

  const enabledCount = enabledCalendarIds.length;

  if (isUnread(statusQuery)) {
    return (
      <TooltipProvider>
        <main id="main-content" className="min-h-page p-4 md:p-8 md:pt-20 relative safe-area-inset">
          <div className="relative z-10 max-w-2xl mx-auto">
            <PageHeader
              icon={Calendar}
              title={t("title")}
              subtitle={t("subtitle")}
              className="mb-8"
            />
            <SettingsLoadGate queries={[statusQuery]} />
          </div>
        </main>
      </TooltipProvider>
    );
  }

  return (
    <TooltipProvider>
      <main id="main-content" className="min-h-page p-4 md:p-8 md:pt-20 relative safe-area-inset">
        <div className="relative z-10 max-w-2xl mx-auto">
          <PageHeader
            icon={Calendar}
            title={t("title")}
            subtitle={t("subtitle")}
            className="mb-8"
          />

          {/* Without a client there is nothing to connect, so the card comes first. */}
          {isUnconfigured && <GoogleClientCard id="oauth-client" />}

          <IntegrationStatusBanner
            connected={isConnected && !googleStatus?.needs_reauth}
            needsReauth={isConnected && !!googleStatus?.needs_reauth}
            icon={<Calendar className="size-6" strokeWidth={1.75} />}
            serviceName={t("accountTitle")}
            connectedLabel={t("connectedBadge")}
            connectedSubtitle={googleStatus?.email ?? undefined}
            lastSync={isConnected ? formatLastSync(googleStatus?.last_sync) : undefined}
            meta={isConnected && !googleStatus?.auto_sync ? [{ label: "", value: t("autoSyncOff") }] : undefined}
            onConnect={isUnconfigured ? undefined : handleConnect}
            onDisconnect={isConnected && !googleStatus?.needs_reauth ? handleDisconnect : undefined}
            connectLabel={t("connectButton")}
            disconnectLabel={t("disconnectButton")}
            disconnectDialogTitle={t("disconnectDialogTitle")}
            disconnectDialogDescription={t("disconnectDialogDescription")}
            reauthLabel={t("reauthButton")}
            reauthTitle={t("reauthTitle")}
            reauthBody={t("reauthBody")}
            disconnectedTitle={t("notConnectedTitle")}
            disconnectedBody={t("notConnectedDescription")}
            className="mb-6"
          />

          {/* The address to register in Cloud Console, while there is a
              connection to make: before the first one, and when Google wants
              it made again. */}
          {googleSetup?.redirectUri && (!isConnected || !!googleStatus?.needs_reauth) && (
            <GoogleRedirectHint
              redirectUri={googleSetup.redirectUri}
              fixed={googleSetup.redirectFixed}
              accepted={googleSetup.redirectAccepted}
            />
          )}

          {isConnected && (
            <>
              {/* Sync Status */}
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.2 }}
                className="mb-6"
              >
                <Card className="p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <Clock className="size-5 text-muted-foreground" />
                      <div>
                        <p className="text-sm font-medium">{t("lastSyncTitle")}</p>
                        <p className="text-xs text-muted-foreground">
                          {formatLastSync(googleStatus?.last_sync)}
                        </p>
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleSync}
                      disabled={syncCalendar.isPending}
                    >
                      {syncCalendar.isPending ? (
                        <Loader2 className="size-4 mr-2 animate-spin" />
                      ) : (
                        <RefreshCw className="size-4 mr-2" />
                      )}
                      {syncCalendar.isPending ? t("syncing") : t("syncNow")}
                    </Button>
                  </div>
                  {!!googleStatus?.failed_calendars?.length && (
                    <p className="mt-3 border-t border-border/50 pt-3 text-sm text-destructive [overflow-wrap:anywhere]">
                      {t("calendarsFailed", { names: googleStatus.failed_calendars.map((c) => c.name).join(", ") })}
                    </p>
                  )}
                  {syncProgress > 0 && (
                    <div className="mt-4">
                      <Progress value={syncProgress} aria-label={t("syncing")} className="h-1" />
                    </div>
                  )}
                </Card>
              </motion.div>

              {/* Auto Sync Toggle */}
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.25 }}
                className="mb-6"
              >
                <Card id="auto-sync" data-setting="auto-sync" className="p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <RefreshCw className="size-5 text-muted-foreground" />
                      <div>
                        <p className="text-sm font-medium">{t("autoSyncTitle")}</p>
                        <p className="text-xs text-muted-foreground">
                          {t("autoSyncDescription")}
                        </p>
                      </div>
                    </div>
                    <Switch
                      aria-label={t("autoSyncDescription")}
                      checked={googleStatus?.auto_sync ?? false}
                      onCheckedChange={(checked) => updateAutoSync.mutate(checked)}
                      disabled={updateAutoSync.isPending}
                    />
                  </div>
                  {googleStatus?.auto_sync && (
                    <div className="mt-3 pt-3 border-t border-border/50">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-muted-foreground">
                          {t("lastAutoSync", { time: formatLastSync(googleStatus?.last_auto_sync) })}
                        </span>
                        {googleStatus?.auto_sync_error && (
                          <Badge variant="destructive" className="text-xs">
                            <AlertCircle className="size-3 mr-1" />
                            {t("autoSyncErrorBadge")}
                          </Badge>
                        )}
                      </div>
                      {/* Failed calendars are named above, in the reader's language. */}
                      {googleStatus?.auto_sync_error && !googleStatus.failed_calendars?.length && (
                        <p className="text-xs text-destructive mt-2">
                          {googleStatus.auto_sync_error}
                        </p>
                      )}
                    </div>
                  )}
                </Card>
              </motion.div>

              {/* Birthdays from Google Contacts (#625) */}
              {family?.id && !googleStatus?.needs_reauth && (
                <motion.div
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.28 }}
                  className="mb-6"
                >
                  <GoogleContactsCard familyId={family.id} formatTime={formatLastSync} />
                </motion.div>
              )}

              {/* Calendars List */}
              <motion.div id="calendars" data-setting="calendars"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.3 }}
              >
                <div className="flex flex-wrap items-center justify-between gap-3 mb-3 px-1">
                  <h2 className="text-sm font-medium text-muted-foreground">
                    {t("calendarsHeading", { count: enabledCount })}
                  </h2>
                </div>

                <Card className="gap-0 divide-y divide-border/50 py-0">
                  {calendarsLoading ? (
                    <div className="p-8 flex justify-center">
                      <Loader2 className="size-6 animate-spin text-muted-foreground" />
                    </div>
                  ) : calendars && calendars.length > 0 ? (
                    calendars.map((calendar, index) => {
                      // Find local calendar that matches this Google calendar
                      const localCal = localCalendars?.find(
                        (lc) => lc.google_calendar_id === calendar.id
                      );

                      return (
                        <motion.div
                          key={calendar.id}
                          initial={{ opacity: 0, x: -20 }}
                          animate={{ opacity: 1, x: 0 }}
                          transition={{ delay: 0.3 + index * 0.05 }}
                          className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div
                              className="size-4 rounded-full shrink-0"
                              style={{ backgroundColor: calendar.color }}
                            />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <Label className="font-medium [overflow-wrap:anywhere]">{calendar.name}</Label>
                                {calendar.primary && (
                                  <Badge variant="outline" className="text-xs shrink-0">
                                    {t("primaryBadge")}
                                  </Badge>
                                )}
                              </div>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border/50 pt-2 sm:shrink-0 sm:border-0 sm:pt-0">
                            {/* Person assignment */}
                            {localCal && enabledCalendarIds.includes(calendar.id) && (
                              <>
                                <Select
                                  value={localCal.person_id || "none"}
                                  onValueChange={(value) => {
                                    updateCalendar.mutate({
                                      id: localCal.id,
                                      person_id: value === "none" ? null : value,
                                    });
                                  }}
                                >
                                  <SelectTrigger aria-label={t("personLabel")} className="h-11 w-full text-sm sm:w-36">
                                    <SelectValue placeholder={t("personLabel")} />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="none">
                                      <span className="text-muted-foreground">{t("personFamily")}</span>
                                    </SelectItem>
                                    {(people || []).map((person) => (
                                      <SelectItem key={person.id} value={person.id}>
                                        <div className="flex items-center gap-2">
                                          <div
                                            className="size-2 rounded-full"
                                            style={{ backgroundColor: person.color }}
                                          />
                                          {person.name}
                                        </div>
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                                {/* Holidays calendar toggle */}
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <button aria-label={localCal.is_holidays ? t("holidaysTooltip") : t("markHolidaysTooltip")} aria-pressed={!!localCal.is_holidays}
                                      onClick={() => {
                                        updateCalendar.mutate({
                                          id: localCal.id,
                                          is_holidays: !localCal.is_holidays,
                                          // The other switch stays where it is.
                                          closes_school: closesSchool(localCal),
                                        });
                                      }}
                                      className={`grid size-11 place-items-center rounded-xl transition-colors ${
                                        localCal.is_holidays
                                          ? "bg-primary/10 text-primary"
                                          : "text-muted-foreground hover:bg-muted"
                                      }`}
                                    >
                                      <PartyPopper className="size-4" />
                                    </button>
                                  </TooltipTrigger>
                                  <TooltipContent>
                                    <p>{localCal.is_holidays ? t("holidaysTooltip") : t("markHolidaysTooltip")}</p>
                                  </TooltipContent>
                                </Tooltip>
                                {/* No school on its days */}
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <button aria-label={closesSchool(localCal) ? t("closesSchoolTooltip") : t("markClosesSchoolTooltip")} aria-pressed={closesSchool(localCal)}
                                      onClick={() => {
                                        updateCalendar.mutate({ id: localCal.id, closes_school: !closesSchool(localCal) });
                                      }}
                                      className={`grid size-11 place-items-center rounded-xl transition-colors ${
                                        closesSchool(localCal)
                                          ? "bg-primary/10 text-primary"
                                          : "text-muted-foreground hover:bg-muted"
                                      }`}
                                    >
                                      <School className="size-4" />
                                    </button>
                                  </TooltipTrigger>
                                  <TooltipContent>
                                    <p>{closesSchool(localCal) ? t("closesSchoolTooltip") : t("markClosesSchoolTooltip")}</p>
                                  </TooltipContent>
                                </Tooltip>
                                {/* Waste collection calendar toggle */}
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <button aria-label={localCal.is_waste_collection ? t("wasteTooltip") : t("markWasteTooltip")} aria-pressed={!!localCal.is_waste_collection}
                                      onClick={() => {
                                        updateCalendar.mutate({
                                          id: localCal.id,
                                          is_waste_collection: !localCal.is_waste_collection,
                                        });
                                      }}
                                      className={`grid size-11 place-items-center rounded-xl transition-colors ${
                                        localCal.is_waste_collection
                                          ? "bg-primary/10 text-primary"
                                          : "text-muted-foreground hover:bg-muted"
                                      }`}
                                    >
                                      <Recycle className="size-4" />
                                    </button>
                                  </TooltipTrigger>
                                  <TooltipContent>
                                    <p>{localCal.is_waste_collection ? t("wasteTooltip") : t("markWasteTooltip")}</p>
                                  </TooltipContent>
                                </Tooltip>
                              </>
                            )}
                            <Switch
                              aria-label={calendar.name}
                              checked={enabledCalendarIds.includes(calendar.id)}
                              onCheckedChange={() => handleToggleCalendar(calendar.id)}
                            />
                          </div>
                        </motion.div>
                      );
                    })
                  ) : (
                    <div className="p-8 text-center text-muted-foreground">
                      <Calendar className="size-8 mx-auto mb-2 opacity-30" />
                      <p className="text-sm">{t("calendarsEmpty")}</p>
                    </div>
                  )}
                </Card>
              </motion.div>

            </>
          )}

          {/* Person mapping rules live outside the `isConnected` gate above,
              and deliberately so.

              They are not a Google feature. `caldav-sync.ts:145` and
              `ics-sync.ts:107` run event titles through the same
              `matchPersonForEvent` as `google/sync/route.ts:303`, reading the
              same family-wide list — all three pull `mapping_rules` off the
              `google_calendar` settings row. Inside the gate, the engine went
              on colouring a CalDAV or ICS household's events by rules that
              household had no way to create or edit, and CalDAV is what the
              docs recommend to anyone outside the Google ecosystem.

              Nothing else needed changing: `/api/settings` answers a missing
              row with `{ value: null }` and a 200, so the first rule saved by
              a family with no Google account creates the row, and the Test
              button's sample titles come from `useEvents`, which knows
              nothing about providers.

              What stays gated is everything that genuinely needs Google —
              sync status, the calendar list, auto-sync. */}
          {/* Person Mapping Rules */}
          <motion.div id="person-mapping" data-setting="person-mapping"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.5 }}
            className="mt-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3 px-1">
              <div className="flex items-center gap-2">
                <Users className="size-4 text-muted-foreground" />
                <h2 className="text-sm font-medium text-muted-foreground">
                  {t("mappingHeading")}
                </h2>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowTestResults(!showTestResults)}
                >
                  <TestTube2 className="size-4 mr-2" />
                  {t("testButton")}
                </Button>
                <Dialog open={ruleDialogOpen} onOpenChange={setRuleDialogOpen}>
                  <DialogTrigger asChild>
                    <Button size="sm">
                      <Plus className="size-4 mr-2" />
                      {t("addRuleButton")}
                    </Button>
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>{t("ruleDialogTitle")}</DialogTitle>
                    </DialogHeader>
                    <div className="flex flex-col gap-4 pt-4">
                      <div className="flex flex-col gap-2">
                        <Label htmlFor="rule-person" className="text-sm font-medium">{t("rulePersonLabel")}</Label>
                        <Select value={newRulePerson} onValueChange={setNewRulePerson}>
                          <SelectTrigger id="rule-person">
                            <SelectValue placeholder={t("rulePersonPlaceholder")} />
                          </SelectTrigger>
                          <SelectContent>
                            {(people || []).map((person) => (
                              <SelectItem key={person.id} value={person.id}>
                                <div className="flex items-center gap-2">
                                  <div
                                    className="size-3 rounded-full"
                                    style={{ backgroundColor: person.color }}
                                  />
                                  {person.name}
                                </div>
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="flex flex-col gap-2">
                        <Label htmlFor="rule-pattern" className="text-sm font-medium">{t("rulePatternLabel")}</Label>
                        <Input id="rule-pattern"
                          placeholder={t("rulePatternPlaceholder")}
                          value={newRulePattern}
                          onChange={(e) => setNewRulePattern(e.target.value)}
                        />
                      </div>

                      <div className="flex flex-col gap-2">
                        <Label htmlFor="rule-match-type" className="text-sm font-medium">{t("ruleMatchTypeLabel")}</Label>
                        <Select
                          value={newRuleMatchType}
                          onValueChange={(v) => setNewRuleMatchType(v as MatchType)}
                        >
                          <SelectTrigger id="rule-match-type">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="contains">{t("matchType_contains")}</SelectItem>
                            <SelectItem value="starts_with">{t("matchType_starts_with")}</SelectItem>
                            <SelectItem value="ends_with">{t("matchType_ends_with")}</SelectItem>
                            <SelectItem value="regex">{t("matchType_regex")}</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>

                      <Button
                        className="w-full"
                        onClick={handleAddRule}
                        disabled={!newRulePattern.trim() || !newRulePerson}
                      >
                        {t("ruleSubmit")}
                      </Button>
                    </div>
                  </DialogContent>
                </Dialog>
              </div>
            </div>

            <Card className="gap-0 divide-y divide-border/50 py-0">
              {mappingRules.length === 0 ? (
                <div className="p-8 text-center text-muted-foreground">
                  <Users className="size-8 mx-auto mb-2 opacity-30" />
                  <p className="text-sm">{t("rulesEmpty")}</p>
                  <p className="text-xs mt-1">
                    {t("rulesEmptyHint")}
                  </p>
                </div>
              ) : (
                mappingRules
                  .sort((a, b) => b.priority - a.priority)
                  .map((rule, index) => {
                    const person = getPersonById(rule.person_id);
                    return (
                      <motion.div
                        key={rule.id}
                        initial={{ opacity: 0, x: -20 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ delay: 0.5 + index * 0.05 }}
                        className="flex items-center justify-between gap-2 p-4 [overflow-wrap:anywhere]"
                      >
                        <div className="flex items-center gap-3">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <code className="text-sm bg-muted px-2 py-0.5 rounded">
                                {rule.pattern}
                              </code>
                              <Badge variant="outline" className="text-xs">
                                {matchTypeLabel(rule.match_type)}
                              </Badge>
                            </div>
                            <div className="flex items-center gap-2 mt-1">
                              <span className="text-xs text-muted-foreground">→</span>
                              {person && (
                                <Badge
                                  variant="outline"
                                  className="text-xs"
                                  style={{
                                    borderColor: person.color,
                                    color: person.color,
                                  }}
                                >
                                  {person.name}
                                </Badge>
                              )}
                            </div>
                          </div>
                        </div>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-11 shrink-0 text-destructive hover:text-destructive"
                          onClick={() => handleDeleteRule(rule.id)}
                          aria-label={t("deleteRuleAria", { pattern: rule.pattern })}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </motion.div>
                    );
                  })
              )}
            </Card>

            {/* Test Results */}
            {showTestResults && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                className="mt-4"
              >
                <Card className="p-4">
                  <h3 className="text-sm font-medium mb-3">{t("testResultsHeading")}</h3>
                  <div className="flex flex-col gap-2">
                    {eventTitles.length === 0 ? (
                      <p className="text-sm text-muted-foreground text-center py-4">
                        {t("testResultsEmpty")}
                      </p>
                    ) : (
                      testRules(eventTitles, mappingRules).map((result, i) => {
                        const person = result.person_id ? getPersonById(result.person_id) : null;
                        return (
                          <div
                            key={i}
                            className="flex items-center justify-between text-sm p-2 rounded-lg bg-muted/30"
                          >
                            <span className="text-muted-foreground truncate mr-2">{result.title}</span>
                            {person ? (
                              <Badge
                                variant="outline"
                                className="shrink-0"
                                style={{
                                  borderColor: person.color,
                                  color: person.color,
                                }}
                              >
                                {person.name}
                              </Badge>
                            ) : (
                              <Badge variant="outline" className="text-muted-foreground shrink-0">
                                {t("testResultsFamily")}
                              </Badge>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </Card>
              </motion.div>
            )}
          </motion.div>

          {/* Info */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.5 }}
            className="mt-6 p-4 rounded-xl bg-info/5 border border-info/10"
          >
            <div className="flex gap-3">
              <AlertCircle className="size-5 text-info shrink-0" />
              <div className="text-sm">
                <p className="font-medium text-info-strong mb-1">{t("infoHeading")}</p>
                <p className="text-muted-foreground">
                  {t("infoDescription")}
                </p>
              </div>
            </div>
          </motion.div>

          {googleConfigured === true && (
            <div className="mt-6">
              <GoogleClientCard id="oauth-client" />
            </div>
          )}
        </div>
      </main>
    </TooltipProvider>
  );
}
