import { trustSummary } from "./trust-rentals.js";
import { projectionReviews, taxProjection } from "./tax-projection.js";
import type { State } from "./domain.js";
import { buildYearEndPackage, tarArchive, type ArchiveFile } from "./business-finance.js";
import {
  taxPreparationSnapshot,
  taxPaymentsCsv,
  taxWagesCsv,
  taxWorkpapersCsv,
  taxLine,
} from "./tax-finance.js";
import { taxHandoffText, taxPayrollEvidence } from "./tax-handoff.js";
import { decimal } from "./money.js";
import { check, timestamp } from "./validation.js";

export const FILING_GUIDES_REVIEWED = "2026-10-30";
export const FILING_GUIDE_SOURCES = [
  {
    id: "turbotax-schedule-c",
    title: "TurboTax · Schedule C entry",
    href: "https://ttlc.intuit.com/turbotax-support/en-us/help-article/import-export-data-files/enter-schedule-c/L5Fz3j5us_US_en_US",
  },
  {
    id: "turbotax-txf",
    title: "TurboTax Desktop · TXF import",
    href: "https://ttlc.intuit.com/turbotax-support/en-us/help-article/import-export-data-files/import-txf-file/L47YK56cd_US_en_US",
  },
  {
    id: "freetaxusa-business",
    title: "FreeTaxUSA · Business income entry",
    href: "https://www.freetaxusa.com/answer/3578/Where-do-I-enter-my-SelfEmployed-Income-Schedule-SE/",
  },
  {
    id: "freetaxusa-rental",
    title: "FreeTaxUSA · Rental income entry",
    href: "https://www.freetaxusa.com/answer/3023/Rental-Income-Schedule-E/",
  },
  {
    id: "freetaxusa-import",
    title: "FreeTaxUSA · Document imports",
    href: "https://community.freetaxusa.com/kb/articles/336",
  },
] as const;

/** Vendor paths are source-reviewed entry aids, not an integration contract. */
export function filingEntryGuide(vendor: "turbotax" | "freetaxusa", year: number): string {
  const name = vendor === "turbotax" ? "TurboTax" : "FreeTaxUSA";
  const vendorSteps =
    vendor === "turbotax"
      ? "Use the self-employment income/expenses interview for Schedule C. The vendor documents a separate Desktop TXF import feature; this archive contains no TXF and has not been validated for that importer. Use manual entry for these workpapers."
      : "Vendor help locates business income under Income > Business / Rental Income > Business Income (Schedule C), and rental entry under the corresponding Rental Income (Schedule E) section. Its document-import help concerns supported original income forms; this archive is not an original form upload.";
  return (
    [
      `${name} entry guide · tax year ${year}`,
      `Public help reviewed ${FILING_GUIDES_REVIEWED}. The ${year} signed-in interview and vendor tax calculations were not exercised. Confirm current year, edition and screen labels before entry.`,
      vendorSteps,
      "",
      "1. Open preparation.txt and unresolved-items.json. Resolve or document each tax and book exception with the preparer. Match this package's workspace/revision/time to the records being used. Keep the unchanged archive as the handoff checkpoint; later edits require a new package.",
      "2. Confirm filing status, reporting members, residency, dependents and all other return facts from the original documents. A household-wide book export can contain activity outside one member's return; assign it explicitly rather than importing household totals as taxable income.",
      "3. Enter each employer's final W-2/W-2c annual totals once using annual-wages.csv and the original form. Excluded rows are history. Unknown or changed-source boxes need review. Complete all remaining boxes, states, local rows, benefits and tips from the original. Do not add paycheck gross, net bank deposits or combined paycheck withholding again.",
      "4. Create a separate business interview for each Schedule C activity and its reporting member. Use activity-category-totals.csv with workpapers.csv for its sources/statuses. Totals include drafts and changed sources until corrected. Negative amounts are returns/reductions, not new expenses. General business-costs are unmapped; classify them first. Review rent/lease subcategories, meals/travel limits, inventory/COGS, assets and depreciation separately. Enter documented receipts once; an information form or payout can describe revenue already recorded.",
      "Review Form 7206 separately for each business with a health plan. Check payment, employer eligibility and Marketplace reconciliation before using the Schedule 1 adjustment. Exclude the same premiums from business expenses and the Missouri health subtraction.",
      "5. Check trust statements first. For owner reporting allocate the full property once. Use only the beneficiary K-1 amount in Schedule E Part III for a non-grantor beneficiary. Keep unresolved trust items in separate review. Create each long-term residential rental separately, using its address, ownership, availability/use days and opening history in preparation.json. Transcribe reviewed categories and retain source allocations. Enter prior depreciation, basis and suspended losses from original schedules. The entered net is before loss limitations; do not use it as an allowed loss. Security deposits, principal and capital items need their own treatment.",
      "6. Enter federal and Missouri payments separately from W-2 withholding using payments.csv. Preserve tax year, effective date, type, period and confirmation. Refunds received are not estimated payments; prior-year credits have no new bank movement. Do not enter reserves or add paycheck withholding to W-2 box totals.",
      "7. Compare generated wage boxes, each business's categorized income/expenses, each property's inputs and both authorities' payment/withholding entries against this package. Use cash-ledger reports and source evidence to explain gross-to-net, timing, transfers and manual adjustments. They are corroboration, not a second set of taxable receipts.",
      "8. Review unsupported items, source gaps and target-year instructions before filing. Save the final filing-software return and confirmation separately. This archive is a preparation handoff. Optional projection.json contains a separate bounded planning estimate, not a filing result. The archive is not a filed return or a restorable backup. Original document bytes are not included; retain original forms and an encrypted complete recovery bundle independently.",
      "",
      "PUBLIC VENDOR HELP",
      ...FILING_GUIDE_SOURCES.filter((s) => s.id.startsWith(vendor)).map(
        (s) => `${s.title}: ${s.href}`,
      ),
    ].join("\n") + "\n"
  );
}

