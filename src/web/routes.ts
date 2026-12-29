import type { AttentionItem, CalendarItem } from "../shared/attention.js";
import { fragmentRoutes, routeLocation } from "../shared/route-location.js";
import { MAX_SECRETARY_PREPARATIONS } from "../shared/secretary-preparation-schema.js";
import { INBOX_VIEWS, type InboxView, type InboxDetail } from "./inbox-view.js";
import { TRANSFER_TYPES, type TransferType } from "../shared/domain.js";
import {
  TRANSACTION_TYPES,
  TRANSACTION_SORTS,
  type TransactionType,
  type TransactionSort,
} from "../shared/transactions.js";
export const PAGES = [
  {
    id: "attention",
    icon: "calendar",
    label: "Needs attention & calendar",
    group: "Money",
    description: "Review tasks, upcoming bills, paydays and setup coverage",
  },
  {
    id: "overview",
    icon: "overview",
    label: "Overview",
    group: "Money",
    description: "Balances, activity and items to review",
  },
  {
    id: "transactions",
    icon: "transactions",
    label: "Transactions",
    group: "Money",
    description: "Browse, filter and sort expenses, income, transfers and other activity",
  },
  {
    id: "income",
    icon: "income",
    label: "Record income",
    group: "Money",
    description: "Business receipts or a household deposit",
  },
  {
    id: "expense",
    icon: "expense",
    label: "Record an expense",
    group: "Money",
    description: "Purchases, bills and personal spending",
  },
  {
    id: "transfer",
    icon: "transfer",
    label: "Record a transfer",
    group: "Money",
    description: "Move money between accounts",
  },
  {
    id: "accounts",
    icon: "accounts",
    label: "Accounts",
    group: "Money",
    description: "Bank accounts, credit cards and opening balances",
  },
  {
    id: "reconcile",
    icon: "reconcile",
    label: "Reconcile",
    group: "Money",
    description: "Match records to a bank or card statement",
  },
  {
    id: "forecast",
    icon: "chart",
    label: "Cash forecast & goals",
    group: "Planning",
    description: "Expected cash, reserves and annual bills",
  },
  {
    id: "recurring",
    icon: "calendar",
    label: "Recurring payments",
    group: "Planning",
    description: "Subscriptions, insurance, bills and regular income",
  },
  {
    id: "employment",
    icon: "briefcase",
    label: "Employment & benefits",
    group: "Planning",
    description: "Jobs, paychecks, retirement, employer match and HSA",
  },
  {
    id: "support-forecast",
    icon: "chart",
    label: "Support forecast",
    group: "Planning",
    description: "Household cash, care costs, savings, benefits and tax reserves",
  },
  {
    id: "household-plan",
    icon: "people",
    label: "Household planner",
    group: "Planning",
    description: "Income, dependents, support, health coverage and Marketplace premiums",
  },
  {
    id: "taxes",
    icon: "tax",
    label: "Tax preparation",
    group: "Planning",
    description:
      "Schedule C businesses, Schedule E rentals, federal and Missouri payments and references",
  },
  {
    id: "ownership",
    icon: "ownership",
    label: "Ownership",
    group: "Businesses",
    description: "Joint owners, capital, loans and reimbursements",
  },
  {
    id: "shared",
    icon: "split",
    label: "Shared expenses",
    group: "Businesses",
    description: "Split costs between books and track repayments",
  },
  {
    id: "receivables",
    icon: "invoice",
    label: "Invoices & settlements",
    group: "Businesses",
    description: "Customer payments, processor payouts, fees and reserves",
  },
  {
    id: "inbox",
    icon: "inbox",
    label: "Document inbox",
    group: "Workspace",
    description: "Upload files, paste notes and review suggestions",
  },
  {
    id: "media",
    icon: "storage",
    label: "Storage & media",
    group: "Workspace",
    description: "Usage, image optimization, OCR review, Permanent protection and media cleanup",
  },
  {
    id: "imports",
    icon: "data",
    label: "Import & export",
    group: "Workspace",
    description: "Import bank CSV or TSV files and export records",
  },
  {
    id: "configuration",
    icon: "people",
    label: "Workspace",
    group: "Workspace",
    description: "Household members, businesses and custom categories",
  },
  {
    id: "backup",
    icon: "backup",
    label: "Backup & restore",
    group: "Workspace",
    description:
      "Move data between editions, encrypted recovery, open archives and scheduled backups",
  },
  {
    id: "settings",
    icon: "settings",
    label: "Settings",
    group: "Workspace",
    description: "Preferences, storage, app updates and OCR",
  },
  {
    id: "refunds",
    icon: "return",
    label: "Refunds & returns",
    group: "Money",
    description: "Partial returns, chargebacks and returned shared costs",
  },
  {
    id: "monthly-review",
    icon: "lock",
    label: "Monthly review",
    group: "Money",
    description: "Review, close and reopen a month's records",
  },
  {
    id: "wealth",
    icon: "wealth",
    label: "Debts & net worth",
    group: "Planning",
    description: "Household loans, principal payments and dated asset values",
  },
  {
    id: "budgets",
    icon: "budget",
    label: "Budgets",
    group: "Planning",
    description: "Category targets, rollovers and irregular-income planning",
  },
  {
    id: "recurring-tracking",
    icon: "repeat",
    label: "Payment tracking",
    group: "Planning",
    description: "Match recurring payments, changes and renewal dates",
  },
  {
    id: "business-reports",
    icon: "reports",
    label: "Business reports & loans",
    group: "Businesses",
    description: "Household ownership estimates, owner statements and interbusiness loans",
  },
  {
    id: "year-end",
    icon: "folder",
    label: "Year-end package",
    group: "Businesses",
    description: "Download reports, evidence index and review status for your accountant",
  },
] as const satisfies readonly {
  id: string;
  icon: string;
  label: string;
  group: string;
  description: string;
}[];
export type Page = (typeof PAGES)[number]["id"];
export function reviewSourceRoute(item: AttentionItem | CalendarItem): Route {
  if (item.kind === "recurring" && item.recurringAction === "advance")
    return { page: "recurring", book: item.bookId, record: item.sourceId };
  switch (item.kind) {
    case "review":
      return { page: "support-forecast", supportTab: "benefits" };
    case "invoice":
      return { page: "receivables", book: item.bookId, record: item.sourceId };
    case "import":
      return { page: "imports", view: "bank", account: item.accountId, record: item.sourceId };
    case "inbox":
      return { page: "inbox", item: item.sourceId };
    case "reconcile":
      return { page: "reconcile", account: item.sourceId, through: item.date };
    default:
      return {
        page: "recurring-tracking",
        book: item.bookId,
        from: `${item.date.slice(0, 7)}-01`,
        record: item.sourceId,
      };
  }
}

