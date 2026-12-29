"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useDangerousActionRunner } from "@/components/home-assistant/dangerous-action-gate";
import { dangerousAction } from "@/lib/ha-dangerous-actions";
import { confirmedStateOf } from "@/lib/ha/domains";
import { OPTIMISTIC_SETTLE_MS } from "@/lib/home-assistant-optimism";
import type { HAEntity, HAServiceCall, HAServiceCallMany } from "@/types/home-assistant";

/** States that mean "Home Assistant has no reading for this right now". */
export const NO_READING = new Set(["unavailable", "unknown", ""]);

export interface EntityAction {
  run(
    entityId: string,
    expected: string | null,
    call: HAServiceCall,
    displayName: string,
    via?: () => Promise<void>
  ): Promise<boolean>;
  /**
   * One call for several entities ("All off"): every id gets the same guess,
   * one failure toast, and every guess goes if the call does not.
   */
  runMany(
    entityIds: readonly string[],
    expected: string,
    call: HAServiceCallMany,
    displayName: string
  ): Promise<boolean>;
  displayState(entityId: string): string | undefined;
  /**
   * A lock or alarm command that Home Assistant took and never reported done:
   * true from the settle until the entity moves or is commanded again.
   */
  unconfirmed(entityId: string): boolean;
  /** The §6 confirmation; the caller renders it once, anywhere — it is a modal. */
  dialog: ReactNode;
}

/**
 * Drive Home Assistant entities from tiles: a tap flips the tile at once,
 * asks first for what RFC-008 §6 names, and reconciles against `states`, the
 * poll's reading by entity id.
 *
 * Lifted out of the room screen (`app/home-automation/page.tsx`) unchanged, so
 * every tile that drives an entity shares one rule for optimism, one failure
 * toast and one confirmation.
 */
