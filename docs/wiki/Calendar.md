# Calendar

The `/calendar` page — month and week views of your family's calendar, synced from Google + any local events you add by hand.

![Calendar — month view with per-person color-coded events](images/calendar-month-view.png)

<!-- TODO screenshot: week view variant -->

## Sources of events

The calendar surface unifies events from:

1. **Google Calendar (two-way sync)** — any calendar you've enabled in [Settings → Google Calendar](Google-Calendar). Events created or edited in Tiedenwerk are pushed back to Google; edits made on the Google side flow down at the next sync interval. Subject to Google's per-calendar permissions: a read-only subscribed calendar (holidays, sports schedules, etc.) stays read-only in Tiedenwerk too.
2. **CalDAV (two-way sync)** — any calendar connected in [Settings → Calendar → CalDAV](CalDAV). Nextcloud, Radicale, Baïkal, Fastmail, iCloud and friends: username + password, events written back on save. The recommended option if you're not in the Google ecosystem.
3. **iCalendar (`.ics`) feeds (read-only)** — any feed subscribed in [Settings → ICS](Calendar#icalendar-ics-feeds). iCloud Family Sharing, a school's published calendar, a club fixture list. Pulled on a schedule and never written back, because a published `.ics` URL is a snapshot, not an API.
4. **Local events** — added directly in the Tiedenwerk UI without selecting a Google, CalDAV or ICS calendar. Lives in `public.events` with no external link and never round-trips anywhere.
5. **Holidays** — calendars marked with the "holidays" badge get rendered with the 🎉 indicator and slightly different styling. **No school on its days** is a switch of its own beside it: public holidays with school, or a school calendar whose closing days are ordinary events, are both possible. A calendar you marked before the two were apart keeps doing both.
6. **Waste-pickup calendars** — calendars marked with the "waste pickup" badge are *hidden* from the calendar view and show up only on the waste widget. Avoids cluttering month view with weekly bin reminders.

## Month view

The default. 35-42 cells, one per day in the month. Each day shows:

- The day number (today highlighted with the monthly theme color)
- Up to 3 event chips, color-coded per person
- Holiday indicator if applicable
- Birthdays as all-day chips ("Lena wird 10"), behind the **Birthdays** chip (see below)

Tap a day → day-detail panel slides in showing all events + birthdays + holidays for that date.

## Week view

7-column hourly grid for the active week, like a typical calendar app. Useful for time-bound planning. Time-of-day events show as colored blocks; all-day events float at the top.

Events happening at the same time split the day's width between them and sit side by side, widening again as soon as nothing is beside them. When a slot is split, the block shows just the title — hover (or tap) for the full time and location. The grid normally runs 6:00–22:00 and stretches automatically when the week contains anything earlier or later, so no event is ever hidden off-grid.

## Moving an event by hand

Hold an event and drag it to where it belongs, on every screen: the wall, a tablet, a phone, a computer.

- **In the week** the event moves to another day and time in steps of 15 minutes. Its new time and day stand beside it, and its old place stays visible with a dashed outline. With a finger, hold the event for a moment until it lifts; a tap still opens it and a swipe still scrolls. With a mouse, drag at once.
- **Longer or shorter.** With a finger, let go after the event has lifted without moving it: it gets a handle at the top and at the bottom. With a mouse, pull the lower edge. 15 minutes is the least.
- **At the edge** the view scrolls, and then goes on to the next or the previous week. Held at the bottom or the top, it shows later or earlier hours. An event in the hours stays within its day: it can end at midnight, not after it.
- **In the month**, and for the all-day row of the week, only the day changes. The times stay, and an event over several days keeps its length. A phone's month shows dots, so there you move events in the week.
- **Undo** stands there for six seconds and puts the event back. After *all events* it brings back every occurrence as it was. When days you deleted or changed on their own make that impossible, the message says so and offers no Undo.
- **A repeating event** asks whether you mean *this event* or *all events*, as editing does. *Cancel* puts it back. After *this event* and Undo, the occurrence is back at its old time but still counts as changed on its own: a later change of the time for all events leaves it where it is.
- **Is that person busy?** When the same person already has something at that time, it says so. You can drop the event there all the same.
- **What stays put:** events from calendars you can only read, holidays and birthdays. The calendar says why.

The event is saved as soon as you drop it, and goes to Google or CalDAV like any other edit. If it was changed on another screen meanwhile, that change stands and the calendar tells you. If it cannot be saved, it goes back.

**With the keyboard:** select an event with Tab. **Shift** and the arrow keys move it, **+** and **−** change its length in the week, **Enter** saves and **Esc** puts it back.

## Per-person colors

Each event is color-coded by the person it's assigned to. This works the same for every provider — Google, CalDAV and `.ics` feeds all run through the same assignment, so a household with no Google account gets per-person colors exactly like one with. Assignment happens in three ways:

1. **Whole calendar → one person** — set per calendar in [Settings → Google Calendar](Google-Calendar), in [Settings → CalDAV](CalDAV) (pencil icon on the calendar) or in Settings → ICS when you add or edit a feed. Right when a calendar belongs to one person: a partner's iPhone calendar, a child's school feed.
2. **Per-event mapping rule** — `contains "Emma"` / `starts_with "Mama:"` → assign to Emma. Right when one calendar carries several people's events. One set of rules applies to **all** providers, not just Google.
3. **Manual override** — edit a local event and pick the person directly

The first two are checked in that order: a calendar assigned to a person stays assigned to them, and rules are only consulted for calendars left unassigned.

If no rule matches, the event is "family-wide" (gray accent).

## Adding an event

The blue "+ New event" button opens a dialog:

- Title (required)
- All-day toggle
- Start + end (date picker)
- Person assignment (or "family")
- **Calendar** — pick any of your Google calendars (event will round-trip to Google) or "Local only" (stays inside Tiedenwerk)
- **Location** (optional) — type three letters or more for place and address suggestions from OpenStreetMap, through [Photon](https://photon.komoot.io): shops, schools, doctors and landmarks as well as streets. Places near your [weather location](OpenWeatherMap) come first, and well-known places elsewhere still show, so "Eiffel Tower" finds Paris. With no weather location, suggestions come from the country of your [holiday region](#holidays), or the whole world when none is picked. Names come in the app's language (English, German or French; other languages get each place's local name), and each address is written the way its country writes it, led by the place's name when it has one. Tiedenwerk makes the searches from its own server and keeps answers for a day, so a repeated search stays on your network
- **Notes** (optional) — shown in the event's details
- **Repeat** (Tiedenwerk's own calendars) — daily, weekly, every 2 weeks, monthly, monthly on a weekday (the first Monday, the last Friday), yearly, at an interval of your own (every 4 weeks, every 3 months) or on custom days, with an optional last day; see [Repeating events](#repeating-events)

Events show up immediately for everyone in the family. If you picked a Google calendar, the event lands on Google within a few seconds and the next sync round-trip cements it. Edits and deletes also propagate.

If Google or the CalDAV server cannot be reached, the change is saved on the board and the event says *Not sent to its calendar yet*. The next sync sends it, and does not put the old version back meanwhile. When the same field was changed in the other calendar too, that calendar's version is kept and the event says so. A change the other calendar never accepts stays on the board, marked *Not sent* with the reason.

Tap any existing event → edit dialog with the same fields. Another **Calendar** moves the event there: it is made in the new calendar and deleted from the old one. If Google or the CalDAV server does not take it, the event stays where it was. A repeating event stays in its calendar. Delete via the trash icon — a confirmation dialog guards it, and an "Undo" toast appears afterward to restore it. For an event from Google or a CalDAV server, Undo makes the event there again; what only that service knew, such as guests or reminders set on a phone, does not come back. If it cannot be sent, a message says so.

## Repeating events

An event in one of Tiedenwerk's own (local) calendars can repeat: daily, weekly, every 2 weeks, monthly on the date or on a weekday of the month (*On the first Monday*, *On the last Friday*), yearly, every so many days, weeks, months or years, or weekly on the days you pick, until a last day or with no end. When the day you picked is not one the repeat falls on, the form says when the first event is. The event's details say how it repeats ("Repeats weekly on Mon, Wed, until 31 December 2027").

- **Changing an occurrence** asks whether the change is for **this event** or **all events**. For all events:
  - a new title, place or person goes to every occurrence, except one where you changed that on its own;
  - a new time, day or length applies from that occurrence on, or from today if it is still to come. Earlier occurrences stay as they were, and so do occurrences you changed or deleted on their own. Moving the occurrence by a few days moves the series by as many.
- **A new repeat** applies to the series in the same way, after asking. **Never** asks too, then ends the series at that occurrence: it and the earlier ones stay, the later ones are deleted.
- **Deleting an occurrence** asks: **this event** (with Undo, like any event), **this and following events**, or **all events**.
- **A plain event becomes a repeating one** by giving it a repeat when you edit it.
- **The clock stays put.** Occurrences keep their wall-clock time across daylight-saving changes, in the time zone of the device that made the series. A monthly event on the 31st falls on the last day of shorter months, and a yearly one on 29 February on the 28th in other years.

Each occurrence is an ordinary event, so it shows everywhere events do: the calendar, the Home widgets, reminders, the published feed and the Integration API. Tiedenwerk keeps occurrences about four months ahead for a daily repeat, thirteen months for weekly, three years for monthly and ten years for yearly; the `extend-event-series` job (every night at 03:20, in the `cron` container) tops each series up about once a month, and an occurrence you deleted on its own is never made again.

Google and CalDAV calendars keep their own repeats: set those up in Google Calendar or your CalDAV app, and they sync into Tiedenwerk as usual.

## Day-detail panel

Tapping any day in month view (or any block in week view) opens a side panel with:

- Date + day name
- Holiday card if applicable
- Event list for that day, grouped by all-day → timed → ended
- Birthday cards for anyone celebrating that day, with a cake: read-only, a tap opens the birthday on [Birthdays](Birthdays)
- Add-event quick action

The day panel is the main "interaction" surface — month/week views are glance surfaces.

### Birthdays in the calendar

Every birthday on the [Birthdays](Birthdays) page, family members' birth dates included, shows as an all-day entry on its day: "Lena wird 10", or "Oma Helga hat Geburtstag" when the year is unknown. 29 February is shown on 1 March in years without one. They are read-only here; tapping one opens it on the Birthdays page, where it is edited.

The **Birthdays** chip beside the person chips shows and hides them. It is on by default and is kept for the whole family, like the other display switches in **Settings → Calendar** (where the same switch is, as *Birthdays*). A family with forty imported contacts can turn it off.

## Quick patterns

- **"What's on this week"** → tap any day in the current week, then arrow through
- **"Find an event"** → use the search field in the calendar's control row — see [Event search & links](#event-search--links) below

## Event search & links

The control row above the month/week grid has a search field: type 2+ characters and it matches against every event's title, location, and description (case-insensitive), searching across your full event history — not just the visible month. Tap a result to jump straight to it.

Every event also has a shareable link that deep-links to its date and opens it directly (`?event=<id>&date=<date>`) — useful for pasting into a family chat ("here's the appointment"). Opening the link jumps the calendar to that date and opens the event dialog automatically; the back button closes the dialog instead of leaving the calendar.

## Publish your calendar (ICS feed)

Settings → **Calendars & holidays** has a **Calendar feed (ICS)** card. Tap **Create feed link** to generate a secret, read-only ICS URL for your family's events, then paste it into Google Calendar ("From URL"), Apple Calendar, or Outlook to subscribe — external calendar apps pull your Tiedenwerk events on their own refresh schedule from there. **Show link** brings the same link up again for another app; **Rotate link** replaces it and **Turn feed off** ends it, and either way every app subscribed to the old link stops updating. With a settings PIN set, all of these need it.

The link is a shared secret: anyone who has it can read your family's events (title, time, location), so treat it like a password. If it leaks, tap **Rotate link** on the same card — that invalidates the old URL and issues a new one, and you'll need to re-subscribe every calendar app that was using it.

## Holidays

Public holidays follow the country and state picked under **Settings → Holidays** (or in the setup wizard's first step): 38 countries, with every German Land, Austrian Bundesland and Swiss canton, from the maintained date-holidays data. Holidays that apply to only part of a state or canton (Augsburg's Peace Festival, a Swiss commune's own days) aren't included; add them as school holidays, or mark a calendar that has them as holidays. School holidays live on the same page: your own entries, any calendar marked as holidays (every day on it counts as no school, except well-known observances such as Halloween, Valentine's Day or Mother's Day), and — where OpenHolidays covers the country — school holidays fetched for your region.

### School holidays from OpenHolidays

Once someone picks where the family lives, in a country the [OpenHolidays API](https://www.openholidaysapi.org) covers (every offered country except the UK and the US), Tiedenwerk fetches that region's school holidays about once a week, and **Refresh now** fetches them straight away. The request goes to `openholidaysapi.org` and carries only the country, the region and the school type, never anything about the family. The switch on the same page turns it off for your family and removes the fetched holidays; your own entries and holiday calendars are never touched by the sync, on or off. The data is from OpenHolidays under the [ODbL](https://opendatacommons.org/licenses/odbl/1-0/). Region, school-type and holiday names come in the family's language, so they match what the household reads on the calendar, whichever language a device's interface is in. That is the language last picked under **Settings → Language**; until someone picks one, it is the language of the holiday country: German for Germany, Austria, Liechtenstein and Switzerland (Switzerland's majority language, so a family in Geneva picks French there), French for France, Monaco, Luxembourg and Belgium, and English for everywhere else. Public-holiday names in the schedule, the family summary and for assistants follow the same rule.

The weekly fetch is a job of the scheduler (the `cron` container, ofelia), which reads its jobs from the webapp container's labels only when it starts. After upgrading to the release that brought the sync, recreate the scheduler as well as the webapp — `docker compose up -d --no-deps --force-recreate cron` with the `-f` files you normally use, or `./start.sh restart` — or the weekly refresh never runs. The Diun self-update and `./start.sh up` do this themselves from that release on. The job looks once an hour, counted from the scheduler's start, whether a family's week is up.

Self-hosters can turn the sync off for the whole install with `SCHOOL_HOLIDAY_SYNC=off` in `webapp/docker/.env` (then `docker compose up -d webapp`). Nothing is fetched after that and the switch and region controls disappear, but school holidays fetched before it stay and keep counting as no school: they are still correct, and a failed fetch keeps them the same way. Settings → Holidays still lists them, with OpenHolidays' attribution, and offers to remove them; they also go when the family picks a different region.

Some countries have no school regions at OpenHolidays, so there is none to pick: the holidays are those of the whole country, and in Belgium those of your language community. For many of them, Ireland and Sweden among them, OpenHolidays has no school holidays at all yet. The card then says so; enter them as your own school holidays.

Known gaps in OpenHolidays' data, not Tiedenwerk's: Zürich (`CH-ZH`) has no Sportferien, and the Graubünden Region Maloja (`CH-GR-ML`) has only its autumn and Christmas breaks. Add the missing weeks as your own school holidays.

## Calendar mapping rule editor

Hidden under [Settings → Google Calendar](Google-Calendar). Useful when:

- One shared family calendar, want each person's events colored differently → use rules to auto-assign by title pattern
- Subscribed to a calendar that mixes events for multiple people (school, sports club) → rules split it

The rules are family-wide and are applied to Google, CalDAV and `.ics` events alike — the editor lives on the Google page for historical reasons, not because the rules are a Google feature.

> **Known limitation.** That editor is only rendered once a Google account is connected, so a household using only CalDAV or `.ics` feeds currently has no way to create or edit rules, even though rules it already has are still applied at sync time. Until that is fixed, assign the whole calendar to a person instead (option 1 above), which works everywhere.

Full match-type reference and the **Test** button: see [Google-Calendar → Mapping rules](Google-Calendar#mapping-rules).

## iCalendar (.ics) feeds

Read-only `.ics` feeds shipped in v1.0.19 and live alongside Google Calendar. The two providers can coexist — a typical setup is "Google for the family's main shared calendar (read/write) plus iCloud Family Sharing as an .ics feed for the partner's iPhone calendar (read-only)".

Add a feed at `/settings/ics`:

1. Paste the feed URL. `webcal://` links from iCloud and Google's "secret iCal address" are auto-rewritten to `https://`.
2. Click **Test** — Tiedenwerk fetches the feed and reports the event count + the first event's title so you can sanity-check before saving. The feed may be on your home network (a NAS, Nextcloud): use that device's address. `localhost` is the Tiedenwerk server itself and is refused, for the test and for syncing.
3. Set a name, color, and (optionally) the family member it represents.
4. Click **Sync now** any time to refresh; otherwise the feed re-syncs every 30 minutes via cron. ETag conditional GETs mean a 304 from the upstream is a no-op (no re-parse).

A feed that cannot be read says so with the reason on this page and marks **Calendar** in the settings; its events stay as they were. If the feed was read but some events could not be saved, the next runs try again, three times in all, then once a week, when the feed changes, or when you press **Sync now**.

Recurring events are expanded server-side and capped at 200 instances per calendar. A sync reads the last 30 days and the time ahead (60 days unless you choose more under *Sync range*).

**The past stays.** The first read of a calendar goes a year back, as far as the feed has it (2,000 past events at most, the newest). After that, events stay when they leave the 30 days, for two years; the nightly clean-up then removes them. An event that disappears from the feed within the last 30 days or ahead of now is removed, and so are the old dates of a series that was changed. When you remove the calendar, or give it the address of a different one, its past goes too; a renewed link to the same calendar keeps it, also when it is still empty at first. When you page further back than a calendar goes here, the calendar says which one and since when. Calendars you had before this version are read a year back at their next sync.

ICS sources Tiedenwerk handles cleanly today: iCloud Family Sharing, Google's "secret iCal address", Outlook/Office 365 calendar publishing, most CalDAV providers (via their published `.ics` URL), school district calendars, sports league schedules.

If the calendar you want is served over CalDAV, prefer [CalDAV](CalDAV) over its published `.ics` URL — you get authentication and write access instead of an anonymous read-only snapshot.

## CalDAV

Full two-way sync with any CalDAV server: Nextcloud, Radicale, Baïkal, SOGo, Synology, Fastmail, iCloud. Connect once with a username and password, pick which calendars to sync, and events created or edited in Tiedenwerk are written straight back to the server. Conflicting edits are caught with ETag preconditions rather than silently overwritten.

See [CalDAV](CalDAV) for setup, provider URLs and troubleshooting.

## What's not supported

- **Attendees / invites.** Google events show their attendees in the day panel as read-only text; you can't RSVP or invite people from Tiedenwerk, and CalDAV writes carry no `ATTENDEE` lines.
- **Editing read-only subscribed calendars** — if the provider itself marks the calendar as read-only (someone else's calendar shared with you, public holiday calendars, etc.), Tiedenwerk can't write to it either. CalDAV calendars in that state get a "Read-only" badge.
- **Writing to ICS feeds.** ICS support is read-only by design — feeds are published-only URLs with no write semantics. Use CalDAV or Google Calendar for editable family events.
- **Editing one occurrence of a Google or CalDAV repeating event.** A series is a single resource on the server; Tiedenwerk edits whole events, so it declines the edit rather than rewriting every occurrence. Change it in your calendar app instead.

## Related

- [Google-Calendar](Google-Calendar) — connect Google + per-event mapping rules
- [Birthdays](Birthdays) — birthdays appear in the calendar; managed separately
- [Themes](Themes) — date formatting per locale + the holiday country picker
- [Self-hosting](Self-hosting#backing-up-your-data) — the JSON export vs. the ICS feed, and when to use each
