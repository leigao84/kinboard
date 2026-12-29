# Integration API

For connecting a program of your own to Tiedenwerk: a script, openHAB,
Node-RED, a small app. It can read the family's day, add things, and hear
about what happens on the board.

Using Home Assistant? You don't need this page: install the
[Home Assistant integration](Home-Assistant), which uses this API for you. For
Claude or ChatGPT, see [AI assistants](AI-Assistants).

Every request goes to your own server, at the address you open Tiedenwerk
with, followed by `/api/integration/v1`:

```
http://192.168.1.10:3001/api/integration/v1
```

The examples run in a terminal on Linux or a Mac. Put your own address and
token in first:

```bash
URL=http://192.168.1.10:3001/api/integration/v1
TOKEN=kbi_your_token
```

## Create a token

A token is the password your program uses. In Tiedenwerk, open
**Settings → Smart home & connections → Integration tokens**. Give the token
a name, tick what it may do, and press **Create token**. It is **shown once**,
so copy it now. If you lose it, make a new one.

Make one token per program and tick only what that program needs. You can
then revoke one without disturbing the others. No permission includes
another: a token that may add tasks can't read them unless you tick
`family:read` too.

| Permission | What it allows |
|---|---|
| `family:read` | Read the day, calendar, people, tasks, shopping list, meals, recipes, birthdays, timers, messages, weather, points and rewards |
| `events:read` | Hear about what happens (see [Follow what happens](#follow-what-happens)) |
| `shopping:write` | Add, tick off, change and delete shopping items |
| `tasks:write` | Add, tick off, change and delete tasks |
| `calendar:write` | Add, change and delete appointments and countdowns |
| `meals:write` | Plan and remove meals; save and change recipes |
| `birthdays:write` | Add, change and delete birthdays |
| `notes:read` | Read notes |
| `notes:write` | Add, change and delete notes |
| `timers:write` | Start and stop kitchen timers |
| `announcements:write` | Send a message to every screen and phone; show a camera on the wall |
| `energy:read` | Read the energy sensors chosen in Settings |
| `vehicles:read` | Read the cars' charge and range |
| `home:read` | List the smart-home devices in your catalogue, shared media players, music library and queues |
| `home:control` | Control those devices and shared players, including groups and queues. Locks, alarms, garage doors, scenes, scripts and switches wait until someone confirms with the settings PIN |
| `pocket_money:read` | Read pocket money and nothing else |
| `pocket_money:write` | Ask for a booking or a reward, which a parent confirms |
| `pocket_money:manage` | Book pocket money **at once, with nobody confirming** |

Keep the token out of anything you share, and use `https` when your program
reaches Tiedenwerk from outside your home network: over plain `http` from the
internet the request is refused.

## Read the day

Needs `family:read`. One call gives today's appointments, what is for dinner,
open tasks, birthdays and more:

```bash
curl -H "Authorization: Bearer $TOKEN" "$URL/family/summary"
```

To check that the address and the token are right, call `$URL/info`. It
answers with the token's name and permissions, and needs `family:read` too.

## Add something to the shopping list

Needs `shopping:write`:

```bash
KEY=$(uuidgen)

curl -X POST "$URL/lists/shopping" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $KEY" \
  -d '{ "summary": "Milk", "quantity": "2 l" }'
```

The item is on every screen a moment later. For a task, use `/lists/tasks`
and a token with `tasks:write`.

**What the `Idempotency-Key` is for.** Sometimes the answer gets lost on the
way: the Wi-Fi drops, your program gives up waiting. Was the milk added or
not? Send the same request **with the same key** and it can't be added twice:
if it had worked, you get the first answer again. So make a new key for each
new thing, and keep it while you retry that one. A key is 8 to 255 letters,
digits, or `_`, `-`, `.` and `:`, and is remembered for a day. If `uuidgen` is
missing, any text you have not used before will do.

## Follow what happens

Needs `events:read`, and `family:read` for the first step. Tiedenwerk keeps a
numbered list of what happened: a task ticked off, a shopping item added, a
device joined. Your program remembers the last number it saw, the *cursor*,
and asks for what came after it.

1. **Once, at the start,** ask where the list ends now. Take `cursor` from the
   answer. Without this step you begin with old events:

   ```bash
   curl -H "Authorization: Bearer $TOKEN" "$URL/info"
   ```

2. **Every 10 seconds or so,** ask for what is new, with your cursor as
   `after`:

   ```bash
   curl -H "Authorization: Bearer $TOKEN" "$URL/events?after=1234&names=tiedenwerk"
   ```

   ```json
   {
     "events": [
       {
         "id": 1235,
         "event_type": "tiedenwerk_shopping_item_added",
         "payload_version": 1,
         "payload": { "id": "9d8f…", "name": "Milk" },
         "actor_id": null,
         "source": "app",
         "occurred_at": "2026-12-27T09:30:00+00:00"
       }
     ],
     "cursor": 1235,
     "reset": false,
     "has_more": false
   }
   ```

3. **Save the `cursor` from every answer** and use it next time, also after a
   restart. Nothing is missed while your program was off, as long as it wasn't
   off for more than 30 days: older events are deleted.

- `has_more: true` means there is more waiting: ask again at once.
- `reset: true` means the list starts lower than your cursor, for example
  because a backup was restored. Save the new `cursor` although it is lower.
- Leave `names=tiedenwerk` in. Without it the names start with `kinboard_`,
  as they did before the rename.
- An event arrives about five seconds after it happened.
- If the request fails, keep your cursor and ask again. Never start over at 0.

## When something goes wrong

An error comes with a sentence for you and a `code` for your program:

```json
{ "error": "event not found", "code": "not_found" }
```

| Status | What it means | What to do |
|---|---|---|
| `400` | Something in the request is wrong; the text says what | Correct it, don't repeat it |
| `401` | The token is wrong, revoked or expired, **or it doesn't have the permission this call needs**. The answer is the same for all of them | Look up the call's permission under [All calls](#all-calls). If your token doesn't have it, make a new token with it ticked |
| `403` | Tiedenwerk refuses this request, though the token is fine: it came over plain `http` from the internet, it needs a parent's OK and the family has no settings PIN, control is switched off for that car, or only a person may do it. The text says which | Use `https`, set a settings PIN, let a family member switch control on in the car's settings, or do it on a screen |
| `404` | It doesn't exist, or no longer | Don't repeat it |
| `409` | The key was already used. With `"reason": "in_progress"` the first request is still running, or it broke off halfway | See below |
| `429` | Too many requests | Wait as many seconds as the `Retry-After` header says |
| `500` | Tiedenwerk hit an error | Try again later, with the same key |
| `503` | Tiedenwerk, or something it needs, can't answer right now | Keep the token, try again in a few seconds with the same key |

**A `409` with `in_progress`.** Wait a few seconds and send it again with the
same key. If it stays, the first request broke off halfway and Tiedenwerk
can't tell whether it went through, so it doesn't run it again for at least a
day, however often you ask with that key. Look on the board: if the entry is missing, send it with a new key. A `409` without
`in_progress` usually means the key belongs to a different request: use a new
one.

**Limits.** Each token may read 120 times and write 30 times a minute.
Messages and requests that wait for a parent have lower limits of their own.

## All calls

The paths come after `/api/integration/v1`. The exact fields of every request
and answer are in the contract,
[`webapp/openapi/integration-v1.yaml`](https://github.com/svenger87/tiedenwerk/blob/main/webapp/openapi/integration-v1.yaml).
You can open that file in an OpenAPI viewer or have a client generated from
it.

| Call | Permission | What it does |
|---|---|---|
| `GET /info` | `family:read` | Identify the instance and the token |
| `GET /family/summary` | `family:read` | Everything the sensors need, in one call |
| `GET /energy/current` | `energy:read` | Read every sensor selected in Tiedenwerk's energy settings |
| `GET /media` | `home:read` | List shared players or read a Music Assistant library or queue |
| `POST /media` | `home:control` | Control playback, edit a queue, group speakers or transfer playback |
| `GET /home/devices` | `home:read` | List the Home Assistant devices in the family's catalogue |
| `GET /home/devices/{entity}` | `home:read` | Read one catalogue device |
| `POST /home/devices/{entity}/actions` | `home:control` | Run an allowed action on a catalogue device |
| `GET /home/actions/{id}` | `home:control` | The outcome of a sensitive action this assistant asked for |
| `GET /actions/{id}` | `home:control` or `pocket_money:write` | The outcome of any request this assistant left waiting for confirmation |
| `GET /notes` | `notes:read` | Read the 100 newest active notes |
| `PATCH /notes/{id}` | `notes:write` | Edit a note's content or pinned state |
| `DELETE /notes/{id}` | `notes:write` | Delete a note |
| `GET /meals` | `family:read` | Read planned meals in a date range |
| `POST /meals` | `meals:write` | Add a meal to the plan |
| `DELETE /meals/{id}` | `meals:write` | Remove a meal plan entry |
| `GET /messages` | `family:read` | The newest messages on the family's screens |
| `POST /messages` | `announcements:write` | Put a message on every Tiedenwerk screen and push it to every phone |
| `POST /messages/{id}/acknowledge` | `announcements:write` | Acknowledge a screen message ("Got it") |
| `GET /vehicles` | `vehicles:read` | Read the family's cars - charge level, range and charging status |
| `GET /weather` | `family:read` | The weather where the family is - now, today by the hour, and the next days |
| `GET /week-summary` | `family:read` | A short review of the past days, and the next 7 in brief |
| `GET /cameras` | `family:read` | The family's cameras, as show_camera takes them |
| `GET /recipes` | `family:read` | Find the family's recipes |
| `POST /recipes` | `meals:write` | Save a recipe to the family's collection |
| `GET /recipes/{id}` | `family:read` | Read one recipe |
| `PATCH /recipes/{id}` | `meals:write` | Change a saved recipe |
| `POST /recipes/{id}/shopping` | `shopping:write` | Put a recipe's ingredients on the shopping list |
| `GET /timers` | `family:read` | List the kitchen timers on the screens |
| `POST /timers` | `timers:write` | Start a kitchen timer |
| `DELETE /timers/{id}` | `timers:write` | Stop a timer |
| `GET /schedule` | `family:read` | Read the school timetable |
| `GET /holidays` | `family:read` | School holidays and public holidays over a range of days |
| `GET /recycle-bin` | `family:read` | List what is in the recycle bin |
| `POST /recycle-bin/{type}/{id}/restore` | the write permission of what you restore, such as `tasks:write` | Restore an item from the recycle bin |
| `GET /birthdays` | `family:read` | List the family's birthdays |
| `POST /birthdays` | `birthdays:write` | Add a birthday |
| `PATCH /birthdays/{id}` | `birthdays:write` | Edit a birthday |
| `DELETE /birthdays/{id}` | `birthdays:write` | Delete a birthday |
| `GET /countdowns` | `family:read` | The countdowns on the countdown widget |
| `POST /countdowns` | `calendar:write` | Add a countdown |
| `DELETE /countdowns/{id}` | `calendar:write` | Delete a countdown |
| `GET /attention` | `family:read` | The hints on the attention panel |
| `GET /pocket-money` | `family:read` or `pocket_money:read` | Read the children's pocket money |
| `POST /pocket-money/bookings` | `pocket_money:write` | Ask the family to allow a pocket-money booking |
| `POST /pocket-money/ledger-sync` | `pocket_money:manage` | Mirror a pocket-money ledger kept in an outside app |
| `GET /pocket-money/transactions` | `family:read` or `pocket_money:read` | Read the children's pocket-money entries |
| `POST /pocket-money/transactions` | `pocket_money:manage` | Book a pocket-money entry directly |
| `DELETE /pocket-money/transactions/{id}` | `pocket_money:manage` | Remove a pocket-money entry |
| `GET /rewards` | `family:read` | Read the children's points, creatures and rewards |
| `POST /rewards/requests` | `pocket_money:write` | Ask for a reward for a child |
| `POST /rewards/requests/{id}/decision` | `pocket_money:write` | Ask a parent to approve or decline a reward request |
| `GET /people` | `family:read` | List the people in the family |
| `GET /calendar/events` | `family:read` | Calendar events in a range |
| `POST /calendar/events` | `calendar:write` | Create a family event with Google or CalDAV write-through |
| `PATCH /calendar/events/{id}` | `calendar:write` | Edit an event, written through to Google or CalDAV |
| `DELETE /calendar/events/{id}` | `calendar:write` | Delete an event, from Google or CalDAV first |
| `GET /calendars` | `family:read` | List local, Google, and CalDAV calendars available for event creation |
| `GET /events` | `events:read` | Domain events after a cursor |
| `GET /lists/{list}` | `family:read` | The items on a list |
| `POST /lists/{list}` | `shopping:write` or `tasks:write`, by list | Add an item |
| `PUT /lists/{list}` | `shopping:write` | Mirror a shopping list kept in an outside app |
| `POST /tasks/batch` | `tasks:write` | Create several tasks at once, all or none |
| `PATCH /lists/{list}/{item}` | `shopping:write` or `tasks:write`, by list | Tick, rename, re-date or otherwise edit an item |
| `DELETE /lists/{list}/{item}` | `shopping:write` or `tasks:write`, by list | Remove an item |
| `POST /services/{service}` | depends on the service: see the contract | Invoke a service |

If the family has a settings PIN, a task gets at most 100 points this way, or the family's own limit
(*Settings → Creatures & rewards → Points per task*). Above it, creating a task, raising its points or making
it repeat is answered with a 400 that names the limit. A token with `pocket_money:manage` and a trusted
assistant are not limited.

Version 1 grows but does not break: new fields and calls are added, so let
your program ignore fields it doesn't know.
