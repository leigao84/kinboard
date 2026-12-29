# Media players

Enable **Media** in **Settings → Plugins**, then open **Settings → Media players**.
Home Assistant and Music Assistant can run separately or together. Each selected
device has one card on the Media page. If both systems know the same speaker,
choose the connection you want to use for it.

## Connect Music Assistant

1. In Music Assistant, sign in with an account that may use the intended
   players and library (a separate account per household) and open
   **Settings → Profile → Security → Long-lived access tokens**. Create a token
   and copy it: it is shown once. This is the path in Music Assistant 2.11.
2. Enter the server address (for example `http://music-assistant.local:8095`)
   and the token as **Access key**. Prefer HTTPS. Plain HTTP also sends the token in clear text over
   the local network. The Tiedenwerk server must be able to reach the address.
3. Choose **Check connection**, then **Save and find players**. Select a
   speaker and **Add a player**. Assign a room beside its
   name: the card and assistants show it.
4. To refresh discovery, save again. The stored token can be reused only at
   the same address. **Disconnect** deletes the address and token. Remove old
   player rows before replacing the server.

Settings changes require the settings unlock when a PIN is set. Only the server
holds the saved token, in the family's `integration_secrets` row. Music Assistant
streams audio directly to the speakers. Tiedenwerk uses its
[WebSocket API](https://github.com/music-assistant/client/tree/main/music_assistant_client)
at `/ws` for authentication, commands and change events. After a disconnect,
Tiedenwerk reconnects and reads the players again. It does not retry commands.

While a screen is open, the server stays connected and passes changes on: a new
song, the volume, a jump in the song or a changed queue shows on every screen in
well under a second, also when it was made in Music Assistant itself. The
screens then ask only once a minute, as a check. While the server cannot reach
Music Assistant, the players show **Not reachable** and the screens ask every 20
seconds.

**Browse** lists tracks, albums, artists, playlists and radio. Favorites filter
the selected category. Search uses the connected music providers. Selecting a
result replaces the queue and starts playback. **+** appends it. **Queue** shows
the current entry and up to 99 after it, with controls to move, remove or clear
them. What plays or is lined up already stays where it is.
Use the leader's card to group compatible speakers, the member's card to leave,
and **Transfer playback** to move a queue. A speaker grouped with a player you
did not add keeps volume, playback and **Leave group**; its card says so, and
the queue, grouping and power come back once every member is added. A group
player that is not playing does not affect its members.
Current covers use the configured server's image proxy. External image hosts
are not fetched by the server.

### Assistant access

**Assistants may control this player** is off by default for each Music Assistant player. A
connection with `home:read` can see shared players and browse the connected
account's library and queues. With `home:control` it can change playback,
including queue edits, grouping and transfer. Every affected member and target
must be shared with the same family. Home Assistant control uses the existing
device catalogue and action policy. See [assistant tools](AI-Assistants-Capabilities).

## Connect Home Assistant

Connect under **Settings → Home Assistant**, then choose a `media_player`
entity in **Settings → Media players** and select **Add a player**.

The Media navigation item appears after the first player is added. Removing a
player from Tiedenwerk does not remove or change the entity in Home Assistant.

## Controls

Open **Media** from the navigation bar to see every configured player. A card
can show artwork, title, artist, playback progress, volume, and the current
source. Controls appear only when the driver reports that the device supports
them, so different players can have different buttons:

- power on or off;
- previous, play or pause, and next;
- mute and volume;
- source selection;
- **Browse**, for devices that expose a browsable media library.

Browse opens one folder or category at a time. Select an album, playlist,
station, or playable item to start it on that player. Library artwork is
proxied through Tiedenwerk so the Home Assistant access token never reaches the
browser.

An unreachable player is dimmed and marked **Not reachable**. Tiedenwerk does not
turn a temporarily slow device into a connection failure; a command that does
fail shows a small error on that player's card.

## Dashboard widget

Enable **Media** under **Settings → Widgets** to put the player card on the
dashboard. The widget stays out of the way when nothing is playing. If several
players are active, use the player names above the card to switch between them.

## Troubleshooting

| Problem | Check |
|---|---|
| No devices in **Add a player** | Confirm Home Assistant is connected and the device exists there as a `media_player` entity. |
| Media is absent from navigation | Enable the Media plugin and add at least one player. |
| A control is missing | Check the entity's supported features in Home Assistant. Tiedenwerk hides controls the entity does not advertise. |
| Browse is missing or empty | The Home Assistant entity or its integration must support media browsing and return a library. |
| Artwork is blank | Confirm Home Assistant can load the entity picture and that Tiedenwerk can reach the Home Assistant URL from the server. |
| Music Assistant does not connect | The message under the fields says whether the address, the server or the access key is the problem. The address must be reachable from the Tiedenwerk server. The container log has one line when the connection is lost and one when it is back. |
| A speaker is missing for an assistant | It and every player in its current group need **Assistants may control this player**. |
| Commands fail | Try the same command in Home Assistant, then check `docker logs tiedenwerk-webapp`. |

See [Home Assistant](Home-Assistant) for connection setup and [Dashboard](Dashboard)
for arranging widgets.
