import { useMemo, useState } from "react";
import type { State } from "../shared/domain.js";
import { addDays } from "../shared/forecast.js";
import {
  amount,
  currentPlan,
  plans,
  planYears,
  reconciliation,
  type Coverage,
} from "../shared/household-plan.js";
import { money } from "../shared/money.js";
import { workspaceData } from "../shared/workspace.js";
import {
  awardStates,
  awardUses,
  changeTypes,
  eligibleCost,
  newAward,
  newChange,
  newFund,
  newSupportPlan,
  premiumOptions,
  premiumReviews,
  programs,
  repeats,
  supportHistory,
  supportPeople,
  type SupportPlan,
  type Award,
} from "../shared/support-plan.js";
import {
  defaultTrial,
  premiumPreview,
  projectSupport,
  supportBaseline,
  type Trial,
  type SupportProjection,
  type SupportBaseline,
} from "../shared/support-forecast.js";
import { usePlanDraft } from "./finance-submit.js";
import { External, fields, Metric, months } from "./plan-fields.js";
import { RouteLink } from "./route-link.js";
import type { Route } from "./routes.js";
import { PageTitle, type Submission } from "./ui.js";
import { useToday } from "./use-today.js";
import { CashChart, CashMetrics, CashMonths } from "./support-results.js";
import "./planning.css";
import "./household-plan.css";
import "./support-forecast.css";

type Props = {
  state: State;
  busy: boolean;
  route: Route;
  navigate: (route: Route) => void;
  submit: (command: Submission) => Promise<boolean>;
};
type Editor = {
  p: SupportPlan;
  edit: (patch: Partial<SupportPlan>) => void;
  people: Record<string, string>;
  options: ReturnType<typeof premiumOptions>;
  reviews: ReturnType<typeof premiumReviews>;
  members: Record<string, string>;
  first: string;
  projection: SupportProjection | null;
};
const tabs = [
  ["Outlook", undefined],
  ["Cash changes", "changes"],
  ["Benefits", "benefits"],
  ["Savings", "savings"],
  ["Monthly detail", "months"],
] as const;
const resources: Record<Award["program"], [string, string]> = {
  ssi: ["https://www.ssa.gov/ssi/eligibility", "Check SSI requirements"],
  survivor: ["https://www.ssa.gov/survivor/eligibility", "Check survivor benefits"],
  medicare: [
    "https://www.medicare.gov/basics/costs/help/medicare-savings-programs",
    "Review Medicare savings",
  ],
  health: ["https://mydss.mo.gov/healthcare/apply", "Apply for MO HealthNet"],
  care: [
    "https://dese.mo.gov/childhood/child-care-subsidy/families",
    "Explore child care assistance",
  ],
  respite: [
    "https://health.mo.gov/partners-providers/area-agencies-aging/missouri-senior-resource-line",
    "Find local caregiver assistance",
  ],
  other: ["https://www.healthcare.gov/reporting-changes/", "Report Marketplace changes"],
};
function update<T>(rows: T[], current: T, change: Partial<T>) {
  return rows.map((row) => (row === current ? { ...current, ...change } : row));
}
function attempt<T>(fn: () => T) {
  try {
    return { value: fn(), error: "" };
  } catch (e) {
    return { value: null, error: e instanceof Error ? e.message : "Check forecast inputs." };
  }
}
function baselineStart(asOf: string) {
  return attempt(() => addDays(asOf, 1)).value ?? "";
}

function ScheduleLine({
  projection,
  id,
  premium = false,
}: {
  projection: SupportProjection | null;
  id: string;
  premium?: boolean;
}) {
  const row = projection?.schedules.get(id);
  if (!row || !projection) return null;
  if (!row.count)
    return (
      <p className="hp-warn" role="status">
        No {premium ? "premium payments" : "dates"} in this forecast. Only dates after{" "}
        {projection.asOf} through {projection.end} count.{" "}
        {premium
          ? "Check the due day and saved coverage period."
          : "Check the dates and repeat interval."}
      </p>
    );
  return (
    <div className="sf-schedule">
      <b>{money(row.total)} scheduled</b>
      <span>
        {row.count === 1
          ? "Once on " + row.first
          : row.count + " dates · " + row.first + " to " + row.last}
      </span>
      {row.offset > 0n && <span>Benefits {money(row.offset)}</span>}
      {row.draw > 0n && <span>Outside savings {money(row.draw)}</span>}
      {row.offset + row.draw > 0n && (
        <b>Household pays {money(row.total - row.offset - row.draw)}</b>
      )}
    </div>
  );
}

function premiumPeriodLabel(year: number, row: Coverage) {
  const start = months[row.from];
  return (row.from === row.through ? start : start + "–" + months[row.through]) + " " + year;
}

