import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import {
  DESKTOP_ALERT_CAPABILITY,
  DESKTOP_ALERT_RENEW_MS,
  desktopAlertHeld,
  desktopAlertSender,
  helloRetryDelay,
  supportsDesktopAlert,
} from "../src/lib/desktop-alert";
import { domRender, type DomRender } from "./helpers/dom-render";

/*
  A live smoke, leak, gas or CO alarm switches a wall screen's display on, at
  night too (the desktop app, desktop/src-tauri/src/display.rs). The page
  holds the display with `alert(true)` while the safety banner or its all
  clear is up, and renews it: the app keeps it for a lease of 90 s, so a page
  that dies mid-alarm lets the night rules back within a minute and a half,
  and the watchdog's reload re-asserts it if the alarm is still going. An app
  without the "alert" capability is never asked.
*/

const ROOT = join(__dirname, "..", "..");
const read = (...parts: string[]) => readFileSync(join(ROOT, ...parts), "utf8");

function fakeTimers() {
  let next = 1;
  const live = new Map<number, { fn: () => void; ms: number }>();
  return {
    timers: {
      setInterval: (fn: () => void, ms: number) => {
        const id = next++;
        live.set(id, { fn, ms });
        return id;
      },
      clearInterval: (id: unknown) => void live.delete(id as number),
    },
    live,
    tick: () => live.forEach((t) => t.fn()),
  };
}

test.describe("the page's side of the display wake", () => {
  test("only an app that says it has it is asked", () => {
    expect(DESKTOP_ALERT_CAPABILITY).toBe("alert");
    expect(supportsDesktopAlert({ capabilities: ["mode", "display", "alert"] })).toBe(true);
    expect(supportsDesktopAlert({ capabilities: ["mode", "display", "presence", "notify"] })).toBe(false);
    expect(supportsDesktopAlert({})).toBe(false);
    expect(supportsDesktopAlert(null)).toBe(false);
  });

  test("on: asked once, then renewed well inside the app's lease; off: said once and the renewal stops", () => {
    const sent: boolean[] = [];
    const t = fakeTimers();
    const s = desktopAlertSender(async (a) => void sent.push(a), t.timers);
    s.set(false);
    expect(sent, "nothing to end").toEqual([]);
    s.set(true);
    s.set(true);
    expect(sent).toEqual([true]);
    expect(t.live.size).toBe(1);
    expect([...t.live.values()][0].ms).toBe(DESKTOP_ALERT_RENEW_MS);
    // Three renewals fit in the app's 90 s lease.
    expect(DESKTOP_ALERT_RENEW_MS * 3).toBeLessThanOrEqual(90_000);
    t.tick();
    t.tick();
    expect(sent).toEqual([true, true, true]);
    s.set(false);
    expect(sent).toEqual([true, true, true, false]);
    expect(t.live.size).toBe(0);
    s.set(false);
    expect(sent).toHaveLength(4);
  });

  test("going away while on lets go of the display; a refusal from the app is not thrown", async () => {
    const sent: boolean[] = [];
    const t = fakeTimers();
    const s = desktopAlertSender(async (a) => void sent.push(a), t.timers);
    s.set(true);
    s.dispose();
    expect(sent).toEqual([true, false]);
    expect(t.live.size).toBe(0);
    const refusing = desktopAlertSender(() => Promise.reject(new Error("denied")), fakeTimers().timers);
    expect(() => refusing.set(true)).not.toThrow();
    await new Promise((r) => setTimeout(r, 10));
  });

  test("a hello that failed is asked again, backing off to half a minute", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 10].map(helloRetryDelay)).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  });

  test("the display is held for an alarm, its all clear or a ringing timer, and for nothing else", () => {
    const none = { safetyAlerts: 0, allClear: false, timerRinging: false };
    expect(desktopAlertHeld(none)).toBe(false);
    expect(desktopAlertHeld({ ...none, safetyAlerts: 2 })).toBe(true);
    expect(desktopAlertHeld({ ...none, allClear: true })).toBe(true);
    expect(desktopAlertHeld({ ...none, timerRinging: true })).toBe(true);
    // Both at once, then one ends: still held (no moment where the answer is false).
    const both = { safetyAlerts: 1, allClear: false, timerRinging: true };
    expect([both, { ...both, safetyAlerts: 0 }, { ...both, timerRinging: false }].map(desktopAlertHeld)).toEqual([true, true, true]);
    expect(desktopAlertHeld({ ...both, safetyAlerts: 0, timerRinging: false })).toBe(false);
  });
});

