import { lookup } from "node:dns/promises";
import { lookup as connectLookup } from "node:dns";
import { Agent } from "undici";
import {
  validateExternalUrl,
  isLoopbackHostname,
  isOwnMachineOrLinkLocal,
  isPrivateOrLoopbackHostname,
} from "@/lib/validate-external-url";

/**
 * Fetch a URL the user typed, without letting it point back inside the
 * network Tiedenwerk is running on.
 *
 * `validateExternalUrl` alone is not enough once a request URL comes
 * straight from the request body, as it does for feed discovery. Its own
 * header documents the two holes, and both are reachable here rather
 * than theoretical:
 *
 *  - **DNS.** The blocklist reads the hostname, not the address it
 *    resolves to. `feeds.attacker.com` is a perfectly ordinary hostname
 *    that can have an A record of `169.254.169.254`. The check passes,
 *    the server fetches the cloud metadata endpoint, and the discovery
 *    response helpfully reports the document's title.
 *
 *  - **Redirects.** `redirect: "follow"` hands the whole decision to the
 *    remote server. A public host answering `302 Location:
 *    http://10.0.0.1/admin` bypasses validation entirely, because
 *    nothing re-checks the hop.
 *
 * Resolve and validate every redirect hop. The custom connection lookup below
 * also validates the address actually used by fetch, so a DNS answer changing
 * between the preflight check and the connection cannot reach a private IP.
 *
 * `homeNetworkFetch` is the same for an address that may be in the house (a
 * calendar on a NAS, Home Assistant, a media server): the home network is
 * allowed, the server itself and link-local addresses are not. With
 * `ownMachine` the server itself is too: Home Assistant or a media server can
 * run beside a Tiedenwerk that uses the host's network.
 */

export class BlockedAddressError extends Error {
  constructor(readonly host: string) {
    super(`Refusing to fetch ${host}: not an address this may fetch`);
    this.name = "BlockedAddressError";
  }
}

/**
 * True when `err` is, or was caused by, a refused address. A refusal at
 * connection time (the lookup hook below) reaches the caller wrapped by
 * undici as `TypeError: fetch failed` with the refusal on `cause`, so an
 * `instanceof` on the outer error alone misses it.
 */
export function isBlockedAddressError(err: unknown): boolean {
  let current: unknown = err;
  for (let depth = 0; current && depth < 6; depth++) {
    if (current instanceof BlockedAddressError) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * An address with a user name or password in it (`https://user:pass@host/`).
 * The platform's fetch refuses those with an error that repeats the whole
 * address, so it is refused here first, naming the host only.
 */
export class LoginInAddressError extends Error {
  constructor(readonly host: string) {
    super(`Not fetching from ${host}: the address contains a login`);
    this.name = "LoginInAddressError";
  }
}

/**
 * What the log says about a request that failed: the error's name, the
 * network's code or the HTTP status, and the host of a refused address. Never
 * the error itself or its text, which can repeat an address with a login or a
 * private link in it.
 */
export function fetchErrorForLog(err: unknown): string {
  if (!(err instanceof Error)) return "unknown error";
  if (err instanceof BlockedAddressError || err instanceof LoginInAddressError) return err.message;
  const cause = err.cause as { code?: unknown } | undefined;
  if (cause instanceof BlockedAddressError) return cause.message;
  const status = /\bHTTP \d{3}\b/.exec(err.message)?.[0];
  return [err.name, typeof cause?.code === "string" ? cause.code : status].filter(Boolean).join(" ");
}

/** The host of an address for an error text; an address that has none is not repeated. */
function hostOnly(input: string): string {
  return (URL.canParse(input) && new URL(input).hostname) || "an address without a host";
}

const MAX_REDIRECTS = 5;

// Check the address at connection time as well as before each hop. Without
// this, a hostile DNS server can answer "public" for the check and "private"
// for fetch's second lookup (DNS rebinding).
type Refused = (hostname: string) => boolean;
const checkingAgent = (refused: Refused) => new Agent({
  connect: {
    lookup(hostname, options, callback) {
      connectLookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
        if (error) return callback(error, undefined as never, undefined as never);
        if (!addresses.length || addresses.some(({ address }) => refused(address))) {
          return callback(new BlockedAddressError(hostname), undefined as never, undefined as never);
        }
        if (options.all) {
          return (callback as (error: Error | null, results: Array<{ address: string; family: number }>) => void)(null, addresses);
        }
        const selected = addresses[0];
        callback(null, selected.address, selected.family);
      });
    },
  },
});
const publicAgent = checkingAgent(isPrivateOrLoopbackHostname);
const homeAgent = checkingAgent(isOwnMachineOrLinkLocal);
const isLinkLocal: Refused = (hostname) => !isLoopbackHostname(hostname) && isOwnMachineOrLinkLocal(hostname);
const homeAndOwnAgent = checkingAgent(isLinkLocal);

