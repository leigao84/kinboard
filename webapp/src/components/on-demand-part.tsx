"use client";

import { useEffect, useSyncExternalStore, type ComponentType } from "react";
import type { OnDemandModule } from "@/lib/on-demand";

/*
  Draws a part that is fetched after the first load (lib/on-demand.ts). The
  shell's own parts are in on-demand.tsx; a part that belongs to one feature
  is declared beside it, so that using it does not tie the page to the shell's.
*/

const nothing = () => null;

/** The component once it is loaded; while `wanted`, it is being fetched. */
export function useOnDemand<T>(module: OnDemandModule<T>, wanted: boolean): T | null {
  const loaded = useSyncExternalStore(module.subscribe, module.get, nothing);
  const missing = wanted && !loaded;
  useEffect(() => (missing ? module.need() : undefined), [module, missing]);
  return loaded;
}

/** `Waiting` is drawn until the component is loaded; without one, nothing is. */
export function onDemand<P extends object>(module: OnDemandModule<ComponentType<P>>, Waiting?: ComponentType<P>) {
  return function OnDemand(props: P) {
    const Loaded = useOnDemand(module, true);
    if (Loaded) return <Loaded {...props} />;
    return Waiting ? <Waiting {...props} /> : null;
  };
}

function whenIdle(run: () => void): () => void {
  // Safari has no requestIdleCallback.
  if (typeof window.requestIdleCallback !== "function") {
    const id = setTimeout(run, 2_000);
    return () => clearTimeout(id);
  }
  const id = window.requestIdleCallback(run, { timeout: 5_000 });
  return () => window.cancelIdleCallback(id);
}

export function usePreload(module: OnDemandModule<unknown>, wanted: boolean) {
  useEffect(() => {
    if (!wanted) return;
    let stop: (() => void) | undefined;
    const cancel = whenIdle(() => {
      stop = module.preload();
    });
    return () => {
      cancel();
      stop?.();
    };
  }, [module, wanted]);
}
