import { test } from "@playwright/test";
import { installRouteDbStub, routeDbAnswer, STUB_DB_ORIGIN } from "./route-db-stub";

/**
 * route-db-stub.ts with every table a spec's to answer for, and everything
 * else on the network too: `table()` sees each request to the database but
 * the session's own, `outside()` each one to anybody else. Both are put back
 * to "empty" and "nobody answers" before each test.
 */
export interface TableRequest {
  table: string;
  method: string;
  query: URLSearchParams;
  body: unknown;
}

export const wire = {
  table: (_request: TableRequest): Response | undefined => undefined,
  outside: (_url: string, _init?: RequestInit): Response | Promise<Response> => {
    throw new TypeError("fetch failed");
  },
  /** Every write to the database, in order. */
  writes: [] as TableRequest[],
};

export const json = (body: unknown, status = 200) =>
  new Response(body === null ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** The database's answer when it cannot: PostgREST's own shape. */
export const dbDown = () => json({ code: "57P03", message: "the database system is starting up", details: null, hint: null }, 500);

export function installRouteTables(): void {
  installRouteDbStub();
  const start = { ...wire };
  const realFetch = globalThis.fetch;
  test.beforeEach(() => {
    Object.assign(wire, start, { writes: [] });
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      const answer = routeDbAnswer(input, init);
      if (!answer) return wire.outside(url, init);
      const { pathname, searchParams, origin } = new URL(url);
      if (origin !== STUB_DB_ORIGIN) return answer;
      const table = pathname.split("/").pop() ?? "";
      if (table === "device_sessions") return answer;
      const request = {
        table,
        method: (init?.method ?? "GET").toUpperCase(),
        query: searchParams,
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      };
      if (request.method !== "GET") wire.writes.push(request);
      return wire.table(request) ?? answer;
    }) as typeof fetch;
  });
  test.afterEach(() => {
    globalThis.fetch = realFetch;
  });
}
