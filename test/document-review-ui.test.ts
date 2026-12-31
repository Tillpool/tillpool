import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { transformWithOxc } from "vite";
import { renderToStaticMarkup } from "react-dom/server";
import { secretaryAdviceFixture } from "./support/secretary-advice-fixture.js";
import { applyCommand, createState, type Command, type State } from "../src/shared/domain.js";
import { intakeDraft } from "../src/shared/secretary.js";
import type { SecretaryTaskReport } from "../src/shared/secretary-tasks.js";
import { secretaryPreparationId } from "../src/shared/secretary-preparations.js";
import { exportRecovery } from "../src/shared/recovery.js";
import { nativeRecoveryHash } from "../src/server/recovery.js";
import { encryptBackup } from "../src/shared/backup.js";
import { revisionTarget, type DocumentEntryCommand } from "../src/shared/document-transactions.js";
import { intakeSource, workspaceData, type IntakeItem } from "../src/shared/workspace.js";

// Execute the actual component render functions and handlers with persistent hooks.
// Child controls stay as React elements; effects are flushed after each render.
// This needs neither a browser/DOM nor a running service or provider.
type Props = Record<string, any>;
type Element = { type: string | Component; key?: string; props: Props };
type Component = (props: Props) => Element;
const hookSlot = "__tillpoolReviewTestHooks";
const hooks = `data:text/javascript,${encodeURIComponent(`
  export { createElement, createContext } from ${JSON.stringify(import.meta.resolve("react"))};
  export const useContext = () => undefined;
  export const useState = (...args) => globalThis.${hookSlot}.useState(...args);
  export const useRef = (...args) => globalThis.${hookSlot}.useRef(...args);
  export const useEffect = (...args) => globalThis.${hookSlot}.useEffect(...args);
  export const useMemo = (create) => create();
  export const useId = () => "review-test";
`)}`;
const controls = `data:text/javascript,${encodeURIComponent(`
  const control = (name) => Object.defineProperty(() => null, "name", {value: name});
  export const Field = control("Field"), SuggestedField = control("SuggestedField"),
    InboxCapture = control("InboxCapture"), Icon = control("Icon"), PageTitle = control("PageTitle"), AnalysisControls = control("AnalysisControls"),
    SecretaryInstructions = control("SecretaryInstructions"), SecretaryFilingPermissions = control("SecretaryFilingPermissions"), SecretaryMessages = control("SecretaryMessages"), InboxReplies = control("InboxReplies"),
    ReviewRulesPanel = control("ReviewRulesPanel"), SecretaryPanel = control("SecretaryPanel"),
    SecretaryPreparedItems = control("SecretaryPreparedItems"), SecretaryConversation = control("SecretaryConversation"), SecretaryReferences = control("SecretaryReferences"),
    SecretaryTasks = control("SecretaryTasks"), SecretaryScope = control("SecretaryScope"), SecretaryDelivery = control("SecretaryDelivery"), SecretaryRunControls = control("SecretaryRunControls"), SecretaryDraftFeedback = control("SecretaryDraftFeedback"),
    SecretarySchedule = control("SecretarySchedule"), SecretaryFeedback = control("SecretaryFeedback"),
    TaxReviewReport = control("TaxReviewReport"),
    RouteLink = control("RouteLink"), TaxSecretary = control("TaxSecretary"),
    TaxWagesPanel = control("TaxWagesPanel"), TaxPackagePanel = control("TaxPackagePanel"),
    TaxProjectionPanel = control("TaxProjectionPanel"), TrustFields = control("TrustFields"),
    ImportEvidence = control("ImportEvidence"), CorrectionDetails = control("CorrectionDetails"),
    InvoiceDocumentTools = control("InvoiceDocumentTools"), InvoiceItemComposer = control("InvoiceItemComposer"), GoalProgress = control("GoalProgress"), CashPlanning = control("CashPlanning"), DebtPayoff = control("DebtPayoff"), MonthlyInsights = control("MonthlyInsights"), PaychecksPanel = control("PaychecksPanel"), PeriodFilter = control("PeriodFilter");
  export const CompleteRecoveryPanel = control("CompleteRecoveryPanel"),
    WorkspaceHistoryPanel = control("WorkspaceHistoryPanel"),
    DataTransferGuide = control("DataTransferGuide"), OwnershipArchivePanel = control("OwnershipArchivePanel"),
    TransferPreview = control("TransferPreview");
  export const periodLabel = () => "All dates";
  export const useReviewPosition = () => {};
  export const useWorkspaceFormDraft = (key, initial) => globalThis.${hookSlot}.useState(initial);
  export const useInboxListState = () => ({search: "", setSearch: () => {}, count: 25, setCount: () => {}, reset: () => {}});
  export const useFinanceSubmit = () => ({message: "", save: () => {throw Error("Unexpected finance save");}});
  export const useSecretary = () => globalThis.__tillpoolSecretaryTestController ?? {enabled: true};
  export const secretaryApi = (...args) => globalThis.__tillpoolSecretaryTestApi(...args);
  export const emptyInstructions = () => ({text: "", targetIds: [], revisionMode: "suggest"});
  export const hasInstructions = (value) => !!(value && (value.text.trim() || value.targetIds.length > 0 || value.expenseAccountId || value.incomeAccountId));
  export const fileSize = (size) => String(size);
  export const download = () => {throw Error("Unexpected download");};
  export const today = () => "2026-10-19";
  export const useToday = today;
  export const entryTypeLabel = () => "Movement";
  export const accountLabel = (state, id) => id;
  export const queueSecretaryItem = () => {throw Error("Unexpected Secretary call");};
`)}`;
const uiModules = new Map<string, string>();
const componentSources = new Map([
  ["./budget-labels.js", "budget-labels.ts"],
  ["./document-review.js", "document-review.tsx"],
  ["./invoice-payment.js", "invoice-payment.tsx"],
  ["./planning-ui.js", "planning-ui.tsx"],
  ["./portfolio-forms.js", "portfolio-forms.tsx"],
  ["./portfolio-ui.js", "portfolio-ui.tsx"],
  ["./record-version.js", "record-version.ts"],
  ["./secretary-queue.js", "secretary-queue.tsx"],
  ["./use-secretary-draft.js", "use-secretary-draft.ts"],
]);
async function uiModule(name: string): Promise<string> {
  const cached = uiModules.get(name);
  if (cached) return cached;
  const filename = resolve("src/web", name);
  let { code } = await transformWithOxc(await readFile(filename, "utf8"), filename, {
    jsx: { runtime: "automatic" },
  });
  const componentImports = new Map<string, string>();
  for (const [specifier, source] of componentSources) {
    if (code.includes(`from "${specifier}"`))
      componentImports.set(specifier, await uiModule(source));
  }
  code = code
    .replace(/import "[^"\n]+\.css";/g, "")
    .replace(/from "([^"\n]+)"/g, (_, specifier: string) => {
      const url =
        componentImports.get(specifier) ??
        (specifier === "react"
          ? hooks
          : specifier === "react/jsx-runtime"
            ? import.meta.resolve(specifier)
            : specifier.startsWith("@noble/")
              ? import.meta.resolve(specifier)
              : specifier.startsWith("../shared/") ||
                  [
                    "./inbox-view.js",
                    "./routes.js",
                    "./preferences.js",
                    "./secretary-draft-store.js",
                  ].includes(specifier)
                ? pathToFileURL(resolve("build/src/web", specifier)).href
                : specifier.endsWith(".svg")
                  ? `data:text/javascript,${encodeURIComponent(`export default ${JSON.stringify(specifier)};`)}`
                  : controls);
      return `from ${JSON.stringify(url)}`;
    });
  const url = `data:text/javascript,${encodeURIComponent(code)}`;
  uiModules.set(name, url);
  return url;
}
class Render {
  private slots: any[] = [];
  private index = 0;
  private effects: (() => void)[] = [];
  private dirty = false;
  tree!: Element;
  constructor(
    private component: Component,
    public props: Props,
  ) {
    this.refresh(props);
  }
  useState(initial: any) {
    const index = this.index++;
    if (!(index in this.slots))
      this.slots[index] = typeof initial === "function" ? initial() : initial;
    return [
      this.slots[index],
      (value: any) => {
        const next = typeof value === "function" ? value(this.slots[index]) : value;
        if (!Object.is(next, this.slots[index])) {
          this.slots[index] = next;
          this.dirty = true;
        }
      },
    ];
  }
  useRef(value: any) {
    return this.useState(() => ({ current: value }))[0];
  }
  useEffect(effect: () => void, deps: unknown[]) {
    const index = this.index++;
    if (!this.slots[index] || deps.some((value, i) => !Object.is(value, this.slots[index][i]))) {
      this.slots[index] = deps;
      this.effects.push(effect);
    }
  }
  refresh(props = this.props) {
    this.props = props;
    const globals = globalThis as unknown as Record<string, unknown>;
    globals[hookSlot] = this;
    try {
      let renders = 0;
      do {
        assert(++renders < 20, "Component did not settle");
        this.dirty = false;
        this.index = 0;
        this.tree = this.component(this.props);
        for (const effect of this.effects.splice(0)) effect();
      } while (this.dirty);
    } finally {
      delete globals[hookSlot];
    }
    return this;
  }
}
function elements(node: any): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  return [node, ...elements(node.props.children)];
}
function text(node: any): string {
  if (Array.isArray(node)) return node.map(text).join("");
  if (node && typeof node === "object") return text(node.props?.children);
  return node == null || typeof node === "boolean" ? "" : String(node);
}
function one(node: Element, predicate: (element: Element) => boolean): Element {
  const found = elements(node).filter(predicate);
  assert.equal(found.length, 1, `Expected one matching element, got ${found.length}`);
  return found[0]!;
}
const button = (r: Render, label: string) =>
  one(r.tree, (e) => e.type === "button" && text(e) === label);
const field = (r: Render, label: string) => {
  const control = one(r.tree, (e) => e.props.label === label);
  return typeof control.type === "function" && control.type.name === "SuggestedField"
    ? control
    : one(control, (e) => ["input", "textarea", "select"].includes(String(e.type)));
};
function change(r: Render, label: string, value: string) {
  const control = field(r, label);
  if (control.props.change) control.props.change(value);
  else control.props.onChange({ target: { value } });
  r.refresh();
}
function acknowledge(r: Render) {
  one(r.tree, (e) => e.type === "input" && e.props.type === "checkbox").props.onChange({
    target: { checked: true },
  });
  r.refresh();
}
function submitForm(r: Render) {
  one(r.tree, (e) => e.type === "form").props.onSubmit({ preventDefault() {} });
  r.refresh();
}
const at = "2026-10-19T12:00:00.000Z";
function fixture() {
  const state = createState(
    {
      people: ["Alex", "Sam"],
      businesses: [
        { name: "Studio", owner: "Alex", balance: "0", cardBalance: "0" },
        { name: "Workshop", owner: "Sam", balance: "0", cardBalance: "0" },
      ],

      name: "Review tests",

      mainBalance: "1000.00",
      mainCardBalance: "0.00",
    },
    "review-ui",
    at,
  );
  const item: IntakeItem = {
    id: "source",
    title: "Receipt",
    text: "Merchant: Corner Shop\n2026-10-19\nTotal $42.00",
    kind: "expense",
    bookId: "household",
    personId: "",
    documents: [],
    status: "new",
    transactionIds: [],
    recordedAt: at,
  };
  return { state: put(state, item), item };
}
function put(state: State, item: IntakeItem) {
  return applyCommand(state, {
    id: crypto.randomUUID(),
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: { kind: "intake", value: item },
  });
}
const currentItem = (state: State) => workspaceData(state).inbox.find((i) => i.id === "source")!;
const documents = {
  local: true,
  read: () => {
    throw Error("Unexpected document read");
  },
};
async function inboxEditor(
  state: State,
  item: IntakeItem,
  submit: (c: Command) => Promise<boolean>,
  navigate?: (route: Props) => void,
) {
  const { InboxPage } = await import(await uiModule("inbox.tsx"));
  const page = new Render(InboxPage, {
    state,
    reviewId: item.id,
    view: "new",
    bookFilter: "",
    busy: false,
    submit,
    documents,
    navigate,
    run: () => {
      throw Error("Unexpected service call");
    },
    onViewChange() {},
    onReview() {},
  });
  const row = one(
    page.tree,
    (e) =>
      typeof e.type === "function" && e.type.name === "InboxItem" && e.props.item?.id === item.id,
  );
  const r = new Render(row.type as Component, row.props);
  button(r, "Edit / link record").props.onClick();
  return r.refresh();
}
async function reviewPanel(state: State, item: IntakeItem, local = true) {
  const { DocumentReviewPanel } = await import(await uiModule("document-review.tsx"));
  const prepared: unknown[] = [],
    saved: unknown[] = [];
  const panel = DocumentReviewPanel({
    state,
    item,
    documents: { ...documents, local },
    busy: false,
    onClose() {},
    onPrepare: (proposal: unknown) => prepared.push(proposal),
    onSaveDraft: (proposal: unknown) => saved.push(proposal),
  });
  return { r: new Render(panel.type, panel.props), prepared, saved, DocumentReviewPanel };
}

test("browser-only saved questions offer manual review without suggesting an unavailable queue", async () => {
  const { state, item } = fixture();
  const draftId = "synthetic-question-draft";
  const pending = {
    ...item,
    drafts: [
      {
        id: draftId,
        transactionId: "",
        proposal: {
          ...intakeDraft(item, state),
          draftId,
          questions: ["Confirm the purchase date."],
        },
      },
    ],
  };
  const local = await reviewPanel(state, pending);
  assert.match(text(local.r.tree), /Resolve these questions while reviewing this entry/);
  assert.doesNotMatch(text(local.r.tree), /Secretary|agent suggestions|queue it again/i);
  const hosted = await reviewPanel(state, pending, false);
  assert.match(text(hosted.r.tree), /queue it again/);
});

test("resetting reviewed fields restores source defaults without saving a draft or transaction", async () => {
  const f = fixture();
  const before = JSON.stringify(f.state);
  const { r, saved, prepared } = await reviewPanel(f.state, f.item);
  change(r, "Positive amount (USD)", "99.00");
  change(r, "Entry memo", "Unfinished review");
  acknowledge(r);
  button(r, "Reset reviewed fields").props.onClick();
  r.refresh();
  assert.equal(field(r, "Positive amount (USD)").props.value, "42.00");
  assert.equal(field(r, "Entry memo").props.value, f.item.text);
  assert.equal(button(r, "Prepare reviewed entry").props.disabled, true);
  assert.deepEqual([saved, prepared], [[], []]);
  assert.equal(JSON.stringify(f.state), before);
});

test("competing findings visibly identify the chosen source and manual edits clear that choice", async () => {
  const f = fixture();
  const item = { ...f.item, text: "Merchant: Corner Shop\nTotal: $42.00\nTotal: $43.00" };
  const { r, saved, prepared } = await reviewPanel(f.state, item);
  const amounts = () =>
    elements(r.tree).filter((e) => e.type === "button" && text(e).startsWith("Use amount"));
  assert.equal(amounts().length, 2);
  amounts()[0]!.props.onClick();
  r.refresh();
  assert.equal(field(r, "Positive amount (USD)").props.value, "42.00");
  assert.match(text(amounts()[0]), /Selected/);
  assert.equal(amounts()[1]!.props["aria-pressed"], false);
  amounts()[1]!.props.onClick();
  r.refresh();
  assert.equal(field(r, "Positive amount (USD)").props.value, "43.00");
  assert.doesNotMatch(text(amounts()[0]), /Selected/);
  assert.match(text(amounts()[1]), /Selected/);
  acknowledge(r);
  change(r, "Positive amount (USD)", "44.00");
  assert(
    amounts().every((e) => e.props["aria-pressed"] === false && !text(e).includes("Selected")),
  );
  assert.equal(button(r, "Prepare reviewed entry").props.disabled, true);
  assert.deepEqual([saved, prepared], [[], []]);
});

test("cancelled local reading has one notice and retry clears the stopped status", async () => {
  const f = fixture();
  const item: IntakeItem = {
    ...f.item,
    documents: [
      {
        id: "synthetic-text",
        storageKey: "synthetic-text",
        name: "synthetic.txt",
        type: "text/plain",
        size: 12,
        sha256: "a".repeat(64),
        location: "browser",
      },
    ],
  };
  const pending: ((blob: Blob) => void)[] = [];
  const { r } = await reviewPanel(put(f.state, item), item);
  r.refresh({
    ...r.props,
    documents: { local: true, read: () => new Promise<Blob>((resolve) => pending.push(resolve)) },
  });
  button(r, "Read documents").props.onClick();
  r.refresh();
  button(r, "Cancel reading").props.onClick();
  pending[0]!(new Blob(["Total: $12.00"]));
  await new Promise((resolve) => setTimeout(resolve, 0));
  r.refresh();
  assert.equal(text(r.tree).match(/Reading stopped\./g)?.length, 1);
  assert.equal(elements(r.tree).filter((e) => e.props.role === "alert").length, 0);
  button(r, "Read documents").props.onClick();
  r.refresh();
  assert.doesNotMatch(text(r.tree), /Reading stopped\./);
  assert.match(text(r.tree), /Preparing document reader/);
  pending[1]!(new Blob(["Total: $12.00"]));
  await new Promise((resolve) => setTimeout(resolve, 0));
  r.refresh();
  assert.match(text(r.tree), /12.00/);
  assert.doesNotMatch(text(r.tree), /Reading stopped\./);
});

