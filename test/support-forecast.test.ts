import assert from "node:assert/strict";
import { canonical } from "../src/shared/validation.js";
import { test } from "node:test";
import {
  applyCommand,
  createState,
  validateState,
  type State,
  type Command,
} from "../src/shared/domain.js";
import { encryptBackup, decryptBackup } from "../src/shared/backup.js";
import { attentionItems, financialCalendar, calendarIcs } from "../src/shared/attention.js";
import {
  blankPlan,
  newCoverage,
  newDependent,
  currentPlan,
  coverageCalendar,
} from "../src/shared/household-plan.js";
import {
  newSupportPlan,
  newAward,
  newChange,
  newFund,
  premiumOptions,
  premiumReviews,
  savedSupport,
  supportHistory,
  validateSupport,
  type SupportPlan,
} from "../src/shared/support-plan.js";
import {
  projectSupport,
  premiumPreview,
  defaultTrial,
  supportCsv,
  supportBaseline,
} from "../src/shared/support-forecast.js";
import { readRoute, routeHref } from "../src/web/routes.js";

const stamp = "2026-01-01T12:00:00.000Z";
function initial() {
  return createState(
    {
      name: "Synthetic reserves",
      mainBalance: "900",
      mainCardBalance: "0",
      people: ["Ari"],
      businesses: [{ name: "Office", owner: "Ari", balance: "700", cardBalance: "0" }],
      openingDate: "2026-01-01",
    },
    "support-check",
    stamp,
  );
}
function command(s: State, type: Command["type"], payload: unknown) {
  return applyCommand(s, {
    id: "operation-" + s.revision,
    type,
    payload,
    expectedRevision: s.revision,
  } as Command);
}
function save(s: State, p: SupportPlan) {
  return command(s, "finance-change", { kind: "support-forecast", value: p });
}
function plan(months = "3") {
  return { ...newSupportPlan("2026-01-31"), months };
}
test("household cash includes scheduled bank flows and goal reserves once, and detects a gap that resolves mid-month", () => {
  let s = initial();
  s = command(s, "portfolio-change", {
    kind: "goal",
    value: {
      id: "floor",
      bookId: "household",
      name: "Buffer",
      target: "500",
      reserved: "100",
      dueDate: "2026-02-17",
      kind: "tax",
      archived: false,
      notes: "",
    },
  });
  s = command(s, "portfolio-change", {
    kind: "forecast-event",
    value: {
      id: "unassigned",
      bookId: "household",
      name: "Extra",
      date: "2026-02-28",
      amount: "140",
      direction: "in",
      scenario: "base",
      active: true,
    },
  });
  s = command(s, "workspace-change", {
    kind: "recurring",
    value: {
      id: "bill",
      bookId: "household",
      personId: "",
      name: "Light",
      payee: "Power",
      amount: "10.01",
      frequency: "monthly",
      nextDate: "2026-02-09",
      category: "Utilities",
      accountId: "household.bank",
      kind: "utilities",
      status: "active",
      notes: "",
    },
  });
  const p = plan("1");
  p.buffer = "50";
  p.account = "household.bank";
  p.changes = [{ ...newChange("care", "2026-02-05"), amount: "805.05", frequency: "once" }];
  const result = projectSupport(s, p);
  assert.equal(result.opening, 80000n);
  assert.equal(result.firstNegative, "2026-02-05");
  assert.equal(result.low, -1506n);
  assert.equal(result.lowDate, "2026-02-09");
  assert.equal(result.needed, 6506n);
  assert.equal(result.available, 12494n);
  assert.equal(result.account?.end, 8494n);
  assert.equal(result.months[0]!.baseAvailable, 92999n);
  assert.equal(result.impact, -80505n);
  assert.equal(
    supportBaseline(s, p.asOf, p.months, p.scenario).bankEvents.filter((e) => !e.accountId).length,
    1,
  );
});
test("approved benefits, date-limited offsets and savings cap at the actual cost across repeated charges", () => {
  const p = plan();
  p.changes = [
    { ...newChange("one", "2026-02-01"), amount: "40", frequency: "weekly", end: "2026-02-28" },
    { ...newChange("two", "2026-03-01"), amount: "95.25" },
  ];
  p.awards = [
    {
      ...newAward("a"),
      use: "offset",
      target: "one",
      start: "2026-02-08",
      amount: "60",
      status: "approved",
    },
    { ...newAward("b"), use: "cash", start: "2026-02-11", amount: "15.10", status: "applied" },
    { ...newAward("c"), status: "closed", use: "cash", amount: "90", start: "2026-01-01" },
    { ...newAward("d"), status: "approved", use: "track", amount: "75" },
  ];
  p.funds = [{ ...newFund("fund", "2026-02-01"), balance: "145.20", floor: "20", limit: "90" }];
  const s = initial(),
    r = projectSupport(s, p);
  assert.deepEqual(
    r.months.map((m) => [m.costs, m.offset, m.draw, m.cashAid, m.change]),
    [
      [16000n, 6000n, 9000n, 0n, -1000n],
      [9525n, 0n, 3520n, 0n, -6005n],
      [9525n, 0n, 0n, 0n, -9525n],
    ],
  );
  assert.equal(r.funds[0]!.exhausted, "2026-03-01");
  assert.equal(r.funds[0]!.remaining, 2000n);
  assert.deepEqual(r.schedules.get("one"), {
    name: "Care and transportation",
    count: 4,
    first: "2026-02-01",
    last: "2026-02-22",
    total: 16000n,
    offset: 6000n,
    draw: 9000n,
  });
  assert.equal(r.schedules.get("two")!.draw, 3520n);
  assert.deepEqual(
    [...r.benefitUse],
    [["a", { count: 2, first: "2026-02-08", last: "2026-02-15", total: 6000n, bills: 3 }]],
  );
  assert.equal(
    projectSupport(s, p, { ...defaultTrial, benefits: "pending" }).available - r.available,
    4530n,
  );
  assert.equal(
    projectSupport(s, p, {
      ...defaultTrial,
      withoutSavings: true,
      benefits: "none",
      extraCost: "20",
    }).impact,
    -41050n,
  );
  assert.equal(projectSupport(s, p).impact, -16530n);
});
test("no unused benefits spill to cash, across months or between people", () => {
  const annual = blankPlan(2026);
  annual.people = [{ ...newDependent("person"), name: "Test alias" }];
  const s = command(initial(), "finance-change", { kind: "household-plan", value: annual });
  const p = plan("2");
  p.changes = [
    {
      ...newChange("visit", "2026-02-05"),
      kind: "living",
      person: "person",
      label: "Private test",
      amount: "70",
    },
    { ...newChange("other", "2026-02-05"), amount: "15" },
  ];
  p.awards = [
    {
      ...newAward("grant"),
      status: "approved",
      use: "offset",
      person: "person",
      target: "visit",
      amount: "200",
      start: "2026-02-01",
      end: "2026-03-04",
    },
  ];
  p.funds = [
    { ...newFund("balance", "2026-02-01"), person: "person", balance: "100", limit: "35" },
  ];
  const r = projectSupport(s, p);
  assert.equal(r.months[0]!.change, -1500n);
  assert.equal(r.months[1]!.change, -5000n);
  assert.equal(projectSupport(s, p, { ...defaultTrial, excluded: ["person"] }).impact, -3000n);
  assert.doesNotMatch(supportCsv(r), /Private test|Test alias|person|grant/);
  assert.equal(supportCsv(r).trim().split("\r\n").length, 3);
  p.awards[0]!.target = "other";
  assert.throws(() => save(s, p), /same person/);
});
test("benefits show the actual share of each bill and distinguish missed dates from fully covered bills", () => {
  const p = plan("1");
  p.changes = [{ ...newChange("visit", "2026-02-15"), amount: "25.10" }];
  p.awards = ["first", "second", "unused", "late"].map((key) => ({
    ...newAward(key),
    status: "approved" as const,
    amount: "20",
    use: "offset" as const,
    target: "visit",
    start: key === "late" ? "2026-02-16" : "2026-02-01",
  }));
  p.awards.push({
    ...newAward("deposit"),
    status: "approved",
    use: "cash",
    amount: "40",
    start: "2026-03-01",
  });
  const r = projectSupport(initial(), p);
  assert.deepEqual(
    [...r.benefitUse].map(([k, u]) => [k, u.total, u.count, u.bills]),
    [
      ["first", 2000n, 1, 1],
      ["second", 510n, 1, 1],
      ["unused", 0n, 0, 1],
      ["late", 0n, 0, 0],
      ["deposit", 0n, 0, 0],
    ],
  );
  assert.equal(r.impact, 0n);
  assert.equal(r.schedules.get("visit")!.offset, 2510n);
  assert.equal(
    projectSupport(initial(), p, { ...defaultTrial, benefits: "none" }).benefitUse.size,
    0,
  );
});
test("savings already at the minimum are unavailable at opening, even before any costs", () => {
  const p = plan();
  p.funds = [{ ...newFund("balance", "2026-03-01"), balance: "25.00", floor: "25", limit: "30" }];
  const s = initial();
  assert.equal(projectSupport(s, p).funds[0]!.exhausted, p.asOf);
  p.changes = [{ ...newChange("visit", "2026-02-05"), amount: "12.75" }];
  const r = projectSupport(s, p);
  assert.equal(r.funds[0]!.exhausted, p.asOf);
  assert.equal(r.funds[0]!.used, 0n);
  assert.equal(r.impact, -3825n);
});
test("tax payments release only the incremental reserve and respect same-day order", () => {
  const p = plan();
  p.changes = [
    { ...newChange("tax", "2026-03-15"), amount: "220.01", kind: "tax", frequency: "once" },
    { ...newChange("set", "2026-02-15"), amount: "100", kind: "reserve" },
  ];
  const r = projectSupport(initial(), p);
  assert.deepEqual(
    r.months.map((m) => [m.available, m.held, m.released]),
    [
      [80000n, 10000n, 0n],
      [67999n, 0n, 20000n],
      [57999n, 10000n, 0n],
    ],
  );
  assert.equal(r.bank, 67999n);
  assert.equal(r.held, 10000n);
});
test("partial months, leap years, anchored month ends and quarterly payments retain the inclusive final day", () => {
  const p = { ...newSupportPlan("2027-12-30"), months: "4" };
  p.changes = [
    { ...newChange("old", "2027-12-30"), frequency: "once", amount: "1" },
    { ...newChange("late", "2027-12-31"), amount: "12", end: "2028-03-31" },
    { ...newChange("seasonal", "2027-10-31"), amount: "20", frequency: "quarterly" },
  ];
  const r = projectSupport(initial(), p);
  assert.deepEqual(
    r.months.flatMap((m) => m.lines.map((l) => l.date)),
    ["2027-12-31", "2028-01-31", "2028-01-31", "2028-02-29", "2028-03-31", "2028-04-30"],
  );
  assert.equal(r.end, "2028-04-30");
  assert.equal(r.impact, -8800n);
});
test("premium previews and change totals count only dates after the balance date, without assuming renewal", () => {
  const annual = blankPlan(2026);
  annual.coverage = [
    {
      ...newCoverage("policy"),
      label: "Test policy",
      status: "enrolled",
      from: "11",
      through: "12",
      paid: "17.65",
    },
  ];
  const state = command(initial(), "finance-change", { kind: "household-plan", value: annual });
  const option = premiumOptions(state)[0]!;
  const p = newSupportPlan("2026-12-01");
  p.premiums = [
    { key: "linked", policy: option.policy, version: option.version, year: 2026, day: "1" },
  ];
  p.changes = [
    { ...newChange("late", "2028-01-01"), amount: "23.45", frequency: "once" },
    { ...newChange("gap", "2026-11-30"), end: "2026-12-24", amount: "9" },
  ];
  const none = projectSupport(state, p);
  assert.equal(none.impact, 0n);
  assert.equal(premiumPreview(option, none).count, 0);
  assert.deepEqual(
    [...none.schedules.values()].map((r) => [r.count, r.first, r.last, r.total]),
    Array(3).fill([0, undefined, undefined, 0n]),
  );
  p.premiums[0]!.day = "31";
  const last = projectSupport(state, p);
  assert.equal(last.impact, -1765n);
  assert.equal(last.schedules.get("linked")!.first, "2026-12-31");
  assert.equal(last.schedules.get("linked")!.count, 1);
  assert.equal(last.schedules.get("linked")!.total, 1765n);
  assert.equal(
    premiumPreview(option, { asOf: "2026-11-30", end: "2026-12-31" }).first,
    "2026-12-01",
  );
  assert.equal(premiumPreview(option, { asOf: "2026-06-30", end: "2026-10-31" }).count, 0);
  assert.equal(
    projectSupport(state, { ...p, asOf: "2026-12-31" }).schedules.get("linked")!.count,
    0,
  );
});
test("linked policies are opt in, restricted to enrolled months and invalidated on correction", () => {
  const annual = blankPlan(2026);
  annual.coverage = [
    {
      ...newCoverage("policy"),
      label: "Test policy",
      status: "enrolled",
      from: "2",
      through: "3",
      paid: "11.52",
    },
  ];
  let s = command(initial(), "finance-change", { kind: "household-plan", value: annual });
  const p = plan();
  assert.equal(projectSupport(s, p).impact, 0n);
  const version = currentPlan(s, 2026)!.version;
  p.premiums = [{ key: "linked", policy: "policy", year: 2026, version, day: "31" }];
  const r = projectSupport(s, p);
  assert.deepEqual(
    r.months.flatMap((m) => m.lines.map((l) => l.date)),
    ["2026-02-28", "2026-03-31"],
  );
  assert.equal(r.impact, -2304n);
  assert.equal(r.schedules.get("linked")!.first, "2026-02-28");
  assert.equal(r.schedules.get("linked")!.last, "2026-03-31");
  assert.throws(
    () => save(s, { ...p, premiums: [...p.premiums, { ...p.premiums[0]!, key: "repeat" }] }),
    /once/,
  );
  s = save(s, p);
  s = command(s, "finance-change", {
    kind: "household-plan",
    value: {
      ...annual,
      beforeVersion: version,
      coverage: [{ ...annual.coverage[0]!, paid: "10" }],
    },
  });
  validateState(s);
  assert.throws(
    () => projectSupport(s, { ...p, beforeVersion: savedSupport(s)!.version }),
    /premium changed/,
  );
  const review = premiumReviews(s, p.premiums)[0]!;
  assert.equal(review.status, "changed");
  assert.equal(review.old!.paid, "11.52");
  assert.equal(review.option!.row.paid, "10");
  const refreshed = {
    ...p,
    beforeVersion: savedSupport(s)!.version,
    premiums: [{ ...review.link, version: review.option!.version }],
  };
  assert.equal(projectSupport(s, refreshed).impact, -2000n);
  assert.equal(projectSupport(s, refreshed).schedules.get("linked")!.first, "2026-02-28");
  const updated = save(s, refreshed);
  validateState(updated);
  assert.equal(supportHistory(updated)[0]!.plan.premiums[0]!.version, version);
});
test("premium review never offers to carry a link to a different recipient or an unavailable period", () => {
  const annual = blankPlan(2026);
  const row = {
    ...newCoverage("ins"),
    status: "enrolled" as const,
    label: "Enrollment",
    paid: "30",
  };
  annual.coverage = [row];
  const s = command(initial(), "finance-change", { kind: "household-plan", value: annual });
  const version = currentPlan(s, 2026)!.version;
  const p = plan("1");
  p.premiums = [{ key: "linked", policy: "ins", year: 2026, version, day: "1" }];
  for (const [coverage, status] of [
    [[{ ...row, person: "person-1" }], "reassigned"],
    [[{ ...row, paid: "" }], "incomplete"],
    [[{ ...row, status: "declined" }], "unavailable"],
    [[], "unavailable"],
    [[row], "current"],
  ] as const) {
    const changed = command(s, "finance-change", {
      kind: "household-plan",
      value: { ...annual, beforeVersion: version, coverage },
    });
    const [review] = premiumReviews(changed, p.premiums);
    assert.equal(review?.status, status);
    assert.deepEqual(review?.old, row);
    if (status === "current") assert.equal(projectSupport(changed, p).impact, -3000n);
    else assert.throws(() => save(changed, p), /premium changed/);
  }
});

