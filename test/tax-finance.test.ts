import { blankTrust, rentalShares } from "../src/shared/trust-rentals.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyCommand,
  createState,
  validateState,
  accountBalance,
  type State,
  type Command,
} from "../src/shared/domain.js";
import { encryptBackup, decryptBackup, makeReceipt } from "../src/shared/backup.js";
import { canonical } from "../src/shared/validation.js";
import { parseCsv } from "../src/shared/csv.js";
import { workspaceData, type IntakeItem } from "../src/shared/workspace.js";
import { TAX_REFERENCES } from "../src/shared/tax-references.js";
import {
  taxRows,
  taxVersion,
  taxContextVersion,
  taxSourceAmount,
  taxPaymentSourceAmount,
  taxSourceFingerprint,
  taxSourceStale,
  taxEvidenceContext,
  taxEvidenceStale,
  taxWorkpaperSummary,
  taxPreparationIssues,
  taxPreparationSnapshot,
  taxWorkpapersCsv,
  taxPaymentsCsv,
  type TaxKind,
  type TaxValues,
  type TaxActivity,
  type TaxWorkpaper,
  type TaxPayment,
} from "../src/shared/tax-finance.js";

function initial(businesses = 4) {
  return createState(
    {
      name: "Synthetic tax household",

      people: ["Alex", "Riley"],
      businesses: Array.from({ length: businesses }, (_, i) => ({
        name: `Business ${i + 1}`,
        owner: "Alex",
        balance: "1000",
        cardBalance: "0",
      })),
      mainBalance: "2000",
      mainCardBalance: "0",
      openingDate: "2026-01-01",
    },
    "tax-test",
    "2026-01-01T00:00:00.000Z",
  );
}
function post(s: State, id: string, type: Command["type"], payload: unknown) {
  return applyCommand(s, { id, expectedRevision: s.revision, type, payload } as Command);
}
function change<K extends TaxKind>(s: State, kind: K, value: TaxValues[K]) {
  return post(s, `change-${s.revision}`, "finance-change", { kind, value });
}
const common = (id: string) => ({
  id,
  beforeVersion: null,
  notes: "Synthetic supporting explanation",
  sourceItemId: "",
});
function withYear(s = initial(), year = 2026, id = "year") {
  return change(s, "tax-year", {
    ...common(id),
    year,
    filingStatus: "joint",
    personIds: workspaceData(s).people.map((p) => p.id),
    residency: "full-year-mo",
  });
}
function activity(s: State, id = "rental", kind: TaxActivity["kind"] = "rental"): TaxActivity {
  return {
    ...common(id),
    yearId: "year",
    kind,
    name: kind === "rental" ? "Oak rental" : "Studio",
    personId: workspaceData(s).people[0]!.id,
    bookId: kind === "business" ? "business-a" : "",
    classification: kind === "business" ? "sole-proprietor" : "direct-property",
    location: "Synthetic address",
    ownership: "Household title; reporting treatment reviewed",
    availableDate: "2020-01-01",
    rentalDays: 365,
    personalDays: 0,
    priorDepreciationCents: "120000",
    suspendedLossCents: "0",
    archived: false,
  };
}
function withActivity(s = withYear(), id = "rental", kind: TaxActivity["kind"] = "rental") {
  return change(s, "tax-activity", activity(s, id, kind));
}
function line(s: State, overrides: Partial<TaxWorkpaper> = {}): TaxWorkpaper {
  const v: TaxWorkpaper = {
    ...common(`line-${s.revision}`),
    activityId: "rental",
    contextVersion: "",
    line: "repairs",
    amountCents: "4000",
    transactionId: "",
    sourceBookId: "",
    sourceFingerprint: "",
    status: "reviewed",
    ...overrides,
  };
  return { ...v, contextVersion: taxContextVersion(s, v) };
}
function payment(s: State, overrides: Partial<TaxPayment> = {}): TaxPayment {
  const v: TaxPayment = {
    ...common(`payment-${s.revision}`),
    yearId: "year",
    contextVersion: "",
    jurisdiction: "federal",
    kind: "estimated",
    date: "2027-01-15",
    amountCents: "10000",
    period: "Fourth installment",
    confirmation: "TEST-1",
    transactionId: "",
    sourceBookId: "",
    sourceFingerprint: "",
    status: "reviewed",
    ...overrides,
  };
  return { ...v, contextVersion: taxContextVersion(s, v) };
}
function linked(s: State, transactionId: string, sourceBookId = "household") {
  return { transactionId, sourceBookId, sourceFingerprint: taxSourceFingerprint(s, transactionId) };
}
function expense(s: State, id = "expense", date = "2026-06-01", amount = "100") {
  return post(s, id, "personal-expense", {
    date,
    amount,
    payee: "Synthetic vendor",
    category: "Other personal expense",
    memo: "",
    fundingAccountId: "household.bank",
  });
}
function voided(s: State, targetId: string) {
  return post(s, `void-${targetId}`, "void", {
    targetId,
    reason: "Synthetic correction",
    recordedAt: "2026-10-24T12:00:00.000Z",
  });
}
function inbox(s: State, id: string, transactionId = ""): State {
  const value: IntakeItem = {
    id,
    title: `Evidence ${id}`,
    text: "Synthetic source note",
    kind: "other",
    bookId: "",
    personId: "",
    documents: [],
    status: "new",
    transactionIds: transactionId ? [transactionId] : [],
    recordedAt: "2026-10-24T12:00:00.000Z",
  };
  return post(s, `add-${id}`, "workspace-change", { kind: "intake", value });
}
function updateInbox(s: State, itemId: string, update: Partial<IntakeItem>) {
  const item = workspaceData(s).inbox.find((i) => i.id === itemId)!;
  return post(s, `update-inbox-${s.revision}`, "workspace-change", {
    kind: "intake",
    value: { ...item, ...update },
  });
}

