# Home Assistant

Tiedenwerk talks to Home Assistant via its REST + WebSocket API to display entities, run room-based dashboards, and power the energy widget.

![Home automation — the room screen](images/home-automation-rooms.png)

## What it does

- Browse all your HA entities, group them into Tiedenwerk "Rooms", or fill the rooms in from your Home Assistant areas
- Real-time entity state (lights, switches, sensors, climate, covers, locks, alarms, media players, scenes, vacuums, weather, person trackers)
- One tile per device with the right control on it (slider for lights, set-point for climate, etc.), favourites and your own order
- A red banner on every page (except the join and setup pages) when a smoke, leak or gas sensor goes off (new in 1.52)
- Cars (battery, charging, and control you switch on per car)
- Dedicated **energy dashboard** wiring solar / battery / grid / home-consumption sensors → live power flow, charts, daily/weekly/monthly aggregates

## What it does not

- Doesn't replace the HA UI — it surfaces a curated, family-friendly subset
- Doesn't store entity history — that lives in HA itself, queried via REST when needed
- No automations / scripts / blueprints UI

## Setup

### 1. Generate a long-lived access token in HA

In Home Assistant: your profile (bottom-left avatar) → **Long-Lived Access Tokens** → **Create Token**. Name it `tiedenwerk` and copy the token — you only see it once.

### 2. Connect from Tiedenwerk

1. Open Settings → Home Assistant
2. **Home Assistant URL** — use the address the **Tiedenwerk server** can reach. For example, on the same LAN use `http://<ha-ip>:8123` or, behind your reverse proxy, `https://homeassistant.example.com`.
3. **Long-Lived Access Token** — paste the value
4. Click **Connect**. The app verifies the URL + token, then saves.

**Works in a browser but fails in Docker?** In a typical bridge network, `localhost` and `127.0.0.1` refer to the Tiedenwerk container itself. This also applies when your browser runs on Windows and Docker runs in WSL. Try the LAN address of the machine running Home Assistant with the correct port. If both containers share a Docker network, the Home Assistant service name can work too. Keep your token private when asking for help.

<img src="images/settings-homeassistant.png" alt="Settings — Home Assistant: connection status, devices and favourites, energy dashboard, rooms and alarms" width="420"/>

### 3. Choose what the screens show

**Settings → Things in your house** is the one list of devices the room screen, the Home menu and the favourites read. **Add things** there picks a room and adds several devices at once. The older dashboards with their own cards are gone; cards they held are already in this list.

### 4. Configure rooms

Rooms group devices for the room screen at `/home-automation` and the device menu on Home:

- Settings → **Things in your house**: add devices (tick several at once and choose their room as you add), give each a name, a room and a picture, star the ones you want first, and drag them into order
- Settings → Home Assistant → **Manage** (next to Rooms): create a room (name + icon + optional color)

**Already have areas in Home Assistant?** On Things in your house, **Fill in rooms from Home Assistant** reads your areas and shows what it would do before it does anything: which rooms are new, which already exist, and how many devices would move in. You can leave an area out or rename a new room. Nothing changes until you press **Import**. A room you already have keeps its name and its devices, and a device that already has a room keeps it. If Home Assistant doesn't answer, it says so and nothing has changed.

<img src="images/settings-homeassistant-rooms.png" alt="Settings — Home Assistant rooms" width="420"/>

### 5. Optional: configure the energy dashboard

If you have solar / battery / grid sensors in HA, Tiedenwerk can show a live "right now" line, a flow diagram, and Today / Week / Month / Year charts:

- Settings → Home Assistant → **Configure** (next to Energy)
- Map your power-W and energy-kWh sensors to the slots: Solar, Battery (charge/discharge), Grid (import/export), Home consumption
- Tick **Invert** on a sensor whose sign is the other way round (negative while the battery charges, or while you draw from the grid)
- Enter prices per kWh and a currency if you want costs and savings. Without a price there are no cost figures: nothing is assumed
- Toggle **Show on screensaver** if you want the screensaver to surface live solar production

![Energy dashboard — live flow diagram + power chart + battery insights](images/energy-flow-diagram.png)

