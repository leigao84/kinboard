import { test, expect } from "@playwright/test";
import { act, createElement, type ComponentProps, type ReactNode } from "react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import en from "../messages/en.json";
import { RULES } from "../src/lib/attention/rules";
import { useFamilyStore } from "../src/stores/family-store";
import { domRender, type DomRender } from "./helpers/dom-render";
import type { Family } from "../src/types/database";

/*
  Settings → Hints, rendered for real against a stubbed PostgREST: a rule that
  ships switched off (the plug-in reminder) shows off when the family has no
  row for it, switching it on writes `enabled: true`, and saving its hour or
  level while it is off writes `enabled: false` with the config — never a row
  without `enabled`, which the column's default (true) would switch on.
*/

const FAMILY = "fam-hints-rule-settings";

interface Upsert {
  url: string;
  body: Record<string, unknown>;
}

test.describe("settings: hints with their own settings", () => {
  let dom: DomRender;
  let mounted = false;
  let rows: { rule_id: string; enabled: boolean; config: Record<string, unknown> }[];
  let upserts: Upsert[];
  let reads: number;
  const realFetch = globalThis.fetch;
  const router = { back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {}, hmrRefresh() {} };

  async function until(check: () => boolean, ms = 3000) {
    const start = Date.now();
    while (!check()) {
      if (Date.now() - start > ms) throw new Error("timed out");
      await dom.wait(10);
    }
  }

  async function mount() {
    dom = await domRender();
    mounted = true;
    for (const key of Object.keys(require.cache)) {
      if (/[\\/]@radix-ui[\\/]|[\\/]src[\\/](components|app)[\\/]/.test(key)) delete require.cache[key];
    }
    const Page = (require("../src/app/settings/hints/page") as { default: () => ReactNode }).default;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const intl: Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> = {
      locale: "en",
      messages: en,
      timeZone: "UTC",
    };
    await dom.render(
      createElement(
        AppRouterContext.Provider,
        { value: router as never },
        createElement(
          PathnameContext.Provider,
          { value: "/settings/hints" },
          createElement(
            QueryClientProvider,
            { client },
            createElement(
              NextIntlClientProvider,
              intl as ComponentProps<typeof NextIntlClientProvider>,
              createElement(Page),
            ),
          ),
        ),
      ),
    );
    await until(() => reads > 0 && (dom.document.body.textContent?.includes("Plug the car in") ?? false));
    // Let the answer render before a test reads the switches.
    await dom.wait(50);
  }

  const reminderSwitch = () =>
    dom.document.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Plug the car in"]')!;
  const select = (name: string) => dom.document.querySelector<HTMLSelectElement>(`select[name="plug-in-reminder.${name}"]`)!;

  async function choose(el: HTMLSelectElement, value: string) {
    await act(async () => {
      el.value = value;
      el.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });
  }

  test.beforeEach(() => {
    rows = [];
    upserts = [];
    reads = 0;
    useFamilyStore.setState({ family: { id: FAMILY, name: "Test" } as Family });
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      const method = init?.method ?? (input instanceof Request ? input.method : "GET");
      const json = (data: unknown, status = 200) =>
        new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
      if (url.includes("/api/session/token")) {
        return json({ token: "family-token", expiresAt: Math.floor(Date.now() / 1000) + 3600, session: "ok" });
      }
      if (url.includes("/rest/v1/context_rules")) {
        if (method === "GET") {
          reads += 1;
          return json(rows);
        }
        upserts.push({ url, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
        return new Response(null, { status: 201 });
      }
      return json([], 200);
    }) as typeof fetch;
  });

  test.afterEach(async () => {
    if (mounted) {
      await dom.render(null);
      await dom.wait(10);
      dom.close();
      mounted = false;
    }
    globalThis.fetch = realFetch;
  });

  test("with no rows the reminder is off, with its defaults shown", async () => {
    await mount();
    expect(reminderSwitch().getAttribute("aria-checked")).toBe("false");
    expect(select("afterHour").value).toBe("20");
    expect(select("belowPercent").value).toBe("50");
    // A rule that ships on still shows on with no row.
    const birthday = dom.document.querySelector('[role="switch"][aria-label="Birthday today"]')!;
    expect(birthday.getAttribute("aria-checked")).toBe("true");
    // Evening hours only (the rule speaks in the evening), level 5–95 in steps of 5.
    expect(Array.from(select("afterHour").options).map((o) => o.value)).toEqual(
      ["17", "18", "19", "20", "21", "22", "23"],
    );
    expect(Array.from(select("belowPercent").options).map((o) => o.value)).toEqual(
      Array.from({ length: 19 }, (_, i) => String(5 + i * 5)),
    );
  });

  test("no hint shows its internal id", async () => {
    await mount();
    const text = dom.document.body.textContent ?? "";
    for (const rule of RULES) expect(text).not.toContain(rule.id);
  });

  test("switching it on writes enabled: true", async () => {
    await mount();
    await act(async () => {
      reminderSwitch().dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    });
    await until(() => upserts.length > 0);
    expect(upserts[0].url).toContain("on_conflict=family_id%2Crule_id");
    expect(upserts[0].body).toMatchObject({ family_id: FAMILY, rule_id: "plug-in-reminder", enabled: true });
  });

  test("changing the hour while it is off saves the config and keeps it off", async () => {
    await mount();
    await choose(select("afterHour"), "21");
    await until(() => upserts.length > 0);
    expect(upserts).toHaveLength(1);
    expect(upserts[0].body).toMatchObject({
      family_id: FAMILY,
      rule_id: "plug-in-reminder",
      enabled: false,
      config: { afterHour: 21, belowPercent: 50 },
    });
  });

  test("a family that switched it on keeps it on when the level changes, and keeps its saved hour", async () => {
    rows = [{ rule_id: "plug-in-reminder", enabled: true, config: { afterHour: 22 } }];
    await mount();
    await until(() => reminderSwitch().getAttribute("aria-checked") === "true");
    expect(select("afterHour").value).toBe("22");
    await choose(select("belowPercent"), "70");
    await until(() => upserts.length > 0);
    expect(upserts[0].body).toMatchObject({ enabled: true, config: { afterHour: 22, belowPercent: 70 } });
  });

  test("a stored hour or level outside the choices is shown as it is, not as an empty select", async () => {
    rows = [{ rule_id: "plug-in-reminder", enabled: true, config: { afterHour: 6, belowPercent: 42 } }];
    await mount();
    await until(() => select("afterHour").value === "6");
    expect(select("belowPercent").value).toBe("42");
    expect(Array.from(select("afterHour").options).map((o) => o.value)).toEqual(
      ["6", "17", "18", "19", "20", "21", "22", "23"],
    );
    expect(Array.from(select("belowPercent").options).map((o) => o.value)).toContain("42");
  });

  test("the slow hints are off with their defaults, and offer the brief's choices", async () => {
    await mount();
    const sw = (label: string) => dom.document.querySelector(`[role="switch"][aria-label="${label}"]`)!;
    for (const label of ["Door or window open for a while", "Low battery", "A device has gone quiet"]) {
      expect(sw(label).getAttribute("aria-checked"), label).toBe("false");
    }
    const sel = (name: string) => dom.document.querySelector<HTMLSelectElement>(`select[name="${name}"]`)!;
    const values = (name: string) => Array.from(sel(name).options).map((o) => o.value);
    expect(sel("door-open-long.minutes").value).toBe("30");
    expect(values("door-open-long.minutes")).toEqual(Array.from({ length: 12 }, (_, i) => String(10 + i * 10)));
    expect(sel("low-battery.belowPercent").value).toBe("20");
    expect(values("low-battery.belowPercent")).toEqual(Array.from({ length: 10 }, (_, i) => String(5 + i * 5)));
    expect(sel("unavailable-long.days").value).toBe("1");
    expect(values("unavailable-long.days")).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
  });
});
