"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Check, Lightbulb } from "lucide-react";
import { SectionLabel } from "@/components/screensaver-rows";
import {
  DEFAULT_TRIVIA_BANK_LANGUAGE,
  triviaBankSource,
  type TriviaBankSource,
} from "@/lib/trivia/banks";

interface TriviaQuestion {
  q: string;
  a: string;
  c: string;
  wrong: string[];
}

interface Choice {
  text: string;
  correct: boolean;
}

/** How long one question stays up. */
const QUESTION_MS = 24_000;
const BATCH = 12;

/**
 * When each wrong choice gets crossed out, spread across the question's
 * run: the first goes early, the last leaves the correct answer a few
 * seconds alone on stage before the rotation moves on. A lone wrong
 * choice (true/false questions) goes mid-run.
 */
function eliminationTimes(wrongCount: number): number[] {
  if (wrongCount <= 0) return [];
  if (wrongCount === 1) return [14_000];
  return Array.from({ length: wrongCount }, (_, i) => 8_000 + (i * 11_000) / (wrongCount - 1));
}

function shuffled<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * A rotating trivia quiz on the screensaver: the question sits under the
 * news list (or in its place, when the news is off) with every one of its
 * answers shown, and the wrong answers are crossed out one by one until
 * only the correct one is left. Questions come from /api/trivia, which
 * samples the bank for the family's trivia language (the registry and
 * the rule are lib/trivia/banks.ts), baked into the app, so the
 * screensaver needs no internet for them. Settings -> Screensaver ->
 * Trivia.
 *
 * Mounted only while the option is on, so a family without it fetches
 * nothing for the screensaver.
 *
 * Two reports to the saver that mounts it, both optional: whether a
 * question is on stage (onBusyChange), and the moment a question's
 * run ends (onQuestionCycleEnd). The saver's block deal ticks at the
 * photo pace, which is no whole number of questions, so it holds a
 * tick that lands mid-run and spends it on the run's end — a
 * question is never cut off before its correct answer has shown.
 */
export function ScreensaverTrivia({
  large,
  onBusyChange,
  onQuestionCycleEnd,
}: {
  large: boolean;
  onBusyChange?: (busy: boolean) => void;
  onQuestionCycleEnd?: () => void;
}) {
  const t = useTranslations("components.screensaver");
  const [questions, setQuestions] = useState<TriviaQuestion[]>([]);
  const [source, setSource] = useState<TriviaBankSource | null>(null);
  const [index, setIndex] = useState(0);
  const [eliminated, setEliminated] = useState(0);
  const fetching = useRef(false);

  const loadBatch = useCallback(async () => {
    if (fetching.current) return;
    fetching.current = true;
    try {
      const res = await fetch(`/api/trivia?count=${BATCH}`);
      if (!res.ok) return;
      const data = (await res.json()) as { questions?: TriviaQuestion[]; source?: TriviaBankSource };
      if (data.questions && data.questions.length > 0) {
        setQuestions(data.questions);
        setSource(data.source ?? null);
        setIndex(0);
        setEliminated(0);
      }
    } catch {
      // No questions, no card: the screensaver carries on without one.
    } finally {
      fetching.current = false;
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetches the first batch; its questions are set when the answer arrives
    void loadBatch();
  }, [loadBatch]);

  const current = questions[index];

  /**
   * One stable layout per question: the choices shuffled once, and the
   * wrong ones in a shuffled striking order. The correct choice is never
   * in the striking order, so it can never be crossed out.
   */
  const round = useMemo(() => {
    if (!current) return null;
    const choices = shuffled<Choice>([
      { text: current.a, correct: true },
      ...current.wrong.map((text) => ({ text, correct: false })),
    ]);
    const strikeOrder = shuffled(choices.flatMap((choice, i) => (choice.correct ? [] : [i])));
    return { choices, strikeOrder };
  }, [current]);

  // A new question starts with every choice standing.
  const [roundShown, setRoundShown] = useState(round);
  if (round !== roundShown) {
    setRoundShown(round);
    setEliminated(0);
  }

  useEffect(() => {
    if (!current || !round) return;
    const timers = eliminationTimes(round.strikeOrder.length).map((at, k) =>
      setTimeout(() => setEliminated(k + 1), at),
    );
    const nextTimer = setTimeout(() => {
      // The run is complete — the wrong answers struck, the correct
      // one shown and left standing for its moment — so a slot tick
      // the saver held for this question may be spent now.
      onQuestionCycleEnd?.();
      if (index + 1 < questions.length) {
        setIndex(index + 1);
      } else {
        void loadBatch();
      }
    }, QUESTION_MS);
    return () => {
      for (const timer of timers) clearTimeout(timer);
      clearTimeout(nextTimer);
    };
  }, [current, round, index, questions.length, loadBatch, onQuestionCycleEnd]);

  // Busy is simply "a question is on stage": a card whose fetch came
  // back empty has nothing the deal must wait for, and the cleanup
  // keeps the report honest when the card unmounts.
  const busy = Boolean(current && round);
  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);

  if (!current || !round) return null;

  const struck = new Set(round.strikeOrder.slice(0, eliminated));
  const done = eliminated >= round.strikeOrder.length;
  const category = current.c.replace(/^(Entertainment|Science): /, "");
  // The credit names the bank this batch came from; the English bank is
  // the fallback for a response that doesn't name one.
  const credit = source ?? triviaBankSource(DEFAULT_TRIVIA_BANK_LANGUAGE);

  return (
    <div className="flex flex-col gap-2 landscape:lg:gap-3" data-testid="screensaver-trivia">
      <div className="flex items-baseline gap-2">
        <SectionLabel icon={Lightbulb} label={t("triviaLabel")} scale={large ? "large" : "normal"} />
        <span className={`${large ? "text-base" : "text-xs"} panel-fg-60 truncate`}>{category}</span>
      </div>
      {/* The screensaver's shared panel: its fill, opacity and text colour
          follow Settings -> Screensaver like every other card here. */}
      <div className="screensaver-panel rounded-lg px-3 py-2 landscape:lg:px-4 landscape:lg:py-3 gpu-blur">
        <p className={`panel-fg ${large ? "text-xl" : "text-sm"}`}>{current.q}</p>
        <ul className="mt-2 flex flex-col gap-1" data-testid="trivia-choices">
          {round.choices.map((choice, i) => {
            const isStruck = struck.has(i);
            const isWinner = choice.correct && done;
            return (
              <li
                key={i}
                data-correct={choice.correct || undefined}
                data-struck={isStruck || undefined}
                className={`flex items-start gap-1.5 transition-all duration-700 ${large ? "text-lg" : "text-sm"} ${
                  isStruck
                    ? "panel-fg-60 line-through opacity-50"
                    : isWinner
                      ? "font-semibold panel-amber"
                      : "panel-fg-90"
                }`}
              >
                <Check
                  aria-hidden
                  className={`mt-0.5 size-4 shrink-0 transition-opacity duration-700 ${isWinner ? "opacity-100" : "opacity-0"}`}
                />
                <span>{choice.text}</span>
              </li>
            );
          })}
        </ul>
        {/* The bank is CC BY-SA 4.0: its source is credited wherever a question shows —
            the bank the questions actually came from, which the route names. */}
        <p className={`mt-2 panel-fg-60 ${large ? "text-sm" : "text-[10px]"}`}>
          {t("triviaCredit", { source: credit.name, url: credit.url, licence: credit.licence })}
        </p>
      </div>
    </div>
  );
}
