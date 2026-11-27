import { useMemo } from "react";
import type { State } from "../shared/domain.js";
import { compareTransfer, transferSummary } from "../shared/data-transfer.js";
import { fileSize } from "./documents.js";

export function TransferPreview({
  current,
  incoming,
  complete,
}: {
  current: State | null;
  incoming: State;
  complete: boolean;
}) {
  const comparison = useMemo(() => compareTransfer(current, incoming), [current, incoming]);
  const summaries = [current ? transferSummary(current) : null, transferSummary(incoming)];
  return (
    <div className="transfer-comparison">
      <div className="table-scroll">
        <table>
          <caption>Review the workspace switch</caption>
          <thead>
            <tr>
              <th scope="col">Records</th>
              <th scope="col">Active here</th>
              <th scope="col">Incoming copy</th>
            </tr>
          </thead>
          <tbody>
            {(
              [
                ["Workspace", (s) => s.name],
                ["Revision", (s) => s.revision],
                ["Books", (s) => s.books],
                ["Ledger entries", (s) => s.entries],
                ["Retained external files", (s) => `${s.files} (${fileSize(s.bytes)})`],
              ] as const satisfies readonly (readonly [
                string,
                (s: ReturnType<typeof transferSummary>) => string | number,
              ])[]
            ).map(([label, display]) => (
              <tr key={label}>
                <th scope="row">{label}</th>
                {summaries.map((summary, i) => (
                  <td key={i}>{summary ? display(summary) : "None"}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {comparison.kind === "different" ? (
        <p className="alert">
          This is a different workspace. Its records become active here; the two households are not
          combined.
        </p>
      ) : comparison.localOnly > 0 ? (
        <p className="alert" role="alert">
          The incoming copy does not contain {comparison.localOnly} saved change(s) from this
          workspace. Save a complete copy of the active workspace before switching. Independent
          edits will not be merged, even when revision numbers match.
        </p>
      ) : comparison.kind === "same" ? (
        <p>
          The financial records match the active workspace.{" "}
          {complete
            ? "This restore can still recover its document files."
            : "This file contains document references only."}
        </p>
      ) : comparison.kind === "changed" ? (
        <p>
          These are different snapshots of the same workspace. Revision numbers alone do not
          establish which copy has all your edits.
        </p>
      ) : null}
      <p className="quiet">
        {complete
          ? "Retained files have been verified and will be copied to this edition’s document storage."
          : "Original external files are not included or verified. Use a complete .tillrec file to move documents as well."}{" "}
        The previous active workspace stays in Retained workspaces. This copy does not transfer
        access keys, device preferences, host settings or Secretary runtime schedules and reports.
      </p>
    </div>
  );
}
