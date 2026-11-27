import { routeHref } from "./routes.js";
import { RouteLink } from "./route-link.js";
import type { Route } from "./routes.js";
import { useState, type ReactNode } from "react";
import { canonical } from "../shared/validation.js";
import type { SecretarySettings } from "../shared/secretary.js";
import { workspaceData } from "../shared/workspace.js";
import { documentDrafts } from "../shared/document-transactions.js";
import type { State } from "../shared/domain.js";
import { Field, Icon } from "./ui.js";
import { useSecretary } from "./secretary-context.js";
import "./secretary.css";

const timeZones = (() => {
  try {
    return Intl.supportedValuesOf("timeZone");
  } catch {
    return [
      "America/Chicago",
      "America/Denver",
      "America/Los_Angeles",
      "America/New_York",
      "Europe/London",
    ];
  }
})();

export function SecretaryFeedback() {
  const { error, message } = useSecretary();
  return (
    <>
      {error && (
        <p role="alert" className="alert error">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="settings-message">
          {message}
        </p>
      )}
    </>
  );
}
export function SecretaryFeatureSetting({
  navigate,
  local,
  unlocked,
  hasWorkspace,
}: {
  navigate?: (route: Route) => void;
  local: boolean;
  unlocked: boolean;
  hasWorkspace: boolean;
}) {
  const { status, busy, action } = useSecretary();
  return (
    <section className="settings-section" aria-labelledby="secretary-feature-title">
      <div className="settings-heading">
        <h2 id="secretary-feature-title">AI Secretary</h2>
        <p>Optional help reading, organizing, and preparing your inbox.</p>
      </div>
      <div className="settings-body">
        <label className="secretary-feature-toggle">
          <input
            type="checkbox"
            role="switch"
            checked={!!status?.settings.enabled}
            disabled={local || !unlocked || !status || busy}
            onChange={(e) => {
              if (!status) return;
              const enabled = e.target.checked;
              void action(
                "settings",
                {
                  settings: {
                    ...status.settings,
                    enabled,
                    ...(status.revision === 0
                      ? { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }
                      : {}),
                  },
                  revision: status.revision,
                },
                enabled
                  ? "AI Secretary enabled. Choose a schedule or start a session."
                  : "AI Secretary disabled. Any current item will finish.",
              );
            }}
          />
          <span>
            <strong>Enable AI Secretary</strong>
            <small>Show Secretary controls throughout this household’s site.</small>
          </span>
        </label>
        <p className="quiet">
          {local
            ? "Unattended processing requires the hosted version. Manual document reading remains available here."
            : !unlocked
              ? "Unlock the service to change this setting."
              : !hasWorkspace
                ? "Create or open a household to enable the Secretary."
                : "When disabled, Secretary controls are hidden and no new work starts. Settings, templates, and reports are retained."}
        </p>
        <SecretaryFeedback />
        {status?.settings.enabled && (
          <RouteLink
            className="secondary"
            route={{ page: "inbox", inboxTab: "secretary" }}
            navigate={navigate}
          >
            Open Secretary
          </RouteLink>
        )}
      </div>
    </section>
  );
}

