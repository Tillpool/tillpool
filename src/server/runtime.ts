import { checkPrivateServiceData } from "./private-directory.js";
import dns from "node:dns/promises";
import { once } from "node:events";
import { chmodSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { AnalysisService } from "./analysis-service.js";
import { DocumentStore } from "./documents.js";
import { appServer } from "./http.js";
import { MediaService } from "./media.js";
import { RecoveryService } from "./recovery.js";
import { SecretaryService } from "./secretary.js";
import { SQLiteStore } from "./store.js";
import type { Sessions } from "./sessions.js";
import { removeInterruptedWorkingDirectories } from "./working-directories.js";

export async function resolveServiceHost(host: string) {
  const address = host === "localhost" ? (await dns.lookup(host)).address : host;
  if (address !== "127.0.0.1" && address !== "::1")
    throw new Error("Bind to loopback and place a TLS reverse proxy in front of the service.");
  return address;
}

/** One owned local runtime. Callers supply their authentication and independent data directory. */
export async function startService(options: {
  data: string;
  webRoot: string;
  accessKey: string;
  sessions: Sessions;
  host?: string;
  port?: number;
  cookieName?: string;
  documentsDirectory?: string;
  portableDocumentNames?: boolean;
}) {
  const host = await resolveServiceHost(options.host ?? "127.0.0.1");
  const data = resolve(options.data),
    webRoot = resolve(options.webRoot);
  await checkPrivateServiceData(data, webRoot);
  mkdirSync(data, { recursive: true, mode: 0o700 });
  chmodSync(data, 0o700);
  const store = new SQLiteStore(join(data, "ledger.sqlite"));
  let analysis: AnalysisService | undefined,
    media: MediaService | undefined,
    secretary: SecretaryService | undefined,
    recovery: RecoveryService | undefined;
  let server: ReturnType<typeof appServer> | undefined;
  let closing: Promise<void> | undefined;
  const close = () =>
    (closing ??= (async () => {
      media?.stopAccepting();
      const recoveryStopped = recovery?.close();
      secretary?.stopAccepting();
      analysis?.stopAccepting();
      if (server?.listening) {
        const stopped = once(server, "close");
        server.close();
        server.closeIdleConnections();
        const deadline = setTimeout(() => server?.closeAllConnections(), 5000);
        deadline.unref();
        try {
          await stopped;
        } finally {
          clearTimeout(deadline);
        }
      }
      await Promise.allSettled([
        media?.close(),
        secretary?.close(),
        analysis?.close(),
        recoveryStopped,
      ]);
      store.close();
    })());
  try {
    const documents = new DocumentStore(
      join(data, "document-storage.json"),
      join(data, "documents"),
      options.documentsDirectory,
      options.portableDocumentNames,
      webRoot,
    );
    await documents.settings();
    recovery = new RecoveryService(store, documents, data, webRoot);
    await recovery.status();
    analysis = new AnalysisService(store, documents, data);
    media = new MediaService(store, documents, data);
    secretary = new SecretaryService(store, analysis, data, undefined, true, media);
    server = appServer(
      store,
      options.accessKey,
      webRoot,
      options.sessions,
      options.cookieName,
      documents,
      recovery,
      analysis,
      secretary,
      media,
    );
    server.listen(options.port ?? 0, host);
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Local service did not acquire a port.");
    await removeInterruptedWorkingDirectories(data);
    return { server, port: address.port, close };
  } catch (error) {
    await close();
    throw error;
  }
}
