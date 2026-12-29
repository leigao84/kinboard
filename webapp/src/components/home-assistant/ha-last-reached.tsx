"use client";

import { useTranslations } from "next-intl";
import { useHaLastReached } from "@/hooks/use-home-assistant";
import { useMomentText } from "@/hooks/use-moment-text";

/** "Last reached today at 14:05." for a notice that Home Assistant does not answer; nothing when that is not known. */
export function HaLastReached() {
  const t = useTranslations("homeAutomation");
  const at = useHaLastReached().data;
  const moment = useMomentText();
  return at ? <> {t("lastReached", { when: moment(at) })}</> : null;
}
