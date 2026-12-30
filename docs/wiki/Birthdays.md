# Birthdays

The `/birthdays` page — family + extended-family birthday tracking with countdown + a year-ring visualization.

![Birthdays — the next ones as a list, the year ring below](images/birthdays-year-ring.png)

## Adding birthdays

Tap **New birthday** at the top of the page (on a phone, the **+** button). Add and edit are the same form: a sheet from the bottom on a phone, a panel at the side on a landscape screen.

**Family members count on their own.** A family member with a date of birth in **Settings → Family members** is on the list without an entry of their own, marked *Family member*. It is read from Settings every time, not copied: change the date there and the list follows. Their birthday opens like any other, but its date is changed in Settings (**Change in Settings** leads to the person), and the member can't be deleted here. They have gift ideas like everyone else: the first idea you add creates a small entry of your own for them (day and month only, no reminder) that the ideas hang on.

If you had also added them by hand (same name and day, or linked to them), they show once, as the family member, and your own entry stays in reach in their sheet: its reminder and photo show, **Reminder & photo** changes them, and **Remove own entry** deletes just that entry (with Undo), the member stays.

The form asks for:

- **Name**
- **Date** — day and month; the **year is optional**, and when given it has four digits and isn't in the future (the form says so at the field). With a year, the page shows the age the person is turning; without one, no age is shown anywhere (the page, the dashboard, the screensaver, the Integration API, AI assistants, Home Assistant), so a missing year never turns into a wrong age. The form has a **Year unknown** choice for that. A birthday added without a year in an earlier version still carries the year it was entered and, from the next New Year on, would show an age: open it and pick *Year unknown* to fix it.
- **Person** (optional) — if this birthday is for an existing family member, link to their row to inherit color
- **Photo** (optional) — shown in the list, the birthday's sheet and on the year ring, instead of a letter
- **Reminder** — how many days before, or **No reminder** (see [Reminders](#reminders))

There is no notes field. **Gift ideas** live in the birthday's sheet (below), not in the form.

## Importing from your contacts

Got the birthdays in an address book already? Tap **Import** at the top of the page and pick a file:

- **Google Contacts:** open contacts.google.com, select the contacts (or a label such as *Family*), then **Export → Google CSV**.
- **iPhone / Apple Contacts / Android / Outlook:** export the contacts as a **vCard** file (`.vcf`). On a Mac, Contacts → File → Export → Export vCard.

Before anything is saved you see every contact in the file:

- **new**: has a birthday and will be added (ticked; untick the ones you don't want),
- **already there**: a birthday with the same name and day is already on the list, so it isn't added twice (a year on one side and none on the other still counts as the same birthday),
- **no birthday**: skipped (hidden behind *Show … without a birthday*).

Imported birthdays go on the family's list, with the usual one-week reminder, not linked to a family member; edit one afterwards to change that. Contacts whose birthday has no year (Google and Apple allow that) come in without one and show no age.

**Photos.** A vCard from an iPhone, Android or Apple Contacts usually has the photo inside the file, and it comes along. A Google Contacts export only links to its photos: Tiedenwerk downloads each linked photo once and keeps it on your server, so no screen ever loads it from Google. If a link can't be downloaded (whether Google's links work without signing in isn't something we could check), that birthday is simply imported without a photo; the import never fails because of a photo. Google's generated letter pictures (a letter on a coloured square, for contacts without a photo) are recognised and left out. Kept photos are scaled down and stored with the other uploaded pictures (`birthday-images`), so they're part of the uploaded-files backup.

## Keeping them in step with Google Contacts

Rather than exporting a file now and then, a family that uses Google Contacts can have the birthdays of one **label** kept in its list. It's in **Settings → Google**, under *Birthdays from Google Contacts*, once Google is connected (see [Google Calendar](Google-Calendar)).

- **Its own switch, on the same Google connection.** Nothing about contacts is read until the family turns it on, and the permission to read contacts is asked for only then. A connection made before this existed doesn't have that permission: the card says so and offers **Connect again for contacts**, which asks Google for just that, read only. The calendars stay as they are.
- **Pick a label** (for example *Family*). Besides your own labels the list offers Google's *My contacts* and *Starred*. *My contacts* is every contact you have, so pick it only if you really want all their birthdays on the wall. Every contact in the label that has a birthday is added, with its photo if it has a real one (Google's generated letter pictures are left out). Photos are downloaded once and kept on your server, like the imported ones.
- **One way, and your changes win.** Tiedenwerk only reads from Google, never writes to it. A later change in Google (a new name, a corrected date, a new photo) is followed. A birthday you **edit** here is from then on yours and the sync leaves it alone; one you **delete** here stays deleted, also after the recycle bin is emptied. A contact that leaves the label, or loses its birthday in Google, leaves the birthday here as it is: the sync never deletes anything.
- **Already on the list?** A birthday with the same name and day (typed in, or imported from a file before) is taken over by the sync rather than added a second time.
- It runs every hour, and right away when you turn it on or tap **Sync now**.

Birthdays without a linked person stay separate from the family-member list. Useful for:

- Grandparents who aren't on the dashboard but you want to remember
- Friends and extended family
- Children's classmates whose parties you need to plan around

## The list

One list, every birthday once, in the order they come round: starting today and wrapping into next year, so last week's birthday is at the end. Three headings: **Today & tomorrow**, **In the next 30 days** and **Later** (by month). Each row shows:

- Photo or initial, in the linked person's colour
- Name, with the whole line to itself (long names wrap)
- The day it is celebrated on (29 February shows as 1 March in years without one), the age the person turns ("turns 44", on the day itself "turns 10 today"), *Family member* where it comes from Settings, and how many gift ideas there are ("3 ideas")
- **Today 🎉**, **Tomorrow** or "in 15 days"

Tap a row to open the birthday's **sheet**: the next birthday's date, the birth date (or *Year unknown*), the reminder, its **gift ideas** (tick one off when bought; they save at once), and **Edit** / **Delete**. Delete asks first and offers Undo.

## Year ring

A ring of the twelve months, today as a tick, one dot per birthday at its date (dots close together become one with "+N"). The centre names the next birthday: who, the age they turn, and when. Tap a month to jump to it in the list. Beside the list on a landscape screen; under the next 30 days on a phone and on the wall.

<img src="images/birthdays-year-ring.png" alt="Birthdays page: the next birthday, the coming 30 days and the year ring" width="420"/>

## On the wall

On the portrait wall panel (1080×1920) the page is in large type: today & tomorrow first, then the next 30 days, then the ring. No Import button and no gift ideas there: those are for a phone or a computer.

## Dashboard integration

The dashboard's **birthday widget** surfaces:

- The **next** birthdays, family members' included, with "Today 🎉", "Tomorrow" or the days to go
- "Lena turns 10 today" on the day itself

The today-strip ribbon also shows birthday names if today's the day.

## Reminders

Push notifications for birthdays you have **added** (or imported or synced): enable the per-device toggle in **Settings → Notifications**, then set how much lead time you want per birthday — each birthday entry has its own **notify N days before** field, so a birthday that needs gift-shopping time can get a week's notice while others get a same-day nudge. With **Also on the day** ticked (it is, for a new birthday), one birthday gets both: the reminder ahead, and a second one on the morning itself. Runs on the same cron infra as the [todo daily digest](Notifications#server-side-cron) and respects quiet hours. See [Notifications → Birthday reminders](Notifications#birthday-reminders).

A family member's date of birth from Settings is shown everywhere on screen but sends **no reminder** of its own. To get one, open their birthday: with an entry of your own (one you added, or the one their first gift idea made) **Reminder & photo** sets it; the entry made for a gift idea starts with none. The Integration API and AI assistants see the added birthdays only, too: a date of birth from Settings is not handed to them.

You can also add a Google Calendar entry the day before any birthday and it'll show up via the regular [Calendar](Calendar) events flow if you want it integrated with the calendar widget too.

## Persistence

- Stored in `public.birthdays`. A birthday without a year is stored in the year 2400 with `year_known = false` (migration `102_birthday_year_known.sql`), so even code that only compares the year with today's reads it as "no year"
- A birthday kept in step with Google Contacts carries the contact's `contact_source` (People API resourceName) and `contact_sync` (what the sync last wrote; empty once you edited it here), migration `103_birthday_contact_source.sql`. A synced birthday deleted here stays in the recycle bin as a row the sync sees; once it is purged, a trigger records the contact in the server-only `birthday_contact_tombstones` table, so it doesn't come back. To let a contact come back after all, delete its row there
- One row per birthday (not aggregated by person)
- Real-time published — adding on a phone updates the ring on the kitchen wall in ~1 s
- Deleting a birthday shows an "Undo" toast that restores it exactly as it was

## Patterns that work well

- **Visual cue for kid parties:** the year ring makes it easy to see "oh there's two birthdays in May, plan accordingly"
- **Gift idea capture:** a birthday's gift ideas are a year-round dumping ground — "she liked the puzzle book at Anna's house, would be a good 8th-birthday gift"
- **Extended-family awareness:** add aunts/uncles/cousins so the kids learn to remember them too

## What's not supported

- **Anniversaries** (wedding, etc.) — workaround: add as a birthday with a date, name them "Wedding anniversary"
- **Birthday cards / message generation** — out of scope

## Related

- [People-and-Devices](People-and-Devices) — link birthdays to family members for color matching
- [Calendar](Calendar) — birthdays also appear as all-day entries on the calendar, behind its *Birthdays* chip
- [Dashboard](Dashboard) — birthday widget
