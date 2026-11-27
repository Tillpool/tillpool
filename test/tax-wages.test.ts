import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyCommand,
  createState,
  validateState,
  type State,
  type Command,
} from "../src/shared/domain.js";
import {
  taxWageContext,
  taxWageVersion,
  taxWages,
  taxWageStale,
  taxWageSummary,
  WAGE_BOXES,
  type TaxWage,
} from "../src/shared/tax-wages.js";
import {
  taxRows,
  taxVersion,
  taxEvidenceFingerprint,
  taxPreparationSnapshot,
  taxPreparationIssues,
  taxContextVersion,
  taxWorkpapersCsv,
  taxWagesCsv,
} from "../src/shared/tax-finance.js";
import { taxHandoffText } from "../src/shared/tax-handoff.js";
import { encryptBackup, decryptBackup } from "../src/shared/backup.js";
import { canonical } from "../src/shared/validation.js";
import { taxReviewContext } from "../src/shared/tax-assistance.js";
import { secretaryTaskContext } from "../src/shared/secretary-tasks.js";

function post(s: State, kind: string, value: unknown, type: Command["type"] = "finance-change") {
  return applyCommand(s, {
    id: `op-${s.revision}`,
    expectedRevision: s.revision,
    type,
    payload: { kind, value },
  } as Command);
}
function fixture() {
  let s = createState(
    {
      name: "Synthetic wages",
      people: ["Alex", "Sam"],
      businesses: [{ name: "Studio", owner: "Alex", balance: "0", cardBalance: "0" }],
      mainBalance: "0",
      mainCardBalance: "0",
      openingDate: "2026-01-01",
    },
    "wage-fixture",
    "2026-01-01T00:00:00Z",
  );
  s = post(s, "tax-year", {
    id: "year",
    beforeVersion: null,
    year: 2026,
    personIds: ["person-1", "person-2"],
    filingStatus: "joint",
    residency: "full-year-mo",
    notes: "",
    sourceItemId: "",
  });
  s = post(
    s,
    "intake",
    {
      id: "w2-evidence",
      title: "Synthetic W-2",
      text: "Annual evidence",
      kind: "employment",
      bookId: "",
      personId: "person-1",
      documents: [],
      status: "new",
      recordedAt: "2026-10-30T00:00:00Z",
      transactionIds: [],
    },
    "workspace-change",
  );
  return s;
}
function wage(s: State, patch: Partial<TaxWage> = {}): TaxWage {
  return {
    ...Object.fromEntries(WAGE_BOXES.map((b) => [b.key, "0"])),
    id: "w2",
    beforeVersion: null,
    yearId: "year",
    personId: "person-1",
    employer: "Synthetic employer",
    statementReference: "W2-2026-A",
    statementKind: "original",
    status: "reviewed",
    federalWagesCents: "5000001",
    federalWithholdingCents: "345678",
    sourceItemId: "w2-evidence",
    sourceFingerprint: taxEvidenceFingerprint(s, "w2-evidence"),
    contextVersion: taxWageContext(s, "year"),
    notes: "Reviewed original annual form",
    ...patch,
  } as TaxWage;
}
function edit(s: State, patch: Partial<TaxWage> = {}) {
  return post(s, "tax-wage", {
    ...taxWages(s)[0]!,
    beforeVersion: taxWageVersion(s, "w2"),
    ...patch,
  });
}

test("annual wage corrections preserve cents, history and books through encrypted recovery", async () => {
  const start = fixture();
  let s = post(start, "tax-wage", wage(start));
  const saved = s;
  s = edit(s, { statementKind: "corrected", federalWagesCents: "4999999" });
  assert.equal(taxWages(s)[0]?.federalWagesCents, "4999999");
  assert.deepEqual(s.entries, start.entries);
  assert.deepEqual(s.accounts, start.accounts);
  validateState(s);
  const restored = await decryptBackup(
    await encryptBackup(s, "synthetic wage passphrase"),
    "synthetic wage passphrase",
  );
  assert.deepEqual(restored, s);
  const snap = taxPreparationSnapshot(restored, "year", "now");
  assert.equal(snap.wages.length, 1);
  assert.equal(snap.history.filter((e) => e.type === "tax-wage").length, 2);
  assert.ok(snap.evidence.some((e) => e.id === "w2-evidence"));
  assert.match(taxHandoffText(s, "year", "now"), /Box 1 · Federal wages: 49999.99/);
  assert.equal(taxWages(saved)[0]?.federalWagesCents, "5000001");
  assert.throws(() => post(s, "tax-wage", wage(start)), /changed/);
});

test("unknown wage boxes remain distinct from confirmed zero; incomplete reviewed records fail atomically", () => {
  const s = fixture();
  const unknown = wage(s, {
    status: "draft",
    missouriWagesCents: null,
    missouriWithholdingCents: null,
  });
  const draft = post(s, "tax-wage", unknown);
  assert.equal(taxWages(draft)[0]?.missouriWagesCents, null);
  assert.match(taxHandoffText(draft, "year", ""), /Box 16 · Missouri wages: unknown/);
  assert.throws(
    () => post(s, "tax-wage", { ...unknown, status: "reviewed" }),
    /unknown is not zero/,
  );
  assert.ok(taxPreparationIssues(draft, "year").some((i) => i.includes("draft annual wage")));
  for (const bad of ["-1", "1.5", 10, undefined]) {
    assert.throws(() => post(s, "tax-wage", { ...wage(s), federalWagesCents: bad }));
  }
  assert.equal(s.financeEvents.filter((e) => e.type === "tax-wage").length, 0);
});