export function useEntityAction(states: ReadonlyMap<string, HAEntity>): EntityAction {
  // ── Optimism ────────────────────────────────────────────────────────────
  /**
   * A tile flips the moment it is tapped, then reconciles.
   *
   * Three exits, the same three the detail sheet's `usePendingNumber` has: the
   * source moves, the call fails, or `OPTIMISTIC_SETTLE_MS` passes without
   * either. Fewer than three is a way of being confidently wrong for as long as
   * the panel is on.
   *
   * `seen` is what the poll said when the guess was made, and it is what makes
   * the first exit correct. "Clear when the poll agrees with the guess" is not
   * the same rule and is subtly weaker: tap Unlock on a tile, then Lock from
   * that entity's own detail sheet. Home Assistant unlocks and re-locks inside
   * one poll interval, so the next reading is `locked` — equal to neither the
   * guess nor, under an equality rule, anything that clears it. The tile then
   * says "Unlocked" for the full timeout about a door that is shut.
   *
   * Which is why `seen` carries `last_changed` and not only the state. Home
   * Assistant moves that timestamp on every state change, so a device that went
   * away and came back is distinguishable from one that never moved — and "the
   * device never moved" is precisely the case the settle exists for. Comparing
   * states alone cannot tell those two apart.
   */
  const [optimistic, setOptimistic] = useState<
    Record<string, { expected: string; seen: { state?: string; changedAt?: string }; expired?: boolean }>
  >({});
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const forget = useCallback((entityId: string) => {
    const timer = timers.current[entityId];
    if (timer) {
      clearTimeout(timer);
      delete timers.current[entityId];
    }
    setOptimistic((prev) => {
      if (!(entityId in prev)) return prev;
      const next = { ...prev };
      delete next[entityId];
      return next;
    });
  }, []);

  /** The settle on a lock or an alarm: the guess goes, that nothing confirmed it stays. */
  const expire = useCallback((entityId: string) => {
    delete timers.current[entityId];
    setOptimistic((prev) =>
      prev[entityId] ? { ...prev, [entityId]: { ...prev[entityId], expired: true } } : prev
    );
  }, []);

  const expectState = useCallback(
    (
      entityId: string,
      expected: string,
      seen: { state?: string; changedAt?: string },
      needsConfirming = false
    ) => {
      setOptimistic((prev) => ({ ...prev, [entityId]: { expected, seen } }));
      if (timers.current[entityId]) clearTimeout(timers.current[entityId]);
      timers.current[entityId] = setTimeout(
        () => (needsConfirming ? expire : forget)(entityId),
        OPTIMISTIC_SETTLE_MS
      );
    },
    [expire, forget]
  );

  // Reconcile against the poll: an entity whose reading has moved at all — to
  // what we asked for, to something else, or away and back again — no longer
  // needs a guess in front of it.
  useEffect(() => {
    const settled = Array.from(states.values())
      .filter((e) => {
        const guess = optimistic[e.entity_id];
        if (guess === undefined) return false;
        return e.state !== guess.seen.state || e.last_changed !== guess.seen.changedAt;
      })
      .map((e) => e.entity_id);
    if (settled.length === 0) return;
    settled.forEach(forget);
  }, [states, optimistic, forget]);

  // Nothing should keep firing after the surface is gone.
  useEffect(() => {
    const pending = timers.current;
    return () => {
      Object.values(pending).forEach(clearTimeout);
    };
  }, []);

  /**
   * The §6 confirmation, on the tiles as well as in the sheet.
   *
   * One runner for the whole surface rather than one per tile: the dialog is a
   * modal and only one question can be on screen anyway. Before this, the
   * sheet's Unlock asked and the tile's Unlock — the same service, half an inch
   * to the left — did not, so the confirmation only guarded the longer route.
   * `run` below goes through it, which is why no tile calls a hook directly
   * any more.
   */
  const { run: runGuarded, dialog } = useDangerousActionRunner();

  /**
   * Drive one control.
   *
   * `expected` is the state the tile should show while we wait for the poll
   * to agree — or `null` for an action whose result is not a state we can
   * name in advance.
   *
   * `call` is the service descriptor, not a thunk: it is what the §6 lookup
   * reads, and stating it is the only way to call anything. `via` is the
   * convenience hook where one exists — except for a service §6 names, which
   * sends the descriptor itself so that the call confirmed and the call sent
   * are one object.
   *
   * A refusal *and* a dismissal both come back `false`, and both drop the
   * guess: nothing was sent in the second case, so keeping it would be showing
   * a state nobody agreed to. The failure toast belongs to the runner, so there
   * is not a second one here.
   *
   * **A question on screen is not a decision.** For an action §6 confirms, the
   * guess waits for the answer. Flipping the tile the moment the button is
   * pressed would put "Unlocked" under a dialog still asking whether to unlock
   * — the panel answering on the household's behalf, and reading wrong for as
   * long as they think about it. Everything else keeps the immediate flip,
   * because there is nothing to wait for.
   *
   * `seen` is still read *before* the call, not after: it is the reading the
   * guess is being measured against, and by the time a confirmed call returns
   * the poll may already have moved.
   */
  const run = useCallback(
    async (
      entityId: string,
      expected: string | null,
      call: HAServiceCall,
      displayName: string,
      via?: () => Promise<void>
    ): Promise<boolean> => {
      const polled = states.get(entityId);
      const seen = { state: polled?.state, changedAt: polled?.last_changed };
      // The polled attributes decide an `onlyFor` row (a gas valve asks, a
      // water valve does not), here and in the gate alike; an entity the poll
      // does not carry has none, and then the row asks.
      const attributes = polled?.attributes;
      const asksFirst = dangerousAction(call, attributes) !== undefined;
      const end = confirmedStateOf(call);
      const guess = () => {
        const alreadyThere = end !== null && end === seen.state;
        // Locking a locked door moves nothing, so there is nothing to wait for,
        // unless another command is still on its way: then this one replaces it.
        if ((expected === null || alreadyThere) && !timers.current[entityId]) {
          forget(entityId);
          return;
        }
        if (expected !== null) expectState(entityId, expected, seen, end !== null && !alreadyThere);
      };
      if (!asksFirst) guess();
      const fired = await runGuarded(call, via, displayName, attributes);
      if (!fired) forget(entityId);
      else if (asksFirst) guess();
      // Whether it went out: the run button's tick waits for this.
      return fired;
    },
    [expectState, forget, runGuarded, states]
  );

  /**
   * `run` for one service call over several entities — a room's "All off".
   *
   * One call rather than one per lamp: Home Assistant runs a list as one
   * call, so one unreachable bulb cannot stop the rest, and a refusal is one
   * toast rather than a stack of them. The guesses are taken together and
   * dropped together.
   *
   * It goes through the same runner as `run`: the §6 table reads the list
   * (it asks if any one entity in it would), and a refusal raises the toast.
   */
  const runMany = useCallback(
    async (
      entityIds: readonly string[],
      expected: string,
      call: HAServiceCallMany,
      displayName: string
    ): Promise<boolean> => {
      const asksFirst = dangerousAction(call) !== undefined;
      // Read before the call, as in `run`: what each guess is measured against.
      const seen = entityIds.map((id) => {
        const polled = states.get(id);
        return { id, state: polled?.state, changedAt: polled?.last_changed };
      });
      const guess = () =>
        seen.forEach(({ id, ...was }) => expectState(id, expected, was));
      if (!asksFirst) guess();
      const fired = await runGuarded(call, undefined, displayName);
      if (!fired) entityIds.forEach(forget);
      else if (asksFirst) guess();
      return fired;
    },
    [expectState, forget, runGuarded, states]
  );

  /**
   * The state a tile shows: the guess if we are holding one, otherwise the
   * poll, otherwise nothing at all. `undefined` means "we do not know", which
   * is what the page renders as "Not reachable" — never as "off".
   */
  const displayState = useCallback(
    (entityId: string): string | undefined => {
      const guess = optimistic[entityId];
      if (guess !== undefined && !guess.expired) return guess.expected;
      const entity = states.get(entityId);
      if (!entity || NO_READING.has(entity.state)) return undefined;
      return entity.state;
    },
    [optimistic, states]
  );

  const unconfirmed = useCallback(
    (entityId: string): boolean => optimistic[entityId]?.expired === true,
    [optimistic]
  );

  return { run, runMany, displayState, unconfirmed, dialog };
}
