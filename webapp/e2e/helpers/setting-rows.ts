/**
 * The settings a request to `/rest/v1/settings` asks for: one (`key=eq.…`), or
 * several in one request (`key=in.(…)`, src/lib/settings-batch.ts).
 */
export function askedSettings(url: string): string[] {
  const key = new URL(url, "http://localhost").searchParams.get("key") ?? "";
  return (/^(?:eq\.|in\.\()(.*?)\)?$/.exec(key)?.[1] ?? "").split(",").map((k) => k.replaceAll('"', "")).filter(Boolean);
}

/** The rows a stub answers with, from what the family has stored; undefined is a setting it has not. */
export function settingRows(url: string, stored: (key: string) => unknown): { key: string; value: unknown }[] {
  return askedSettings(url)
    .map((key) => ({ key, value: stored(key) }))
    .filter((row) => row.value !== undefined);
}
