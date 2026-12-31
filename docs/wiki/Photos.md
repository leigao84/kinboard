# Photos

Tiedenwerk shows your photos in three places: the **Photos page**, where you
browse them on purpose; the **dashboard widget**, one picture at a time while
the board is in use; and the **[screensaver](Screensaver)**, when the display
goes idle. All three read the same source, so you connect a library once.

## Choosing a source

**Settings → Photos.** Pick one:

| Source | What it needs | Browse on the Photos page | Feeds the screensaver |
| --- | --- | --- | --- |
| **Your own photos** | Nothing; you add photos from any screen | Yes, by month; add and delete there too | Yes |
| **Immich** | Your own Immich server's URL and an API key | Yes, by album | Yes |
| **DLNA media server** | The server's description URL — no account | Yes, by folder | Yes |
| **iCloud Shared Album** | The album's public link — no Apple ID | Yes, single album | Yes |
| **Unsplash** | Nothing; curated stock photos that rotate monthly | **No** — see below | Yes |

Google Photos is **not** available, and cannot be. Google removed the
`photoslibrary.readonly` scope on 31 March 2025 — third-party apps can no
longer read your library at all, only media they uploaded themselves. The
Picker API that replaced it lets you hand an app a one-off selection, which
would make an import rather than a photo source that stays current.

### Why Unsplash cannot be browsed

Unsplash is a screensaver source. It hands out a curated set that rotates
monthly, so there is no album of yours to walk through — and opening a grid of
them would ask Unsplash for a page of photographs every time somebody opened
the screen, against a rate limit shared by the whole instance. The Photos page
says so in two sentences rather than showing an empty grid, points at *Your
own photos* as the simplest way to see your own, and the Photos entry stays
out of the navigation until a real library is connected.

## DLNA media server

If a NAS in the house already shares photos — MiniDLNA, Jellyfin, Plex, a
Synology or QNAP media server — Tiedenwerk can read it. No account, no API key,
nothing to install.

**Tiedenwerk cannot find the server by itself.** Discovery works by shouting on a
multicast address, and Tiedenwerk runs in a container that never receives that
traffic. So you paste the server's *device description URL*:

| Server | Usual address |
| --- | --- |
| MiniDLNA, most NAS boxes | `http://<ip>:8200/rootDesc.xml` |
| Jellyfin | `http://<ip>:8096/dlna/<id>/description.xml` |
| Plex | `http://<ip>:32469/DeviceDescription.xml` |

Then pick a folder. DLNA has no notion of an album — it publishes whatever
folder tree the server was configured with — so the picker walks it one level
at a time and shows how many photos are in the folder you are looking at. The
screensaver draws 60 photos from anywhere in that folder, and others every hour.

Images are fetched through Tiedenwerk rather than linked directly. A DLNA server
speaks plain HTTP, and a wall display served over HTTPS will silently refuse to
load an HTTP image. Tiedenwerk asks your server where each photo lives by the
identifier the server itself gave it, so no address from outside is ever
fetched — see [Security and threat model](Security-and-Threat-Model).

## iCloud Shared Album

On an iPhone or iPad: open the album in Photos, tap the people icon, and turn
on **Public Website**. Copy the link it shows and paste it into Tiedenwerk.

That is the whole setup. No Apple ID, no password, no two-factor prompt, and
nothing installed on the phone. Photos added to the album later appear in
Tiedenwerk on their own.

If the album stops working, the usual cause is the Public Website switch having
been turned off. From outside, that looks the same as a wrong link. The Photos
page then says that the album is no longer shared. Videos in the album are left
out.

Apple's image links expire after about an hour. Tiedenwerk fetches fresh ones as
it goes; nothing is cached and nothing is copied off iCloud.

## The Photos page

A grid of everything in the current album, newest first, and all of it: the
header gives the library's real size, and more loads as you scroll. Where the
source knows when its photos were taken (your own photos, iCloud, DLNA), short
month headings ("November 2026") break the grid up, with undated photos last.
A photo counts as dated when the camera wrote the date into it: screenshots
and photos sent through a messenger often lose that, and they sit under "No
date" even though the viewer shows the day they were added. Immich's list
carries no dates, so its grid stays flat.

