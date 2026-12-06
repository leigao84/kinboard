"use client";

import { useState } from "react";

/** A form's working copy of a saved value; see useDraft. */
export interface Draft<D> {
  /** What the form shows: the saved value, or the edit made on top of it. */
  value: D;
  /** True from the first edit until `settle` or `reset`. */
  dirty: boolean;
  /** An edit. It is kept, whatever the saved value does, until `settle` or `reset`. */
  set: (next: D | ((prev: D) => D)) => void;
  /**
   * After a save: the form keeps showing what was saved and follows the saved
   * value again from its next change, so a refetch that has not landed yet
   * does not flash the old value back.
   */
  settle: () => void;
  /** Drops the edit and shows the saved value as it is now. */
  reset: () => void;
}

/**
 * A form's working copy of a saved value (#713), in place of
 * `useEffect(() => setValue(saved), [saved])`. That effect rendered every form
 * twice and copied each refetch over the form, so a window focus or another
 * device's save threw away what someone was in the middle of typing.
 *
 * Here the copy follows `source` while nobody is editing: a new `source`
 * (compared by identity; query data keeps its identity while unchanged) is run
 * through `toDraft` during render; `toDraft` reads its argument and nothing
 * else, as `reset` may call one from an earlier render. Once edited, the edit
 * stays until `settle` (after a save) or `reset`. Switching to another record
 * is not this hook's job: key the form by the record's id, or refill it when
 * the id changes.
 */
export function useDraft<S, D>(source: S, toDraft: (source: S) => D): Draft<D> {
  const [state, setState] = useState(() => ({ source, value: toDraft(source), dirty: false }));
  let current = state;
  if (!Object.is(source, state.source)) {
    // React's "adjust state when a prop changes": set during render, and the
    // render is redone at once with the new state before anything is shown.
    current = state.dirty ? { ...state, source } : { source, value: toDraft(source), dirty: false };
    setState(current);
  }
  return {
    value: current.value,
    dirty: current.dirty,
    set: (next) =>
      setState((s) => ({
        ...s,
        value: typeof next === "function" ? (next as (prev: D) => D)(s.value) : next,
        dirty: true,
      })),
    settle: () => setState((s) => ({ ...s, dirty: false })),
    reset: () => setState((s) => ({ ...s, value: toDraft(s.source), dirty: false })),
  };
}
