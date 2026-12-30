import { expect, test, type Locator, type Page } from "@playwright/test";
import { MusicPageStub, visit } from "./helpers/music-page";
import { establishSession } from "./session";

/*
  Choosing music, the queue and the speakers of Music Assistant on the Media
  page: what a tap or a key sends, where the focus goes, and that going back
  leads to the same place. Every answer comes from helpers/music-page.ts; how
  it looks is in music-picker-layout.spec.ts.
*/
const code = process.env.FAMILY_CODE;
test.skip(!code, "Needs a family session");
test.use({ serviceWorkers: "block", locale: "de-DE", viewport: { width: 1080, height: 1920 } });

let music: MusicPageStub;
test.beforeEach(() => {
  test.setTimeout(120_000);
  music = new MusicPageStub();
});

async function openMedia(page: Page) {
  await establishSession(page, code!, "claude-music-picker");
  await music.install(page);
  await visit(page, "/media");
  await expect(page.getByText("Wohnzimmer", { exact: true }).first()).toBeVisible({ timeout: 60_000 });
  // The page takes its own address once more shortly after loading.
  await page.waitForTimeout(2_500);
}
async function openPicker(page: Page) {
  await openMedia(page);
  await page.getByRole("button", { name: "Musik wählen" }).first().click();
  const picker = page.getByRole("dialog", { name: "Musik auf Wohnzimmer" });
  await expect(picker.getByRole("button", { name: /^Einschlafen Familie/ })).toBeVisible({ timeout: 30_000 });
  return page.getByRole("dialog");
}
const search = (picker: Locator) => picker.getByRole("textbox", { name: "Alles durchsuchen" });
/** How far the list around `row` is scrolled. */
const scrolled = (row: Locator) =>
  row.evaluate((el) => {
    let at: Element | null = el;
    while (at && at.scrollTop === 0) at = at.parentElement;
    return at?.scrollTop ?? 0;
  });

test("a long list goes on by itself, and Back leads to the same row", async ({ page }) => {
  const picker = await openPicker(page);
  const late = picker.getByRole("button", { name: /^Mixtape 45/ });
  await expect(late).toHaveCount(0);
  await picker.getByRole("button", { name: /^Mixtape 40/ }).scrollIntoViewIfNeeded();
  await late.scrollIntoViewIfNeeded();
  expect(music.of("library").filter((c) => c.offset === 50)).toHaveLength(1);
  const asked = music.of("library").length;
  const before = await scrolled(late);
  expect(before).toBeGreaterThan(500);
  await late.click();
  const back = picker.getByRole("button", { name: "Zurück" });
  await expect(back).toBeFocused();
  await expect(late).toBeHidden();
  await back.click();
  await expect(late).toBeFocused();
  expect(await scrolled(late)).toBe(before);
  expect(music.of("library")).toHaveLength(asked);
});

test("only the favourites, one kind, and no row for what was heard lately when there is nothing", async ({ page }) => {
  music.recent = [];
  const picker = await openPicker(page);
  await expect(picker.getByText("Zuletzt gehört")).toHaveCount(0);
  const only = picker.getByRole("button", { name: "Nur Favoriten" });
  await only.click();
  await expect(only).toHaveAttribute("aria-pressed", "true");
  await expect(picker.getByRole("listitem")).toHaveCount(2);
  await picker.getByRole("button", { name: "Alben", exact: true }).click();
  await expect(picker.getByRole("listitem")).toHaveCount(1);
  expect(music.of("library").at(-1)).toEqual({ kind: "library", category: "albums", favorite: true, offset: 0 });
});

test("an answer that a newer text has overtaken is not shown", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  music.answer = async (command) => {
    if (command.kind === "search" && command.query === "regen") await held;
    return undefined;
  };
  const picker = await openPicker(page);
  await search(picker).fill("regen");
  await expect.poll(() => music.of("search").length).toBe(1);
  await search(picker).fill("schnee");
  await expect(picker.getByRole("button", { name: /^Schnee/ })).toBeVisible();
  release();
  await page.waitForTimeout(500);
  await expect(picker.getByRole("button", { name: /^Schnee/ })).toBeVisible();
  await expect(picker.getByRole("button", { name: /^Regen/ })).toHaveCount(0);
});

