"use client";

import { usePeople, usePocketMoneyAccounts, useCreatures, useSchedules, useSetting } from "@/hooks";
import { useEnabledPlugins, useIsPluginEnabled } from "@/hooks/use-enabled-plugins";
import { pocketMoneyChildren } from "@/lib/pocket-money/widget-children";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import { timetabledChildren } from "@/lib/timetabled-children";
import {
  DEFAULT_POCKET_MONEY_WIDGET_SETTINGS,
  DEFAULT_SCHEDULE_WIDGET_SETTINGS,
  DEFAULT_WIDGET_VISIBILITY,
  migrateLegacyWidgetVisibility,
  type PocketMoneyWidgetSettings,
  type ScheduleWidgetSettings,
  type WidgetVisibility,
} from "@/types/widgets";

/**
 * The cards of today's Home for this family: which are switched on
 * (Settings -> Widgets) and which children get a card of their own. Home
 * draws them, and the layout editor starts a designed Home from them. Their
 * order is this browser's (use-widget-order.ts).
 */
export function useHomeCards() {
  const { data: widgets, isLoading: widgetsLoading } = useSetting<WidgetVisibility>("widget_visibility", DEFAULT_WIDGET_VISIBILITY);
  // Merge the stored blob over the defaults rather than trusting it as-is.
  // `useSetting` only falls back to `DEFAULT_WIDGET_VISIBILITY` when a family
  // has *no* widget_visibility row at all — any family that has ever saved
  // one has a blob shaped like the widget list on the day they saved it, with
  // no key for anything added since. Read verbatim, a widget added after that
  // save reads as `undefined` (falsy) forever, no matter what its default
  // says, which defeats defaulting a new widget on. A key the blob has never
  // heard of takes its default here; a widget someone deliberately switched
  // off (an explicit `false`) survives the merge unchanged. General fix —
  // every widget added from here on hits this the same way.
  const visible: WidgetVisibility = widgets
    ? { ...DEFAULT_WIDGET_VISIBILITY, ...migrateLegacyWidgetVisibility(widgets) }
    : DEFAULT_WIDGET_VISIBILITY;

  // One Stundenplan card per child, from discussion #264: a family with two
  // kids wants both timetables on the wall at once rather than switching
  // between them. Off by default — the single card with its switcher is
  // still the right shape for one child, and for a wall that is already full.
  //
  // Deliberately its own settings row rather than another key in
  // `widget_visibility`: every key in that blob is treated as a widget, and
  // Settings → Widgets counts the true ones against `WIDGET_CONFIGS.length`
  // for its "7 von 17" subtitle. A non-widget boolean in there makes that
  // number quietly wrong.
  const { data: scheduleWidget, isLoading: scheduleWidgetLoading } = useSetting<ScheduleWidgetSettings>(
    SETTINGS_KEYS.scheduleWidget,
    DEFAULT_SCHEDULE_WIDGET_SETTINGS,
  );
  const perChild = scheduleWidget?.perChild ?? DEFAULT_SCHEDULE_WIDGET_SETTINGS.perChild;

  // Both already cached for the dashboard's other widgets: `useSchedules()`
  // with no argument is the whole family's rows in one query, the same one
  // the nav visibility check reads.
  const { data: people, isLoading: peopleLoading } = usePeople();
  const { data: schedules, isLoading: schedulesLoading } = useSchedules();
  const scheduleChildren = visible.schedule && perChild ? timetabledChildren(people, schedules).map((p) => p.id) : [];

  // One pocket-money card per child when the widget's layout is "perChild"
  // (Settings -> Widgets -> Pocket Money), like the schedule's above; with
  // one child there is nothing to split and the widget renders as usual.
  const { data: pocketMoneyWidget, isLoading: pocketMoneyWidgetLoading } = useSetting<PocketMoneyWidgetSettings>(
    SETTINGS_KEYS.pocketMoneyWidget,
    DEFAULT_POCKET_MONEY_WIDGET_SETTINGS,
  );
  const { data: accounts = [], isLoading: accountsLoading } = usePocketMoneyAccounts();
  const { data: creatures, isLoading: creaturesLoading } = useCreatures();
  const pmPluginEnabled = useIsPluginEnabled("pocket-money");
  const { isLoading: pluginsLoading } = useEnabledPlugins();
  const pmChildren = pocketMoneyChildren(accounts, people, creatures);
  const pmPerChild =
    visible.pocketMoney &&
    pmPluginEnabled &&
    (pocketMoneyWidget?.displayMode ?? DEFAULT_POCKET_MONEY_WIDGET_SETTINGS.displayMode) === "perChild" &&
    pmChildren.length > 1;

  return {
    visible,
    /** The children with a schedule card of their own (person ids); empty: one card for everyone. */
    scheduleChildren,
    /** The same for pocket money. */
    pocketMoneyChildren: pmPerChild ? pmChildren.map((c) => c.personId) : [],
    /** Something it depends on has not answered yet (a failed read counts as an answer). */
    isLoading:
      widgetsLoading || scheduleWidgetLoading || peopleLoading || schedulesLoading ||
      pocketMoneyWidgetLoading || accountsLoading || creaturesLoading || pluginsLoading,
  };
}

export type HomeCards = ReturnType<typeof useHomeCards>;
