# Immich photos

Immich is one of four [photo sources](Photos). Connecting it lights up the
[screensaver](Screensaver), the [Photos page](Photos) and the dashboard photo
widget together — there is no second thing to configure.

Pull screensaver and gallery photos from your self-hosted [Immich](https://immich.app/) instance.

## What it does

- Picks a configured Immich album (or auto-rotates through monthly albums) and serves photos to the screensaver + gallery widget
- The day a photo was taken appears on the screensaver, and the place too once you turn on [Place names for photos](Photos#place-names-and-your-privacy)
- Auto-rotates through the album at a configurable interval (default 30 s)

## What it does not

- Doesn't upload to Immich; one-way read only
- No album browsing UI in Tiedenwerk — pick an album in /settings, that's the active one
- Doesn't deduplicate photos already shown today

## Setup

### 1. Create an Immich API key

In Immich: your profile (top-right) → **Account Settings** → **API Keys** → **+ New API Key**. Copy the value.

### 2. Configure in Tiedenwerk

1. Open Settings → Photos
2. Choose **Immich** as the source
3. Click **Connect to Immich**
4. **Immich Server URL** — without `/api`. If LAN: `http://<immich-ip>:2283`. Behind reverse proxy: `https://immich.example.com`.
5. **API Key** — paste
6. **Connect**

<img src="images/settings-photos.png" alt="Settings — photos: the photo sources with Immich selected, before it is connected" width="420"/>

### 3. Pick an album

The dropdown shows all albums you can access with that key. Two modes:

- **Automatic (monthly album)** — Tiedenwerk looks for this month's album by its name (see below) and uses it. Settings names the album it found. With no album for the month, Settings says so and the screensaver shows no Immich photos.
- **Specific album** — pick one and the screensaver always uses it.

The **Refresh albums** button re-queries Immich if you've just created a new album.

## Album naming for monthly auto mode

The album's name decides, upper or lower case, with anything else around it:

1. **Wallpaper and the month**: `Wallpaper May`, `Wallpaper Mai`, `Wallpaper 05`. The year can be left out, so the same twelve albums serve every year. If there is one, it wins.
2. **The month and the year**: `2026-05`, or `May 2026` / `Mai 2026` / `mai 2026` in any language Tiedenwerk speaks.

An album with only the month in its name (`Trip in May`) is not used. Settings and the screensaver apply the same rule, so the album named under the dropdown is the one on the wall.

## Rotation interval

Set in **Settings → Screensaver → Photo rotation**, not in the photo source settings. Defaults to 30 s. Range is 10 s to 5 min.

## Disconnecting

Settings → Photos → **Disconnect** (under the Immich connection panel). The screensaver falls back to the configured fallback (Unsplash, if set, or clock-only mode if neither is configured).

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| **"Immich does not accept this API key"** | The key is mistyped or was deleted in Immich |
| **"This API key may not read albums"** | The key was created with limited permissions. It needs `album.read`, `asset.read`, `asset.view` and `asset.download` |
| **"No Immich answers at this address"** | URL has an `/api` suffix (drop it), the wrong port, or no `http://` / `https://` |
| **"Tiedenwerk's server cannot reach Immich"** | The connection is made by the Tiedenwerk server, not by your browser. The address has to work from inside its container: `localhost` is the container itself |
| **Photos load slowly on the screensaver** | First load fetches asset metadata + thumbnails; subsequent loads are cached. If chronically slow, your Immich box may be the bottleneck |
| **Photos rotate but always the same N** | The album has fewer photos than you expected. Tiedenwerk caches the asset list per session. |

## Related

- [OpenWeatherMap](OpenWeatherMap) — Unsplash is the secondary photo source if you don't run Immich
- See [`webapp/src/components/screensaver.tsx`](https://github.com/svenger87/tiedenwerk/blob/main/webapp/src/components/screensaver.tsx) for the screensaver internals
