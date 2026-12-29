# Plugin development

Tiedenwerk's plugin system is build-time and single-maintainer-friendly, and
ships one plugin type: a **surface plugin**, which adds a page to the app with
its own nav entry, settings flow, and optional dashboard widget. Provider
plugins (alternative backends for an existing surface) are deferred until a
second concrete provider exists to design against.

**Vehicles** is the reference implementation for a multi-vendor surface;
**Photos** is the smallest complete one. Everything here can be cross-checked
against `webapp/src/plugins/`.

> **Build-time, in-repo, not sandboxed.** Plugins are registered at build time
> and run in the same Next.js bundle with full access to every hook and
> component — the trust model is the same as any other contributor PR. There is
> no runtime loading, no marketplace, no npm-install path, no dynamic
> `import()`. You ship a plugin by forking, adding files under `webapp/src/`,
> and opening a PR.

---

## Read this first: the manifest is not the registration

The `SurfacePlugin` manifest describes your plugin. It does **not**, by itself,
put anything on screen. Tiedenwerk has several hand-kept lists, and a plugin that
is missing from one of them fails in a way nothing catches at build time:

| To get… | Add to | If you skip it |
| --- | --- | --- |
| the plugin to exist at all | `webapp/src/plugins/registry.ts` | Nothing happens anywhere |
| a **nav entry** | `NAV_ITEMS` in `webapp/src/lib/constants.ts` | The entry never appears. `useVisibleNavItems` *filters* `NAV_ITEMS` — it never appends plugin entries — so an href that isn't there can't be shown, whatever your predicate returns |
| a **name on `/settings/plugins`** | `settings.plugins.label.<id>` + `.description.<id>` in `webapp/messages/{en,de,fr,zh}.json` | The switch is labelled **`label.<id>`** — next-intl renders a missing key as the key |
| a **settings entry** | `webapp/src/lib/settings-search/registry.ts`: a `page({ …, menu: true, visibility: { plugin: "<id>" } })` and its name in `SETTINGS_ENTRIES` | Neither the settings menu nor the settings search knows your page. `webapp/e2e/settings-search.spec.ts` fails |
| a **dashboard widget** | a key in `webapp/src/types/widgets.ts`, a row in `WIDGET_CONFIGS` (`webapp/src/app/settings/widgets/page.tsx`) with its copy, and a render line in `webapp/src/app/page.tsx` | A widget nobody can switch on |

`webapp/e2e/plugin-registry-i18n.spec.ts` checks the nav, the plugins-page copy
and the widget switch for every registered plugin, in every language. It
reads the same registry the app does, so your plugin is covered without
touching the test. Every one of those rows was a real defect in the Photos
plugin before that test existed.

### The one manifest field the app does not read

`hasDashboardWidget` is optional, `true` when the plugin has a widget. The
dashboard renders widgets by hand in `webapp/src/app/page.tsx`; only the test
above reads the marker. Don't import the widget into the manifest: the
navigation loads every manifest, so its code would be on every page.

---

## Files you will touch

| File | Purpose | Required |
| --- | --- | --- |
| `webapp/src/plugins/<id>/index.ts` | The `SurfacePlugin` manifest | Yes |
| `webapp/src/plugins/registry.ts` | One import + one array entry | Yes |
| `webapp/src/app/<id>/page.tsx` | The feature page (`/<id>`) | Yes |
| `webapp/src/lib/constants.ts` | `NAV_ITEMS` entry + the icon import | Yes, for a nav entry |
| `webapp/messages/{en,de,fr,zh}.json` | `nav.<id>`, `settings.plugins.label.<id>`, `settings.plugins.description.<id>`, plus your own namespace | Yes |
| `webapp/src/app/settings/<id>/page.tsx` | The settings flow | If it needs configuring |
| `webapp/src/lib/settings-search/registry.ts` | That page's entry in the settings menu and search | If it needs configuring |
| `webapp/src/components/widgets/<id>-widget.tsx` + the widget trio above | Dashboard widget | Optional |
| `webapp/src/plugins/<id>/drivers/` | Multi-vendor surfaces only | Optional |
| `webapp/docker/migrations/NNN_<topic>.sql` | Only if you need your own tables; `NNN` is the next free number | Rare |

