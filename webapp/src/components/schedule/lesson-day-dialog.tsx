"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Ban, CalendarDays, Undo2 } from "lucide-react";
import { useShowSaved } from "@/hooks/use-show-saved";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LessonMark, LessonName } from "@/components/schedule/lesson-mark";
import { useSubjects } from "@/hooks";
import { useClearScheduleChange, useSaveScheduleChange } from "@/hooks/use-change-lesson";
import type { SubjectStyle } from "@/hooks/use-subject-style";
import type { DayLesson, SchoolWeek } from "@/lib/timetable-day";
import type { PeriodConfig } from "@/lib/timetable";

/** A day an extra lesson can go on, and the bell times still free that day. */
export interface DayWithRoom {
  date: string;
  label: string;
  free: PeriodConfig[];
}

/** What was tapped: a lesson of one day, or "extra lesson". */
export type LessonDayTarget =
  | {
      kind: "lesson";
      date: string;
      dateLabel: string;
      /** The lesson as that day has it. */
      lesson: DayLesson;
      /** The lesson as the timetable has it; null for an extra one. */
      regular: DayLesson | null;
      week: SchoolWeek | null;
    }
  | { kind: "extra"; days: DayWithRoom[] };

/**
 * One lesson on one day: cancelled, another subject, another room or a note,
 * for that date alone. The timetable is not touched; "every week" goes to it
 * in Settings, to this very lesson.
 */
export function LessonDayDialog({
  open,
  target,
  child,
  style,
  formatTime,
  onClose,
}: {
  open: boolean;
  target: LessonDayTarget;
  child: { id: string; name: string };
  style: SubjectStyle;
  formatTime: (hhmm: string) => string;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-[440px]" data-testid="lesson-day-dialog">
        {target.kind === "lesson" ? (
          <OneLesson key={`${target.date}|${target.lesson.period}`} {...{ target, child, style, formatTime, onClose }} />
        ) : (
          <ExtraLesson {...{ target, child, style, formatTime, onClose }} />
        )}
      </DialogContent>
    </Dialog>
  );
}

type FormProps<K extends LessonDayTarget["kind"]> = {
  target: Extract<LessonDayTarget, { kind: K }>;
  child: { id: string; name: string };
  style: SubjectStyle;
  formatTime: (hhmm: string) => string;
  onClose: () => void;
};

function OneLesson({ target, child, style, formatTime, onClose }: FormProps<"lesson">) {
  const t = useTranslations("schedule");
  const { lesson, regular, date, dateLabel, week } = target;
  const showSaved = useShowSaved();
  const save = useSaveScheduleChange();
  const clear = useClearScheduleChange();
  const busy = save.isPending || clear.isPending;
  const [scope, setScope] = useState<"day" | "week">("day");
  const [subject, setSubject] = useState(lesson.subject);
  const [room, setRoom] = useState(lesson.room ?? "");
  const [note, setNote] = useState(lesson.note ?? "");
  const key = { person_id: child.id, day: date, period: lesson.period };

  const run = async (write: Promise<unknown>) => {
    try {
      await write;
      onClose();
      showSaved(`${date}|${lesson.period}`);
    } catch {
      toast.error(t("changeSaveFailed"));
    }
  };
  const written = (cancelled: boolean) => ({
    ...key,
    start_time: lesson.start,
    end_time: lesson.end,
    cancelled,
    // Only what differs from the timetable, so that the rest still follows it.
    subject: cancelled || subject === regular?.subject ? null : subject,
    room: cancelled || room.trim() === (regular?.room ?? "") ? null : room.trim(),
    note: note.trim() || null,
  });
  const undo = () => void run(clear.mutateAsync(key));
  const submit = () => {
    const change = written(false);
    // A cancelled lesson stays cancelled when only the reason is added. It is
    // held after all with another subject or room, or by the button above.
    if (lesson.change === "cancelled" && change.subject === null && change.room === null) {
      if (change.note === (lesson.note ?? null)) onClose();
      else void run(save.mutateAsync(written(true)));
      return;
    }
    if (change.subject === null && change.room === null && change.note === null) {
      if (lesson.change) undo();
      else onClose();
      return;
    }
    void run(save.mutateAsync(change));
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle className="[overflow-wrap:anywhere]">
          <LessonName lesson={lesson} />
        </DialogTitle>
        <DialogDescription>
          {t("lessonWhen", { date: dateLabel, period: lesson.period, start: formatTime(lesson.start), end: formatTime(lesson.end) })}
        </DialogDescription>
        <LessonMark lesson={lesson} className="text-sm" />
      </DialogHeader>
      {regular && (
        <SegmentedControl
          value={scope}
          onValueChange={(v) => setScope(v as "day" | "week")}
          aria-label={t("scopeLabel")}
          className="grid h-auto w-full grid-cols-2"
        >
          <SegmentedControlItem value="day" className="min-h-11 whitespace-normal">{t("scopeDay")}</SegmentedControlItem>
          <SegmentedControlItem value="week" className="min-h-11 whitespace-normal">
            {week ? t("scopeAbWeek", { week }) : t("scopeWeek")}
          </SegmentedControlItem>
        </SegmentedControl>
      )}
      {scope === "week" ? (
        <>
          <p className="text-sm text-muted-foreground">{week ? t("scopeAbWeekHint", { week }) : t("scopeWeekHint")}</p>
          <DialogFooter>
            <Button asChild className="min-h-11 gap-2">
              <Link
                href={`/settings/schedule?child=${child.id}&edit=${new Date(`${date}T12:00:00Z`).getUTCDay()}.${lesson.period}${week ? `&week=${week}` : ""}`}
              >
                <CalendarDays className="size-4" aria-hidden="true" />
                {t("changeTimetable")}
              </Link>
            </Button>
          </DialogFooter>
        </>
      ) : (
        <>
          {lesson.change ? (
            <Button variant="outline" className="min-h-12 gap-2" onClick={undo} disabled={busy}>
              <Undo2 className="size-4" aria-hidden="true" />
              {lesson.change === "cancelled" ? t("takesPlace") : lesson.change === "added" ? t("removeExtra") : t("asUsual")}
            </Button>
          ) : null}
          {lesson.change !== "cancelled" && lesson.change !== "added" ? (
            <Button
              variant="outline"
              className="min-h-12 gap-2 text-destructive-strong hover:text-destructive-strong"
              onClick={() => void run(save.mutateAsync(written(true)))}
              disabled={busy}
            >
              <Ban className="size-4" aria-hidden="true" />
              {t("cancelLesson")}
            </Button>
          ) : null}
          <ChangeFields {...{ subject, setSubject, room, setRoom, note, setNote, style }} />
          <DialogFooter>
            <Button className="min-h-11" onClick={submit} disabled={busy || !subject}>
              {t("saveChange")}
            </Button>
          </DialogFooter>
        </>
      )}
    </>
  );
}

