"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Timer as TimerIcon, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { mmss, useTimerControls } from "@/components/widgets/timer-widget";
import { useStartTimer } from "@/hooks/use-timers";
import { formatRecipeTime } from "@/lib/recipe-time";
import { stepTimerLabel } from "@/lib/recipe-step-times";
import { remainingSeconds, timerState } from "@/lib/timer-math";

/** As long as a timer's name may be: MAX_TIMER_LABEL in lib/timers.ts, which is server-only. */
const LABEL_LENGTH = 60;

/**
 * A timer button for each time written in a step, under it in cooking mode.
 * It starts an ordinary family timer, so it shows on Home and rings on every
 * screen; here the button becomes its countdown, also after a reload and on
 * another tablet cooking the same recipe (found by its name and length).
 */
export function StepTimers({ step, times, recipeTitle }: { step: number; times: number[]; recipeTitle: string }) {
  const t = useTranslations("recipes");
  const tTimers = useTranslations("timers");
  const { visible, serverNow, stop } = useTimerControls();
  const start = useStartTimer();
  const label = stepTimerLabel(t("cook.stepName", { step }), recipeTitle, LABEL_LENGTH);

  return (
    <div className="flex flex-wrap gap-2">
      {times.map((seconds) => {
        const time = seconds % 60 === 0 ? formatRecipeTime(t, seconds / 60) : t("cook.seconds", { count: seconds });
        const timer = visible.find((x) => x.label === label && x.duration_seconds === seconds);
        if (!timer) {
          return (
            <Button
              key={seconds}
              variant="outline"
              className="h-11 rounded-full px-4 text-base"
              disabled={start.isPending}
              aria-label={t("cook.startTimer", { time: time ?? "" })}
              onClick={() => start.mutate({ label, duration_seconds: seconds }, { onError: () => toast.error(tTimers("startFailed")) })}
              data-testid="step-timer-start"
            >
              <TimerIcon className="size-4" aria-hidden="true" />
              {time}
            </Button>
          );
        }
        const state = timerState(timer, serverNow);
        return (
          <span
            key={seconds}
            className="inline-flex h-11 items-center gap-2 rounded-full border border-primary bg-primary/10 pl-4 text-base"
            data-testid="step-timer-running"
          >
            <TimerIcon className="size-4 text-primary" aria-hidden="true" />
            <span className="font-medium tabular-nums">
              {state === "finished" ? tTimers("finished") : mmss(remainingSeconds(timer, serverNow))}
            </span>
            {state === "paused" && <span className="text-sm text-muted-foreground">{tTimers("paused")}</span>}
            <Button
              variant="ghost"
              size="icon"
              className="size-11 rounded-full"
              aria-label={state === "finished" ? tTimers("dismiss") : tTimers("stop")}
              onClick={() => stop(timer.id)}
            >
              <X className="size-4" />
            </Button>
          </span>
        );
      })}
    </div>
  );
}
