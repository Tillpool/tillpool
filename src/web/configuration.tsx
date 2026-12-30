import { useMemo, useState } from "react";
import { workspaceData, type CategoryScope, type WorkspaceValues } from "../shared/workspace.js";
import { RouteLink } from "./route-link.js";
import { Field, Icon, PageTitle } from "./ui.js";
import { Add, Editor, Notice, uid, useWorkspaceSubmit, type PlanningProps } from "./planning-ui.js";

const scopes: Record<CategoryScope, string> = {
  "business-expense": "Business expenses",
  "business-income": "Business income",
  "personal-expense": "Personal expenses",
  "household-income": "Household income",
  channel: "Income channels",
};

export function ConfigurationPage(props: PlanningProps) {
  const { state, busy } = props,
    data = useMemo(() => workspaceData(state), [state]),
    writer = useWorkspaceSubmit(props);
  const disabled = busy || writer.saving;
  const [person, setPerson] = useState<WorkspaceValues["person"] | null>(null);
  const [category, setCategory] = useState<WorkspaceValues["category"] | null>(null);
  const [book, setBook] = useState<WorkspaceValues["book"] | null>(null);
  const [categoryScope, setCategoryScope] = useState<CategoryScope>(
    state.books.some((b) => b.kind === "business") ? "business-expense" : "personal-expense",
  );
  const [categorySearch, setCategorySearch] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const scopedCategories = data.categories.filter((c) => c.scope === categoryScope);
  const visibleCategories = scopedCategories.filter(
    (c) =>
      (showArchived || !c.archived) &&
      c.name.toLocaleLowerCase().includes(categorySearch.trim().toLocaleLowerCase()),
  );
  return (
    <div className="planning-page">
      <div className="page-heading">
        <PageTitle page="configuration">Workspace</PageTitle>
        <p className="quiet">Organize your household, books, and entry categories.</p>
        <RouteLink route={{ page: "household-plan", planSection: "people" }}>
          Plan support for children and adults
        </RouteLink>
      </div>
      <Notice writer={writer} />
      <section className="panel">
        <div className="planning-heading">
          <h2 className="section-title">
            <Icon kind="people" size={19} />
            Household people
          </h2>
          <Add
            disabled={disabled}
            onClick={() => {
              writer.reset();
              setPerson({ id: uid(), name: "", archived: false });
            }}
          >
            Add person
          </Add>
        </div>
        {person && (
          <Editor
            key={person.id}
            kind="person"
            initial={person}
            fields={[{ key: "name", label: "Person name" }]}
            writer={writer}
            busy={busy}
            done={() => setPerson(null)}
            title="Household person"
          />
        )}
        {!data.people.length && (
          <p className="planning-empty">
            Add household members to organize jobs, benefits, and recurring payments.
          </p>
        )}
        <ul className="planning-list">
          {data.people.map((p) => (
            <li key={p.id}>
              <span>
                <strong>{p.name}</strong>
                {p.archived && <small>Archived</small>}
              </span>
              <div className="planning-actions">
                <button
                  className="secondary small"
                  disabled={disabled}
                  onClick={() => {
                    writer.reset();
                    setPerson(p);
                  }}
                >
                  Rename<span className="sr-only"> {p.name}</span>
                </button>
                <button
                  className="secondary small"
                  disabled={disabled}
                  onClick={() => void writer.save("person", { ...p, archived: !p.archived })}
                >
                  {p.archived ? "Restore" : "Archive"}
                  <span className="sr-only"> {p.name}</span>
                </button>
              </div>
            </li>
          ))}
        </ul>
      </section>
      <section className="panel">
        <div className="planning-heading">
          <h2 className="section-title">
            <Icon kind="briefcase" size={19} />
            Books
          </h2>
          <Add
            disabled={disabled}
            onClick={() => {
              writer.reset();
              setBook({
                id: `business-${uid().slice(0, 8)}`,
                name: "",
                owner: "",
              });
            }}
          >
            Add business
          </Add>
        </div>
        {book && (
          <Editor
            key={book.id}
            kind="book"
            initial={book}
            fields={[
              { key: "name", label: "Business name" },
              { key: "owner", label: "Business owner" },
            ]}
            writer={writer}
            busy={busy}
            done={() => setBook(null)}
            title="Additional business"
          />
        )}
        <ul className="planning-list">
          {state.books.map((b) => (
            <li key={b.id}>
              <span>
                <strong>{b.name}</strong>
                <small>{b.kind === "household" ? "Household" : `Business · ${b.owner}`}</small>
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section className="panel">
        <div className="planning-heading">
          <h2 className="section-title">
            <Icon kind="folder" size={19} />
            Categories & channels
          </h2>
          <Add
            disabled={disabled}
            onClick={() => {
              writer.reset();
              setCategorySearch("");
              setCategory({
                id: uid(),
                name: "",
                scope: categoryScope,
                archived: false,
              });
            }}
          >
            Add category
          </Add>
        </div>
        <p className="quiet">
          Archive a category to hide it from new entries. Existing records retain their category.
        </p>
        {category && (
          <Editor
            key={category.id}
            kind="category"
            initial={category}
            fields={[{ key: "name", label: "Category name", maxLength: 100 }]}
            writer={writer}
            busy={busy}
            done={() => setCategory(null)}
            title={`New category · ${scopes[categoryScope]}`}
          />
        )}

        <div className="category-browser-controls">
          <Field label="Category group">
            <select
              value={categoryScope}
              disabled={disabled || !!category}
              onChange={(e) => {
                setCategoryScope(e.target.value as CategoryScope);
                setCategorySearch("");
              }}
            >
              {(Object.keys(scopes) as CategoryScope[]).map((scope) => (
                <option key={scope} value={scope}>
                  {scopes[scope]} (
                  {data.categories.filter((c) => c.scope === scope && !c.archived).length})
                </option>
              ))}
            </select>
          </Field>
          <Field label="Search categories">
            <input
              type="search"
              value={categorySearch}
              onChange={(e) => setCategorySearch(e.target.value)}
              placeholder="Find a category in this group…"
            />
          </Field>
          <label className="category-archive-toggle">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
            />
            Show archived
          </label>
        </div>
        <p className="quiet" role="status">
          {visibleCategories.length} shown · {scopedCategories.filter((c) => !c.archived).length}{" "}
          active in {scopes[categoryScope].toLowerCase()}
        </p>
        {categorySearch && (
          <button className="text-button" onClick={() => setCategorySearch("")}>
            Clear category search
          </button>
        )}
        <ul className="planning-list category-browser-list">
          {visibleCategories.map((c) => (
            <li key={`${c.scope}:${c.name}`}>
              <span>
                {c.name}
                {c.archived && <small>Archived</small>}
              </span>
              <button
                className="text-button"
                disabled={
                  disabled ||
                  (!c.archived && scopedCategories.filter((r) => !r.archived).length <= 1)
                }
                onClick={() => void writer.save("category", { ...c, archived: !c.archived })}
              >
                {c.archived ? "Restore" : "Archive"}
                <span className="sr-only"> {c.name}</span>
              </button>
            </li>
          ))}
        </ul>
        {!visibleCategories.length && (
          <p className="planning-empty">
            {categorySearch
              ? "No categories match this search."
              : "No categories to show. Add one or include archived categories."}
          </p>
        )}
      </section>
    </div>
  );
}
