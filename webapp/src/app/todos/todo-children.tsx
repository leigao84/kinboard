"use client";

import { useGrowthPoints } from "@/hooks/use-point-rewards";
import { useTranslations } from "next-intl";
import type { useTodoPoints } from "@/hooks/use-todo-points";
import type { usePointTotals } from "@/hooks/use-point-rewards";
import { pointsTotal } from "@/lib/todo-points";
import { ReactingCreature } from "@/components/pocket-money/creature-reaction";
import { activeCreatureOf, type useCreatures } from "@/hooks/use-creatures";
import { usePocketMoneyAccounts } from "@/hooks/use-pocket-money-accounts";
import { useCreatureMood } from "@/hooks/use-creature-mood";
import { creatureStage } from "@/lib/creatures/stage";
import { readLook } from "@/lib/pocket-money/creatures/look";
import type { Creature, Person, Todo } from "@/types/database";
import { useOwnedItems } from "@/hooks";
import { useFestivalLook } from "@/hooks/use-festival";

/**
 * A child in the tasks page's points row: their creature small beside the
 * name (RFC-017 §4) -- static, it moves only to cheer when one of their tasks
 * is ticked off, here or on any other screen -- and their points.
 */
function ChildChip({
  person,
  creature,
  earned,
  balance,
  showPoints,
  pointsUnit,
  pointsTitle,
  creatureAria,
}: {
  person: Person;
  creature: Creature | undefined;
  /** Every point earned, all time: what the creature grows with. */
  earned: number;
  /** What is left to spend: earned, less rewards and shop purchases (#349). */
  balance: number;
  showPoints: boolean;
  pointsUnit: string;
  pointsTitle: string;
  creatureAria: string;
}) {
  const { data: accounts } = usePocketMoneyAccounts();
  const { ownedFor } = useOwnedItems();
  // During a festival, its outfit instead of the child's own item (RFC-020 §2.3).
  const festive = useFestivalLook();
  const mood = useCreatureMood(creature ? person.id : null);
  const pointThresholds = useGrowthPoints();
  const stage = creature
    ? creatureStage({ creature, account: accounts?.find((a) => a.person_id === person.id), earnedPoints: earned, pointThresholds })
    : null;
  return (
    <div
      className="flex min-w-0 items-center gap-2 rounded-xl border border-border bg-card py-1.5 pl-2 pr-4 text-sm"
      data-testid="todo-child"
      data-person={person.id}
    >
      {creature && stage ? (
        <ReactingCreature
          personId={person.id}
          compactStageUp
          species={creature.species}
          tier={stage.tier}
          style={creature.style}
          look={festive(readLook(creature.look, ownedFor(person.id)))}
          mood={mood}
          size={36}
          animated={false}
          label={creatureAria}
          className="shrink-0"
        />
      ) : (
        <span className="w-2" aria-hidden="true" />
      )}
      <span className="min-w-0 truncate font-medium">{person.name}</span>
      {showPoints && (
        // The points the child can still spend, not all they ever earned: a
        // child who bought a hat for 50 saw those 50 here and thought they
        // could buy another (discussion #349).
        <span className="shrink-0 text-primary tabular-nums" title={pointsTitle} data-testid="todo-child-points">
          ⭐ {balance} {pointsUnit}
        </span>
      )}
    </div>
  );
}

/** The row of children above the list: one ChildChip each. */
export function TodoChildren({
  people,
  todos,
  pointAwards,
  creatures,
  pointTotalsFor,
}: {
  people: Person[] | undefined;
  todos: Todo[] | undefined;
  pointAwards: NonNullable<ReturnType<typeof useTodoPoints>["data"]>;
  creatures: ReturnType<typeof useCreatures>["data"];
  pointTotalsFor: ReturnType<typeof usePointTotals>["totalsFor"];
}) {
  const t = useTranslations("todos");
  // One chip per child: their points, once the family uses points,
  // and their creature beside the name when one is switched on. A
  // family with creatures but no points yet still sees the
  // creatures; the children without one are left out then.
  const showPoints = pointAwards.length > 0 || Boolean(todos?.some((task) => task.points > 0));
  const chips = (people ?? []).filter(
    (person) => person.is_child && (showPoints || activeCreatureOf(creatures, person.id)),
  );
  if (chips.length === 0) return null;
  return (
    <div className="mb-6 flex flex-wrap gap-2" aria-label={t("pointsHeading")} data-testid="todo-children">
      {chips.map((person) => (
        <ChildChip
          key={person.id}
          person={person}
          creature={activeCreatureOf(creatures, person.id)}
          earned={pointsTotal(pointAwards, person.id)}
          balance={pointTotalsFor(person.id).balance}
          showPoints={showPoints}
          pointsUnit={t("pointsUnit")}
          pointsTitle={t("pointsTitle", { balance: pointTotalsFor(person.id).balance, earned: pointTotalsFor(person.id).earned })}
          creatureAria={t("creatureAria", { name: person.name })}
        />
      ))}
    </div>
  );
}
