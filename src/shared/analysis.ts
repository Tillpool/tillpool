import {
  AMOUNT_CALCULATION_SCHEMA,
  resolveAgentEvidence,
  validateAmountCalculation,
  calculatedAmount,
} from "./agent-evidence.js";
import type { ExtractedDocument, ReviewCandidate, ReviewField } from "./document-review.js";
import { defaultModelPolicies } from "./agent-policy.js";
import { parseMoney } from "./money.js";
import { validDate } from "./validation.js";
import type { SecretaryDecision } from "./secretary.js";
export type AgentRunner = "disabled" | "codex" | "opencode";
export const AGENT_USE_CASES = [
  "review",
  "secretary",
  "long-document",
  "permission-generation",
  "approval",
] as const;
export type AgentUseCase = (typeof AGENT_USE_CASES)[number];
export interface AgentModelPolicy {
  mode: "default" | "economy" | "recommended" | "custom";
  model: string;
  reasoning: string;
}
export interface AgentSettings {
  runner: AgentRunner;
  model: string;
  profile: string;
  reasoning: string;
  tasks: Record<AgentUseCase, AgentModelPolicy>;
}
export const defaultAgentSettings = (): AgentSettings => ({
  runner: "disabled",
  model: "",
  profile: "",
  reasoning: "",
  tasks: defaultModelPolicies(),
});
export interface AgentModel {
  id: string;
  name: string;
  reasoningEfforts?: string[];
}
export interface AgentModelSelection {
  useCase: AgentUseCase;
  mode: AgentModelPolicy["mode"];
  model: string;
  reasoning: string;
  sourceCharacters: number;
  explanation: string;
}
export interface AgentStatus {
  settings: AgentSettings;
  executable: string;
  version?: string;
  error?: string;
}
export interface AgentModelCatalog {
  runner: AgentRunner;
  profile: string;
  models: AgentModel[];
  error?: string;
}
export function isAgentModelId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 200 &&
    /^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]*$/.test(value)
  );
}
export interface AgentFindings {
  summary: string;
  questions: string[];
  candidates: ReviewCandidate[];
  secretary?: SecretaryDecision;
}
export interface AnalysisJob {
  id: string;
  itemId: string;
  mode: "extract" | "agent";
  status: "queued" | "running" | "completed" | "failed" | "cancelled" | "interrupted";
  createdAt: string;
  finishedAt?: string;
  stage: string;
  /** Metadata only: this job's source has changed. */
  staleSource?: boolean;
  page?: number;
  pages?: number;
  progress?: number;
  error?: string;
  runner?: string;
  modelSelection?: AgentModelSelection;
  result?: { documents: ExtractedDocument[]; agent?: AgentFindings };
}
const fields: ReviewField[] = [
  "payee",
  "date",
  "amount",
  "gross",
  "fees",
  "withholding",
  "deductions",
  "net",
  "premium",
  "renewal",
];
export const AGENT_RESPONSE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "questions", "candidates"],
  properties: {
    summary: { type: "string" },
    questions: { type: "array", items: { type: "string" } },
    candidates: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "field",
          "value",
          "sourceId",
          "page",
          "line",
          "snippet",
          "uncertainty",
          "calculation",
        ],
        properties: {
          field: { type: "string", enum: fields },
          value: { type: "string" },
          sourceId: { type: "string" },
          page: { type: "integer" },
          line: { type: "integer" },
          snippet: { type: "string" },
          uncertainty: { type: "string" },
          calculation: AMOUNT_CALCULATION_SCHEMA,
        },
      },
    },
  },
};
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Agent response must be a JSON object.");
  return value as Record<string, unknown>;
}
function string(value: unknown, max: number, empty = false): string {
  if (
    typeof value !== "string" ||
    value.length > max ||
    (!empty && !value.trim()) ||
    [...value].some((c) => {
      const code = c.charCodeAt(0);
      return code === 127 || (code < 32 && ![9, 10, 13].includes(code));
    })
  )
    throw new Error("Agent response contains an invalid or oversized field.");
  return value;
}
export function validateAgentSettings(value: unknown): AgentSettings {
  const v = object(value);
  if (!["disabled", "codex", "opencode"].includes(v.runner as string))
    throw new Error("Choose Disabled, Codex or OpenCode.");
  const model = string(v.model, 200, true).trim(),
    profile = string(v.profile, 100, true).trim();
  if (
    (model && !isAgentModelId(model)) ||
    (profile && !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(profile))
  )
    throw new Error("Use a model ID or a simple Codex profile name, without command arguments.");
  const tasks = object(v.tasks);
  if (Object.keys(tasks).some((key) => !AGENT_USE_CASES.includes(key as AgentUseCase)))
    throw new Error("Unknown model use case.");
  const result: AgentSettings = {
    runner: v.runner as AgentRunner,
    model,
    profile,
    reasoning: validateReasoning(v.reasoning),
    tasks: {} as Record<AgentUseCase, AgentModelPolicy>,
  };
  for (const key of AGENT_USE_CASES) {
    const policy = object(tasks[key]);
    if (!["default", "economy", "recommended", "custom"].includes(policy.mode as string))
      throw new Error("Choose a model policy for each use case.");
    const model = string(policy.model, 200, true).trim();
    if ((model && !isAgentModelId(model)) || (policy.mode === "custom" && !model))
      throw new Error("Choose a model for the custom policy.");
    result.tasks[key] = {
      mode: policy.mode as AgentModelPolicy["mode"],
      model,
      reasoning: validateReasoning(policy.reasoning),
    };
  }
  return result;
}
export function validateReasoning(value: unknown): string {
  const effort = string(value, 40, true).trim();
  if (effort && !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(effort))
    throw new Error("Use a reasoning effort or runner variant name without command arguments.");
  return effort;
}
/** Validate every finding against the exact text supplied to the runner; never execute model output. */
export function validateAgentFindings(
  value: unknown,
  sources: ExtractedDocument[],
  provenance: string,
  maxCandidates = 50,
): AgentFindings {
  const v = object(value);
  if (
    Object.keys(v).some((k) => !["summary", "questions", "candidates"].includes(k)) ||
    !Array.isArray(v.questions) ||
    v.questions.length > 10 ||
    !Array.isArray(v.candidates) ||
    v.candidates.length > maxCandidates
  )
    throw new Error("Agent response does not match the findings contract.");
  const summary = string(v.summary, 1500, true),
    questions = v.questions.map((q) => string(q, 500));
  const candidates = v.candidates.map((raw, index): ReviewCandidate => {
    const c = object(raw);
    if (
      Object.keys(c).some(
        (k) =>
          ![
            "field",
            "value",
            "sourceId",
            "page",
            "line",
            "snippet",
            "uncertainty",
            "calculation",
          ].includes(k),
      ) ||
      !fields.includes(c.field as ReviewField)
    )
      throw new Error("Agent returned an unsupported finding.");
    const field = c.field as ReviewField,
      value = string(c.value, field === "payee" ? 140 : 200),
      uncertainty = string(c.uncertainty, 1000, true);
    const source = resolveAgentEvidence(c, sources);
    const calculation =
      c.calculation == null ? undefined : validateAmountCalculation(c.calculation, sources);
    if (calculation && (field !== "amount" || calculatedAmount(calculation) !== value))
      throw new Error("Calculated amount does not match its source-backed arithmetic.");
    if (field === "date" || field === "renewal") validDate(value);
    else if (
      field !== "payee" &&
      (!/^\d{1,12}\.\d{2}$/.test(value) || (parseMoney(value) <= 0n && field !== "fees"))
    )
      throw new Error("Agent returned an invalid positive money amount.");
    return {
      id: `agent-${index}`,
      field,
      value,
      source,
      ...(calculation ? { calculation } : {}),
      uncertainty: `${provenance}. Agent suggestion; verify against the original. ${uncertainty}`,
    };
  });
  return { summary, questions, candidates };
}
