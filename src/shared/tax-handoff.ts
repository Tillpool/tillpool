import { trustSummary } from "./trust-rentals.js";
import { WAGE_BOXES } from "./tax-wages.js";
import type { State } from "./domain.js";
import { portfolioData } from "./portfolio.js";
import { workspaceData } from "./workspace.js";
import { decimal, parseMoney } from "./money.js";
import { taxPreparationSnapshot, taxLine } from "./tax-finance.js";

/** Payroll corroboration only: combined withholding cannot establish W-2 box amounts. */
export function taxPayrollEvidence(state: State, year: number, personIds: string[]) {
  const data = workspaceData(state);
  const employments = data.employments.filter((j) => personIds.includes(j.personId));
  return employments.map((job) => {
    const paychecks = portfolioData(state).paychecks.filter(
      (p) => p.employmentId === job.id && Number(p.date.slice(0, 4)) === year,
    );
    const active = paychecks.filter((p) => !p.voided);
    const total = (field: "gross" | "withholding" | "net") =>
      active.reduce((n, p) => n + parseMoney(p[field]), 0n).toString();
    return {
      employment: job,
      person: data.people.find((p) => p.id === job.personId),
      paychecks,
      activeCount: active.length,
      grossCents: total("gross"),
      combinedWithholdingCents: total("withholding"),
      netCents: total("net"),
      warning:
        "Payroll corroboration only. Confirm annual W-2 boxes 1, 2, 16 and 17 from each employer; combined paycheck withholding is not federal or Missouri income tax withholding.",
    };
  });
}

