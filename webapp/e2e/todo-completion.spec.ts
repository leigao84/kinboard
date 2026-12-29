import { test, expect } from "@playwright/test";
import { act, createElement, type ComponentProps } from "react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import en from "../messages/en.json";
import { domRender, type DomRender } from "./helpers/dom-render";
import type { Family, Todo } from "../src/types/database";

/**
 * What the tasks page does on a tick, "Delete completed" and a person picked
 * to filter by (src/app/todos/use-todo-completion.ts, use-todo-filters.ts,
 * todo-row.tsx), rendered over a stubbed database. todos-page-ui.spec.ts
 * drives the whole page on a stack.
 */
const FAMILY = "fam-todo-completion";
const realFetch = globalThis.fetch;
let dom: DomRender;
let client: QueryClient;
let requests: { method: string; path: string; ids: string[] }[];
/** The answer to each DELETE in turn. */
let deletes: (() => Promise<Response>)[];
let toasts: { message: string; error: boolean; undo?: () => Promise<void> }[];

type Completion = ReturnType<typeof import("../src/app/todos/use-todo-completion").useTodoCompletion>;
let page: Completion;
let ticks: { input: Record<string, unknown>; done: () => void; fail: (err: unknown) => void }[];

const todo = (id: string, over: Partial<Todo> = {}): Todo =>
  ({ id, title: id, completed: false, recurrence: "once", priority: "medium", points: 0, person_id: null, due_date: null, last_completed: null, ...over }) as Todo;

test.beforeEach(async () => {
  requests = [];
  toasts = [];
  ticks = [];
  deletes = [];
  dom = await domRender();
  for (const key of Object.keys(require.cache)) {
    if (/[\\/]@radix-ui[\\/]|[\\/]src[\\/]/.test(key)) delete require.cache[key];
  }
  const { toast } = require("sonner") as typeof import("sonner");
  Object.assign(toast, { error: (message: string) => toasts.push({ message, error: true }), dismiss: () => {} });
  const undo = require("../src/lib/undo-toast") as Record<string, unknown>;
  undo.showUndoToast = ({ message, onUndo }: { message: string; onUndo: () => Promise<void> }) => toasts.push({ message, error: false, undo: onUndo });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input), "http://localhost");
    const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
    if (url.pathname.endsWith("/api/session/token")) return json({ token: "t", expiresAt: Math.floor(Date.now() / 1000) + 3600, session: "ok" });
    const method = init?.method ?? "GET";
    const ids = /^(?:in\.\(|eq\.)(.*?)\)?$/.exec(url.searchParams.get("id") ?? "")?.[1].split(",").filter(Boolean) ?? [];
    if (method !== "GET") requests.push({ method, path: url.pathname, ids });
    if (method === "DELETE") return (deletes.shift() ?? (async () => new Response(null, { status: 204 })))();
    return json([]);
  }) as typeof fetch;
});

test.afterEach(async () => {
  await dom.render(null);
  dom.close();
  client.clear();
  globalThis.fetch = realFetch;
});

const intl = { locale: "en", messages: en, timeZone: "UTC" } as Omit<ComponentProps<typeof NextIntlClientProvider>, "children">;
const within = (child: ReturnType<typeof createElement>) =>
  createElement(QueryClientProvider, { client }, createElement(NextIntlClientProvider, intl as ComponentProps<typeof NextIntlClientProvider>, child));

/** The list as the page draws it: one row per task, over the real hook. */
const today = () => new Date().toISOString().slice(0, 10);
async function show(todos: Todo[], todayKey = today()) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { useFamilyStore } = require("../src/stores/family-store") as typeof import("../src/stores/family-store");
  useFamilyStore.setState({ family: { id: FAMILY, name: "Test" } as Family });
  const { useTodoCompletion } = require("../src/app/todos/use-todo-completion") as typeof import("../src/app/todos/use-todo-completion");
  const { TodoRow } = require("../src/app/todos/todo-row") as typeof import("../src/app/todos/todo-row");
  const { TooltipProvider } = require("../src/components/ui/tooltip") as typeof import("../src/components/ui/tooltip");
  const updateTodo = {
    mutateAsync: (input: Record<string, unknown>) => new Promise<void>((done, fail) => ticks.push({ input, done: () => done(), fail })),
  };
  function List() {
    page = useTodoCompletion({ todos, people: [], todayKey, timeZone: "UTC", updateTodo: updateTodo as never, deleteTodo: {} as never });
    return createElement(
      TooltipProvider,
      null,
      todos.map((task, itemIndex) =>
        createElement(TodoRow, {
          key: task.id, task, itemIndex, now: new Date(`${todayKey}T12:00:00Z`), people: [], todayKey, timeZone: "UTC", todoHistory: undefined,
          getPersonById: () => undefined, personOf: () => null, dueKeyOf: () => null, openEditDialog: () => {},
          handleToggleTask: page.handleToggleTask, isPending: page.isPending, RECURRENCE_LABELS: {} as never, weekdaysLabel: () => "",
        }),
      ),
    );
  }
  await dom.render(within(createElement(List)));
}
const tick = (title: string) =>
  [...dom.document.querySelectorAll<HTMLButtonElement>("[data-testid=todo-row]")].find((row) => row.textContent?.includes(title))!.querySelector("button")!;
