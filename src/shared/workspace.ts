import { validateSecretaryMessage, type SecretaryMessage } from "./secretary-messages.js";
import type { InboxFilingGrant } from "./inbox-approval.js";
import { validateAmountCalculation, calculatedAmount } from "./agent-evidence.js";
import {
  validateDocumentReviewRule,
  type DocumentReviewRule,
  type DocumentProposal,
} from "./document-review.js";
import {
  allMediaDocuments,
  validateMediaValue,
  type MediaRecord,
  type MediaPolicy,
  type MediaValidationContext,
} from "./media.js";
import type { Paycheck } from "./portfolio.js";
import type { Account, Book, State } from "./domain.js";
import { check, id, text, integer, validDate, object, canonical, timestamp } from "./validation.js";
import { parseMoney } from "./money.js";
import { documentEntryItem, revisionTarget } from "./document-transactions.js";
import { validateIncomeBreakdown } from "./income-breakdown.js";

export { CATEGORY_DEFAULTS } from "./category-defaults.js";
import { CATEGORY_DEFAULTS } from "./category-defaults.js";
export type CategoryScope = keyof typeof CATEGORY_DEFAULTS;
export interface Person {
  id: string;
  name: string;
  archived: boolean;
}
export interface CategorySetting {
  id: string;
  scope: CategoryScope;
  name: string;
  archived: boolean;
}
export const FREQUENCIES = [
  "weekly",
  "biweekly",
  "semimonthly",
  "monthly",
  "quarterly",
  "yearly",
] as const;
export type Frequency = (typeof FREQUENCIES)[number];
export interface Employment {
  id: string;
  personId: string;
  employer: string;
  title: string;
  startDate: string;
  endDate: string;
  annualGross: string;
  frequency: Frequency;
  notes: string;
}
export interface Benefit {
  id: string;
  personId: string;
  employmentId: string;
  name: string;
  kind: "401k" | "403b" | "IRA" | "HSA" | "other";
  year: number;
  employeeGoal: string;
  combinedLimit: string;
  annualEligiblePay: string;
  matchPercent: string;
  matchCapPercent: string;
  notes: string;
}
export interface Contribution {
  id: string;
  benefitId: string;
  date: string;
  employee: string;
  employer: string;
  notes: string;
  voided: boolean;
}
export interface RecurringPayment {
  id: string;
  bookId: string;
  personId: string;
  name: string;
  payee: string;
  amount: string;
  frequency: Frequency;
  nextDate: string;
  category: string;
  accountId: string;
  kind: "subscription" | "insurance" | "utilities" | "income" | "other";
  status: "active" | "paused" | "cancelled";
  notes: string;
}
export const MAX_DOCUMENT_BYTES = 1024 * 1024 * 1024;
export interface DocumentRef {
  id: string;
  name: string;
  type: string;
  size: number;
  sha256: string;
  location: "server" | "browser" | "directory";
  storageKey: string;
}
export interface IntakeItem {
  id: string;
  title: string;
  text: string;
  kind: "expense" | "income" | "employment" | "insurance" | "other";
  bookId: string;
  personId: string;
  documents: DocumentRef[];
  status: "new" | "reviewed" | "archived" | "trashed";
  recordedAt: string;
  transactionIds: string[];
  replies?: IntakeReply[];
  instructions?: {
    text: string;
    revisionMode: "suggest" | "apply";
    expenseAccountId?: string;
    expenseApproval?: "manual" | "auto";
    incomeAccountId?: string;
    incomeApproval?: "manual" | "auto";
    incomeFeesAllowed?: boolean;
    targetIds: string[];
  };
  drafts?: {
    id: string;
    proposal: DocumentProposal;
    transactionId: string;
    approval?: InboxFilingGrant;
  }[];
  draftControl?: { version: string; owner: "user" | "secretary" };
  review?: { reviewedAt: string; proposal: DocumentProposal };
  preparation?: {
    preparedAt: string;
    reportId: string;
    summary: string;
    questions?: string[];
  };
}
export interface IntakeReply {
  id: string;
  draftId: string;
  text: string;
  questions: string[];
  recordedAt: string;
}
export const intakeTransactionIds = (item: IntakeItem): string[] => [...item.transactionIds];
export const intakeSource = (item: IntakeItem) =>
  canonical({
    id: item.id,
    title: item.title,
    text: item.text,
    kind: item.kind,
    bookId: item.bookId,
    personId: item.personId,
    documents: item.documents,
    instructions: item.instructions,
    ...(item.replies !== undefined ? { replies: item.replies } : {}),
    ...(item.draftControl ? { draftVersion: item.draftControl.version } : {}),
  });