Per-family config lives in the `settings` table under a key your plugin owns —
no migration, no `families` column, no `/api/plugins/*`.

---

## Building one

### 1. The manifest — `webapp/src/plugins/<id>/index.ts`

```ts
import { Images } from "lucide-react";
import type { SurfacePlugin } from "../types";
import { usePhotoLibraryCount } from "@/hooks/use-photo-library-count";

export const photosPlugin: SurfacePlugin = {
  id: "photos",
  navItem: { href: "/photos", icon: Images, labelKey: "photos" },

  hasDashboardWidget: true,   // optional

  isNavVisible: (ctx) => {
    if (ctx.ownDataLoading) return "loading";
    return (ctx.ownDataCount ?? 0) > 0;
  },
  useOwnDataCount: usePhotoLibraryCount,
};
```

`labelKey` resolves under the `nav` namespace, so `labelKey: "photos"` needs
`nav.photos` in every message bundle.

`useOwnDataCount` must return `{ count: number | undefined; loading: boolean }`.
If your nav entry doesn't gate on your own row count — always visible, or gated
on `ctx.haConnected` — return `{ count: undefined, loading: false }`.

### 2. Register — `webapp/src/plugins/registry.ts`

```ts
export const PLUGINS: readonly SurfacePlugin[] = [
  vehiclesPlugin,
  myPlugin,   // ← add here
];
```

Array order is the order plugins appear on `/settings/plugins`.

### 3. The nav entry — `webapp/src/lib/constants.ts`

```ts
{ href: "/photos", icon: Images, labelKey: "photos" },
```

The href must match your manifest exactly. This is the step that is easiest to
miss and hardest to notice, because everything else works without it.

### 4. The page — `webapp/src/app/<id>/page.tsx`

`"use client"`, call `useKeyboardShortcuts()` and `useSwipeNavigation()` for
consistency with the rest of the app, render a `<PageHeader>`, and — important
— a graceful empty/unconfigured state. A page that renders blank when nothing
is set up reads as broken.

### 5. Settings, if it needs any

A page under `webapp/src/app/settings/<id>/`, and an entry for it in
`webapp/src/lib/settings-search/registry.ts`: both the settings menu and the
search are drawn from that list. Read and write config with the shared
`useSetting` / `useUpdateSetting` hooks
(`webapp/src/hooks/use-queries.ts`) — don't invent a second
persistence path, and don't give a setting its own query cache. Both are the
same mistake: `useUpdateSetting` invalidates `["settings", familyId, key]`, so
a private cache entry for the same row silently goes stale, and your feature
honours a change once and then ignores it.

### 6. Enable/disable

Handled for you: `/settings/plugins` writes a per-family `enabled_plugins`
blob. Gate your page, widget and any cron-driven work on
`useIsPluginEnabled("<id>")` (`webapp/src/hooks/use-enabled-plugins.ts`).
Plugins are **enabled by default** — a missing key means the manifest's
default, and that is on — so a new plugin appears for existing families without
a migration. A plugin that is an extra rather than part of the board's job sets
`defaultEnabled: false` in its manifest, as Games and Videos do: it stays out of
sight until a family switches it on. Pass the same default when you gate on it,
`useIsPluginEnabled("<id>", false)`; the hook can't read the manifest. A family's
saved choice always wins over the default.

### 7. i18n

Your own namespace for the feature's copy, plus the three shared keys:
`nav.<id>`, `settings.plugins.label.<id>`, `settings.plugins.description.<id>`.

What CI enforces, exactly: `en` is the source of truth, and `de`, `fr` and `zh`
must each have every key it has — one you add to `en` and forget in any of them
fails the build. So do a key that is absent from `en`, an empty string, and a
message whose placeholders differ from the English one. `npm run i18n:check` in
`webapp/` runs the same check. (Only a language marked `community` in
`webapp/src/i18n/locales.ts` may be partial; none of the four is.)

