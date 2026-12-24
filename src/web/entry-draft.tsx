import { useState } from "react";
import { useSecretaryDraft } from "./use-secretary-draft.js";
import { emptyEntryDraft, parseEntryDraft, type EntryDraft } from "./entry-draft-store.js";

export function useEntryDraft<T extends Record<string, string>>(
  scope: string | undefined,
  name: string,
  initial: T,
) {
  const [recover, setRecover] = useState(true);
  const activeScope = recover ? scope : undefined;
  const saved = useSecretaryDraft<EntryDraft | null>(
    activeScope,
    name,
    emptyEntryDraft,
    parseEntryDraft,
  );
  const [fields, setFields] = useState(initial);
  const [started, setStarted] = useState(false);
  const [attachment, setAttachment] = useState(false);
  const [requestId, setRequestId] = useState<string>(() => crypto.randomUUID());
  const choice = !!activeScope && saved.ready && !!saved.value && !started;
  function change(next: T, hasAttachment = attachment) {
    const nextId = crypto.randomUUID();
    setRequestId(nextId);
    setFields(next);
    setStarted(true);
    setAttachment(hasAttachment);
    void saved.update({
      fields: next,
      requestId: nextId,
      attempted: false,
      attachment: hasAttachment,
    });
  }
  async function prepare() {
    setStarted(true);
    // Persist retry identity before dispatch, so a lost response cannot create a second entry.
    const ok = await saved.update({
      fields,
      requestId,
      attempted: true,
      attachment,
    });
    if (activeScope && !ok)
      throw Error(
        "Save this draft on this device before submitting, or choose to keep it only in this tab and retry.",
      );
    return requestId;
  }
  function resume(): T {
    const value = saved.value!;
    const next = Object.fromEntries(
      Object.keys(initial).map((key) => [key, value.fields[key] ?? initial[key]]),
    ) as T;
    setRequestId(value.requestId);
    setFields(next);
    setAttachment(false);
    setStarted(true);
    return next;
  }
  async function discard() {
    if (!(await saved.update(null))) return false;
    setFields(initial);
    setStarted(false);
    setAttachment(false);
    setRequestId(crypto.randomUUID());
    return true;
  }
  async function loadSaved() {
    if (!(await saved.resolveConflict(false))) return false;
    setStarted(false);
    setFields(initial);
    setAttachment(false);
    setRequestId(crypto.randomUUID());
    return true;
  }
  return {
    fields,
    change,
    prepare,
    resume,
    discard,
    loadSaved,
    clear: () => saved.update(null),
    saved: {
      ...saved,
      resolveConflict: async (keep: boolean) => {
        if (keep) await saved.resolveConflict(true);
        else await loadSaved();
      },
    },
    choice,
    recover: !!activeScope,
    withoutRecovery: () => setRecover(false),
    disabled: !saved.ready || choice || saved.conflict,
    attachment,
    requestId: started ? requestId : saved.value?.requestId,
  };
}

export function EntryDraftNotice({
  draft,
  resume,
  discard,
  loadSaved,
  busy,
}: {
  draft: {
    choice: boolean;
    recover: boolean;
    withoutRecovery: () => void;
    saved: {
      ready: boolean;
      saving: boolean;
      saved: boolean;
      warning: string;
      conflict: boolean;
      value: EntryDraft | null;
      retry: () => Promise<boolean>;
      resolveConflict: (keep: boolean) => Promise<void>;
    };
  };
  resume: () => void;
  discard: () => void;
  loadSaved: () => void;
  busy: boolean;
}) {
  if (!draft.saved.ready) return <p role="status">Checking for an unfinished entry…</p>;
  return (
    <section className="entry-draft-status" aria-label="Entry draft">
      {draft.choice ? (
        <>
          <p>You have an unfinished entry on this device. Review it before saving.</p>
          {draft.saved.value?.attachment && (
            <p className="quiet">
              Reattach the receipt or evidence after resuming. Files are not stored in drafts.
            </p>
          )}
          <div className="heading-actions">
            <button type="button" className="secondary" disabled={busy} onClick={resume}>
              Resume draft
            </button>
            <button type="button" className="text-button" disabled={busy} onClick={discard}>
              Discard draft
            </button>
          </div>
        </>
      ) : (
        <p className="quiet" role="status">
          {!draft.recover
            ? "This draft stays in this tab. Copy unfinished input before leaving."
            : draft.saved.saving
              ? "Saving draft on this device…"
              : draft.saved.saved && draft.saved.value
                ? "Draft saved on this device. It is not a recorded transaction."
                : "Unfinished entries are saved on this device as you type."}
        </p>
      )}
      {draft.saved.warning && (
        <div role="alert">
          <p>{draft.saved.warning}</p>
          {draft.saved.conflict ? (
            <div className="heading-actions">
              <button
                type="button"
                className="secondary"
                onClick={() => void draft.saved.resolveConflict(true)}
              >
                Keep this tab's draft
              </button>
              <button type="button" className="secondary" onClick={loadSaved}>
                Load saved draft
              </button>
            </div>
          ) : (
            <button type="button" className="text-button" onClick={() => void draft.saved.retry()}>
              Retry saving draft
            </button>
          )}
          {!draft.saved.conflict && (
            <button type="button" className="text-button" onClick={draft.withoutRecovery}>
              Keep draft only in this tab
            </button>
          )}
        </div>
      )}
    </section>
  );
}
