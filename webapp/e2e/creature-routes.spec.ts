import { test, expect } from "@playwright/test";
import { PATCH as patchCreature } from "../src/app/api/creatures/[personId]/route";
import { DELETE as refund } from "../src/app/api/creatures/purchases/[id]/route";
import { expectBehindThePin, FAMILY, routeRequest, withTableDb } from "./helpers/table-db";

/**
 * The creature routes, in-process: what is a parent's (the settings PIN) and
 * what a child may do alone, and what a change of species touches. That every
 * such route asks for the PIN at all is the scan in pocket-money-pin.spec.ts.
 */

const db = withTableDb();
const KID = "c1a0de00-0916-4000-8000-0000000000a1";
const ROW = "c1a0de00-0916-4000-8000-0000000000b1";
const params = <T>(value: T) => ({ params: Promise.resolve(value) });

test("the shop: a refund is the parent's and moves nothing before the PIN", async () => {
  db.rpc.refund_person_point_purchase = () => ({ ok: true, refunded: 25, balance: 40 });
  const res = await expectBehindThePin(db, (request) => refund(request, params({ id: ROW })), "DELETE", `/api/creatures/purchases/${ROW}`);
  expect([res.status, await res.json()]).toEqual([200, { refunded: 25, balance: 40 }]);
  expect(db.calls).toEqual([{ name: "refund_person_point_purchase", args: { p_family_id: FAMILY, p_purchase_id: ROW } }]);
});

test("the creature PATCH gates only the parental fields, not the kid-side look and stage", async () => {
  const change = (body: object) =>
    patchCreature(routeRequest("PATCH", `/api/creatures/${KID}`, body), params({ personId: KID }));
  db.setPin();
  const creature = { person_id: KID, family_id: FAMILY, enabled: true, species: "rex", grows_with: "points", best_tier: 1, last_seen_tier: 1, style: "classic" };
  db.tables.creatures = [creature];

  for (const parental of [{ enabled: false }, { species: "fox" }, { grows_with: "money" }, { shop_enabled: false }]) {
    // A kid's field sent along does not get past the PIN either.
    for (const body of [parental, { ...parental, style: "gumdrop" }]) {
      const res = await change(body);
      expect([res.status, await res.json()], JSON.stringify(body)).toEqual([403, { error: "pin_required" }]);
    }
  }
  expect(db.writes).toEqual([]);

  for (const own of [{ style: "gumdrop" }, { look: { name: "Rexi" } }, { best_tier: 1 }, { last_seen_tier: 1 }]) {
    expect((await change(own)).status, JSON.stringify(own)).toBe(200);
  }
  expect(creature).toMatchObject({ style: "gumdrop", look: { name: "Rexi" } });

  db.unlock();
  expect((await change({ species: "fox" })).status).toBe(200);
  expect(creature.species).toBe("fox");
});

test.describe("a change of species", () => {
  const KID = "c1a0de00-0916-4000-8000-0000000000a2";
  const creature = { person_id: KID, family_id: FAMILY, enabled: true, species: "rex", grows_with: "points", best_tier: 3, last_seen_tier: 2, style: "gumdrop", look: { name: "Rexi" } };
  const change = (body: unknown, options = {}) =>
    patchCreature(routeRequest("PATCH", `/api/creatures/${KID}`, body, options), { params: Promise.resolve({ personId: KID }) });
  test.beforeEach(() => {
    db.setPin();
    db.unlock();
    db.tables.creatures = [{ ...creature }];
  });

  test("takes only the catalog's species, and changes nothing but the species", async () => {
    for (const id of ["crocodile", "", 7, null]) expect((await change({ species: id })).status, String(id)).toBe(400);
    expect(db.rows("creatures")).toEqual([creature]);
    for (const id of ["trike", "stego", "princess", "prince", "unicorn", "fox", "penguin", "bunny", "axolotl", "owl", "robot", "shark", "dog", "rex"]) {
      expect((await change({ species: id })).status, id).toBe(200);
      const { updated_at: _, ...row } = db.rows("creatures")[0];
      expect(row).toEqual({ ...creature, species: id });
    }
  });

  test("a body that is not JSON, or not an object, is a 400 checked after the session", async () => {
    for (const body of ["{", "null", "[]", '"fox"', "7"]) {
      expect((await change(body)).status, body).toBe(400);
      expect((await change(body, { anonymous: true })).status, body).toBe(401);
    }
    expect(db.writes).toEqual([]);
  });
});
