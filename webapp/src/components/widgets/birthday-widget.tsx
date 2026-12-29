"use client";

import { Cake, Gift, PartyPopper, ChevronRight } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { WidgetStatus, WidgetCard, widgetHeaderLink } from "@/components/widget-card";
import { PersonAvatar } from "@/components/person-avatar";
import Link from "@/components/intent-link";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { useBirthdays, usePeople, useToday } from "@/hooks";
import { birthdayEntries } from "@/lib/birthday-list";
import type { Birthday, Person } from "@/types/database";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { formatDay } from "@/lib/format-day";

interface BirthdayWidgetProps {
  maxItems?: number;
  className?: string;
}

/**
 * Every birthday as the widget shows it, the next one first: the day it is
 * celebrated next, the days until it from `today` (a `useToday()` value), the
 * age then, and its person's colour. Family members' birth dates count too,
 * once (lib/birthday-list.ts). Shared by the Home card and this widget.
 */
export function birthdaysAhead(
  birthdays: Birthday[] | null | undefined,
  people: Person[] | null | undefined,
  today: number,
) {
  return birthdayEntries(birthdays, people, new Date(today)).map((e) => ({
    id: e.key,
    name: e.name,
    /** The day it is celebrated next (29 February on 1 March in other years). */
    date: e.next,
    daysUntil: e.daysUntil,
    /** The age on `date`; null without a birth year. */
    turns: e.turns,
    personColor: e.color ?? undefined,
    imageUrl: e.imageUrl,
  }));
}

type Ahead = ReturnType<typeof birthdaysAhead>[number];

/** "Lena-Sophie wird heute 10", "Opa wird 76", or the name alone without a year. */
export function birthdayLine(t: (key: string, values?: Record<string, string | number>) => string, b: Ahead): string {
  if (b.turns === null) return b.name;
  return t(b.daysUntil === 0 ? "turnsAgeToday" : "turnsAge", { name: b.name, age: b.turns });
}

/** "Heute 🎉", "Morgen" or "N Tage". */
export function birthdayBadge(t: (key: string, values?: Record<string, string | number>) => string, daysUntil: number): string {
  if (daysUntil === 0) return t("todayBadge");
  if (daysUntil === 1) return t("tomorrowBadge");
  return t("daysSuffix", { count: daysUntil });
}

function BirthdayWidgetSkeleton() {
  const t = useTranslations("birthdayWidget");
  return (
    <Card aria-label={t("loadingAria")} aria-busy="true">
      <CardContent className="flex flex-col gap-4 p-4">
        <div className="flex items-center gap-3">
          <Skeleton className="size-5 rounded" />
          <Skeleton className="h-5 w-24" />
        </div>
        <div className="flex items-center gap-3">
          <Skeleton className="size-8 rounded-lg" />
          <div className="flex-1 flex flex-col gap-1">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-3 w-16" />
          </div>
          <Skeleton className="h-6 w-12" />
        </div>
        <div className="flex items-center gap-3">
          <Skeleton className="size-8 rounded-lg" />
          <div className="flex-1 flex flex-col gap-1">
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-3 w-14" />
          </div>
          <Skeleton className="h-6 w-12" />
        </div>
      </CardContent>
    </Card>
  );
}

export function BirthdayWidget({
  maxItems = 3,
  className = "",
}: BirthdayWidgetProps) {
  const t = useTranslations("birthdayWidget");
  const intlLocale = useIntlLocale();
  const { data: birthdays, isLoading: loadingBirthdays, isError } = useBirthdays();
  const { data: people } = usePeople();
  // Re-render at midnight so daysUntil / "today" recompute without a reload.
  const today = useToday();

  // Every birthday, the next one first, with its cached daysUntil
  const displayBirthdays = useMemo(() => birthdaysAhead(birthdays, people, today), [birthdays, people, today]);

  // Take the top items
  const upcomingBirthdays = useMemo(() => displayBirthdays.slice(0, maxItems), [displayBirthdays, maxItems]);

  if (loadingBirthdays) {
    return <BirthdayWidgetSkeleton />;
  }

  if (isError) {
    return (
      <Card className={`h-full ${className}`}>
        <CardContent className="flex flex-col gap-4 p-4">
          <div className="flex items-center gap-3">
            <span className="p-1.5 rounded-lg bg-primary/10">
              <Cake className="size-5 text-primary" strokeWidth={1.5} />
            </span>
            <h3 className="font-display text-lg font-semibold leading-tight">{t("title")}</h3>
          </div>
          <div className="flex flex-col items-center justify-center py-4 text-muted-foreground">
            <Cake className="size-8 mb-2 text-destructive/40" />
            <p className="text-sm">{t("errorMessage")}</p>
          </div>
        </CardContent>
      </Card>
    );
  }

  const headerRight = (
    <Link
      href="/birthdays"
      className={widgetHeaderLink}
      aria-label={t("viewAllAria")}
    >
      <ChevronRight className="size-4 text-muted-foreground" />
    </Link>
  );

  return (
    <div className={className}>
      <WidgetCard icon={Cake} title={t("title")} headerRight={headerRight}>
        <div className="flex flex-col gap-3">
          {upcomingBirthdays.map((birthday) => {
            const daysUntil = birthday.daysUntil;
            const isToday = daysUntil === 0;
            const isSoon = daysUntil <= 7 && daysUntil > 0;

            return (
              <div
                key={birthday.id}
                className={`flex items-center gap-3 rounded-xl border border-border bg-card px-3 py-2 elev-sm${isToday ? " border-l-4 border-l-primary" : ""}`}
              >
                {birthday.imageUrl ? (
                  <PersonAvatar name={birthday.name} color={birthday.personColor ?? "hsl(var(--primary))"} avatarUrl={birthday.imageUrl} size={40} />
                ) : (
                  <span className={`rounded-lg p-2 ${isToday ? "bg-primary text-primary-foreground" : isSoon ? "bg-warning/10 text-warning-strong" : "bg-muted text-muted-foreground"}`}>
                    {isToday ? <PartyPopper className="size-4" strokeWidth={1.75} /> : isSoon ? <Gift className="size-4" strokeWidth={1.75} /> : <Cake className="size-4" strokeWidth={1.75} />}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  {/* No birth year stored means no age to announce - see hasBirthYear. */}
                  <p className="text-sm font-medium leading-snug [overflow-wrap:anywhere] wall-portrait:text-base">{birthdayLine(t, birthday)}</p>
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                    <p className="text-xs text-muted-foreground tabular-nums wall-portrait:text-sm">{formatDay(birthday.date, intlLocale, "dayMonth")}</p>
                    <Badge variant={isToday ? "default" : isSoon ? "warning" : "neutral"} className="tabular-nums">{birthdayBadge(t, daysUntil)}</Badge>
                  </div>
                </div>
              </div>
            );
          })}

          {displayBirthdays.length === 0 && (
            <WidgetStatus message={t("emptyState")} />
          )}
        </div>

        {displayBirthdays.length > maxItems && (
          <Link
            href="/birthdays"
            className="flex items-center justify-center gap-1 mt-3 pt-3 border-t border-border/30 text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            <span>{t("moreCount", { count: displayBirthdays.length - maxItems })}</span>
            <ChevronRight className="size-3" />
          </Link>
        )}
      </WidgetCard>
    </div>
  );
}

export { BirthdayWidgetSkeleton };