test("tax reviews detect edited notes, documents and instructions using retained audit order", () => {
  let s = inbox(withActivity(), "evidence");
  const record = line(s, { id: "reviewed-line", sourceItemId: "evidence" });
  s = change(s, "tax-workpaper", record);
  const baseline = taxEvidenceContext(s, "tax-workpaper", record);
  assert.equal(taxSourceStale(s, record), false);
  // Filing status, transaction links and prepared drafts do not change source content.
  s = updateInbox(s, "evidence", { status: "reviewed" });
  s = inbox(s, "unrelated");
  assert.deepEqual(taxEvidenceContext(s, "tax-workpaper", record), baseline);
  assert.equal(taxSourceStale(s, record), false);
  s = updateInbox(s, "evidence", { text: "Corrected: only $30 applies to this rental." });
  assert.equal(taxSourceStale(s, record), true);
  assert.equal(taxWorkpaperSummary(s, "rental").needsReview, 1);
  assert.equal(taxWorkpaperSummary(s, "rental").expense, 4000n);
  assert.equal(taxPreparationSnapshot(s, "year", "").lines[0]!.sourceChanged, true);
  assert.deepEqual(validateState(s), s);
  // A second reviewed line saved after the change uses the new evidence baseline.
  s = change(s, "tax-workpaper", line(s, { id: "later-line", sourceItemId: "evidence" }));
  assert.equal(taxSourceStale(s, taxRows(s, "tax-workpaper")[1]!), false);
  s = change(s, "tax-workpaper", {
    ...record,
    beforeVersion: taxVersion(s, "tax-workpaper", record.id),
    amountCents: "3000",
  });
  assert.equal(taxWorkpaperSummary(s, "rental").needsReview, 0);
  const reviewed = taxRows(s, "tax-workpaper")[0]!;
  for (const update of [
    {
      documents: [
        {
          id: "a".repeat(64),
          name: "corrected-statement.pdf",
          type: "application/pdf",
          size: 12,
          sha256: "a".repeat(64),
          location: "server" as const,
          storageKey: "a".repeat(64),
        },
      ],
    },
    {
      instructions: {
        text: "Use the corrected statement",
        revisionMode: "suggest" as const,
        targetIds: [],
      },
    },
  ]) {
    const changed = updateInbox(s, "evidence", update);
    assert.equal(taxSourceStale(changed, reviewed), true);
    assert.deepEqual(validateState(changed), changed);
  }
});

