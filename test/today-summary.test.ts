import assert from "node:assert/strict";
import { test } from "node:test";
import { applyCommand, createState, type Command, type State } from "../src/shared/domain.js";
import { todaySummary } from "../src/shared/today-summary.js";
import { checksum } from "../src/shared/backup.js";
import { inferMapping } from "../src/shared/csv.js";

const stamp = "2026-01-01T00:00:00.000Z";
function initial(openingDate = "2026-01-01") {
  return createState(
    {
      name: "Synthetic Today",
      openingDate,
      mainBalance: "10.01",
      mainCardBalance: "0",
      people: ["Alex"],
      businesses: [{ name: "Studio", owner: "Alex", balance: "0", cardBalance: "0" }],
    },
    "today-test",
    stamp,
  );
}
function command(state: State, type: Command["type"], payload: unknown) {
  return applyCommand(state, {
    id: `op-${state.revision}`,
    expectedRevision: state.revision,
    type,
    payload,
  } as Command);
}
function recurring(state: State, id: string, nextDate: string, bookId = "household") {
  return command(state, "workspace-change", {
    kind: "recurring",
    value: {
      id,
      bookId,
      personId: "",
      name: id,
      payee: "Synthetic utility",
      amount: "10.02",
      frequency: "monthly",
      nextDate,
      category: "Utilities",
      accountId: `${bookId}.bank`,
      kind: "utilities",
      status: "active",
      notes: "",
    },
  });
}

test("Today cash uses reviewed recurring overrides and omits confirmed paid occurrences until voided", () => {
  let state = recurring(initial(), "bill", "2026-01-02");
  state = command(state, "finance-change", {
    kind: "recurring-metadata",
    value: { id: "bill", expectedCents: "2000", renewalDate: "", cancelBy: "", notes: "" },
  });
  assert.equal(todaySummary(state, "2026-01-01").banks[0]?.projection?.low, -999n);
  assert.equal(todaySummary(state, "2026-01-01").calendar[0]?.cents, 2000n);
  const paymentId = `op-${state.revision}`;
  state = command(state, "personal-expense", {
    date: "2026-01-02",
    amount: "2.01",
    payee: "Synthetic utility",
    category: "Utilities",
    memo: "",
    fundingAccountId: "household.bank",
  });
  state = command(state, "finance-change", {
    kind: "recurring-link",
    value: {
      id: "match",
      templateId: "bill",
      dueDate: "2026-01-02",
      transactionId: paymentId,
      expectedCents: "2000",
    },
  });
  const before = JSON.stringify(state);
  const paid = todaySummary(state, "2026-01-01");
  assert.equal(paid.banks[0]?.projection?.low, 800n);
  assert.equal(paid.calendar.length, 0);
  assert.equal(JSON.stringify(state), before);
  state = command(state, "void", {
    targetId: paymentId,
    reason: "Synthetic correction",
    recordedAt: stamp,
  });
  const released = todaySummary(state, "2026-01-01");
  assert.equal(released.banks[0]?.projection?.low, -999n);
  assert.equal(released.calendar[0]?.cents, 2000n);
});

test("Today includes seven calendar dates across year and leap-day boundaries", () => {
  for (const [from, end] of [
    ["2026-12-29", "2027-01-04"],
    ["2028-02-27", "2028-03-04"],
  ]) {
    let state = recurring(initial(), "first", from!);
    state = recurring(state, "last", end!);
    const result = todaySummary(state, from!);
    assert.equal(result.through, end);
    assert.deepEqual(result.calendar.map((e) => e.sourceId).sort(), ["first", "last"]);
    assert.equal(result.banks[0]?.overdue[0]?.id, "recurring:first");
  }
});

test("account lows retain exact cents and cannot be masked by another book", () => {
  let state = recurring(initial(), "bill", "2026-01-07");
  state = recurring(state, "outside", "2026-01-08");
  const before = JSON.stringify(state);
  const result = todaySummary(state, "2026-01-01", "household");
  assert.equal(result.banks.length, 1);
  assert.equal(result.banks[0]?.recorded, 1001n);
  assert.equal(result.banks[0]?.projection?.low, -1n);
  assert.equal(result.banks[0]?.projection?.lowDate, "2026-01-07");
  assert.deepEqual(
    result.calendar.map((e) => e.sourceId),
    ["bill"],
  );
  assert.equal(todaySummary(state, "2026-01-01").banks.length, 2);
  assert.equal(JSON.stringify(state), before);
});

test("missing destinations and stale assumptions stay explicit and scoped", () => {
  let state = recurring(initial(), "stale", "2025-12-20");
  for (const bookId of ["household", "business-a"]) {
    state = command(state, "portfolio-change", {
      kind: "forecast-event",
      value: {
        id: bookId,
        bookId,
        name: "Unassigned estimate",
        date: "2026-01-03",
        amount: "0.03",
        direction: "out",
        scenario: "base",
        active: true,
      },
    });
  }
  const result = todaySummary(state, "2026-01-01", "household");
  assert.equal(result.unassigned.length, 1);
  assert.equal(result.unassigned[0]?.cents, -3n);
  assert.equal(result.overdue[0]?.id, "recurring:stale");
  assert.equal(result.banks[0]?.projection?.low, 1001n);
  assert(result.attention.some((e) => e.sourceId === "stale"));
  assert(!result.calendar.some((e) => e.sourceId === "stale"));
});

test("future openings, empty scopes and unsupported seven-day windows are explicit", () => {
  const state = initial("2026-02-01");
  assert(todaySummary(state, "2026-01-01").banks.every((a) => !a.ready));
  assert.equal(todaySummary(state, "2026-01-01", "missing").banks.length, 0);
  const result = todaySummary(state, "9999-12-31");
  assert.equal(result.through, null);
  assert.equal(result.banks[0]?.projection, undefined);
  assert.deepEqual(result.calendar, []);
});

test("unresolved bank and card rows retain their batch and account destinations", async () => {
  let state = initial();
  for (const accountId of ["household.bank", "household.card", "business-a.bank"]) {
    const sourceText = `Date,Description,Amount,ID\n2026-01-02,Synthetic,-1.01,${accountId}`;
    state = command(state, "import-file", {
      accountId,
      fileName: "synthetic.csv",
      sourceText,
      sha256: await checksum(new TextEncoder().encode(sourceText)),
      mapping: inferMapping(["Date", "Description", "Amount", "ID"], ","),
      recordedAt: stamp,
    });
  }
  const before = JSON.stringify(state);
  const result = todaySummary(state, "2026-01-01", "household");
  assert.equal(result.unresolved, 2);
  assert.equal(result.banks[0]?.unresolved, 1);
  assert.equal(result.imports.length, 2);
  assert(
    result.attention
      .filter((e) => e.kind === "import")
      .every((e) =>
        result.imports.some((i) => i.batchId === e.sourceId && i.accountId === e.accountId),
      ),
  );
  assert.equal(JSON.stringify(state), before);
});