function ExtraLesson({ target, child, style, formatTime, onClose }: FormProps<"extra">) {
  const t = useTranslations("schedule");
  const showSaved = useShowSaved();
  const save = useSaveScheduleChange();
  const [date, setDate] = useState(target.days[0]?.date ?? "");
  const day = target.days.find((d) => d.date === date);
  const [picked, setPicked] = useState<number | null>(null);
  const bell = day?.free.find((p) => p.num === picked) ?? day?.free[0];
  const [subject, setSubject] = useState("");
  const [room, setRoom] = useState("");
  const [note, setNote] = useState("");

  const submit = async () => {
    if (!bell || !subject) return;
    try {
      await save.mutateAsync({
        person_id: child.id,
        day: date,
        period: bell.num,
        start_time: bell.start,
        end_time: bell.end,
        cancelled: false,
        subject,
        room: room.trim() || null,
        note: note.trim() || null,
      });
      onClose();
      showSaved(`${date}|${bell.num}`);
    } catch {
      toast.error(t("changeSaveFailed"));
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("extraLesson")}</DialogTitle>
        <DialogDescription>{t("extraLessonHint", { name: child.name })}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="extra-day">{t("extraDay")}</Label>
          <Select value={date} onValueChange={setDate}>
            <SelectTrigger id="extra-day" className="min-h-11"><SelectValue /></SelectTrigger>
            <SelectContent>
              {target.days.map((d) => <SelectItem key={d.date} value={d.date}>{d.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="extra-period">{t("extraPeriod")}</Label>
          <Select value={bell ? String(bell.num) : ""} onValueChange={(v) => setPicked(Number(v))}>
            <SelectTrigger id="extra-period" className="min-h-11"><SelectValue /></SelectTrigger>
            <SelectContent>
              {day?.free.map((p) => (
                <SelectItem key={p.num} value={String(p.num)}>
                  {t("extraPeriodOption", { period: p.num, start: formatTime(p.start) })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <ChangeFields {...{ subject, setSubject, room, setRoom, note, setNote, style }} />
      <DialogFooter>
        <Button className="min-h-11" onClick={() => void submit()} disabled={save.isPending || !subject || !bell}>
          {t("saveChange")}
        </Button>
      </DialogFooter>
    </>
  );
}

/** Subject, room and note, the same for a substitute and an extra lesson. */
function ChangeFields({
  subject, setSubject, room, setRoom, note, setNote, style,
}: {
  subject: string;
  setSubject: (v: string) => void;
  room: string;
  setRoom: (v: string) => void;
  note: string;
  setNote: (v: string) => void;
  style: SubjectStyle;
}) {
  const t = useTranslations("schedule");
  const { data: subjects } = useSubjects();
  // A lesson can name a subject that is not on the family's list any more.
  const [own] = useState(subject);
  const names = [...new Set([...(own ? [own] : []), ...(subjects ?? []).map((s) => s.name)])];
  return (
    <>
      <div className="flex flex-col gap-2">
        <Label htmlFor="change-subject">{t("changeSubject")}</Label>
        {names.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("changeNoSubjects")}</p>
        ) : (
          <Select value={subject} onValueChange={setSubject}>
            <SelectTrigger id="change-subject" className="min-h-11"><SelectValue placeholder={t("changeSubjectPlaceholder")} /></SelectTrigger>
            <SelectContent>
              {names.map((name) => {
                const Icon = style.icon(name);
                return (
                  <SelectItem key={name} value={name}>
                    <span className="flex items-center gap-2">
                      <Icon className="size-4" style={{ color: style.color(name) }} aria-hidden="true" />
                      {name}
                    </span>
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="change-room">{t("changeRoom")}</Label>
        <Input id="change-room" className="min-h-11" maxLength={100} value={room} onChange={(e) => setRoom(e.target.value)} />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="change-note">{t("changeNote")}</Label>
        <Input
          id="change-note"
          className="min-h-11"
          maxLength={300}
          placeholder={t("changeNotePlaceholder")}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
    </>
  );
}
