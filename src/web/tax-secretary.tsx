import { useState } from "react";
import type { State } from "../shared/domain.js";
import type { SecretaryTaskReport } from "../shared/secretary-tasks.js";
import { TAX_REVIEW_INSTRUCTIONS } from "../shared/tax-assistance.js";
import { TAX_REFERENCES } from "../shared/tax-references.js";
import { taxRows, type TaxActivity } from "../shared/tax-finance.js";
import { useSecretary } from "./secretary-context.js";
import { Field, Icon, download } from "./ui.js";
import type { Route } from "./routes.js";
import { RouteLink } from "./route-link.js";
import "./planning.css";
import "./tax.css";

export function TaxReviewReport({ state, report }: { state: State; report: SecretaryTaskReport }) {
  const scope = report.request.taxReview;
  if (!scope) return null;
  function target(type: string, id: string): Route | undefined {
    if (type === "general") return;
    if (type === "inbox") return { page: "inbox", item: id, status: "all" };
    if (type === "transaction") return { page: "transactions", record: id, activity: "all" };
    if (type === "media") return { page: "media" };
    const activityId =
      type === "activity"
        ? id
        : type === "workpaper"
          ? taxRows(state, "tax-workpaper").find((w) => w.id === id)?.activityId
          : undefined;
    return {
      page: "taxes",
      year: String(scope!.year),
      taxSection: type === "payment" ? "payments" : "workpapers",
      ...(activityId ? { item: activityId } : {}),
    };
  }
  return (
    <div className="tax-secretary-report">
      <p className="tax-preserve">{report.summary}</p>
      {report.workspaceRevision !== undefined && report.workspaceRevision !== state.revision && (
        <p className="planning-note">
          Records changed after this review started. Review current sources or run it again before
          acting on these findings.
        </p>
      )}
      <p className="quiet">
        {scope.year} ·{" "}
        {scope.activityId
          ? (taxRows(state, "tax-activity").find((a) => a.id === scope.activityId)?.name ??
            "Selected activity")
          : "Whole tax year"}{" "}
        · {report.taxCoverage?.activities ?? 0} activities, {report.taxCoverage?.workpapers ?? 0}{" "}
        workpaper lines, {report.taxCoverage?.payments ?? 0} payment records,{" "}
        {report.taxCoverage?.wages ?? 0} annual wage statements · {report.coverage.inbox} inbox
        items, {report.coverage.transactions} transactions, {report.coverage.media ?? 0} saved media
        records, {report.coverage.readings ?? 0} cached document readings. Preparation review only;
        coverage is not a complete-return check.
      </p>
      {!!report.findings?.length && (
        <ol className="tax-findings">
          {report.findings.map((f, index) => {
            const route = target(f.targetType, f.targetId);
            return (
              <li key={index}>
                <small className="tax-eyebrow">
                  {f.priority === "needs-information"
                    ? "Needs information"
                    : f.priority === "check"
                      ? "Check this"
                      : "Observation"}
                </small>
                <h3>{f.title}</h3>
                <p className="tax-preserve">{f.detail}</p>
                <p className="tax-preserve">
                  <strong>Next step: </strong>
                  {f.nextStep}
                </p>
                <div className="tax-links">
                  {route && (
                    <RouteLink route={route}>
                      Open{" "}
                      {f.targetType === "media"
                        ? "Storage & media"
                        : f.targetType === "inbox"
                          ? "inbox evidence"
                          : f.targetType === "transaction"
                            ? "transaction"
                            : "tax records"}
                    </RouteLink>
                  )}
                  {f.referenceIds.map((id) => {
                    const ref = TAX_REFERENCES.find((r) => r.id === id);
                    return ref ? (
                      <a
                        key={id}
                        href={ref.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        referrerPolicy="no-referrer"
                      >
                        {ref.title} ({ref.year}) ↗
                      </a>
                    ) : null;
                  })}
                </div>
                {f.targetId && <small>Source ID: {f.targetId}</small>}
              </li>
            );
          })}
        </ol>
      )}
      {report.outcome === "completed" && !report.findings?.length && (
        <p>
          No specific findings were reported. Missing findings do not establish complete records or
          a ready-to-file return.
        </p>
      )}
      <details>
        <summary>Review instructions & model</summary>
        <p className="tax-preserve">{report.request.instructions}</p>
        <p>
          {report.runner} · {report.modelSelection?.explanation}
        </p>
      </details>
      <button
        type="button"
        className="text-button"
        onClick={() =>
          download(JSON.stringify(report, null, 2), `tax-review-${scope.year}-${report.id}.json`)
        }
      >
        Download review report
      </button>
    </div>
  );
}

export function TaxSecretary({
  state,
  year,
  activity,
}: {
  state: State;
  year: number;
  activity?: TaxActivity;
}) {
  const secretary = useSecretary();
  const [scope, setScope] = useState("year"),
    [instructions, setInstructions] = useState(TAX_REVIEW_INSTRUCTIONS);
  if (!secretary.enabled) return null;
  const running = !!secretary.status?.activeTaskId || !!secretary.status?.activeItemId;
  const reports = (secretary.status?.instructionReports ?? []).filter(
    (r) => r.request.taxReview?.year === year,
  );
  return (
    <details className="panel tax-secretary">
      <summary>
        <Icon kind="secretary" /> Ask the Secretary to review tax preparation
      </summary>
      <p>
        Find gaps, compare saved records and prepare questions for your tax preparer. This task
        reads notes and saved OCR text. It keeps workpapers, review statuses and bank activity
        unchanged.
      </p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          await secretary.action(
            "instructions",
            {
              instructions,
              bookId: "",
              matchText: "",
              allowTrash: false,
              allowVoid: false,
              taxReview: { year, activityId: scope === "activity" ? (activity?.id ?? "") : "" },
            },
            "Tax preparation review started. Its report will appear here.",
          );
        }}
      >
        <fieldset disabled={secretary.busy || running}>
          <div className="quick-choices" role="group" aria-label="Tax review scope">
            <button type="button" aria-pressed={scope === "year"} onClick={() => setScope("year")}>
              Whole tax year · {year}
            </button>
            {activity && (
              <button
                type="button"
                aria-pressed={scope === "activity"}
                onClick={() => setScope("activity")}
              >
                Only {activity.name}
              </button>
            )}
          </div>
          <Field
            label="Tax review instructions"
            hint="Ask about missing records, possible duplicate income, a rental statement, or questions to resolve before filing."
          >
            <textarea
              rows={4}
              maxLength={10000}
              required
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
            />
          </Field>
          <p className="quiet">
            This review reuses current cached inbox readings and saved media OCR; it does not open
            files again. For unread statements or images, run document reading/OCR in the inbox or
            Storage & media first, check the text, then run this review again. Inbox upload dates do
            not determine a document's tax year.
          </p>
          <button className="primary" disabled={!instructions.trim()}>
            <Icon kind="secretary" /> Review tax preparation
          </button>
        </fieldset>
      </form>
      {running && (
        <p role="status">The Secretary is working. Wait for the current task to finish.</p>
      )}
      {secretary.error && (
        <p className="alert" role="alert">
          {secretary.error}
        </p>
      )}
      {secretary.message && <p role="status">{secretary.message}</p>}
      {!!reports.length && (
        <div className="tax-review-reports">
          <h3>Recent tax reviews</h3>
          {reports.map((r, index) => (
            <details key={r.id} open={index === 0}>
              <summary>
                {r.outcome === "running"
                  ? "Working"
                  : r.outcome === "completed"
                    ? "Review finished"
                    : "Needs attention"}{" "}
                · {new Date(r.startedAt).toLocaleString()} ·{" "}
                {r.request.taxReview?.activityId
                  ? (taxRows(state, "tax-activity").find(
                      (a) => a.id === r.request.taxReview?.activityId,
                    )?.name ?? "Selected activity")
                  : "Whole year"}
              </summary>
              <TaxReviewReport state={state} report={r} />
            </details>
          ))}
        </div>
      )}
    </details>
  );
}
