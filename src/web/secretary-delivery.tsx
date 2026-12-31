import { useState } from "react";
import { secretaryClock } from "../shared/secretary.js";
import type { SecretaryDeliveryDraft } from "./secretary-draft-store.js";
import { Field } from "./ui.js";

export function SecretaryDelivery({
  value,
  onChange,
}: {
  value?: SecretaryDeliveryDraft;
  onChange: (value: SecretaryDeliveryDraft | undefined) => void;
}) {
  const [initial] = useState<SecretaryDeliveryDraft>(() => {
    const now = new Date(),
      timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
      clock = secretaryClock(now, timeZone);
    const later = secretaryClock(new Date(now.getTime() + 3600000), timeZone);
    return {
      mode: "available",
      at: `${later.date}T${String(Math.floor(later.minutes / 60)).padStart(2, "0")}:${String(later.minutes % 60).padStart(2, "0")}`,
      frequency: "daily",
      startDate: clock.date,
      time: "09:00",
      timeZone,
      day: "1",
    };
  });
  const draft = value ?? initial;
  function change(update: Partial<SecretaryDeliveryDraft>) {
    onChange({ ...draft, ...update });
  }
  return (
    <details className="secretary-delivery">
      <summary>Queue or schedule a review{value ? " · Scheduled delivery" : ""}</summary>
      <p className="quiet">
        Queued reviews can inspect records, ask questions and prepare forms using fresh records
        within your scope. Filing and cleanup run immediately with their own permissions. Global
        pause and disabling the Secretary stop new queued work.
      </p>
      <Field label="Run this task">
        <select
          value={value?.mode ?? "now"}
          onChange={(event) =>
            onChange(
              event.target.value === "now"
                ? undefined
                : { ...draft, mode: event.target.value as SecretaryDeliveryDraft["mode"] },
            )
          }
        >
          <option value="now">Run now</option>
          <option value="available">When the Secretary is available</option>
          <option value="once">Once at a set time</option>
          <option value="repeat">Repeat this review</option>
        </select>
      </Field>
      {value?.mode === "available" && (
        <p className="quiet">
          Runs once when the Secretary and host agent are free, including while your browser is
          closed. Relative dates use {Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"}.
        </p>
      )}
      {value?.mode === "once" && (
        <Field
          label="Review date and time"
          hint={`Uses ${Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"} for scheduling and relative dates. If the clock repeats, the earlier time applies. Missed reviews run when the service becomes available.`}
        >
          <input
            type="datetime-local"
            value={draft.at}
            onChange={(event) => change({ at: event.target.value })}
          />
        </Field>
      )}
      {value?.mode === "repeat" && (
        <>
          <div className="secretary-delivery-fields">
            <Field label="Review frequency">
              <select
                value={draft.frequency}
                onChange={(event) =>
                  change({
                    frequency: event.target.value as SecretaryDeliveryDraft["frequency"],
                    day: "1",
                  })
                }
              >
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </Field>
            <Field label="Start reviews on">
              <input
                type="date"
                value={draft.startDate}
                onChange={(event) => change({ startDate: event.target.value })}
              />
            </Field>
            <Field label="Review time">
              <input
                type="time"
                value={draft.time}
                onChange={(event) => change({ time: event.target.value })}
              />
            </Field>
            <Field label="Review time zone">
              <input
                value={draft.timeZone}
                maxLength={100}
                onChange={(event) => change({ timeZone: event.target.value })}
              />
            </Field>
            {draft.frequency === "weekly" && (
              <Field label="Review weekday">
                <select value={draft.day} onChange={(event) => change({ day: event.target.value })}>
                  {[
                    "Sunday",
                    "Monday",
                    "Tuesday",
                    "Wednesday",
                    "Thursday",
                    "Friday",
                    "Saturday",
                  ].map((day, index) => (
                    <option key={day} value={index}>
                      {day}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {draft.frequency === "monthly" && (
              <Field label="Review day of month" hint="Days beyond a month's end use its last day.">
                <input
                  type="number"
                  min="1"
                  max="31"
                  value={draft.day}
                  onChange={(event) => change({ day: event.target.value })}
                />
              </Field>
            )}
          </div>
          <p className="quiet">
            Runs once on each eligible local day after this time. Missed days are skipped. A
            repeated clock hour runs once; a skipped clock time runs after the clock advances. If
            today's time has passed, an eligible review can start as soon as saved.
          </p>
        </>
      )}
      {value && (
        <p className="quiet">
          Saving this delivery selects Review only. Choose Run now for filing or cleanup
          permissions.
        </p>
      )}
    </details>
  );
}