export function SecretaryRunControls({ compact = false }: { compact?: boolean }) {
  const { status, busy, action } = useSecretary();
  const [limited, setLimited] = useState(true),
    [minutes, setMinutes] = useState("60");
  const running = !!status?.session || !!status?.activeItemId;
  const allowance = (
    <>
      <div
        className="quick-choices secretary-time-choices"
        role="group"
        aria-label="Secretary time allowance"
      >
        {(
          [
            ["15", "15 min"],
            ["30", "30 min"],
            ["60", "1 hour"],
            ["120", "2 hours"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={limited && minutes === value}
            onClick={() => {
              setLimited(true);
              setMinutes(value);
            }}
          >
            {label}
          </button>
        ))}
        {!compact && (
          <button type="button" aria-pressed={!limited} onClick={() => setLimited(false)}>
            Until done
          </button>
        )}
      </div>
      {limited && (
        <Field label="Time allowance (minutes)">
          <input
            type="number"
            min="1"
            max="1440"
            step="1"
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
            onInvalid={(e) => {
              const details = e.currentTarget.closest("details");
              if (details) details.open = true;
            }}
            required
          />
        </Field>
      )}
    </>
  );
  return (
    <div className={`secretary-run ${compact ? "compact" : ""}`}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void action(
            "session",
            {
              action: "start",
              revision: status?.revision,
              ...(limited ? { minutes: Number(minutes) } : {}),
            },
            limited
              ? `Secretary started with a ${minutes}-minute allowance. Your schedule is unchanged.`
              : "Secretary started. It will finish the current backlog.",
          );
        }}
      >
        <fieldset disabled={busy || !status}>
          {!compact && allowance}
          <div className="secretary-run-fields">
            <button type="submit" className="primary" disabled={!status?.pending || running}>
              <Icon kind="secretary" size={18} />
              {running ? "Session running" : compact ? "Work on backlog" : "Start Secretary"}
            </button>
            {(running || (!status?.paused && status?.settings.mode !== "off")) && (
              <button
                type="button"
                className="secondary"
                onClick={() =>
                  void action(
                    "session",
                    { action: "stop", revision: status?.revision },
                    "Processing paused. Any current item will finish. Start a session or save a schedule to resume.",
                  )
                }
              >
                Pause processing
              </button>
            )}
          </div>
          {compact && (
            <details className="secretary-allowance">
              <summary>
                {minutes === "60" ? "1 hour" : `${minutes || "Custom"} minutes`} limit · Change
              </summary>
              <div>{allowance}</div>
            </details>
          )}
        </fieldset>
      </form>
      {(running || status?.paused || !compact) && (
        <p className="quiet">
          {status?.session?.until
            ? `This session ends ${new Date(status.session.until).toLocaleString()}. `
            : status?.session
              ? "Working until the backlog is processed. "
              : ""}
          {status?.paused ? "Processing is paused. " : ""}A current item always finishes.
          {!compact && " Timed sessions leave a margin before starting another item."}
        </p>
      )}
    </div>
  );
}

