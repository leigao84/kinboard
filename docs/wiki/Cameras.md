# Cameras (go2rtc)

Live security-camera streams from RTSP / WebRTC / MJPEG sources, displayed on the dashboard or the dedicated `/cameras` page. The bundled stack includes [go2rtc](https://github.com/AlexxIT/go2rtc) as a streaming bridge.

![Cameras grid — multi-stream tile view](images/cameras-grid.png)

## What it does

- Render WebRTC streams (low latency, ~200ms) directly in the browser via `<video>` + RTCPeerConnection
- Bridge RTSP streams (typical IP camera output) → WebRTC via go2rtc
- Render MJPEG streams (legacy IP cameras) as `<img>`
- Show snapshot thumbnails (HTTP image URL) when WebRTC isn't established yet
- Get an RTSP camera's live picture back by itself: a failed or lost connection, no video, or a picture that stops moving for 8 seconds goes back to the stills and tries again (after 2, 4, 8, 15, then every 30 seconds), and at once when the page is shown again or comes back online
- Try a WebRTC or MJPEG camera again by itself on the same schedule after its connection or stream was lost, no more video arrived, or it could not be opened; the error card stays up until the picture is back. An MJPEG stream from which nothing has come for a minute counts as lost
- Digest + Basic auth for cameras that need credentials

## What it does not

- Doesn't record. go2rtc supports RTSP recording but Tiedenwerk doesn't expose it.
- Doesn't do PTZ control. Plain stream display only.
- Doesn't substitute for a proper NVR. Use Frigate / Scrypted / BlueIris if you need motion detection / object detection / longer retention.

## Setup

### 1. Configure cameras in /settings/cameras

Open Settings → Cameras → **+ Camera**. For each camera:

- **Name** — friendly label
- **Stream type** — `rtsp`, `webrtc`, or `mjpeg`
- **Stream URL** — varies by type (see below)
- **Small stream** (optional, not for `mjpeg`) — a second, smaller stream for slow connections, see [below](#a-small-stream-for-slow-connections)
- **Snapshot URL** (optional) — HTTP image URL for thumbnail
- **Scanline effect** (off by default) — faint horizontal lines over the camera's tile, like a security monitor; the full-screen view never has them
- **Authentication** (optional) — Digest (Hikvision, Amcrest) or Basic, with username/password

<img src="images/settings-cameras.png" alt="Settings — cameras: camera list with stream type and edit controls, and what each stream type is for" width="420"/>

### Stream URL formats

#### RTSP (most IP cameras)

```
rtsp://192.168.1.100:554/stream1
```

Paste the URL, enter the camera's user name and password under **Authentication**, and that is the whole setup — Tiedenwerk hands it to go2rtc, which connects to the camera and returns frames. You do not need an entry in `go2rtc.yaml` for this; that file is for the named streams described under WebRTC below.

If you paste a URL with the login in it (`rtsp://user:pass@…`), saving moves the user name and password into the **Authentication** fields: the password is then kept where no screen can read it and is not in the [family backup](Security-and-Threat-Model#integration-credentials). Cameras saved that way before are changed by themselves when the server starts after the update, and keep working. If the fields already hold another login that the snapshot URL needs, or the two URLs name different hosts, the URL keeps its own login beside the fields. The camera's dialog says so and can remove it, and it goes by itself when you change that URL's scheme, host or port. The login in the fields stays too, but it belongs to the hosts it was entered for: when a URL that signs in with it names another host (you changed the URL, added one, or its own login went), enter the password again before saving. That is also the case when a camera only got a new IP address.

A `/`, `?` or `#` in a password typed into a URL has to be written as `%2F`, `%3F` or `%23`, and an `@` as `%40`. Where it can't be told where the login ends, saving refuses the URL and says so. A URL with a backslash or an invisible control character is refused as well; write a `\` in a password as `%5C`.

Options behind a `#` may be names or numbers, such as `ffmpeg:rtsp://…#video=h264` or `#width=1280`, and `#transport=` may be `tcp`, `udp` or a `ws://` address on the camera's own host. Free ffmpeg arguments behind an `ffmpeg:` address are not saved any more; put them into a named stream in `go2rtc.yaml`. A camera saved with them before keeps playing.

Only a login in front of the address (`user:pass@`) is recognised. One in the query (`?user=…&pwd=…`, or a go2rtc address with a camera's whole URL in `src=`) stays readable for every screen of the family; use the fields or a named stream in `go2rtc.yaml` instead.

**Snapshot URL is optional for RTSP.** It used to be effectively required, because an empty one fell back to the RTSP URL and nothing could open it. Leave it blank unless your camera publishes an HTTP still image you would rather use.

What you see depends on whether WebRTC can connect:

- The tile starts on a still image refreshed every 5 seconds (2 seconds full-screen), which works everywhere. It is requested at the size it will be drawn rather than the camera's own — a 4K camera sends about 44 KB for a tile instead of 700 KB, which matters on a wall display refreshing several of them forever.
- If a WebRTC connection comes up, live video replaces it. That needs `WEBRTC_LAN_IP` set and UDP 8555 reachable — see the WebRTC section below.

So a camera with no WebRTC path still shows a picture rather than a black rectangle, and one with a working path shows live video.

For Hikvision cameras the path is usually `/Streaming/Channels/101` (main) or `/Streaming/Channels/102` (sub).

For Amcrest/Dahua: `/cam/realmonitor?channel=1&subtype=0` (main) or `subtype=1` (sub).

#### WebRTC (go2rtc native)

```
http://192.168.1.100:8080/webrtc?src=mycamera
```

Used when your go2rtc instance is already configured with named camera entries (in `webapp/docker/go2rtc.yaml`). Stream URL points at the go2rtc API. Within the bundled stack that is `/api/cameras/webrtc?src=<name>`, which proxies to go2rtc over the Docker network.

Most people do not need this: an RTSP camera reaches WebRTC on its own now. Named streams are still worth it when several viewers watch one camera that only allows a single RTSP session, or when you want ffmpeg options such as hardware transcoding on a specific stream.

A named camera can have a [small stream](#a-small-stream-for-slow-connections) too: enter the name of another entry in `go2rtc.yaml`. An address that carries it as `&away=<name>`, for example `/api/cameras/webrtc?src=hikvision&away=hikvision_wan`, keeps working; that name is the small stream, and the camera's dialog shows it in the field. The address is only rewritten when you change the field.

The shipped go2rtc.yaml has placeholder entries you customize for your hardware:

```yaml
streams:
  hikvision:
    - rtsp://${CAMERA_USER}:${CAMERA_PASS}@${HIKVISION_HOST}:554/Streaming/Channels/101
  amcrest_hd:
    - rtsp://${CAMERA_USER}:${CAMERA_PASS}@${AMCREST_HOST}/cam/realmonitor?channel=1&subtype=0
```

Set `CAMERA_USER`, `CAMERA_PASS`, `HIKVISION_HOST`, `AMCREST_HOST` in `webapp/docker/.env`.

#### MJPEG (legacy)

```
http://192.168.1.100/mjpeg
```

Direct HTTP image stream. Highest bandwidth. Use as fallback for cameras whose RTSP is broken.

## A small stream for slow connections

Most IP cameras send two streams: a large one and a smaller one, often called *substream*. Enter the address of the smaller one as **Small stream** and Tiedenwerk shows it when the connection can't carry the large one, for example on a phone away from home. A camera without a small stream works exactly as before.

**Entering it.** For addresses in the pattern of Hikvision (channel 101) and Dahua or Amcrest (`subtype=0`), the dialog suggests the usual address of the small stream. *Use and test* enters it and tries it; nothing is entered by itself. *Test* asks go2rtc for a picture of both streams and says one of three things:

| Result | What it means |
|---|---|
| **The picture is there** | The small stream works. The dialog shows its picture and both sizes. |
| **No answer** | No picture came within 15 seconds. Check the address and the login, and that the second stream is switched on in the camera. |
| **Just as large as the large stream** | It works, but saves nothing. Set a smaller picture for the second stream in the camera. |

Saving works whatever the test says. The test needs the settings PIN and runs at most 20 times a minute.

The small stream signs in like the large one. A login typed into its address is moved out and kept with the other passwords, and a stored password is never sent to another host: if the small stream is on another device, enter its login in the address (`rtsp://user:pass@…`).

**In the live view** a camera with a small stream has a button next to *Refresh*:

- **Automatic**: the large picture as long as the connection is good enough.
- **High**: always the large picture. While it doesn't come at all, the small one is shown and the large one tried again, at most every 30 seconds.
- **Low**: always the small picture. Saves data.

The choice applies to all cameras on that device, and each device remembers its own.

**How Automatic decides.** The first picture depends on the device's address: large at home, small from outside. That is only a guess, because behind a VPN or some Docker setups every device looks the same. From then on the connection decides:

- Every second Tiedenwerk looks at lost packets, freezes and the number of pictures arriving. Three bad looks within six seconds, and it changes to the small stream. The old picture stays until the new one is there; if the connection is too weak for both at once, the last picture stands still in between.
- After a quiet minute it tries the large stream again, out of sight, and shows it only once it runs well. If that fails, it waits two minutes before the next try, then four, up to half an hour, so the picture doesn't keep changing.
- If the small stream doesn't come, the large one stays. The same if it stops coming later: Tiedenwerk asks for it once more and then shows the large one.
- Nothing is measured while the page is in the background.

On a very bad connection that loses a few percent of all packets, the small picture can stall as well: go2rtc does not send lost packets again.

The small stream is available for RTSP cameras and for named go2rtc streams (`/api/cameras/webrtc?src=…`). A WebRTC camera whose address points to another server is always played from there directly and has no small stream here.

## Authentication

If your camera requires HTTP auth on the snapshot URL or the stream:

- **Digest** — most modern IP cameras (Hikvision, Amcrest, Dahua). Tiedenwerk's `/api/cameras` proxy handles digest negotiation.
- **Basic** — older cameras. Less secure but sometimes only option.

The password is stored apart from the camera, in a table only the server reads, and is used only there.

## WebRTC + Traefik

If you put go2rtc behind Traefik for public access, the overlay `docker-compose.traefik.yml` ships a commented-out TCP router for port 8555 (WebRTC TCP fallback). Configure a `webrtc` entrypoint in your Traefik static config:

```yaml
# traefik.yml
entryPoints:
  webrtc:
    address: ":8555"
```

For UDP WebRTC (lower latency, the preferred path), the go2rtc container exposes UDP 8555 directly — no Traefik involvement. Make sure your firewall lets it through.

Set `WEBRTC_LAN_IP` and `WEBRTC_PUBLIC_HOST` in `.env` so go2rtc announces correct ICE candidates to clients on the LAN vs WAN.

### STUN: which outside servers are asked

A STUN server tells a device its own public address, and so learns of each view. The screen that plays a camera asks none. If live video doesn't start away from home, and forwarding port 8555 is not an option, enter one under **STUN server** in that camera's settings.

go2rtc has a list of its own: unless its config says otherwise, it asks Cloudflare's and Google's servers for your home's public address, also for the `stun:8555` candidate. To change that, set `ice_servers` under `webrtc:` in go2rtc's config. With `ice_servers: []`, remove the `stun:8555` candidate and set `WEBRTC_PUBLIC_HOST` if you watch from outside.

## The go2rtc console is on loopback

go2rtc has its own web console on port 1984. The bundled compose publishes it as `127.0.0.1:1984`, reachable from the Docker host and nowhere else.

That is because `GET /api/streams` lists every source go2rtc is holding, and it masks only the values it substituted from environment variables into its own config. A camera you added in Tiedenwerk's settings is passed to go2rtc at runtime instead, so it appears there in full — `rtsp://user:pass@…`, password and all. On an all-interfaces binding, anyone on your LAN could read it.

To reach the console from another machine, set `GO2RTC_HTTP_BIND=0.0.0.0` in `.env` and understand what that publishes. Tiedenwerk itself is unaffected either way: it talks to go2rtc as `http://go2rtc:1984` over the Docker network and never uses the published port.

## Performance — hardware-accelerated transcode

go2rtc passes RTSP through to WebRTC unchanged when the camera + browser already speak the same codec (typical H.264 IP cam → modern Chromium = zero transcode, low CPU). If your camera streams **HEVC / H.265** (common on 4K cams) and the browser needs H.264, go2rtc re-encodes — and software re-encode of a 4K HEVC stream will saturate a CPU core fast.

To turn on hardware-accelerated transcode (Intel iGPU / AMD VCN / NVIDIA NVENC):

1. **Mark the stream as hardware-transcoded** in `webapp/docker/go2rtc.yaml` by adding the `#hardware=vaapi` modifier:
   ```yaml
   amcrest_hd:
     - ffmpeg:rtsp://${CAMERA_USER}:${CAMERA_PASS}@${AMCREST_HOST}:554/cam/realmonitor?channel=1&subtype=0#video=h264#hardware=vaapi#audio=opus
   ```

2. **Pass the GPU device into the go2rtc container** via the per-host override file — copy the example:
   ```bash
   cp webapp/docker/docker-compose.override.yml.example webapp/docker/docker-compose.override.yml
   ```
   The shipped example contains the Intel-iGPU stanza (`/dev/dri/renderD128`). Edit if your host has a different render node, or use `runtime: nvidia` for an NVIDIA box.

3. **Verify inside the container** after `./start.sh up`:
   ```bash
   docker exec tiedenwerk-go2rtc ls /dev/dri/        # should show renderD128
   docker exec tiedenwerk-go2rtc ffmpeg -hwaccels    # should list vaapi / qsv / cuda
   ```

If the device isn't present, ffmpeg silently falls back to software encode and the stream may stutter or not load at all — easy to miss because the failure mode is performance-shaped, not error-shaped.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| **Black tile, snapshot works** | WebRTC ICE failure. Check `WEBRTC_LAN_IP` matches your LAN IP, and UDP 8555 isn't blocked by firewall. |
| **Stutters away from home or on weak Wi-Fi** | Enter a [small stream](#a-small-stream-for-slow-connections) for the camera. With *Automatic* the picture then gets smaller instead of stuttering. |
| **Always the small picture although you're at home** | Open the menu of the quality button: it says why. If it is the connection, *High* keeps the large picture anyway. |
| **Slow to start, stutters or freezes on a tablet** | The stream is probably too big for it. A 4K main stream is hard work for a wall tablet over Wi-Fi: use the camera's lower-resolution stream instead (UniFi Protect: enable RTSP for the *Medium* quality, 1280x720, and paste that address). The tile now reconnects by itself, but a lighter stream is what makes it quick |
| **Stream lags by 5-15 seconds** | Probably transcoding bottleneck — check go2rtc CPU. Try the sub-stream (lower resolution) or attach a hardware encoder (see Performance section above). |
| **Stream loads in `/api/streams` probe but no video in browser** | WebRTC ICE is failing. Likely cause: the host port mapped to go2rtc's UDP 8555 doesn't match what go2rtc.yaml advertises in `webrtc.candidates`. Both must be `8555` end-to-end on the LAN path, or you need to edit the candidate to match the mapped host port. |
| **HEVC/H.265 stream returns 200 over HTTP but the page tile stays black** | VAAPI hardware-encoder isn't reachable inside the container. `docker exec tiedenwerk-go2rtc ls /dev/dri` should list `renderD128`; if not, the override file isn't loaded — check `docker-compose.override.yml` exists alongside `docker-compose.yml`. |
| **Auth dialog pops in browser** | Stream URL credentials weren't recognized; check digest vs basic. The `/api/cameras` proxy should handle both — verify `auth.type` matches your camera. |
| **Multiple cameras lock up after a few hours** | Some cameras only allow one RTSP session. Use go2rtc named streams (config in `go2rtc.yaml`) so go2rtc dedupes the underlying connection. |
| **RTSP tile says "Snapshot could not be loaded"** | The camera isn't answering go2rtc. Check the webapp log: it distinguishes "empty frame" (go2rtc reached, camera didn't answer — wrong path, wrong port, camera off) from "bridge unavailable" (the go2rtc container isn't running or `GO2RTC_URL` is wrong). Note that go2rtc reports an unreachable camera as an empty 200 rather than an error, so its own log may look untroubled. Before 1.9.0 this message appeared for *every* RTSP camera regardless of the URL — if you are on an older version, that is what you are seeing. |
| **RTSP shows a refreshing still, never live video** | WebRTC never connected. That is the designed fallback, not a fault — but if you want video, set `WEBRTC_LAN_IP` to the host's LAN IP and open UDP 8555. The browser console logs the ICE connection state. |
| **One camera's tile is slower than the others** | Almost always resolution, not a fault. A 4K frame takes roughly three times as long to decode as a 1440p one, every refresh. Tiedenwerk asks go2rtc to scale tiles down, which cuts the transfer sharply but not the decode. If it still lags, point that camera at its sub-stream (`subtype=1` on Amcrest/Dahua, `/Streaming/Channels/102` on Hikvision) — ample for a tile — or give it a named `go2rtc.yaml` entry with `#hardware=vaapi` so the GPU does the decoding. |

## Related

- [Self-hosting](Self-hosting) — Traefik override + WebRTC port handling
- See [`webapp/docker/go2rtc.yaml`](https://github.com/svenger87/tiedenwerk/blob/main/webapp/docker/go2rtc.yaml) for the streaming bridge config
- See [`webapp/src/components/camera-viewer.tsx`](https://github.com/svenger87/tiedenwerk/blob/main/webapp/src/components/camera-viewer.tsx) for the player implementation
