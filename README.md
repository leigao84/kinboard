<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="webapp/public/brand/horizontal-dark.svg">
  <img src="webapp/public/brand/horizontal-primary.svg" alt="Tiedenwerk" width="226"/>
</picture>

### A self-hosted family dashboard for wall tablets and phones

See who needs a ride, plan dinner and tick off groceries together.
Run Tiedenwerk on your own server with Docker, with or without Home Assistant.
No subscription or cloud account is needed for the dashboard.

Optional [AI assistants via MCP](#ai-assistants) can answer “What's on our
calendar tomorrow?” or add milk to the same shopping list you use on the wall.

**[Try the live demo](https://demo.tiedenwerk.com)** · **[Install with Docker](#install)** ·
[Home Assistant guide](https://github.com/svenger87/tiedenwerk/wiki/Home-Assistant) ·
[Auf Deutsch](https://tiedenwerk.com/de)

<a href="https://demo.tiedenwerk.com"><img src="assets/previews/family-board.png" alt="The Tiedenwerk demo household on a kitchen display beside its shared shopping list on a phone" width="900"/></a>

<sub>The demo is shared and resets regularly. Use sample information only.</sub>

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue?style=flat-square)](LICENSE)
[![CI](https://img.shields.io/github/actions/workflow/status/svenger87/tiedenwerk/ci.yml?branch=main&style=flat-square&label=CI&cacheSeconds=300)](https://github.com/svenger87/tiedenwerk/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/svenger87/tiedenwerk?style=flat-square&include_prereleases&cacheSeconds=300)](https://github.com/svenger87/tiedenwerk/releases)

[Website](https://tiedenwerk.com) · [Screenshots](#screenshots) ·
[Documentation](https://github.com/svenger87/tiedenwerk/wiki) ·
[Community](https://github.com/svenger87/tiedenwerk/discussions)

<sub>Looking for Kinboard? <a href="https://tiedenwerk.com/story">Read about the rename</a>.</sub>

</div>

---

## Install

Start with one [compose.yml](https://github.com/svenger87/tiedenwerk/releases/latest/download/compose.yml).
Paste it into Unraid’s Compose Manager, Dockge, OpenMediaVault or Portainer,
or run these commands on a server with Docker Compose v2. Tiedenwerk generates
the secrets on first start.

```bash
mkdir tiedenwerk && cd tiedenwerk
curl -fsSLO https://github.com/svenger87/tiedenwerk/releases/latest/download/compose.yml
docker compose up -d
```

The steps for each Compose UI, where the data lives and how to back it up:
[Compose UIs](https://github.com/svenger87/tiedenwerk/wiki/Compose-UIs).

### Ways to run it

| | For | Guide |
| --- | --- | --- |
| **One compose file** | Most servers: the commands above | [Compose UIs](https://github.com/svenger87/tiedenwerk/wiki/Compose-UIs) |
| **All-in-one image** | Systems that install one container per app, such as Unraid's Docker page: the app and its database in one container with one data folder | [All-in-one image](https://github.com/svenger87/tiedenwerk/wiki/All-in-one) |
| **Git checkout** | Changing the code, or an install from before 1.50 | [Self-hosting](https://github.com/svenger87/tiedenwerk/wiki/Self-hosting) |

Those are the server; you need one of them. Phones and tablets then open it in
the browser. For the wall screen or a PC there is also a
**[desktop app](https://github.com/svenger87/tiedenwerk/wiki/Desktop-App)** for
Windows and Linux (macOS as a beta), which shows your server's dashboard in a
window or [fills the screen](https://github.com/svenger87/tiedenwerk/wiki/Wall-Screen).

### The installer

**The installer** does the same in one line. It needs Linux and Docker with
Compose v2, and there is no address to configure: every device uses whichever
address reaches the server.

```bash
curl -fsSL https://raw.githubusercontent.com/svenger87/tiedenwerk/main/install.sh | bash
```

`--git` sets up a git checkout instead, the way every install was made before
1.50: it needs Git and OpenSSL as well, downloads the current configuration,
generates unique local secrets, walks you through optional integrations, and
starts the stable multi-architecture image
(`curl -fsSL https://raw.githubusercontent.com/svenger87/tiedenwerk/main/install.sh | bash -s -- --git`).

The default location is `./tiedenwerk`. Pass `TIEDENWERK_DIR` to choose another
path; without a terminal the install runs headless. `TIEDENWERK_URL` optionally
names the address you will open, for links Tiedenwerk hands to other apps:

```bash
curl -fsSL https://raw.githubusercontent.com/svenger87/tiedenwerk/main/install.sh | TIEDENWERK_DIR="$HOME/tiedenwerk" TIEDENWERK_URL=http://192.168.1.50:3001 bash
```

Settings that were called `KINBOARD_*` before the rename are `TIEDENWERK_*`
now; the old names keep working until 2.0.

Open the address printed by the installer and create your family. To connect
another screen, open **Settings → Family code** on the first device. On the
second device, open the same server, choose **Join with a code** and enter
the six characters. Keep this code private.

Add calendars under **Calendars & holidays** in Settings. Home Assistant,
Bring! and other optional services live under **Smart home & connections**.

The installer will never modify an existing installation. Existing
installations keep their `.env`, secrets, data, compose overlays, and current
upgrade path, and an installation from before the rename keeps its `kinboard`
folder and its `kinboard-*` container names; that's fine, and nothing needs
renaming. If it finds one (`kinboard-*` containers or volumes, or with
`--git` a `./kinboard` folder), the installer stops rather than set up a
second copy next to it. A new installation's containers are `tiedenwerk-*`.

### Update an existing installation

**A one-file install**: Pull, then Up in its Compose UI, or in its folder:

```bash
docker compose pull && docker compose up -d
```

With `COMPOSE_PROFILES=autoupdate` set, the updater in `compose.yml` does this
on its own (see [Compose UIs](https://github.com/svenger87/tiedenwerk/wiki/Compose-UIs)).

**A git install**, from its checkout:

```bash
git pull --ff-only
./setup.sh --non-interactive
cd webapp/docker
./start.sh up
```

That is the image-based path the installer sets up with `--git`. If your existing
installation intentionally builds a modified webapp from source, add the build
overlay: `COMPOSE_FILES="-f docker-compose.yml -f docker-compose.build.yml" ./start.sh up`
(since 1.15 `docker-compose.yml` on its own runs the published image); the
installer does not change that checkout or its configuration.

**Upgrading to 1.15** retires five containers (Kong, GoTrue, Realtime, Storage,
imgproxy); the webapp now serves everything itself. The auto-update and
`./start.sh up` handle it; custom compose overlays and reverse-proxy rules may
need a look first. See [UPGRADING.md](UPGRADING.md#115--one-container-serves-everything).

**Trying a release candidate** — set `TIEDENWERK_TAG=next` in `webapp/docker/.env` and bring the stack up again. That follows the pre-release channel; remove the line (or set `latest`) to go back to stable. Release candidates are announced on the [Releases](https://github.com/svenger87/tiedenwerk/releases) page and are where feedback is most useful. See [Self-hosting → Pre-release channel](https://github.com/svenger87/tiedenwerk/wiki/Self-hosting#pre-release-channel).

**Hands-off auto-update** — an optional Diun + webhook overlay watches GHCR for new webapp images and runs the full upgrade path (pull, migrate, restart) automatically when one lands. Replaces the deprecated Watchtower overlay. See [Self-hosting → Auto-updates](https://github.com/svenger87/tiedenwerk/wiki/Self-hosting#auto-updates) for setup.

For production self-hosting (Traefik + custom domain + backups + updates), see [Self-hosting](https://github.com/svenger87/tiedenwerk/wiki/Self-hosting).

---

## What you get

- A shared dashboard for calendars, weather, meals, tasks, notes, birthdays,
  school schedules, shopping, and photos.
- Real-time updates across the wall display and every family device, with an
  offline-capable shopping list for poor mobile coverage.
- [Music in every room](https://github.com/svenger87/tiedenwerk/wiki/Media-Players)
  with your own Music Assistant: search, albums, playlists and radio, a queue,
  and speakers that play together.
- Optional Home Assistant, Google Calendar, CalDAV, Immich, DLNA, iCloud,
  OpenWeatherMap, Bring!, and camera integrations.
- Local data in a bundled Postgres stack, with backups and no hosted account or
  telemetry.
- Touch-first layouts and installable PWAs. The app is available in English, German, French, and Simplified Chinese.

[Explore every feature in the wiki](https://github.com/svenger87/tiedenwerk/wiki).

---

## Screenshots

These screens show the included demo family with simulated weather and Home Assistant devices. Select an image for a closer look.

### On your phone

Add Tiedenwerk to your home screen. Check the next appointment, tick off groceries or see what needs packing for school.

<table>
  <tr>
    <td align="center"><a href="assets/previews/home.png"><img src="assets/previews/home.png" alt="The next appointment, people and a pinned note" width="200"/></a><br/><sub>Today</sub></td>
    <td align="center"><a href="assets/previews/shop.png"><img src="assets/previews/shop.png" alt="Check off groceries by aisle or scan a barcode" width="200"/></a><br/><sub>Shopping list</sub></td>
    <td align="center"><a href="assets/previews/meals.png"><img src="assets/previews/meals.png" alt="Dinners for the week with a link to the shopping list" width="200"/></a><br/><sub>Meal plan</sub></td>
    <td align="center"><a href="assets/previews/schedule.png"><img src="assets/previews/schedule.png" alt="Tomorrow’s timetable and packing list" width="200"/></a><br/><sub>School day</sub></td>
  </tr>
</table>

### On the wall

Use a [portrait board](assets/previews/portrait.png) in the kitchen or a wider screen to see the whole week.

<table>
  <tr>
    <td align="center"><a href="assets/previews/wall-calendar.png"><img src="assets/previews/wall-calendar.png" alt="A shared month with one day open" width="280"/></a><br/><sub>Family calendar</sub></td>
    <td align="center"><a href="assets/previews/wall-tasks.png"><img src="assets/previews/wall-tasks.png" alt="Chores grouped by family member" width="280"/></a><br/><sub>Shared tasks</sub></td>
    <td align="center"><a href="assets/previews/wall-home.png"><img src="assets/previews/wall-home.png" alt="Lights and temperatures by room" width="280"/></a><br/><sub>Home Assistant</sub></td>
  </tr>
  <tr>
    <td align="center"><a href="assets/previews/wall-meals.png"><img src="assets/previews/wall-meals.png" alt="Meals arranged across the week" width="280"/></a><br/><sub>Weekly menu</sub></td>
    <td align="center"><a href="assets/previews/wall-energy.png"><img src="assets/previews/wall-energy.png" alt="Solar production and battery charge over the day" width="280"/></a><br/><sub>Energy</sub></td>
    <td align="center"><a href="assets/previews/wall-schedule.png"><img src="assets/previews/wall-schedule.png" alt="Lessons and schoolbag checklist side by side" width="280"/></a><br/><sub>School timetable</sub></td>
  </tr>
</table>

See the [feature guides](docs/wiki/) for more examples and the [screenshot tools](docs/wiki/screenshots/) for the local setup.

---

## Integrations

| Service | Purpose | Required? |
| --- | --- | --- |
| PostgreSQL + PostgREST | Database and its API (live sync is served by the webapp) | Yes (bundled) |
| OpenWeatherMap | Weather forecasts + radar | Optional, free tier OK |
| Google Calendar | Two-way calendar sync | Optional |
| CalDAV (Nextcloud, Radicale, Fastmail, iCloud, …) | Two-way calendar sync without Google | Optional |
| Immich | Photos: screensaver, album viewer and dashboard widget | Optional |
| DLNA media server (MiniDLNA, Jellyfin, Plex, Synology, QNAP) | The same photos off a NAS you already run — no account, no API key | Optional |
| iCloud Shared Album | The same, from a public album link on an iPhone — no Apple ID | Optional |
| Unsplash | Curated stock photos for the screensaver when you have no library of your own | Optional, free tier OK |
| Home Assistant | Smart-home entities and energy — **and, since 1.9.0, [the other way round](https://github.com/svenger87/tiedenwerk-homeassistant): Tiedenwerk's calendar, lists and family state as Home Assistant entities** | Optional |
| [Music Assistant](https://www.music-assistant.io/) | Choose music and play it on your speakers; a free program you run yourself | Optional |
| Bring! | Shopping list sync (built-in list works without it) | Optional |
| go2rtc | WebRTC camera streams | Optional |

### Tiedenwerk *in* Home Assistant

Most dashboards read Home Assistant. Tiedenwerk also **feeds it** — the family's
day becomes entities you can automate on, in an installation that already runs
your house.

First [install the Tiedenwerk server](#install). The Home Assistant integration
connects to that server; it does not install or run the dashboard.

Install from HACS as a custom repository
([svenger87/tiedenwerk-homeassistant](https://github.com/svenger87/tiedenwerk-homeassistant)),
paste a token from **Settings → Smart home & connections → Integration tokens**, and you get:

| | |
|---|---|
| **20 entities** | next appointment (with the person's name and start time), what's on today, whose birthday is next, which children have school tomorrow, what's for dinner, open and overdue tasks, pocket money per child, saving-goal progress, and **the next bin collection** |
| **Two real to-do lists** | shopping and tasks as `todo` entities — tick one in Home Assistant and it ticks in Tiedenwerk, add one in Tiedenwerk and it appears there. The To-do card, voice assistants and `todo.*` services all work with no glue |
| **A calendar** | `calendar.tiedenwerk_family_calendar`, including events that merely overlap the day you're looking at |
| **Services** | add a shopping item, create a task, write a note, credit pocket money, dismiss a hint, force a refresh |
| **Events** | a task ticked, a shopping item added, an appointment created, a device joined, a saving goal reached, the day's context changing |

A setup from before the rename is taken over in one step, with its entities and their history; Home Assistant's Repairs page then lists every automation that still uses a `kinboard` name.

The events come from **database triggers**, not the API layer — so a task ticked
on the kitchen tablet fires one exactly as an automation does. Delivery is
resumable: a restart of either system loses nothing.

```yaml
# The night before: tell everyone what tomorrow's lessons need.
- alias: "Pack the school bag"
  triggers:
    - trigger: time
      at: "19:30:00"
  conditions:
    - condition: template
      value_template: "{{ states('sensor.tiedenwerk_school_tomorrow') not in ['unknown','unavailable',''] }}"
  actions:
    - action: notify.notify
      data:
        message: >-
          {{ states('sensor.tiedenwerk_school_tomorrow') }} has school tomorrow —
          first lesson {{ state_attr('sensor.tiedenwerk_school_tomorrow','first_lesson') }}.
```

Eleven more, ready to paste, in
[`examples/`](https://github.com/svenger87/tiedenwerk-homeassistant/tree/main/examples) —
each one loaded into a real Home Assistant by CI on every run, with every
entity, service and event checked against the integration, so an example cannot
quietly rot.

Permissions are per-token and nothing is implied: a token that may add shopping
items cannot create tasks, and a read-only token cannot write at all.

### AI assistants

The built-in [Model Context Protocol (MCP)](https://modelcontextprotocol.io)
endpoint lets compatible assistants such as Claude or ChatGPT use the same
calendar and lists your family already uses, within the permissions you grant.
For example:

- “What's on the family calendar tomorrow?” Start with read-only access.
- “Add a litre of milk to the shopping list.” Grant shopping-list write access
  if you want the change to appear on the wall and on phones.

Home Assistant is not required for these uses. If you connect Home Assistant,
the assistant can access only devices you list in Tiedenwerk's catalogue and
only the actions available for each device type. By default, sensitive device
actions and pocket-money bookings wait for PIN confirmation on a Tiedenwerk screen or
phone.

Switch on **Allow AI assistants** under **Settings → Smart home & connections →
Integration tokens**. Copy your server's `/api/mcp` address, add it as a custom
connector and approve only the permissions you need. Cloud clients need to
reach your server over HTTPS. See the [setup guide](https://github.com/svenger87/tiedenwerk/wiki/AI-Assistants)
and the [full capability list](https://github.com/svenger87/tiedenwerk/wiki/AI-Assistants-Capabilities)
for tasks, notes, recipes, meals, timers, birthdays, school timetables, energy
and more.

Niche integrations (Tesla Fleet, Zendure SolarFlow batteries, etc.) ship as opt-in plugins. See the [Plugin development guide](https://github.com/svenger87/tiedenwerk/wiki/Plugin-Development) to write your own.

---

## Tech stack

- **[Next.js](https://nextjs.org/) 16** (App Router) + **[React](https://react.dev/) 19**
- **[shadcn/ui](https://ui.shadcn.com/)** + **[Tailwind CSS](https://tailwindcss.com/)** for UI
- **[TanStack Query](https://tanstack.com/query)** (server state) + **[Zustand](https://zustand-demo.pmnd.rs/)** (client state)
- **PostgreSQL** (the [Supabase](https://supabase.com/) Postgres image) + **[PostgREST](https://postgrest.org/)**, queried with `@supabase/postgrest-js` — self-hosted; uploads and live updates (Server-Sent Events over Postgres `LISTEN`/`NOTIFY`) are served by the Next.js app itself
- **A handful of containers**: the database, PostgREST, the webapp and go2rtc for cameras, plus one-shot helpers that prepare the first start. The webapp runs the scheduled jobs itself; a git install has a `cron` container (Ofelia) for them. The all-in-one image holds the app, its database and PostgREST in one container. Either way the family opens one address on one port
- **[next-intl](https://next-intl.dev/)** for app translations
- **[Framer Motion](https://www.framer.com/motion/)** for transitions
- **Service worker + IndexedDB** for offline shopping
- **[Playwright](https://playwright.dev/)** for the screenshot capture suite

---

## Reference hardware build

Tiedenwerk is hardware-agnostic — any HDMI display + any small PC works. For people who want a known-good combination, [Reference build](https://github.com/svenger87/tiedenwerk/wiki/Reference-Build) documents one ~€700 setup with a 27" capacitive touchscreen + a Mele Quieter 4C mini-PC + a custom oak frame, with a complete BOM, wiring, and what didn't work.

For the software on the wall PC, install the [desktop app](https://github.com/svenger87/tiedenwerk/wiki/Desktop-App) (Windows or Linux) and follow [Wall screen](https://github.com/svenger87/tiedenwerk/wiki/Wall-Screen): it fills the screen, starts with the computer and switches the display off when nobody is there. The older guides for a browser kiosk without the app, [Windows 11](https://github.com/svenger87/tiedenwerk/wiki/Kiosk-Windows-11-Mele-4C) and [Linux](https://github.com/svenger87/tiedenwerk/wiki/Kiosk-Linux-Guidance), still work. A Raspberry Pi works as a wall screen in Chromium's kiosk mode ([Wall screen → Raspberry Pi](https://github.com/svenger87/tiedenwerk/wiki/Wall-Screen#raspberry-pi-in-the-browser)).

---

## Documentation

The wiki is the source of truth for everything beyond this README:

- **Getting started** — [Quick-start](https://github.com/svenger87/tiedenwerk/wiki/Quick-start), [Compose UIs](https://github.com/svenger87/tiedenwerk/wiki/Compose-UIs), [All-in-one image](https://github.com/svenger87/tiedenwerk/wiki/All-in-one), [Self-hosting](https://github.com/svenger87/tiedenwerk/wiki/Self-hosting)
- **Wall screen and desktop** — [Desktop app](https://github.com/svenger87/tiedenwerk/wiki/Desktop-App), [Wall screen](https://github.com/svenger87/tiedenwerk/wiki/Wall-Screen)
- **Architecture** — [Architecture overview](https://github.com/svenger87/tiedenwerk/wiki/Architecture), [Security model](https://github.com/svenger87/tiedenwerk/wiki/Security-and-Threat-Model)
- **Built-in features** — [Dashboard](https://github.com/svenger87/tiedenwerk/wiki/Dashboard) · [Calendar](https://github.com/svenger87/tiedenwerk/wiki/Calendar) · [Shopping](https://github.com/svenger87/tiedenwerk/wiki/Shopping) · [Recipes & meals](https://github.com/svenger87/tiedenwerk/wiki/Recipes) · [Tasks](https://github.com/svenger87/tiedenwerk/wiki/Tasks) · [Notes](https://github.com/svenger87/tiedenwerk/wiki/Notes) · [Messages](https://github.com/svenger87/tiedenwerk/wiki/Messages) · [Timers](https://github.com/svenger87/tiedenwerk/wiki/Timers) · [Media players](https://github.com/svenger87/tiedenwerk/wiki/Media-Players) · [Birthdays](https://github.com/svenger87/tiedenwerk/wiki/Birthdays) · [Schedule](https://github.com/svenger87/tiedenwerk/wiki/Schedule) · [Smart home](https://github.com/svenger87/tiedenwerk/wiki/Smart-Home) · [Screensaver](https://github.com/svenger87/tiedenwerk/wiki/Screensaver) · [People & devices](https://github.com/svenger87/tiedenwerk/wiki/People-and-Devices) · [Notifications](https://github.com/svenger87/tiedenwerk/wiki/Notifications) · [Themes & locales](https://github.com/svenger87/tiedenwerk/wiki/Themes)
- **Integrations** — [Google Calendar](https://github.com/svenger87/tiedenwerk/wiki/Google-Calendar) · [CalDAV](https://github.com/svenger87/tiedenwerk/wiki/CalDAV) · [Home Assistant](https://github.com/svenger87/tiedenwerk/wiki/Home-Assistant) · [Immich](https://github.com/svenger87/tiedenwerk/wiki/Immich) · [Bring!](https://github.com/svenger87/tiedenwerk/wiki/Bring) · [OpenWeatherMap](https://github.com/svenger87/tiedenwerk/wiki/OpenWeatherMap) · [Cameras](https://github.com/svenger87/tiedenwerk/wiki/Cameras) · [Your own programs (Integration API)](https://github.com/svenger87/tiedenwerk/wiki/Integration-API)
- **Hardware** — [Reference build (BOM + frame)](https://github.com/svenger87/tiedenwerk/wiki/Reference-Build) · [Browser kiosk on Windows](https://github.com/svenger87/tiedenwerk/wiki/Kiosk-Windows-11-Mele-4C) · [Browser kiosk on Linux](https://github.com/svenger87/tiedenwerk/wiki/Kiosk-Linux-Guidance) · [LD2410 presence sensor](https://github.com/svenger87/tiedenwerk/wiki/Presence-Sensor)
- **Extending Tiedenwerk** — [Vehicles](https://github.com/svenger87/tiedenwerk/wiki/Vehicles) · [Stonks](https://github.com/svenger87/tiedenwerk/wiki/Stonks) · [Pocket Money](https://github.com/svenger87/tiedenwerk/wiki/Pocket-Money) · [Plugin development](https://github.com/svenger87/tiedenwerk/wiki/Plugin-Development) · [Plugin directory](https://github.com/svenger87/tiedenwerk/wiki/Plugin-Directory)
- **[Troubleshooting](https://github.com/svenger87/tiedenwerk/wiki/Troubleshooting)** — known issues + fixes

---

## Project status

Tiedenwerk is actively developed by one maintainer. See the
[release history](https://github.com/svenger87/tiedenwerk/releases) for shipped
versions and [`CHANGELOG.md`](CHANGELOG.md) for the next release. The
[live demo](https://demo.tiedenwerk.com) follows the release channel and resets
its sample data hourly.

**Where the real Tiedenwerk lives.** The source is
[github.com/svenger87/tiedenwerk](https://github.com/svenger87/tiedenwerk), the
Docker image is `ghcr.io/svenger87/tiedenwerk` (published as
`ghcr.io/svenger87/kinboard` too, until 2.0), the website is
[tiedenwerk.com](https://tiedenwerk.com), and the Home Assistant integration is
[svenger87/tiedenwerk-homeassistant](https://github.com/svenger87/tiedenwerk-homeassistant).
Other websites, apps and container images called Tiedenwerk, on other domains or
registries, are unrelated projects.

Tiedenwerk is designed for a trusted home network. Use a reverse proxy with
authentication before exposing it to the internet. Read the
[security model](https://github.com/svenger87/tiedenwerk/wiki/Security-and-Threat-Model)
and [`SECURITY.md`](SECURITY.md) before a public deployment.

---

## Contributing

Bug reports, feature requests, translations, and code PRs all welcome. The full guide lives in [`CONTRIBUTING.md`](CONTRIBUTING.md) — it covers dev setup, code conventions, the changelog discipline, and the Conventional Commits format. For where to take questions vs. issues vs. discussions, see [`SUPPORT.md`](SUPPORT.md).

Quick orientation:

- **Bugs** — [open an issue](https://github.com/svenger87/tiedenwerk/issues/new?template=bug_report.yml) with logs + the route that broke
- **Features** — open a [GitHub Discussion](https://github.com/svenger87/tiedenwerk/discussions) before a substantial PR
- **Translations** — [message files](webapp/messages) hold the translations. PRs improving existing translations or adding a new locale are welcome.
- **Plugins** — the plugin system isn't carved in stone yet; open a discussion to help shape it
- **Security** — see [`SECURITY.md`](SECURITY.md) — please don't file public issues for credential / data-access vulnerabilities

CI runs on every PR: ESLint, the type check, the translation check, a syntax check of the shell scripts, the migration checks, the Playwright specs and a production build. [`ci.yml`](.github/workflows/ci.yml) has the whole list, and [`CONTRIBUTING.md`](CONTRIBUTING.md) says which of them to run yourself.

---

## Support development

Tiedenwerk is built and maintained on personal time. If it's useful to your family and you'd like to keep it healthy:

- **GitHub Sponsors** (recurring) → [github.com/sponsors/svenger87](https://github.com/sponsors/svenger87)
- **Buy Me a Coffee** (one-time tip) → [buymeacoffee.com/sven.7687](https://buymeacoffee.com/sven.7687)
- **Star the repo** — helps others find it
- **Contribute** — bug reports, plugins, translations all welcome
- **Re-run screenshots** — the capture suite is in [`docs/wiki/screenshots/`](docs/wiki/screenshots/) and runs end-to-end against an anonymized demo

[![GitHub Sponsors](https://img.shields.io/badge/Sponsor-svenger87-ea4aaa?logo=githubsponsors&logoColor=white&style=flat-square)](https://github.com/sponsors/svenger87)
[![Buy Me a Coffee](https://img.shields.io/badge/Buy_Me_a_Coffee-sven.7687-FFDD00?logo=buymeacoffee&logoColor=000&style=flat-square)](https://buymeacoffee.com/sven.7687)

---

## Acknowledgements

Tiedenwerk stands on the shoulders of an incredible amount of open-source work:

- **[Supabase](https://supabase.com/)** — the Postgres image and the `postgrest-js` query builder Tiedenwerk is built on (and, until 1.15, much more of its self-hosted stack)
- **[PostgREST](https://postgrest.org/)** — the database API the browser talks to
- **[Next.js](https://nextjs.org/)** + **[Vercel](https://vercel.com/)** — the application framework
- **[shadcn/ui](https://ui.shadcn.com/)** — the component primitives. UI quality starts here.
- **[Lucide](https://lucide.dev/)** — every icon in the app
- **[Framer Motion](https://www.framer.com/motion/)** — the smooth, deliberate transitions
- **[next-intl](https://next-intl.dev/)** — i18n done right for App Router
- **[Home Assistant](https://www.home-assistant.io/)** — the smart-home backbone Tiedenwerk talks to
- **[Immich](https://immich.app/)** — the photo backend that powers the screensaver
- **[Bring!](https://www.getbring.com/)** — the shopping list app some of us still want on a phone
- **[go2rtc](https://github.com/AlexxIT/go2rtc)** — the camera streaming bridge
- **[OpenWeatherMap](https://openweathermap.org/)** — weather data
- **[Chefkoch.de](https://www.chefkoch.de/)** — recipe search source
- **[Faker](https://fakerjs.dev/)** — anonymized demo data for the screenshot toolchain
- **[Playwright](https://playwright.dev/)** — automated screenshot capture

For the specific kiosk hardware combination (display + mini-PC + frame), see [Reference build](https://github.com/svenger87/tiedenwerk/wiki/Reference-Build).

---

## License

Tiedenwerk is licensed under the
[GNU Affero General Public License, version 3](LICENSE) (AGPL-3.0-only).

**For your family, nothing changes: self-hosting is free.** Run it at home or
on a server you rent, change it however you like, and share it.

**If you pass it on, or run a changed version for others, share the source.**
Whoever hands out copies, modified or not, or sells devices with it installed
passes them on under the AGPL with the complete source code. Whoever runs a
modified version as a service that other people use over a network must offer
those users the complete source code of that version, under the AGPL. This is
a summary; the [licence text](LICENSE) is what counts.

**A commercial license is available on request**, for building Tiedenwerk into a
product or service without publishing your changes under the AGPL. Ask in
[GitHub Discussions](https://github.com/svenger87/tiedenwerk/discussions).

Tiedenwerk was formerly called Kinboard; it is the same software under a new
name. Earlier releases keep the licence they were published under: up to and
including v1.12.1-rc.3 the MIT License, and after that, until the change to
the AGPL, the PolyForm Noncommercial License 1.0.0. See [`NOTICE`](NOTICE).

The name **Tiedenwerk** and its logos are not covered by any of these
licenses. If you publish a modified version, give it
a name of its own. See
[`TRADEMARK.md`](TRADEMARK.md) for what is fine and what needs asking.
