import { SecretaryBookkeepingForm } from "./secretary-bookkeeping.js";
import { SecretarySettlementForm } from "./secretary-settlements.js";
import { secretaryPreparationFeedback } from "./secretary-prepared-items.js";
import { money, parseMoney, type State } from "../shared/domain.js";
import {
  checkSecretaryPreparationScope,
  secretaryPreparationContext,
  secretaryPreparationId,
  secretaryPreparationTargets,
  secretaryPreparationResult,
  secretaryPreparationPage,
  MAX_SECRETARY_PREPARATIONS,
} from "../shared/secretary-preparations.js";
import { workspaceData } from "../shared/workspace.js";
import { RecurringEditor, useWorkspaceSubmit } from "./planning.js";
import { DefinitionEditor, usePlanningSubmit } from "./planning-finance.js";
import { budgetRolloverLabels } from "./budget-labels.js";
import { secretaryBudgetValue } from "../shared/secretary-budgets.js";
import { TransferForm } from "./transfers.js";
import { ReturnForm } from "./refunds.js";
import { RouteLink } from "./route-link.js";
import type { Route } from "./routes.js";
import type { BusinessId } from "./preferences.js";
import type { Submission } from "./ui.js";
import "./secretary.css";

export function SecretaryPreparedForm(props: {
  state: State;
  busy: boolean;
  submit: (command: Submission) => Promise<boolean>;
  route: Route;
  navigate: (route: Route) => void;
  defaultBusiness: BusinessId;
}) {
  const { state, route, navigate } = props;
  const message = workspaceData(state).secretaryMessages.find(
    (m) => m.id === route.secretaryMessage,
  );
  const index = route.secretaryDraft === undefined ? -1 : Number(route.secretaryDraft);
  const prepared = message?.preparations?.[index];
  const commandId =
    message && Number.isInteger(index) && index >= 0 && index < MAX_SECRETARY_PREPARATIONS
      ? secretaryPreparationId(message.id, index)
      : "";
  const result =
    prepared && message
      ? secretaryPreparationResult(state, message.id, index, prepared)
      : undefined;
  const saved = !!result && !["pending", "stale", "outside-scope"].includes(result.status);
  const back: Route = {
    page: "inbox",
    inboxTab: "messages",
    secretaryMessage: route.secretaryMessage,
  };
  const bookIds = state.books
    .filter((b) => !message?.origin.bookId || b.id === message.origin.bookId)
    .map((b) => b.id);
  const context = secretaryPreparationContext(
    state,
    bookIds,
    prepared ? secretaryPreparationTargets(prepared, state) : [],
    "",
    prepared?.kind === "receipt-link" || prepared?.kind === "correction"
      ? [prepared.payload.itemId]
      : [],
  );
  // Human saves reuse normal accounting checks and a durable identity. Target versions are
  // checked again at submission; the command revision rejects concurrent changes on the host.
  const submit = async (command: Submission) => {
    const value = typeof command === "function" ? await command() : command;
    if (!prepared) return false;
    if (!state.operations.some((o) => o.id === commandId))
      checkSecretaryPreparationScope(prepared, context);
    if (
      (value.type === "finance-change" || value.type === "portfolio-change") &&
      ["refund", "refund-payment", "interbook-payment", "invoice-payment"].includes(
        value.payload.kind,
      )
    ) {
      const preparedCommand = structuredClone(value);
      preparedCommand.id = commandId;
      preparedCommand.payload.value.id = commandId;
      return props.submit(preparedCommand);
    }
    return props.submit({ ...value, id: commandId });
  };
  const writer = useWorkspaceSubmit({ ...props, submit });
  const budgetWriter = usePlanningSubmit({ ...props, submit });
  let error = "";
  if (!prepared || secretaryPreparationPage(prepared) !== route.page)
    error =
      "This prepared form is unavailable in this workspace. Return to the message and check its details.";
  else if (!saved) {
    try {
      checkSecretaryPreparationScope(prepared, context);
    } catch (problem) {
      error = `${problem instanceof Error ? problem.message : "The prepared details have changed."} Return to the message and ask the Secretary for a refreshed form. Nothing has been saved from this proposal.`;
    }
  }
  if (
    prepared &&
    (prepared.kind === "paycheck" ||
      prepared.kind === "receipt-link" ||
      prepared.kind === "correction" ||
      prepared.kind === "statement-match" ||
      prepared.kind === "statement-skip" ||
      prepared.kind === "statement-close")
  )
    return (
      <div className="planning-page">
        <section className="panel secretary-prepared-source">
          <RouteLink route={back} navigate={navigate}>
            ← Return to Secretary message
          </RouteLink>
          <h2>{prepared.title}</h2>
          {error ? (
            <p role="alert">{error}</p>
          ) : saved && result ? (
            <p role="status">
              {secretaryPreparationFeedback(prepared, result).label} ·{" "}
              {secretaryPreparationFeedback(prepared, result).summary}
            </p>
          ) : (
            <p>
              Review the complete proposal below before saving. Original instructions remain in the
              Secretary message.
            </p>
          )}
          {saved && (
            <RouteLink
              route={
                prepared.kind === "paycheck"
                  ? { page: "employment" }
                  : prepared.kind === "statement-close"
                    ? { page: "reconcile", account: prepared.payload.accountId }
                    : prepared.kind === "statement-match" || prepared.kind === "statement-skip"
                      ? {
                          page: "imports",
                          view: "bank",
                          account: prepared.payload.accountId,
                          record: prepared.payload.batchId,
                        }
                      : {
                          page: "transactions",
                          record:
                            prepared.kind === "correction"
                              ? `${commandId}.record`
                              : prepared.kind === "receipt-link"
                                ? prepared.payload.targetId
                                : commandId,
                          activity: "all",
                        }
              }
              navigate={navigate}
            >
              Inspect current saved result
            </RouteLink>
          )}
        </section>
        {!error && !saved && message && (
          <SecretaryBookkeepingForm
            {...props}
            prepared={prepared}
            messageId={message.id}
            index={index}
            done={() => navigate(back)}
          />
        )}
      </div>
    );
  const target =
    prepared?.kind === "refund"
      ? context.returns.find((r) => r.id === prepared.payload.targetId)
      : undefined;
  const currentPlan =
    prepared?.kind === "recurring-edit"
      ? context.recurring.find((r) => r.id === prepared.targetId)
      : undefined;
  const planChanges =
    prepared?.kind === "recurring-edit" && currentPlan
      ? (
          [
            ["name", "Name"],
            ["payee", "Payee / payer"],
            ["amount", "Amount"],
            ["frequency", "Frequency"],
            ["nextDate", "Next date"],
            ["category", "Category"],
            ["accountId", "Payment account"],
            ["personId", "Person"],
            ["kind", "Type"],
            ["status", "Status"],
            ["notes", "Notes"],
          ] as const
        )
          .filter(([key]) => currentPlan[key] !== prepared.payload[key])
          .map(([key, label]) => {
            const display = (value: string) =>
              key === "amount"
                ? money(parseMoney(value))
                : key === "accountId"
                  ? (state.accounts.find((a) => a.id === value)?.name ?? value)
                  : key === "personId"
                    ? (context.people.find((p) => p.id === value)?.name ?? value) || "None"
                    : value || "None";
            return {
              key,
              label,
              before: display(currentPlan[key]),
              after: display(prepared.payload[key]),
            };
          })
      : [];
  const savedRoute: Route =
    prepared?.kind === "budget"
      ? {
          page: "budgets",
          book: prepared.payload.bookId,
          from: `${prepared.payload.startMonth}-01`,
        }
      : prepared?.kind === "reimbursement"
        ? { page: "transactions", record: commandId, activity: "all" }
        : prepared?.kind === "invoice-payment"
          ? {
              page: "receivables",
              record:
                result && (result.status === "linked" || result.status === "unlinked")
                  ? result.invoiceId
                  : prepared.payload.invoiceId,
            }
          : prepared?.kind === "refund"
            ? {
                page: "refunds",
                record:
                  result && (result.status === "returned" || result.status === "return-voided")
                    ? result.refund.targetId
                    : prepared.payload.targetId,
              }
            : prepared?.kind === "transfer"
              ? { page: "transactions", record: commandId, activity: "all" }
              : {
                  page: "recurring",
                  book:
                    result?.status === "planned"
                      ? result.recurring.bookId
                      : prepared?.payload.bookId,
                };
  return (
    <div className="planning-page">
      <section className="panel secretary-prepared-source">
        <RouteLink route={back} navigate={navigate}>
          ← Return to Secretary message
        </RouteLink>
        <h2>{prepared?.title ?? message?.title ?? "Prepared form"}</h2>
        {error ? (
          <p role="alert">{error}</p>
        ) : saved ? (
          <>
            <p role="status">
              {prepared?.kind === "budget"
                ? "This budget has already been saved."
                : prepared?.kind === "reimbursement"
                  ? "This repayment is already recorded."
                  : prepared?.kind === "invoice-payment"
                    ? "This payment link is already saved."
                    : prepared?.kind === "transfer"
                      ? "This transfer is already recorded."
                      : prepared?.kind === "refund"
                        ? "This return is already recorded."
                        : prepared?.kind === "recurring-edit"
                          ? "This recurring item has already been updated."
                          : "This recurring item is already saved."}{" "}
              Reopening this form will not save it again.
            </p>
            {result && prepared && (
              <p className="secretary-saved-result">
                <strong>{secretaryPreparationFeedback(prepared, result).label}</strong> ·{" "}
                {secretaryPreparationFeedback(prepared, result).summary}
              </p>
            )}
            <RouteLink route={savedRoute} navigate={navigate}>
              View saved{" "}
              {prepared?.kind === "budget"
                ? "budget"
                : prepared?.kind === "reimbursement"
                  ? "repayment"
                  : prepared?.kind === "invoice-payment"
                    ? "invoice payment"
                    : prepared?.kind === "transfer"
                      ? "transfer"
                      : prepared?.kind === "refund"
                        ? "return"
                        : "recurring items"}
            </RouteLink>
          </>
        ) : (
          <>
            <p>
              {prepared?.kind === "budget"
                ? "Prepared by the Secretary. Review the category, monthly target, start month and rollover policy before saving. This changes a plan and does not move money."
                : prepared?.kind === "reimbursement"
                  ? "Prepared by the Secretary. Check the source, amount and payment accounts before recording this reimbursement. This records a payment already made."
                  : prepared?.kind === "invoice-payment"
                    ? "Prepared by the Secretary. Check the invoice, recorded receipt and allocation amount. Linking uses an existing receipt and does not record another deposit."
                    : prepared?.kind === "transfer"
                      ? "Prepared by the Secretary. Check the date, amount and accounts before recording this transfer. Owner funding and withdrawals do not settle a purchase reimbursement."
                      : prepared?.kind === "refund"
                        ? "Prepared by the Secretary. Check the original transaction, return amount and account. This records money actually returned; shared returns follow the original allocation."
                        : prepared?.kind === "recurring-edit"
                          ? "Prepared by the Secretary. Review the proposed changes below against the current schedule before saving. This updates the existing plan and does not record a payment."
                          : "Prepared by the Secretary. Check the amount, schedule and payment account before saving. A recurring item plans future entries; it does not record a payment."}
            </p>
            {prepared?.kind === "budget" &&
              prepared.targetId &&
              (() => {
                const current = context.budgets.find((b) => b.id === prepared.targetId);
                return (
                  current && (
                    <details open>
                      <summary>Current saved budget</summary>
                      <p>
                        {current.category} · {money(BigInt(current.monthlyCents))} per month from{" "}
                        {current.startMonth} · {budgetRolloverLabels[current.rollover]} ·{" "}
                        {current.archived ? "archived" : "active"}
                      </p>
                      {current.notes && <p>{current.notes}</p>}
                    </details>
                  )
                );
              })()}
            {prepared?.kind === "recurring-edit" && (
              <details open>
                <summary>Prepared changes to the current schedule</summary>
                {planChanges.length ? (
                  <ul>
                    {planChanges.map((change) => (
                      <li key={change.key}>
                        <strong>{change.label}:</strong> {change.before} → {change.after}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>No fields differ from the current plan.</p>
                )}
              </details>
            )}
            {target && (
              <p>
                Original {target.direction}: {target.date} · {target.label} ·{" "}
                {money(parseMoney(target.total))}. Remaining before returns:{" "}
                {money(parseMoney(target.remaining))}.{" "}
                <RouteLink
                  route={{ page: "transactions", record: target.id, activity: "all" }}
                  navigate={navigate}
                >
                  View original transaction and evidence
                </RouteLink>
              </p>
            )}
            <details>
              <summary>Original instructions</summary>
              <p className="secretary-message-body">
                {message?.origin.instructions || "Open the message to inspect its source document."}
              </p>
            </details>
          </>
        )}
      </section>
      {!error &&
        !saved &&
        prepared &&
        (prepared.kind === "budget" ? (
          <>
            <p role="status">{budgetWriter.message}</p>
            <DefinitionEditor
              {...props}
              editor={{ kind: "category-budget", value: secretaryBudgetValue(prepared, commandId) }}
              writer={budgetWriter}
              prefilled
              bookLocked
              done={() => navigate(back)}
            />
          </>
        ) : prepared.kind === "reimbursement" || prepared.kind === "invoice-payment" ? (
          <SecretarySettlementForm
            {...props}
            submit={submit}
            prepared={prepared}
            operationId={commandId}
            context={context}
            done={() => navigate(back)}
          />
        ) : prepared.kind === "transfer" ? (
          <TransferForm
            {...props}
            submit={submit}
            preset={prepared.payload}
            route={{ page: "transfer" }}
            navigate={() => {}}
            done={() => navigate(back)}
          />
        ) : prepared.kind === "refund" ? (
          target && (
            <section className="panel panel-body">
              <ReturnForm
                {...props}
                submit={submit}
                preset={prepared.payload}
                targetId={target.id}
                accountId={target.accountId}
                bookId={target.bookId}
                income={target.direction === "income"}
                remaining={parseMoney(target.remaining)}
                done={() => navigate(back)}
              />
            </section>
          )
        ) : (
          <RecurringEditor
            initial={
              prepared.kind === "recurring-edit"
                ? { ...prepared.payload, id: prepared.targetId }
                : { ...prepared.payload, id: commandId, status: "active" }
            }
            bookLocked={prepared.kind === "recurring-edit"}
            props={{ ...props, submit }}
            writer={writer}
            done={() => navigate(back)}
          />
        ))}
    </div>
  );
}
