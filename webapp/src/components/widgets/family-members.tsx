"use client";

import { useMemo, useState, type ReactNode } from "react";
import { motion } from "framer-motion";
import { useEntrance } from "@/hooks/use-entrance";
import Link from "next/link";
import { User, Calendar, Check, CheckSquare, GraduationCap, AlertCircle, Gift } from "lucide-react";
import { useTranslations } from "next-intl";
import { PersonAvatar, isEmojiAvatar, isImageAvatar } from "@/components/person-avatar";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { usePeople, useTodos } from "@/hooks";
import { useHomeEvents } from "@/hooks/use-home-data";
import { useMinuteClock } from "@/hooks/use-minute-clock";
import { MINUTE_MS } from "@/lib/minute-clock";
import { eventsOverlapping } from "@/lib/home-data";
import { useTodoPoints } from "@/hooks/use-todo-points";
import { showsPoints } from "@/lib/todo-points";
import { usePocketMoneyAccounts } from "@/hooks/use-pocket-money-accounts";
import { useOwnedItems, usePointTotals, useGrowthPoints } from "@/hooks/use-point-rewards";
import { rewardsHref } from "@/lib/device-owner";
import { ReactingCreature } from "@/components/pocket-money/creature-reaction";
import { creatureStage } from "@/lib/creatures/stage";
import { activeCreatureOf, useCreatures } from "@/hooks/use-creatures";
import { useCreatureMood } from "@/hooks/use-creature-mood";
import { readLook, type CreatureLook } from "@/lib/pocket-money/creatures/look";
import type { AvatarTier } from "@/lib/pocket-money/types";
import { Button } from "@/components/ui/button";
import type { Person, Todo, Event } from "@/types/database";
import { addDays, endOfDay, isAfter } from "date-fns";
import { todayPerson } from "@/lib/todo-turns";
import { useFestivalLook } from "@/hooks/use-festival";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { formatDay } from "@/lib/format-day";
import { eventLocalRange } from "@/lib/all-day";
import { useFamilyDisplayZone } from "@/hooks/use-family-time";
import { familyNow, familyTodayKey } from "@/lib/family-wall-time";

/** An events row as the events query returns it, with its calendar. */
type EventWithCalendar = NonNullable<ReturnType<typeof useHomeEvents>["data"]>[number];

interface FamilyMembersProps {
  className?: string;
  /**
   * The events to count, when the caller already has them: today to seven
   * days ahead, cut from Home's shared window (RFC-022 step 4). Left out, the
   * widget cuts the week from the built-in Home's shared window.
   */
  events?: EventWithCalendar[];
  /**
   * How the members are drawn. "row" (default) is the built-in Home's row.
   * "box" draws them in em of the font size it is given, for a widget that
   * fits them to its box: `stacked` puts the name and counts under the
   * avatar, otherwise beside it. Avatars and targets stay at least 48px.
   */
  variant?: "row" | "box";
  stacked?: boolean;
  /**
   * Box only: draw the name and counts at all (the default). Off in a box
   * too small for them at their text size: the avatars alone, each with its
   * name as its title (the label already names the member).
   */
  labels?: boolean;
}

function getInitials(name: string): string {
  return name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

function MemberSkeleton() {
  return (
    <div className="flex flex-col items-center gap-2">
      <Skeleton className="size-16 rounded-full" />
      <Skeleton className="h-4 w-12" />
      <Skeleton className="h-3 w-16" />
    </div>
  );
}

/** Three avatars; in a box only those, at the size the real ones get, so the box holds them. */
function FamilyMembersSkeleton({ box }: { box: boolean }) {
  if (box) {
    return (
      <div className="flex items-center justify-center gap-[1em]">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="size-[max(48px,3.5em)] rounded-full" />
        ))}
      </div>
    );
  }
  return (
    <div className="flex items-center justify-center gap-6">
      <MemberSkeleton />
      <MemberSkeleton />
      <MemberSkeleton />
    </div>
  );
}