Today comes from Home Assistant's history, and Week, Month and Year from its long-term statistics. What the page shows is described in [Smart-Home → Energy](Smart-Home#energy).

## Home Assistant dashboards as tabs

Any of your Home Assistant dashboards can be a tab on Home Automation, beside the devices. Home Assistant draws it, so custom cards, themes and cameras look and work as they do in Home Assistant itself.

It takes three things, and the first two happen in Home Assistant:

1. **Let Tiedenwerk show Home Assistant.** Out of the box Home Assistant refuses to be shown inside another page (the `X-Frame-Options` header, against clickjacking), and the tab stays blank or says the address refused to connect. Either:
   - in Home Assistant, **Settings → System → Network**, turn off **Send X-Frame-Options**. Saving restarts Home Assistant, and any site could then show your Home Assistant inside itself; or
   - behind a reverse proxy, let only Tiedenwerk through: remove `X-Frame-Options` from Home Assistant's responses and send `Content-Security-Policy: frame-ancestors https://tiedenwerk.example` instead. With Traefik, a middleware on Home Assistant's router:
     ```yaml
     http:
       middlewares:
         ha-frame-tiedenwerk:
           headers:
             customResponseHeaders:
               X-Frame-Options: ""
             contentSecurityPolicy: "frame-ancestors 'self' https://tiedenwerk.example"
     ```
2. **A sign-in for the wall display.** Tiedenwerk never signs in to Home Assistant for you: Home Assistant's own sign-in page shows inside the tab the first time. Give the display a user of its own (**Settings → People → Add person**, **Allow login** on, **Administrator** off), open the tab on the display and sign in with **Keep me logged in**. Dashboards that need an administrator won't open for it; the picker marks them "admins only". Signing the display in by its address (`trusted_networks`) works too, but behind a reverse proxy Home Assistant sees the proxy's address, and a mistake there lets in everyone who comes through it.
3. **Pick the dashboards** in Settings → Home Assistant → **Home Assistant dashboards** → **Manage**. The tabs come in the order shown there, and each display comes back to the tab it was on. Every tab can be renamed there, including the first one, with your rooms and devices.
4. **Optional: an entry in the navigation.** On the same page, *Show in the navigation* gives a dashboard its own entry under *All pages*, in the group *House*, that opens it full page (`/ha/<id>`). Pick an icon for it from the set (power, sun, battery, heating, camera, garden, rooms and more), or leave it on the dashboard icon. Give it a star there to have it in the bar at the bottom. Each device can hide or move the entry under **Settings → Navigation**, like any other.