export interface NewBook {
  id: string;
  name: string;
  owner: string;
}
export interface WorkspaceValues {
  "secretary-message": SecretaryMessage;
  media: MediaRecord;
  "media-policy": MediaPolicy;
  "review-rule": DocumentReviewRule;
  category: CategorySetting;
  person: Person;
  employment: Employment;
  benefit: Benefit;
  contribution: Contribution;
  recurring: RecurringPayment;
  intake: IntakeItem;
  book: NewBook;
}
export type WorkspaceChange = {
  [K in keyof WorkspaceValues]: {
    id: string;
    type: K;
    value: WorkspaceValues[K];
    documentCommand?: Record<string, unknown>;
  };
}[keyof WorkspaceValues];
export type WorkspaceCommand = {
  [K in keyof WorkspaceValues]: {
    id: string;
    expectedRevision: number;
    type: "workspace-change";
    payload: { kind: K; value: WorkspaceValues[K] };
  };
}[keyof WorkspaceValues];
export interface WorkspaceData {
  secretaryMessages: SecretaryMessage[];
  media: MediaRecord[];
  mediaPolicies: MediaPolicy[];
  reviewRules: DocumentReviewRule[];
  categories: CategorySetting[];
  people: Person[];
  employments: Employment[];
  benefits: Benefit[];
  contributions: Contribution[];
  recurring: RecurringPayment[];
  inbox: IntakeItem[];
}
const collection = {
  "secretary-message": "secretaryMessages",
  media: "media",
  "media-policy": "mediaPolicies",
  "review-rule": "reviewRules",
  category: "categories",
  person: "people",
  employment: "employments",
  benefit: "benefits",
  contribution: "contributions",
  recurring: "recurring",
  intake: "inbox",
} as const;
export function workspaceData(state: Pick<State, "people" | "workspaceChanges">): WorkspaceData {
  const data: WorkspaceData = {
    secretaryMessages: [],
    media: [],
    mediaPolicies: [],
    reviewRules: [],
    categories: Object.entries(CATEGORY_DEFAULTS).flatMap(([scope, names]) =>
      names.map((name, index) => ({
        id: `${scope}:${index}`,
        scope: scope as CategoryScope,
        name,
        archived: false,
      })),
    ),
    people: [...state.people],
    employments: [],
    benefits: [],
    contributions: [],
    recurring: [],
    inbox: [],
  };
  const indices = new Map<string, Map<string, number>>();
  for (const [k, rows] of [
    ["categories", data.categories],
    ["people", data.people],
  ] as const) {
    const map = new Map<string, number>();
    rows.forEach((row, i) =>
      map.set(
        k === "categories"
          ? `${(row as CategorySetting).scope}:${(row as CategorySetting).name}`
          : (row as { id: string }).id,
        i,
      ),
    );
    indices.set(k, map);
  }
  for (const change of state.workspaceChanges) {
    if (change.type === "book") continue;
    const target = collection[change.type];
    const rows = data[target] as { id: string }[];
    let map = indices.get(target);
    if (!map) {
      map = new Map<string, number>();
      indices.set(target, map);
    }
    const key =
      change.type === "category" ? `${change.value.scope}:${change.value.name}` : change.value.id;
    const index = map.get(key);
    if (index === undefined) {
      map.set(key, rows.length);
      rows.push(change.value);
    } else rows[index] = change.value;
  }
  return data;
}
export function categoryNames(
  state: Pick<State, "people" | "workspaceChanges">,
  scope: CategoryScope,
  includeArchived = false,
): string[] {
  return workspaceData(state)
    .categories.filter((c) => c.scope === scope && (includeArchived || !c.archived))
    .map((c) => c.name);
}
export function knownPayees(state: State): string[] {
  return [
    ...new Set([
      ...state.portfolioEvents.flatMap((e) =>
        e.type === "shared-expense"
          ? [e.value.payee]
          : e.type === "settlement"
            ? [e.value.payer]
            : [],
      ),
      ...state.purchases.map((p) => p.payee),
      ...state.incomes.map((i) => i.payer),
      ...state.householdTransactions.map((t) => (t.type === "expense" ? t.payee : t.payer)),
      ...workspaceData(state).recurring.map((r) => r.payee),
    ]),
  ].sort((a, b) => a.localeCompare(b));
}
export function personName(state: State, personId: string): string {
  return personId === "household"
    ? "Household"
    : (workspaceData(state).people.find((p) => p.id === personId)?.name ?? personId);
}
function bool(v: unknown) {
  check(typeof v === "boolean", "Choose a valid status.");
}
function moneyField(v: unknown) {
  parseMoney(text(v, "Amount", 30));
}
function enumValue(v: unknown, values: readonly string[], label: string) {
  check(typeof v === "string" && values.includes(v), `Choose a valid ${label}.`);
}
export function validateDocument(value: unknown): DocumentRef {
  const d = object(value);
  id(d.id);
  text(d.name, "Document name", 240);
  text(d.type, "Document type", 140, true);
  integer(d.size, 1, MAX_DOCUMENT_BYTES);
  text(d.sha256, "Document checksum", 64);
  check(/^[a-f0-9]{64}$/.test(d.sha256 as string), "Invalid document checksum.");
  enumValue(d.location, ["server", "browser", "directory"], "document location");
  id(d.storageKey);
  check(d.id === d.storageKey, "Invalid document storage key.");
  return d as unknown as DocumentRef;
}
interface WorkspaceValidationContext {
  data: WorkspaceData;
  booksById: Map<string, Book>;
  accountsById: Map<string, Account>;
  recordIds: Set<string>;
  media: MediaValidationContext;
  peopleIds: Set<string>;
}

