import { test, expect } from "@playwright/test";
import { createElement, useEffect } from "react";
import { createClient } from "../src/lib/db/client";
import { domRender } from "./helpers/dom-render";

/**
 * What a rendered component leaves running must not reach the spec that runs
 * next in the same worker. Two real cases: the database client repeating a
 * refused read into the next spec's `fetch`, which then counted requests it
 * had never made (vehicle-control-device, ha-services-allowlist), and React
 * asked to draw after the window was gone ("window is not defined").
 */
const realFetch = globalThis.fetch;
test.afterEach(() => {
  globalThis.fetch = realFetch;
});

test("a refused read is not repeated after close()", async () => {
  const asked: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    // Refused the way PostgREST refuses while it starts: the client waits a second and asks again.
    if (url.includes("/rest/v1/")) asked.push(url);
    return url.includes("/api/session/token")
      ? Response.json({ token: "t", expiresAt: "2999-01-01T00:00:00Z", expires_at: "2999-01-01T00:00:00Z", expiresIn: 3600 })
      : Response.json({ message: "starting" }, { status: 503 });
  }) as typeof fetch;
  const dom = await domRender();
  function Probe() {
    useEffect(() => void createClient().from("settings").select("value").then(() => undefined), []);
    return null;
  }
  await dom.render(createElement(Probe));
  await expect.poll(() => asked.length).toBe(1);
  await dom.wait(50);
  dom.close();

  const later: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    later.push(String(input));
    return Response.json([]);
  }) as typeof fetch;
  await new Promise((done) => setTimeout(done, 1_500));
  expect(later).toEqual([]);
});

test("no timer set while it was open runs after close(), and the clock is the real one again", async () => {
  const before = globalThis.setTimeout;
  const dom = await domRender();
  let ran = 0;
  setTimeout(() => ran++, 0);
  await dom.wait(20);
  expect(ran).toBe(1);
  // Long enough to be a retry: dropped. About to run: runs while there is still a window.
  setTimeout(() => ran++, 150);
  let sawWindow: boolean | null = null;
  setTimeout(() => (sawWindow = typeof window !== "undefined"), 10);
  dom.close();
  expect(sawWindow).toBe(true);
  expect(globalThis.setTimeout).toBe(before);
  await new Promise((done) => setTimeout(done, 250));
  expect(ran).toBe(1);
});