function categoryTotals(snapshot: ReturnType<typeof taxPreparationSnapshot>): string {
  const rows = [
    [
      "Year",
      "Activity",
      "Activity ID",
      "Reporting member ID",
      "Schedule",
      "Category ID",
      "Category",
      "Active USD",
      "Needs review count",
      "Active workpaper IDs",
      "Trust reporting and allocation",
    ],
  ];
  for (const activity of snapshot.activities) {
    const active = snapshot.lines.filter(
      (w) => w.activityId === activity.id && w.status !== "excluded",
    );
    for (const line of new Set(active.map((w) => w.line))) {
      const lines = active.filter((w) => w.line === line);
      rows.push([
        String(snapshot.year.year),
        activity.name,
        activity.id,
        activity.personId,
        activity.kind === "business" ? "C" : "E",
        line,
        taxLine(line)!.label,
        decimal(lines.reduce((n, w) => n + BigInt(w.amountCents), 0n)),
        String(lines.filter((w) => w.status !== "reviewed" || w.sourceChanged).length),
        lines.map((w) => w.id).join("; "),
        activity.trust ? trustSummary(activity.trust) : "",
      ]);
    }
  }
  return (
    rows
      .map((row, i) =>
        row
          .map((cell, j) => {
            const value =
              i > 0 && j === 7 ? cell : /^[\s]*[=+@-]|^[\t\r\n]/.test(cell) ? `'${cell}` : cell;
            return `"${value.replaceAll('"', '""')}"`;
          })
          .join(","),
      )
      .join("\r\n") + "\r\n"
  );
}

