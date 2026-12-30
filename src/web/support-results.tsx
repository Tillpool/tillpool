import { useMemo, useState } from "react";
import { money } from "../shared/money.js";
import { changeTypes } from "../shared/support-plan.js";
import {
  supportCsv,
  type SupportBaseline,
  type SupportProjection,
} from "../shared/support-forecast.js";
import { Metric } from "./plan-fields.js";
import { download } from "./ui.js";

export function monthLabel(month: string) {
  return new Date(month.slice(0, 7) + "-01T00:00:00Z").toLocaleDateString("en-US", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}
const compactUsd = new Intl.NumberFormat("en-US", {
  notation: "compact",
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
});
const axisMoney = (n: bigint) =>
  Number(n) === 0
    ? "$0"
    : Math.abs(Number(n)) < 100000
      ? money(n)
      : compactUsd.format(Number(n) / 100);

type Results = {
  result: SupportProjection;
  comparison: SupportProjection | null;
  base: SupportBaseline;
  people: Record<string, string>;
};
export function CashMetrics({ base, result: r }: Pick<Results, "base" | "result">) {
  return (
    <div className={"sf-stats" + (r.available < 0n ? " sf-loss" : "")}>
      <Metric
        name="Ending available"
        value={money(r.available)}
        hint={"After reserves · " + r.end}
      />
      <Metric
        name="Change from base"
        value={money(r.impact)}
        hint={"Base ends at " + money(base.available)}
      />
      <Metric name="Lowest available" value={money(r.low)} hint={"On " + r.lowDate} />
      <Metric
        name="Extra cash needed"
        value={money(r.needed)}
        hint={"To stay at " + money(r.buffer) + " or more"}
      />
    </div>
  );
}
export function CashChart({ result: r, comparison, base, people }: Results) {
  const [selected, select] = useState<number | null>(null);
  const { points, count, alt, current, original, bottom, top, x, y, path } = useMemo(() => {
    const points = [{ month: r.asOf, baseAvailable: r.opening, available: r.opening }, ...r.months];
    const count = points.length - 1;
    const alt = comparison
      ? [comparison.opening, ...comparison.months.map((m) => m.available)]
      : [];
    const current = points.map((m) => m.available),
      original = points.map((m) => m.baseAvailable);
    const values = [...current, ...original, ...alt];
    const low = values.reduce((a, b) => (a < b ? a : b)),
      high = values.reduce((a, b) => (a > b ? a : b));
    const spacing = (high - low) / 8n + 100n;
    const bottom = low - spacing,
      top = high + spacing;
    const x = (n: number) => (n * 800) / count;
    const y = (v: bigint) => Number(((top - v) * 16000n) / (top - bottom)) / 100;
    const path = (series: bigint[]) =>
      series.map((v, i) => (i ? "L" : "M") + x(i) + "," + y(v)).join(" ");
    return { points, count, alt, current, original, bottom, top, x, y, path };
  }, [r, comparison]);
  const pos = Math.min(selected ?? count, count);
  const now = points[pos]!;
  const label = pos ? monthLabel(now.month) : r.asOf;
  return (
    <section className="panel sf-chart" aria-label="Available cash forecast">
      <CashMetrics base={base} result={r} />{" "}
      <div className="sf-legend">
        <strong>{label}</strong>
        <span className="sf-base">
          Base <b>{money(now.baseAvailable)}</b>
        </span>
        <span className="sf-plan">
          Plan <b>{money(now.available)}</b>
        </span>
        {comparison && (
          <span className="sf-alt">
            What if <b>{money(alt[pos]!)}</b>
          </span>
        )}
      </div>
      <div className="sf-plot">
        <div className="sf-scale">
          <span>{axisMoney(top)}</span>
          <span>{axisMoney((top + bottom) / 2n)}</span>
          <span>{axisMoney(bottom)}</span>
        </div>
        <div className="sf-canvas">
          <svg aria-hidden="true" viewBox="0 0 800 160" preserveAspectRatio="none">
            <defs>
              <linearGradient id="support-shade" x1="0" x2="0" y1="0" y2="1">
                <stop stopColor="var(--seafoam-ink)" stopOpacity=".17" />
                <stop offset="1" stopColor="var(--seafoam-ink)" stopOpacity=".015" />
              </linearGradient>
            </defs>
            {[0, 40, 80, 120, 160].map((h) => (
              <path key={h} d={"M0 " + h + "H800"} stroke="var(--line)" />
            ))}
            <path d={path(current) + " L800,160 H0 Z"} fill="url(#support-shade)" />
            {bottom <= r.buffer && top >= r.buffer && (
              <path
                d={"M0 " + y(r.buffer) + "H800"}
                stroke="var(--coral-ink)"
                strokeDasharray="2 4"
                strokeWidth="1.5"
              />
            )}
            <path d={path(current)} fill="none" stroke="var(--seafoam-ink)" strokeWidth="3.5" />
            <path
              d={path(original)}
              fill="none"
              stroke="var(--accent)"
              strokeDasharray="7 5"
              strokeWidth="2"
            />
            {comparison && (
              <path d={path(alt)} fill="none" stroke="var(--sand-ink)" strokeWidth="2.5" />
            )}
            <path d={"M" + x(pos) + " 0 V160"} stroke="var(--muted)" opacity=".7" />
          </svg>
          <span
            className="sf-dot"
            style={{ left: (100 * pos) / count + "%", top: y(now.available) / 1.6 + "%" }}
          />
          <input
            aria-label="Inspect month"
            aria-valuetext={label + ", available " + money(now.available)}
            type="range"
            min="0"
            max={count}
            value={pos}
            onChange={(e) => select(Number(e.target.value))}
            onPointerMove={(e) => {
              if (e.pointerType !== "mouse") return;
              const rect = e.currentTarget.getBoundingClientRect();
              select(
                Math.max(
                  0,
                  Math.min(count, Math.round((count * (e.clientX - rect.left)) / rect.width)),
                ),
              );
            }}
          />
          <div className="sf-axis">
            <span>{r.asOf}</span>
            {count >= 6 && <span>{monthLabel(points[Math.floor(count / 2)]!.month)}</span>}
            <span>{monthLabel(r.end)}</span>
          </div>
        </div>
      </div>
      <small>
        Month-end cash after reserves. Drag or use arrow keys to inspect. Lows use daily closing
        balances. {bottom <= r.buffer && top >= r.buffer && "The dotted line marks your buffer."}
      </small>
      {r.firstBelow && (
        <p className="hp-warn">
          First below your cash buffer on <b>{r.firstBelow}</b>.{" "}
          {r.firstNegative
            ? "Available cash first turns negative on " + r.firstNegative + "."
            : "Available cash stays nonnegative."}
        </p>
      )}
      {r.funds
        .filter((f) => f.exhausted)
        .map((f) => (
          <p className="hp-warn" key={f.key}>
            {people[f.person]} ·{" "}
            {f.exhausted === r.asOf ? (
              "Savings are already at the protected amount."
            ) : (
              <>
                Savings reach the protected amount on <b>{f.exhausted}</b>.
              </>
            )}{" "}
            Review future costs under Savings.
          </p>
        ))}
      {r.account && (
        <div className="hp-line">
          <span>
            {r.account.name} · lowest bank balance on {r.account.lowDate}
          </span>
          <b>{money(r.account.low)}</b>
        </div>
      )}
      {r.account && (
        <small>
          Assumes every new cash change uses this bank. Unassigned base events and reserves apply to
          household totals only.
        </small>
      )}
    </section>
  );
}

export function CashMonths({ result: r, comparison, base, people }: Results) {
  return (
    <section className="panel">
      <div className="hp-intro">
        <div>
          <h2>Monthly cash detail</h2>
          <p>
            Open any month to trace its payments and support. The CSV includes all plan months and
            financial totals, without names or temporary comparisons.
          </p>
        </div>
        <button
          className="secondary"
          onClick={() =>
            download(supportCsv(r), "support-forecast-" + r.asOf + ".csv", "text/csv;charset=utf-8")
          }
        >
          Download monthly CSV
        </button>
      </div>
      <div className="sf-month sf-column-labels">
        <span>Month</span>
        <span>Base end</span>
        <span>Plan end</span>
        <span>{comparison ? "What if" : "Monthly impact"}</span>
      </div>
      {r.months.map((m, index) => (
        <details key={m.month} className="sf-period">
          <summary className="sf-month">
            <b>{monthLabel(m.month)}</b>
            <span>{money(m.baseAvailable)}</span>
            <strong className={m.available < 0n ? "sf-negative" : ""}>{money(m.available)}</strong>
            <span>{money(comparison?.months[index]?.available ?? m.change)}</span>
          </summary>
          <div className="hp-totals">
            <Metric name="Opening available" value={money(m.opening)} />
            <Metric name="Month low" value={money(m.low)} hint={m.lowDate} />
            <Metric name="Bank cash at close" value={money(m.bank)} />
            <Metric
              name="Reserved at close"
              value={money(base.reserved + m.held)}
              hint={money(m.held) + " in new tax reserves"}
            />
          </div>
          <div className="hp-line">
            <span>Existing cash flows</span>
            <b>{money(m.baseline)}</b>
          </div>
          <div className="hp-line">
            <span>New costs and premiums</span>
            <b>{money(-m.costs - m.premiums)}</b>
          </div>
          <div className="hp-line">
            <span>Income changes after lost pay</span>
            <b>{money(m.income - m.lost)}</b>
          </div>
          <div className="hp-line">
            <span>Cash assistance</span>
            <b>{money(m.cashAid)}</b>
          </div>
          <div className="hp-line">
            <span>Benefits paid toward costs</span>
            <b>{money(m.offset)}</b>
          </div>
          <div className="hp-line">
            <span>Covered by outside savings</span>
            <b>{money(m.draw)}</b>
          </div>
          <div className="hp-line">
            <span>Tax set-asides and payments, net of releases</span>
            <b>{money(m.released - m.setAside - m.tax)}</b>
          </div>
          <h3>Plan activity</h3>
          {!m.lines.length && <p>No activity this month.</p>}
          {m.lines.map((l, i) => (
            <div className="hp-line" key={i}>
              <span>
                {l.date} · {l.name}
                <small>
                  {l.kind === "baseline"
                    ? "Already in base"
                    : l.kind === "award"
                      ? "Cash assistance"
                      : changeTypes[l.kind]}
                  {l.kind !== "baseline" && " · " + people[l.person]}
                  {l.offset + l.draw > 0n && " · Bill " + money(l.amount)}
                  {l.offset > 0n && " · Assistance " + money(l.offset)}
                  {l.draw > 0n && " · Savings " + money(l.draw)}
                  {l.released > 0n && " · Reserve used " + money(l.released)}
                </small>
              </span>
              <b>{l.kind === "reserve" ? money(l.amount) + " reserved" : money(l.cash)}</b>
            </div>
          ))}
        </details>
      ))}
    </section>
  );
}
