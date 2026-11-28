import { useEffect, useRef, useState } from "react";
import { accessLink, pageLink } from "./routes.js";
import { Field, Icon } from "./ui.js";
import "./share.css";

export function SharePage({ local, busy }: { local: boolean; busy: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        className="text-button share-page-button"
        aria-label="Share page"
        title="Share page"
        disabled={busy}
        onClick={() => setOpen(true)}
      >
        <Icon kind="link" /> <span>Share page</span>
      </button>
      {open && <ShareDialog local={local} close={() => setOpen(false)} />}
    </>
  );
}

function ShareDialog({ local, close }: { local: boolean; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const fallback = useRef<HTMLTextAreaElement>(null);
  const [key, setKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [copying, setCopying] = useState(false);
  const [result, setResult] = useState<{
    withAccess: boolean;
    message: string;
    manualLink: string;
  } | null>(null);
  const url = pageLink(new URL(window.location.href), !local);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  useEffect(() => {
    if (result?.manualLink) {
      fallback.current?.focus();
      fallback.current?.select();
    }
  }, [result]);
  async function copy(withAccess: boolean) {
    const link = withAccess ? accessLink(new URL(url), key) : url;
    setResult(null);
    setCopying(true);
    try {
      await navigator.clipboard.writeText(link);
      setResult({
        withAccess,
        message: withAccess ? "Access link copied." : "Page link copied.",
        manualLink: "",
      });
    } catch {
      setResult({ withAccess, message: "Select and copy the link below.", manualLink: link });
    } finally {
      setCopying(false);
    }
  }
  function feedback(withAccess: boolean) {
    if (!result || result.withAccess !== withAccess) return null;
    return (
      <div className="share-feedback">
        <p role="status">{result.message}</p>
        {result.manualLink && (
          <Field label="Link to copy">
            <textarea ref={fallback} readOnly rows={3} value={result.manualLink} />
          </Field>
        )}
      </div>
    );
  }
  return (
    <dialog
      ref={dialog}
      className="modal share-dialog"
      aria-labelledby="share-title"
      onClose={close}
    >
      <div className="share-heading">
        <h2 id="share-title">Share this page</h2>
        <button
          className="icon-button"
          aria-label="Close sharing"
          onClick={() => dialog.current?.close()}
        >
          <Icon kind="close" />
        </button>
      </div>
      <div className="share-body">
        <p className="share-description">
          {local
            ? "This link opens the same page. Browser-only records stay on this device and are not shared."
            : "Opens this page with the same filters. The recipient needs access to this service."}
        </p>
        <Field label="Page link">
          <textarea readOnly rows={2} value={url} onFocus={(event) => event.target.select()} />
        </Field>
        <button className="primary" disabled={copying} onClick={() => void copy(false)}>
          <Icon kind="link" size={18} /> Copy page link
        </button>
        {feedback(false)}
        {!local && (
          <details className="share-access">
            <summary>Include service access</summary>
            <div className="share-access-body">
              <p className="share-access-note">
                Anyone with an access link can read and change all household records. Share it only
                with people you trust.
              </p>
              <Field
                label="Service access key"
                hint="Use the same key you enter to unlock this workspace."
              >
                <input
                  type="text"
                  className={showKey ? "" : "share-key-masked"}
                  autoComplete="off"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  data-lpignore="true"
                  data-1p-ignore="true"
                  maxLength={1024}
                  value={key}
                  onChange={(event) => {
                    setKey(event.target.value);
                    setResult(null);
                  }}
                />
              </Field>
              <div className="share-access-actions">
                <button
                  className="text-button"
                  type="button"
                  aria-pressed={showKey}
                  onClick={() => setShowKey(!showKey)}
                >
                  {showKey ? "Hide access key" : "Show access key"}
                </button>
                <button
                  className="secondary"
                  disabled={!key || copying}
                  onClick={() => void copy(true)}
                >
                  <Icon kind="unlock" size={18} /> Copy access link
                </button>
              </div>
              {feedback(true)}
            </div>
          </details>
        )}
      </div>
    </dialog>
  );
}
