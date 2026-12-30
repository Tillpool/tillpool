import { inboxApprovalKey } from "./inbox-approval.js";
import { inboxFilingAccount, inboxNeedsApproval } from "./inbox-filing.js";
import { validateIncomeBreakdown } from "./income-breakdown.js";
import {
  calculatedAmount,
  validateAmountCalculation,
  sourceContainsAmount,
} from "./agent-evidence.js";
import type { Command, Income, Purchase, State } from "./domain.js";
import type { HouseholdTransaction } from "./household.js";
import type { DocumentProposal } from "./document-review-rules.js";
import { replyEvidenceMatches } from "./document-review-rules.js";
import { paymentAccount } from "./accounts.js";
import { completeSecretaryDraft } from "./secretary-draft.js";
import { decimal, parseMoney } from "./money.js";
import { portfolioData } from "./portfolio.js";
import { canonical, check, id, object, text, timestamp, voidedSet } from "./validation.js";
import { intakeSource, intakeTransactionIds, workspaceData, type IntakeItem } from "./workspace.js";

export type EntryCommand = Extract<
  Command,
  { type: "purchase" | "income" | "personal-expense" | "household-income" }
>;
export interface DocumentEntryCommand {
  id: string;
  expectedRevision: number;
  type: "document-entry";
  payload: {
    itemId: string;
    source: string;
    draftId: string;
    recordedAt: string;
    actor: "user" | "secretary";
    entry?: { type: EntryCommand["type"]; payload: EntryCommand["payload"] };
    proposal: DocumentProposal;
  };
}
export interface RevisionTarget {
  id: string;
  kind: "expense" | "income";
  bookId: string;
  personId: string;
  payee: string;
  date: string;
  amount: string;
  category: string;
  memo: string;
  expectedRecord: string;
}
function revisionTargetFromPurchase(p: Purchase): RevisionTarget {
  return {
    id: p.id,
    kind: "expense",
    bookId: p.bookId,
    personId: "",
    payee: p.payee,
    date: p.date,
    amount: decimal(BigInt(p.totalCents)),
    category: p.category,
    memo: p.memo,
    expectedRecord: canonical(p),
  };
}
function revisionTargetFromIncome(i: Income): RevisionTarget {
  return {
    id: i.id,
    kind: "income",
    bookId: i.bookId,
    personId: "",
    payee: i.payer,
    date: i.date,
    amount: decimal(BigInt(i.grossCents)),
    category: i.category,
    memo: i.memo,
    expectedRecord: canonical(i),
  };
}
function revisionTargetFromHousehold(h: HouseholdTransaction): RevisionTarget {
  return {
    id: h.id,
    kind: h.type === "expense" ? "expense" : "income",
    bookId: "household",
    personId: h.type === "income" ? h.recipient : "",
    payee: h.type === "income" ? h.payer : h.payee,
    date: h.date,
    amount: decimal(BigInt(h.cents)),
    category: h.category,
    memo: h.memo,
    expectedRecord: canonical(h),
  };
}
export function revisionTarget(
  state: State,
  targetId: string,
  includeVoided = false,
): RevisionTarget | undefined {
  if (!includeVoided && state.voids.some((v) => v.targetId === targetId)) return;
  const p = state.purchases.find((p) => p.id === targetId);
  if (p) return revisionTargetFromPurchase(p);
  const i = state.incomes.find((i) => i.id === targetId);
  if (i) return revisionTargetFromIncome(i);
  const h = state.householdTransactions.find((h) => h.id === targetId);
  if (h) return revisionTargetFromHousehold(h);
  return undefined;
}
export function revisionTargets(state: State, includeVoided = false): RevisionTarget[] {
  const voided = includeVoided ? null : voidedSet(state);
  const targets: RevisionTarget[] = [];
  for (const p of state.purchases)
    if (!voided?.has(p.id)) targets.push(revisionTargetFromPurchase(p));
  for (const i of state.incomes) if (!voided?.has(i.id)) targets.push(revisionTargetFromIncome(i));
  for (const h of state.householdTransactions)
    if (!voided?.has(h.id)) targets.push(revisionTargetFromHousehold(h));
  return targets.sort((a, b) => b.date.localeCompare(a.date));
}
export function documentDrafts(item: IntakeItem): NonNullable<IntakeItem["drafts"]> {
  return item.drafts ?? [];
}
/** Preserve account routes, income fees, ownership allocation and receipt evidence on correction. */
function revisedEntry(
  state: State,
  proposal: DocumentProposal,
): DocumentEntryCommand["payload"]["entry"] {
  const target = revisionTarget(state, proposal.revision!.targetId);
  check(
    target && target.expectedRecord === proposal.revision!.expectedRecord,
    "The original transaction changed. Review the revision again.",
  );
  check(
    target.kind === proposal.kind &&
      target.bookId === proposal.bookId &&
      target.personId === proposal.personId,
    "A document revision cannot change transaction type, book, recipient or account route.",
  );
  const portfolio = portfolioData(state);
  check(
    !portfolio.invoicePayments.some(
      (p) => p.transactionId === target.id && !state.voids.some((v) => v.targetId === p.id),
    ) && !portfolio.paychecks.some((p) => !p.voided && p.transactionId === target.id),
    "This income is linked to an invoice payment or paycheck. Correct it in the manual accounting workflow so those links remain consistent.",
  );
  const p = state.purchases.find((p) => p.id === target.id);
  const i = state.incomes.find((i) => i.id === target.id);
  const h = state.householdTransactions.find((h) => h.id === target.id);
  const common = { date: proposal.date, memo: proposal.memo, category: proposal.category };
  if (p)
    return {
      type: "purchase",
      payload: {
        ...common,
        bookId: p.bookId,
        payee: proposal.payee,
        total: proposal.amount,
        businessPercent: decimal(BigInt(p.businessBasisPoints)),
        fundingAccountId: p.fundingAccountId,
      },
    };
  if (i)
    return {
      type: "income",
      payload: {
        ...common,
        bookId: i.bookId,
        payer: proposal.payee,
        gross: proposal.amount,
        fees: decimal(BigInt(i.feesCents)),
        channel: i.channel,
        reference: i.reference,
        destinationAccountId: i.destinationAccountId,
      },
    };
  if (h!.type === "income")
    return {
      type: "household-income",
      payload: {
        ...common,
        payer: proposal.payee,
        amount: proposal.amount,
        recipient: h!.recipient,
        reference: h!.reference,
        destinationAccountId: h!.destinationAccountId,
      },
    };
  return {
    type: "personal-expense",
    payload: {
      ...common,
      payee: proposal.payee,
      amount: proposal.amount,
      fundingAccountId: h!.fundingAccountId,
    },
  };
}
/** A source amount already used by this item needs an explicit correction, not another posting. */
export function hasFiledAmountEvidence(item: IntakeItem, proposal: DocumentProposal): boolean {
  const pointers = (candidates: DocumentProposal["reviewedCandidates"]) =>
    candidates
      .filter((c) => ["amount", "gross", "fees", "net"].includes(c.field))
      .flatMap((c) => [c.source, ...(c.calculation?.inputs.map((i) => i.source) ?? [])]);
  const incoming = pointers(proposal.reviewedCandidates);
  return documentDrafts(item).some(
    (d) =>
      d.transactionId &&
      pointers(d.proposal.reviewedCandidates).some((saved) =>
        incoming.some(
          (amount) =>
            saved.sourceId === amount.sourceId &&
            saved.page === amount.page &&
            saved.line === amount.line,
        ),
      ),
  );
}
/** Derive the posting from saved fields and household permission, never an agent account choice. */
export function secretaryNewEntry(
  state: State,
  item: IntakeItem,
  proposal: DocumentProposal,
): NonNullable<DocumentEntryCommand["payload"]["entry"]> {
  const accountId = inboxFilingAccount(item, proposal.kind);
  check(
    accountId && item.instructions?.text.trim(),
    "This item does not authorize filing this transaction type.",
  );
  check(!proposal.questions?.length, "Resolve this entry's questions before automatic filing.");
  validateIncomeBreakdown(proposal);
  check(
    proposal.fees === undefined ||
      parseMoney(proposal.fees) === 0n ||
      item.instructions?.incomeFeesAllowed === true,
    "This item does not authorize processing fees. Allow source-backed fees or review the payout manually.",
  );
  check(
    proposal.reviewedCandidates.every((candidate) =>
      replyEvidenceMatches(item, proposal.draftId, candidate),
    ),
    "A household reply may supply financial evidence only for its named entry.",
  );
  check(
    !proposal.revision &&
      proposal.bookId === (item.bookId || "household") &&
      completeSecretaryDraft(state, proposal),
    "Only complete income or expenses in this item's book can be filed automatically.",
  );
  check(
    proposal.kind !== "income" ||
      proposal.bookId !== "household" ||
      (proposal.personId || "household") === (item.personId || "household"),
    "Income must use this item's selected recipient.",
  );
  const incomingAmounts = [
    parseMoney(proposal.amount),
    ...(proposal.net !== undefined ? [parseMoney(proposal.net)] : []),
  ];
  const voided = voidedSet(state);
  let duplicate = false;
  if (proposal.kind === "expense") {
    if (proposal.bookId === "household") {
      duplicate = state.householdTransactions.some(
        (h) =>
          h.type === "expense" &&
          !voided.has(h.id) &&
          h.date === proposal.date &&
          incomingAmounts.includes(BigInt(h.cents)),
      );
    } else {
      duplicate = state.purchases.some(
        (p) =>
          !voided.has(p.id) &&
          p.bookId === proposal.bookId &&
          p.date === proposal.date &&
          incomingAmounts.includes(BigInt(p.totalCents)),
      );
    }
  } else if (proposal.bookId === "household") {
    duplicate = state.householdTransactions.some(
      (h) =>
        h.type === "income" &&
        !voided.has(h.id) &&
        h.date === proposal.date &&
        incomingAmounts.includes(BigInt(h.cents)),
    );
  } else {
    duplicate = state.incomes.some(
      (i) =>
        !voided.has(i.id) &&
        i.bookId === proposal.bookId &&
        i.date === proposal.date &&
        (incomingAmounts.includes(BigInt(i.grossCents)) ||
          incomingAmounts.includes(BigInt(i.netCents))),
    );
  }
  check(
    !duplicate,
    "A recorded transaction of this type has the same date and amount. Review this possible duplicate manually.",
  );
  if (inboxNeedsApproval(item, proposal.kind)) {
    const saved = documentDrafts(item).find((d) => d.id === proposal.draftId);
    check(
      saved?.approval?.key === inboxApprovalKey(item, proposal),
      "This entry needs independent agent approval for its current source and fields.",
    );
  }
  check(
    !hasFiledAmountEvidence(item, proposal),
    "This source amount already belongs to a saved transaction. Select that record for correction instead of recording it again.",
  );
  const account = paymentAccount(state, accountId);
  check(
    proposal.kind === "income"
      ? account.bookId === proposal.bookId && account.paymentType === "bank"
      : account.bookId === "household" || account.bookId === proposal.bookId,
    "Choose an authorized account for this book and transaction type.",
  );
  const fields =
    proposal.fees !== undefined
      ? (["payee", "date", "amount", "fees", "net"] as const)
      : (["payee", "date", "amount"] as const);
  for (const field of fields) {
    const evidence = proposal.reviewedCandidates.find(
      (c) => c.field === field && c.value === proposal[field],
    );
    check(
      proposal.kind !== "income" || !evidence?.calculation,
      "Income filing needs stated receipt amounts. Review calculated income manually.",
    );
    if (field === "amount" && evidence?.calculation) {
      check(
        calculatedAmount(validateAmountCalculation(evidence.calculation)) === proposal.amount,
        "The entry calculation changed. Review it again.",
      );
      continue;
    }
    const numeric = field !== "payee" && field !== "date";
    if (numeric) {
      check(
        evidence && sourceContainsAmount(evidence.source.snippet, proposal[field]!),
        proposal.fees !== undefined
          ? "Payout gross receipts, fees and net deposit each need a stated nonnegative source amount."
          : "Automatic filing needs direct source evidence for every payee, ISO date, amount and any processing fees/net deposit. Review the draft manually.",
      );
      continue;
    }
    check(
      evidence?.source.snippet && evidence.source.snippet.includes(proposal[field]!),
      "Automatic filing needs direct source evidence for every payee, ISO date, amount and any processing fees/net deposit. Review the draft manually.",
    );
  }
  if (proposal.kind === "income") {
    const common = {
      date: proposal.date,
      payer: proposal.payee,
      category: proposal.category,
      memo: proposal.memo,
      reference: "",
      destinationAccountId: account.id,
    };
    return proposal.bookId === "household"
      ? {
          type: "household-income",
          payload: { ...common, amount: proposal.amount, recipient: item.personId || "household" },
        }
      : {
          type: "income",
          payload: {
            ...common,
            bookId: proposal.bookId,
            gross: proposal.amount,
            fees: proposal.fees ?? "0.00",
            channel: "Other",
          },
        };
  }
  const common = {
    date: proposal.date,
    payee: proposal.payee,
    category: proposal.category,
    memo: proposal.memo,
    fundingAccountId: account.id,
  };
  return proposal.bookId === "household"
    ? { type: "personal-expense", payload: { ...common, amount: proposal.amount } }
    : {
        type: "purchase",
        payload: {
          ...common,
          bookId: proposal.bookId,
          total: proposal.amount,
          businessPercent: "100",
        },
      };
}
/** Runs inside the store's one atomic command; failure leaves both the ledger and links unchanged. */
export function applyDocumentEntry(
  input: State,
  operationId: string,
  raw: Record<string, unknown>,
  apply: (state: State, command: Command, preservedIncomeChannel?: string) => State,
): State {
  const itemId = id(raw.itemId),
    draftId = id(raw.draftId),
    recordedAt = timestamp(raw.recordedAt);
  const item = workspaceData(input).inbox.find((i) => i.id === itemId);
  check(
    item &&
      item.status !== "trashed" &&
      intakeSource(item) === text(raw.source, "Inbox source", 200000),
    "Inbox source or instructions changed. Reopen the current item before saving.",
  );
  check(raw.actor === "user" || raw.actor === "secretary", "Choose a document entry actor.");
  const existing = documentDrafts(item).find((d) => d.id === draftId);
  check(!existing?.transactionId, "This transaction draft has already been saved.");
  const proposal = raw.proposal as DocumentProposal | undefined;
  check(proposal, "Review a source-linked transaction proposal before saving.");
  const revision = proposal.revision;
  // The caller has already handled retries of a completed parent. A new parent
  // must create its own children, even if an independent operation would match.
  check(
    !input.operations.some(
      (o) => o.id === `${operationId}.record` || (revision && o.id === `${operationId}.void`),
    ),
    "Document entry child operation ID already used.",
  );
  check(
    proposal.sourceItemId === item.id &&
      proposal.originalNotes === item.text &&
      canonical(proposal.documentIds) === canonical(item.documents.map((d) => d.id)),
    "Keep the transaction's original source links.",
  );
  if (raw.actor === "secretary") {
    check(
      item.status === "new" &&
        (revision
          ? item.instructions?.revisionMode === "apply" &&
            item.instructions.targetIds.includes(revision.targetId) &&
            item.instructions.text.trim()
          : !!inboxFilingAccount(item, proposal.kind)),
      "This item does not authorize this Secretary transaction.",
    );
    check(
      existing && canonical(existing.proposal) === canonical(proposal),
      "Save the verified transaction draft before applying it.",
    );
    if (revision) {
      check(
        !proposal.questions?.length,
        "Resolve this entry's questions before automatic revision.",
      );
      check(
        proposal.reviewedCandidates.every((candidate) =>
          replyEvidenceMatches(item, proposal.draftId, candidate),
        ),
        "A household reply may supply financial evidence only for its named entry.",
      );
      const before = revisionTarget(input, revision.targetId);
      check(before, "Choose an active, unlinked transaction to revise.");
      for (const field of ["payee", "date", "amount"] as const) {
        if (proposal[field] === before[field]) continue;
        const evidence = proposal.reviewedCandidates.find(
          (c) => c.field === field && c.value === proposal[field],
        );
        check(
          evidence &&
            (field === "amount"
              ? sourceContainsAmount(evidence.source.snippet, proposal.amount)
              : evidence.source.snippet.includes(proposal[field])),
          "Changed financial fields need direct source evidence before automatic revision. Review the draft manually.",
        );
      }
    }
  }
  let state = input;
  let entry = raw.entry as DocumentEntryCommand["payload"]["entry"];
  if (raw.actor === "secretary" && !revision) {
    check(!raw.entry, "Secretary entries must use the verified proposal.");
    entry = secretaryNewEntry(input, item, proposal);
  }
  let receiptIds: string[] = [];
  let preservedIncomeChannel: string | undefined;
  if (revision) {
    check(!raw.entry, "A revision must use its verified proposal.");
    entry = revisedEntry(state, proposal!);
    const original = [...state.purchases, ...state.incomes, ...state.householdTransactions].find(
      (r) => r.id === revision.targetId,
    )!;
    receiptIds = original.receiptIds;
    preservedIncomeChannel = state.incomes.find((i) => i.id === revision.targetId)?.channel;
    state = apply(state, {
      id: `${operationId}.void`,
      expectedRevision: state.revision,
      type: "void",
      payload: {
        targetId: revision.targetId,
        reason: `${raw.actor === "secretary" ? "AI Secretary" : "Document revision"}: ${text(revision.reason, "Revision reason", 450)}`,
        recordedAt,
      },
    });
  }
  check(
    entry && ["purchase", "income", "personal-expense", "household-income"].includes(entry.type),
    "Choose an income or expense entry.",
  );
  object(entry.payload);
  const transactionId = `${operationId}.record`;
  state = apply(
    state,
    {
      id: transactionId,
      expectedRevision: state.revision,
      ...entry,
    } as EntryCommand,
    preservedIncomeChannel,
  );
  if (receiptIds.length) {
    const replacement = [...state.purchases, ...state.incomes, ...state.householdTransactions].find(
      (r) => r.id === transactionId,
    )!;
    replacement.receiptIds = [...receiptIds];
  }
  const value = documentEntryItem(state, item, draftId, transactionId, proposal);
  state = apply(state, {
    id: operationId,
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: { kind: "intake", value },
  });
  return state;
}
/** Reconstruct the source update from the audited proposal and actual posted record. */
export function documentEntryItem(
  state: State,
  item: IntakeItem,
  draftId: string,
  transactionId: string,
  proposal: DocumentProposal,
): IntakeItem {
  const drafts = structuredClone(documentDrafts(item));
  const existing = drafts.find((d) => d.id === draftId);
  const posted = revisionTarget(state, transactionId, true);
  check(posted, "Document entry history is missing its financial record.");
  const postedIncome = state.incomes.find((i) => i.id === transactionId);
  const { fees: _fees, net: _net, ...baseProposal } = proposal;
  const savedProposal = {
    ...baseProposal,
    draftId,
    kind: posted.kind,
    bookId: posted.bookId,
    ...(posted.kind === "income" && posted.bookId === "household"
      ? { personId: posted.personId }
      : {}),
    payee: posted.payee,
    date: posted.date,
    amount: posted.amount,
    category: posted.category,
    memo: posted.memo,
    ...(proposal.fees !== undefined && postedIncome
      ? {
          fees: decimal(BigInt(postedIncome.feesCents)),
          net: decimal(BigInt(postedIncome.netCents)),
        }
      : {}),
    reviewedCandidates: proposal.reviewedCandidates.filter((candidate) => {
      if (proposal.fees !== undefined && ["fees", "net"].includes(candidate.field)) {
        return (
          !!postedIncome &&
          candidate.value ===
            decimal(
              BigInt(candidate.field === "fees" ? postedIncome.feesCents : postedIncome.netCents),
            )
        );
      }
      const field =
        candidate.field === "gross" && posted.kind === "income" && posted.bookId !== "household"
          ? "amount"
          : ["net", "premium"].includes(candidate.field)
            ? "amount"
            : candidate.field;
      return (
        ["payee", "date", "amount"].includes(field) &&
        candidate.value === posted[field as "payee" | "date" | "amount"]
      );
    }),
  };
  if (existing) {
    existing.transactionId = transactionId;
    existing.proposal = savedProposal;
  } else drafts.push({ id: draftId, proposal: savedProposal, transactionId });
  const transactionIds = [...new Set([...intakeTransactionIds(item), transactionId])];
  check(transactionIds.length <= 200, "At most 200 transactions can be linked to an item.");
  return {
    ...item,
    transactionIds,
    ...(drafts.length ? { drafts } : {}),
    status: drafts.some((d) => !d.transactionId) ? "new" : "reviewed",
  };
}