function premiumPrice(row: Coverage) {
  const price = amount(row.paid);
  return price === null ? "Payment missing" : money(price) + " per month";
}

function premiumOwner({ people, members }: Editor, row: Coverage, group: string | undefined) {
  if (group) return people[group];
  return [members[row.person], "Shared household"].filter(Boolean).join(" · ");
}

function LinkedPremium({
  editor,
  review,
  used,
}: {
  editor: Editor;
  review: Editor["reviews"][number];
  used: boolean;
}) {
  const { p, edit, projection } = editor;
  const { link, old, option, person, status } = review;
  const patch = (change: Partial<typeof link>) =>
    edit({ premiums: update(p.premiums, link, change) });
  const { input } = fields(link, patch);
  function describe(row: Coverage, group: string | undefined) {
    return [
      row.label !== old?.label && row.label,
      plans[row.kind],
      premiumOwner(editor, row, group),
    ]
      .filter(Boolean)
      .join(" · ");
  }
  return (
    <div className="hp-row sf-premium">
      <div className="planning-heading">
        <b>
          {link.year} · {old?.label ?? "Unavailable coverage"}
        </b>
        <button
          className="text-button"
          disabled={used}
          onClick={() => edit({ premiums: p.premiums.filter((r) => r !== link) })}
        >
          Unlink premium
        </button>
      </div>
      <div className="hp-grid">
        {old && (
          <Metric
            name={(status === "current" ? "" : "Linked · ") + premiumPeriodLabel(link.year, old)}
            value={premiumPrice(old)}
            hint={describe(old, person)}
          />
        )}
        {status !== "current" && option && (
          <Metric
            name={"Now saved · " + premiumPeriodLabel(link.year, option.row)}
            value={premiumPrice(option.row)}
            hint={describe(option.row, option.person)}
          />
        )}
        {input("day", "Monthly due day", "1–31, limited to the last day of each month.", "age")}
      </div>
      {status !== "current" && (
        <>
          <p className="hp-warn">
            {status === "changed"
              ? "Coverage changed. Updating keeps the due day" +
                (used ? " and linked benefits." : ".")
              : status === "reassigned"
                ? "The person on this policy changed. Unlink it and choose the correct coverage again."
                : status === "incomplete"
                  ? "Check the monthly payment, duplicate people and overlapping coverage in Household planner."
                  : "This enrollment is unavailable. Restore the coverage or unlink this premium."}
          </p>
          <div className="planning-actions">
            {status === "changed" && option && (
              <button className="secondary" onClick={() => patch({ version: option.version })}>
                Use updated premium
              </button>
            )}
            <RouteLink
              route={{ page: "household-plan", year: String(link.year), planSection: "coverage" }}
            >
              Open {link.year} coverage
            </RouteLink>
          </div>
        </>
      )}
      <ScheduleLine projection={projection} id={link.key} premium />
      {used && (
        <small>
          To unlink, change the cost or select Track only in{" "}
          <RouteLink route={{ page: "support-forecast", supportTab: "benefits" }}>
            Linked benefits
          </RouteLink>
          .
        </small>
      )}
    </div>
  );
}

function PremiumTiming({
  option,
  base,
}: {
  option: Editor["options"][number];
  base: SupportBaseline | null;
}) {
  if (!base || !option.ready) return null;
  const preview = premiumPreview(option, base);
  return (
    <small>
      {preview.count
        ? "First payment " + preview.first + " if due on day 1"
        : preview.end <= base.asOf
          ? "Coverage ended by the balance date. No payments in this forecast."
          : preview.start > base.end
            ? "Coverage begins after this forecast ends."
            : "No payments on day 1 remain. Check the due day after linking."}
    </small>
  );
}

