import type { MediaService } from "./media.js";
import { mediaRecord, mediaEntries, retainedMediaDocuments } from "../shared/media.js";
import type { AnalysisService } from "./analysis-service.js";
import type { SecretaryService } from "./secretary.js";
import type { RecoveryService } from "./recovery.js";
import { analyzeDocument, documentAnalysisCapabilities } from "./document-analysis.js";
import { MAX_ANALYSIS_BYTES } from "../shared/document-review.js";
import { workspaceData } from "../shared/workspace.js";
import { toUSVString } from "node:util";
import { pipeline } from "node:stream/promises";
import { DocumentStore, DOCUMENT_CHUNK_BYTES } from "./documents.js";
import { validateDocument } from "../shared/workspace.js";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { constants } from "node:fs";
import { open, realpath, type FileHandle } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";
import { createGzip, gzipSync } from "node:zlib";
import {
  DomainError,
  MAX_STATE_BYTES,
  SCHEMA_VERSION,
  validateState,
  type Command,
  type Setup,
  type Workspace,
} from "../shared/domain.js";
import type { Storage } from "../shared/storage.js";
import { MemorySessions, type Sessions } from "./sessions.js";

const hash = (s: string) => createHash("sha256").update(s).digest();
class RequestTooLarge extends Error {}
const GZIP_ACCEPT_RE = /(?:^|,)\s*gzip(?:\s*;\s*q=(?!0(?:\.0+)?(?:\s*,|$))[\d.]+)?(?:\s*,|$)/i;
const COMPRESSIBLE_EXTS = new Set([
  ".html",
  ".js",
  ".mjs",
  ".wasm",
  ".css",
  ".json",
  ".svg",
  ".webmanifest",
]);
const MIN_COMPRESS_BYTES = 1024;
const MAX_CACHED_STATIC_BYTES = 2 * 1024 * 1024;
const MAX_STATIC_CACHE_ENTRIES = 32;

function acceptsGzip(req: IncomingMessage): boolean {
  const header = req.headers["accept-encoding"];
  return typeof header === "string" && GZIP_ACCEPT_RE.test(header);
}

