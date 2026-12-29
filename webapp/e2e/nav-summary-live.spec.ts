import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { hasServiceKey } from "./helpers/service-key";
import { createOwnFamily, deleteOwnFamilies } from "./helpers/own-family";
import { dbContainer } from "./whole-database";
import { createAdminClient } from "../src/lib/db/server";
import { readNavSummary } from "../src/lib/nav-summary-read";

/**
 * What GET /api/nav-summary reads (#908), against the real database: the same
 * things the row policies let a screen of the family see, which is not what
 * is in the recycle bin or belongs to somebody who is.
 */
const HAS_STACK = hasServiceKey() && !!(process.env.POSTGREST_URL || process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL);
test.skip(!HAS_STACK && !process.env.FAMILY_CODE, "needs KINBOARD_SERVICE_ROLE_KEY and POSTGREST_URL for a running stack");
test.describe.configure({ mode: "serial" });

const PREFIX = "e2e-nav-summary-live-";
const psql = (sql: string) =>
  execFileSync("docker", ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8" }).trim();

test.afterAll(() => deleteOwnFamilies(PREFIX));

test("counts what the family has, and leaves out the recycle bin and everything of a person in it", async () => {
  const { id: family } = createOwnFamily(PREFIX);
  const person = (name: string) =>
    psql(`INSERT INTO people (family_id, name, is_child, color, birth_date) VALUES ('${family}', '${name}', true, '#56B6E8', '2015-03-04') RETURNING id`).split("\n")[0];
  const empty = await readNavSummary(createAdminClient(), family);
  expect(empty).toMatchObject({ subjects: 0, schedules: 0, creatures: 0, pocketMoneyAccounts: 0, openTasks: 0, repeatingTasks: [], members: [] });

  const [mia, gone] = [person("Mia"), person("Gone")];
  for (const child of [mia, gone]) {
    psql(`INSERT INTO schedules (family_id, person_id, day_of_week, time_slots) VALUES ('${family}', '${child}', 1, '[]')`);
    psql(`INSERT INTO creatures (person_id, family_id, species) VALUES ('${child}', '${family}', 'dragon')`);
    // The account may be there already: a child gets one by itself on some paths.
    psql(`INSERT INTO pocket_money_accounts (family_id, person_id) SELECT '${family}', '${child}' WHERE NOT EXISTS (SELECT 1 FROM pocket_money_accounts WHERE person_id = '${child}')`);
    psql(`INSERT INTO pocket_money_withdrawal_requests (account_id, amount_cents, status) SELECT id, 100, s FROM pocket_money_accounts, unnest(ARRAY['pending','denied']) s WHERE person_id = '${child}'`);
  }
  psql(`INSERT INTO subjects (family_id, name, color) VALUES ('${family}', 'Mathe', '#56B6E8'), ('${family}', 'Weg', '#56B6E8')`);
  psql(`INSERT INTO tickers (family_id, symbol, asset_type) VALUES ('${family}', 'SAP.DE', 'stock')`);
  psql(`INSERT INTO vehicles (family_id, vendor, nickname) VALUES ('${family}', 'tesla', 'Auto')`);
  psql(`INSERT INTO birthdays (family_id, name, date) VALUES ('${family}', 'Oma', '1950-05-06'), ('${family}', 'Weg', '1950-05-06')`);
  psql(`INSERT INTO todos (family_id, title, completed, recurrence) VALUES
    ('${family}', 'Einmal', false, NULL), ('${family}', 'Auch einmal', false, 'once'), ('${family}', 'Erledigt', true, NULL),
    ('${family}', 'Täglich', false, 'daily'), ('${family}', 'Weg', false, NULL)`);
  psql(`DELETE FROM people WHERE id = '${gone}'`);
  psql(`DELETE FROM subjects WHERE family_id = '${family}' AND name = 'Weg'`);
  psql(`DELETE FROM birthdays WHERE family_id = '${family}' AND name = 'Weg'`);
  psql(`DELETE FROM todos WHERE family_id = '${family}' AND title = 'Weg'`);

  const summary = (await readNavSummary(createAdminClient(), family))!;
  expect(summary).toMatchObject({
    subjects: 1,
    schedules: 1,
    creatures: 1,
    tickers: 1,
    vehicles: 1,
    mediaPlayers: 0,
    pocketMoneyAccounts: 1,
    pendingWithdrawals: 1,
    pendingRedemptions: 0,
    openTasks: 2,
  });
  expect(summary.repeatingTasks!.map((task) => task.recurrence)).toEqual(["daily"]);
  expect(summary.birthdays!.map((b) => b.name)).toEqual(["Oma"]);
  expect(summary.members!.map((m) => m.name)).toEqual(["Mia"]);

  // Switched off, a creature stays in the database and its page leaves the navigation.
  psql(`UPDATE creatures SET enabled = false WHERE person_id = '${mia}'`);
  expect((await readNavSummary(createAdminClient(), family))!.creatures).toBe(0);
});
