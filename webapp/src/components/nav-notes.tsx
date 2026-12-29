"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { useBirthdays, usePeople, useTodos } from "@/hooks/use-queries";
import { useShoppingItemsWithQueue } from "@/hooks";
import { useHomeEvents } from "@/hooks/use-home-data";
import { useHomeAssistantEntityStates, useHomeAssistantStatus, useEnergyConfig } from "@/hooks/use-home-assistant";
import { useCatalogue } from "@/hooks/use-catalogue";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { useMediaPlayers } from "@/hooks/use-media-players";
import { useMediaPlayerStates } from "@/hooks/use-media-player-state";
import { useMinuteClock } from "@/hooks/use-minute-clock";
import { useToday } from "@/hooks/use-today";
import { useTodayStripPills } from "@/components/today-strip-pill";
import { useTodayMeals } from "@/components/widgets/meal-plan-widget";
import { birthdayEntries } from "@/lib/birthday-list";
import { isHaConnected } from "@/lib/ha-connection";
import { formatPercent } from "@/lib/format-percent";
import { MINUTE_MS } from "@/lib/minute-clock";
import { isTodoOpen } from "@/lib/todo-recurrence";
import { nowPartText } from "@/plugins/energy/components/energy-now-line";
import { energyNowParts } from "@/plugins/energy/model";
import { useEnergyConfigured, useLiveEnergy } from "@/plugins/energy/use-live-energy";
import { useConfiguredCars } from "@/plugins/vehicles/components/cars-line";
import { useVehicleReadings } from "@/plugins/vehicles/use-vehicle-readings";

/**
 * The short line under a page's name in the overview: what is going on there
 * right now. Read only while the overview is open, from the queries the pages
 * and Home use. A line says something or is not there: still loading, failed,
 * unknown or nothing to say all draw nothing, never a 0 that may be wrong.
 *
 * Fetched after the first load (components/on-demand.tsx): it reaches into
 * most of the app, and the overview works without it.
 */
function Calendar() {
  const t = useTranslations("nav.live");
  const { data: events, today, zone } = useHomeEvents();
  const { data: people } = usePeople();
  const pills = useTodayStripPills({ events, people, today, zone }, useMinuteClock() * MINUTE_MS);
  return events ? t("events", { count: pills.length }) : null;
}

function Todos() {
  const t = useTranslations("nav.live");
  const { data } = useTodos();
  const open = (data ?? []).filter((todo) => isTodoOpen(todo)).length;
  return open > 0 ? t("todos", { count: open }) : null;
}

/** The next birthday, once it is close enough to act on. */
const BIRTHDAY_DAYS = 14;

function Birthdays() {
  const t = useTranslations("nav.live");
  const { data: birthdays } = useBirthdays();
  const { data: people } = usePeople();
  const today = useToday();
  const next = birthdayEntries(birthdays, people, new Date(today)).reduce<{ name: string; daysUntil: number } | null>(
    (best, entry) => (best && best.daysUntil <= entry.daysUntil ? best : entry),
    null,
  );
  return next && next.daysUntil <= BIRTHDAY_DAYS ? t("birthday", { name: next.name, days: next.daysUntil }) : null;
}

function Shopping() {
  const t = useTranslations("nav.live");
  const { items } = useShoppingItemsWithQueue();
  const open = (items ?? []).filter((item) => !item.checked).length;
  return open > 0 ? t("shopping", { count: open }) : null;
}

function Meals() {
  const t = useTranslations("nav.live");
  const { todayMeals } = useTodayMeals();
  const titles = todayMeals.map((meal) => meal.recipe?.title || meal.note).filter(Boolean);
  return titles.length > 0 ? t("meals", { title: titles.join(", ") }) : null;
}

function Lights() {
  const t = useTranslations("nav.live");
  const connected = isHaConnected(useHomeAssistantStatus().data);
  const { data: catalogue } = useCatalogue();
  const ids = useMemo(
    () => [...new Set((catalogue ?? []).map((item) => item.entity_id).filter((id): id is string => !!id && id.startsWith("light.")))].sort(),
    [catalogue],
  );
  const { data: states } = useHomeAssistantEntityStates(ids, connected && ids.length > 0);
  const on = (states ?? []).filter((entity) => entity.state === "on").length;
  return on > 0 ? t("lights", { count: on }) : null;
}

/** What crosses the house's border, or, without a grid sensor, what the roof makes. */
function Energy() {
  const t = useTranslations("energy.now");
  const locale = useIntlLocale();
  const { live } = useLiveEnergy(useEnergyConfig(), useEnergyConfigured());
  const parts = energyNowParts(live);
  const part = parts.find((p) => p.key === "grid") ?? parts.find((p) => p.key === "solar");
  return part ? nowPartText(part, t, locale) : null;
}

function Vehicles() {
  const t = useTranslations("nav.live");
  const locale = useIntlLocale();
  const { readings } = useVehicleReadings(useConfiguredCars()[0]);
  const charge = readings.battery?.value;
  if (typeof charge !== "number") return null;
  const percent = formatPercent(charge, locale);
  return readings.charging ? t("charging", { percent }) : percent;
}

const NO_PLAYERS: never[] = [];

function Media() {
  const t = useTranslations("nav.live");
  const { data: players = NO_PLAYERS } = useMediaPlayers();
  const states = useMediaPlayerStates(players);
  const playing = players.find((player) => states[player.id]?.status === "playing");
  return playing ? t("playing", { name: playing.nickname }) : null;
}

const NOTES: Record<string, () => string | null> = {
  "/calendar": Calendar,
  "/todos": Todos,
  "/birthdays": Birthdays,
  "/shopping": Shopping,
  "/meals": Meals,
  "/home-automation": Lights,
  "/energy": Energy,
  "/vehicles": Vehicles,
  "/media": Media,
};

export function NavNote({ href }: { href: string }) {
  const Note = Object.hasOwn(NOTES, href) ? NOTES[href] : null;
  return Note ? <Note /> : null;
}