test("parent evidence affects existing reviews but a later review captures the current evidence", () => {
  let s = inbox(inbox(withActivity(), "profile-evidence"), "property-evidence");
  const year = taxRows(s, "tax-year")[0]!;
  s = change(s, "tax-year", {
    ...year,
    beforeVersion: taxVersion(s, "tax-year", year.id),
    sourceItemId: "profile-evidence",
  });
  const property = taxRows(s, "tax-activity")[0]!;
  s = change(s, "tax-activity", {
    ...property,
    beforeVersion: taxVersion(s, "tax-activity", property.id),
    sourceItemId: "property-evidence",
  });
  s = change(s, "tax-workpaper", line(s));
  s = change(s, "tax-payment", payment(s));
  const w = taxRows(s, "tax-workpaper")[0]!,
    p = taxRows(s, "tax-payment")[0]!;
  const propertyChanged = updateInbox(s, "property-evidence", {
    text: "Ownership facts corrected.",
  });
  assert.equal(taxSourceStale(propertyChanged, w), true);
  assert.equal(taxSourceStale(propertyChanged, p), false);
  assert.match(
    taxPreparationIssues(propertyChanged, "year").join(" "),
    /supporting evidence changed/,
  );
  s = updateInbox(s, "profile-evidence", { text: "Residency information corrected." });
  assert.equal(taxEvidenceStale(s, "tax-year", taxRows(s, "tax-year")[0]!), true);
  assert.equal(taxSourceStale(s, w), true);
  assert.equal(taxSourceStale(s, p), true);
  s = change(s, "tax-payment", {
    ...p,
    beforeVersion: taxVersion(s, "tax-payment", p.id),
  });
  assert.equal(taxSourceStale(s, taxRows(s, "tax-payment")[0]!), false);
  assert.equal(taxSourceStale(s, w), true);
  assert.deepEqual(validateState(s), s);
});

test("tax metadata supports zero or four businesses without adding financial postings", () => {
  for (const count of [0, 4]) {
    const start = initial(count);
    let s = withActivity(withYear(start));
    s = change(s, "tax-workpaper", line(s));
    s = change(s, "tax-workpaper", line(s, { line: "depreciation", amountCents: "10001" }));
    s = change(s, "tax-payment", payment(s));
    assert.deepEqual(s.accounts, start.accounts);
    assert.deepEqual(s.entries, start.entries);
    assert.equal(accountBalance(s, "household.bank"), 200000n);
    assert.equal(taxWorkpaperSummary(s, "rental").expense, 14001n);
    assert.equal(taxWorkpaperSummary(s, "rental").net, -14001n);
    assert.deepEqual(validateState(s), s);
  }
});

test("linked allocations use each book's mixed-purchase share and reserve it across activities", () => {
  let s = withActivity();
  s = withActivity(s, "studio", "business");
  s = post(s, "mixed", "purchase", {
    bookId: "business-a",
    date: "2026-03-01",
    payee: "Synthetic supplier",
    category: "Supplies",
    total: "100.01",
    businessPercent: "60",
    memo: "",
    fundingAccountId: "household.bank",
  });
  assert.equal(taxSourceAmount(s, "mixed", "household", "expense"), 4000n);
  assert.equal(taxSourceAmount(s, "mixed", "business-a", "expense"), 6001n);
  s = change(s, "tax-workpaper", line(s, { ...linked(s, "mixed"), amountCents: "4000" }));
  s = change(
    s,
    "tax-workpaper",
    line(s, {
      ...linked(s, "mixed", "business-a"),
      activityId: "studio",
      line: "business-costs",
      amountCents: "6001",
    }),
  );
  s = withActivity(s, "second-rental");
  const before = canonical(s);
  assert.throws(
    () =>
      change(
        s,
        "tax-workpaper",
        line(s, { ...linked(s, "mixed"), activityId: "second-rental", amountCents: "1" }),
      ),
    /already allocated/,
  );
  assert.equal(canonical(s), before);
  assert.throws(
    () =>
      change(
        s,
        "tax-workpaper",
        line(s, {
          ...linked(s, "mixed"),
          activityId: "studio",
          line: "business-costs",
          amountCents: "1",
        }),
      ),
    /activity's book/,
  );
  assert.deepEqual(validateState(s), s);
});

test("expense returns retain their negative direction and exact source capacity", () => {
  let s = expense(withActivity());
  s = post(s, "return", "finance-change", {
    kind: "refund",
    value: {
      id: "return",
      targetId: "expense",
      date: "2026-07-01",
      amount: "20.01",
      accountId: "household.bank",
      reason: "Synthetic return",
    },
  });
  assert.equal(taxSourceAmount(s, "return", "household", "expense"), -2001n);
  s = change(s, "tax-workpaper", line(s, { ...linked(s, "expense"), amountCents: "10000" }));
  s = change(s, "tax-workpaper", line(s, { ...linked(s, "return"), amountCents: "-2001" }));
  assert.equal(taxWorkpaperSummary(s, "rental").expense, 7999n);
  assert.throws(
    () => change(s, "tax-workpaper", line(s, { ...linked(s, "return"), amountCents: "1" })),
    /same direction/,
  );
  assert.deepEqual(validateState(s), s);
});