export function appServer(
  store: Storage,
  accessKey: string,
  webRoot: string,
  sessions: Sessions = new MemorySessions(),
  cookieName = "tillpool_session",
  documents?: DocumentStore,
  recovery?: RecoveryService,
  analysis?: AnalysisService,
  secretary?: SecretaryService,
  media?: MediaService,
) {
  if (!/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(cookieName))
    throw new Error("Invalid session cookie name.");
  const sessionCookie = new RegExp(`(?:^|;\\s*)${cookieName}=([a-f0-9]{64})(?:;|$)`);
  const accessKeyHash = hash(accessKey);
  let analysisRunning = false;
  let resolvedWebRoot: Promise<string> | undefined;
  const attempts = new Map<string, { count: number; start: number }>();
  let cachedWorkspaceGzip: { key: string; bytes: Buffer } | null = null;
  const staticGzipCache = new Map<string, Buffer>();
  const sendWorkspace = (req: IncomingMessage, res: ServerResponse, workspace: Workspace) => {
    const serialized = store.serializeWorkspace?.(workspace);
    if (serialized)
      sendRawJson(req, res, 200, serialized, `${workspace.slotId}:${workspace.state.revision}`);
    else sendJson(req, res, 200, workspace);
  };
  const sendJson = (req: IncomingMessage, res: ServerResponse, status: number, value: unknown) => {
    sendRawJson(req, res, status, JSON.stringify(value));
  };
  const sendRawJson = (
    req: IncomingMessage,
    res: ServerResponse,
    status: number,
    raw: string,
    workspaceKey?: string,
  ) => {
    res.setHeader("Content-Type", "application/json");
    if (raw.length >= MIN_COMPRESS_BYTES) {
      res.setHeader("Vary", "Accept-Encoding");
      if (acceptsGzip(req)) {
        let compressed: Buffer;
        if (workspaceKey && cachedWorkspaceGzip?.key === workspaceKey) {
          compressed = cachedWorkspaceGzip.bytes;
        } else {
          compressed = gzipSync(Buffer.from(raw, "utf8"), { level: 3 });
          if (workspaceKey) cachedWorkspaceGzip = { key: workspaceKey, bytes: compressed };
        }
        res.setHeader("Content-Encoding", "gzip");
        res.setHeader("Content-Length", compressed.length);
        res.writeHead(status);
        res.end(compressed);
        return;
      }
    }
    const buf = Buffer.from(raw, "utf8");
    res.setHeader("Content-Length", buf.length);
    res.writeHead(status);
    res.end(buf);
  };
  return createServer((req, res) => {
    void handle(req, res).catch((error) => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (error instanceof RequestTooLarge) {
        res.setHeader("Connection", "close");
        json(res, 413, { error: error.message });
        return;
      }
      json(res, error instanceof DomainError ? (error.code === "conflict" ? 409 : 400) : 500, {
        error:
          error instanceof DomainError
            ? error.message
            : "Unable to complete the request. Refresh to check the current state before retrying.",
      });
    });
  });
  async function handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'",
    );
    let url: URL;
    try {
      url = new URL(req.url ?? "/", "http://localhost");
    } catch {
      res.writeHead(400);
      res.end();
      return;
    }
    if (url.pathname === "/health") {
      json(res, 200, { ok: true, schemaVersion: SCHEMA_VERSION });
      return;
    }
    if (url.pathname.startsWith("/api/")) {
      res.setHeader("Cache-Control", "no-store");
      const forwardedProto = String(req.headers["x-forwarded-proto"] ?? "")
        .split(",")[0]!
        .trim()
        .toLowerCase();
      const secure = forwardedProto === "https";
      const post = req.method === "POST";
      if (
        post &&
        (req.headers["x-tillpool-request"] !== "1" ||
          (req.headers["content-type"] !== "application/json" &&
            !(
              url.pathname.match(/^\/api\/documents\/[a-zA-Z0-9-]+\/chunk$/) &&
              req.headers["content-type"] === "application/octet-stream"
            )))
      ) {
        json(res, 403, { error: "Use the application to submit changes." });
        return;
      }
      if (
        req.headers.origin &&
        req.headers.origin !== `${secure ? "https" : "http"}://${req.headers.host}`
      ) {
        json(res, 403, { error: "Cross-origin requests are not allowed." });
        return;
      }
      const token = sessionCookie.exec(req.headers.cookie ?? "")?.[1];
      const cookie = `; Path=/; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}`;
      if (url.pathname === "/api/login" && post) {
        const b = await body(req, 4096),
          now = Date.now();
        if (typeof b.key !== "string" || !timingSafeEqual(hash(b.key), accessKeyHash)) {
          // A proxy shares one socket address across clients. Failed attempts
          // must not prevent a household with the correct key from unlocking.
          const address = req.socket.remoteAddress ?? "local";
          if (attempts.size > 64) {
            for (const [key, value] of attempts)
              if (now - value.start > 60000) attempts.delete(key);
          }
          const attempt = attempts.get(address) ?? { count: 0, start: now };
          if (now - attempt.start > 60000) {
            attempt.count = 0;
            attempt.start = now;
          }
          attempts.set(address, attempt);
          if (++attempt.count > 12) {
            json(res, 429, { error: "Too many unlock attempts. Try again in a minute." });
            return;
          }
          json(res, 401, { error: "Access key was not recognized." });
          return;
        }
        sessions.purge(now);
        const replacement = randomBytes(32).toString("hex");
        sessions.set(replacement, now + 12 * 3600000);
        if (token) sessions.delete(token);
        res.setHeader("Set-Cookie", `${cookieName}=${replacement}${cookie}; Max-Age=43200`);
        json(res, 200, { ok: true });
        return;
      }
      if (!unlocked(res, token)) return;
      if (media && req.method === "GET" && url.pathname === "/api/media/status") {
        sendJson(req, res, 200, await media.status());
        return;
      }
      const analysisRoute = /^\/api\/analysis\/jobs\/([a-f0-9-]+)(?:\/(cancel))?$/.exec(
        url.pathname,
      );
      if (secretary && req.method === "GET") {
        if (url.pathname === "/api/secretary/status") {
          sendJson(req, res, 200, await secretary.status());
          return;
        }
        const report = /^\/api\/secretary\/reports\/([a-zA-Z0-9-]+)$/.exec(url.pathname);
        if (report) {
          sendJson(req, res, 200, await secretary.reportDetails(report[1]!));
          return;
        }
      }
      if (analysis && req.method === "GET") {
        if (url.pathname === "/api/analysis/settings") {
          json(res, 200, analysis.status());
          return;
        }
        if (url.pathname === "/api/analysis/jobs") {
          sendJson(req, res, 200, await analysis.list(url.searchParams.get("itemId")));
          return;
        }
        if (analysisRoute && !analysisRoute[2]) {
          sendJson(req, res, 200, await analysis.get(analysisRoute[1]!));
          return;
        }
      }
      if (recovery && url.pathname === "/api/recovery/status" && req.method === "GET") {
        json(res, 200, await recovery.status());
        return;
      }
      if (
        documents &&
        url.pathname === "/api/document-analysis/capabilities" &&
        req.method === "GET"
      ) {
        json(res, 200, await documentAnalysisCapabilities());
        return;
      }
      if (documents && url.pathname === "/api/document-storage" && req.method === "GET") {
        json(res, 200, await documents.settings());
        return;
      }
      const documentRoute = /^\/api\/documents\/([a-zA-Z0-9-]+)(?:\/(chunk|finish|cancel))?$/.exec(
        url.pathname,
      );
      if (documents && documentRoute && req.method === "GET" && !documentRoute[2]) {
        const workspace = await store.load();
        // A historical original may also be a still-retained replacement. Its
        // original-role lifecycle must not hide bytes required by that other role.
        const retainedReplacement =
          workspace &&
          mediaEntries(workspace.state).some((e) => e.record.replacement?.id === documentRoute[1]);
        const record =
          workspace && !retainedReplacement
            ? mediaRecord(workspace.state, documentRoute[1]!)
            : null;
        if (record?.deletedAt && !record.replacement)
          throw new DomainError(
            "This original was permanently deleted. Its deletion history and any retained text are available in Storage & media.",
          );
        const { doc, stream } = await documents.download(
          record?.deletedAt && record.replacement ? record.replacement.id : documentRoute[1]!,
        );
        res.setHeader("Content-Type", "application/octet-stream");
        res.setHeader(
          "Content-Disposition",
          `attachment; filename*=UTF-8''${encodeURIComponent(toUSVString(doc.name)).replace(
            /['()*]/g,
            (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
          )}`,
        );
        res.setHeader("Content-Length", doc.size);
        await pipeline(stream, res);
        return;
      }
      if (documents && documentRoute && post && documentRoute[2] === "chunk") {
        const bytes = await readBody(
          req,
          DOCUMENT_CHUNK_BYTES,
          "Upload chunks must be at most 4 MB.",
        );
        if (!unlocked(res, token)) return;
        const rawOffset = url.searchParams.get("offset") ?? "";
        if (!/^(?:0|[1-9][0-9]*)$/.test(rawOffset)) throw new DomainError("Invalid upload offset.");
        const offset = Number(rawOffset);
        json(res, 200, await documents.append(documentRoute[1]!, offset, bytes));
        return;
      }
      if (url.pathname === "/api/workspace" && req.method === "GET") {
        if (store.loadWorkspaceJson) {
          const snap = await store.loadWorkspaceJson();
          if (!snap) sendRawJson(req, res, 200, "null");
          else sendRawJson(req, res, 200, snap.json, `${snap.slotId}:${snap.revision}`);
        } else sendJson(req, res, 200, await store.load());
        return;
      }
      if (
        req.method === "GET" &&
        url.pathname === "/api/workspace-history" &&
        store.workspaceHistory
      ) {
        sendJson(req, res, 200, await store.workspaceHistory());
        return;
      }
      const workspaceCopy = /^\/api\/workspace-history\/([^/]+)$/.exec(url.pathname);
      if (req.method === "GET" && workspaceCopy && store.readWorkspaceCopy) {
        let slotId: string;
        try {
          slotId = decodeURIComponent(workspaceCopy[1]!);
        } catch {
          throw new DomainError("Invalid retained copy ID.");
        }
        sendJson(req, res, 200, await store.readWorkspaceCopy(slotId));
        return;
      }
      if (!post) {
        json(res, 405, { error: "Unsupported request method." });
        return;
      }
      const b = await body(req);
      if (!unlocked(res, token)) return;
      if (media) {
        if (url.pathname === "/api/media/jobs") {
          json(res, 202, await media.start(b));
          return;
        }
        if (url.pathname === "/api/media/policy") {
          json(res, 200, await media.policy(b));
          return;
        }
        const cancel = /^\/api\/media\/jobs\/([a-f0-9-]+)\/cancel$/.exec(url.pathname);
        if (cancel) {
          json(res, 200, await media.cancel(cancel[1]!));
          return;
        }
      }
      if (secretary) {
        if (url.pathname === "/api/secretary/permissions") {
          json(res, 200, await secretary.suggestPermissions(b));
          return;
        }
        if (url.pathname === "/api/secretary/instructions") {
          json(res, 200, await secretary.instruct(b));
          return;
        }
        if (url.pathname === "/api/secretary/queue") {
          json(res, 200, await secretary.enqueue(b));
          return;
        }
        if (url.pathname === "/api/secretary/queue-action") {
          json(res, 200, await secretary.changeQueuedTask(b));
          return;
        }
        if (url.pathname === "/api/secretary/session") {
          json(res, 200, await secretary.session(b));
          return;
        }
        if (url.pathname === "/api/secretary/settings") {
          json(res, 200, await secretary.configure(b));
          return;
        }
        if (url.pathname === "/api/secretary/templates") {
          json(res, 200, await secretary.template(b));
          return;
        }
        if (url.pathname === "/api/secretary/import-templates") {
          json(res, 200, await secretary.importTemplates(b));
          return;
        }
        if (url.pathname === "/api/secretary/retry") {
          json(res, 200, await secretary.retry(b));
          return;
        }
        if (url.pathname === "/api/secretary/reply") {
          json(res, 200, await secretary.reply(b));
          return;
        }
      }
      if (analysis) {
        if (url.pathname === "/api/analysis/models") {
          json(res, 200, await analysis.models(b));
          return;
        }
        if (url.pathname === "/api/analysis/settings") {
          json(res, 200, await analysis.configure(b));
          return;
        }
        if (url.pathname === "/api/analysis/check-runner") {
          json(res, 200, await analysis.checkRunner());
          return;
        }
        if (url.pathname === "/api/analysis/jobs") {
          json(res, 202, await analysis.start(b));
          return;
        }
        if (analysisRoute?.[2] === "cancel") {
          json(res, 200, await analysis.cancel(analysisRoute[1]!));
          return;
        }
      }
      if (recovery && url.pathname === "/api/recovery/settings") {
        json(res, 200, await recovery.configure(b as Parameters<RecoveryService["configure"]>[0]));
        return;
      }
      if (recovery && url.pathname === "/api/recovery/backup-now") {
        await recovery.backupNow();
        json(res, 200, await recovery.status());
        return;
      }
      if (documents && url.pathname === "/api/document-analysis") {
        if (analysis)
          throw new DomainError(
            "Use Read documents in the inbox to start a background analysis job.",
          );
        if (analysisRunning) {
          json(res, 429, { error: "Another document is being analyzed. Retry shortly." });
          return;
        }
        const current = await store.load();
        const ref =
          current &&
          workspaceData(current.state)
            .inbox.flatMap((i) => i.documents)
            .find((d) => d.id === b.documentId);
        if (!ref) throw new DomainError("Choose a document saved in the active workspace inbox.");
        if (ref.size > MAX_ANALYSIS_BYTES)
          throw new DomainError(
            "Analysis is limited to 50 MB per file. The complete original remains stored.",
          );
        analysisRunning = true;
        try {
          await documents.verify(ref);
          const { stream } = await documents.download(ref.id);
          const chunks: Buffer[] = [];
          let size = 0;
          const digest = createHash("sha256");
          for await (const chunk of stream) {
            size += chunk.length;
            if (size > MAX_ANALYSIS_BYTES)
              throw new DomainError("Document exceeds analysis limit.");
            digest.update(chunk);
            chunks.push(Buffer.from(chunk));
          }
          if (size !== ref.size || digest.digest("hex") !== ref.sha256)
            throw new DomainError(
              "Document checksum failed. Review the stored original or a backup.",
            );
          json(
            res,
            200,
            await analyzeDocument(ref, new Blob(chunks.map((chunk) => Uint8Array.from(chunk)))),
          );
        } finally {
          analysisRunning = false;
        }
        return;
      }
      if (documents && url.pathname === "/api/document-storage") {
        json(res, 200, await documents.configure(b.directory));
        return;
      }
      if (documents && url.pathname === "/api/documents/start") {
        json(res, 200, await documents.start(b.document));
        return;
      }
      if (documents && documentRoute && documentRoute[2] === "finish") {
        json(res, 200, await documents.finish(documentRoute[1]!));
        return;
      }
      if (documents && documentRoute && documentRoute[2] === "cancel") {
        await documents.cancel(documentRoute[1]!);
        json(res, 200, { ok: true });
        return;
      }
      if (documents && url.pathname === "/api/command") {
        const command = b.command as Command | undefined;
        if (
          command &&
          typeof command === "object" &&
          command.type === "workspace-change" &&
          command.payload &&
          typeof command.payload === "object" &&
          command.payload.kind === "intake"
        ) {
          const intake = command.payload.value as { documents?: unknown } | null | undefined;
          if (!intake || typeof intake !== "object" || !Array.isArray(intake.documents))
            throw new DomainError("Invalid intake documents.");
          if (intake.documents.length > 100)
            throw new DomainError("Attach at most 100 documents to one inbox item.");
          const current = intake.documents.length ? await store.load() : null;
          for (const rawDoc of intake.documents) {
            const validated = validateDocument(rawDoc);
            if (!current || !mediaRecord(current.state, validated.id).deletedAt)
              await documents.verify(validated);
          }
        }
      }
      if (url.pathname === "/api/logout") {
        sessions.delete(token);
        res.setHeader("Set-Cookie", `${cookieName}=${cookie}; Max-Age=0`);
        json(res, 200, { ok: true });
      } else if (url.pathname === "/api/create")
        sendWorkspace(req, res, await store.create(b.setup as Setup));
      else if (url.pathname === "/api/command")
        sendWorkspace(req, res, await store.execute(b.slotId as string, b.command as Command));
      else if (url.pathname === "/api/restore") {
        const state = validateState(b.state),
          activate = () =>
            store.restore(
              state,
              b.expectedSlot as string | null,
              b.expectedRevision as number | null,
            );
        if (b.verifyDocuments === true) {
          if (!documents) throw new DomainError("Complete recovery requires document storage.");
          sendWorkspace(
            req,
            res,
            await documents.withVerifiedDocuments(retainedMediaDocuments(state), activate),
          );
        } else sendWorkspace(req, res, await activate());
      } else json(res, 404, { error: "Unknown API request." });
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405);
      res.end();
      return;
    }
    let path: string;
    try {
      path = decodeURIComponent(url.pathname);
    } catch {
      res.writeHead(400);
      res.end();
      return;
    }
    if (path.split("/").some((part) => part.startsWith("."))) {
      res.writeHead(403);
      res.end();
      return;
    }
    // Keep the root once resolved, but retry if a request arrived before the web build existed.
    const root = await (resolvedWebRoot ??= realpath(resolve(webRoot)).catch((error: unknown) => {
      resolvedWebRoot = undefined;
      throw error;
    }));
    let file = resolve(root, `.${path.endsWith("/") ? `${path}index.html` : path}`);
    if (!file.startsWith(`${root}${sep}`)) {
      res.writeHead(403);
      res.end();
      return;
    }
    let asset: FileHandle;
    try {
      file = await realpath(file);
      const rel = file.slice(root.length + 1);
      if (
        !file.startsWith(`${root}${sep}`) ||
        rel.split(sep).some((part) => part.startsWith("."))
      ) {
        res.writeHead(403);
        res.end();
        return;
      }
      asset = await open(
        file,
        constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0),
      );
    } catch {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    try {
      const entry = await asset.stat({ bigint: true });
      if (!entry.isFile()) {
        res.writeHead(404);
        res.end();
        return;
      }
      const types: Record<string, string> = {
        ".html": "text/html; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".mjs": "text/javascript; charset=utf-8",
        ".wasm": "application/wasm",
        ".css": "text/css; charset=utf-8",
        ".json": "application/json",
        ".svg": "image/svg+xml",
        ".webmanifest": "application/manifest+json",
      };
      const ext = extname(file);
      const size = Number(entry.size);
      const rel = file.slice(root.length + 1);
      const cacheControl =
        rel.startsWith(`assets${sep}`) || rel.startsWith(`local${sep}assets${sep}`)
          ? "public, max-age=31536000, immutable"
          : "no-cache";
      const etag = `W/"${size}-${entry.mtimeNs}"`;
      const compressible = COMPRESSIBLE_EXTS.has(ext) && size >= MIN_COMPRESS_BYTES;
      res.setHeader("Cache-Control", cacheControl);
      res.setHeader("ETag", etag);
      if (compressible) res.setHeader("Vary", "Accept-Encoding");
      if (req.headers["if-none-match"] === etag) {
        res.writeHead(304);
        res.end();
        return;
      }
      res.setHeader("Content-Type", types[ext] ?? "application/octet-stream");
      if (req.method === "HEAD") {
        res.setHeader("Content-Length", size);
        res.writeHead(200);
        res.end();
      } else if (compressible && acceptsGzip(req)) {
        if (size <= MAX_CACHED_STATIC_BYTES) {
          const cacheKey = `${file}:${entry.ino}:${size}:${entry.mtimeNs}`;
          let compressed = staticGzipCache.get(cacheKey);
          if (compressed) {
            staticGzipCache.delete(cacheKey);
            staticGzipCache.set(cacheKey, compressed);
          } else {
            compressed = gzipSync(await asset.readFile(), { level: 6 });
            if (staticGzipCache.size >= MAX_STATIC_CACHE_ENTRIES) {
              const oldest = staticGzipCache.keys().next().value;
              if (oldest !== undefined) staticGzipCache.delete(oldest);
            }
            staticGzipCache.set(cacheKey, compressed);
          }
          res.setHeader("Content-Encoding", "gzip");
          res.setHeader("Content-Length", compressed.length);
          res.writeHead(200);
          res.end(compressed);
        } else {
          res.setHeader("Content-Encoding", "gzip");
          res.writeHead(200);
          await pipeline(asset.createReadStream(), createGzip({ level: 4 }), res);
        }
      } else {
        res.setHeader("Content-Length", size);
        res.writeHead(200);
        await pipeline(asset.createReadStream(), res);
      }
    } finally {
      await asset.close();
    }
  }

  function unlocked(res: ServerResponse, token: string | undefined): token is string {
    if (token && (sessions.get(token) ?? 0) > Date.now()) return true;
    json(res, 401, { error: "Service is locked." });
    return false;
  }
}
function json(res: ServerResponse, status: number, value: unknown) {
  res.setHeader("Content-Type", "application/json");
  res.writeHead(status);
  res.end(JSON.stringify(value));
}
async function body(
  req: IncomingMessage,
  maxBytes = MAX_STATE_BYTES + 65536,
): Promise<Record<string, unknown>> {
  const bytes = await readBody(req, maxBytes, "Request is too large.");
  try {
    const value: unknown = JSON.parse(bytes.toString("utf8"));
    if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error();
    return value as Record<string, unknown>;
  } catch {
    throw new DomainError("Invalid JSON request.");
  }
}

async function readBody(req: IncomingMessage, maxBytes: number, message: string) {
  const declared = Number(req.headers["content-length"]);
  if (declared > maxBytes) {
    // Briefly discard a bounded body so a TCP reset does not swallow the 413
    // while a client is still finishing a slightly oversized upload.
    if (declared <= maxBytes + 64 * 1024 && !req.complete) {
      const drained = once(req, "end", { signal: AbortSignal.timeout(1000) });
      req.resume();
      await drained.catch(() => req.pause());
    }
    throw new RequestTooLarge(message);
  }
  const chunks: Buffer[] = [];
  let size = 0;
  // Leave the socket open long enough to send the 413 before closing it.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBytes) throw new RequestTooLarge(message);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}