test("duplicate annual statements, invalid associations and partial fields are rejected", () => {
  let s = fixture();
  s = post(s, "tax-wage", wage(s));
  assert.throws(
    () => post(s, "tax-wage", wage(s, { id: "duplicate", employer: "  SYNTHETIC EMPLOYER " })),
    /already recorded/,
  );
  assert.throws(() => edit(s, { personId: "person-2" }), /original year and member/);
  assert.throws(
    () => post(s, "tax-wage", wage(s, { id: "wrong-member", personId: "unknown" })),
    /member/,
  );
  const { notes: _notes, ...partial } = wage(s, { id: "partial" });
  assert.throws(() => post(s, "tax-wage", partial), /fields/);
  const profile = taxRows(s, "tax-year")[0]!;
  assert.throws(
    () =>
      post(s, "tax-year", {
        ...profile,
        beforeVersion: taxVersion(s, "tax-year", profile.id),
        personIds: ["person-2"],
        filingStatus: "single",
      }),
    /wage history/,
  );
  const excluded = edit(s, { status: "excluded" });
  const replaced = post(excluded, "tax-wage", wage(excluded, { id: "replacement" }));
  assert.equal(taxWages(replaced).length, 2);
});

test("changed wage evidence invalidates reviews and requires fresh captured context; exclusion remains possible", () => {
  let s = fixture();
  s = post(s, "tax-wage", wage(s));
  const old = taxWages(s)[0]!;
  const inbox = s.workspaceChanges.find((c) => c.type === "intake")!;
  s = post(s, "intake", { ...inbox.value, text: "Corrected source text" }, "workspace-change");
  assert.equal(taxWageStale(s, old), true);
  assert.throws(() => edit(s, { federalWagesCents: "6000000" }), /evidence changed/);
  assert.equal(taxWages(edit(s, { status: "excluded" }))[0]?.status, "excluded");
  s = edit(s, { sourceFingerprint: taxEvidenceFingerprint(s, old.sourceItemId), status: "draft" });
  assert.equal(taxWageStale(s, taxWages(s)[0]!), false);
  const profile = taxRows(s, "tax-year")[0]!;
  s = post(s, "tax-year", {
    ...profile,
    beforeVersion: taxVersion(s, "tax-year", profile.id),
    notes: "Updated residency evidence",
  });
  assert.equal(taxWageStale(s, taxWages(s)[0]!), true);
  assert.throws(() => edit(s, { status: "reviewed" }), /profile changed/);
  validateState(s);
});

test("Secretary annual scope includes wages and source evidence without broadening activity scope", () => {
  let s = fixture();
  s = post(s, "tax-wage", wage(s));
  const annual = taxReviewContext(s, { year: 2026, activityId: "" });
  assert.equal(annual.wages.length, 1);
  const request = {
    instructions: "Review annual wages",
    bookId: "",
    matchText: "",
    allowTrash: false,
    allowVoid: false,
    taxReview: { year: 2026, activityId: "" },
  };
  const context = secretaryTaskContext(s, request);
  assert.ok(context.inbox.some((i) => i.id === "w2-evidence"));
  s = post(s, "tax-activity", {
    id: "business",
    beforeVersion: null,
    notes: "",
    sourceItemId: "",
    yearId: "year",
    kind: "business",
    name: "Studio",
    personId: "person-1",
    bookId: "business-a",
    classification: "sole-proprietor",
    location: "",
    ownership: "Individual",
    availableDate: "",
    rentalDays: null,
    personalDays: null,
    priorDepreciationCents: null,
    suspendedLossCents: null,
    archived: false,
  });
  assert.deepEqual(taxReviewContext(s, { year: 2026, activityId: "business" }).wages, []);
  const before = canonical(s);
  const line = {
    id: "advertising",
    beforeVersion: null,
    notes: "Advertising source",
    sourceItemId: "",
    activityId: "business",
    line: "c-advertising",
    amountCents: "10001",
    transactionId: "",
    sourceBookId: "",
    sourceFingerprint: "",
    contextVersion: "",
    status: "reviewed",
  };
  line.contextVersion = taxContextVersion(s, line as never);
  const categorized = post(s, "tax-workpaper", line);
  assert.match(taxWorkpapersCsv(categorized, "year"), /Schedule C · Advertising/);
  assert.equal(canonical(s), before);
  validateState(categorized);
});

test("annual totals retain unknowns, omit exclusions and escape spreadsheet text", () => {
  let s = fixture();
  assert.equal(taxWageSummary(s, "year").boxes.federalWagesCents, null);
  s = post(s, "tax-wage", wage(s, { employer: "=1+1", statementReference: "+REF" }));
  s = post(
    s,
    "tax-wage",
    wage(s, {
      id: "second",
      employer: "Other employer",
      status: "draft",
      federalWagesCents: "99",
      missouriWithholdingCents: null,
    }),
  );
  const totals = taxWageSummary(s, "year");
  assert.equal(totals.boxes.federalWagesCents, "5000100");
  assert.equal(totals.boxes.missouriWithholdingCents, null);
  assert.equal(totals.needsReview, 1);
  const csv = taxWagesCsv(s, "year");
  assert.match(csv, /"'=1\+1"/);
  assert.match(csv, /"'\+REF"/);
  assert.match(csv, /unknown/);
  s = edit(s, { status: "excluded" });
  assert.equal(taxWageSummary(s, "year").boxes.federalWagesCents, "99");
});
