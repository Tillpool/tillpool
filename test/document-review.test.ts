import assert from "node:assert/strict";
import { test } from "node:test";
import { createState, applyCommand } from "../src/shared/domain.js";
import {
  MAX_ANALYSIS_BYTES,
  MAX_ANALYSIS_TEXT,
  readTextDocument,
  reviewDocuments,
  validateDocumentReviewRule,
  matchingReviewRules,
  type ExtractedDocument,
} from "../src/shared/document-review.js";
import { analyzeDocument, documentAnalysisCapabilities } from "../src/server/document-analysis.js";
import type { DocumentRef, IntakeItem } from "../src/shared/workspace.js";

const item: IntakeItem = {
  id: "review-1",
  title: "Receipt",
  text: "",
  kind: "expense",
  bookId: "household",
  personId: "",
  documents: [],
  status: "new",
  recordedAt: "2026-10-19T12:00:00.000Z",
  transactionIds: [],
};
function source(text: string): ExtractedDocument {
  return { sourceId: "doc-1", sourceName: "receipt.txt", text, method: "text", warnings: [] };
}
function ref(blob: Blob, type = "text/plain", name = "receipt.txt"): DocumentRef {
  return {
    id: "doc-1",
    name,
    type,
    size: blob.size,
    sha256: "1".repeat(64),
    location: "browser",
    storageKey: "doc-1",
  };
}
function setup() {
  return createState(
    {
      people: ["Alex", "Sam"],
      businesses: [
        { name: "Studio", owner: "Alex", balance: "0", cardBalance: "0" },
        { name: "Shop", owner: "Sam", balance: "0", cardBalance: "0" },
      ],

      name: "Home",

      mainBalance: "0",
      mainCardBalance: "0",
    },
    "review-test",
    "2026-01-01T00:00:00.000Z",
  );
}
test("receipt totals exclude subtotal/tax; candidates retain exact source, line and page", () => {
  const text =
    "Merchant: Corner Shop\n2026-10-18\nSubtotal $10.00\nTax $1.00\nTotal $11.00\fPayee: Second Shop\nTotal $21.00";
  const r = reviewDocuments(item, [source(text)]);
  assert.deepEqual(
    r.candidates.filter((c) => c.field === "amount").map((c) => c.value),
    ["11.00", "21.00"],
  );
  const total = r.candidates.find((c) => c.value === "11.00")!;
  assert.deepEqual(total.source, {
    sourceId: "doc-1",
    sourceName: "receipt.txt",
    page: 1,
    line: 5,
    snippet: "Total $11.00",
  });
  assert.equal(r.candidates.find((c) => c.value === "Second Shop")?.source.page, 2);
  assert(r.warnings.some((w) => w.includes("Conflicting amount")));
});
test("only unambiguous real calendar dates become ISO candidates", () => {
  const r = reviewDocuments(item, [
    source("Date 03/04/2026\nDate 13/04/2026\nDate 04/13/2026\n2026-02-30\n2024-02-29\n03/04/26"),
  ]);
  assert.deepEqual(
    r.candidates.filter((c) => c.field === "date").map((c) => c.value),
    ["2026-04-13", "2026-04-13", "2024-02-29"],
  );
  assert(r.warnings.some((w) => w.includes("Ambiguous numeric date")));
  assert(r.warnings.some((w) => w.includes("Conflicting date")));
});
test("negative, refund and foreign currency amounts are flagged without positive inventions", () => {
  const r = reviewDocuments(item, [
    source(
      "Total -$12.00\nTotal ($15.00)\nTotal $-5.00\nTotal $0.00\nRefund\nTotal EUR 40.00\nTotal £50.00",
    ),
  ]);
  assert.equal(r.candidates.length, 0);
  assert(r.warnings.some((w) => w.includes("Negative")));
  assert(r.warnings.some((w) => w.includes("refund")));
  assert(r.warnings.some((w) => w.includes("Non-USD")));
});
test("paychecks keep current/YTD alternatives, gross, withholding, deductions and net distinct", () => {
  const r = reviewDocuments({ ...item, kind: "employment" }, [
    source(
      "Employer: Studio Co\nPay date: 2026-10-16\nGross pay $3,000.00 YTD $30,000.00\nFederal tax withholding $300.00\nDeductions HSA $100.00\nNet pay $2,600.00",
    ),
  ]);
  assert.deepEqual(
    r.candidates.filter((c) => c.field === "gross").map((c) => c.value),
    ["3000.00", "30000.00"],
  );
  assert(r.candidates.find((c) => c.field === "gross")?.uncertainty.includes("year-to-date"));
  assert.equal(r.candidates.find((c) => c.field === "net")?.value, "2600.00");
  assert.equal(r.candidates.find((c) => c.field === "withholding")?.value, "300.00");
  assert.equal(r.candidates.find((c) => c.field === "deductions")?.value, "100.00");
  assert.equal(r.candidates.filter((c) => c.field === "amount").length, 0);
});
test("insurance premium and renewal findings retain period uncertainty", () => {
  const r = reviewDocuments({ ...item, kind: "insurance" }, [
    source("Insurer: Cover Co\nAnnual premium $1,200.00\nRenewal date: 2027-01-01"),
  ]);
  assert.equal(r.candidates.find((c) => c.field === "premium")?.value, "1200.00");
  assert.equal(r.candidates.find((c) => c.field === "renewal")?.value, "2027-01-01");
  assert.equal(r.candidates.filter((c) => c.field === "date").length, 0);
});
test("duplicate hints are evidence, never proof; no ledger or source mutation", () => {
  let state = setup();
  state = applyCommand(state, {
    id: "existing-cost",
    expectedRevision: state.revision,
    type: "personal-expense",
    payload: {
      date: "2026-10-18",
      amount: "11.00",
      payee: "Corner Shop",
      category: "Groceries",
      memo: "",
      fundingAccountId: "household.bank",
    },
  });
  const snapshot = JSON.stringify(state);
  const r = reviewDocuments(
    item,
    [source("Merchant: Corner Shop\nDate 2026-10-18\nTotal $11.00")],
    state,
  );
  assert.equal(r.duplicates[0]?.id, "existing-cost");
  assert.equal(r.duplicates[0]?.evidence, "similar-fields");
  assert(r.duplicates[0]?.reason.includes("not proof"));
  assert.equal(JSON.stringify(state), snapshot);
  assert.equal(
    reviewDocuments({ ...item, bookId: "business-a" }, r.sources.slice(1), state).duplicates.length,
    0,
  );
});
test("identical receipt hash gives a same-source hint separate from field similarity", () => {
  const blob = new Blob(["Total $9.00"]);
  const doc = ref(blob);
  const state = setup();
  state.receipts.push({
    id: "original",
    name: "receipt.txt",
    type: "text/plain",
    size: blob.size,
    sha256: doc.sha256,
    data: "",
  });
  const r = reviewDocuments({ ...item, documents: [doc] }, [source("Total $9.00")], state);
  assert.equal(r.duplicates[0]?.evidence, "same-source");
});
test("analysis caps total characters, preserves original notes, and reports omission", async () => {
  const original = "x".repeat(MAX_ANALYSIS_TEXT + 10);
  const r = reviewDocuments({ ...item, text: original }, [source("Total $10.00")]);
  assert.equal(r.context, original);
  assert.equal(
    r.sources.reduce((n, s) => n + s.text.length, 0),
    MAX_ANALYSIS_TEXT,
  );
  assert(r.warnings.some((w) => w.includes("omitted")));
  const blob = new Blob([original]);
  assert.equal((await readTextDocument(ref(blob), blob)).text.length, MAX_ANALYSIS_TEXT);
  await assert.rejects(
    readTextDocument({ ...ref(blob), size: MAX_ANALYSIS_BYTES + 1 }, blob),
    /50 MB/,
  );
  const tooLarge = new Blob([new Uint8Array(MAX_ANALYSIS_BYTES + 1)]);
  await assert.rejects(analyzeDocument({ ...ref(blob), size: 1 }, tooLarge), /50 MB/);
});
test("unsupported and binary formats are not treated as text based on misleading extension", async () => {
  const blob = new Blob(["Total $10.00"]);
  const doc = ref(
    blob,
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "receipt.txt",
  );
  assert.equal((await readTextDocument(doc, blob)).method, "unavailable");
  assert.equal((await analyzeDocument(doc, blob)).method, "unavailable");
  assert.equal((await analyzeDocument(ref(blob, "text/plain"), blob)).text, "Total $10.00");
});
test("literal reusable rules validate and respect kind; no regex evaluation", () => {
  const rule = validateDocumentReviewRule({
    id: "store",
    enabled: true,
    match: "STORE.*",
    kind: "expense",
    payee: "Store",
    category: "Supplies",
  });
  assert.equal(matchingReviewRules([rule], "My STORE.*", "expense").length, 1);
  assert.equal(matchingReviewRules([rule], "My STORE.*", "income").length, 0);
  assert.equal(matchingReviewRules([rule], "My STOREabc", "expense").length, 0);
  assert.throws(() => validateDocumentReviewRule({ ...rule, match: " " }), /required/);
  assert.throws(() => validateDocumentReviewRule({ ...rule, enabled: "true" }), /status/);
  assert.throws(() => validateDocumentReviewRule({ ...rule, payee: "x\ncommand" }), /payee/);
});
function pdfFixture(): Blob {
  const stream = "BT /F1 12 Tf 30 100 Td (Total $42.00) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((n) => `${String(n).padStart(10, "0")} 00000 n \n`)
    .join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new Blob([pdf]);
}
test("bundled capabilities and PDF extraction require no system tools", async (t) => {
  const capabilities = await documentAnalysisCapabilities();
  assert.equal(capabilities.processing, "self-hosted");
  assert.equal(capabilities.text, true);
  const pdf = pdfFixture();
  const r = await analyzeDocument(ref(pdf, "application/pdf", "receipt;$(bad).pdf"), pdf);
  if (capabilities.pdf) {
    assert.equal(r.method, "pdf");
    assert(r.text.includes("Total $42.00"));
    assert.equal(
      reviewDocuments(item, [r]).candidates.find((c) => c.field === "amount")?.value,
      "42.00",
    );
  } else {
    t.diagnostic("pdftotext unavailable; verified truthful unavailable result");
    assert.equal(r.method, "unavailable");
  }
  const corrupt = new Blob(["not a PDF"]);
  const failure = await analyzeDocument(ref(corrupt, "application/pdf"), corrupt);
  assert.equal(failure.method, "unavailable");
  assert(failure.warnings.length > 0);
  if (!capabilities.ocr) {
    const image = new Blob(["not an image"]);
    const absent = await analyzeDocument(ref(image, "image/png"), image);
    assert.equal(absent.method, "unavailable");
    assert(absent.warnings.some((w) => w.includes("tesseract") && w.includes("unavailable")));
  }
});

