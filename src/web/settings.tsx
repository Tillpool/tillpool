import { RouteLink } from "./route-link.js";
import type { Route } from "./routes.js";
import "./settings.css";
import { AnalysisSettings } from "./analysis-settings.js";
import { SecretaryFeatureSetting } from "./secretary-controls.js";
import { useEffect, useRef, useState } from "react";
import type { State } from "../shared/domain.js";
import { PageTitle, Icon, Field } from "./ui.js";
import type { Preferences } from "./preferences.js";
import {
  inspectProtection,
  requestProtection,
  protectionLabels,
  protectionMessages,
  type Protection,
} from "./browser-protection.js";

export type OfflineStatus = "checking" | "preparing" | "ready" | "unavailable" | "unsupported";
const offlineLabels: Record<OfflineStatus, string> = {
  checking: "Checking…",
  preparing: "Preparing offline files…",
  ready: "App files cached for offline use",
  unavailable: "Offline caching unavailable",
  unsupported: "Not supported by this browser",
};
type Run = <T>(action: () => Promise<T>, success?: string) => Promise<T | undefined>;

export function SettingsPage({
  local,
  desktop = false,
  section,
  navigate,
  serviceUnlocked,
  state,
  preferences,
  preferenceWarning,
  changePreferences,
  reset,
  backup,
  busy,
  run,
  offline,
  update,
  checkUpdates,
  activateUpdate,
}: {
  local: boolean;
  desktop?: boolean;
  section?: Route["settingsSection"];
  navigate: (route: Route) => void;
  serviceUnlocked: boolean;
  state: State | null;
  preferences: Preferences;
  preferenceWarning: string;
  changePreferences: (value: Preferences) => void;
  reset: () => void;
  backup: () => void;
  busy: boolean;
  run: Run;
  offline: OfflineStatus;
  update: boolean;
  checkUpdates: () => Promise<string>;
  activateUpdate: () => void;
}) {
  const [protection, setProtection] = useState<Protection>("checking");
  const [storageMessage, setStorageMessage] = useState("");
  const [updateMessage, setUpdateMessage] = useState("");
  const [preferenceMessage, setPreferenceMessage] = useState("");
  const probe = useRef(0);
  useEffect(() => {
    if (!local) return;
    const sequence = ++probe.current;
    let disposed = false;
    void inspectProtection(navigator.storage).then((result) => {
      if (!disposed && probe.current === sequence) setProtection(result);
    });
    return () => {
      disposed = true;
    };
  }, [local]);
  function change<K extends keyof Preferences>(key: K, value: Preferences[K]) {
    changePreferences({ ...preferences, [key]: value });
    setPreferenceMessage("Preferences updated.");
  }
  return (
    <>
      <div className="page-heading">
        <PageTitle page="settings">Settings</PageTitle>
        <p className="page-subtitle">
          {desktop
            ? "Preferences for this desktop app, file storage and optional automation."
            : local
              ? "Preferences for this browser and file storage."
              : "Preferences for this browser, file storage and optional automation."}
        </p>
      </div>
      <nav className="settings-nav" aria-label="Settings sections">
        {(
          [
            [undefined, "General", "settings"],
            ["storage", "Storage & backups", "backup"],
            ["automation", "AI & Secretary", "secretary"],
          ] as const
        )
          .filter(([value]) => !local || value !== "automation")
          .map(([value, label, icon]) => (
            <RouteLink
              key={label}
              route={{ page: "settings", settingsSection: value }}
              navigate={navigate}
              current={section === value}
            >
              <Icon kind={icon} size={17} />
              {label}
              {!value && update && <span className="settings-update-badge">Update ready</span>}
            </RouteLink>
          ))}
      </nav>
      <div className="settings-layout">
        <div hidden={!!section}>
          <section className="settings-section" aria-labelledby="preferences-title">
            <div className="settings-heading">
              <h2 id="preferences-title" className="section-title">
                <Icon kind="settings" size={19} />
                Preferences
              </h2>
              <p>
                Saved for this browser and storage mode. Financial backups contain records, not
                these preferences.
              </p>
            </div>
            <div className="settings-body">
              <fieldset disabled={busy}>
                <div className="two-col">
                  <Field
                    label="Default business"
                    hint="Used when opening a new income, expense, or transfer form."
                  >
                    <select
                      value={preferences.defaultBusiness}
                      onChange={(e) =>
                        change("defaultBusiness", e.target.value as Preferences["defaultBusiness"])
                      }
                    >
                      {state &&
                        state.books.some((b) => b.kind === "business") &&
                        !state.books.some(
                          (b) => b.kind === "business" && b.id === preferences.defaultBusiness,
                        ) && (
                          <option value={preferences.defaultBusiness} disabled>
                            Saved business (not in current workspace)
                          </option>
                        )}
                      {state?.books
                        .filter((b) => b.kind === "business")
                        .map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                      {!state?.books.some((b) => b.kind === "business") && (
                        <option value={preferences.defaultBusiness}>
                          Add a business in Workspace
                        </option>
                      )}
                    </select>
                  </Field>
                  <Field label="Default overview book" hint="Applied each time you open Overview.">
                    <select
                      value={preferences.defaultBook}
                      onChange={(e) =>
                        change("defaultBook", e.target.value as Preferences["defaultBook"])
                      }
                    >
                      <option value="all">All books</option>
                      {state &&
                        preferences.defaultBook !== "all" &&
                        !state.books.some((b) => b.id === preferences.defaultBook) && (
                          <option value={preferences.defaultBook} disabled>
                            Saved book (not in current workspace)
                          </option>
                        )}
                      {state?.books.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field
                    label="Default overview dates"
                    hint="You can change the dates directly in Overview."
                  >
                    <select
                      value={preferences.defaultPeriod}
                      onChange={(e) =>
                        change("defaultPeriod", e.target.value as Preferences["defaultPeriod"])
                      }
                    >
                      <option value="all">All dates</option>
                      <option value="this-year">Current calendar year</option>
                    </select>
                  </Field>
                  <Field label="Table spacing">
                    <select
                      value={preferences.tableSpacing}
                      onChange={(e) =>
                        change("tableSpacing", e.target.value as Preferences["tableSpacing"])
                      }
                    >
                      <option value="standard">Standard</option>
                      <option value="roomy">More space and larger text</option>
                    </select>
                  </Field>
                </div>
                <div className="settings-actions">
                  <button
                    className="secondary"
                    type="button"
                    onClick={() => {
                      reset();
                      setPreferenceMessage("Default preferences applied.");
                    }}
                  >
                    Reset preferences
                  </button>
                  <span className="quiet">Changes apply automatically.</span>
                </div>
              </fieldset>
              <p
                className={
                  preferenceWarning ? "inline-error settings-message" : "quiet settings-message"
                }
                role="status"
              >
                {preferenceWarning || preferenceMessage}
              </p>
            </div>
          </section>
          {local && (
            <section className="settings-section" aria-labelledby="updates-title">
              <div className="settings-heading">
                <h2 id="updates-title" className="section-title">
                  <Icon kind="refresh" size={19} />
                  App updates
                </h2>
              </div>
              <div className="settings-body">
                <p>
                  Offline use requires cached app files. Checking for updates requires a connection
                  to the site. Applying an update reloads the app.
                </p>
                <div className="settings-actions">
                  <button
                    className="secondary"
                    disabled={busy || offline === "unsupported"}
                    onClick={() => void run(async () => setUpdateMessage(await checkUpdates()))}
                  >
                    Check for app updates
                  </button>
                  {update && (
                    <button className="primary" disabled={busy} onClick={activateUpdate}>
                      Update app
                    </button>
                  )}
                </div>
                <p className="settings-message quiet" role="status">
                  {update
                    ? "A new version is ready. Choose Update app to apply it."
                    : updateMessage}
                </p>
              </div>
            </section>
          )}
        </div>
        <div hidden={section !== "storage"}>
          <section className="settings-section" aria-labelledby="storage-title">
            <div className="settings-heading">
              <h2 id="storage-title" className="section-title">
                <Icon kind="storage" size={19} />
                Storage
              </h2>
            </div>
            <div className="settings-body">
              <dl className="settings-facts">
                <div>
                  <dt>Record location</dt>
                  <dd>
                    {desktop
                      ? "On this computer, in the desktop data folder"
                      : local
                        ? "In this browser on this device"
                        : "On the hosted service"}
                  </dd>
                </div>
                <div>
                  <dt>Currency</dt>
                  <dd>USD</dd>
                </div>
                {state && (
                  <div>
                    <dt>Record revision</dt>
                    <dd>{state.revision}</dd>
                  </div>
                )}
                {local && (
                  <>
                    <div>
                      <dt>Automatic deletion protection</dt>
                      <dd>{protectionLabels[protection]}</dd>
                    </div>
                    <div>
                      <dt>Offline app</dt>
                      <dd>{offlineLabels[offline]}</dd>
                    </div>
                  </>
                )}
              </dl>
              {local ? (
                <>
                  <p>
                    Records normally survive page reloads and browser restarts. Deletion protection
                    asks the browser to keep this site's data when it needs to free storage space.
                  </p>
                  <p>
                    Some browsers decide automatically without a prompt. A declined request does not
                    mean saving failed. Clearing site data or using a temporary private session can
                    still remove records.
                  </p>
                  <div className="settings-actions">
                    {protection !== "protected" && (
                      <button
                        className="secondary"
                        disabled={
                          busy ||
                          protection === "checking" ||
                          typeof navigator.storage?.persist !== "function"
                        }
                        onClick={() => {
                          const sequence = ++probe.current;
                          void run(async () => {
                            const result = await requestProtection(navigator.storage);
                            if (probe.current === sequence) {
                              setProtection(result);
                              setStorageMessage(protectionMessages[result]);
                            }
                          });
                        }}
                      >
                        Request deletion protection
                      </button>
                    )}
                    <button
                      className="text-button"
                      disabled={busy}
                      onClick={() => {
                        const sequence = ++probe.current;
                        void run(async () => {
                          const result = await inspectProtection(navigator.storage);
                          if (probe.current === sequence) {
                            setProtection(result);
                            setStorageMessage(
                              `Deletion protection: ${protectionLabels[result].toLowerCase()}.`,
                            );
                          }
                        });
                      }}
                    >
                      Check storage status
                    </button>
                  </div>
                  <p className="settings-message quiet" role="status">
                    {storageMessage}
                  </p>
                </>
              ) : (
                <p>
                  {desktop
                    ? "The desktop app keeps its database and originals in its data folder. Use File → Show data folder to find it. Scheduled backups on this computer need a separate off-device copy."
                    : "This browser connects to the service to open and save records. Browser deletion protection does not apply to the service database."}
                </p>
              )}
              <div className="settings-actions">
                <button className="secondary" disabled={busy} onClick={backup}>
                  Open backup & restore
                </button>
              </div>
              <p className="quiet settings-note">
                Encrypted backups can move financial records between hosted and browser-only
                versions. Store a separate backup when you start using real records.
              </p>
            </div>
          </section>
        </div>
        {!local && (
          <div hidden={section !== "automation"}>
            <SecretaryFeatureSetting
              navigate={navigate}
              unlocked={serviceUnlocked}
              hasWorkspace={!!state}
            />
            <AnalysisSettings
              desktop={desktop}
              key={String(serviceUnlocked)}
              unlocked={serviceUnlocked}
            />
          </div>
        )}
      </div>
    </>
  );
}
