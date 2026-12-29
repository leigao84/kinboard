import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { NextRequest } from "next/server";
import { hasServiceKey } from "./helpers/service-key";
import { lanPeer } from "./helpers/test-peer";
import { createAdminClient } from "../src/lib/db/server";
import { POST as join } from "../src/app/api/session/join/route";

/**
 * A double tap on Join can register a device twice. It must still get in
 * afterwards, as the first of the two. Against a real database; the family is
 * `claude-join-doubled-*` and deleted afterwards.
 */
test.skip(
  !hasServiceKey() || !(process.env.POSTGREST_URL || process.env.SUPABASE_URL),
  "needs KINBOARD_SERVICE_ROLE_KEY and POSTGREST_URL for a running stack",
);

const NAME = `claude-join-doubled-${Date.now()}`;
let family: { id: string; join_code: string } | undefined;

test.afterAll(async () => {
  if (family) await createAdminClient().from("families").delete().eq("id", family.id);
});

test("a device with two entries joins as the first of them", async () => {
  const db = createAdminClient();
  const code = randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase();
  const made = await db.from("families").insert({ name: NAME, join_code: code }).select("id, join_code").single();
  expect(made.error).toBeNull();
  family = made.data as { id: string; join_code: string };
  const row = { family_id: family.id, name: NAME, hardware_id: NAME };
  const second = await db.from("devices").insert({ ...row, created_at: "2026-12-02T10:00:01Z" }).select("id").single();
  const first = await db.from("devices").insert({ ...row, created_at: "2026-12-02T10:00:00Z" }).select("id").single();
  expect([first.error, second.error]).toEqual([null, null]);

  const answer = await join(
    new NextRequest("http://localhost:3000/api/session/join", {
      method: "POST",
      headers: { "content-type": "application/json", ...lanPeer("10.97") },
      body: JSON.stringify({ joinCode: family.join_code, deviceName: NAME, hardwareId: NAME }),
    }),
  );
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body.error)).toBe(200);
  expect(body.device.id).toBe(first.data!.id);
});