/** Capture before the first await: every member refers to one saved household revision. */
export async function buildTaxHandoffPackage(state: State, yearId: string, createdAt: string) {
  timestamp(createdAt);
  const captured = structuredClone(state);
  const snapshot = taxPreparationSnapshot(captured, yearId, createdAt);
  const documentIds = new Set([
    ...snapshot.evidence.flatMap((item) => item.documents.map((d) => d.id)),
    ...snapshot.evidenceHistory.flatMap((c) =>
      c.type === "intake" ? c.value.documents.map((d) => d.id) : [],
    ),
  ]);
  let changed = true;
  while (changed) {
    const previous = documentIds.size;
    for (const c of captured.workspaceChanges)
      if (c.type === "media" && documentIds.has(c.value.id) && c.value.replacement)
        documentIds.add(c.value.replacement.id);
    changed = documentIds.size !== previous;
  }
  const order = new Map(captured.operations.map((o, i) => [o.id, i]));
  const mediaHistory = captured.workspaceChanges
    .filter((c) => c.type === "media" && documentIds.has(c.value.id))
    .map((c) => ({ ...c, operationIndex: order.get(c.id) }));
  const books = await buildYearEndPackage(captured, snapshot.year.year);
  const unresolved = [
    ...snapshot.issues.map((detail) => ({
      kind: "tax preparation",
      bookId: "",
      sourceId: yearId,
      detail,
    })),
    ...books.review,
    {
      kind: "return coverage",
      bookId: "",
      sourceId: yearId,
      detail:
        "Confirm all wage statements, other income, deductions, credits, carryforwards and information-form differences. This package cannot certify a complete return.",
    },
  ];
  const projection = projectionReviews(captured).some((r) => r.yearId === yearId)
    ? taxProjection(captured, yearId, createdAt, snapshot)
    : null;
  if (projection)
    unresolved.push(
      ...projection.issues.map((detail) => ({
        kind: "projection",
        bookId: "",
        sourceId: yearId,
        detail,
      })),
    );
  const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n";
  const files: ArchiveFile[] = [
    {
      name: "README.txt",
      content: `Tillpool annual tax handoff · ${snapshot.year.year}\nWorkspace ${captured.id}; revision ${captured.revision}; created ${createdAt}.\n\nPreparation files use the selected annual profile. cash-ledger/ contains ALL household/business books for the calendar year, including members outside a separate-return profile. Linked tax payment sources can be in another year and remain in preparation.json. These are different views of the same activity; do not add their totals together.\n\nStart with preparation.txt and unresolved-items.json. When a projection review exists, projection.json contains its separate bounded annual planning checkpoint, including blocked cases; it is not a filing result. Workpapers/wages/payments CSVs retain excluded rows, drafts and changed sources. activity-category-totals.csv sums active lines only and exposes needs-review counts; these are entered amounts before tax limitations. payroll-evidence.json is corroboration, not W-2 taxable wages or separate tax withholding.\n\npreparation.json preserves current facts, relevant source records and audit/evidence history. evidence.json includes current and historical inbox metadata, receipt metadata, recorded document checksums and media/replacement/deletion facts. Document/receipt bytes and original bank CSV files are NOT included or verified by this export. Use a complete encrypted .tillrec bundle and original annual forms for those. cash-ledger/README.txt explains that calendar-year ledger package's scope and reconciliation limitations.\n\nThe archive is UNENCRYPTED private financial data. It has no credentials, vendor import file, filing confirmation or restorable workspace. Each manifest.json hashes its other members; checksums detect changes, not authenticity or tax completeness. Root manifest.json includes the nested manifest file and is intentionally not self-hashed.\n\nKeep this archive unchanged as a revision checkpoint. Later record edits require a new archive; downloaded bytes remain unchanged. No persistent filed-return/package registry is created. guides/ are manual entry aids with source-review dates; a signed-in target-year vendor interview is not claimed verified.\n`,
    },
    { name: "preparation.txt", content: taxHandoffText(captured, yearId, createdAt, snapshot) },
    { name: "preparation.json", content: json(snapshot) },
    { name: "workpapers.csv", content: taxWorkpapersCsv(captured, yearId, snapshot) },
    { name: "annual-wages.csv", content: taxWagesCsv(captured, yearId, snapshot) },
    { name: "payments.csv", content: taxPaymentsCsv(captured, yearId, snapshot) },
    { name: "activity-category-totals.csv", content: categoryTotals(snapshot) },
    {
      name: "payroll-evidence.json",
      content: json(taxPayrollEvidence(captured, snapshot.year.year, snapshot.year.personIds)),
    },
    {
      name: "evidence.json",
      content: json({
        current: snapshot.evidence,
        history: snapshot.evidenceHistory,
        receipts: snapshot.receipts,
        media: mediaHistory,
      }),
    },
    { name: "unresolved-items.json", content: json(unresolved) },
    { name: "guides/turbotax.txt", content: filingEntryGuide("turbotax", snapshot.year.year) },
    { name: "guides/freetaxusa.txt", content: filingEntryGuide("freetaxusa", snapshot.year.year) },
    ...(projection ? [{ name: "projection.json", content: json(projection) }] : []),
    ...books.files.map((file) => ({ ...file, name: `cash-ledger/${file.name}` })),
  ];
  const manifests = await Promise.all(
    files.map(async (file) => {
      const bytes = new TextEncoder().encode(file.content);
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      return {
        name: file.name,
        bytes: bytes.length,
        sha256: [...digest].map((b) => b.toString(16).padStart(2, "0")).join(""),
      };
    }),
  );
  check(new Set(files.map((f) => f.name)).size === files.length, "Duplicate tax archive members.");
  files.push({
    name: "manifest.json",
    content: json({
      format: "FINTAXPK01",
      workspaceId: captured.id,
      revision: captured.revision,
      yearId,
      year: snapshot.year.year,
      createdAt,
      schemaVersion: captured.schemaVersion,
      currency: captured.currency,
      bookScope: "all household and business books",
      sourceBytes: "excluded and unverified",
      preparationOnly: true,
      guideSources: FILING_GUIDE_SOURCES,
      guidesReviewed: FILING_GUIDES_REVIEWED,
      unresolvedCount: unresolved.length,
      files: manifests,
    }),
  });
  return {
    filename: `tillpool-tax-${snapshot.year.year}-r${captured.revision}.tar`,
    archive: tarArchive(files),
    files,
    workspaceId: captured.id,
    revision: captured.revision,
    yearId,
    year: snapshot.year.year,
    createdAt,
    unresolved,
  };
}
