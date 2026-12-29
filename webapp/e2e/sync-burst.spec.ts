import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { eventRowChanged, syncedColumns } from "../src/lib/event-sync-write";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { invalidationBatch } from "../src/lib/realtime/invalidation-batch";
import { withReadTimeout } from "../src/lib/db/client";

/**
 * Production, 3 Nov 2026: the kitchen display sat on "loading". Every 15
 * minutes the Google sync rewrote all 362 events, each rewrite became a change
 * event on every open screen, and each event refetched the calendar lists —
 * cancelling the refetch already under way. One sync, one Home screen: 1,494
 * requests in twenty seconds, 1,460 of them for the calendar.
 */

test.describe("a sync writes only what changed", () => {
  const row = {
    calendar_id: "c1",
    google_event_id: "g1",
    title: "Swimming",
    description: null,
    location: undefined,
    start_at: "2026-11-03T08:00:00.000Z",
    end_at: "2026-11-03T09:00:00.000Z",
    all_day: false,
    person_id: "p1",
    updated_at: "2026-11-03T10:15:00.000Z",
  };
  // What PostgREST hands back for the same event.
  const stored = {
    id: "e1",
    calendar_id: "c1",
    google_event_id: "g1",
    title: "Swimming",
    description: null,
    location: null,
    start_at: "2026-11-03T08:00:00+00:00",
    end_at: "2026-11-03T09:00:00+00:00",
    all_day: false,
    person_id: "p1",
    updated_at: "2026-11-03T10:00:00+00:00",
  };

  test("the same event, as Postgres stores it, is not a change; updated_at never is", () => {
    expect(eventRowChanged(stored, row)).toBe(false);
  });

  test("any field the event carries is", () => {
    expect(eventRowChanged(stored, { ...row, title: "Swimming!" })).toBe(true);
    expect(eventRowChanged(stored, { ...row, start_at: "2026-11-03T08:30:00.000Z" })).toBe(true);
    expect(eventRowChanged(stored, { ...row, location: "Pool" })).toBe(true);
    expect(eventRowChanged(stored, { ...row, person_id: null })).toBe(true);
    expect(eventRowChanged(stored, { ...row, all_day: true })).toBe(true);
  });

  test("the comparison reads back every column the sync writes, and no more", () => {
    expect(syncedColumns(row)).toBe("id, calendar_id, google_event_id, title, description, location, start_at, end_at, all_day, person_id");
  });

  test("all three syncs compare before they write", () => {
    // Google's cron and "Sync now" share lib/google-calendar-sync.ts.
    for (const f of [
      "src/lib/google-calendar-sync.ts",
      "src/lib/ics-sync.ts",
      "src/lib/caldav-sync.ts",
    ]) {
      const src = readFileSync(f, "utf8");
      expect(src, f).toContain("await readStoredEvents(");
      expect(src, f).toMatch(/if \(existing && !eventRowChanged\(existing, eventData\)\)/);
    }
  });
});

