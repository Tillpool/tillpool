import { check, id, object, text, canonical } from "./validation.js";

export interface SecretaryQuestion {
  id: string;
  label: string;
  type: "text" | "date" | "amount" | "choice";
  hint: string;
  options: string[];
}
export function validateSecretaryQuestions(value: unknown): SecretaryQuestion[] {
  check(Array.isArray(value) && value.length <= 6, "Ask at most six questions per message.");
  const questions = value.map((raw): SecretaryQuestion => {
    const v = object(raw);
    const questionId = id(v.id);
    check(
      !Object.hasOwn(Object.prototype, questionId),
      "Use a question ID that is not a reserved object field.",
    );
    check(
      typeof v.type === "string" && ["text", "date", "amount", "choice"].includes(v.type),
      "Choose a supported question type.",
    );
    check(Array.isArray(v.options) && v.options.length <= 6, "Use at most six answer choices.");
    const options = v.options.map((option) => text(option, "Answer choice", 120));
    check(new Set(options).size === options.length, "Use distinct answer choices.");
    check(
      v.type === "choice" ? options.length >= 2 : options.length === 0,
      "Provide choices only for a choice question.",
    );
    return {
      id: questionId,
      label: text(v.label, "Question", 180),
      hint: text(v.hint, "Question hint", 300, true),
      type: v.type as SecretaryQuestion["type"],
      options,
    };
  });
  check(
    new Set(questions.map((q) => q.id)).size === questions.length,
    "Use distinct question IDs.",
  );
  check(canonical(questions) === canonical(value), "Use only supported question fields.");
  return questions;
}
export const SECRETARY_QUESTIONS_SCHEMA = {
  type: "array",
  maxItems: 6,
  items: {
    type: "object",
    additionalProperties: false,
    required: ["id", "label", "type", "hint", "options"],
    properties: {
      id: { type: "string", maxLength: 100 },
      label: { type: "string", maxLength: 180 },
      hint: { type: "string", maxLength: 300 },
      type: { type: "string", enum: ["text", "date", "amount", "choice"] },
      options: { type: "array", maxItems: 6, items: { type: "string", maxLength: 120 } },
    },
  },
};

export function emptySecretaryAnswers(): Record<string, string> {
  return {};
}
export function parseSecretaryAnswers(value: unknown): Record<string, string> {
  const entries = Object.entries(object(value));
  check(entries.length <= 6, "Keep at most six answers per message.");
  return Object.fromEntries(
    entries.map(([key, value]) => [id(key), text(value, "Answer", 2000, true)]),
  );
}
export function secretaryQuestionReply(
  questions: SecretaryQuestion[],
  answers: Record<string, string>,
  instructions: string,
) {
  const answered = questions.filter((q) => answers[q.id]?.trim());
  return [
    answered.length
      ? "My answers to your questions:\n" +
        answered.map((q) => `${q.label}: ${answers[q.id]}`).join("\n")
      : "",
    instructions,
  ]
    .filter((part) => part.trim())
    .join("\n\n");
}