export function FamilyMembers({ className = "", events: givenEvents, variant = "row", stacked = true, labels = true }: FamilyMembersProps) {
  const t = useTranslations("familyMembers");
  const { data: people, isLoading: loadingPeople, isError: peopleError } = usePeople();
  const { data: todos } = useTodos();
  const { data: pointAwards = [] } = useTodoPoints();
  // A child with a creature (RFC-017): the profile shows it, the points left
  // to spend and a way to their Rewards page.
  const { data: accounts = [] } = usePocketMoneyAccounts();
  const { data: creatures } = useCreatures();
  const { totalsFor } = usePointTotals();
  const { ownedFor } = useOwnedItems();
  // During a festival, its outfit instead of the child's own item (RFC-020 §2.3).
  const festive = useFestivalLook();

  const { data: ownEvents, today, zone } = useHomeEvents({ enabled: givenEvents === undefined });
  const events = useMemo(() => {
    if (givenEvents) return givenEvents;
    const start = new Date(today);
    return eventsOverlapping(ownEvents, start, endOfDay(addDays(start, 7)), zone);
  }, [givenEvents, ownEvents, today, zone]);
  const minute = useMinuteClock();
  const instant = minute ? minute * MINUTE_MS : undefined;
  const now = familyNow(zone, instant);
  const todayKey = familyTodayKey(zone, instant);

  // A larger household should not have to wait longer to see the last person.
  const entrance = useEntrance({ duration: 0.18 });
  const [selectedPerson, setSelectedPerson] = useState<Person | null>(null);
  const pointThresholds = useGrowthPoints();

  // Filter to only show events that haven't ended yet
  const upcomingEvents = events?.filter((e) => {
    // An all-day event lasts to the end of its last date (#733).
    const eventEnd = eventLocalRange(e, zone).end;
    return isAfter(eventEnd, now);
  });

  if (loadingPeople) {
    return <FamilyMembersSkeleton box={variant === "box"} />;
  }

  // A failed fetch used to fall through to the "no family members yet" empty
  // state below — the same failure-reads-as-truth problem as TodayStrip
  // (audit KB-05). Say it failed instead.
  if (peopleError) {
    return (
      <div className="flex flex-col items-center gap-3 py-8" role="alert">
        <div className="flex size-16 items-center justify-center rounded-full bg-destructive/10">
          <AlertCircle className="size-8 text-destructive" strokeWidth={1.75} />
        </div>
        <p className="text-sm font-medium text-destructive">{t("loadFailed")}</p>
      </div>
    );
  }

  if (!people || people.length === 0) {
    return (
      <div className="flex flex-col items-center gap-4 py-8">
        <div className="size-16 rounded-full bg-muted flex items-center justify-center">
          <User className="size-8 text-muted-foreground" />
        </div>
        <p className="text-sm text-muted-foreground">
          {t("emptyState")}
        </p>
      </div>
    );
  }

  const getMemberStatus = (personId: string) => {
    const personTodos = todos?.filter(
      (t) => todayPerson(t, todayKey) === personId && !t.completed
    );
    // Check event's person_id first, then fall back to calendar's person_id
    const personEvents = upcomingEvents?.filter(
      (e) => (e.person_id || e.calendar?.person_id) === personId
    );
    return {
      todos: personTodos?.length || 0,
      events: personEvents?.length || 0,
    };
  };

  // In a box, the name and counts are one column: under the avatar or beside it.
  const wrapLabel = (label: ReactNode) =>
    variant === "box" ? (
      <span className={`flex flex-col ${stacked ? "items-center" : "items-start"} gap-[0.15em] whitespace-nowrap`}>{label}</span>
    ) : (
      label
    );

  return (
    <TooltipProvider>
      <motion.div
        {...entrance}
        className={variant === "box" ? `flex w-fit shrink-0 items-center gap-[1em] ${className}` : `profile-row flex flex-wrap items-start justify-center gap-x-2 gap-y-4 sm:gap-4 md:gap-6 ${className}`}
      >
        {people.map((member) => {
          const status = getMemberStatus(member.id);

          return (
            <Tooltip key={member.id}>
              <TooltipTrigger asChild>
                <div
                  onClick={() => setSelectedPerson(member)}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelectedPerson(member); } }}
                  role="button"
                  tabIndex={0}
                  aria-label={t("detailsAria", { name: member.name })}
                  title={labels ? undefined : member.name}
                  className={
                    variant === "box"
                      ? `flex min-h-[48px] min-w-[48px] cursor-pointer group rounded-[0.5em] ${stacked ? "flex-col items-center gap-[0.35em]" : "flex-row items-center gap-[0.5em]"}`
                      : "group flex min-w-[48px] max-w-24 flex-[1_1_48px] cursor-pointer flex-col items-center gap-1 rounded-xl text-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:max-w-32 sm:flex-[1_1_64px] sm:min-w-16 sm:gap-2"
                  }
                >
                  <PersonAvatar
                    name={member.name}
                    color={member.color}
                    avatarUrl={member.avatar_url}
                    size={variant === "box" ? "max(48px, 3.5em)" : 64}
                    className={`transition-transform [transition-duration:120ms] group-hover:scale-105 reduce-motion:transition-none reduce-motion:group-hover:scale-100 ${variant === "row" ? "max-sm:max-w-full max-sm:!h-auto max-sm:aspect-square" : ""}`}
                  />
                  {labels && wrapLabel(
                    <>
                      <span className={`${variant === "box" ? "text-[0.8em] leading-tight" : "max-w-full truncate text-sm"} font-medium text-foreground/90 group-hover:text-foreground transition-colors`}>
                        {member.name}
                      </span>
                      <span className={`${variant === "box" ? "text-[0.72em] leading-tight" : "profile-status text-xs"} text-muted-foreground tabular-nums`}>
                        {status.events === 0 && status.todos === 0
                          ? t("statusNothing")
                          : [
                              status.events > 0 ? t("statusEvents", { count: status.events }) : null,
                              status.todos > 0 ? t("statusTasks", { count: status.todos }) : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                      </span>
                      {variant === "row" && (
                        <span aria-hidden="true" className="profile-counts flex-wrap justify-center gap-x-1.5 text-xs tabular-nums text-muted-foreground">
                          {status.events > 0 && <span className="inline-flex items-center gap-0.5"><Calendar className="size-3" />{status.events}</span>}
                          {status.todos > 0 && <span className="inline-flex items-center gap-0.5"><CheckSquare className="size-3" />{status.todos}</span>}
                          {status.events === 0 && status.todos === 0 && <Check className="size-4" />}
                        </span>
                      )}
                    </>,
                  )}
                </div>
              </TooltipTrigger>
              <TooltipContent>
                <p className="text-sm">
                  {t("summaryTooltip", { events: status.events, todos: status.todos })}
                </p>
              </TooltipContent>
            </Tooltip>
          );
        })}
      </motion.div>

      {/* Person Details Dialog */}
      <PersonDetailsDialog
        person={selectedPerson}
        todos={todos?.filter((t) => todayPerson(t, todayKey) === selectedPerson?.id && !t.completed) || []}
        events={upcomingEvents?.filter((e) => (e.person_id || e.calendar?.person_id) === selectedPerson?.id) || []}
        petAvatar={(() => {
          // The child's creature, in their own look, growing with what it
          // grows with -- the same lookup as the points tile.
          if (!selectedPerson?.is_child) return null;
          const creature = activeCreatureOf(creatures, selectedPerson.id);
          if (!creature) return null;
          const stage = creatureStage({
            creature,
            account: accounts.find((a) => a.person_id === selectedPerson.id),
            earnedPoints: totalsFor(selectedPerson.id).earned,
            pointThresholds,
          });
          return { species: creature.species, style: creature.style, look: festive(readLook(creature.look, ownedFor(selectedPerson.id))), tier: stage.tier };
        })()}
        points={(() => {
          if (!selectedPerson) return null;
          // A child with a creature (RFC-017): the points they have to spend,
          // whatever the creature grows with -- rewards are bought with
          // points either way -- and the way to their Rewards page, which
          // needs no pocket-money account.
          const creature = selectedPerson.is_child ? activeCreatureOf(creatures, selectedPerson.id) : undefined;
          if (creature) {
            return {
              // What can be spent now, as the Rewards page says: points
              // waiting for a parent's yes are not free.
              value: totalsFor(selectedPerson.id).available,
              spendable: true,
              rewardsHref: rewardsHref(selectedPerson.id),
            };
          }
          return showsPoints(selectedPerson, pointAwards, todos)
            ? { value: totalsFor(selectedPerson.id).balance, spendable: false, rewardsHref: null }
            : null;
        })()}
        onClose={() => setSelectedPerson(null)}
      />
    </TooltipProvider>
  );
}

