import type { MusicNode } from "../types";

/** How a name is compared: without case, accents, spaces and punctuation. "1 Live!" is "1live". */
export const plain = (text: string) => text.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

export const isCalled = (node: MusicNode, query: string) => plain(query) !== "" && plain(node.title) === plain(query);

/** What is called exactly that, then what begins with it, then what holds it; within these as the server had them. */
export function bestFirst(query: string, nodes: MusicNode[]) {
  const wanted = plain(query);
  if (!wanted) return nodes;
  const rank = ({ title }: MusicNode) => {
    const name = plain(title);
    return name === wanted ? 0 : name.startsWith(wanted) ? 1 : name.includes(wanted) ? 2 : 3;
  };
  return nodes.toSorted((a, b) => rank(a) - rank(b));
}

/** A station is listed once per entry in a directory: with the same name and picture, the first one is enough. */
export function eachOnce(stations: MusicNode[]) {
  const seen = new Set<string>();
  return stations.filter(({ title, artworkUrl }) => {
    const key = JSON.stringify([plain(title) || title, artworkUrl]);
    return !seen.has(key) && seen.add(key);
  });
}

/**
 * The music sources of Music Assistant 2.11.3, by domain, in which no
 * broadcaster can be searched. Whether one can is not in what the server says
 * about a source: "search" is all it has, and Apple Music has that too without
 * being a directory of broadcasters.
 */
const NO_STATIONS = new Set(
  `ambient_sounds apple_music audible audiobookshelf bandcamp bookorbit builtin emby feiniu_music
  filesystem_google_drive filesystem_local filesystem_onedrive filesystem_yandex_disk gpodder ibroadcast
  internet_archive itunes_podcasts jellyfin musicme neteasecloudmusic nicovideo nugs opensubsonic overcast phishin
  plex pocketcasts podcast_index podcastfeed qobuz qqmusic rain_mood soundcloud spotify storytel teddycloud telmore
  tidal webdav yandex_music yousee ytmusic zvuk_music`.split(/\s+/),
);
/** True only when every source is known not to have them. One that is not known, or is away now, may. */
export const lacksStations = (domains: (string | null | undefined)[]) =>
  domains.length > 0 && domains.every((domain) => !!domain && NO_STATIONS.has(domain));
