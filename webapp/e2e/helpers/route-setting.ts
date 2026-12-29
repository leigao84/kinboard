import type { Page } from "@playwright/test";

/** What to answer for a setting: a value, no row, a failed read, no answer at all, or whatever is stored. */
export type SettingAnswer = { value: unknown } | "missing" | "failed" | "silence" | "stored";
type Answer = () => SettingAnswer | Promise<SettingAnswer>;

/** One route for all of a page's stubbed settings: they may be asked for together. */
const stubbed = new WeakMap<Page, Map<string, Answer>>();

/**
 * Answers a page's reads of one setting. The settings a page needs go out as
 * one request (src/lib/settings-batch.ts), so the setting is found among the
 * others, and those nobody stubbed come from the server. A failed read fails
 * for all of them, as it does on a real server.
 */
export async function routeSetting(page: Page, key: string, answer: Answer): Promise<void> {
  const known = stubbed.get(page);
  if (known) return void known.set(key, answer);
  const answers = new Map([[key, answer]]);
  stubbed.set(page, answers);
  await page.route(/\/rest\/v1\/settings\?/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const wanted = /^(?:eq\.|in\.\()(.*?)\)?$/.exec(url.searchParams.get("key") ?? "")?.[1].split(",").map((k) => k.replaceAll('"', "")) ?? [];
    if (request.method() !== "GET" || !wanted.some((k) => answers.has(k))) return route.fallback();

    const rows: unknown[] = [];
    const stored: string[] = [];
    for (const k of wanted) {
      const given = (await answers.get(k)?.()) ?? "stored";
      if (given === "silence") return;
      if (given === "failed") return route.fulfill({ status: 500, json: { message: "down" } });
      if (given === "stored") stored.push(k);
      else if (given !== "missing") rows.push({ key: k, value: given.value });
    }
    if (stored.length === wanted.length) return route.fallback().catch(() => {});
    // One setting read alone may ask for an object instead of a list.
    if ((request.headers()["accept"] ?? "").includes("vnd.pgrst.object") && rows.length === 1) return route.fulfill({ json: rows[0] });
    if (stored.length > 0) {
      url.searchParams.set("key", `in.(${stored.join(",")})`);
      const response = await route.fetch({ url: url.toString() });
      if (!response.ok()) return route.fulfill({ response });
      rows.push(...((await response.json()) as unknown[]));
    }
    return route.fulfill({ json: rows });
  });
}
