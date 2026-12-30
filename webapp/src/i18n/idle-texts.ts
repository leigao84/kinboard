import { OnDemandModule } from "@/lib/on-demand";

type Messages = Record<string, unknown>;
const KEY = "tiedenwerk-idle-texts:";

/** What this screen read last, for one that starts while the server is out of reach. */
function kept(locale: string): Messages | null {
  try {
    return JSON.parse(window.localStorage.getItem(KEY + locale) ?? "null") as Messages | null;
  } catch {
    return null;
  }
}

async function load(locale: string): Promise<Messages> {
  try {
    const response = await fetch(`/api/idle-texts?locale=${encodeURIComponent(locale)}`);
    if (!response.ok) throw new Error(`idle texts: ${response.status}`);
    const texts = (await response.json()) as Messages;
    try {
      window.localStorage.setItem(KEY + locale, JSON.stringify(texts));
    } catch {
      // No storage: it is read again next time.
    }
    return texts;
  } catch (error) {
    const last = kept(locale);
    if (last) return last;
    throw error;
  }
}

const byLocale = new Map<string, OnDemandModule<Messages>>();

/** The idle screen's words, fetched like its code: ahead of time, and again until they are there. */
export function idleTexts(locale: string): OnDemandModule<Messages> {
  let texts = byLocale.get(locale);
  if (!texts) byLocale.set(locale, (texts = new OnDemandModule(() => load(locale), { reloadWhenGone: false })));
  return texts;
}
