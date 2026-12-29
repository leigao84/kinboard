"use client";

import { useId, useState } from "react";
import dynamic from "next/dynamic";
import {
  Calendar as CalendarIcon,
  ChevronDown,
  Repeat,
  Repeat1,
  Repeat2,
  CalendarClock,
  CalendarDays,
  Loader2,
  Trash2,
} from "lucide-react";
import { format } from "date-fns";
import { useTranslations } from "next-intl";
import type { Person } from "@/types/database";
import { TodoDecorationFields, TodoEventsField } from "@/components/todo-decoration-fields";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { useDateFnsLocale } from "@/hooks/use-intl-locale";
import { WeekdayPicker } from "@/components/weekday-picker";
import { TodoTurnFields } from "@/components/todo-turn-fields";
import { keepsSchedule } from "@/lib/todo-turns";
import { BOTTOM_SHEET } from "@/components/ui/sheet-placement";
import { NOBODY, cannotSave, type Priority, type RecurrenceType } from "./todo-options";
import type { TodoForm } from "./use-todo-form";

/** The PIN pad, only for a task with more points than the family's limit. */
const TodoPointsPin = dynamic(() => import("./todo-points-pin").then((m) => m.TodoPointsPin), { ssr: false });

const RECURRENCE_OPTIONS: { value: RecurrenceType; icon: typeof Repeat | null }[] = [
  { value: "once", icon: null },
  { value: "daily", icon: Repeat },
  { value: "weekly", icon: Repeat1 },
  { value: "biweekly", icon: Repeat2 },
  { value: "monthly", icon: CalendarClock },
  { value: "custom", icon: CalendarDays },
];

/**
 * New task and edit task, one sheet. Up front what most tasks need --
 * title, who, how often, when -- and under "More" the rest: priority,
 * taking turns and tracking, icon, points (once there are children), and
 * "show on Home". Editing, it has Delete; the row has no delete of its own.
 */
