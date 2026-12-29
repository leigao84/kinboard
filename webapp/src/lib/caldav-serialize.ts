import { buildVEventLines, foldLine, icsDtstamp, wrapVCalendar, type ExportEvent } from "@/lib/ics-export";
import { parseIcsEvents, type IcsEvent } from "@/lib/ics-fetcher";

/**
 * Serialize a Tiedenwerk event into the calendar object a CalDAV PUT
 * expects: a complete VCALENDAR document containing exactly one VEVENT. For
 * a *new* event; an edit goes through `patchCaldavCalendarObject`, which
 * keeps everything on the server that Tiedenwerk knows nothing about.
 *
 * The VEVENT body itself comes from lib/ics-export.ts, unchanged, so the
 * outbound ICS feed and CalDAV writes agree on the awkward parts (all-day
 * DTEND exclusivity, RFC 5545 escaping, 75-octet folding).
 */

/** Marker on the external-id column identifying a CalDAV-backed event. */
export const CALDAV_ID_PREFIX = "caldav:";

/**
 * Separator ics-fetcher.ts uses when expanding a recurring master into
 * instances (`<uid>__<instance start ISO>`). An event whose UID carries
 * it is a *projection* of a series, not a resource of its own — writing
 * it back would rewrite every occurrence.
 */
const RECURRENCE_INSTANCE_SEPARATOR = "__";

/** The iCalendar UID behind a stored `caldav:<uid>` external id. */
export function caldavUidFromExternalId(externalId: string | null): string | null {
  if (!externalId?.startsWith(CALDAV_ID_PREFIX)) return null;
  const uid = externalId.slice(CALDAV_ID_PREFIX.length);
  return uid.length > 0 ? uid : null;
}

export function caldavExternalId(uid: string): string {
  return `${CALDAV_ID_PREFIX}${uid}`;
}

/**
 * True for events that are one occurrence of a recurring series.
 *
 * Tiedenwerk's event editor edits a single event; a series lives in one
 * calendar object with an RRULE, so "move this Tuesday's swimming" would
 * either move all of them or need a RECURRENCE-ID override the local
 * schema has nowhere to put. Both are worse than declining the edit and
 * saying so — the same line the wiki already draws for the local event
 * editor ("add recurring events in your calendar app").
 */
export function isRecurrenceInstance(externalId: string | null): boolean {
  const uid = caldavUidFromExternalId(externalId);
  return uid !== null && uid.includes(RECURRENCE_INSTANCE_SEPARATOR);
}

/**
 * The UID of an event Tiedenwerk creates: the row's own id, which is unique.
 * A create whose answer never arrived has then still left one object there,
 * not one per try (lib/caldav-unsent.ts), as with Google's event ids.
 */
export function caldavUidForRow(rowId: string): string {
  return `${rowId}@tiedenwerk`;
}

/** The row an external id was made from by `caldavUidForRow`; null for another UID. */
export function rowIdForCaldavEvent(externalId: string): string | null {
  return /^caldav:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})@tiedenwerk$/.exec(externalId)?.[1] ?? null;
}

/** The object on the server is one this event cannot be written into. */
export class CaldavObjectError extends Error {
  /** `repeats`: it is a repeating event now. */
  constructor(message: string, readonly repeats = false) {
    super(message);
    this.name = "CaldavObjectError";
  }
}

/**
 * No SEQUENCE property is emitted. RFC 5545 uses it to order revisions of
 * an event among *attendees*, and Tiedenwerk writes no ATTENDEE lines —
 * these are a household's own events, not invitations. Change detection
 * between Tiedenwerk and the server rides on ETags instead, which is both
 * finer-grained and doesn't need a revision counter in the schema.
 */
export function buildCaldavCalendarObject(
  event: ExportEvent,
  uid: string,
  timeZone: string,
): string {
  return wrapVCalendar(buildVEventLines(event, uid, icsDtstamp(timeZone), timeZone));
}

/** One content line: its raw text as the server sent it (folds included) and its unfolded form. */
interface ContentLine {
  raw: string;
  text: string;
}