test("captured versions block stale record and parent edits while unrelated changes are safe", () => {
  let s = withActivity();
  const original = line(s, { id: "review" });
  s = change(s, "tax-workpaper", original);
  const draft = {
    ...original,
    beforeVersion: taxVersion(s, "tax-workpaper", original.id),
    amountCents: "5000",
  };
  s = expense(s);
  s = change(s, "tax-workpaper", draft);
  assert.throws(() => change(s, "tax-workpaper", draft), /record changed/);
  const fresh = { ...draft, beforeVersion: taxVersion(s, "tax-workpaper", draft.id) };
  const a = taxRows(s, "tax-activity")[0]!;
  s = change(s, "tax-activity", {
    ...a,
    beforeVersion: taxVersion(s, "tax-activity", a.id),
    ownership: "Updated title research",
  });
  assert.equal(taxSourceStale(s, fresh), true);
  assert.throws(() => change(s, "tax-workpaper", fresh), /profile or activity changed/);
  assert.match(taxPreparationIssues(s, "year").join(" "), /need review/);
  s = change(s, "tax-workpaper", { ...fresh, contextVersion: taxContextVersion(s, fresh) });
  const p = payment(s);
  const y = taxRows(s, "tax-year")[0]!;
  s = change(s, "tax-year", {
    ...y,
    beforeVersion: taxVersion(s, "tax-year", y.id),
    notes: "Updated annual facts",
  });
  assert.throws(() => change(s, "tax-payment", p), /profile or activity changed/);
  assert.deepEqual(validateState(s), s);
});

test("voided sources flag review and can be excluded without losing their audited association", () => {
  let s = expense(withActivity());
  s = change(
    s,
    "tax-workpaper",
    line(s, { id: "review", ...linked(s, "expense"), amountCents: "10000" }),
  );
  s = voided(s, "expense");
  const saved = taxRows(s, "tax-workpaper")[0]!;
  assert.equal(taxSourceStale(s, saved), true);
  assert.equal(taxWorkpaperSummary(s, "rental").needsReview, 1);
  assert.throws(
    () =>
      change(s, "tax-workpaper", {
        ...saved,
        beforeVersion: taxVersion(s, "tax-workpaper", saved.id),
      }),
    /active transaction/,
  );
  s = change(s, "tax-workpaper", {
    ...saved,
    beforeVersion: taxVersion(s, "tax-workpaper", saved.id),
    status: "excluded",
  });
  assert.equal(taxRows(s, "tax-workpaper")[0]!.transactionId, "expense");
  assert.equal(taxWorkpaperSummary(s, "rental").expense, 0n);
  assert.deepEqual(validateState(s), s);
});

test("payment dates are independent of the tax year and bank allocations cannot be reused", () => {
  let s = expense(withYear(), "payment-source", "2027-01-15");
  const cash = s.entries;
  assert.equal(taxPaymentSourceAmount(s, "payment-source", "household", false), 10000n);
  s = change(s, "tax-payment", payment(s, { ...linked(s, "payment-source"), amountCents: "6000" }));
  s = withYear(s, 2027, "next-year");
  assert.throws(
    () =>
      change(
        s,
        "tax-payment",
        payment(s, {
          ...linked(s, "payment-source"),
          yearId: "next-year",
          jurisdiction: "missouri",
          amountCents: "4001",
        }),
      ),
    /exceed/,
  );
  s = change(
    s,
    "tax-payment",
    payment(s, {
      ...linked(s, "payment-source"),
      yearId: "next-year",
      jurisdiction: "missouri",
      amountCents: "4000",
    }),
  );
  assert.throws(
    () => change(s, "tax-payment", payment(s, { ...linked(s, "payment-source"), kind: "refund" })),
    /exceed/,
  );
  assert.throws(
    () => change(s, "tax-payment", payment(s, { ...linked(s, "payment-source"), kind: "credit" })),
    /no new bank/,
  );
  assert.throws(
    () =>
      change(s, "tax-payment", payment(s, { ...linked(s, "payment-source"), date: "2027-01-16" })),
    /transaction's date/,
  );
  s = change(s, "tax-payment", payment(s, { kind: "credit" }));
  assert.deepEqual(s.entries, cash);
  assert.deepEqual(validateState(s), s);
});

