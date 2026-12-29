"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";
import { usePeople } from "@/hooks/use-queries";
import { personOf } from "@/lib/layouts/validate";
import type { HomeLayoutItem } from "@/lib/layouts/types";

/** The names of Home boxes as the layout editor shows them, a child's widget with the child's name. */
export function useHomeItemNames(): (items: readonly HomeLayoutItem[]) => string[] {
  const t = useTranslations("settings.layouts.editor");
  const widget = useTranslations("settings.layouts.editor.homeWidgets");
  const { data: people } = usePeople();
  return useCallback(
    (items) =>
      items.map((i) => {
        const person = personOf(i);
        const name = person && people?.find((p) => p.id === person)?.name;
        return name ? t("homeWidgetForChild", { widget: widget(i.widget), name }) : widget(i.widget);
      }),
    [people, t, widget],
  );
}
