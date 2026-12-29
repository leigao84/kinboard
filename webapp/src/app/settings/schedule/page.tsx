"use client";

import { useState, useMemo, useEffect } from "react";
import Link from "next/link";
import { ConfirmDestructive } from "@/components/confirm-destructive";
import { toast } from "sonner";
import { motion } from "framer-motion";
import { useTranslations } from "next-intl";
import { format } from "date-fns";
import { useDateFnsLocale } from "@/hooks/use-intl-locale";
import {
  GraduationCap,
  Plus,
  X,
  BookOpen,
  Backpack,
  Pencil,
  Trash2,
  Loader2,
  AlertCircle,
  RefreshCw,
  Settings,
  CalendarDays,
  type LucideIcon,
} from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { PersonAvatar } from "@/components/person-avatar";
import { useQueryClient } from "@tanstack/react-query";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/page-header";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  usePeople,
  useUpdatePerson,
  useSubjects,
  useCreateSubject,
  useUpdateSubject,
  useDeleteSubject,
  useSchedules,
  useSetting,
  useUpdateSetting,
} from "@/hooks";
import { useUpsertSchedule } from "@/hooks/use-upsert-schedule";
import type { Subject, Json } from "@/types/database";
import { DEFAULT_PACK_ITEMS, type PackItemConfig } from "@/lib/schedule-pack-items";
import { DEFAULT_PERIODS, PERIODS_SETTING_KEY, childPeriods, type PeriodConfig, type PeriodRow } from "@/lib/timetable";
import { SUBJECT_ICONS, subjectIconByName } from "@/lib/subject-style";
import { SchoolWeeks, useSchoolMonday } from "@/components/settings/school-weeks";
import { schoolWeekOf, storedSlots, type SchoolWeek } from "@/lib/timetable-day";
import { useTimeFormat } from "@/hooks/use-time-format";
import { pressable } from "@/lib/pressable";
import { personText } from "@/lib/person-color";

// Pack items configuration type

// Time slot structure
interface TimeSlot {
  period: number;
  start: string;
  end: string;
  subject: string;
  room?: string;
}

type ColorKey =
  | "color_blue"
  | "color_red"
  | "color_orange"
  | "color_green"
  | "color_purple"
  | "color_pink"
  | "color_cyan"
  | "color_lime"
  | "color_teal"
  | "color_yellow"
  | "color_indigo"
  | "color_rose";

const SUBJECT_COLORS: { labelKey: ColorKey; value: string }[] = [
  { labelKey: "color_blue", value: "#3b82f6" },
  { labelKey: "color_red", value: "#ef4444" },
  { labelKey: "color_orange", value: "#f97316" },
  { labelKey: "color_green", value: "#22c55e" },
  { labelKey: "color_purple", value: "#a855f7" },
  { labelKey: "color_pink", value: "#ec4899" },
  { labelKey: "color_cyan", value: "#06b6d4" },
  { labelKey: "color_lime", value: "#84cc16" },
  { labelKey: "color_teal", value: "#14b8a6" },
  { labelKey: "color_yellow", value: "#f59e0b" },
  { labelKey: "color_indigo", value: "#6366f1" },
  { labelKey: "color_rose", value: "#f43f5e" },
];

// Helper to add minutes to a time string
function addMinutes(time: string, minutes: number): string {
  const [hours, mins] = time.split(":").map(Number);
  const totalMinutes = hours * 60 + mins + minutes;
  const newHours = Math.floor(totalMinutes / 60) % 24;
  const newMins = totalMinutes % 60;
  return `${newHours.toString().padStart(2, "0")}:${newMins.toString().padStart(2, "0")}`;
}