function Changes({
  editor,
  state,
  base,
}: {
  editor: Editor;
  state: State;
  base: SupportBaseline | null;
}) {
  const { p, edit, people, options, first, projection } = editor;
  const used = new Set(p.awards.filter((a) => a.use === "offset").map((a) => a.target));
  return (
    <>
      <div className="hp-intro">
        <div>
          <h2>Changes to household cash</h2>
          <p>
            Enter only amounts missing from the base. Include take-home changes, one-time costs or
            the cash you expect to bring home from work.
          </p>
        </div>
        <button
          className="primary"
          onClick={() => edit({ changes: [newChange(crypto.randomUUID(), first), ...p.changes] })}
        >
          + Add change
        </button>
      </div>
      {p.changes.map((c, i) => {
        const { input, date, pick } = fields(c, (patch) =>
          edit({
            changes: update(p.changes, c, {
              ...patch,
              ...(patch.frequency === "once" ? { end: "" } : {}),
            }),
          }),
        );
        return (
          <section className="panel" key={c.key}>
            <div className="planning-heading">
              <h2>{c.label || changeTypes[c.kind]}</h2>
              <button
                className="text-button"
                disabled={used.has(c.key)}
                aria-label={"Remove change " + (i + 1)}
                onClick={() => edit({ changes: p.changes.filter((r) => r !== c) })}
              >
                Remove
              </button>
            </div>
            {used.has(c.key) && (
              <small>
                Linked to a benefit. Remove the link under Benefits before removing this change.
              </small>
            )}
            <div className="hp-grid">
              {pick("kind", "Type of change", changeTypes)}
              {pick("person", "For whom", people)}
              {input("label", "Short label", "Optional. Leave out private details.", "short")}
              {input(
                "amount",
                "Amount each time",
                "Use a positive amount. The type sets the direction.",
              )}
              {pick("frequency", "Repeat", repeats)}
              {date("start", "First date")}
              {c.frequency !== "once" && date("end", "Last date", "Optional, inclusive.")}
            </div>
            {c.kind === "tax" || c.kind === "reserve" ? (
              <p>
                New set-asides reduce available cash without moving money. Tax payments use these
                set-asides first. Keep amounts already protected by goals separate.
              </p>
            ) : c.kind === "lost" ? (
              <p>Use only for a reduction to income already in the base or added here.</p>
            ) : null}
            {c.kind === "premium" && (
              <small>
                Check for the same payment in payroll, recurring bills and linked premiums.
              </small>
            )}
            <ScheduleLine projection={projection} id={c.key} />
          </section>
        );
      })}
      <section className="panel">
        <div className="planning-heading">
          <h2>Insurance and tax reserves</h2>
          <RouteLink route={{ page: "household-plan", planSection: "coverage" }}>
            Review coverage
          </RouteLink>
        </div>
        <p>
          Include an enrolled premium only if paid from household cash outside payroll and other
          scheduled spending. Check the due day and partial months. Coverage ends with the saved
          period. Save changes in Household planner before linking them here.
        </p>
        {base &&
          planYears
            .filter(
              (year) =>
                year > Number(base.asOf.slice(0, 4)) && year <= Number(base.end.slice(0, 4)),
            )
            .map((year) => (
              <p key={year}>
                Premiums do not renew automatically.{" "}
                <RouteLink
                  route={{ page: "household-plan", year: String(year), planSection: "coverage" }}
                >
                  Review {year} coverage
                </RouteLink>
              </p>
            ))}
        {editor.reviews.map((review) => (
          <LinkedPremium
            key={review.link.key}
            editor={editor}
            review={review}
            used={used.has(review.link.key)}
          />
        ))}
        {options
          .filter((o) => !p.premiums.some((l) => l.year === o.year && l.policy === o.policy))
          .map((o) => (
            <div className="hp-line" key={o.year + "/" + o.policy}>
              <span>
                {o.row.label} · {premiumPeriodLabel(o.year, o.row)}
                <small>
                  {plans[o.row.kind]} · {premiumOwner(editor, o.row, o.person)}
                </small>
                <small>
                  {o.ready
                    ? premiumPrice(o.row)
                    : "Review missing premiums, duplicate people or overlapping Marketplace periods."}
                </small>
                <PremiumTiming option={o} base={base} />
              </span>
              <button
                className="secondary"
                disabled={!o.ready}
                onClick={() =>
                  edit({
                    premiums: [
                      ...p.premiums,
                      {
                        key: crypto.randomUUID(),
                        year: o.year,
                        version: o.version,
                        policy: o.policy,
                        day: "1",
                      },
                    ],
                  })
                }
              >
                Include premium
              </button>
            </div>
          ))}
        {!options.length && <small>No enrolled premiums saved in Household planner.</small>}
        {planYears.map((y) => {
          const annual = currentPlan(state, y)?.plan;
          if (!annual) return null;
          const r = reconciliation(annual);
          if (!r.count && !r.review) return null;
          return (
            <p key={y} className="hp-warn">
              {y} Marketplace review ·{" "}
              {r.review ??
                (r.excess === null
                  ? "Check periods and reviewed credit amounts."
                  : r.excess > 0n
                    ? money(r.excess) +
                      " in possible excess advance credit. Consider a separate tax set-aside."
                    : "No positive excess in the reviewed amounts.")}{" "}
              No payment or refund is added automatically.
            </p>
          );
        })}
      </section>
    </>
  );
}

