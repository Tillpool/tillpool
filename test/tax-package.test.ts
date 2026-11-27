import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  applyCommand,
  createState,
  validateState,
  type State,
  type Command,
} from "../src/shared/domain.js";
import {
  taxContextVersion,
  taxRows,
  taxSourceFingerprint,
  taxVersion,
} from "../src/shared/tax-finance.js";
import { WAGE_BOXES, taxWageContext } from "../src/shared/tax-wages.js";
import { buildTaxHandoffPackage, filingEntryGuide } from "../src/shared/tax-package.js";
import { canonical } from "../src/shared/validation.js";

const at = "2026-10-30T12:00:00.000Z";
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
      name: "Synthetic tax package",
      people: ["Alex", "Sam"],
      businesses: Array.from({ length: 4 }, (_, i) => ({
        name: `Studio ${i}`,
        owner: "Alex",
        balance: "0",
        cardBalance: "0",
      })),
      mainBalance: "0",
      mainCardBalance: "0",
      openingDate: "2026-01-01",
    },
    "tax-package",
    at,
  );
  s = post(s, "tax-year", {
    id: "year",
    beforeVersion: null,
    notes: "Selected annual facts",
    sourceItemId: "",
    year: 2026,
    filingStatus: "joint",
    personIds: ["person-1", "person-2"],
    residency: "full-year-mo",
  });
  for (const kind of ["business", "rental"] as const)
    s = post(s, "tax-activity", {
      id: kind,
      beforeVersion: null,
      notes: "Synthetic activity",
      sourceItemId: "",
      yearId: "year",
      kind,
      name: kind === "business" ? "=Unsafe café" : "Oak rental",
      personId: "person-1",
      bookId: kind === "business" ? "business-a" : "",
      classification: kind === "business" ? "sole-proprietor" : "direct-property",
      location: "Synthetic location",
      ownership: "Reviewed individual",
      availableDate: "2020-01-01",
      rentalDays: 365,
      personalDays: 0,
      priorDepreciationCents: "0",
      suspendedLossCents: null,
      archived: false,
    });
  for (const [id, amount, status] of [
    ["expense", "10001", "reviewed"],
    ["refund", "-2", "draft"],
    ["excluded", "90000", "excluded"],
  ] as const) {
    const value = {
      id,
      beforeVersion: null,
      notes: "Synthetic source",
      sourceItemId: "",
      activityId: "business",
      line: "c-advertising",
      amountCents: amount,
      transactionId: "",
      sourceBookId: "",
      sourceFingerprint: "",
      status,
      contextVersion: "",
    };
    value.contextVersion = taxContextVersion(s, value as never);
    s = post(s, "tax-workpaper", value);
  }
  s = post(s, "tax-wage", {
    ...Object.fromEntries(WAGE_BOXES.map((b) => [b.key, "0"])),
    id: "wage",
    beforeVersion: null,
    notes: "Original annual form",
    sourceItemId: "",
    sourceFingerprint: "",
    yearId: "year",
    personId: "person-2",
    employer: "Synthetic employer",
    statementReference: "W2-A",
    statementKind: "original",
    status: "reviewed",
    contextVersion: taxWageContext(s, "year"),
    federalWagesCents: "5000001",
    federalWithholdingCents: "123456",
  });
  s = applyCommand(s, {
    id: "cross-year-source",
    expectedRevision: s.revision,
    type: "personal-expense",
    payload: {
      date: "2027-01-15",
      amount: "100",
      payee: "Synthetic IRS",
      category: "Other personal expense",
      memo: "2026 installment",
      fundingAccountId: "household.bank",
    },
  });
  const payment = {
    id: "payment",
    beforeVersion: null,
    notes: "2026 installment",
    sourceItemId: "",
    yearId: "year",
    jurisdiction: "federal",
    kind: "estimated",
    date: "2027-01-15",
    amountCents: "10000",
    period: "Q4",
    confirmation: "TEST",
    transactionId: "cross-year-source",
    sourceBookId: "household",
    sourceFingerprint: taxSourceFingerprint(s, "cross-year-source"),
    status: "reviewed",
    contextVersion: "",
  };
  payment.contextVersion = taxContextVersion(s, payment as never);
  return post(s, "tax-payment", payment);
}
function readTar(bytes: Uint8Array) {
  const files = new Map<string, string>();
  const decode = new TextDecoder();
  let offset = 0;
  while (bytes[offset] !== 0) {
    const header = decode.decode(bytes.subarray(offset, offset + 512));
    const name = header.slice(0, 100).split("\0")[0]!;
    const size = parseInt(header.slice(124, 136).replaceAll("\0", "").trim(), 8);
    assert.ok(!files.has(name));
    files.set(name, decode.decode(bytes.subarray(offset + 512, offset + 512 + size)));
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

test("annual archive joins exact tax facts, all-book evidence and review gaps with independently verified member hashes", async () => {
  const s = fixture(),
    before = canonical(s);
  validateState(s);
  const result = await buildTaxHandoffPackage(s, "year", at);
  const files = readTar(result.archive);
  assert.equal(files.size, result.files.length);
  for (const name of [
    "preparation.txt",
    "preparation.json",
    "annual-wages.csv",
    "payments.csv",
    "workpapers.csv",
    "activity-category-totals.csv",
    "guides/turbotax.txt",
    "guides/freetaxusa.txt",
    "cash-ledger/ledger.csv",
    "cash-ledger/reconciliation.csv",
    "cash-ledger/manifest.json",
    "evidence.json",
    "unresolved-items.json",
  ])
    assert.ok(files.has(name), name);
  const manifest = JSON.parse(files.get("manifest.json")!);
  assert.equal(manifest.revision, s.revision);
  assert.equal(manifest.year, 2026);
  assert.equal(manifest.sourceBytes, "excluded and unverified");
  assert.equal(manifest.files.length, files.size - 1);
  for (const row of manifest.files) {
    const content = files.get(row.name)!;
    assert.ok(content !== undefined);
    assert.equal(Buffer.byteLength(content), row.bytes);
    assert.equal(createHash("sha256").update(content).digest("hex"), row.sha256);
  }
  assert.match(files.get("activity-category-totals.csv")!, /"99.99","1","expense; refund"/);
  assert.match(files.get("activity-category-totals.csv")!, /"'=Unsafe café"/);
  assert.match(files.get("workpapers.csv")!, /excluded/);
  assert.match(files.get("annual-wages.csv")!, /50000.01/);
  assert.match(files.get("payments.csv")!, /2027-01-15/);
  const snapshot = JSON.parse(files.get("preparation.json")!);
  assert.ok(snapshot.sources.some((r: { id: string }) => r.id === "cross-year-source"));
  assert.ok(snapshot.entries.some((e: { linkId: string }) => e.linkId === "cross-year-source"));
  assert.ok(result.unresolved.some((r) => r.kind === "reconciliation"));
  assert.ok(result.unresolved.some((r) => r.kind === "return coverage"));
  assert.equal(canonical(s), before);
  assert.deepEqual((await buildTaxHandoffPackage(s, "year", at)).archive, result.archive);
});

test("tax archive capture is stable across later edits and keeps prior packages immutable", async () => {
  const s = fixture();
  const pending = buildTaxHandoffPackage(s, "year", at);
  const originalRevision = s.revision;
  const originalNotes = taxRows(s, "tax-year")[0]!.notes;
  // A caller mutating its own state while hashing must not produce a mixed-revision archive.
  const value = s.financeEvents.find((e) => e.type === "tax-year")!.value;
  value.notes = "Later mutation";
  const captured = await pending;
  const snapshot = JSON.parse(readTar(captured.archive).get("preparation.json")!);
  assert.equal(snapshot.year.notes, originalNotes);
  assert.equal(snapshot.revision, originalRevision);
  value.notes = originalNotes;
  const year = taxRows(s, "tax-year")[0]!;
  const next = post(s, "tax-year", {
    ...year,
    beforeVersion: taxVersion(s, "tax-year", year.id),
    notes: "Saved later revision",
  });
  const later = await buildTaxHandoffPackage(next, "year", at);
  assert.equal(later.revision, originalRevision + 1);
  assert.notDeepEqual(captured.archive, later.archive);
  assert.equal(
    JSON.parse(readTar(captured.archive).get("preparation.json")!).year.notes,
    originalNotes,
  );
});

test("archive rejects unavailable profiles and invalid times; filing guides retain explicit vendor/year boundaries", async () => {
  const s = fixture();
  await assert.rejects(buildTaxHandoffPackage(s, "absent", at), /tax year/);
  await assert.rejects(buildTaxHandoffPackage(s, "year", "not-a-time"));
  for (const vendor of ["turbotax", "freetaxusa"] as const) {
    const guide = filingEntryGuide(vendor, 2026);
    assert.match(guide, /2026 signed-in interview.*not exercised/);
    assert.match(guide, /excluded|Excluded/);
    assert.match(guide, /before loss limitations/);
    assert.match(guide, /original.*bytes.*not included/i);
  }
});
