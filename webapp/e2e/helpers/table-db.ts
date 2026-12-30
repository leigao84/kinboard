import { expect, test } from "@playwright/test";
import { NextRequest } from "next/server";
import { hashIntegrationToken, type IntegrationScope } from "../../src/lib/integration-auth";
import { hashToken, SESSION_COOKIE } from "../../src/lib/session";

/**
 * A family's tables in memory, behind the address PostgREST has, for specs
 * that call a route or use a hook in process and look at what it did: which
 * rows it read, wrote or left alone, and what it answered.
 *
 * `withTableDb()` answers both ways the app reaches the database for the
 * file's tests: the server's client (POSTGREST_URL points here) and the
 * browser's (`http://localhost/rest/v1`, the address domRender() gives the
 * page). Filters, column lists and embedded rows are applied for real, so a
 * read of the wrong family's row finds nothing and a column left out of a
 * select is missing. A filter it does not know throws instead of matching all or nothing.
 *
 * It holds no policies, triggers or constraints; those need the *-live specs.
 */

export type Row = Record<string, unknown>;
export interface Write {
  method: string;
  table: string;
  /** What was sent: one row, or several. */
  body: unknown;
  /** The rows it touched, as they were before. */
  touched: Row[];
}

export const STUB_ORIGIN = "http://table-db.invalid";
const BROWSER_ORIGIN = "http://localhost";
const TOKEN = "table-db-session-token";

export const FAMILY = "c1a0de00-7ab1-4000-8000-0000000000f1";
export const OTHER_FAMILY = "c1a0de00-7ab1-4000-8000-0000000000f2";
export const DEVICE = "c1a0de00-7ab1-4000-8000-0000000000d1";
export const SESSION = "c1a0de00-7ab1-4000-8000-0000000000a1";
export const PIN = "4711";

/** The column an embedded table's row is found by. */
const EMBEDDED: Record<string, string> = { families: "family_id", calendars: "calendar_id", people: "person_id" };

const json = (value: unknown, status = 200) =>
  new Response(value === undefined ? null : JSON.stringify(value), { status, headers: { "content-type": "application/json" } });

export class TableDb {
  tables: Record<string, Row[]> = {};
  /** Database functions by name; one a test did not give is an error. */
  rpc: Record<string, (args: Row) => unknown> = {};
  /** Every write and function call that was made, in order, but for the session's own heartbeat. */
  writes: Write[] = [];
  calls: Array<{ name: string; args: Row }> = [];
  /** The tables that were read, in order. */
  reads: string[] = [];
  /** Requests that were not for the database, answered by `elsewhere`. */
  outside: Array<{ url: string; method: string; body: string | null; headers: Headers }> = [];
  elsewhere: (url: string, init?: RequestInit) => Response | Promise<Response> = (url) => {
    throw new Error(`the spec did not expect a request to ${url}`);
  };
  /** Makes the database refuse a request: return an error for it. */
  refuse: (method: string, table: string, url: URL) => { status: number; code: string } | null = () => null;

  /** One table's rows, for reading and for filling. */
  rows(table: string): Row[] {
    return (this.tables[table] ??= []);
  }

  /** The family has a settings PIN, and this device has not entered it. */
  setPin(pin: string = PIN): void {
    this.rows("integration_secrets").push({ family_id: FAMILY, key: "settings_pin", value: { pin } });
  }

  /** The PIN was entered on this device a moment ago. */
  unlock(): void {
    this.session().settings_unlocked_until = new Date(Date.now() + 600_000).toISOString();
  }

  /** A token for the Integration API with these scopes: one made by hand, or an assistant's own. */
  token(scopes: IntegrationScope[], { assistant = false }: { assistant?: boolean } = {}): string {
    const tokens = this.rows("integration_tokens");
    const token = `kbi_table-db-${tokens.length + 1}`;
    tokens.push({
      id: `table-db-token-${Math.random()}`, family_id: FAMILY, name: "spec", scopes, token_hash: hashIntegrationToken(token),
      expires_at: null, revoked_at: null, last_used_at: null, oauth_client_id: assistant ? "https://assistant.invalid/meta" : null,
    });
    return token;
  }

  session(): Row {
    return this.rows("device_sessions").find((s) => s.id === SESSION)!;
  }

  setting(key: string, family: string = FAMILY): unknown {
    return this.rows("settings").find((s) => s.key === key && s.family_id === family)?.value;
  }

