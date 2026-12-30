import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import en from "../messages/en.json";
import { appProbe } from "./helpers/hook-probe";
import { withTableDb } from "./helpers/table-db";

/**
 * Deleting an uploaded photo removes the file for good — there is no recycle
 * bin for photos. The bin on each thumbnail in Settings → Photos used to
 * delete on one tap, and was a 22 px button shown only on hover, which a
 * touch screen never has.
 */

const db = withTableDb();
const card = readFileSync(join(__dirname, "../src/app/settings/photos/upload-section.tsx"), "utf8");
const grid = card.slice(card.indexOf("photos.map((photo)"), card.indexOf("const STATUS_ICON"));

test("the bin asks first, and only the answer deletes", async () => {
  const photo = { id: "photo-1", thumbnailUrl: "/storage/p1.jpg", url: "/storage/p1.jpg" };
  let photos = [photo];
  db.elsewhere = (url, init) => {
    if (init?.method === "DELETE") photos = [];
    return url.startsWith("/api/photos") ? Response.json({ photos, total: photos.length, totalBytes: 1, nextOffset: null, nextCursor: null }) : Response.json({});
  };
  const app = await appProbe(db);
  const deletes = () => db.outside.filter((r) => r.method === "DELETE").map((r) => r.url);
  try {
    const { UploadSection } = require("../src/app/settings/photos/upload-section") as typeof import("../src/app/settings/photos/upload-section");
    await app.show(createElement(UploadSection), "/settings/photos");
    const bin = () => app.dom.document.querySelector<HTMLElement>('[data-testid="upload-photo-delete"]');
    await app.until(() => !!bin(), "the photo's bin");
    const words = en.settings.photos.upload;
    await app.act(() => bin()!.click());
    await app.until(() => app.text().includes(words.deleteConfirmTitle), "the question");
    expect(app.text()).toContain(words.deleteConfirmBody);
    expect(deletes()).toEqual([]);

    await app.press(en.common.cancel);
    await app.until(() => !app.text().includes(words.deleteConfirmTitle), "the question gone");
    expect(deletes()).toEqual([]);

    await app.act(() => bin()!.click());
    await app.until(() => app.text().includes(words.deleteConfirmTitle));
    await app.press(en.common.delete);
    await app.until(() => deletes().length === 1, "the deletion");
    expect(deletes()[0]).toContain("photo-1");
  } finally {
    await app.close();
  }
});

test("the bin is always visible and at least 44 px", () => {
  const button = grid.slice(grid.indexOf("<button"), grid.indexOf("</button>"));
  expect(button).not.toMatch(/opacity-0|group-hover:/);
  expect(button).toMatch(/\bsize-11\b/);
});

test("the confirmation is in every language", () => {
  for (const lang of ["en", "de", "fr", "zh"]) {
    const bundle = JSON.parse(readFileSync(join(__dirname, "../messages", `${lang}.json`), "utf8"));
    const upload = bundle.settings.photos.upload;
    expect(upload.deleteConfirmTitle, lang).toBeTruthy();
    expect(upload.deleteConfirmBody, lang).toBeTruthy();
  }
});