test.describe("useDesktopAlert in a page", () => {
  let dom: DomRender;
  let calls: string[];

  test.beforeEach(async () => {
    calls = [];
    dom = await domRender();
  });
  test.afterEach(async () => {
    await dom.render(null);
    dom.close();
  });

  function bridge(opts: { capabilities: string[]; alert: boolean; failHellos?: number }) {
    let failures = opts.failHellos ?? 0;
    (dom.window as unknown as { __TIEDENWERK_DESKTOP__: unknown }).__TIEDENWERK_DESKTOP__ = {
      hello: async () => {
        calls.push("hello");
        if (failures-- > 0) throw new Error("not-verified");
        return { version: "1.53.0", capabilities: opts.capabilities, kiosk_supported: true };
      },
      setMode: async () => {},
      setZoom: async () => {},
      reload: async () => {},
      ...(opts.alert ? { alert: async (active: boolean) => void calls.push(`alert:${active}`) } : {}),
    };
  }

  async function show(active: boolean) {
    for (const key of Object.keys(require.cache)) {
      if (/[\\/]src[\\/](hooks|lib)[\\/]desktop-/.test(key) || /use-desktop-alert/.test(key)) delete require.cache[key];
    }
    const { useDesktopAlert } = require("../src/hooks/use-desktop-alert") as typeof import("../src/hooks/use-desktop-alert");
    const Probe = ({ on }: { on: boolean }) => {
      useDesktopAlert(on);
      return null;
    };
    await dom.render(createElement(Probe, { on: active }));
    await dom.wait(30);
    return async (on: boolean) => {
      await dom.render(createElement(Probe, { on }));
      await dom.wait(30);
    };
  }

  test("an app with the capability: on, then off", async () => {
    bridge({ capabilities: ["display", "alert"], alert: true });
    const rerender = await show(true);
    expect(calls).toEqual(["hello", "alert:true"]);
    await rerender(false);
    expect(calls).toEqual(["hello", "alert:true", "alert:false"]);
  });

  test("nothing is asked before there is an alarm", async () => {
    bridge({ capabilities: ["display", "alert"], alert: true });
    await show(false);
    expect(calls).toEqual([]);
  });

  test("a hello that fails (the page not verified yet) is asked again while the alarm is live", async () => {
    bridge({ capabilities: ["display", "alert"], alert: true, failHellos: 1 });
    await show(true);
    expect(calls).toEqual(["hello"]);
    // The first retry is a second later.
    for (let waited = 0; !calls.includes("alert:true") && waited < 3000; waited += 100) await dom.wait(100);
    expect(calls).toEqual(["hello", "hello", "alert:true"]);
  });

  test("an alarm that ends stops the retries", async () => {
    bridge({ capabilities: ["display", "alert"], alert: true, failHellos: 5 });
    const rerender = await show(true);
    await rerender(false);
    await dom.wait(1500);
    expect(calls).toEqual(["hello"]);
  });

  test("an older app without the capability is never asked", async () => {
    bridge({ capabilities: ["display", "presence"], alert: true });
    const rerender = await show(true);
    await rerender(false);
    await rerender(true);
    expect(calls).toEqual(["hello"]);
  });

  test("an app without the method is not even greeted for it", async () => {
    bridge({ capabilities: ["display"], alert: false });
    await show(true);
    expect(calls).toEqual([]);
  });

  test("in a browser, nothing", async () => {
    const rerender = await show(true);
    await rerender(false);
    expect(calls).toEqual([]);
  });
});

test.describe("the app's side, as the page relies on it", () => {
  test("a command of its own, token-checked like the others, behind a capability in the hello", () => {
    const rs = read("desktop", "src-tauri", "src", "bridge.rs");
    expect(rs).toMatch(/\.permission\("allow-desktop-alert"\)/);
    expect(rs).toMatch(/"notify", "alert"\]/);
    expect(rs).toMatch(/pub\(crate\) async fn desktop_alert\(webview: Webview, token: String, active: bool\)[^{]*\{\s*authenticate\(&webview, &token\)\.await\?;/);
    expect(read("desktop", "src-tauri", "build.rs")).toContain('"desktop_alert"');
    expect(read("desktop", "src-tauri", "src", "main.rs")).toContain("bridge::desktop_alert");
    expect(read("desktop", "src-tauri", "src", "bridge.js")).toMatch(/alert: \(active\) => invoke\('desktop_alert', \{ token, active: active === true \}\)/);
  });

  test("the app's lease is what the page renews against", () => {
    const display = read("desktop", "src-tauri", "src", "display.rs");
    expect(display).toMatch(/const ALERT_LEASE: Duration = Duration::from_secs\(90\);/);
  });
});
