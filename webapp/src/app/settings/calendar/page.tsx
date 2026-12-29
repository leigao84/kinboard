"use client";

import { useMemo } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { useTranslations } from "next-intl";
import { Calendar, CalendarPlus, Rss, Server, ChevronRight, Check, AlertCircle, AlertTriangle, Users } from "lucide-react";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/page-header";
import { CalendarDisplayCard } from "@/components/settings/calendar-display-card";
import { CalendarSyncRangeCard } from "@/components/settings/calendar-sync-range-card";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { useGoogleCalendarStatus, useCalendars } from "@/hooks";
import { calendarSourceStatus } from "@/lib/calendar-source-status";
import { isLocalCalendar } from "@/lib/local-calendars";
import { isUnread, readFailed, SettingsLoadGate } from "@/components/settings/settings-load-gate";

/**
 * Calendar settings landing — unified entry point for the three calendar
 * sources Tiedenwerk supports: Google Calendar (OAuth, read/write), ICS
 * feeds (read-only public URLs, e.g. iCloud Family Sharing) and CalDAV
 * (authenticated, read/write — Nextcloud, Radicale, Fastmail, iCloud) —
 * plus local calendars, which have no source and live only in Tiedenwerk.
 * Each source has its own detail page reachable via the Manage link; this
 * landing just shows current connection state at a glance.
 *
 * Light unification (per "A first" decision): keep the existing
 * /settings/google and /settings/ics detail pages, point at them
 * from here. The settings landing's two separate Calendar entries
 * collapse into one "Calendar" entry pointing here.
 */