function contentLines(document: string): ContentLine[] {
  const lines: ContentLine[] = [];
  for (const raw of document.split(/\r?\n/)) {
    const last = lines[lines.length - 1];
    if (/^[ \t]/.test(raw) && last) {
      last.raw += `\r\n${raw}`;
      last.text += raw.slice(1);
    } else if (raw !== "") {
      lines.push({ raw, text: raw });
    }
  }
  return lines;
}

const propertyName = (line: string) => /^[A-Za-z0-9-]+/.exec(line)?.[0].toUpperCase() ?? "";
/** For BEGIN, END and UID, whose parameters (if any) hold no colon. */
const propertyValue = (line: string) => line.slice(line.indexOf(":") + 1).trim();

/**
 * What Tiedenwerk writes into a VEVENT, each group with the properties that
 * say the same thing in another form and would contradict the new value.
 */
const OWNED: Array<{ write: string[]; stale: string[] }> = [
  { write: ["DTSTART", "DTEND"], stale: ["DURATION"] },
  { write: ["SUMMARY"], stale: [] },
  { write: ["LOCATION"], stale: ["GEO", "X-APPLE-STRUCTURED-LOCATION"] },
  { write: ["DESCRIPTION"], stale: ["X-ALT-DESC"] },
];

/** The VEVENT of `uid`: first and last line index. A series' overrides come second to its master. */
function findVEvent(lines: ContentLine[], uid: string): { begin: number; end: number } | null {
  const found: Array<{ begin: number; end: number; uid: string | null; override: boolean }> = [];
  const stack: string[] = [];
  lines.forEach(({ text }, i) => {
    const name = propertyName(text);
    if (name === "BEGIN") {
      stack.push(propertyValue(text).toUpperCase());
      if (stack.length === 2 && stack[1] === "VEVENT") found.push({ begin: i, end: -1, uid: null, override: false });
    } else if (name === "END") {
      if (stack.length === 2 && stack[1] === "VEVENT") found[found.length - 1].end = i;
      stack.pop();
    } else if (stack.length === 2 && stack[1] === "VEVENT") {
      if (name === "UID") found[found.length - 1].uid = propertyValue(text);
      if (name === "RECURRENCE-ID") found[found.length - 1].override = true;
    }
  });
  const complete = found.filter((v) => v.end > 0);
  const own = complete.length === 1 ? complete : complete.filter((v) => v.uid === uid);
  return own.find((v) => !v.override) ?? (own.length === 1 ? own[0] : null);
}

