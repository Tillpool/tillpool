import { trustMethods, trustStatements, type TrustReporting } from "../shared/trust-rentals.js";
import type { TaxYear } from "../shared/tax-finance.js";
import { decimal, parseMoney } from "../shared/money.js";
import { Field } from "./ui.js";
import { External, fields } from "./plan-fields.js";

export function TrustFields({
  trust: t,
  year,
  other,
  change,
}: {
  trust: TrustReporting;
  year: TaxYear;
  other?: { id: string; name: string };
  change: (t: TrustReporting) => void;
}) {
  const { pick, date } = fields(t, (patch) => {
    const next = { ...t, ...patch };
    if (next.method !== "grantor") next.share = "";
    if (patch.method) next.statement = "unknown";
    change(next);
  });
  let share = 0n;
  try {
    if (t.share) share = parseMoney(t.share);
  } catch {
    /* Keep partially typed percentages editable. */
  }
  return (
    <section className="tax-source tax-wide">
      <h3>Trust reporting</h3>
      <p className="tax-caption">
        Check who reports the income using the trust’s tax records. Use an alias and omit trust
        instruments and tax IDs.{" "}
        <External to="https://www.irs.gov/instructions/i1041">Form 1041 reporting rules</External>
      </p>
      <div className="tax-form-grid">
        {pick("method", "Trust reporting method", {
          ...trustMethods,
          grantor: "Grantor · owner reports",
          beneficiary: "Beneficiary K-1",
          partial: "Part grantor",
          fiduciary: "Trust reports income",
        })}
        {pick("statement", "Trust statement reviewed", {
          ...trustStatements,
          owner: "Owner statement",
          records: "Optional owner records",
          k1: "K-1 with rental detail",
          return: "Fiduciary or mixed",
        })}
        {date("from", "Reporting starts this year")}
        {date("through", "Reporting ends this year")}
        <div className="planning-actions tax-wide">
          <button
            type="button"
            className="secondary"
            onClick={() =>
              change({ ...t, from: year.year + "-01-01", through: year.year + "-12-31" })
            }
          >
            Use full tax year
          </button>
        </div>
        {t.method === "grantor" && (
          <>
            <Field
              label="Reporting member’s share (%)"
              hint="Enter the documented percentage, up to two decimal places. Enter 100 for a sole tax owner."
            >
              <input
                value={t.share}
                inputMode="decimal"
                maxLength={6}
                placeholder="%"
                onChange={(e) => change({ ...t, share: e.target.value })}
              />
            </Field>
            <p className="tax-caption">
              {share > 0n && share < 10000n && other
                ? other.name + " reports the remaining " + decimal(10000n - share) + "%. "
                : ""}
              Enter the entire property once. The projection splits allowed income and QBI in these
              proportions. Use separate review for other owners or different allocations.
            </p>
          </>
        )}
      </div>
      <p className="tax-caption">
        {t.method === "beneficiary"
          ? "Select the beneficiary as reporting member. Use one activity per beneficiary rental item. Enter the K-1 amount once, without the trust’s gross rents or a cash distribution."
          : t.method === "grantor"
            ? "Confirm the owner statement or optional reporting records. A revocable title alone cannot establish tax shares."
            : "You can keep property workpapers here. Household totals wait for supported owner or beneficiary reporting."}
      </p>
    </section>
  );
}
