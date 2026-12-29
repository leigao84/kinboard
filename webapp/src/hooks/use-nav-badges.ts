"use client";

import { useMemo } from "react";
import { useNavSummary } from "@/hooks/use-nav-summary";
import { useToday } from "@/hooks/use-today";
import { birthdayEntries } from "@/lib/birthday-list";
import { isTodoOpen } from "@/lib/todo-recurrence";
import type { Birthday, Person } from "@/types/database";

export type NavBadges = Record<string, number>;

export function useNavBadges(): NavBadges {
  const { data: summary } = useNavSummary();
  // Re-render at midnight so the "birthdays today" badge clears without a reload.
  const today = useToday();
  // Spend requests waiting on a parent. Approval lives in settings,
  // which nobody opens routinely — without a badge a child's request
  // can sit unseen for days and read as being ignored.
  const pendingWithdrawals = summary?.pendingWithdrawals ?? 0;
  // Rewards asked for with task points wait on a parent the same way.
  const pendingRedemptions = summary?.pendingRedemptions ?? 0;

  return useMemo(() => {
    const badges: NavBadges = {};

    // Pending todos count. Recurring chores are never marked completed, so
    // `!completed` alone would keep this badge lit permanently once a family
    // has a single daily task.
    // `today` is in the dep list, so this also re-runs at midnight when a
    // daily chore becomes due again.
    const pendingTodos = (summary?.openTasks ?? 0) + (summary?.repeatingTasks ?? []).filter((t) => isTodoOpen(t)).length;
    if (pendingTodos > 0) {
      badges["/todos"] = pendingTodos;
    }

    // Birthdays today, family members' included, as the page lists them.
    const birthdaysToday = birthdayEntries(summary?.birthdays as Birthday[] | null, summary?.members as Person[] | null, new Date(today)).filter((e) => e.daysUntil === 0).length;
    if (birthdaysToday > 0) {
      badges["/birthdays"] = birthdaysToday;
    }

    if (pendingWithdrawals > 0) {
      badges["/pocket-money"] = pendingWithdrawals;
    }
    // Reward requests are the child's, not their pocket-money account's
    // (RFC-017): they wait on the Rewards page's item, which every family
    // with a creature has -- a request needs one -- pocket money or not.
    if (pendingRedemptions > 0) {
      badges["/rewards"] = pendingRedemptions;
    }

    return badges;
  }, [summary, today, pendingWithdrawals, pendingRedemptions]);
}
