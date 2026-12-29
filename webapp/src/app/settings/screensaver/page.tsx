"use client";

import { motion } from "framer-motion";
import { LayoutTemplate, Monitor, Clock, Radar, Power, ImageIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { SettingsLoadGate } from "@/components/settings/settings-load-gate";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Slider } from "@/components/ui/slider";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useScreensaverSettings, useUpdateScreensaverSettings } from "@/hooks/use-screensaver-settings";
import { useFamilyStore } from "@/stores/family-store";
import { usePresence } from "@/hooks/use-presence";
import { PageHeader } from "@/components/page-header";
import {
  SCREENSAVER_BLOCK_IDS,
  SCREENSAVER_LIST_COUNTS,
  screensaverListCount,
  SCREENSAVER_OVERLAY_OPACITY_MAX,
  SCREENSAVER_OVERLAY_OPACITY_MIN,
  SCREENSAVER_OVERLAY_OPACITY_STEP,
  SCREENSAVER_PANEL_COLORS,
  SCREENSAVER_PANEL_RGB,
  parseSaverBlocksSelection,
  screensaverOverlayOpacity,
  photoPlaceNamesOn,
  screensaverPanelColor,
  screensaverPanelTextColor,
  type ScreensaverBlockId,
  type ScreensaverPanelColor,
  type ScreensaverPanelTextColor,
} from "@/types/screensaver";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useCreatureBedtime } from "@/hooks/use-creature-mood";
import { formatClock } from "@/lib/creature-mood";
import { TRIVIA_BANK_LANGUAGES, parseTriviaLanguageSetting } from "@/lib/trivia/banks";
import {
  QUOTES_BANK_LANGUAGES,
  parseQuotesLanguagesSelection,
  type QuotesBankLanguage,
} from "@/lib/quotes/banks";
import { localeEntry } from "@/i18n/locales";
import { ScreensaverLayoutNote } from "@/components/layouts/screensaver-layout-note";
import { SCREENSAVER_PREVIEW_EVENT } from "@/lib/screensaver-gate";

// Numeric values; labels resolved per-locale via t() at render
const SCREENSAVER_TIMEOUTS = [
  { value: "60", labelKey: "minutes1" },
  { value: "120", labelKey: "minutes2" },
  { value: "300", labelKey: "minutes5" },
  { value: "600", labelKey: "minutes10" },
  { value: "0", labelKey: "timeoutOff" },
] as const;

const PHOTO_ROTATION_INTERVALS = [
  { value: "10", labelKey: "seconds10" },
  { value: "15", labelKey: "seconds15" },
  { value: "30", labelKey: "seconds30" },
  { value: "60", labelKey: "seconds60" },
  { value: "120", labelKey: "seconds120" },
  { value: "300", labelKey: "seconds300" },
] as const;

const PRESENCE_TIMEOUTS = [
  { value: "10", labelKey: "seconds10" },
  { value: "30", labelKey: "seconds30" },
  { value: "60", labelKey: "seconds60" },
  { value: "120", labelKey: "seconds120" },
  { value: "300", labelKey: "seconds300" },
] as const;