test("the search says where it looked, shows all of one kind, and leaves the start as it was", async ({ page }) => {
  const picker = await openPicker(page);
  const row = picker.getByRole("button", { name: /^Mixtape 20/ });
  await row.scrollIntoViewIfNeeded();
  const before = await scrolled(row);
  await search(picker).fill("hafen");
  await expect(picker.getByText("Gesucht in deiner Mediathek und bei Apple Music")).toBeVisible();
  await expect(row).toBeHidden();
  const all = picker.getByRole("button", { name: "Alle Titel anzeigen" });
  await all.click();
  await expect(picker.getByRole("heading", { name: "Titel" })).toBeVisible();
  // The sixth, which the first look leaves out.
  await expect(picker.getByRole("button", { name: /^Harbour Lights/ })).toBeVisible();
  expect(music.of("search").at(-1)).toEqual({ kind: "search", query: "hafen", category: "tracks" });
  await page.keyboard.press("Enter");
  await expect(all).toBeFocused();
  await picker.getByRole("button", { name: "Suche leeren" }).click();
  await expect(search(picker)).toBeFocused();
  await expect(row).toBeVisible();
  expect(await scrolled(row)).toBe(before);

  music.services = [];
  await search(picker).fill("nirgendwo");
  await expect(picker.getByText("Gesucht in allem, was Music Assistant kennt")).toBeVisible();
  await expect(picker.getByText("Nichts gefunden für „nirgendwo“")).toBeVisible();
  await expect(picker.getByText(/RadioBrowser/)).toHaveCount(0);
});

test("a search without stations names the way to them, when nothing there has any", async ({ page }) => {
  music.stationless = true;
  const picker = await openPicker(page);
  await search(picker).fill("schnee");
  const way = picker.getByText("Kein Sender gefunden. Füge in Music Assistant RadioBrowser hinzu (kostenlos, ohne Konto).");
  await expect(way).toBeVisible();
  await expect(picker.getByRole("button", { name: /^Schnee/ })).toBeVisible();
  await search(picker).fill("hafen");
  await expect(picker.getByRole("region", { name: "Radiosender" })).toBeVisible();
  await expect(way).toHaveCount(0);
});

test("what fails in the picker is said there, and only a heart speaks of the library", async ({ page }) => {
  const picker = await openPicker(page);
  const said = page.locator("[data-sonner-toast]");
  music.answer = (command) => (["next", "shuffle"].includes(command.kind) ? { status: 502, json: { error: "unavailable" } } : undefined);
  await picker.getByRole("button", { name: "Nächster Titel" }).click();
  await expect(said.getByText("Das hat nicht funktioniert")).toBeVisible();
  await expect(said).toHaveCount(0, { timeout: 15_000 });
  await picker.getByRole("group", { name: "Musik auf Wohnzimmer" }).getByText("Warteschlange").click();
  await picker.getByRole("button", { name: "Zufällig" }).click();
  await expect(said.getByText("Das hat nicht funktioniert")).toBeVisible();

  music.answer = (command) => (["start", "remove"].includes(command.kind) ? { status: 403, json: { error: "not_allowed" } } : undefined);
  await picker.getByRole("button", { name: "„Regen“ aus der Warteschlange entfernen" }).click();
  await expect(said.getByText("Der Zugangsschlüssel darf das nicht.")).toBeVisible();
  await expect(page.getByText(/Mediathek nicht ändern/)).toHaveCount(0);
});

