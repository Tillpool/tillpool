import { useEffect, useMemo, useRef, useState } from "react";
import { Icon, PageLandmark } from "./ui.js";
import { PAGES, routeHref, type Page, type Route } from "./routes.js";
import type { State } from "../shared/domain.js";
import { createRecordSearch, RECORD_SEARCH_LIMIT } from "../shared/record-search.js";
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent } from "react";
import finMark from "../../assets/icon.svg";
export type { Page } from "./routes.js";
import "./navigation.css";

const GROUPS = ["Money", "Planning", "Businesses", "Workspace"] as const;
const EVERYDAY: Page[] = ["overview", "inbox", "transactions", "accounts"];
const GROUP_LABELS = {
  Money: "Money tools",
  Planning: "Planning",
  Businesses: "Business tools",
  Workspace: "Workspace",
};
const GROUP_ICONS = {
  Money: "accounts",
  Planning: "leaf",
  Businesses: "briefcase",
  Workspace: "folder",
} as const;

export function Navigation({
  page,
  busy,
  navigate,
  state,
  browse,
  local,
}: {
  page: Page;
  busy: boolean;
  navigate: (page: Page) => void;
  state?: State;
  browse?: (route: Route) => void;
  local: boolean;
}) {
  const [finding, setFinding] = useState(false),
    [query, setQuery] = useState(""),
    [group, setGroup] = useState(""),
    [recordPage, setRecordPage] = useState(0);
  const resultList = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const currentGroup =
    EVERYDAY.includes(page) || page === "settings"
      ? null
      : (PAGES.find((p) => p.id === page)?.group ?? null);
  const [expansion, setExpansion] = useState<{ page: Page; group: string | null }>({
    page,
    group: currentGroup,
  });
  if (expansion.page !== page) setExpansion({ page, group: currentGroup });
  const expandedGroup = expansion.page === page ? expansion.group : currentGroup;
  const results = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    return PAGES.map((p) =>
      p.id === "settings" && !local
        ? { ...p, description: "Preferences, storage, app updates, OCR and AI Secretary models" }
        : p,
    ).filter(
      (p) =>
        (!group || p.group === group) &&
        `${p.label} ${p.description} ${p.group}`.toLocaleLowerCase().includes(q),
    );
  }, [local, group, query]);
  const recordsEnabled = !!state && !!browse;
  const searching = finding && recordsEnabled && !!query.trim();
  const search = useMemo(
    () => (searching && state ? createRecordSearch(state) : null),
    [searching, state],
  );
  const records = useMemo(
    () => search?.(query, recordPage) ?? { total: 0, page: 0, results: [] },
    [search, query, recordPage],
  );
  const start = records.page * RECORD_SEARCH_LIMIT;

  function changeQuery(value: string) {
    setQuery(value);
    setRecordPage(0);
  }
  function openFinder() {
    changeQuery("");
    setGroup("");
    setFinding(true);
    if (dialog.current?.open) searchInput.current?.focus();
  }
  function moveFocus(event: ReactKeyboardEvent) {
    if (
      busy ||
      event.nativeEvent.isComposing ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      event.shiftKey ||
      (event.key !== "ArrowDown" && event.key !== "ArrowUp")
    )
      return;
    const items = Array.from(
      resultList.current?.querySelectorAll<HTMLElement>("[data-finder-result]") ?? [],
    );
    const index = items.indexOf(event.target as HTMLElement);
    if (!items.length || (index < 0 && event.target !== searchInput.current)) return;
    event.preventDefault();
    const next = event.key === "ArrowDown" ? index + 1 : index < 0 ? items.length - 1 : index - 1;
    (items[next] ?? searchInput.current)?.focus();
  }
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k" && !busy) {
        const activeDialog =
          typeof document !== "undefined" ? document.querySelector?.("dialog[open]") : null;
        if (activeDialog && activeDialog !== dialog.current) return;
        event.preventDefault();
        openFinder();
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [busy]);
  useEffect(() => {
    const element = dialog.current;
    if (finding && element && !element.open) {
      element.showModal();
      searchInput.current?.focus();
    } else if (!finding && element?.open) element.close();
  }, [finding]);
  useEffect(() => {
    if (resultList.current) resultList.current.scrollTop = 0;
  }, [finding, query, group, records.page]);
  function follow(event: MouseEvent<HTMLAnchorElement>, next: Page) {
    if (busy) {
      event.preventDefault();
      return;
    }
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    navigate(next);
  }
  function followRecord(event: MouseEvent<HTMLAnchorElement>, next: Route) {
    if (busy) {
      event.preventDefault();
      return;
    }
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    browse?.(next);
    setFinding(false);
  }
  function choose(next: Page) {
    navigate(next);
    setFinding(false);
  }
  function renderPageLink(p: (typeof PAGES)[number], mobile = false) {
    return (
      <a
        key={p.id}
        href={routeHref({ page: p.id })}
        data-page={p.id}
        className={`nav-item ${mobile ? "mobile-tab " : ""}${page === p.id ? "active" : ""}`}
        aria-current={page === p.id ? "page" : undefined}
        aria-disabled={busy || undefined}
        onClick={(event) => follow(event, p.id)}
      >
        <Icon kind={p.icon} size={18} />
        <span>{p.id === "inbox" ? "Inbox" : p.label}</span>
      </a>
    );
  }
  return (
    <>
      <a
        className="skip-link"
        href="#main-content"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById("main-content")?.focus();
        }}
      >
        Skip to content
      </a>
      <aside className="sidebar">
        <a
          className="brand"
          href={routeHref({ page: "overview" })}
          aria-disabled={busy || undefined}
          onClick={(event) => follow(event, "overview")}
        >
          <img className="brand-mark" src={finMark} width="42" height="42" alt="" />
          <span>
            Tillpool
            <span className="brand-caption">Household & business</span>
          </span>
        </a>
        <button
          className="page-search-trigger"
          disabled={busy}
          onClick={openFinder}
          aria-haspopup="dialog"
          aria-keyshortcuts="Control+k Meta+k"
        >
          <Icon kind="search" size={18} />
          <span>All tools</span>
          <kbd>Ctrl / ⌘ K</kbd>
        </button>
        <nav aria-label="Main navigation">
          <div className="nav-primary-links">
            {EVERYDAY.map((id) => renderPageLink(PAGES.find((p) => p.id === id)!))}
          </div>
          <p className="nav-section-caption">More tools</p>
          {GROUPS.map((group) => (
            <div className="nav-group" key={group} role="group" aria-label={group}>
              <button
                className="nav-group-toggle"
                type="button"
                aria-expanded={expandedGroup === group}
                aria-controls={`nav-${group.toLowerCase()}`}
                disabled={busy}
                onClick={() =>
                  setExpansion({ page, group: expandedGroup === group ? null : group })
                }
              >
                <span>
                  <Icon kind={GROUP_ICONS[group]} size={17} />
                  {GROUP_LABELS[group]}
                </span>
                <Icon kind="chevron" size={14} />
              </button>
              <div id={`nav-${group.toLowerCase()}`} hidden={expandedGroup !== group}>
                {PAGES.filter(
                  (p) => p.group === group && !EVERYDAY.includes(p.id) && p.id !== "settings",
                ).map((p) => renderPageLink(p))}
              </div>
            </div>
          ))}
        </nav>
        <div className="nav-footer">{renderPageLink(PAGES.find((p) => p.id === "settings")!)}</div>
        <nav className="mobile-tabs" aria-label="Everyday navigation">
          {EVERYDAY.map((id) =>
            renderPageLink(
              PAGES.find((p) => p.id === id)!,
              true,
            ),
          )}
        </nav>
      </aside>
      <dialog
        ref={dialog}
        className="page-finder"
        aria-labelledby="page-finder-title"
        onKeyDown={moveFocus}
        onCancel={(event) => {
          event.preventDefault();
          setFinding(false);
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) setFinding(false);
        }}
      >
        <div className="page-finder-heading">
          <div>
            <h2 id="page-finder-title">All tools</h2>
          </div>
          <button
            className="icon-button"
            aria-label="Close page finder"
            onClick={() => setFinding(false)}
          >
            <Icon kind="close" />
          </button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (busy) return;
            if (records.results[0] && browse) {
              browse(records.results[0].target);
              setFinding(false);
            } else if (results[0]) choose(results[0].id);
          }}
        >
          <div className="page-finder-input">
            <Icon kind="search" />
            <input
              ref={searchInput}
              aria-label={recordsEnabled ? "Search tools and records" : "Search tools"}
              placeholder={recordsEnabled ? "Search tools and records" : "Search tools"}
              aria-describedby={recordsEnabled ? "record-search-help" : undefined}
              autoComplete="off"
              spellCheck={false}
              value={query}
              onChange={(e) => changeQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                className="icon-button"
                aria-label="Clear page search"
                onClick={() => {
                  changeQuery("");
                  searchInput.current?.focus();
                }}
              >
                <Icon kind="close" size={18} />
              </button>
            )}
          </div>
        </form>
        {recordsEnabled && (
          <p className="record-search-help" id="record-search-help">
            Find transactions, invoices and inbox items. Groups filter tools only.
          </p>
        )}
        <div className="quick-choices page-finder-groups" role="group" aria-label="Page groups">
          {(["", ...GROUPS] as const).map((value) => (
            <button key={value} aria-pressed={group === value} onClick={() => setGroup(value)}>
              {value && <Icon kind={GROUP_ICONS[value]} size={16} />}
              {value || "All pages"}
            </button>
          ))}
        </div>
        <div className="finder-toolbar">
          <select
            className="finder-group-select"
            aria-label="Filter tools by group"
            value={group}
            onChange={(event) => setGroup(event.target.value)}
          >
            {["", ...GROUPS].map((value) => (
              <option key={value} value={value}>
                {value || "All pages"}
              </option>
            ))}
          </select>
          <p className="page-finder-count" role="status">
            {searching && (
              <>
                {records.total > RECORD_SEARCH_LIMIT &&
                  `${start + 1}–${start + records.results.length} of `}
                {records.total} matching {records.total === 1 ? "record" : "records"} ·{" "}
              </>
            )}
            {results.length} {results.length === 1 ? "tool" : "tools"}
          </p>
          {records.total > RECORD_SEARCH_LIMIT ? (
            <div className="finder-pagination" role="group" aria-label="Saved record pages">
              <button
                className="icon-button"
                aria-label="Previous records"
                disabled={!records.page}
                onClick={() => {
                  setRecordPage(records.page - 1);
                  searchInput.current?.focus();
                }}
              >
                <Icon kind="chevron-left" size={17} />
              </button>
              <button
                className="icon-button"
                aria-label="Next records"
                disabled={start + records.results.length >= records.total}
                onClick={() => {
                  setRecordPage(records.page + 1);
                  searchInput.current?.focus();
                }}
              >
                <Icon kind="chevron-right" size={17} />
              </button>
            </div>
          ) : (
            <span className="finder-keys">
              <kbd>↑</kbd>
              <kbd>↓</kbd> Move <kbd>Enter</kbd> Open
            </span>
          )}
        </div>
        <div ref={resultList} className="page-finder-results">
          {searching && (
            <>
              <h3 className="record-search-heading">Saved records</h3>
              {records.results.map((record) => (
                <a
                  key={`${record.kind}:${record.id}`}
                  className="record-search-result"
                  data-finder-result=""
                  href={routeHref(record.target)}
                  aria-disabled={busy || undefined}
                  onClick={(event) => followRecord(event, record.target)}
                >
                  <PageLandmark page={record.target.page} />
                  <span>
                    <small>
                      {record.type} · {record.status}
                    </small>
                    <span className="finder-record-title">
                      <strong>{record.title}</strong>
                      {record.amount && (
                        <span className="finder-amount">
                          {record.amount}
                          {record.kind === "invoice" && " total"}
                        </span>
                      )}
                    </span>
                    <small>
                      {record.date} · {record.books.join(" / ") || "No book"}
                    </small>
                    {record.excerpt && <small>{record.excerpt}</small>}
                  </span>
                  <Icon kind="chevron" size={16} />
                </a>
              ))}
              {!records.total && (
                <p className="page-finder-empty">
                  No matching saved records. Try a payee, reference or words from a document.
                </p>
              )}
              <h3 className="record-search-heading">Tools</h3>
            </>
          )}
          {results.map((p) => (
            <button
              key={p.id}
              data-finder-result=""
              disabled={busy}
              onClick={() => choose(p.id)}
              aria-current={page === p.id ? "page" : undefined}
            >
              <PageLandmark page={p.id} />
              <span>
                <strong>{p.label}</strong>
                <small>{p.description}</small>
              </span>
              <Icon kind="chevron" size={16} />
            </button>
          ))}
          {!results.length && (
            <p className="page-finder-empty">
              No matching pages.{" "}
              <button
                className="text-button"
                onClick={() => {
                  changeQuery("");
                  setGroup("");
                  searchInput.current?.focus();
                }}
              >
                Show all pages
              </button>
            </p>
          )}
        </div>
      </dialog>
    </>
  );
}
