export class DomainError extends Error {
  constructor(
    message: string,
    public code: "invalid" | "conflict" = "invalid",
  ) {
    super(message);
    this.name = "DomainError";
  }
}
export function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new DomainError(message);
}
export function object(value: unknown): Record<string, unknown> {
  check(value !== null && typeof value === "object" && !Array.isArray(value), "Expected a record.");
  return value as Record<string, unknown>;
}
export function text(value: unknown, label: string, max = 140, empty = false): string {
  check(
    typeof value === "string" &&
      value.length <= max &&
      !value.includes("\0") &&
      (empty || value.trim().length > 0),
    `${label} is required and must be at most ${max} characters.`,
  );
  return value;
}
export function id(value: unknown): string {
  const s = text(value, "Record ID", 100);
  check(/^[a-zA-Z0-9._:-]+$/.test(s), "Invalid record ID.");
  return s;
}
export function integer(value: unknown, min: number, max: number): number {
  check(
    typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max,
    "Invalid record number.",
  );
  return value;
}
export function cents(value: unknown, positive = false): string {
  const s = text(value, "Amount", 18);
  check(/^(0|[1-9]\d{0,13})$/.test(s) && (!positive || BigInt(s) > 0n), "Invalid exact amount.");
  return s;
}
export function validDate(value: unknown): string {
  const s = text(value, "Date", 10);
  check(/^\d{4}-\d{2}-\d{2}$/.test(s), "Use a valid date.");
  const d = new Date(`${s}T00:00:00Z`);
  check(Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s, "Use a valid date.");
  return s;
}
const canonicalOrder = new Intl.Collator("en-US");
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value)
      .sort(([a], [b]) => canonicalOrder.compare(a, b))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "null";
}

export function timestamp(value: unknown): string {
  const result = text(value, "Record timestamp", 24);
  check(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(result) &&
      Number.isFinite(Date.parse(result)) &&
      new Date(result).toISOString() === result,
    "Invalid record timestamp.",
  );
  return result;
}
export function signedCents(value: unknown): string {
  const result = text(value, "Amount", 16);
  check(/^(0|-?[1-9]\d{0,13})$/.test(result), "Invalid exact amount.");
  return result;
}
