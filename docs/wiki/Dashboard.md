# Dashboard

The home screen at `/` — the page that's on the kitchen wall ~99% of the time.

![Dashboard in portrait, kitchen-kiosk view: clock, family avatars, a pinned note, weather, events, schedule and birthdays](images/dashboard-portrait.png)

<!-- TODO screenshot: landscape variant on desktop · light-mode variant in `images/dashboard-portrait-light.png` -->

## Layout

The dashboard is a **monthly-themed clock + widget grid** designed to glance at, not interact with. From top to bottom:

1. **Logo + nav drawer trigger** (top corner)
2. **Clock** — large centered, time + day + date + family-members avatars (with status)
3. **Day card** — what matters at this time of day, across the whole width
4. **Widget grid** — the configurable section, see below

The clock follows the [monthly theme](Themes) color. Date format follows the active locale.

## Day card

One card at a fixed place above the others. Its content changes with the time of day on the family's clock (Settings → Language); its size and the cards around it do not.

| When | Large | Short lines, up to three |
|---|---|---|
| **Morning**, 4:00 to 11:00 | When school starts for each child and what to pack, else the first appointments | More appointments, the bin collected today, rain on the way, open tasks |
| **Afternoon**, 11:00 to 17:00 | The next two appointments, "in 50 minutes" when one is close | Open tasks, dinner, the bin to put out this evening, rain |
| **Evening**, 17:00 to 21:00 | Tonight's appointment or dinner (until 20:00), and the start of tomorrow | The bin to put out, tomorrow's first appointment, open tasks |
| **Late evening and night** | The next morning, drawn quieter | The bin collected tomorrow, tomorrow's temperatures |

- **Tabs.** *Morning*, *Afternoon* and *Evening* show another part of the day; one that is over today shows tomorrow's. A minute after the last touch the card is back at the present.
- **Tap** an appointment, school, a dish, the bins or the tasks to open them.
- **Whole-day appointments**, and trips of several days that are under way, are large when there is nothing else to show large. Otherwise the first one is on the first short line, and any others come after the more urgent lines.
- **What it reads.** School comes from the [timetable](Schedule) of people marked as a child, minus weekends, holidays and school breaks; what to pack from the packing list there; dinner from the meal plan; the bins from the same entries as the waste collection card. Open tasks are those due today or overdue. If something could not be loaded, the card names it.

It is on by default on every screen that has no layout of its own. **Settings → Widgets → Day card on Home** switches it off for the whole family; the today strip, a row under the clock with today's remaining appointments, is then back. On a [designed Home](Layouts#home) it is a widget you place yourself.

## Widget grid

The main dashboard area. Widgets are toggle-able per family in **Settings → Widgets**.

| Widget | What |
|---|---|
| **Weather** | Current temperature, wind, 6-day forecast with each day's chance of rain, 0% included. Tap → full weather modal. See [OpenWeatherMap](OpenWeatherMap). |
| **Upcoming events** | Next 3-5 calendar events (today + future), plus any task ticked *Show under Events on Home* (see [Tasks](Tasks)). Tap → `/calendar`. |
| **Schedule** | Today's school periods for selected child. Tap → `/schedule`. See [Schedule](Schedule). |
| **Birthdays** | Closest 3 upcoming birthdays with countdown. Tap → `/birthdays`. See [Birthdays](Birthdays). |
| **Week overview** | 7-day strip with event/task density per day. |
| **Meal plan** | Today's planned meals (breakfast / lunch / dinner / snack). See [Recipes](Recipes). |
| **Waste collection** | Next pickups grouped by waste type. Reads the calendars marked as a "waste pickup" calendar, from any source; an entry there that names no bin the app knows is listed under its own title, one that names two ("Restmüll und Biotonne", "Gelbe und blaue Tonne") gives a row for each, and one that names a known and an unknown bin ("Restmüll und Sperrmüll") gives the known bin and its own title. While no calendar is marked, it looks for bin names in every calendar. If your council calls a bin something else ("LVP", "Windelsack"), add the word under **Settings → Widgets → Waste collection → Your own words for the bins**. Coming entries that look like a collection but match no bin are listed there; one tap gives the word to a bin. Beside a bin the app knows, only what sounds like a collection or is an abbreviation is listed, so the town in "Restmüll, Musterstadt" is not. The words also count for the day card, the Integration API's summary and AI assistants. A word of up to four letters has to stand on its own, a longer one also counts at the start of a word. |
| **Tasks** | Open tasks under a *Today* label (due today, overdue, or repeating and open) and an *Upcoming* label (later or undated, by due date), in compact rows that show the whole title. Settings → Widgets → Tasks has *Show larger tasks on Home*. See [Tasks](Tasks). |
| **Notes** | Latest 3 family notes + "+ new note" pinned to bottom. See [Notes](Notes). |
| **Vehicles** | Battery, range, and charging status for every configured car, rotating through multiple vehicles every 8 seconds. Ships via the [Vehicles](Vehicles) plugin. |
| **Energy** | Today's solar production, the battery level and a line of what is happening now (solar, house, battery, grid). Off until you switch it on in Settings → Widgets; needs the [energy sensors](Smart-Home#energy). Tap → `/energy`. |
| **Photos** | One picture from the family library, changing every 20 seconds; tap to open the album. Uses whichever source is configured in Settings → Photos, and says so rather than sitting empty when none is. Ships via the [Photos](Photos) plugin. |