export function SecretarySchedule() {
  const { status, busy, action } = useSecretary();
  const [edit, setEdit] = useState<{
    settings: SecretarySettings;
    base: SecretarySettings;
    revision: number;
  }>();
  const draft = edit?.settings ?? status?.settings;
  if (!draft || !status) return null;
  const dirty = !!edit;
  const revision =
    edit && canonical(edit.base) !== canonical(status.settings) ? edit.revision : status.revision;
  function change(value: Partial<SecretarySettings>) {
    setEdit({
      settings: { ...draft!, ...value },
      base: edit?.base ?? status!.settings,
      revision: edit?.revision ?? status!.revision,
    });
  }
  const scheduled = draft.mode === "window" || draft.mode === "daily";
  return (
    <details className="secretary-settings">
      <summary>Schedule & processing options</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void action(
            "settings",
            { settings: draft, revision },
            "Schedule and processing options saved.",
          ).then((ok) => {
            if (ok) setEdit(undefined);
          });
        }}
      >
        <fieldset disabled={busy || !status}>
          <fieldset className="secretary-schedule-choices">
            <legend>When should the Secretary work automatically?</legend>
            {(
              [
                ["off", "Only when I start it", "Use a session whenever you need help."],
                ["window", "Between set hours", "Process new items during a daily window."],
                ["daily", "Start at a set time", "Continue until the backlog is done."],
                ["continuous", "As items arrive", "Keep checking for new work."],
              ] as const
            ).map(([mode, title, hint]) => (
              <label key={mode}>
                <input
                  type="radio"
                  name="secretary-schedule"
                  value={mode}
                  checked={draft.mode === mode}
                  onChange={() => change({ mode })}
                />
                <span>
                  <strong>{title}</strong>
                  <small>{hint}</small>
                </span>
              </label>
            ))}
          </fieldset>
          {scheduled && (
            <>
              <div className="two-col">
                <Field label="Start time">
                  <input
                    type="time"
                    value={draft.start}
                    onChange={(e) => change({ start: e.target.value })}
                    required
                  />
                </Field>
                {draft.mode === "window" && (
                  <Field label="End time">
                    <input
                      type="time"
                      value={draft.end}
                      onChange={(e) => change({ end: e.target.value })}
                      required
                    />
                  </Field>
                )}
                <Field label="Time zone" hint="Follows daylight saving time where applicable.">
                  <select
                    value={draft.timeZone}
                    onChange={(e) => change({ timeZone: e.target.value })}
                    required
                  >
                    {[
                      ...new Set([
                        draft.timeZone,
                        Intl.DateTimeFormat().resolvedOptions().timeZone,
                        "UTC",
                        ...timeZones,
                      ]),
                    ]
                      .sort()
                      .map((zone) => (
                        <option key={zone} value={zone}>
                          {zone.replaceAll("_", " ")}
                        </option>
                      ))}
                  </select>
                </Field>
              </div>
              <fieldset className="secretary-days">
                <legend>Days to start work</legend>
                <div
                  className="quick-choices secretary-day-choices"
                  role="group"
                  aria-label="Schedule day presets"
                >
                  {(
                    [
                      ["Every day", [0, 1, 2, 3, 4, 5, 6]],
                      ["Weekdays", [1, 2, 3, 4, 5]],
                      ["Weekends", [0, 6]],
                    ] as const
                  ).map(([label, days]) => (
                    <button
                      type="button"
                      key={label}
                      aria-pressed={JSON.stringify([...draft.days].sort()) === JSON.stringify(days)}
                      onClick={() => change({ days: [...days] })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((name, day) => (
                  <label key={day}>
                    <input
                      type="checkbox"
                      checked={draft.days.includes(day)}
                      onChange={(e) =>
                        change({
                          days: e.target.checked
                            ? [...draft.days, day]
                            : draft.days.filter((d) => d !== day),
                        })
                      }
                    />
                    {name}
                  </label>
                ))}
              </fieldset>
            </>
          )}
          <div className="secretary-checks">
            <label>
              <input
                type="checkbox"
                checked={draft.useAgent}
                onChange={(e) => change({ useAgent: e.target.checked })}
              />
              Ask the host agent when templates cannot finish an item
            </label>
            <label>
              <input
                type="checkbox"
                checked={draft.learnTemplates}
                onChange={(e) => change({ learnTemplates: e.target.checked })}
              />
              Learn reusable templates from verified findings
            </label>
          </div>
          <p className="quiet">
            Manual sessions keep this schedule. Overnight hours belong to the day they start. Models
            and reasoning are configured under Document analysis.
          </p>
          <div className="secretary-actions">
            <button type="submit" className="primary">
              Save schedule & options
            </button>
            {dirty && (
              <button type="button" className="text-button" onClick={() => setEdit(undefined)}>
                Discard changes
              </button>
            )}
          </div>
        </fieldset>
      </form>
    </details>
  );
}

export function InboxOverview({
  state,
  open,
  children,
}: {
  state: State;
  open: () => void;
  children?: ReactNode;
}) {
  const { enabled, status } = useSecretary();
  const inbox = workspaceData(state).inbox;
  const unread = workspaceData(state).secretaryMessages.filter((m) => m.status === "unread").length;
  const waiting = inbox.filter((i) => i.status === "new").length;
  const drafts = inbox
    .filter((i) => i.status !== "trashed")
    .reduce((n, i) => n + documentDrafts(i).filter((d) => !d.transactionId).length, 0);
  return (
    <section className="panel inbox-overview" aria-labelledby="inbox-overview-title">
      <div className="secretary-heading">
        <div className="secretary-identity">
          <Icon kind={enabled ? "secretary" : "inbox"} size={26} />
          <div>
            <h2 id="inbox-overview-title">Inbox</h2>
            <p>
              {waiting ? `${waiting} new ${waiting === 1 ? "item" : "items"}` : "No new items"}
              {drafts
                ? ` · ${drafts} transaction ${drafts === 1 ? "draft" : "drafts"} to review`
                : ""}
            </p>
            <small className="inbox-overview-scope">All books · Current inbox</small>
          </div>
        </div>
        <button className="secondary" onClick={open}>
          Open inbox <Icon kind="arrow" size={16} />
        </button>
      </div>
      {!!unread && (
        <a className="text-button" href={routeHref({ page: "inbox", inboxTab: "messages" })}>
          {unread} unread Secretary {unread === 1 ? "message" : "messages"} →
        </a>
      )}
      {children}
      {enabled && (
        <div className="inbox-overview-secretary">
          <p className="secretary-status" role="status">
            {status?.phase} · {status?.pending} eligible to process
          </p>
          <SecretaryRunControls compact />
          <SecretaryFeedback />
        </div>
      )}
    </section>
  );
}
