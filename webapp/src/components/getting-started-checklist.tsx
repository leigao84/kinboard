"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  Sparkles,
  Check,
  Circle,
  ChevronDown,
  ChevronUp,
  ArrowRight,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { useSetting, useSetupState, useUpdateSetting } from "@/hooks";
import { useBrowserValue } from "@/hooks/use-browser-value";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import { setupChecklist } from "@/lib/setup-checklist";
import { toast } from "sonner";

const COLLAPSED_KEY = "tiedenwerk:getting_started_collapsed";

function readCollapsed(): boolean {
  const stored = localStorage.getItem(COLLAPSED_KEY);
  // On a wall display the checklist is not actionable — every step leads to
  // a setup page you would fill in from a phone — yet expanded it took the
  // most valuable block on the dashboard, above the clock and the family
  // (audit KB-13). Kiosk devices therefore start collapsed. An explicit
  // choice on this device still wins, in either direction, because the
  // collapse state is per-device and someone may genuinely want it open.
  const isKiosk = document.documentElement.hasAttribute("data-kiosk");
  return stored === null ? isKiosk : stored === "true";
}

// Replaces the one-shot, dismiss-forever SetupBanner: a live checklist of the
// onboarding steps driven by /api/setup/state. Items tick off as the family
// configures things (in the wizard OR directly in settings). Collapsible, per
// device. Finishing the wizard with steps skipped keeps it (/api/setup/complete
// opens it for that family) until they are done or someone taps Hide. A family
// that finished before this existed never gets it back.
export function GettingStartedChecklist() {
  const t = useTranslations("setup.checklist");
  const { data: state } = useSetupState();
  // null in the server's render and hydration: storage is read after.
  const initial = useBrowserValue(readCollapsed, null);
  // The family's own "Hide this list", which reaches every screen at once.
  const { data: list } = useSetting<{ open?: boolean } | null>(SETTINGS_KEYS.setupChecklist, null, {
    enabled: state?.setup_completed === true && state.checklist_open === true,
  });
  const hidden = list?.open === false;
  const save = useUpdateSetting<{ open: boolean }>();
  const [toggled, setCollapsed] = useState<boolean | null>(null);
  const collapsed = toggled ?? initial ?? false;

  // Avoid a flash before localStorage is read.
  if (initial === null || !state) return null;

  const items = setupChecklist(state);
  const doneCount = items.filter((i) => i.done).length;
  const total = items.length;
  const allDone = doneCount === total;
  // Finished: only what was skipped is left to say, until it is done or hidden.
  if (state.setup_completed && (!state.checklist_open || hidden || allDone)) return null;

  const hide = () =>
    save.mutate(
      { key: SETTINGS_KEYS.setupChecklist, value: { open: false }, ownRead: true },
      { onError: () => toast.error(t("hideFailed")) },
    );

  const toggle = () => {
    const next = !collapsed;
    localStorage.setItem(COLLAPSED_KEY, String(next));
    setCollapsed(next);
  };

  return (
    <Card className="p-4 mb-4 border-month-primary/30 bg-month-primary/5">
      <button
        type="button"
        onClick={toggle}
        className="w-full flex items-center gap-3"
        aria-expanded={!collapsed}
      >
        <Sparkles className="size-5 text-month-primary shrink-0" />
        <div className="flex-1 text-left">
          <p className="text-sm font-medium">{t("title")}</p>
          <p className="text-xs text-muted-foreground">
            {t("progress", { done: doneCount, total })}
          </p>
        </div>
        {collapsed ? (
          <ChevronDown className="size-4 text-muted-foreground" />
        ) : (
          <ChevronUp className="size-4 text-muted-foreground" />
        )}
      </button>

      {!collapsed && (
        <div className="mt-3">
          <Progress value={(doneCount / total) * 100} aria-label={t("title")} aria-valuetext={t("progress", { done: doneCount, total })} className="h-1.5 mb-3" />
          <div className="space-y-0.5">
            {items.map((i) => (
              <Link
                key={i.key}
                href={i.href}
                className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-month-primary/10 transition-colors"
              >
                {i.done ? (
                  <Check className="size-4 text-success shrink-0" />
                ) : (
                  <Circle className="size-4 text-muted-foreground shrink-0" />
                )}
                <span
                  className={`flex-1 text-sm ${i.done ? "text-muted-foreground line-through" : ""}`}
                >
                  {t(`item_${i.key}`)}
                </span>
                {!i.done && (
                  <ArrowRight className="size-3.5 text-muted-foreground shrink-0" />
                )}
              </Link>
            ))}
          </div>
          <Button size="sm" asChild className="mt-3 w-full">
            <Link href={allDone ? "/setup/done" : "/setup"}>
              {allDone ? t("finish") : t("resume")}
              <ArrowRight className="size-4 ml-1" />
            </Link>
          </Button>
          {state.setup_completed && (
            <Button size="sm" variant="ghost" className="mt-2 min-h-11 w-full" onClick={hide} disabled={save.isPending}>
              {t("hide")}
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}