The device menu button leads to your favourites, scenes and rooms, plus an energy line and a cars line when you have them (see [Smart Home](Smart-Home#on-the-home-screen)).

Each widget independently toggleable in **Settings → Widgets**. The toggle has a live mini-preview so you can see what each looks like before enabling.

## Family members row

Below the clock: row of family-member avatars with their colors. Each member's avatar is rendered from either:
- An emoji (👨 👩 👦 👧 etc.)
- An uploaded image (cropped + stored as data URL)
- A linked external URL
- A generic person icon when none of the above

Tapping an avatar surfaces upcoming events / pending todos for that person specifically.

Configure people in [Settings → Family members](People-and-Devices).

## Finding your way back

The arrow at the top of a page leads to the page you came from, just like the browser's Back: a long list is where you left it, with your search and filters, and the entry you had open is outlined for two seconds. From the meal plan into a recipe, the arrow says *Meals* and leads back to the same week. Going to another page through the navigation bar or a notification starts it at the top, with no search or filter left over. So does one opened by any other link: tap a day on Home and the calendar shows that day, whatever it was on before. A wall screen that goes back to Home by itself forgets all of it, and so does a reload.

## What you see after saving

What you saved lights up in its place for two seconds with *Saved* on it, and the page scrolls there if it is out of sight. In Settings the Save button says it itself. A message at the edge of the screen comes when there is something to undo, when something failed, when a child asks for something, and when the saved entry is not on the page, for example because a filter hides it.

## Real-time sync

Every value on the dashboard updates within ~100 ms of a database change anywhere — events synced from Google, todos checked off on a phone, shopping items ticked at the supermarket. See [Architecture](Architecture#real-time-invalidation).

## Alerts

> **New in 1.52.** On 1.51 and earlier no screen warns about smoke, water, gas or carbon monoxide.

If a smoke, leak or gas sensor in Home Assistant goes off, a red banner sits at the top of this page and of every page except the join and setup pages, with no way to close it until the sensor clears. See [Smart Home → Smoke, leak and gas alerts](Smart-Home#smoke-leak-and-gas-alerts).

## Behavior on the kiosk

The dashboard is what a [wall screen](Wall-Screen) shows when it's idle. The screensaver kicks in after the configured timeout (or when the LD2410 detects no presence — see [Presence-Sensor](Presence-Sensor)).

## Customization

- **Hide individual widgets** in Settings → Widgets
- **Arrange Home yourself** on a wall screen — place and size every widget, the clock block's pieces included, with a layout. See [Layouts → Home](Layouts#home)
- **Re-theme** monthly themes auto-rotate; manual override in Settings → Design
- **Show seconds / 24h vs 12h** in Settings → Design
- **Light vs dark mode** in Settings → Design

The widget *order* is fixed (defined in `webapp/src/app/page.tsx`) — no drag-to-reorder yet.

## Related

- [Themes](Themes) — the monthly color cycle
- [People-and-Devices](People-and-Devices) — per-person colors and avatars
- [Notifications](Notifications) — what shows up as a push when widgets change
- [Vehicles](Vehicles) — the vehicles widget and plugin setup
