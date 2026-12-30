import { test, expect } from "@playwright/test";
import { storedRowIsStale } from "../src/lib/stored-row";
import { useFamilyStore } from "../src/stores/family-store";
import { appProbe, type AppProbe } from "./helpers/hook-probe";
import { DEVICE, FAMILY, withTableDb, type Row } from "./helpers/table-db";

/**
 * The checks that run while a screen is on complete a family or device row
 * that was stored with columns missing (family-store-self-heal.spec.ts has the
 * history and tries it in a browser).
 */

test.describe("the periodic checks", () => {
  const db = withTableDb();
  let app: AppProbe;
  const queries = () => require("../src/hooks/use-queries") as typeof import("../src/hooks/use-queries");
  const stored = () => useFamilyStore.getState();
  /** What an old resume left behind. */
  const partial = (row: Row) => ({ id: row.id, name: row.name });

  test.beforeEach(async () => {
    Object.assign(db.rows("families").find((f) => f.id === FAMILY)!, { name: "Home", join_code: "ABC123", setup_completed: true });
    Object.assign(db.rows("devices").find((d) => d.id === DEVICE)!, { name: "Küche", is_kiosk: true });
    app = await appProbe(db);
  });
  test.afterEach(() => app.close());

  test("the family check completes a stored family that is missing columns, and leaves a complete one alone", async () => {
    useFamilyStore.setState({ family: partial({ ...stored().family }) as never });
    const check = await app.hook(() => queries().useValidateStoredFamily(FAMILY));
    await app.until(() => check().isSuccess);
    expect(check().data).toBe("ok");
    expect(stored().family).toEqual(db.rows("families").find((f) => f.id === FAMILY));
    // Unchanged: the same object, so nobody draws again and no cookie is written.
    const before = stored().family;
    await app.act(() => check().refetch());
    expect(stored().family).toBe(before);
  });

  test("a family that is gone is reported; a read that failed says nothing and touches nothing", async () => {
    const before = stored().family;
    const warn = console.warn;
    console.warn = () => undefined;
    try {
      db.refuse = (_method, table) => (table === "families" ? { status: 400, code: "XX000" } : null);
      const check = await app.hook(() => queries().useValidateStoredFamily(FAMILY));
      await app.until(() => check().isSuccess);
      expect(check().data).toBeNull();
      db.refuse = () => null;
      db.tables.families = [];
      await app.act(() => check().refetch());
      await app.until(() => check().data === "gone", "gone");
    } finally {
      console.warn = warn;
    }
    expect(stored().family).toBe(before);
  });

  test("the heartbeat replaces a differing device row instead of merging into it", async () => {
    const { DEVICE_SERVER_ONLY_COLUMNS } = require("../src/lib/device-columns") as typeof import("../src/lib/device-columns");
    useFamilyStore.setState({ device: { ...partial({ ...stored().device }), hardware_id: "from-before" } as never });
    const beat = await app.hook(() => queries().useUpdateDeviceLastSeen());
    await app.act(() => beat().mutateAsync());
    expect(stored().device).toMatchObject({ id: DEVICE, name: "Küche", is_kiosk: true });
    for (const column of DEVICE_SERVER_ONLY_COLUMNS) expect(stored().device).not.toHaveProperty(column);
    // The next beat differs only in the time it wrote itself.
    const before = stored().device;
    await app.act(() => beat().mutateAsync());
    expect(stored().device).toBe(before);
  });

  test("signing a known device back in stores the rows as the server sent them", async () => {
    const family = { id: FAMILY, name: "Home", join_code: "ABC123", setup_completed: true };
    const device = { id: DEVICE, name: "Küche", is_kiosk: true };
    db.elsewhere = () => Response.json({ family, device, token: "t", expiresAt: Math.floor(Date.now() / 1000) + 3600 });
    const rejoin = await app.hook(() => queries().useQuickRejoin());
    await app.act(() => rejoin().mutateAsync({ deviceId: DEVICE }));
    expect([stored().family, stored().device]).toEqual([family, device]);
  });
});

test.describe("storedRowIsStale", () => {
  const family = {
    id: "f1",
    name: "Home",
    join_code: "ABC123",
    join_code_expires_at: null,
    setup_completed: true,
  };

  test("a stored family missing its code is stale", () => {
    expect(storedRowIsStale({ id: "f1", name: "Home" }, family)).toBe(true);
  });

  test("an identical row is not", () => {
    expect(storedRowIsStale({ ...family }, family)).toBe(false);
  });

  test("a changed value is", () => {
    expect(storedRowIsStale({ ...family, join_code: "ZZZ999" }, family)).toBe(true);
  });

  test("a column the fresh row no longer has is", () => {
    expect(storedRowIsStale({ ...family, gone: 1 }, family)).toBe(true);
  });

  test("arrays compare by value, so the heartbeat does not rewrite every minute", () => {
    const device = { id: "d1", fingerprint_history: ["a", "b"], last_seen: "1" };
    expect(storedRowIsStale(device, { ...device, fingerprint_history: ["a", "b"] })).toBe(false);
    expect(storedRowIsStale(device, { ...device, fingerprint_history: ["a"] })).toBe(true);
  });

  test("ignored columns do not count", () => {
    const device = { id: "d1", is_kiosk: true, last_seen: "1" };
    expect(storedRowIsStale(device, { ...device, last_seen: "2" }, ["last_seen"])).toBe(false);
    expect(storedRowIsStale({ id: "d1", last_seen: "1" }, device, ["last_seen"])).toBe(true);
  });

  test("no stored row is stale", () => {
    expect(storedRowIsStale(null, family)).toBe(true);
  });
});