function BenefitEffect({
  award,
  projection,
  comparison,
}: {
  award: Award;
  projection: SupportProjection | null;
  comparison: SupportProjection | null;
}) {
  if (award.use === "track" || award.status === "checking" || award.status === "closed")
    return <p>This record has no cash effect.</p>;
  const pending = award.status === "applied";
  const plan = projection?.benefitUse.get(award.key);
  const trial = comparison?.benefitUse.get(award.key);
  const different =
    plan?.total !== trial?.total ||
    plan?.count !== trial?.count ||
    plan?.first !== trial?.first ||
    plan?.last !== trial?.last;
  const cash = award.use === "cash";
  function effect(label: string, usage: typeof plan) {
    if (!usage) return null;
    if (!usage.count) {
      return (
        <p className="hp-warn">
          {label} ·{" "}
          {cash
            ? "No deposits in this forecast. Check the payment dates."
            : usage.bills
              ? "No cost left to reduce. Check the bill amount and other benefits."
              : "No matching bills during this period. Check the benefit dates and the linked cost."}
        </p>
      );
    }
    const unit = cash ? "deposits" : "bills";
    return (
      <div className="sf-schedule">
        <b>
          {label} · {money(usage.total)} {cash ? "in deposits" : "toward bills"}
        </b>
        <span>
          {usage.count === 1
            ? "Once on " + usage.first
            : usage.count + " " + unit + " · " + usage.first + " to " + usage.last}
        </span>
      </div>
    );
  }
  return (
    <>
      {pending && <p>Excluded from the plan. Use What if to model approval.</p>}
      {effect("Plan", plan)}
      {comparison &&
        different &&
        (trial ? effect("What if", trial) : <p>What if · Excluded from this comparison.</p>)}
    </>
  );
}

