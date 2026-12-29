"use client";

import { ArrowLeftRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { takingPlace, type LessonChange } from "@/lib/timetable-day";
import { cn } from "@/lib/utils";

type MarkedLesson = { subject: string } & LessonChange;

/** A lesson's subject, struck through when it is cancelled that day. */
export function LessonName({ lesson }: { lesson: MarkedLesson }) {
  return lesson.change === "cancelled" ? <s className="text-muted-foreground">{lesson.subject}</s> : <>{lesson.subject}</>;
}

/**
 * What is different about a lesson on this day, in words: "Fällt aus",
 * "Vertretung für Mathe", "Geändert", "Zusätzlich", and the family's note.
 * Nothing for a lesson that is as always.
 */
export function LessonMark({ lesson, className }: { lesson: MarkedLesson; className?: string }) {
  const t = useTranslations("schedule");
  if (!lesson.change) return null;
  const words =
    lesson.change === "cancelled"
      ? t("lessonCancelled")
      : lesson.change === "added"
        ? t("lessonAdded")
        : lesson.insteadOf
          ? t("lessonInsteadOf", { subject: lesson.insteadOf })
          : t("lessonChanged");
  return (
    <span
      data-lesson-change={lesson.change}
      className={cn("font-medium", lesson.change === "cancelled" ? "text-destructive-strong" : "text-primary", className)}
    >
      {words}
      {lesson.note ? <span className="font-normal text-muted-foreground"> · {lesson.note}</span> : null}
    </span>
  );
}

/** That a lesson is different today, where there is no room for the words: an icon, and the words for a screen reader. */
export function LessonMarkIcon({ lesson }: { lesson: MarkedLesson }) {
  if (!lesson.change || lesson.change === "cancelled") return null;
  return (
    <>
      <ArrowLeftRight className="ml-[0.3em] inline size-[0.8em] align-baseline" strokeWidth={2} aria-hidden="true" />
      <LessonMark lesson={lesson} className="sr-only" />
    </>
  );
}

/** The day's cancelled lessons in one line, for a card that shows only the lesson now and the next. */
export function CancelledLine({ lessons, className }: { lessons: readonly MarkedLesson[]; className?: string }) {
  const t = useTranslations("schedule");
  if (takingPlace(lessons).length === lessons.length) return null;
  const subjects = lessons.filter((l) => l.change === "cancelled").map((l) => l.subject);
  return (
    <p data-lessons-cancelled={subjects.length} className={cn("text-destructive-strong", className)}>
      {t.rich("cancelledToday", {
        subjects: subjects.join(", "),
        gone: (chunks) => <s className="text-muted-foreground">{chunks}</s>,
      })}
    </p>
  );
}
