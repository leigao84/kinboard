# Media players

See what is playing in the house and change it from any Tiedenwerk screen: pick
an album on the kitchen wall, let the bathroom play along, turn down the
children's room from the sofa.

![Four speakers on the Media page: one song in two rooms, a paused radio station and a speaker with nothing playing](images/music-players.png)

There are two ways to connect speakers. You can use one or both.

| | Good for |
|---|---|
| **[Music Assistant](#music-assistant)** | Choosing music: search, albums, playlists, radio, a queue, several speakers together |
| **[Home Assistant](#home-assistant-players)** | Speakers and TVs you already have there: see what plays, pause, skip, volume |

If both know the same speaker, add it once, through the connection you want to use.

## Music Assistant

### What it is

[Music Assistant](https://www.music-assistant.io/) is a free, open-source
program, separate from Tiedenwerk. You run it yourself, for example on the
computer that already runs Tiedenwerk or Home Assistant. It brings two things
together:

- **your music**: files on your own drive, internet radio, and music services
  you have an account with;
- **your speakers**: it plays to many common brands and systems.

Tiedenwerk does not play or store music and does not bring any with it. It is the
remote control on the wall and on your phone. Music Assistant finds the music
and sends it to the speakers.

Before you connect it, set up Music Assistant itself: its
[installation guide](https://www.music-assistant.io/installation/), the
[music sources](https://www.music-assistant.io/music-providers/) it can use and the
[speakers](https://www.music-assistant.io/player-support/) it can play to. Play a
song there once. What works there can then be used in Tiedenwerk.

### Connect it

You need the settings PIN, if your family has one.

1. **Turn on Media** under **Settings → Plugins**.
2. **Create an access key in Music Assistant.** Sign in with the account your
   family should use, open **Settings → Profile → Security → Long-lived access
   tokens**, create one and copy it. It is shown only once. (This is the way in
   Music Assistant 2.11.)
3. **Enter it in Tiedenwerk** under **Settings → Media players**: the address of
   Music Assistant, for example `http://music-assistant.local:8095`, and the key
   as **Access key**.
4. Choose **Check connection**, then **Save and find players**.
5. Pick a speaker and choose **Add a player**. Repeat for every speaker you want
   to see. You can give each one a room.

**Media** then appears among your pages.

*Which account?* Favorites belong to the account that made the key. An ordinary
user account is right; a guest account may only look. If several households share
one Music Assistant, give each its own account that sees only its own speakers
and music.

### Choose music

Tap **Choose music** on a speaker's card.

![Choosing music: the search field, what was played recently, and the library with playlists, albums, artists, tracks and radio stations](images/music-choose.png)

- **Recently played** brings back what you had on lately.
- **Your library** holds the playlists, albums, artists, tracks and radio
  stations you keep in Music Assistant. **Favorites only** shortens the list to
  those with a heart.
- **Search everything** starts while you type, from the second letter. It looks in
  your library and in the services connected to Music Assistant.

![Search results for "harbour", grouped into tracks, albums and playlists](images/music-search.png)

Results are grouped by kind, up to five of each. **Show all** under a group lists up
to fifty. What is called exactly what you typed comes first, and its group stands at
the top. Capitals, spaces and punctuation don't matter: "1 live" finds the station
"1LIVE" as well.

**Tap a song or a station** and it plays at once, in place of what was lined up.
The window stays open, so you can go on choosing.

### Albums, playlists and artists

Tapping one of these opens it. **Play** starts from the top, **Shuffle** plays it
in random order. Tap a song in the middle and the music starts there and goes on
with the rest. An artist's page shows popular tracks and the albums. **Back** takes
you to where you were.

The three dots beside a song offer more: play it next, add it to the end of the
queue, give it a heart, or open its album or artist.

### The queue

**Queue** shows what is playing and what comes next.

![The queue: the song that is playing and the songs that follow, each with a handle to move it and a cross to remove it](images/music-queue.png)

- **Move a song** by dragging the dots on its left. With a keyboard: focus the
  dots, press Space, use the arrow keys, press Space again.
- **Remove a song** with the cross. **Clear** empties the queue after asking.
- **Shuffle** and **Repeat** are here and on the card. Tap Repeat again to
  repeat only this song.

Up to 99 songs after the current one are listed. The song that is playing, and one
the speaker has already lined up, stay where they are.

### Several speakers together

Tap **Speakers** on the card.

![Choosing speakers: the living room and the kitchen play together, the children's room and the bathroom could join or take over](images/music-speakers.png)

- **Tick a speaker** to let it play along, untick it to take it out.
- **Each one has its own volume.** Turning up a muted speaker ends the mute.
- **Move here** takes the music along to another speaker.

Not every pair of speakers can play together. Music Assistant decides that, and
the list says so. A speaker that plays along has no **Choose music** of its own:
choose on the card of the speaker that leads.

### The heart

The heart on the card stands for the song that is playing. Tap it to keep the song
among your favorites, tap again to take it out. For songs and stations in a list the
heart is under the three dots; for an album, an artist or a playlist, open it first.

**Whose favorites?** Those of the Music Assistant account behind the access key.
Everyone who uses this Tiedenwerk shares them.

**Does it also reach my music service?** Music Assistant decides that, not
Tiedenwerk. According to version 2.11 of its program:

| Music source | What Music Assistant passes on |
|---|---|
| Apple Music | songs, albums and playlists |
| Deezer | songs and artists |
| YouTube Music | songs |
| Plex | songs and albums |
| Subsonic servers | songs, albums and artists |
| Jellyfin | songs |
| Others, for example Spotify, Tidal or Qobuz | no heart, but the song can be added to your library there |

We have not tried these services one by one. The last row, adding to the library,
depends on the switch **Sync back library additions/removals** in the settings
of that music source in Music Assistant. Only a source that belongs to
the account of the access key, or to the whole home, is changed.
Taking a heart away does not remove the song from your library.

**On the radio** the heart saves the song, not the station. That works while the
station says what it is playing. Music Assistant looks the song up by its title
and artist, and a message tells you which one was saved: it may be another
recording. When no song can be told, there is no heart.

**The cover on the radio.** A station's stream names the song but has no picture of
it. Tiedenwerk therefore has Music Assistant look each song up once in your music
sources. If one has a song with the same title and artist, its cover is shown;
otherwise you see the station's own picture. While a station plays, this is one search
per song, in the services connected to Music Assistant. A station has no next
song, so back and next change the station instead: they go through the stations you
marked with the heart. With fewer than two of those there are no such buttons.

### Add radio stations

Music Assistant finds only the stations its sources know. If searching for your
station finds nothing, add
[**RadioBrowser**](https://www.music-assistant.io/music-providers/radio-browser/)
to the music sources in Music Assistant's settings. It is a free directory of
internet radio stations and needs no account. Then search again in Tiedenwerk.

When no station was found and none of your music sources has broadcasters, the
search says so and names this step. With a source Tiedenwerk doesn't know, it says
nothing.

## Home Assistant players

Connect Home Assistant under **Settings → Home Assistant** first. Then choose one
of its media players under **Settings → Media players** and select **Add a
player**.

The card shows the cover, title and progress, and the buttons that device supports:
on and off, play, skip, volume, shuffle, repeat or the source. If the device offers
its library to Home Assistant, **Browse** opens it folder by folder.

The search, the queue, **Speakers** and the heart need Music Assistant.

Removing a player from Tiedenwerk changes nothing in Home Assistant or Music
Assistant.

## On the dashboard

Turn on **Media** under **Settings → Widgets** and the card appears on the
dashboard. It shows what is playing. The names above the card are all your
speakers; those that are playing carry a small mark. Tap a name to change to that
speaker, also while music plays elsewhere: choose music, and it starts there too. A
speaker you chose but did not start gives way to the one playing after five
minutes. When nothing plays, the card stays, a little lower, with
the speaker this screen used last: choose music, or press play if something is
still lined up.

On a [Home you designed yourself](Layouts), the media box has the volume in a
row of its own when it is large enough. In a smaller box, tap the loudspeaker: the
slider takes the buttons' place and leaves again after six seconds or with the tick.
The heart, shuffle and repeat are there too if the player has them and the box has
room; in a narrow box they go first, and in a small one the names of the other speakers too. The smallest boxes have only play and pause.

## On the screensaver

While something plays, the idle screen shows it with pause, next, heart and
volume, and you can use them without waking the screen. See
[Screensaver → Now playing](Screensaver#now-playing).

## When something doesn't work

| What you see | What helps |
|---|---|
| **No Music Assistant answers at this address** | Is it running? Check the address and the port, usually 8095. The computer that runs Tiedenwerk must be able to reach it. If a name like `music-assistant.local` does not work, try the IP address. |
| **Music Assistant does not accept this access key** | Create a new key there and enter it. |
| A speaker is not in the list | Does it show in Music Assistant, and may the key's account use it? Choose **Save and find players** again. For Home Assistant, the device must be a `media_player` there. |
| A speaker shows **Not reachable** | It is off, or Music Assistant or Home Assistant can't reach it. The card comes back by itself. |
| Searching for a radio station finds nothing | [Add RadioBrowser](#add-radio-stations) in Music Assistant. |
| An album or a song is not found | Look for it in Music Assistant. If it is missing there too, its music source is not set up or not signed in. |
| **The access key may not do this** | The key belongs to an account that may not control speakers or their queue. Use a key from an ordinary user account. |
| **The access key may not change the library** | The key belongs to an account that may not save favorites. Use a key from an ordinary user account. |
| There is no heart | Nothing is playing, or nobody can tell which song it is. This is common on the radio. |
| A button is missing | The speaker does not offer that function. |
| **In a group with a player that is not added here** | Add that speaker under **Settings → Media players**, or take this one out of the group with **Speakers → Leave group**. |
| Media is not among the pages | Turn on the plugin and add at least one player. |
| A cover is missing | The music source has none, or the server can't load it. |
| **That did not go through** | Try the same thing in Music Assistant or Home Assistant. If it works there, look at `docker logs tiedenwerk-webapp`. |

## Assistants

AI assistants cannot control a Music Assistant player until you turn on
**Assistants may control this player** for it under **Settings → Media players**.

A connection with `home:read` can then see the shared players and browse the
connected account's library and queues. With `home:control` it can also change
playback, including the queue, grouping and moving the music. Every speaker
involved must be shared. Players from Home Assistant follow the device catalogue
and its rules instead. See [what assistants can do](AI-Assistants-Capabilities).

## Technical notes

- **The access key** is stored only on the server, in the family's
  `integration_secrets` row, and is reused only at the same address. Prefer HTTPS:
  over plain HTTP the key crosses your network in clear text. **Disconnect**
  deletes the address and the key. Remove the old players before connecting
  another server.
- **Connection.** Tiedenwerk uses Music Assistant's WebSocket API at `/ws`, and
  only from the server. After a disconnect it connects again and reads the players
  anew; it does not repeat commands. The container log has one line when the
  connection is lost and one when it is back.
- **Live updates.** While a screen is open, changes made in Music Assistant show
  on every screen in well under a second. The screens ask once a minute as a check,
  and every 20 seconds while Music Assistant is away.
- **Sound** goes from Music Assistant straight to the speakers, never through
  Tiedenwerk.
- **Covers** come through Tiedenwerk's server from the connected Music Assistant or
  Home Assistant. Other image hosts are not contacted, and access keys never reach
  the browser.
- **Groups.** A speaker grouped with a player you did not add keeps volume and
  playback and can leave the group. The queue, grouping and power come back once
  every member is added.

See [Home Assistant](Home-Assistant) for its connection and [Dashboard](Dashboard)
for arranging widgets.
