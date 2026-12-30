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
const DAYS_IN_MONTH = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false;
  const maxDay =
    month === 2 && ((year % 4 === 0 && year % 100 !== 0) || year % 400 === 0)
      ? 29
      : DAYS_IN_MONTH[month]!;
  return day <= maxDay;
}

export function validDate(value: unknown): string {
  const s = text(value, "Date", 10);
  check(
    ISO_DATE_RE.test(s) && isValidCalendarDate(+s.slice(0, 4), +s.slice(5, 7), +s.slice(8, 10)),
    "Use a valid date.",
  );
  return s;
}

/** Exact UTC day number since 1970-01-01 for a validated YYYY-MM-DD date. */
export function dayNumber(date: string): number {
  let y = +date.slice(0, 4);
  const m = +date.slice(5, 7);
  const d = +date.slice(8, 10);
  if (m <= 2) y -= 1;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

const canonicalOrder = new Intl.Collator("en-US");
const canonicalKeyCache = new Map<string, { keys: string[]; tokens: string[] }>();
export function canonical(value: unknown): string {
  if (value === null) return "null";
  const type = typeof value;
  if (type === "string") return JSON.stringify(value);
  if (type === "number") return Number.isFinite(value as number) ? String(value) : "null";
  if (type === "boolean") return value ? "true" : "false";
  if (Array.isArray(value)) {
    const len = value.length;
    if (len === 0) return "[]";
    let out = `[${canonical(value[0])}`;
    for (let i = 1; i < len; i++) out += `,${canonical(value[i])}`;
    return `${out}]`;
  }
  if (type === "object") {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj);
    const len = keys.length;
    if (len === 0) return "{}";
    if (len === 1) {
      const k0 = keys[0]!;
      return `{${JSON.stringify(k0)}:${canonical(obj[k0])}}`;
    }
    let sig = keys[0]!;
    let cacheable = !sig.includes("\0");
    for (let i = 1; i < len && cacheable; i++) {
      const k = keys[i]!;
      if (k.includes("\0")) cacheable = false;
      else sig += `\0${k}`;
    }
    if (cacheable) {
      let cached = canonicalKeyCache.get(sig);
      if (cached === undefined) {
        keys.sort(canonicalOrder.compare);
        const tokens = new Array<string>(len);
        tokens[0] = `{${JSON.stringify(keys[0])}:`;
        for (let i = 1; i < len; i++) tokens[i] = `,${JSON.stringify(keys[i])}:`;
        cached = { keys, tokens };
        if (canonicalKeyCache.size >= 512) canonicalKeyCache.clear();
        canonicalKeyCache.set(sig, cached);
      }
      const { keys: sorted, tokens } = cached;
      let out = tokens[0]! + canonical(obj[sorted[0]!]);
      for (let i = 1; i < len; i++) out += tokens[i]! + canonical(obj[sorted[i]!]);
      return `${out}}`;
    }
    keys.sort(canonicalOrder.compare);
    let out = `{${JSON.stringify(keys[0])}:${canonical(obj[keys[0]!])}`;
    for (let i = 1; i < len; i++) {
      const k = keys[i]!;
      out += `,${JSON.stringify(k)}:${canonical(obj[k])}`;
    }
    return `${out}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function timestamp(value: unknown): string {
  const result = text(value, "Record timestamp", 24);
  check(
    ISO_TIMESTAMP_RE.test(result) &&
      isValidCalendarDate(+result.slice(0, 4), +result.slice(5, 7), +result.slice(8, 10)) &&
      +result.slice(11, 13) <= 23 &&
      +result.slice(14, 16) <= 59 &&
      +result.slice(17, 19) <= 59,
    "Invalid record timestamp.",
  );
  return result;
}
export function signedCents(value: unknown): string {
  const result = text(value, "Amount", 16);
  check(/^(0|-?[1-9]\d{0,13})$/.test(result), "Invalid exact amount.");
  return result;
}
export function exactFields(
  value: unknown,
  keys: readonly string[],
  message: string,
): Record<string, unknown> {
  const v = object(value);
  check(Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k)), message);
  return v;
}
let utf8Encoder: TextEncoder | undefined;
export function utf8Bytes(value: string): Uint8Array<ArrayBuffer> {
  return (utf8Encoder ??= new TextEncoder()).encode(value);
}
export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += bytes[i]!.toString(16).padStart(2, "0");
  return out;
}
export function withinUtf8Bytes(textValue: string, maxBytes: number): boolean {
  if (textValue.length * 3 <= maxBytes) return true;
  if (textValue.length > maxBytes) return false;
  let bytes = 0;
  for (let i = 0; i < textValue.length; i++) {
    const code = textValue.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i++;
    } else bytes += 3;
    if (bytes > maxBytes) return false;
  }
  return true;
}
export function voidedSet(state: { readonly voids: readonly { targetId: string }[] }): Set<string> {
  const set = new Set<string>();
  for (const v of state.voids) set.add(v.targetId);
  return set;
}
