import { check } from "./validation.js";
export function parseMoney(value: string): bigint {
  check(
    typeof value === "string" && /^(0|[1-9]\d{0,11})(\.\d{1,2})?$/.test(value),
    "Enter a USD amount with at most two decimal places, such as 80.00.",
  );
  const [whole = "0", fraction = ""] = value.split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
}
export function decimal(value: string | bigint): string {
  const n = BigInt(value);
  const a = n < 0n ? -n : n;
  return `${n < 0n ? "-" : ""}${a / 100n}.${(a % 100n).toString().padStart(2, "0")}`;
}
export function money(value: string | bigint): string {
  const d = decimal(value);
  const [w = "0", f = "00"] = d.replace("-", "").split(".");
  return `${d.startsWith("-") ? "−" : ""}$${w.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${f}`;
}

export function parseSignedMoney(value: string): bigint {
  const negative = typeof value === "string" && value.startsWith("-");
  const amount = parseMoney(negative ? value.slice(1) : value);
  return negative ? -amount : amount;
}