export default function CalendarSettingsPage() {
  const t = useTranslations("settings.calendar");
  const googleQuery = useGoogleCalendarStatus();
  const { data: googleStatus } = googleQuery;
  const calendarsQuery = useCalendars();
  const { data: allCalendars = [] } = calendarsQuery;

  // The same status the settings index shows for "Calendar".
  const { google, ics, caldav } = calendarSourceStatus(googleStatus, allCalendars);

  const localCount = useMemo(
    () => allCalendars.filter(isLocalCalendar).length,
    [allCalendars],
  );

  const googleEmail = googleStatus?.email ?? null;
  const failingBadge = (
    <Badge variant="outline" className="border-destructive/50 text-destructive text-xs">
      <AlertTriangle className="size-3 mr-1" />
      {t("statusFailing")}
    </Badge>
  );

  return (
    <main id="main-content" className="min-h-page p-4 md:p-8 md:pt-20 relative safe-area-inset">
    <div className="relative z-10 max-w-3xl mx-auto [overflow-wrap:anywhere] [&_h1]:whitespace-normal [&_h1+div]:whitespace-normal max-[400px]:[&_h1]:text-lg space-y-6">
      <PageHeader title={t("title")} icon={Calendar} />

      <p className="text-sm text-muted-foreground">{t("intro")}</p>

      {/* What the calendar marks on a day, besides events */}
      <CalendarDisplayCard />

      {/* How far ahead ICS and CalDAV calendars sync */}
      <CalendarSyncRangeCard />

      {/* Which sources are connected could not be read: said once, and the
          cards below then claim neither. */}
      {(readFailed(googleQuery) || readFailed(calendarsQuery)) && (
        <SettingsLoadGate queries={[googleQuery, calendarsQuery]} />
      )}

      {/* Google Calendar */}
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
      >
        <Link
          href="/settings/google"
          className="block group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:ring-offset-4 focus-visible:ring-offset-background rounded-lg"
        >
          <Card className="p-4 sm:p-5 flex items-center gap-3 sm:gap-4 group-hover:border-primary/40 group-hover:bg-accent/50 transition-colors">
            <div className="p-2 sm:p-3 rounded-xl bg-primary/10 shrink-0">
              <Calendar className="size-6 text-primary" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mb-1">
                <h2 className="font-semibold">{t("googleHeading")}</h2>
                {isUnread(googleQuery) ? (
                  !readFailed(googleQuery) && <Skeleton className="h-5 w-20" />
                ) : google.failing ? (
                  failingBadge
                ) : google.connected ? (
                  <Badge variant="outline" className="border-success/50 text-success-strong text-xs">
                    <Check className="size-3 mr-1" />
                    {t("statusConnected")}
                  </Badge>
                ) : (
                  <Badge variant="outline" className="text-xs">
                    {t("statusNotConnected")}
                  </Badge>
                )}
              </div>
              <p className="text-sm text-muted-foreground">
                {google.connected && googleEmail
                  ? googleEmail
                  : t("googleDescription")}
              </p>
            </div>
            <ChevronRight className="size-5 text-muted-foreground shrink-0" />
          </Card>
        </Link>
      </motion.div>

      {/* ICS feeds */}
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2, delay: 0.05 }}
      >
        <Link
          href="/settings/ics"
          className="block group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:ring-offset-4 focus-visible:ring-offset-background rounded-lg"
        >
          <Card className="p-4 sm:p-5 flex items-center gap-3 sm:gap-4 group-hover:border-primary/40 group-hover:bg-accent/50 transition-colors">
            <div className="p-2 sm:p-3 rounded-xl bg-primary/10 shrink-0">
              <Rss className="size-6 text-primary" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mb-1">
                <h2 className="font-semibold">{t("icsHeading")}</h2>
                {isUnread(calendarsQuery) ? (
                  !readFailed(calendarsQuery) && <Skeleton className="h-5 w-16" />
                ) : ics.failing ? (
                  failingBadge
                ) : ics.count > 0 ? (
                  <Badge variant="outline" className="border-success/50 text-success-strong text-xs">
                    {t("statusFeedCount", { count: ics.count })}
                  </Badge>
                ) : (
                  <Badge variant="outline" className="text-xs">
                    {t("statusNoFeeds")}
                  </Badge>
                )}
              </div>
              <p className="text-sm text-muted-foreground">{t("icsDescription")}</p>
            </div>
            <ChevronRight className="size-5 text-muted-foreground shrink-0" />
          </Card>
        </Link>
      </motion.div>

      {/* CalDAV */}
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2, delay: 0.1 }}
      >
        <Link
          href="/settings/caldav"
          className="block group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:ring-offset-4 focus-visible:ring-offset-background rounded-lg"
        >
          <Card className="p-4 sm:p-5 flex items-center gap-3 sm:gap-4 group-hover:border-primary/40 group-hover:bg-accent/50 transition-colors">
            <div className="p-2 sm:p-3 rounded-xl bg-primary/10 shrink-0">
              <Server className="size-6 text-primary" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mb-1">
                <h2 className="font-semibold">{t("caldavHeading")}</h2>
                {isUnread(calendarsQuery) ? (
                  !readFailed(calendarsQuery) && <Skeleton className="h-5 w-16" />
                ) : caldav.failing ? (
                  failingBadge
                ) : caldav.count > 0 ? (
                  <Badge variant="outline" className="border-success/50 text-success-strong text-xs">
                    {t("statusCalendarCount", { count: caldav.count })}
                  </Badge>
                ) : (
                  <Badge variant="outline" className="text-xs">
                    {t("statusNotConnected")}
                  </Badge>
                )}
              </div>
              <p className="text-sm text-muted-foreground">{t("caldavDescription")}</p>
            </div>
            <ChevronRight className="size-5 text-muted-foreground shrink-0" />
          </Card>
        </Link>
      </motion.div>

      {/* Local calendars -- no source, nothing to connect */}
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2, delay: 0.15 }}
      >
        <Link
          href="/settings/local-calendars"
          className="block group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:ring-offset-4 focus-visible:ring-offset-background rounded-lg"
        >
          <Card className="p-4 sm:p-5 flex items-center gap-3 sm:gap-4 group-hover:border-primary/40 group-hover:bg-accent/50 transition-colors">
            <div className="p-2 sm:p-3 rounded-xl bg-primary/10 shrink-0">
              <CalendarPlus className="size-6 text-primary" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mb-1">
                <h2 className="font-semibold">{t("localHeading")}</h2>
                {isUnread(calendarsQuery) ? (
                  !readFailed(calendarsQuery) && <Skeleton className="h-5 w-16" />
                ) : localCount > 0 ? (
                  <Badge variant="outline" className="border-success/50 text-success-strong text-xs">
                    {t("statusCalendarCount", { count: localCount })}
                  </Badge>
                ) : (
                  <Badge variant="outline" className="text-xs">
                    {t("statusNone")}
                  </Badge>
                )}
              </div>
              <p className="text-sm text-muted-foreground">{t("localDescription")}</p>
            </div>
            <ChevronRight className="size-5 text-muted-foreground shrink-0" />
          </Card>
        </Link>
      </motion.div>

      {/* Person assignment -- shared by every source above: a name in an
          event's title is matched automatically, and the mapping rules
          refine it. The rules editor lives on the Google page, outside
          its connected gate, so households on any source can use it. */}
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2, delay: 0.2 }}
      >
        <Link
          href="/settings/google#person-mapping"
          className="block group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:ring-offset-4 focus-visible:ring-offset-background rounded-lg"
        >
          <Card className="p-4 sm:p-5 flex items-center gap-3 sm:gap-4 group-hover:border-primary/40 group-hover:bg-accent/50 transition-colors">
            <div className="p-2 sm:p-3 rounded-xl bg-primary/10 shrink-0">
              <Users className="size-6 text-primary" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mb-1">
                <h2 className="font-semibold">{t("peopleHeading")}</h2>
              </div>
              <p className="text-sm text-muted-foreground">{t("peopleDescription")}</p>
            </div>
            <ChevronRight className="size-5 text-muted-foreground shrink-0" />
          </Card>
        </Link>
      </motion.div>

      {/* Why three sources? */}
      <Card className="p-4 bg-muted/20 border-muted-foreground/20">
        <div className="flex items-start gap-3">
          <AlertCircle className="size-5 text-muted-foreground shrink-0 mt-0.5" />
          <div className="text-xs text-muted-foreground space-y-1">
            <p className="font-medium text-foreground">{t("whyTwoSourcesTitle")}</p>
            <p>{t("whyTwoSourcesBody")}</p>
          </div>
        </div>
      </Card>
    </div>
    </main>
  );
}
