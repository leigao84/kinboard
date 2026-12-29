import { test, expect } from "@playwright/test";
import { act, createElement } from "react";
import { NextRequest } from "next/server";
import { QueryClientProvider, environmentManager, onlineManager, type MutationOptions } from "@tanstack/react-query";
import { GET as settingsGet, PUT as settingsPut } from "../src/app/api/settings/route";
import { AppQueryClient } from "../src/lib/app-query-client";
import { useFamilyStore } from "../src/stores/family-store";
import en from "../messages/en.json";
import type { Family } from "../src/types/database";
import { domRender, type DomRender } from "./helpers/dom-render";
import { SESSION_ROW, STUB_DB_ORIGIN, STUB_FAMILY, routeDbAnswer, rows, stubCookie, installRouteDbStub } from "./helpers/route-db-stub";
import { settingRows } from "./helpers/setting-rows";

/**
 * A settings row is saved whole, so a save made without having read it
 * replaces what the family had with a default (#904). No settings value is
 * written unless it was read: on the server for a value with secrets in it,
 * in the app for every value a screen shows.
 */

const realFetch = globalThis.fetch;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test.describe("the server, for a value whose passwords it keeps apart", () => {
  installRouteDbStub();
  let failing: string | null;
  let writes: Array<{ table: string; value: unknown }>;

  const camera = (id: string, password?: string) => ({
    id, name: id, stream_type: "rtsp", stream_url: `rtsp://${id}.invalid`, enabled: true, position: 0,
    auth: { username: "u", type: "digest", ...(password ? { password } : {}) },
  });

  test.beforeEach(() => {
    failing = null;
    writes = [];
    SESSION_ROW.settings_unlocked_until = new Date(Date.now() + 600_000).toISOString();
    rows.settings.push({ family_id: STUB_FAMILY, key: "cameras", value: { cameras: [camera("a"), camera("b")] } });
    rows.integration_secrets.push({
      family_id: STUB_FAMILY, key: "cameras",
      value: { cameras: { a: { auth: { password: "pw-a" } }, b: { auth: { password: "pw-b" } } } },
    });
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      const method = (init?.method ?? "GET").toUpperCase();
      const table = url.pathname.split("/").pop()!;
      if (url.origin === STUB_DB_ORIGIN && (table === "settings" || table === "integration_secrets")) {
        if (method !== "GET") {
          const body = JSON.parse(String(init!.body));
          writes.push({ table, value: body.value });
          return json(body, 201);
        }
        if (table === failing && url.searchParams.get("key") === "eq.cameras") return json({ message: "down", code: "XX000" }, 500);
        if ((new Headers(init?.headers).get("accept") ?? "").includes("vnd.pgrst.object")) {
          return json(((await routeDbAnswer(input, init)!.json()) as unknown[])[0]);
        }
      }
      return routeDbAnswer(input, init) ?? json({}, 404);
    }) as typeof fetch;
  });
  test.afterEach(() => {
    globalThis.fetch = realFetch;
    SESSION_ROW.settings_unlocked_until = null;
  });

  const masked = [camera("a", "__secret_stored__"), camera("b", "__secret_stored__")];
  const put = () =>
    settingsPut(new NextRequest("http://localhost/api/settings", {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: stubCookie },
      body: JSON.stringify({ family_id: STUB_FAMILY, key: "cameras", value: { cameras: masked } }),
    }));
  const get = () =>
    settingsGet(new NextRequest(`http://localhost/api/settings?family_id=${STUB_FAMILY}&key=cameras`, { headers: { cookie: stubCookie } }));

  test("a save keeps every stored password, and answers with none", async () => {
    const res = await put();
    expect(res.status).toBe(200);
    expect(writes.find((w) => w.table === "integration_secrets")!.value).toEqual({
      cameras: { a: { auth: { password: "pw-a" } }, b: { auth: { password: "pw-b" } } },
    });
    expect(await res.text()).not.toContain("pw-");
  });

  for (const table of ["integration_secrets", "settings"]) {
    test(`a save while ${table} cannot be read is refused and writes nothing`, async () => {
      failing = table;
      const res = await put();
      expect(res.status).toBe(503);
      expect(writes).toEqual([]);
    });
  }

  test("a read without its secrets is an error, not cameras without a password", async () => {
    expect(JSON.stringify(await (await get()).json())).toContain("__secret_stored__");
    failing = "integration_secrets";
    expect((await get()).status).toBe(503);
  });
});

