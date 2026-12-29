"use client";

import { useShowSaved } from "@/hooks/use-show-saved";
import { TYPE } from "@/components/type-scale";
import { BusyIcon } from "@/components/busy-icon";
import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { useKept } from "@/hooks/use-page-memory";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { useFamilyStore } from "@/stores/family-store";
import { showUndoToast } from "@/lib/undo-toast";
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Plus,
  Loader2,
  Trash2,
  Pencil,
  Search,
  X,
  Cake,
} from "lucide-react";
import {
  isSameDay,
  addDays,
  startOfWeek,
  endOfWeek,
  startOfMonth,
  endOfMonth,
  startOfDay,
  endOfDay,
  parseISO,
} from "date-fns";
import { navigateCalendarDate } from "@/lib/calendar-navigation";
import { useTranslations, useLocale } from "next-intl";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { BOTTOM_SHEET, SHEET_ACTIONS, SHEET_HEADING } from "@/components/ui/sheet-placement";
import { MonthView, WeekView } from "@/components/calendar";
import { DayPanel } from "@/components/calendar/day-list";
import { EventDetail } from "@/components/calendar/event-detail";
import { CalendarSelect } from "@/components/calendar/calendar-select";
import { EventFormFields } from "@/components/calendar/event-form-fields";
import { useGridDrag, type GridDrag } from "@/components/calendar/grid-drag";
import { WallAgenda } from "@/components/calendar/wall-agenda";
import { ErrorState } from "@/components/error-state";
import { HolidaysNotLoaded } from "@/components/holidays-not-loaded";
import { LocationAutocomplete } from "@/components/location-autocomplete";
import {
  NO_REPEAT,
  RepeatFields,
  repeatValueFromRule,
  ruleFromRepeatValue,
  sameRepeat,
  useRepeatSummary,
  type RepeatValue,
} from "@/components/calendar/repeat-fields";
import { formatRepeatRule } from "@/lib/event-repeat";
import { takesRepeatingEvents } from "@/lib/local-calendars";
import { isReadOnlyCalendar, takesNewEvents } from "@/lib/calendar-write-mode";
import {
  checkEventForm,
  eventFormFromEvent,
  eventTimesForSave,
  newEventForm,
  type EventFormTimes,
} from "@/lib/calendar-event-form";
import { SEARCH_MIN_LENGTH } from "@/lib/calendar-search";
import { useEventSearch } from "@/hooks/use-event-search";
import { PageHeader } from "@/components/page-header";
import { PersonChip } from "@/components/person-chip";
import { FAB } from "@/components/fab";
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import {
  useEvents,
  useEventById,
  useCreateEvent,
  useUpdateEvent,
  useDeleteEvent,
  useCreateEventSeries,
  useUpdateEventSeries,
  useDeleteEventSeries,
  usePeople,
  useBirthdays,
  useCalendars,
  useTodos,
  useSetting,
  useUpdateSetting,
  useGoogleCalendarStatus,
  useKeyboardShortcuts,
  useSwipeNavigation,
  queryKeys,
  type EventWithCalendar,
} from "@/hooks";
import { useMediaQuery } from "@/hooks/use-fit-to-width";
import { matchPersonForEvent } from "@/lib/calendar-person-matcher";
import { getHolidays, getObservances } from "@/lib/holidays";
import { holidaysByDay } from "@/lib/holidays/by-day";
import { useHolidayEntries } from "@/hooks/use-holiday-entries";
import { holidayLabel } from "@/lib/holidays/label";
import { shortHistoryCalendars } from "@/lib/calendar-short-history";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import {
  DEFAULT_CALENDAR_DISPLAY,
  isTaskEventId,
  taskDotsByDay,
  taskOccurrencesIn,
  type CalendarDisplaySettings,
} from "@/lib/calendar-markers";
import { toLocalDateKey } from "@/lib/local-date";
import { birthdayEntries, birthdayEventId, birthdayKeyOfEvent, birthdayOccurrences } from "@/lib/birthday-list";
import { useFamilyTime } from "@/hooks/use-family-time";
import { useToday } from "@/hooks/use-today";
import { deviceTimeZone } from "@/lib/family-wall-time";
import { zoneLabel } from "@/lib/time-zones";
import { eventLocalRange } from "@/lib/all-day";
import type { DayStatus } from "@/lib/todo-turns";
import { useTodoHistory } from "@/hooks/use-todo-history";
import { schoolBreaks, schoolBreaksOn, schoolBreakText } from "@/lib/calendar-school-breaks";
import { useHolidayRegion } from "@/hooks/use-holiday-region";
import { useHolidayRules } from "@/hooks/use-holiday-rules";
import { useTimeFormat } from "@/hooks/use-time-format";
import { useWeekStart } from "@/hooks/use-week-start";

import { TASK_UNASSIGNED_COLOR, eventCoversDay, toCalendarEvent as rowToCalendarEvent, type CalendarEvent } from "@/lib/calendar-event";
import { formatDay } from "@/lib/format-day";
import { whyItStays, withPending } from "@/lib/calendar-moves";
import { ConfirmDestructive } from "@/components/confirm-destructive";

/** Which occurrences of a repeating event a change or a delete is for. */
type SeriesScope = "this" | "following" | "all";

/** The add form, besides its times. */
interface AddForm {
  title: string;
  location: string;
  description: string;
  calendar_id: string;
  person_id: string | null;
  repeat: RepeatValue;
  times: EventFormTimes;
}

/** The edit form, besides its times. */
interface EditForm {
  title: string;
  location: string;
  description: string;
  calendar_id: string;
  person_id: string | null;
  repeat: RepeatValue;
  times: EventFormTimes;
}

/** Search hits shown at first, and how many more each "more" adds. */
const SEARCH_PAGE = 20;

/*
  Event details, the edit form and the add form are sheets, placed the way
  the Home Assistant surfaces place theirs (components/ui/sheet-placement.ts):
  from the bottom on a phone, a centred dialog everywhere else.
*/
const SHEET = `sm:max-w-lg max-h-[min(88vh,calc(100dvh-2rem-var(--safety-banner-offset,0px)))] ${BOTTOM_SHEET} max-sm:pb-[calc(1rem+var(--modal-safe-bottom,env(safe-area-inset-bottom,0px)))]`;

/*
  The two forms: the fields scroll between a heading and a footer that stay.
  Save used to be the last thing in the scrolling part, and on a phone, a
  tablet and a laptop the form opened with it out of sight below the edge.
*/
const FORM_SHEET = `flex flex-col gap-0 overflow-hidden p-0 sm:max-w-lg max-h-[min(88vh,calc(100dvh-2rem-var(--safety-banner-offset,0px)))] ${BOTTOM_SHEET}`;
const FORM_FIELDS = "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-4 pt-2 sm:px-6";