test("profiles and property inputs preserve unknowns, constrain membership, and validate leap-year use", () => {
  let s = withYear(initial(0));
  const a = activity(s);
  s = change(s, "tax-activity", {
    ...a,
    rentalDays: null,
    personalDays: null,
    priorDepreciationCents: null,
    suspendedLossCents: null,
  });
  assert.match(taxPreparationIssues(s, "year").join(" "), /Unknown is not zero/);
  const saved = taxRows(s, "tax-activity")[0]!;
  assert.throws(
    () =>
      change(s, "tax-activity", {
        ...saved,
        beforeVersion: taxVersion(s, "tax-activity", saved.id),
        rentalDays: 365,
        personalDays: 1,
      }),
    /cannot exceed/,
  );
  assert.throws(
    () =>
      change(s, "tax-activity", {
        ...a,
        id: "bad-business",
        kind: "business",
        classification: "sole-proprietor",
      }),
    /business book/,
  );
  assert.throws(() => change(s, "tax-workpaper", line(s, { line: "receipts" })), /this activity/);
  assert.throws(
    () => change(s, "tax-workpaper", line(s, { notes: "" })),
    /evidence or an explanation/,
  );
  const y = taxRows(s, "tax-year")[0]!;
  assert.throws(
    () =>
      change(s, "tax-year", {
        ...y,
        beforeVersion: taxVersion(s, "tax-year", y.id),
        personIds: [y.personIds[1]!],
        filingStatus: "single",
      }),
    /people associated/,
  );
  assert.throws(() => withYear(s, 2026, "duplicate-year"), /already exists/);
  let leap = withYear(initial(0), 2028);
  leap = change(leap, "tax-activity", { ...activity(leap), rentalDays: 366 });
  assert.deepEqual(validateState(leap), leap);
});

test("archival keeps totals and review gaps; draft exclusion releases linked capacity", () => {
  let s = expense(withActivity());
  s = change(
    s,
    "tax-workpaper",
    line(s, { id: "draft", ...linked(s, "expense"), amountCents: "10000", status: "draft" }),
  );
  const a = taxRows(s, "tax-activity")[0]!;
  s = change(s, "tax-activity", {
    ...a,
    archived: true,
    beforeVersion: taxVersion(s, "tax-activity", a.id),
  });
  assert.equal(taxWorkpaperSummary(s, a.id).expense, 10000n);
  assert.match(taxPreparationIssues(s, "year").join(" "), /need review/);
  assert.throws(() => change(s, "tax-workpaper", line(s)), /Restore this activity/);
  const w = taxRows(s, "tax-workpaper")[0]!;
  s = change(
    s,
    "tax-workpaper",
    line(s, { ...w, beforeVersion: taxVersion(s, "tax-workpaper", w.id), status: "excluded" }),
  );
  s = withActivity(s, "replacement");
  s = change(
    s,
    "tax-workpaper",
    line(s, { activityId: "replacement", ...linked(s, "expense"), amountCents: "10000" }),
  );
  assert.deepEqual(validateState(s), s);
});

test("snapshots retain earlier evidence and source links; CSVs escape formulas and preserve signed cents", () => {
  let s = inbox(inbox(expense(withActivity()), "earlier"), "later");
  s = change(
    s,
    "tax-workpaper",
    line(s, {
      id: "evidence-line",
      sourceItemId: "earlier",
      ...linked(s, "expense"),
      notes: "=SUM(A1:A9)",
      amountCents: "10000",
    }),
  );
  const frozen = JSON.stringify(taxPreparationSnapshot(s, "year", "2026-10-24T12:00:00.000Z"));
  const w = taxRows(s, "tax-workpaper")[0]!;
  s = change(
    s,
    "tax-workpaper",
    line(s, {
      ...w,
      beforeVersion: taxVersion(s, "tax-workpaper", w.id),
      transactionId: "",
      sourceBookId: "",
      sourceFingerprint: "",
      sourceItemId: "later",
      notes: "+manual adjustment",
      amountCents: "-201",
    }),
  );
  const snapshot = taxPreparationSnapshot(s, "year", "2026-10-24T13:00:00.000Z");
  assert.deepEqual(
    snapshot.evidence.map((i) => i.id),
    ["earlier", "later"],
  );
  assert.equal(snapshot.evidenceHistory.length, 2);
  assert.equal(snapshot.sources[0]!.id, "expense");
  assert.equal(JSON.parse(frozen).lines[0].amountCents, "10000");
  assert.equal(snapshot.lines[0]!.amountCents, "-201");
  assert.match(taxWorkpapersCsv(s, "year"), /"-2.01"/);
  assert.match(taxWorkpapersCsv(s, "year"), /"'\+manual adjustment"/);
  assert.deepEqual(validateState(s), s);
});

