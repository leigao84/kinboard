"use client";

import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import { useSettingsPinPrompt } from "@/components/settings/settings-pin-retry";
import { PinLimitedError, pinWaitMinutes, type PinCheck } from "@/lib/sign-in-failures";

/** A save the database refused: that many points for one task need the settings PIN. */
export interface PointsPinRequest {
  points: number;
  limit: number;
  /** True once the PIN was right: save again. False: cancelled. */
  answer: (approved: boolean) => void;
  fail: (error: unknown) => void;
}

/**
 * Asks for the settings PIN for one task (POST /api/points/task-approval). It
 * unlocks nothing else: a child at the same screen does not get into Settings
 * with it. Loaded when it is needed first.
 */
export function TodoPointsPin({ request }: { request: PointsPinRequest }) {
  const t = useTranslations("todos");
  const { withPin, pinPrompt } = useSettingsPinPrompt(t("pointsPinDescription", { count: request.limit }));
  const asked = useRef<PointsPinRequest | null>(null);

  useEffect(() => {
    if (asked.current === request) return;
    asked.current = request;
    const approve = async (pin: string): Promise<PinCheck> => {
      const res = await fetch("/api/points/task-approval", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ points: request.points, pin }),
      });
      if (res.ok) return "valid";
      if (res.status === 429) throw new PinLimitedError(pinWaitMinutes(res));
      return res.status === 403 ? "wrong" : "unavailable";
    };
    withPin(approve).then(request.answer, request.fail);
  }, [request, withPin]);

  return pinPrompt;
}
