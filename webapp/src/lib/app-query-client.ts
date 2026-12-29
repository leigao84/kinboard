import { MutationCache, QueryClient, type MutationOptions } from "@tanstack/react-query";
import { freshFor } from "@/lib/realtime/feed-state";
import { isSettingsPath } from "@/lib/pin-session";
import { SettingNotReadError } from "@/lib/setting-read";

/** The `meta` of a mutation whose failure the app says in a toast. */
export const ANNOUNCE_FAILURE = { announceFailure: true } as const;

/**
 * The app's query client. Three rules for saving, kept here so that every page
 * has them:
 *
 * - A save refused because the setting was never read (lib/setting-read.ts)
 *   says why, whatever the page itself does with the error.
 * - A save whose caller does nothing with a failure (a switch that flips back
 *   on its own) says that it failed, when its mutation asks for it with
 *   `meta: ANNOUNCE_FAILURE`. Said here and not at the switch: the page may be
 *   gone by the time the answer comes. Callers with a message of their own
 *   leave it out, or there would be two.
 * - In Settings a save made offline fails at once. React Query would hold it
 *   until the network returns: the form sits on "Saving…" with no message and
 *   the change goes out later, possibly after the person gave up on it.
 *   Elsewhere that default stays.
 */
export class AppQueryClient extends QueryClient {
  constructor(onSettingNotRead: () => void, onSaveFailed: () => void) {
    super({
      mutationCache: new MutationCache({
        onError: (error, _variables, _context, mutation) => {
          if (error instanceof SettingNotReadError) onSettingNotRead();
          // For a missing PIN the page asks for it.
          else if (mutation.meta?.announceFailure && error.message !== "pin_required") onSaveFailed();
        },
      }),
      defaultOptions: {
        queries: {
          staleTime: freshFor,
          gcTime: 5 * 60 * 1000, // Garbage collect after 5 min
          refetchOnWindowFocus: true,
        },
      },
    });
  }

  override defaultMutationOptions<T extends MutationOptions<any, any, any, any>>(options?: T): T {
    const defaulted = super.defaultMutationOptions(options);
    if (defaulted.networkMode !== undefined) return defaulted;
    if (typeof window === "undefined" || !isSettingsPath(window.location.pathname)) return defaulted;
    return { ...defaulted, networkMode: "always" };
  }
}
