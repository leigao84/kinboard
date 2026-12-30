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

## Read this first: what the manifest does, and what it doesn't

Your plugin is described once, in its `SurfacePlugin` manifest, and listed once,
in `webapp/src/plugins/registry.ts`. From that one entry the app draws:

| Where | From the manifest |
| --- | --- |
| the navigation bar and Settings → Navigation | `navItem`: link, icon, name, `order` |
| "All pages" | `navItem.overview`: group and place in it |
| the settings menu and the settings search | `settings`: category, `order`, name, description, sections, under the same icon |
| Settings → Plugins, with its switch | `id`, the icon, `defaultEnabled` |

Two things are not in it:

| To get… | Add to | If you skip it |
| --- | --- | --- |
| **texts** | `webapp/messages/{en,de,fr,zh}.json`, see [i18n](#6-i18n) | next-intl shows a missing key as the key. The checks below fail |
| a **dashboard widget** | a key in `webapp/src/types/widgets.ts`, a row in `WIDGET_CONFIGS` (`webapp/src/app/settings/widgets/page.tsx`) with its copy, and a render line in `webapp/src/app/page.tsx` | A widget nobody can switch on |

Three specs check it. `webapp/e2e/plugin-registry-i18n.spec.ts` looks for every
registered plugin's texts, in every language, and for its widget's switch.
`webapp/e2e/settings-search.spec.ts` wants a page, a name and search words
behind every settings entry. `webapp/e2e/plugin-manifests.spec.ts` holds the
navigation, "All pages" and the plugins' settings pages as a family sees them:
add your plugin's lines there, so that nothing moves by accident. A settings
page also goes into both lists of the menu test in `settings-search.spec.ts`:
`approved`, under its category, and `before`.

### What a manifest must not import

Every page with the navigation loads every manifest. Import your page, a
widget or a chart there, and its code is on every page. A hook that counts your
rows is fine. `plugin-manifests.spec.ts` refuses the rest. This is also why
`hasDashboardWidget` is only a marker (`true` when there is a widget): the
dashboard renders widgets by hand in `webapp/src/app/page.tsx`.

---

## Files you will touch

| File | Purpose | Required |
| --- | --- | --- |
| `webapp/src/plugins/<id>/index.ts` | The `SurfacePlugin` manifest | Yes |
| `webapp/src/plugins/registry.ts` | One import + one array entry | Yes |
| `webapp/src/app/<id>/page.tsx` | The feature page (`/<id>`) | Yes |
| `webapp/messages/{en,de,fr,zh}.json` | `nav.<id>`, `settings.plugins.label.<id>`, `settings.plugins.description.<id>`, plus your own namespace | Yes |
| `webapp/src/app/settings/<id>/page.tsx` | The settings flow | If it needs configuring |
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
  navItem: {
    href: "/photos",
    icon: Images,
    labelKey: "photos",
    order: 160,
    overview: { group: "leisure", order: 10 },
  },

  hasDashboardWidget: true,   // optional

  isNavVisible: (ctx) => {
    if (ctx.ownDataLoading) return "loading";
    return (ctx.ownDataCount ?? 0) > 0;
  },
  useOwnDataCount: usePhotoLibraryCount,
};
```

`labelKey` resolves under the `nav` namespace, so `labelKey: "photos"` needs
`nav.photos` in every message bundle. A name that isn't in `en.json` doesn't
compile.

`order` is the plugin's place among all pages of the navigation; the core pages'
numbers are in `CORE_PAGES` (`webapp/src/lib/constants.ts`), with gaps between
them. `overview.order` is the place within the group, beside the core pages in
`webapp/src/lib/nav-groups.ts`. Pick free numbers.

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

Array order is the order plugins appear on `/settings/plugins`. This one entry
puts the plugin into every list above.

### 3. The page — `webapp/src/app/<id>/page.tsx`

`"use client"`, call `useKeyboardShortcuts()` and `useSwipeNavigation()` for
consistency with the rest of the app, render a `<PageHeader>`, and — important
— a graceful empty/unconfigured state. A page that renders blank when nothing
is set up reads as broken.

### 4. Settings, if it needs any

A page under `webapp/src/app/settings/<id>/`, and `settings` in the manifest:

```ts
settings: {
  category: "connections",          // the group in the settings menu
  order: 50,                        // among the plugins of that category
  labelKey: "settings.itemStonksLabel",
  descriptionKey: "settings.itemStonksDescription",
  sections: [                       // headed sections, found by the search
    { anchor: "watchlist", labelKey: "settings.stonks.watchlistHeading" },
  ],
},
```

The menu and the search show it under the plugin's icon, and hide it while the
plugin is off. Each section's heading carries `data-setting="<anchor>"` on the
page. If the folder isn't called like the plugin, name it with `page`, as Media
does (`media-players`). Read and write config with the shared
`useSetting` / `useUpdateSetting` hooks
(`webapp/src/hooks/use-queries.ts`) — don't invent a second
persistence path, and don't give a setting its own query cache. Both are the
same mistake: `useUpdateSetting` invalidates `["settings", familyId, key]`, so
a private cache entry for the same row silently goes stale, and your feature
honours a change once and then ignores it.

### 5. Enable/disable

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

### 6. i18n

Your own namespace for the feature's copy, plus the three shared keys:
`nav.<id>`, `settings.plugins.label.<id>`, `settings.plugins.description.<id>`.
A settings page adds its name and description, and the words people may search
for, separated by commas: `settingsSearch.keywords.<page>`, and
`settingsSearch.keywords.<page>_<anchor>` for a section.

What CI enforces, exactly: `en` is the source of truth, and `de`, `fr` and `zh`
must each have every key it has — one you add to `en` and forget in any of them
fails the build. So do a key that is absent from `en`, an empty string, and a
message whose placeholders differ from the English one. `npm run i18n:check` in
`webapp/` runs the same check. (Only a language marked `community` in
`webapp/src/i18n/locales.ts` may be partial; none of the four is.)

### 7. Dashboard widget (optional)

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
- `npx playwright test --project=unit plugin-registry-i18n plugin-manifests settings-search.spec`
  passes: your plugin has a name and a description everywhere, a place of its
  own in every list, and — if it ships a widget — a switch.
- `npm run i18n:check` passes: `en`, `de`, `fr` and `zh` have the same keys, none of them empty.
- The page and widget have graceful empty, unconfigured and disabled states.
- A `CHANGELOG.md` `[Unreleased]` entry describes the new surface.
- Your plugin has a row in [Plugin-Directory](Plugin-Directory).
- If you added tables, the migration is `webapp/docker/migrations/NNN_<topic>.sql`
  with the next free number, additive and idempotent (`IF NOT EXISTS`). A file
  anywhere else never runs. See
  [Adding a migration](https://github.com/svenger87/tiedenwerk/blob/main/CONTRIBUTING.md#adding-a-migration).

## Related

- [Plugin-Directory](Plugin-Directory) — the shipped plugins
- [Architecture](Architecture) — where plugins sit in the stack
