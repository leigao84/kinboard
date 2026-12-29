/*
  Which parts of the shell a path goes without. On their own because every
  page's first load needs them, and lib/constants.ts brings every page's
  icon and the settings search along.
*/

/**
 * Paths where the bottom navigation should not be rendered.
 *
 * `/einkaufen` is the Shopping PWA's `start_url` + `scope` (see
 * `/manifest-shopping.json`) AND the kiosk-optimized offline-first
 * shopping surface — leaner UI built on `useOfflineShopping`, intended
 * to be what users see when launching the installed Shopping PWA.
 * That standalone-PWA experience deliberately hides the nav (kiosk
 * mode — there's nowhere else to go inside the dedicated Shopping app).
 *
 * `/shopping` is the full-featured desktop shopping page reached via
 * the bottom-nav "Shopping" button. It MUST keep the nav — hiding it
 * on the page that's the nav's own target traps users without a way
 * out (no back button on a kiosk).
 */
export const NO_NAV_PATHS = ["/join", "/einkaufen", "/setup"] as const;

/**
 * True when the given pathname matches any NO_NAV_PATHS entry exactly,
 * or is a child route of one (e.g. "/setup/people" matches "/setup").
 * The trailing-slash check prevents accidental matches on paths that
 * share a prefix but aren't children (e.g. "/joiner" wouldn't match "/join").
 */
/**
 * Routes where the screensaver must not take over. It is a superset of
 * NO_NAV_PATHS — those two lists are deliberately separate, because adding a
 * path here must not also strip its navigation.
 *
 * `/settings` is here because the PIN prompt lives under it: standing at the
 * pad without touching the screen let the idle timer run out and the
 * screensaver covered the prompt mid-entry, which reads as the prompt timing
 * out on you. Settings is an actively-used surface anyway.
 *
 * `/games` is here because a game is an actively used surface: a long
 * think over a puzzle, without a tap, reads as nobody at the screen
 * and the screensaver would cover the game mid-play.
 */
export const SCREENSAVER_SKIP_PATHS = [...NO_NAV_PATHS, "/settings", "/games"] as const;

export function isScreensaverSkipPath(pathname: string): boolean {
  return SCREENSAVER_SKIP_PATHS.some(
    (p) => pathname === p || pathname.startsWith(p + "/"),
  );
}

/**
 * Routes without the live safety banner (components/home-assistant/
 * safety-banner.tsx): joining and setting up, where there is no family yet to
 * have a detector. Deliberately not SCREENSAVER_SKIP_PATHS: Settings, a game
 * and the shopping app skip the screensaver because somebody is using them,
 * and that is exactly when a smoke alarm must be seen.
 */
export const SAFETY_BANNER_SKIP_PATHS = ["/join", "/setup"] as const;

export function isSafetyBannerSkipPath(pathname: string): boolean {
  return SAFETY_BANNER_SKIP_PATHS.some(
    (p) => pathname === p || pathname.startsWith(p + "/"),
  );
}

/** The shopping app, which has to go on working in a shop without reception. */
export function isOfflineShoppingPath(pathname: string): boolean {
  return pathname === "/einkaufen" || pathname.startsWith("/einkaufen/");
}

export function isNoNavPath(pathname: string): boolean {
  return NO_NAV_PATHS.some(
    (p) => pathname === p || pathname.startsWith(p + "/"),
  );
}