test("premium matches compare exact amounts by recipient and clamped due date, keeping both payments", () => {
  const annual = blankPlan(2026);
  annual.people = [{ ...newDependent("alias"), name: "Sample" }];
  annual.coverage = [
    {
      ...newCoverage("ins"),
      person: "alias",
      label: "Enrollment",
      paid: "22.50",
      status: "enrolled",
    },
  ];
  const s = command(initial(), "finance-change", { kind: "household-plan", value: annual });
  const p = plan("2");
  p.premiums = [
    { key: "linked", policy: "ins", year: 2026, version: currentPlan(s, 2026)!.version, day: "31" },
  ];
  const entry = {
    ...newChange("manual", "2026-02-28"),
    person: "alias",
    kind: "premium" as const,
    amount: "22.5",
  };
  p.changes = [
    entry,
    { ...entry, key: "household", person: "" },
    { ...entry, key: "different", amount: "22.51" },
  ];
  const r = projectSupport(s, p);
  assert.deepEqual(r.possibleDuplicates, [
    {
      date: "2026-02-28",
      name: "Health premium",
      existing: "Enrollment",
      amount: 2250n,
      source: "premium",
    },
  ]);
  assert.equal(r.impact, -18002n);
});
test("review dates are neutral, household only, consolidated, and removed when closed", () => {
  const p = plan();
  p.awards = ["x", "y"].map((key) => ({
    ...newAward(key),
    program: "respite" as const,
    review: "2026-04-12",
    amount: "235.70",
  }));
  const s = save(initial(), p);
  const cal = financialCalendar(s, "2026-04-01", "2026-04-30");
  assert.equal(cal.length, 1);
  assert.equal(cal[0]!.kind, "review");
  assert.doesNotMatch(calendarIcs(s.id, cal, stamp), /respite|235|assistance/);
  const count = (s: State, d: string, book = "") =>
    attentionItems(s, d, book).filter((i) => i.kind === "review").length;
  assert.equal(count(s, "2026-04-11"), 0);
  assert.equal(count(s, "2026-04-12"), 1);
  assert.equal(count(s, "2026-04-13", "business-1"), 0);
  const closed = save(s, {
    ...p,
    beforeVersion: savedSupport(s)!.version,
    awards: p.awards.map((a) => ({ ...a, status: "closed" })),
  });
  assert.equal(count(closed, "2026-05-01"), 0);
});
test("support-only events reject stale, duplicate, malformed or orphaned facts and restore without postings", async () => {
  const start = initial(),
    p = plan();
  p.changes = [{ ...newChange("row", "2026-02-01"), amount: "10" }];
  const first = save(start, p);
  assert.deepEqual(first.accounts, start.accounts);
  assert.deepEqual(first.entries, start.entries);
  assert.throws(() => save(first, p), /changed/);
  for (const patch of [
    { months: "61" },
    { buffer: "-1" },
    { account: "business-1.bank" },
    { changes: [p.changes[0], p.changes[0]] },
    { changes: [{ ...p.changes[0], person: "ghost" }] },
    { changes: [{ ...p.changes[0], amount: "" }] },
    { changes: [{ ...p.changes[0], end: "2025-01-01" }] },
    { extra: true },
    { awards: [{ ...newAward("a"), use: "cash", status: "approved" }] },
  ])
    assert.throws(() => validateSupport(start, { ...p, ...patch } as SupportPlan));
  const next = save(first, { ...p, buffer: "20", beforeVersion: savedSupport(first)!.version });
  assert.equal(supportHistory(next).length, 2);
  const pass = "Synthetic support recovery passphrase";
  assert.deepEqual(await decryptBackup(await encryptBackup(next, pass), pass), next);
  const edited = structuredClone(next);
  edited.financeEvents[0]!.value.buffer = "55";
  assert.throws(() => validateState(edited), /identity/);
});
test("support routes keep only known tabs across editions", () => {
  for (const url of ["https://example.test/", "https://example.test/local/"]) {
    const base = new URL(url);
    const route = { page: "support-forecast", supportTab: "benefits" } as const;
    assert.deepEqual(readRoute(new URL(routeHref(route, base), base)), route);
    assert.deepEqual(readRoute(new URL("?page=support-forecast&supportTab=private", base)), {
      page: "support-forecast",
    });
  }
});
test("a delayed approval skips earlier deposits and reductions without deferring or backdating them", () => {
  const s = initial(),
    p = plan();
  p.changes = [{ ...newChange("weekly", "2026-02-04"), amount: "100" }];
  p.awards = [
    { ...newAward("pending"), status: "applied", amount: "70", use: "cash", start: "2026-02-10" },
    {
      ...newAward("reduction"),
      status: "applied",
      amount: "50",
      use: "offset",
      target: "weekly",
      start: "2026-02-01",
    },
  ];
  const trial = projectSupport(s, p, {
    ...defaultTrial,
    benefits: "pending",
    approvalDate: "2026-03-06",
  });
  assert.deepEqual(
    trial.months.map((m) => m.change),
    [-10000n, -3000n, 2000n],
  );
  assert.deepEqual(trial.benefitUse.get("pending"), {
    count: 2,
    first: "2026-03-10",
    last: "2026-04-10",
    total: 14000n,
    bills: 0,
  });
  assert.equal(trial.benefitUse.get("reduction")!.total, 5000n);
  assert.equal(projectSupport(s, p).benefitUse.size, 0);
  assert.equal(projectSupport(s, p).impact, -30000n);
});
test("a matching base amount raises a review without silently omitting either event", () => {
  const s = command(initial(), "portfolio-change", {
    kind: "forecast-event",
    value: {
      id: "bill",
      bookId: "household",
      name: "Power",
      date: "2026-02-05",
      amount: "135",
      direction: "out",
      scenario: "base",
      active: true,
    },
  });
  const p = plan();
  p.changes = [{ ...newChange("bill", "2026-02-05"), amount: "135", label: "Estimate" }];
  const r = projectSupport(s, p);
  assert.deepEqual(r.possibleDuplicates, [
    { date: "2026-02-05", name: "Estimate", existing: "Power", amount: 13500n, source: "base" },
  ]);
  assert.equal(r.available, 36000n);
});

