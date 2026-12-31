# Screensaver

When the kiosk is idle, Tiedenwerk switches to a fullscreen screensaver — a slow photo carousel with a clock overlay, optional news ticker, and presence-aware activation.

## What's on the screensaver

Top → bottom:

1. **Background photo** — fades between images from the configured photo source ([Immich](Immich), a DLNA server, an iCloud Shared Album or Unsplash — see [Photos](Photos))
2. **Clock + date** (bottom-left) — large, low-contrast white-on-photo; in the hour before an event that starts at a time, a line under the date counts down to it ("Fußball – noch 35 Minuten!" for a child's event, "Zahnarzt in 35 Min." for anyone else's)
3. **Photo credit** (bottom-center) — photographer name + location, small text
4. **Upcoming events** (bottom-right) — the next 4 by default; 1 to 5 under **Settings → Screensaver → Events**. On a low screen, such as 800x480, they are on the left above the clock, or beside the weather, and left out where nothing could be read; a quote, a trivia question or the pinned note makes way for them there
5. **Birthdays** (under the events) — those in the next 30 days, 3 by default; **Settings → Screensaver → Birthdays** turns them off or sets 1 to 5
6. **Energy widget** — if the energy display on screensaver is toggled, the live figures: solar, battery and grid (a reading that is missing shows a dash)
7. **Cars widget** — each car with *Show on screensaver* ticked in its settings: name, battery, range, and charging power (in a layout of your own it takes the range's place while the car charges)
8. **News headlines** — RSS-fed news headlines, slowly rotating
9. **Now playing** — while something plays on one of your [media players](Media-Players): the song with its cover and buttons, see [below](#now-playing)
10. **"Touch to unlock" hint** — subtle, top-center

Tapping anywhere dismisses the screensaver and returns to the dashboard. The exceptions are a news headline, a creature and the music.

**Safety alerts wake it (new in 1.52).** If a smoke, leak, gas or carbon monoxide sensor in Home Assistant goes off, the screensaver closes by itself, the way it does for a ringing timer, and the red alert banner shows at the top of the page the screen was on (every page except the join and setup pages). The banner stays while the sensor reports the alarm. The switch for this is under Settings → Home Assistant (*Smoke, leak and gas alarms*). A [burglar alarm](Smart-Home#burglar-alarm) that has been set off does the same, with its own switch. See [Smart Home → Smoke, leak and gas alerts](Smart-Home#smoke-leak-and-gas-alerts).

**Your own arrangement.** The list above is the built-in screensaver. Under **Settings → Layouts** a family can arrange it themselves: place and size each widget on a grid, pick its text size, and assign the layout to a wall screen or make it the default for portrait or landscape screens. See [Layouts](Layouts).

**At night**, if *Night* is switched on under Settings → Screensaver, all of the above gives way to a dim clock on black during the family's bedtime (set under Settings → Creatures; 20:00 to 06:30 unless changed). No photos are loaded meanwhile. Every four minutes the clock fades out and comes back at another place on the screen, so the digits do not burn into the panel. A touch wakes the screen as usual.

## Photo sources

Four configurable sources, picked in **Settings → Photos**. The same choice
feeds the screensaver, the [Photos page](Photos) and the dashboard photo
widget, so a library is connected once — see [Photos](Photos) for setting each
one up.

| Source | Needs | Also browsable |
| --- | --- | --- |
| [Immich](Immich) | Server URL + API key | Yes, by album |
| DLNA media server | The server's description URL | Yes, by folder |
| iCloud Shared Album | The album's public link | Yes |
| Unsplash | Nothing | No — screensaver only |

### Immich

If you have a self-hosted [Immich](https://immich.app/) instance, point Tiedenwerk at it + pick an album — either a specific one or an auto-rotating monthly one. See [Immich → Album naming for monthly auto mode](Immich#album-naming-for-monthly-auto-mode) for how the monthly match works.

The "monthly album" mode pairs nicely with a Smart Album in Immich that filters photos taken in this month across all years — your kitchen wall shows mid-May 2024 photos in mid-May 2026.

See [Immich](Immich) for the connection setup.

### DLNA media server

A NAS already sharing photos over DLNA needs no account and no API key — paste
the server's description URL and pick a folder. Tiedenwerk cannot discover the
server by itself, because discovery is a multicast broadcast its container
never receives. Full setup in [Photos → DLNA media server](Photos#dlna-media-server).

### iCloud Shared Album

Turn on **Public Website** for an album on the iPhone and paste the link. No
Apple ID, no password, and photos added later appear on their own. Full setup
in [Photos → iCloud Shared Album](Photos#icloud-shared-album).

### Unsplash

If you don't have Immich (or don't want to share family photos with the wall display), Unsplash is the fallback. It feeds the screensaver only — it cannot be browsed on the Photos page, because it is a curated set that rotates monthly rather than an album of yours, and paging through it would burn a rate limit shared by the whole instance. Per-month "search terms" generate a curated stream:

| Month | Default search terms |
|---|---|
| January | winter landscape, frost architecture, frozen lake, snowy forest |
| April | cherry blossom, tulip field, blooming orchard, raindrops |
| July | beach sunset, milky way, mediterranean alley, alpine lake |
| December | christmas market, snow factory, candles cozy, fireplace |

(See `webapp/src/lib/unsplash-defaults.ts` for the full list.)

Photos are asked for in the screen's own shape: upright for a portrait screen, wide for a landscape one.

The terms rotate **hourly** — every hour, the screensaver picks a fresh term and refreshes the photo. Customize per-month terms in [Settings → Photos](Immich).

## Photo rotation

Every **30 seconds** by default (configurable 10 s – 5 min), the photo cross-fades to the next one in the source. Smooth `framer-motion` transition, dimmed so the clock overlay stays readable.

## Presence-aware activation

If you've configured an [LD2410 presence sensor](Presence-Sensor) for this device, screensaver behavior changes. With the [desktop app](Desktop-App) there is nothing more to set up. A hand-built kiosk's sensor script needs the same token as the server (`TIEDENWERK_PRESENCE_TOKEN` on the kiosk, or its old name `KINBOARD_PRESENCE_TOKEN`, `PRESENCE_SENSOR_TOKEN` in `webapp/docker/.env`); without it the server refuses its reports and the screensaver falls back to the inactivity timeout.

- **No presence detected for N seconds** (default 30) → screensaver activates immediately (or display blacks out, depending on mode)
- **Presence detected** → screensaver dismisses, dashboard returns

Without a presence sensor, the screensaver activates after the configured **inactivity timeout** (default 5 minutes; configurable 1 / 2 / 5 / 10 minutes / off).

Configure in **Settings → Screensaver**.

## Two presence modes

When a sensor is present, the screensaver's *Control mode* is **Screensaver only**: photos, display backlight on. **Display off (DPMS)** is shown but greyed out, because a page can't power a screen down. Switching the display off is done:

- by the [desktop app](Desktop-App): per device under **Settings → Devices → During the day / At night** ([Wall screen → The display](Wall-Screen#the-display-night-and-day));
- on a hand-built kiosk, by its presence script on its own timer ([Presence sensor](Presence-Sensor)).

## News ticker

The screensaver pulls headlines from an RSS feed (configured family-wide). When a news article rotates in:

- Headline + source + relative time ("3 hr ago")
- Image (if the feed includes one) for the latest 1-2 articles
- Tap → expands into a modal with the full description and a "Read article" button that opens the source in the browser

Tapping the screensaver doesn't dismiss it when a news modal is open — only the modal close button does.

> Auto-close: news modals close themselves after 5 minutes of inactivity to prevent the kitchen wall from being stuck on a news article forever.

## Now playing

While music plays, the screensaver shows it: cover, room, song, artist, how far the song is, and the buttons the player supports. That is the heart, back, pause, next and the volume.

- **It works without waking the screen.** Tap pause or drag the volume and the photos stay. A tap beside the card wakes the screen as usual, and so does the presence sensor.
- **Volume:** the slider stands beside the buttons where the card is wide enough. Elsewhere a tap on the speaker symbol shows it in place of the buttons; the tick brings the buttons back, and so do six seconds without a touch.
- **Several players:** the one started last is the large card. The others are rows under it with volume and pause, and with back and next where there is room. Those without room are counted in a "+2 more" line. Speakers that only play along with another come last.
- **Pausing on the card keeps it in place.** With several players, the one you paused here stays where it is, so that a second tap goes on with the same one.
- **Small screens:** the events and the news give way first. A quote, a trivia question or the pinned note that then still has no room is left out while music plays. On a very small screen without room for a card, there is none.
- **It comes and goes by itself.** After a pause or a stop the card stays for five minutes, if the player can go on from there. While nothing plays there is none, and the night clock never has one.
- It needs no PIN, like the media card on Home.

The switch is **Settings → Screensaver → Now playing**, on by default. It is for the built-in screensaver. In a layout of your own, *Now playing* is a widget you place yourself (**Settings → Layouts**); layouts you already have do not change. The box needs at least 4 × 2 cells, which holds one player as a row; from about 6 × 4 there is room for the large card.

Covers come from the Tiedenwerk server only. A player that names a picture on another server shows a note symbol instead.

## Configuration cheat sheet

| Setting | Path |
|---|---|
| Photo source | Settings → Photos |
| Inactivity timeout | Settings → Screensaver |
| Display off by day / at night (desktop app) | Settings → Devices |
| Presence delay | Settings → Screensaver |
| Photo rotation interval | Settings → Screensaver |
| News on the screensaver, large clock and events | Settings → Screensaver |
| Music with its buttons while something plays | Settings → Screensaver → Now playing |
| Your own arrangement of the widgets, per screen | Settings → Layouts ([Layouts](Layouts)) |
| How many events (1–5) | Settings → Screensaver → Events |
| The countdown line under the clock | Settings → Screensaver → Next event under the clock |
| Night: a dim clock only, during the family's bedtime | Settings → Screensaver → Night (times under Settings → Creatures) |
| The children's creatures along the bottom | Settings → Creatures → Creatures on the screensaver |
| Birthdays on or off, and how many (1–5) | Settings → Screensaver → Birthdays |
| Show the energy widget on screensaver | Settings → Home Assistant → Energy |
| Show a car on screensaver | Settings → Vehicles → the car → Show on screensaver |
| Wake the screen for smoke, leak and gas alarms | Settings → Home Assistant → Smoke, leak and gas alarms (needs the settings PIN to change) |

## Patterns that work well

- **Family photo nostalgia mode**: Immich monthly album → kitchen wall shows photos from this same time of year, every year. "Oh look, that was when she was tiny."
- **Ambient art mode**: Unsplash with curated month terms, presence "Screensaver only". The kitchen wall is wallpaper when the room is empty.
- **Power saver mode**: presence sensor + "Display off" → wall is dark unless someone walks up.

## What's not supported

- **Multiple photo sources mixed.** Pick one — Immich or Unsplash, not both.
- **Choosing music on the screensaver.** It operates what plays; to choose something else, wake the screen.
- **Per-room or per-time-of-day photo sets.** One source per family.
- **Custom widgets on the screensaver.** The widgets are the ones listed above; [Layouts](Layouts) arrange them, but adding a new kind of widget is a code change.

## Related

- [Layouts](Layouts) — arranging the screensaver's widgets yourself, per screen
- [Immich](Immich) — Immich photo source setup
- [Presence-Sensor](Presence-Sensor) — LD2410 hardware + script
- [Themes](Themes) — locale-aware date formatting on the screensaver