test("an album plays whole, mixed, or from one song on, and the picker stays open", async ({ page }) => {
  const picker = await openPicker(page);
  await search(picker).fill("hafen");
  await picker.getByRole("button", { name: /^Am Hafen/ }).click();
  await expect(page.getByRole("dialog", { name: "Am Hafen" })).toBeVisible();
  await expect(picker.getByText("2024, 10 Titel, 38 Minuten")).toBeVisible();
  await expect(picker.locator('li[aria-current="true"]:visible')).toContainText("Morgens am Hafen");
  await picker.getByRole("button", { name: "Abspielen" }).click();
  await picker.getByRole("button", { name: "Zufällig" }).click();
  await picker.getByRole("button", { name: /^4 Ebbe/ }).click();
  const album = { kind: "start", item: "album:Am Hafen", mode: "now" };
  await expect.poll(() => music.of("start")).toEqual([
    { ...album, shuffle: false }, { ...album, shuffle: true }, { ...album, from: "track:Ebbe", shuffle: false },
  ]);
  // Its own page is open already, and there is no album button either.
  await picker.getByRole("button", { name: "Mehr zu „Ebbe“" }).click();
  await expect(page.getByRole("menuitem")).toHaveText([
    "Jetzt spielen", "Als Nächstes spielen", "Ans Ende der Warteschlange", "Zu Favoriten hinzufügen", "Interpret öffnen",
  ]);
});

