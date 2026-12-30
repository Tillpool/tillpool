import "./finance.css";
import { Navigation } from "./navigation.js";
import { PAGES, consumeAccessKey, type Page, type Route } from "./routes.js";
import { RouteNavigationProvider } from "./route-link.js";
import { useBrowserRoute } from "./routing.js";
import { SharePage } from "./share.js";
import { SecretaryProvider } from "./secretary-context.js";
import type { DocumentProposal } from "../shared/document-review.js";
import { DocumentStorage } from "./documents.js";
import type { EntryCommand } from "../shared/document-transactions.js";
import {
  workspaceData,
  intakeSource,
  type RecurringPayment,
  type IntakeItem,
} from "../shared/workspace.js";
import React, { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { type BookId, type Command, type Purchase, type Workspace } from "../shared/domain.js";
import { canonical } from "../shared/validation.js";
import { AuthenticationError, BrowserStorage, ServiceStorage } from "./storage.js";
import { today, Icon, type Submission } from "./ui.js";
import { EntryBookChooser, implicitEntryRoute } from "./entry-book.js";
import { entryDraftScope } from "./entry-draft-store.js";
import { entryTemplate } from "../shared/everyday-entry.js";
import { EntrySaveFeedback } from "./entry-save-feedback.js";
import { useWorkspaceDraft } from "./workspace-draft.js";
import { WorkspaceFormDrafts } from "./workspace-form-drafts.js";
import { Overview } from "./ledger.js";
import { useOfflineApp } from "./offline.js";
import {
  DEFAULT_PREFERENCES,
  loadPreferences,
  savePreferences,
  resetPreferences,
  preferenceKey,
  type Preferences,
} from "./preferences.js";
import "./styles.css";
import { Login, SetupForm, UnlockDialog } from "./workspace-access.js";

import { deferredPage } from "./deferred-page.js";

const VoidDialog = deferredPage(() =>
  import("./corrections.js").then((module) => module.VoidDialog),
);
const TransferForm = deferredPage(() =>
  import("./transfers.js").then((module) => module.TransferForm),
);
const RepaymentForm = deferredPage(() =>
  import("./repayment.js").then((module) => module.RepaymentForm),
);

const AttentionPage = deferredPage(() =>
  import("./attention.js").then((module) => module.AttentionPage),
);
const ExpenseForm = deferredPage(() => import("./expense.js").then((module) => module.ExpenseForm));
const IncomeForm = deferredPage(() => import("./income.js").then((module) => module.IncomeForm));
const TransactionsPage = deferredPage(() =>
  import("./transactions.js").then((module) => module.TransactionsPage),
);
const AccountsPage = deferredPage(() =>
  import("./accounts.js").then((module) => module.AccountsPage),
);
const ReconciliationPage = deferredPage(() =>
  import("./reconciliation.js").then((module) => module.ReconciliationPage),
);
const SecretaryPreparedForm = deferredPage(() =>
  import("./secretary-preparations.js").then((module) => module.SecretaryPreparedForm),
);
const BusinessReportsPage = deferredPage(() =>
  import("./business-finance.js").then((module) => module.BusinessReportsPage),
);
const YearEndPage = deferredPage(() =>
  import("./business-finance.js").then((module) => module.YearEndPage),
);
const SupportForecastPage = deferredPage(() =>
  import("./support-forecast.js").then((m) => m.SupportForecastPage),
);
const HouseholdPlanner = deferredPage(() =>
  import("./household-plan.js").then((m) => m.HouseholdPlanner),
);
const BudgetPage = deferredPage(() =>
  import("./planning-finance.js").then((module) => module.BudgetPage),
);
const RecurringTrackingPage = deferredPage(() =>
  import("./planning-finance.js").then((module) => module.RecurringTrackingPage),
);
const WealthPage = deferredPage(() =>
  import("./wealth-finance.js").then((module) => module.WealthPage),
);
const TaxPage = deferredPage(() => import("./tax.js").then((module) => module.TaxPage));
const MediaPage = deferredPage(() => import("./media.js").then((module) => module.MediaPage));
const RefundsPage = deferredPage(() => import("./refunds.js").then((module) => module.RefundsPage));
const MonthlyReviewPage = deferredPage(() =>
  import("./monthly-review.js").then((module) => module.MonthlyReviewPage),
);
const BackupPage = deferredPage(() => import("./backup.js").then((module) => module.BackupPage));
const OwnershipPage = deferredPage(() =>
  import("./ownership.js").then((module) => module.OwnershipPage),
);
const SharedExpensesPage = deferredPage(() =>
  import("./shared-expenses.js").then((module) => module.SharedExpensesPage),
);
const ReceivablesPage = deferredPage(() =>
  import("./receivables.js").then((module) => module.ReceivablesPage),
);
const ForecastPage = deferredPage(() =>
  import("./portfolio.js").then((module) => module.ForecastPage),
);
const DataPage = deferredPage(() => import("./data.js").then((module) => module.DataPage));
const DocumentStoragePanel = deferredPage(() =>
  import("./document-storage-panel.js").then((module) => module.DocumentStoragePanel),
);
const InboxPage = deferredPage(() =>
  import("./inbox-route.js").then((module) => module.InboxRoutePage),
);
const ConfigurationPage = deferredPage(() =>
  import("./configuration.js").then((module) => module.ConfigurationPage),
);
const EmploymentPage = deferredPage(() =>
  import("./employment.js").then((module) => module.EmploymentPage),
);
const RecurringPage = deferredPage(() =>
  import("./planning.js").then((module) => module.RecurringPage),
);
const SettingsPage = deferredPage(() =>
  import("./settings.js").then((module) => module.SettingsPage),
);

// Remove a shared key from this history entry before rendering or making API calls.
const incomingAccessKey = consumeAccessKey(new URL(window.location.href), window.history);
const desktop = import.meta.env.MODE === "desktop";
const local = !desktop && import.meta.env.MODE !== "service";
const edition = desktop ? "desktop" : local ? "browser" : "service";
const preferencesKey = preferenceKey(local);
const preferenceStore = () => window.localStorage;
/** Defer a section until it is opened, then keep its unsaved input while it is hidden. */
function VisitedSection({ active, children }: { active: boolean; children: ReactNode }) {
  const [visited, setVisited] = useState(active);
  if (active && !visited) setVisited(true);
  return visited ? <div hidden={!active}>{children}</div> : null;
}
function App({
  storage,
  documents,
  initialAccessKey,
}: {
  storage: BrowserStorage | ServiceStorage;
  documents: DocumentStorage;
  initialAccessKey: string | null;
}) {
  const [workspace, setWorkspace] = useState<Workspace | null>(null),
    [loading, setLoading] = useState(true),
    [locked, setLocked] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const running = useRef(false);
  const initialLoad = useRef<Promise<Workspace | null> | undefined>(undefined);
  const [preferenceState, setPreferenceState] = useState(() =>
    loadPreferences(preferenceStore, preferencesKey),
  );
  const preferences = preferenceState.preferences;
  const { offline, update, checkUpdates, activateUpdate } = useOfflineApp(local);
  function changePreferences(value: Preferences) {
    setPreferenceState({
      preferences: value,
      warning: savePreferences(preferenceStore, preferencesKey, value),
    });
  }
  function reset() {
    setPreferenceState({
      preferences: { ...DEFAULT_PREFERENCES },
      warning: resetPreferences(preferenceStore, preferencesKey),
    });
  }
  useEffect(() => {
    function changed(event: StorageEvent) {
      if (event.key !== preferencesKey && event.key !== null) return;
      try {
        if (event.storageArea !== window.localStorage) return;
      } catch {
        /* The next load will report unavailable preference storage. */
      }
      setPreferenceState(loadPreferences(preferenceStore, preferencesKey));
    }
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, []);
  const [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  const [savedEntry, setSavedEntry] = useWorkspaceDraft<string | null>(
    workspace?.slotId ?? null,
    () => null,
  );
  const inboxLinks = useRef(new Map<string, Command>());
  const [entryContext, setEntryContext] = useWorkspaceDraft<{
    recurring?: RecurringPayment;
    intake?: IntakeItem;
    review?: DocumentProposal;
    returnTo?: Route;
  }>(workspace?.slotId ?? null, () => ({}));
  const [repayment, setRepayment] = useWorkspaceDraft<Purchase | null>(
      workspace?.slotId ?? null,
      () => null,
    ),
    [correction, setCorrection] = useWorkspaceDraft<string | null>(
      workspace?.slotId ?? null,
      () => null,
    );
  useEffect(() => {
    inboxLinks.current.clear();
  }, [workspace?.slotId]);
  const {
    route,
    visit,
    change: changeRoute,
  } = useBrowserRoute(() => {
    setEntryContext({});
    setRepayment(null);
    setCorrection(null);
  }, !local);
  const page = route.page;
  const EntryForm = page === "income" ? IncomeForm : ExpenseForm;
  const entryBook = route.book ?? preferences.defaultBusiness;
  const activeEntryBook = workspace?.state.books.some((b) => b.id === entryBook)
    ? entryBook
    : (workspace?.state.books.find((b) => b.kind === "business")?.id ?? "household");
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [page]);
  async function run<T>(action: () => Promise<T>, success?: string): Promise<T | undefined> {
    if (running.current) return undefined;
    running.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await action();
      if (success) setNotice(success);
      return result;
    } catch (e) {
      if (e instanceof AuthenticationError) setLocked(true);
      setError(e instanceof Error ? e.message : "Unable to save. Your draft is still here.");
      return undefined;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  async function refresh(success?: string) {
    await run(async () => {
      const result = await storage.load();
      if (workspace && result && result.slotId !== workspace.slotId)
        setNotice(
          "The active workspace changed. Entry forms were reset to keep the workspaces separate.",
        );
      else if (success) setNotice(success);
      setWorkspace(result);
      setLocked(false);
      setLoadFailed(false);
    });
  }
  useEffect(() => {
    let cancelled = false;
    // Effect replays must wait for the same login before reading the workspace.
    const boot = (initialLoad.current ??= (async () => {
      if (!local && initialAccessKey !== null)
        await (storage as ServiceStorage).login(initialAccessKey);
      return storage.load();
    })());
    const ready = boot
      .then((result) => {
        if (cancelled) return;
        setWorkspace(result);
        setLocked(false);
      })
      .catch((e) => {
        if (cancelled) return;
        if (e instanceof AuthenticationError) setLocked(true);
        else setLoadFailed(true);
        if (initialAccessKey !== null && e instanceof AuthenticationError)
          setError(
            "The access link's key was not recognized. Enter a service access key to continue.",
          );
        else if (!(e instanceof AuthenticationError))
          setError(e instanceof Error ? e.message : "Unable to open storage.");
      })
      .finally(() => {
        if (!cancelled) {
          initialLoad.current = undefined;
          setLoading(false);
        }
      });
    function fragmentChanged() {
      const fragmentKey = consumeAccessKey(new URL(window.location.href), window.history);
      if (local || fragmentKey === null) return;
      void ready.then(() => {
        if (cancelled) return;
        return run(async () => {
          await (storage as ServiceStorage).login(fragmentKey);
          setWorkspace(await storage.load());
          setLocked(false);
          setLoadFailed(false);
        }, "Service unlocked.");
      });
    }
    window.addEventListener("hashchange", fragmentChanged);
    return () => {
      cancelled = true;
      window.removeEventListener("hashchange", fragmentChanged);
    };
  }, [storage, initialAccessKey]);
  useEffect(() => {
    const title =
      page === "budgets"
        ? `${route.budgetSection === "annual" ? "Annual bills" : route.budgetSection === "income" ? "Income target" : "Category budgets"} · Budgets`
        : page === "wealth"
          ? `${route.wealthSection === "debts" ? "Debts" : route.wealthSection === "assets" ? "Assets" : "Net worth"} · Debts & net worth`
          : page === "business-reports"
            ? `${route.businessSection === "owners" ? "Owners" : route.businessSection === "loans" ? "Loans" : "Performance"} · Business reports`
            : page === "employment"
              ? `${route.employmentSection === "benefits" ? "Benefits" : route.employmentSection === "jobs" ? "Jobs" : "Paychecks"} · Employment & benefits`
              : page === "settings" && route.settingsSection
                ? `${route.settingsSection === "storage" ? "Storage & backups" : "AI & Secretary"} · Settings`
                : page === "imports" && route.view
                  ? `${route.view === "bank" ? "Bank statement import" : route.view === "etsy" ? "Etsy deposits" : "Export CSV"} · Import & export`
                  : PAGES.find((item) => item.id === page)!.label;
    const book = workspace?.state.books.find((item) => item.id === route.book)?.name;
    const people = page === "employment" && workspace ? workspaceData(workspace.state).people : [];
    const person = route.person
      ? people.find((p) => p.id === route.person)
      : (people.find((p) => !p.archived) ?? people[0]);
    const employment =
      page === "employment"
        ? `${person ? ` · ${person.name}` : ""} · ${route.year ?? today().slice(0, 4)}`
        : "";
    document.title = `${title}${book ? ` · ${book}` : ""}${employment} · Tillpool`;
  }, [
    page,
    route.book,
    route.view,
    route.settingsSection,
    route.businessSection,
    route.wealthSection,
    route.budgetSection,
    route.employmentSection,
    route.person,
    route.year,
    workspace,
  ]);
  useEffect(() => {
    const next =
      workspace && implicitEntryRoute(workspace.state, route, preferences.defaultBusiness);
    if (next) changeRoute(next, { replace: true, update: true });
  }, [workspace, route, preferences.defaultBusiness, changeRoute]);
  function applyUpdate() {
    if (!running.current) activateUpdate(setError);
  }
  async function execute(command: Submission) {
    if (!workspace) return false;
    const result = await run(
      async () =>
        storage.execute(
          workspace.slotId,
          typeof command === "function" ? await command() : command,
        ),
      "Records saved.",
    );
    if (!result) return false;
    setWorkspace(result);
    return true;
  }
  async function executeEntry(command: Submission) {
    let entryId: string | undefined;
    const ok = await execute(async () => {
      const entry = typeof command === "function" ? await command() : command;
      entryId = entryContext.intake ? `${entry.id}.record` : entry.id;
      if (!entryContext.intake) return entry;
      let wrapped = inboxLinks.current.get(entry.id);
      if (!wrapped) {
        const source = entryContext.intake;
        let proposal = entryContext.review;
        if (!proposal) {
          const [{ documentDrafts }, { intakeDraft }] = await Promise.all([
            import("../shared/document-transactions.js"),
            import("../shared/secretary.js"),
          ]);
          proposal =
            documentDrafts(source).find((d) => !d.transactionId)?.proposal ??
            intakeDraft(source, workspace!.state);
        }
        const record = entry as EntryCommand;
        wrapped = {
          id: entry.id,
          expectedRevision: entry.expectedRevision,
          type: "document-entry",
          payload: {
            itemId: source.id,
            source: intakeSource(source),
            draftId: proposal?.draftId ?? crypto.randomUUID(),
            recordedAt: new Date().toISOString(),
            actor: "user",
            entry: { type: record.type, payload: record.payload },
            proposal,
          },
        };
        inboxLinks.current.set(entry.id, wrapped);
      }
      return { ...wrapped, expectedRevision: entry.expectedRevision };
    });
    if (ok && entryId) {
      setSavedEntry(entryId);
      setNotice("");
    }
    return ok;
  }
  function finishEntry() {
    const source = entryContext.intake;
    const destination = entryContext.returnTo;
    setEntryContext({});
    setRepayment(null);
    setCorrection(null);
    // Keep the save confirmation open through its automatic return; the next visit collapses it.
    changeRoute(
      destination ??
        (source ? { page: "inbox", item: source.id, status: "all" } : { page: "overview" }),
      { update: true },
    );
  }
  function openPage(next: Page, book?: BookId) {
    changeRoute({ page: next, ...(book ? { book } : {}) });
    setRepayment(null);
    setCorrection(null);
  }
  function navigate(next: Page) {
    setEntryContext({});
    openPage(
      next,
      next === "income" || next === "expense" ? preferences.defaultBusiness : undefined,
    );
  }
  const browseRoute = useCallback(
    (value: Route) => {
      setEntryContext({});
      setRepayment(null);
      setCorrection(null);
      changeRoute(value);
    },
    [changeRoute, setEntryContext, setRepayment, setCorrection],
  );
  const entrySourceTemplate = useMemo(
    () =>
      workspace && (page === "income" || page === "expense") && (route.replaceEntry || route.repeat)
        ? entryTemplate(workspace.state, route.replaceEntry ?? route.repeat!)
        : undefined,
    [workspace, page, route.replaceEntry, route.repeat],
  );
  const content = (
    <RouteNavigationProvider navigate={browseRoute}>
      <div className={`app-shell table-spacing-${preferences.tableSpacing}`}>
        <Navigation
          page={page}
          busy={busy}
          local={local}
          navigate={navigate}
          state={workspace?.state}
          browse={browseRoute}
        />
        <main id="main-content" tabIndex={-1}>
          <header className="topbar">
            <span title={workspace?.state.name}>
              {workspace?.state.name ?? "Household & small business"}
            </span>
            <div>
              {!desktop && <SharePage local={local} busy={busy} />}
              <button
                className="pill storage-mode"
                disabled={busy}
                onClick={() => {
                  openPage("settings");
                  setRepayment(null);
                  setCorrection(null);
                }}
                title="Open storage settings"
              >
                {desktop ? "Desktop" : local ? "Browser-only" : "Self-hosted"}
              </button>
              {workspace && (
                <button
                  className="icon-button"
                  title="Refresh records"
                  aria-label="Refresh records"
                  onClick={() => void refresh()}
                  disabled={busy}
                >
                  <Icon kind="refresh" />
                </button>
              )}
              {!local && !desktop && !locked && !loading && (
                <button
                  className="text-button lock-workspace"
                  aria-label="Lock"
                  title="Lock workspace"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await (storage as ServiceStorage).logout();
                      setLocked(true);
                      setWorkspace(null);
                      setRepayment(null);
                      setCorrection(null);
                    })
                  }
                >
                  <Icon kind="lock" /> <span>Lock</span>
                </button>
              )}
            </div>
          </header>
          <div className="content" key={workspace?.slotId ?? "no-workspace"}>
            {error && (
              <div className="alert error" role="alert">
                {error}
                <button onClick={() => setError("")} aria-label="Dismiss error">
                  ×
                </button>
              </div>
            )}
            {savedEntry && workspace && (
              <EntrySaveFeedback
                key={`saved:${savedEntry}`}
                visit={visit}
                state={workspace.state}
                id={savedEntry}
                busy={busy}
                navigate={(value) => {
                  setEntryContext({});
                  changeRoute(value);
                }}
                correct={setCorrection}
                dismiss={() => setSavedEntry(null)}
              />
            )}
            {notice && (
              <div className="alert success" role="status">
                <Icon kind="check" />
                {notice}
                <button onClick={() => setNotice("")} aria-label="Dismiss notice">
                  ×
                </button>
              </div>
            )}
            {update && page !== "settings" && (
              <div className="alert">
                A new app version is ready. Updating reloads the app.
                <button disabled={busy} onClick={applyUpdate}>
                  Update app
                </button>
              </div>
            )}
            {loading ? (
              <div className="empty">Opening your workspace…</div>
            ) : page === "settings" ? (
              <>
                <SettingsPage
                  desktop={desktop}
                  local={local}
                  section={route.settingsSection}
                  navigate={(value) => changeRoute(value, { update: true })}
                  serviceUnlocked={!locked}
                  state={workspace?.state ?? null}
                  preferences={preferences}
                  preferenceWarning={preferenceState.warning}
                  changePreferences={changePreferences}
                  reset={reset}
                  backup={() => openPage("backup")}
                  busy={busy}
                  run={run}
                  offline={offline}
                  update={!!update}
                  checkUpdates={checkUpdates}
                  activateUpdate={applyUpdate}
                />
                {workspace && !locked && (
                  <>
                    <section hidden={!!route.settingsSection} className="settings-workspace-link">
                      <p>Household members, businesses and categories are managed in Workspace.</p>
                      <button
                        className="secondary"
                        disabled={busy}
                        onClick={() => openPage("configuration")}
                      >
                        Open workspace settings
                      </button>
                    </section>
                    <VisitedSection active={route.settingsSection === "storage"}>
                      <section className="panel">
                        <h2>Storage & media</h2>
                        <p>
                          View document usage, optimize copies and review originals awaiting
                          deletion.
                        </p>
                        <button className="secondary" onClick={() => openPage("media")}>
                          Manage storage & media
                        </button>
                      </section>
                      <DocumentStoragePanel documents={documents} busy={busy} run={run} />
                    </VisitedSection>
                  </>
                )}
              </>
            ) : locked && !workspace ? (
              <Login
                busy={busy}
                submit={async (key) => {
                  const ok = await run(async () => {
                    await (storage as ServiceStorage).login(key);
                    return true;
                  });
                  if (ok) await refresh();
                }}
              />
            ) : loadFailed && !workspace ? (
              <section className="panel narrow" aria-labelledby="storage-failure-title">
                <h1 id="storage-failure-title">Unable to open records</h1>
                <p>
                  Storage could not be read. Retry opening your workspace. Your existing records
                  have not been replaced.
                </p>
                <button
                  className="primary"
                  onClick={() => {
                    if (local) location.reload();
                    else void refresh();
                  }}
                  disabled={busy}
                >
                  Retry opening records
                </button>
              </section>
            ) : !workspace ? (
              page === "backup" ? (
                <BackupPage
                  edition={edition}
                  workspace={null}
                  busy={busy}
                  run={run}
                  restored={setWorkspace}
                  storage={storage}
                  documents={documents}
                />
              ) : (
                <SetupForm
                  busy={busy}
                  submit={async (setup) => {
                    const result = await run(() => storage.create(setup), "Workspace created.");
                    if (result) {
                      setWorkspace(result);
                      window.scrollTo(0, 0);
                    }
                  }}
                />
              )
            ) : [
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
              ].includes(page) && route.secretaryMessage ? (
              <SecretaryPreparedForm
                key={`${workspace.slotId}:${route.secretaryMessage}:${route.secretaryDraft ?? "missing"}`}
                state={workspace.state}
                busy={busy}
                submit={execute}
                route={route}
                defaultBusiness={preferences.defaultBusiness}
                navigate={(value) => changeRoute(value)}
              />
            ) : page === "overview" ? (
              <Overview
                key={workspace.slotId}
                preferences={preferences}
                route={route}
                changeRoute={(value, replace) => changeRoute(value, { replace, update: true })}
                state={workspace.state}
                busy={busy}
                submit={execute}
                documents={documents}
                record={(book) => {
                  setEntryContext({});
                  openPage("expense", book);
                }}
                recordIncome={(book) => {
                  setEntryContext({});
                  openPage("income", book);
                }}
                browse={(value) => changeRoute(value)}
              />
            ) : page === "attention" ? (
              <AttentionPage
                key={`${workspace.slotId}:${visit}`}
                state={workspace.state}
                route={route}
                navigate={(value) => changeRoute(value, { update: value.page === page })}
              />
            ) : page === "media" ? (
              <MediaPage
                key={workspace.slotId}
                workspace={workspace}
                documents={documents}
                submit={execute}
                refresh={refresh}
              />
            ) : page === "transactions" ? (
              <TransactionsPage
                key={`${workspace.slotId}:${visit}`}
                state={workspace.state}
                route={route}
                navigate={(value) => {
                  if (value.page === "income" || value.page === "expense") setEntryContext({});
                  changeRoute(value, { update: value.page === page });
                }}
                correct={setCorrection}
                repay={setRepayment}
              />
            ) : page === "refunds" ? (
              <RefundsPage
                key={`${workspace.slotId}:${visit}`}
                state={workspace.state}
                busy={busy}
                submit={execute}
                navigate={(value) => changeRoute(value, { update: value.page === page })}
                route={route}
              />
            ) : page === "monthly-review" ? (
              <MonthlyReviewPage
                key={`${workspace.slotId}:${visit}`}
                route={route}
                state={workspace.state}
                busy={busy}
                submit={execute}
                navigate={(value) => changeRoute(value, { update: value.page === page })}
              />
            ) : page === "business-reports" ? (
              <BusinessReportsPage
                key={workspace.slotId}
                route={route}
                state={workspace.state}
                busy={busy}
                submit={execute}
                navigate={(value) => changeRoute(value, { update: value.page === page })}
              />
            ) : page === "year-end" ? (
              <YearEndPage
                key={`${workspace.slotId}:${visit}`}
                route={route}
                state={workspace.state}
                busy={busy}
                submit={execute}
                navigate={(value) => changeRoute(value, { update: value.page === page })}
              />
            ) : page === "budgets" ? (
              <BudgetPage
                key={workspace.slotId}
                route={route}
                state={workspace.state}
                busy={busy}
                submit={execute}
                navigate={(value) => changeRoute(value, { update: value.page === page })}
              />
            ) : page === "recurring-tracking" ? (
              <RecurringTrackingPage
                key={workspace.slotId}
                route={route}
                state={workspace.state}
                busy={busy}
                submit={execute}
                navigate={(value) => changeRoute(value, { update: value.page === page })}
              />
            ) : page === "wealth" ? (
              <WealthPage
                key={workspace.slotId}
                route={route}
                state={workspace.state}
                busy={busy}
                submit={execute}
                navigate={(value) => changeRoute(value, { update: value.page === page })}
              />
            ) : page === "household-plan" ? (
              <HouseholdPlanner
                key={workspace.slotId}
                route={route}
                state={workspace.state}
                busy={busy}
                submit={execute}
                navigate={(value) => changeRoute(value, { update: value.page === page })}
              />
            ) : page === "support-forecast" ? (
              <SupportForecastPage
                key={workspace.slotId}
                route={route}
                state={workspace.state}
                busy={busy}
                submit={execute}
                navigate={(value) => changeRoute(value, { update: value.page === page })}
              />
            ) : page === "taxes" ? (
              <TaxPage
                key={`${workspace.slotId}:${visit}`}
                route={route}
                state={workspace.state}
                busy={busy}
                submit={execute}
                navigate={(value) => changeRoute(value, { update: value.page === page })}
              />
            ) : page === "forecast" ? (
              <ForecastPage state={workspace.state} busy={busy} submit={execute} />
            ) : page === "shared" ? (
              <SharedExpensesPage
                state={workspace.state}
                busy={busy}
                submit={execute}
                correct={setCorrection}
              />
            ) : page === "ownership" ? (
              <OwnershipPage
                state={workspace.state}
                busy={busy}
                submit={execute}
                correct={setCorrection}
              />
            ) : page === "receivables" ? (
              <ReceivablesPage
                route={route}
                navigate={(value) => changeRoute(value, { update: value.page === page })}
                state={workspace.state}
                busy={busy}
                submit={execute}
                correct={setCorrection}
              />
            ) : (page === "income" || page === "expense") &&
              route.book &&
              !workspace.state.books.some((b) => b.id === route.book) ? (
              <EntryBookChooser
                state={workspace.state}
                route={route}
                navigate={(value) => changeRoute(value)}
                cancel={() => openPage("overview")}
              />
            ) : (page === "income" || page === "expense") &&
              (route.repeat || route.replaceEntry) &&
              (!entrySourceTemplate ||
                entrySourceTemplate.kind !== page ||
                (route.replaceEntry && !entrySourceTemplate.voided) ||
                (!!route.book && route.book !== entrySourceTemplate.bookId)) ? (
              <section className="panel">
                <h2>Entry source unavailable</h2>
                <p role="alert">
                  Choose an ordinary income or expense in Transactions. A corrected replacement
                  requires the original to be voided first.
                </p>
                <button
                  className="secondary"
                  onClick={() => changeRoute({ page: "transactions", activity: "all" })}
                >
                  View transactions
                </button>
              </section>
            ) : page === "income" || page === "expense" ? (
              <EntryForm
                draftScope={
                  !entryContext.recurring && !entryContext.intake && !entryContext.review
                    ? entryDraftScope(edition, workspace.slotId)
                    : undefined
                }
                repeat={entrySourceTemplate}
                correction={!!route.replaceEntry}
                browse={(value) => changeRoute(value)}
                key={`${visit}-${entryContext.recurring?.id ?? entryContext.intake?.id ?? "new"}`}
                initialBook={activeEntryBook}
                onBookChange={(book) =>
                  changeRoute({ ...route, book }, { replace: true, update: true })
                }
                reviewed={entryContext.review}
                preset={entryContext.recurring}
                source={entryContext.intake}
                state={workspace.state}
                busy={busy}
                submit={executeEntry}
                done={finishEntry}
              />
            ) : page === "transfer" ? (
              <TransferForm
                key={`${workspace.slotId}:${visit}`}
                defaultBusiness={preferences.defaultBusiness}
                route={route}
                navigate={(value, replace) => changeRoute(value, { replace, update: replace })}
                state={workspace.state}
                busy={busy}
                submit={execute}
                done={() => openPage("overview")}
              />
            ) : page === "accounts" ? (
              <AccountsPage
                state={workspace.state}
                busy={busy}
                submit={execute}
                browse={(value) => changeRoute(value)}
              />
            ) : page === "imports" ? (
              <DataPage
                workspaceKey={entryDraftScope(edition, workspace.slotId)}
                key={workspace.slotId}
                state={workspace.state}
                busy={busy}
                submit={execute}
                run={run}
                inbox={() => openPage("inbox")}
                view={route.view ?? "start"}
                accountId={route.account}
                batchId={route.record}
                importScope={{ book: route.book, from: route.from, through: route.through }}
                onAccountChange={(account) =>
                  changeRoute(
                    { ...route, account: account || undefined, record: undefined },
                    { update: true },
                  )
                }
                browse={(value) => changeRoute(value)}
                onView={(view) =>
                  changeRoute(
                    { page: "imports", ...(view === "start" ? {} : { view }) },
                    { update: true },
                  )
                }
              />
            ) : page === "inbox" ? (
              <InboxPage
                navigate={(value) => changeRoute(value)}
                workspaceKey={entryDraftScope(edition, workspace.slotId)}
                key={workspace.slotId}
                reviewId={route.item ?? ""}
                messageId={route.secretaryMessage}
                onMessageChange={(secretaryMessage) =>
                  changeRoute(
                    { ...route, secretaryMessage, inboxTab: "messages" },
                    { update: true },
                  )
                }
                section={route.inboxTab}
                detail={route.inboxDetail}
                onDetailChange={(inboxDetail) =>
                  changeRoute({ ...route, inboxDetail }, { update: true })
                }
                onSectionChange={(inboxTab) =>
                  changeRoute({ ...route, inboxTab, secretaryMessage: undefined }, { update: true })
                }
                view={route.status ?? "new"}
                bookFilter={route.book ?? ""}
                onViewChange={(status, book) =>
                  changeRoute(
                    {
                      page: "inbox",
                      ...(route.item ? { item: route.item } : {}),
                      ...(status === "new" ? {} : { status }),
                      ...(book ? { book } : {}),
                    },
                    { update: true },
                  )
                }
                onReview={(item) =>
                  changeRoute(
                    {
                      ...route,
                      page: "inbox",
                      inboxTab: undefined,
                      secretaryMessage: undefined,
                      inboxDetail: undefined,
                      ...(item ? { item } : { item: undefined }),
                    },
                    { update: true },
                  )
                }
                state={workspace.state}
                busy={busy}
                submit={execute}
                documents={documents}
                run={run}
                onReviewed={(item, proposal) => {
                  if (proposal.revision) {
                    // Only an identical retry may reuse a request. Corrected fields need a new one.
                    const source = intakeSource(item);
                    const key = `revision:${canonical([source, proposal])}`;
                    let wrapped = inboxLinks.current.get(key);
                    if (!wrapped) {
                      wrapped = {
                        id: crypto.randomUUID(),
                        expectedRevision: workspace.state.revision,
                        type: "document-entry",
                        payload: {
                          itemId: item.id,
                          source,
                          draftId: proposal.draftId ?? crypto.randomUUID(),
                          recordedAt: new Date().toISOString(),
                          actor: "user",
                          proposal,
                        },
                      };
                      inboxLinks.current.set(key, wrapped);
                    }
                    void execute({ ...wrapped, expectedRevision: workspace.state.revision }).then(
                      (ok) => {
                        if (ok) inboxLinks.current.delete(key);
                      },
                    );
                    return;
                  }
                  setEntryContext({
                    intake: item,
                    review: proposal,
                    returnTo: { ...route, inboxDetail: undefined },
                  });
                  openPage(proposal.kind === "income" ? "income" : "expense", proposal.bookId);
                }}
                onRecord={(item) => {
                  void import("../shared/secretary.js").then(({ intakeDraft }) => {
                    const draft = intakeDraft(item, workspace.state);
                    setEntryContext({ intake: item, returnTo: route });
                    openPage(
                      draft.kind === "income" ? "income" : "expense",
                      draft.bookId || "household",
                    );
                  });
                }}
              />
            ) : page === "configuration" ? (
              <ConfigurationPage state={workspace.state} busy={busy} submit={execute} />
            ) : page === "employment" ? (
              <EmploymentPage
                key={workspace.slotId}
                state={workspace.state}
                busy={busy}
                submit={execute}
                route={route}
                navigate={(value) => changeRoute(value, { update: value.page === page })}
              />
            ) : page === "recurring" ? (
              <RecurringPage
                route={route}
                navigate={(value) => changeRoute(value, { update: value.page === page })}
                state={workspace.state}
                busy={busy}
                submit={execute}
                onRecord={(r) => {
                  setEntryContext({ recurring: r });
                  openPage(r.kind === "income" ? "income" : "expense", r.bookId);
                }}
              />
            ) : page === "reconcile" ? (
              <ReconciliationPage
                key={`${workspace.slotId}:${visit}:${route.account ?? "household.bank"}`}
                route={route}
                navigate={(value) => changeRoute(value, { update: value.page === page })}
                state={workspace.state}
                busy={busy}
                submit={execute}
              />
            ) : (
              <BackupPage
                edition={edition}
                workspace={workspace}
                busy={busy}
                run={run}
                restored={setWorkspace}
                storage={storage}
                documents={documents}
              />
            )}
            {locked && workspace && (
              <UnlockDialog
                busy={busy}
                error={error}
                cancel={() => setLocked(false)}
                submit={async (key) => {
                  const ok = await run(async () => {
                    await (storage as ServiceStorage).login(key);
                    return true;
                  });
                  if (ok) {
                    await refresh("Service unlocked. Review your draft before saving.");
                  }
                }}
              />
            )}
            {correction && workspace && (
              <VoidDialog
                key={correction}
                state={workspace.state}
                targetId={correction}
                busy={busy}
                error={error}
                refresh={refresh}
                navigate={(route) => {
                  setCorrection(null);
                  setEntryContext({});
                  changeRoute(route);
                }}
                cancel={() => setCorrection(null)}
                submit={async (cmd) => {
                  const ok = await execute(cmd);
                  if (ok) setCorrection(null);
                  return ok;
                }}
              />
            )}
            {repayment && workspace && (
              <RepaymentForm
                key={repayment.id}
                purchase={workspace.state.purchases.find((p) => p.id === repayment.id) ?? repayment}
                state={workspace.state}
                busy={busy}
                error={error}
                refresh={refresh}
                cancel={() => setRepayment(null)}
                submit={async (cmd) => {
                  const ok = await execute(cmd);
                  if (ok) setRepayment(null);
                  return ok;
                }}
              />
            )}
            <footer>
              <span>{workspace ? `Revision ${workspace.state.revision}` : "USD"}</span>
              <span>Household & business records</span>
            </footer>
          </div>
        </main>
      </div>
    </RouteNavigationProvider>
  );
  return (
    <SecretaryProvider
      local={local}
      workspace={workspace}
      unlocked={!locked && !loading}
      onRefresh={() => void refresh()}
    >
      <WorkspaceFormDrafts workspaceId={workspace?.slotId ?? null}>{content}</WorkspaceFormDrafts>
    </SecretaryProvider>
  );
}

const root = createRoot(document.getElementById("root")!);
if (window.top !== window.self) {
  root.render(<p>Open Tillpool in its own tab to access your workspace.</p>);
} else {
  const storage = local ? new BrowserStorage() : new ServiceStorage();
  root.render(
    <React.StrictMode>
      <App
        storage={storage}
        documents={new DocumentStorage(local)}
        initialAccessKey={incomingAccessKey}
      />
    </React.StrictMode>,
  );
}