  async handle(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const request = input instanceof Request ? input : null;
    const address = String(request ? request.url : input);
    const url = new URL(address, BROWSER_ORIGIN);
    const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
    const inDatabase = url.origin === STUB_ORIGIN || (url.origin === BROWSER_ORIGIN && url.pathname.startsWith("/rest/v1/"));
    const body = typeof init?.body === "string" ? init.body : null;
    const headers = new Headers(init?.headers ?? request?.headers);
    if (!inDatabase) {
      this.outside.push({ url: address, method, body, headers });
      return this.elsewhere(address, init);
    }

    const path = url.pathname.replace(/^\/rest\/v1/, "").split("/").filter(Boolean);
    const sent = body ? (JSON.parse(body) as Row | Row[]) : undefined;
    const table = path.at(-1)!;
    const refused = this.refuse(method, table, url);
    if (refused) return json({ code: refused.code, message: "refused by the test", details: null, hint: null }, refused.status);

    if (path[0] === "rpc") {
      const run = this.rpc[table];
      if (!run) throw new Error(`the spec gave no database function ${table}`);
      this.calls.push({ name: table, args: (sent ?? {}) as Row });
      return json(await run((sent ?? {}) as Row));
    }

    const all = this.rows(table);
    let found = all.filter((row) => matches(row, url.searchParams));
    if (method === "GET" || method === "HEAD") {
      this.reads.push(table);
      const order = url.searchParams.get("order")?.split(",")[0].split(".");
      if (order) {
        const [column, way] = order;
        found = [...found].sort((a, b) => {
          const [x, y] = [a[column] ?? "", b[column] ?? ""];
          return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y))) * (way === "desc" ? -1 : 1);
        });
      }
      const from = Number(url.searchParams.get("offset") ?? 0);
      const limit = url.searchParams.get("limit");
      found = found.slice(from, limit === null ? undefined : from + Number(limit));
      return this.answer(found, url, headers, 200);
    }

    const touched = method === "POST" ? [] : found.map((row) => ({ ...row }));
    if (method === "POST") {
      const conflict = url.searchParams.get("on_conflict")?.split(",");
      const prefer = headers.get("prefer") ?? "";
      found = [];
      for (const one of [sent ?? {}].flat() as Row[]) {
        const known = conflict && all.find((row) => conflict.every((c) => row[c] === one[c]));
        if (known) {
          touched.push({ ...known });
          if (prefer.includes("ignore-duplicates")) continue;
          found.push(Object.assign(known, one));
        } else {
          const row = { id: `${table}-${all.length + 1}`, ...one };
          all.push(row);
          found.push(row);
        }
      }
    } else if (method === "PATCH") {
      for (const row of found) Object.assign(row, sent);
    } else if (method === "DELETE") {
      this.tables[table] = all.filter((row) => !found.includes(row));
    } else {
      throw new Error(`table-db does not know ${method}`);
    }
    const heartbeat = ["device_sessions", "integration_tokens"].includes(table) && sent && Object.keys(sent).join() === "last_used_at";
    if (!heartbeat) this.writes.push({ method, table, body: sent, touched });
    if (!(headers.get("prefer") ?? "").includes("return=representation")) return json(undefined, method === "POST" ? 201 : 204);
    return this.answer(found, url, headers, method === "POST" ? 201 : 200);
  }

  private answer(found: Row[], url: URL, headers: Headers, status: number): Response {
    const picked = found.map((row) => this.pick(row, url.searchParams.get("select") ?? "*"));
    if (!(headers.get("accept") ?? "").includes("vnd.pgrst.object")) return json(picked, status);
    if (picked.length === 1) return json(picked[0], status);
    return json({ code: "PGRST116", message: "not one row", details: `The result contains ${picked.length} rows`, hint: null }, 406);
  }

  /** The columns asked for, with embedded rows (`families(*)`, `calendar:calendars!inner(id)`). */
  private pick(row: Row, select: string): Row {
    const out: Row = {};
    for (const part of select.match(/[^,(]+(?:\((?:[^()]|\([^()]*\))*\))?/g) ?? []) {
      const embed = /^(?:([\w]+):)?([\w]+)(?:![\w]+)*\((.*)\)$/.exec(part.trim());
      if (embed) {
        const [, alias, table, columns] = embed;
        const key = EMBEDDED[table];
        if (!key) throw new Error(`table-db does not know how ${table} is reached`);
        const other = this.rows(table).find((r) => r.id === row[key]);
        out[alias ?? table] = other ? this.pick(other, columns) : null;
      } else if (part.trim() === "*") Object.assign(out, row);
      else {
        const [alias, column = alias] = part.trim().split(":");
        out[alias] = row[column] ?? null;
      }
    }
    return out;
  }
}

const NOT_FILTERS = ["select", "order", "limit", "offset", "on_conflict", "columns"];

function matches(row: Row, params: URLSearchParams): boolean {
  return [...params].every(([column, filter]) => {
    if (NOT_FILTERS.includes(column)) return true;
    if (column === "or") return splitList(filter.slice(1, -1)).some((f) => one(row, f.slice(0, opStart(f)), f.slice(opStart(f) + 1)));
    return one(row, column, filter);
  });
}

