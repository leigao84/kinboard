import { isNewerVersion } from "@/lib/version-order";

/**
 * Which version of the desktop app a device runs, kept in the device row's
 * `user_agent`: the browser engine's own text and, behind it,
 * ` TiedenwerkDesktop/1.52.0`. When its last update did not work, the version
 * that was meant to come follows: ` TiedenwerkDesktop/1.52.0 (update 1.53.0
 * failed)`. The page writes it (DesktopBridgeProvider),
 * because the app's webview sends the engine's user agent and signing in
 * stores only that.
 */
const VERSION = "[0-9][0-9A-Za-z.+-]{0,39}";
const PRODUCT = new RegExp(` TiedenwerkDesktop/(${VERSION})(?: \\(update (${VERSION}) failed\\))?$`);

export function desktopAppVersion(userAgent: string | null | undefined): string | null {
  return userAgent?.match(PRODUCT)?.[1] ?? null;
}

/** The version the app's last update failed to bring, or null: none failed, or the app has it by now. */
export function failedDesktopUpdate(userAgent: string | null | undefined): string | null {
  const [, running, failed] = userAgent?.match(PRODUCT) ?? [];
  return failed && isNewerVersion(failed, running) ? failed : null;
}

/**
 * The user agent to store for a device running the app at `version`, and what
 * the app says about an update that failed (left out when it is no version).
 */
export function withDesktopAppVersion(engine: string, version: string, failed?: string | null): string {
  const note = failed && new RegExp(`^${VERSION}$`).test(failed) && isNewerVersion(failed, version) ? ` (update ${failed} failed)` : "";
  return `${engine.replace(PRODUCT, "")} TiedenwerkDesktop/${version}${note}`;
}

/**
 * The newer release a device's app does not have yet, or null: none known, or
 * the app is up to date. `latest` is the newest stable release's tag, the one
 * the app itself updates to.
 */
export function missedDesktopRelease(app: string, latest: string | null | undefined): string | null {
  return latest && isNewerVersion(latest, app) ? latest.replace(/^v/i, "") : null;
}
