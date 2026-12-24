import type { ExtractedDocument, SourcePointer } from "./document-review.js";
import { check, integer, object, text } from "./validation.js";
import { decimal, parseMoney } from "./money.js";

const normalize = (value: string) => value.normalize("NFKC").replace(/\s+/g, " ").trim();
/** Repair coordinates only when a quote identifies one source location; never repair invented text. */
export function resolveAgentEvidence(value: unknown, sources: ExtractedDocument[]): SourcePointer {
  const v = object(value),
    sourceId = text(v.sourceId, "Evidence source", 200);
  const source = sources.find((s) => s.sourceId === sourceId);
  check(source, "Agent evidence names an unavailable source. Read the item again.");
  const snippet = text(v.snippet, "Evidence quote", 1000);
  const page = integer(v.page, 1, 100000),
    line = integer(v.line, 1, 100000);
  const pages = source.text.split("\f").map((p) => p.split(/\r?\n/));
  const exact = pages[page - 1]?.[line - 1];
  if (exact?.includes(snippet))
    return { sourceId, sourceName: source.sourceName, page, line, snippet };
  const matches: SourcePointer[] = [];
  for (let p = 0; p < pages.length; p++)
    for (let n = 0; n < pages[p]!.length; n++) {
      // A model sometimes joins a short wrapped quote. Retain the actual source bytes.
      for (let count = 1; count <= 4 && n + count <= pages[p]!.length; count++) {
        const actual = pages[p]!.slice(n, n + count).join("\n");
        if (
          count === 1
            ? normalize(actual).includes(normalize(snippet))
            : normalize(actual) === normalize(snippet)
        ) {
          if (!actual.includes(snippet) && actual.length > 2000) continue;
          matches.push({
            sourceId,
            sourceName: source.sourceName,
            page: p + 1,
            line: n + 1,
            snippet: actual.includes(snippet) ? snippet : actual,
          });
          break;
        }
      }
    }
  // Prefer a single-line quote; a larger window containing it is not another occurrence.
  const minimal = matches.filter(
    (m) =>
      !matches.some(
        (other) =>
          other !== m &&
          other.page === m.page &&
          other.line >= m.line &&
          other.line < m.line + m.snippet.split("\n").length &&
          other.snippet.length < m.snippet.length,
      ),
  );
  check(
    minimal.length === 1,
    "Agent evidence could not be uniquely matched to the source. The quote may be paraphrased or repeated; review the original or queue the item again.",
  );
  return minimal[0]!;
}
export interface AmountCalculation {
  operation: "sum" | "difference" | "allocate-tax";
  inputs: { value: string; source: SourcePointer }[];
  explanation: string;
}
export function sourceContainsAmount(snippet: string, value: string): boolean {
  const cents = parseMoney(value);
  for (const match of snippet.matchAll(
    /(?<![\w.,])(?:0|[1-9]\d{0,2}(?:,\d{3}){1,3}|[1-9]\d{0,11})\.\d{2}(?![\w.,])/g,
  )) {
    const prefix = snippet.slice(0, match.index);
    const suffix = snippet.slice(match.index + match[0].length);
    if (/[-−]\s*\$?\s*$|\(\s*\$?\s*$/.test(prefix)) continue;
    if (/^\s*(?:[-−)]|\bCR\b)/i.test(suffix)) continue;
    if (parseMoney(match[0].replaceAll(",", "")) === cents) return true;
  }
  return false;
}

/** An allocation uses [selected pre-tax subtotal, whole order pre-tax subtotal, order tax]. */
export function calculatedAmount(calculation: AmountCalculation): string {
  check(
    ["sum", "difference", "allocate-tax"].includes(calculation.operation),
    "Unsupported amount calculation.",
  );
  text(calculation.explanation, "Calculation explanation", 1000);
  check(
    Array.isArray(calculation.inputs) &&
      calculation.inputs.length >= 2 &&
      calculation.inputs.length <= 20,
    "A calculation needs two to twenty source amounts.",
  );
  const values = calculation.inputs.map((input) => {
    check(
      sourceContainsAmount(input.source.snippet, input.value),
      "Calculation inputs need literal source amounts; do not guess tax or invent totals.",
    );
    return parseMoney(input.value);
  });
  let result: bigint;
  if (calculation.operation === "allocate-tax") {
    check(
      values.length === 3 && values[1]! > 0n && values[0]! <= values[1]!,
      "Tax allocation needs selected subtotal, whole-order subtotal and actual order tax.",
    );
    result = values[0]! + (values[0]! * values[2]! + values[1]! / 2n) / values[1]!;
  } else {
    const keys = calculation.inputs.map((i) =>
      JSON.stringify([i.source.sourceId, i.source.page, i.source.line, i.value]),
    );
    check(
      new Set(keys).size === keys.length,
      "A calculation cannot count the same source amount twice.",
    );
    result = values
      .slice(1)
      .reduce((total, n) => (calculation.operation === "sum" ? total + n : total - n), values[0]!);
  }
  check(result > 0n, "A calculated expense must be positive.");
  const value = decimal(result);
  parseMoney(value);
  return value;
}
export function validateAmountCalculation(
  value: unknown,
  sources?: ExtractedDocument[],
): AmountCalculation {
  const v = object(value);
  check(
    Array.isArray(v.inputs) && v.inputs.length >= 2 && v.inputs.length <= 20,
    "A calculation needs two to twenty source amounts.",
  );
  const calculation: AmountCalculation = {
    operation: v.operation as AmountCalculation["operation"],
    explanation: text(v.explanation, "Calculation explanation", 1000),
    inputs: v.inputs.map((raw) => {
      const input = object(raw);
      const source = sources
        ? resolveAgentEvidence(input, sources)
        : (object(input.source) as unknown as SourcePointer);
      // Persisted evidence is validated as well as model output.
      text(source.sourceId, "Calculation source", 200);
      text(source.sourceName, "Calculation source name", 300);
      integer(source.page, 1, 100000);
      integer(source.line, 1, 100000);
      text(source.snippet, "Calculation evidence", 2000);
      return { value: text(input.value, "Calculation input", 30), source };
    }),
  };
  calculatedAmount(calculation);
  return calculation;
}
const evidenceProperties = {
  sourceId: { type: "string" },
  page: { type: "integer" },
  line: { type: "integer" },
  snippet: { type: "string" },
};
export const AMOUNT_CALCULATION_SCHEMA = {
  anyOf: [
    { type: "null" },
    {
      type: "object",
      additionalProperties: false,
      required: ["operation", "inputs", "explanation"],
      properties: {
        operation: { type: "string", enum: ["sum", "difference", "allocate-tax"] },
        explanation: { type: "string" },
        inputs: {
          type: "array",
          minItems: 2,
          maxItems: 20,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["value", ...Object.keys(evidenceProperties)],
            properties: { value: { type: "string" }, ...evidenceProperties },
          },
        },
      },
    },
  ],
};