export function TodoSheet({
  form,
  people,
  onDelete,
}: {
  form: TodoForm;
  people: Person[] | undefined;
  /** Deletes the task being edited, with the undo toast (use-todo-completion). */
  onDelete: (id: string) => void;
}) {
  const t = useTranslations("todos");
  const tCommon = useTranslations("common");
  const dateLocale = useDateFnsLocale();
  const { fields: f, set, editing, moreOpen, setMoreOpen, pending } = form;
  const id = useId();
  const ids = { title: `${id}-title`, person: `${id}-person`, repeat: `${id}-repeat`, date: `${id}-date`, priority: `${id}-priority`, more: `${id}-more` };
  const hasChildren = (people ?? []).some((p) => p.is_child);
  // The date picker closes once a day (or no date) is picked.
  const [dateOpen, setDateOpen] = useState(false);
  const turnsOn = f.turns !== null && f.recurrence !== "once";
  const dateLabel = keepsSchedule({ recurrence: f.recurrence === "custom" ? "days:MO" : f.recurrence, rotation_person_ids: f.turns, track_completion: f.track })
    ? t("fieldStart")
    : t("fieldDueDate");

  return (
    <>
    {form.pointsPin && <TodoPointsPin request={form.pointsPin} />}
    <Dialog open={form.open} onOpenChange={form.setOpen}>
      <DialogContent
        className={`sm:max-w-lg p-0 gap-0 ${BOTTOM_SHEET}`}
       
        data-testid="todo-sheet"
        /*
          Editing, focus the sheet itself, not the title: on a phone or a
          wall panel a focused field throws the keyboard over the sheet the
          moment a task is tapped, as the Home Assistant sheet avoids too.
          A new task focuses its title (autoFocus below): typing it is the
          first thing to do.
        */
        onOpenAutoFocus={(event) => {
          if (!editing) return;
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus();
        }}
      >
        <DialogHeader className="px-4 pb-2 pt-5 pr-14 text-left sm:pl-6">
          <DialogTitle>{editing ? t("editDialogTitle") : t("createDialogTitle")}</DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-4 px-4 pb-4 pt-2 sm:px-6">
          <div className="flex flex-col gap-2">
            <Label htmlFor={ids.title}>{t("fieldTitle")}</Label>
            <Input
              id={ids.title}
              placeholder={t("titlePlaceholder")}
              value={f.title}
              onChange={(e) => set("title", e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void form.save();
              }}
              autoFocus={!editing}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor={ids.person}>{t("fieldAssignTo")}</Label>
              {turnsOn ? (
                <p id={ids.person} className="py-2 text-sm text-muted-foreground">{t("assignTurnsNote")}</p>
              ) : (
                <Select value={f.person || NOBODY} onValueChange={(v) => set("person", v === NOBODY ? "" : v)}>
                  <SelectTrigger id={ids.person}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NOBODY}>
                      <span className="text-muted-foreground">{t("assignNobody")}</span>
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
              )}
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor={ids.repeat}>{t("fieldRecurrence")}</Label>
              <Select value={f.recurrence || "once"} onValueChange={(v) => set("recurrence", v as RecurrenceType)}>
                <SelectTrigger id={ids.repeat}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {RECURRENCE_OPTIONS.map(({ value, icon: Icon }) => (
                    <SelectItem key={value} value={value}>
                      <div className="flex items-center gap-2">
                        {Icon && <Icon className="size-4 text-muted-foreground" />} {t(`recurrence.${value}`)}
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {f.recurrence === "custom" && <WeekdayPicker value={f.days} onChange={(days) => set("days", days)} />}

          <div className="flex flex-col gap-2">
            <Label htmlFor={ids.date}>{dateLabel}</Label>
            <Popover open={dateOpen} onOpenChange={setDateOpen}>
              <PopoverTrigger asChild>
                <Button id={ids.date} variant="outline" className="h-auto min-h-11 w-full justify-start whitespace-normal text-left font-normal">
                  <CalendarIcon className="mr-2 size-4" />
                  {f.dueDate ? format(f.dueDate, "PPP", { locale: dateLocale }) : <span className="text-muted-foreground">{t("dateNone")}</span>}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar mode="single" selected={f.dueDate} onSelect={(d) => { set("dueDate", d); setDateOpen(false); }} initialFocus />
                {f.dueDate && (
                  <div className="border-t p-2">
                    <Button variant="ghost" size="sm" className="min-h-11 w-full" onClick={() => { set("dueDate", undefined); setDateOpen(false); }}>
                      {t("dateNone")}
                    </Button>
                  </div>
                )}
              </PopoverContent>
            </Popover>
          </div>

          <button
            type="button"
            className="-mx-2 flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-medium text-muted-foreground hover:text-foreground"
            aria-expanded={moreOpen}
            aria-controls={ids.more}
            onClick={() => setMoreOpen(!moreOpen)}
          >
            <ChevronDown className={`size-4 transition-transform ${moreOpen ? "rotate-180" : ""}`} aria-hidden="true" />
            {t("moreToggle")}
          </button>

          {moreOpen && (
            <div id={ids.more} className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <Label htmlFor={ids.priority}>{t("fieldPriority")}</Label>
                <Select value={f.priority} onValueChange={(v) => set("priority", v as Priority)}>
                  <SelectTrigger id={ids.priority}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(["low", "medium", "high"] as const).map((p) => (
                      <SelectItem key={p} value={p}>
                        <div className="flex items-center gap-2">
                          <div className={`size-2 rounded-full ${p === "high" ? "bg-priority-high" : p === "medium" ? "bg-priority-medium" : "bg-priority-low"}`} />
                          {t(`priority.${p}`)}
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {f.recurrence !== "once" && (
                <TodoTurnFields people={people ?? []} turns={f.turns} onTurnsChange={(v) => set("turns", v)} track={f.track} onTrackChange={(v) => set("track", v)} />
              )}

              <TodoDecorationFields icon={f.icon} points={f.points} onIconChange={(v) => set("icon", v)} onPointsChange={(v) => set("points", v)} showPoints={hasChildren || f.points > 0} />

              <TodoEventsField checked={f.inEvents} onCheckedChange={(v) => set("inEvents", v)} />
            </div>
          )}

          {/*
            Delete lives here, not on the row. In the body rather than the
            footer's left corner, where a phone's floating Home button sits.
          */}
          {editing && (
            <Button
              variant="ghost"
              className="min-h-11 justify-start gap-2 self-start px-2 text-destructive hover:text-destructive"
              onClick={() => {
                const target = editing;
                form.setOpen(false);
                onDelete(target.id);
              }}
            >
              <Trash2 className="size-4" aria-hidden="true" />
              {t("deleteTask")}
            </Button>
          )}
        </div>

        <div className="sticky bottom-0 flex items-center border-t border-border bg-background px-4 py-3 sm:px-6">
          <div className="ml-auto flex w-full flex-wrap gap-2 sm:w-auto [&>button]:h-auto [&>button]:min-h-11 [&>button]:flex-auto [&>button]:whitespace-normal [&>button]:px-3">
            <Button variant="outline" onClick={() => form.setOpen(false)}>
              {tCommon("cancel")}
            </Button>
            <Button onClick={() => void form.save()} disabled={cannotSave(f) || pending}>
              {pending ? (
                <>
                  <Loader2 className="mr-2 size-4 animate-spin" />
                  {editing ? t("saving") : t("creating")}
                </>
              ) : editing ? (
                tCommon("save")
              ) : (
                t("createAction")
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
    </>
  );
}