test("the menu by keyboard: arrows, a choice, and the focus back on the dots", async ({ page }) => {
  const picker = await openPicker(page);
  await search(picker).fill("hafen");
  const dots = picker.getByRole("button", { name: "Mehr zu „Hafenlied“" });
  await dots.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem")).toHaveCount(6);
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Als Nächstes spielen" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(() => music.of("start")).toEqual([{ kind: "start", item: "track:Hafenlied", mode: "next" }]);
  await expect(page.getByText("„Hafenlied“ kommt als Nächstes")).toBeVisible();
  await expect(dots).toBeFocused();

  await page.keyboard.press("Enter");
  await page.keyboard.press("End");
  await expect(page.getByRole("menuitem", { name: "Interpret öffnen" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(picker.getByRole("button", { name: "Zurück" })).toBeFocused();
  await expect(picker.getByRole("heading", { name: "Die Bergziegen" })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(dots).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Musik wählen" }).first()).toBeFocused();
});

test("an artist's songs and albums, and a station that has nothing to open", async ({ page }) => {
  const picker = await openPicker(page);
  await picker.getByRole("button", { name: "Interpreten", exact: true }).click();
  await picker.getByRole("button", { name: "Klavierduo Nord", exact: true }).click();
  await expect(picker.getByRole("heading", { name: "Beliebte Titel" })).toBeVisible();
  await expect(picker.getByRole("region", { name: "Alben" }).getByRole("listitem")).toHaveCount(4);
  await picker.getByRole("button", { name: /^Regen/ }).click();
  await expect.poll(() => music.of("start")).toEqual([{ kind: "start", item: "track:Regen", mode: "now" }]);
  await picker.getByRole("button", { name: "Alle Titel anzeigen" }).click();
  await expect(picker.getByRole("button", { name: /^Nebelhorn/ })).toBeVisible();
  await picker.getByRole("button", { name: "Zurück" }).click();
  await picker.getByRole("button", { name: "Zurück" }).click();
  await picker.getByRole("button", { name: "Radiosender", exact: true }).click();
  await picker.getByRole("button", { name: "Mehr zu „Hafenradio“" }).click();
  await expect(page.getByRole("menuitem")).toHaveText([
    "Jetzt spielen", "Als Nächstes spielen", "Ans Ende der Warteschlange", "Zu Favoriten hinzufügen",
  ]);
});

test("a heart answers at once, and says why when the key may not change the library", async ({ page }) => {
  const picker = await openPicker(page);
  await picker.getByRole("button", { name: /^Autofahrt Süden Familie/ }).click();
  await picker.getByRole("button", { name: "Zu Favoriten hinzufügen" }).click();
  await expect(picker.getByRole("button", { name: "Aus Favoriten entfernen" }).first()).toHaveAttribute("aria-pressed", "true");
  expect(music.of("favorite")).toEqual([{ kind: "favorite", item: "playlist:Autofahrt Süden", on: true }]);
  music.answer = (command) => (command.kind === "favorite" ? { status: 403, json: { error: "not_allowed" } } : undefined);
  await picker.getByRole("button", { name: "Aus Favoriten entfernen" }).first().click();
  await expect(page.getByText("Der Zugangsschlüssel darf die Mediathek nicht ändern.", { exact: false })).toBeVisible();
  await expect(picker.getByRole("button", { name: "Aus Favoriten entfernen" }).first()).toBeVisible();
});

async function openQueue(page: Page) {
  const picker = await openPicker(page);
  await picker.getByRole("group", { name: "Musik auf Wohnzimmer" }).getByText("Warteschlange").click();
  await expect(picker.getByRole("region", { name: "Als Nächstes" })).toBeVisible();
  return picker;
}
const order = (picker: Locator) => picker.locator("[data-sortable-item] .font-semibold").allTextContents();

test("the queue is put in order with the keyboard, and Escape puts a song back without closing", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (message) => message.type() === "error" && !message.text().startsWith("Failed to load resource") && errors.push(message.text()));
  const picker = await openQueue(page);
  const grip = picker.getByRole("button", { name: "Regen in Warteschlange verschieben" });
  await grip.focus();
  await page.keyboard.press("Space");
  await expect(grip).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(300);
  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(400);
  await page.keyboard.press("Escape");
  await expect(grip).not.toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(400);
  await expect(picker).toBeVisible();
  expect(music.of("move")).toEqual([]);

  await page.keyboard.press("Space");
  await page.waitForTimeout(300);
  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(400);
  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(400);
  await page.keyboard.press("Space");
  await expect.poll(() => music.of("move")).toEqual([{ kind: "move", item: "q1", shift: 2 }]);
  await expect.poll(async () => (await order(picker)).slice(0, 3)).toEqual(["Night Drive", "Hafenlied", "Regen"]);
  await expect(grip).toBeFocused();
  expect(errors).toEqual([]);
});

test("a song is dragged, taken out, and the queue cleared after asking", async ({ page }) => {
  const picker = await openQueue(page);
  const grip = (name: string) => picker.getByRole("button", { name: `${name} in Warteschlange verschieben` });
  const from = (await grip("Schnee").boundingBox())!;
  const to = (await grip("Regen").boundingBox())!;
  await page.mouse.move(from.x + 22, from.y + 22);
  await page.mouse.down();
  await page.mouse.move(from.x + 22, from.y - 20, { steps: 5 });
  await page.mouse.move(to.x + 22, to.y + 10, { steps: 10 });
  await page.waitForTimeout(300);
  await page.mouse.up();
  await expect.poll(() => music.of("move")).toEqual([{ kind: "move", item: "q4", shift: -3 }]);
  await expect.poll(async () => (await order(picker))[0]).toBe("Schnee");

  await picker.getByRole("button", { name: "„Schnee“ aus der Warteschlange entfernen" }).click();
  await expect(picker.getByRole("button", { name: "„Regen“ aus der Warteschlange entfernen" })).toBeFocused();
  await expect.poll(() => music.of("remove")).toEqual([{ kind: "remove", item: "q4" }]);

  const shuffle = picker.getByRole("button", { name: "Zufällig" });
  await expect(shuffle).toHaveAttribute("aria-pressed", "true");
  await shuffle.click();
  await expect(shuffle).toHaveAttribute("aria-pressed", "false");
  for (const next of ["alle Titel", "diesen Titel", "aus"]) {
    await picker.getByRole("button", { name: /^Wiederholen/ }).click();
    await expect(picker.getByRole("button", { name: "Wiederholen: " + next })).toBeVisible();
  }
  expect(music.of("shuffle", "repeat")).toEqual([
    { kind: "shuffle", on: false }, { kind: "repeat", mode: "all" }, { kind: "repeat", mode: "one" }, { kind: "repeat", mode: "off" },
  ]);

  await picker.getByRole("button", { name: "Leeren" }).click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toBeVisible();
  expect(music.of("clear")).toEqual([]);
  await ask.getByRole("button", { name: "Warteschlange leeren" }).click();
  await expect(picker.getByText("Die Warteschlange ist leer.", { exact: false })).toBeVisible();
});

test("the heart of a station says which song was saved; without a song to tell there is none", async ({ page }) => {
  music.apart();
  music.states.radio.capabilities = music.states.radio.capabilities.filter((c) => c !== "favorite");
  await openMedia(page);
  const heart = page.getByRole("button", { name: "Zu Favoriten hinzufügen" });
  await expect(heart).toHaveCount(1);
  await heart.click();
  await expect(page.getByText("In deinen Favoriten: „Seewind“ von Klavierduo Nord")).toBeVisible();
  await expect(page.getByRole("button", { name: "Aus Favoriten entfernen" })).toHaveCount(2);
  expect(music.of("favoritePlaying")).toEqual([{ kind: "favoritePlaying", on: true }]);
});

test("speakers: a tick joins, no tick leaves, each has its volume, and the music moves", async ({ page }) => {
  music.apart();
  music.states.living.targets![1] = { id: "radio", name: "Internetradio", group: false, transfer: true };
  await openMedia(page);
  const open = page.getByRole("button", { name: "Lautsprecher" }).first();
  await open.click();
  const dialog = page.getByRole("dialog", { name: "Wo soll die Musik laufen?" });
  const tick = (name: string) => dialog.getByRole("checkbox", { name });
  await expect(tick("Wohnzimmer")).toBeChecked();
  await expect(tick("Soundbar")).not.toBeChecked();
  await expect(tick("Internetradio")).toHaveAttribute("aria-disabled", "true");
  await expect(dialog.getByText("Kann hier nicht mitspielen")).toBeVisible();
  // One that cannot play along does not send anything.
  await dialog.getByText("Internetradio", { exact: true }).click({ force: true });
  await dialog.locator("label", { hasText: "Soundbar" }).click();
  await expect(tick("Soundbar")).toBeChecked();
  const first = () => dialog.getByRole("listitem").allTextContents();
  const rows = (await first()).map((text) => text.slice(0, 5));
  await expect.poll(() => music.sent.filter((c) => c.kind === "group")).toEqual([{ kind: "group", target: "bar", player: "living" }]);

  const { living, bar } = new MusicPageStub().states;
  Object.assign(music.states, { living, bar });
  const volume = dialog.getByRole("slider", { name: "Lautstärke Soundbar" });
  await expect(volume).toHaveAttribute("aria-valuenow", "25", { timeout: 20_000 });
  expect((await first()).map((text) => text.slice(0, 5))).toEqual(rows);
  await volume.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => music.sent.filter((c) => c.kind === "setVolume")).toEqual([{ kind: "setVolume", volume: 0.3, player: "bar" }]);

  await tick("Soundbar").focus();
  await page.keyboard.press("Space");
  await expect(tick("Soundbar")).not.toBeChecked();
  await expect.poll(() => music.sent.filter((c) => c.kind === "ungroup")).toEqual([{ kind: "ungroup", player: "bar" }]);

  await dialog.getByRole("button", { name: "Hierher verschieben: Internetradio" }).click();
  await expect(page.getByText("Die Musik läuft jetzt auf Internetradio")).toBeVisible();
  await expect(dialog).toHaveCount(0);
  expect(music.sent.filter((c) => c.kind === "transfer")).toEqual([{ kind: "transfer", target: "radio", player: "living" }]);
});

test("a tick that the speaker refuses goes back and says so", async ({ page }) => {
  music.answer = (command) => (command.kind === "ungroup" ? { status: 502, json: { error: "unavailable" } } : undefined);
  await openMedia(page);
  await page.getByRole("button", { name: "2 Lautsprecher" }).first().click();
  const tick = page.getByRole("checkbox", { name: "Soundbar" });
  await tick.focus();
  await page.keyboard.press("Space");
  await expect(page.getByText("Das hat nicht funktioniert")).toBeVisible();
  await expect(tick).toBeChecked();
});

/** Drags from where a slider's knob is to the middle of its line. */
async function dragToMiddle(page: Page, knob: Locator) {
  const at = (await knob.boundingBox())!;
  const line = (await knob.locator("xpath=ancestor::*[@data-orientation][last()]").boundingBox())!;
  const y = at.y + at.height / 2;
  await page.mouse.move(at.x + at.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(line.x + line.width / 2, y, { steps: 8 });
  await expect(knob).toHaveAttribute("aria-valuenow", /^(45|50|55)$/);
  await page.mouse.up();
}

test("a muted speaker is dragged up on the card and among the speakers, and one that refuses says so", async ({ page }) => {
  music.states.living.muted = true;
  music.states.bar.muted = true;
  await openMedia(page);
  const loud = () => music.sent.filter((c) => /^set(Volume|Muted)$/.test(c.kind)).map(({ player, kind }) => [player, kind]);
  const card = page.getByRole("slider", { name: "Lautstärke", exact: true }).first();
  await expect(card).toHaveAttribute("aria-valuenow", "0");
  await dragToMiddle(page, card);
  await expect.poll(loud).toEqual([["living", "setMuted"], ["living", "setVolume"]]);

  await page.getByRole("button", { name: "2 Lautsprecher" }).first().click();
  const bar = page.getByRole("dialog").getByRole("slider", { name: "Lautstärke Soundbar" });
  await expect(bar).toHaveAttribute("aria-valuenow", "0");
  await page.waitForTimeout(400);
  await dragToMiddle(page, bar);
  await expect.poll(() => loud().slice(2)).toEqual([["bar", "setMuted"], ["bar", "setVolume"]]);
  await expect(bar).toHaveAttribute("aria-valuenow", /^(45|50|55)$/);

  music.answer = (command) => (command.kind === "setVolume" ? { status: 502, json: { error: "unavailable" } } : undefined);
  await bar.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("dialog").getByText("Das hat nicht funktioniert")).toBeVisible();
});

test("a speaker leaves a group whose leader was not added", async ({ page }) => {
  const { bar } = music.states;
  delete music.states.living;
  delete bar.group;
  Object.assign(bar, { partialGroup: true, capabilities: ["volume", "mute", "ungroup", "transport", "stop"] });
  let refuse = true;
  music.answer = (command) => {
    if (command.kind !== "ungroup") return undefined;
    if (refuse) return { status: 502, json: { error: "unavailable" } };
    Object.assign(bar, { partialGroup: undefined, status: "idle", capabilities: ["volume", "mute", "browse", "queue"] });
    return undefined;
  };
  await establishSession(page, code!, "claude-music-picker");
  await music.install(page);
  await visit(page, "/media");
  await expect(page.getByText("Soundbar", { exact: true })).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(2_500);
  // The soundbar's own: the other speaker can take it along, and has the button, too.
  await page.getByRole("button", { name: "Lautsprecher", exact: true }).last().click();
  const dialog = page.getByRole("dialog");
  const leave = dialog.getByRole("button", { name: "Gruppe verlassen" });
  await leave.click();
  await expect(dialog.getByText("Das hat nicht funktioniert")).toBeVisible();
  refuse = false;
  await leave.click();
  await expect(leave).toHaveCount(0, { timeout: 20_000 });
  await expect(dialog.getByText("In einer Gruppe mit einem Gerät", { exact: false })).toHaveCount(0);
  expect(music.sent.filter((c) => c.kind === "ungroup")).toEqual([{ kind: "ungroup", player: "bar" }, { kind: "ungroup", player: "bar" }]);
});