interface PersonDetailsDialogProps {
  person: Person | null;
  todos: Todo[];
  events: Event[];
  /**
   * The child's task points, or null when the profile shows none: collected
   * all time, or -- in points mode -- left to spend, with the way to the
   * rewards.
   */
  points: { value: number; spendable: boolean; rewardsHref: string | null } | null;
  /** The child's creature, or null when none is switched on. */
  petAvatar: { species: string; style: string | null | undefined; look: CreatureLook; tier: AvatarTier } | null;
  onClose: () => void;
}

function PersonDetailsDialog({ person, todos, events, points, petAvatar, onClose }: PersonDetailsDialogProps) {
  const zone = useFamilyDisplayZone();
  const t = useTranslations("familyMembers");
  const intlLocale = useIntlLocale();
  // The creature's mood: sleepy at night, happy once today's tasks are done.
  const petMood = useCreatureMood(petAvatar ? person?.id : null);
  if (!person) return null;

  return (
    <Dialog open={!!person} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md p-0 overflow-x-hidden">
        {/* Colored header banner */}
        <div
          className="relative px-6 pt-6 pb-4"
          style={{
            background: `linear-gradient(135deg, ${person.color}20, ${person.color}08)`,
          }}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-3 pr-7">
              <Avatar
                className="size-14 ring-2 ring-white/20 elev-md"
                style={{
                  border: `3px solid ${person.color}`,
                  backgroundColor: `${person.color}20`,
                }}
              >
                {person.avatar_url && isImageAvatar(person.avatar_url) ? (
                  <AvatarImage src={person.avatar_url} alt={person.name} />
                ) : null}
                <AvatarFallback
                  className="text-xl font-medium"
                  style={{
                    backgroundColor: `${person.color}20`,
                    color: person.color,
                  }}
                >
                  {person.avatar_url && isEmojiAvatar(person.avatar_url) ? (
                    <span className="text-3xl">{person.avatar_url}</span>
                  ) : (
                    getInitials(person.name)
                  )}
                </AvatarFallback>
              </Avatar>
              <div className="flex flex-col flex-1 min-w-0">
                <span className="text-xl text-foreground [overflow-wrap:anywhere]">{person.name}</span>
                {person.is_child && (
                  <Badge variant="outline" className="w-fit mt-1 text-xs" style={{ borderColor: `${person.color}40`, color: person.color }}>
                    <GraduationCap className="size-3 mr-1" />
                    {t("childBadge")}
                  </Badge>
                )}
              </div>
              {petAvatar && (
                <span data-testid="profile-pet-avatar" className="shrink-0">
                  <ReactingCreature
                    personId={person.id}
                    species={petAvatar.species}
                    tier={petAvatar.tier}
                    style={petAvatar.style}
                    look={petAvatar.look}
                    mood={petMood}
                    size={56}
                    animated={false}
                    // Inside the dialog's title: a name here would be read as part of it.
                    label=""
                  />
                </span>
              )}
            </DialogTitle>
          </DialogHeader>

          {/* Summary stats */}
          <div className="flex flex-wrap gap-2 mt-4 [overflow-wrap:anywhere] [&>div]:min-w-20">
            <div
              className="flex-1 rounded-xl px-3 py-2 text-center"
              style={{ backgroundColor: `${person.color}15` }}
            >
              <p className="text-lg font-semibold tabular-nums">{events.length}</p>
              <p className="text-2xs text-muted-foreground">{t("statEvents")}</p>
            </div>
            <div
              className="flex-1 rounded-xl px-3 py-2 text-center"
              style={{ backgroundColor: `${person.color}15` }}
            >
              <p className="text-lg font-semibold tabular-nums">{todos.length}</p>
              <p className="text-2xs text-muted-foreground">{t("statTodos")}</p>
            </div>
            {points !== null && (
              <div
                data-testid="profile-points"
                className="flex-1 rounded-xl px-3 py-2 text-center"
                style={{ backgroundColor: `${person.color}15` }}
              >
                <p className="text-lg font-semibold tabular-nums">
                  <span aria-hidden="true">⭐ </span>{points.value}
                </p>
                <p className="text-2xs text-muted-foreground">
                  {points.spendable ? t("statPointsToSpend") : t("statPoints")}
                </p>
              </div>
            )}
          </div>
          {points?.rewardsHref && (
            <Button asChild variant="outline" size="sm" className="mt-3 w-full">
              <Link href={points.rewardsHref} onClick={onClose} data-testid="profile-rewards-link">
                <Gift className="size-4 mr-2" />
                {t("rewardsShortcut")}
              </Link>
            </Button>
          )}
        </div>

        <div className="flex flex-col gap-4 px-6 pb-6 pt-2">
          {/* Todos */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-2 mb-2">
              <CheckSquare className="size-3.5" />
              {t("openTodosHeading")}
            </h3>
            {todos.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("todosEmpty")}</p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {todos.slice(0, 5).map((todo) => (
                  <li key={todo.id} className="text-sm flex items-center gap-2.5 py-0.5">
                    <span
                      className="size-2 rounded-full shrink-0"
                      style={{ backgroundColor: person.color }}
                    />
                    <span className="truncate">{todo.title}</span>
                  </li>
                ))}
                {todos.length > 5 && (
                  <li className="text-xs text-muted-foreground pl-[18px]">
                    {t("moreCount", { count: todos.length - 5 })}
                  </li>
                )}
              </ul>
            )}
          </div>

          {/* Events */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-2 mb-2">
              <Calendar className="size-3.5" />
              {t("upcomingEventsHeading")}
            </h3>
            {events.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("eventsEmpty")}</p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {events.slice(0, 5).map((event) => (
                  <li key={event.id} className="text-sm flex items-center gap-2.5 py-0.5">
                    <span
                      className="size-2 rounded-full shrink-0"
                      style={{ backgroundColor: person.color }}
                    />
                    <span className="truncate flex-1">{event.title}</span>
                    {event.start_at && (
                      <span className="text-xs text-muted-foreground shrink-0">
                        {formatDay(eventLocalRange(event, zone).start, intlLocale, "dayMonth")}
                      </span>
                    )}
                  </li>
                ))}
                {events.length > 5 && (
                  <li className="text-xs text-muted-foreground pl-[18px]">
                    {t("moreCount", { count: events.length - 5 })}
                  </li>
                )}
              </ul>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
