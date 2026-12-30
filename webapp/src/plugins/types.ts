import type { LucideIcon } from "lucide-react";
import type { NavGroupKey } from "@/lib/nav-groups";
import type { NavLabelKey } from "@/lib/nav-labels";
import type { SettingsCategory, SettingsSection } from "@/lib/settings-search/registry";

/**
 * v0.1 contract — surface plugins only (net-new pages like Vehicles,
 * future Robot-Vacuums, Garden-Watering). Provider plugins (alternative
 * backends for an existing surface, e.g. ICS as a Calendar provider)
 * are deliberately not modeled until a second concrete provider exists
 * to design against.
 *
 * Plugins are registered at build time in `registry.ts`. Runtime plugin
 * loading is out of scope for v0.1.
 */

/**
 * Inputs available to a plugin's nav-gating predicate. Kept small on
 * purpose — only data the existing `useVisibleNavItems` hook already
 * pulls from React Query is in scope.
 */
export type NavGatingContext = {
  /** True iff the family has Home Assistant URL + access_token saved. */
  haConnected: boolean;
  /** True iff any HA-dependent query is still pending; predicates that
   *  depend on HA should return "loading" to suppress the nav item
   *  (existing pattern: hide rather than flash). */
  haLoading: boolean;
  /** Plugin-owned counter — populated by the plugin's own count hook
   *  via the registry. Vehicles fills this with vehicle row count;
   *  unused plugins return undefined. */
  ownDataCount: number | undefined;
  /** True iff the plugin's own count query is still pending. */
  ownDataLoading: boolean;
};

export type NavGatingResult = boolean | "loading";

/**
 * What a plugin tells the app about itself. The navigation, "All pages", the
 * settings menu, the settings search and Settings → Plugins are built from
 * these, so none of them keeps an icon, a link or a name of its own.
 */
export interface SurfacePlugin {
  /** Stable kebab-case id. */
  id: string;

  /** The plugin's page in the navigation. Its icon stands for the plugin everywhere. */
  navItem: {
    href: `/${string}`;
    icon: LucideIcon;
    /** i18n key under `nav.*`. */
    labelKey: NavLabelKey;
    /** Its place in the navigation, among CORE_PAGES in lib/constants.ts. */
    order: number;
    /** Its place in "All pages": the group, and where in it (lib/nav-groups.ts). */
    overview: { group: NavGroupKey; order: number };
  };

  /** The plugin's page in the settings menu and search, hidden while the
   *  plugin is off. Leave it out when there is nothing to configure. */
  settings?: {
    /** Folder under `src/app/settings/`; the plugin's id if left out. */
    page?: string;
    category: SettingsCategory;
    /** Its place among the plugins of that category. */
    order: number;
    /** Full i18n keys, as in lib/settings-search/registry.ts. */
    labelKey: string;
    descriptionKey: string;
    /** The page's headed sections, for the settings search. */
    sections?: SettingsSection[];
  };

  /** Whether the plugin is on for a family that has never toggled it.
   *  Defaults to true — the "missing key means enabled" rule in
   *  hooks/use-enabled-plugins.ts. A plugin that ships as an optional
   *  extra (games) sets this to false: it stays out of the navigation
   *  and its settings page stays hidden until the family switches it on
   *  under Settings → Plugins. A family's saved choice always wins over
   *  this default, in both directions — a family that already enabled
   *  the plugin keeps it, whatever the default says. */
  defaultEnabled?: boolean;

  /** Set when the plugin has a dashboard widget. A marker, not the
   *  component: the navigation imports every manifest, so a widget named
   *  here would put its code on every page. `src/app/page.tsx` imports and
   *  gates the widget itself, by its `WidgetVisibility` flag. */
  hasDashboardWidget?: boolean;

  /** Predicate evaluated by `useVisibleNavItems`. */
  isNavVisible: (ctx: NavGatingContext) => NavGatingResult;

  /** Hook the registry calls (from `useVisibleNavItems`) to populate
   *  `ownDataCount` / `ownDataLoading` for this plugin's nav-gating
   *  predicate. Plugins without their own data return
   *  `{ count: undefined, loading: false }`.
   *
   *  INVARIANT — Rules of Hooks: implementations MUST be unconditional
   *  hooks. The registry's `PLUGINS` array is module-level and
   *  fixed-length, so iterating it inside `useVisibleNavItems` is safe.
   *  Do NOT introduce conditional plugin registration (e.g. feature
   *  flags that evaluate at runtime to add/remove entries from PLUGINS)
   *  — that would change the hook call count between renders and break
   *  the rules. Static-build feature flags that branch at module-eval
   *  time (e.g. process.env at build) are fine.
   */
  useOwnDataCount: () => { count: number | undefined; loading: boolean };
}