test("unicode minus, trailing negatives and credit notation never become positive candidates", () => {
  const r = reviewDocuments(item, [source("Total −$12.00\nTotal $12.00-\nTotal $12.00 CR")]);
  assert.equal(r.candidates.length, 0);
  assert(r.warnings.some((w) => w.includes("Negative")));
});
test("candidate count and pathological long lines are bounded visibly", () => {
  const r = reviewDocuments(item, [source("Total $1.00\n".repeat(300))]);
  assert.equal(r.candidates.length, 200);
  assert(r.warnings.some((w) => w.includes("Candidate limit")));
  const long = reviewDocuments(item, [source(`Total $1.00 ${"x".repeat(3000)}`)]);
  assert.equal(long.candidates.length, 0);
  assert(long.warnings.some((w) => w.includes("2,000")));
});
test("already-linked inbox items and matching inbox hashes give explicit review hints", () => {
  let state = setup();
  state = applyCommand(state, {
    id: "posted-cost",
    expectedRevision: state.revision,
    type: "personal-expense",
    payload: {
      date: "2026-10-18",
      amount: "11.00",
      payee: "Corner Shop",
      category: "Groceries",
      memo: "",
      fundingAccountId: "household.bank",
    },
  });
  const doc = ref(new Blob(["original"]));
  const linked = { ...item, documents: [doc], transactionIds: ["posted-cost"] };
  state = applyCommand(state, {
    id: "save-intake",
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: { kind: "intake", value: linked },
  });
  const r = reviewDocuments({ ...item, id: "second-intake", documents: [doc] }, [], state);
  assert.equal(r.duplicates[0]?.id, item.id);
  assert(r.duplicates[0]?.reason.includes("posted-cost"));
  const existing = reviewDocuments(linked, [], state);
  assert.equal(existing.duplicates.length, 1);
  assert.equal(existing.duplicates[0]?.id, "posted-cost");
});
