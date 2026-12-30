import { act, createElement, type ReactNode } from "react";
import { QueryClientProvider, environmentManager, type QueryClient } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext, SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { toast } from "sonner";
import en from "../../messages/en.json";
import type { Device, Family } from "../../src/types/database";
import { domRender, type DomRender } from "./dom-render";
import { DEVICE, FAMILY, type TableDb } from "./table-db";

/**
 * The app around a hook or a component, for a spec that wants to know what it
 * asks for, writes and says: signed in as table-db's family and device,
 * English, with a query client that does not repeat a failed read. Load what
 * is rendered with `require` after it, so that Radix finds a document. Close
 * it when the test ends; one at a time.
 */
export interface AppProbe {
  dom: DomRender;
  client: QueryClient;
  /** Renders `node` in the app's providers, as the page at `path`. */
  show(node: ReactNode, path?: string): Promise<void>;
  /** Renders a hook; the function returned gives what it returned last. */
  hook<T>(use: () => T): Promise<() => T>;
  /** Where the page went, `push` and `replace` alike. */
  went: string[];
  /** What was said in a toast: its kind, its text and its description. */
  said: Array<[kind: string, text: unknown, description?: unknown]>;
  /** Waits until `ready` is true, and fails when it stays false. */
  until(ready: () => boolean, what?: string): Promise<void>;
  /** The page's text. */
  text(): string;
  /** Presses the button or link with this name. */
  press(name: string): Promise<void>;
  /** Runs `step`, and everything it sets off, inside act(). */
  act<T>(step: () => Promise<T> | T): Promise<T>;
  close(): Promise<void>;
}

/** What a browser has on the global object and domRender leaves out. */
const BROWSER = ["sessionStorage", "localStorage", "screen"] as const;
const KINDS = ["success", "error", "warning", "info"] as const;

/**
 * Radix looks for a document when it is loaded, not when it renders, so what
 * was loaded without one is loaded again. What an earlier probe loaded had
 * one, and stays: loading the app's screens is most of what a test costs.
 */
const withDocument = new WeakSet<object>();
const screenModules = () =>
  Object.entries(require.cache).filter(
    (entry): entry is [string, NodeJS.Module] => !!entry[1] && /[\\/]@radix-ui[\\/]|[\\/]src[\\/](components|app|hooks)[\\/]/.test(entry[0]),
  );

export async function appProbe(db: TableDb): Promise<AppProbe> {
  // Asked for now: another spec of this worker may have had the app's modules
  // loaded anew, and what is rendered has to share its store with this.
  const { AppQueryClient } = require("../../src/lib/app-query-client") as typeof import("../../src/lib/app-query-client");
  const { clearFamilyToken, primeFamilyToken } = require("../../src/lib/db/family-token") as typeof import("../../src/lib/db/family-token");
  const { useFamilyStore } = require("../../src/stores/family-store") as typeof import("../../src/stores/family-store");
  const dom = await domRender();
  const g = globalThis as Record<string, unknown>;
  const before = BROWSER.map((name) => [name, Object.getOwnPropertyDescriptor(g, name)] as const);
  for (const name of BROWSER) Object.defineProperty(g, name, { value: dom.window[name], configurable: true, writable: true });
  for (const [key, loaded] of screenModules()) if (!withDocument.has(loaded)) delete require.cache[key];
  const said: AppProbe["said"] = [];
  const toasts = KINDS.map((kind) => [kind, toast[kind]] as const);
  for (const kind of KINDS) {
    toast[kind] = ((text: unknown, options?: { description?: unknown }) =>
      said.push([kind, text, ...(options?.description === undefined ? [] : [options.description])] as never)) as never;
  }
  const went: string[] = [];
  const go = (href: string) => void went.push(href);
  const router = { push: go, replace: go, back() {}, forward() {}, refresh() {}, prefetch() {} };
  environmentManager.setIsServer(() => false);
  const client = new AppQueryClient(() => undefined, () => undefined);
  client.setDefaultOptions({ queries: { ...client.getDefaultOptions().queries, retry: false, retryDelay: 0 } });
  primeFamilyToken("table-db-family-token", Math.floor(Date.now() / 1000) + 3600);
  useFamilyStore.setState({
    family: { ...db.rows("families").find((f) => f.id === FAMILY) } as unknown as Family,
    device: { ...db.rows("devices").find((d) => d.id === DEVICE) } as unknown as Device,
  });
  const show = (node: ReactNode, path = "/") => {
    const url = new URL(path, "http://localhost");
    dom.window.history.replaceState({}, "", path);
    return dom.render(
      createElement(AppRouterContext.Provider, { value: router as never },
        createElement(PathnameContext.Provider, { value: url.pathname },
          createElement(SearchParamsContext.Provider, { value: url.searchParams },
            createElement(QueryClientProvider, { client },
              createElement(NextIntlClientProvider, { locale: "en", messages: en, timeZone: "Europe/Berlin" } as never, node))))),
    );
  };
  const inAct = <T,>(step: () => Promise<T> | T) => act(async () => step()) as Promise<T>;
  return {
    dom,
    client,
    show,
    async hook<T>(use: () => T) {
      let last: T;
      function Probe() {
        last = use();
        return null;
      }
      await show(createElement(Probe));
      return () => last;
    },
    went,
    said,
    act: inAct,
    async until(ready, what = "the page") {
      for (let i = 0; i < 150 && !ready(); i++) await dom.wait(20);
      if (!ready()) throw new Error(`waited in vain for ${what}; the page says: ${dom.document.body.textContent}`);
    },
    text: () => dom.document.body.textContent ?? "",
    async press(name) {
      const found = [...dom.document.querySelectorAll<HTMLElement>("button, a, [role=menuitem]")].filter(
        (el) => (el.getAttribute("aria-label") ?? el.textContent ?? "").trim() === name,
      );
      if (found.length === 0) throw new Error(`nothing to press is called "${name}"`);
      await inAct(() => found.at(-1)!.click());
    },
    async close() {
      await dom.render(null);
      for (const [, loaded] of screenModules()) withDocument.add(loaded);
      dom.close();
      for (const [kind, real] of toasts) toast[kind] = real as never;
      for (const [name, was] of before) {
        if (was) Object.defineProperty(g, name, was);
        else delete g[name];
      }
      client.clear();
      environmentManager.setIsServer(() => typeof window === "undefined" || "Deno" in globalThis);
      clearFamilyToken();
      useFamilyStore.setState({ family: null, device: null });
    },
  };
}
