"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { rememberNext } from "@/lib/page-memory";

/**
 * Asks before a page with unsaved changes is left inside the app, which
 * `beforeunload` never hears of: a tapped link and the browser's Back button.
 * While `on`, either is held back and `asking` turns true; `leave` then goes
 * where it was headed, `stay` forgets it.
 *
 * Both come before the app's own listeners: the click in the capture phase, as
 * a Link does nothing once its click is prevented, the step back through
 * instrumentation-client.ts, so the router never sees it. The address has
 * changed by then, so this page is put back on top.
 */
export function useLeaveGuard(on: boolean) {
  const router = useRouter();
  const [target, setTarget] = useState<{ href: string; sayHow: () => void } | "back" | null>(null);
  const leaving = useRef(false);

  useEffect(() => {
    if (!on) return;
    const { pathname, href } = window.location;
    const state: unknown = window.history.state;
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
      const url = new URL(link.href, href);
      // Another site is a real page load: beforeunload asks.
      if (url.origin !== window.location.origin || url.pathname === pathname) return;
      e.preventDefault();
      setTarget({ href: `${url.pathname}${url.search}${url.hash}`, sayHow: rememberNext() });
    };
    const onPopState = (e: PopStateEvent) => {
      if (leaving.current || window.location.pathname === pathname) return;
      e.stopImmediatePropagation();
      window.history.pushState(state, "", href);
      setTarget("back");
    };
    document.addEventListener("click", onClick, true);
    window.__holdBack = onPopState;
    return () => {
      document.removeEventListener("click", onClick, true);
      window.__holdBack = undefined;
    };
  }, [on]);

  const stay = useCallback(() => setTarget(null), []);
  const leave = useCallback(() => {
    if (!target) return;
    leaving.current = true;
    setTarget(null);
    if (target === "back") window.history.back();
    else {
      target.sayHow();
      router.push(target.href);
    }
  }, [target, router]);

  return { asking: target !== null, stay, leave };
}
