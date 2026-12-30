import { expect, test } from "@playwright/test";
import { readFileSync } from "fs";
import { join } from "path";
import { buyItem } from "../src/lib/creatures/purchases";
import { MAX_PRICE, MIN_PRICE, SHOP_ITEMS, isPrice, priceOf, readShopPrices, shopItem } from "../src/lib/pocket-money/creatures/shop";
import { PUT as putPrices } from "../src/app/api/creatures/shop-prices/route";
import { POST as buyRoute } from "../src/app/api/creatures/[personId]/purchases/route";
import { PUT as putSetting } from "../src/app/api/settings/route";
import { createElement } from "react";
import { SETTINGS_ENTRIES } from "../src/lib/settings-search/registry";
import en from "../messages/en.json";
import { appProbe, type AppProbe } from "./helpers/hook-probe";
import { expectBehindThePin, FAMILY, OTHER_FAMILY, routeRequest, withTableDb } from "./helpers/table-db";

/**
 * The family's own shop prices: how the setting is read, what a purchase is
 * charged (buyItem with a stand-in database), and how the routes, the shop and
 * Settings -> Creatures fit together. shop-prices-ui.spec.ts drives a stack.
 */

const read = (file: string) => readFileSync(join(process.cwd(), file), "utf8");
const db = withTableDb();
const cap = shopItem("cap")!;
const KID = "c1a0de00-0047-4000-8000-0000000000a1";

test("the stored prices: kept only for catalogue items, valid, and different from the standard price", () => {
  expect(cap.cost).toBe(25);
  expect(readShopPrices({ cap: 7, scarf: 20, rainbow: 10_000 })).toEqual({ cap: 7, rainbow: 10_000 });
  expect(readShopPrices({ cap: 0, scarf: 10_001, monocle: 2.5, medal: "5", nope: 3 })).toEqual({});
  for (const bad of [null, undefined, "cap", 7, [7], true]) expect(readShopPrices(bad), String(bad)).toEqual({});
  expect([MIN_PRICE, MAX_PRICE]).toEqual([1, 10_000]);
  expect([isPrice(1), isPrice(10_000), isPrice(0), isPrice(10_001), isPrice(1.5), isPrice("1")]).toEqual([true, true, false, false, false, false]);
});

test("an item's price: the family's own, or the standard one", () => {
  expect(priceOf(cap, { cap: 7 })).toBe(7);
  expect(priceOf(cap, {})).toBe(25);
  expect(priceOf(cap, null)).toBe(25);
  expect(priceOf(cap, { cap: 0 } as never)).toBe(25);
  // Every catalogue price is itself a valid price.
  for (const item of SHOP_ITEMS) expect(isPrice(item.cost), item.id).toBe(true);
});

test("a purchase is charged the family's price, never the request's; the standard one without", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const db = {
    rpc: async (_fn: string, args: Record<string, unknown>) => {
      calls.push(args);
      return { data: { ok: true, purchase: { cost: args.p_cost }, balance: 0 }, error: null };
    },
  };
  await buyItem(db, { familyId: "f", personId: KID, itemId: "cap", prices: { cap: 7 } });
  await buyItem(db, { familyId: "f", personId: KID, itemId: "cap", prices: {} });
  await buyItem(db, { familyId: "f", personId: KID, itemId: "cap" });
  expect(calls.map((c) => c.p_cost)).toEqual([7, 25, 25]);
  const unknown = await buyItem(db, { familyId: "f", personId: KID, itemId: "crown", prices: { crown: 1 } });
  expect(unknown.status).toBe(404);
  expect(calls).toHaveLength(3);
});

test("prices are set only through their own route, behind the settings PIN", async () => {
  const generic = await putSetting(routeRequest("PUT", "/api/settings", { family_id: FAMILY, key: "shop_prices", value: { cap: 1 } }));
  expect(generic.status).toBe(403);
  const res = await expectBehindThePin(db, putPrices, "PUT", "/api/creatures/shop-prices", { prices: { cap: 7, scarf: shopItem("scarf")!.cost } });
  // The standard price is not kept.
  expect([res.status, await res.json()]).toEqual([200, { prices: { cap: 7 } }]);
  expect(db.setting("shop_prices")).toEqual({ cap: 7 });
});

