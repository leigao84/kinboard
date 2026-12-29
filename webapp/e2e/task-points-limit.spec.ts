import { test, expect } from "@playwright/test";
import { createListTask, createListTasks, type TaskDb } from "../src/lib/integration-tasks";
import { mayGiveAnyPoints, readTaskPointsLimit, refusedPointsLimit } from "../src/lib/task-points-limit";

/** The limit on a task's points as the API meets it; the rule itself is the database's (task-points-limit-db.spec.ts). */

const refusal = { code: "42501", message: "refused", hint: "task_points_pin", details: "100" };
const refusing = () => {
  const chain = { insert: () => chain, select: () => chain, single: () => chain, then: (done: (r: unknown) => void) => done({ data: null, error: refusal }) };
  return { from: () => chain } as unknown as TaskDb;
};

test("a stored limit that is none is 100", () => {
  expect([0, 250, 10_000].map(readTaskPointsLimit)).toEqual([0, 250, 10_000]);
  for (const odd of [undefined, null, "250", 2.5, -1, 10_001, {}, Number.NaN]) expect(readTaskPointsLimit(odd), String(odd)).toBe(100);
});

test("only the limit's own refusal is taken for one", () => {
  expect(refusedPointsLimit({ ...refusal, details: "20" })).toBe(20);
  for (const other of [null, undefined, { code: "42501" }, { hint: "no_open_turn" }]) expect(refusedPointsLimit(other)).toBeNull();
});

test("the API answers a 400 that names the limit, and in a batch the task", async () => {
  const one = await createListTask(refusing(), "f", { summary: "Garage", points: 500 });
  expect(one).toMatchObject({ status: 400, response: { code: "invalid_request", error: expect.stringContaining("at most 100") } });
  const many = await createListTasks(refusing(), "f", { tasks: [{ summary: "Bins", points: 5 }, { summary: "Garage", points: 500 }] });
  expect(many).toMatchObject({ status: 400, response: { index: 1, error: expect.stringMatching(/^task 2 \("Garage"\).*Nothing was created\.$/) } });
});

test("which tokens are above it: one that books money itself, and a trusted assistant", async () => {
  const asked: string[] = [];
  const trust = (answer: boolean | Error) => async (_f: string, token: string) => {
    asked.push(token);
    if (answer instanceof Error) throw answer;
    return answer;
  };
  const token = (over: object) => ({ scopes: ["tasks:write" as const], assistant: false, familyId: "f", tokenId: "t", ...over });
  const body = { summary: "x", points: 500 };
  expect(await mayGiveAnyPoints(token({}), body, trust(true)), "made by hand").toBe(false);
  expect(await mayGiveAnyPoints(token({ scopes: ["tasks:write", "pocket_money:manage"] }), body, trust(false))).toBe(true);
  expect(asked).toEqual([]);
  expect(await mayGiveAnyPoints(token({ assistant: true }), body, trust(false))).toBe(false);
  expect(await mayGiveAnyPoints(token({ assistant: true }), body, trust(true))).toBe(true);
  expect(await mayGiveAnyPoints(token({ assistant: true }), body, trust(new Error("down")))).toBe(false);
  asked.length = 0;
  expect(await mayGiveAnyPoints(token({ assistant: true }), { summary: "x" }, trust(true)), "nothing to ask for").toBe(false);
  expect(asked).toEqual([]);
});
