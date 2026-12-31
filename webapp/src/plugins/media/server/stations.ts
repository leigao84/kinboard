import { z } from "zod";
import { uri } from "./handles";
import { plain } from "./hits";

const mapping = z.object({ provider_domain: z.string(), item_id: z.coerce.string() });
const station = z.object({
  uri,
  name: z.string(),
  provider_mappings: z.array(mapping).nullish().catch(null),
});
export type Station = z.infer<typeof station>;
/** What it says about one station, or undefined for anything else. */
export const stationOf = (raw: unknown) => station.safeParse(raw).data;

/** The same broadcaster, also when the library and a directory have it under two addresses. */
function same(a: Station, b: Station) {
  if (a.uri === b.uri || (plain(a.name) !== "" && plain(a.name) === plain(b.name))) return true;
  return !!a.provider_mappings?.some((x) =>
    b.provider_mappings?.some((y) => x.provider_domain === y.provider_domain && x.item_id === y.item_id),
  );
}

/** The one after or before what plays, round and round; from a station that is none of them, the first or the last. */
export function neighbour(list: Station[], playing: Station | undefined, step: 1 | -1): Station | undefined {
  const at = playing ? list.findIndex((one) => same(one, playing)) : -1;
  if (at < 0) return list.at(step === 1 ? 0 : -1);
  return list[(at + step + list.length) % list.length];
}

const FRESH_MS = 600_000;

/** The family's favourite stations, which next and previous go through while one plays: a station has no next song. */
export class Stations {
  private kept?: { at: number; list?: Station[]; asked: Promise<Station[]> };

  constructor(
    private readonly load: () => Promise<unknown>,
    /** The answer came after somebody had stopped waiting for it. */
    private readonly late: () => void,
    private readonly patience = 400,
  ) {}

  all(): Promise<Station[]> {
    if (!this.kept || Date.now() - this.kept.at > FRESH_MS) {
      const asked = this.load().then((raw) => z.array(z.unknown()).parse(raw).flatMap((one) => stationOf(one) ?? []));
      const kept: NonNullable<typeof this.kept> = (this.kept = { at: Date.now(), asked });
      asked.then(
        (list) => (kept.list = list),
        () => this.kept === kept && this.clear(),
      );
    }
    return this.kept.asked;
  }

  /** Whether there is one to change to. No longer than a moment: the players do not wait for it. */
  async several(): Promise<boolean> {
    const asked = this.all().catch((): Station[] => []);
    if (this.kept?.list) return this.kept.list.length > 1;
    let timer: ReturnType<typeof setTimeout>;
    const enough = new Promise<undefined>((resolve) => (timer = setTimeout(() => resolve(undefined), this.patience)));
    const list = await Promise.race([asked, enough]);
    clearTimeout(timer!);
    if (!list) void asked.then((found) => found.length > 1 && this.late());
    return (list?.length ?? 0) > 1;
  }

  /** An event of Music Assistant. True when it was about a station. */
  heard(event: string, data: unknown): boolean {
    if (!/^(favorite_updated|media_item_(added|updated|deleted))$/.test(event)) return false;
    if (z.object({ media_type: z.literal("radio") }).safeParse(data).error) return false;
    this.clear();
    return true;
  }
  clear() {
    this.kept = undefined;
  }
}