test("one bad price or unknown item and nothing is saved; an empty list goes back to the standard prices", async () => {
  const put = async (prices: unknown) => {
    const res = await putPrices(routeRequest("PUT", "/api/creatures/shop-prices", { prices }));
    return [res.status, await res.json()];
  };
  const theirs = { family_id: OTHER_FAMILY, key: "shop_prices", value: { cap: 3 } };
  db.tables.settings = [{ family_id: FAMILY, key: "shop_prices", value: { cap: 9 } }, theirs];
  expect(await put({ cap: 7, nope: 5 })).toEqual([400, { error: "unknown_item", item: "nope" }]);
  for (const bad of [0, 10_001, 1.5, "7", null]) expect(await put({ scarf: 7, cap: bad })).toEqual([400, { error: "bad_price", item: "cap" }]);
  for (const bad of [null, [7], "cap"]) expect(await put(bad)).toEqual([400, { error: "bad_body" }]);
  for (const item of SHOP_ITEMS.filter((i) => i.retired)) expect((await put({ [item.id]: 5 }))[0]).toBe(400);
  expect(db.writes).toEqual([]);
  expect(await put({})).toEqual([200, { prices: {} }]);
  expect(db.rows("settings")).toEqual([theirs]);
});

test("the purchase is booked at the family's own price, whatever the request says", async () => {
  db.tables.settings = [
    { family_id: OTHER_FAMILY, key: "shop_prices", value: { cap: 3 } },
    { family_id: FAMILY, key: "shop_prices", value: { cap: 7 } },
  ];
  db.rpc.purchase_person_point_item = () => ({ ok: true, purchase: {}, balance: 1 });
  const buy = (item_id: string) =>
    buyRoute(routeRequest("POST", `/api/creatures/${KID}/purchases`, { item_id, price: 1, cost: 1 }), { params: Promise.resolve({ personId: KID }) });
  expect((await buy("cap")).status).toBe(201);
  expect((await buy("scarf")).status).toBe(201);
  expect(db.calls.map((c) => [c.args.p_family_id, c.args.p_item_id, c.args.p_cost])).toEqual([
    [FAMILY, "cap", 7],
    [FAMILY, "scarf", shopItem("scarf")!.cost],
  ]);

  // Prices that cannot be read are not the standard ones: nothing is sold.
  db.refuse = (_method, table) => (table === "settings" ? { status: 500, code: "XX000" } : null);
  const quiet = console.error;
  console.error = () => undefined;
  try {
    expect((await buy("cap")).status).toBe(500);
  } finally {
    console.error = quiet;
  }
  expect(db.calls).toHaveLength(2);
});

