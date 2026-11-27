import { useEffect, useState } from "react";
import { useSecretary } from "./secretary-context.js";
import type {
  AgentModelCatalog,
  AgentSettings,
  AgentUseCase,
  AgentModelPolicy,
} from "../shared/analysis.js";
import {
  selectAgentModel,
  LONG_DOCUMENT_CHARACTERS,
  preferredReasoning,
} from "../shared/agent-policy.js";
import { defaultAgentSettings } from "../shared/analysis.js";
import { analysisApi } from "./analysis-controls.js";
import { Field, Icon } from "./ui.js";

export function useRunnerModels(settings?: AgentSettings) {
  const runner = settings?.runner ?? "disabled",
    profile = settings?.profile ?? "";
  const [reload, setReload] = useState(0);
  const [result, setResult] = useState<{ key: string; catalog: AgentModelCatalog }>();
  const key = JSON.stringify([runner, profile, reload]);
  useEffect(() => {
    if (runner === "disabled") return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void analysisApi<AgentModelCatalog>(
        "models",
        { ...defaultAgentSettings(), runner, profile },
        controller.signal,
      )
        .then((catalog) => {
          if (!controller.signal.aborted) setResult({ key, catalog });
        })
        .catch((error: Error) => {
          if (!controller.signal.aborted)
            setResult({ key, catalog: { runner, profile, models: [], error: error.message } });
        });
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [runner, profile, key]);
  return {
    catalog: result?.key === key ? result.catalog : undefined,
    loading: runner !== "disabled" && result?.key !== key,
    refresh: () => setReload((n) => n + 1),
  };
}
type Models = ReturnType<typeof useRunnerModels>;
const taskLabels: Record<AgentUseCase, { title: string; hint: string }> = {
  review: {
    title: "Manual document review",
    hint: "When you choose Ask host agent for an ordinary inbox item.",
  },
  secretary: {
    title: "AI Secretary",
    hint: "Unattended inbox classification, draft preparation, and template learning.",
  },
  "permission-generation": {
    title: "Permission suggestions",
    hint: "Derives starting permissions from the household's task instructions. Defaults to GPT-6.1 Sol.",
  },
  approval: {
    title: "Action approvals",
    hint: "A separate agent call checks proposed actions and additional-access requests. Defaults to GPT-6.1 Sol.",
  },
  "long-document": {
    title: "Long documents",
    hint: `Overrides document review and classification at ${LONG_DOCUMENT_CHARACTERS.toLocaleString()} or more source characters, including combined documents and notes. Permission suggestions and approvals keep their own models.`,
  },
};
export function ModelSettings({
  settings,
  onChange,
  models,
}: {
  settings: AgentSettings;
  onChange: (settings: AgentSettings) => void;
  models: Models;
}) {
  const policies = settings.tasks;
  const { enabled: secretaryEnabled } = useSecretary();
  function changeTask(task: AgentUseCase, policy: AgentModelPolicy) {
    onChange({ ...settings, tasks: { ...policies, [task]: policy } });
  }
  return (
    <div className="agent-model-settings">
      <h3>Models by task</h3>
      <p className="quiet">
        OCR uses no model.{" "}
        {secretaryEnabled ? "Secretary work and long documents favor" : "Long documents favor"}{" "}
        GPT-6 Luna automatically when the host lists it. You can assign another provider or a local
        model below.
      </p>
      <div className="two-col">
        <ModelSelector
          label="Default model"
          value={settings.model}
          onChange={(model) => onChange({ ...settings, model })}
          models={models}
          runner={settings.runner}
        />
        <ReasoningSelector
          label="Default reasoning / variant"
          value={settings.reasoning}
          model={settings.model}
          models={models}
          runner={settings.runner}
          onChange={(reasoning) => onChange({ ...settings, reasoning })}
        />
      </div>
      <div className="agent-model-status">
        <p className="quiet" role="status">
          {models.loading
            ? "Loading models from the host runner…"
            : models.catalog?.error
              ? `Could not load models: ${models.catalog.error}`
              : `${models.catalog?.models.length ?? 0} models reported by ${settings.runner === "codex" ? "Codex" : "OpenCode"}. Provider access depends on the host's login.`}
        </p>
        <button
          type="button"
          className="text-button"
          disabled={models.loading}
          onClick={models.refresh}
        >
          <Icon kind="refresh" size={16} /> Refresh models
        </button>
      </div>
      <div className="agent-task-policies">
        {(["review", "secretary", "long-document", "permission-generation", "approval"] as const)
          .filter(
            (task) =>
              !["secretary", "permission-generation", "approval"].includes(task) ||
              secretaryEnabled,
          )
          .map((task) => {
            const policy = policies[task],
              label = taskLabels[task];
            let resolved = "",
              resolvedModel = "";
            try {
              const selection = selectAgentModel(
                settings,
                task,
                task === "long-document" ? LONG_DOCUMENT_CHARACTERS : 0,
                models.catalog,
              );
              resolvedModel = selection.model;
              resolved =
                policy.mode === "custom" && !policy.model
                  ? "Choose a model below."
                  : `${selection.model || "Host default"}${selection.reasoning ? ` · ${selection.reasoning}` : ""}`;
            } catch {
              resolved = models.loading
                ? "Checking available models…"
                : `Choose a specific model or Use default: ${policy.mode === "recommended" ? "GPT-6.1 Sol" : "GPT-6 Luna"} could not be selected from this host. No model fallback will be used.`;
            }
            return (
              <section key={task} className="agent-task-policy" aria-label={label.title}>
                <h4>{label.title}</h4>
                <p className="quiet">{label.hint}</p>
                <Field label={`${label.title} policy`}>
                  <select
                    value={policy.mode}
                    onChange={(e) =>
                      changeTask(task, {
                        ...policy,
                        mode: e.target.value as AgentModelPolicy["mode"],
                      })
                    }
                  >
                    <option value="recommended">Recommended (GPT-6.1 Sol)</option>
                    <option value="economy">Automatic economy (GPT-6 Luna)</option>
                    <option value="default">Use default model</option>
                    <option value="custom">Choose a specific model</option>
                  </select>
                </Field>
                {policy.mode === "custom" && (
                  <ModelSelector
                    label={`${label.title} model`}
                    value={policy.model}
                    onChange={(model) => changeTask(task, { ...policy, model })}
                    models={models}
                    runner={settings.runner}
                    required
                  />
                )}
                <ReasoningSelector
                  label={`${label.title} reasoning / variant`}
                  value={policy.reasoning}
                  model={resolvedModel}
                  onChange={(reasoning) => changeTask(task, { ...policy, reasoning })}
                  models={models}
                  runner={settings.runner}
                  automatic={policy.mode === "economy" || policy.mode === "recommended"}
                  useCase={task}
                />
                <p className="agent-policy-resolution">
                  <strong>Uses:</strong> {resolved}
                </p>
              </section>
            );
          })}
      </div>
      <p className="quiet">
        Automatic economy never switches to a more expensive model after a failure. If the
        recommended model is unavailable, choose a specific model for that task. Recommended effort{" "}
        {secretaryEnabled
          ? "favors high for Secretary work and permission reviews, and medium for document reading"
          : "favors medium"}
        , with medium/high and very high (xhigh) as alternatives where supported. Low and max remain
        available as explicit choices. Processing reports record the requested model and reasoning
        setting.
      </p>
    </div>
  );
}
function ModelSelector({
  label,
  value,
  onChange,
  models,
  runner,
  required = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  models: Models;
  runner: string;
  required?: boolean;
}) {
  const entries = models.catalog?.models ?? [],
    unlisted = value && !entries.some((m) => m.id === value);
  return (
    <div className="agent-model-selector">
      <Field label={label}>
        <select value={value} required={required} onChange={(e) => onChange(e.target.value)}>
          <option value="">{required ? "Choose a model" : "Host default"}</option>
          {unlisted && <option value={value}>{value} (current override)</option>}
          {entries.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name === m.id ? m.id : `${m.name} (${m.id})`}
            </option>
          ))}
        </select>
      </Field>
      <details className="agent-model-custom">
        <summary>Use a custom model ID</summary>
        <Field
          label={`${label}: custom ID`}
          hint={
            runner === "opencode"
              ? "Use provider/model for a model configured on this host."
              : "Use a model ID configured on this host."
          }
        >
          <input value={value} onChange={(e) => onChange(e.target.value)} maxLength={200} />
        </Field>
      </details>
    </div>
  );
}
function ReasoningSelector({
  label,
  value,
  model,
  onChange,
  models,
  runner,
  automatic = false,
  useCase,
}: {
  label: string;
  value: string;
  model: string;
  onChange: (value: string) => void;
  models: Models;
  runner: string;
  automatic?: boolean;
  useCase?: AgentUseCase;
}) {
  const listed = models.catalog?.models.find((m) => m.id === model)?.reasoningEfforts;
  const efforts =
    listed ??
    (runner === "codex"
      ? ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"]
      : []);
  const preferred = preferredReasoning(useCase);
  const ordered = [
    ...preferred.filter((e) => efforts.includes(e)),
    ...efforts.filter((e) => !preferred.includes(e)),
  ];
  return (
    <div className="agent-reasoning-selector">
      <Field
        label={label}
        hint={
          listed
            ? "Options reported by the host client for this model."
            : "Supported settings depend on the selected model and client."
        }
      >
        <select value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">
            {automatic ? `Recommended (${preferred.join(" → ")})` : "Recommended / default"}
          </option>
          {value && !efforts.includes(value) && (
            <option value={value}>{value} (current setting)</option>
          )}
          {ordered.map((effort) => (
            <option key={effort} value={effort}>
              {effort === "xhigh" ? "Very high (xhigh)" : effort}
            </option>
          ))}
        </select>
      </Field>
      {runner === "opencode" && (
        <details className="agent-model-custom">
          <summary>Custom runner variant</summary>
          <Field label={`${label}: custom variant`}>
            <input value={value} onChange={(e) => onChange(e.target.value)} maxLength={40} />
          </Field>
        </details>
      )}
    </div>
  );
}