### 8. Dashboard widget (optional)

A component in `webapp/src/components/widgets/<id>-widget.tsx` that takes no
props and fetches its own data. Keep it compact and have it gate itself:
`useIsPluginEnabled("<id>")`, rendering a "discover" card that links to
`/settings/plugins` when disabled — see `plugin-discover-card.tsx` and how
`vehicles-widget.tsx`, `stonks-widget.tsx` and `photos-widget.tsx` use it.

Then the trio from the table above: the `WidgetVisibility` key, the
`WIDGET_CONFIGS` row with its label, description and preview copy, and the
render line in `app/page.tsx`. New widgets default to **off** if they need
setup before they can show anything.

---

## Nav gating

`useVisibleNavItems` (`webapp/src/hooks/use-visible-nav-items.ts`) evaluates
each plugin's predicate on every render, passing a `NavGatingContext`:

```ts
type NavGatingContext = {
  haConnected: boolean;              // HA URL + token saved
  haLoading: boolean;                // HA status query in flight
  ownDataCount: number | undefined;  // from useOwnDataCount
  ownDataLoading: boolean;
};

type NavGatingResult = boolean | "loading";
```

Return `true` to show, `false` to hide, `"loading"` to hide while data is still
in flight — that last one stops the nav flashing items in and out as React
Query resolves.

### The Rules-of-Hooks invariant

`useVisibleNavItems` calls every plugin's `useOwnDataCount` in fixed order on
every render. `PLUGINS` is a module-level, fixed-length `readonly` array, so
that is safe. **Never** make registration conditional at runtime — a feature
flag that adds or removes entries between renders changes the hook-call count
and breaks React. Build-time branching (module-eval `process.env`) is fine.

---

## Drivers within a plugin

Some surfaces support multiple vendors with the same data model but different
entity IDs or API shapes — Vehicles supports `tesla` and `generic-ev`. Each
vendor is a **driver**: a self-contained implementation of
`VehicleDriver<TConfig>` (`webapp/src/plugins/vehicles/drivers/types.ts`)
providing a `Card`, a `ConfigForm`, a `defaultConfig`, an `isConfigured`
predicate and a `displayNameKey`. Drivers live under
`webapp/src/plugins/<id>/drivers/` and register in that plugin's own
`drivers/registry.ts` — adding a vendor touches no other file.

Add a **new plugin**, not a driver, when the surface concept itself differs: a
Robot-Vacuums plugin is not a Vehicles driver.

---

## Registered plugins

`registry.ts` registers ten surface plugins: **Vehicles**, **Energy**,
**Cameras**, **Stonks**, **Pocket Money**, **Photos**, **Media**, **Games**,
**Videos** and **Notes**. Energy, Cameras and Notes existed before they were
plugins and were moved onto the contract later. See
[Plugin-Directory](Plugin-Directory) for what each one does.

---

## Before you open the PR

- `npx tsc --noEmit` passes (lint alone won't catch type errors).
- `npm run lint` is clean — the CI gate.
- `npx playwright test e2e/plugin-registry-i18n.spec.ts` passes: your plugin
  has a nav entry, a name, a description and — if it ships a widget — a switch.
- `npm run i18n:check` passes: `en`, `de`, `fr` and `zh` have the same keys, none of them empty.
- The page and widget have graceful empty, unconfigured and disabled states.
- A `CHANGELOG.md` `[Unreleased]` entry describes the new surface.
- If you added a settings page, `npx playwright test e2e/settings-search.spec.ts`
  passes.
- Your plugin has a row in [Plugin-Directory](Plugin-Directory).
- If you added tables, the migration is `webapp/docker/migrations/NNN_<topic>.sql`
  with the next free number, additive and idempotent (`IF NOT EXISTS`). A file
  anywhere else never runs. See
  [Adding a migration](https://github.com/svenger87/tiedenwerk/blob/main/CONTRIBUTING.md#adding-a-migration).

## Related

- [Plugin-Directory](Plugin-Directory) — the shipped plugins
- [Architecture](Architecture) — where plugins sit in the stack
