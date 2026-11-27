import { useEffect, useState } from "react";
import { defaultAgentSettings, type AgentSettings, type AgentStatus } from "../shared/analysis.js";
import { analysisApi } from "./analysis-controls.js";
import { Field } from "./ui.js";
import { ModelSettings, useRunnerModels } from "./model-settings.js";
export function AnalysisSettings({
  local,
  desktop = false,
  unlocked,
}: {
  local: boolean;
  desktop?: boolean;
  unlocked: boolean;
}) {
  const [status, setStatus] = useState<AgentStatus>(),
    [draft, setDraft] = useState<AgentSettings>(defaultAgentSettings),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const models = useRunnerModels(local || !unlocked ? undefined : draft);
  useEffect(() => {
    if (local || !unlocked) return;
    const controller = new AbortController();
    void analysisApi<AgentStatus>("settings", undefined, controller.signal)
      .then((value) => {
        setStatus(value);
        setDraft(value.settings);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setMessage((e as Error).message);
      });
    return () => controller.abort();
  }, [local, unlocked]);
  async function save(probe = false) {
    setBusy(true);
    setMessage("");
    try {
      const saved = await analysisApi<AgentStatus>("settings", draft);
      setStatus(saved);
      setDraft(saved.settings);
      if (probe) {
        const checked = await analysisApi<AgentStatus>("check-runner", {});
        setStatus(checked);
        setMessage(
          checked.error ||
            `Found ${checked.version}. This checks the executable; provider access is checked when you ask for suggestions.`,
        );
      } else setMessage("Document analysis settings saved.");
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="settings-section" aria-labelledby="analysis-settings-title">
      <div className="settings-heading">
        <h2 id="analysis-settings-title">Document analysis</h2>
        <p>
          Read receipts, statements and scanned PDFs, then review suggestions before saving an
          entry.
        </p>
      </div>
      <div className="settings-body">
        <p>
          English OCR and PDF reading are included. Text extraction runs{" "}
          {local || desktop ? "on this device" : "on this server"}, using bundled engines and
          language files.
        </p>
        <p className="quiet">
          Reading limits: 50 MB per file, 20 PDF pages, 12 million image pixels and 50,000 text
          characters. Complete originals remain in document storage.
        </p>
        {local ? (
          <p>
            Host agent suggestions require the desktop or hosted edition. This browser edition can
            read documents and prepare reviewed entries offline once the app files are cached.
          </p>
        ) : !unlocked ? (
          <p>
            <a href="?page=inbox">Unlock the service</a> to configure host models and document
            analysis.
          </p>
        ) : (
          <form
            onInvalidCapture={(event) => {
              if (!(event.target instanceof HTMLElement)) return;
              let parent = event.target.parentElement;
              while (parent && parent !== event.currentTarget) {
                if (parent instanceof HTMLDetailsElement) parent.open = true;
                parent = parent.parentElement;
              }
            }}
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <fieldset disabled={busy || !status}>
              <Field
                label="Host agent runner"
                hint="Runs on the same machine as Tillpool. Providers and login are configured on that host."
              >
                <select
                  value={draft.runner}
                  onChange={(e) => {
                    setMessage("");
                    setDraft({
                      ...defaultAgentSettings(),
                      runner: e.target.value as AgentSettings["runner"],
                    });
                  }}
                >
                  <option value="disabled">Disabled</option>
                  <option value="codex">Codex</option>
                  <option value="opencode">OpenCode</option>
                </select>
              </Field>
              {draft.runner === "codex" && (
                <Field
                  label="Codex profile (optional)"
                  hint="A profile already configured for the account running Tillpool."
                >
                  <input
                    value={draft.profile}
                    maxLength={100}
                    onChange={(e) => setDraft({ ...draft, profile: e.target.value })}
                    placeholder="Host default"
                  />
                </Field>
              )}
              <p>
                The CLI may use a local model or a remote provider. Asking the agent sends only the
                scoped records and extracted text needed for the requested task. Document
                suggestions require review; Secretary task changes follow their configured
                permissions and approvals.
              </p>
              <div className="settings-actions">
                <button className="primary" type="submit">
                  Save analysis settings
                </button>
                <button
                  className="secondary"
                  type="button"
                  disabled={draft.runner === "disabled"}
                  onClick={(event) => {
                    if (event.currentTarget.form?.reportValidity()) void save(true);
                  }}
                >
                  Save & check runner
                </button>
              </div>
              <p className="settings-message" role="status">
                {message}
              </p>
              {draft.runner !== "disabled" && (
                <details className="analysis-advanced">
                  <summary>Models by task & advanced settings</summary>
                  <p className="quiet">
                    Keep the defaults to get started, or choose models and reasoning for each task.
                  </p>
                  <ModelSettings settings={draft} onChange={setDraft} models={models} />
                  {status && status.settings.runner === draft.runner && (
                    <p className="quiet">
                      Executable: <code>{status.executable}</code>. An administrator can set an
                      absolute path in the private analysis-settings.json file. Tillpool does not
                      install runners or manage their credentials.
                    </p>
                  )}
                </details>
              )}
            </fieldset>
          </form>
        )}
        {(local || !unlocked) && (
          <p className="settings-message" role="status">
            {message}
          </p>
        )}
      </div>
    </section>
  );
}