export const RECURRING_FILTERS = [
  "all",
  "due",
  "advance",
  "active",
  "paused",
  "cancelled",
] as const;
export const INVOICE_FILTERS = [
  "all",
  "unpaid",
  "overdue",
  "due-soon",
  "part-paid",
  "paid",
  "cancelled",
] as const;

export type Route = {
  page: Page;
  year?: string;
  supportTab?: "changes" | "benefits" | "savings" | "months";
  planSection?: "people" | "coverage" | "compare";
  person?: string;
  employmentSection?: "benefits" | "jobs";
  businessSection?: "owners" | "loans";
  wealthSection?: "debts" | "assets";
  budgetSection?: "annual" | "income";
  taxSection?: "workpapers" | "payments" | "references";
  book?: string;
  from?: string;
  through?: string;
  item?: string;
  status?: InboxView;
  inboxTab?: "secretary" | "messages";
  inboxDetail?: InboxDetail;
  secretaryMessage?: string;
  secretaryDraft?: string;
  settingsSection?: "storage" | "automation";
  view?: "bank" | "etsy" | "export";
  account?: string;
  movement?: TransferType;
  record?: string;
  repeat?: string;
  replaceEntry?: string;
  type?: TransactionType;
  activity?: "active" | "voided" | "all";
  sort?: TransactionSort;
  category?: string;
  filter?: (typeof RECURRING_FILTERS)[number] | (typeof INVOICE_FILTERS)[number];
};
const ROUTE_KEYS = [
  "page",
  "year",
  "person",
  "employmentSection",
  "supportTab",
  "planSection",
  "businessSection",
  "wealthSection",
  "budgetSection",
  "taxSection",
  "book",
  "from",
  "through",
  "item",
  "view",
  "status",
  "inboxTab",
  "inboxDetail",
  "secretaryMessage",
  "secretaryDraft",
  "settingsSection",
  "account",
  "movement",
  "record",
  "repeat",
  "replaceEntry",
  "type",
  "activity",
  "sort",
  "category",
  "filter",
];
const identifier = (value: string | null) =>
  value && /^[a-zA-Z0-9._:-]{1,100}$/.test(value) ? value : undefined;