test.describe("the app", () => {
  const FAMILY = "fam-blind-write";
  let dom: DomRender;
  let client: AppQueryClient;
  let refusals: number;
  let failures: number;
  let puts: Array<{ key: string; value: unknown }>;
  /** What the database answers for a read of a setting; null is an outage. */
  let stored: { value: unknown }[] | null;
  let run: (() => Promise<unknown>) | null;

  test.beforeEach(async () => {
    refusals = 0;
    failures = 0;
    puts = [];
    stored = [{ value: { games: true, stonks: true } }];
    run = null;
    useFamilyStore.setState({ family: { id: FAMILY, name: "Test" } as Family });
    dom = await domRender();
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (init?.method === "PUT") {
        puts.push(JSON.parse(String(init.body)));
        return json({});
      }
      if (url.includes("/rest/v1/settings")) return stored ? json(settingRows(url, () => stored?.[0].value)) : json({ message: "down" }, 500);
      if (url.startsWith("/api/settings?")) return stored ? json(stored[0]) : json({ error: "down" }, 500);
      return json({}, 200);
    }) as typeof fetch;
    environmentManager.setIsServer(() => false);
    client = new AppQueryClient(() => refusals++, () => failures++);
    client.setDefaultOptions({ queries: { ...client.getDefaultOptions().queries, retry: false } });
  });
  test.afterEach(async () => {
    onlineManager.setOnline(true);
    await dom.render(null);
    dom.close();
    client.clear();
    environmentManager.setIsServer(() => typeof window === "undefined" || "Deno" in globalThis);
    globalThis.fetch = realFetch;
    useFamilyStore.setState({ family: null });
  });

  /** Renders `use`, which gives back the save a tap on the page makes. */
  const mount = async (use: () => () => Promise<unknown>) => {
    function Probe() {
      const save = use();
      run = save;
      return null;
    }
    await dom.render(createElement(QueryClientProvider, { client }, createElement(Probe)));
    await dom.wait(100);
  };
  const press = async () => {
    let failure: unknown = null;
    await act(async () => {
      await run!().catch((error: unknown) => (failure = error));
    });
    return failure as Error | null;
  };
  const usePluginToggle = () => {
    const { useEnabledPlugins, useUpdateEnabledPlugins } =
      require("../src/hooks/use-enabled-plugins") as typeof import("../src/hooks/use-enabled-plugins");
    const { data = {} } = useEnabledPlugins();
    const update = useUpdateEnabledPlugins();
    return () => update.mutateAsync({ key: "enabled_plugins", value: { ...data, stonks: false } });
  };

  test("a tap after a failed read sends nothing and says why; once it is read, the rest is kept", async () => {
    stored = null;
    await mount(usePluginToggle);
    expect((await press())?.name).toBe("SettingNotReadError");
    expect(puts).toEqual([]);
    expect(refusals).toBe(1);

    // The refusal asked for the value again.
    stored = [{ value: { games: true, stonks: true } }];
    await press();
    await dom.wait(100);
    expect(await press()).toBeNull();
    expect(puts.at(-1)).toMatchObject({ key: "enabled_plugins", value: { games: true, stonks: false } });
  });

  test("a value read before stays good when a later refetch fails", async () => {
    await mount(usePluginToggle);
    stored = null;
    await act(async () => client.refetchQueries());
    expect(await press()).toBeNull();
    expect(puts).toHaveLength(1);
    expect(puts[0].value).toEqual({ games: true, stonks: false });
  });

  const cameras = () => require("../src/hooks/use-cameras") as typeof import("../src/hooks/use-cameras");
  const CAMERA = { id: "a", name: "Door", position: 0 };
  const changes: Record<string, () => () => Promise<unknown>> = {
    add: () => {
      const m = cameras().useAddCamera();
      return () => m.mutateAsync({ name: "New" } as never);
    },
    update: () => {
      const m = cameras().useUpdateCamera();
      return () => m.mutateAsync({ cameraId: "a", updates: { name: "New" } });
    },
    remove: () => {
      const m = cameras().useDeleteCamera();
      return () => m.mutateAsync("b");
    },
    reorder: () => {
      const m = cameras().useReorderCameras();
      return () => m.mutateAsync(["a"]);
    },
  };
  for (const [name, use] of Object.entries(changes)) {
    test(`cameras: ${name} stops when the list cannot be read`, async () => {
      stored = [{ value: { cameras: [CAMERA] } }];
      await mount(use);
      stored = null;
      expect((await press())?.name).toBe("SettingNotReadError");
      expect(puts).toEqual([]);
      stored = [{ value: { cameras: [CAMERA] } }];
      expect(await press()).toBeNull();
      expect(JSON.stringify(puts[0].value)).toContain('"a"');
    });
  }

  test("cameras: a change starts from the list as it is now, not the one on screen", async () => {
    stored = [{ value: { cameras: [CAMERA] } }];
    await mount(changes.add);
    stored = [{ value: { cameras: [CAMERA, { id: "b", name: "Garden", position: 1 }] } }];
    expect(await press()).toBeNull();
    expect((puts[0].value as { cameras: { name: string }[] }).cameras.map((c) => c.name)).toEqual(["Door", "Garden", "New"]);
  });

  for (const refetchHeld of [false, true]) {
    for (const [name, use] of Object.entries(changes)) {
      test(`cameras: offline in Settings, ${name} fails at once and is not sent later${refetchHeld ? ", also with a refetch waiting" : ""}`, async () => {
        stored = [{ value: { cameras: [CAMERA] } }];
        await mount(() => {
          cameras().useCameraSettings();
          return use();
        });
        dom.window.history.pushState({}, "", "/settings/cameras");
        const answer = globalThis.fetch;
        globalThis.fetch = (async () => {
          throw new TypeError("Failed to fetch");
        }) as typeof fetch;
        onlineManager.setOnline(false);
        if (refetchHeld) {
          void client.refetchQueries({ queryKey: ["camera-settings", FAMILY] });
          await dom.wait(20);
          expect(client.getQueryState(["camera-settings", FAMILY])?.fetchStatus).toBe("paused");
        }
        let outcome = "still waiting";
        void run!().then(() => (outcome = "saved"), (error: Error) => (outcome = error.name));
        await dom.wait(500);
        const atOnce = outcome;
        globalThis.fetch = answer;
        await act(async () => onlineManager.setOnline(true));
        await dom.wait(100);
        expect({ atOnce, puts }).toEqual({ atOnce: "SettingNotReadError", puts: [] });
        expect(refusals).toBe(1);
      });
    }
  }

  test("countdowns: a failed load is said, and adding one sends that one, never a list", async () => {
    stored = null;
    const { NextIntlClientProvider } = require("next-intl") as typeof import("next-intl");
    const { CountdownWidget } =
      require("../src/components/widgets/countdown-widget") as typeof import("../src/components/widgets/countdown-widget");
    const sent: Array<{ url: string; method?: string; body: unknown }> = [];
    const answer = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method && init.method !== "GET") sent.push({ url: String(input), method: init.method, body: JSON.parse(String(init.body)) });
      return answer(input, init);
    }) as typeof fetch;
    await dom.render(
      createElement(NextIntlClientProvider, { locale: "en", messages: en, timeZone: "UTC" } as never,
        createElement(QueryClientProvider, { client }, createElement(CountdownWidget))),
    );
    await dom.wait(150);
    expect(dom.document.body.textContent).toContain(en.countdownWidget.loadFailed);
    expect(dom.document.body.textContent).not.toContain(en.countdownWidget.empty);

    await act(async () => dom.document.querySelector<HTMLButtonElement>(`[aria-label="${en.countdownWidget.add}"]`)!.click());
    await dom.type(dom.document.querySelector<HTMLInputElement>("form input")!, "Holiday");
    await dom.type(dom.document.querySelector<HTMLInputElement>("form input[type=date]")!, "2999-01-01");
    await act(async () => dom.document.querySelector<HTMLButtonElement>("form [type=submit]")!.click());
    await dom.wait(50);
    expect(sent).toEqual([{ url: "/api/countdowns", method: "POST", body: { title: "Holiday", date: "2999-01-01", icon: "🎉" } }]);
  });

  test("Settings says it is offline once the browser and the live connection both do", async () => {
    const { NextIntlClientProvider } = require("next-intl") as typeof import("next-intl");
    const { PathnameContext } =
      require("next/dist/shared/lib/hooks-client-context.shared-runtime") as typeof import("next/dist/shared/lib/hooks-client-context.shared-runtime");
    const { RealtimeStatusPill } =
      require("../src/components/realtime-status-pill") as typeof import("../src/components/realtime-status-pill");
    const { useRealtimeStatusStore } =
      require("../src/stores/realtime-status-store") as typeof import("../src/stores/realtime-status-store");
    Object.defineProperty(dom.window.navigator, "onLine", { value: false, configurable: true });
    const show = async (path: string, status: "connected" | "disconnected") => {
      useRealtimeStatusStore.setState({ status });
      await dom.render(
        createElement(NextIntlClientProvider, { key: `${path} ${status}`, locale: "en", messages: en, timeZone: "UTC" } as never,
          createElement(PathnameContext.Provider, { value: path }, createElement(RealtimeStatusPill))),
      );
      return dom.document.querySelector("[role=status]")?.textContent ?? null;
    };
    try {
      expect(await show("/settings/people", "disconnected")).toBe(en.common.settingsOffline);
      expect(await show("/settings/people", "connected")).toBeNull();
      expect(await show("/todos", "disconnected")).toBeNull();
    } finally {
      useRealtimeStatusStore.setState({ status: "connecting" });
    }
  });

  test("offline, a save in Settings fails at once; elsewhere it waits for the network", async () => {
    await mount(usePluginToggle);
    dom.window.history.pushState({}, "", "/settings/plugins");
    const inSettings = client.defaultMutationOptions<MutationOptions>({});
    dom.window.history.pushState({}, "", "/todos");
    const elsewhere = client.defaultMutationOptions<MutationOptions>({});
    expect(inSettings.networkMode).toBe("always");
    expect(elsewhere.networkMode).toBeUndefined();

    onlineManager.setOnline(false);
    const offline = async () => {
      throw new TypeError("Failed to fetch");
    };
    dom.window.history.pushState({}, "", "/settings/people");
    const save = client.getMutationCache().build(client, { mutationFn: offline });
    await expect(save.execute(undefined)).rejects.toThrow("Failed to fetch");
    expect(save.state.isPaused).toBe(false);
  });
});