test("retained source history opens within the app while a source edit is unfinished", async (t) => {
  const globals = globalThis as unknown as Record<string, unknown>;
  const previousWindow = globals.window;
  globals.window = { location: { href: "https://tillpool-synthetic.invalid/local/" } };
  t.after(() => {
    globals.window = previousWindow;
  });
  const f = fixture();
  const doc = {
    id: "synthetic-retained-text",
    name: "synthetic.txt",
    type: "text/plain",
    size: 12,
    sha256: "a".repeat(64),
    storageKey: "synthetic-retained-text",
    location: "browser" as const,
  };
  const item = { ...f.item, documents: [doc] };
  let state = put(f.state, item);
  const retained = {
    id: doc.id,
    permanent: false,
    updatedAt: at,
    reason: "Synthetic text retained after review",
    ocr: {
      sourceId: doc.id,
      sourceName: doc.name,
      text: "Retained text",
      method: "text" as const,
      warnings: [],
    },
    correctedText: "Retained text",
    reviewedAt: at,
    retiredAt: at,
  };
  for (const value of [retained, { ...retained, deletedAt: at }]) {
    state = applyCommand(state, {
      id: crypto.randomUUID(),
      expectedRevision: state.revision,
      type: "workspace-change",
      payload: { kind: "media", value },
    });
  }
  const navigated: Props[] = [];
  const r = await inboxEditor(
    state,
    item,
    async () => false,
    (route) => navigated.push(route),
  );
  change(r, "Inbox notes", "Unfinished source edit");
  const link = one(r.tree, (e) => text(e).trim() === "View retained text / history");
  const { RouteLink } = await import(await uiModule("route-link.tsx"));
  const anchor = new Render(RouteLink, link.props);
  let prevented = false;
  anchor.tree.props.onClick({
    button: 0,
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(prevented, true, "Ordinary clicks must avoid a full reload and draft loss");
  assert.deepEqual(navigated, [{ page: "media" }]);
  assert.equal(field(r, "Inbox notes").props.value, "Unfinished source edit");
});

test("stale inbox rename cannot restore revoked correction authority; cancel/reopen uses current fields", async () => {
  const f = fixture();
  let state = applyCommand(f.state, {
    id: "selected",
    expectedRevision: f.state.revision,
    type: "personal-expense",
    payload: {
      date: "2026-10-19",
      payee: "Corner Shop",
      amount: "40.00",
      category: "Groceries",
      memo: "",
      fundingAccountId: "household.bank",
    },
  });
  const item = {
    ...f.item,
    instructions: {
      text: "Correct the selected receipt",
      revisionMode: "apply" as const,
      targetIds: ["selected"],
    },
  };
  state = put(state, item);
  const commands: Command[] = [];
  const r = await inboxEditor(state, item, async (command) => {
    commands.push(command);
    return true;
  });
  const current = {
    ...item,
    text: "Revised notes",
    instructions: { ...item.instructions, revisionMode: "suggest" as const },
  };
  state = put(state, current);
  r.refresh({ ...r.props, state, item: currentItem(state) });
  change(r, "Inbox title", "Local rename");
  assert.equal(field(r, "Inbox notes").props.value, item.text);
  assert.equal(button(r, "Save changes").props.disabled, true);
  assert.match(text(r.tree), /Cancel editing and reopen/);
  submitForm(r); // The handler must also reject stale submissions (e.g. Enter).
  assert.equal(commands.length, 0);
  assert.equal(field(r, "Inbox title").props.value, "Local rename");
  button(r, "Cancel editing").props.onClick();
  r.refresh();
  button(r, "Edit / link record").props.onClick();
  r.refresh();
  assert.equal(field(r, "Inbox notes").props.value, "Revised notes");
  change(r, "Inbox title", "Safe rename");
  submitForm(r);
  assert.equal(commands.length, 1);
  const saved = (commands[0]!.payload as { value: IntakeItem }).value;
  assert.equal(saved.instructions?.revisionMode, "suggest");
  assert.equal(saved.text, "Revised notes");
  assert.equal(saved.title, "Safe rename");
});

test("inbox editor detects notes, links, permission and source/context changes", async () => {
  const f = fixture();
  const changes: Partial<IntakeItem>[] = [
    { text: "New notes" },
    { transactionIds: ["new-link"] },
    { instructions: { text: "New guidance", revisionMode: "suggest", targetIds: [] } },
    {
      documents: [
        {
          id: "new-doc",
          name: "new.txt",
          type: "text/plain",
          size: 1,
          sha256: "a".repeat(64),
          location: "browser",
          storageKey: "new-doc",
        },
      ],
    },
    { bookId: "business-a" },
    { personId: "person" },
    { kind: "income" },
    { title: "New source title" },
    { status: "archived" },
  ];
  for (const delta of changes) {
    let submissions = 0;
    const r = await inboxEditor(f.state, f.item, async () => {
      submissions++;
      return true;
    });
    change(r, "Inbox title", "Retained rename");
    r.refresh({
      ...r.props,
      state: { ...f.state, revision: f.state.revision + 1 },
      item: { ...f.item, ...delta },
    });
    assert.equal(button(r, "Save changes").props.disabled, true, JSON.stringify(delta));
    submitForm(r);
    assert.equal(submissions, 0);
    assert.equal(field(r, "Inbox title").props.value, "Retained rename");
  }
});

test("other inbox items and workspace changes do not invalidate an inbox edit", async () => {
  const f = fixture();
  const commands: Command[] = [];
  const r = await inboxEditor(f.state, f.item, async (command) => {
    commands.push(command);
    return true;
  });
  change(r, "Inbox notes", "Local notes");
  let state = put(f.state, { ...f.item, id: "other", title: "Another item" });
  state = applyCommand(state, {
    id: "expense",
    expectedRevision: state.revision,
    type: "personal-expense",
    payload: {
      date: "2026-10-19",
      payee: "Unrelated",
      amount: "1.00",
      category: "Groceries",
      memo: "",
      fundingAccountId: "household.bank",
    },
  });
  r.refresh({ ...r.props, state, item: currentItem(state) });
  assert.equal(button(r, "Save changes").props.disabled, false);
  submitForm(r);
  assert.equal(commands.length, 1);
  assert.equal(commands[0]!.expectedRevision, state.revision);
  assert.equal((commands[0]!.payload as { value: IntakeItem }).value.text, "Local notes");
});

test("duplicate hints follow refreshed ledger and voids without resetting cached findings or local inputs", async () => {
  const f = fixture();
  const { r, prepared } = await reviewPanel(f.state, f.item, false);
  one(
    r.tree,
    (e) => typeof e.type === "function" && e.type.name === "AnalysisControls",
  ).props.onResult({
    id: "cached-job",
    result: {
      documents: [
        {
          sourceId: "synthetic-text",
          sourceName: "Retained finding",
          text: "Premium $10.00",
          method: "text",
          warnings: [],
        },
      ],
      agent: { summary: "Cached agent summary", questions: [], candidates: [] },
    },
  });
  r.refresh();
  change(r, "Positive amount (USD)", "99.00");
  change(r, "Category", "Groceries");
  acknowledge(r);
  assert.equal(button(r, "Prepare reviewed entry").props.disabled, false);
  const findings = text(one(r.tree, (e) => e.props.className === "document-review-findings"));
  assert.match(findings, /10.00/);
  let state = applyCommand(f.state, {
    id: "matching",
    expectedRevision: f.state.revision,
    type: "personal-expense",
    payload: {
      date: "2026-10-19",
      payee: "Corner Shop",
      amount: "42.00",
      category: "Groceries",
      memo: "",
      fundingAccountId: "household.bank",
    },
  });
  r.refresh({ ...r.props, state });
  assert.match(text(r.tree), /Possible duplicates/);
  assert.match(text(r.tree), /Same amount and date and counterparty/);
  assert.equal(field(r, "Positive amount (USD)").props.value, "99.00");
  assert.equal(
    text(one(r.tree, (e) => e.props.className === "document-review-findings")),
    findings,
  );
  assert.match(text(r.tree), /Cached agent summary/);
  assert.equal(button(r, "Prepare reviewed entry").props.disabled, true);
  submitForm(r);
  assert.equal(prepared.length, 0);
  acknowledge(r);
  r.refresh({ ...r.props, state: structuredClone(state) });
  assert.equal(button(r, "Prepare reviewed entry").props.disabled, false);
  state = applyCommand(state, {
    id: "unrelated-expense",
    expectedRevision: state.revision,
    type: "personal-expense",
    payload: {
      date: "2026-10-19",
      payee: "Another shop",
      amount: "1.00",
      category: "Groceries",
      memo: "",
      fundingAccountId: "household.bank",
    },
  });
  r.refresh({ ...r.props, state });
  assert.equal(button(r, "Prepare reviewed entry").props.disabled, false);
  state = applyCommand(state, {
    id: "void-match",
    expectedRevision: state.revision,
    type: "void",
    payload: { targetId: "matching", reason: "Duplicate removed", recordedAt: at },
  });
  r.refresh({ ...r.props, state });
  assert.doesNotMatch(text(r.tree), /Possible duplicates/);
  assert.equal(button(r, "Prepare reviewed entry").props.disabled, true);
  assert.equal(field(r, "Positive amount (USD)").props.value, "99.00");
});

test("background authorized correction displays saved 42 separately from retained local 99 and keeps draft selection", async () => {
  const f = fixture();
  let state = applyCommand(f.state, {
    id: "original",
    expectedRevision: f.state.revision,
    type: "personal-expense",
    payload: {
      date: "2026-10-19",
      payee: "Corner Shop",
      amount: "40.00",
      category: "Groceries",
      memo: "",
      fundingAccountId: "household.bank",
    },
  });
  const target = revisionTarget(state, "original")!;
  const item: IntakeItem = {
    ...f.item,
    instructions: {
      text: "Correct the total to 42",
      revisionMode: "apply",
      targetIds: [target.id],
    },
  };
  const proposal = {
    ...intakeDraft(item, state),
    draftId: "correction",
    amount: "42.00",
    category: "Groceries",
    revision: {
      targetId: target.id,
      expectedRecord: target.expectedRecord,
      reason: "Receipt total",
    },
  };
  item.drafts = [
    { id: "correction", proposal, transactionId: "" },
    {
      id: "remaining",
      transactionId: "",
      proposal: {
        ...proposal,
        draftId: "remaining",
        revision: undefined,
        payee: "Cafe",
        amount: "12.00",
      },
    },
  ];
  state = put(state, item);
  const { r, prepared, saved, DocumentReviewPanel } = await reviewPanel(state, item);
  assert.match(
    text(r.tree),
    /Apply reviewed revision reverses the original and saves its replacement here/,
  );
  assert.doesNotMatch(text(r.tree), /does not post a transaction/);
  const { r: remaining } = await reviewPanel(state, item);
  change(remaining, "Transaction draft", "remaining");
  change(remaining, "Positive amount (USD)", "77.00");
  change(r, "Positive amount (USD)", "99.00");
  acknowledge(r);
  const command: DocumentEntryCommand = {
    id: "background-correction",
    expectedRevision: state.revision,
    type: "document-entry",
    payload: {
      itemId: item.id,
      source: intakeSource(item),
      draftId: "correction",
      actor: "secretary",
      proposal,
      recordedAt: at,
    },
  };
  state = applyCommand(state, command);
  const next = DocumentReviewPanel({ ...r.props, state, item: currentItem(state) });
  const before = DocumentReviewPanel(r.props);
  assert.equal(next.key, before.key, "Refresh must preserve the mounted review");
  remaining.refresh(
    DocumentReviewPanel({ ...remaining.props, state, item: currentItem(state) }).props,
  );
  assert.equal(field(remaining, "Transaction draft").props.value, "remaining");
  assert.equal(field(remaining, "Positive amount (USD)").props.value, "77.00");
  assert.equal(
    elements(remaining.tree).filter((e) => e.type === "fieldset" && e.props.disabled === true)
      .length,
    0,
  );
  r.refresh(next.props);
  assert.equal(field(r, "Positive amount (USD)").props.value, "42.00");
  assert.equal(
    one(r.tree, (e) => e.type === "fieldset" && e.props.disabled === true).props.disabled,
    true,
  );
  assert.match(text(r.tree), /Retained local fields \(not saved\)/);
  assert.match(
    text(one(r.tree, (e) => e.type === "details" && text(e).includes("Retained local"))),
    /99.00/,
  );
  assert.equal(button(r, "Already saved").props.disabled, true);
  assert.match(text(r.tree), /This revision has been saved/);
  submitForm(r);
  button(r, "Save draft for later").props.onClick();
  assert.equal(prepared.length, 0);
  assert.equal(saved.length, 0);
  assert.equal(
    state.householdTransactions.find((t) => t.id === "background-correction.record")!.cents,
    "4200",
  );
  change(r, "Transaction draft", "remaining");
  assert.equal(field(r, "Positive amount (USD)").props.value, "12.00");
  assert.equal(
    elements(r.tree).filter((e) => e.type === "fieldset" && e.props.disabled === true).length,
    0,
  );
  assert.doesNotMatch(text(r.tree), /Retained local fields/);
  change(r, "Transaction draft", "correction");
  assert.equal(field(r, "Positive amount (USD)").props.value, "42.00");
});

test("a reconciliation can clear its stale selection after the last movement is voided elsewhere", async () => {
  const f = fixture();
  let state = applyCommand(f.state, {
    id: "reconcile-expense",
    expectedRevision: f.state.revision,
    type: "personal-expense",
    payload: {
      date: "2026-10-19",
      payee: "Corner Shop",
      amount: "40.00",
      category: "Groceries",
      memo: "",
      fundingAccountId: "household.bank",
    },
  });
  const { ReconciliationPage } = await import(await uiModule("reconciliation.tsx"));
  const r = new Render(ReconciliationPage, {
    state,
    route: { page: "reconcile", account: "household.bank", through: "2026-10-19" },
    busy: false,
    navigate() {},
    submit() {
      throw Error("Selection controls must not post a financial command");
    },
  });
  button(r, "Mark all cleared").props.onClick();
  r.refresh();
  change(r, "Statement ending balance (USD)", "960.00");
  assert.equal(button(r, "Complete reconciliation").props.disabled, false);
  state = applyCommand(state, {
    id: "reconcile-void",
    expectedRevision: state.revision,
    type: "void",
    payload: { targetId: "reconcile-expense", reason: "Entered elsewhere", recordedAt: at },
  });
  r.refresh({ ...r.props, state });
  assert.match(text(r.tree), /Some selected entries changed/);
  assert.equal(button(r, "Complete reconciliation").props.disabled, true);
  assert.equal(button(r, "Clear selection").props.disabled, false);
  const snapshot = JSON.stringify(state);
  button(r, "Clear selection").props.onClick();
  r.refresh();
  assert.doesNotMatch(
    text(r.tree),
    /Some selected entries changed|Mark all cleared|Clear selection/,
  );
  assert.match(text(r.tree), /No unreconciled movements through this date/);
  assert.equal(JSON.stringify(state), snapshot);
});

test("monthly review never substitutes the household for an unavailable linked book", async () => {
  const { state } = fixture();
  const { MonthlyReviewPage } = await import(await uiModule("monthly-review.tsx"));
  const navigated: Props[] = [];
  const props = {
    state,
    route: { page: "monthly-review", book: "business-missing", from: "2026-10-01" },
    busy: false,
    submit() {
      throw Error("Choosing a review book must not post a command");
    },
    navigate: (route: Props) => navigated.push(route),
  };
  const r = new Render(MonthlyReviewPage, props);
  assert.equal(field(r, "Book").props.value, "business-missing");
  assert.match(text(r.tree), /book in this link is unavailable/);
  const reviews = (r: Render) =>
    elements(r.tree).filter((e) => typeof e.type === "function" && e.type.name === "Review");
  assert.equal(reviews(r).length, 0, "Unavailable books must not expose another book's checklist");
  change(r, "Book", "business-a");
  assert.deepEqual(navigated, [{ page: "monthly-review", book: "business-a", from: "2026-10-01" }]);
  assert.equal(reviews(r)[0]?.props.book, "business-a");
  assert.doesNotMatch(text(r.tree), /book in this link is unavailable/);
  const defaultReview = new Render(MonthlyReviewPage, {
    ...props,
    route: { page: "monthly-review", from: "2026-10-01" },
  });
  assert.equal(reviews(defaultReview)[0]?.props.book, "household");
});

async function taxPage(state: State, route: Props, navigate: (route: Props) => void = () => {}) {
  const { TaxPage } = await import(await uiModule("tax.tsx"));
  const props = {
    state,
    route: { page: "taxes", year: "2026", ...route },
    busy: false,
    navigate,
    submit() {
      throw Error("Opening tax preparation must not post a command");
    },
  };
  const child = TaxPage(props);
  return new Render(child.type, child.props);
}
function taxActivityFixture() {
  let { state } = fixture();
  for (const year of [2025, 2026]) {
    state = applyCommand(state, {
      id: `profile-${year}`,
      expectedRevision: state.revision,
      type: "finance-change",
      payload: {
        kind: "tax-year",
        value: {
          id: `year-${year}`,
          beforeVersion: null,
          notes: "",
          sourceItemId: "",
          year,
          filingStatus: "unknown",
          personIds: [workspaceData(state).people[0]!.id],
          residency: "unknown",
        },
      },
    });
    state = applyCommand(state, {
      id: `property-${year}`,
      expectedRevision: state.revision,
      type: "finance-change",
      payload: {
        kind: "tax-activity",
        value: {
          id: `rental-${year}`,
          beforeVersion: null,
          notes: "",
          sourceItemId: "",
          yearId: `year-${year}`,
          kind: "rental",
          name: `Rental ${year}`,
          personId: workspaceData(state).people[0]!.id,
          bookId: "household",
          classification: "direct-property",
          location: "",
          ownership: "",
          availableDate: "",
          rentalDays: null,
          personalDays: null,
          priorDepreciationCents: null,
          suspendedLossCents: null,
          archived: false,
        },
      },
    });
  }
  return state;
}
test("an unavailable or other-year tax activity never opens another property's entry controls", async () => {
  const state = taxActivityFixture();
  for (const item of ["missing-property", "rental-2025"]) {
    const navigated: Props[] = [];
    const r = await taxPage(state, { item }, (route) => navigated.push(route));
    assert.match(text(r.tree), /linked business activity or rental property is unavailable/);
    assert.equal(
      elements(r.tree).some((e) => e.type === "button" && text(e) === "Add income or expense"),
      false,
    );
    assert.equal(
      elements(r.tree).some((e) => typeof e.type === "function" && e.type.name === "TaxSecretary"),
      false,
      "An unavailable property must not silently broaden the Secretary's scope",
    );
    const activity = one(r.tree, (e) => e.type === "button" && text(e).includes("Rental 2026"));
    assert.equal(activity.props["aria-pressed"], false);
    assert.deepEqual(one(r.tree, (e) => text(e) === "Show this year's preparation").props.route, {
      page: "taxes",
      year: "2026",
      taxSection: "workpapers",
    });
    button(r, "Payments & credits").props.onClick();
    assert.deepEqual(navigated.pop(), {
      page: "taxes",
      year: "2026",
      taxSection: "payments",
      item,
    });
    activity.props.onClick();
    assert.deepEqual(navigated, [
      { page: "taxes", year: "2026", taxSection: "workpapers", item: "rental-2026" },
    ]);
    const resolved = await taxPage(state, navigated[0]!);
    assert.ok(button(resolved, "Add income or expense"));
    assert.doesNotMatch(
      text(resolved.tree),
      /linked business activity or rental property is unavailable/,
    );
  }
  const defaultPage = await taxPage(state, {});
  assert.ok(button(defaultPage, "Add income or expense"));
  assert.equal(
    one(defaultPage.tree, (e) => typeof e.type === "function" && e.type.name === "TaxSecretary")
      .props.activity.id,
    "rental-2026",
  );
});

test("creating a tax-year profile needs an active household member and recovers after restoration", async () => {
  let { state } = fixture();
  for (const person of workspaceData(state).people)
    state = applyCommand(state, {
      id: `archive-${person.id}`,
      expectedRevision: state.revision,
      type: "workspace-change",
      payload: { kind: "person", value: { ...person, archived: true } },
    });
  const r = await taxPage(state, {});
  assert.equal(button(r, "Create tax-year profile").props.disabled, true);
  assert.match(text(r.tree), /Add or restore a household member first/);
  const person = workspaceData(state).people[0]!;
  state = applyCommand(state, {
    id: `restore-${person.id}`,
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: { kind: "person", value: { ...person, archived: false } },
  });
  r.refresh({ ...r.props, state });
  assert.equal(button(r, "Create tax-year profile").props.disabled, false);
  button(r, "Create tax-year profile").props.onClick();
  r.refresh();
  const editor = one(r.tree, (e) => e.props.editor?.kind === "tax-year");
  assert.deepEqual(editor.props.editor.value.personIds, [person.id]);
});

function planningFixture() {
  let { state } = fixture();
  for (const bookId of ["household", "business-a"]) {
    state = applyCommand(state, {
      id: `budget-${bookId}`,
      expectedRevision: state.revision,
      type: "finance-change",
      payload: {
        kind: "category-budget",
        value: {
          id: `plan-${bookId}`,
          bookId,
          category: bookId === "household" ? "Utilities" : "Software subscriptions",
          startMonth: "2026-01",
          monthlyCents: "5000",
          rollover: "none",
          archived: false,
          notes: "",
        },
      },
    });
    state = applyCommand(state, {
      id: `template-${bookId}`,
      expectedRevision: state.revision,
      type: "workspace-change",
      payload: {
        kind: "recurring",
        value: {
          id: `bill-${bookId}`,
          bookId,
          name: `Bill for ${bookId}`,
          personId: "",
          payee: "Utility",
          amount: "50",
          frequency: "monthly",
          nextDate: "2026-10-01",
          category: bookId === "household" ? "Utilities" : "Software subscriptions",
          accountId: `${bookId}.bank`,
          kind: "utilities",
          status: "active",
          notes: "",
        },
      },
    });
  }
  return state;
}
const component = (r: Render, name: string) =>
  one(r.tree, (e) => typeof e.type === "function" && e.type.name === name);
function visibleElements(node: any): Element[] {
  if (Array.isArray(node)) return node.flatMap(visibleElements);
  if (!node || typeof node !== "object" || !node.props || node.props.hidden) return [];
  return [node, ...visibleElements(node.props.children)];
}
test("planning links retain an unavailable book until the user explicitly selects a scope", async () => {
  const state = planningFixture();
  const { BudgetPage, RecurringTrackingPage } = await import(
    await uiModule("planning-finance.tsx")
  );
  for (const [Page, page] of [
    [BudgetPage, "budgets"],
    [RecurringTrackingPage, "recurring-tracking"],
  ] as const) {
    const navigated: Props[] = [];
    const props = {
      state,
      route: { page, book: "business-missing", from: "2026-10-01" },
      busy: false,
      submit() {
        throw Error("Reviewing an unavailable book must not save a command");
      },
      navigate: (route: Props) => navigated.push(route),
    };
    const r = new Render(Page, props);
    const context = component(r, "PlanningContext");
    assert.equal(context.props.route.book, "business-missing");
    assert.match(text(r.tree), /Choose a book/);
    assert.doesNotMatch(text(r.tree), /Bill for household/);
    assert.equal(
      visibleElements(r.tree).some(
        (e) => e.type === "button" && text(e).startsWith("Add ") && !e.props.disabled,
      ),
      false,
    );
    const scope = new Render(context.type as Component, context.props);
    const bookSelect = component(scope, "BookSelect");
    const chooser = new Render(bookSelect.type as Component, bookSelect.props);
    assert.equal(field(chooser, "Book").props.value, "business-missing");
    assert.match(text(chooser.tree), /Unavailable book/);
    change(chooser, "Book", "business-a");
    assert.deepEqual(navigated.pop(), {
      page,
      book: "business-a",
      from: "2026-10-01",
      ...(page === "budgets" ? { budgetSection: undefined } : {}),
    });
    r.refresh({ ...props, route: { ...props.route, book: "business-a" } });
    assert.doesNotMatch(text(r.tree), /book in this link is unavailable/);
    assert.ok(
      page === "budgets"
        ? visibleElements(r.tree).some(
            (e) => e.type === "strong" && text(e) === "Software subscriptions",
          )
        : text(r.tree).includes("Bill for business-a"),
    );
    r.refresh({ ...props, route: { page, from: "2026-10-01" } });
    assert.equal(component(r, "PlanningContext").props.route.book, "household");
  }
});

test("planning drafts survive unavailable scopes and return with their unsaved fields", async () => {
  const state = planningFixture();
  const { BudgetPage, RecurringTrackingPage } = await import(
    await uiModule("planning-finance.tsx")
  );
  for (const [Page, page, action] of [
    [BudgetPage, "budgets", "Add category budget"],
    [RecurringTrackingPage, "recurring-tracking", "Edit renewal details"],
  ] as const) {
    const props = {
      state,
      route: { page, book: "business-a", from: "2026-10-01" },
      busy: false,
      submit() {
        throw Error("Keeping a planning draft must not save it");
      },
      navigate() {},
    };
    const r = new Render(Page, props);
    button(r, action).props.onClick();
    r.refresh();
    const editor = component(r, "DefinitionEditor");
    const draft = new Render(editor.type as Component, editor.props);
    change(draft, "Notes", "Keep this unsaved note");
    r.refresh({ ...props, route: { ...props.route, book: "business-missing" } });
    const hidden = component(r, "DefinitionEditor");
    assert.equal(hidden.key, editor.key, "The editor must stay mounted across scope changes");
    assert.equal(hidden.props.visible, false);
    draft.refresh(hidden.props);
    assert.equal(draft.tree.props.hidden, true);
    assert.equal(field(draft, "Notes").props.value, "Keep this unsaved note");
    assert.deepEqual(
      one(r.tree, (e) => typeof e.type === "function" && text(e) === "Return to draft").props.route,
      { ...props.route, ...(page === "budgets" ? { budgetSection: undefined } : {}) },
    );
    r.refresh(props);
    draft.refresh(component(r, "DefinitionEditor").props);
    assert.equal(draft.tree.props.hidden, false);
    assert.equal(field(draft, "Notes").props.value, "Keep this unsaved note");
  }
});

test("unavailable entry links require an explicit book choice and keep income/expense intent", async () => {
  const { state } = fixture();
  const { EntryBookChooser } = await import(await uiModule("entry-book.tsx"));
  for (const page of ["income", "expense"]) {
    const navigated: Props[] = [];
    let cancelled = false;
    const route = { page, book: "business-missing" };
    const r = new Render(EntryBookChooser, {
      state,
      route,
      navigate: (value: Props) => navigated.push(value),
      cancel() {
        cancelled = true;
      },
    });
    assert.match(text(r.tree), /Choose where to record this payment/);
    assert.equal(field(r, "Book").props.value, "business-missing");
    assert.equal(
      elements(r.tree).some((e) => e.type === "form"),
      false,
    );
    assert.deepEqual(navigated, [], "An unavailable book must not trigger fallback navigation");
    change(r, "Book", "business-b");
    assert.deepEqual(navigated, [{ page, book: "business-b" }]);
    button(r, "Cancel").props.onClick();
    assert.equal(cancelled, true);
  }
});

function paycheckFixture() {
  let { state } = fixture();
  const personId = state.people[0]!.id;
  state = applyCommand(state, {
    id: "paycheck-job",
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: {
      kind: "employment",
      value: {
        id: "job",
        personId,
        employer: "Employer",
        title: "",
        startDate: "2026-01-01",
        endDate: "",
        annualGross: "100000",
        frequency: "biweekly",
        notes: "",
      },
    },
  });
  state = applyCommand(state, {
    id: "payroll-savings",
    expectedRevision: state.revision,
    type: "account-create",
    payload: {
      bookId: "household",
      name: "Payroll savings",
      paymentType: "bank",
      openingDate: "2026-01-01",
      openingBalance: "0",
      recordedAt: at,
    },
  });
  for (const [id, destinationAccountId] of [
    ["deposit-main-00000001", "household.bank"],
    ["deposit-saving-00000002", "household.account.payroll-savings"],
  ]) {
    state = applyCommand(state, {
      id: id!,
      expectedRevision: state.revision,
      type: "household-income",
      payload: {
        date: "2026-10-19",
        amount: "100",
        payer: "Employer",
        category: "Take-home pay",
        recipient: personId,
        reference: "Payroll",
        memo: "",
        destinationAccountId: destinationAccountId!,
      },
    });
  }
  return { state, personId };
}
async function paycheckEditor(
  state: State,
  personId: string,
  submit: (c: Command) => Promise<boolean>,
) {
  const { PaychecksPanel } = await import(await uiModule("paychecks.tsx"));
  const r = new Render(PaychecksPanel, {
    state,
    personId,
    year: 2026,
    busy: false,
    submit,
    onJobs() {},
    onBenefits() {},
  });
  button(r, "Add paycheck").props.onClick();
  r.refresh();
  change(r, "Gross pay", "100");
  change(r, "Take-home pay", "100");
  return r;
}
const depositField = "Link an existing take-home deposit (optional)";
test("paycheck deposit choices identify accounts and records and inspection preserves the open draft", async () => {
  const globals = globalThis as unknown as Record<string, unknown>;
  const previousWindow = globals.window;
  globals.window = { location: { href: "https://fin.example/local/?page=employment" } };
  try {
    const { state, personId } = paycheckFixture();
    const r = await paycheckEditor(state, personId, async () => {
      throw Error("Unexpected save");
    });
    const options = elements(field(r, depositField)).filter(
      (e) => e.type === "option" && e.props.value,
    );
    assert.equal(options.length, 2);
    for (const option of options) {
      const deposit = state.householdTransactions.find((t) => t.id === option.props.value)!;
      assert.equal(deposit.type, "income");
      if (deposit.type !== "income") throw Error("Expected an income deposit");
      assert.ok(
        text(option).includes(
          state.accounts.find((a) => a.id === deposit.destinationAccountId)!.name,
        ),
      );
      assert.ok(text(option).includes(deposit.id.slice(-8)));
    }
    assert.notEqual(text(options[0]), text(options[1]));
    change(r, depositField, "deposit-saving-00000002");
    change(r, "Paycheck notes", "Keep this unsaved advice");
    const link = one(r.tree, (e) => e.type === "a" && text(e) === "Inspect deposit in new tab");
    const url = new URL(link.props.href, "https://fin.example");
    assert.equal(url.pathname, "/local/");
    assert.equal(url.searchParams.get("page"), "transactions");
    assert.equal(url.searchParams.get("record"), "deposit-saving-00000002");
    assert.equal(url.searchParams.get("activity"), "all");
    assert.equal(link.props.target, "_blank");
    assert.match(link.props.rel, /noopener/);
    assert.equal(field(r, "Paycheck notes").props.value, "Keep this unsaved advice");
    assert.equal(field(r, depositField).props.value, "deposit-saving-00000002");
  } finally {
    if (previousWindow === undefined) delete globals.window;
    else globals.window = previousWindow;
  }
});

test("paycheck edits block a refreshed unavailable deposit until the link is cleared without losing the draft", async () => {
  const globals = globalThis as unknown as Record<string, unknown>;
  const previousWindow = globals.window;
  globals.window = { location: { href: "https://fin.example/?page=employment" } };
  try {
    for (const unavailable of ["void", "claimed"] as const) {
      const { state, personId } = paycheckFixture();
      const submitted: Command[] = [];
      const r = await paycheckEditor(state, personId, async (command) => {
        submitted.push(command);
        return false;
      });
      change(r, depositField, "deposit-main-00000001");
      change(r, "Paycheck notes", "Retain my draft");
      const unrelated = applyCommand(state, {
        id: "unrelated-note",
        expectedRevision: state.revision,
        type: "workspace-change",
        payload: {
          kind: "intake",
          value: { ...currentItem(state), title: "Unrelated updated note" },
        },
      });
      r.refresh({ ...r.props, state: unrelated });
      assert.equal(Boolean(button(r, "Save paycheck").props.disabled), false);
      const changed = applyCommand(
        unrelated,
        unavailable === "void"
          ? {
              id: "void-deposit",
              expectedRevision: unrelated.revision,
              type: "void",
              payload: {
                targetId: "deposit-main-00000001",
                reason: "Duplicate deposit",
                recordedAt: at,
              },
            }
          : {
              id: "another-paycheck",
              expectedRevision: unrelated.revision,
              type: "portfolio-change",
              payload: {
                kind: "paycheck",
                value: {
                  id: "other-pay",
                  employmentId: "job",
                  date: "2026-10-19",
                  gross: "100",
                  withholding: "0",
                  deductions: "0",
                  net: "100",
                  contributions: [],
                  transactionId: "deposit-main-00000001",
                  notes: "Linked elsewhere",
                  voided: false,
                },
              },
            },
      );
      r.refresh({ ...r.props, state: changed });
      assert.equal(button(r, "Save paycheck").props.disabled, true);
      submitForm(r);
      assert.equal(submitted.length, 0, "A stale link must not reach command submission");
      assert.match(
        text(r.tree),
        /linked deposit was voided, changed, or linked to another paycheck/,
      );
      button(r, "Clear deposit link").props.onClick();
      r.refresh();
      assert.equal(field(r, depositField).props.value, "");
      assert.equal(field(r, "Paycheck notes").props.value, "Retain my draft");
      assert.equal(field(r, "Gross pay").props.value, "100");
      assert.equal(Boolean(button(r, "Save paycheck").props.disabled), false);
      submitForm(r);
      assert.equal(submitted.length, 1);
      assert.equal((submitted[0]!.payload as any).value.transactionId, "");
      await new Promise<void>((resolve) => setImmediate(resolve));
      r.refresh();
      assert.equal(field(r, "Paycheck notes").props.value, "Retain my draft");
      assert.match(text(r.tree), /draft is kept for retry/);
    }
  } finally {
    if (previousWindow === undefined) delete globals.window;
    else globals.window = previousWindow;
  }
});

test("recurring editors cannot be replaced by another item or entry preparation", async () => {
  const state = planningFixture();
  const { RecurringPage } = await import(await uiModule("planning.tsx"));
  const r = new Render(RecurringPage, {
    state,
    route: { page: "recurring" },
    busy: false,
    submit: async () => {
      throw Error("Unexpected save");
    },
    navigate() {},
    onRecord() {
      throw Error("Preparing another page would lose the open draft");
    },
  });
  const edits = () =>
    elements(r.tree).filter((e) => e.type === "button" && text(e).startsWith("Edit"));
  edits()[0]!.props.onClick();
  r.refresh();
  const initialEditor = component(r, "RecurringEditor");
  const recurring = new Render(initialEditor.type as Component, initialEditor.props);
  const editor = component(recurring, "Editor");
  const form = new Render(editor.type as Component, editor.props);
  change(form, "Name", "Keep this unsaved bill name");
  assert.equal(component(r, "Add").props.disabled, true);
  assert.ok(edits().every((e) => e.props.disabled));
  assert.ok(
    elements(r.tree)
      .filter((e) => e.type === "button" && text(e).startsWith("Prepare"))
      .every((e) => e.props.disabled),
  );
  assert.equal(button(r, "Match payments & renewal dates").props.disabled, true);
  r.refresh({ ...r.props, route: { page: "recurring", book: "business-a" } });
  assert.equal(component(r, "RecurringEditor").key, initialEditor.key);
  recurring.refresh(component(r, "RecurringEditor").props);
  form.refresh(component(recurring, "Editor").props);
  assert.equal(field(form, "Name").props.value, "Keep this unsaved bill name");
  button(form, "Cancel").props.onClick();
  r.refresh();
  assert.equal(component(r, "Add").props.disabled, false);
  assert.ok(edits().every((e) => !e.props.disabled));
});

test("recurring links with an unavailable book require explicit scope selection even with no templates", async () => {
  const { RecurringPage } = await import(await uiModule("planning.tsx"));
  for (const state of [fixture().state, planningFixture()]) {
    const navigated: Props[] = [];
    const props = {
      state,
      route: { page: "recurring", book: "business-missing" },
      busy: false,
      submit: async () => {
        throw Error("Unexpected save");
      },
      navigate: (route: Props) => navigated.push(route),
    };
    const r = new Render(RecurringPage, props);
    assert.equal(component(r, "Add").props.disabled, true);
    assert.equal(field(r, "Book").props.value, "business-missing");
    assert.match(text(r.tree), /book in this link is unavailable/);
    change(r, "Book", "business-b");
    assert.equal(navigated.at(-1)!.book, "business-b");
    r.refresh({ ...props, route: navigated.at(-1) });
    assert.equal(component(r, "Add").props.disabled, false);
    component(r, "Add").props.onClick();
    r.refresh();
    assert.equal(component(r, "RecurringEditor").props.initial.bookId, "business-b");
  }
});

test("accountant packages preserve unavailable book links and block export until explicitly resolved", async () => {
  const { YearEndPage } = await import(await uiModule("business-finance.tsx"));
  const { state } = fixture();
  const navigated: Props[] = [];
  const r = new Render(YearEndPage, {
    state,
    route: { page: "year-end", from: "2025-01-01", book: "business-missing" },
    busy: false,
    navigate: (route: Props) => navigated.push(route),
  });
  assert.equal(field(r, "Books").props.value, "business-missing");
  assert.match(text(r.tree), /book in this link is unavailable/);
  assert.equal(button(r, "Download accountant archive").props.disabled, true);
  await one(r.tree, (e) => e.type === "form").props.onSubmit({ preventDefault() {} });
  r.refresh();
  assert.doesNotMatch(text(r.tree), /Downloaded|Unexpected download/);
  change(r, "Books", "business-b");
  assert.equal(field(r, "Books").props.value, "business-b");
  assert.equal(field(r, "Calendar year").props.value, "2025");
  assert.equal(Boolean(button(r, "Download accountant archive").props.disabled), false);
  assert.deepEqual(navigated.at(-1), { page: "year-end", book: "business-b", from: "2025-01-01" });
});

test("transfer links never substitute another book or account without an explicit choice", async () => {
  const { TransferForm } = await import(await uiModule("transfers.tsx"));
  const { state } = fixture();
  for (const route of [
    { page: "transfer", book: "business-missing", movement: "card-payment" },
    { page: "transfer", book: "business-b", account: "missing-account", movement: "bank-transfer" },
    { page: "transfer", book: "business-b", account: "business-a.card", movement: "card-payment" },
    { page: "transfer", book: "business-b", account: "business-b.bank", movement: "card-payment" },
    { page: "transfer", book: "household", movement: "owner-funding" },
  ]) {
    const navigated: Props[] = [];
    const props = {
      state,
      route,
      defaultBusiness: "business-a",
      busy: false,
      navigate: (route: Props) => navigated.push(route),
      submit: async () => {
        throw Error("An unresolved transfer link must not save");
      },
      done() {},
    };
    const r = new Render(TransferForm, props);
    assert.match(text(r.tree), /cannot be used for this movement/);
    assert.equal(
      elements(r.tree).some((e) => e.type === "form"),
      false,
    );
    change(r, "Book", "business-b");
    assert.deepEqual(navigated.at(-1), {
      page: "transfer",
      book: "business-b",
      movement: route.movement,
    });
    const resolved = new Render(TransferForm, { ...props, route: navigated.at(-1) });
    assert.equal(
      field(resolved, route.movement === "owner-funding" ? "Business" : "Book").props.value,
      "business-b",
    );
    assert.equal(
      field(resolved, "To account").props.value,
      route.movement === "card-payment" ? "business-b.card" : "business-b.bank",
    );
  }
});

test("transfer recovery offers working account, manual and household-only paths", async () => {
  const { TransferForm } = await import(await uiModule("transfers.tsx"));
  const { state } = fixture();
  const navigated: Props[] = [];
  let cancelled = false;
  const props = {
    state,
    defaultBusiness: "business-a",
    busy: false,
    route: {
      page: "transfer",
      book: "business-b",
      account: "missing-account",
      movement: "card-payment",
    },
    navigate: (route: Props) => navigated.push(route),
    submit: async () => {
      throw Error("Unexpected transfer save");
    },
    done() {
      cancelled = true;
    },
  };
  const r = new Render(TransferForm, props);
  change(r, "Account", "business-b.card");
  assert.deepEqual(navigated.at(-1), {
    page: "transfer",
    book: "business-b",
    account: "business-b.card",
    movement: "card-payment",
  });
  const resolved = new Render(TransferForm, { ...props, route: navigated.at(-1) });
  assert.equal(field(resolved, "To account").props.value, "business-b.card");
  button(r, "Choose accounts manually").props.onClick();
  assert.deepEqual(navigated.at(-1), {
    page: "transfer",
    book: "business-b",
    movement: "card-payment",
  });
  button(r, "Cancel").props.onClick();
  assert.equal(cancelled, true);
  const household = createState(
    {
      name: "Home",

      people: ["Alex"],
      businesses: [],
      mainBalance: "0",
      mainCardBalance: "0",
    },
    "household-only",
    at,
  );
  const alone = new Render(TransferForm, {
    ...props,
    state: household,
    route: { page: "transfer", movement: "owner-funding" },
  });
  assert.equal(
    elements(alone.tree).some((e) => e.type === "form"),
    false,
  );
  assert.match(text(alone.tree), /need a business book/);
  assert.deepEqual(
    one(alone.tree, (e) => typeof e.type === "function" && text(e) === "Manage businesses").props
      .route,
    { page: "configuration" },
  );
});

test("recurring payment matching keeps the selected book instead of switching to household plans", async () => {
  const { RecurringPage } = await import(await uiModule("planning.tsx"));
  for (const book of ["business-b", "business-missing"]) {
    const navigated: Props[] = [];
    const r = new Render(RecurringPage, {
      state: planningFixture(),
      route: { page: "recurring", book },
      busy: false,
      submit: async () => {
        throw Error("Unexpected save");
      },
      navigate: (route: Props) => navigated.push(route),
    });
    button(r, "Match payments & renewal dates").props.onClick();
    assert.deepEqual(navigated, [{ page: "recurring-tracking", book }]);
  }
});

test("entry defaults never redirect an explicit unavailable book before its chooser can be used", async () => {
  const { implicitEntryRoute } = await import(await uiModule("entry-book.tsx"));
  const { state } = fixture();
  for (const page of ["income", "expense"]) {
    assert.equal(implicitEntryRoute(state, { page, book: "business-missing" }, "business-a"), null);
    assert.equal(implicitEntryRoute(state, { page, book: "household" }, "business-a"), null);
    assert.deepEqual(implicitEntryRoute(state, { page }, "business-b"), {
      page,
      book: "business-b",
    });
    assert.deepEqual(implicitEntryRoute(state, { page }, "business-missing"), {
      page,
      book: "business-a",
    });
  }
  assert.equal(implicitEntryRoute(state, { page: "overview" }, "business-a"), null);
});

test("workspace-bound preparation and correction drafts reset on a workspace switch and ignore old callbacks", async () => {
  const { useWorkspaceDraft } = await import(await uiModule("workspace-draft.ts"));
  const r = new Render(
    ({ slot }: Props) => {
      const [entry, setEntry] = useWorkspaceDraft(slot, () => ({ sourceId: "", notes: "" }));
      const [correction, setCorrection] = useWorkspaceDraft(slot, () => null);
      return { type: "section", props: { entry, setEntry, correction, setCorrection } };
    },
    { slot: "workspace-a", revision: 1 },
  );
  const oldUpdate = r.tree.props.setEntry;
  oldUpdate({ sourceId: "receipt-a", notes: "Original source" });
  r.tree.props.setCorrection("old-transaction");
  r.refresh({ slot: "workspace-a", revision: 2 });
  assert.equal(r.tree.props.entry.sourceId, "receipt-a");
  assert.equal(r.tree.props.correction, "old-transaction");
  r.tree.props.setEntry((value: Props) => ({ ...value, sourceId: "receipt-updated" }));
  r.tree.props.setEntry((value: Props) => ({ ...value, notes: "Composed input" }));
  r.refresh();
  assert.deepEqual(r.tree.props.entry, { sourceId: "receipt-updated", notes: "Composed input" });
  r.refresh({ slot: "workspace-b", revision: 2 });
  assert.deepEqual(r.tree.props.entry, { sourceId: "", notes: "" });
  assert.equal(r.tree.props.correction, null);
  r.tree.props.setEntry({ sourceId: "receipt-b", notes: "New workspace input" });
  r.refresh();
  oldUpdate({ sourceId: "receipt-a", notes: "Late old callback" });
  let staleCalls = 0;
  oldUpdate(() => {
    staleCalls++;
    return { sourceId: "receipt-a", notes: "Late functional callback" };
  });
  r.refresh();
  assert.equal(staleCalls, 0);
  assert.deepEqual(r.tree.props.entry, { sourceId: "receipt-b", notes: "New workspace input" });
  r.refresh({ slot: null });
  assert.deepEqual(r.tree.props.entry, { sourceId: "", notes: "" });
  r.refresh({ slot: "workspace-b" });
  assert.deepEqual(r.tree.props.entry, { sourceId: "", notes: "" });
});

test("transaction entry and first-use links preserve explicit scope without carrying browse filters", async () => {
  const { TransactionsPage } = await import(await uiModule("transactions.tsx"));
  const { RouteLink } = await import(await uiModule("route-link.tsx"));
  const { state } = fixture();
  const linked = (r: Render, label: string) =>
    one(r.tree, (e) => typeof e.type === "function" && text(e).trim() === label);
  const globals = globalThis as unknown as Record<string, unknown>;
  const previousWindow = globals.window;
  globals.window = { location: { href: "https://tillpool-synthetic.invalid/local/" } };
  try {
    for (const book of ["household", "business-b", "business-missing", "all", undefined]) {
      const navigated: Props[] = [];
      const route = {
        page: "transactions",
        book,
        account: "household.bank",
        from: "2026-01-01",
        category: "Other personal expense",
        type: "expense",
        sort: "amount-desc",
      };
      const r = new Render(TransactionsPage, {
        state,
        route,
        navigate: (next: Props) => navigated.push(next),
        correct() {
          throw Error("Unexpected correction");
        },
        repay() {
          throw Error("Unexpected repayment");
        },
      });
      for (const [label, page] of [
        ["Record expense", "expense"],
        ["Record income", "income"],
      ]) {
        const anchor = new Render(RouteLink, linked(r, label!).props);
        let prevented = false;
        anchor.tree.props.onClick({
          button: 0,
          preventDefault() {
            prevented = true;
          },
        });
        assert.equal(prevented, true);
        assert.deepEqual(navigated.at(-1), { page, book: book === "all" ? undefined : book });
      }
      assert.equal(
        elements(r.tree).some((e) => e.props["aria-label"] === "Filtered transaction totals"),
        false,
      );
      if (book !== "business-missing") {
        assert.match(text(r.tree), /No transactions yet/);
        assert.deepEqual(linked(r, "Import bank activity").props.route, {
          page: "imports",
          view: "bank",
          account: "household.bank",
        });
        assert.deepEqual(linked(r, "Add a document").props.route, {
          page: "inbox",
          book: book === "all" ? undefined : book,
        });
      } else {
        assert.match(text(r.tree), /unavailable/);
        assert.doesNotMatch(text(r.tree), /No transactions yet/);
      }
    }
  } finally {
    if (previousWindow === undefined) delete globals.window;
    else globals.window = previousWindow;
  }
});

test("empty transaction results reset text, date drafts and scope together", async () => {
  const { TransactionsPage } = await import(await uiModule("transactions.tsx"));
  const { state } = fixture();
  const populated = applyCommand(state, {
    id: "browse-expense",
    expectedRevision: state.revision,
    type: "personal-expense",
    payload: {
      date: "2026-10-19",
      amount: "12.34",
      payee: "Corner Shop",
      memo: "",
      category: "Other personal expense",
      fundingAccountId: "household.bank",
    },
  });
  const navigated: Props[] = [];
  const r = new Render(TransactionsPage, {
    state: populated,
    route: {
      page: "transactions",
      book: "business-b",
      from: "2026-01-01",
      through: "2026-02-01",
      activity: "voided",
    },
    navigate: (next: Props) => navigated.push(next),
    correct() {},
    repay() {},
  });
  change(r, "Search descriptions, owners, notes or references", "Missing payee");
  change(r, "From", "2026-12-31");
  one(r.tree, (e) => e.type === "form").props.onSubmit({ preventDefault() {} });
  r.refresh();
  assert.match(text(r.tree), /From must be on or before Through/);
  assert.doesNotMatch(text(r.tree), /No transactions yet/);
  const empty = one(r.tree, (e) => e.props.className === "empty");
  one(empty, (e) => e.type === "button" && text(e) === "Reset filters").props.onClick();
  r.refresh({ ...r.props, route: navigated.at(-1) });
  assert.deepEqual(navigated.at(-1), { page: "transactions" });
  assert.equal(field(r, "Search descriptions, owners, notes or references").props.value, "");
  assert.equal(field(r, "From").props.value, "");
  assert.equal(field(r, "Through").props.value, "");
  assert.doesNotMatch(text(r.tree), /From must be on or before Through|No transactions match/);
  assert.match(text(r.tree), /1 transaction/);
});

test("transaction pagination reports the remaining count and expanded rows retain account effects", async () => {
  const { TransactionsPage } = await import(await uiModule("transactions.tsx"));
  let { state } = fixture();
  for (let i = 0; i < 51; i++) {
    state = applyCommand(state, {
      id: `browse-${i}`,
      expectedRevision: state.revision,
      type: "personal-expense",
      payload: {
        date: "2026-10-19",
        amount: "2",
        payee: `Shop ${i}`,
        memo: "Inspect this payment",
        category: "Other personal expense",
        fundingAccountId: "household.bank",
      },
    });
  }
  const r = new Render(TransactionsPage, {
    state,
    route: { page: "transactions", account: "household.bank" },
    navigate() {},
    correct() {},
    repay() {},
  });
  const rows = () =>
    elements(r.tree).filter(
      (e) => typeof e.type === "function" && e.type.name === "TransactionRow",
    );
  assert.equal(rows().length, 50);
  assert.match(text(r.tree), /Showing 50 of 51/);
  button(r, "Show 1 more").props.onClick();
  r.refresh();
  assert.equal(rows().length, 51);
  assert.doesNotMatch(text(r.tree), /Showing 50 of 51|Show 1 more/);
  const row = new Render(rows()[0]!.type as Component, rows()[0]!.props);
  let toggle = one(row.tree, (e) => e.props.className === "payee-button");
  assert.equal(toggle.props["aria-expanded"], false);
  toggle.props.onClick();
  row.refresh();
  toggle = one(row.tree, (e) => e.props.className === "payee-button");
  assert.equal(toggle.props["aria-expanded"], true);
  const details = one(row.tree, (e) => e.props.className === "detail-row");
  assert.equal(details.props.id, toggle.props["aria-controls"]);
  assert.match(text(row.tree), /Account change−\$2.00Money out/);
  const content = component(row, "TransactionDetails");
  const expanded = new Render(content.type as Component, content.props);
  assert.match(text(expanded.tree), /Inspect this payment/);
  const recordLink = one(
    expanded.tree,
    (e) => typeof e.type === "function" && text(e).trim() === "Open transaction link",
  );
  assert.equal(recordLink.props.route.account, "household.bank");
  assert.equal(recordLink.props.route.activity, "all");
  toggle.props.onClick();
  row.refresh();
  assert.equal(
    elements(row.tree).some((e) => e.props.className === "detail-row"),
    false,
  );
});

test("applied transaction filters can be removed individually without clearing other criteria or search", async () => {
  const { TransactionsPage } = await import(await uiModule("transactions.tsx"));
  const { state } = fixture();
  const initial = {
    page: "transactions",
    book: "household",
    account: "household.bank",
    category: "Other personal expense",
    from: "2026-01-01",
    through: "2026-12-31",
    activity: "all",
    sort: "amount-desc",
    type: "expense",
  };
  const clears: Record<string, Props> = {
    account: { account: undefined },
    category: { category: undefined },
    date: { from: undefined, through: undefined },
    status: { activity: undefined },
    sort: { sort: undefined },
  };
  for (const [name, clear] of Object.entries(clears)) {
    const navigated: Props[] = [];
    const r = new Render(TransactionsPage, {
      state,
      route: initial,
      navigate: (next: Props) => navigated.push(next),
      correct() {},
      repay() {},
    });
    const group = one(r.tree, (e) => e.props["aria-label"] === "Applied transaction filters");
    assert.equal(elements(group).filter((e) => e.type === "button").length, 5);
    change(r, "From", "2027-01-01");
    one(r.tree, (e) => e.type === "form").props.onSubmit({ preventDefault() {} });
    r.refresh();
    assert.match(text(r.tree), /From must be on or before Through/);
    one(r.tree, (e) => e.props["aria-label"]?.startsWith(`Remove ${name} filter:`)).props.onClick();
    r.refresh({ ...r.props, route: navigated.at(-1) });
    assert.deepEqual(navigated.at(-1), { ...initial, ...clear });
    if (name === "date") {
      assert.equal(field(r, "From").props.value, "");
      assert.equal(field(r, "Through").props.value, "");
      assert.doesNotMatch(text(r.tree), /From must be on or before Through/);
    }
  }
  const populated = applyCommand(state, {
    id: "searchable-expense",
    expectedRevision: state.revision,
    type: "personal-expense",
    payload: {
      date: "2026-10-19",
      amount: "12.34",
      payee: "Corner Shop",
      memo: "",
      category: "Other personal expense",
      fundingAccountId: "household.bank",
    },
  });
  const navigated: Props[] = [];
  const search = new Render(TransactionsPage, {
    state: populated,
    route: initial,
    navigate: (next: Props) => navigated.push(next),
    correct() {},
    repay() {},
  });
  change(search, "Search descriptions, owners, notes or references", "Corner");
  one(search.tree, (e) =>
    e.props["aria-label"]?.startsWith("Remove account filter:"),
  ).props.onClick();
  search.refresh({ ...search.props, route: navigated.at(-1) });
  assert.equal(
    field(search, "Search descriptions, owners, notes or references").props.value,
    "Corner",
  );
  assert.deepEqual(navigated.at(-1), { ...initial, account: undefined });
});

async function historyPanel(local = false) {
  const { WorkspaceHistoryPanel } = await import(await uiModule("workspace-history.tsx"));
  const { state } = fixture();
  const retained = { slotId: "retained-copy", state };
  let active = {
    slotId: "active-copy",
    state: applyCommand(state, {
      id: "current-expense",
      expectedRevision: state.revision,
      type: "personal-expense",
      payload: {
        date: "2026-10-19",
        amount: "42",
        payee: "Current Shop",
        memo: "",
        category: "Other personal expense",
        fundingAccountId: "household.bank",
      },
    }),
  };
  const jobs: Promise<unknown>[] = [],
    restored: Props[] = [],
    calls: Props[] = [];
  let failFiles = false;
  const storage = {
    async workspaceHistory() {
      return [
        {
          slotId: retained.slotId,
          summary: {
            name: state.name,
            revision: state.revision,
            entries: state.entries.length,
            businesses: 2,
          },
        },
      ];
    },
    async load() {
      return active;
    },
    async readWorkspaceCopy(slotId: string) {
      assert.equal(slotId, retained.slotId);
      return structuredClone(retained);
    },
    async restore(value: State, slot: string, revision: number, options: Props) {
      calls.push({ value, slot, revision, options });
      if (slot !== active.slotId || revision !== active.state.revision)
        throw Error("Active workspace changed. Refresh before restoring.");
      if (failFiles && options.verifyDocuments) throw Error("Original unavailable: receipt.pdf");
      active = { slotId: "new-active-copy", state: value };
      return active;
    },
  };
  const r = new Render(WorkspaceHistoryPanel, {
    workspace: active,
    storage,
    local,
    busy: false,
    run(action: () => Promise<unknown>) {
      const job = action();
      jobs.push(job);
      return job.catch(() => undefined);
    },
    restored(value: Props) {
      restored.push(value);
    },
  });
  async function settle() {
    await Promise.allSettled(jobs.splice(0));
    await new Promise<void>((resolve) => setImmediate(resolve));
    r.refresh();
  }
  async function click(label: string) {
    button(r, label).props.onClick();
    await settle();
  }
  function checkbox(label: string, checked: boolean) {
    const wrapper = one(r.tree, (e) => e.type === "label" && text(e).trim() === label);
    one(wrapper, (e) => e.type === "input").props.onChange({ target: { checked } });
    r.refresh();
  }
  return {
    r,
    retained,
    storage,
    restored,
    calls,
    click,
    settle,
    checkbox,
    get active() {
      return active;
    },
    advance() {
      active = {
        ...active,
        state: applyCommand(active.state, {
          id: "concurrent-expense",
          expectedRevision: active.state.revision,
          type: "personal-expense",
          payload: {
            date: "2026-10-19",
            amount: "12",
            payee: "New Shop",
            memo: "",
            category: "Other personal expense",
            fundingAccountId: "household.bank",
          },
        }),
      };
    },
    failFiles() {
      failFiles = true;
    },
  };
}

test("retained copy previews require confirmation and restore the exact copy with server file verification", async () => {
  const h = await historyPanel();
  const before = structuredClone(h.active);
  await h.click("Show retained copies");
  await h.click("Preview copy");
  assert.deepEqual(h.active, before);
  assert.equal(h.calls.length, 0);
  assert.equal(button(h.r, "Restore these records").props.disabled, true);
  assert.match(text(h.r.tree), /Active workspace.*Selected retained copy/);
  await h.click("Cancel preview");
  assert.equal(
    elements(h.r.tree).some((e) => e.props["aria-label"] === "Retained workspace preview"),
    false,
  );
  await h.click("Preview copy");
  h.checkbox("Use this retained copy in place of my current records", true);
  await h.click("Restore these records");
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.calls[0], {
    value: h.retained.state,
    slot: before.slotId,
    revision: before.state.revision,
    options: { verifyDocuments: true },
  });
  assert.notEqual(h.active.slotId, h.retained.slotId);
  assert.deepEqual(h.active.state, h.retained.state);
  assert.deepEqual(h.restored, [h.active]);
});

test("retained-copy confirmations reject concurrent records and require a refreshed preview", async () => {
  const h = await historyPanel();
  await h.click("Show retained copies");
  await h.click("Preview copy");
  h.checkbox("Use this retained copy in place of my current records", true);
  h.advance();
  const newer = structuredClone(h.active);
  await h.click("Restore these records");
  assert.deepEqual(h.active, newer);
  assert.equal(h.restored.length, 0);
  assert.match(text(h.r.tree), /Active workspace changed/);
  h.r.refresh({ ...h.r.props, workspace: h.active });
  assert.equal(button(h.r, "Restore these records").props.disabled, true);
  await h.click("Restore these records");
  assert.equal(h.calls.length, 1, "A known stale preview must not submit again");
  await h.click("Preview this copy again");
  assert.equal(
    button(h.r, "Restore these records").props.disabled,
    true,
    "Fresh preview needs fresh confirmation",
  );
  h.checkbox("Use this retained copy in place of my current records", true);
  await h.click("Restore these records");
  assert.equal(h.calls[1]!.revision, newer.state.revision);
  assert.deepEqual(h.active.state, h.retained.state);
});

test("missing files need an explicit records-only choice and browser recovery states its file limit", async () => {
  const h = await historyPanel();
  h.failFiles();
  await h.click("Show retained copies");
  await h.click("Preview copy");
  h.checkbox("Use this retained copy in place of my current records", true);
  const before = structuredClone(h.active);
  await h.click("Restore these records");
  assert.deepEqual(h.active, before);
  assert.equal(h.restored.length, 0);
  assert.match(text(h.r.tree), /Original unavailable: receipt.pdf/);
  h.checkbox("Verify stored files before restoring", false);
  await h.click("Restore these records");
  assert.equal(h.calls[1]!.options.verifyDocuments, false);
  assert.equal(h.restored.length, 1);
  const local = await historyPanel(true);
  await local.click("Show retained copies");
  await local.click("Preview copy");
  assert.match(
    text(local.r.tree),
    /Use a complete recovery bundle to verify and recover original files/,
  );
  assert.doesNotMatch(text(local.r.tree), /Verify stored files before restoring/);
  local.checkbox("Use this retained copy in place of my current records", true);
  await local.click("Restore these records");
  assert.equal(local.calls[0]!.options.verifyDocuments, false);
});

test("retained history handles empty, unreadable and rejected copies without activation", async () => {
  const h = await historyPanel();
  h.storage.workspaceHistory = async () => [];
  await h.click("Show retained copies");
  assert.match(text(h.r.tree), /No earlier workspaces are retained/);
  h.storage.workspaceHistory = async () =>
    [
      { slotId: "bad-metadata", summary: null },
      ...Array.from({ length: 10 }, (_, i) => ({
        slotId: `retained-${i}`,
        summary: {
          name: "Readable metadata",
          revision: 1,
          entries: 0,
          businesses: 0,
        },
      })),
    ] as any;
  await h.click("Refresh retained copies");
  assert.equal(elements(h.r.tree).filter((e) => e.type === "li").length, 10);
  await h.click("Show 1 more copy");
  const invalid = one(h.r.tree, (e) => e.type === "li" && text(e).includes("bad-metadata"));
  assert.equal(one(invalid, (e) => e.type === "button").props.disabled, true);
  h.storage.readWorkspaceCopy = async () => {
    throw Error("Incomplete financial history");
  };
  const previewButton = elements(h.r.tree).find(
    (e) => e.type === "button" && text(e) === "Preview copy" && !e.props.disabled,
  )!;
  previewButton.props.onClick();
  await h.settle();
  assert.match(text(h.r.tree), /Incomplete financial history/);
  assert.equal(h.calls.length, 0);
  assert.equal(
    elements(h.r.tree).some((e) => e.props["aria-label"] === "Retained workspace preview"),
    false,
  );
  h.storage.readWorkspaceCopy = async (slotId) => {
    const copy = structuredClone(h.retained);
    copy.slotId = slotId;
    copy.state.receipts.push({
      id: "damaged-receipt",
      name: "receipt.txt",
      type: "text/plain",
      size: 1,
      data: "eA==",
      sha256: "0".repeat(64),
    });
    return copy;
  };
  previewButton.props.onClick();
  await h.settle();
  assert.match(text(h.r.tree), /Receipt checksum failed: receipt.txt/);
  assert.equal(h.calls.length, 0);
  assert.equal(
    elements(h.r.tree).some((e) => e.props["aria-label"] === "Retained workspace preview"),
    false,
  );
});

async function completeRecoveryPanel(failPublication = false) {
  const { RecoveryPanel } = await import(await uiModule("recovery.tsx"));
  const state = createState(
    {
      name: "Retained household documents ".padEnd(140, "x"),
      people: ["Alex"],
      businesses: [],
      mainBalance: "100",
      mainCardBalance: "0",
    },
    "recovery-preview",
    at,
  );
  const passphrase = "synthetic preview passphrase",
    parts: Uint8Array<ArrayBuffer>[] = [];
  for await (const chunk of exportRecovery(
    state,
    passphrase,
    async () => {
      throw Error("No originals expected");
    },
    { hash: nativeRecoveryHash },
  ))
    parts.push(chunk);
  const file = new File(parts, "household.tillrec");
  let active = {
    slotId: "active",
    state: createState(
      {
        name: "Active household",
        people: ["Alex"],
        businesses: [],
        mainBalance: "200",
        mainCardBalance: "0",
      },
      "active-household",
      at,
    ),
  };
  const calls: unknown[] = [],
    restored: unknown[] = [],
    jobs: Promise<unknown>[] = [];
  let committed = 0,
    discarded = 0;
  const r = new Render(RecoveryPanel, {
    workspace: active,
    busy: false,
    documents: { local: false, settings: async () => ({}) },
    createSink: async () => ({
      begin: async () => {
        throw Error("No files expected");
      },
      commit: async () => {
        committed++;
        if (failPublication) throw Error("Synthetic document publication failed.");
      },
      abort: async () => {
        discarded++;
      },
    }),
    storage: {
      load: async () => active,
      restore: async (...args: any[]) => {
        calls.push(args);
        return { slotId: "restored", state: args[0] };
      },
    },
    run(action: () => Promise<unknown>) {
      const job = action();
      jobs.push(job);
      return job.catch(() => undefined);
    },
    restored(value: unknown) {
      restored.push(value);
    },
  });
  async function settle() {
    await Promise.allSettled(jobs.splice(0));
    await new Promise<void>((resolve) => setImmediate(resolve));
    r.refresh();
  }
  async function verify() {
    field(r, "Complete recovery file").props.onChange({ target: { files: [file] } });
    r.refresh();
    change(r, "Backup passphrase", passphrase);
    one(r.tree, (e) => e.type === "form" && text(e).includes("Verify and preview")).props.onSubmit({
      preventDefault() {},
    });
    await settle();
  }
  function advance(refresh: boolean) {
    active = {
      ...active,
      state: applyCommand(active.state, {
        id: "late-expense",
        expectedRevision: active.state.revision,
        type: "personal-expense",
        payload: {
          date: "2026-10-19",
          amount: "12",
          payee: "New Shop",
          category: "Other personal expense",
          memo: "",
          fundingAccountId: "household.bank",
        },
      }),
    };
    if (refresh) r.refresh({ ...r.props, workspace: active });
  }
  return {
    r,
    state,
    calls,
    restored,
    verify,
    settle,
    advance,
    get committed() {
      return committed;
    },
    get discarded() {
      return discarded;
    },
  };
}

test("complete recovery previews identify their workspace and block activation after a refresh", async () => {
  const h = await completeRecoveryPanel();
  await h.verify();
  assert(text(h.r.tree).includes(h.state.name));
  assert.equal(button(h.r, "Confirm and activate restored workspace").props.disabled, false);
  h.advance(true);
  assert.match(text(h.r.tree), /Active records changed after this preview/);
  assert.equal(button(h.r, "Confirm and activate restored workspace").props.disabled, true);
  assert.equal(h.committed, 0);
  assert.equal(h.calls.length, 0);
  await h.verify();
  assert.equal(button(h.r, "Confirm and activate restored workspace").props.disabled, false);
  button(h.r, "Confirm and activate restored workspace").props.onClick();
  await h.settle();
  assert.equal(h.committed, 1);
  assert.equal(h.calls.length, 1);
  assert.equal(h.restored.length, 1);
});

test("complete recovery rechecks active records before publishing even without a page refresh", async () => {
  const h = await completeRecoveryPanel();
  await h.verify();
  h.advance(false);
  button(h.r, "Confirm and activate restored workspace").props.onClick();
  await h.settle();
  assert.match(text(h.r.tree), /Active workspace changed/);
  assert.equal(h.committed, 0);
  assert.equal(h.calls.length, 0);
  assert.equal(h.restored.length, 0);
});

test("failed document publication discards the recovery preview without activating records", async () => {
  const h = await completeRecoveryPanel(true);
  await h.verify();
  button(h.r, "Confirm and activate restored workspace").props.onClick();
  await h.settle();
  assert.match(text(h.r.tree), /Synthetic document publication failed/);
  assert.equal(h.committed, 1);
  assert.equal(h.discarded, 1);
  assert.equal(h.calls.length, 0);
  assert.equal(h.restored.length, 0);
  assert.equal(
    elements(h.r.tree).some((e) => e.type === "button" && text(e).includes("Confirm and activate")),
    false,
  );
});

async function ledgerRecoveryPanel() {
  const { BackupPage } = await import(await uiModule("backup.tsx"));
  const source = fixture().state;
  const passphrase = "synthetic ledger passphrase";
  const encrypted = await encryptBackup(source, passphrase);
  let active = { slotId: "active-ledger", state: fixture().state };
  const calls: unknown[] = [],
    jobs: Promise<unknown>[] = [],
    errors: string[] = [];
  const r = new Render(BackupPage, {
    workspace: active,
    busy: false,
    documents: { local: false },
    storage: {
      restore: async (...args: any[]) => {
        calls.push(args);
        assert.equal(args[1], active.slotId);
        assert.equal(args[2], active.state.revision);
        return { slotId: "restored-ledger", state: args[0] };
      },
    },
    restored() {},
    run(action: () => Promise<unknown>) {
      const job = action();
      jobs.push(job);
      return job.catch((error) => {
        errors.push(error.message);
      });
    },
  });
  async function settle() {
    await Promise.allSettled(jobs.splice(0));
    await new Promise<void>((resolve) => setImmediate(resolve));
    r.refresh();
  }
  async function verify() {
    change(r, "Backup file contents", encrypted);
    change(r, "Backup passphrase", passphrase);
    one(r.tree, (e) => e.type === "form" && text(e).includes("Unlock & preview")).props.onSubmit({
      preventDefault() {},
    });
    await settle();
  }
  function advance(changeWorkspace = false) {
    active = {
      ...active,
      slotId: changeWorkspace ? "another-active-ledger" : active.slotId,
      state: changeWorkspace
        ? active.state
        : applyCommand(active.state, {
            id: "new-ledger-expense",
            expectedRevision: active.state.revision,
            type: "personal-expense",
            payload: {
              date: "2026-10-19",
              amount: "12",
              payee: "Shop",
              memo: "",
              category: "Other personal expense",
              fundingAccountId: "household.bank",
            },
          }),
    };
    r.refresh({ ...r.props, workspace: active });
  }
  return { r, calls, errors, verify, settle, advance };
}

test("ledger-only recovery blocks a stale preview and allows an explicitly verified retry", async () => {
  for (const changeWorkspace of [false, true]) {
    const h = await ledgerRecoveryPanel();
    await h.verify();
    assert.equal(button(h.r, "Restore as active workspace ").props.disabled, false);
    h.advance(changeWorkspace);
    assert.match(text(h.r.tree), /Active records changed after this preview/);
    assert.equal(button(h.r, "Restore as active workspace ").props.disabled, true);
    assert.equal(h.calls.length, 0);
    await h.verify();
    assert.equal(button(h.r, "Restore as active workspace ").props.disabled, false);
    button(h.r, "Restore as active workspace ").props.onClick();
    await h.settle();
    assert.equal(h.calls.length, 1);
    assert.deepEqual(h.errors, []);
  }
});

test("ledger-only recovery can discard a verified preview without restoring records", async () => {
  const h = await ledgerRecoveryPanel();
  await h.verify();
  button(h.r, "Discard preview").props.onClick();
  h.r.refresh();
  assert(!text(h.r.tree).includes("Restore as active workspace"));
  assert.equal(h.calls.length, 0);
});

async function scheduledRecoveryPanel(failInitially = false) {
  const { RecoveryPanel } = await import(await uiModule("recovery.tsx"));
  let status = {
    enabled: true,
    directory: "/backups/saved",
    intervalHours: 24,
    retention: 7,
    hasPassphrase: true,
    running: false,
    lastSuccessfulAt: null as string | null,
    lastError: null,
    nextBackupAt: "2026-10-29T12:00:00.000Z",
  };
  let fail = failInitially,
    backups = 0;
  const configurations: any[] = [],
    jobs: Promise<unknown>[] = [];
  const props = {
    client: {
      async status() {
        if (fail) throw Error("Temporary backup status failure");
        return { ...status };
      },
      async configure(value: any) {
        configurations.push(value);
        status = { ...status, ...value, hasPassphrase: status.hasPassphrase || !!value.passphrase };
        return { ...status };
      },
      async backupNow() {
        backups++;
        status = { ...status, lastSuccessfulAt: "2026-10-28T12:00:00.000Z" };
      },
    },
    disabled: false,
    run(action: () => Promise<unknown>) {
      const job = action();
      jobs.push(job);
      return job.catch(() => undefined);
    },
  };
  const parent = new Render(RecoveryPanel, {
    workspace: null,
    documents: { local: false },
    storage: {},
    busy: false,
    schedule: props.client,
  });
  const child = one(
    parent.tree,
    (e) => typeof e.type === "function" && e.type.name === "RecoverySchedule",
  );
  const r = new Render(child.type as Component, props);
  async function settle() {
    await Promise.allSettled(jobs.splice(0));
    await new Promise<void>((resolve) => setImmediate(resolve));
    r.refresh();
  }
  await settle();
  return {
    r,
    settle,
    configurations,
    recover() {
      fail = false;
    },
    get backups() {
      return backups;
    },
  };
}

test("scheduled backup requires saving directory or passphrase changes before backing up", async () => {
  const h = await scheduledRecoveryPanel();
  assert.equal(button(h.r, "Back up now").props.disabled, false);
  change(h.r, "Backup directory on the Tillpool computer", "/backups/new");
  assert.equal(button(h.r, "Back up now").props.disabled, true);
  assert.match(text(h.r.tree), /Save or discard your changes/);
  assert.equal(h.backups, 0);
  submitForm(h.r);
  await h.settle();
  assert.equal(h.configurations[0].directory, "/backups/new");
  assert.equal(button(h.r, "Back up now").props.disabled, false);
  change(h.r, "Replace saved passphrase (optional)", "new synthetic backup passphrase");
  assert.equal(button(h.r, "Back up now").props.disabled, true);
  button(h.r, "Discard changes & reload").props.onClick();
  await h.settle();
  assert.equal(field(h.r, "Replace saved passphrase (optional)").props.value, "");
  assert.equal(button(h.r, "Back up now").props.disabled, false);
  button(h.r, "Back up now").props.onClick();
  await h.settle();
  assert.equal(h.backups, 1);
  assert.match(text(h.r.tree), /Last successful backup/);
});

test("scheduled backup settings can retry an initial status failure", async () => {
  const h = await scheduledRecoveryPanel(true);
  assert.match(text(h.r.tree), /Temporary backup status failure/);
  h.recover();
  button(h.r, "Refresh backup status").props.onClick();
  await h.settle();
  assert(!text(h.r.tree).includes("Temporary backup status failure"));
  assert.equal(
    field(h.r, "Backup directory on the Tillpool computer").props.value,
    "/backups/saved",
  );
  assert.equal(button(h.r, "Back up now").props.disabled, false);
  assert.equal(h.backups, 0);
});

function taskReport(id: string, change: Partial<SecretaryTaskReport> = {}): SecretaryTaskReport {
  return {
    id,
    request: {
      instructions: `Inspect synthetic records for ${id}.`,
      bookId: "household",
      matchText: "synthetic",
      allowTrash: false,
      allowVoid: false,
    },
    startedAt: at,
    outcome: "completed",
    summary: "Synthetic review.",
    coverage: { inbox: 1, transactions: 0 },
    actions: [],
    ...change,
  };
}
async function secretaryTasks(t: TestContext, reports: SecretaryTaskReport[] = []) {
  const globals = globalThis as unknown as Record<string, any>;
  const frame = globals.requestAnimationFrame;
  globals.requestAnimationFrame = (callback: () => void) => callback();
  const submissions: Props[] = [],
    views: string[] = [];
  const controller = {
    enabled: true,
    busy: false,
    clearFeedback: () => {},
    status: { instructionReports: reports, activeTaskId: undefined as string | undefined },
    action: async (path: string, request: Props) => {
      submissions.push({ path, request });
      return false;
    },
  };
  globals.__tillpoolSecretaryTestController = controller;
  t.after(() => {
    delete globals.__tillpoolSecretaryTestController;
    if (frame) globals.requestAnimationFrame = frame;
    else delete globals.requestAnimationFrame;
  });
  const { SecretaryTasks } = await import(await uiModule("secretary-tasks.tsx"));
  const r = new Render(SecretaryTasks, {
    state: fixture().state,
    view: "task",
    onView: (view: string) => views.push(view),
    onOpen: () => {
      throw Error("Unexpected item open");
    },
  });
  const chooseMode = (title: string) => {
    one(
      one(r.tree, (e) => e.type === "label" && text(e).startsWith(title)),
      (e) => e.type === "input",
    ).props.onChange();
    r.refresh();
  };
  return { r, controller, submissions, views, chooseMode };
}

test("deferred pages share successful loads and preserve current props across revisits", async () => {
  const { deferredPage } = await import(await uiModule("deferred-page.tsx"));
  const Page = (props: Props): Element => ({ type: "article", props });
  let calls = 0;
  let finish!: (page: typeof Page) => void;
  const Deferred = deferredPage(() => {
    calls++;
    return new Promise<typeof Page>((resolve) => {
      finish = resolve;
    });
  });
  const a = new Render(Deferred, { value: "first" });
  const b = new Render(Deferred, { value: "second" });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(calls, 1);
  assert.match(text(a.tree), /Opening page/);
  finish(Page);
  await new Promise<void>((resolve) => setImmediate(resolve));
  a.refresh({ value: "latest" });
  b.refresh();
  assert.equal(one(a.tree, (e) => e.type === Page).props.value, "latest");
  assert.equal(one(b.tree, (e) => e.type === Page).props.value, "second");
  const revisited = new Render(Deferred, { value: "revisited" });
  assert.equal(one(revisited.tree, (e) => e.type === Page).props.value, "revisited");
  assert.equal(calls, 1);
});

test("failed deferred pages show recovery and retry without reloading the workspace", async () => {
  const { deferredPage } = await import(await uiModule("deferred-page.tsx"));
  const Page = (props: Props): Element => ({ type: "article", props });
  let calls = 0;
  const Deferred = deferredPage(async () => {
    if (++calls === 1) throw Error("Synthetic unavailable chunk");
    return Page;
  });
  const r = new Render(Deferred, { value: "retained" });
  await new Promise<void>((resolve) => setImmediate(resolve));
  r.refresh();
  assert.match(text(r.tree), /Could not open this page/);
  assert(!text(r.tree).includes("Synthetic unavailable chunk"));
  button(r, "Try opening page again").props.onClick();
  r.refresh();
  await new Promise<void>((resolve) => setImmediate(resolve));
  r.refresh();
  assert.equal(one(r.tree, (e) => e.type === Page).props.value, "retained");
  assert.equal(calls, 2);
});

test("deferred sections stay quiet while loading and retry without submitting their form", async () => {
  const { deferredPage } = await import(await uiModule("deferred-page.tsx"));
  const Section = (props: Props): Element => ({ type: "article", props });
  let calls = 0;
  const Deferred = deferredPage(async () => {
    if (++calls === 1) throw Error("Synthetic unavailable chunk");
    return Section;
  }, "section");
  const r = new Render(Deferred, {});
  assert.equal(r.tree, null);
  await new Promise<void>((resolve) => setImmediate(resolve));
  r.refresh();
  assert.match(text(r.tree), /Could not open this section/);
  const retry = button(r, "Try opening section again");
  assert.equal(retry.props.type, "button");
  retry.props.onClick();
  r.refresh();
  await new Promise<void>((resolve) => setImmediate(resolve));
  r.refresh();
  one(r.tree, (e) => e.type === Section);
  assert.equal(calls, 2);
});

test("forecast controls reject unsupported horizons while retaining a usable preview", async () => {
  const { ForecastPage } = await import(await uiModule("portfolio.tsx"));
  const { PortfolioInput } = await import(await uiModule("portfolio-forms.tsx"));
  const r = new Render(ForecastPage, {
    state: fixture().state,
    busy: false,
    submit: async () => false,
  });
  const input = (label: string) =>
    one(r.tree, (e) => e.type === PortfolioInput && e.props.label === label);
  input("Horizon").props.change("30");
  r.refresh();
  input("As of").props.change("9999-12-25");
  r.refresh();
  assert.match(text(r.tree), /ending by December 31, 9999/);
  assert.equal(input("As of").props.value, "2026-10-19");
  input("As of").props.change("9999-12-01");
  r.refresh();
  assert.match(text(r.tree), /9999-12-31/);
  assert(!text(r.tree).includes("Choose a valid date"));
  input("Horizon").props.change("90");
  r.refresh();
  assert.equal(input("Horizon").props.value, "30");
  assert.match(text(r.tree), /ending by December 31, 9999/);
});

test("rapid Secretary submissions retain one request identity through an uncertain response", async (t) => {
  const h = await secretaryTasks(t);
  change(h.r, "Task instructions", "Review synthetic records once.");
  let finish!: (started: boolean) => void;
  h.controller.action = async (path, request) => {
    h.submissions.push({ path, request });
    return new Promise<boolean>((resolve) => {
      finish = resolve;
    });
  };
  h.r.refresh();
  const submit = one(h.r.tree, (e) => e.type === "form").props.onSubmit;
  const first = submit({ preventDefault() {} });
  const second = submit({ preventDefault() {} });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(h.submissions.length, 1);
  h.r.refresh();
  assert.equal(
    one(h.r.tree, (e) => e.props.className === "secretary-task-fields").props.disabled,
    true,
  );
  assert.equal(button(h.r, "Discard task draft").props.disabled, true);
  finish(false);
  await Promise.all([first, second]);
  h.r.refresh();
  assert.equal(
    one(h.r.tree, (e) => e.props.className === "secretary-task-fields").props.disabled,
    false,
  );
  h.controller.action = async (path, request) => {
    h.submissions.push({ path, request });
    return false;
  };
  h.r.refresh();
  await one(h.r.tree, (e) => e.type === "form").props.onSubmit({ preventDefault() {} });
  assert.equal(h.submissions.length, 2);
  assert.equal(h.submissions[0]!.request.requestId, h.submissions[1]!.request.requestId);
});

test("Secretary drafts retain scope and permissions across views, running work and rejected submission", async (t) => {
  const h = await secretaryTasks(t);
  change(h.r, "Task instructions", "Inspect synthetic notes and retain original evidence.");
  change(h.r, "Book scope", "household");
  change(h.r, "Only records matching text (optional)", "synthetic");
  h.chooseMode("Choose permissions");
  button(h.r, "Financial cleanup").props.onClick();
  h.r.refresh({ ...h.r.props, view: "reports" });
  assert.equal(one(h.r.tree, (e) => e.props.id === "secretary-view-task").props.hidden, true);
  h.r.refresh({ ...h.r.props, view: "task" });
  assert.equal(field(h.r, "Book scope").props.value, "household");
  assert.equal(field(h.r, "Only records matching text (optional)").props.value, "synthetic");
  assert.equal(
    elements(h.r.tree).filter((e) => e.props.type === "checkbox" && e.props.checked).length,
    2,
  );
  h.controller.status.activeTaskId = "existing-task";
  h.r.refresh();
  assert.equal(button(h.r, "Waiting for current work").props.disabled, true);
  assert.equal(
    one(
      h.r.tree,
      (e) => e.type === "button" && text(e).trim() === "Suggest permissions from instructions",
    ).props.disabled,
    true,
  );
  assert.equal(
    one(h.r.tree, (e) => e.props.className === "secretary-task-fields").props.disabled,
    false,
  );
  change(h.r, "Task instructions", "Prepare another synthetic review.");
  assert.equal(h.submissions.length, 0);
  h.controller.status.activeTaskId = undefined;
  h.r.refresh();
  await one(h.r.tree, (e) => e.type === "form").props.onSubmit({ preventDefault() {} });
  h.r.refresh();
  assert.equal(h.submissions[0]!.path, "instructions");
  assert(h.submissions[0]!.request.requestId);
  assert.deepEqual(
    { ...h.submissions[0]!.request, requestId: undefined },
    {
      requestId: undefined,
      instructions: "Prepare another synthetic review.",
      bookId: "household",
      matchText: "synthetic",
      allowTrash: true,
      allowVoid: true,
      allowMedia: false,
      allowMediaRetire: false,
      allowMediaDelete: false,
      permissionMode: "manual",
      followUpOf: undefined,
    },
  );
  assert.equal(field(h.r, "Task instructions").props.value, "Prepare another synthetic review.");
  const firstId = h.submissions[0]!.request.requestId;
  await one(h.r.tree, (e) => e.type === "form").props.onSubmit({ preventDefault() {} });
  h.r.refresh();
  assert.equal(
    h.submissions[1]!.request.requestId,
    firstId,
    "a rejected or lost submission retains the retry ID",
  );
  assert.deepEqual(h.views, []);
});

test("Secretary attention filter includes proposals, uncertain history, tax findings and permission requests", async (t) => {
  const action = {
    action: "trash" as const,
    targetId: "source",
    label: "Synthetic note",
    reason: "Synthetic",
  };
  const reports = [
    taskReport("finished"),
    taskReport("failed", { outcome: "failed" }),
    taskReport("interrupted", { outcome: "interrupted" }),
    taskReport("proposed", { actions: [{ ...action, result: "proposed" }] }),
    taskReport("blocked", { actions: [{ ...action, result: "blocked" }] }),
    taskReport("history", { previousActions: [{ ...action, result: "applying" }] }),
    taskReport("running", { outcome: "running", actions: [{ ...action, result: "applying" }] }),
    taskReport("tax", {
      findings: [
        {
          priority: "needs-information",
          title: "Missing records",
          detail: "Synthetic",
          nextStep: "Inspect",
          targetType: "general",
          targetId: "",
          referenceIds: [],
        },
      ],
    }),
    taskReport("permissions", {
      permissions: {
        grants: [],
        reviews: [],
        rounds: 1,
        followUp: { status: "requested", reason: "Synthetic", permissions: ["trash"] },
      },
    }),
  ];
  const h = await secretaryTasks(t, reports);
  const before = structuredClone(reports);
  change(h.r, "Show task reports", "attention");
  assert.deepEqual(
    elements(h.r.tree)
      .filter((e) => e.props["data-task-report"])
      .map((e) => e.props["data-task-report"]),
    ["failed", "interrupted", "proposed", "blocked", "history", "tax", "permissions"],
  );
  assert.match(text(h.r.tree), /Proposals to review/);
  assert.match(text(h.r.tree), /Needs review/);
  assert.deepEqual(reports, before);
  change(h.r, "Show task reports", "all");
  assert.equal(
    elements(h.r.tree).filter((e) => e.props["data-task-report"]).length,
    reports.length,
  );
});

test("Secretary attention follows actual saves of prepared forms without changing the retained report", async (t) => {
  const globals = globalThis as unknown as Record<string, any>;
  const original = globals.window;
  globals.window = { location: { href: "https://tillpool.example/" } };
  t.after(() => {
    if (original) globals.window = original;
    else delete globals.window;
  });
  const preparation = {
    kind: "transfer" as const,
    title: "Synthetic payment",
    payload: {
      bookId: "household",
      type: "card-payment" as const,
      date: "2026-10-19",
      amount: "1.01",
      memo: "Synthetic",
      fromAccountId: "household.bank",
      toAccountId: "household.card",
    },
  };
  const report = taskReport("prepared", {
    messageId: "prepared-message",
    message: {
      title: "Prepared payment",
      body: "Review this form.",
      needsReply: false,
      links: [],
      preparations: [preparation],
    },
  });
  const h = await secretaryTasks(t, [report]);
  let state = applyCommand(h.r.props.state, {
    id: "save-prepared-message",
    expectedRevision: h.r.props.state.revision,
    type: "workspace-change",
    payload: {
      kind: "secretary-message",
      value: {
        ...report.message!,
        id: report.messageId!,
        status: "unread",
        createdAt: at,
        origin: {
          kind: "task",
          id: report.id,
          bookId: "household",
          matchText: "",
          instructions: "Prepare a payment.",
        },
      },
    },
  });
  h.r.refresh({ ...h.r.props, state });
  change(h.r, "Show task reports", "attention");
  assert.match(text(h.r.tree), /Forms to review/);
  assert.equal(elements(h.r.tree).filter((e) => e.props["data-task-report"]).length, 1);
  const before = structuredClone(report);
  const retained = workspaceData(state).secretaryMessages[0]!;
  state = applyCommand(state, {
    id: "dismiss-prepared",
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: { kind: "secretary-message", value: { ...retained, status: "done" } },
  });
  h.r.refresh({ ...h.r.props, state });
  assert.equal(elements(h.r.tree).filter((e) => e.props["data-task-report"]).length, 0);
  state = applyCommand(state, {
    id: "reopen-prepared",
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: { kind: "secretary-message", value: { ...retained, status: "read" } },
  });
  h.r.refresh({ ...h.r.props, state });
  assert.equal(elements(h.r.tree).filter((e) => e.props["data-task-report"]).length, 1);
  state = applyCommand(state, {
    id: secretaryPreparationId(report.messageId!, 0),
    expectedRevision: state.revision,
    type: "transfer",
    payload: preparation.payload,
  });
  h.r.refresh({ ...h.r.props, state });
  assert.equal(elements(h.r.tree).filter((e) => e.props["data-task-report"]).length, 0);
  change(h.r, "Show task reports", "all");
  assert.match(text(h.r.tree), /Finished/);
  assert.deepEqual(report, before);
});

test("oversized conversations block follow-up submission and offer a fresh task retaining the user's text", async (t) => {
  const h = await secretaryTasks(t);
  let state = h.r.props.state as State;
  let previous: string | undefined;
  for (let index = 0; index < 21; index++) {
    const id = `conversation-${index}`;
    state = applyCommand(state, {
      id: `save-${id}`,
      expectedRevision: state.revision,
      type: "workspace-change",
      payload: {
        kind: "secretary-message",
        value: {
          id,
          createdAt: at,
          title: "Synthetic clarification",
          body: "Which details?",
          links: [],
          needsReply: true,
          status: "unread",
          origin: {
            kind: "task",
            id: `task-${index}`,
            instructions: `Clarification ${index}`,
            bookId: "household",
            matchText: "synthetic",
            ...(previous ? { replyTo: previous } : {}),
          },
        },
      },
    });
    previous = id;
  }
  h.r.refresh({
    ...h.r.props,
    state,
    followUp: {
      id: "too-long",
      message: workspaceData(state).secretaryMessages.at(-1)!,
      instructions: "Keep these details in a separate task.",
    },
  });
  await Promise.resolve();
  h.r.refresh();
  assert.match(text(h.r.tree), /20 messages maximum.*no history was omitted/);
  assert.equal(button(h.r, "Review without changes").props.disabled, true);
  await one(h.r.tree, (e) => e.type === "form").props.onSubmit({ preventDefault() {} });
  assert.equal(h.submissions.length, 0);
  h.chooseMode("Choose permissions");
  button(h.r, "Financial cleanup").props.onClick();
  h.r.refresh();
  button(h.r, "Start a separate task").props.onClick();
  h.r.refresh();
  assert.equal(
    field(h.r, "Task instructions").props.value,
    "Keep these details in a separate task.",
  );
  assert.equal(field(h.r, "Book scope").props.value, "household");
  assert.equal(field(h.r, "Only records matching text (optional)").props.value, "synthetic");
  assert.equal(button(h.r, "Review without changes").props.disabled, false);
  await one(h.r.tree, (e) => e.type === "form").props.onSubmit({ preventDefault() {} });
  assert.equal(h.submissions[0]!.request.replyTo, undefined);
  assert.equal(h.submissions[0]!.request.allowTrash, false);
  assert.equal(h.submissions[0]!.request.allowVoid, false);
});

test("a partial approval cannot preselect permanent deletion outside the original ceiling", async (t) => {
  const parent = taskReport("partial");
  parent.request = { ...parent.request, permissionMode: "auto", allowMediaDelete: false };
  parent.permissions = {
    grants: ["void"],
    reviews: [],
    rounds: 2,
    followUp: { status: "partial", reason: "Synthetic", permissions: ["void", "delete-media"] },
  };
  const h = await secretaryTasks(t, [parent]);
  button(h.r, "Review follow-up permissions").props.onClick();
  h.r.refresh();
  await one(h.r.tree, (e) => e.type === "form").props.onSubmit({ preventDefault() {} });
  assert.equal(h.submissions[0]!.request.allowVoid, true);
  assert.equal(h.submissions[0]!.request.allowMediaDelete, false);
});

test("Secretary follow-up keeps its grants and scope while independent reuse clears every permission", async (t) => {
  const parent = taskReport("parent");
  parent.request = {
    ...parent.request,
    allowTrash: true,
    allowMediaDelete: true,
    permissionMode: "auto",
    followUpOf: "older",
    requestId: "original-submission",
    previewRevision: 0,
    recordScope: { from: "2026-11-01", to: "2026-11-30" },
  };
  parent.permissions = {
    grants: ["trash"],
    reviews: [],
    rounds: 1,
    followUp: { status: "requested", reason: "Synthetic", permissions: ["void"] },
  };
  const h = await secretaryTasks(t, [parent]);
  button(h.r, "Review follow-up permissions").props.onClick();
  h.r.refresh();
  await one(h.r.tree, (e) => e.type === "form").props.onSubmit({ preventDefault() {} });
  assert.equal(h.views.at(-1), "task");
  assert.equal(h.submissions[0]!.request.followUpOf, "parent");
  assert.equal(h.submissions[0]!.request.allowTrash, true);
  assert.equal(h.submissions[0]!.request.allowVoid, true);
  assert.equal(h.submissions[0]!.request.permissionMode, "manual");
  assert.equal(h.submissions[0]!.request.previewRevision, undefined);
  assert.deepEqual(h.submissions[0]!.request.recordScope, parent.request.recordScope);
  button(h.r, "Use instructions again").props.onClick();
  h.r.refresh();
  await one(h.r.tree, (e) => e.type === "form").props.onSubmit({ preventDefault() {} });
  const reused = h.submissions[1]!.request;
  assert.equal(reused.instructions, parent.request.instructions);
  assert.equal(reused.bookId, parent.request.bookId);
  assert.equal(reused.matchText, parent.request.matchText);
  assert.equal(reused.followUpOf, undefined);
  assert.equal(reused.previewRevision, undefined);
  assert.deepEqual(reused.recordScope, parent.request.recordScope);
  assert.equal(reused.permissionMode, "manual");
  for (const permission of [
    "allowTrash",
    "allowVoid",
    "allowMedia",
    "allowMediaRetire",
    "allowMediaDelete",
  ])
    assert.equal(reused[permission], false, permission);
  one(
    h.r.tree,
    (e) => typeof e.type === "function" && e.type.name === "SecretaryDelivery",
  ).props.onChange({
    mode: "available",
    at: "",
    frequency: "daily",
    startDate: "2026-11-03",
    time: "09:00",
    timeZone: "UTC",
    day: "1",
  });
  h.r.refresh();
  await one(h.r.tree, (e) => e.type === "form").props.onSubmit({ preventDefault() {} });
  assert.equal(h.submissions[2]!.path, "queue");
  assert.equal(h.submissions[2]!.request.request.requestId, undefined);
});

test("manual payout review retains fee/deposit edits across save and prepare and rejects a mismatched deposit", async () => {
  const f = fixture(),
    bookId = f.state.books.find((b) => b.kind === "business")!.id;
  const item: IntakeItem = {
    ...f.item,
    kind: "income",
    bookId,
    text: "Payer: Platform Alpha\nDate: 2026-10-19\nGross receipts: $100.00\nProcessing fees: $3.00\nNet deposit: $97.00",
  };
  const proposal = { ...intakeDraft(item, f.state), draftId: "payout", category: "Services" };
  item.drafts = [{ id: "payout", transactionId: "", proposal }];
  const { r, saved, prepared } = await reviewPanel(put(f.state, item), item);
  assert.equal(field(r, "Gross receipts (USD)").props.value, "100.00");
  const evidence = text(one(r.tree, (e) => e.props.className === "document-review-findings"));
  assert.match(evidence, /Processing fees: \$3.00/);
  assert.match(evidence, /Net deposit: \$97.00/);
  assert.equal(field(r, "Processing fees (USD)").props.value, "3.00");
  assert.equal(field(r, "Net deposit (USD)").props.value, "97.00");
  change(r, "Processing fees (USD)", "4.00");
  button(r, "Save draft for later").props.onClick();
  assert.equal((saved[0] as Props).fees, "4.00");
  const ack = one(
    one(r.tree, (e) => e.props.className === "document-review-ack"),
    (e) => e.type === "input",
  );
  ack.props.onChange({ target: { checked: true } });
  r.refresh();
  submitForm(r);
  assert.equal(prepared.length, 0);
  assert.match(text(r.tree), /must equal the net deposit exactly/);
  change(r, "Net deposit (USD)", "96.00");
  ack.props.onChange({ target: { checked: true } });
  r.refresh();
  submitForm(r);
  assert.equal(prepared.length, 1);
  const p = prepared[0] as Props;
  assert.deepEqual([p.amount, p.fees, p.net], ["100.00", "4.00", "96.00"]);
  assert(!p.reviewedCandidates.some((c: Props) => ["fees", "net"].includes(c.field)));
  change(r, "Book", "household");
  assert.equal(field(r, "Positive amount (USD)").props.value, "100.00");
  button(r, "Save draft for later").props.onClick();
  assert.equal((saved[1] as Props).fees, undefined);
  assert.equal((saved[1] as Props).net, undefined);
});

test("transaction task scope changes and reuse clear financial filing grants", async (t) => {
  const report = taskReport("entry-task", {
    request: {
      instructions: "2026-11-01 | Synthetic supplies | 12.34",
      bookId: "household",
      matchText: "",
      allowTrash: false,
      allowVoid: false,
      entries: {
        personId: "person-1",
        expenseAccountId: "household.bank",
        incomeAccountId: "household.bank",
        incomeFeesAllowed: false,
      },
    },
  });
  const h = await secretaryTasks(t, [report]);
  button(h.r, "Use instructions again").props.onClick();
  h.r.refresh();
  let filing = one(
    h.r.tree,
    (e) => typeof e.type === "function" && e.type.name === "SecretaryFilingPermissions",
  );
  assert.equal(filing.props.value.expenseAccountId, undefined);
  assert.equal(filing.props.value.incomeAccountId, undefined);
  filing.props.onChange({
    ...filing.props.value,
    expenseAccountId: "household.bank",
    incomeAccountId: "household.bank",
  });
  h.r.refresh();
  change(h.r, "Book scope", "business-a");
  filing = one(
    h.r.tree,
    (e) => typeof e.type === "function" && e.type.name === "SecretaryFilingPermissions",
  );
  assert.equal(filing.props.value.expenseAccountId, undefined);
  assert.equal(filing.props.value.incomeAccountId, undefined);
  await one(h.r.tree, (e) => e.type === "form").props.onSubmit({ preventDefault() {} });
  h.r.refresh();
  assert.deepEqual(h.submissions[0]!.request.entries, { personId: "" });
  assert.equal(h.submissions[0]!.request.allowVoid, false);
});

test("preparing a message follow-up carries its source but resets all cleanup and filing permission", async (t) => {
  const h = await secretaryTasks(t);
  h.controller.action = async (path, request) => {
    h.submissions.push({ path, request });
    return true;
  };
  change(h.r, "Task instructions", "Old task draft");
  h.chooseMode("Choose permissions");
  button(h.r, "Financial cleanup").props.onClick();
  h.r.refresh();
  const globals = globalThis as unknown as Record<string, any>;
  const original = globals.window;
  let confirmations = 0;
  globals.window = {
    confirm: () => {
      confirmations++;
      return true;
    },
  };
  t.after(() => {
    if (original) globals.window = original;
    else delete globals.window;
  });
  const message = {
    id: "message-source",
    title: "Need details",
    body: "Which date?",
    status: "unread" as const,
    createdAt: at,
    needsReply: true,
    links: [],
    origin: {
      kind: "task" as const,
      id: "prior-task",
      bookId: "household",
      matchText: "synthetic",
      instructions: "Earlier instructions",
    },
  };
  h.r.refresh({
    ...h.r.props,
    state: applyCommand(h.r.props.state, {
      id: "saved-message-source",
      expectedRevision: h.r.props.state.revision,
      type: "workspace-change",
      payload: { kind: "secretary-message", value: message },
    }),
    followUp: { id: "new-followup", message, instructions: "Please help me enter this transfer." },
  });
  await Promise.resolve();
  h.r.refresh();
  assert.equal(field(h.r, "Task instructions").props.value, "Please help me enter this transfer.");
  assert.equal(field(h.r, "Task type").props.value, "review");
  assert.equal(
    elements(h.r.tree).filter((e) => e.props.type === "checkbox" && e.props.checked).length,
    0,
  );
  await one(h.r.tree, (e) => e.type === "form").props.onSubmit({ preventDefault() {} });
  h.r.refresh();
  assert.equal(h.submissions[0]!.request.replyTo, "message-source");
  assert.equal(h.submissions[0]!.request.allowVoid, false);
  assert.equal(h.submissions[0]!.request.allowTrash, false);
  assert.equal(h.submissions[0]!.request.entries, undefined);
  assert.equal(confirmations, 1, "An unfinished task is confirmed before replacement.");
  h.r.refresh({
    ...h.r.props,
    followUp: { id: "after-submission", message, instructions: "Which details are still missing?" },
  });
  await Promise.resolve();
  h.r.refresh();
  assert.equal(confirmations, 1, "A successfully submitted task is not an unfinished draft.");
  assert.equal(field(h.r, "Task instructions").props.value, "Which details are still missing?");
  change(h.r, "Task instructions", "An unsaved change");
  h.r.refresh({
    ...h.r.props,
    followUp: { id: "replace-unsaved", message, instructions: "Return to this message" },
  });
  await Promise.resolve();
  h.r.refresh();
  assert.equal(confirmations, 2, "New unsaved edits still require confirmation.");
});

test("Secretary references identify exact transactions and distinguish full amounts from scoped spending", async (t) => {
  const globals = globalThis as unknown as Record<string, any>;
  const original = globals.window;
  globals.window = { location: { href: "https://tillpool-synthetic.invalid/local/" } };
  t.after(() => {
    if (original) globals.window = original;
    else delete globals.window;
  });
  const { SecretaryReferences } = await import(await uiModule("secretary-references.tsx"));
  const { RouteLink } = await import(await uiModule("route-link.tsx"));
  const state = secretaryAdviceFixture(),
    before = structuredClone(state);
  const r = new Render(SecretaryReferences, {
    state,
    items: [],
    links: [
      { kind: "transaction", targetId: "purchase" },
      { kind: "transaction", targetId: "refund" },
      { kind: "tool", targetId: "accounts" },
    ],
    onOpen: () => {
      throw Error("Unexpected inbox navigation");
    },
  });
  const purchase = new Render(
    RouteLink,
    one(
      r.tree,
      (e) =>
        typeof e.type === "function" &&
        e.type.name === "RouteLink" &&
        text(e) === "View transaction: Synthetic hosting",
    ).props,
  ).tree;
  const route = new URL(purchase.props.href, "https://synthetic.example");
  assert.equal(route.searchParams.get("page"), "transactions");
  assert.equal(route.searchParams.get("record"), "purchase");
  assert.equal(route.searchParams.get("activity"), "all");
  const expense = one(r.tree, (e) => e.type === "li" && text(e).includes("Synthetic hosting"));
  assert.match(text(expense), /Full transaction amount: \$80\.01/);
  assert.match(text(expense), /2026-10-02/);
  assert.match(text(expense), /Synthetic advice household/);
  assert.match(text(expense), /Synthetic studio/);
  const refund = one(r.tree, (e) => e.type === "li" && text(e).includes("Expense refund"));
  assert.match(text(refund), /Full transaction amount: −\$10\.00/);
  assert.match(text(refund), /2026-10-06/);
  const accounts = new Render(
    RouteLink,
    one(
      r.tree,
      (e) => typeof e.type === "function" && e.type.name === "RouteLink" && text(e) === "Accounts",
    ).props,
  ).tree;
  assert.equal(
    new URL(accounts.props.href, "https://synthetic.example").searchParams.get("page"),
    "accounts",
  );
  assert.deepEqual(state, before);
});

test("Secretary references reflect voids and source disposition while preserving literal source titles", async (t) => {
  const globals = globalThis as unknown as Record<string, any>;
  const original = globals.window;
  globals.window = { location: { href: "https://tillpool-synthetic.invalid/" } };
  t.after(() => {
    if (original) globals.window = original;
    else delete globals.window;
  });
  const { SecretaryReferences } = await import(await uiModule("secretary-references.tsx"));
  let { state, item } = fixture();
  item = {
    ...item,
    title: '<img src=x onerror="alert(1)"> & Synthetic receipt',
    status: "archived",
  };
  state = put(state, item);
  state = applyCommand(state, {
    id: "reference-expense",
    expectedRevision: state.revision,
    type: "personal-expense",
    payload: {
      date: "2026-10-19",
      amount: "42.00",
      payee: "Synthetic corner shop",
      category: "Other personal expense",
      memo: "",
      fundingAccountId: "household.bank",
    },
  });
  const opened: string[] = [];
  const r = new Render(SecretaryReferences, {
    state,
    items: workspaceData(state).inbox,
    links: [
      { kind: "transaction", targetId: "reference-expense" },
      { kind: "inbox", targetId: "source" },
    ],
    onOpen: (id: string) => opened.push(id),
  });
  assert(!text(r.tree).includes("Voided"));
  assert.match(text(r.tree), /Archived · Review tests/);
  assert.match(text(r.tree), /Received 2026-10-19 UTC/);
  button(r, `Open inbox item: ${item.title}`).props.onClick();
  assert.deepEqual(opened, ["source"]);
  const html = renderToStaticMarkup(r.tree as any);
  assert(html.includes("&lt;img"));
  assert(!html.includes("<img"));
  state = applyCommand(state, {
    id: "void-reference-expense",
    expectedRevision: state.revision,
    type: "void",
    payload: {
      targetId: "reference-expense",
      reason: "Synthetic reference-status check",
      recordedAt: "2026-10-20T00:00:00.000Z",
    },
  });
  item = { ...item, status: "trashed" };
  state = put(state, item);
  const before = structuredClone(state);
  r.refresh({ ...r.props, state, items: workspaceData(state).inbox });
  assert.match(text(r.tree), /Voided · Personal expense/);
  assert.match(text(r.tree), /In Trash · Review tests/);
  assert.equal(
    elements(r.tree).filter((e) => typeof e.type === "function" && e.type.name === "RouteLink")
      .length,
    1,
  );
  assert.deepEqual(state, before);
});

test("unavailable Secretary references stay explicit without fallback navigation or arbitrary tool links", async () => {
  const { SecretaryReferences } = await import(await uiModule("secretary-references.tsx"));
  const state = fixture().state,
    before = structuredClone(state);
  const r = new Render(SecretaryReferences, {
    state,
    items: workspaceData(state).inbox,
    links: [
      { kind: "transaction", targetId: "missing-transaction" },
      { kind: "inbox", targetId: "missing-source" },
      { kind: "tool", targetId: "javascript:alert(1)" },
    ],
    onOpen: () => {
      throw Error("Missing sources cannot navigate");
    },
  });
  assert.match(text(r.tree), /Transaction unavailable/);
  assert.match(text(r.tree), /Inbox item unavailable/);
  assert.match(text(r.tree), /Tool unavailable/);
  assert.equal(elements(r.tree).filter((e) => e.type === "a" || e.type === "button").length, 0);
  r.refresh({ ...r.props, links: [{ kind: "tool", targetId: "settings" }] });
  assert.match(text(r.tree), /Tool unavailable/);
  assert.equal(elements(r.tree).filter((e) => e.type === "a").length, 0);
  r.refresh({ ...r.props, links: [] });
  assert.equal(r.tree, null);
  assert.deepEqual(state, before);
});

test("Secretary question answers stay attached to their labels and prepare a scoped follow-up", async () => {
  const { SecretaryMessages } = await import(await uiModule("secretary-messages.tsx"));
  const base = fixture().state;
  const message = {
    id: "question-fields",
    title: "Payment details",
    body: "Confirm the actual payment details.",
    status: "unread",
    createdAt: at,
    needsReply: true,
    links: [],
    questions: [
      { id: "date", label: "Payment date", type: "date", hint: "Actual date", options: [] },
      {
        id: "amount",
        label: "Payment amount",
        type: "amount",
        hint: "Exact USD amount",
        options: [],
      },
      {
        id: "account",
        label: "Payment account",
        type: "choice",
        hint: "Confirmed source",
        options: ["Household bank", "Household card"],
      },
    ],
    origin: {
      kind: "task",
      id: "question-task",
      instructions: "Help prepare a payment.",
      bookId: "household",
      matchText: "",
    },
  };
  const state = applyCommand(base, {
    id: "save-question-fields",
    expectedRevision: base.revision,
    type: "workspace-change",
    payload: { kind: "secretary-message", value: message },
  } as Command);
  const followUps: Props[] = [];
  const r = new Render(SecretaryMessages, {
    state,
    enabled: true,
    busy: false,
    submit: () => {
      throw Error("Unexpected save");
    },
    onOpen: () => {},
    onFollowUp: (value: Props) => followUps.push(value),
  });
  assert.equal(button(r, "Prepare follow-up task").props.disabled, true);
  change(r, "Payment date", "2026-11-03");
  change(r, "Payment amount", "25.01");
  change(r, "Payment account", "Household bank");
  change(r, "Follow-up instructions", "Keep the memo.");
  submitForm(r);
  assert.equal(followUps.length, 1);
  assert.equal(followUps[0]!.message.id, "question-fields");
  assert.equal(
    followUps[0]!.instructions,
    "My answers to your questions:\nPayment date: 2026-11-03\nPayment amount: 25.01\nPayment account: Household bank\n\nKeep the memo.",
  );
  assert.equal(state.revision, base.revision + 1, "Preparing answers causes no records or grants.");
  button(r, "Discard answer drafts").props.onClick();
  r.refresh();
  assert.equal(field(r, "Payment amount").props.value, "");
});

test("Secretary batch status review stops on failure and retries only remaining messages without financial changes", async () => {
  const { SecretaryMessages } = await import(await uiModule("secretary-messages.tsx"));
  let state = fixture().state;
  const financial = JSON.stringify([
    state.householdTransactions,
    state.transfers,
    state.financeEvents,
  ]);
  for (const [messageId, replyTo] of [
    ["batch-root", undefined],
    ["batch-reply", "batch-root"],
    ["batch-other", undefined],
  ]) {
    const value = {
      id: messageId,
      title: messageId,
      body: "Synthetic status review",
      needsReply: false,
      status: "unread",
      createdAt: at,
      links: [],
      origin: {
        kind: "task",
        id: `task-${messageId}`,
        instructions: "Review status only",
        bookId: "household",
        matchText: "",
        ...(replyTo ? { replyTo } : {}),
      },
    };
    state = applyCommand(state, {
      id: `save-${messageId}`,
      expectedRevision: state.revision,
      type: "workspace-change",
      payload: { kind: "secretary-message", value },
    } as Command);
  }
  const attempted: string[] = [];
  let fail = true;
  const r = new Render(SecretaryMessages, {
    state,
    enabled: false,
    busy: false,
    onOpen: () => {},
    onFollowUp: () => {},
    submit: async (command: Command) => {
      attempted.push((command.payload as any).value.id);
      if (fail && attempted.length === 2) return false;
      state = applyCommand(state, command);
      return true;
    },
  });
  assert.match(text(r.tree), /2 conversations/);
  button(r, "Select visible").props.onClick();
  r.refresh();
  button(r, "Mark selected read").props.onClick();
  await new Promise<void>((resolve) => setImmediate(resolve));
  r.refresh({ ...r.props, state });
  assert.match(text(r.tree), /1 message status saved before the batch stopped/);
  assert.match(text(r.tree), /2 selected/);
  assert.equal(workspaceData(state).secretaryMessages.filter((m) => m.status === "read").length, 1);
  fail = false;
  button(r, "Mark selected read").props.onClick();
  await new Promise<void>((resolve) => setImmediate(resolve));
  r.refresh({ ...r.props, state });
  assert.equal(workspaceData(state).secretaryMessages.filter((m) => m.status === "read").length, 3);
  assert.equal(
    attempted.filter((id) => id === "batch-other").length,
    1,
    "Already saved status is not submitted again.",
  );
  assert.match(text(r.tree), /2 message statuses saved/);
  button(r, "Select visible").props.onClick();
  r.refresh();
  button(r, "Mark selected done").props.onClick();
  await new Promise<void>((resolve) => setImmediate(resolve));
  r.refresh({ ...r.props, state });
  assert.match(text(r.tree), /No messages match this view/);
  assert.match(
    text(r.tree),
    /3 message statuses saved/,
    "Success remains visible after the last pending row leaves the view.",
  );
  assert.equal(
    JSON.stringify([state.householdTransactions, state.transfers, state.financeEvents]),
    financial,
  );
});

test("Secretary preview changes stop a new submission but preserve an unchanged submission retry identity", async (t) => {
  const h = await secretaryTasks(t);
  change(h.r, "Task instructions", "Review one selected payment.");
  function preview() {
    one(
      h.r.tree,
      (e) => typeof e.type === "function" && e.type.name === "SecretaryScope",
    ).props.onChange({ previewRevision: h.r.props.state.revision });
    h.r.refresh();
  }
  function changeRecords() {
    const state = h.r.props.state as State;
    const source = workspaceData(state).inbox[0]!;
    const changed = applyCommand(state, {
      id: crypto.randomUUID(),
      expectedRevision: state.revision,
      type: "workspace-change",
      payload: { kind: "intake", value: { ...source, text: source.text + " Updated source." } },
    });
    h.r.refresh({ ...h.r.props, state: changed });
  }
  preview();
  changeRecords();
  assert.equal(button(h.r, "Review without changes").props.disabled, true);
  await one(h.r.tree, (e) => e.type === "form").props.onSubmit({ preventDefault() {} });
  assert.equal(h.submissions.length, 0);
  preview();
  await one(h.r.tree, (e) => e.type === "form").props.onSubmit({ preventDefault() {} });
  h.r.refresh();
  assert.equal(h.submissions.length, 1);
  changeRecords();
  assert.equal(
    button(h.r, "Review without changes").props.disabled,
    false,
    "An unchanged attempted submission may retry its receipt even after the preview ages.",
  );
  await one(h.r.tree, (e) => e.type === "form").props.onSubmit({ preventDefault() {} });
  assert.equal(h.submissions.length, 2);
  assert.equal(h.submissions[0]!.request.requestId, h.submissions[1]!.request.requestId);
  assert.equal(
    h.submissions[0]!.request.previewRevision,
    h.submissions[1]!.request.previewRevision,
  );
});

test("Secretary queues reviews while busy, clears financial grants and retains retry identity until delivery changes", async (t) => {
  const h = await secretaryTasks(t);
  change(h.r, "Task instructions", "Review synthetic November expenses.");
  h.chooseMode("Choose permissions");
  button(h.r, "Financial cleanup").props.onClick();
  h.r.refresh();
  const delivery = {
    mode: "available",
    at: "",
    frequency: "daily",
    startDate: "2026-11-03",
    time: "09:00",
    timeZone: "UTC",
    day: "1",
  };
  function deliver(value: Props) {
    one(
      h.r.tree,
      (e) => typeof e.type === "function" && e.type.name === "SecretaryDelivery",
    ).props.onChange(value);
    h.r.refresh();
  }
  deliver(delivery);
  h.controller.status.activeTaskId = "working";
  h.r.refresh();
  assert.equal(button(h.r, "Queue review").props.disabled, false);
  await one(h.r.tree, (e) => e.type === "form").props.onSubmit({ preventDefault() {} });
  h.r.refresh();
  assert.equal(h.submissions[0]!.path, "queue");
  const first = h.submissions[0]!.request;
  assert.deepEqual(first.timing, {
    kind: "available",
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  assert.equal(first.request.allowVoid, false);
  assert.equal(first.request.allowTrash, false);
  assert.equal(first.request.permissionMode, "manual");
  await one(h.r.tree, (e) => e.type === "form").props.onSubmit({ preventDefault() {} });
  assert.equal(h.submissions[1]!.request.id, first.id);
  deliver({ ...delivery, mode: "repeat" });
  await one(h.r.tree, (e) => e.type === "form").props.onSubmit({ preventDefault() {} });
  h.r.refresh();
  assert.notEqual(h.submissions[2]!.request.id, first.id);
  deliver({ ...delivery, mode: "repeat", timeZone: "" });
  await one(h.r.tree, (e) => e.type === "form").props.onSubmit({ preventDefault() {} });
  h.r.refresh();
  assert.equal(h.submissions.length, 3);
  assert.match(text(h.r.tree), /Review time zone/);
  const previousZone = process.env.TZ;
  try {
    process.env.TZ = "UTC";
    deliver({ ...delivery, mode: "once", at: "2026-11-03T09:00" });
    await one(h.r.tree, (e) => e.type === "form").props.onSubmit({ preventDefault() {} });
    h.r.refresh();
    const once = h.submissions[3]!.request;
    assert.deepEqual(once.timing, {
      kind: "once",
      at: "2026-11-03T09:00:00.000Z",
      timeZone: "UTC",
    });
    process.env.TZ = "America/Los_Angeles";
    await one(h.r.tree, (e) => e.type === "form").props.onSubmit({ preventDefault() {} });
    assert.deepEqual(
      h.submissions[4]!.request,
      once,
      "An unchanged lost-response retry retains its exact absolute time across a time-zone change.",
    );
  } finally {
    if (previousZone === undefined) delete process.env.TZ;
    else process.env.TZ = previousZone;
  }
  h.controller.status.activeTaskId = undefined;
  change(h.r, "Task type", "entries");
  assert.equal(button(h.r, "Prepare transaction list").props.disabled, false);
});
