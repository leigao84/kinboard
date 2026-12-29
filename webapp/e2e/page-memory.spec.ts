import { expect, test } from "@playwright/test";
import { arriveAt, forgetPages, goBackTo, isOneStepBack, openAfresh, rememberNext, resetPageMemory, resolveVisit, watchPage, type PageVisit } from "../src/lib/page-memory";

/**
 * Which page the way back leads to (lib/page-memory.ts), on its own: the
 * browser's half (scrolling, Back, the arrow) is page-memory-ui.spec.ts.
 */
const location = { pathname: "/", search: "", hash: "", href: "http://x/" };
const history = { length: 1 };
const saved: Record<string, unknown> = {};

test.beforeEach(() => {
  resetPageMemory();
  history.length = 1;
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const stubs = {
    window: { ...on, location, history, scrollY: 0, scrollTo: () => {} },
    document: { ...on, querySelectorAll: () => [] },
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
  };
  for (const [name, value] of Object.entries(stubs)) {
    saved[name] = (globalThis as Record<string, unknown>)[name];
    (globalThis as Record<string, unknown>)[name] = value;
  }
  watchPage();
});
test.afterEach(() => Object.assign(globalThis, saved));

/** What the router does: the address first, then the page. */
function show(path: string): PageVisit {
  [location.pathname, location.search] = [path.split("?")[0], path.includes("?") ? `?${path.split("?")[1]}` : ""];
  const arrival = resolveVisit(location.pathname);
  // React may ask twice before the page is on screen.
  expect(resolveVisit(location.pathname).visit.from).toBe(arrival.visit.from);
  arriveAt(arrival);
  return arrival.visit;
}
const go = (path: string) => {
  history.length++;
  return show(path);
};
/** The arrow, when it is a link, and a page that is done: both say so first. */
const goBack = (path: string) => {
  goBackTo(path);
  return go(path);
};
const back = (path: string) => {
  [location.pathname, location.search] = [path.split("?")[0], path.includes("?") ? `?${path.split("?")[1]}` : ""];
  (globalThis as unknown as { window: Window }).window.__steppedBack!();
  return show(path);
};

test("a page leads back to the one it was opened from, with its address", () => {
  show("/calendar?date=2026-12-14");
  const todos = go("/todos");
  expect(todos.from?.href).toBe("/calendar?date=2026-12-14");
  expect(isOneStepBack(todos)).toBe(true);
});

test("coming back finds the same visit, by the app's way back and by the browser's Back", () => {
  const list = show("/recipes");
  list.kept.set("query", "suppe");
  go("/recipes/1");
  expect(goBack("/recipes")).toBe(list);
  go("/recipes/2");
  const again = back("/recipes");
  expect(again).toBe(list);
  expect(again.kept.get("query")).toBe("suppe");
});

test("a sent form is not a place to come back to", () => {
  const list = show("/recipes");
  const recipe = go("/recipes/1");
  go("/recipes/1/edit");
  expect(goBack("/recipes/1")).toBe(recipe);
  expect(recipe.from).toBe(list);
  // The form lies between them in the browser's history now: the arrow is a link again.
  expect(isOneStepBack(recipe)).toBe(false);
  go("/recipes/new");
  expect(go("/recipes/3").from).toBe(recipe);
});

test("a page opened through the bar starts afresh and leads Home", () => {
  const list = show("/recipes");
  list.kept.set("query", "suppe");
  go("/todos");
  openAfresh("/recipes");
  const fresh = go("/recipes");
  expect(fresh).not.toBe(list);
  expect(fresh.from).toBeNull();
  expect(fresh.kept.size).toBe(0);
});

test("a link to a page that was open before opens it anew", () => {
  show("/");
  const calendar = go("/calendar");
  calendar.kept.set("date", "February");
  const home = goBack("/");
  const day = go("/calendar?date=2027-01-05");
  expect(day.kept.size).toBe(0);
  expect(day.from).toBe(home);
  // Each of the two is still there for the browser's Back, told apart by its address.
  day.kept.set("date", "January");
  go("/todos");
  expect(back("/calendar?date=2027-01-05")).toBe(day);
  expect(back("/")).toBe(home);
  expect(back("/calendar")).toBe(calendar);
});

test("a way back to a page nobody came from does not lead back here", () => {
  show("/settings/news");
  expect(goBack("/settings").from).toBeNull();
});

test("a page left only after a question is opened the way it was asked for", () => {
  const list = show("/recipes");
  go("/recipes/1");
  goBackTo("/recipes");
  const sayHow = rememberNext();
  // The answer in the dialog is a tap of its own.
  openAfresh("/recipes/1");
  sayHow();
  expect(go("/recipes")).toBe(list);
});

test("links from page to page do not pile up for ever", () => {
  show("/recipes");
  for (let i = 0; i < 100; i++) go(i % 2 ? "/recipes" : "/meals");
  let steps = 0;
  for (let v: PageVisit | null = go("/todos"); v; v = v.from) steps++;
  expect(steps).toBeLessThanOrEqual(30);
});

test("a late frame does not pull somebody back who has scrolled on", async () => {
  const frames: FrameRequestCallback[] = [];
  const here = globalThis as unknown as { window: { scrollY: number; scrollTo: (to: { top: number }) => void }; requestAnimationFrame: unknown };
  here.requestAnimationFrame = (run: FrameRequestCallback) => frames.push(run);
  const at = here.window;
  at.scrollTo = ({ top }) => void (at.scrollY = top);

  const list = show("/recipes");
  list.y = 1419;
  go("/recipes/1");
  at.scrollY = 0;
  goBack("/recipes");
  expect(at.scrollY).toBe(1419);
  // The router scrolls to the top as well: put right in the next frame.
  at.scrollY = 0;
  frames.pop()!(0);
  expect(at.scrollY).toBe(1419);
  await new Promise((resolve) => setTimeout(resolve, 150));
  at.scrollY = 1795;
  frames.pop()!(0);
  expect(at.scrollY).toBe(1795);
  expect(list.y).toBe(1795);
  expect(frames).toEqual([]);
});

test("setup, joining and the shopping app keep their own ways out", () => {
  show("/setup/done");
  expect(go("/settings/weather").from).toBeNull();
});

test("a wall screen that went Home by itself has forgotten every page", () => {
  const list = show("/recipes");
  go("/recipes/1");
  forgetPages();
  expect(go("/").from).toBeNull();
  expect(back("/recipes")).not.toBe(list);
});

test("a step back within a page, such as closing a sheet, is not a page change", () => {
  show("/calendar");
  (globalThis as unknown as { window: Window }).window.__steppedBack!();
  expect(go("/todos").from?.path).toBe("/calendar");
});

test("the browser's history is only trusted while its length can be read", () => {
  show("/recipes");
  history.length = 49;
  expect(isOneStepBack(go("/recipes/1"))).toBe(false);
});
