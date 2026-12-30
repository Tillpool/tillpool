import { decimal, parseMoney } from "./money.js";
import type { TaxActivity, TaxYear } from "./tax-finance-core.js";
import { check, object, validDate } from "./validation.js";

function ratio(n: bigint, numerator: bigint, denominator: bigint) {
  const scaled = n * numerator;
  return (scaled + (scaled >= 0n ? denominator / 2n : -(denominator / 2n))) / denominator;
}

export const trustMethods = {
  unknown: "Reporting needs review",
  grantor: "Grantor trust · owner reports rent",
  beneficiary: "Beneficiary · Form 1041 Schedule K-1",
  partial: "Part grantor · separate review",
  fiduciary: "Trust reports the income · separate return",
};
export const trustStatements = {
  unknown: "Awaiting documentation",
  owner: "Grantor or owner statement",
  records: "Reviewed owner records under optional reporting",
  k1: "Schedule K-1 (Form 1041) with rental detail",
  return: "Fiduciary return or mixed statements",
};
export function blankTrust() {
  return {
    method: "unknown" as keyof typeof trustMethods,
    statement: "unknown" as keyof typeof trustStatements,
    from: "",
    through: "",
    share: "",
    secondId: "",
  };
}
export type TrustReporting = ReturnType<typeof blankTrust>;

export function validateTrust(a: TaxActivity, year: TaxYear) {
  const t = a.trust!;
  const record = object(t);
  const keys = Object.keys(blankTrust());
  check(
    Object.keys(record).length === keys.length &&
      keys.every((k) => Object.hasOwn(record, k) && typeof record[k] === "string"),
    "Invalid trust reporting fields.",
  );
  check(
    Object.hasOwn(trustMethods, t.method) && Object.hasOwn(trustStatements, t.statement),
    "Choose a trust reporting method and statement.",
  );
  for (const date of [t.from, t.through]) {
    if (date)
      check(
        validDate(date).startsWith(year.year + "-"),
        "Keep trust reporting dates in this tax year.",
      );
  }
  check(!t.from || !t.through || t.from <= t.through, "Check trust reporting dates.");
  if (t.share) {
    const bps = parseMoney(t.share);
    check(
      t.method === "grantor" && bps > 0n && bps <= 10000n,
      "Enter the primary owner's grantor share above 0% and no more than 100%.",
    );
    if (bps < 10000n) {
      check(
        year.filingStatus === "joint" &&
          t.secondId !== a.personId &&
          year.personIds.includes(t.secondId),
        "Assign the remaining grantor share to the other joint filer.",
      );
      return;
    }
  }
  check(t.secondId === "", "Only split grantor reporting can include a second owner.");
}

export function trustIssues(a: TaxActivity, year: number) {
  const t = a.trust;
  if (!t) return [];
  const problems: string[] = [];
  if (t.method === "grantor") {
    if (!t.share || !["owner", "records"].includes(t.statement))
      problems.push("Confirm the grantor shares and owner reporting evidence.");
  } else if (t.method === "beneficiary") {
    if (t.statement !== "k1")
      problems.push("Confirm the beneficiary's Form 1041 Schedule K-1 and rental detail.");
  } else
    problems.push(
      "Review trust reporting separately. Only full grantor reporting or a documented beneficiary rental item can enter this projection.",
    );
  if (t.from !== year + "-01-01" || t.through !== year + "-12-31")
    problems.push("Changes in trust reporting or incomplete year coverage need separate review.");
  return problems.map((p) => a.name + ": " + p);
}

export function trustSummary(t: TrustReporting, name: (id: string) => string = (id) => id) {
  const split = t.share
    ? " · Primary owner " +
      t.share +
      "%" +
      (t.secondId
        ? " · " + name(t.secondId) + " " + decimal(10000n - parseMoney(t.share)) + "%"
        : "")
    : "";
  return (
    trustMethods[t.method] +
    " · " +
    trustStatements[t.statement] +
    " · " +
    (t.from || "Unknown") +
    " to " +
    (t.through || "unknown") +
    split
  );
}

// A grantor activity holds the entire property's amounts once. Beneficiary
// K-1 amounts have already been allocated by the fiduciary.
export function rentalShares(a: TaxActivity, allowed: bigint, qbi: bigint) {
  const t = a.trust;
  const primary = t?.secondId ? parseMoney(t.share) : 10000n;
  const first = {
    personId: a.personId,
    allowed: ratio(allowed, primary, 10000n),
    qbi: ratio(qbi, primary, 10000n),
  };
  return t?.secondId
    ? [first, { personId: t.secondId, allowed: allowed - first.allowed, qbi: qbi - first.qbi }]
    : [first];
}
