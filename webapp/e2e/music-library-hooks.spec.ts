import { test, expect } from "@playwright/test";
import type { MusicNode } from "../src/plugins/media/types";
import { appProbe, type AppProbe } from "./helpers/hook-probe";
import { withTableDb } from "./helpers/table-db";

/** What the music hooks ask the command route for, and what they do with its answers. */

const db = withTableDb();
let app: AppProbe;
let asked: Record<string, unknown>[];
let answer: (operation: Record<string, unknown>, signal?: AbortSignal | null) => Promise<Response> | Response;
const hooks = () => require("../src/hooks/use-music-library") as typeof import("../src/hooks/use-music-library");
const media = () => require("../src/hooks/use-media-player-state") as typeof import("../src/hooks/use-media-player-state");
const node = (id: string, favorite = false): MusicNode => ({ id, type: "album", title: id, favorite, playable: true, openable: true });
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

test.beforeEach(async () => {
  asked = [];
  db.elsewhere = async (url, init) => {
    if (!url.endsWith("/api/media-players/p1/command")) return Response.json({});
    const operation = JSON.parse(String(init?.body));
    asked.push(operation);
    return answer(operation, init?.signal);
  };
  app = await appProbe(db);
});
test.afterEach(() => app.close());

test("typing asks once it rests, and a late answer to an older text is not shown", async () => {
  const waiting = new Map<string, (r: Response) => void>();
  answer = ({ query }) => new Promise((resolve) => waiting.set(String(query), resolve));
  const reply = (text: string) =>
    app.act(() => waiting.get(text)!(Response.json({ groups: [{ category: "albums", nodes: [node(text)], more: false }], services: [] })));
  let text = "";
  let render: (n: number) => void;
  const { useState } = require("react") as typeof import("react");
  const hook = await app.hook(() => {
    render = useState(0)[1];
    return hooks().useMusicSearch("p1", text);
  });
  const type = (typed: string) => app.act(() => { text = typed; render(Math.random()); });
  const typeSlowly = async (typed: string) => { await type(typed); await app.act(() => pause(60)); };
  for (const typed of ["h", "ha", "haf"]) await typeSlowly(typed);
  await app.until(() => asked.length > 0, "the search");
  expect(asked).toEqual([{ kind: "search", query: "haf" }]);
  await type("hafen");
  await app.until(() => waiting.has("hafen"), "the second search");
  await reply("hafen");
  await app.until(() => !!hook().data, "the answer");
  await reply("haf");
  expect(hook().data!.groups[0].nodes[0].title).toBe("hafen");
  // One letter, or none, is no search.
  await type("h");
  await app.act(() => pause(350));
  expect(hook().data).toBeUndefined();
  expect(asked).toHaveLength(2);
});

test("a list grows by pages, and a heart changes in it without reading it again", async () => {
  answer = ({ kind, offset }) =>
    kind === "library" ? Response.json(offset ? { nodes: [node("b")], more: false } : { nodes: [node("a")], more: true }) : Response.json({ ok: true });
  // Spread, so that every part of the answer is watched: nothing reads it while rendering.
  const hook = await app.hook(() => ({ list: { ...hooks().useMusicLibrary("p1", "albums", false) }, heart: hooks().useMusicFavorite("p1") }));
  await app.until(() => hook().list.isSuccess, "the first page");
  await app.act(() => hook().list.fetchNextPage());
  const shown = () => hook().list.data!.pages.flatMap((p) => p.nodes.map((n) => [n.id, n.favorite]));
  await app.until(() => shown().length === 2, "the second page");
  expect(hook().list.hasNextPage).toBe(false);
  expect(asked.map((a) => a.offset)).toEqual([0, 50]);
  await app.act(() => hook().heart.mutateAsync({ node: node("a"), on: true }));
  expect(shown()).toEqual([["a", true], ["b", false]]);
  expect(asked.slice(2)).toEqual([{ kind: "favorite", item: "a", on: true }]);

  // Not allowed: the heart goes back, and the reason can be told.
  answer = () => Response.json({ error: "not_allowed" }, { status: 403 });
  const error = await app.act(() => hook().heart.mutateAsync({ node: node("b"), on: true }).catch((e: unknown) => e));
  expect(media().mediaFailure(error)).toBe("not_allowed");
  expect(shown()).toEqual([["a", true], ["b", false]]);
});