test.describe("on screen", () => {
  let app: AppProbe;
  const field = () => app.dom.document.querySelector<HTMLInputElement>("#price-cap")!;
  /** Types a price and leaves the field. */
  const enter = async (value: string) => {
    field().value = value;
    await app.act(() => void field().dispatchEvent(new app.dom.window.FocusEvent("focusout", { bubbles: true })));
  };
  const words = en.settings.creatures;

  test.beforeEach(async () => {
    db.tables.settings = [{ family_id: FAMILY, key: "shop_prices", value: { cap: 7 } }];
    db.elsewhere = (url, init) => (init?.method === "PUT" ? putPrices(routeRequest("PUT", url, init.body as string)) : Response.json({}));
    app = await appProbe(db);
  });
  test.afterEach(() => app.close());

  test("Settings -> Creatures: no edit before the prices are in, a price typed is saved, the standard one is not kept", async () => {
    const { ShopPricesSettings } = require("../src/components/settings/shop-prices-settings") as typeof import("../src/components/settings/shop-prices-settings");
    await app.show(createElement(ShopPricesSettings), "/settings/creatures");
    expect(field().disabled).toBe(true);
    await app.until(() => !field().disabled, "the prices");
    expect(field().value).toBe("7");
    // Where the search in Settings leads.
    const { anchor } = SETTINGS_ENTRIES.find((e) => e.labelKey === "settings.creatures.pricesLabel")!;
    expect(app.dom.document.querySelector(`#${anchor}[data-setting="${anchor}"]`)).toBeTruthy();
    expect(app.dom.document.querySelector('[data-testid="price-standard-cap"]')).toBeTruthy();

    await enter("0");
    expect(app.said).toEqual([["error", words.pricesInvalid.replace("{min}", "1").replace("{max}", "10000")]]);
    expect([field().value, db.writes]).toEqual(["7", []]);

    // Each save is the whole list, built on what is shown: until its answer is
    // in, nothing else can be changed, or a second edit would undo the first.
    const answer = db.elsewhere;
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    db.elsewhere = async (url, init) => {
      await held;
      return answer(url, init);
    };
    const locked = () => [...app.dom.document.querySelectorAll<HTMLInputElement>('[data-testid="shop-prices"] :is(input, button)')].map((el) => el.disabled);
    await enter("9");
    await app.until(() => db.outside.length === 1 && field().disabled, "the fields to lock while the price is saved");
    expect(new Set(locked())).toEqual(new Set([true]));
    await app.act(release);
    await app.until(() => !field().disabled, "the saved price");
    expect(field().value).toBe("9");
    expect(db.setting("shop_prices")).toEqual({ cap: 9 });

    // Emptied: back to the standard price, which is not stored.
    await enter("");
    await app.until(() => field().value === String(cap.cost) && !field().disabled, "the standard price");
    expect(db.setting("shop_prices") ?? {}).toEqual({});
  });

  test("the shop: the price shown, what a child can afford and what the purchase asks are the family's price", async () => {
    // With 22 points: the cap (standard 25) is within reach, the scarf (standard 20) is not.
    const scarf = shopItem("scarf")!;
    expect([cap.cost, scarf.cost]).toEqual([25, 20]);
    const prices = { cap: 7, scarf: 30 };
    db.tables.settings = [{ family_id: FAMILY, key: "shop_prices", value: prices }];
    const { CreatureShop } = require("../src/components/pocket-money/creature-shop") as typeof import("../src/components/pocket-money/creature-shop");
    await app.show(createElement(CreatureShop, {
      personId: KID, name: "Mia", species: "fox", tier: 0, style: "cartoon", look: {}, owned: new Set(),
      totals: { available: 22, earned: 22, spent: 0, owed: 0 },
    } as never));
    await app.until(() => app.dom.document.querySelector(`[aria-label*="for 7 "]`) !== null, "the cap at 7 points");
    const card = (id: string) => app.dom.document.querySelector<HTMLElement>(`[data-testid="shop-item-${id}"]`)!;
    const buy = (id: string) => card(id).querySelector<HTMLElement>('[data-testid="shop-buy"]')!;
    const dialog = () => app.dom.document.querySelector('[role="alertdialog"], [role="dialog"]');
    for (const item of SHOP_ITEMS.filter((i) => !i.retired)) {
      const price = priceOf(item, prices);
      expect(card(item.id).textContent, item.id).toContain(`⭐ ${price} point`);
      expect(buy(item.id).getAttribute("aria-label"), item.id).toContain(`for ${price} point`);
      expect(buy(item.id).getAttribute("aria-disabled"), item.id).toBe(price > 22 ? "true" : null);
    }

    expect(card("scarf").textContent).toContain("8 more points");
    await app.act(() => buy("scarf").click());
    expect(dialog()).toBeNull();
    await app.act(() => buy("cap").click());
    expect(dialog()?.textContent).toContain("Buy it for 7 points?");

    // A wall screen that missed a change asks for the prices again by itself.
    const asked = app.client.getQueryCache().find({ queryKey: ["settings", FAMILY, "shop_prices"] })!;
    expect(asked.observers.map((o) => o.options.refetchInterval)).toEqual([60_000]);
  });
});

test("every string is there in every language", () => {
  for (const lang of ["en", "de", "fr"]) {
    const m = JSON.parse(read(`messages/${lang}.json`));
    const c = m.settings.creatures;
    for (const k of ["pricesLabel", "pricesHint", "pricesStandard", "pricesInvalid", "priceAria", "pricesReset"]) expect(c[k], `${lang} ${k}`).toBeTruthy();
    expect(c.pricesStandard, lang).toContain("{count}");
    expect(c.pricesInvalid, lang).toMatch(/\{min\}.*\{max\}/);
    expect(c.priceAria, lang).toContain("{item}");
    expect(m.settingsSearch.keywords.creatures_prices, lang).toBeTruthy();
  }
});