test("snapshots include transaction-associated evidence, inline receipt metadata and source reversals", async () => {
  const receipt = await makeReceipt(
    new File(["Synthetic tax source"], "repair.txt", { type: "text/plain" }),
    "inline-source",
  );
  let s = post(withActivity(), "expense", "personal-expense", {
    date: "2026-06-01",
    amount: "100",
    payee: "Synthetic vendor",
    category: "Other personal expense",
    memo: "",
    fundingAccountId: "household.bank",
    receipt,
  });
  s = inbox(s, "associated", "expense");
  s = change(s, "tax-workpaper", line(s, { ...linked(s, "expense"), amountCents: "10000" }));
  s = voided(s, "expense");
  const snapshot = taxPreparationSnapshot(s, "year", "2026-10-24T12:00:00.000Z");
  assert.equal(snapshot.evidence[0]!.id, "associated");
  assert.equal(snapshot.receipts[0]!.sha256, receipt.sha256);
  assert.equal(Object.hasOwn(snapshot.receipts[0]!, "data"), false);
  assert.equal(snapshot.sourceVoids[0]!.targetId, "expense");
  assert.ok(snapshot.entries.some((e) => e.kind === "void"));
  assert.deepEqual(validateState(s), s);
});

test("handoffs resolve scoped member, book and account identities and retain review chronology", () => {
  let s = inbox(expense(withActivity()), "source");
  s = change(
    s,
    "tax-workpaper",
    line(s, {
      ...linked(s, "expense"),
      sourceItemId: "source",
      amountCents: "10000",
    }),
  );
  const person = workspaceData(s).people[0]!;
  s = post(s, "archive-person", "workspace-change", {
    kind: "person",
    value: { ...person, archived: true },
  });
  s = updateInbox(s, "source", { text: "Later evidence correction" });
  const snapshot = taxPreparationSnapshot(s, "year", "");
  assert.equal(snapshot.people.find((p) => p.id === person.id)?.name, "Alex");
  assert.equal(snapshot.people.find((p) => p.id === person.id)?.archived, true);
  assert.deepEqual(
    snapshot.books.map((b) => b.id),
    ["household"],
  );
  assert.ok(snapshot.accounts.some((a) => a.id === "household.bank"));
  assert.ok(snapshot.accounts.every((a) => a.bookId === "household"));
  const saved = snapshot.history.find((e) => e.type === "tax-workpaper")!;
  const evidence = snapshot.evidenceHistory;
  assert.ok(evidence[0]!.operationIndex! < saved.operationIndex!);
  assert.ok(evidence[1]!.operationIndex! > saved.operationIndex!);
  assert.match(taxWorkpapersCsv(s, "year"), /"Alex","[^"]+","Synthetic tax household"/);
  assert.equal(snapshot.lines[0]!.sourceChanged, true);
  assert.deepEqual(validateState(s), s);
});

test("payment CSV preserves year, timing, statuses, evidence and formula-safe text", () => {
  let s = inbox(expense(withActivity(), "payment-bank", "2027-01-15", "250.01"), "confirmation");
  s = change(
    s,
    "tax-payment",
    payment(s, {
      id: "federal-payment",
      ...linked(s, "payment-bank"),
      amountCents: "20000",
      period: "Fourth installment",
      confirmation: "=unsafe",
      sourceItemId: "confirmation",
      notes: 'Includes a "quoted" reference\nand explanation.',
    }),
  );
  s = change(
    s,
    "tax-payment",
    payment(s, {
      id: "state-payment",
      ...linked(s, "payment-bank"),
      jurisdiction: "missouri",
      amountCents: "5001",
      status: "draft",
    }),
  );
  s = change(
    s,
    "tax-payment",
    payment(s, {
      id: "retained-credit",
      kind: "credit",
      amountCents: "1234",
      status: "excluded",
    }),
  );
  s = updateInbox(s, "confirmation", { text: "Corrected confirmation" });
  const csv = taxPaymentsCsv(s, "year");
  assert.match(
    csv,
    /"2026","2027-01-15","U.S. federal","Estimated payment","Fourth installment","200.00","reviewed","yes","'=unsafe"/,
  );
  assert.match(csv, /"Missouri","Estimated payment","Fourth installment","50.01","draft","no"/);
  assert.match(csv, /"Prior-year overpayment applied","Fourth installment","12.34","excluded"/);
  assert.match(csv, /"household","Synthetic tax household","confirmation"/);
  assert.match(csv, /Includes a ""quoted"" reference\nand explanation/);
  assert.equal(csv.split('"Payment ID"').length, 2);
  const rows = parseCsv(csv, ",");
  assert.equal(rows.length, 4);
  assert.ok(rows.every((r) => r.length === 15));
  assert.equal(rows[1]![13], 'Includes a "quoted" reference\nand explanation.');
  assert.deepEqual(validateState(s), s);
});

