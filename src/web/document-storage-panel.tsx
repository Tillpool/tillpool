import { useEffect, useState } from "react";
import { DocumentStorage, type DocumentSettings } from "./documents.js";
import { Field } from "./ui.js";
import "./settings.css";

type Run = <T>(fn: () => Promise<T>, success?: string) => Promise<T | undefined>;

export function DocumentStoragePanel({
  documents,
  busy,
  run,
}: {
  documents: DocumentStorage;
  busy: boolean;
  run: Run;
}) {
  const [settings, setSettings] = useState<DocumentSettings | null>(null),
    [directory, setDirectory] = useState(""),
    [error, setError] = useState("");
  useEffect(() => {
    void documents
      .settings()
      .then((s) => {
        setSettings(s);
        setDirectory(s.directory);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Could not read document settings."));
  }, [documents]);
  const refresh = async () => {
    const s = await documents.settings();
    setSettings(s);
    setDirectory(s.directory);
  };
  return (
    <section className="panel document-settings">
      <h2>Document storage</h2>
      <p>
        Originals are stored outside the ledger, up to 1 GB per file. Changing a server directory or
        existing local folder copies and verifies its files before switching, retaining the previous
        directory. Files already in browser storage stay there.
      </p>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      {settings && (
        <>
          <p>
            <strong>Current location:</strong>{" "}
            <span className="storage-path">{settings.directory}</span>
          </p>
          {documents.local ? (
            <>
              <p className="quiet">
                Browser storage keeps files on this device. On desktop browsers with folder access,
                choose a local directory. Back up originals separately from the ledger.
              </p>
              <div className="data-tabs">
                {settings.folderAvailable ? (
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await documents.chooseDirectory();
                        await refresh();
                      }, "Local document folder configured.")
                    }
                  >
                    Choose / change local folder
                  </button>
                ) : (
                  <p className="quiet">
                    Folder access is unavailable in this browser. Files will remain in browser
                    storage.
                  </p>
                )}
                {!settings.usingBrowser && (
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await documents.useBrowser();
                        await refresh();
                      }, "New uploads will use browser storage; existing folder documents remain accessible.")
                    }
                  >
                    Use browser storage for new files
                  </button>
                )}
              </div>
            </>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  await documents.configure(directory);
                  await refresh();
                }, "Document directory changed and existing files copied.");
              }}
            >
              <fieldset disabled={busy || settings.adminLocked}>
                <Field
                  label="Server document directory"
                  hint="An absolute path on the server. Use a new empty directory that the service account can write to."
                >
                  <input
                    value={directory}
                    onChange={(e) => setDirectory(e.target.value)}
                    required
                    maxLength={4000}
                  />
                </Field>
                <button
                  className="secondary"
                  disabled={busy || settings.adminLocked || directory === settings.directory}
                >
                  Copy files & change directory
                </button>
              </fieldset>
              {settings.adminLocked && (
                <p className="quiet">
                  Managed by the administrator with the service's --documents option. Update that
                  setting to reconfigure storage.
                </p>
              )}
            </form>
          )}
        </>
      )}
    </section>
  );
}
