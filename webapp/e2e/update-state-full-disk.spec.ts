import { test, expect } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Rig, type Service } from "./helpers/self-update-stub";

/**
 * What an update, a move and an adopt remember between runs must survive a
 * full disk (#905). A write that failed was swallowed and the cut-off copy put
 * in the state file's place: the updater forgot which version it had rolled
 * back and tried it again, with another downtime and another rollback.
 *
 * The file each script writes first is a link to /dev/full here, which
 * refuses every byte like a full disk.
 */

test.skip(!existsSync("/dev/full"), "needs /dev/full");

const NEXT = "ghcr.io/svenger87/tiedenwerk:next";
const STACK: Record<string, Service> = { db: { ref: "supabase/postgres:15.14.1.159" }, webapp: { ref: NEXT } };
const HELD = `held sha256:web9 ${NEXT} 2026-12-20T03:00:00Z`;
const KEPT = `baseline 2026-12-01T00:00:00Z\n${HELD}\n`;
const STATE = `${KEPT}previous webapp sha256:web0 ${NEXT}\n`;

test("the updater keeps its state on a full disk, and finishes the run", () => {
  const r = new Rig({
    stack: STACK,
    containers: { db: { ref: STACK.db.ref, id: "sha256:pg" }, webapp: { ref: NEXT, id: "sha256:web1" } },
    images: { [STACK.db.ref]: "sha256:pg", [NEXT]: "sha256:web1" },
    stateFile: STATE,
  });
  try {
    symlinkSync("/dev/full", `${r.statePath}.tmp`);
    const full = r.run();
    expect(full.status, full.out).toBe(0);
    expect(full.log).toContain("is the disk full?");
    // The refused write takes the link with it, so the run's later writes have
    // room: they drop only the image from before a recreate, as on any run that
    // recreates nothing.
    expect(full.log.split("is the disk full?").length - 1).toBe(1);
    expect(full.state).toBe(KEPT);

    // With room again it writes as before: nothing was recreated, so there is
    // no previous image to remember, and the version is still held back.
    writeFileSync(r.statePath, `${STATE}failures 2\n`);
    const room = r.run();
    expect(room.status, room.out).toBe(0);
    expect(room.log).not.toContain("is the disk full?");
    expect(room.state).toBe(KEPT);
    expect(existsSync(`${r.statePath}.tmp`)).toBe(false);
  } finally {
    r.cleanup();
  }
});

for (const script of ["move-to-aio.sh", "adopt.sh"]) {
  test(`${script} keeps its state on a full disk, and says that it could not write`, () => {
    const set = readFileSync(resolve("docker", script), "utf8").match(/^state_set\(\) \{\n[\s\S]*?\n\}\n/m)![0];
    const dir = mkdtempSync(join(tmpdir(), "state-full-"));
    const state = join(dir, "state");
    const run = (body: string) =>
      spawnSync("bash", ["-c", `set -uo pipefail\nSTATE_DIR="$1"; STATE="$1/state"\nwarn() { echo "warning: $*"; }\nstate_dir() { :; }\n${set}\n${body}`, "_", dir], { encoding: "utf8" });
    try {
      expect(run(`state_set phase starting aio_name kinboard empty ""`).status).toBe(0);
      expect(readFileSync(state, "utf8")).toBe("phase=starting\naio_name=kinboard\nempty=\n");

      const full = run(`ln -s /dev/full "$STATE.tmp.$$"; state_set phase stopped`);
      expect(full.status).toBe(1);
      expect(full.stdout).toContain("is the disk full?");
      expect(readFileSync(state, "utf8")).toBe("phase=starting\naio_name=kinboard\nempty=\n");

      expect(run(`state_set phase "two\nlines" archive ""`).status).toBe(0);
      expect(readFileSync(state, "utf8")).toBe("aio_name=kinboard\nempty=\nphase=two lines\narchive=\n");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
