/**
 * A hold on the screensaver and on a wall screen's walk back to Home
 * (shell-extras.tsx), for something a person follows without touching the
 * screen. A count, not a flag, so two holders cannot release each other's.
 */
export interface ScreenHold {
  /** Takes a hold; call the returned function once to let go (a second call does nothing). */
  hold: () => () => void;
  held: () => boolean;
  subscribe: (listener: () => void) => () => void;
}

export function createScreenHold(): ScreenHold {
  let holds = 0;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of listeners) listener();
  };

  return {
    hold() {
      holds++;
      emit();
      let released = false;
      return () => {
        if (released) return;
        released = true;
        holds = Math.max(0, holds - 1);
        emit();
      };
    },
    held: () => holds > 0,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
