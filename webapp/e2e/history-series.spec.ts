import { test, expect } from "@playwright/test";
import { energySeries, powerSeries, widestValue, type ChartLine } from "../src/components/home-assistant/history-series";
import type { EntityHistory } from "../src/types/home-assistant";

/**
 * The rows the power and energy charts draw (history-series.ts): readings in
 * time slots, a silent sensor keeping its last value, power as average or
 * highest reading, energy as growth since the period began.
 */

const START = Date.UTC(2026, 11, 1, 8, 0);
const at = (minute: number) => START + minute * 60_000;
const line = (entityId: string, more: Partial<ChartLine> = {}): ChartLine => ({ entityId, label: entityId, color: "red", ...more });
/** [minute, value] pairs as Home Assistant's history of one entity. */
const history = (entity_id: string, ...points: Array<[number, number]>) =>
  ({ entity_id, history: points.map(([minute, state]) => ({ timestamp: new Date(at(minute)).toISOString(), state })) }) as unknown as EntityHistory;

test.describe("power", () => {
  test("a slot shows the average of its readings, or the highest one", () => {
    const h = [history("p", [0, 100], [2, 300], [6, 50])];
    expect(powerSeries(h, [line("p")], "today")).toEqual([{ timestamp: at(0), p: 200 }, { timestamp: at(5), p: 50 }]);
    expect(powerSeries(h, [line("p")], "today", { aggregation: "max" })[0].p).toBe(300);
  });

  test("a sensor that says nothing in a slot keeps its last value, and starts with its first", () => {
    const rows = powerSeries([history("a", [0, 1], [5, 2], [10, 3]), history("b", [6, 40], [7, 60])], [line("a"), line("b")], "today");
    expect(rows).toEqual([{ timestamp: at(0), a: 1 }, { timestamp: at(5), a: 2, b: 50 }, { timestamp: at(10), a: 3, b: 60 }]);
  });

  test("readings out of order, and of sensors no line draws", () => {
    const rows = powerSeries([history("a", [10, 3], [0, 1]), history("other", [30, 9])], [line("a")], "today");
    expect(rows).toEqual([{ timestamp: at(0), a: 1 }, { timestamp: at(10), a: 3 }]);
  });

  test("grid import is consumption minus solar plus battery, never below 0, from flipped readings where asked", () => {
    const grid = line("grid", { calculated: { type: "grid_import", homeConsumption: "home", solar: "sun", battery: "bat" } });
    const h = [history("home", [0, 500], [5, 500]), history("sun", [0, -200], [5, -900]), history("bat", [0, 50])];
    const rows = powerSeries(h, [grid], "today", { invertIds: ["sun"] });
    expect(rows.map((r) => [r.sun, r.grid])).toEqual([[200, 350], [900, 0]]);
    // The highest of flipped readings, not the flipped highest.
    expect(powerSeries([history("p", [0, -10], [1, -30])], [line("p")], "today", { aggregation: "max", invertIds: ["p"] })[0].p).toBe(30);
  });

  test("the slots grow with the period", () => {
    const h = [history("p", [0, 1], [20, 3], [40, 5])];
    expect(powerSeries(h, [line("p")], "week").map((r) => r.p)).toEqual([2, 5]);
    expect(powerSeries(h, [line("p")], "month").map((r) => r.p)).toEqual([3]);
  });
});

test.describe("energy", () => {
  test("each counter shows its growth since its own first reading", () => {
    const rows = energySeries([history("a", [0, 1000], [10, 1001], [20, 1003]), history("b", [15, 7], [31, 9])], [line("a"), line("b")], "today");
    expect(rows).toEqual([{ timestamp: at(0), a: 1 }, { timestamp: at(15), a: 3, b: 0 }, { timestamp: at(30), a: 3, b: 2 }]);
  });

  test("a counter that was reset shows 0, not a negative amount", () => {
    expect(energySeries([history("a", [0, 50], [15, 2])], [line("a")], "today").map((r) => r.a)).toEqual([0, 0]);
  });
});

test("no readings, no lines: no rows", () => {
  expect(powerSeries([], [line("p")], "today")).toEqual([]);
  expect(energySeries([history("p", [0, 1])], [], "today")).toEqual([]);
  expect(powerSeries([history("p")], [line("p")], "today")).toEqual([]);
});

test("the widest value ignores the sign, the time and, when asked, other columns", () => {
  const rows = [{ timestamp: at(0), a: -1600, b: 20 }, { timestamp: at(5), a: null, b: 30 }];
  expect(widestValue(rows)).toBe(1600);
  expect(widestValue(rows, ["b"])).toBe(30);
});
