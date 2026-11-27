import { useMemo, useState } from "react";
import { money, type State } from "../shared/domain.js";
import {
  secretaryTaskContext,
  secretaryTaskRecordOptions,
  type SecretaryTaskRequest,
} from "../shared/secretary-tasks.js";
import {
  validateSecretaryRecordScope,
  type SecretaryRecordSelection,
} from "../shared/secretary-record-scope.js";
import { Field } from "./ui.js";

export function SecretaryScope({
  state,
  request,
  onChange,
}: {
  state: State;
  request: SecretaryTaskRequest;
  onChange: (change: Partial<SecretaryTaskRequest>) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const filters = request.recordScope ?? { from: "", to: "" };
  const selection = filters.selection;
  const candidate = useMemo(() => {
    if (!expanded) return {};
    try {
      return {
        context: secretaryTaskRecordOptions(state, {
          ...request,
          recordScope: validateSecretaryRecordScope({ from: filters.from, to: filters.to }),
        }),
      };
    } catch (error) {
      return { error: (error as Error).message };
    }
  }, [expanded, state, request, filters.from, filters.to]);
  const groups = {
    inbox: candidate.context?.inbox.records ?? [],
    transactions:
      candidate.context?.transactions.records.map((item) => ({
        id: item.id,
        label: `${item.date} · ${item.label} · ${item.description} · ${money(item.cents)}`,
      })) ?? [],
    media:
      candidate.context?.media.records.map((item) => ({
        id: item.id,
        label: `${item.recordedAt.slice(0, 10)} · ${item.name}`,
      })) ?? [],
  };
  const [error, setError] = useState("");
  const stale = request.previewRevision !== undefined && request.previewRevision !== state.revision;
  const active = filters.from || filters.to || selection;
  const selectedCount = selection
    ? Object.values(selection).reduce((sum, ids) => sum + ids.length, 0)
    : undefined;
  function pick(kind: keyof SecretaryRecordSelection, recordId: string, checked: boolean) {
    if (!selection) return;
    if (checked && selection[kind].length >= 200) {
      setError("Select at most 200 records of each kind.");
      return;
    }
    setError("");
    onChange({
      recordScope: {
        ...filters,
        selection: {
          ...selection,
          [kind]: checked
            ? [...selection[kind], recordId]
            : selection[kind].filter((id) => id !== recordId),
        },
      },
    });
  }
  if (request.followUpOf)
    return (
      <p className="quiet">This permission follow-up retains its original admitted record set.</p>
    );
  return (
    <div className="secretary-scope-editor">
      <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
        <summary>
          Dates, selected records & scope preview{active ? " · Filters active" : ""}
        </summary>
        <p className="quiet">
          Limit eligible records before running. Dates use transaction dates and inbox/media
          received dates in UTC. Linked records outside these limits remain outside this task;
          dependent financial changes may require a separate review.
        </p>
        <div className="secretary-scope-dates">
          <Field label="Scope from date">
            <input
              type="date"
              value={filters.from}
              onChange={(event) =>
                onChange({ recordScope: { from: event.target.value, to: filters.to } })
              }
            />
          </Field>
          <Field label="Scope through date">
            <input
              type="date"
              value={filters.to}
              onChange={(event) =>
                onChange({ recordScope: { from: filters.from, to: event.target.value } })
              }
            />
          </Field>
        </div>
        <label className="check">
          <input
            type="checkbox"
            checked={!!selection}
            onChange={(event) =>
              onChange({
                recordScope: {
                  from: filters.from,
                  to: filters.to,
                  ...(event.target.checked
                    ? { selection: { inbox: [], transactions: [], media: [] } }
                    : {}),
                },
              })
            }
          />
          Limit to selected records
        </label>
        {selection && (
          <>
            <p className="quiet">
              {selectedCount} selected. An empty selection admits no existing records. Book metadata
              remains available for preparing new forms.
            </p>
            {(Object.keys(groups) as (keyof SecretaryRecordSelection)[]).map((kind) => (
              <details key={kind} className="secretary-scope-records">
                <summary>
                  {kind === "inbox"
                    ? "Inbox items"
                    : kind === "transactions"
                      ? "Transactions"
                      : "Media"}{" "}
                  · {candidate.context?.[kind].total ?? 0} available
                </summary>
                {(candidate.context?.[kind].total ?? 0) > 200 && (
                  <p className="quiet">
                    Showing the first 200 choices. Narrow the dates or matching text to find other
                    records. The preview includes every eligible selected record.
                  </p>
                )}
                <div>
                  {groups[kind].map((record) => (
                    <label key={record.id} className="check">
                      <input
                        type="checkbox"
                        aria-label={`Include ${record.label}`}
                        checked={selection[kind].includes(record.id)}
                        onChange={(event) => pick(kind, record.id, event.target.checked)}
                      />
                      {record.label}
                    </label>
                  ))}
                </div>
                {selection[kind]
                  .filter((id) => !groups[kind].some((record) => record.id === id))
                  .map((id) => (
                    <p key={id} className="quiet">
                      Not shown under current filters: {id}{" "}
                      <button
                        className="text-button"
                        type="button"
                        onClick={() => pick(kind, id, false)}
                      >
                        Remove selection
                      </button>
                    </p>
                  ))}
              </details>
            ))}
          </>
        )}
        {candidate.error && <p role="alert">{candidate.error}</p>}
        <button
          type="button"
          className="secondary"
          onClick={() => {
            try {
              validateSecretaryRecordScope(filters);
              secretaryTaskContext(state, request);
              setError("");
              onChange({ previewRevision: state.revision });
            } catch (error) {
              setError((error as Error).message);
            }
          }}
        >
          Preview task scope
        </button>
        {error && <p role="alert">{error}</p>}
        {request.previewRevision !== undefined && !stale && (
          <ScopePreview state={state} request={request} />
        )}
      </details>
      {stale && (
        <p role="alert">
          Records changed since this preview. Open Dates, selected records & scope preview and
          preview again for new work. Retrying an unchanged submission keeps its saved request ID.
        </p>
      )}
    </div>
  );
}

function ScopePreview({ state, request }: { state: State; request: SecretaryTaskRequest }) {
  let scope: ReturnType<typeof secretaryTaskContext>;
  try {
    scope = secretaryTaskContext(state, request);
  } catch {
    return null;
  }
  return (
    <section aria-label="Task scope preview" className="secretary-scope-preview">
      <strong>Preview at revision {state.revision}</strong>
      <p>
        {scope.transactions.length} transactions · {scope.inbox.length} inbox items ·{" "}
        {scope.media.length} media files eligible for this task. Permissions still control changes.
      </p>
      <details>
        <summary>Inspect eligible records</summary>
        <ul>
          {scope.transactions.map((item) => (
            <li key={item.id}>
              {item.date} · {item.label} · {item.description} · {money(item.cents)}{" "}
              <small>{item.id}</small>
            </li>
          ))}
          {scope.inbox.map((item) => (
            <li key={item.id}>
              {item.title} <small>{item.id}</small>
            </li>
          ))}
          {scope.media.map((item) => (
            <li key={item.id}>
              {item.name} <small>{item.id}</small>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
