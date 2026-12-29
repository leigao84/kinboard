import { test, expect } from "@playwright/test";
import { createElement } from "react";
import { QueryClient, QueryClientProvider, environmentManager } from "@tanstack/react-query";
import { NextRequest } from "next/server";
import { GET as unsplashGet } from "../src/app/api/unsplash/photos/route";
import { GET as icloudGet } from "../src/app/api/icloud/photos/route";
import { GET as dlnaGet } from "../src/app/api/dlna/photos/route";
import { getSharedAlbumPhotos, IcloudAlbumNotFound } from "../src/lib/icloud-album";
import { readImmichAlbumAssets } from "../src/lib/immich/album-assets";
import { photoRefetchInterval, PHOTO_RETRY_MS } from "../src/lib/photo-refetch";
import { choosePhotoFit } from "../src/lib/photo-fit";
import { unsplashFrame } from "../src/lib/unsplash-frame";
import { fetchPhotoBlob, firstPhotoRetryMs, firstPhotoThatLoads, type LoadedPhoto } from "../src/lib/screensaver-photo-cache";
import { useFamilyStore } from "../src/stores/family-store";
import type { Family } from "../src/types/database";
import { domRender, type DomRender } from "./helpers/dom-render";
import { isStubDbUrl, STUB_FAMILY_ID, stubSessionAnswer, stubSessionCookie, withStubSession } from "./helpers/stub-session";

/**
 * The screensaver's photos on a wall nobody touches: one photo that will not
 * load, or one request for the list that fails, must not leave it without
 * photos; a DLNA folder is drawn from as a whole and drawn from again; and
 * Unsplash is asked for photos in the screen's own shape.
 */

const realFetch = globalThis.fetch;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test.afterEach(() => {
  globalThis.fetch = realFetch;
});

// ── The first photo ─────────────────────────────────────────────────────

test("when the first photo will not load, the next one is tried until one does", async () => {
  const asked: number[] = [];
  const shown = await new Promise<LoadedPhoto>((resolve) => {
    firstPhotoThatLoads(
      async () => {
        asked.push(asked.length);
        return asked.length < 3 ? null : { photo: { id: "c", url: "/c" }, blobUrl: "blob:c", measuredAspect: 1 };
      },
      resolve,
      () => 5,
    );
  });
  expect(shown.photo.id).toBe("c");
  expect(asked).toHaveLength(3);
});

test("a closed screensaver stops trying", async () => {
  let asked = 0;
  const cancel = firstPhotoThatLoads(async () => { asked++; return null; }, () => {}, () => 5);
  await new Promise((r) => setTimeout(r, 2));
  cancel();
  const before = asked;
  await new Promise((r) => setTimeout(r, 40));
  expect(asked).toBe(before);
});

test("the tries back off to one a minute", () => {
  expect([0, 1, 2, 5, 6, 50].map(firstPhotoRetryMs)).toEqual([1000, 2000, 4000, 32000, 60000, 60000]);
});

