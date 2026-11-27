export function SecretaryDraftFeedback({
  draft,
  active,
  disabled = false,
}: {
  draft: {
    ready: boolean;
    saving: boolean;
    saved: boolean;
    warning: string;
    conflict: boolean;
    retry: () => Promise<unknown>;
    resolveConflict: (keepLocal: boolean) => Promise<unknown>;
  };
  active: boolean;
  disabled?: boolean;
}) {
  return (
    <div className="secretary-draft-feedback" data-draft-ready={draft.ready}>
      <p className="quiet" role={draft.warning ? "alert" : "status"}>
        {draft.warning ||
          (!draft.ready
            ? "Loading saved draft…"
            : draft.saving
              ? "Saving draft…"
              : active
                ? draft.saved
                  ? "Draft saved on this device."
                  : "Draft stays in this tab."
                : "Drafts save on this device.")}
      </p>
      {draft.conflict ? (
        <div className="button-row">
          <button
            type="button"
            className="secondary"
            disabled={disabled}
            onClick={() => void draft.resolveConflict(true)}
          >
            Keep my draft
          </button>
          <button
            type="button"
            className="text-button"
            disabled={disabled}
            onClick={() => void draft.resolveConflict(false)}
          >
            Use other saved draft
          </button>
        </div>
      ) : (
        draft.warning && (
          <button
            type="button"
            className="text-button"
            disabled={disabled}
            onClick={() => void draft.retry()}
          >
            Retry saving draft
          </button>
        )
      )}
    </div>
  );
}