/** Plain text is deliberate: evidence and notes remain inert when opened by a preparer. */
export function taxHandoffText(
  state: State,
  yearId: string,
  createdAt: string,
  s = taxPreparationSnapshot(state, yearId, createdAt),
): string {
  const payroll = taxPayrollEvidence(state, s.year.year, s.year.personIds);
  const out = [
    `Tillpool tax preparation handoff · ${s.year.year}`,
    `Created: ${createdAt} · workspace ${state.id} · revision ${state.revision}`,
    s.scope,
    "Amounts are USD. Drafts and changed sources remain in active totals. Excluded entries remain listed without contributing to totals.",
    `Filing status: ${s.year.filingStatus} · Missouri residency: ${s.year.residency}`,
    `People: ${s.people
      .filter((p) => s.year.personIds.includes(p.id))
      .map((p) => `${p.name} [${p.id}]`)
      .join(", ")}`,
    `Annual notes: ${s.year.notes}`,
    "",
    "UNRESOLVED ITEMS / EVIDENCE TO COLLECT",
    ...s.issues.map((issue) => `- ${issue}`),
    "- Confirm all employers and collect original W-2/W-2c forms, including federal/state wages and separate withholding boxes. Payroll gross and combined withholding cannot replace these forms.",
    "- Confirm other income, deductions, dependents, credits, carryforwards and prior returns outside these workpapers.",
    "- Verify document bytes using a complete recovery bundle; this handoff and the preparation snapshot contain evidence metadata, not original files.",
    "- Confirm target-year form editions and filing-software entry fields before transcribing. No filing-software import file is provided.",
    "",
    "PAYROLL CORROBORATION (not W-2 facts)",
  ];
  if (!payroll.length)
    out.push(
      "No employment records for these profile members. Confirm whether wage income exists.",
    );
  for (const p of payroll) {
    out.push(
      `${p.person?.name ?? p.employment.personId} · ${p.employment.employer} [${p.employment.id}]`,
      `${p.activeCount} active paycheck(s): gross ${decimal(p.grossCents)}, combined withholding ${decimal(p.combinedWithholdingCents)}, net ${decimal(p.netCents)}`,
      p.warning,
    );
    for (const check of p.paychecks)
      out.push(
        `  ${check.date} [${check.id}] ${check.voided ? "VOID" : "active"} · gross ${check.gross} · withholding ${check.withholding} · net ${check.net} · deposit ${check.transactionId || "unlinked"} · ${check.notes}`,
      );
  }
  out.push("", "ANNUAL W-2 FACTS (separate from payroll and payments)");
  out.push(
    `${s.wageSummary.count} active statement(s); ${s.wageSummary.needsReview} need review. Totals include drafts and changed sources.`,
  );
  for (const b of WAGE_BOXES)
    out.push(
      `Active total · ${b.label}: ${s.wageSummary.boxes[b.key] === null ? "unknown or no statements" : decimal(s.wageSummary.boxes[b.key]!)}`,
    );
  for (const w of s.wages) {
    out.push(
      `[${w.id}] ${w.employer} · person ${w.personId} · statement ${w.statementReference} · ${w.statementKind} · ${w.status}${w.sourceChanged ? " · SOURCE CHANGED" : ""} · inbox ${w.sourceItemId || "none"}`,
    );
    for (const b of WAGE_BOXES)
      out.push(`  ${b.label}: ${w[b.key] === null ? "unknown" : decimal(w[b.key]!)}`);
    out.push(`  Notes: ${w.notes}`);
  }
  out.push("", "BUSINESS AND RENTAL WORKPAPERS");
  for (const a of s.activities) {
    const activityLines = s.lines.filter((w) => w.activityId === a.id);
    let income = 0n,
      expense = 0n;
    for (const w of activityLines) {
      if (w.status === "excluded") continue;
      const group = taxLine(w.line)!.group;
      if (group === "income") income += BigInt(w.amountCents);
      else if (group === "expense") expense += BigInt(w.amountCents);
    }
    out.push(
      `${a.name} [${a.id}] · Schedule ${a.kind === "business" ? "C" : "E"} · ${a.archived ? "archived" : "active"}`,
      `Reporting member ${a.personId} · book ${a.bookId || "unrestricted"} · ${a.classification} · ${a.ownership}`,
      `Entered income ${decimal(income)}, expenses ${decimal(expense)}, net before limitations ${decimal(income - expense)}`,
    );
    if (a.trust)
      out.push(
        trustSummary(a.trust),
        a.trust.method === "beneficiary"
          ? "Schedule E Part III · beneficiary amount only."
          : a.trust.method === "grantor"
            ? "Verify grantor treatment and split the property amounts once."
            : "Separate fiduciary review required before household attribution.",
      );
    if (a.kind === "rental" && a.trust?.method !== "beneficiary")
      out.push(
        `Property: ${a.location || "unknown"} · ready for rent ${a.availableDate || "unknown"} · rental days ${a.rentalDays ?? "unknown"} · personal days ${a.personalDays ?? "unknown"}`,
        `Prior depreciation ${a.priorDepreciationCents === null ? "unknown" : decimal(a.priorDepreciationCents)} · suspended losses ${a.suspendedLossCents === null ? "unknown" : decimal(a.suspendedLossCents)}`,
      );
    out.push(
      `Activity notes: ${a.notes}${a.sourceChanged ? " · SOURCE CHANGED" : ""} · inbox ${a.sourceItemId || "none"}`,
    );
    for (const w of s.lines.filter((w) => w.activityId === a.id)) {
      out.push(
        `  [${w.id}] ${taxLine(w.line)!.label}: ${decimal(w.amountCents)} · ${w.status}${w.sourceChanged ? " · SOURCE CHANGED" : ""} · transaction ${w.transactionId || "manual"} · inbox ${w.sourceItemId || "none"} · ${w.notes}`,
      );
      if (a.kind === "business" && w.line === "business-costs" && w.status !== "excluded")
        out.push(
          "    UNRESOLVED: classify these expenses into the target-year Schedule C categories. General business expenses are not automatically Other expenses.",
        );
    }
  }
  out.push("", "PAYMENTS, REFUNDS AND APPLIED CREDITS (separate from withholding)");
  for (const p of s.payments)
    out.push(
      `[${p.id}] ${p.jurisdiction} · ${p.kind} · ${p.date} · ${decimal(p.amountCents)} · ${p.status}${p.sourceChanged ? " · SOURCE CHANGED" : ""} · period ${p.period} · confirmation ${p.confirmation} · transaction ${p.transactionId || "manual"} · inbox ${p.sourceItemId || "none"} · ${p.notes}`,
    );
  out.push("", "EVIDENCE INDEX (metadata only)");
  for (const item of s.evidence) {
    out.push(`[${item.id}] ${item.title} · ${item.text}`);
    for (const d of item.documents)
      out.push(`  [${d.id}] ${d.name} · ${d.size} bytes · SHA-256 ${d.sha256}`);
  }
  out.push("", "OFFICIAL REFERENCES (edition may differ from tax year)");
  for (const r of s.references) out.push(`${r.title} · ${r.year} · ${r.href}`);
  out.push(
    `Reference catalog reviewed: ${s.referencesReviewed}`,
    "Keep this private handoff alongside the preparation JSON, workpaper/payment CSVs and original tax documents. Later edits require a new export.",
  );
  return out.join("\n") + "\n";
}
