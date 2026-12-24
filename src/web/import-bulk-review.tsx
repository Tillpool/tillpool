import { useState } from "react";
import { money } from "../shared/domain.js";
import type { ImportSuggestion } from "../shared/import-suggestions.js";

function suggestionKey(suggestion: ImportSuggestion) {
  return JSON.stringify(suggestion.action);
}

export function ImportBulkReview({
  suggestions,
  slots,
  busy,
  stage,
}: {
  suggestions: readonly ImportSuggestion[];
  slots: number;
  busy: boolean;
  stage: (selected: ImportSuggestion[]) => void;
}) {
  const [selected, setSelected] = useState(new Set<string>());
  const shown = suggestions.slice(0, slots);
  const choices = shown.filter((option) => selected.has(suggestionKey(option)));
  return (
    <section className="panel panel-body" aria-label="Suggested import decisions">
      <h3>Suggested import decisions</h3>
      {shown.length === 0 ? (
        <p>
          No exact links or confirmed duplicates to suggest. Review the remaining rows individually.
        </p>
      ) : (
        <>
          <p>
            Check each suggestion, then select the decisions to stage. Saving is a separate step.
          </p>
          {suggestions.length > shown.length && (
            <p className="quiet">
              Showing {shown.length} of {suggestions.length} suggestions. Review another group after
              saving staged decisions.
            </p>
          )}
          <div className="reconcile-actions">
            <button
              className="text-button"
              disabled={busy || choices.length === shown.length}
              onClick={() => setSelected(new Set(shown.map(suggestionKey)))}
            >
              Select all shown
            </button>
            <button
              className="text-button"
              disabled={busy || choices.length === 0}
              onClick={() => setSelected(new Set())}
            >
              Clear selection
            </button>
          </div>
          <ul className="import-review-list" role="list">
            {shown.map((suggestion) => {
              const key = suggestionKey(suggestion);
              const { row } = suggestion;
              return (
                <li key={row.index}>
                  <label className="import-suggestion">
                    <input
                      type="checkbox"
                      checked={selected.has(key)}
                      disabled={busy}
                      onChange={(event) => {
                        const next = new Set(selected);
                        if (event.target.checked) next.add(key);
                        else next.delete(key);
                        setSelected(next);
                      }}
                    />
                    <span>
                      <strong>{row.description}</strong>
                      <small>
                        Row {row.index + 1} · {row.date} · {money(row.cents)}
                      </small>
                      {row.sourceId && <small>{row.sourceId}</small>}
                      {"entry" in suggestion ? (
                        <>
                          Link existing movement
                          <small>
                            {suggestion.entry.date} · {suggestion.entry.memo}
                          </small>
                        </>
                      ) : (
                        <>
                          Skip duplicate
                          <small>{suggestion.duplicate}</small>
                        </>
                      )}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          <div className="reconcile-actions">
            <button
              className="secondary"
              disabled={busy || choices.length === 0}
              onClick={() => stage(choices)}
            >
              Stage selected rows
            </button>
            <span role="status">{choices.length} selected</span>
          </div>
        </>
      )}
    </section>
  );
}