export default function ScheduleSettingsPage() {
  const t = useTranslations("settings.schedule");
  const tCommon = useTranslations("common");
  const tSchedule = useTranslations("schedule");
  const tCalendar = useTranslations("calendar");
  const dateLocale = useDateFnsLocale();

  // Localized day names — Monday through Friday (1..5 in date-fns where Mon = day index)
  const dayName = (dayIndex: number): string => {
    // dayIndex is 0..4 for Mon..Fri. Use a known Monday (2024-01-01 is Monday) and add dayIndex days.
    const monday = new Date(2024, 0, 1);
    const day = new Date(monday.getTime() + dayIndex * 86400000);
    return format(day, "EEEE", { locale: dateLocale });
  };

  // Fetch people (only children) and subjects from the database
  const { data: allPeople = [], isLoading: peopleLoading, error: peopleError, refetch: refetchPeople } = usePeople();
  const { data: subjects = [], isLoading: subjectsLoading, error: subjectsError, refetch: refetchSubjects } = useSubjects();
  const createSubject = useCreateSubject();
  const updateSubject = useUpdateSubject();
  const deleteSubject = useDeleteSubject();

  // The family's bell times: the list every child without their own follows.
  const { data: savedPeriods, isLoading: periodsLoading } = useSetting<PeriodConfig[]>(
    PERIODS_SETTING_KEY,
    DEFAULT_PERIODS
  );
  const updateSetting = useUpdateSetting<PeriodConfig[]>();
  /*
    Period times are stored as "HH:MM" wall-clock strings and were printed
    straight into the page, so they stayed 24-hour however the switch under
    Settings → Design was set (issue #244). `formatWallClock` is the same
    renderer the weather widget's sunrise and sunset use — a stored clock time,
    re-rendered for the household's preference, never re-interpreted as an
    instant in some zone.

    The `<input type="time">` fields in the period editor are deliberately NOT
    routed through it: a native time input takes and returns "HH:MM" and asks
    the browser to display it in the user's own convention, which is why the
    editor was already correct in the report.
  */
  const { formatWallClock } = useTimeFormat();
  /*
    Displayed in clock order, whatever order they were added in.

    Periods are stored as a plain array and a household can add a 07:45 slot
    after a 17:00 one; shown in insertion order that reads as a mistake in the
    data rather than in the list (issue #245). Sorted on read as well as on
    save, so schedules created before this keep their numbering and still read
    correctly.

    Sorting by `start` and not by `num`: `num` is an identity that survives
    deletions and therefore has gaps and no chronological meaning.
  */
  // Filter to only children
  const children = useMemo(
    () => allPeople.filter((p) => p.is_child),
    [allPeople]
  );

  const [pickedPerson, setSelectedPerson] = useState<string>("");
  // The A or B week picked for the grid; none: the one that is on now.
  const [pickedWeek, setPickedWeek] = useState<SchoolWeek | null>(null);
  // A lesson to open on arrival ("Jede Woche" on the timetable page): `<weekday>.<period>`.
  const [wantedLesson, setWantedLesson] = useState<{ child: string; day: number; period: number } | null>(null);
  // Arriving from the timetable's "Bearbeiten" with ?child=: that child.
  // Read after mounting, so the server render and the first paint agree.
  useEffect(() => {
    const address = new URLSearchParams(window.location.search);
    const wanted = address.get("child");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one read of the address on arrival
    if (wanted) setSelectedPerson(wanted);
    const week = address.get("week");
    if (week === "A" || week === "B") setPickedWeek(week);
    const lesson = /^([1-5])\.(\d{1,4})$/.exec(address.get("edit") ?? "");
    if (wanted && lesson) setWantedLesson({ child: wanted, day: Number(lesson[1]), period: Number(lesson[2]) });
  }, []);
  // The child picked here, else the first once the children are loaded.
  const selectedChild = children.find((c) => c.id === pickedPerson) ?? children[0];
  const selectedPerson = selectedChild?.id ?? "";
  // Which of the child's two weeks the grid shows; null: they have one timetable.
  const currentWeek = schoolWeekOf(selectedChild, useSchoolMonday());
  const editingWeek = currentWeek && (pickedWeek ?? currentWeek);

  /*
    The bell times this child follows: their own, else the family's (#126).
    Displayed in clock order, whatever order they were added in (issue #245);
    sorted by `start` and not by `num`, which is an identity that survives
    deletions and so has gaps and no chronological meaning.
  */
  const { periods, own: ownPeriods } = useMemo(
    () => childPeriods(selectedChild, savedPeriods),
    [selectedChild, savedPeriods],
  );
  const updatePerson = useUpdatePerson();
  const queryClient = useQueryClient();

  // Fetch schedules for selected person
  const { data: schedules = [], isLoading: schedulesLoading } = useSchedules(selectedPerson || undefined);
  const upsertSchedule = useUpsertSchedule();

  // Subject dialog state
  const [subjectDialogOpen, setSubjectDialogOpen] = useState(false);
  const [editingSubject, setEditingSubject] = useState<Subject | null>(null);
  const [newSubject, setNewSubject] = useState({
    name: "",
    color: "#3b82f6",
    icon: "BookOpen",
  });

  // Slot edit dialog state
  const [slotDialogOpen, setSlotDialogOpen] = useState(false);
  const [editingSlot, setEditingSlot] = useState<{
    day: number;
    period: number;
    slot?: TimeSlot;
  } | null>(null);
  const [slotForm, setSlotForm] = useState({ subject: "", room: "", start: "", end: "" });

  // Periods configuration dialog state
  const [periodsDialogOpen, setPeriodsDialogOpen] = useState(false);
  const [editingPeriods, setEditingPeriods] = useState<PeriodConfig[]>([]);
  // Whose list the dialog edits: the child's own, or the family's.
  const [editingOwn, setEditingOwn] = useState(false);
  // The two lists as they stand while the dialog is open, so switching
  // between them shows each one's times and keeps what was typed.
  const [draftLists, setDraftLists] = useState<{ own: PeriodConfig[]; family: PeriodConfig[] }>({ own: [], family: [] });

  // Pack items setting
  const { data: savedPackItems } = useSetting<PackItemConfig[]>("schedule_pack_items", DEFAULT_PACK_ITEMS);
  const updatePackItemsSetting = useUpdateSetting<PackItemConfig[]>();
  const currentPackItems = savedPackItems || DEFAULT_PACK_ITEMS;

  // Pack items dialog state
  const [packDialogOpen, setPackDialogOpen] = useState(false);

  const [editingPackItem, setEditingPackItem] = useState<PackItemConfig | null>(null);
  const [packForm, setPackForm] = useState({ subject: "", items: "" });

  // Convert schedules array to a map: dayOfWeek -> TimeSlot[]
  const schedulesMap = useMemo(() => {
    const map: Record<number, TimeSlot[]> = {};
    schedules.forEach((schedule) => {
      const slots = storedSlots(schedule, editingWeek) as TimeSlot[];
      if (Array.isArray(slots)) {
        map[schedule.day_of_week] = slots;
      }
    });
    return map;
  }, [schedules, editingWeek]);

  /*
    The grid's rows: the bell times, and any period a lesson still uses that
    has none in this list (a child back on the family's list after their own
    had a 9. Stunde, or a deleted period). Without its row such a lesson shows
    on the timetable page and cannot be seen or removed here.
  */
  const gridRows = useMemo<PeriodRow[]>(() => {
    const rows: PeriodRow[] = periods.map((p) => ({ num: p.num, start: p.start, end: p.end }));
    for (const slots of Object.values(schedulesMap)) {
      for (const slot of slots) {
        if (rows.some((r) => r.num === slot.period)) continue;
        rows.push({ num: slot.period, start: slot.start, end: slot.end, orphan: true });
      }
    }
    return rows.sort((a, b) => a.start.localeCompare(b.start) || a.num - b.num);
  }, [periods, schedulesMap]);

  // Helper functions
  const getSlotForPeriod = (dayIndex: number, periodNum: number): TimeSlot | undefined => {
    return schedulesMap[dayIndex]?.find((s) => s.period === periodNum);
  };

  const getSubject = (name: string): Subject | undefined => {
    return subjects.find((s) => s.name === name);
  };

  const getSubjectIcon = (iconName: string | null): LucideIcon => subjectIconByName(iconName);

  // Subject handlers
  const openAddSubjectDialog = () => {
    setEditingSubject(null);
    setNewSubject({ name: "", color: "#3b82f6", icon: "BookOpen" });
    setSubjectDialogOpen(true);
  };

  const openEditSubjectDialog = (subject: Subject) => {
    setEditingSubject(subject);
    setNewSubject({
      name: subject.name,
      color: subject.color,
      icon: subject.icon || "BookOpen",
    });
    setSubjectDialogOpen(true);
  };

  const handleSaveSubject = async () => {
    const name = newSubject.name.trim();
    if (!name) return;
    // Two subjects of one name would share their lessons and pack list; a
    // rename onto a taken name is no rename (migration 126 leaves it alone).
    if (subjects.some((s) => s.id !== editingSubject?.id && s.name.toLowerCase() === name.toLowerCase())) {
      toast.error(t("toastSubjectNameTaken", { name }));
      return;
    }

    try {
      if (editingSubject) {
        await updateSubject.mutateAsync({
          id: editingSubject.id,
          name: newSubject.name.trim(),
          color: newSubject.color,
          icon: newSubject.icon,
        });
      } else {
        await createSubject.mutateAsync({
          name: newSubject.name.trim(),
          color: newSubject.color,
          icon: newSubject.icon,
        });
      }
      setSubjectDialogOpen(false);
    } catch {
      toast.error(t("toastSubjectSaveFailed"));
    }
  };

  const handleDeleteSubject = async (id: string) => {
    try {
      await deleteSubject.mutateAsync(id);
    } catch {
      toast.error(t("toastSubjectDeleteFailed"));
    }
  };

  // Pack items handlers
  const openAddPackDialog = () => {
    setEditingPackItem(null);
    setPackForm({ subject: "", items: "" });
    setPackDialogOpen(true);
  };

  const openEditPackDialog = (item: PackItemConfig) => {
    setEditingPackItem(item);
    setPackForm({ subject: item.subject, items: item.items.join(", ") });
    setPackDialogOpen(true);
  };

  const handleSavePackItem = async () => {
    if (!packForm.subject.trim() || !packForm.items.trim()) return;
    const newItem: PackItemConfig = {
      subject: packForm.subject.trim(),
      items: packForm.items.split(",").map((s) => s.trim()).filter(Boolean),
    };
    let updated: PackItemConfig[];
    if (editingPackItem) {
      updated = currentPackItems.map((pi) =>
        pi.subject === editingPackItem.subject ? newItem : pi
      );
    } else {
      updated = [...currentPackItems, newItem];
    }
    try {
      await updatePackItemsSetting.mutateAsync({ key: "schedule_pack_items", value: updated });
      setPackDialogOpen(false);
    } catch {
      toast.error(t("toastPackSaveFailed"));
    }
  };

  const handleDeletePackItem = async (subject: string) => {
    const updated = currentPackItems.filter((pi) => pi.subject !== subject);
    try {
      await updatePackItemsSetting.mutateAsync({ key: "schedule_pack_items", value: updated });
    } catch {
      toast.error(t("toastPackDeleteFailed"));
    }
  };

  // Periods dialog handlers
  // The family's list as it is saved (or the default), whoever is selected.
  const familyPeriods = useMemo(() => childPeriods(null, savedPeriods).periods, [savedPeriods]);

  const openPeriodsDialog = () => {
    const own = ownPeriods ? [...periods] : [...familyPeriods];
    setDraftLists({ own, family: [...familyPeriods] });
    setEditingOwn(ownPeriods);
    setEditingPeriods(ownPeriods ? own : [...familyPeriods]);
    setPeriodsDialogOpen(true);
  };

  /* Own times or the family's: each list keeps what was typed into it. */
  const handlePeriodsSource = (own: boolean) => {
    if (own === editingOwn) return;
    const drafts = editingOwn ? { ...draftLists, own: editingPeriods } : { ...draftLists, family: editingPeriods };
    setDraftLists(drafts);
    setEditingOwn(own);
    setEditingPeriods(own ? drafts.own : drafts.family);
  };

  /*
    `num` is an identity, not a position.

    Every assigned lesson is a TimeSlot carrying `period: <num>`, so a number
    that moves takes somebody's Tuesday with it. A new period therefore takes
    one past the highest ever used — never the array length, and never a number
    freed by a deletion, because a reused number silently adopts the slots that
    belonged to the period it replaced (issue #246: a subject reappeared in a
    block nobody had assigned it to).

    The last period by clock time seeds the new one's times, which is not
    necessarily the last in the array now that the list is stored unsorted.
  */
  const handleAddPeriod = () => {
    const latest = [...editingPeriods].sort((a, b) => a.start.localeCompare(b.start)).pop();
    const newNum = editingPeriods.reduce((max, p) => Math.max(max, p.num), 0) + 1;
    const newStart = latest ? addMinutes(latest.end, 5) : "08:00";
    const newEnd = addMinutes(newStart, 45);
    setEditingPeriods([...editingPeriods, { num: newNum, start: newStart, end: newEnd }]);
  };

  const handleUpdatePeriod = (index: number, field: "start" | "end", value: string) => {
    const updated = [...editingPeriods];
    updated[index] = { ...updated[index], [field]: value };
    setEditingPeriods(updated);
  };

  /*
    Removing a period must not renumber the ones that remain.

    It used to: `updated.map((p, i) => ({ ...p, num: i + 1 }))`. Deleting the
    17:00 block therefore renamed period 6 to 5, and every lesson stored as
    `period: 5` — the bus, in the report — was suddenly drawn against a
    different time (issue #246). Nothing warned, because the slots were still
    perfectly valid rows pointing at a number that had changed meaning.

    Now the survivors keep their numbers and the gap simply stays a gap.
  */
  const handleRemovePeriod = (index: number) => {
    setEditingPeriods(editingPeriods.filter((_, i) => i !== index));
  };

  /*
    Saving moves the lessons. Each lesson keeps its own copy of its times,
    which every screen reads; the database rewrites those copies in the same
    transaction as the bell times (migrations/126_schedule_bell_times.sql):
    a child's own list moves that child's lessons, the family's list moves
    every child who follows it. The schedules are read again afterwards.
  */
  const handleSavePeriods = async () => {
    if (!selectedChild) return;
    /*
      Sorted here rather than while editing: re-sorting live would move a row
      out from under the cursor as soon as somebody typed an hour that
      reordered it. The list settles when they press save.
    */
    const sorted = [...editingPeriods].sort((a, b) => a.start.localeCompare(b.start));
    // A row with a cleared time would be a bell time no screen can use.
    if (sorted.some((p) => !/^\d{2}:\d{2}$/.test(p.start) || !/^\d{2}:\d{2}$/.test(p.end)) || sorted.length === 0) {
      toast.error(t("toastPeriodsIncomplete"));
      return;
    }
    try {
      if (editingOwn) {
        await updatePerson.mutateAsync({ id: selectedChild.id, schedule_periods: sorted as unknown as Json });
      } else {
        // The family's list first: a child who had their own moves onto it
        // once it is saved.
        if (JSON.stringify(sorted) !== JSON.stringify(familyPeriods)) {
          await updateSetting.mutateAsync({ key: PERIODS_SETTING_KEY, value: sorted });
        }
        if (ownPeriods) {
          await updatePerson.mutateAsync({ id: selectedChild.id, schedule_periods: null });
        }
      }
      // Read the moved lessons before the dialog closes, so the grid and
      // the next slot edit start from them.
      await queryClient.invalidateQueries({ queryKey: ["schedules"] });
      setPeriodsDialogOpen(false);
    } catch {
      toast.error(t("toastPeriodSaveFailed"));
    }
  };

  // Slot handlers
  const openSlotDialog = (day: number, period: number, slot?: TimeSlot) => {
    const periodInfo = gridRows.find((p) => p.num === period) ?? { start: "08:00", end: "08:45" };
    setEditingSlot({ day, period, slot });
    setSlotForm({
      subject: slot?.subject || "",
      room: slot?.room || "",
      start: slot?.start || periodInfo.start,
      end: slot?.end || periodInfo.end || periodInfo.start,
    });
    setSlotDialogOpen(true);
  };

  const handleSaveSlot = async () => {
    if (!editingSlot || !slotForm.subject || !selectedPerson) {
      setSlotDialogOpen(false);
      return;
    }

    const { day, period } = editingSlot;
    const newSlot: TimeSlot = {
      period,
      start: slotForm.start,
      end: slotForm.end,
      subject: slotForm.subject,
      room: slotForm.room.trim() || undefined,
    };
    // The other lessons of the day as stored, not as last read (useUpsertSchedule).
    const change = (current: unknown[]) =>
      [...(current as TimeSlot[]).filter((s) => s.period !== period), newSlot].sort((a, b) => a.period - b.period);

    try {
      await upsertSchedule.mutateAsync({ person_id: selectedPerson, day_of_week: day, week: editingWeek, change });
      setSlotDialogOpen(false);
    } catch {
      toast.error(t("toastSlotSaveFailed"));
    }
  };

  const handleDeleteSlot = async (dayIndex: number, periodNum: number) => {
    if (!selectedPerson) return;

    try {
      await upsertSchedule.mutateAsync({
        person_id: selectedPerson,
        day_of_week: dayIndex,
        week: editingWeek,
        change: (current) => (current as TimeSlot[]).filter((s) => s.period !== periodNum),
      });
    } catch {
      toast.error(t("toastSlotDeleteFailed"));
    }
  };

  const isLoading = peopleLoading || subjectsLoading || periodsLoading;
  // Opened once its timetable is here; a lesson that is gone opens nothing.
  if (wantedLesson && !isLoading && !schedulesLoading && selectedPerson) {
    setWantedLesson(null);
    const slot = wantedLesson.child === selectedPerson ? getSlotForPeriod(wantedLesson.day, wantedLesson.period) : undefined;
    if (slot) openSlotDialog(wantedLesson.day, wantedLesson.period, slot);
  }
  const error = peopleError || subjectsError;

  const handleRetry = () => {
    if (peopleError) refetchPeople();
    if (subjectsError) refetchSubjects();
  };

  const isSaving =
    createSubject.isPending ||
    updateSubject.isPending ||
    deleteSubject.isPending ||
    upsertSchedule.isPending ||
    updateSetting.isPending ||
    updatePerson.isPending ||
    updatePackItemsSetting.isPending;

  // Loading state
  if (isLoading) {
    return (
      <main id="main-content" className="min-h-page p-4 md:p-8 md:pt-20 relative safe-area-inset">
        <div className="relative z-10 max-w-6xl mx-auto">
          <PageHeader
            icon={GraduationCap}
            title={t("title")}
            subtitle={<Skeleton className="h-4 w-32" />}
            className="mb-8"
          />
          <Card className="p-4 mb-6">
            <Skeleton className="h-10 w-full" />
          </Card>
          <Card className="p-4">
            <Skeleton className="h-96 w-full" />
          </Card>
        </div>
      </main>
    );
  }

  // Error state
  if (error) {
    return (
      <main id="main-content" className="min-h-page p-4 md:p-8 md:pt-20 relative safe-area-inset">
        <div className="relative z-10 max-w-6xl mx-auto">
          <PageHeader
            icon={GraduationCap}
            title={t("title")}
            subtitle={t("subtitle")}
            className="mb-8"
          />
          <Card className="p-8 text-center">
            <AlertCircle className="size-12 mx-auto mb-3 text-destructive opacity-50" />
            <p className="text-destructive font-medium">{t("loadErrorTitle")}</p>
            <p className="text-sm text-muted-foreground mt-1">
              {t("loadErrorDescription")}
            </p>
            <Button
              variant="outline"
              onClick={handleRetry}
              className="mt-4"
            >
              <RefreshCw className="size-4 mr-2" />
              {t("retryButton")}
            </Button>
          </Card>
        </div>
      </main>
    );
  }

  // No children state
  if (children.length === 0) {
    return (
      <main id="main-content" className="min-h-page p-4 md:p-8 md:pt-20 relative safe-area-inset">
        <div className="relative z-10 max-w-6xl mx-auto">
          <PageHeader
            icon={GraduationCap}
            title={t("title")}
            subtitle={t("subtitle")}
            className="mb-8"
          />

          <Card className="p-8 text-center">
            <GraduationCap className="size-16 mx-auto mb-4 text-muted-foreground opacity-50" />
            <h2 className="text-lg font-semibold mb-2">{t("noChildrenTitle")}</h2>
            <p className="text-muted-foreground mb-4">
              {t("noChildrenDescription")}
            </p>
            <Button asChild>
              <a href="/settings/people">{t("noChildrenButton")}</a>
            </Button>
          </Card>
        </div>
      </main>
    );
  }

  return (
    <main id="main-content" className="min-h-page p-4 md:p-8 md:pt-20 relative safe-area-inset">
      <div className="relative z-10 max-w-6xl mx-auto">
        <PageHeader
          icon={GraduationCap}
          title={t("title")}
          subtitle={t("subtitle")}
          className="mb-8"
          actions={
            <>
              {/* The same child pills as the timetable page. */}
              {children.length > 1 && (
                <ToggleGroup
                  type="single"
                  variant="pill"
                  value={selectedPerson}
                  onValueChange={(value) => {
                    if (value) setSelectedPerson(value);
                  }}
                  className="flex-wrap justify-end gap-1.5"
                  aria-label={tSchedule("childSelectorAria")}
                >
                  {children.map((child) => (
                    <ToggleGroupItem key={child.id} value={child.id} aria-label={child.name} className="min-h-11 max-w-full gap-2 rounded-full px-3">
                      <PersonAvatar name={child.name} color={child.color} avatarUrl={child.avatar_url} size={24} />
                      <span className="hidden truncate sm:inline">{child.name}</span>
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              )}
              <Button variant="outline" className="h-11 gap-2" asChild>
                <Link href={selectedPerson ? `/schedule?child=${selectedPerson}` : "/schedule"}>
                  <CalendarDays className="size-4" aria-hidden="true" />
                  <span className="hidden sm:inline">{t("backToSchedule")}</span>
                  <span className="sr-only sm:hidden">{t("backToSchedule")}</span>
                </Link>
              </Button>
            </>
          }
        />

        {/* Timetable Grid */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.05 }}
          className="mb-6"
        >
          <Card id="timetable" data-setting="timetable" className="min-w-0 p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="font-semibold [overflow-wrap:anywhere]">{t("gridHeading", { name: selectedChild?.name ?? "" })}</h2>
                <p className="text-xs text-muted-foreground" data-bell-times={ownPeriods ? "own" : "family"}>
                  {ownPeriods ? t("periodsSummaryOwn") : t("periodsSummaryFamily")}
                </p>
              </div>
              <Button variant="outline" className="h-11 gap-2" onClick={openPeriodsDialog}>
                <Settings className="size-4" aria-hidden="true" />
                {t("editPeriodsTooltip")}
              </Button>
            </div>
            {selectedChild && <SchoolWeeks key={selectedChild.id} child={selectedChild} editing={editingWeek} onEdit={setPickedWeek} />}
            {schedulesLoading ? (
              <div className="flex items-center justify-center py-12">
                <Loader2 className="size-8 animate-spin text-muted-foreground" />
              </div>
            ) : (
              <div
                role="region"
                aria-label={t("gridHeading", { name: selectedChild?.name ?? "" })}
                tabIndex={0}
                className="isolate overflow-x-auto rounded-xl focus-visible:ring-2 focus-visible:ring-primary"
              >
                <table className="w-full table-fixed min-w-[780px] border-collapse">
                  <thead>
                    <tr>
                      <th scope="col" className="sticky left-0 z-10 w-20 bg-card p-2 text-left text-sm font-medium text-muted-foreground">
                        {t("timeColumn")}
                      </th>
                      {Array.from({ length: 5 }, (_, idx) => (
                        <th
                          key={idx}
                          className="p-2 text-center text-sm font-medium min-w-[140px]"
                        >
                          {dayName(idx)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {gridRows.map((period) => (
                      <tr key={period.num} className="border-t border-border/30" data-period-row={period.num}>
                        <td className="sticky left-0 z-10 bg-card p-2 text-xs tabular-nums text-muted-foreground shadow-[1px_0_0_hsl(var(--border))]">
                          <div className="font-medium">{period.num}.</div>
                          {period.orphan ? (
                            <div className="italic">{t("periodWithoutBell")}</div>
                          ) : (
                            <>
                              <div>{formatWallClock(period.start)}</div>
                              {period.end && <div>{formatWallClock(period.end)}</div>}
                            </>
                          )}
                        </td>
                        {Array.from({ length: 5 }, (_, dayIndex) => {
                          const slot = getSlotForPeriod(dayIndex + 1, period.num);
                          const subject = slot ? getSubject(slot.subject) : undefined;
                          const IconComponent = subject
                            ? getSubjectIcon(subject.icon)
                            : BookOpen;
                          const color = subject?.color || "#6b7280";

                          return (
                            <td key={dayIndex} className="p-1">
                              {slot ? (
                                <Popover>
                                  <PopoverTrigger asChild>
                                    <button
                                      className="min-h-16 w-full rounded-xl p-2 text-left [overflow-wrap:anywhere] transition-shadow hover:elev-md"
                                      style={{
                                        backgroundColor: `${color}20`,
                                        borderLeft: `3px solid ${color}`,
                                      }}
                                    >
                                      <div className="flex items-center gap-1.5">
                                        <IconComponent
                                          className="size-4 shrink-0"
                                          style={{ color }}
                                        />
                                        <span className="font-medium text-sm">
                                          {slot.subject}
                                        </span>
                                      </div>
                                      {slot.room && (
                                        <div className="text-xs text-muted-foreground mt-0.5">
                                          {slot.room}
                                        </div>
                                      )}
                                    </button>
                                  </PopoverTrigger>
                                  <PopoverContent className="w-56 [overflow-wrap:anywhere]">
                                    <div className="flex flex-col gap-3">
                                      <div className="flex items-center gap-2">
                                        <IconComponent
                                          className="size-5"
                                          style={{ color }}
                                        />
                                        <Badge style={{ backgroundColor: color }}>
                                          {slot.subject}
                                        </Badge>
                                      </div>
                                      <div className="text-sm">
                                        <p>
                                          <span className="text-muted-foreground">
                                            {t("popoverTimeLabel")}
                                          </span>{" "}
                                          {formatWallClock(slot.start)} - {formatWallClock(slot.end)}
                                        </p>
                                        {slot.room && (
                                          <p>
                                            <span className="text-muted-foreground">
                                              {t("popoverRoomLabel")}
                                            </span>{" "}
                                            {slot.room}
                                          </p>
                                        )}
                                      </div>
                                      <div className="flex gap-2">
                                        <Button
                                          variant="outline"
                                          size="sm"
                                          className="flex-1"
                                          onClick={() =>
                                            openSlotDialog(dayIndex + 1, period.num, slot)
                                          }
                                        >
                                          {t("popoverEdit")}
                                        </Button>
                                        <Button aria-label={t("slotDeleteAria")}
                                          variant="destructive"
                                          size="sm"
                                          onClick={() =>
                                            handleDeleteSlot(dayIndex + 1, period.num)
                                          }
                                          disabled={isSaving}
                                        >
                                          <X className="size-4" />
                                        </Button>
                                      </div>
                                    </div>
                                  </PopoverContent>
                                </Popover>
                              ) : (
                                <button aria-label={t("slotAddAria", { day: dayName(dayIndex), period: period.num })}
                                  className="w-full h-16 rounded-lg border border-dashed border-border/50 hover:border-primary/50 hover:bg-primary/5 transition-colors flex items-center justify-center"
                                  onClick={() => openSlotDialog(dayIndex + 1, period.num)}
                                >
                                  <Plus className="size-4 text-muted-foreground" />
                                </button>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </motion.div>
        {/* Subjects Management */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.05 }}
          className="mb-6"
        >
          <Card id="subjects" data-setting="subjects" className="p-4">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">{t("subjectsHeading")}</h2>
              <Button variant="outline" size="sm" className="min-h-11" onClick={openAddSubjectDialog}>
                <Plus className="size-4 mr-1" />
                {t("addSubjectButton")}
              </Button>
            </div>
            {subjects.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("subjectsEmpty")}
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {subjects.map((subject) => {
                  const IconComponent = getSubjectIcon(subject.icon);
                  return (
                    <div
                      key={subject.id}
                      className="flex max-w-full items-center gap-2 pl-3 pr-1 py-1 rounded-full border cursor-pointer hover:bg-muted/50 transition-colors"
                      style={{ borderColor: subject.color }}
                      {...pressable(() => openEditSubjectDialog(subject))}
                    >
                      <IconComponent
                        className="size-4"
                        style={{ color: subject.color }}
                      />
                      <span
                        className="text-sm font-medium [overflow-wrap:anywhere]"
                        style={{ color: personText(subject.color) }}
                      >
                        {subject.name}
                      </span>
                      <ConfirmDestructive
                        title={tCommon("confirmDeleteSubjectTitle")}
                        description={tCommon("confirmDeleteSubjectBody")}
                        onConfirm={() => handleDeleteSubject(subject.id)}
                      >
                        {/* Was a 12px icon in a 2px box that deleted a subject
                            and its timetable entries on a single tap. It asks
                            first now, and the target is a real 44px. */}
                        <button
                          className="ml-1 flex size-11 shrink-0 items-center justify-center rounded-full hover:bg-destructive/20"
                          onClick={(e) => e.stopPropagation()}
                          aria-label={tCommon("confirmDeleteSubjectTitle")}
                        >
                          <X className="size-4 text-muted-foreground hover:text-destructive" />
                        </button>
                      </ConfirmDestructive>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
          {/* School holidays live under Settings → Holidays now (RFC-014 §4.2). */}
          <p className="mt-6 text-sm text-muted-foreground">
            {t.rich("holidaysMovedLink", {
              link: (chunks) => (
                <Link href="/settings/holidays" className="underline underline-offset-2 hover:text-foreground">
                  {chunks}
                </Link>
              ),
            })}
          </p>
        </motion.div>

        {/* Pack list */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.075 }}
          className="mb-6"
        >
          <Card id="packing-list" data-setting="packing-list" className="p-4">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Backpack className="size-4 text-muted-foreground" />
                <h2 className="font-semibold">{t("packHeading")}</h2>
              </div>
              <Button variant="outline" size="sm" className="min-h-11" onClick={openAddPackDialog}>
                <Plus className="size-4 mr-1" />
                {t("addPackButton")}
              </Button>
            </div>
            {currentPackItems.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("packEmpty")}
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {currentPackItems.map((item) => (
                  <div
                    key={item.subject}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/30 p-3 [overflow-wrap:anywhere]"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{item.subject}</p>
                      <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                        {item.items.join(", ")}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-11 text-muted-foreground hover:text-foreground"
                        onClick={() => openEditPackDialog(item)}
                        aria-label={t("editPackItemAria", { subject: item.subject })}
                      >
                        <Pencil className="size-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-11 text-destructive hover:text-destructive"
                        onClick={() => handleDeletePackItem(item.subject)}
                        aria-label={t("deletePackItemAria", { subject: item.subject })}
                      >
                        <X className="size-4" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </motion.div>
      </div>

      {/* Subject Dialog */}
      <Dialog open={subjectDialogOpen} onOpenChange={setSubjectDialogOpen}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle>
              {editingSubject ? t("subjectDialogTitleEdit") : t("subjectDialogTitleNew")}
            </DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-4 pt-4">
            {/* Name */}
            <div className="flex flex-col gap-2">
              <Label htmlFor="subject-name">{t("subjectNameLabel")}</Label>
              <Input
                id="subject-name"
                placeholder={t("subjectNamePlaceholder")}
                value={newSubject.name}
                onChange={(e) =>
                  setNewSubject({ ...newSubject, name: e.target.value })
                }
                autoFocus
              />
            </div>

            {/* Color */}
            <div className="flex flex-col gap-2">
              <Label>{t("subjectColorLabel")}</Label>
              <div className="flex flex-wrap gap-2">
                {SUBJECT_COLORS.map((color) => (
                  <button
                    key={color.value}
                    type="button"
                    onClick={() =>
                      setNewSubject({ ...newSubject, color: color.value })
                    }
                    className={`size-8 rounded-full transition-all ${
                      newSubject.color === color.value
                        ? "ring-2 ring-offset-2 ring-offset-background"
                        : "hover:scale-110"
                    }`}
                    style={{
                      backgroundColor: color.value,
                      // @ts-expect-error - CSS custom property for ring color
                      "--tw-ring-color": color.value,
                    }}
                    title={t(color.labelKey)}
                  />
                ))}
              </div>
            </div>

            {/* Icon */}
            <div className="flex flex-col gap-2">
              <Label>{t("subjectIconLabel", { count: SUBJECT_ICONS.length })}</Label>
              <ScrollArea className="h-48 rounded-lg border p-2">
                <div className="grid grid-cols-5 sm:grid-cols-8 gap-1.5">
                  {SUBJECT_ICONS.map(({ name, icon: IconComp }) => (
                    <button
                      key={name}
                      type="button"
                      onClick={() => setNewSubject({ ...newSubject, icon: name })}
                      className={`size-9 rounded-lg flex items-center justify-center transition-all ${
                        newSubject.icon === name
                          ? "ring-2 ring-offset-1 ring-offset-background bg-muted"
                          : "hover:bg-muted/50"
                      }`}
                      style={{
                        // @ts-expect-error - CSS custom property for ring color
                        "--tw-ring-color": newSubject.color,
                      }}
                      title={name}
                    >
                      <IconComp
                        className="size-4"
                        style={{ color: newSubject.color }}
                      />
                    </button>
                  ))}
                </div>
              </ScrollArea>
            </div>

            {/* Preview */}
            <div className="p-3 rounded-lg bg-muted/30">
              <p className="text-xs text-muted-foreground mb-2">{t("subjectPreviewLabel")}</p>
              <div
                className="flex max-w-full items-center gap-2 pl-3 pr-1 py-1 rounded-full border w-fit"
                style={{ borderColor: newSubject.color }}
              >
                {(() => {
                  const PreviewIcon = getSubjectIcon(newSubject.icon);
                  return (
                    // eslint-disable-next-line react-hooks/static-components -- getSubjectIcon() hands back one of a fixed set of module-level icons, never a new component
                    <PreviewIcon
                      className="size-4"
                      style={{ color: newSubject.color }}
                    />
                  );
                })()}
                <span
                  className="text-sm font-medium"
                  style={{ color: newSubject.color }}
                >
                  {newSubject.name || t("subjectPreviewName")}
                </span>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSubjectDialogOpen(false)}>
              {t("cancelButton")}
            </Button>
            <Button
              onClick={handleSaveSubject}
              disabled={!newSubject.name.trim() || isSaving}
            >
              {isSaving ? (
                <>
                  <Loader2 className="size-4 mr-2 animate-spin" />
                  {t("savingLabel")}
                </>
              ) : editingSubject ? (
                t("saveSubmitButton")
              ) : (
                t("addSubmitButton")
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Slot Edit Dialog */}
      <Dialog open={slotDialogOpen} onOpenChange={setSlotDialogOpen}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle>
              {editingSlot?.slot ? t("slotEditTitleEdit") : t("slotEditTitleNew")}
              {editingSlot && (
                <span className="text-sm font-normal text-muted-foreground ml-2">
                  {t("slotDayPeriodLabel", {
                    day: dayName(editingSlot.day - 1),
                    period: editingSlot.period,
                  })}
                </span>
              )}
            </DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-4 pt-4">
            {/* Subject Selection */}
            <div className="flex flex-col gap-2">
              <Label htmlFor="slot-subject">{t("slotSubjectLabel")}</Label>
              {subjects.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t("slotNoSubjects")}
                </p>
              ) : (
                <Select
                  value={slotForm.subject}
                  onValueChange={(v) => setSlotForm({ ...slotForm, subject: v })}
                >
                  <SelectTrigger id="slot-subject">
                    <SelectValue placeholder={t("slotSubjectPlaceholder")} />
                  </SelectTrigger>
                  <SelectContent>
                    {subjects.map((subject) => {
                      const IconComp = getSubjectIcon(subject.icon);
                      return (
                        <SelectItem key={subject.id} value={subject.name}>
                          <div className="flex items-center gap-2">
                            <IconComp
                              className="size-4"
                              style={{ color: subject.color }}
                            />
                            <span>{subject.name}</span>
                          </div>
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              )}
            </div>

            {/* Room */}
            <div className="flex flex-col gap-2">
              <Label htmlFor="room">{t("slotRoomLabel")}</Label>
              <Input
                id="room"
                placeholder={t("slotRoomPlaceholder")}
                value={slotForm.room}
                onChange={(e) => setSlotForm({ ...slotForm, room: e.target.value })}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSlotDialogOpen(false)}>
              {t("cancelButton")}
            </Button>
            <Button
              onClick={handleSaveSlot}
              disabled={!slotForm.subject || isSaving}
            >
              {isSaving ? (
                <>
                  <Loader2 className="size-4 mr-2 animate-spin" />
                  {t("savingLabel")}
                </>
              ) : (
                t("saveSubmitButton")
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={packDialogOpen} onOpenChange={setPackDialogOpen}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle>
              {editingPackItem ? t("packDialogTitleEdit") : t("packDialogTitleNew")}
            </DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-4 pt-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="pack-subject">{t("packSubjectLabel")}</Label>
              <Input
                id="pack-subject"
                placeholder={t("packSubjectPlaceholder")}
                value={packForm.subject}
                onChange={(e) => setPackForm({ ...packForm, subject: e.target.value })}
                autoFocus
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="pack-items">{t("packItemsLabel")}</Label>
              <Input
                id="pack-items"
                placeholder={t("packItemsPlaceholder")}
                value={packForm.items}
                onChange={(e) => setPackForm({ ...packForm, items: e.target.value })}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPackDialogOpen(false)}>
              {t("cancelButton")}
            </Button>
            <Button
              onClick={handleSavePackItem}
              disabled={!packForm.subject.trim() || !packForm.items.trim() || isSaving}
            >
              {isSaving ? (
                <>
                  <Loader2 className="size-4 mr-2 animate-spin" />
                  {t("savingLabel")}
                </>
              ) : editingPackItem ? (
                t("saveSubmitButton")
              ) : (
                t("addSubmitButton")
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Periods Configuration Dialog */}
      <Dialog open={periodsDialogOpen} onOpenChange={setPeriodsDialogOpen}>
        <DialogContent className="gap-3 p-4 sm:max-w-[500px] sm:p-6">
          <DialogHeader>
            <DialogTitle>{t("periodsDialogTitle", { name: selectedChild?.name ?? "" })}</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-4 pt-4">
            {/* Whose times: the family's (every child without their own) or this child's. */}
            <ToggleGroup
              type="single"
              variant="pill"
              value={editingOwn ? "own" : "family"}
              onValueChange={(value) => {
                if (value) handlePeriodsSource(value === "own");
              }}
              className="flex-wrap justify-start gap-1.5"
              aria-label={t("periodsDialogTitle", { name: selectedChild?.name ?? "" })}
            >
              <ToggleGroupItem value="family" className="min-h-11 max-w-full whitespace-normal rounded-full px-4 [overflow-wrap:anywhere]" data-periods-source="family">
                {t("periodsSourceFamily")}
              </ToggleGroupItem>
              <ToggleGroupItem value="own" className="min-h-11 max-w-full whitespace-normal rounded-full px-4 [overflow-wrap:anywhere]" data-periods-source="own">
                {t("periodsSourceOwn", { name: selectedChild?.name ?? "" })}
              </ToggleGroupItem>
            </ToggleGroup>
            <p className="text-sm text-muted-foreground">
              {editingOwn
                ? t("periodsSourceOwnHint", { name: selectedChild?.name ?? "" })
                : t("periodsSourceFamilyHint")}{" "}
              {t("periodsIntro")}
            </p>

            <ScrollArea className="h-[min(300px,28dvh)] pr-3">
              <div className="flex flex-col gap-3">
                {editingPeriods.map((period, index) => (
                  <div key={index} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 sm:flex" data-period-edit={period.num}>
                    <span className="row-span-2 text-sm font-medium text-muted-foreground sm:w-8">
                      {period.num}.
                    </span>
                    <label className="col-start-2 grid min-w-0 flex-1 gap-1 text-xs text-muted-foreground">
                      {tCalendar("fieldStart")}
                      <Input
                        type="time"
                        step={60}
                        value={period.start}
                        onChange={(e) => handleUpdatePeriod(index, "start", e.target.value)}
                        className="h-11 min-w-0"
                      />
                    </label>
                    <label className="col-start-2 grid min-w-0 flex-1 gap-1 text-xs text-muted-foreground">
                      {tCalendar("fieldEnd")}
                      <Input
                        type="time"
                        step={60}
                        value={period.end}
                        onChange={(e) => handleUpdatePeriod(index, "end", e.target.value)}
                        className="h-11 min-w-0"
                      />
                    </label>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="col-start-3 row-start-1 row-span-2 size-11 shrink-0 text-destructive hover:text-destructive"
                      onClick={() => handleRemovePeriod(index)}
                      disabled={editingPeriods.length <= 1}
                      aria-label={t("removePeriodAria", { num: period.num })}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                ))}
              </div>
            </ScrollArea>

            <Button variant="outline" onClick={handleAddPeriod} className="min-h-11 w-full">
              <Plus className="size-4 mr-2" />
              {t("addPeriodButton")}
            </Button>
          </div>
          <DialogFooter className="flex-row flex-wrap justify-end gap-2 sm:space-x-0">
            <Button className="min-h-11" variant="outline" onClick={() => setPeriodsDialogOpen(false)}>
              {t("cancelButton")}
            </Button>
            <Button className="min-h-11" onClick={handleSavePeriods} disabled={isSaving}>
              {isSaving ? (
                <>
                  <Loader2 className="size-4 mr-2 animate-spin" />
                  {t("savingLabel")}
                </>
              ) : (
                t("saveSubmitButton")
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