function Benefits({
  p,
  edit,
  people,
  reviews,
  projection,
  comparison,
}: Editor & {
  comparison: SupportProjection | null;
}) {
  const today = useToday();
  const costs = [
    ...p.changes.map((c, i) => {
      const value = amount(c.amount);
      return {
        key: c.key,
        person: c.person,
        eligible: eligibleCost(c.kind),
        label: [
          c.label || changeTypes[c.kind],
          c.start,
          value === null ? "Check amount" : money(value),
          "Change " + (i + 1),
        ].join(" · "),
      };
    }),
    ...reviews.map(({ link, person, old, status }, i) => ({
      key: link.key,
      person,
      eligible: status === "current",
      label: old
        ? [
            old.label,
            premiumPeriodLabel(link.year, old),
            premiumPrice(old),
            "Premium " + (i + 1),
          ].join(" · ")
        : "Unavailable premium",
    })),
  ];
  return (
    <>
      <div className="hp-intro">
        <div>
          <h2>Applications and awards</h2>
          <p>
            Only approved amounts enter the plan. Use Track only for uncertain payments, benefits
            retained by another person and amounts already in the base. Reductions on the same bill
            apply in the order shown.
          </p>
        </div>
        <button
          className="primary"
          onClick={() => edit({ awards: [newAward(crypto.randomUUID()), ...p.awards] })}
        >
          + Add benefit
        </button>
      </div>
      {p.awards.map((a) => {
        const patchAward = (patch: Partial<Award>) => {
          const next = { ...a, ...patch };
          if (next.person !== a.person || next.use !== "offset") next.target = "";
          edit({ awards: update(p.awards, a, next) });
        };
        const { input, date, pick } = fields(a, patchAward);
        const [link, title] = resources[a.program];
        const eligible = costs.filter((c) => c.eligible && c.person === a.person);
        const selected = eligible.find((c) => c.key === a.target);
        const unavailable =
          a.use === "offset" && a.target && !selected
            ? (costs.find((c) => c.key === a.target)?.label ?? "Unavailable cost")
            : "";
        return (
          <section className="panel" key={a.key}>
            <div className="planning-heading">
              <h2>{programs[a.program]}</h2>
              <button
                className="text-button"
                onClick={() => edit({ awards: p.awards.filter((r) => r !== a) })}
              >
                Remove benefit
              </button>
            </div>
            <div className="hp-grid">
              {pick("program", "Program", programs)}
              {pick("person", "Recipient", people)}
              {pick("status", "Application status", awardStates)}
              {date(
                "review",
                "Review or renewal",
                "Optional. Shows a neutral household reminder until cleared or closed.",
              )}
              {pick("use", "Effect on cash", awardUses)}
              {a.use === "offset" &&
                pick(
                  "target",
                  "Cost to reduce",
                  {
                    "": "Choose a cost",
                    ...(unavailable ? { [a.target]: "Review · " + unavailable } : {}),
                    ...Object.fromEntries(eligible.map((c) => [c.key, c.label])),
                  },
                  selected?.label ??
                    (eligible.length
                      ? "Only costs for this recipient."
                      : "Add a matching care, living, premium or support cost first."),
                )}
              {input(
                "amount",
                a.use === "offset" ? "Monthly reduction limit" : "Monthly benefit",
                a.use === "track"
                  ? "Optional, for reference only."
                  : a.use === "cash"
                    ? "Only new money reaching your household bank."
                    : "Unused aid stays out of cash.",
              )}
              {date(
                "start",
                a.use === "cash" ? "First deposit" : "Effective from",
                a.use === "cash"
                  ? "Repeats monthly on this day."
                  : "Include eligible bills from this date.",
              )}
              {date("end", "Through date", "Optional, inclusive.")}
            </div>
            {unavailable && (
              <p className="hp-warn">
                Review the linked cost · {unavailable}.{" "}
                <RouteLink route={{ page: "support-forecast", supportTab: "changes" }}>
                  Check cash changes
                </RouteLink>
                , choose another cost for this recipient or select Track only.
              </p>
            )}
            {a.review && a.review <= today && a.status !== "closed" && (
              <p className="hp-warn">
                Review due {a.review}. Update or clear this date after review.
              </p>
            )}
            <BenefitEffect award={a} projection={projection} comparison={comparison} />
            <External to={link}>{title}</External>
          </section>
        );
      })}
      <section className="panel hp-help">
        <h2>Missouri resources</h2>
        <p>
          Check program terms before entering an award. Track payments separately from tax claims.
          Keep identifiers and private documents outside this shared plan.
        </p>
        <div className="planning-actions">
          {Object.values(resources).map(([link, title]) => (
            <External key={link} to={link}>
              {title}
            </External>
          ))}
        </div>
      </section>
    </>
  );
}
function Savings({ p, edit, people, first, projection }: Editor) {
  const available = Object.keys(people).filter((key) => !p.funds.some((f) => f.person === key));
  return (
    <>
      <div className="hp-intro">
        <div>
          <h2>Outside savings</h2>
          <p>
            Estimate what a person can pay directly toward their own costs. Use only savings outside
            household bank balances. Enter the balance as of {p.asOf}.
          </p>
        </div>
        <button
          className="primary"
          disabled={!available.length}
          onClick={() =>
            edit({
              funds: [
                { ...newFund(crypto.randomUUID(), first), person: available[0]! },
                ...p.funds,
              ],
            })
          }
        >
          + Add savings
        </button>
      </div>
      {p.funds.map((f) => {
        const { input, pick, date } = fields(f, (patch) =>
          edit({ funds: update(p.funds, f, patch) }),
        );
        const projected = projection?.funds.find((t) => t.key === f.key);
        return (
          <section className="panel" key={f.key}>
            <div className="planning-heading">
              <h2>{people[f.person] || "Savings"}</h2>
              <button
                className="text-button"
                onClick={() => edit({ funds: p.funds.filter((t) => t !== f) })}
              >
                Remove savings
              </button>
            </div>
            <div className="hp-grid">
              {pick("person", "Costs covered", people)}
              {input("balance", "Savings balance")}
              {input("floor", "Protected amount", "Your own planning minimum.")}
              {input("limit", "Monthly spending limit")}
              {date("start", "Available from")}
              {date("end", "Available through", "Optional, inclusive.")}
            </div>
            {projected && (
              <div className="hp-totals">
                <Metric name="Savings used" value={money(projected.used)} />
                <Metric
                  name="Remaining balance"
                  value={money(projected.remaining)}
                  hint={money(projected.remaining - projected.protected) + " above minimum"}
                />
                <Metric
                  name="Protected amount reached"
                  value={
                    projected.exhausted === p.asOf
                      ? "At start"
                      : projected.exhausted || "Not reached"
                  }
                />
              </div>
            )}
          </section>
        );
      })}
      <section className="panel">
        <h2>How savings are used</h2>
        <p>
          Each month, approved cost reductions apply first. Savings cover remaining care, living,
          premium and support costs for the selected person in date order, up to the limit. Shared
          savings apply only to shared costs. Household cash covers the rest.
        </p>
        <p>
          Choose one balance per person. Recheck balances when changing the forecast date. This
          model assumes no interest or new deposits. A protected amount does not establish
          eligibility for assistance.
        </p>
        <RouteLink route={{ page: "household-plan", planSection: "people" }}>
          Manage people in Household planner
        </RouteLink>
      </section>
    </>
  );
}
function BaseDetails({
  editor,
  base,
  today,
}: {
  editor: Editor;
  base: SupportBaseline | null;
  today: string;
}) {
  const { p, edit } = editor;
  const { pick, date, input } = fields(p, edit);
  return (
    <details className="panel hp-detail sf-settings">
      <summary>
        Base cash and timing · {p.asOf || "Set balance date"}
        {base && " to " + base.end}
      </summary>
      <p>
        Starts after the balance date. Includes the rest of that month and the full months selected
        below. Review timing and external savings whenever you move the date.
      </p>
      <div className="hp-grid">
        {date("asOf", "Balances through")}
        {input("months", "Months ahead", "1–60 full months.", "age")}
        {input(
          "buffer",
          "Minimum available cash",
          "Extra cash to protect after goal and tax reserves.",
        )}
        {pick(
          "scenario",
          "Base scenario",
          {
            base: "Base only",
            optimistic: "Base + optimistic",
            conservative: "Base + conservative",
          },
          "Includes matching manual forecast events.",
        )}
        {pick(
          "account",
          "Check a funding bank",
          {
            "": "Household totals only",
            ...Object.fromEntries((base?.accounts ?? []).map((a) => [a.accountId, a.name])),
          },
          "Assume new cash changes use one bank.",
        )}
      </div>
      <div className="planning-actions">
        <button
          className="secondary"
          disabled={p.asOf === today}
          onClick={() => edit({ asOf: today })}
        >
          Use today's balances
        </button>
        <RouteLink route={{ page: "forecast" }}>Cash forecast &amp; goals</RouteLink>
        <RouteLink route={{ page: "recurring" }}>Recurring payments</RouteLink>
      </div>
      {base && (
        <>
          <div className="hp-totals">
            <Metric name="Household bank cash" value={money(base.starting)} />
            <Metric name="Active goal reserves" value={money(base.reserved)} />
            <Metric
              name="Scheduled change"
              value={money(base.available + base.reserved - base.starting)}
            />
            <Metric name="Base ending available" value={money(base.available)} />
          </div>
          <p>
            Uses current household bank entries, scheduled bank payments and manual estimates for
            this window. Business balances, card purchases, AGI and annual support estimates stay
            separate. Check for duplicate bills before adding changes. Temporary exclusions on other
            pages do not carry over.
          </p>
          {base.overdue.length > 0 && (
            <details className="hp-detail">
              <summary>
                Due on or before the balance date · excluded ({base.overdue.length})
              </summary>
              {base.overdue.map((e, i) => (
                <div className="hp-line" key={i}>
                  <span>
                    {e.date} · {e.name}
                  </span>
                  <b>{money(e.cents)}</b>
                </div>
              ))}
            </details>
          )}
          <details className="hp-detail">
            <summary>Included base activity ({base.events.length})</summary>
            {base.events.map((e, i) => (
              <div className="hp-line" key={i}>
                <span>
                  {e.date} · {e.name} · {e.source}
                </span>
                <b>{money(e.cents)}</b>
              </div>
            ))}
          </details>
        </>
      )}
    </details>
  );
}
function WhatIf({
  trial,
  setTrial,
  people,
  projection,
  comparison,
  error,
}: {
  trial: Trial;
  setTrial: (t: Trial) => void;
  people: Record<string, string>;
  projection: SupportProjection | null;
  comparison: SupportProjection | null;
  error: string;
}) {
  const patch = (next: Partial<Trial>) => setTrial({ ...trial, ...next });
  const { input, pick, date } = fields(trial, patch);
  return (
    <details className="panel hp-detail sf-settings">
      <summary>
        What if · Compare scenarios
        {comparison && " · " + money(comparison.available) + " at close"}
      </summary>
      <p>
        Trials are temporary. They change only the comparison line. The saved plan and exports
        always exclude pending awards.
      </p>
      <div className="hp-grid">
        {pick(
          "benefits",
          "Benefit scenario",
          {
            approved: "Approved only",
            pending: "If applications are approved",
            none: "No benefits",
          },
          "Applications need amounts, dates and a cash effect.",
        )}
        {trial.benefits === "pending" &&
          date(
            "approvalDate",
            "Assume approval from",
            "Optional. Skip earlier payments and reductions without back pay.",
          )}
        {input("extraCost", "Extra monthly cost", "Added on the first of each full month.")}
        <label className="check-row">
          <input
            type="checkbox"
            checked={trial.withoutSavings}
            onChange={(e) => patch({ withoutSavings: e.target.checked })}
          />
          Assume no outside savings
        </label>
      </div>
      {Object.keys(people).length > 1 && (
        <>
          <h3>Leave out changes for</h3>
          <div className="planning-actions">
            {Object.entries(people)
              .filter(([key]) => key)
              .map(([key, label]) => (
                <label key={key} className="check-row">
                  <input
                    type="checkbox"
                    checked={trial.excluded.includes(key)}
                    onChange={(e) =>
                      patch({
                        excluded: e.target.checked
                          ? [...trial.excluded, key]
                          : trial.excluded.filter((k) => k !== key),
                      })
                    }
                  />
                  {label}
                </label>
              ))}
          </div>
          <small>Shared changes and all existing base activity stay in both forecasts.</small>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {comparison && projection && (
        <div className="hp-totals">
          <Metric name="What if · ending" value={money(comparison.available)} />
          <Metric
            name="Difference from plan"
            value={money(comparison.available - projection.available)}
          />
          <Metric name="Lowest available" value={money(comparison.low)} hint={comparison.lowDate} />
          <Metric name="Extra cash needed" value={money(comparison.needed)} />
        </div>
      )}
      <button className="secondary" onClick={() => setTrial(defaultTrial)}>
        Reset trial
      </button>
    </details>
  );
}

function SavedForecastVersion({ label, plan }: { label: string; plan: SupportPlan }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="hp-detail" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{label}</summary>
      {open && <pre>{JSON.stringify(plan, null, 2)}</pre>}
    </details>
  );
}

export function SupportForecastPage({ state, route, submit, navigate, busy }: Props) {
  const today = useToday();
  const history = useMemo(() => supportHistory(state), [state]);
  const saved = history.at(-1);
  const [trial, setTrial] = useState(defaultTrial);
  const { draft, setDraft, save, message } = usePlanDraft("support-forecast", state, submit, saved);
  const p = useMemo(
    () =>
      draft ?? (saved ? { ...saved.plan, beforeVersion: saved.version } : newSupportPlan(today)),
    [draft, saved, today],
  );
  const edit = (patch: Partial<SupportPlan>) => setDraft({ ...p, ...patch });
  const first = baselineStart(p.asOf);
  const people = useMemo(
    () => ({
      "": "Shared household",
      ...Object.fromEntries(
        [...supportPeople(state)].map(([key, d]) => [
          key,
          d.name + (d.archived ? " (archived)" : ""),
        ]),
      ),
    }),
    [state],
  );
  const options = useMemo(() => premiumOptions(state), [state]);
  const reviews = useMemo(
    () => premiumReviews(state, p.premiums, options),
    [state, p.premiums, options],
  );
  const members = useMemo(
    () => Object.fromEntries(workspaceData(state).people.map((m) => [m.id, m.name])),
    [state],
  );
  const baseline = useMemo(
    () => attempt(() => supportBaseline(state, p.asOf, p.months, p.scenario)),
    [state, p.asOf, p.months, p.scenario],
  );
  const base = baseline.value;
  const result = useMemo(
    () =>
      base
        ? attempt(() => projectSupport(state, p, defaultTrial, base))
        : { value: null, error: baseline.error },
    [state, p, base, baseline.error],
  );
  const projection = result.value;
  const outside = useMemo(
    () => (projection ? [...projection.schedules.values()].filter((s) => !s.count) : []),
    [projection],
  );
  const active =
    trial.excluded.length ||
    trial.benefits !== "approved" ||
    trial.withoutSavings ||
    trial.extraCost !== "0";
  const alt = useMemo(
    () =>
      base && projection && active
        ? attempt(() => projectSupport(state, p, trial, base))
        : { value: null, error: "" },
    [state, p, trial, base, projection, active],
  );
  const comparison = alt.value;
  const editor = { p, edit, people, options, reviews, members, first, projection };
  const stale = p.beforeVersion !== (saved?.version ?? null);
  const error = stale
    ? "A newer forecast was saved. Review saved versions before discarding the draft."
    : result.error;
  async function persist() {
    if (!draft || error) return;
    if (await save(draft)) setDraft(null);
  }
  return (
    <div className="planning-page hp sf">
      <div className="page-heading planning-heading">
        <div>
          <PageTitle page="support-forecast">Support forecast</PageTitle>
          <p>See how care, benefits and savings affect household cash.</p>
        </div>
        <RouteLink route={{ page: "household-plan" }}>Household planner</RouteLink>
      </div>
      <fieldset disabled={busy} className="hp-fields">
        <nav className="hp-tabs" aria-label="Support forecast sections">
          {tabs.map(([name, tab]) => (
            <RouteLink
              key={name}
              navigate={navigate}
              route={{ page: "support-forecast", supportTab: tab }}
              current={route.supportTab === tab}
            >
              {name}
            </RouteLink>
          ))}
        </nav>
        {!projection && (
          <div className="sf-invalid">
            <b>Forecast paused</b>
            <span>{error}</span>
            {route.supportTab !== "changes" && reviews.some((r) => r.status !== "current") && (
              <RouteLink route={{ page: "support-forecast", supportTab: "changes" }}>
                Review linked premiums
              </RouteLink>
            )}
          </div>
        )}
        {projection &&
          route.supportTab !== "benefits" &&
          [...projection.benefitUse.values()].some((u) => !u.count) && (
            <p className="hp-warn">
              Some approved benefits have no effect in this forecast.{" "}
              <RouteLink route={{ page: "support-forecast", supportTab: "benefits" }}>
                Check benefit dates and costs
              </RouteLink>
            </p>
          )}
        {outside.length > 0 && route.supportTab !== "changes" && (
          <p className="hp-warn">
            No dates in this forecast for {outside.map((s) => s.name).join(", ")}.{" "}
            <RouteLink route={{ page: "support-forecast", supportTab: "changes" }}>
              Check cash changes
            </RouteLink>
          </p>
        )}
        {!route.supportTab ? (
          <>
            <div className="sf-tools">
              <BaseDetails editor={editor} base={base} today={today} />
              <WhatIf
                trial={trial}
                setTrial={setTrial}
                people={people}
                projection={projection}
                comparison={comparison}
                error={alt.error}
              />
            </div>
            {p.asOf !== today && (
              <small className="sf-date-note">
                Using balances through {p.asOf}. Review the base date and any outside balances
                before relying on this forecast.
              </small>
            )}
            {base && projection && (
              <CashChart people={people} base={base} result={projection} comparison={comparison} />
            )}
            {base && !base.events.length && (
              <small className="sf-date-note">
                No upcoming base cash flows. Add recurring income and bills or enter changes below.
              </small>
            )}
            {base && base.overdue.length > 0 && (
              <small className="sf-date-note">
                {base.overdue.length} past or due items excluded. Check Base cash and timing for
                schedules that need advancing.
              </small>
            )}
            {p.changes.length === 0 &&
              p.awards.length === 0 &&
              p.funds.length === 0 &&
              !p.premiums.length && (
                <div className="hp-intro panel">
                  <div>
                    <h2>Start with one expense</h2>
                    <p>
                      Enter a new cost, then add assistance or savings to see your share. Use
                      aliases. Your workspace retains saved inputs in its history.
                    </p>
                  </div>
                  <RouteLink
                    route={{ page: "support-forecast", supportTab: "changes" }}
                    navigate={navigate}
                  >
                    Set up cash changes
                  </RouteLink>
                </div>
              )}
          </>
        ) : (
          <>
            {base && projection && (
              <section className="panel sf-totals">
                <CashMetrics base={base} result={projection} />
              </section>
            )}
            {route.supportTab === "benefits" ? (
              <Benefits {...editor} comparison={comparison} />
            ) : route.supportTab === "savings" ? (
              <Savings {...editor} />
            ) : route.supportTab === "months" ? (
              base && projection ? (
                <CashMonths
                  base={base}
                  result={projection}
                  comparison={comparison}
                  people={people}
                />
              ) : (
                <p>Resolve the forecast inputs to see monthly detail.</p>
              )
            ) : (
              <Changes editor={editor} state={state} base={base} />
            )}
          </>
        )}
        {projection && projection.possibleDuplicates.length > 0 && (
          <details className="panel hp-detail sf-duplicate">
            <summary>Check possible duplicates ({projection.possibleDuplicates.length})</summary>
            <p>
              These entries have the same date and amount. Both are counted. Check base payments and
              linked premiums before removing a change or setting duplicate assistance to Track
              only.
            </p>
            {projection.possibleDuplicates.map((d, i) => (
              <div className="hp-line" key={i}>
                <span>
                  {d.date} · {d.name} matches{" "}
                  {d.source === "premium" ? "linked premium" : "base payment"} · {d.existing}
                </span>
                <b>{money(d.amount)}</b>
              </div>
            ))}
          </details>
        )}
        {history.length > 0 && (
          <details className="panel hp-detail">
            <summary>Saved forecast versions ({history.length})</summary>
            <p>
              These are private input snapshots. Projected cash always uses the latest ledger and
              schedules.
            </p>
            {history
              .slice()
              .reverse()
              .map(({ version, plan }, i) => (
                <SavedForecastVersion
                  key={version}
                  label={`Version ${history.length - i} · Balances through ${plan.asOf}`}
                  plan={plan}
                />
              ))}
          </details>
        )}
      </fieldset>
      <div className="hp-save">
        <div>
          {error ? (
            <strong role="alert">{error}</strong>
          ) : (
            <strong role="status">
              {draft
                ? message && message !== "Saved."
                  ? message
                  : "Unsaved · Save before reloading or switching workspaces"
                : saved
                  ? "Forecast saved"
                  : "New forecast"}
            </strong>
          )}
          <small>
            Shared history retains saved inputs. No money moves or applications are submitted.
          </small>
        </div>
        <div className="planning-actions">
          {draft && (
            <button className="text-button" disabled={busy} onClick={() => setDraft(null)}>
              Discard draft
            </button>
          )}
          <button className="primary" disabled={!draft || !!error || busy} onClick={persist}>
            Save forecast
          </button>
        </div>
      </div>
    </div>
  );
}