test("tax records require the current schema and survive encrypted recovery", async () => {
  const original = initial();
  let s = withActivity(withYear(original));
  s = change(s, "tax-workpaper", line(s));
  assert.throws(() => validateState({ ...s, schemaVersion: 13 }), /Unsupported/);
  const restored = await decryptBackup(
    await encryptBackup(s, "synthetic tax passphrase"),
    "synthetic tax passphrase",
  );
  assert.deepEqual(restored, s);
});

test("recovery independently rejects crafted over-allocation and stale tax context", () => {
  let s = expense(withActivity());
  s = change(s, "tax-workpaper", line(s, { ...linked(s, "expense"), amountCents: "10000" }));
  for (const edit of [{ amountCents: "10001" }, { contextVersion: "stale" }]) {
    const bad = structuredClone(s),
      event = bad.financeEvents[bad.financeEvents.length - 1]!;
    Object.assign(event.value, edit);
    bad.operations.find((o) => o.id === event.id)!.fingerprint = canonical({
      type: "finance-change",
      payload: { kind: event.type, value: event.value },
    });
    assert.throws(() => validateState(bad), /already allocated|profile or activity changed/);
  }
});

test("on-site references use pinned official editions and carry no household access state", () => {
  assert.equal(new Set(TAX_REFERENCES.map((r) => r.id)).size, TAX_REFERENCES.length);
  for (const ref of TAX_REFERENCES) {
    const url = new URL(ref.href);
    assert.equal(url.protocol, "https:");
    assert.ok(["www.irs.gov", "dor.mo.gov"].includes(url.hostname));
    assert.ok(url.pathname.includes(String(ref.year)));
    assert.equal(url.search, "");
    assert.equal(url.hash, "");
  }
});

test("preparer handoff retains drafts and excluded sources without changing books", async () => {
  const { taxHandoffText } = await import("../src/shared/tax-handoff.js");
  let s = withYear();
  s = change(s, "tax-activity", activity(s, "studio", "business"));
  const base = {
    ...common("expense"),
    activityId: "studio",
    line: "business-costs" as const,
    amountCents: "12345",
    transactionId: "",
    sourceBookId: "",
    sourceFingerprint: "",
    status: "draft" as const,
    contextVersion: "",
  };
  base.contextVersion = taxContextVersion(s, base);
  s = change(s, "tax-workpaper", base);
  const before = canonical(s);
  const report = taxHandoffText(s, "year", "2026-10-30T12:00:00Z");
  assert.match(report, /expenses 123.45/);
  assert.match(report, /UNRESOLVED: classify/);
  assert.match(report, /W-2\/W-2c/);
  assert.match(report, /\[expense\].*draft/);
  assert.equal(report, taxHandoffText(s, "year", "2026-10-30T12:00:00Z"));
  assert.equal(canonical(s), before);
  s = change(s, "tax-workpaper", {
    ...base,
    beforeVersion: taxVersion(s, "tax-workpaper", base.id),
    status: "excluded",
  });
  const excluded = taxHandoffText(s, "year", "");
  assert.match(excluded, /expenses 0.00/);
  assert.match(excluded, /\[expense\].*excluded/);
  assert.doesNotMatch(excluded, /UNRESOLVED: classify/);
});

test("annual payroll corroboration uses exact cents, retained voids and profile membership", async () => {
  const { taxPayrollEvidence, taxHandoffText } = await import("../src/shared/tax-handoff.js");
  let s = withYear();
  s = post(s, "job-create", "workspace-change", {
    kind: "employment",
    value: {
      id: "job",
      personId: "person-1",
      employer: "Synthetic employer",
      title: "",
      startDate: "2025-01-01",
      endDate: "",
      annualGross: "100000",
      frequency: "biweekly",
      notes: "",
    },
  });
  for (const [id, date, gross, withholding, net, voided] of [
    ["first", "2026-01-01", "100.01", "10.01", "90", false],
    ["second", "2026-02-01", "200.02", "20.02", "180", false],
    ["voided", "2026-03-01", "999", "9", "990", true],
    ["prior", "2025-12-31", "555", "5", "550", false],
  ] as const)
    s = post(s, `pay-${id}`, "portfolio-change", {
      kind: "paycheck",
      value: {
        id,
        employmentId: "job",
        date,
        gross,
        withholding,
        net,
        deductions: "0",
        transactionId: "",
        notes: "Synthetic payroll",
        contributions: [],
        voided,
      },
    });
  const [payroll] = taxPayrollEvidence(s, 2026, ["person-1"]);
  assert.equal(payroll?.grossCents, "30003");
  assert.equal(payroll?.combinedWithholdingCents, "3003");
  assert.equal(payroll?.activeCount, 2);
  assert.equal(payroll?.paychecks.length, 3);
  assert.deepEqual(taxPayrollEvidence(s, 2026, ["person-2"]), []);
  const report = taxHandoffText(s, "year", "");
  assert.match(report, /gross 300.03, combined withholding 30.03/);
  assert.match(report, /\[voided\] VOID/);
  assert.doesNotMatch(report, /\[prior\]/);
  validateState(s);
});