test("a photo whose server never answers, or stops halfway, is given up", async () => {
  const hang = (signal?: AbortSignal | null) =>
    new Promise<never>((_, reject) => signal!.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
  const limits = { answerMs: 20, downloadMs: 20 };

  globalThis.fetch = ((_: string, init?: RequestInit) => hang(init?.signal)) as typeof fetch;
  expect(await fetchPhotoBlob("/slow", new AbortController().signal, limits)).toBeNull();

  globalThis.fetch = (async (_: string, init?: RequestInit) => ({ ok: true, blob: () => hang(init?.signal) })) as unknown as typeof fetch;
  expect(await fetchPhotoBlob("/half", new AbortController().signal, limits)).toBeNull();

  globalThis.fetch = (async () => new Response("photo")) as typeof fetch;
  expect((await fetchPhotoBlob("/ok", new AbortController().signal, limits))?.size).toBe(5);
});

// ── The list ────────────────────────────────────────────────────────────

test("a failed list is asked for again in two minutes, not at the next full interval", () => {
  const every = photoRefetchInterval(60 * 60_000);
  expect(every({ state: { status: "success" } })).toBe(60 * 60_000);
  expect(every({ state: { status: "error" } })).toBe(PHOTO_RETRY_MS);
});

test.describe("one failed refresh keeps the photos already there", () => {
  let dom: DomRender;
  let client: QueryClient;
  let fail: () => Response;
  let failing: boolean;
  let pickedAlbum: string | undefined;

  test.beforeEach(async () => {
    failing = false;
    pickedAlbum = "a1";
    fail = () => json({ error: "x" }, 500);
    useFamilyStore.setState({ family: { id: "fam-wall", name: "Test" } as Family });
    globalThis.fetch = (async (input: string) => {
      const url = String(input);
      if (url.startsWith("/api/settings")) return json({ value: { url: "http://immich.local", selected_album: pickedAlbum } });
      if (failing) return fail();
      if (url.startsWith("/api/immich/albums")) {
        const month = String(new Date().getMonth() + 1).padStart(2, "0");
        return json({ albums: [{ id: "auto", name: `Wallpaper ${month}`, assetCount: 1, thumbnailId: null, shared: false }] });
      }
      if (url.startsWith("/api/unsplash/photos")) return json([{ id: "one" }]);
      return json({ photos: [{ id: "one" }] });
    }) as typeof fetch;
    dom = await domRender();
    environmentManager.setIsServer(() => false);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  test.afterEach(async () => {
    await dom.render(null);
    dom.close();
    client.clear();
    environmentManager.setIsServer(() => typeof window === "undefined" || "Deno" in globalThis);
    useFamilyStore.setState({ family: null });
  });

  type List = () => { data?: { id: string }[]; status: string };
  const sources: [string, () => List, () => Response][] = [
    ["Immich", () => (require("../src/hooks/use-immich") as typeof import("../src/hooks/use-immich")).useImmichMonthlyPhotos, () => json({}, 500)],
    ["Unsplash", () => (require("../src/hooks/use-unsplash") as typeof import("../src/hooks/use-unsplash")).useUnsplashMonthlyPhotos as List, () => json({}, 502)],
    ["iCloud", () => (require("../src/hooks/use-icloud") as typeof import("../src/hooks/use-icloud")).useIcloudPhotos as List, () => json({}, 502)],
    ["DLNA, the NAS asleep", () => () => (require("../src/hooks/use-dlna") as typeof import("../src/hooks/use-dlna")).useDlnaPhotos(60, true), () => json({ photos: [], unreachable: true })],
  ];

  for (const [name, hook, answer] of sources) {
    test(name, async () => {
      const useList = hook();
      function Probe() {
        const r = useList();
        return createElement("pre", null, `${r.status} ${(r.data ?? []).map((p) => p.id).join(",")}`);
      }
      await dom.render(createElement(QueryClientProvider, { client }, createElement(Probe)));
      const text = () => dom.document.querySelector("pre")?.textContent;
      for (let i = 0; i < 80 && text() !== "success one"; i++) await dom.wait(25);
      expect(text()).toBe("success one");

      failing = true;
      fail = answer;
      await client.refetchQueries({ predicate: (q) => /photos$/.test(String(q.queryKey[0])) });
      for (let i = 0; i < 20 && text() !== "error one"; i++) await dom.wait(25);
      expect(text(), "a failure, over the same photos").toBe("error one");
    });
  }

  test("Immich on Automatic: a failed album list keeps the album and its photos, and is asked for again", async () => {
    pickedAlbum = undefined;
    const { useImmichMonthlyPhotos } = require("../src/hooks/use-immich") as typeof import("../src/hooks/use-immich");
    function Probe() {
      const r = useImmichMonthlyPhotos();
      return createElement("pre", null, `${r.status} ${(r.data ?? []).map((p) => p.id).join(",")}`);
    }
    await dom.render(createElement(QueryClientProvider, { client }, createElement(Probe)));
    const text = () => dom.document.querySelector("pre")?.textContent;
    for (let i = 0; i < 80 && text() !== "success one"; i++) await dom.wait(25);
    expect(text()).toBe("success one");
    const albums = client.getQueryCache().findAll({ queryKey: ["immich-albums"] })[0];
    const askedAgainIn = () => {
      const { refetchInterval } = albums.observers[0].options;
      return typeof refetchInterval === "function" ? refetchInterval(albums as never) : refetchInterval;
    };
    expect(askedAgainIn()).toBe(false);

    failing = true;
    await client.refetchQueries({ queryKey: ["immich-albums"] });
    await client.refetchQueries({ queryKey: ["immich-monthly-photos"] });
    for (let i = 0; i < 20 && text() !== "error one"; i++) await dom.wait(25);
    expect(text(), "a failure, over the same photos").toBe("error one");
    expect(askedAgainIn()).toBe(PHOTO_RETRY_MS);
  });

  test("Immich on Automatic: photos appear once an album list that failed at first arrives", async () => {
    pickedAlbum = undefined;
    failing = true;
    const { useImmichMonthlyPhotos } = require("../src/hooks/use-immich") as typeof import("../src/hooks/use-immich");
    function Probe() {
      const r = useImmichMonthlyPhotos();
      return createElement("pre", null, `${r.status} ${(r.data ?? []).map((p) => p.id).join(",")}`);
    }
    await dom.render(createElement(QueryClientProvider, { client }, createElement(Probe)));
    const albums = () => client.getQueryCache().findAll({ queryKey: ["immich-albums"] })[0];
    for (let i = 0; i < 80 && albums()?.state.status !== "error"; i++) await dom.wait(25);
    const { refetchInterval } = albums().observers[0].options;
    expect((refetchInterval as (q: unknown) => unknown)(albums())).toBe(PHOTO_RETRY_MS);

    failing = false;
    await client.refetchQueries({ queryKey: ["immich-albums"] });
    const text = () => dom.document.querySelector("pre")?.textContent;
    for (let i = 0; i < 80 && text() !== "success one"; i++) await dom.wait(25);
    expect(text()).toBe("success one");
  });

  test("DLNA draws again every hour by itself", async () => {
    const { useDlnaPhotos } = require("../src/hooks/use-dlna") as typeof import("../src/hooks/use-dlna");
    function Probe() {
      useDlnaPhotos(60, true);
      return null;
    }
    await dom.render(createElement(QueryClientProvider, { client }, createElement(Probe)));
    const query = client.getQueryCache().findAll({ queryKey: ["dlna-photos"] })[0];
    const { refetchInterval } = query.observers[0].options;
    expect(typeof refetchInterval === "function" ? refetchInterval(query as never) : refetchInterval).toBe(60 * 60_000);
  });
});

// ── The routes ──────────────────────────────────────────────────────────

test.describe("the routes say a failure is one", () => {
  withStubSession();

  /** The family's stored settings, and `upstream` for everything that leaves the server. */
  function stub(settings: Record<string, unknown>, upstream: (url: string, init?: RequestInit) => Response) {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (isStubDbUrl(url)) {
        const key = new URL(url).searchParams.get("key")?.replace(/^eq\./, "");
        if (new URL(url).pathname.endsWith("/settings") && key && settings[key]) return json([{ value: settings[key] }]);
        return stubSessionAnswer(input, init)!;
      }
      return upstream(url, init);
    }) as typeof fetch;
  }
  const ask = (path: string, query = "") =>
    new NextRequest(`https://kb.example.com/api/${path}/photos?family_id=${STUB_FAMILY_ID}${query}`, { headers: { cookie: stubSessionCookie } });

  const UNSPLASH = { unsplash: { access_key: "k", monthly_terms: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [String(i + 1), ["one", "two"]])) } };
  const photo = (id: string) => ({ id, alt_description: null, urls: { raw: `https://images.unsplash.com/${id}?ixid=1` }, user: { name: "A", links: { html: "https://unsplash.com/@a" } }, links: { download_location: "x" } });

  test("Unsplash refusing every call is an error; a term without photos is not", async () => {
    stub(UNSPLASH, () => json({}, 403));
    expect((await unsplashGet(ask("unsplash"))).status).toBe(502);

    stub(UNSPLASH, () => json({}, 404));
    const empty = await unsplashGet(ask("unsplash"));
    expect(empty.status).toBe(200);
    expect(await empty.json()).toEqual([]);
  });

  test("Unsplash is asked for the screen's orientation, and the crop fills it", async () => {
    for (const [w, h, orientation] of [[1920, 1080, "landscape"], [1080, 1920, "portrait"]] as const) {
      const asked: string[] = [];
      stub(UNSPLASH, (url) => {
        asked.push(new URL(url).searchParams.get("orientation")!);
        return json([photo(`p${asked.length}`)]);
      });
      const [first] = await (await unsplashGet(ask("unsplash", `&width=${w}&height=${h}`))).json();
      expect(new Set(asked)).toEqual(new Set([orientation]));
      const crop = new URL(new URL(first.url, "http://x").searchParams.get("photo_url")!).searchParams;
      expect([Number(crop.get("w")), Number(crop.get("h"))]).toEqual([w, h]);
      expect(choosePhotoFit(Number(crop.get("w")) / Number(crop.get("h")), w / h)).toBe("cover");
    }
  });

  test("the crop is bounded, and upright without a usable size", () => {
    expect(unsplashFrame(3840, 2160)).toEqual({ orientation: "landscape", width: 2560, height: 1440 });
    expect(unsplashFrame(800, 480)).toEqual({ orientation: "landscape", width: 1080, height: 648 });
    for (const [w, h] of [[0, 0], [NaN, 5], [100_000, 1]]) {
      expect(unsplashFrame(w, h)).toEqual({ orientation: "portrait", width: 1080, height: 1920 });
    }
  });

  test("iCloud not answering is an error; an album no longer shared is empty", async () => {
    const album = { icloud: { token: "B0aBcDeFgHiJkLm", format: "legacy" } };
    stub(album, () => json({}, 503));
    expect((await icloudGet(ask("icloud"))).status).toBe(502);
    stub(album, () => json({}, 404));
    const gone = await icloudGet(ask("icloud"));
    expect(gone.status).toBe(200);
    expect(await gone.json()).toEqual({ photos: [], notFound: true });

    // The setting itself could not be read: not "no album connected".
    const answered = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
      /\/settings\?.*key=eq\.icloud/.test(String(input instanceof Request ? input.url : input))
        ? json({ message: "down" }, 500)
        : answered(input, init)) as typeof fetch;
    expect((await icloudGet(ask("icloud"))).status).toBe(500);
  });

  // The read itself, not the route: a list that succeeds goes on to ask for the
  // request's language, which throws outside a server, so the route would
  // answer 502 here whatever Apple said.
  test("iCloud listing the photos but refusing their links is an error; some links are enough", async () => {
    const photos = Array.from({ length: 101 }, (_, i) => ({
      photoGuid: `g${i}`,
      dateCreated: "2026-01-01T00:00:00Z",
      derivatives: { "100": { checksum: `c${i}`, fileSize: 1, width: 100, height: 100 } },
    }));
    const links = () => json({ items: Object.fromEntries(photos.map((_, i) => [`c${i}`, { url_location: "cvws.icloud-content.com", url_path: `/${i}` }])) });
    const read = (...linkAnswers: Response[]) => {
      globalThis.fetch = (async (url: string) =>
        url.endsWith("/webstream") ? json({ streamName: "A", photos }) : linkAnswers.shift()!) as typeof fetch;
      return getSharedAlbumPhotos("B0aBcDeFgHiJkLm", 200);
    };

    const refused = await read(json({}, 503), json({}, 503)).catch((e) => e);
    expect(refused).toBeInstanceOf(Error);
    expect(refused).not.toBeInstanceOf(IcloudAlbumNotFound);
    expect(refused.message).toContain("503");

    expect((await read(links(), json({}, 503))).photos).toHaveLength(100);
  });

  test("Immich failing is an error; an album it does not know is empty", async () => {
    const answers = (status: number) => (async () => json({}, status)) as typeof fetch;
    await expect(readImmichAlbumAssets("http://immich.local", "k", "a", answers(503))).rejects.toThrow(/503/);
    expect(await readImmichAlbumAssets("http://immich.local", "k", "a", answers(404))).toEqual([]);
  });

  test("a large DLNA folder is drawn from as a whole", async () => {
    const TOTAL = 3000;
    const DLNA = { dlna: { control_url: "http://192.168.1.9:8200/ctl", selected_container: "64" } };
    const starts: number[] = [];
    const nas = (_: string, init?: RequestInit) => {
      const body = String(init?.body);
      const start = Number(/<StartingIndex>(\d+)/.exec(body)![1]);
      const count = Number(/<RequestedCount>(\d+)/.exec(body)![1]);
      starts.push(start);
      const items = Array.from({ length: Math.max(0, Math.min(count, TOTAL - start)) }, (_x, i) => {
        const n = start + i;
        return `<item id="${n}" parentID="64"><dc:title>${n}</dc:title><upnp:class>object.item.imageItem.photo</upnp:class><res protocolInfo="http-get:*:image/jpeg:*">http://192.168.1.9:8200/${n}.jpg</res></item>`;
      }).join("");
      const didl = `<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">${items}</DIDL-Lite>`;
      const escaped = didl.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      return new Response(`<s:Envelope><s:Body><u:BrowseResponse><Result>${escaped}</Result><TotalMatches>${TOTAL}</TotalMatches></u:BrowseResponse></s:Body></s:Envelope>`);
    };
    stub(DLNA, nas);
    const seen: number[] = [];
    for (let i = 0; i < 12; i++) {
      const { photos } = await (await dlnaGet(ask("dlna", "&limit=60&random=true"))).json();
      expect(photos).toHaveLength(60);
      seen.push(...photos.map((p: { id: string }) => Number(p.id)));
    }
    // Twelve draws all landing in the first 240 of 3000 is what it used to do.
    expect(Math.max(...seen)).toBeGreaterThan(240);
    expect(Math.max(...starts)).toBeLessThanOrEqual(TOTAL - 240);

    // In order (the Photos page), it still reads the page it was asked for.
    starts.length = 0;
    await dlnaGet(ask("dlna", "&limit=200&offset=400"));
    expect(starts).toEqual([400]);
  });
});
