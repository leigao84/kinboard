/**
 * Which translations a page carries. They are part of every document, so the
 * root layout sends only what the shell and the everyday pages use. The rest,
 * more than half of a language file and most of it Settings, comes with the
 * layout of the part of the app that uses it (message-scope.tsx).
 *
 * A path is a namespace ("setup") or anything below one
 * ("settings.photos"). e2e/message-scopes.spec.ts reads the translations each
 * page's code can ask for and fails, naming the file, when a page is not sent
 * one of them: add the path to that page's scope, or to ROOT_EXTRAS when it is
 * used in the shell or on Home.
 */
type Messages = Record<string, unknown>;

/** Not in the root layout. (pwaManifest is only read on the server.) */
const SCOPED = ["settings", "settingsSearch", "setup", "games", "oauthConsent", "catalogue", "birthdays", "videos", "pwaManifest"] as const;

/** …except these, which the shell or an everyday page shows. */
const ROOT_EXTRAS = [
  "settings.layoutBackLabel",
  "settings.desktopKioskNeedsCage",
  "settings.notifications.desktopTrayOpen",
  "settings.notifications.desktopTrayQuit",
  "settings.notifications.desktopBackgroundToast",
  "settings.stonks.nicknameLabel",
  "settings.stonks.colorLabel",
  "setup.checklist",
  // The queue of a player is put in order on Home as well as on the Media page.
  "catalogue.reorder",
] as const;

/** What each part of the app adds, by its folder in src/app. */
export const MESSAGE_SCOPES = {
  // oauthConsent: the token form says what each permission allows in the consent page's words.
  settings: ["settings", "settingsSearch", "setup", "games", "oauthConsent", "catalogue"],
  setup: ["setup", "settings"],
  games: ["games"],
  oauth: ["oauthConsent"],
  birthdays: ["birthdays"],
  videos: ["videos"],
  photos: ["settings.photos"],
  // Their drivers hold the page and the settings form in one file.
  cameras: ["settings.cameras"],
  energy: ["settings.homeassistantEnergy"],
} as const satisfies Record<string, readonly string[]>;

export type MessageScopeName = keyof typeof MESSAGE_SCOPES;

function pick(messages: Messages, paths: readonly string[]): Messages {
  const out: Messages = {};
  for (const path of paths) {
    const keys = path.split(".");
    const last = keys.pop()!;
    let from: Messages | undefined = messages;
    for (const key of keys) from = from?.[key] as Messages | undefined;
    if (from?.[last] === undefined) continue;
    let to = out;
    for (const key of keys) to = (to[key] ??= {}) as Messages;
    to[last] = from[last];
  }
  return out;
}

/** The translations every page gets. */
export function rootMessages(messages: Messages): Messages {
  const shared = Object.keys(messages).filter((namespace) => !(SCOPED as readonly string[]).includes(namespace));
  return pick(messages, [...shared, ...ROOT_EXTRAS]);
}

/** What `scope` adds to them. */
export function scopeMessages(messages: Messages, scope: MessageScopeName): Messages {
  return pick(messages, MESSAGE_SCOPES[scope]);
}