export default function ScreensaverSettingsPage() {
  const t = useTranslations("settings.screensaver");
  const layouts = useTranslations("settings.layouts");
  const { device } = useFamilyStore();
  const { settings, query, screensaverTimeout, presenceTimeout, presenceControlMode, photoRotationInterval } = useScreensaverSettings();
  const updateSettings = useUpdateScreensaverSettings();
  const presence = usePresence();
  const bedtime = useCreatureBedtime();

  const hasPresenceSensor = device?.has_presence_sensor ?? false;

  const handleTimeoutChange = (value: string) => {
    updateSettings.mutate({
      key: "screensaver",
      value: { ...settings, screensaverTimeout: parseInt(value, 10) },
    });
  };

  const handlePresenceTimeoutChange = (value: string) => {
    updateSettings.mutate({
      key: "screensaver",
      value: { ...settings, presenceTimeout: parseInt(value, 10) },
    });
  };

  const handlePhotoIntervalChange = (value: string) => {
    updateSettings.mutate({
      key: "screensaver",
      value: { ...settings, photoRotationInterval: parseInt(value, 10) },
    });
  };

  const handleControlModeChange = (value: string) => {
    updateSettings.mutate({
      key: "screensaver",
      value: { ...settings, presenceControlMode: value as "screensaver" | "display_power" },
    });
  };

  const updateDisplayOption = (field: "showNews" | "largeDetails" | "showBirthdays" | "showNextEvent" | "night" | "showForecast" | "showLessons" | "showTrivia" | "showPhotoInfo" | "weatherEffects", value: boolean) => {
    updateSettings.mutate({ key: "screensaver", value: { ...settings, [field]: value } });
  };

  const queryClient = useQueryClient();
  const setPhotoPlaceNames = (value: boolean) => {
    updateSettings.mutate(
      { key: "screensaver", value: { ...settings, photoPlaceNames: value } },
      {
        // The names come with the photo lists, which are otherwise kept for half an hour.
        onSuccess: () => {
          void queryClient.invalidateQueries({ queryKey: ["family-photos"] });
          void queryClient.invalidateQueries({ queryKey: ["icloud-photos"] });
        },
      },
    );
  };

  const updateListCount = (field: "eventCount" | "birthdayCount", value: string) => {
    updateSettings.mutate({ key: "screensaver", value: { ...settings, [field]: parseInt(value, 10) } });
  };

  const showBirthdays = settings.showBirthdays ?? true;

  const overlayOpacity = screensaverOverlayOpacity(settings.overlayOpacity);
  // The slider's position while it is being dragged; the stored value
  // only changes when the drag commits.
  const [opacityDraft, setOpacityDraft] = useState<number | null>(null);

  const handleOverlayOpacityChange = (value: number) => {
    updateSettings.mutate({
      key: "screensaver",
      value: { ...settings, overlayOpacity: value },
    });
  };

  // The panels' colour, and the writing colour in force: the stored
  // writing colour when the family picked one, the one derived from the
  // panel colour otherwise.
  const panelColor = screensaverPanelColor(settings.panelColor);
  const panelTextColor = screensaverPanelTextColor(settings.panelTextColor, panelColor);

  // The trivia questions' language: "auto" or a bank's code, stored as
  // picked — lib/trivia/banks.ts reads it back strictly, so a stored
  // code whose bank is gone falls back to auto rather than stranding
  // the family. The choices come from the bank registry, so a new bank
  // appears here the day it lands.
  const handleTriviaLanguageChange = (value: string) => {
    updateSettings.mutate({
      key: "screensaver",
      value: { ...settings, triviaLanguage: value },
    });
  };

  // The blocks under the news are ticked — trivia, quotes, the two
  // together, or none of them — stored as saverBlocks in deal order
  // and read back by parseSaverBlocksSelection
  // (types/screensaver.ts). The single choice the setting was
  // before the checkboxes is written beside the ticks — the block
  // for one tick, "alternate" for both, "none" for none — and
  // showTrivia beside that, so a build from before the checkboxes
  // shows what the family picked here, and one from before the
  // picker shows the trivia half of it.
  const saverBlocksPicked = parseSaverBlocksSelection(settings);
  const handleBlockToggle = (id: ScreensaverBlockId) => {
    const next = saverBlocksPicked.includes(id)
      ? saverBlocksPicked.filter((other) => other !== id)
      : SCREENSAVER_BLOCK_IDS.filter((block) => block === id || saverBlocksPicked.includes(block));
    updateSettings.mutate({
      key: "screensaver",
      value: {
        ...settings,
        saverBlocks: next,
        saverBlock: next.length === 2 ? "alternate" : next.length === 1 ? next[0] : "none",
        showTrivia: next.includes("trivia"),
      },
    });
  };

  // The famous quotes' languages: one checkbox per bank, none
  // ticked meaning Automatic. The ticked codes are stored in
  // registry order as quotesLanguages, and the single choice the
  // setting was before the multiselect is written beside them — the
  // code for one tick, "mix" for several, "auto" for none — so a
  // build from before the multiselect shows roughly what the family
  // picked here. lib/quotes/banks.ts reads the selection back
  // strictly, and the choices come from that registry too.
  const quotesLanguagesPicked = parseQuotesLanguagesSelection(settings);
  const handleQuotesLanguageToggle = (code: QuotesBankLanguage) => {
    const next = quotesLanguagesPicked.includes(code)
      ? quotesLanguagesPicked.filter((other) => other !== code)
      : QUOTES_BANK_LANGUAGES.filter((bank) => bank === code || quotesLanguagesPicked.includes(bank));
    updateSettings.mutate({
      key: "screensaver",
      value: {
        ...settings,
        quotesLanguages: next,
        quotesLanguage: next.length === 1 ? next[0] : next.length > 1 ? "mix" : "auto",
      },
    });
  };

  const handlePanelColorChange = (value: ScreensaverPanelColor) => {
    updateSettings.mutate({
      key: "screensaver",
      value: { ...settings, panelColor: value },
    });
  };

  const handlePanelTextColorChange = (value: ScreensaverPanelTextColor) => {
    updateSettings.mutate({
      key: "screensaver",
      value: { ...settings, panelTextColor: value },
    });
  };

  if (query.data === undefined) {
    return (
      <main id="main-content" className="min-h-page p-4 md:p-8 md:pt-20 relative safe-area-inset">
        <div className="relative z-10 max-w-3xl mx-auto flex flex-col gap-6">
          <PageHeader icon={Monitor} title={t("title")} subtitle={t("subtitle")} />
          <SettingsLoadGate queries={[query]}>{null}</SettingsLoadGate>
        </div>
      </main>
    );
  }

  return (
    <main id="main-content" className="min-h-page p-4 md:p-8 md:pt-20 relative safe-area-inset">
      <div className="relative z-10 max-w-3xl mx-auto">
        <PageHeader
          icon={Monitor}
          title={t("title")}
          subtitle={t("subtitle")}
          className="mb-5 [&_h1]:whitespace-normal [&_h1]:[overflow-wrap:anywhere] max-[400px]:[&_h1]:text-lg"
        />

        <Card className="mb-4 border-primary/20 bg-primary/5 p-4">
          <div id="preview" data-setting="preview" className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <Label htmlFor="screensaver-preview">{t("previewLabel")}</Label>
              <p className="text-xs text-muted-foreground">{t("previewDescription")}</p>
            </div>
            <div className="flex flex-wrap gap-2 sm:shrink-0">
              <Button asChild variant="outline" className="min-h-11 flex-1">
                <Link href="/settings/layouts">
                  <LayoutTemplate className="size-4" aria-hidden="true" />
                  {layouts("title")}
                </Link>
              </Button>
              <Button
                id="screensaver-preview"
                type="button"
                className="min-h-11 flex-1"
                onClick={() => window.dispatchEvent(new Event(SCREENSAVER_PREVIEW_EVENT))}
              >
                {t("previewButton")}
              </Button>
            </div>
          </div>
        </Card>
        <ScreensaverLayoutNote />

        <Card className="mb-6 divide-y divide-border/60 px-4 [&>div]:py-4 [overflow-wrap:anywhere]">
          <div className="flex items-center justify-between gap-4">
            <div>
              <Label htmlFor="screensaver-news">{t("showNewsLabel")}</Label>
              <p className="text-xs text-muted-foreground">{t("showNewsDescription")}</p>
            </div>
            <Switch id="screensaver-news" checked={settings.showNews ?? true} onCheckedChange={(value) => updateDisplayOption("showNews", value)} disabled={updateSettings.isPending} />
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <Label htmlFor="screensaver-large">{t("largeDetailsLabel")}</Label>
              <p className="text-xs text-muted-foreground">{t("largeDetailsDescription")}</p>
            </div>
            <Switch id="screensaver-large" checked={settings.largeDetails ?? false} onCheckedChange={(value) => updateDisplayOption("largeDetails", value)} disabled={updateSettings.isPending} />
          </div>
          <div id="forecast" data-setting="forecast" className="flex items-center justify-between gap-4">
            <div>
              <Label htmlFor="screensaver-forecast">{t("showForecastLabel")}</Label>
              <p className="text-xs text-muted-foreground">{t("showForecastDescription")}</p>
            </div>
            <Switch id="screensaver-forecast" checked={settings.showForecast ?? false} onCheckedChange={(value) => updateDisplayOption("showForecast", value)} disabled={updateSettings.isPending} />
          </div>
          <div id="lessons" data-setting="lessons" className="flex items-center justify-between gap-4">
            <div>
              <Label htmlFor="screensaver-lessons">{t("showLessonsLabel")}</Label>
              <p className="text-xs text-muted-foreground">{t("showLessonsDescription")}</p>
            </div>
            <Switch id="screensaver-lessons" checked={settings.showLessons ?? false} onCheckedChange={(value) => updateDisplayOption("showLessons", value)} disabled={updateSettings.isPending} />
          </div>
          <div id="block" data-setting="block" className="flex flex-col gap-2">
            <div>
              <Label>{t("blockLabel")}</Label>
              <p className="text-xs text-muted-foreground">{t("blockDescription")}</p>
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-2" data-testid="screensaver-blocks">
              {SCREENSAVER_BLOCK_IDS.map((id) => (
                <div key={id} className="flex items-center gap-2">
                  <Checkbox
                    id={`screensaver-block-${id}`}
                    data-testid={`screensaver-block-${id}`}
                    checked={saverBlocksPicked.includes(id)}
                    onCheckedChange={() => handleBlockToggle(id)}
                    disabled={updateSettings.isPending}
                  />
                  <Label className="flex min-h-11 items-center" htmlFor={`screensaver-block-${id}`}>{t(id === "trivia" ? "blockTrivia" : "blockQuotes")}</Label>
                </div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{t("blockHint")}</p>
          </div>
          <div id="trivia-language" data-setting="trivia-language" className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <Label htmlFor="screensaver-trivia-language">{t("triviaLanguageLabel")}</Label>
              <p className="text-xs text-muted-foreground">{t("triviaLanguageDescription")}</p>
            </div>
            <Select
              value={parseTriviaLanguageSetting(settings.triviaLanguage)}
              onValueChange={handleTriviaLanguageChange}
              disabled={updateSettings.isPending}
            >
              <SelectTrigger id="screensaver-trivia-language" className="h-11 w-full sm:w-44" data-testid="screensaver-trivia-language">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">{t("triviaLanguageAuto")}</SelectItem>
                {TRIVIA_BANK_LANGUAGES.map((code) => (
                  <SelectItem key={code} value={code}>{localeEntry(code)?.native ?? code}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div id="quotes-language" data-setting="quotes-language" className="flex flex-col gap-2">
            <div>
              <Label>{t("quotesLanguageLabel")}</Label>
              <p className="text-xs text-muted-foreground">{t("quotesLanguageDescription")}</p>
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-2" data-testid="screensaver-quotes-languages">
              {QUOTES_BANK_LANGUAGES.map((code) => (
                <div key={code} className="flex items-center gap-2">
                  <Checkbox
                    id={`screensaver-quotes-language-${code}`}
                    data-testid={`screensaver-quotes-language-${code}`}
                    checked={quotesLanguagesPicked.includes(code)}
                    onCheckedChange={() => handleQuotesLanguageToggle(code)}
                    disabled={updateSettings.isPending}
                  />
                  <Label htmlFor={`screensaver-quotes-language-${code}`}>{localeEntry(code)?.native ?? code}</Label>
                </div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{t("quotesLanguageHint")}</p>
          </div>
          <div id="weather-effects" data-setting="weather-effects" className="flex items-center justify-between gap-4">
            <div>
              <Label htmlFor="screensaver-weather-effects">{t("weatherEffectsLabel")}</Label>
              <p className="text-xs text-muted-foreground">
                {t.rich("weatherEffectsDescription", {
                  link: (chunks) => <Link href="/settings/weather#effects" className="underline underline-offset-2">{chunks}</Link>,
                })}
              </p>
            </div>
            <Switch id="screensaver-weather-effects" checked={settings.weatherEffects ?? false} onCheckedChange={(value) => updateDisplayOption("weatherEffects", value)} disabled={updateSettings.isPending} />
          </div>
          <div id="photo-info" data-setting="photo-info" className="flex items-center justify-between gap-4">
            <div>
              <Label htmlFor="screensaver-photo-info">{t("showPhotoInfoLabel")}</Label>
              <p className="text-xs text-muted-foreground">{t("showPhotoInfoDescription")}</p>
            </div>
            <Switch id="screensaver-photo-info" checked={settings.showPhotoInfo ?? true} onCheckedChange={(value) => updateDisplayOption("showPhotoInfo", value)} disabled={updateSettings.isPending} />
          </div>
          <div id="photo-place-names" data-setting="photo-place-names" className="flex items-center justify-between gap-4">
            <div>
              <Label htmlFor="screensaver-photo-place-names">{t("photoPlaceNamesLabel")}</Label>
              <p className="text-xs text-muted-foreground">{t("photoPlaceNamesDescription")}</p>
            </div>
            <Switch id="screensaver-photo-place-names" checked={photoPlaceNamesOn(settings)} onCheckedChange={setPhotoPlaceNames} disabled={updateSettings.isPending || settings.showPhotoInfo === false} />
          </div>
          <div id="lists" data-setting="lists" className="flex items-center justify-between gap-4">
            <div>
              <Label htmlFor="screensaver-event-count">{t("eventCountLabel")}</Label>
              <p className="text-xs text-muted-foreground">{t("eventCountDescription")}</p>
            </div>
            <Select
              value={String(screensaverListCount(settings.eventCount, 4))}
              onValueChange={(value) => updateListCount("eventCount", value)}
              disabled={updateSettings.isPending}
            >
              <SelectTrigger id="screensaver-event-count" className="h-11 w-20 shrink-0" data-testid="screensaver-event-count">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SCREENSAVER_LIST_COUNTS.map((n) => (
                  <SelectItem key={n} value={String(n)}>{n}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div id="night" data-setting="night" className="flex items-center justify-between gap-4">
            <div>
              <Label htmlFor="screensaver-night">{t("nightLabel")}</Label>
              <p className="text-xs text-muted-foreground">
                {t.rich("nightDescription", {
                  sleep: formatClock(bedtime.sleep),
                  wake: formatClock(bedtime.wake),
                  link: (chunks) => <Link href="/settings/creatures#home" className="underline underline-offset-2">{chunks}</Link>,
                })}
              </p>
            </div>
            <Switch id="screensaver-night" checked={settings.night ?? false} onCheckedChange={(value) => updateDisplayOption("night", value)} disabled={updateSettings.isPending} />
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <Label htmlFor="screensaver-next-event">{t("showNextEventLabel")}</Label>
              <p className="text-xs text-muted-foreground">{t("showNextEventDescription")}</p>
            </div>
            <Switch id="screensaver-next-event" checked={settings.showNextEvent ?? true} onCheckedChange={(value) => updateDisplayOption("showNextEvent", value)} disabled={updateSettings.isPending} />
          </div>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <Label htmlFor="screensaver-birthdays">{t("showBirthdaysLabel")}</Label>
              <p className="text-xs text-muted-foreground">{t("showBirthdaysDescription")}</p>
            </div>
            <div className="flex items-center gap-3">
              {showBirthdays && (
                <Select
                  value={String(screensaverListCount(settings.birthdayCount, 3))}
                  onValueChange={(value) => updateListCount("birthdayCount", value)}
                  disabled={updateSettings.isPending}
                >
                  <SelectTrigger className="h-11 w-20 shrink-0" aria-label={t("birthdayCountLabel")} data-testid="screensaver-birthday-count">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SCREENSAVER_LIST_COUNTS.map((n) => (
                      <SelectItem key={n} value={String(n)}>{n}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <Switch id="screensaver-birthdays" checked={showBirthdays} onCheckedChange={(value) => updateDisplayOption("showBirthdays", value)} disabled={updateSettings.isPending} />
            </div>
          </div>
          <div id="panel-opacity" data-setting="panel-opacity" className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <Label htmlFor="screensaver-panel-opacity">{t("panelOpacityLabel")}</Label>
              <p className="text-xs text-muted-foreground">{t("panelOpacityDescription")}</p>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <Slider
                id="screensaver-panel-opacity"
                // Uncontrolled with `key`:
                // a fully-controlled slider against server state freezes
                // the thumb mid-drag, before the commit can land.
                key={`panel-opacity-${overlayOpacity}`}
                defaultValue={[overlayOpacity]}
                min={SCREENSAVER_OVERLAY_OPACITY_MIN}
                max={SCREENSAVER_OVERLAY_OPACITY_MAX}
                step={SCREENSAVER_OVERLAY_OPACITY_STEP}
                className="w-36"
                onValueChange={([value]) => setOpacityDraft(value)}
                onValueCommit={([value]) => {
                  setOpacityDraft(null);
                  handleOverlayOpacityChange(value);
                }}
                disabled={updateSettings.isPending}
                aria-label={t("panelOpacityLabel")}
                aria-valuetext={`${opacityDraft ?? overlayOpacity}%`}
              />
              <span className="w-10 text-right text-sm tabular-nums">{opacityDraft ?? overlayOpacity}%</span>
            </div>
          </div>
          {/* Wraps, like the other rows with a wide control here: the five
              swatches are ~270px, more than a phone leaves beside the label,
              and the row pushed the page 4px wider than a 390px screen and
              74px wider than a 320px one. */}
          <div id="panel-color" data-setting="panel-color" className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <Label>{t("panelColorLabel")}</Label>
              <p className="text-xs text-muted-foreground">{t("panelColorDescription")}</p>
            </div>
            <div className="flex flex-wrap items-start gap-2" role="radiogroup" aria-label={t("panelColorLabel")}>
              {SCREENSAVER_PANEL_COLORS.map((color) => {
                const name = t(`panelColor.${color}`);
                const selected = panelColor === color;
                return (
                  <button
                    key={color}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={name}
                    title={name}
                    data-testid={`screensaver-panel-color-${color}`}
                    onClick={() => handlePanelColorChange(color)}
                    disabled={updateSettings.isPending}
                    className="flex w-12 flex-col items-center gap-1 disabled:opacity-50"
                  >
                    <span
                      aria-hidden="true"
                      className={`size-8 rounded-full border border-black/25 ${selected ? "ring-2 ring-primary ring-offset-2 ring-offset-background" : ""}`}
                      style={{ backgroundColor: `rgb(${SCREENSAVER_PANEL_RGB[color]})` }}
                    />
                    <span className={`text-[11px] leading-tight ${selected ? "font-medium" : "text-muted-foreground"}`}>{name}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div id="panel-text-color" data-setting="panel-text-color" className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <Label>{t("panelTextColorLabel")}</Label>
              <p className="text-xs text-muted-foreground">{t("panelTextColorDescription")}</p>
            </div>
            <div className="flex shrink-0 rounded-lg border p-0.5" role="group" aria-label={t("panelTextColorLabel")}>
              {(["white", "black"] as const).map((color) => {
                const selected = panelTextColor === color;
                return (
                  <button
                    key={color}
                    type="button"
                    aria-pressed={selected}
                    data-testid={`screensaver-panel-text-color-${color}`}
                    onClick={() => handlePanelTextColorChange(color)}
                    disabled={updateSettings.isPending}
                    className={`min-h-11 rounded-md px-3 py-1.5 text-sm disabled:opacity-50 ${selected ? "bg-primary font-medium text-primary-foreground" : "text-muted-foreground"}`}
                  >
                    {t(`panelTextColor.${color}`)}
                  </button>
                );
              })}
            </div>
          </div>
        </Card>

        {/* Inactivity Timeout */}
        <motion.div id="timeout" data-setting="timeout"
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="mb-6"
        >
          <h2 className="text-sm font-medium text-muted-foreground mb-3 px-1">
            {t("timeoutHeading")}
          </h2>
          <Card className="p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3">
                <Clock className="size-5 text-primary" />
                <div>
                  <Label htmlFor="screensaver-timeout" className="font-medium">{t("timeoutLabel")}</Label>
                  <p className="text-xs text-muted-foreground">
                    {hasPresenceSensor
                      ? t("timeoutFallback")
                      : t("timeoutDescription")}
                  </p>
                </div>
              </div>
              <Select
                value={screensaverTimeout.toString()}
                onValueChange={handleTimeoutChange}
                disabled={updateSettings.isPending}
              >
                <SelectTrigger id="screensaver-timeout" className="h-11 w-full sm:w-32">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SCREENSAVER_TIMEOUTS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {t(option.labelKey)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </Card>
        </motion.div>

        {/* Photo Rotation Interval */}
        <motion.div id="rotation" data-setting="rotation"
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.15 }}
          className="mb-6"
        >
          <h2 className="text-sm font-medium text-muted-foreground mb-3 px-1">
            {t("rotationHeading")}
          </h2>
          <Card className="p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3">
                <ImageIcon className="size-5 text-primary" />
                <div>
                  <Label htmlFor="photo-rotation" className="font-medium">{t("rotationLabel")}</Label>
                  <p className="text-xs text-muted-foreground">
                    {t("rotationDescription")}
                  </p>
                </div>
              </div>
              <Select
                value={photoRotationInterval.toString()}
                onValueChange={handlePhotoIntervalChange}
                disabled={updateSettings.isPending}
              >
                <SelectTrigger id="photo-rotation" className="h-11 w-full sm:w-32">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PHOTO_ROTATION_INTERVALS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {t(option.labelKey)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </Card>
        </motion.div>

        {/* Presence Sensor Section */}
        <motion.div id="presence" data-setting="presence"
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2 }}
        >
          <div className="flex items-center gap-2 mb-3 px-1">
            <h2 className="text-sm font-medium text-muted-foreground">
              {t("presenceHeading")}
            </h2>
            {hasPresenceSensor ? (
              <Badge variant="default" className="text-xs bg-success">{t("presenceEnabledBadge")}</Badge>
            ) : (
              <Badge variant="secondary" className="text-xs">{t("presenceUnavailableBadge")}</Badge>
            )}
          </div>

          <Card className="p-4">
            {hasPresenceSensor ? (
              <div className="flex flex-col gap-4">
                {/* Status indicator */}
                <div className="flex items-center justify-between p-3 rounded-lg bg-muted/30">
                  <div className="flex items-center gap-3">
                    <div className={`size-3 rounded-full ${
                      presence.stale
                        ? "bg-warning"
                        : presence.detected
                        ? "bg-success animate-pulse"
                        : "bg-destructive"
                    }`} />
                    <span className="text-sm">
                      {presence.stale
                        ? t("presenceConnectionLost")
                        : presence.detected
                        ? t("presenceDetected")
                        : t("presenceNone")}
                    </span>
                  </div>
                  {presence.distance && !presence.stale && (
                    <span className="text-xs text-muted-foreground">
                      ~{presence.distance} cm
                    </span>
                  )}
                </div>

                {/* Control Mode.
                    "Display off" is deliberately not selectable. Switching a
                    panel's power means driving the compositor (Mutter's
                    PowerSaveMode over D-Bus, or DPMS) and a browser tab
                    simply cannot do that — the Wake Lock API keeps a screen
                    awake, it can't put one to sleep. The kiosk's own
                    presence-sensor service does the real DPMS work, on its
                    own timer, and never read this setting anyway. Rather
                    than leave a switch that quietly does nothing, the option
                    stays visible (families who picked it still see their
                    stored value) but is disabled and explained. */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <Radar className="size-5 text-primary" />
                    <div>
                      <Label htmlFor="presence-mode" className="font-medium">{t("presenceModeLabel")}</Label>
                      <p className="text-xs text-muted-foreground">
                        {t("presenceModeDescription")}
                      </p>
                    </div>
                  </div>
                  <Select
                    value={presenceControlMode}
                    onValueChange={handleControlModeChange}
                    disabled={updateSettings.isPending}
                  >
                    <SelectTrigger id="presence-mode" className="w-48">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="screensaver">
                        <div className="flex items-center gap-2">
                          <Monitor className="size-4" />
                          {t("presenceModeScreensaver")}
                        </div>
                      </SelectItem>
                      <SelectItem value="display_power" disabled>
                        <div className="flex items-center gap-2">
                          <Power className="size-4" />
                          {t("presenceModeDisplay")}
                        </div>
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <p className="text-xs text-muted-foreground -mt-2">
                  {t("presenceModeDisplayUnavailable")}
                </p>

                {/* Presence Timeout */}
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-3">
                    <Clock className="size-5 text-primary" />
                    <div>
                      <Label htmlFor="presence-timeout" className="font-medium">{t("presenceTimeoutLabel")}</Label>
                      <p className="text-xs text-muted-foreground">
                        {t("presenceTimeoutDescription")}
                      </p>
                    </div>
                  </div>
                  <Select
                    value={presenceTimeout.toString()}
                    onValueChange={handlePresenceTimeoutChange}
                    disabled={updateSettings.isPending}
                  >
                    <SelectTrigger id="presence-timeout" className="h-11 w-full sm:w-32">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PRESENCE_TIMEOUTS.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {t(option.labelKey)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            ) : (
              <div className="text-center py-6">
                <Radar className="size-10 mx-auto mb-3 text-muted-foreground" />
                <p className="text-sm text-muted-foreground mb-1">
                  {t("presenceUnavailableTitle")}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t.rich("presenceUnavailableHint", {
                    link: (chunks) => <span className="text-primary">{chunks}</span>,
                  })}
                </p>
              </div>
            )}
          </Card>
        </motion.div>

        {/* Info Section */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3 }}
          className="mt-6"
        >
          <Card className="p-4">
            <h3 className="font-medium mb-2">{t("infoHeading")}</h3>
            <ul className="text-sm text-muted-foreground flex flex-col gap-1.5">
              <li className="flex items-start gap-2">
                <span className="text-primary">•</span>
                {t("info1")}
              </li>
              <li className="flex items-start gap-2">
                <span className="text-primary">•</span>
                {t("info2")}
              </li>
              <li className="flex items-start gap-2">
                <span className="text-primary">•</span>
                {t("info3")}
              </li>
              <li className="flex items-start gap-2">
                <span className="text-primary">•</span>
                {t("info4")}
              </li>
            </ul>
          </Card>
        </motion.div>
      </div>
    </main>
  );
}