/** Reject a URL whose hostname resolves to anything `refused` names. */
async function assertAddress(url: URL, refused: Refused): Promise<void> {
  const host = url.hostname.replace(/^\[|\]$/g, "");

  // Literal IPs and `localhost`. This is the only check a literal meets:
  // Node's net.connect skips the `lookup` hook for an IP address, so the
  // connection-time check above never sees one. `refused` parses the
  // address, so every spelling of it (hex-mapped IPv6, NAT64,
  // `127.1`) gets the same answer.
  if (refused(host)) throw new BlockedAddressError(host);

  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(host, { all: true, verbatim: true });
  } catch {
    // A name that doesn't resolve can't be fetched either; let fetch
    // produce the error message so it reads like every other DNS failure.
    return;
  }

  // Every address, not just the first: a hostname with one public and
  // one private A record would otherwise get through on the public one
  // while fetch is free to connect to the other.
  for (const { address } of addresses) {
    if (refused(address)) throw new BlockedAddressError(host);
  }
}

export interface SafeFetchOptions {
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

/** What a CalDAV request needs beyond a plain read. */
interface FetchOptions extends SafeFetchOptions {
  method?: string;
  body?: string;
  /** Hand a redirect back instead of following it, as `redirect: "manual"` does. */
  manualRedirect?: boolean;
}

/**
 * `fetch` for user-supplied URLs. Validates the address, then each
 * redirect hop, and returns the final response.
 */
export function safeFetch(input: string, options: SafeFetchOptions = {}): Promise<Response> {
  return checkedFetch(input, options, isPrivateOrLoopbackHostname, publicAgent);
}

/** `safeFetch` for an address that may be on the household's own network. */
export function homeNetworkFetch(
  input: string,
  { ownMachine = false, ...options }: SafeFetchOptions & { ownMachine?: boolean } = {},
): Promise<Response> {
  return ownMachine
    ? checkedFetch(input, options, isLinkLocal, homeAndOwnAgent)
    : checkedFetch(input, options, isOwnMachineOrLinkLocal, homeAgent);
}

/**
 * `fetch` for a CalDAV server, in the shape the CalDAV client calls it: the
 * same address check as `homeNetworkFetch`, on every request and redirect,
 * with the request's own method and body. A server on the home network, or
 * beside Tiedenwerk on the same machine, works; a link-local address does not.
 */
export const caldavFetch: typeof fetch = (input, init = {}) =>
  checkedFetch(
    input instanceof Request ? input.url : String(input),
    {
      headers: Object.fromEntries(new Headers(init.headers)),
      signal: init.signal ?? undefined,
      method: init.method,
      body: init.body as string | undefined,
      manualRedirect: init.redirect === "manual",
    },
    isLinkLocal,
    homeAndOwnAgent,
  );

async function checkedFetch(input: string, options: FetchOptions, refused: Refused, agent: Agent): Promise<Response> {
  const first = validateExternalUrl(input, refused);
  if (!first.ok) throw new BlockedAddressError(hostOnly(input));

  let current = first.url;
  let headers = options.headers;
  let { method, body } = options;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (current.username || current.password) throw new LoginInAddressError(current.hostname);
    await assertAddress(current, refused);

    const response = await fetch(current.href, {
      ...(method ? { method, body } : {}),
      headers,
      signal: options.signal,
      // Handled below rather than by fetch, so each hop is checked.
      redirect: "manual",
      dispatcher: agent,
    } as RequestInit & { dispatcher: Agent });

    const location = response.headers.get("location");
    if (options.manualRedirect || response.status < 300 || response.status >= 400 || !location) {
      return response;
    }

    let next: URL;
    try {
      next = new URL(location, current);
    } catch {
      return response;
    }

    // Not returned, so nobody else will read it: release the connection.
    await response.body?.cancel().catch(() => {});

    const checked = validateExternalUrl(next.href, refused);
    if (!checked.ok) throw new BlockedAddressError(hostOnly(next.href));

    // As fetch does by itself: a credential stays with the origin it was for.
    if (headers && checked.url.origin !== current.origin) {
      headers = Object.fromEntries(Object.entries(headers).filter(([name]) => name.toLowerCase() !== "authorization"));
    }
    // As fetch does: "see other" is a read.
    if (response.status === 303 && method && method !== "HEAD") {
      method = "GET";
      body = undefined;
    }
    current = checked.url;
  }

  throw new Error("Too many redirects");
}
