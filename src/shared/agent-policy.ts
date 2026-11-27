import type {
  AgentSettings,
  AgentUseCase,
  AgentModelPolicy,
  AgentModelCatalog,
  AgentModelSelection,
} from "./analysis.js";

export const LONG_DOCUMENT_CHARACTERS = 16000;
export const defaultModelPolicies = (): Record<AgentUseCase, AgentModelPolicy> => ({
  "permission-generation": { mode: "recommended", model: "", reasoning: "" },
  approval: { mode: "recommended", model: "", reasoning: "" },
  review: { mode: "default", model: "", reasoning: "" },
  secretary: { mode: "economy", model: "", reasoning: "" },
  "long-document": { mode: "economy", model: "", reasoning: "" },
});
export function modelUseCase(secretary: boolean, sourceCharacters: number): AgentUseCase {
  return sourceCharacters >= LONG_DOCUMENT_CHARACTERS
    ? "long-document"
    : secretary
      ? "secretary"
      : "review";
}
export function modelPolicy(settings: AgentSettings, useCase: AgentUseCase): AgentModelPolicy {
  return settings.tasks[useCase];
}
export function preferredReasoning(useCase?: AgentUseCase) {
  return ["secretary", "permission-generation", "approval"].includes(useCase ?? "")
    ? ["high", "medium", "xhigh"]
    : ["medium", "high", "xhigh"];
}
function recommendedReasoning(
  settings: AgentSettings,
  model: string,
  useCase: AgentUseCase,
  catalog?: AgentModelCatalog,
) {
  const efforts = catalog?.models.find((m) => m.id === model)?.reasoningEfforts;
  if (efforts) return preferredReasoning(useCase).find((effort) => efforts.includes(effort)) ?? "";
  return settings.runner === "codex" || /(?:^|\/)gpt-6-luna$/.test(model)
    ? preferredReasoning(useCase)[0]!
    : "";
}
/** A named economy recommendation is deliberately bounded; a catalog is not a price list. */
export function selectAgentModel(
  settings: AgentSettings,
  useCase: AgentUseCase,
  sourceCharacters: number,
  catalog?: AgentModelCatalog,
): AgentModelSelection {
  const policy = modelPolicy(settings, useCase);
  if (policy.mode === "default")
    return {
      useCase,
      mode: policy.mode,
      model: settings.model,
      reasoning:
        policy.reasoning ||
        settings.reasoning ||
        recommendedReasoning(settings, settings.model, useCase, catalog),
      sourceCharacters,
      explanation: "Uses the configured default model and reasoning settings.",
    };
  if (policy.mode === "custom")
    return {
      useCase,
      mode: policy.mode,
      model: policy.model,
      reasoning: policy.reasoning || recommendedReasoning(settings, policy.model, useCase, catalog),
      sourceCharacters,
      explanation: "Uses the model assigned to this use case.",
    };
  // Never invent a model ID or silently fall back to an expensive host default.
  // Exact provider-prefixed IDs are preserved, so local/custom models stay selectable.
  const recommended = policy.mode === "recommended";
  const wanted = recommended ? "gpt-6.1-sol" : "gpt-6-luna";
  const candidates = catalog?.models.filter((m) => m.id === wanted || m.id.endsWith("/" + wanted));
  const provider =
    settings.runner === "opencode" && settings.model.includes("/")
      ? settings.model.split("/")[0]
      : undefined;
  const model =
    candidates?.find((m) => provider && m.id.startsWith(provider + "/")) ??
    (candidates?.length === 1
      ? candidates[0]
      : candidates?.find((m) => m.id === "openai/" + wanted));
  if (catalog?.error || !model) {
    if (recommended)
      throw new Error(
        "GPT-6.1 Sol could not be resolved from the host catalog. Choose an available approval/permission model in Settings → Document analysis. No provider call was made.",
      );
    throw new Error(
      "Automatic economy selection could not resolve GPT-6 Luna from the host catalog. Choose an available economy or local model for this use case in Settings → Document analysis, or explicitly choose Use default. No provider call was made.",
    );
  }
  const reasoning = policy.reasoning || recommendedReasoning(settings, model.id, useCase, catalog);
  return {
    useCase,
    mode: policy.mode,
    model: model.id,
    reasoning,
    sourceCharacters,
    explanation: recommended
      ? "Selected GPT-6.1 Sol from the host catalog for permission review."
      : "Selected GPT-6 Luna from the host catalog for economical document processing.",
  };
}
