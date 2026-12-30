# People and devices

Two adjacent Settings screens for the household: **Family members** (Settings → Family members) is the list of people the app color-codes and assigns things to; **Devices** (Settings → Devices) is the list of phones, tablets, and kiosks that have joined the family. Both are family-scoped and real-time published — edits on one device show up everywhere within ~1 s.

## Family members

<img src="images/settings-people.png" alt="Settings — family members: per-person colors, names and roles" width="420"/>

Add a person with a name, a color, an avatar (emoji, uploaded image, or external URL), and an optional "child / student" toggle. That's it — the person appears across the app immediately.

### Avatars

Three modes: **emoji** (a curated set of family + pet emoji, renders inline, no bandwidth cost), **uploaded image** (cropped to a circle, scaled to 256×256, stored as a base64 data URL in `people.avatar_url` — locally stored, no CDN), and **external URL** (Gravatar, a Google profile photo, anywhere image-served — depends on the source staying up).

### Colors

Each person's color drives event chips on the calendar, task assignment badges, schedule cell tints, birthday ring dots, the avatar ring on the dashboard, and the mapping-rule preview in [Google-Calendar](Google-Calendar) settings. The palette has 16 swatches; most families use ≤ 6 so repetition isn't an issue.

### "Child / student" toggle

Marks the person as a school-schedule consumer: they become selectable in [Schedule](Schedule), the dashboard's schedule widget can pick them, and their pack list appears on the day-of. Adults and pets stay off.

### Deleting a person

Tap the trash icon → confirm. Cascade behavior, current as of v1.4.0:

- **Pocket-money account** (if any) — **permanently deleted**, balance and history included.
- **School schedules** for them, with changes for single days — **permanently deleted**.
- **Events, todos, and birthdays** assigned to them — **kept, unassigned** (events become "family" events, todos become unassigned, birthdays stay but unlinked from the person).

Deleting a person doesn't touch any device — devices and people are independent rows; see below to remove a device.

### Patterns that work well

- **Color = mood**: pick distinctive colors so a glance at the calendar tells you whose events are whose without reading names.
- **Pets get a row**: emoji avatar, no birthday, used for tracking vet appointments.
- **One person per device is not a thing.** Tiedenwerk's auth model is family-scoped, not person-scoped — there's no "active person" login, and no per-person permission roles.

### Persistence

`public.people` table. Real-time published.

## Devices

<img src="images/settings-devices.png" alt="Settings — devices: joined devices with last seen, owner and wall-screen switch" width="420"/>

Each row shows an auto-detected icon, an editable name, an online indicator (green = active in the last 5 minutes, from a 60-second heartbeat), a "this device" badge, and edit/delete actions.

### Connecting another device

**Settings → Family code → Show QR code**, or the last page of the first setup, which also shows each device as soon as it has joined: scan it with the new device's camera. Tiedenwerk opens there with the family code filled in; name the device and tap *Join*. Or open the same address by hand and type the code. The QR code holds the family code, so show it only to people who may join. It works for devices that reach the address your board is open at; opened as `localhost` there is no QR code.

### Wall screen toggle

For the display on the wall (called *Kiosk* up to 1.51): it goes back to Home by itself after ten minutes without a touch, also when a form in Settings is still open (what was typed there is gone; unsaved changes in the layout editor are kept), hides the mouse pointer, and keeps the display on where the browser allows it, which needs `https` or the desktop app. Leave it off for phones and computers. A new device can say so straight away: *This is the wall screen* on the create and join pages. To keep kids from disabling it, set a [Settings PIN](Security-and-Threat-Model#the-settings-pin).

In a browser it's UI-only and doesn't add real security. On a PC running the [desktop app](Desktop-App) it also makes that PC a [wall screen](Wall-Screen): after a yes at the PC itself, the app fills the screen, starts with the computer and closes the ways out of it. Switching it off turns the app back into a window.

### At night / During the day (wall screens with the app)

For a device running the desktop app: what its display does at night (night clock, display off, as by day; the family's bedtime or its own times) and by day (always on, or off a while after nobody is there, with a presence sensor). See [Wall screen → The display](Wall-Screen#the-display-night-and-day). Saving asks for the Settings PIN; only the server writes these rules.

### Exit app / Leave fullscreen

Shown only on a device running the desktop app. Both ask for the Settings PIN first.

### Presence sensor toggle

Toggle on when an [LD2410 presence sensor](Presence-Sensor) is wired into this device. Reveals the device ID (needed only by the presence-sensor script of a hand-built kiosk; the desktop app reads the radar itself), a live presence indicator, and a "Connection lost" badge if the sensor stops reporting for >30 s.

### Layout

Under each device, **Layout** picks the arrangement of its screensaver and Home: *Built-in*, or one of the family's [layouts](Layouts). A wall screen (kiosk) without one uses the family's portrait or landscape default, if set; the row says which ("Uses the default layout “Kitchen portrait”") and warns when the screen's shape is far from the layout's. A laptop or phone uses a layout only when it is picked here, and screens narrower than 600px keep the built-in screensaver and Home. Each row also shows the size the screen reports, which is what a layout is drawn for.

### Removing a device (revocation)

Tap delete → confirm. The device's row is removed from the family — it can no longer read/write until it re-joins with the family code. **The device's local cookie isn't invalidated**, so a physically-present device just gets logged out, not bricked. You can't remove "this device" from the list (would lock yourself out); use **Settings → Leave family** on the active device instead. Devices that haven't pinged in 30+ days are good candidates to prune — Tiedenwerk doesn't auto-delete stale devices.

### What a device keeps after it leaves

Leaving the family, or being removed from it, deletes what the browser had stored of the family: the offline copy of the shopping list, product photos and other pictures, and what was last looked at. How the device is set up stays: theme, language, text size, animations and the favourites in its navigation bar. Changes to the shopping list that were still waiting for a connection are lost when you leave. A device that was removed keeps its own until it joins again; they are never sent to another family.

### When site data is cleared

If a browser's cookies/site data are wiped, the device has lost its saved id and joins again with the family code; it gets a new row, and the old row stays behind until you delete it here. Tiedenwerk doesn't guess which old row it was: see [how device recognition works](Security-and-Threat-Model#how-device-recognition-works).

**Don't manually edit the `devices` table** unless you know what you're doing — the webapp uses the row's UUID as the active device key in cookies. Renaming a row is fine; deleting or replacing its UUID can strand the device (logs it out, or worse, leaves it pointing at nothing).

### Patterns that work well

- **After adding a family member**: open `/settings/devices`, name each row properly, and switch *Wall screen* on for the display on the wall.
- **A child's own tablet**: leave *Wall screen* off. A [Settings PIN](Security-and-Threat-Model#the-settings-pin) is what keeps Settings closed there.

## Related

- [Security-and-Threat-Model](Security-and-Threat-Model) — the auth model, PIN gate, and device recognition mechanism
- [Birthdays](Birthdays) — link a birthday to a person to inherit the color
- [Schedule](Schedule) — the "child" toggle enables school features
- [Google-Calendar](Google-Calendar) — assign Google calendars to people
- [Presence-Sensor](Presence-Sensor) — using a device's ID in the LD2410 script
- [Layouts](Layouts) — a screensaver and Home arrangement per screen
