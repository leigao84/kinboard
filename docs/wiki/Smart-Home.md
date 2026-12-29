# Smart home

Two pages built on top of [Home-Assistant](Home-Assistant):

- **`/home-automation`** — touch-friendly room screen of HA devices
- **`/energy`** — solar / battery / grid energy dashboard

This page covers what those surfaces *do*. For connecting HA, see [Home-Assistant](Home-Assistant).

| `/home-automation` | `/energy` |
|---|---|
| ![Home automation — the room screen](images/home-automation-rooms.png) | ![Energy dashboard — live flow + charts + insights](images/energy-flow-diagram.png) |

## Home Automation

`/home-automation` is the kitchen-wall control panel. Designed for one-tap-from-glance interactions, not deep configuration.

### The room screen

The page shows your house room by room. Each room is a card with its devices as tiles, and on a wall screen the cards sit side by side: four across on a 1920×1080 screen, two on a portrait kitchen screen, one on a phone. Rooms and which devices belong where are set under **Settings → Things in your house** (see [Settings → Home Assistant → Rooms](Home-Assistant#4-configure-rooms)).

From the top:

- **Favourites**, the devices you starred, in the order you put them, and your **scenes**.
- **One card per room.** Its heading says what is going on in there: lights on, the temperature, doors and windows open, motion. A blind that is up doesn't count as an open window; a door, garage door, gate or window does.
- **"No room"** collects the devices that have none yet, so nothing disappears just because it isn't sorted.

A tile shows the device's picture or icon in its state colour, its name, and its state in words: a door says *Open* or *Closed*, a motion sensor *Motion*, an alarm panel *Disarmed*. Where a device has a control it sits on the tile and acts straight away. A tap on the tile itself opens the details: history, and every control the device has. On a screen at least 1280 pixels wide the details open as a panel on the right and the rooms stay readable behind it; on smaller screens they slide up from the bottom.

Before the first answer from Home Assistant the tiles wait instead of saying "Not reachable". If Home Assistant refuses the token, a banner says so and points to Settings, instead of every device reading "Not reachable".

**All off** sits on each room's heading. It turns off the room's lights that are on, and also the switches you ticked under **Include in All off** in Things in your house. Switches are left out unless you tick them, because a plug might be running the freezer or the router.

#### Favourites and order

Under **Settings → Things in your house**, the star on a row makes the device a favourite; the grip beside it lets you drag it, by finger, mouse or keyboard, into the order you want. That works for favourites and for the devices inside each room. When you add devices you can tick several at once, choose their room, and press **Add N devices**; one that is already on the list says so.

#### Rooms from Home Assistant

If your rooms already exist as areas in Home Assistant, **Fill in rooms from Home Assistant** (same page) reads them and shows what would happen before anything does. For each area you see whether the room is new or exists, and how many devices would move in; you can untick an area or change the name of a new room. Nothing changes until you press **Import**. A room you already have keeps its name and its devices, and a device that already has a room keeps it. If Home Assistant doesn't answer, or the import doesn't finish, it says so and nothing is changed.

### On the Home screen

The device menu on Home is this same screen in miniature. At the top, the header has the title, **Open room screen** and a cog to Things in your house. Under it come your energy line (to the energy page) and your cars line (to the cars page), when you have them. Then favourites and scenes, then tabs for **All**, one per room and **No room** (only when some devices have none). The tiles are the same, and so are **All off** and the details. A household that has set up only energy or only cars still gets the menu, with just those lines.

### Home Assistant dashboards

Your own Home Assistant dashboards can sit beside all this: add them under Settings → Home Assistant → **Home Assistant dashboards** and a row at the top switches between **Devices** (everything on this page, and its name can be changed) and each dashboard, drawn by Home Assistant itself. Home Assistant has to allow it first; see [Home Assistant dashboards as tabs](Home-Assistant#home-assistant-dashboards-as-tabs).

### Cards

Every device gets the same kind of tile; the control on it adapts to the device type:

| Domain | Card |
|---|---|
| `light` | Brightness slider, color picker, on/off toggle |
| `switch`, `input_boolean` | Toggle |
| `climate` | Set-point dial, mode picker, current temp readout |
| `cover` | Open / close / stop buttons + position slider |
| `fan` | Speed slider |
| `automation` | No switch on the tile, so a stray tap on a wall screen can't turn one off; the details have it |
| `media_player` | Play/pause/volume, source title, artwork |
| `lock` | Lock/unlock |
| `alarm_control_panel` | Arm and disarm buttons, no code keypad (see below) |
| `scene`, `script` | Activate button on the tile itself, with a spinner while the call goes out and a tick once Home Assistant has it (the details still open from the name). The first tap arms it ("Tap again", 3 seconds) and the second runs it, so a stray tap can't open a gate; Settings → Home Assistant → *Scripts and scenes on tiles* switches that off for one-tap running |
| `vacuum` | Start/stop/dock |
| `weather` | Conditions + forecast |
| `person`, `device_tracker` | Avatar + location label |
| `camera` | MJPEG thumbnail (live tap → fullscreen; also see [Cameras](Cameras) for non-HA cameras) |
| `sensor`, `binary_sensor` | Read-only with device-class icon |

Devices that had no control on the tile before (thermostats, media players, buttons, number fields, lists, valves, sirens, humidifiers) have one now. A water valve opens at once; a gas valve asks first.

Unsupported types show their name and state, with the details a tap away.

**Alarm panels and codes.** Tiedenwerk never sends a code. An alarm panel or a lock that needs one can only be used from Tiedenwerk if a default code is saved for it in Home Assistant, which Home Assistant then fills in itself (see [Home Assistant](Home-Assistant)). Without a default code, use Home Assistant or the panel itself. A panel without a code can: the arm buttons act at once, and **disarm asks you to confirm** first.

**Opening needs the PIN.** If you like, unlocking, disarming and opening a garage door or gate ask for the settings PIN: [Opening needs the PIN](Home-Assistant#opening-needs-the-pin).

**Locks and alarms wait for Home Assistant.** After a tap the tile reads *Locking…*, *Unlocking…* or *Arming…* until Home Assistant reports that it is done. If nothing has changed after about 15 seconds, the state it still has is shown with *Not confirmed* beside it, until the lock moves or you try again.

State updates are real-time — toggle a light from the kiosk, the actual bulb changes within ~200 ms.

## Smoke, leak and gas alerts

> **New in 1.52.** On 1.51 and earlier no screen warns about smoke, water, gas or carbon monoxide.

If a smoke, water-leak, gas or carbon monoxide sensor in Home Assistant goes off, every screen shows a red banner at the top of every page except the join and setup pages, and a screen on the [screensaver](Screensaver) wakes up to show it. Every such sensor counts, whether or not you added it to Things in your house. The banner names the detector and its room and says how long ago it started; tap it to see the sensor. It has no close button: it stays while any of these sensors reports an alarm and goes by itself when all of them are clear. A sensor that is merely unavailable doesn't raise it (the "A device has gone quiet" [hint](Home-Assistant#hints-from-home-assistant) is for that). If Home Assistant can't be reached while an alarm is showing, the banner stays and says it isn't confirmed. If a screen has had no reading for three minutes, a quiet line says the detectors aren't being watched and when they were last read, over the screensaver too.

It is on by default. To switch it off: **Settings → Home Assistant → Smoke, leak and gas alarms → Show on every screen**. Changing it needs the settings PIN. Off means no banner and no waking, so leave it on unless something else already looks after your smoke alarms.

### Burglar alarm

> **Newer than 1.52.** On 1.52 and earlier no screen warns about a burglar alarm.

An alarm panel in Home Assistant (`alarm_control_panel`) that is **triggered** raises the same red banner, worded *Burglar alarm*, and wakes a screen from the screensaver. The entry delay (*pending*) doesn't. The banner goes when the panel is no longer triggered. The green "all clear" follows only when somebody disarmed it, not when the siren ran out and the panel armed itself again. The banner has no keypad: disarm at the panel, or on the panel's tile on the Smart Home page if it needs no code.

It has a switch of its own, on by default and behind the settings PIN: **Settings → Home Assistant → Burglar alarm → Show on every screen**.

The banner is an extra, not an alarm. Keep your real smoke and burglar alarms working without Tiedenwerk.

## Energy

`/energy` is the solar / battery / grid power page. It reads live data from the HA sensors you map in [Settings → HA → Energy](Home-Assistant#5-optional-configure-the-energy-dashboard) and shows only what you have: no solar sensor, no solar box.

### Right now

At the top, one line of what is known: "Solar 4.2 kW · Home 1.3 kW · Battery 64%, charging 1.3 kW · Exporting 1.6 kW". A part Home Assistant has no reading for shows a dash and is left out of the sums; the page never turns a missing reading into 0 % or "100 % self-sufficient".

Below it, the flow: your house in the middle with a line to each part you have configured (solar, battery, grid) and, while a car is charging, the car with its charging power. Power is shown in W or kW, whichever the sensor reports, and converted for you.

If a sensor has its sign the other way round (a battery that is negative while charging, a grid that is negative while you draw), switch **Invert** on for it in the energy settings.

### Charts and totals

Today, Week, Month and **Year** tabs. Week, Month and Year use Home Assistant's long-term statistics, so they load fast and go back a year. A sensor Home Assistant keeps no statistics for shows a gap for the Year, never a zero; Week and Month fill in from its history where they can. If the statistics can't be loaded the page says so and offers **Try again**, rather than showing zeros. Which lines the power and energy charts draw is chosen in the energy settings; leave the lists empty for the usual ones.

### Prices

Prices appear only when you enter them: a price per kWh for import, and one for export. There is no built-in tariff any more. Cost needs the import price; feed-in revenue needs the export price; savings (the solar you used yourself times the import price) needs the import price only. Enter 0 if energy really is free. The **Currency** field takes any currency; empty uses the household's. The calculation is flat per kWh: no time-of-use tariffs.

### Elsewhere

The same figures are on Home as an **Energy** box (off by default; **Settings → Widgets**, and in a [designed Home](Layouts#home) it is a box you place), as the energy line in the device menu, and on the screensaver (below).

### Screensaver integration

If you toggle **Show on screensaver** in the energy settings, the screensaver overlays a small live energy box on top of the photo carousel. It also works without a solar sensor, and with separate import and export sensors on the grid. A reading that is missing shows a dash.

## Patterns that work well

- **Bedtime routine**: open the device menu on Home → **All off** on each room, or on the room screen. Tick your plug-in lamps under **Include in All off** so they go too.
- **Solar-aware appliances**: glance at the energy dashboard → if exporting > 1.5 kW, run the dishwasher
- **Visit-prep**: open `/home-automation` → the guest room → set the bedside light + thermostat before guests arrive

## What's not supported

- **Editing automations / scripts** — Tiedenwerk surfaces them as triggers (tap to run) but doesn't edit them. Edit in HA's UI.
- **History timeline / logbook** — see HA's UI for that
- **Energy time-of-use tariffs** — single flat rate per direction only.
- **Entering a code for an alarm panel or a lock** — Tiedenwerk sends no code. One that needs a code works only with a default code saved in Home Assistant; otherwise use Home Assistant or the panel.
- **Multi-instance HA** — one HA per family. Multiple HA instances would need per-room-tab sourcing, not implemented.

## Related

- [Home-Assistant](Home-Assistant) — connecting HA, configuring rooms / dashboards / energy
- [Cameras](Cameras) — for cameras outside the HA ecosystem (direct go2rtc)
