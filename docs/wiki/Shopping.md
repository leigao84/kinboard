# Shopping list

The `/shopping` page — collaborative real-time shopping list with cross-device sync and **offline support** out of the box. No third-party account required.

For families that already use [Bring!](https://www.getbring.com/), the Bring integration is **optional** — connect it and Tiedenwerk will keep its list and your Bring list in two-way sync. But the built-in shopping list works fully on its own and is the recommended path for new users (one less account, one less moving part).

![Shopping list — items grouped by category, mixed checked + unchecked states](images/shopping-list-mixed.png)

<!-- TODO screenshot: offline-mode banner variant -->

In the shop itself there is a calmer view of the same list, [In the shop](#in-the-shop) (`/einkaufen`), which is also the installable shopping app.

## Built-in cross-device sync + offline

The built-in list runs entirely on your Tiedenwerk instance — no external service:

- **Real-time across devices** — adding "milk" on the kitchen kiosk shows up on every family phone within ~1 s, and vice versa
- **Offline-tolerant** — runs as a PWA with a service worker + IndexedDB queue. When the supermarket has no cell reception (basement Lidl, anyone?), you can still add items, tap items off the list, and check items as bought. The same goes for a phone that has mobile data but can't reach a server that is only on your home network: after five seconds without an answer the change is kept on the phone, and a line under the title says the server is out of reach and how many changes are waiting. It goes away once everything is sent. Changes queue locally and are sent by themselves as soon as the server answers again, also when the app was closed in between; you don't have to open the list for it. If the server refuses a change three times, the list names the item and offers *Try again* and *Discard*.
- **Conflict-free** — items have stable IDs; two phones checking off the same item simultaneously both succeed without "lost update" weirdness

## In the shop

On a phone, *In the shop* at the top of `/shopping` opens `/einkaufen`: only what is still missing, aisle by aisle, in large rows. On a wall screen or a desktop the button is called *Shopping app* and opens the same view.

- **Tick:** tap anywhere on a row. It stays where it is, struck through, and the list closes up once you have not touched it for two and a half seconds, so nothing moves under your thumb while you tick several things in a row.
- **Take back:** the counter at the bottom left ("4 done") lists what is ticked. Tap a row there to put it back.
- **Photos:** an item with a picture shows it beside the circle. Tap it to see it large, with the amount and a *Tick off* button. Up to 100 pictures that were loaded once are kept on the phone for shops without reception (this needs [HTTPS](HTTPS), like installing the app). They are deleted when the device leaves the family.
- **Add and scan:** at the bottom, in reach of the thumb.
- **Three dots:** *Edit list* (tap a row for its amount, name, category and note; the cross deletes it), *Sync now*, *Delete ticked items*, and whether the screen is being kept on. Browsers can keep it on only on an https address.
- **Done:** takes you back to where you came from, or to `/shopping` if you opened the page directly. If something is ticked it asks first whether to delete it. Without a connection the page stays open and tells you so; your changes are saved on the phone.

## Standalone shopping-list PWA

Tiedenwerk ships with a **dedicated PWA just for the shopping list**, separate from the main Tiedenwerk PWA. Installing it gives you:

- A **separate home-screen icon** (shopping logo, distinct from the main Tiedenwerk icon)
- A **scoped install** — opens directly to the shopping list every time, no navigation bar
- Its own splash screen and green theme color (`#22c55e`)
- A "Quick add item" home-screen shortcut (long-press the icon on Android) that opens the add field
- Full offline support out of the gate

This is the **recommended phone install** for any family member whose only need on their phone is the shopping list. Power user pattern: parents who do the shopping install just the shopping PWA, kids install the full Tiedenwerk PWA.

### How to install the shopping PWA

When you open `/shopping` on a phone, a green banner appears after ~2 seconds offering install. Tap it:

- **iOS**: it deep-links to `/einkaufen` (the route with the shopping-only manifest), then walk through Safari Share → Add to Home Screen. The icon that lands on your home screen is the shopping logo, scoped to the shopping page only.
- **Android**: same deep-link, then accept the browser's install prompt. Browser auto-detects the shopping manifest at the `/einkaufen` URL and installs the scoped PWA.

> Why is the dedicated manifest served from `/einkaufen`? Historic — that's the original German URL where this feature shipped. Only `/einkaufen` exposes the shopping-specific manifest. The install prompt automatically routes you there.

If you've **already installed the main Tiedenwerk PWA** and want the shopping one too: open `/einkaufen` directly in your browser (not via the existing PWA icon), then install — both icons coexist on the home screen.

### Main Tiedenwerk PWA vs shopping-only PWA

| | Main Tiedenwerk PWA | Shopping-only PWA |
|---|---|---|
| Install from | Anywhere in Tiedenwerk | `/einkaufen` (banner deep-links you there) |
| Manifest | `/manifest.json` | `/manifest-shopping.json` |
| Icon | Tiedenwerk logo | Shopping logo |
| Scope | Whole app | Just the shopping page |
| Theme color | Per monthly theme | Green (`#22c55e`) |
| Push notifications | All types | All types (same origin = same permission) |
| Offline shopping | Yes | Yes |
| Best for | Daily-driver phone, kitchen kiosk, kids | "I just want the shopping list on my phone" |

Both can be installed on the same device.

For the general PWA install how-to (iOS quirks, Android variations), see [Notifications → Installing as a PWA](Notifications#installing-as-a-pwa).

## Adding items

The text input at the top is a smart adder:

- **Just type a name** → category auto-detected from the keyword list (e.g. "Apfel" → Obst & Gemüse)
- **Quantity prefix** → `2 Milch` adds two milks, `500g Butter` parses the unit
- **Multiple items at once** → comma-separated: `Brot, Butter, Käse`
- **From history** → starts a dropdown of recent items as you type; tap to re-add
- **Already on the list** → the amount is added to the item that is there (`2 Milch` on top of one milk makes three), with an undo. It stays a separate row when the note differs, when somebody has just changed or ticked off the item, and while the server is out of reach

Items appear instantly for everyone in the family thanks to real-time sync — a mom adding "milk" from her phone while shopping shows up on the kitchen wall in <1 s.

### By barcode

The barcode button (next to the microphone on the shopping list, beside *Add* in the shop view) adds a product by its barcode: the empty package in your hand goes straight on the list.

- **Camera:** hold the barcode in front of it. Browsers allow the camera only on **https** addresses or **localhost**; on a plain-http LAN address (`http://192.168.1.20:3001`) the dialog says so and offers the photo instead.
- **Photo:** take a picture of the barcode. Works on every address, plain http included.
- **Type it:** the digits under the barcode. A wrong digit is caught by the check digit before anything is looked up.

Each add leaves the scanner open for the next package. A scanned package counts as one, and the same product scanned again (same name, brand and size) makes the row on the list two, with an undo. Typing just its name again does not: that is the same wish said twice. Retail barcodes are read: EAN-13, EAN-8, UPC-A and UPC-E. The phone's own barcode reader is used where it has one (Chrome and Edge on Android); Safari on iPhone and iPad and Firefox read it with [ZXing](https://github.com/zxing-js/library), loaded only then.

**Where the product comes from.** First your family's own catalog, then [Open Food Facts](https://world.openfoodfacts.org), an open, worldwide, crowd-sourced product database (millions of products from well over 150 countries; best covered in Europe, good in North America, thinner elsewhere). Products that aren't food come from its sister databases: [Open Beauty Facts](https://world.openbeautyfacts.org) (shampoo, toothpaste), [Open Pet Food Facts](https://world.openpetfoodfacts.org) and [Open Products Facts](https://world.openproductsfacts.org) (everything else). Names come in the family's language where the database has one, else in the product's own; brand and size go into the item's note, and the category follows the product's.

**When no database knows it** (a local bakery's bread, a store brand), you name it once. It goes on the list, and your family's catalog remembers the barcode, so the next scan finds it under that name. The dialog also links to Open Food Facts, should you want to add it there for everyone.

The lookup is made by your Tiedenwerk server and sends Open Food Facts only the barcode, nothing about your family. The product's picture is then loaded by the phone from Open Food Facts' image server, as for other catalog suggestions.

## Categories

Items are grouped by category for supermarket-aisle order. The default categories:

| Category | Examples |
|---|---|
| Fruits & vegetables | Apples, salad, tomatoes |
| Dairy | Milk, cheese, yogurt |
| Bakery | Bread, rolls, croissants |
| Meat & fish | Chicken, beef, salmon |
| Drinks | Water, juice, beer, wine |
| Frozen | Pizza, ice cream |
| Breakfast & spreads | Cereal, jam, peanut butter |
| Sweets & snacks | Chocolate, chips, cookies |
| Pantry & canned | Pasta, rice, canned tomato |
| Household | Detergent, toilet paper |
| Drugstore | Toothpaste, shampoo |
| Pet supplies | Cat food, dog treats |
| Other | Anything that doesn't match |

Auto-categorization uses a German keyword list (~2000 entries) — works great in German, partial in English. To override an item's category, tap the item, change category in the dropdown.

[Localized labels](Themes) in EN/DE/FR.

## Item lifecycle

```
[+ Add]  →  unchecked  →  ☑ checked  →  stays until manually cleared
```

- Newly added items appear at the top of their category
- Tap the checkbox to mark as bought (item moves to the bottom, struck through)
- Checked items don't disappear on their own — there's no auto-remove timer. Clear them via the "Clear checked" button whenever you're ready; the "Hide checked" toggle in the header lets you hide them from view in the meantime without deleting anything
- Deleting a single item (checked or not) shows an "Undo" toast that restores it exactly as it was

## Bring! sync (optional, off by default)

You don't need Bring at all — the built-in shopping list works fully on its own. Connect it only if your family already uses [Bring!](Bring) as their phone shopping app; the two-way sync mechanics live on that page. The sync indicator in the page header shows last-sync time + status — tap to force-sync.

## A list kept in another app

Another app can keep its shopping list on the board through the Integration
API: `PUT /api/integration/v1/lists/shopping` with a token that has
`shopping:write` (Settings → Smart home & connections → Integration tokens; the
[Integration API guide](Integration-API) shows how to call it, and the details
are in `webapp/openapi/integration-v1.yaml`). The app sends its whole list each
time, `{ "items": [{ "id": "…", "name": "Milk", "checked": false }] }`, and
Tiedenwerk keeps the items it added in step: adds new ones, renames, ticks
and removes its own.

- It never touches an item someone added on a screen, from Bring! or through
  another integration. Items are told apart by the app's own `id` (or by
  name when it has none) and a `source` name, never by position.
- A tick made on the board stays until the app itself changes that item.
- `"dry_run": true` shows what a push would do without changing anything.
- A push that would remove more than 20 of its items at once, or the whole
  of a list of more than five, is refused (HTTP 409) unless it sends
  `"allow_mass_delete": true`.
- `"adopt": true` lets a first push take over items already on the list
  with the same name, when exactly one nobody else owns exists (not one
  linked to Bring!).
- Removed items are deleted as if from the board; one that was also in
  Bring! is then removed there too.

## Quick-add chips

Below the input field, the most-frequently-added items show as one-tap chips. The list adapts to your family's habits:

- **First 30 days**: shows a default chip set (milk, bread, butter, eggs, ...)
- **After 30 days**: shows your top 12 by add-frequency
- Per-family — kids' shopping habits influence the chips alongside adults'

## Item catalog memory

Tiedenwerk remembers items per family in `public.item_catalog`. When you add "Müsli," Tiedenwerk offers the suggestion next time without recomputing the keyword match. Edits to category / unit / preferred brand stick across re-additions.

## Notifications

Shopping list pushes (per [Notifications](Notifications)):

- **New item added** → notify other devices (configurable per device)
- **Reminder for open list** → notify if the list is non-empty for >24 h (configurable)

Tweak in **Settings → Notifications**.

## Patterns that work well

- **The wall display is the family checklist.** Mom adds milk while cooking; the kid checks it off when he opens the fridge and sees only one bottle left.
- **Phone PWA in the supermarket**: install the Tiedenwerk PWA on your phone, walk the aisles ticking items as you grab them. Works offline, syncs as soon as you're back in range.
- **Bring on-top (only if you already use it)**: families that prefer Bring's mature mobile UX can connect it and have items round-trip both ways. Otherwise stick with the built-in.
- **Recipe-driven shopping**: from a recipe page, tap "Add ingredients to shopping list" — adds all required ingredients in one go (with quantities).

## What's not supported

- **Multiple lists per family.** One active list. Bring! integration mirrors only one Bring list.
- **Per-store partitioning.** No "Lidl items" vs "Rewe items" split — items just have categories.
- **Recurring shopping items.** No "auto re-add coffee every Monday." Workaround: keep the favorite chips.
- **Photo of the receipt.** Out of scope.

## Related

- [Bring](Bring) — full Bring! sync setup
- [Recipes](Recipes) — adding recipe ingredients to the list
- [Notifications](Notifications) — push setup for shopping events
