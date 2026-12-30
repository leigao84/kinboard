import { test, expect } from "@playwright/test";
import { movedEntry } from "../src/components/media/music-queue";

/** The list hands over its new order, Music Assistant is told which song moved by how many places. */
test("a new order is one song that moved", () => {
  const before = ["a", "b", "c", "d"];
  expect(movedEntry(before, ["b", "c", "a", "d"])).toEqual({ item: "a", shift: 2 });
  expect(movedEntry(before, ["a", "d", "b", "c"])).toEqual({ item: "d", shift: -2 });
  expect(movedEntry(before, before)).toBeNull();
  for (let from = 0; from < before.length; from++)
    for (let to = 0; to < before.length; to++) {
      const after = before.filter((_, i) => i !== from);
      after.splice(to, 0, before[from]);
      const moved = movedEntry(before, after);
      const again = [...before];
      if (moved) {
        const at = again.indexOf(moved.item);
        again.splice(at, 1);
        again.splice(at + moved.shift, 0, moved.item);
      }
      expect(again).toEqual(after);
    }
});
