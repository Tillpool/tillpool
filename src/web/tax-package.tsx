import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { State } from "../shared/domain.js";
import type { TaxYear } from "../shared/tax-finance.js";
import { buildTaxHandoffPackage } from "../shared/tax-package.js";
import { download } from "./ui.js";

export function TaxPackagePanel({
  state,
  year,
  busy,
}: {
  state: State;
  year: TaxYear;
  busy: boolean;
}) {
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{
    workspaceId: string;
    yearId: string;
    revision: number;
    files: number;
    unresolved: number;
    createdAt: string;
  } | null>(null);
  const lock = useRef(false);
  const mounted = useRef(true);
  const context = useRef(`${state.id}/${year.id}`);
  useLayoutEffect(() => {
    context.current = `${state.id}/${year.id}`;
  }, [state.id, year.id]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const stale =
    result &&
    (result.workspaceId !== state.id ||
      result.yearId !== year.id ||
      result.revision !== state.revision);
  return (
    <section className="panel">
      <h2>Annual tax handoff archive</h2>
      <p>
        One download brings together this annual profile's workpapers, wages, payments, source
        history, category totals and entry guides, plus calendar-year ledger and reconciliation
        reports for all household and business books.
      </p>
      <p className="quiet">
        The archive is unencrypted. It includes drafts, excluded history and unresolved items for
        review. Original document bytes stay in their existing storage; retain original tax forms
        and a complete encrypted backup separately. This archive is a preparation checkpoint, not a
        filed return or a vendor import file.
      </p>
      <button
        className="primary"
        disabled={busy || working}
        onClick={async () => {
          if (busy || lock.current) return;
          lock.current = true;
          const startedContext = context.current;
          setWorking(true);
          setError("");
          try {
            const value = await buildTaxHandoffPackage(state, year.id, new Date().toISOString());
            if (!mounted.current || context.current !== startedContext) return;
            download(value.archive, value.filename, "application/x-tar");
            setResult({
              workspaceId: value.workspaceId,
              yearId: value.yearId,
              revision: value.revision,
              files: value.files.length,
              unresolved: value.unresolved.length,
              createdAt: value.createdAt,
            });
          } catch (cause) {
            if (!mounted.current || context.current !== startedContext) return;
            setError(
              cause instanceof Error
                ? cause.message
                : "Could not build the archive. Retry when ready.",
            );
          } finally {
            lock.current = false;
            if (mounted.current) setWorking(false);
          }
        }}
      >
        {working ? "Building tax archive…" : "Download annual tax archive"}
      </button>
      {busy && (
        <p className="quiet">
          Finish the open entry and save or cancel it before creating the archive.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {result && (
        <div role="status" aria-live="polite">
          <p>
            Downloaded {result.files} files from revision {result.revision} at{" "}
            {new Date(result.createdAt).toLocaleString()}. The package has {result.unresolved}{" "}
            review items, including standing coverage reminders.
          </p>
          {stale && (
            <p className="planning-note">
              Records changed after that download. Keep the earlier archive unchanged and create a
              new one to hand off the current records.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