export function validateWorkspaceValue(
  state: State,
  kind: keyof WorkspaceValues,
  value: unknown,
  ctx?: WorkspaceValidationContext,
): void {
  const v = object(value);
  id(v.id);
  const data = ctx ? ctx.data : workspaceData(state);
  const person = (key: unknown, optional = false) =>
    check(
      (optional && key === "") ||
        (ctx ? ctx.peopleIds.has(key as string) : data.people.some((p) => p.id === key)),
      "Choose a household member.",
    );
  const book = (key: unknown, optional = false) =>
    check(
      (optional && key === "") ||
        (ctx ? ctx.booksById.has(key as string) : state.books.some((b) => b.id === key)),
      "Choose a book.",
    );
  const note = () => text(v.notes, "Notes", 4000, true);
  if (kind === "secretary-message") {
    validateSecretaryMessage(
      value,
      data.secretaryMessages.find((m) => m.id === v.id),
      state,
      data.secretaryMessages.map((m) => m.id),
    );
  } else if (kind === "media" || kind === "media-policy") {
    validateMediaValue(state, kind, value, ctx?.media);
  } else if (kind === "category") {
    enumValue(v.scope, Object.keys(CATEGORY_DEFAULTS), "category group");
    text(v.name, "Category name", 100);
    bool(v.archived);
    const collisions = data.categories.filter(
      (c) => c.scope === v.scope && c.name.toLowerCase() === (v.name as string).toLowerCase(),
    );
    check(
      collisions.every((c) => c.name === v.name),
      "A category with this name already exists.",
    );
    check(
      !v.archived ||
        data.categories.some((c) => c.scope === v.scope && c.name !== v.name && !c.archived),
      "Keep at least one active category in each group.",
    );
  } else if (kind === "review-rule") {
    const rule = validateDocumentReviewRule(v);
    check(canonical(rule) === canonical(v), "Use a normalized document review rule.");
    check(
      data.reviewRules.some((r) => r.id === v.id) || data.reviewRules.length < 1000,
      "Use at most 1000 review rules.",
    );
  } else if (kind === "person") {
    text(v.name, "Person name");
    bool(v.archived);
    check(v.id !== "household", "Use a separate ID for a person.");
  } else if (kind === "book") {
    text(v.name, "Business name");
    text(v.owner, "Business owner", 300);
    check(
      !state.books.some(
        (b) => b.id === v.id || b.name.toLowerCase() === (v.name as string).toLowerCase(),
      ),
      "A book with this ID or name already exists.",
    );
    check(/^business-[a-zA-Z0-9-]{1,45}$/.test(v.id as string), "Invalid business ID.");
  } else if (kind === "employment") {
    const previous = data.employments.find((e) => e.id === v.id);
    check(
      !previous ||
        previous.personId === v.personId ||
        !state.portfolioEvents.some((e) => e.type === "paycheck" && e.value.employmentId === v.id),
      "A job with paycheck history cannot move to another person.",
    );
    check(
      !previous ||
        previous.personId === v.personId ||
        !data.benefits.some((b) => b.employmentId === v.id),
      "A job with benefit plans cannot move to another person. Keep this job's person and create a separate job for another household member.",
    );
    person(v.personId);
    text(v.employer, "Employer");
    text(v.title, "Job title", 140, true);
    validDate(v.startDate);
    check(
      !state.portfolioEvents.some(
        (e) =>
          e.type === "paycheck" &&
          e.value.employmentId === v.id &&
          e.value.date < (v.startDate as string),
      ),
      "Employment start must be on or before every date in its paycheck history.",
    );
    if (v.endDate) {
      validDate(v.endDate);
      check((v.endDate as string) >= (v.startDate as string), "Employment end precedes its start.");
    } else text(v.endDate, "End date", 10, true);
    moneyField(v.annualGross);
    enumValue(v.frequency, FREQUENCIES, "pay frequency");
    note();
  } else if (kind === "benefit") {
    person(v.personId);
    text(v.name, "Account / plan name");
    check(
      v.employmentId === "" ||
        data.employments.some((e) => e.id === v.employmentId && e.personId === v.personId),
      "Choose this person's employer.",
    );
    enumValue(v.kind, ["401k", "403b", "IRA", "HSA", "other"], "benefit type");
    integer(v.year, 1900, 9999);
    const previous = data.benefits.find((b) => b.id === v.id);
    // Inspect every revision, including voids and contributions later moved to another plan.
    const hasContributionHistory =
      state.workspaceChanges.some((c) => c.type === "contribution" && c.value.benefitId === v.id) ||
      state.portfolioEvents.some(
        (e) => e.type === "paycheck" && e.value.contributions.some((c) => c.benefitId === v.id),
      );
    check(
      !previous || previous.personId === v.personId || !hasContributionHistory,
      "Keep the household member for a plan with contribution history. Create a new plan for another person.",
    );
    check(
      !previous || previous.year === v.year || !hasContributionHistory,
      "Keep the tracking year for a plan with contribution history. Create a new plan for another year.",
    );
    check(
      !previous || previous.employmentId === v.employmentId || !hasContributionHistory,
      "Keep the employer for a plan with contribution history. Create a new plan for another employer.",
    );
    for (const k of ["employeeGoal", "annualEligiblePay", "matchPercent", "matchCapPercent"])
      moneyField(v[k]);
    if (v.combinedLimit !== "") moneyField(v.combinedLimit);
    check(
      parseMoney(v.matchPercent as string) <= 10000n &&
        parseMoney(v.matchCapPercent as string) <= 10000n,
      "Match percentages must be between 0 and 100.",
    );
    note();
  } else if (kind === "contribution") {
    const benefit = data.benefits.find((b) => b.id === v.benefitId);
    check(benefit, "Choose a contribution account.");
    validDate(v.date);
    check(
      Number((v.date as string).slice(0, 4)) === benefit.year,
      "Contribution date must be in the plan's tracking year.",
    );
    moneyField(v.employee);
    moneyField(v.employer);
    check(
      parseMoney(v.employee as string) + parseMoney(v.employer as string) > 0n,
      "Enter an employee or employer contribution.",
    );
    bool(v.voided);
    note();
  } else if (kind === "recurring") {
    book(v.bookId);
    person(v.personId, true);
    text(v.name, "Payment name");
    text(v.payee, "Payee / payer");
    moneyField(v.amount);
    check(parseMoney(v.amount as string) > 0n, "Enter a positive recurring amount.");
    enumValue(v.frequency, FREQUENCIES, "frequency");
    validDate(v.nextDate);
    enumValue(
      v.kind,
      ["subscription", "insurance", "utilities", "income", "other"],
      "recurring type",
    );
    enumValue(v.status, ["active", "paused", "cancelled"], "payment status");
    const scope =
      v.kind === "income"
        ? v.bookId === "household"
          ? "household-income"
          : "business-income"
        : v.bookId === "household"
          ? "personal-expense"
          : "business-expense";
    check(
      data.categories.some((c) => c.scope === scope && c.name === v.category),
      "Choose a category for this book.",
    );
    const recAccount = ctx
      ? ctx.accountsById.get(v.accountId as string)
      : state.accounts.find((a) => a.id === v.accountId);
    check(
      recAccount &&
        recAccount.paymentType &&
        recAccount.bookId === v.bookId &&
        (v.kind !== "income" || recAccount.paymentType === "bank"),
      "Choose a payment account in this book.",
    );
    note();
  } else if (kind === "intake") {
    text(v.title, "Inbox title", 200);
    text(v.text, "Notes / pasted text", 50000, true);
    book(v.bookId, true);
    person(v.personId, true);
    enumValue(
      v.kind,
      ["expense", "income", "employment", "insurance", "other"],
      "information type",
    );
    enumValue(v.status, ["new", "reviewed", "archived", "trashed"], "inbox status");
    check(
      Array.isArray(v.documents) && v.documents.length <= 100,
      "Attach at most 100 documents per item.",
    );
    const existingDocsById = ctx
      ? ctx.media.docsById
      : new Map(allMediaDocuments(state).map((original) => [original.id, original]));
    for (const d of v.documents) {
      const doc = validateDocument(d);
      const previous = existingDocsById.get(doc.id);
      check(
        !previous || canonical(previous) === canonical(doc),
        "Document ID already belongs to different original metadata.",
      );
    }
    check(
      new Set(v.documents.map((d) => (d as DocumentRef).id)).size === v.documents.length,
      "Duplicate attached document.",
    );
    check((v.text as string).trim() || v.documents.length, "Write a note or attach a document.");
    text(v.recordedAt, "Recorded timestamp", 24);
    check(Number.isFinite(Date.parse(v.recordedAt as string)), "Invalid inbox timestamp.");
    if (v.replies !== undefined) {
      check(
        Array.isArray(v.replies) && v.replies.length <= 20,
        "Keep at most 20 replies per inbox item.",
      );
      const replyIds = new Set<string>();
      for (const raw of v.replies) {
        const reply = object(raw);
        const replyId = id(reply.id);
        check(!replyIds.has(replyId), "Reply IDs must be unique.");
        replyIds.add(replyId);
        text(reply.draftId, "Reply transaction", 100, true);
        if (reply.draftId) id(reply.draftId);
        text(reply.text, "Reply", 2000);
        timestamp(reply.recordedAt);
        check(
          Array.isArray(reply.questions) && reply.questions.length <= 10,
          "Keep at most ten questions with a reply.",
        );
        for (const question of reply.questions) text(question, "Replied question", 500);
      }
    }
    check(v.transactionId === undefined, "Use the transaction links collection.");
    const recordIds =
      ctx?.recordIds ??
      new Set([
        ...state.purchases.map((t) => t.id),
        ...state.incomes.map((t) => t.id),
        ...state.householdTransactions.map((t) => t.id),
      ]);
    check(
      Array.isArray(v.transactionIds) && v.transactionIds.length <= 200,
      "Link at most 200 financial records per item.",
    );
    check(
      new Set(v.transactionIds).size === v.transactionIds.length &&
        v.transactionIds.every((value) => recordIds.has(value as string)),
      "Choose distinct recorded income or expenses to link.",
    );
    if (v.instructions !== undefined) {
      const instructions = object(v.instructions);
      text(instructions.text, "Secretary instructions", 10000, true);
      enumValue(instructions.revisionMode, ["suggest", "apply"], "revision permission");
      if (instructions.expenseApproval !== undefined)
        enumValue(instructions.expenseApproval, ["manual", "auto"], "inbox expense approval");
      check(
        instructions.expenseApproval !== "auto" || !!instructions.expenseAccountId,
        "Agent approval requires a selected payment account.",
      );
      if (instructions.expenseAccountId !== undefined) {
        text(instructions.expenseAccountId, "Expense payment account", 100, true);
        const expAccount = instructions.expenseAccountId
          ? ctx
            ? ctx.accountsById.get(instructions.expenseAccountId as string)
            : state.accounts.find((a) => a.id === instructions.expenseAccountId)
          : undefined;
        check(
          !instructions.expenseAccountId ||
            ((instructions.text as string).trim() &&
              expAccount &&
              (expAccount.paymentType === "bank" || expAccount.paymentType === "card") &&
              (expAccount.bookId === "household" ||
                expAccount.bookId === (v.bookId || "household"))),
          "Filing expenses requires written instructions and a payment account for this book.",
        );
      }
      if (instructions.incomeApproval !== undefined)
        enumValue(instructions.incomeApproval, ["manual", "auto"], "inbox income approval");
      check(
        instructions.incomeApproval !== "auto" || !!instructions.incomeAccountId,
        "Income agent approval requires a selected destination account.",
      );
      if (instructions.incomeAccountId !== undefined) {
        text(instructions.incomeAccountId, "Income destination account", 100, true);
        const incAccount = instructions.incomeAccountId
          ? ctx
            ? ctx.accountsById.get(instructions.incomeAccountId as string)
            : state.accounts.find((a) => a.id === instructions.incomeAccountId)
          : undefined;
        check(
          !instructions.incomeAccountId ||
            ((instructions.text as string).trim() &&
              incAccount &&
              incAccount.paymentType === "bank" &&
              incAccount.bookId === (v.bookId || "household")),
          "Filing income requires written instructions and a bank account in this book.",
        );
      }
      check(
        instructions.incomeFeesAllowed === undefined ||
          typeof instructions.incomeFeesAllowed === "boolean",
        "Choose whether to allow income processing fees.",
      );
      check(
        instructions.incomeFeesAllowed !== true ||
          (instructions.incomeAccountId && v.bookId && v.bookId !== "household"),
        "Processing-fee permission requires a business book and an income bank account.",
      );
      check(
        Array.isArray(instructions.targetIds) &&
          instructions.targetIds.length <= 20 &&
          new Set(instructions.targetIds).size === instructions.targetIds.length &&
          instructions.targetIds.every((target) => recordIds.has(target as string)),
        "Select at most 20 existing transactions for the Secretary.",
      );
      check(
        instructions.revisionMode !== "apply" ||
          (instructions.targetIds.length > 0 && (instructions.text as string).trim()),
        "Applying revisions requires instructions and selected existing transactions.",
      );
    }
    const drafts = v.drafts === undefined ? [] : v.drafts;
    if (v.draftControl !== undefined) {
      const control = object(v.draftControl);
      id(control.version);
      enumValue(control.owner, ["user", "secretary"], "draft ownership");
    }
    check(
      Array.isArray(drafts) && drafts.length <= 50,
      "Keep at most 50 transaction drafts per item.",
    );
    check(
      new Set(drafts.map((draft) => object(draft).id)).size === drafts.length,
      "Transaction draft IDs must be unique.",
    );
    for (const draft of drafts) {
      const d = object(draft);
      id(d.id);
      if (d.approval !== undefined) {
        const approval = object(d.approval);
        check(
          /^[a-f0-9]{64}$/.test(text(approval.key, "Inbox approval fingerprint", 64)),
          "Invalid inbox approval fingerprint.",
        );
        text(approval.runner, "Inbox approval runner", 500);
        text(approval.reason, "Inbox approval reason", 1500);
      }
      check(
        d.transactionId === "" || v.transactionIds.includes(d.transactionId as string),
        "A saved draft must link to a record in this item.",
      );
      check(object(d.proposal).draftId === d.id, "Draft proposal ID does not match its entry.");
    }
    if (v.preparation !== undefined) {
      const preparation = object(v.preparation);
      text(preparation.preparedAt, "Preparation timestamp", 24);
      check(
        Number.isFinite(Date.parse(preparation.preparedAt as string)),
        "Invalid preparation timestamp.",
      );
      id(preparation.reportId);
      text(preparation.summary, "Secretary summary", 1500, true);
      if (preparation.questions !== undefined) {
        check(
          Array.isArray(preparation.questions) && preparation.questions.length <= 10,
          "Keep at most ten document questions.",
        );
        for (const question of preparation.questions) text(question, "Document question", 500);
      }
      check(
        preparation.proposal === undefined,
        "Secretary preparations store summaries; use transaction drafts.",
      );
    }
    const proposals: { field: string; review: Record<string, unknown> }[] = [
      ...(v.review === undefined ? [] : [{ field: "review", review: object(v.review) }]),
      ...drafts.map((draft) => ({
        field: "draft",
        review: { proposal: object(draft).proposal, saved: !!object(draft).transactionId },
      })),
    ];
    for (const { field, review } of proposals) {
      const proposal = object(review.proposal),
        partial = field !== "review";
      if (field !== "draft") {
        const time = review.reviewedAt;
        text(time, "Preparation timestamp", 24);
        check(Number.isFinite(Date.parse(time as string)), "Invalid preparation timestamp.");
      }
      if (proposal.draftId !== undefined) id(proposal.draftId);
      if (proposal.questions !== undefined) {
        check(
          Array.isArray(proposal.questions) && proposal.questions.length <= 5,
          "Keep at most five questions per draft.",
        );
        for (const question of proposal.questions) text(question, "Draft question", 500);
      }
      if (proposal.revision !== undefined) {
        const revision = object(proposal.revision);
        check(recordIds.has(id(revision.targetId)), "Choose an existing transaction to revise.");
        text(revision.expectedRecord, "Original transaction snapshot", 10000);
        text(revision.reason, "Revision reason", 500);
      }
      check(
        proposal.sourceItemId === v.id && (review.saved || proposal.originalNotes === v.text),
        "Review must retain its original inbox source.",
      );
      text(proposal.originalNotes, "Original source notes", 50000, true);
      check(
        Array.isArray(proposal.documentIds) &&
          (review.saved
            ? proposal.documentIds.every((documentId) =>
                (v.documents as DocumentRef[]).some((d) => d.id === documentId),
              )
            : canonical(proposal.documentIds) ===
              canonical((v.documents as DocumentRef[]).map((d) => d.id))),
        "Review document links do not match originals.",
      );
      book(proposal.bookId, partial);
      if (proposal.personId !== "household") person(proposal.personId, true);
      text(proposal.date, "Draft date", 10, partial);
      text(proposal.amount, "Draft amount", 30, partial);
      if (!partial || proposal.date) validDate(proposal.date);
      if (!partial || proposal.amount) moneyField(proposal.amount);
      validateIncomeBreakdown(proposal as unknown as DocumentProposal, partial && !review.saved);
      text(proposal.payee, "Reviewed payee", 140, partial);
      text(proposal.category, "Reviewed category", 140, partial);
      text(proposal.memo, "Reviewed memo", 500, true);
      enumValue(proposal.kind, ["income", "expense"], "reviewed record type");
      check(
        Array.isArray(proposal.reviewedCandidates) && proposal.reviewedCandidates.length <= 20,
        "Invalid reviewed source candidates.",
      );
      for (const candidate of proposal.reviewedCandidates) {
        const c = object(candidate),
          source = object(c.source);
        text(c.id, "Candidate ID", 200);
        text(c.value, "Candidate value", 200);
        text(c.uncertainty, "Candidate caveat", 2000, true);
        if (c.calculation !== undefined)
          check(
            c.field === "amount" &&
              calculatedAmount(validateAmountCalculation(c.calculation)) === c.value,
            "Invalid saved amount calculation.",
          );
        enumValue(
          c.field,
          [
            "payee",
            "date",
            "amount",
            "gross",
            "fees",
            "withholding",
            "deductions",
            "net",
            "premium",
            "renewal",
          ],
          "review field",
        );
        text(source.sourceId, "Source ID", 200);
        text(source.sourceName, "Source name", 300);
        text(source.snippet, "Evidence snippet", 2000);
        integer(source.line, 1, 100000);
        integer(source.page, 1, 100000);
      }
    }
    const previous = data.inbox.find((i) => i.id === v.id);
    if (previous)
      check(
        (previous.replies ?? []).every(
          (reply, index) =>
            canonical(reply) === canonical((v.replies as IntakeReply[] | undefined)?.[index]),
        ),
        "Keep previous household replies unchanged and in order; add a new reply to clarify them.",
      );
    if (previous)
      check(
        previous.documents.every((original) =>
          (v.documents as DocumentRef[]).some((d) => canonical(d) === canonical(original)),
        ),
        "Keep original evidence attached when adding documents.",
      );
  } else check(false, "Unknown workspace change.");
}
export function validateWorkspace(state: State): void {
  check(Array.isArray(state.people) && state.people.length <= 1000, "Invalid household members.");
  check(
    new Set(state.people.map((p) => p.id)).size === state.people.length,
    "Duplicate household member.",
  );
  for (const p of state.people) {
    object(p);
    id(p.id);
    text(p.name, "Person name");
    bool(p.archived);
  }
  check(
    Array.isArray(state.workspaceChanges) && state.workspaceChanges.length <= 100000,
    "Invalid workspace history.",
  );
  const working = {
    ...state,
    workspaceChanges: [],
    voids: [],
    portfolioEvents: [],
  } as State;
  const order = new Map<string, number>();
  for (let i = 0; i < state.operations.length; i++) order.set(state.operations[i]!.id, i);
  const voidsByOp = new Map(state.voids.map((v) => [v.id, v]));
  const portfolioByOp = new Map(state.portfolioEvents.map((e) => [e.id, e]));
  const booksById = new Map(state.books.map((b) => [b.id, b]));
  const accountsById = new Map(state.accounts.map((a) => [a.id, a]));
  const recordIds = new Set<string>();
  for (const p of state.purchases) recordIds.add(p.id);
  for (const i of state.incomes) recordIds.add(i.id);
  for (const t of state.householdTransactions) recordIds.add(t.id);
  const workingData = workspaceData({ people: state.people, workspaceChanges: [] });
  const dataIndices = new Map<string, Map<string, number>>();
  for (const [k, rows] of [
    ["categories", workingData.categories],
    ["people", workingData.people],
  ] as const) {
    const map = new Map<string, number>();
    rows.forEach((row, i) =>
      map.set(
        k === "categories"
          ? `${(row as CategorySetting).scope}:${(row as CategorySetting).name}`
          : (row as { id: string }).id,
        i,
      ),
    );
    dataIndices.set(k, map);
  }
  const peopleIds = new Set(state.people.map((p) => p.id));
  const mediaCtx: MediaValidationContext = {
    docsById: new Map(),
    originalDocIds: new Set(),
    recordsById: new Map(),
  };
  const addMediaDoc = (doc: DocumentRef) => {
    const previous = mediaCtx.docsById.get(doc.id);
    check(
      !previous ||
        canonical({ ...previous, location: "server" }) ===
          canonical({ ...doc, location: "server" }),
      `Conflicting document metadata: ${doc.name}`,
    );
    if (!previous) mediaCtx.docsById.set(doc.id, doc);
  };
  const ctx: WorkspaceValidationContext = {
    data: workingData,
    booksById,
    accountsById,
    recordIds,
    media: mediaCtx,
    peopleIds,
  };
  const inboxById = new Map<string, IntakeItem>();
  let replayIndex = 0;
  let last = -1;
  for (const c of state.workspaceChanges) {
    object(c);
    id(c.id);
    enumValue(c.type, [...Object.keys(collection), "book"], "workspace change");
    const index = order.get(c.id);
    check(index !== undefined && index > last, "Invalid workspace change order.");
    last = index;
    while (replayIndex < index) {
      const opId = state.operations[replayIndex]!.id;
      const v = voidsByOp.get(opId);
      if (v) working.voids.push(v);
      const pe = portfolioByOp.get(opId);
      if (pe) working.portfolioEvents.push(pe);
      replayIndex++;
    }
    if (c.documentCommand !== undefined) {
      const command = object(c.documentCommand);
      check(
        c.type === "intake" &&
          command.itemId === c.value.id &&
          intakeTransactionIds(c.value).includes(`${c.id}.record`) &&
          state.operations[index - 1]?.id === `${c.id}.record`,
        "Document entry history does not match its record links.",
      );
      const proposal = object(command.proposal);
      const revision = proposal.revision;
      if (revision !== undefined) {
        const selected = object(revision);
        const reversal = voidsByOp.get(`${c.id}.void`);
        // Compound document commands are atomic: void, replacement, then parent.
        // An unrelated earlier child cannot establish ownership of this change.
        check(
          state.operations[index - 2]?.id === `${c.id}.void` &&
            reversal &&
            reversal.targetId === selected.targetId &&
            reversal.recordedAt === command.recordedAt &&
            reversal.reason ===
              `${command.actor === "secretary" ? "AI Secretary" : "Document revision"}: ${text(selected.reason, "Revision reason", 450)}` &&
            revisionTarget(state, id(selected.targetId), true)?.expectedRecord ===
              selected.expectedRecord,
          "Document revision history does not match its original and reversal.",
        );
      }
      const previous = inboxById.get(c.value.id);
      check(
        previous && intakeSource(previous) === command.source,
        "Document entry history does not match its source.",
      );
      const expected = documentEntryItem(
        state,
        previous,
        id(command.draftId),
        `${c.id}.record`,
        proposal as unknown as DocumentProposal,
      );
      check(
        canonical(JSON.parse(JSON.stringify(c.value))) ===
          canonical(JSON.parse(JSON.stringify(expected))),
        "Document entry result does not match its history.",
      );
    }
    check(
      c.documentCommand
        ? state.operations[index]!.fingerprint ===
            canonical({ type: "document-entry", payload: c.documentCommand })
        : state.operations[index]!.fingerprint ===
            canonical({ type: "workspace-change", payload: { kind: c.type, value: c.value } }),
      "Workspace change does not match its history.",
    );
    if (c.type === "book") {
      const b = booksById.get(c.value.id);
      check(
        b && b.name === c.value.name && b.owner === c.value.owner && b.kind === "business",
        "Missing business book.",
      );
    } else {
      validateWorkspaceValue(working, c.type, c.value, ctx);
      const target = collection[c.type];
      const rows = workingData[target] as { id: string }[];
      let map = dataIndices.get(target);
      if (!map) {
        map = new Map<string, number>();
        dataIndices.set(target, map);
      }
      const key = c.type === "category" ? `${c.value.scope}:${c.value.name}` : c.value.id;
      const existingIdx = map.get(key);
      if (existingIdx === undefined) {
        map.set(key, rows.length);
        rows.push(c.value);
      } else rows[existingIdx] = c.value;
      if (c.type === "person") peopleIds.add(c.value.id);
      else if (c.type === "intake") {
        inboxById.set(c.value.id, c.value);
        for (const d of c.value.documents) {
          addMediaDoc(d);
          mediaCtx.originalDocIds.add(d.id);
        }
      } else if (c.type === "media") {
        mediaCtx.recordsById.set(c.value.id, c.value);
        if (c.value.replacement) addMediaDoc(c.value.replacement);
      }
    }
    working.workspaceChanges.push(c);
  }
}
export function nextOccurrence(date: string, frequency: Frequency): string {
  validDate(date);
  const d = new Date(`${date}T12:00:00Z`);
  if (frequency === "weekly" || frequency === "biweekly")
    d.setUTCDate(d.getUTCDate() + (frequency === "weekly" ? 7 : 14));
  else if (frequency === "semimonthly") {
    const day = d.getUTCDate();
    if (day < 15) d.setUTCDate(15);
    else {
      d.setUTCMonth(d.getUTCMonth() + 1, 1);
    }
  } else {
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + { monthly: 1, quarterly: 3, yearly: 12 }[frequency]);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last));
  }
  return d.toISOString().slice(0, 10);
}
export function benefitTotals(data: WorkspaceData, benefit: Benefit, paychecks: Paycheck[] = []) {
  const rows = [
    ...data.contributions.filter((c) => c.benefitId === benefit.id && !c.voided),
    ...paychecks
      .filter((p) => !p.voided)
      .flatMap((p) => p.contributions.filter((c) => c.benefitId === benefit.id)),
  ];
  const employee = rows.reduce((n, c) => n + parseMoney(c.employee), 0n),
    employer = rows.reduce((n, c) => n + parseMoney(c.employer), 0n);
  const cap =
    (parseMoney(benefit.annualEligiblePay) * parseMoney(benefit.matchCapPercent) + 5000n) / 10000n;
  const match =
    ((employee < cap ? employee : cap) * parseMoney(benefit.matchPercent) + 5000n) / 10000n;
  return {
    employee,
    employer,
    match,
    goal: parseMoney(benefit.employeeGoal),
    limit: benefit.combinedLimit === "" ? null : parseMoney(benefit.combinedLimit),
  };
}