test.describe("a burst of change events is one refetch per list", () => {
  function fakeClient() {
    const calls: { key: string; cancelRefetch: unknown }[] = [];
    const client = new QueryClient();
    client.invalidateQueries = (filters, options) => {
      calls.push({ key: filters?.predicate ? "predicate" : JSON.stringify(filters?.queryKey), cancelRefetch: options?.cancelRefetch });
      return Promise.resolve();
    };
    return { client, calls };
  }
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  test("362 events for the calendar become one invalidation per key, none cancelling a refetch", async () => {
    const { client, calls } = fakeClient();
    const batch = invalidationBatch(client, { delayMs: 50, maxWaitMs: 500 });
    for (let i = 0; i < 362; i++) {
      batch.invalidateQueries({ queryKey: ["events", "fam"] });
      batch.invalidateQueries({ queryKey: ["calendars", "fam"] });
    }
    expect(calls).toEqual([]);
    await wait(120);
    expect(calls.map((c) => c.key).sort()).toEqual(['["calendars","fam"]', '["events","fam"]']);
    expect(calls.every((c) => c.cancelRefetch === false)).toBe(true);
  });

  test("a steady stream still goes out after maxWaitMs", async () => {
    const { client, calls } = fakeClient();
    const batch = invalidationBatch(client, { delayMs: 60, maxWaitMs: 200 });
    const start = Date.now();
    while (Date.now() - start < 350) {
      batch.invalidateQueries({ queryKey: ["todos", "fam"] });
      await wait(20);
    }
    expect(calls.length).toBeGreaterThanOrEqual(1);
    batch.dispose();
  });

  test("a resync (predicate) goes out at once, after what was waiting", () => {
    const { client, calls } = fakeClient();
    const batch = invalidationBatch(client, { delayMs: 1000 });
    batch.invalidateQueries({ queryKey: ["notes", "fam"] });
    batch.invalidateQueries({ predicate: () => true });
    expect(calls.map((c) => c.key)).toEqual(['["notes","fam"]', "predicate"]);
  });

  /** A list on screen, read from a "server" that takes `readMs` and answers with what it held when asked. */
  function list(client: QueryClient, readMs: number) {
    const server = { value: 1, reads: 0, reading: 0, mostAtOnce: 0 };
    const observer = new QueryObserver(client, {
      queryKey: ["events", "fam"],
      staleTime: Infinity,
      queryFn: async () => {
        server.reads += 1;
        server.mostAtOnce = Math.max(server.mostAtOnce, ++server.reading);
        const { value } = server;
        await wait(readMs);
        server.reading -= 1;
        return value;
      },
    });
    const off = observer.subscribe(() => {});
    return { server, off, shown: () => client.getQueryData(["events", "fam"]) };
  }

  test("a change that arrives while the list is being read is shown, not lost", async () => {
    const client = new QueryClient();
    const batch = invalidationBatch(client, { delayMs: 10, maxWaitMs: 50 });
    const { server, off, shown } = list(client, 150);
    await wait(200);
    expect(shown()).toBe(1);

    const change = (value: number) => {
      server.value = value;
      batch.invalidateQueries({ queryKey: ["events", "fam"] });
    };
    change(2);
    await wait(60); // the read of 2 is under way
    change(3);
    await wait(600);
    expect(shown()).toBe(3);
    expect(server.reads, "the first, the one for 2, the one for 3").toBe(3);
    off();
    client.clear();
  });

  test("changes that keep arriving during slow reads never start two reads at once", async () => {
    const client = new QueryClient();
    const batch = invalidationBatch(client, { delayMs: 5, maxWaitMs: 20 });
    const { server, off, shown } = list(client, 100);
    await wait(130);
    for (let i = 2; i <= 40; i++) {
      server.value = i;
      batch.invalidateQueries({ queryKey: ["events", "fam"] });
      await wait(10);
    }
    await wait(500);
    expect(shown()).toBe(40);
    expect(server.mostAtOnce).toBe(1);
    expect(server.reads).toBeLessThan(12);
    off();
    client.clear();
  });

  test("a read cancelled by an optimistic update is not started again before the write is through", async () => {
    const client = new QueryClient();
    const key = ["events", "fam"];
    const batch = invalidationBatch(client, { delayMs: 10, maxWaitMs: 50 });
    const { server, off, shown } = list(client, 100);
    await wait(150);

    server.value = 2;
    batch.invalidateQueries({ queryKey: key });
    await wait(40); // the read of 2 is under way
    batch.invalidateQueries({ queryKey: key });
    await wait(30); // and noted as too early
    expect(server.reads).toBe(2);

    // What useReorderCatalogue and the game switches do.
    await client.cancelQueries({ queryKey: key });
    expect(client.getQueryState(key)?.isInvalidated, "stale until somebody writes or reads it").toBe(true);
    client.setQueryData(key, 3);
    const seen = new Set<unknown>();
    const stop = client.getQueryCache().subscribe(() => seen.add(shown()));
    await wait(300); // the write is slower than a read
    expect(server.reads, "no read before the write is through").toBe(2);
    server.value = 3;
    await client.invalidateQueries({ queryKey: key });
    expect(server.reads).toBe(3);
    expect([...seen], "the old state never came back").toEqual([3]);
    stop();
    off();
    client.clear();
  });

  test("the hook invalidates through the batch only", () => {
    const src = readFileSync("src/hooks/use-realtime.ts", "utf8");
    expect(src).not.toContain("queryClient.invalidateQueries(");
    expect(src).toContain("invalidationBatch(queryClient)");
    expect(src).toContain("invalidatePocketMoney(batch)");
  });
});

test.describe("a read cannot hang a widget", () => {
  test("GET and HEAD get a timeout, combined with the caller's own signal", () => {
    expect(withReadTimeout(undefined)?.signal).toBeInstanceOf(AbortSignal);
    const own = new AbortController();
    const merged = withReadTimeout({ signal: own.signal })!.signal!;
    expect(merged).not.toBe(own.signal);
    own.abort();
    expect(merged.aborted).toBe(true);
  });

  test("writes are left alone: an abandoned write may still have landed", () => {
    for (const method of ["POST", "PATCH", "DELETE", "put"]) {
      const init = { method };
      expect(withReadTimeout(init)).toBe(init);
    }
  });
});
