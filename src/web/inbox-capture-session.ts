import type { Command } from "../shared/domain.js";
import { canonical } from "../shared/validation.js";
import { MAX_DOCUMENT_BYTES, type DocumentRef, type IntakeItem } from "../shared/workspace.js";

export interface InboxCaptureDraft {
  title: string;
  text: string;
  kind: IntakeItem["kind"];
  bookId: string;
  personId: string;
  instructions: NonNullable<IntakeItem["instructions"]>;
  files: { file: File; id: string }[];
}
type SaveDocument = (
  file: File,
  id: string,
  progress: (message: string) => void,
) => Promise<DocumentRef>;

/** One composer session: completed uploads and command identity survive failed saves. */
export class InboxCaptureSession {
  private uploaded = new Map<string, DocumentRef>();
  private pending?: { signature: string; command: Command; item: IntakeItem };

  async prepare(
    draft: InboxCaptureDraft,
    revision: number,
    saveDocument: SaveDocument,
    progress: (message: string) => void,
  ): Promise<{ command: Command; item: IntakeItem }> {
    if (!draft.text.trim() && !draft.files.length)
      throw Error("Write a note or attach a document.");
    if (draft.files.length > 100) throw Error("Choose up to 100 files per item.");
    if (
      (draft.instructions.revisionMode === "apply" ||
        draft.instructions.expenseAccountId ||
        draft.instructions.incomeAccountId) &&
      !draft.instructions.text.trim()
    )
      throw Error("Write Secretary instructions before enabling automatic filing or corrections.");
    // Validate the whole selection before starting an upload, including later files.
    for (const { file } of draft.files) {
      if (!file.size) throw Error(`“${file.name}” is empty. Remove it or choose another file.`);
      if (file.size > MAX_DOCUMENT_BYTES)
        throw Error(`“${file.name}” exceeds the 1 GB limit. Remove it or choose a smaller file.`);
    }
    const signature = canonical({ ...draft, files: draft.files.map(({ id }) => id) });
    if (this.pending?.signature !== signature) {
      const refs: DocumentRef[] = [];
      for (const { file, id } of draft.files) {
        let document = this.uploaded.get(id);
        if (!document) {
          document = await saveDocument(file, id, progress);
          this.uploaded.set(id, document);
        }
        refs.push(document);
      }
      const hasAnyInstructions =
        draft.instructions.text.trim() ||
        draft.instructions.targetIds.length > 0 ||
        draft.instructions.expenseAccountId ||
        draft.instructions.incomeAccountId;
      const item: IntakeItem = {
        id: crypto.randomUUID(),
        title:
          draft.title.trim() ||
          draft.files[0]?.file.name.slice(0, 200) ||
          draft.text.trim().split("\n")[0]!.slice(0, 100),
        text: draft.text,
        kind: draft.kind,
        bookId: draft.bookId,
        personId: draft.personId,
        documents: refs,
        status: "new",
        recordedAt: new Date().toISOString(),
        transactionIds: [],
        ...(hasAnyInstructions ? { instructions: structuredClone(draft.instructions) } : {}),
      };
      this.pending = {
        signature,
        item,
        command: {
          id: crypto.randomUUID(),
          expectedRevision: revision,
          type: "workspace-change",
          payload: { kind: "intake", value: item },
        },
      };
    }
    return {
      item: this.pending.item,
      command: { ...this.pending.command, expectedRevision: revision },
    };
  }

  reset() {
    this.pending = undefined;
    this.uploaded.clear();
  }
}