Tap a photo to open it full-screen on a black background. Swipe, use ‹ › or
the arrow keys to move between photos (it reads on past the photos loaded so far, and wraps round only at the library's ends), and close
it with ✕, Escape, a tap on the black surround, or the phone's Back. The date
sits at the top, with the place after it where the source knows it ("7.
November 2026 · Hannover"). **Slideshow** (▶) moves on from the photo you are
looking at, at the screensaver's photo interval, until you tap the screen.
While it runs, the screensaver stays away and a wall screen does not go back
to Home on its own.

With **Your own photos** as the source, **Add photos** sits in the page header
(and in the empty page), using the same upload list as Settings → Photos, and
the full-screen view has **Delete**, which asks first. Delete is not offered on
a wall screen (a device marked as a kiosk), so a passing child cannot remove a
photo from the kitchen screen; there, Settings → Photos deletes once the
settings PIN is entered, and the server asks a wall screen for the PIN however
the request arrives.

Where a source has albums (Immich's albums, a DLNA server's folders) they
appear above the photos, one per row on a phone. The album you are in is part
of the address, so Back goes up one level, and a ‹ row at the top does the
same. An iCloud shared album is a single album, so the page opens straight
into the photos.

If the source fails, the page says *Photos could not be loaded* with *Try
again*; a DLNA server that does not answer gets *The NAS is not answering right
now*. Neither is shown as an empty library.

**The Photos entry appears in the navigation once there is a library behind
it** (a source connected, with something in it). A nav button that opens an
empty screen is worse than no button, so it waits. A source that is failing or
a NAS that is asleep keeps the entry; the page says what is wrong.

## Place names and your privacy

Phone photos usually carry the position where they were taken. Tiedenwerk can
show "Hannover" under such a photo, but the name has to come from a map
service outside your home, so this is **off until you turn it on**:
**Settings → Screensaver → Place names for photos**, one switch for the whole
family, for **your own photos**, **iCloud** and **Immich** photos.

With it on, Tiedenwerk's server looks the position up at
[Photon](https://photon.komoot.io), run by komoot, and at OpenStreetMap's
public Nominatim when Photon has no answer. What is sent is the position,
rounded to about 1 km, and the language for the name. The photo, its file name
and your family's name are not sent. For an Immich photo that neither service can
name, the city and country Immich found itself are shown. Names appear for photos you already have,
too. Turned off again, nothing is sent and the names disappear; *Photo
information* off does the same, and also hides the date.

To keep the names and the lookups at home, run your own Photon or Nominatim and
set `PHOTON_URL` and `NOMINATIM_URL` ([Self-hosting](Self-hosting)).

## Your own photos: what is kept

Tiedenwerk is for showing photos, not for archiving them. It stores a copy that
is turned upright and compressed again, without the camera data that was in the
file (the date and the position are kept in the database). **Keep your originals
somewhere else.**

Uploading a folder runs in the open page. You can use Tiedenwerk's other pages
meanwhile, but closing the tab stops it, so the browser asks first. Add the
same folder again to carry on: photos already there are skipped.

iPhone photos in the **HEIC** format can't be read yet. Open Tiedenwerk on the
iPhone and add them there: the iPhone then hands them over as JPEG. On a
computer, export them as JPEG first.

## The dashboard widget

One picture from the library, changing every twenty seconds; tapping it opens
that photo on the Photos page. Off by default: switch it on in **Settings → Widgets**.

Deliberately a single photo rather than a strip of thumbnails — at the size a
widget gets on a four-column grid, four photos are four unrecognisable squares,
and the point of a photo on the wall is that you can tell who is in it. A photo
that fails to load — an expired iCloud link, a NAS that has gone to sleep —
moves to the next one rather than leaving a broken image on the wall.

## Troubleshooting

**"Could not reach that server"** when connecting DLNA — check the address in a
browser on the same network. If the browser cannot load it either, the URL or
the port is wrong. If it loads for you but not for Tiedenwerk, the container
cannot route to that address; a server bound to a Docker-internal address is
the usual cause.

**Photos appear in Settings but not on the screensaver** — the screensaver only
uses the source selected in Settings → Photos. Selecting a source and
connecting one are two different steps.

**A DLNA folder shows fewer photos than expected** — Tiedenwerk reads only images
from the folder you picked, not from folders inside it. Pick the inner folder,
or point the server at a flatter directory.

**An iCloud album shows nothing** — re-check Public Website on the phone, then
reconnect. A link copied from a *private* shared album will never work.

**The Photos entry is missing from the navigation** — it appears only once the
configured source returns at least one photo (or fails, so the page can say
why). If the source is Unsplash, that
is by design (above). Otherwise the library is coming back empty: open
**Settings → Photos** and confirm the connection, and for Immich that an album
is selected.

**A NAS that sleeps** — an unreachable DLNA server is not logged as an error in
every browser, so a display does not fill its console with failures every time
the disks spin down. The Photos page says *The NAS is not answering right now*
with *Try again*, and Settings → Photos tests the connection itself.

See also: [Screensaver](Screensaver), [Immich](Immich), [Dashboard](Dashboard).