/** Wall-clock time in `timeZone` as iCalendar writes it: `20261005T090000`. */
function wallClock(instant: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone, hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(instant));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}${get("month")}${get("day")}T${get("hour")}${get("minute")}${get("second")}`;
}

/** `20261005T090000` read as if it were UTC. */
function asUtc(wall: string): number {
  const [, y, mo, d, h, mi, s] = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/.exec(wall)!;
  return Date.UTC(+y, +mo - 1, +d, +h, +mi, +s);
}

/**
 * Whether another instant has the same wall-clock time in this zone: the hour
 * that comes twice when the clocks go back. RFC 5545 (3.3.5) reads such a time
 * as the first of the two and has no way to write the second. Asked of the
 * zone, not of a parser: ours reads it as the second.
 */
function comesTwice(instant: number, timeZone: string): boolean {
  const DAY = 86_400_000;
  const wall = wallClock(instant, timeZone);
  return [instant - DAY, instant + DAY].some((near) => {
    const offset = asUtc(wallClock(near, timeZone)) - near;
    const other = asUtc(wall) - offset;
    return other !== instant && wallClock(other, timeZone) === wall;
  });
}

/**
 * `DTSTART:<UTC>` as wall-clock time in the zone the server's own line names.
 * Null when that would not surely name the same instant, and UTC has to.
 */
function inServerZone(line: string, zoneLine: string | undefined): string | null {
  const utc = /^(DTSTART|DTEND):(\d{8}T\d{6})Z$/.exec(line);
  const zone = zoneLine && /;TZID=("[^"]*"|[^;:]*)/i.exec(zoneLine)?.[1];
  if (!utc || !zone) return line;
  const instant = asUtc(utc[2]);
  const timeZone = zone.replaceAll('"', "");
  try {
    return comesTwice(instant, timeZone) ? null : `${utc[1]};TZID=${zone}:${wallClock(instant, timeZone)}`;
  } catch {
    return null; // Not an IANA name ("W. Europe Standard Time").
  }
}

/**
 * The server's calendar object with this event's edit in it.
 *
 * CalDAV has no partial update: a PUT replaces the whole resource. Building
 * that resource from the row alone dropped everything Tiedenwerk does not
 * store — the reminder set on a phone, guests, categories, the time zone. So
 * the object is taken as it is on the server and only the properties whose
 * value really differs are replaced; every other line goes back as it came,
 * byte for byte.
 *
 * Throws when the object does not contain the event: a rebuilt one would lose
 * exactly what this function is for.
 */
export function patchCaldavCalendarObject(
  current: string,
  event: ExportEvent,
  uid: string,
  timeZone: string,
): string {
  const lines = contentLines(current);
  const target = findVEvent(lines, uid);
  if (!target) throw new CaldavObjectError("the calendar object on the server does not contain this event");

  const wanted = vEventProperties(event, uid, timeZone);
  const onServer = serverProperties(current, uid, timeZone);
  const stamp = icsDtstamp(timeZone);

  // The event's own properties end where its first alarm begins.
  let firstChild = target.begin + 1;
  while (firstChild < target.end && propertyName(lines[firstChild].text) !== "BEGIN") firstChild++;
  const properties = lines.slice(target.begin + 1, firstChild);
  const serverLine = (name: string) => properties.find((l) => propertyName(l.text) === name)?.text;

  // Made a repeating event since the last sync: an edit of one appointment
  // must not move them all.
  if (serverLine("RRULE") || serverLine("RDATE")) throw new CaldavObjectError("the event repeats on the server now", true);

  const drop = new Set<string>(["DTSTAMP", "LAST-MODIFIED"]);
  const add = [`DTSTAMP:${stamp}`];
  if (serverLine("LAST-MODIFIED")) add.push(`LAST-MODIFIED:${stamp}`);
  for (const { write, stale } of OWNED) {
    if (onServer && write.every((name) => onServer.get(name) === wanted.get(name))) continue;
    for (const name of [...write, ...stale]) drop.add(name);
    const utc = write.flatMap((name) => wanted.get(name) ?? []);
    // Start and end in the event's own zone, or both in UTC.
    const zoned = utc.map((line) => inServerZone(line, serverLine(propertyName(line)) ?? serverLine("DTSTART")));
    add.push(...(zoned.every((line) => line !== null) ? zoned : utc));
  }

  return [
    ...lines.slice(0, target.begin + 1).map((l) => l.raw),
    ...properties.filter((l) => !drop.has(propertyName(l.text))).map((l) => l.raw),
    ...add.map(foldLine),
    ...lines.slice(firstChild).map((l) => l.raw),
  ].join("\r\n") + "\r\n";
}

/** An event's properties as `buildVEventLines` writes them, by name. */
function vEventProperties(event: ExportEvent, uid: string, timeZone: string): Map<string, string> {
  return new Map(buildVEventLines(event, uid, "", timeZone).map((line) => [propertyName(line), line]));
}

/** The event in a calendar object as the sync reads it; null when it is not in it, or repeats. */
export function parseCaldavCalendarObject(document: string, uid: string): IcsEvent | null {
  const everything = { start: new Date(-8.64e15), end: new Date(8.64e15) };
  return parseIcsEvents(document, everything).find((e) => e.uid === uid) ?? null;
}

/** The same, for the event as the sync reads it from a calendar object. */
function serverProperties(document: string, uid: string, timeZone: string): Map<string, string> | null {
  const parsed = parseCaldavCalendarObject(document, uid);
  return parsed ? vEventProperties({ id: uid, ...parsed }, uid, timeZone) : null;
}
