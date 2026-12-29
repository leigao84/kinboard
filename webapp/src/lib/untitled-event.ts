/** What an event without a title is called here; the ICS and CalDAV syncs store it, and so does Google's. */
export const UNTITLED_EVENT = "(untitled)";

/** The title for Google: an event that has none there does not get our placeholder as one. */
export function titleForProvider(title: string): string {
  return title === UNTITLED_EVENT ? "" : title;
}