test("overlapping aliases with a linked person suppress cash totals and forecast links while existing records replay", async () => {
  const annual = blankPlan(2026);
  const person = { ...newDependent("dependent"), member: "person-1", name: "Participant" };
  annual.people = [person];
  const row = {
    ...newCoverage("original"),
    status: "enrolled" as const,
    kind: "individual" as const,
    label: "Private",
    paid: "10",
    person: person.key,
    through: "2",
  };
  annual.coverage = [
    row,
    { ...row, key: "different", label: "Dental", person: person.member, from: "2", through: "3" },
  ];
  const initialPlan = command(initial(), "finance-change", {
    kind: "household-plan",
    value: annual,
  });
  const p = plan();
  p.premiums = annual.coverage.map((c) => ({
    key: c.key,
    policy: c.key,
    year: 2026,
    version: currentPlan(initialPlan, 2026)!.version,
    day: "10",
  }));
  assert.equal(projectSupport(initialPlan, p).impact, -3000n);
  const previous = save(initialPlan, p);
  // Reproduce a pre-fix forecast with the same linked policy under both references.
  const old = structuredClone(previous);
  (old.financeEvents[0]!.value.coverage as typeof annual.coverage)[1]!.label = "Private";
  const event = old.financeEvents[0]!;
  old.operations.find((o) => o.id === event.id)!.fingerprint = canonical({
    type: "finance-change",
    payload: { kind: event.type, value: event.value },
  });
  const recovered = await decryptBackup(
    await encryptBackup(old, "older premium records"),
    "older premium records",
  );
  const calendar = coverageCalendar(currentPlan(recovered, 2026)!.plan);
  assert.equal(calendar[0]!.paid, 1000n);
  assert.equal(calendar[1]!.paid, null);
  assert.equal(calendar[2]!.paid, 1000n);
  const next = { ...p, beforeVersion: savedSupport(recovered)!.version };
  assert.throws(() => projectSupport(recovered, next), /linked premium changed/);
  assert.throws(() => save(recovered, next), /linked premium changed/);
  assert.equal(projectSupport(recovered, { ...next, premiums: [] }).impact, 0n);
});
