import { test } from "node:test";
import assert from "node:assert/strict";
import { applyCommand, createState, accountBalance, type State } from "../src/shared/domain.js";
import { type CashGoal } from "../src/shared/portfolio.js";
import { goalProgress } from "../src/shared/goal-progress.js";
import { forecast } from "../src/shared/forecast.js";

const initial = () =>
  createState(
    {
      name: "Synthetic",
      mainBalance: "1000",
      mainCardBalance: "0",
      people: ["Alex"],
      businesses: [{ name: "Synthetic business", owner: "Alex", balance: "500", cardBalance: "0" }],
    },
    "goals",
    "2026-01-01T00:00:00.000Z",
  );
const goal: CashGoal = {
  id: "goal-1",
  bookId: "household",
  name: "Annual costs",
  target: "100.01",
  reserved: "0",
  dueDate: "2026-03-01",
  kind: "goal",
  archived: false,
  notes: "Synthetic fixture",
};
function save(state: State, value: CashGoal) {
  return applyCommand(state, {
    id: `goal-save-${state.revision}`,
    expectedRevision: state.revision,
    type: "portfolio-change",
    payload: { kind: "goal", value },
  });
}
function one(state: State, date = "2026-01-31") {
  return goalProgress(state, date)[0]!;
}

test("inclusive calendar months use exact pennies and round up, including partial and leap months", () => {
  const state = save(initial(), goal);
  assert.equal(one(state).months, 3);
  assert.equal(one(state).monthlyNeeded, 3334n);
  assert.equal(one(state, "2026-03-01").months, 1);
  assert.equal(one(state, "2026-03-01").monthlyNeeded, 10001n);
  const leap = save(state, {
    ...goal,
    dueDate: "2028-02-29",
    target: "999999999999.99",
    reserved: "0.01",
  });
  assert.equal(one(leap, "2027-12-31").monthlyNeeded, 33333333333333n);
  assert.equal(one(leap, "2028-02-29").months, 1);
  assert.throws(() => one(state, "2026-02-30"), /valid date/);
});

test("past, missing, funded, excess earmark and zero targets", () => {
  let state = save(initial(), { ...goal, dueDate: "2026-01-01" });
  assert.equal(one(state).overdue, true);
  assert.equal(one(state).monthlyNeeded, null);
  assert.equal(one(state).months, null);
  state = save(state, { ...goal, dueDate: "" });
  assert.equal(one(state).monthlyNeeded, null);
  state = save(state, { ...goal, dueDate: "2026-01-01", reserved: goal.target });
  assert.equal(one(state).remaining, 0n);
  assert.equal(one(state).overdue, false);
  assert.equal(one(state).monthlyNeeded, 0n);
  state = save(state, { ...goal, target: "0", reserved: "200" });
  assert.equal(one(state).target, 0n);
  assert.equal(one(state).remaining, 0n);
  assert.equal(one(state).monthlyNeeded, 0n);
});

test("every saved edit retains audit snapshots; archive and restore change inclusion only", () => {
  let state = save(initial(), { ...goal, reserved: "10" });
  state = save(state, { ...goal, reserved: "25.01", notes: "Increase allocation" });
  state = save(state, { ...goal, reserved: "20", notes: "Decrease allocation" });
  state = save(state, { ...goal, reserved: "20", notes: "Notes only" });
  state = save(state, { ...goal, reserved: "20", archived: true, notes: "Archive" });
  assert.equal(one(state).activeEarmarked, 0n);
  assert.equal(one(state).monthlyNeeded, null);
  state = save(state, { ...goal, reserved: "20", notes: "Restore" });
  const result = one(state);
  assert.deepEqual(
    result.history.map((h) => h.earmarkChange),
    [1000n, 1501n, -501n, 0n, 0n, 0n],
  );
  assert.deepEqual(
    result.history.map((h) => [h.priorActive, h.currentActive]),
    [
      [0n, 1000n],
      [1000n, 2501n],
      [2501n, 2000n],
      [2000n, 2000n],
      [2000n, 0n],
      [0n, 2000n],
    ],
  );
  assert.equal(result.history[1]!.prior!.reserved, "10");
  assert.equal(result.history[1]!.current.notes, "Increase allocation");
  assert.equal(result.history[3]!.current.notes, "Notes only");
  assert.equal(new Set(result.history.map((h) => h.eventId)).size, 6);
  assert.equal(result.activeEarmarked, 2000n);
});

test("current configuration across books never double-counts history or writes bank postings", () => {
  const original = initial();
  let state = save(original, { ...goal, reserved: "10" });
  state = save(state, { ...goal, reserved: "20" });
  state = save(state, {
    ...goal,
    id: "business-goal",
    bookId: "business-a",
    reserved: "30",
    dueDate: "2099-01-01",
  });
  assert.equal(goalProgress(state, "2025-01-01", "household").length, 1);
  assert.equal(one(state, "2025-01-01").earmarked, 2000n);
  assert.deepEqual(
    goalProgress(state, "2025-01-01").map((p) => p.activeEarmarked),
    [2000n, 3000n],
  );
  const result = forecast(state, { asOf: "2025-01-01", days: 90, scenario: "base" });
  assert.equal(result.household.reserved, 2000n);
  assert.equal(result.business.reserved, 3000n);
  assert.deepEqual(state.entries, original.entries);
  assert.equal(accountBalance(state, "household.bank"), accountBalance(original, "household.bank"));
  const before = JSON.stringify(state);
  goalProgress(state, "2099-01-01");
  assert.equal(JSON.stringify(state), before);
  // Book reassignment is allowed by the existing contract; history stays with the goal.
  state = save(state, { ...goal, bookId: "business-a", reserved: "20" });
  assert.equal(goalProgress(state, "2026-01-31", "household").length, 0);
  assert.equal(one(state).history.at(-1)!.prior!.bookId, "household");
  assert.equal(
    forecast(state, { asOf: "2026-01-31", days: 90, scenario: "base" }).business.reserved,
    5000n,
  );
});

test("edits while archived retain allocation without reducing available cash until restoration", () => {
  let state = save(initial(), { ...goal, reserved: "10", archived: true });
  state = save(state, {
    ...goal,
    reserved: "15",
    archived: true,
    notes: "Adjusted while archived",
  });
  assert.equal(one(state).earmarked, 1500n);
  assert.equal(one(state).activeEarmarked, 0n);
  assert.equal(one(state).history[1]!.earmarkChange, 500n);
  assert.equal(one(state).history[1]!.currentActive, 0n);
  assert.equal(
    forecast(state, { asOf: "2026-01-31", days: 90, scenario: "base" }).household.reserved,
    0n,
  );
  state = save(state, { ...goal, reserved: "15" });
  assert.equal(one(state).history[2]!.earmarkChange, 0n);
  assert.equal(one(state).activeEarmarked, 1500n);
  assert.equal(
    forecast(state, { asOf: "2026-01-31", days: 90, scenario: "base" }).household.reserved,
    1500n,
  );
  assert.deepEqual(goalProgress(initial(), "2026-01-31"), []);
});
