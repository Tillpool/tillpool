import { useState } from "react";
import { validateRange, type DateRange } from "../shared/domain.js";
import { PERIOD_PRESETS, presetRange } from "./preferences.js";
import { Field } from "./ui.js";
import { useToday } from "./use-today.js";
import "./period-filter.css";

export function periodLabel(range: DateRange) {
  return !range.from && !range.through
    ? "All dates"
    : `${range.from || "First entry"} – ${range.through || "Latest entry"}`;
}
export function PeriodFilter({
  range,
  setRange,
}: {
  range: DateRange;
  setRange: (range: DateRange) => void;
}) {
  const currentDay = useToday();
  const matched = PERIOD_PRESETS.find((preset) => {
    const dates = presetRange(preset, currentDay);
    return (
      (range.from ?? "") === (dates.from ?? "") && (range.through ?? "") === (dates.through ?? "")
    );
  });
  const [custom, setCustom] = useState(!matched);
  const showCustom = custom || !matched;
  const [draft, setDraft] = useState({ from: range.from ?? "", through: range.through ?? "" });
  const [error, setError] = useState("");
  return (
    <>
      <Field label="Period">
        <select
          value={showCustom ? "custom" : matched}
          onChange={(e) => {
            setError("");
            if (e.target.value === "custom") {
              setDraft({ from: range.from ?? "", through: range.through ?? "" });
              setCustom(true);
            } else {
              setCustom(false);
              setRange(presetRange(e.target.value as (typeof PERIOD_PRESETS)[number], currentDay));
            }
          }}
        >
          {PERIOD_PRESETS.map((preset) => (
            <option key={preset}>{preset}</option>
          ))}
          <option value="custom">Custom dates</option>
        </select>
      </Field>
      {showCustom && (
        <form
          className="period-custom-dates"
          onSubmit={(e) => {
            e.preventDefault();
            try {
              validateRange(draft);
              setRange(draft);
              setError("");
            } catch (err) {
              setError(err instanceof Error ? err.message : "Invalid dates.");
            }
          }}
        >
          <Field label="From">
            <input
              type="date"
              value={draft.from}
              onChange={(e) => setDraft({ ...draft, from: e.target.value })}
            />
          </Field>
          <Field label="Through">
            <input
              type="date"
              value={draft.through}
              onChange={(e) => setDraft({ ...draft, through: e.target.value })}
            />
          </Field>
          <button className="secondary">Apply dates</button>
          {error && (
            <p className="alert error" role="alert">
              {error}
            </p>
          )}
        </form>
      )}
    </>
  );
}