The [kiosk-mode](https://github.com/NemesisRE/kiosk-mode) card (HACS) can hide Home Assistant's sidebar and its header inside the tab. Each tab has a switch for each, both on by default; without the card they do nothing. A dashboard's own tabs (its views) are in the header, so for a dashboard with more than one view, leave the header showing.

Good to know:

- **https.** If Tiedenwerk is on `https://`, Home Assistant's address has to be too, or the browser blocks the tab. If the display reaches Home Assistant at another address than Tiedenwerk's server does (a Docker service name, say), set **Address for the browser** on the same page: an `http(s)` address without a username or password in it.
- **Its own origin.** The tab is sandboxed so that Home Assistant can't navigate the whole display away from Tiedenwerk, and that only holds while Home Assistant is on an origin of its own: a sibling subdomain (`ha.example.org` beside `tiedenwerk.example.org`) is fine; served from Tiedenwerk's own origin, it would have full access to Tiedenwerk's page.
- **One domain.** With Tiedenwerk and Home Assistant under one domain (`tiedenwerk.example.org`, `ha.example.org`) the sign-in stays. On different domains some browsers, Safari especially, may not keep a sign-in made inside another page.
- **Screensaver.** Tiedenwerk can't see taps inside a dashboard. It counts the first one, so a long stay in a dashboard tab can still bring the screensaver on.
- **Microphone and camera.** Tiedenwerk turns them off for its pages and everything shown in them, so a camera card's talk button doesn't work in a tab.

## Entity domain support

Each device gets a tile with the right control on it: slider for lights, set-point for climate, buttons for alarm panels, and so on. Full list: [Smart-Home → Cards](Smart-Home#cards).

**Alarm panels and codes.** Tiedenwerk never sends a code. An alarm panel or a lock that needs one can only be used from Tiedenwerk if a default code is saved for it in Home Assistant (the entity's settings, *Default code*), which Home Assistant then fills in itself. The device's sheet says so under the buttons, and so does the message when Home Assistant refuses. Without a default code, use Home Assistant or the panel itself. A panel without a code can be: arming acts at once, and disarming asks you to confirm first.

## Smoke, leak and gas alerts

> **New in 1.52.** On 1.51 and earlier no screen warns about smoke, water, gas or carbon monoxide.

Every smoke, water-leak, gas and carbon monoxide sensor in Home Assistant raises a banner on every Tiedenwerk page except the join and setup pages while it reports an alarm, wakes a screen from the screensaver, and clears by itself when the sensor does. There is no dismiss button. It is on by default; the switch is **Settings → Home Assistant → Show on every screen** under *Smoke, leak and gas alarms*, and it needs the settings PIN.

When a screen has had no reading for three minutes, because Home Assistant is away or refused the saved token, a quiet line at the top says the detectors aren't being watched and when they were last read. Over the screensaver it is a faint line at the bottom. It goes with the next good reading. Households without such a detector never see it, and a phone that can't reach Tiedenwerk itself keeps its usual offline notice instead. Details: [Smart-Home → Smoke, leak and gas alerts](Smart-Home#smoke-leak-and-gas-alerts).

## Hints from Home Assistant

Tiedenwerk can raise a few hints from what Home Assistant reports. They are listed under **Settings → Hints**, where each can be switched on or off. Three are off until you switch them on, and each has a limit you can change:

| Hint | Says | You choose |
|---|---|---|
| **Door or window open for a while** | a door, window or garage door has been open for longer than the limit | 10 to 120 minutes (30 to start with) |
| **Low battery** | once a day, a battery of a device the screens use has fallen below the level (a phone's battery from the companion app is left out) | 5 to 50 % (20 to start with) |
| **A device has gone quiet** | a device the screens use, or any smoke, leak or gas sensor (even with the banner switched off), has been unavailable for longer than the limit | 1 to 7 days (1 to start with) |

A fourth, **Plug the car in**, is off until you switch it on too: from an evening hour you choose (17 to 23) it reminds you of a car below a charge you choose that isn't plugged in. "Lock up before bed" is on by default. A connection for an assistant sees only how many doors, batteries or devices, not which, unless it may read the home.

## Disconnecting

Settings → Home Assistant → **Disconnect**. All configured dashboards, rooms, and the energy config stay in the database (so you can reconnect later without redoing the work).

## Live connection, and when it is gone

> **New in 1.55.** Earlier versions read Home Assistant every few seconds.

While a screen is open, the server keeps one connection per family to Home Assistant and passes on what changed, so a light switched elsewhere or a smoke alarm is on every screen in about a second. A minute after the last screen has closed, the connection ends. If it breaks, the server reads the states at intervals as before and tries again after 1, 2, 4 seconds and so on, at most a minute apart. A refused token is not tried again until you connect anew.

If Home Assistant does not answer, the pages that show its values, **Settings → Home Assistant** and **Settings → About → Diagnostics** say so, and when it was last reached.

A certificate you signed yourself has to be known to the Tiedenwerk container (`NODE_EXTRA_CA_CERTS`), for this connection as for all others.

## Opening needs the PIN

> **New in 1.55.**

**Settings → Home Assistant → Opening needs the PIN** (off unless you switch it on; the family needs a [settings PIN](Security-and-Threat-Model#the-settings-pin)). With it on, a screen asks for the PIN each time somebody

- unlocks a lock or opens its latch,
- disarms an alarm panel,
- opens a garage door, a gate or any other cover, except awnings, blinds, curtains, dampers, shades and shutters. A cover without a type in Home Assistant counts as a gate; give a blind its type there with *Show as*.

Locking, arming, closing and stopping never ask. The server checks it, so it holds for the tiles, the Home menu, favourites and the details alike. Having Settings open on that screen does not replace the PIN.

Scenes, scripts and automations are looked into: one that does any of this asks, one that locks up does not. If Home Assistant does not show what is in a script (a blueprint, or a token without administrator rights for scenes), it asks. So does a command or a step for covers, scenes, scripts or automations that does not name its target: a whole area, a label, "all" or a template. Groups are looked into as well. A step that hands a lock, an alarm panel or such a cover to another integration's service by its entity ID (`zwave_js.set_value` on `lock.front`) asks too, even if it locks: Tiedenwerk cannot tell which way such a service turns. A service that arms an alarm (`alarmo.arm`) does not ask.

**What does not ask**, because Home Assistant does not say what it does:

- a switch or a button that drives a door,
- a script or an automation that opens in another way than with a lock, alarm or cover command and has no step that itself names the lock, alarm or cover: a shell or REST command, an MQTT message, an integration's own service, or an event something else reacts to. An entity ID that reaches the step through a variable, a script's field, a loop or a template is not seen,
- a scene of another system, such as a Hue bridge.

If your gate opens that way, the PIN does not protect it. Make it a cover in Home Assistant (a [template cover](https://www.home-assistant.io/integrations/template/#cover) can wrap a command), show that one in Tiedenwerk, and leave the script or button off the screens.

It is for Tiedenwerk's screens. AI assistants ask for the PIN on a screen anyway, unless you trust them ([details](AI-Assistants-Permissions-and-Safety)), and a [Home Assistant dashboard shown as a tab](#home-assistant-dashboards-as-tabs) follows Home Assistant's own rules.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| **"Connection failed"** | URL or token wrong, or HA's `cors_allowed_origins` rejects the origin (HA defaults are open enough for Tiedenwerk, but tighten and you'll need to add the Tiedenwerk origin). Also check mixed content (Tiedenwerk on HTTPS, HA on plain HTTP — browsers block that) and token revocation — if the HA user was deleted, the token dies with it; Settings → Home Assistant shows a **Reconnect** banner in that case, paste a fresh long-lived token. |
| **Changes appear late** | While a screen is open, Tiedenwerk keeps one connection to Home Assistant's WebSocket API (`/api/websocket`) and shows changes at once; fast-moving readings are gathered to one update every five seconds. The line under the rooms says *Changes appear at once*. If it says that it refreshes every 10 seconds, that connection does not get through: usually a reverse proxy between the two that does not pass WebSockets. Everything still works, read at intervals. Needs Home Assistant 2022.4 or newer. |
| **Energy chart is blank** | Sensors not yet configured — visit `/settings/homeassistant/energy` and wire them up. Year needs long-term statistics in Home Assistant: a sensor without a state class has none and shows a gap, and the page says so. |
| **A door tile says "Not reachable" after every restart** | It should wait for the first answer instead. If it persists, a banner on the room screen says whether Home Assistant refused the token (**Reconnect** in settings) or could not be reached. |
| **Token works in HA UI but fails here** | Long-lived tokens have a 10-year expiry; not the issue. More likely: URL must match exactly (`https://` vs `http://`, trailing slash, port). |

## Related

- [Cameras](Cameras) — cameras direct to go2rtc, bypassing HA
- [Themes](Themes) — entity-state strings localize via `homeAutomation.entityState.*`

---

# The other direction: Tiedenwerk in Home Assistant

Everything above is Tiedenwerk *reading* Home Assistant — lights, sensors and
cameras on the kitchen display.

Since **1.9.0** it also works the other way. A separate Home Assistant
integration publishes what the family has on today as Home Assistant entities,
so an automation can react to a birthday, an overdue task, or the shopping
list, and can put something on that list in return.

The integration lives in its own repository:
**[svenger87/tiedenwerk-homeassistant](https://github.com/svenger87/tiedenwerk-homeassistant)**.
Its entities, actions and events are named `tiedenwerk` (`sensor.tiedenwerk_next_birthday`, `tiedenwerk.add_shopping_item`, `tiedenwerk_task_completed`); a setup from before the rename is taken over in one step, with its entities and their history, and Home Assistant's Repairs page then lists every automation that still uses a `kinboard` name.

## Create a token

**Settings → Smart home & connections → Integration tokens → New token.** Name it (the name is only so you can
tell two apart later), tick what it may do, and copy it — **it is shown once**.
Tiedenwerk stores only a fingerprint and cannot show it again.

Nothing is granted by default and **no permission implies another**: a token
that may add shopping items cannot create tasks, and a read-only token cannot
write at all.

| Scope | Needed for |
|---|---|
| `family:read` | every sensor and the calendar — the minimum |
| `events:read` | Tiedenwerk events on the Home Assistant bus |
| `shopping:write` | the shopping to-do list |
| `tasks:write` | the task to-do list, and the `create_task` and `dismiss_attention` actions |
| `pocket_money:manage` | the `add_pocket_money` action |
| `notes:write` | creating notes |
| `announcements:write` | a camera on the wall displays (`show_camera`, below) |

`add_pocket_money` books money straight away, with no parent confirming it,
so it needs the pocket-money permission `pocket_money:manage` rather than
the tasks one. Before 1.52 it ran on `tasks:write`; a token made for that
is refused for this one action (everything else it did keeps working)
until you make a new token with `pocket_money:manage` ticked as well and
reconfigure the integration in Home Assistant with it. Only a token made by
hand can carry this permission; AI assistants are never offered it.

Every other permission on that page exists for AI assistants connected
through Tiedenwerk's built-in MCP endpoint — reading notes, writing the calendar,
the meal plan and birthdays, timers, energy, cars, controlling catalogue
devices, pocket money and more. Home Assistant needs none of them. What each
one grants is listed under
[AI assistants: permissions and safety](AI-Assistants-Permissions-and-Safety#permissions).

A token can be revoked on its own, at any time, without disturbing the others.
Revoking keeps the row so you can still see what it was and when it was last
used — which is exactly what you want to know *after* revoking something.

The list says when each token was last used. One that was in use for days on
end and has then been silent for more than a day is marked, with how long: check that Home
Assistant still runs and reaches Tiedenwerk. This starts counting with 1.55.

## What Home Assistant gets

- **Sensors** — the next appointment, whose birthday is next, which children
  have school tomorrow (nobody during school holidays, on public holidays outside the US, or at the weekend), what's for dinner today and tomorrow, open and overdue
  tasks, shopping items, and each child's pocket money.
- **A calendar** — `calendar.tiedenwerk_family_calendar`, including events that merely
  overlap the window being viewed, so a week's holiday appears on every day of
  it.
- **Two to-do lists** — the shopping list and tasks, both two-way. Tick an item
  in Home Assistant and it ticks here. Adding something to the shopping list
  that is already on it, not ticked off, adds to that item instead of listing
  it twice ([how](AI-Assistants-Capabilities#adding-something-thats-already-on-the-list)).
- **Events** on the Home Assistant bus, so an automation can trigger the moment
  a task is completed or something is added to the shopping list.

Deleting keeps each list's own meaning: a task removed from Home Assistant
lands in the [recycle bin](Recycle-Bin) and can be restored, a shopping item is
gone — the same as deleting either one inside Tiedenwerk.

## Why the events are trustworthy

They are produced by **database triggers**, not by the API layer. Most of
Tiedenwerk's screens write straight to the database, so events raised in the API
would have missed nearly everything a person actually does — ticking a task on
the wall tablet included. A trigger sees every write, whatever made it.

Delivery is resumable: the integration stores the id of the last event it
processed and continues from there, so restarting either system loses nothing.

## If setup fails

The error names which of four things went wrong, because they need different
fixes:

| Message | Means |
|---|---|
| Could not reach Tiedenwerk | wrong address, or Tiedenwerk is down. Use the address **Home Assistant** can reach — not `localhost` |
| Tiedenwerk rejected this token | mistyped, revoked, or expired |
| This Tiedenwerk is older than 1.9.0 | upgrade Tiedenwerk first |
| This token cannot read family data | recreate it with at least `family:read` |

Every API response also carries a short reference that appears on each log line
for that request:

```bash
docker logs tiedenwerk-webapp 2>&1 | grep <reference>
```

## A camera on the wall displays

When the doorbell rings, an automation can put a camera on the wall displays
for a minute — full screen, live and muted — and push it to every phone. The
displays go back to what they were showing on their own; a tap closes it sooner.

The simplest way is to pick the doorbell on the camera itself and let the
integration do the rest — see [Doorbell → camera](#doorbell--camera) below.
Without the integration, or for an automation of your own, `show_camera` can be
called directly.

It needs a token with `announcements:write`, and `family:read` to list the
cameras: `GET /api/integration/v1/cameras` returns each camera's id, name and
doorbell, and `show_camera` takes the id or the name. A `rest_command` calls it.
Every write needs its own `Idempotency-Key`, so the header is a template:

```yaml
rest_command:
  tiedenwerk_show_camera:
    url: "https://tiedenwerk.example/api/integration/v1/services/show_camera"
    method: post
    headers:
      authorization: !secret tiedenwerk_token  # "Bearer <token>"
      idempotency-key: "doorbell-{{ now().timestamp() | int }}"
    content_type: application/json
    payload: '{"camera": "Front door", "duration": 60}'
```

Then add `action: rest_command.tiedenwerk_show_camera` to the doorbell automation.

- `duration` is in seconds, 5 to 300; 60 when left out.
- The wall displays are every device set up as a kiosk. `target_devices` —
  device ids or exact names — picks others instead. Phones get the push either
  way; quiet hours apply to it.
- A second ring while it is up starts the time again.
- Five calls in ten minutes per token, then `429`, so an automation stuck in a
  loop cannot keep taking over the walls. A call answered `400` (a camera name
  with a typo, say) does not count, and neither does a retry with the same
  `Idempotency-Key`.
- If the push is still waiting to go out when the camera goes back, it is
  dropped rather than arriving late.

## Doorbell → camera

Tell Tiedenwerk which doorbell belongs to which camera, and the Tiedenwerk
integration for Home Assistant puts that camera on the wall displays whenever
the bell rings — no automation to write.

### In Tiedenwerk

1. Settings → Cameras, then add a camera or edit one.
2. Under **Show on the screens when this rings**, pick the doorbell. The list
   shows Home Assistant's `binary_sensor`, `event`, `button` and
   `input_button` entities — most doorbells are a `binary_sensor` (a wired or
   Ring/Nest-style bell) or an `event` (Reolink, UniFi Protect and newer
   integrations).
3. Save. A small bell next to the camera in the list shows it has one.

Home Assistant has to be connected (Settings → Home Assistant) for the list to
fill; until it is, the field is there but greyed out. A bell belongs to one
camera: one that another camera already has is greyed out with that camera's
name. Set it to **None** to stop.

Tiedenwerk itself never listens to Home Assistant. It only stores the pair; the
integration reads it.

### What the integration does

The integration reads the pairs from `GET /api/integration/v1/cameras`, watches
those entities, and when one rings calls `show_camera` for its camera: the wall
displays show it full screen for a minute and every phone gets a push, exactly
as described [above](#a-camera-on-the-wall-displays).

It needs:

- **integration version 1.2.0 or newer** — older versions ignore the pairing;
- a token with **`announcements:write`** ("send messages") as well as
  `family:read`. A token made before you wanted this can't be given more
  permissions; create a new one and reconfigure the integration in Home Assistant with it.

What "rings" means depends on the entity: a `binary_sensor` turning on, a new
`event`, a `button` or `input_button` being pressed.

### Without the integration

Use the `rest_command` from [A camera on the wall displays](#a-camera-on-the-wall-displays)
and trigger it from the doorbell yourself:

```yaml
automation:
  - alias: "Doorbell shows the front door camera"
    triggers:
      - trigger: state
        entity_id: binary_sensor.front_door_ding
        to: "on"
    actions:
      - action: rest_command.tiedenwerk_show_camera
```

Leave the doorbell field on **None** in that case, or the integration (if you
add it later) and your automation would both fire.

## For other clients

The integration is one consumer of a documented API, not a special case. The
contract is `webapp/openapi/integration-v1.yaml` in this repository, checked
against the implementation on every CI run — so anything you build against it
is building against the same promises. [Integration API](Integration-API) is the
guide to it: a token, three examples, and every call.