const tap = (el: HTMLElement) => act(async () => el.click());

test("a tick being saved holds up its own row only", async () => {
  await show([todo("Dishes"), todo("Bins")]);
  await tap(tick("Dishes"));
  expect([tick("Dishes").disabled, tick("Bins").disabled]).toEqual([true, false]);
  await tap(tick("Bins"));
  expect(ticks.map((t) => t.input)).toEqual([{ id: "Dishes", completed: true }, { id: "Bins", completed: true }]);
  await act(async () => ticks[0].done());
  expect([tick("Dishes").disabled, tick("Bins").disabled]).toEqual([false, true]);
  await act(async () => ticks[1].fail(new Error("refused")));
  expect(tick("Bins").disabled).toBe(false);
  expect(toasts).toMatchObject([{ message: en.todos.toggleFailed, error: true }]);
});

test("a chore ticked today is taken back by saying only that: what it goes back to is the database's to know", async () => {
  const now = Date.now();
  await show([
    todo("Teeth", { recurrence: "daily", last_completed: new Date(now).toISOString() }),
    todo("Hamster", { recurrence: "daily", last_completed: new Date(now - 24 * 3_600_000).toISOString() }),
  ]);
  await tap(tick("Teeth"));
  await tap(tick("Hamster"));
  expect(ticks[0].input).toEqual({ id: "Teeth", last_completed: null });
  expect(ticks[1].input).toMatchObject({ id: "Hamster", last_completed_day: today(), completed: false });
  expect(requests).toEqual([]);
});

test.describe("Delete completed", () => {
  const done = Array.from({ length: 250 }, (_, i) => todo(`done-${i}`, { completed: true }));

  test("goes in requests of a hundred, one after the other, and the undo brings back every one", async () => {
    let running = 0;
    let most = 0;
    const slow = async () => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 20));
      running--;
      return new Response(null, { status: 204 });
    };
    deletes = [slow, slow, slow];
    await show([...done, todo("Open")]);
    await act(() => page.handleDeleteCompleted());
    expect(requests.map((r) => r.ids.length)).toEqual([100, 100, 50]);
    expect(requests.flatMap((r) => r.ids)).toEqual(done.map((t) => t.id));
    expect(most).toBe(1);
    expect(toasts).toHaveLength(1);
    expect(toasts[0].message).toContain("250");
    requests = [];
    await act(() => toasts[0].undo!());
    expect(requests).toHaveLength(250);
  });

  test("a batch that fails says so, and the undo is for what had gone", async () => {
    deletes = [async () => new Response(null, { status: 204 }), async () => new Response('{"message":"down"}', { status: 500 })];
    await show(done);
    await act(() => page.handleDeleteCompleted());
    expect(requests.map((r) => r.ids.length)).toEqual([100, 100]);
    expect(toasts.map((t) => t.error)).toEqual([true, false]);
    expect(toasts[1].message).toContain("100");
    requests = [];
    await act(() => toasts[1].undo!());
    expect(requests).toHaveLength(100);
  });
});

test("the person picked is still picked on the next visit, for this family only", async () => {
  client = new QueryClient();
  const { useFamilyStore } = require("../src/stores/family-store") as typeof import("../src/stores/family-store");
  const { useTodoFilters } = require("../src/app/todos/use-todo-filters") as typeof import("../src/app/todos/use-todo-filters");
  let filters!: ReturnType<typeof useTodoFilters>;
  const Probe = () => ((filters = useTodoFilters()), null);
  const visit = async (family: string) => {
    await act(async () => useFamilyStore.setState({ family: { id: family, name: "Test" } as Family }));
    await dom.render(null);
    await dom.render(createElement(Probe));
  };
  await visit(FAMILY);
  expect(filters.filterPerson).toBe("all");
  await act(async () => filters.setFilterPerson("mia"));
  await act(async () => filters.setFilterStatus("active"));
  await visit(FAMILY);
  expect([filters.filterPerson, filters.filterStatus]).toEqual(["mia", "all"]);
  await visit("another-family");
  expect(filters.filterPerson).toBe("all");
  await visit(FAMILY);
  await act(async () => filters.setFilterPerson("all"));
  await visit(FAMILY);
  expect(filters.filterPerson).toBe("all");
});