function CalendarSkeleton({ view = "month" }: { view?: "month" | "week" }) {
  if (view === "week") {
    return (
      <div className="flex flex-col gap-2">
        {/* Day headers */}
        <div className="grid grid-cols-8 gap-2">
          <Skeleton className="h-6 rounded" />
          {Array.from({ length: 7 }).map((_, i) => (
            <Skeleton key={i} className="h-6 rounded" />
          ))}
        </div>
        {/* Time slots */}
        {Array.from({ length: 12 }).map((_, i) => (
          <div key={i} className="grid grid-cols-8 gap-2">
            <Skeleton className="h-10 w-12 rounded" />
            {Array.from({ length: 7 }).map((_, j) => (
              <Skeleton key={j} className="h-10 rounded" />
            ))}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {/* Day-of-week headers */}
      <div className="grid grid-cols-7 gap-2">
        {Array.from({ length: 7 }).map((_, i) => (
          <Skeleton key={i} className="h-6 rounded" />
        ))}
      </div>
      {/* Month grid */}
      <div className="grid grid-cols-7 gap-2">
        {Array.from({ length: 35 }).map((_, i) => (
          <Skeleton key={i} className="h-24 rounded-lg" />
        ))}
      </div>
    </div>
  );
}

export default function CalendarPage() {
  const { formatTime } = useTimeFormat();
  const { weekStartsOn } = useWeekStart();
  useKeyboardShortcuts();

  const t = useTranslations("calendar");
  const tCommon = useTranslations("common");
  const tHolidays = useTranslations("holidays");
  const locale = useLocale();
  const intlLocale = useIntlLocale();

  // The family's clock (#700): every date and time on this page is the
  // family's wall time, whatever this device's own zone.
  const familyTime = useFamilyTime();
  const familyZone = familyTime.zone;

  // Where the page is drawn. A phone opens a tapped day in a sheet; the
  // portrait kitchen screen shows the month with the week ahead under it.
  const isPhone = useMediaQuery("(max-width: 639px)");
  const portraitWall = useMediaQuery("(orientation: portrait) and (min-width: 900px)");
  const { family, device } = useFamilyStore();
  const isWall = !!device?.is_kiosk && portraitWall;
  // The family's today, and a re-render at its midnight: the wall is a screen
  // left on for days, and its week from today must move on with the clock —
  // the list and the range fetched for it alike.
  const todayMs = useToday();

  const searchParams = useSearchParams();
  const [currentDate, setCurrentDate, broughtBack] = useKept("date", () => {
    const dateParam = searchParams.get("date");
    if (dateParam) {
      const parsed = parseISO(dateParam);
      if (!isNaN(parsed.getTime())) return parsed;
    }
    return familyTime.now();
  });
  // ?event= deep-link — read once, consumed by the effect below once the
  // byId fetch resolves (guarded so it can't re-fire / loop).
  const [eventParam] = useState(() => searchParams.get("event"));
  const eventParamConsumedRef = useRef(false);

  // Tracks whether the currently-open detail sheet owns a pushed history
  // entry (opened via click) vs. not (opened via ?event= deep-link on
  // initial load) — determines whether closing should go back or just
  // clean up the URL. See openEventDetail/closeEventDetail below.
  const eventHistoryPushedRef = useRef(false);
  // True while the currently-selected event is the one opened by the
  // ?event= deep-link (vs. a normal click-through). Used to scope the
  // late-color-resolution effect below to deep-link opens only.
  const isDeepLinkEventRef = useRef(false);
  // Guards the late-color-resolution effect so it applies at most once —
  // it must not clobber a color the user set afterwards via edit.
  const deepLinkColorFixedRef = useRef(false);

  const [selectedDate, setSelectedDate] = useKept<Date | null>("selected", () => {
    const dateParam = searchParams.get("date");
    if (!dateParam) return null;
    const parsed = parseISO(dateParam);
    return isNaN(parsed.getTime()) ? null : parsed;
  });
  const selectDate = useCallback((date: Date) => {
    setCurrentDate(date);
    setSelectedDate(date);
  }, [setCurrentDate, setSelectedDate]);
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  const [searchOpen, setSearchOpen] = useKept("searchOpen", false);
  const [searchQuery, setSearchQuery] = useKept("query", "");
  const [searchLimit, setSearchLimit] = useKept("searchLimit", SEARCH_PAGE);
  // The edit form, while it is open.
  const [editForm, setEditForm] = useState<EditForm | null>(null);
  const editMode = editForm !== null;
  const [view, setView] = useKept<"month" | "week">("view", "month");
  // The phone's day sheet.
  const [daySheetOpen, setDaySheetOpen] = useKept("daySheet", false);

  // Person filter — default: all selected (null = "all", lazily initialized once people load)
  const [selectedPersonIds, setSelectedPersonIds] = useKept<Set<string> | null>("people", null);

  // The add form, while it is open.
  const [newEvent, setNewEvent] = useState<AddForm | null>(null);
  const addDialogOpen = newEvent !== null;

  // The family's zone arrives after the first render; until a day is picked,
  // the page opens on the family's today, not this device's.
  useEffect(() => {
    const today = familyTime.now();
    if (!searchParams.get("date") && !selectedDate && !broughtBack) {
      setCurrentDate((prev) => (isSameDay(prev, today) ? prev : today));
    }
    // Only when the zone changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [familyZone]);

  // Calculate date range based on view
  const dateRange = useMemo(() => {
    if (view === "month") {
      // The grid draws whole weeks, so it shows days either side of the
      // month — up to six at each end. Fetching only the calendar month
      // left those cells permanently empty: an event on the 30th of the
      // previous month was drawn as a blank Monday in this month's grid,
      // and clicking it opened an empty day panel. On the wall the week
      // from today sits under the month whichever month is shown, so it is
      // fetched too.
      const start = startOfWeek(startOfMonth(currentDate), { weekStartsOn });
      const end = endOfWeek(endOfMonth(currentDate), { weekStartsOn });
      if (!isWall) return { start: start.toISOString(), end: end.toISOString() };
      const today = new Date(todayMs);
      const agendaEnd = endOfDay(addDays(today, 6));
      return {
        start: (today < start ? today : start).toISOString(),
        end: (agendaEnd > end ? agendaEnd : end).toISOString(),
      };
    } else {
      return {
        start: startOfWeek(currentDate, { weekStartsOn }).toISOString(),
        end: endOfWeek(currentDate, { weekStartsOn }).toISOString(),
      };
    }
  }, [currentDate, view, weekStartsOn, isWall, todayMs]);

  // The range above is in the family's wall time; the events are asked for
  // by the instants it names.
  const fetchRange = useMemo(
    () => ({
      start: familyTime.fromWall(new Date(dateRange.start)).toISOString(),
      end: familyTime.fromWall(new Date(dateRange.end)).toISOString(),
    }),
    [dateRange.start, dateRange.end, familyTime],
  );

  // Fetch data from the database
  const { data: eventsData, isLoading: loadingEvents, error: eventsError, refetch: refetchEvents } = useEvents(fetchRange.start, fetchRange.end);
  // Deep-link resolve: the linked event may fall outside the current view's
  // date range, so it's fetched by id directly.
  const { data: deepLinkEventData, isFetched: deepLinkFetched } = useEventById(eventParam ?? undefined);
  // Over every date, not just the current view, once two letters are typed.
  const searchActive = searchQuery.trim().length >= SEARCH_MIN_LENGTH;
  const search = useEventSearch(searchQuery, searchLimit, () => familyTime.fromWall(familyTime.now()));
  const { data: people, isLoading: loadingPeople, error: peopleError, refetch: refetchPeople } = usePeople();

  // Declared after `people`, not before it: a closure that reads a binding
  // declared further down makes the compiler treat that binding as one that
  // may change, and it then gave up on every memo that depends on people.
  const togglePerson = (id: string) => {
    setSelectedPersonIds((prev) => {
      const all = new Set((people || []).map((p) => p.id));
      const base = prev ?? all;
      const next = new Set(base);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      if (next.size === 0) return null;
      return next;
    });
  };

  const { data: calendars, isLoading: loadingCalendars, error: calendarsError, refetch: refetchCalendars } = useCalendars();
  const { data: defaultCalendarId } = useSetting<string | null>("default_calendar_id", null);
  const { region: chosenRegion } = useHolidayRegion();
  const { ready: holidayRegion } = useHolidayRules(chosenRegion);
  // Calendars a new event can go to: not a subscription, whose next sync
  // would drop it, nor the waste or holiday calendar.
  const writableCalendars = useMemo(() => (calendars ?? []).filter(takesNewEvents), [calendars]);
  const calendarOf = (id: string | undefined) => calendars?.find((c) => c.id === id);
  const eventIsReadOnly = (event: CalendarEvent) => {
    const calendar = calendarOf(event.calendar_id);
    return !!calendar && isReadOnlyCalendar(calendar);
  };

  // Day markers besides events, each behind its own family-wide switch in
  // Settings → Calendar. Off, they are not computed, the views get nothing,
  // and with both task switches off the tasks are not fetched here at all.
  const { data: calendarDisplay } = useSetting<CalendarDisplaySettings>(
    SETTINGS_KEYS.calendarDisplay,
    DEFAULT_CALENDAR_DISPLAY,
  );
  const showHolidayMarkers = calendarDisplay?.showHolidays ?? false;
  const showTaskMarkers = calendarDisplay?.showTasks ?? false;
  const tasksAsEvents = calendarDisplay?.tasksAsEvents ?? false;
  const { data: todos } = useTodos({ enabled: showTaskMarkers || tasksAsEvents });
  // How each past day of a tracked task went (#341), for the grid on screen.
  const { data: todoHistory } = useTodoHistory(
    toLocalDateKey(new Date(dateRange.start)),
    toLocalDateKey(new Date(dateRange.end)),
    { enabled: (showTaskMarkers || tasksAsEvents) && (todos ?? []).some((task) => task.track_completion) },
  );
  const holidayMarkers = useMemo(
    () =>
      showHolidayMarkers && holidayRegion
        ? holidaysByDay(holidayRegion, new Date(dateRange.start), new Date(dateRange.end), locale)
        : undefined,
    [showHolidayMarkers, holidayRegion, dateRange.start, dateRange.end, locale],
  );

  // School breaks, from the source the widgets use (#329): behind the same
  // switch, hidden rows left out, and a break a calendar already lists (a
  // holiday calendar with "Herbstferien" on its first day) dropped in favour
  // of that calendar's event. The range reaches the day panel's day too,
  // which defaults to the current displayed date when nothing is selected.
  const panelDayKey = toLocalDateKey(selectedDate ?? currentDate);
  const gridFromKey = toLocalDateKey(new Date(dateRange.start));
  const gridToKey = toLocalDateKey(new Date(dateRange.end));
  const { entries: holidayEntryList } = useHolidayEntries(
    panelDayKey < gridFromKey ? panelDayKey : gridFromKey,
    panelDayKey > gridToKey ? panelDayKey : gridToKey,
    eventsData,
  );
  const schoolBreakEntries = useMemo(() => schoolBreaks(holidayEntryList), [holidayEntryList]);

  // Every task occurrence the calendar can show, computed once for the grid's
  // dots and the side panel's lists: the grid's own range, and -- with tasks
  // treated as events -- the selected day (today when none) and the week after
  // it, which the panel lists. No name in the title: the panel badges the person already.
  // With how each tracked day went, by event id, for the grid's dots.
  const { taskEvents, taskStatusById } = useMemo(() => {
    const statuses = new Map<string, DayStatus>();
    if (!showTaskMarkers && !tasksAsEvents) return { taskEvents: [] as CalendarEvent[], taskStatusById: statuses };
    const ranges: [Date, Date][] = [[new Date(dateRange.start), new Date(dateRange.end)]];
    if (tasksAsEvents) {
      const panelDay = startOfDay(selectedDate ?? currentDate);
      ranges.push([panelDay, addDays(panelDay, 8)]);
    }
    const events = taskOccurrencesIn(todos ?? [], people ?? [], ranges, TASK_UNASSIGNED_COLOR, familyTime.now(), todoHistory).map((o): CalendarEvent => {
      if (o.status) statuses.set(o.id, o.status);
      return {
      id: o.id,
      title: t("markers.taskTitle", { title: o.title }),
      start: o.date,
      end: endOfDay(o.date),
      allDay: true,
      color: o.color,
      person_id: o.personId ?? undefined,
      };
    });
    return { taskEvents: events, taskStatusById: statuses };
  }, [showTaskMarkers, tasksAsEvents, todos, people, dateRange.start, dateRange.end, selectedDate, currentDate, t, todoHistory, familyTime]);
  // Birthdays, entered ones and family members' (lib/birthday-list.ts), as
  // read-only all-day entries: in the grid's range, and the panel's day and
  // the week after it, which its "next up" reads. Behind the "Geburtstage"
  // chip, which is the family's calendar_display setting like the markers
  // above, and on unless switched off.
  const showBirthdays = calendarDisplay?.showBirthdays ?? true;
  const { data: birthdayRows } = useBirthdays({ enabled: showBirthdays });
  const birthdayEvents = useMemo((): CalendarEvent[] => {
    if (!showBirthdays || !birthdayRows) return [];
    const today = familyTime.now();
    const entries = birthdayEntries(birthdayRows, people, today);
    const panelDay = startOfDay(selectedDate ?? currentDate);
    const seen = new Set<string>();
    const events: CalendarEvent[] = [];
    for (const [from, to] of [[new Date(dateRange.start), new Date(dateRange.end)], [panelDay, addDays(panelDay, 8)]] as const) {
      for (const o of birthdayOccurrences(entries, from, to)) {
        const id = birthdayEventId(o.entry.key, o.date.getFullYear());
        if (seen.has(id)) continue;
        seen.add(id);
        events.push({
          id,
          title: o.turns !== null ? t("birthdayTurns", { name: o.entry.name, age: o.turns }) : t("birthdayPlain", { name: o.entry.name }),
          start: o.date,
          end: endOfDay(o.date),
          allDay: true,
          color: o.entry.color ?? "hsl(var(--primary))",
        });
      }
    }
    return events;
  }, [showBirthdays, birthdayRows, people, dateRange.start, dateRange.end, selectedDate, currentDate, t, familyTime]);
  const queryClient = useQueryClient();
  const updateDisplay = useUpdateSetting<CalendarDisplaySettings>();
  const toggleBirthdays = () => {
    if (!family?.id) return;
    const value: CalendarDisplaySettings = { ...DEFAULT_CALENDAR_DISPLAY, ...(calendarDisplay ?? {}), showBirthdays: !showBirthdays };
    const key = queryKeys.settings(family.id, SETTINGS_KEYS.calendarDisplay);
    // At once, not after the round trip: it is a filter. Not over a setting
    // that has not been read, which would then count as read (lib/setting-read.ts).
    if (calendarDisplay !== undefined) queryClient.setQueryData(key, value);
    updateDisplay.mutate(
      { key: SETTINGS_KEYS.calendarDisplay, value },
      {
        onError: () => {
          void queryClient.invalidateQueries({ queryKey: key });
          toast.error(t("toastUpdateFailed"));
        },
      },
    );
  };
  const { data: googleStatus } = useGoogleCalendarStatus();
  const updateSetting = useUpdateSetting<string>();
  const createEvent = useCreateEvent();
  const updateEvent = useUpdateEvent();
  const deleteEvent = useDeleteEvent();
  const createSeries = useCreateEventSeries();
  const updateSeries = useUpdateEventSeries();
  const deleteSeries = useDeleteEventSeries();
  // While a series is being written, Add and Save wait: a second tap on a slow
  // screen would otherwise write it twice.
  const seriesBusy = createSeries.isPending || updateSeries.isPending || deleteSeries.isPending;
  // A move or a new repeat makes one event and deletes another.
  const editBusy = updateEvent.isPending || createEvent.isPending || deleteEvent.isPending || seriesBusy;
  const repeatSummary = useRepeatSummary();
  // Repeats are for Tiedenwerk's own calendars: lib/event-series.ts makes their occurrences.
  const repeatableCalendar = (calendarId: string | undefined) => {
    const calendar = calendarOf(calendarId);
    return !!calendar && takesRepeatingEvents(calendar);
  };
  // A change or a delete on one occurrence of a repeating event asks which ones
  // it is for; a new repeat ("repeat") or none ("stop") is for the whole series
  // and only asks to go ahead.
  const [scopeAsk, setScopeAsk] = useState<null | {
    kind: "edit" | "delete" | "repeat" | "stop";
    run: (scope: SeriesScope) => Promise<void>;
    /** Closed without an answer: a moved event goes back. */
    cancel?: () => void;
  }>(null);
  const closeScopeAsk = () => {
    setScopeAsk(null);
    scopeAsk?.cancel?.();
  };
  // Moving events by hand (components/calendar/event-drag.tsx).
  // The element itself: a kitchen screen that is turned draws the grid in a new one.
  const [gridRoot, setGridRoot] = useState<HTMLDivElement | null>(null);
  const dragging = useGridDrag();
  const runScope = async (scope: SeriesScope) => {
    const ask = scopeAsk;
    setScopeAsk(null);
    if (!ask) return;
    try {
      await ask.run(scope);
    } catch {
      toast.error(ask.kind === "delete" ? t("toastDeleteFailed") : t("toastUpdateFailed"));
    }
  };

  const isLoading = loadingEvents || loadingPeople || loadingCalendars;
  const error = eventsError || peopleError || calendarsError;

  const handleRetry = () => {
    if (eventsError) refetchEvents();
    if (peopleError) refetchPeople();
    if (calendarsError) refetchCalendars();
  };

  // Get mapping rules from Google Calendar settings
  const mappingRules = googleStatus?.mapping_rules || [];

  // Handle title change with auto-person selection based on mapping rules
  const handleTitleChange = (title: string) => {
    setNewEvent((prev) => {
      if (!prev) return prev;
      const newState = { ...prev, title };

      // Auto-select person based on mapping rules (only if not manually set)
      if (!prev.person_id) {
        const matchedPersonId = matchPersonForEvent(title, mappingRules, people ?? []);
        if (matchedPersonId) {
          newState.person_id = matchedPersonId;
        }
      }

      return newState;
    });
  };

  // Get events for selected date (default to the displayed date)
  const displayDate = selectedDate ?? currentDate;

  // The add form opens on the day that is picked, not on today; on the
  // default calendar when that one takes new events, else on the first that does.
  const openAddDialog = (times = newEventForm(displayDate)) => {
    setDaySheetOpen(false);
    const calendarId =
      writableCalendars.find((c) => c.id === defaultCalendarId)?.id ?? writableCalendars[0]?.id ?? "";
    setNewEvent({
      title: "",
      location: "",
      description: "",
      calendar_id: calendarId,
      person_id: null,
      repeat: NO_REPEAT,
      times,
    });
  };

  // Maps a raw events-table row (+ joined calendar) to the display shape.
  // Shared by the events memo, the ?event= deep-link resolver, and search
  // results so they all agree on color/person fallbacks.
  const toCalendarEvent = useCallback(
    (event: EventWithCalendar): CalendarEvent => rowToCalendarEvent(event, people, familyZone),
    [people, familyZone],
  );

  // Transform events to display format
  const events: CalendarEvent[] = useMemo(() => {
    if (!eventsData) return [];
    return eventsData.map(toCalendarEvent);
  }, [eventsData, toCalendarEvent]);
  // As the grid shows them: one that was just moved is at its new place while that is saved.
  const placedEvents = useMemo(() => withPending(events, dragging.pending), [events, dragging.pending]);

  // Apply the person filter, then the search filter. null personIds = no
  // filter yet (show all). Person-less events are always visible.
  const filterForView = useCallback((list: CalendarEvent[]) => {
    let filtered = selectedPersonIds
      ? list.filter((e) => !e.person_id || selectedPersonIds.has(e.person_id))
      : list;
    const q = searchQuery.trim().toLowerCase();
    if (q.length >= SEARCH_MIN_LENGTH) {
      filtered = filtered.filter((e) =>
        e.title.toLowerCase().includes(q) ||
        e.location?.toLowerCase().includes(q) ||
        e.description?.toLowerCase().includes(q)
      );
    }
    return filtered;
  }, [selectedPersonIds, searchQuery]);
  // Birthdays have no person on them, so only the search narrows them.
  const visibleEvents = useMemo(
    () => filterForView(birthdayEvents.length > 0 ? [...birthdayEvents, ...placedEvents] : placedEvents),
    [placedEvents, birthdayEvents, filterForView],
  );
  // Tasks go through the same person and search filters as events, then
  // become the grid's dots and, treated as events, the side panel's items.
  const visibleTaskEvents = useMemo(() => filterForView(taskEvents), [taskEvents, filterForView]);
  const taskMarkers = useMemo(
    () =>
      showTaskMarkers
        ? taskDotsByDay(
            visibleTaskEvents.map((e) => ({
              dayKey: toLocalDateKey(e.start),
              personId: e.person_id ?? null,
              status: taskStatusById.get(e.id),
            })),
            people ?? [],
            TASK_UNASSIGNED_COLOR,
          )
        : undefined,
    [showTaskMarkers, visibleTaskEvents, people, taskStatusById],
  );
  // The side panel's lists: events, plus tasks when they are treated as
  // events. The grid keeps visibleEvents, with tasks only as dots.
  const panelEvents = useMemo(
    () => (tasksAsEvents && visibleTaskEvents.length > 0 ? [...visibleEvents, ...visibleTaskEvents] : visibleEvents),
    [tasksAsEvents, visibleTaskEvents, visibleEvents],
  );

  // Opens the event sheet and records a history entry so the back
  // button/gesture closes it instead of leaving /calendar.
  const router = useRouter();
  const openEventDetail = useCallback((event: CalendarEvent) => {
    // A task in the side panel has no event behind it, and the event editor
    // would try to load one. It opens where it lives instead.
    if (isTaskEventId(event.id)) {
      router.push("/todos");
      return;
    }
    // A birthday opens its sheet on the birthdays page, where it is edited.
    const birthdayKey = birthdayKeyOfEvent(event.id);
    if (birthdayKey) {
      router.push(`/birthdays?open=${encodeURIComponent(birthdayKey)}`);
      return;
    }
    eventHistoryPushedRef.current = true;
    window.history.pushState({}, "", `/calendar?event=${event.id}`);
    setSelectedEvent(event);
  }, [router]);

  // Closes the event sheet. If we pushed a history entry to open it, go
  // back (consumes that entry — no stacking on rapid open/close); otherwise
  // (opened via ?event= deep-link) just strip the query param.
  const closeEventDetail = useCallback(() => {
    setSelectedEvent(null);
    if (eventHistoryPushedRef.current) {
      eventHistoryPushedRef.current = false;
      window.history.back();
    } else {
      window.history.replaceState({}, "", "/calendar");
    }
  }, []);

  // Back button/gesture closes the sheet rather than navigating away.
  useEffect(() => {
    const handlePopState = () => {
      eventHistoryPushedRef.current = false;
      setSelectedEvent(null);
      // The edit form is open independently of selectedEvent — without
      // this, back-during-edit leaves an orphaned form whose save silently
      // no-ops.
      setEditForm(null);
      // After this, nothing is open. If the entry we landed on (e.g. the
      // original deep-link entry, one hop back past a click-opened sheet)
      // still carries ?event=, the address bar would lie about a closed
      // sheet — strip just that param, keeping any others (like ?date=)
      // intact. Guarded to /calendar since popstate also fires when
      // navigating away from the page entirely.
      if (window.location.pathname === "/calendar") {
        const url = new URL(window.location.href);
        if (url.searchParams.has("event")) {
          url.searchParams.delete("event");
          window.history.replaceState({}, "", `${url.pathname}${url.search}`);
        }
      }
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  // Deep-link resolve: jump to the event's month/week and open it once the
  // byId fetch settles. Runs at most once (guarded by the consumed ref) —
  // no pushState here, since the URL already reflects ?event=.
  useEffect(() => {
    if (!eventParam || eventParamConsumedRef.current || !deepLinkFetched) return;
    eventParamConsumedRef.current = true;
    if (deepLinkEventData) {
      isDeepLinkEventRef.current = true;
      selectDate(eventLocalRange(deepLinkEventData, familyZone).start);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- once per deep link (ref-guarded), when its fetch has settled: the event opens, or a toast says it is gone
      setSelectedEvent(toCalendarEvent(deepLinkEventData));
    } else {
      toast.error(t("eventNotFound"));
      // The param references nothing openable — nothing will ever open to
      // clean it up via closeEventDetail, so strip it here.
      if (window.location.pathname === "/calendar") {
        const url = new URL(window.location.href);
        url.searchParams.delete("event");
        window.history.replaceState({}, "", `${url.pathname}${url.search}`);
      }
    }
  }, [eventParam, deepLinkFetched, deepLinkEventData, toCalendarEvent, t, selectDate, familyZone]);

  // Late-color resolution: if the deep-link sheet opened before `people`
  // finished loading, its color used the fallback. Once people settle,
  // re-map the same event once (ref-guarded — never fires twice, so it
  // can't clobber a color change the user makes afterwards via edit).
  useEffect(() => {
    if (deepLinkColorFixedRef.current || !isDeepLinkEventRef.current) return;
    if (!people?.length || !deepLinkEventData) return;
    deepLinkColorFixedRef.current = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- once (ref-guarded), when the people arrive after the deep-linked event opened
    setSelectedEvent((prev) =>
      prev && prev.id === deepLinkEventData.id ? toCalendarEvent(deepLinkEventData) : prev
    );
  }, [people, deepLinkEventData, toCalendarEvent]);

  // What stops a form from saving, as a toast. A time the input could not
  // read used to throw outside the try, and Save did nothing at all.
  const formProblem = (times: EventFormTimes): boolean => {
    const problem = checkEventForm(times);
    if (problem === "badTime") toast.error(t("toastBadTime"));
    else if (problem === "endBeforeStart") toast.error(t("toastDateOrder"));
    return problem !== null;
  };

  const showSaved = useShowSaved();

  // A repeat that is missing its days, or its number, says which.
  const repeatProblem = (repeat: RepeatValue) =>
    toast.error(repeat.choice === "interval" ? t("repeatBadInterval") : t("repeatPickDay"));

  const handleAddEvent = async () => {
    if (!newEvent || !newEvent.title.trim() || !newEvent.calendar_id) return;
    if (formProblem(newEvent.times)) return;

    // What was typed is the family's wall time; fromWall makes it the
    // instant, on the minute. All day, the picked days themselves go along
    // (#733): the database sets the timestamps from them in the family's zone.
    const times = eventTimesForSave(newEvent.times, familyTime.fromWall);

    // A repeat, in a calendar that takes one; custom days need at least one day.
    const repeats = repeatableCalendar(newEvent.calendar_id) && newEvent.repeat.choice !== "never";
    const rule = repeats ? ruleFromRepeatValue(newEvent.repeat) : null;
    if (repeats && !rule) {
      repeatProblem(newEvent.repeat);
      return;
    }

    try {
      let created: string | undefined;
      if (rule) {
        await createSeries.mutateAsync({
          calendar_id: newEvent.calendar_id,
          title: newEvent.title,
          start_at: times.start_at,
          end_at: times.end_at,
          all_day: times.all_day,
          location: newEvent.location || null,
          description: newEvent.description.trim() || null,
          person_id: newEvent.person_id || null,
          rule: formatRepeatRule(rule),
          // A series repeats on the family's clock, as its first event was typed.
          time_zone: familyZone ?? deviceTimeZone(),
        });
      } else {
        ({ id: created } = await createEvent.mutateAsync({
          calendar_id: newEvent.calendar_id,
          title: newEvent.title,
          start_at: times.start_at,
          end_at: times.end_at,
          all_day: times.all_day,
          // The picked days themselves (#733): the database sets the
          // timestamps from them in the family's zone.
          ...(times.starts_on && times.ends_on ? { starts_on: times.starts_on, ends_on: times.ends_on } : {}),
          location: newEvent.location || undefined,
          description: newEvent.description.trim() || undefined,
          person_id: newEvent.person_id || null,
        }));
      }
      setNewEvent(null);
      showSaved(created);
    } catch {
      toast.error(t("toastCreateFailed"));
    }
  };

  const handleSaveEdit = async () => {
    if (!selectedEvent || !editForm) return;
    if (formProblem(editForm.times)) return;

    // The form holds the family's wall time (#700); the same columns go to
    // the database and, from useUpdateEvent, to Google (CalDAV re-reads the row).
    const change = {
      title: editForm.title,
      // null, not undefined — an undefined key is dropped from the JSON
      // body, so clearing a location silently kept the old one.
      location: editForm.location || null,
      ...eventTimesForSave(editForm.times, familyTime.fromWall),
      person_id: editForm.person_id,
      // Sent only when it was edited: a synced calendar's notes can hold
      // formatting this field would otherwise write back changed.
      ...(editForm.description !== (selectedEvent.description ?? "")
        ? { description: editForm.description.trim() || null }
        : {}),
    };
    const repeatable = repeatableCalendar(editForm.calendar_id);
    const rule = repeatable ? ruleFromRepeatValue(editForm.repeat) : null;
    if (repeatable && editForm.repeat.choice !== "never" && !rule) {
      repeatProblem(editForm.repeat);
      return;
    }
    const event = selectedEvent;
    const finish = (saved = event.id) => {
      setEditForm(null);
      closeEventDetail();
      showSaved(saved);
    };

    try {
      if (event.series_id) {
        const seriesId = event.series_id;
        if (repeatable && !sameRepeat(editForm.repeat, repeatValueFromRule(event.recurrence_rule))) {
          // A new repeat, or none, is a change to the whole series: asked first.
          setScopeAsk({
            kind: rule ? "repeat" : "stop",
            run: async () => {
              await updateSeries.mutateAsync({
                series_id: seriesId,
                occurrence_id: event.id,
                ...change,
                rule: rule ? formatRepeatRule(rule) : null,
              });
              finish();
            },
          });
        } else {
          setScopeAsk({
            kind: "edit",
            run: async (scope) => {
              if (scope === "this") await updateEvent.mutateAsync({ id: event.id, ...change });
              else await updateSeries.mutateAsync({ series_id: seriesId, occurrence_id: event.id, ...change });
              finish();
            },
          });
        }
      } else if (editForm.calendar_id && (rule || editForm.calendar_id !== event.calendar_id)) {
        // A single event that now repeats becomes the first of a series, and
        // one given another calendar moves there: made anew, then the old one
        // is deleted, each through its own calendar's service.
        const made = {
          ...change,
          calendar_id: editForm.calendar_id,
          description: editForm.description.trim() || null,
        };
        let moved: string | undefined;
        const undo = rule
          ? await createSeries
              .mutateAsync({ ...made, rule: formatRepeatRule(rule), time_zone: familyZone ?? deviceTimeZone() })
              .then(({ series_id }) => () => deleteSeries.mutateAsync({ series_id }))
          : await createEvent
              .mutateAsync({
                ...made,
                mustReachProvider: true,
                location: made.location ?? undefined,
                description: made.description ?? undefined,
                starts_on: made.starts_on ?? undefined,
                ends_on: made.ends_on ?? undefined,
              })
              .then(({ id }) => {
                moved = id;
                return () => deleteEvent.mutateAsync(id);
              });
        try {
          await deleteEvent.mutateAsync(event.id);
        } catch (error) {
          // The old one stayed (its calendar refused): not two of them.
          await undo();
          throw error;
        }
        finish(moved);
      } else {
        await updateEvent.mutateAsync({ id: event.id, ...change });
        finish();
      }
    } catch {
      toast.error(t("toastUpdateFailed"));
    }
  };

  // Delete one event, with an undo toast. Also "This event" for an occurrence of a repeating one.
  const deleteOneEvent = async (event: CalendarEvent) => {
    // The loaded-range query misses events opened via
    // ?event= deep-link whose date falls outside the
    // current view — fall back to the byId row so the
    // undo snapshot isn't empty. Both queries select
    // the same shape (raw row + joined calendar).
    const rawEvent =
      eventsData?.find((e) => e.id === event.id) ??
      (deepLinkEventData?.id === event.id ? deepLinkEventData : undefined);
    try {
      await deleteEvent.mutateAsync(event.id);
      closeEventDetail();
      if (rawEvent) {
        const { calendar: _calendar, ...eventSnapshot } = rawEvent;
        showUndoToast({
          message: t("eventDeleted"),
          undoLabel: tCommon("undo"),
          errorMessage: tCommon("undoFailed"),
          onUndo: async () => {
            // The delete took the event off Google or the CalDAV server as
            // well, so it is made anew there like any new event (a toast says
            // when that fails), without the links to what was deleted.
            await createEvent.mutateAsync({
              ...eventSnapshot,
              google_event_id: null,
              caldav_href: null,
              caldav_etag: null,
            });
          },
        });
      }
    } catch {
      toast.error(t("toastDeleteFailed"));
    }
  };

  // Whether an event is on a day, multi-day events included; an event
  // ending at 00:00 is not on the next day (lib/calendar-event.ts).
  const eventOccursOnDay = eventCoversDay;

  // Get events for a specific day (including multi-day events)
  const getEventsForDay = (day: Date) => {
    return panelEvents.filter((event) => eventOccursOnDay(event, day));
  };

  // Navigation - depends on view
  const goToPrevious = () => selectDate(navigateCalendarDate(displayDate, view, -1));
  const goToNext = () => selectDate(navigateCalendarDate(displayDate, view, 1));

  const goToToday = () => {
    selectDate(familyTime.now());
  };

  // A sideways swipe turns the month or the week; it used to leave the page.
  useSwipeNavigation({ onSwipe: (direction) => (direction === "left" ? goToNext() : goToPrevious()) });

  // A tapped day: selected, and on a phone opened in a sheet at once,
  // where it used to be listed 750px further down.
  const pickDay = (date: Date) => {
    selectDate(date);
    // A phone has no room for the day beside the month, and the wall's list
    // below it is always the week from today: both show a tapped day in a sheet.
    if (isPhone || isWall) setDaySheetOpen(true);
  };

  const getPersonById = (id?: string) =>
    people?.find((p) => p.id === id);

  // Format subtitle based on view
  const getSubtitle = () => {
    if (view === "month") {
      return formatDay(currentDate, intlLocale, "monthYear");
    } else {
      const weekStart = startOfWeek(currentDate, { weekStartsOn });
      const weekEnd = endOfWeek(currentDate, { weekStartsOn });
      return `${formatDay(weekStart, intlLocale, "dayMonth")} - ${formatDay(weekEnd, intlLocale, "dayMonthYear")}`;
    }
  };

  // The day's public holiday and school breaks, as badges under its date.
  const dayMarkers = (day: Date) => {
    // As the grid shows them: the day's holiday, else an observance (Halloween).
    const year = day.getFullYear();
    const holidays = holidayRegion
      ? [...getHolidays(holidayRegion, year, locale), ...getObservances(holidayRegion, year, locale)]
      : [];
    const holiday = holidays.find((h) => isSameDay(h.date, day));
    // The school break the day falls in, with its days, next to the public
    // holiday: a dashed amber outline where the holiday's is solid, as the
    // grid gives it a band, not a dot.
    const breaks = schoolBreaksOn(schoolBreakEntries, toLocalDateKey(day));
    if (!holiday && breaks.length === 0) return undefined;
    return (
      <>
        {holiday && (
          <Badge variant="outline" className="text-xs border-amber-500/40 text-warning-strong">
            {holiday.emoji} {holidayLabel(holiday, tHolidays)}
          </Badge>
        )}
        {breaks.map(({ entry }) => (
          <Badge
            key={entry.id}
            variant="outline"
            data-school-break={entry.title}
            title={t("schoolHolidayLabel")}
            className="max-w-full whitespace-normal break-words text-left text-xs border-dashed border-amber-500/50 bg-amber-400/10 text-warning-strong"
          >
            <span className="sr-only">{t("schoolHolidayLabel")}: </span>
            {schoolBreakText(entry, intlLocale)}
          </Badge>
        ))}
      </>
    );
  };

  // The next few events after an empty day. A repeating task counts once,
  // at its next day: three slots of the same daily chore preview nothing.
  const upcomingAfter = (day: Date) => {
    const upcoming: { event: CalendarEvent; date: Date }[] = [];
    const seenTasks = new Set<string>();
    for (let i = 1; i <= 7 && upcoming.length < 3; i++) {
      const futureDate = addDays(day, i);
      for (const ev of getEventsForDay(futureDate)) {
        if (upcoming.length >= 3) break;
        if (isTaskEventId(ev.id)) {
          const todoId = ev.id.split(":")[1];
          if (seenTasks.has(todoId)) continue;
          seenTasks.add(todoId);
        }
        upcoming.push({ event: ev, date: futureDate });
      }
    }
    return upcoming;
  };

  // The day list's state: it said "no events" while they were still loading
  // and after they had failed to.
  const listState: "loading" | "error" | "ready" = eventsError ? "error" : loadingEvents ? "loading" : "ready";
  const familyNow = familyTime.now();

  // ICS and CalDAV calendars go back only so far here: said when the
  // month or week shown goes further back, and when a search finds nothing past.
  const shownFrom = view === "month" ? startOfMonth(currentDate) : startOfWeek(currentDate, { weekStartsOn });
  const historyNote = (from: Date | null) => {
    const short = shortHistoryCalendars(calendars, from, familyNow);
    if (short.length === 0) return null;
    return (
      <p className={`break-words ${TYPE.meta}`} data-history-note>
        {t("shortHistory", { calendars: short.map((c) => t("shortHistoryCalendar", { name: c.name, date: formatDay(c.from, intlLocale, "dayMonthYear") })).join(", ") })}
      </p>
    );
  };
  const shownHistoryNote = historyNote(shownFrom);

  const dayPanel = (hideHeading: boolean) => (
    <DayPanel
      day={displayDate}
      events={getEventsForDay(displayDate)}
      people={people ?? undefined}
      now={familyNow}
      onOpenEvent={openEventDetail}
      state={listState}
      onRetry={() => void refetchEvents()}
      isToday={isSameDay(displayDate, familyNow)}
      markers={dayMarkers(displayDate)}
      upcoming={listState === "ready" ? upcomingAfter(displayDate) : []}
      onSelectDate={selectDate}
      hideHeading={hideHeading}
      onAdd={writableCalendars.length && !hideHeading ? () => openAddDialog() : undefined}
      onAddSlot={writableCalendars.length ? (start, end) => openAddDialog(eventFormFromEvent({ start, end, allDay: false })) : undefined}
    />
  );

  const gridDrag: GridDrag | undefined = dragging.code
    ? { Column: dragging.code.Column, hours: dragging.hours, canMove: (event) => whyItStays(event, calendars) === null }
    : undefined;

  const grid = error ? (
    <Card className="p-4">
      <ErrorState
        icon={CalendarIcon}
        title={t("errorTitle")}
        message={t("errorMessage")}
        onRetry={handleRetry}
      />
    </Card>
  ) : isLoading && !dragging.busy ? (
    // Not with an event in hand: the week it is carried to fills in under it.
    <Card className="p-4">
      <CalendarSkeleton view={view} />
    </Card>
  ) : view === "month" ? (
    <MonthView
      currentDate={currentDate}
      now={familyNow}
      selectedDate={selectedDate}
      events={visibleEvents}
      onSelectDate={pickDay}
      onSelectEvent={openEventDetail}
      holidayMarkers={holidayMarkers}
      schoolBreaks={schoolBreakEntries}
      taskMarkers={taskMarkers}
      wall={isWall}
      drag={gridDrag}
    />
  ) : (
    <WeekView
      currentDate={currentDate}
      now={familyNow}
      selectedDate={selectedDate}
      events={visibleEvents}
      onSelectDate={pickDay}
      onSelectEvent={openEventDetail}
      holidayMarkers={holidayMarkers}
      schoolBreaks={schoolBreakEntries}
      taskMarkers={taskMarkers}
      drag={gridDrag}
    />
  );
  const gridBox = (
    <div ref={setGridRoot} data-event-drag>
      {grid}
    </div>
  );

  // The event sheet's calendar and whether it is read-only.
  const selectedReadOnly = selectedEvent ? eventIsReadOnly(selectedEvent) : false;
  // Until the calendars are in, whether it is read-only is unknown: a deep
  // link to a subscription's event would show Edit and Delete for a moment.
  const selectedActionsKnown = !loadingCalendars;

  return (
    <TooltipProvider>
      <main id="main-content" className="min-h-page relative overflow-hidden" data-calendar-page data-wall={isWall ? true : undefined}>
        {/* Background */}
        <div className="page-gradient" />

        <div className={`relative z-10 p-4 md:p-8 mx-auto safe-area-inset ${isWall ? "max-w-none" : "max-w-7xl"}`}>
          <PageHeader
            icon={CalendarIcon}
            title={t("title")}
            subtitle={
              // On a device whose own clock reads differently, say whose time this is.
              familyZone && familyTime.deviceDiffers()
                ? `${getSubtitle()} · ${t("familyZoneHint", { zone: zoneLabel(familyZone) })}`
                : getSubtitle()
            }
            backHref="/"
            className="mb-3"
            actions={
              <Button size="sm" className="hidden sm:inline-flex gap-2" onClick={() => openAddDialog()}>
                <Plus className="size-4" />
                {t("newEventButton")}
              </Button>
            }
          />
          {/* No calendars yet — guide the user to add one instead of
              leaving the grid empty with no explanation. */}
          {!loadingCalendars && !calendarsError && calendars && calendars.length === 0 && (
            <Card className="mb-4 border-primary/30">
              <CardContent className="flex items-center gap-3 p-4">
                <div className="flex-1">
                  <p className={TYPE.notice}>{t("noCalendarsBannerTitle")}</p>
                  <p className={`mt-0.5 ${TYPE.meta}`}>
                    {t("noCalendarsBannerDescription")}
                  </p>
                </div>
                <Button size="sm" asChild className="shrink-0">
                  <Link href="/settings/calendar">{t("noCalendarsBannerAction")}</Link>
                </Button>
              </CardContent>
            </Card>
          )}

          {/* One row: the view, ‹ Today ›, search. The people below it. */}
          <div className="mb-3 flex flex-wrap items-center gap-1 sm:gap-2" data-calendar-toolbar>
            <SegmentedControl value={view} onValueChange={(v) => setView(v as "month" | "week")} aria-label={t("viewSwitcherAria")} className="household-switch h-11">
              <SegmentedControlItem value="month" className="h-9 px-2 sm:px-3 text-sm">{t("viewMonth")}</SegmentedControlItem>
              <SegmentedControlItem value="week" className="h-9 px-2 sm:px-3 text-sm">{t("viewWeek")}</SegmentedControlItem>
            </SegmentedControl>
            <div className="flex items-center gap-1">
              <Button variant="outline" size="icon" className="size-11" onClick={goToPrevious} aria-label={t("previousAria")}>
                <ChevronLeft className="size-4" />
              </Button>
              <Button variant="outline" className="h-11 px-3 text-sm" onClick={goToToday}>
                {t("todayButton")}
              </Button>
              <Button variant="outline" size="icon" className="size-11" onClick={goToNext} aria-label={t("nextAria")}>
                <ChevronRight className="size-4" />
              </Button>
            </div>
            <Button
              variant={searchOpen ? "default" : "outline"}
              size="icon"
              className="ml-auto size-11 shrink-0"
              aria-label={searchOpen ? t("searchClose") : t("searchOpen")}
              aria-expanded={searchOpen}
              onClick={() => {
                if (searchOpen) setSearchQuery("");
                setSearchOpen(!searchOpen);
              }}
            >
              {searchOpen ? <X className="size-4" /> : <Search className="size-4" />}
            </Button>
          </div>

          {searchOpen && (
            <div className="mb-3">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground pointer-events-none" />
                <Input
                  type="search"
                  autoFocus
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setSearchLimit(SEARCH_PAGE);
                  }}
                  placeholder={t("searchPlaceholder")}
                  aria-label={t("searchPlaceholder")}
                  className="h-11 pl-9"
                />
              </div>
              {/* Search results — shown once the query is specific enough
                  to search across all dates (not just the current view). */}
              {searchActive && (
                <div
                  role="region"
                  aria-label={t("searchResultsAria")}
                  className="mt-2 rounded-xl border bg-card p-2 max-h-[22rem] overflow-y-auto"
                  data-search-results
                >
                  {search.searching ? (
                    <Loader2 className="m-3 size-5 animate-spin text-muted-foreground" aria-hidden="true" />
                  ) : search.hits.length === 0 ? (
                    <p className="text-sm text-muted-foreground p-3">{t("searchNoResults")}</p>
                  ) : (
                    <ul className="flex flex-col gap-1">
                      {search.hits.map(({ row, past }, i) => {
                        const person = getPersonById(row.person_id || row.calendar?.person_id || undefined);
                        const start = eventLocalRange(row, familyZone).start;
                        const heading =
                          i === 0 || search.hits[i - 1].past !== past ? (past ? t("searchPast") : t("upcomingHeading")) : null;
                        return (
                          <li key={row.id}>
                            {heading && (
                              <p className={`px-3 pb-1 pt-2 ${TYPE.label}`} data-search-heading>
                                {heading}
                              </p>
                            )}
                            <button
                              type="button"
                              data-search-hit={past ? "past" : "upcoming"}
                              onClick={() => {
                                const ev = toCalendarEvent(row);
                                selectDate(ev.start);
                                openEventDetail(ev);
                                setSearchQuery("");
                                setSearchOpen(false);
                              }}
                              className={`flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${past ? "opacity-70" : ""}`}
                            >
                              {/* With the year: a hit from 2024 read "10. Jan." */}
                              <span className={`w-28 shrink-0 tabular-nums ${TYPE.meta}`}>
                                {formatDay(start, intlLocale, "dayMonthYear")}
                                {!row.all_day && <span className="block">{formatTime(start)}</span>}
                              </span>
                              {person && (
                                <span className="size-2 rounded-full shrink-0" style={{ backgroundColor: person.color }} />
                              )}
                              <span className={`min-w-0 flex-1 break-words ${TYPE.rowTitle}`}>{row.title}</span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {!search.searching && search.total <= search.hits.length && !search.hits.some((hit) => hit.past) && (
                    <div className="px-3 py-2 empty:hidden">{historyNote(null)}</div>
                  )}
                  {search.total > search.hits.length && (
                    <Button
                      variant="ghost"
                      className="mt-1 h-11 w-full"
                      onClick={() => setSearchLimit((n) => n + SEARCH_PAGE)}
                      data-search-more
                    >
                      {t("searchMore", { count: search.total - search.hits.length })}
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="mb-4 flex flex-wrap items-center gap-2" role="group" aria-label={t("personFilterAria")}>
            {(people ?? []).map((person) => (
              <PersonChip
                key={person.id}
                name={person.name}
                color={person.color}
                selected={!selectedPersonIds || selectedPersonIds.has(person.id)}
                onClick={() => togglePerson(person.id)}
              />
            ))}
            <PersonChip
              name={t("birthdayFilter")}
              color="hsl(var(--primary))"
              icon={Cake}
              selected={showBirthdays}
              onClick={toggleBirthdays}
              className={people && people.length > 0 ? "sm:ml-2" : undefined}
            />
          </div>

          {shownHistoryNote && <div className="mb-3">{shownHistoryNote}</div>}
          <HolidaysNotLoaded region={showHolidayMarkers ? chosenRegion : null} className="mb-3" />

          {isWall ? (
            /* The kitchen's portrait screen: the month, and the week ahead under it in large type. */
            <div>
              {gridBox}
              {view === "month" && !error && (
                <WallAgenda
                  from={new Date(todayMs)}
                  events={panelEvents}
                  people={people ?? undefined}
                  now={familyNow}
                  onOpenEvent={openEventDetail}
                  state={listState}
                />
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_23rem] xl:grid-cols-[minmax(0,1fr)_27rem]">
              <div className="min-w-0">
                {gridBox}
              </div>

              {/* The selected day: beside the grid from lg, under it below. As
                  tall as the day is — the page scrolls, not a box in it. */}
              <div className="min-w-0">
                <Card className="p-4 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-var(--nav-spacing)-2rem)] lg:overflow-y-auto">
                  {dayPanel(false)}
                </Card>
              </div>
            </div>
          )}

          {/* The day sheet on a phone and on the wall: a tapped day's events at once. */}
          <Dialog open={daySheetOpen && (isPhone || isWall)} onOpenChange={setDaySheetOpen}>
            <DialogContent
              className={SHEET}
              data-day-sheet
              // The sheet, not its first event: a ring on it read as a selection.
              onOpenAutoFocus={(event) => {
                event.preventDefault();
                (event.currentTarget as HTMLElement | null)?.focus();
              }}
            >
              <DialogHeader>
                <DialogTitle className="text-left">{formatDay(displayDate, intlLocale, "longWeekdayDayMonthLong")}</DialogTitle>
              </DialogHeader>
              {dayPanel(true)}
              <Button
                className="h-11 w-full gap-2"
                onClick={() => openAddDialog()}
              >
                <Plus className="size-4" />
                {t("newEventButton")}
              </Button>
            </DialogContent>
          </Dialog>

          {/* Add sheet */}
          <Dialog open={addDialogOpen} onOpenChange={(open) => !open && setNewEvent(null)}>
            <DialogContent className={FORM_SHEET} data-add-sheet>
              <DialogHeader className={SHEET_HEADING}>
                <DialogTitle className="text-left">{t("addDialogTitle")}</DialogTitle>
              </DialogHeader>
              {newEvent && (
                <>
                <div className={FORM_FIELDS} data-form-fields>
                  {/* Title */}
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="title">{t("fieldTitle")}</Label>
                    <Input
                      id="title"
                      placeholder={t("fieldTitlePlaceholder")}
                      value={newEvent.title}
                      onChange={(e) => handleTitleChange(e.target.value)}
                      className="h-11"
                      autoFocus
                    />
                  </div>

                  <EventFormFields
                    idPrefix="add"
                    value={newEvent.times}
                    onChange={(times) => setNewEvent((prev) => (prev ? { ...prev, times } : prev))}
                    today={familyNow}
                  />

                  {/* Repeat */}
                  <RepeatFields
                    idPrefix="add"
                    value={newEvent.repeat}
                    onChange={(repeat) => setNewEvent((prev) => (prev ? { ...prev, repeat } : prev))}
                    startDate={newEvent.times.startDate}
                    disabled={!repeatableCalendar(newEvent.calendar_id)}
                  />

                  {/* Location */}
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="location">{t("fieldLocation")}</Label>
                    <LocationAutocomplete
                      id="location"
                      value={newEvent.location}
                      onChange={(value) => setNewEvent((prev) => (prev ? { ...prev, location: value } : prev))}
                      placeholder={t("fieldLocationPlaceholder")}
                    />
                  </div>

                  {/* Person */}
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="person">{t("fieldPerson")}</Label>
                    <Select
                      value={newEvent.person_id || "none"}
                      onValueChange={(value) =>
                        setNewEvent((prev) => (prev ? { ...prev, person_id: value === "none" ? null : value } : prev))
                      }
                    >
                      <SelectTrigger id="person" className="h-11">
                        <SelectValue placeholder={t("fieldPersonPlaceholder")} />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">
                          <span className="text-muted-foreground">{t("fieldPersonNone")}</span>
                        </SelectItem>
                        {(people || []).map((person) => (
                          <SelectItem key={person.id} value={person.id}>
                            <div className="flex items-center gap-2">
                              <div className="size-3 rounded-full" style={{ backgroundColor: person.color }} />
                              {person.name}
                            </div>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {/* Show hint when person was auto-selected by mapping rule */}
                    {newEvent.person_id && matchPersonForEvent(newEvent.title, mappingRules, people ?? []) === newEvent.person_id && (
                      <p className="text-xs text-success-strong">
                        ✓ {t("autoAssignedHint")}
                      </p>
                    )}
                  </div>

                  {/* Calendar: only those that take a new event. */}
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="calendar">{t("fieldCalendar")}</Label>
                    <CalendarSelect
                      id="calendar"
                      value={newEvent.calendar_id}
                      onChange={(value) => setNewEvent((prev) => (prev ? { ...prev, calendar_id: value } : prev))}
                      calendars={writableCalendars}
                      people={people ?? []}
                      defaultCalendarId={defaultCalendarId}
                    />
                    {writableCalendars.length === 0 && (
                      <p className="text-xs text-muted-foreground">
                        {t("noCalendarsHint")}
                      </p>
                    )}
                    {newEvent.calendar_id && newEvent.calendar_id !== defaultCalendarId && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-xs text-muted-foreground"
                        onClick={() => updateSetting.mutate({ key: "default_calendar_id", value: newEvent.calendar_id })}
                      >
                        {t("setAsDefault")}
                      </Button>
                    )}
                  </div>

                  {/* Notes */}
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="description">{t("fieldNotes")}</Label>
                    <Textarea
                      id="description"
                      rows={3}
                      maxLength={5000}
                      placeholder={t("fieldNotesPlaceholder")}
                      value={newEvent.description}
                      onChange={(e) => setNewEvent((prev) => (prev ? { ...prev, description: e.target.value } : prev))}
                    />
                  </div>
                </div>
                <div className={SHEET_ACTIONS}>
                  <Button variant="outline" onClick={() => setNewEvent(null)}>
                    {tCommon("cancel")}
                  </Button>
                  <Button
                    onClick={handleAddEvent}
                    disabled={!newEvent.title.trim() || !newEvent.calendar_id || createEvent.isPending || seriesBusy}
                  >
                    {createEvent.isPending || createSeries.isPending ? (
                      <>
                        <Loader2 className="size-4 mr-2 animate-spin" />
                        {t("creating")}
                      </>
                    ) : (
                      t("createButton")
                    )}
                  </Button>
                </div>
                </>
              )}
            </DialogContent>
          </Dialog>

          {/* Edit sheet */}
          <Dialog open={editMode} onOpenChange={(open) => !open && setEditForm(null)}>
            <DialogContent className={FORM_SHEET} data-edit-sheet>
              <DialogHeader className={SHEET_HEADING}>
                <DialogTitle className="text-left">{t("editDialogTitle")}</DialogTitle>
              </DialogHeader>
              {editForm && (
                <>
                <div className={FORM_FIELDS} data-form-fields>
                  {/* Title */}
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="edit-title">{t("fieldTitle")}</Label>
                    <Input
                      id="edit-title"
                      value={editForm.title}
                      className="h-11"
                      onChange={(e) => setEditForm((prev) => (prev ? { ...prev, title: e.target.value } : prev))}
                    />
                  </div>

                  <EventFormFields
                    idPrefix="edit"
                    value={editForm.times}
                    onChange={(times) => setEditForm((prev) => (prev ? { ...prev, times } : prev))}
                    today={familyNow}
                  />

                  {/* Repeat */}
                  {selectedEvent && (
                    <RepeatFields
                      idPrefix="edit"
                      value={editForm.repeat}
                      onChange={(repeat) => setEditForm((prev) => (prev ? { ...prev, repeat } : prev))}
                      startDate={editForm.times.startDate}
                      disabled={!repeatableCalendar(editForm.calendar_id)}
                      newSeries={!selectedEvent.series_id}
                    />
                  )}

                  {/* Location */}
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="edit-location">{t("fieldLocation")}</Label>
                    <LocationAutocomplete
                      id="edit-location"
                      value={editForm.location}
                      onChange={(value) => setEditForm((prev) => (prev ? { ...prev, location: value } : prev))}
                      placeholder={t("fieldLocationPlaceholder")}
                    />
                  </div>

                  {/* Person */}
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="edit-person">{t("fieldPerson")}</Label>
                    <Select
                      value={editForm.person_id || "none"}
                      onValueChange={(value) =>
                        setEditForm((prev) => (prev ? { ...prev, person_id: value === "none" ? null : value } : prev))
                      }
                    >
                      <SelectTrigger id="edit-person" className="h-11">
                        <SelectValue placeholder={t("fieldPersonPlaceholder")} />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">
                          <span className="text-muted-foreground">{t("fieldPersonNone")}</span>
                        </SelectItem>
                        {(people || []).map((person) => (
                          <SelectItem key={person.id} value={person.id}>
                            <div className="flex items-center gap-2">
                              <div className="size-3 rounded-full" style={{ backgroundColor: person.color }} />
                              {person.name}
                            </div>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Calendar: another one moves the event there. */}
                  {selectedEvent && writableCalendars.some((c) => c.id === selectedEvent.calendar_id) && (
                    <div className="flex flex-col gap-2">
                      <Label htmlFor="edit-calendar">{t("fieldCalendar")}</Label>
                      {selectedEvent.series_id ? (
                        <p className="text-sm text-muted-foreground">
                          {t("calendarFixedForSeries", { calendar: selectedEvent.calendar_name ?? "" })}
                        </p>
                      ) : (
                        <CalendarSelect
                          id="edit-calendar"
                          value={editForm.calendar_id}
                          onChange={(value) => setEditForm((prev) => (prev ? { ...prev, calendar_id: value } : prev))}
                          calendars={writableCalendars}
                          people={people ?? []}
                          defaultCalendarId={defaultCalendarId}
                        />
                      )}
                    </div>
                  )}

                  {/* Notes */}
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="edit-description">{t("fieldNotes")}</Label>
                    <Textarea
                      id="edit-description"
                      rows={3}
                      maxLength={5000}
                      placeholder={t("fieldNotesPlaceholder")}
                      value={editForm.description}
                      onChange={(e) => setEditForm((prev) => (prev ? { ...prev, description: e.target.value } : prev))}
                    />
                  </div>
                </div>
                <div className={SHEET_ACTIONS}>
                  <Button variant="outline" onClick={() => setEditForm(null)}>
                    {tCommon("cancel")}
                  </Button>
                  <Button disabled={!editForm.title.trim() || editBusy} onClick={() => void handleSaveEdit()}>
                    {editBusy ? (
                      <>
                        <Loader2 className="size-4 mr-2 animate-spin" />
                        {t("saving")}
                      </>
                    ) : (
                      tCommon("save")
                    )}
                  </Button>
                </div>
                </>
              )}
            </DialogContent>
          </Dialog>

          {/* Event sheet */}
          <Dialog
            open={!!selectedEvent && !editMode}
            onOpenChange={(open) => !open && closeEventDetail()}
          >
            <DialogContent
              className={SHEET}
              data-event-sheet
              // The sheet itself, not its first button: Edit would otherwise
              // wear a focus ring the moment the sheet opens.
              onOpenAutoFocus={(event) => {
                event.preventDefault();
                (event.currentTarget as HTMLElement | null)?.focus();
              }}
            >
              {selectedEvent && (
                <EventDetail
                  event={selectedEvent}
                  person={getPersonById(selectedEvent.person_id)}
                  calendarName={selectedEvent.calendar_name}
                  readOnly={selectedReadOnly}
                  repeatSummary={repeatSummary(selectedEvent.recurrence_rule)}
                  actions={
                    // A subscription's events are not ours to change: its next
                    // sync would overwrite an edit and bring back a delete.
                    selectedReadOnly || !selectedActionsKnown ? undefined : (
                      <>
                        <Button
                          variant="outline"
                          className="h-11 flex-1"
                          onClick={() => {
                            setEditForm({
                              title: selectedEvent.title,
                              location: selectedEvent.location || "",
                              description: selectedEvent.description ?? "",
                              calendar_id: selectedEvent.calendar_id ?? "",
                              person_id: selectedEvent.person_id || null,
                              repeat: repeatValueFromRule(selectedEvent.recurrence_rule),
                              // "HH:mm" on the 24-hour clock whatever the family's
                              // clock shows: a time input takes nothing else, and a
                              // 12-hour household's "8:30 AM" left both times empty.
                              times: eventFormFromEvent(selectedEvent),
                            });
                          }}
                        >
                          <Pencil className="size-4 mr-2" />
                          {tCommon("edit")}
                        </Button>
                        {selectedEvent.series_id ? (
                          <Button
                            variant="destructive"
                            className="h-11 flex-1"
                            disabled={deleteEvent.isPending || deleteSeries.isPending}
                            onClick={() => {
                              const event = selectedEvent;
                              const seriesId = event.series_id!;
                              setScopeAsk({
                                kind: "delete",
                                run: async (scope) => {
                                  if (scope === "this") return deleteOneEvent(event);
                                  await deleteSeries.mutateAsync({ series_id: seriesId, from: scope === "following" ? event.id : undefined });
                                  closeEventDetail();
                                  toast.success(t("seriesDeleted"));
                                },
                              });
                            }}
                          >
                            <Trash2 className="size-4 mr-2" />
                            {tCommon("delete")}
                          </Button>
                        ) : (
                          <ConfirmDestructive
                            title={t("deleteDialogTitle")}
                            description={t("deleteConfirm")}
                            onConfirm={() => void deleteOneEvent(selectedEvent)}
                          >
                            <Button variant="destructive" className="h-11 flex-1" disabled={deleteEvent.isPending}>
                              <BusyIcon busy={deleteEvent.isPending} icon={Trash2} className="size-4 mr-2" />
                              {tCommon("delete")}
                            </Button>
                          </ConfirmDestructive>
                        )}
                      </>
                    )
                  }
                />
              )}
            </DialogContent>
          </Dialog>

          {/* Mobile add FAB — desktop uses the header button */}
          <FAB
            icon={Plus}
            onClick={() => openAddDialog()}
            ariaLabel={t("newEventButton")}
            className="sm:hidden"
          />

          {dragging.code && (
            <dragging.code.Layer
              root={gridRoot}
              events={events}
              rows={eventsData}
              shown={visibleEvents}
              calendars={calendars}
              people={people ?? undefined}
              familyTime={familyTime}
              place={{ currentDate, selectedDate }}
              onPlace={(place) => {
                setCurrentDate(place.currentDate);
                setSelectedDate(place.selectedDate);
              }}
              onTurn={(direction) => (direction > 0 ? goToNext() : goToPrevious())}
              onOpen={openEventDetail}
              askScope={setScopeAsk}
              setHours={dragging.setHours}
              setHeld={dragging.setHeld}
              pending={dragging.pending}
              showAt={dragging.showAt}
              showSaved={dragging.showSaved}
            />
          )}

          {/* Which occurrences of a repeating event a change or a delete is for */}
          <AlertDialog open={scopeAsk !== null} onOpenChange={(open) => !open && closeScopeAsk()}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {scopeAsk?.kind === "delete"
                    ? t("deleteSeriesTitle")
                    : scopeAsk?.kind === "repeat"
                      ? t("repeatChangeTitle")
                      : scopeAsk?.kind === "stop"
                        ? t("repeatStopTitle")
                        : t("editSeriesTitle")}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {scopeAsk?.kind === "delete"
                    ? t("deleteSeriesBody")
                    : scopeAsk?.kind === "repeat"
                      ? t("repeatChangeBody")
                      : scopeAsk?.kind === "stop"
                        ? t("repeatStopBody")
                        : t("editSeriesBody")}
                </AlertDialogDescription>
              </AlertDialogHeader>
              {scopeAsk?.kind === "repeat" || scopeAsk?.kind === "stop" ? (
                <div className="flex flex-col gap-2">
                  <Button
                    variant={scopeAsk.kind === "stop" ? "destructive" : "default"}
                    onClick={() => void runScope("all")}
                  >
                    {scopeAsk.kind === "stop" ? t("repeatStopConfirm") : t("repeatChangeConfirm")}
                  </Button>
                  <AlertDialogCancel>{tCommon("cancel")}</AlertDialogCancel>
                </div>
              ) : (
              <div className="flex flex-col gap-2">
                <Button className="h-12" variant={scopeAsk?.kind === "delete" ? "destructive" : "default"} onClick={() => void runScope("this")}>
                  {t("scopeThis")}
                </Button>
                {scopeAsk?.kind === "delete" && (
                  <Button className="h-12" variant="destructive" onClick={() => void runScope("following")}>
                    {t("scopeFollowing")}
                  </Button>
                )}
                <Button className="h-12" variant={scopeAsk?.kind === "delete" ? "destructive" : "outline"} onClick={() => void runScope("all")}>
                  {t("scopeAll")}
                </Button>
                <AlertDialogCancel className="min-h-12">{tCommon("cancel")}</AlertDialogCancel>
              </div>
              )}
            </AlertDialogContent>
          </AlertDialog>

        </div>
      </main>
    </TooltipProvider>
  );
}
