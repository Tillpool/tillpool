import { useRef, useState } from "react";
import type { State } from "../shared/domain.js";
import type { SecretaryBookkeeping } from "../shared/secretary-bookkeeping.js";
import { secretaryPreparationCommand } from "../shared/secretary-execution.js";
import { SecretaryPreparationDetails } from "./secretary-preparation-details.js";
import { ReconciliationPage } from "./reconciliation.js";
import type { Route } from "./routes.js";
import type { Submission } from "./ui.js";

export function SecretaryBookkeepingForm({
  state,
  prepared,
  messageId,
  index,
  busy,
  submit,
  navigate,
  done,
}: {
  state: State;
  prepared: SecretaryBookkeeping;
  messageId: string;
  index: number;
  busy: boolean;
  submit: (command: Submission) => Promise<boolean>;
  navigate: (route: Route) => void;
  done: () => void;
}) {
  const [notice, setNotice] = useState(""),
    [saving, setSaving] = useState(false),
    lock = useRef(false);
  if (prepared.kind === "statement-close")
    return (
      <ReconciliationPage
        state={state}
        busy={busy}
        submit={submit}
        route={{
          page: "reconcile",
          account: prepared.payload.accountId,
          through: prepared.payload.date,
        }}
        initial={{ endingBalance: prepared.payload.amount, entryIds: prepared.payload.entryIds }}
        navigate={navigate}
        openImports={(account) => navigate({ page: "imports", view: "bank", account })}
      />
    );
  async function save() {
    if (busy || lock.current) return;
    lock.current = true;
    setSaving(true);
    setNotice("");
    try {
      const command = secretaryPreparationCommand(
        state,
        messageId,
        index,
        new Date().toISOString(),
      );
      if (!command || (await submit(command))) done();
      else
        setNotice(
          "Could not save. Refresh records before retrying; completed work will not be repeated.",
        );
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "Could not save. Your prepared details are retained.",
      );
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }
  return (
    <section className="panel panel-body">
      <SecretaryPreparationDetails state={state} prepared={prepared} />
      {notice && <p role="status">{notice}</p>}
      <div className="button-row">
        <button className="secondary" disabled={saving} onClick={done}>
          Return to message
        </button>
        <button className="primary" disabled={busy || saving} onClick={() => void save()}>
          {saving ? "Saving…" : "Approve & save prepared item"}
        </button>
      </div>
    </section>
  );
}
