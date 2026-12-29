import { test, expect } from "@playwright/test";
import { browse, browseItemMetadata, describeServer } from "../src/lib/dlna-client";
import { fetchIcsCalendar } from "../src/lib/ics-fetcher";
import { icsFailureReason } from "../src/lib/ics-failure";

/**
 * A feed or media server that keeps sending is cut off while it is read, not
 * measured once everything is in memory, and what was cut short is refused:
 * a calendar's sync deletes every event missing from what it is given.
 */

const MB = 1024 * 1024;
const realFetch = globalThis.fetch;
test.afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Answers with `head`, then up to 64 MB of padding and no length; counts what was taken. */
function endless(head: string) {
  const sent = { bytes: 0 };
  const chunk = new TextEncoder().encode(" ".repeat(MB / 4));
  globalThis.fetch = (async () =>
    new Response(
      new ReadableStream<Uint8Array>({
        start: (c) => c.enqueue(new TextEncoder().encode(head)),
        pull: (c) => {
          if (sent.bytes >= 64 * MB) return c.close();
          sent.bytes += chunk.byteLength;
          c.enqueue(chunk);
        },
      }),
    )) as typeof fetch;
  return sent;
}

test("a calendar without a length header", async () => {
  const sent = endless("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n");
  const failure = await fetchIcsCalendar("https://feed.example/c.ics").then(() => null, (e: Error) => e);
  expect(failure?.message).toContain("too large");
  expect(icsFailureReason(failure)).toBe("too_large");
  expect(sent.bytes).toBeLessThan(6 * MB);
});

test("a calendar within the limit still reads as UTF-8", async () => {
  const day = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10).replaceAll("-", "");
  globalThis.fetch = (async () =>
    new Response(`BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:1\r\nDTSTART:${day}T090000Z\r\nSUMMARY:Müllabfuhr\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`)) as typeof fetch;
  expect((await fetchIcsCalendar("https://feed.example/c.ics")).events.map((e) => e.title)).toEqual(["Müllabfuhr"]);
});

for (const [what, limit, call] of [
  ["description", 1, () => describeServer("http://10.0.0.7/desc.xml")],
  ["folder", 16, () => browse("http://10.0.0.7/ctl")],
  ["photo", 16, () => browseItemMetadata("http://10.0.0.7/ctl", "1")],
] as const) {
  test(`a media server's ${what}`, async () => {
    const sent = endless("<root>");
    await expect(call()).rejects.toThrow("too large");
    expect(sent.bytes).toBeLessThan((limit + 1) * MB);
  });
}

test("a media server's time limit covers the body too", async () => {
  let signal: AbortSignal | null | undefined;
  globalThis.fetch = (async (_: RequestInfo | URL, init?: RequestInit) => {
    signal = init?.signal;
    return new Response("<root/>");
  }) as typeof fetch;
  const realTimeout = AbortSignal.timeout;
  const stop = new AbortController();
  AbortSignal.timeout = () => stop.signal;
  try {
    await describeServer("http://10.0.0.7/desc.xml").catch(() => {});
    stop.abort();
    expect(signal?.aborted).toBe(true);
  } finally {
    AbortSignal.timeout = realTimeout;
  }
});
