import type { State } from "../shared/domain.js";

export function ImportEvidence({ state, targetId }: { state: State; targetId: string }) {
  const ids = new Set(state.entries.filter((e) => e.linkId === targetId).map((e) => e.id));
  const matches = state.importResolutions.flatMap((review) =>
    review.actions.flatMap((a) =>
      (a.action === "match" || a.action === "post") && ids.has(a.entryId)
        ? [{ batch: state.imports.find((b) => b.id === review.batchId)!, rowIndex: a.rowIndex }]
        : [],
    ),
  );
  return matches.length ? (
    <div className="import-evidence">
      <h3>CSV evidence history</h3>
      {matches.map(({ batch, rowIndex }, i) => (
        <p key={i}>
          {batch.fileName} · row {rowIndex + 1} ·{" "}
          {
            state.books.find(
              (b) => b.id === state.accounts.find((a) => a.id === batch.accountId)!.bookId,
            )!.name
          }{" "}
          · {state.accounts.find((a) => a.id === batch.accountId)!.name}
        </p>
      ))}
    </div>
  ) : null;
}
