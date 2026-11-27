import { useMemo } from "react";
import type { Workspace } from "../shared/domain.js";
import type { Storage } from "../shared/storage.js";
import type { DocumentRef } from "../shared/workspace.js";
import { check, DomainError } from "../shared/validation.js";
import { AuthenticationError } from "./storage.js";
import { DocumentStorage } from "./documents.js";
import {
  createBrowserRecoverySink,
  documentRecoverySource,
  RecoveryPanel,
  type RecoveryScheduleClient,
  type RecoveryScheduleStatus,
} from "./recovery.js";

async function scheduleRequest(path: string, value?: unknown): Promise<RecoveryScheduleStatus> {
  const response = await fetch(`/api/recovery/${path}`, {
    credentials: "same-origin",
    cache: "no-store",
    ...(value === undefined
      ? {}
      : {
          method: "POST",
          headers: { "X-Tillpool-Request": "1", "Content-Type": "application/json" },
          body: JSON.stringify(value),
        }),
  });
  if (response.status === 401)
    throw new AuthenticationError("Unlock the service to manage recovery backups.");
  let result: RecoveryScheduleStatus & { error?: string };
  try {
    result = await response.json();
  } catch {
    throw new Error("The recovery service response could not be read. Retry the request.");
  }
  if (!response.ok) throw new DomainError(result.error ?? "Recovery request failed.");
  return result;
}
export const serviceScheduleClient: RecoveryScheduleClient = {
  status: () => scheduleRequest("status"),
  configure: (settings) => scheduleRequest("settings", settings),
  backupNow: () => scheduleRequest("backup-now", {}),
};

/** Each preview has isolated OPFS staging and a captured destination, including empty bundles. */
export async function createDocumentRecoverySink(
  documents: DocumentStorage,
  location: DocumentRef["location"],
) {
  const target = await documents.recoveryDestination();
  check(
    target.location === location,
    "Document destination changed. Verify the recovery bundle again with current storage settings.",
  );
  const sink = await createBrowserRecoverySink((file, ref) =>
    documents.publishRecovery(file, ref, location, target.verify),
  );
  return {
    ...sink,
    async commit() {
      await target.verify();
      await sink.commit();
      await target.verify();
    },
  };
}

export interface CompleteRecoveryPanelProps {
  workspace: Workspace | null;
  busy: boolean;
  run: <T>(fn: () => Promise<T>, success?: string) => Promise<T | undefined>;
  restored: (workspace: Workspace) => void;
  storage: Storage;
  documents: DocumentStorage;
}
export function CompleteRecoveryPanel(props: CompleteRecoveryPanelProps) {
  const { documents } = props;
  const source = useMemo(() => documentRecoverySource(documents), [documents]);
  const createSink = useMemo(
    () => (location: DocumentRef["location"]) => createDocumentRecoverySink(documents, location),
    [documents],
  );
  return (
    <RecoveryPanel
      {...props}
      source={source}
      createSink={createSink}
      schedule={documents.local ? undefined : serviceScheduleClient}
    />
  );
}
