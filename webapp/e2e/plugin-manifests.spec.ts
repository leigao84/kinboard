import { expect, test } from "@playwright/test";
import { NAV_ITEMS } from "../src/lib/constants";
import { NAV_GROUPS } from "../src/lib/nav-groups";
import { SETTINGS_ENTRIES } from "../src/lib/settings-search/registry";
import { PLUGINS } from "../src/plugins/registry";
import { reach } from "./helpers/import-graph";

/**
 * The navigation, "All pages" and the settings menu are put together from the
 * core's own pages and the plugins' manifests. These tables are what a family
 * sees: an order, an icon or a link that changes by accident fails here, and
 * one that changes on purpose is changed here too.
 */
const iconName = (icon: object) => (icon as { displayName?: string }).displayName;

const NAVIGATION = [
  ["/", "home", "House"],
  ["/calendar", "calendar", "CalendarDays"],
  ["/schedule", "schedule", "GraduationCap"],
  ["/todos", "todos", "SquareCheckBig"],
  ["/rewards", "rewards", "Gift"],
  ["/shopping", "shopping", "ShoppingCart"],
  ["/recipes", "recipes", "ChefHat"],
  ["/meals", "meals", "UtensilsCrossed"],
  ["/birthdays", "birthdays", "Cake"],
  ["/notes", "notes", "StickyNote"],
  ["/home-automation", "homeAutomation", "Plug"],
  ["/energy", "energy", "Zap"],
  ["/vehicles", "vehicles", "Car"],
  ["/stonks", "stonks", "ChartLine"],
  ["/pocket-money", "pocketMoney", "PiggyBank"],
  ["/cameras", "cameras", "Video"],
  ["/photos", "photos", "Images"],
  ["/media", "media", "Music"],
  ["/games", "games", "Gamepad2"],
  ["/videos", "videos", "Clapperboard"],
  ["/news", "news", "Newspaper"],
  ["/settings", "settings", "Settings"],
];

const ALL_PAGES = {
  family: ["/calendar", "/todos", "/schedule", "/birthdays", "/notes", "/pocket-money", "/rewards"],
  kitchen: ["/shopping", "/meals", "/recipes"],
  house: ["/home-automation", "/energy", "/vehicles", "/cameras"],
  leisure: ["/photos", "/media", "/games", "/videos", "/news", "/stonks"],
};

/** Plugin, page, category, name, description, icon. */
const SETTINGS_PAGES = [
  ["pocket-money", "/settings/pocket-money", "family", "settings.itemPocketMoneyLabel", "settings.itemPocketMoneyDescription", "PiggyBank"],
  ["notes", "/settings/notes", "board", "settings.itemNoteLabel", "settings.itemNoteDescription", "StickyNote"],
  ["media", "/settings/media-players", "connections", "media.settingsTitle", "media.settingsDescription", "Music"],
  ["cameras", "/settings/cameras", "connections", "settings.itemCamerasLabel", "settings.itemCamerasDescription", "Video"],
  ["energy", "/settings/energy", "connections", "settings.itemEnergyLabel", "settings.itemEnergyDescription", "Zap"],
  ["vehicles", "/settings/vehicles", "connections", "settings.itemVehiclesLabel", "settings.itemVehiclesDescription", "Car"],
  ["stonks", "/settings/stonks", "connections", "settings.itemStonksLabel", "settings.itemStonksDescription", "ChartLine"],
  ["games", "/settings/games", "connections", "settings.itemGamesLabel", "settings.itemGamesDescription", "Gamepad2"],
  ["videos", "/settings/videos", "connections", "settings.itemVideosLabel", "settings.itemVideosDescription", "Clapperboard"],
];

/** Plugin, section, its heading and description. */
const SETTINGS_SECTIONS = [
  ["stonks", "stonks.add-symbol", "settings.stonks.addHeading", undefined],
  ["stonks", "stonks.watchlist", "settings.stonks.watchlistHeading", undefined],
  ["games", "games.library", "settings.games.libraryHeading", "settings.games.libraryHint"],
  ["videos", "videos.services", "settings.videos.servicesHeading", undefined],
  ["notes", "notes.style", "settings.notes.styleTitle", undefined],
  ["notes", "notes.paper", "settings.notes.paperTitle", undefined],
  ["pocket-money", "pocket-money.currency", "settings.pocketMoney.currencyLabel", undefined],
];

test("the navigation has these pages, names and icons, in this order", () => {
  expect(NAV_ITEMS.map((item) => [item.href, item.labelKey, iconName(item.icon)])).toEqual(NAVIGATION);
});

test('"All pages" has these groups, in this order', () => {
  expect(Object.fromEntries(NAV_GROUPS.map((group) => [group.key, group.hrefs]))).toEqual(ALL_PAGES);
});

test("the settings menu and search have these plugin pages and sections, each hidden with its plugin", () => {
  const ofPlugins = SETTINGS_ENTRIES.filter((e) => e.visibility?.plugin);
  const pages = ofPlugins.filter((e) => e.menu);
  expect(pages.map((e) => [e.visibility?.plugin, e.href, e.category, e.labelKey, e.descriptionKey, iconName(e.icon)])).toEqual(SETTINGS_PAGES);
  const sections = ofPlugins.filter((e) => e.anchor);
  expect(sections.map((e) => [e.visibility?.plugin, e.id, e.labelKey, e.descriptionKey])).toEqual(SETTINGS_SECTIONS);
  expect(pages.length + sections.length).toBe(ofPlugins.length);
});

test("Settings → Photos stays when the Photos plugin is off: the screensaver needs its source", () => {
  const photos = SETTINGS_ENTRIES.find((e) => e.id === "photos");
  expect(photos).toMatchObject({ href: "/settings/photos", menu: true });
  expect(photos?.visibility).toBeUndefined();
});

test("ids and links are unique, and no two pages want the same place", () => {
  const unique = (values: unknown[], what: string) => expect(new Set(values).size, what).toBe(values.length);
  unique(PLUGINS.map((p) => p.id), "plugin ids");
  unique(NAV_ITEMS.map((item) => item.href), "links in the navigation");
  unique(NAV_ITEMS.map((item) => item.order), "places in the navigation");
  unique(PLUGINS.map((p) => `${p.navItem.overview.group} ${p.navItem.overview.order}`), 'places in "All pages"');
  unique(PLUGINS.flatMap((p) => (p.settings ? [`${p.settings.category} ${p.settings.order}`] : [])), "places in the settings menu");
});

test("a manifest brings no page, component or chart along: every page with the navigation loads all of them", () => {
  const { files, packages } = reach("src/plugins/registry.ts");
  expect(files).toContain("src/plugins/vehicles/index.ts");
  expect(files.filter((file) => file.endsWith(".tsx") || file.startsWith("src/app/"))).toEqual([]);
  // These build their lists from the manifests while they load, so a way back to one of them is a circle.
  for (const list of ["src/lib/constants.ts", "src/lib/nav-groups.ts", "src/lib/settings-search/registry.ts"]) expect(files).not.toContain(list);
  for (const chart of ["recharts", "lightweight-charts"]) expect(packages).not.toContain(chart);
});