function date(value: string | null) {
  if (value === "") return "";
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
    ? value
    : undefined;
}
export function readRoute(url: URL, supportsSecretary = true): Route {
  const params =
    fragmentRoutes && url.hash.startsWith("#?")
      ? new URLSearchParams(url.hash.slice(2))
      : url.searchParams;
  const page = PAGES.find((value) => value.id === params.get("page"))?.id ?? "overview";
  const view = page === "imports" ? params.get("view") : undefined;
  const bankImport = view === "bank";
  const year =
    ["taxes", "employment", "household-plan"].includes(page) &&
    /^\d{4}$/.test(params.get("year") ?? "") &&
    Number(params.get("year")) >= 1900 &&
    Number(params.get("year")) <= (page === "employment" ? 9999 : 9998)
      ? params.get("year")!
      : undefined;
  const taxSection =
    page === "taxes"
      ? (["workpapers", "payments", "references"] as const).find(
          (v) => v === params.get("taxSection"),
        )
      : undefined;
  const book =
    bankImport ||
    [
      "attention",
      "overview",
      "transactions",
      "income",
      "expense",
      "transfer",
      "inbox",
      "recurring",
      "receivables",
      "monthly-review",
      "budgets",
      "recurring-tracking",
      "year-end",
      "business-reports",
    ].includes(page)
      ? identifier(params.get("book"))
      : undefined;
  let from =
    bankImport ||
    [
      "attention",
      "overview",
      "transactions",
      "monthly-review",
      "budgets",
      "recurring-tracking",
      "business-reports",
      "year-end",
    ].includes(page)
      ? date(params.get("from"))
      : undefined;
  let through =
    bankImport ||
    ["overview", "transactions", "business-reports", "wealth", "reconcile"].includes(page)
      ? date(params.get("through"))
      : undefined;
  if (["budgets", "recurring-tracking"].includes(page) && (!from || from < "1900-01-01"))
    from = undefined;
  if (from && through && from > through) {
    from = undefined;
    through = undefined;
  }
  const item = page === "inbox" || page === "taxes" ? identifier(params.get("item")) : undefined;
  const status =
    page === "inbox" ? INBOX_VIEWS.find((v) => v.id === params.get("status"))?.id : undefined;
  const account =
    page === "transactions" ||
    page === "reconcile" ||
    page === "transfer" ||
    (page === "imports" && view === "bank")
      ? identifier(params.get("account"))
      : undefined;
  const movement =
    page === "transfer" ? TRANSFER_TYPES.find((t) => t === params.get("movement")) : undefined;
  const record =
    ["transactions", "refunds", "receivables", "recurring", "recurring-tracking"].includes(page) ||
    (page === "wealth" && params.get("wealthSection") === "debts") ||
    (page === "imports" && view === "bank")
      ? identifier(params.get("record"))
      : undefined;
  const type =
    page === "transactions" ? TRANSACTION_TYPES.find((t) => t === params.get("type")) : undefined;
  const sort =
    page === "transactions" ? TRANSACTION_SORTS.find((t) => t === params.get("sort")) : undefined;
  const activity =
    page === "transactions"
      ? (["active", "voided", "all"].find((t) => t === params.get("activity")) as Route["activity"])
      : undefined;
  const category = page === "transactions" ? params.get("category")?.slice(0, 280) : undefined;
  const filter = (
    page === "recurring" ? RECURRING_FILTERS : page === "receivables" ? INVOICE_FILTERS : []
  ).find((value) => value === params.get("filter"));
  return {
    page,
    ...(year ? { year } : {}),
    ...(page === "support-forecast" &&
    ["changes", "benefits", "savings", "months"].includes(params.get("supportTab") ?? "")
      ? { supportTab: params.get("supportTab") as Route["supportTab"] }
      : {}),
    ...(page === "household-plan" &&
    ["people", "coverage", "compare"].includes(params.get("planSection") ?? "")
      ? { planSection: params.get("planSection") as Route["planSection"] }
      : {}),
    ...(page === "employment" && identifier(params.get("person"))
      ? { person: identifier(params.get("person")) }
      : {}),
    ...(page === "employment" &&
    ["benefits", "jobs"].includes(params.get("employmentSection") ?? "")
      ? { employmentSection: params.get("employmentSection") as Route["employmentSection"] }
      : {}),
    ...(page === "business-reports" &&
    ["owners", "loans"].includes(params.get("businessSection") ?? "")
      ? { businessSection: params.get("businessSection") as Route["businessSection"] }
      : {}),
    ...(page === "wealth" && ["debts", "assets"].includes(params.get("wealthSection") ?? "")
      ? { wealthSection: params.get("wealthSection") as Route["wealthSection"] }
      : {}),
    ...(page === "budgets" && ["annual", "income"].includes(params.get("budgetSection") ?? "")
      ? { budgetSection: params.get("budgetSection") as Route["budgetSection"] }
      : {}),
    ...(taxSection ? { taxSection } : {}),
    ...(book ? { book } : {}),
    ...(from !== undefined ? { from } : {}),
    ...(through !== undefined ? { through } : {}),
    ...(item ? { item } : {}),
    ...(status ? { status } : {}),
    ...(supportsSecretary &&
    [
      "inbox",
      "transfer",
      "recurring",
      "refunds",
      "shared",
      "receivables",
      "budgets",
      "employment",
      "transactions",
      "imports",
      "reconcile",
    ].includes(page) &&
    identifier(params.get("secretaryMessage"))
      ? {
          secretaryMessage: identifier(params.get("secretaryMessage")),
          ...([
            "transfer",
            "recurring",
            "refunds",
            "shared",
            "receivables",
            "budgets",
            "employment",
            "transactions",
            "imports",
            "reconcile",
          ].includes(page) &&
          /^(0|[1-9]\d*)$/.test(params.get("secretaryDraft") ?? "") &&
          Number(params.get("secretaryDraft")) < MAX_SECRETARY_PREPARATIONS
            ? { secretaryDraft: params.get("secretaryDraft")! }
            : {}),
          ...(page === "inbox" ? { inboxTab: "messages" as const } : {}),
        }
      : {}),
    ...(supportsSecretary &&
    page === "inbox" &&
    !identifier(params.get("secretaryMessage")) &&
    ["secretary", "messages"].includes(params.get("inboxTab") ?? "")
      ? { inboxTab: params.get("inboxTab") as Route["inboxTab"] }
      : {}),
    ...(page === "inbox" &&
    item &&
    (supportsSecretary || params.get("inboxDetail") !== "instructions") &&
    ["source", "instructions", "history", "prepare"].includes(params.get("inboxDetail") ?? "")
      ? { inboxDetail: params.get("inboxDetail") as InboxDetail }
      : {}),
    ...(page === "settings" &&
    (params.get("settingsSection") === "storage" ||
      (supportsSecretary && params.get("settingsSection") === "automation"))
      ? { settingsSection: params.get("settingsSection") as Route["settingsSection"] }
      : {}),
    ...(view === "bank" || view === "etsy" || view === "export" ? { view } : {}),
    ...(account ? { account } : {}),
    ...(movement ? { movement } : {}),
    ...(record ? { record } : {}),
    ...(["income", "expense"].includes(page) && identifier(params.get("repeat"))
      ? { repeat: identifier(params.get("repeat")) }
      : {}),
    ...(["income", "expense"].includes(page) && identifier(params.get("replaceEntry"))
      ? { replaceEntry: identifier(params.get("replaceEntry")) }
      : {}),
    ...(type ? { type } : {}),
    ...(sort ? { sort } : {}),
    ...(activity ? { activity } : {}),
    ...(category ? { category } : {}),
    ...(filter ? { filter } : {}),
  };
}
export function routeHref(route: Route, base = new URL(window.location.href)): string {
  const url = new URL(base);
  if (fragmentRoutes) url.search = "";
  for (const key of [...ROUTE_KEYS, "key"]) url.searchParams.delete(key);
  url.searchParams.set("page", route.page);
  if (route.supportTab !== undefined) url.searchParams.set("supportTab", route.supportTab);
  if (route.planSection !== undefined) url.searchParams.set("planSection", route.planSection);
  if (route.year !== undefined) url.searchParams.set("year", route.year);
  if (route.businessSection !== undefined)
    url.searchParams.set("businessSection", route.businessSection);
  if (route.wealthSection !== undefined) url.searchParams.set("wealthSection", route.wealthSection);
  if (route.budgetSection !== undefined) url.searchParams.set("budgetSection", route.budgetSection);
  if (route.person !== undefined) url.searchParams.set("person", route.person);
  if (route.employmentSection !== undefined)
    url.searchParams.set("employmentSection", route.employmentSection);
  if (route.taxSection !== undefined) url.searchParams.set("taxSection", route.taxSection);
  if (route.inboxDetail !== undefined) url.searchParams.set("inboxDetail", route.inboxDetail);
  if (route.inboxTab !== undefined) url.searchParams.set("inboxTab", route.inboxTab);
  if (route.settingsSection !== undefined)
    url.searchParams.set("settingsSection", route.settingsSection);
  if (route.book !== undefined) url.searchParams.set("book", route.book);
  if (route.from !== undefined) url.searchParams.set("from", route.from);
  if (route.through !== undefined) url.searchParams.set("through", route.through);
  if (route.item !== undefined) url.searchParams.set("item", route.item);
  if (route.status !== undefined) url.searchParams.set("status", route.status);
  if (route.view !== undefined) url.searchParams.set("view", route.view);
  for (const key of [
    "secretaryMessage",
    "secretaryDraft",
    "account",
    "movement",
    "record",
    "repeat",
    "replaceEntry",
    "type",
    "activity",
    "sort",
    "category",
    "filter",
  ] as const)
    if (route[key] !== undefined) url.searchParams.set(key, route[key]);
  return url.pathname + routeLocation(url.search);
}
export function pageLink(base: URL, supportsSecretary = true): string {
  return new URL(routeHref(readRoute(base, supportsSecretary), base), base).href;
}
export function accessLink(base: URL, key: string): string {
  const url = new URL(pageLink(base));
  url.hash = new URLSearchParams({ key }).toString();
  return url.href;
}
// Consume before rendering or requesting records. Never store keys in history state,
// preferences, browser storage, page links, or application error messages.
export function consumeAccessKey(
  url: URL,
  history: Pick<History, "replaceState" | "state">,
): string | null {
  const fragment = new URLSearchParams(url.hash.slice(1));
  if (!fragment.has("key")) return null;
  const key = fragment.get("key")!;
  fragment.delete("key");
  url.hash = fragment.toString();
  history.replaceState(history.state, "", url.pathname + url.search + url.hash);
  return key;
}