test("reviewed trust owners retain signed exact-cent allocations, evidence and both profile members", async () => {
  const base = withYear();
  const a: TaxActivity = {
    ...activity(base),
    classification: "trust-property",
    trust: {
      method: "grantor",
      statement: "owner",
      from: "2026-01-01",
      through: "2026-12-31",
      share: "37.5",
      secondId: "person-2",
    },
  };
  const s = change(base, "tax-activity", a);
  assert.deepEqual(
    rentalShares(a, -10004n, 0n).map((r) => r.allowed),
    [-3752n, -6252n],
  );
  assert.deepEqual(
    rentalShares(a, 10004n, 10003n).map((r) => r.qbi),
    [3751n, 6252n],
  );
  const withRent = change(s, "tax-workpaper", line(s, { line: "rent", amountCents: "120000" }));
  assert.match(taxWorkpapersCsv(withRent, "year"), /Primary owner 37.5%.*62.50%/);
  assert.deepEqual(withRent.entries, base.entries);
  const restored = await decryptBackup(
    await encryptBackup(withRent, "example-trust-workpaper"),
    "example-trust-workpaper",
  );
  assert.deepEqual(restored, withRent);
  assert.throws(
    () =>
      change(s, "tax-year", {
        ...taxRows(s, "tax-year")[0]!,
        beforeVersion: taxVersion(s, "tax-year", "year"),
        personIds: ["person-1"],
        filingStatus: "single",
      }),
    /both grantor/,
  );
  for (const patch of [
    { share: "0" },
    { share: "100.01" },
    { share: "37.555" },
    { secondId: "person-1" },
    { secondId: "not-a-member" },
    { share: "100" },
    { from: "2025-11-12" },
    { through: "2026-02-29" },
    { method: "beneficiary" },
    { secret: "reject unexpected field" },
  ])
    assert.throws(() =>
      change(base, "tax-activity", { ...a, trust: { ...a.trust!, ...patch } as typeof a.trust }),
    );
  assert.throws(
    () => change(base, "tax-activity", { ...a, classification: "direct-property" }),
    /fields/,
  );
  assert.throws(
    () => change(base, "tax-activity", { ...a, kind: "business", bookId: "business-a" }),
    /classification/,
  );
  const uncertain = change(base, "tax-activity", { ...a, trust: blankTrust() });
  assert.match(taxPreparationIssues(uncertain, "year").join(), /trust reporting separately/);
});
test("beneficiary rental workpapers accept only a single K-1 item with no underlying property cash", () => {
  const base = withYear();
  const a: TaxActivity = {
    ...activity(base),
    classification: "trust-property",
    trust: {
      ...blankTrust(),
      method: "beneficiary",
      statement: "k1",
      from: "2026-01-01",
      through: "2026-12-31",
    },
  };
  const s = change(base, "tax-activity", a);
  const k = line(s, { line: "trust-k1-rent", amountCents: "-3804" });
  const saved = change(s, "tax-workpaper", k);
  assert.equal(taxWorkpaperSummary(saved, a.id).net, -3804n);
  assert.throws(() => change(s, "tax-workpaper", line(s, { line: "rent" })), /beneficiary/);
  assert.throws(
    () => change(saved, "tax-workpaper", line(saved, { line: "trust-k1-rent" })),
    /twice/,
  );
  const other = withActivity(base);
  assert.throws(
    () => change(other, "tax-workpaper", line(other, { line: "trust-k1-rent" })),
    /beneficiary/,
  );
  const direct = { ...activity(saved), beforeVersion: taxVersion(saved, "tax-activity", a.id) };
  assert.throws(() => change(saved, "tax-activity", direct), /Exclude existing/);
  const excluded = change(saved, "tax-workpaper", {
    ...k,
    beforeVersion: taxVersion(saved, "tax-workpaper", k.id),
    status: "excluded",
  });
  const updated = change(excluded, "tax-activity", direct);
  assert.doesNotThrow(() => validateState(updated));
});
