#!/usr/bin/env node
// 7-shrink.mjs — make freshly captured wiki pictures small.
//
// Rewrites every PNG under docs/wiki/images that differs from git's as a
// palette PNG, in place, where that is smaller. Safe to run twice.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const changed = execFileSync("git", ["-C", root, "ls-files", "-mo", "--exclude-standard", "--deduplicate", "docs/wiki/images"], { encoding: "utf8" })
  .split("\n").filter((f) => /\.png$/i.test(f));

for (const file of changed) {
  const path = resolve(root, file);
  let before;
  try { before = readFileSync(path); } catch { continue; } // deleted
  // Photos on a page need every colour they can get; the dither hides the steps in the background's gradient.
  const after = await sharp(before).png({ palette: true, quality: 95, effort: 10, dither: 1 }).toBuffer();
  if (after.length < before.length) writeFileSync(path, after);
  console.log(`  ${file}: ${Math.round(before.length / 1024)} → ${Math.round(Math.min(before.length, after.length) / 1024)} kB`);
}