/** Where a condition inside `or=(…)` has its operator: after the column, which may be a json path. */
const opStart = (condition: string) => condition.search(/\.(?:not|eq|neq|gte?|lte?|is|in|like|ilike)\./);
const splitList = (list: string) => list.match(/(?:"[^"]*"|\([^()]*\)|[^,"()])+/g) ?? [];

function one(row: Row, column: string, filter: string): boolean {
  const dot = filter.indexOf(".");
  const op = filter.slice(0, dot);
  const wanted = filter.slice(dot + 1);
  // `calendar.family_id`: a column of an embedded table.
  if (column.split("->")[0].includes(".")) throw new Error(`table-db does not know the filter ${column}=${filter}`);
  if (op === "not") return !one(row, column, wanted);
  const path = column.split(/->>?/);
  const value = path.reduce<unknown>((v, key) => (v as Row | null | undefined)?.[key], row) ?? null;
  const text = value === null ? null : String(value);
  // Numbers in their own order, everything else as text (dates are ISO).
  const order = typeof value === "number" ? value - Number(wanted) : (text ?? "") < wanted ? -1 : (text ?? "") > wanted ? 1 : 0;
  switch (op) {
    case "eq": return text === wanted;
    case "neq": return text !== null && text !== wanted;
    case "is": return String(value) === wanted;
    case "gt": return text !== null && order > 0;
    case "gte": return text !== null && order >= 0;
    case "lt": return text !== null && order < 0;
    case "lte": return text !== null && order <= 0;
    case "in": return splitList(wanted.slice(1, -1)).map((v) => v.replace(/^"|"$/g, "")).includes(text ?? "");
    default: throw new Error(`table-db does not know the filter ${column}=${filter}`);
  }
}

const ENV = ["POSTGREST_URL", "TIEDENWERK_SERVICE_ROLE_KEY", "JWT_SECRET"] as const;

/** The database for this file's tests, new for each: a family, its device and that device's session. */
export function withTableDb(): TableDb {
  const db = new TableDb();
  const env: Record<string, string | undefined> = {};
  let realFetch: typeof fetch;
  test.beforeEach(() => {
    for (const k of ENV) env[k] = process.env[k];
    process.env.POSTGREST_URL = STUB_ORIGIN;
    process.env.TIEDENWERK_SERVICE_ROLE_KEY ??= "table-db-key";
    process.env.JWT_SECRET ??= "table-db-signs-family-tokens-with-this";
    Object.assign(db, new TableDb());
    db.tables = {
      families: [
        { id: FAMILY, name: "Zuhause", join_code: "ABC123", join_code_expires_at: null, setup_completed: true },
        { id: OTHER_FAMILY, name: "Nebenan", join_code: "XYZ789", join_code_expires_at: null, setup_completed: true },
      ],
      devices: [{ id: DEVICE, family_id: FAMILY, name: "Küche", is_kiosk: true, hardware_id: "hw-1" }],
      device_sessions: [{
        id: SESSION, token_hash: hashToken(TOKEN), family_id: FAMILY, device_id: DEVICE, expires_at: "2999-01-01T00:00:00Z",
        revoked_at: null, last_used_at: new Date().toISOString(), settings_unlocked_until: null,
      }],
    };
    realFetch = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => db.handle(input, init)) as typeof fetch;
  });
  test.afterEach(() => {
    globalThis.fetch = realFetch;
    for (const k of ENV) {
      if (env[k] === undefined) delete process.env[k];
      else process.env[k] = env[k];
    }
  });
  return db;
}

/** A request to a route, signed in as the family's device unless `anonymous` or with a `token` of the Integration API. */
export function routeRequest(method: string, path: string, body?: unknown, { anonymous = false, token }: { anonymous?: boolean; token?: string } = {}): NextRequest {
  return new NextRequest(`${BROWSER_ORIGIN}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : anonymous ? {} : { cookie: `${SESSION_COOKIE}=${TOKEN}` }) },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
}

type Call = (request: NextRequest) => Promise<Response>;

/**
 * A route only a parent may use: without a session it is 401, on a device
 * that has not entered the settings PIN 403 pin_required, and in neither case
 * is anything written. Once the PIN was entered `call` gets through.
 */
export async function expectBehindThePin(db: TableDb, call: Call, method: string, path: string, body?: unknown): Promise<Response> {
  db.setPin();
  const anonymous = await call(routeRequest(method, path, body, { anonymous: true }));
  expect(anonymous.status, `${method} ${path} without a session`).toBe(401);
  const locked = await call(routeRequest(method, path, body));
  expect(locked.status, `${method} ${path} without the PIN`).toBe(403);
  expect(await locked.json()).toEqual({ error: "pin_required" });
  expect({ writes: db.writes, calls: db.calls }, `${method} ${path} did something before the PIN`).toEqual({ writes: [], calls: [] });
  db.unlock();
  return call(routeRequest(method, path, body));
}
