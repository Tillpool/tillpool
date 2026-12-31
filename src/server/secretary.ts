import { sourceContainsAmount } from "../shared/agent-evidence.js";
import { secretaryPreparationContext } from "../shared/secretary-preparations.js";
import {
  readSecretaryMessage,
  MAX_SECRETARY_LINKS,
  type SecretaryMessage,
  type SecretaryMessageDraft,
} from "../shared/secretary-messages.js";
import { inboxApprovalKey, type InboxFilingGrant } from "../shared/inbox-approval.js";
import { addInboxReply, validateInboxReplyRequest } from "../shared/inbox-replies.js";
import type { MediaService } from "./media.js";
import { mediaRecord, type MediaRecord } from "../shared/media.js";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import {
  inboxAllowsFiling,
  inboxFilingAccount,
  inboxNeedsApproval,
} from "../shared/inbox-filing.js";
import type { Storage } from "../shared/storage.js";
import type { Workspace } from "../shared/domain.js";
import { DomainError, voidFor } from "../shared/domain.js";
import {
  secretaryTaskContext,
  secretaryTaskScope,
  checkSecretaryTaskSize,
  validateSecretaryTaskRequest,
  validateSecretaryTaskDecision,
  type SecretaryTaskReport,
  type SecretaryTaskContext,
  type SecretaryTaskAction,
  type SecretaryTaskScope,
  type SecretaryTaskHistoryAction,
} from "../shared/secretary-tasks.js";
import {
  actionKey,
  actionPermission,
  needsPermissionFollowUp,
  permissionLabels,
  taskPermissions,
  withTaskPermissions,
  validatePermissionApproval,
  validatePermissionGeneration,
  type SecretaryPermission,
} from "../shared/secretary-permissions.js";
import { transactionRecords } from "../shared/transactions.js";
import { money, parseMoney } from "../shared/money.js";
import { canonical, check, id, integer, object } from "../shared/validation.js";
import {
  workspaceData,
  validateWorkspaceValue,
  personName,
  intakeTransactionIds,
  intakeSource,
  type IntakeItem,
} from "../shared/workspace.js";
import {
  reviewDocuments,
  findDocumentDuplicates,
  type DocumentProposal,
  type DocumentReview,
} from "../shared/document-review.js";
import {
  defaultSecretarySettings,
  validateSecretarySettings,
  secretaryWindow,
  secretaryClock,
  intakeDraft,
  draftScope,
  completeSecretaryDraft,
  validateSecretaryTemplate,
  applySecretaryTemplateBatch,
  secretaryTemplateEntries,
  secretaryTransactionDrafts,
  secretaryCanProcess,
  secretaryDraftSummary,
  secretaryNoteAction,
  secretaryNotesNeedReview,
  type SecretarySettings,
  type SecretaryReport,
  type SecretaryTemplate,
  type SecretaryStatus,
  type SecretaryAdmission,
} from "../shared/secretary.js";
import {
  inboxFingerprint,
  AnalysisJobError,
  type AnalysisService,
  type InstructionSession,
} from "./analysis-service.js";
import {
  documentDrafts,
  revisionTarget,
  hasFiledAmountEvidence,
} from "../shared/document-transactions.js";
import { estimateSecretaryDuration } from "./secretary-timing.js";
import {
  secretaryQueueOccurrence,
  oneTimeReviewRunning,
  validateSecretaryQueueSubmission,
  type SecretaryQueuedTask,
} from "../shared/secretary-queue.js";

type Analysis = Pick<AnalysisService, "isBusy" | "status" | "processSecretary"> &
  Partial<
    Pick<
      AnalysisService,
      "processInstruction" | "withInstructionSession" | "generatePermissions" | "approveInbox"
    >
  >;
interface Config {
  settings: SecretarySettings;
  revision: number;
  completedDay?: string;
  drainingDay?: string;
  session?: { until?: string };
  paused?: boolean;
}
// The adapter may already have removed malformed fields before the service checks scope.
function feedbackWarnings(adapter?: string, service?: string) {
  return [...new Set([adapter, service].filter(Boolean))].join(" ") || undefined;
}

export class SecretaryService {
  private db: DatabaseSync;
  private stmtConfig: StatementSync;
  private stmtTemplates: StatementSync;
  private stmtReports: StatementSync;
  private stmtRetries: StatementSync;
  private stmtAttempts: StatementSync;
  private stmtInstructionReports: StatementSync;
  private stmtQueuedTasks: StatementSync;
  private active?: { workspace: string; itemId: string };
  private activeTask?: { workspace: string; id: string };
  private phase = "";
  private phaseWorkspace = "";
  private closed = false;
  private dbClosed = false;
  private ticking = false;
  private activeWork?: Promise<unknown>;
  private timer?: ReturnType<typeof setInterval>;
  constructor(
    private store: Storage,
    private analysis: Analysis,
    data: string,
    private clock = () => new Date(),
    autostart = true,
    private media?: MediaService,
  ) {
    mkdirSync(data, { recursive: true, mode: 0o700 });
    const path = join(data, "secretary.sqlite");
    this.db = new DatabaseSync(path);
    chmodSync(path, 0o600);
    this.db.exec(
      "PRAGMA journal_mode=DELETE; PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS config (workspace TEXT PRIMARY KEY,payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS reports (id TEXT PRIMARY KEY, workspace TEXT NOT NULL, payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS templates (id TEXT PRIMARY KEY, workspace TEXT NOT NULL, payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS attempts (workspace TEXT NOT NULL,item TEXT NOT NULL,fingerprint TEXT NOT NULL,PRIMARY KEY(workspace,item,fingerprint)); CREATE TABLE IF NOT EXISTS retries (workspace TEXT NOT NULL,item TEXT NOT NULL,PRIMARY KEY(workspace,item));",
    );
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS instruction_reports (id TEXT PRIMARY KEY,workspace TEXT NOT NULL,payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS instruction_requests (workspace TEXT NOT NULL,id TEXT NOT NULL,payload TEXT NOT NULL, PRIMARY KEY(workspace,id))",
    );
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS queued_tasks (workspace TEXT NOT NULL,id TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(workspace,id)); CREATE TABLE IF NOT EXISTS queue_requests (workspace TEXT NOT NULL,id TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(workspace,id))",
    );
    this.db.exec(
      "CREATE INDEX IF NOT EXISTS idx_reports_workspace ON reports(workspace); CREATE INDEX IF NOT EXISTS idx_templates_workspace ON templates(workspace); CREATE INDEX IF NOT EXISTS idx_instruction_reports_workspace ON instruction_reports(workspace);",
    );
    this.stmtConfig = this.db.prepare("SELECT payload FROM config WHERE workspace=?");
    this.stmtTemplates = this.db.prepare(
      "SELECT payload FROM templates WHERE workspace=? ORDER BY rowid DESC",
    );
    this.stmtReports = this.db.prepare(
      "SELECT json_remove(payload,'$.review','$.drafts') AS payload FROM reports WHERE workspace=? ORDER BY rowid DESC LIMIT 100",
    );
    this.stmtRetries = this.db.prepare("SELECT item FROM retries WHERE workspace=?");
    this.stmtAttempts = this.db.prepare("SELECT item,fingerprint FROM attempts WHERE workspace=?");
    this.stmtInstructionReports = this.db.prepare(
      "SELECT payload FROM instruction_reports WHERE workspace=? ORDER BY rowid DESC LIMIT 20",
    );
    this.stmtQueuedTasks = this.db.prepare(
      `SELECT payload FROM queued_tasks WHERE workspace=? AND (
        json_extract(payload,'$.state') IN ('active','paused') OR id IN (
          SELECT id FROM queued_tasks WHERE workspace=?
          AND json_extract(payload,'$.state') IN ('cancelled','completed')
          ORDER BY json_extract(payload,'$.updatedAt') DESC, rowid DESC LIMIT 20
        ))
        ORDER BY json_extract(payload,'$.state') IN ('active','paused') DESC,
          CASE WHEN json_extract(payload,'$.state') IN ('cancelled','completed')
            THEN json_extract(payload,'$.updatedAt') END DESC, rowid DESC`,
    );
    for (const row of this.db
      .prepare(
        "SELECT id,payload FROM instruction_reports WHERE json_extract(payload,'$.outcome')='running'",
      )
      .all() as { id: string; payload: string }[]) {
      const report = JSON.parse(row.payload) as SecretaryTaskReport;
      report.outcome = "interrupted";
      report.finishedAt = this.clock().toISOString();
      report.summary =
        "Service restarted during this task. Check its action details and transaction history before running it again.";
      for (const action of report.actions)
        if (action.result === "applying")
          action.detail =
            "Interrupted while applying. This action may have completed; inspect its record and command ID.";
      this.db
        .prepare("UPDATE instruction_reports SET payload=? WHERE id=?")
        .run(JSON.stringify(report), row.id);
    }
    // A report may have finished just before shutdown, before its queue row was updated.
    // Older versions also left one-time jobs paused after the only run had finished.
    for (const row of this.db
      .prepare(
        `SELECT workspace,payload FROM queued_tasks WHERE json_extract(payload,'$.lastRun.outcome')='running'
        OR (json_type(payload,'$.lastRun')='object' AND json_extract(payload,'$.timing.kind') <> 'repeat'
            AND json_extract(payload,'$.state') IN ('active','paused'))`,
      )
      .all() as { workspace: string; payload: string }[]) {
      const job = JSON.parse(row.payload) as SecretaryQueuedTask;
      const run = job.lastRun!;
      const saved =
        run.outcome === "running" && run.reportId
          ? (this.db
              .prepare("SELECT payload FROM instruction_reports WHERE workspace=? AND id=?")
              .get(row.workspace, run.reportId) as { payload: string } | undefined)
          : undefined;
      this.finishQueuedTask(row.workspace, job, saved ? JSON.parse(saved.payload) : undefined);
    }
    for (const row of this.db
      .prepare("SELECT id,payload FROM reports WHERE json_extract(payload,'$.outcome')='running'")
      .all() as { id: string; payload: string }[]) {
      const report = JSON.parse(row.payload) as SecretaryReport;
      report.outcome = "interrupted";
      report.finishedAt = this.clock().toISOString();
      report.summary = "Service restarted during processing. Review the item or request a retry.";
      this.db
        .prepare("UPDATE reports SET payload=? WHERE id=?")
        .run(JSON.stringify(report), row.id);
    }
    if (autostart) {
      this.timer = setInterval(() => void this.tick(), 5000);
      this.timer.unref();
    }
  }
  private config(workspace: string): Config {
    const row = this.stmtConfig.get(workspace) as { payload: string } | undefined;
    if (!row) return { settings: defaultSecretarySettings(), revision: 0 };
    const config = JSON.parse(row.payload) as Config;
    config.settings = validateSecretarySettings(config.settings);
    return config;
  }
  private runWindow(config: Config) {
    if (!config.settings.enabled || config.paused)
      return { allowed: false, remainingMs: 0, session: "" };
    if (config.session) {
      if (!config.session.until) return { allowed: true, remainingMs: Infinity, session: "manual" };
      const remainingMs = Date.parse(config.session.until) - this.clock().getTime();
      return {
        allowed: remainingMs > 0,
        remainingMs: Math.max(0, remainingMs || 0),
        session: "manual",
      };
    }
    return secretaryWindow(config.settings, this.clock());
  }
  private draining(config: Config) {
    return (
      config.settings.enabled &&
      !config.paused &&
      !config.session &&
      config.settings.mode === "daily" &&
      !!config.drainingDay &&
      config.drainingDay !== config.completedDay
    );
  }
  private saveConfig(workspace: string, config: Config) {
    if (!this.closed && !this.dbClosed)
      this.db
        .prepare("INSERT OR REPLACE INTO config VALUES (?,?)")
        .run(workspace, JSON.stringify(config));
  }
  private templates(workspace: string): SecretaryTemplate[] {
    return (this.stmtTemplates.all(workspace) as { payload: string }[]).map((r) =>
      JSON.parse(r.payload),
    );
  }
  private reports(workspace: string): SecretaryReport[] {
    return (this.stmtReports.all(workspace) as { payload: string }[]).map((r) =>
      JSON.parse(r.payload),
    );
  }
  private report(workspace: string, report: SecretaryReport) {
    if (!this.closed && !this.dbClosed)
      this.db
        .prepare(
          "INSERT INTO reports VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",
        )
        .run(report.id, workspace, JSON.stringify(report));
  }
  private retrySet(workspace: string) {
    return new Set((this.stmtRetries.all(workspace) as { item: string }[]).map((r) => r.item));
  }
  private pending(workspace: Workspace) {
    const retries = this.retrySet(workspace.slotId);
    // All attempt fingerprints are retained even when the visible report list is bounded.
    const attempted = new Set(
      (this.stmtAttempts.all(workspace.slotId) as { item: string; fingerprint: string }[]).map(
        (r) => `${r.item}:${r.fingerprint}`,
      ),
    );
    const mediaById = new Map<string, MediaRecord>();
    for (const change of workspace.state.workspaceChanges)
      if (change.type === "media") mediaById.set(change.value.id, change.value);
    return workspaceData(workspace.state).inbox.filter(
      (item) =>
        item.status === "new" &&
        (item.draftControl?.owner !== "user" || retries.has(item.id)) &&
        secretaryCanProcess(item) &&
        (retries.has(item.id) ||
          !attempted.has(`${item.id}:${inboxFingerprint(item, workspace.state, mediaById)}`)),
    );
  }
  private async workspace() {
    check(!this.closed && !this.dbClosed, "The service is stopping.");
    const w = await this.store.load();
    check(!this.closed && !this.dbClosed, "The service is stopping.");
    check(w, "Create or open a household first.");
    return w;
  }
  async status(): Promise<SecretaryStatus> {
    const w = await this.workspace(),
      c = this.config(w.slotId),
      active = this.active?.workspace === w.slotId;
    const window = this.runWindow(c);
    const draining = this.draining(c);
    const pendingCount = this.pending(w).length;
    return {
      workspaceRevision: w.state.revision,
      settings: c.settings,
      revision: c.revision,
      session: c.session,
      paused: c.paused,
      phase: active
        ? this.phase
        : !c.settings.enabled
          ? "Disabled"
          : c.paused
            ? "Paused"
            : c.settings.mode === "off" && !c.session
              ? "Ready when you are"
              : !window.allowed && !draining
                ? c.session
                  ? "Time allowance finished"
                  : "Waiting for the next scheduled session"
                : !c.session && c.settings.mode === "daily" && c.completedDay === window.session
                  ? "Finished today's queue"
                  : pendingCount
                    ? this.phaseWorkspace === w.slotId && this.phase
                      ? this.phase
                      : "Waiting to process the inbox"
                    : "Inbox is up to date",
      ...(active ? { activeItemId: this.active!.itemId } : {}),
      pending: pendingCount,
      reports: this.reports(w.slotId)
        .slice(0, 100)
        .map(({ review: _review, ...report }) => report),
      templates: this.templates(w.slotId),
      instructionReports: this.instructionReports(w.slotId),
      queuedTasks: this.queuedTasks(w.slotId),
      ...(this.activeTask?.workspace === w.slotId
        ? { activeTaskId: this.activeTask.id, phase: "Following your Secretary instructions" }
        : {}),
    };
  }
  private instructionReports(workspace: string): SecretaryTaskReport[] {
    return (this.stmtInstructionReports.all(workspace) as { payload: string }[]).map((r) =>
      JSON.parse(r.payload),
    );
  }
  private saveInstructionReport(workspace: string, report: SecretaryTaskReport) {
    if (this.closed || this.dbClosed) return;
    this.db
      .prepare(
        "INSERT INTO instruction_reports VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",
      )
      .run(report.id, workspace, JSON.stringify(report));
  }
  private saveQueuedTask(workspace: string, task: SecretaryQueuedTask) {
    if (this.closed || this.dbClosed) return;
    this.db
      .prepare(
        "INSERT INTO queued_tasks VALUES (?,?,?) ON CONFLICT(workspace,id) DO UPDATE SET payload=excluded.payload",
      )
      .run(workspace, task.id, JSON.stringify(task));
  }
  private queuedTask(workspace: string, taskId: string): SecretaryQueuedTask | undefined {
    const row = this.db
      .prepare("SELECT payload FROM queued_tasks WHERE workspace=? AND id=?")
      .get(workspace, taskId) as { payload: string } | undefined;
    return row ? JSON.parse(row.payload) : undefined;
  }
  private queuedTasks(workspace: string): SecretaryQueuedTask[] {
    return (this.stmtQueuedTasks.all(workspace, workspace) as { payload: string }[]).map((row) =>
      JSON.parse(row.payload),
    );
  }
  async enqueue(value: unknown) {
    const submission = validateSecretaryQueueSubmission(value),
      w = await this.workspace();
    const receipt = this.db
      .prepare("SELECT payload FROM queue_requests WHERE workspace=? AND id=?")
      .get(w.slotId, submission.id) as { payload: string } | undefined;
    if (receipt) {
      check(
        receipt.payload === canonical(submission),
        "This queue submission ID was already used for a different review or schedule.",
      );
      return this.status();
    }
    check(
      !this.closed && this.config(w.slotId).settings.enabled,
      "Enable AI Secretary in Settings first.",
    );
    check(
      submission.request.previewRevision === undefined ||
        submission.request.previewRevision === w.state.revision,
      "Records changed since the task scope was previewed. Preview the current scope before queueing again.",
    );
    check(
      this.queuedTasks(w.slotId).filter((job) => ["active", "paused"].includes(job.state)).length <
        50,
      "Keep at most 50 active or paused reviews. Cancel an old review before adding another.",
    );
    secretaryTaskContext(w.state, submission.request);
    const now = this.clock().toISOString();
    const job: SecretaryQueuedTask = {
      ...submission,
      revision: 0,
      createdAt: now,
      updatedAt: now,
      state: "active",
    };
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.saveQueuedTask(w.slotId, job);
      this.db
        .prepare("INSERT INTO queue_requests VALUES (?,?,?)")
        .run(w.slotId, submission.id, canonical(submission));
      this.db.exec("COMMIT");
    } catch (error) {
      try {
        if (this.db.isTransaction) this.db.exec("ROLLBACK");
      } catch {
        /* Preserve the root error if SQLite already rolled back. */
      }
      throw error;
    }
    return this.status();
  }
  async changeQueuedTask(value: unknown) {
    const v = object(value),
      w = await this.workspace(),
      taskId = id(v.id);
    const job = this.queuedTask(w.slotId, taskId);
    check(job, "This queued review is unavailable in this workspace.");
    check(
      integer(v.revision, 0, Number.MAX_SAFE_INTEGER) === job.revision,
      "This review changed in another tab or started running. Refresh and try again.",
    );
    check(
      v.action === "pause" || v.action === "resume" || v.action === "cancel",
      "Choose pause, resume or cancel.",
    );
    check(
      v.action === "resume" ? job.state === "paused" : ["active", "paused"].includes(job.state),
      "This review is already finished or cancelled.",
    );
    check(
      !oneTimeReviewRunning(job),
      "This one-time review has already started and will finish automatically.",
    );
    job.state = v.action === "pause" ? "paused" : v.action === "resume" ? "active" : "cancelled";
    job.updatedAt = this.clock().toISOString();
    job.revision++;
    this.saveQueuedTask(w.slotId, job);
    return this.status();
  }
  private finishQueuedTask(
    workspace: string,
    job: SecretaryQueuedTask,
    report?: SecretaryTaskReport,
  ) {
    const run = job.lastRun!;
    const now = this.clock().toISOString();
    if (run.outcome === "running") {
      if (
        report &&
        report.outcome !== "running" &&
        report.queuedTaskId === job.id &&
        report.request.requestId === run.id &&
        (!run.reportId || report.id === run.reportId)
      ) {
        job.lastRun = {
          ...run,
          outcome: report.outcome,
          finishedAt: report.finishedAt ?? now,
          summary: report.summary,
          reportId: report.id,
          messageId: report.messageId,
          feedbackError: report.feedbackError,
        };
      } else {
        job.lastRun = {
          id: run.id,
          occurrence: run.occurrence,
          startedAt: run.startedAt,
          outcome: "interrupted",
          finishedAt: now,
          summary:
            "Review interrupted without a matching result. Check task reports before starting another review.",
        };
      }
    }
    if (job.timing.kind !== "repeat" && job.state !== "cancelled") job.state = "completed";
    job.revision++;
    job.updatedAt = now;
    this.saveQueuedTask(workspace, job);
  }
  private async processQueuedTask(
    w: Workspace,
    job: SecretaryQueuedTask,
    occurrence: string,
    now: Date,
  ) {
    const request = { ...job.request, requestId: randomUUID() };
    delete request.previewRevision;
    job.lastRun = {
      id: request.requestId,
      occurrence,
      startedAt: now.toISOString(),
      outcome: "running",
      summary: "Starting your queued review.",
    };
    job.revision++;
    job.updatedAt = now.toISOString();
    this.saveQueuedTask(w.slotId, job);
    const beginReview = (context: SecretaryTaskContext) => {
      const report = this.beginInstruction(w, request, context);
      report.queuedTaskId = job.id;
      this.saveInstructionReport(w.slotId, report);
      job.lastRun!.reportId = report.id;
      this.saveQueuedTask(w.slotId, job);
      return report;
    };
    let report: SecretaryTaskReport | undefined;
    try {
      check(
        this.analysis.processInstruction,
        "The selected host agent does not support instruction tasks.",
      );
      check(
        this.analysis.status().settings.runner !== "disabled",
        "Enable a host agent in Document analysis settings first.",
      );
      const context = secretaryTaskContext(w.state, request);
      const timeZone = job.timing.timeZone ?? "UTC";
      context.scheduledReview = {
        asOf: now.toISOString(),
        timeZone,
        localDate: secretaryClock(now, timeZone).date,
        occurrence,
      };
      checkSecretaryTaskSize(context);
      report = beginReview(context);
      this.activeTask = { workspace: w.slotId, id: report.id };
      await this.processInstruction(w, context, report);
    } catch (error) {
      if (!this.closed) {
        report ??= beginReview({
          inbox: [],
          transactions: [],
          media: [],
          books: [],
        });
        report.outcome = "failed";
        report.finishedAt = this.clock().toISOString();
        report.summary = error instanceof Error ? error.message : "Queued review could not start.";
        await this.leaveMessage(
          w.slotId,
          report,
          {
            title: "Queued review needs attention",
            body: report.summary,
            needsReply: true,
            links: [],
          },
          {
            kind: "task",
            id: report.id,
            queueId: job.id,
            instructions: request.instructions,
            bookId: request.bookId,
            matchText: request.matchText,
            ...(request.recordScope ? { recordScope: request.recordScope } : {}),
            ...(request.replyTo ? { replyTo: request.replyTo } : {}),
          },
        );
        this.saveInstructionReport(w.slotId, report);
      }
    } finally {
      this.activeTask = undefined;
      if (!this.closed) {
        // A repeating schedule may have been paused or cancelled during the review.
        this.finishQueuedTask(w.slotId, this.queuedTask(w.slotId, job.id)!, report);
      }
    }
  }
  async suggestPermissions(value: unknown) {
    check(!this.closed, "The service is stopping.");
    check(
      !this.ticking && !this.active && !this.activeTask && !this.analysis.isBusy(),
      "Wait for the current Secretary or analysis job to finish.",
    );
    const generatePermissions = this.analysis.generatePermissions;
    check(generatePermissions, "Permission suggestions are unavailable on this host.");
    const request = validateSecretaryTaskRequest(value);
    check(!request.taxReview, "Tax reviews are read-only.");
    this.ticking = true;
    const work = (async () => {
      try {
        const w = await this.workspace();
        check(
          !this.closed && this.config(w.slotId).settings.enabled,
          "Enable AI Secretary in Settings first.",
        );
        secretaryTaskContext(w.state, request);
        const generated = await generatePermissions.call(this.analysis, request);
        const current = await this.workspace();
        check(
          !this.closed && current.slotId === w.slotId,
          "The workspace changed while suggesting permissions.",
        );
        return { ...generated, decision: validatePermissionGeneration(generated.decision) };
      } finally {
        this.ticking = false;
      }
    })();
    this.activeWork = work;
    return work.finally(() => {
      if (this.activeWork === work) this.activeWork = undefined;
    });
  }
  async instruct(value: unknown) {
    const request = validateSecretaryTaskRequest(value);
    const w = await this.workspace();
    if (request.requestId) {
      const receipt = this.db
        .prepare("SELECT payload FROM instruction_requests WHERE workspace=? AND id=?")
        .get(w.slotId, request.requestId) as { payload: string } | undefined;
      if (receipt) {
        check(
          receipt.payload === canonical(request),
          "This task request ID was already used for different instructions or permissions.",
        );
        return this.status();
      }
    }
    check(
      !this.ticking && !this.active && !this.activeTask && !this.analysis.isBusy(),
      "Wait for the current Secretary or analysis job to finish.",
    );
    this.ticking = true;
    let launched = false;
    try {
      check(
        request.previewRevision === undefined || request.previewRevision === w.state.revision,
        "Records changed since the task scope was previewed. Preview the current scope before submitting again.",
      );
      check(
        !this.closed && this.config(w.slotId).settings.enabled,
        "Enable AI Secretary in Settings first.",
      );
      check(
        (request.entries || this.analysis.processInstruction) &&
          this.analysis.status().settings.runner !== "disabled",
        "Enable a host agent in Settings first.",
      );
      let admitted: SecretaryTaskScope | undefined;
      let previousActions: SecretaryTaskHistoryAction[] | undefined;
      let followUpReason = "";
      if (request.followUpOf) {
        const previous = this.db
          .prepare("SELECT payload FROM instruction_reports WHERE workspace=? AND id=?")
          .get(w.slotId, request.followUpOf) as { payload: string } | undefined;
        check(previous, "The previous task report is unavailable in this household.");
        const parent = JSON.parse(previous.payload) as SecretaryTaskReport;
        check(
          parent.outcome !== "running" &&
            !parent.request.taxReview &&
            !parent.request.entries &&
            parent.request.replyTo === request.replyTo &&
            parent.request.instructions === request.instructions &&
            parent.request.bookId === request.bookId &&
            parent.request.matchText === request.matchText &&
            canonical(parent.request.recordScope) === canonical(request.recordScope),
          "A follow-up must retain the original instructions and scope. Start a new task for a different request.",
        );
        admitted = parent.scope;
        // Keep useful history in the child report even after its parent ages out of retention.
        const history = new Map<string, SecretaryTaskHistoryAction>();
        for (const action of [
          ...(parent.previousActions ?? []),
          ...parent.actions.map(({ action, targetId, result, detail, label }) => ({
            action,
            targetId,
            result,
            detail,
            label,
            taskId: parent.id,
          })),
        ]) {
          const previous = history.get(actionKey(action));
          if (previous?.result !== "applied" && previous?.result !== "applying")
            history.set(actionKey(action), action);
        }
        previousActions = [...history.values()];
        followUpReason =
          parent.permissions?.followUp?.reason ?? "Continue the household's original task.";
      }
      const context = secretaryTaskContext(
        w.state,
        request,
        request.entries
          ? { inbox: [], transactions: [], media: [], books: [request.bookId] }
          : admitted,
      );
      if (request.entries)
        validateWorkspaceValue(w.state, "intake", this.entryItem(request, "preview-task-entry"));
      if (previousActions) {
        context.continuation = {
          kind: "manual",
          round: 1,
          permissions: taskPermissions(request),
          reason: followUpReason,
          previousActions,
        };
        checkSecretaryTaskSize(context, true);
      }
      if (context.taxReview) context.workspaceId = w.slotId;
      const report = this.beginInstruction(w, request, context, previousActions);
      this.activeTask = { workspace: w.slotId, id: report.id };
      launched = true;
      const work = this.processInstruction(w, context, report).finally(() => {
        this.ticking = false;
        this.activeTask = undefined;
        if (this.activeWork === work) this.activeWork = undefined;
      });
      this.activeWork = work;
      return this.status();
    } finally {
      if (!launched) this.ticking = false;
    }
  }
  private beginInstruction(
    w: Workspace,
    request: SecretaryTaskReport["request"],
    context: SecretaryTaskContext,
    previousActions?: SecretaryTaskHistoryAction[],
  ) {
    const report: SecretaryTaskReport = {
      id: randomUUID(),
      request,
      scope: secretaryTaskScope(context),
      ...(previousActions ? { previousActions } : {}),
      startedAt: this.clock().toISOString(),
      outcome: "running",
      summary: "Reviewing your instructions and the selected records",
      coverage: {
        inbox: context.inbox.length,
        transactions: context.transactions.length,
        media: context.media.length,
      },
      actions: [],
      ...(context.taxReview
        ? {
            workspaceRevision: w.state.revision,
            taxCoverage: {
              activities: context.taxReview.activities.length,
              workpapers: context.taxReview.workpapers.length,
              payments: context.taxReview.payments.length,
              wages: context.taxReview.wages.length,
            },
          }
        : {}),
    };
    this.db
      .prepare(
        "DELETE FROM instruction_reports WHERE workspace=? AND id NOT IN (SELECT id FROM instruction_reports WHERE workspace=? ORDER BY rowid DESC LIMIT 19)",
      )
      .run(w.slotId, w.slotId);
    this.saveInstructionReport(w.slotId, report);
    if (request.requestId)
      this.db
        .prepare("INSERT INTO instruction_requests VALUES (?,?,?)")
        .run(w.slotId, request.requestId, canonical(request));
    return report;
  }
  private entryItem(request: SecretaryTaskReport["request"], itemId: string): IntakeItem {
    const { personId, ...grants } = request.entries!;
    return {
      id: itemId,
      title: request.instructions
        .split("\n")
        .find((line) => line.trim())!
        .trim()
        .slice(0, 140),
      text: request.instructions,
      kind: "other",
      bookId: request.bookId,
      personId,
      documents: [],
      status: "new",
      recordedAt: this.clock().toISOString(),
      transactionIds: [],
      instructions: {
        text: request.instructions,
        revisionMode: "suggest",
        targetIds: [],
        ...grants,
      },
    };
  }
  private async processEntries(w: Workspace, report: SecretaryTaskReport) {
    const item = this.entryItem(report.request, `task-${report.id}`);
    report.summary = "Saving your list to the inbox";
    this.saveInstructionReport(w.slotId, report);
    let captured: Workspace | undefined;
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = await this.workspace();
      check(
        !this.closed && current.slotId === w.slotId,
        "The workspace changed before saving this list.",
      );
      check(
        !workspaceData(current.state).inbox.some((i) => i.id === item.id),
        "This task's source already exists. Open it to review or continue its preparation.",
      );
      try {
        captured = await this.store.execute(w.slotId, {
          id: `capture-${report.id}`,
          expectedRevision: current.state.revision,
          type: "workspace-change",
          payload: { kind: "intake", value: item },
        });
        break;
      } catch (error) {
        if (!(error instanceof DomainError) || error.code !== "conflict" || attempt === 2)
          throw error;
      }
    }
    check(captured, "Could not save the transaction list.");
    report.entryItemId = item.id;
    this.saveInstructionReport(w.slotId, report);
    this.active = { workspace: w.slotId, itemId: item.id };
    try {
      await this.process(
        captured,
        item,
        { ...this.config(w.slotId).settings, useAgent: true },
        { key: "instruction-entry", estimatedMs: 0, sampleCount: 0 },
        false,
      );
    } finally {
      if (this.active?.itemId === item.id) this.active = undefined;
    }
    const result = this.reports(w.slotId).find((r) => r.itemId === item.id);
    check(result, "The inbox preparation report is unavailable. Open the saved list to review it.");
    report.feedbackWarning = result.feedbackWarning;
    report.runner = result.runner;
    report.modelSelection = result.modelSelection;
    report.coverage.inbox = 1;
    const filed = result.entries?.filter((e) => e.result === "filed").length ?? 0;
    const pending = result.entries?.filter((e) => e.result !== "filed").length ?? 0;
    report.entryCounts = { filed, remaining: pending };
    report.summary = `${filed} filed · ${pending} remaining. ${result.summary} Open the saved inbox list to inspect each entry and continue unfinished work.`;
    report.message = {
      ...(result.message?.preparations ? { preparations: result.message.preparations } : {}),
      ...(result.message?.questions ? { questions: result.message.questions } : {}),
      title: ["failed", "interrupted"].includes(result.outcome)
        ? "Transaction list needs attention"
        : pending || !filed
          ? "Transaction list ready for review"
          : "Transactions filed",
      body: report.summary + (result.message ? `\n\nSecretary note: ${result.message.body}` : ""),
      needsReply: pending > 0 || !filed || result.message?.needsReply === true,
      links: [
        { kind: "inbox" as const, targetId: item.id },
        ...(result.message?.links.filter((l) => !(l.kind === "inbox" && l.targetId === item.id)) ??
          []),
      ].slice(0, MAX_SECRETARY_LINKS),
    };
    check(!["failed", "interrupted"].includes(result.outcome), report.summary);
  }
  private async leaveMessage(
    workspace: string,
    report: { id: string; messageId?: string; feedbackError?: string; feedbackWarning?: string },
    draft: SecretaryMessageDraft,
    origin: SecretaryMessage["origin"],
    recordedResult?: string,
  ) {
    try {
      const messageId = `secretary-${report.id}`;
      for (let attempt = 0; attempt < 3; attempt++) {
        const current = await this.workspace();
        check(
          !this.closed && current.slotId === workspace,
          "The workspace changed before saving Secretary feedback.",
        );
        if (workspaceData(current.state).secretaryMessages.some((m) => m.id === messageId)) {
          report.messageId = messageId;
          return;
        }
        // Application outcomes and validation warnings take priority over the optional AI note.
        const body = [recordedResult, report.feedbackWarning, draft.body]
          .filter(Boolean)
          .join("\n\n");
        const shortened = "\n\n[Secretary note shortened to fit this message.]";
        const value: SecretaryMessage = {
          ...draft,
          body:
            body.length <= 4000
              ? body
              : body.slice(0, 4000 - shortened.length).trimEnd() + shortened,
          id: messageId,
          createdAt: this.clock().toISOString(),
          status: "unread",
          origin,
        };
        try {
          await this.store.execute(workspace, {
            id: `message-${report.id}`,
            expectedRevision: current.state.revision,
            type: "workspace-change",
            payload: { kind: "secretary-message", value },
          });
          report.messageId = messageId;
          return;
        } catch (error) {
          if (!(error instanceof DomainError) || error.code !== "conflict" || attempt === 2)
            throw error;
        }
      }
    } catch (error) {
      report.feedbackError =
        error instanceof Error
          ? error.message
          : "Secretary feedback could not be saved. Review this report.";
    }
  }
  private async processInstruction(
    w: Workspace,
    context: SecretaryTaskContext,
    report: SecretaryTaskReport,
  ) {
    try {
      if (report.request.entries) {
        await this.processEntries(w, report);
      } else {
        const run = (
          session: Pick<InstructionSession, "processInstruction"> & Partial<InstructionSession>,
        ) => this.instructionWorkflow(w, context, report, session);
        if (this.analysis.withInstructionSession) await this.analysis.withInstructionSession(run);
        else
          await run({ processInstruction: this.analysis.processInstruction!.bind(this.analysis) });
      }
      report.outcome = "completed";
    } catch (error) {
      report.outcome = this.closed ? "interrupted" : "failed";
      report.summary = error instanceof Error ? error.message : "Instruction task failed.";
    } finally {
      report.finishedAt = this.clock().toISOString();
      if (!this.closed) {
        const needsReply =
          report.outcome !== "completed" ||
          report.actions.some((a) => a.result !== "applied") ||
          report.previousActions?.some((a) => a.result === "applying") === true ||
          needsPermissionFollowUp(report.permissions) ||
          !!report.findings?.some((f) => f.priority !== "observation");
        await this.leaveMessage(
          w.slotId,
          report,
          report.message && report.outcome === "completed"
            ? {
                ...report.message,
                needsReply: needsReply || report.message.needsReply,
              }
            : {
                title: report.request.entries
                  ? "Your transaction list"
                  : needsReply
                    ? "Task needs your attention"
                    : "Task finished",
                body:
                  report.summary +
                  (report.actions.some((a) => a.result !== "applied")
                    ? " Review the proposed or blocked actions in Task reports before continuing."
                    : ""),
                needsReply,
                links: report.entryItemId ? [{ kind: "inbox", targetId: report.entryItemId }] : [],
              },
          {
            kind: "task",
            id: report.id,
            ...(report.queuedTaskId ? { queueId: report.queuedTaskId } : {}),
            instructions: report.request.instructions,
            bookId: report.request.bookId,
            matchText: report.request.matchText,
            ...(report.request.recordScope ? { recordScope: report.request.recordScope } : {}),
            ...(report.entryItemId ? { itemId: report.entryItemId } : {}),
            ...(report.request.replyTo ? { replyTo: report.request.replyTo } : {}),
          },
          report.actions.length
            ? `Recorded result: ${report.actions.filter((a) => a.result === "applied").length} applied; ${report.actions.filter((a) => a.result !== "applied").length} proposed, blocked or declined. See Task reports for details.`
            : undefined,
        );
      }
      this.saveInstructionReport(w.slotId, report);
    }
  }
  private async instructionWorkflow(
    w: Workspace,
    originalContext: SecretaryTaskContext,
    report: SecretaryTaskReport,
    session: Pick<InstructionSession, "processInstruction"> & Partial<InstructionSession>,
  ) {
    const automatic = report.request.permissionMode === "auto";
    const checkActive = () => {
      check(!this.closed, "The service is stopping.");
      session.checkActive?.();
    };
    checkActive();
    let permissions = taskPermissions(report.request);
    const audit = (report.permissions = {
      grants: permissions,
      reviews: [],
      rounds: 0,
    } as NonNullable<SecretaryTaskReport["permissions"]>);
    const mediaSnapshots = new Map(
      originalContext.media.map((d) => [d.id, mediaRecord(w.state, d.id)]),
    );
    const expectedInbox = new Map(workspaceData(w.state).inbox.map((item) => [item.id, item]));
    const permitted = (values: SecretaryPermission[]) =>
      values.filter((p) => p !== "delete-media" || report.request.allowMediaDelete);
    if (automatic) {
      check(
        session.generatePermissions && session.approvePermissions,
        "Agent approval is unavailable on this host.",
      );
      report.summary = "Deriving starting permissions from your instructions";
      this.saveInstructionReport(w.slotId, report);
      const generated = await session.generatePermissions(report.request);
      checkActive();
      const generation = validatePermissionGeneration(generated.decision);
      permissions = permitted(generation.permissions);
      audit.generation = {
        ...generation,
        permissions,
        runner: generated.runner,
        modelSelection: generated.modelSelection,
      };
      audit.grants = permissions;
      this.saveInstructionReport(w.slotId, report);
    }
    let context = originalContext;
    for (let round = 1; round <= 3; round++) {
      checkActive();
      audit.rounds = round;
      const effective = withTaskPermissions(report.request, permissions);
      if (context.continuation) {
        context.continuation.permissions = permissions;
        checkSecretaryTaskSize(context);
      }
      const response = await session.processInstruction(effective, context);
      checkActive();
      const decision = validateSecretaryTaskDecision(response.decision, context);
      report.runner = response.runner;
      report.modelSelection = response.modelSelection;
      report.summary = decision.summary;
      report.message = decision.message;
      report.feedbackWarning = feedbackWarnings(
        response.decision.feedbackWarning,
        decision.feedbackWarning,
      );
      report.findings = decision.findings;
      if (report.request.taxReview) report.coverage.readings = response.readingCount ?? 0;
      const seen = new Set([
        ...report.actions.map(actionKey),
        ...(report.previousActions ?? [])
          .filter((action) => action.result === "applied" || action.result === "applying")
          .map(actionKey),
      ]);
      const actions = decision.actions.filter((action) => !seen.has(actionKey(action)));
      check(
        report.actions.length + actions.length <= 100,
        "The task reached its 100-action limit. Review the report before continuing.",
      );
      const before = [...permissions];
      const followUp = decision.permissionRequest;
      if (followUp) audit.followUp = { ...followUp, status: "requested" };
      let denials: Map<string, string> | undefined;
      if (automatic && (actions.length || followUp)) {
        const requestedPermissions = permitted([
          ...new Set([
            ...(followUp?.permissions ?? []),
            ...actions.map(actionPermission).filter((p) => !permissions.includes(p)),
          ]),
        ]);
        const input = {
          request: report.request,
          context,
          permissions,
          requestedPermissions,
          actions,
          followUpReason: followUp?.reason ?? "",
        };
        report.summary = "An independent agent is reviewing the proposed actions and access";
        this.saveInstructionReport(w.slotId, report);
        const reviewed = await session.approvePermissions!(input);
        checkActive();
        const approval = validatePermissionApproval(reviewed.decision, input);
        permissions = permitted(approval.permissions);
        audit.grants = permissions;
        audit.reviews.push({
          ...approval,
          round,
          requestedPermissions,
          followUpReason: input.followUpReason,
          runner: reviewed.runner,
          modelSelection: reviewed.modelSelection,
        });
        denials = new Map(
          approval.decisions.filter((d) => !d.approved).map((d) => [actionKey(d), d.reason]),
        );
        report.summary = decision.summary;
        this.saveInstructionReport(w.slotId, report);
      }
      await this.applyInstructionActions(
        w,
        originalContext,
        report,
        actions,
        permissions,
        denials,
        round,
        mediaSnapshots,
        expectedInbox,
        checkActive,
      );
      checkActive();
      if (!followUp || !automatic) break;
      const additional = followUp.permissions.filter((permission) => !before.includes(permission));
      const granted = additional.filter((permission) => permissions.includes(permission));
      if (!granted.length) {
        audit.followUp = {
          ...followUp,
          status: "denied",
          detail: additional.length
            ? "The reviewer did not grant additional access. Review this request manually."
            : "No new permission was requested. Repeated runs were stopped.",
        };
        break;
      }
      if (round === 3) {
        audit.followUp = {
          ...followUp,
          status: "limit",
          detail:
            "The three-run limit was reached. Review the remaining work before starting another task.",
        };
        break;
      }
      const missing = followUp.permissions.filter((p) => !permissions.includes(p));
      audit.followUp = {
        ...followUp,
        status: missing.length ? "partial" : "approved",
        detail: missing.length
          ? `Only part of the requested access was granted. Still unavailable: ${missing.map((p) => permissionLabels[p]).join(", ")}.`
          : "Additional access was approved for a follow-up within the original scope.",
      };
      this.saveInstructionReport(w.slotId, report);
      const current = await this.workspace();
      check(
        current.slotId === w.slotId && current.state.id === w.state.id && !this.closed,
        "The workspace changed before the follow-up.",
      );
      const fresh = secretaryTaskContext(
        current.state,
        report.request,
        secretaryTaskScope(originalContext),
      );
      // A follow-up may refresh data about admitted targets, never pull in newly arrived records.
      context = {
        ...fresh,
        continuation: {
          kind: "automatic",
          round: round + 1,
          permissions,
          reason: followUp.reason,
          previousActions: [
            ...(report.previousActions ?? []),
            ...report.actions.map(({ action, targetId, result, detail }) => ({
              action,
              targetId,
              result,
              detail,
            })),
          ],
        },
      };
      checkSecretaryTaskSize(context);
    }
  }
  private async applyInstructionActions(
    w: Workspace,
    context: SecretaryTaskContext,
    report: SecretaryTaskReport,
    proposed: SecretaryTaskAction[],
    permissions: SecretaryPermission[],
    denials: Map<string, string> | undefined,
    round: number,
    mediaSnapshots: Map<string, ReturnType<typeof mediaRecord>>,
    expectedInbox: Map<string, IntakeItem>,
    checkActive: () => void,
  ) {
    const originalInbox = workspaceData(w.state).inbox;
    const refundIds = new Set(
      w.state.financeEvents.filter((e) => e.type === "refund").map((e) => e.id),
    );
    const sourceReferences = new Map(
      transactionRecords(w.state)
        .filter((t) => t.type === "repayment" || refundIds.has(t.id))
        .map((t) => [t.id, t.reference]),
    );
    const checkSourceReadings = (state: Workspace["state"], items: IntakeItem[]) => {
      check(
        items.every((item) =>
          item.documents.every(
            (doc) =>
              JSON.stringify(mediaRecord(state, doc.id)) ===
              JSON.stringify(mediaSnapshots.get(doc.id) ?? mediaRecord(w.state, doc.id)),
          ),
        ),
        "Linked document readings or maintenance changed while the task was running; left unchanged.",
      );
    };
    // Reverse selected financial operations in audited save order, so dependents precede
    // their sources even when both share the same transaction type. Evidence is trashed last.
    const order = new Map(context.transactions.map((t) => [t.id, t.saved]));
    const financialLabels = new Map(
      context.transactions.map((t) => [
        t.id,
        `${t.label} · ${t.description} · ${t.date} · ${money(t.cents)}`,
      ]),
    );
    const priority = (action: { action: string; targetId: string }) =>
      action.action === "delete-media"
        ? 6
        : action.action === "discard-media"
          ? 5
          : action.action === "trash"
            ? 4
            : action.action === "retire"
              ? 3
              : action.action === "optimize" || action.action === "ocr"
                ? 2
                : 0;
    const actions: SecretaryTaskReport["actions"] = proposed
      .sort((a, b) =>
        a.action === "void" && b.action === "void"
          ? order.get(b.targetId)! - order.get(a.targetId)!
          : priority(a) - priority(b),
      )
      .map((a) => ({
        ...a,
        label:
          a.action === "trash"
            ? context.inbox.find((i) => i.id === a.targetId)!.title
            : a.action === "void"
              ? financialLabels.get(a.targetId)!
              : context.media.find((d) => d.id === a.targetId)!.name,
        result: "proposed",
        round,
      }));
    report.actions.push(...actions);
    this.saveInstructionReport(w.slotId, report);
    for (const action of actions) {
      checkActive();
      const denial = denials?.get(actionKey(action));
      if (denial) {
        action.result = "denied";
        action.detail = denial;
        this.saveInstructionReport(w.slotId, report);
        continue;
      }
      const allowed = permissions.includes(actionPermission(action));
      if (!allowed) {
        action.detail = "Proposed only: this action was not enabled for the task.";
        continue;
      }
      try {
        if (action.action !== "trash" && action.action !== "void") {
          check(this.media, "Media maintenance is unavailable on this host.");
          action.result = "applying";
          this.saveInstructionReport(w.slotId, report);
          const result = await this.media.secretary(
            action.action === "delete-media"
              ? "delete"
              : action.action === "discard-media"
                ? "discard"
                : action.action,
            action.targetId,
            w.slotId,
            mediaSnapshots.get(action.targetId)!,
            [...expectedInbox.values()].filter((i) =>
              i.documents.some((d) => d.id === action.targetId),
            ),
            `Secretary task ${report.id}: ${action.reason}`.slice(0, 1000),
          );
          action.detail = result.detail;
          mediaSnapshots.set(action.targetId, result.record);
          action.result = "applied";
          this.saveInstructionReport(w.slotId, report);
          continue;
        }
        for (let attempt = 0; attempt < 3; attempt++) {
          const current = await this.workspace();
          checkActive();
          check(
            !this.closed && current.slotId === w.slotId && current.state.id === w.state.id,
            "The workspace changed while this task was running.",
          );
          const inbox = workspaceData(current.state).inbox;
          const commandId = action.commandId ?? randomUUID();
          let command: import("../shared/domain.js").Command;
          if (action.action === "trash") {
            const item = inbox.find((i) => i.id === action.targetId),
              before = originalInbox.find((i) => i.id === action.targetId);
            check(
              item && JSON.stringify(item) === JSON.stringify(before),
              "The inbox item changed while the task was running; left unchanged.",
            );
            checkSourceReadings(current.state, [item]);
            check(
              intakeTransactionIds(item).every((id) => !!voidFor(current.state, id)),
              "This item still has active linked transactions. Void those first or keep its evidence for review.",
            );
            command = {
              id: commandId,
              expectedRevision: current.state.revision,
              type: "workspace-change",
              payload: { kind: "intake", value: { ...item, status: "trashed" } },
            };
          } else {
            const original = context.transactions.find((t) => t.id === action.targetId)!;
            check(
              !voidFor(current.state, action.targetId),
              "This transaction has already been voided.",
            );
            const relatedIds = new Set<string>();
            // A return or returned-share payment can rely on the original purchase's evidence.
            // Recheck every retained ancestor, including sources outside the action's target set.
            let source: string | undefined = action.targetId;
            while (source && !relatedIds.has(source)) {
              relatedIds.add(source);
              source = sourceReferences.get(source);
            }
            const relatedSourceItems = (items: IntakeItem[]) =>
              items.filter((i) =>
                [...intakeTransactionIds(i), ...(i.instructions?.targetIds ?? [])].some((id) =>
                  relatedIds.has(id),
                ),
              );
            const sourceItems = relatedSourceItems([...expectedInbox.values()]);
            const latestSources = relatedSourceItems(inbox);
            check(
              latestSources.length === sourceItems.length &&
                sourceItems.every(
                  (i) =>
                    JSON.stringify(i) ===
                    JSON.stringify(latestSources.find((latest) => latest.id === i.id)),
                ),
              "Linked inbox evidence or instructions changed while the task was running; left unchanged.",
            );
            checkSourceReadings(current.state, sourceItems);
            const latest = transactionRecords(current.state).find((t) => t.id === action.targetId);
            check(
              latest &&
                latest.date === original.date &&
                latest.cents === original.cents &&
                latest.description === original.description,
              "This transaction changed while the task was running; left unchanged.",
            );
            command = {
              id: commandId,
              expectedRevision: current.state.revision,
              type: "void",
              payload: {
                targetId: action.targetId,
                reason: `Secretary task ${report.id}: ${action.reason}`.slice(0, 1000),
                recordedAt: this.clock().toISOString(),
              },
            };
          }
          action.commandId = commandId;
          action.result = "applying";
          this.saveInstructionReport(w.slotId, report);
          try {
            await this.store.execute(w.slotId, command);
            if (command.type === "workspace-change" && command.payload.kind === "intake")
              expectedInbox.set(action.targetId, command.payload.value as IntakeItem);
            action.result = "applied";
            action.detail =
              action.action === "trash"
                ? "Moved to reversible Trash; originals retained."
                : "Voided; original record and audit history retained.";
            break;
          } catch (error) {
            if (!(error instanceof DomainError && error.code === "conflict") || attempt === 2)
              throw error;
          }
        }
      } catch (error) {
        action.result = "blocked";
        action.detail = error instanceof Error ? error.message : "Needs manual review.";
      }
      this.saveInstructionReport(w.slotId, report);
    }
  }
  async reportDetails(reportId: string) {
    const w = await this.workspace(),
      row = this.db
        .prepare("SELECT payload FROM reports WHERE workspace=? AND id=?")
        .get(w.slotId, reportId) as { payload: string } | undefined;
    check(row, "This report is unavailable.");
    return JSON.parse(row.payload) as SecretaryReport;
  }
  async configure(value: unknown) {
    const v = object(value),
      settings = validateSecretarySettings(v.settings),
      w = await this.workspace(),
      previous = this.config(w.slotId);
    check(
      integer(v.revision, 0, Number.MAX_SAFE_INTEGER) === previous.revision,
      "Secretary settings changed in another tab. Refresh and try again.",
    );
    const next: Config = {
      settings,
      revision: previous.revision + 1,
      ...(settings.mode === "daily"
        ? { completedDay: previous.completedDay, drainingDay: previous.drainingDay }
        : {}),
      ...(settings.enabled && previous.session ? { session: previous.session } : {}),
    };
    this.saveConfig(w.slotId, next);
    if (!this.active) this.phase = "";
    return this.status();
  }
  async session(value: unknown) {
    const v = object(value),
      w = await this.workspace(),
      config = this.config(w.slotId);
    check(
      integer(v.revision, 0, Number.MAX_SAFE_INTEGER) === config.revision,
      "Secretary settings changed in another tab. Refresh and try again.",
    );
    check(config.settings.enabled, "Enable AI Secretary in Settings first.");
    check(v.action === "start" || v.action === "stop", "Choose a session action.");
    if (v.action === "start") {
      const minutes = v.minutes === undefined ? undefined : integer(v.minutes, 1, 1440);
      config.session =
        minutes === undefined
          ? {}
          : {
              until: new Date(this.clock().getTime() + minutes * 60000).toISOString(),
            };
      config.paused = false;
    } else {
      config.session = undefined;
      config.paused = true;
    }
    config.revision++;
    this.saveConfig(w.slotId, config);
    if (!this.active) this.phase = "";
    return this.status();
  }
  async template(value: unknown) {
    const v = object(value),
      w = await this.workspace();
    if (v.remove === true) {
      check(typeof v.id === "string", "Choose a template.");
      this.db.prepare("DELETE FROM templates WHERE workspace=? AND id=?").run(w.slotId, v.id);
    } else {
      const t = validateSecretaryTemplate(v.template);
      check(
        secretaryTemplateEntries(t).every(
          (e) =>
            w.state.books.some((b) => b.id === e.bookId) &&
            draftScope(w.state, e.kind, e.bookId).includes(e.category),
        ),
        "Choose a current book and category for the template.",
      );
      check(
        this.templates(w.slotId).length < 200 ||
          this.templates(w.slotId).some((p) => p.id === t.id),
        "At most 200 templates can be kept.",
      );
      const existing = this.db.prepare("SELECT workspace FROM templates WHERE id=?").get(t.id) as
        | { workspace: string }
        | undefined;
      check(!existing || existing.workspace === w.slotId, "Template belongs to another workspace.");
      this.db
        .prepare("INSERT OR REPLACE INTO templates VALUES (?,?,?)")
        .run(t.id, w.slotId, JSON.stringify(t));
    }
    return this.status();
  }
  async retry(value: unknown) {
    const v = object(value),
      w = await this.workspace(),
      item = workspaceData(w.state).inbox.find((i) => i.id === v.itemId);
    check(
      item && item.status === "new" && secretaryCanProcess(item),
      "Return the item to Needs review with unfinished source-linked drafts or selected revision targets before retrying.",
    );
    check(this.active?.itemId !== item.id, "This item is already being processed.");
    this.db.prepare("INSERT OR IGNORE INTO retries VALUES (?,?)").run(w.slotId, item.id);
    return this.status();
  }
  async reply(value: unknown) {
    const request = validateInboxReplyRequest(value);
    const w = await this.workspace();
    check(
      !this.closed && this.config(w.slotId).settings.enabled,
      "Enable the Secretary before saving a reply.",
    );
    const item = workspaceData(w.state).inbox.find((i) => i.id === request.itemId);
    check(item, "This inbox item is unavailable in the current workspace.");
    const updated = addInboxReply(item, request, this.clock().toISOString());
    if (updated !== item) {
      check(
        this.active?.itemId !== item.id,
        "Wait for the Secretary to finish this item before replying. Your answer has been retained.",
      );
      check(
        secretaryCanProcess(item),
        "This item needs manual review or selected correction targets before it can be queued.",
      );
      await this.store.execute(w.slotId, {
        id: request.id,
        expectedRevision: w.state.revision,
        type: "workspace-change",
        payload: { kind: "intake", value: updated },
      });
    }
    // The stable reply ID makes a retry after a lost response safe, including after filing finished.
    const current = await this.workspace();
    check(
      current.slotId === w.slotId,
      "Workspace changed after saving the reply. Reopen its inbox item before continuing.",
    );
    const latest = workspaceData(current.state).inbox.find((i) => i.id === item.id);
    if (latest?.status === "new" && secretaryCanProcess(latest) && this.active?.itemId !== item.id)
      this.db.prepare("INSERT OR IGNORE INTO retries VALUES (?,?)").run(w.slotId, item.id);
    return this.status();
  }
  async importTemplates(value: unknown) {
    const v = object(value),
      w = await this.workspace();
    check(Array.isArray(v.templates) && v.templates.length <= 200, "Import at most 200 templates.");
    const incoming = v.templates.map(validateSecretaryTemplate),
      existing = this.templates(w.slotId);
    const signature = (t: SecretaryTemplate) =>
      JSON.stringify({ ...t, id: "", name: "", enabled: true });
    const seen = new Set(existing.map(signature));
    const additions = incoming.filter((t) => {
      const key = signature(t);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    check(existing.length + additions.length <= 200, "At most 200 templates can be kept.");
    for (const t of additions)
      check(
        secretaryTemplateEntries(t).every(
          (e) =>
            w.state.books.some((b) => b.id === e.bookId) &&
            draftScope(w.state, e.kind, e.bookId).includes(e.category),
        ),
        "Imported templates must use a current book and category.",
      );
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const t of additions) {
        const template = { ...t, id: randomUUID() };
        this.db
          .prepare("INSERT INTO templates VALUES (?,?,?)")
          .run(template.id, w.slotId, JSON.stringify(template));
      }
      this.db.exec("COMMIT");
    } catch (error) {
      try {
        if (this.db.isTransaction) this.db.exec("ROLLBACK");
      } catch {
        /* Preserve the root error if SQLite already rolled back. */
      }
      throw error;
    }
    return this.status();
  }
  async tick() {
    if (this.closed || this.dbClosed || this.ticking || this.active || this.activeTask) return;
    const anyEnabled = this.db
      .prepare("SELECT 1 FROM config WHERE json_extract(payload,'$.settings.enabled')=1 LIMIT 1")
      .get();
    if (!anyEnabled) return;
    this.ticking = true;
    const work = (async () => {
      try {
        const w = await this.store.load();
        if (!w || this.closed) return;
        this.phaseWorkspace = w.slotId;
        const config = this.config(w.slotId);
        if (config.settings.enabled && !config.paused && !this.analysis.isBusy()) {
          const now = this.clock();
          for (const job of this.queuedTasks(w.slotId).reverse()) {
            const occurrence = secretaryQueueOccurrence(job, now);
            if (occurrence) {
              await this.processQueuedTask(w, job, occurrence, now);
              return;
            }
          }
        }
        if (config.session?.until && Date.parse(config.session.until) <= this.clock().getTime()) {
          config.session = undefined;
          this.saveConfig(w.slotId, config);
          this.phase = "";
        }
        const window = this.runWindow(config),
          draining = this.draining(config);
        if (
          (!window.allowed && !draining) ||
          (!config.session &&
            config.settings.mode === "daily" &&
            !draining &&
            config.completedDay === window.session)
        )
          return;
        if (this.analysis.isBusy()) return;
        const pending = this.pending(w);
        if (!pending.length) {
          if (config.session && !config.session.until) {
            config.session = undefined;
            this.saveConfig(w.slotId, config);
          } else if (!config.session && config.settings.mode === "daily") {
            config.completedDay = config.drainingDay || window.session;
            config.drainingDay = undefined;
            this.saveConfig(w.slotId, config);
          }
          return;
        }
        const settings = config.settings;
        // Forecast similar work with a safety margin, rather than reserving every hard timeout.
        // A running item is never cancelled by a schedule.
        const agentSettings = this.analysis.status().settings;
        const useAgent = settings.useAgent && agentSettings.runner !== "disabled";
        const templates = this.templates(w.slotId);
        const reports = this.reports(w.slotId);
        let item: IntakeItem | undefined;
        let admission: SecretaryAdmission | undefined;
        let shortest = Infinity;
        for (const candidate of pending) {
          const review = reviewDocuments(candidate, [], w.state);
          const matches = templates
            .map((t) => applySecretaryTemplateBatch(t, review.sources, candidate, w.state))
            .filter((d) => d !== undefined);
          const readyTemplate =
            matches.length === 1 &&
            !secretaryNotesNeedReview(candidate) &&
            matches[0]!.every((d) => completeSecretaryDraft(w.state, d)) &&
            !this.blocked(review, matches[0]!.length > 1);
          const needsAgent =
            useAgent &&
            !secretaryNoteAction(candidate) &&
            (!!candidate.documents.length || !readyTemplate);
          const estimate = estimateSecretaryDuration(
            candidate,
            needsAgent,
            agentSettings,
            reports,
            this.clock(),
          );
          shortest = Math.min(shortest, estimate.estimatedMs);
          const currentWindow = this.runWindow(config);
          if (!draining && !currentWindow.allowed) break;
          if (draining || estimate.estimatedMs <= currentWindow.remainingMs) {
            item = candidate;
            admission = estimate;
            break;
          }
        }
        if (!item) {
          const remaining = this.runWindow(config).remainingMs;
          this.phase = `Waiting: not enough time remains (about ${Math.ceil(shortest / 1000)} seconds needed; ${Math.max(0, Math.floor(remaining / 1000))} seconds left)`;
          return;
        }
        if (!config.session && settings.mode === "daily" && !draining) {
          config.drainingDay = window.session;
          this.saveConfig(w.slotId, config);
        }
        this.active = { workspace: w.slotId, itemId: item.id };
        await this.process(w, item, settings, admission!);
      } catch (error) {
        this.phase =
          error instanceof Error ? error.message : "Secretary could not check the inbox.";
      } finally {
        this.ticking = false;
        this.active = undefined;
      }
    })();
    this.activeWork = work;
    return work.finally(() => {
      if (this.activeWork === work) this.activeWork = undefined;
    });
  }
  private async commit(
    workspace: string,
    item: IntakeItem,
    fingerprint: string,
    change: Partial<IntakeItem>,
  ) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = await this.workspace(),
        latest = workspaceData(current.state).inbox.find((i) => i.id === item.id);
      check(
        !this.closed &&
          current.slotId === workspace &&
          latest &&
          inboxFingerprint(latest, current.state) === fingerprint &&
          JSON.stringify(intakeTransactionIds(latest)) ===
            JSON.stringify(intakeTransactionIds(item)) &&
          latest.status === "new" &&
          secretaryCanProcess(latest),
        "Inbox item or workspace changed while the Secretary worked. Review the current item.",
      );
      try {
        return await this.store.execute(workspace, {
          id: randomUUID(),
          expectedRevision: current.state.revision,
          type: "workspace-change",
          payload: { kind: "intake", value: { ...latest, ...change } },
        });
      } catch (error) {
        if (!(error instanceof DomainError && error.code === "conflict") || attempt === 2)
          throw error;
      }
    }
  }
  private blocked(review: DocumentReview, multiple = false) {
    return (
      review.duplicates.length > 0 ||
      review.warnings.some(
        (w) =>
          !(
            multiple &&
            /^Conflicting (?:payee|date|amount|net|gross|premium|renewal) candidates;/.test(w)
          ) &&
          /refund|credit|non-USD|unclear currency|ambiguous|conflicting|negative|omitted|limit|unavailable|could not|no labeled/i.test(
            w,
          ),
      )
    );
  }
  private async process(
    workspace: Workspace,
    item: IntakeItem,
    settings: SecretarySettings,
    admission: SecretaryAdmission,
    notify = true,
  ) {
    const fingerprint = inboxFingerprint(item, workspace.state);
    const report: SecretaryReport = {
      id: randomUUID(),
      itemId: item.id,
      title: item.title,
      fingerprint,
      startedAt: this.clock().toISOString(),
      outcome: "running",
      method: "reader",
      summary: "Reading notes and checking document templates",
      warnings: [],
      admission,
    };
    this.db
      .prepare("DELETE FROM retries WHERE workspace=? AND item=?")
      .run(workspace.slotId, item.id);
    this.db
      .prepare("INSERT OR IGNORE INTO attempts VALUES (?,?,?)")
      .run(workspace.slotId, item.id, fingerprint);
    this.db
      .prepare(
        "DELETE FROM reports WHERE workspace=? AND id NOT IN (SELECT id FROM reports WHERE workspace=? ORDER BY rowid DESC LIMIT 499)",
      )
      .run(workspace.slotId, workspace.slotId);
    this.report(workspace.slotId, report);
    this.phase = `Processing ${item.title}`;
    try {
      const noteAction = secretaryNoteAction(item);
      if (noteAction) {
        report.review = reviewDocuments(item, [], workspace.state);
        await this.commit(workspace.slotId, item, fingerprint, { status: "trashed" });
        report.method = "notes";
        report.outcome = "trashed";
        report.summary = noteAction.reason;
        return;
      }
      let extracted: import("../shared/document-review.js").ExtractedDocument[] = [],
        extractionId: string | undefined;
      if (item.documents.length) {
        this.phase = `Reading documents for ${item.title}`;
        const job = await this.analysis.processSecretary(item.id, "extract");
        report.readingJobId = job.id;
        extracted = job.result?.documents ?? [];
        extractionId = job.id;
      }
      let review = reviewDocuments(item, extracted, workspace.state);
      let documentQuestions: string[] = [];
      const continuing =
        !!intakeTransactionIds(item).length && !item.instructions?.targetIds.length;
      let drafts = continuing
        ? documentDrafts(item)
            .filter((d) => !d.transactionId)
            .map((d) => structuredClone(d.proposal))
        : [
            intakeDraft(
              { ...item, drafts: undefined, preparation: undefined, review: undefined },
              workspace.state,
              review,
            ),
          ];
      report.warnings = [...review.warnings];
      const matches = (continuing ? [] : this.templates(workspace.slotId))
        .map((template) => ({
          template,
          drafts: applySecretaryTemplateBatch(template, review.sources, item, workspace.state),
        }))
        .filter((m) => m.drafts);
      const match = matches.length === 1 ? matches[0] : undefined;
      if (match) drafts = match.drafts!;
      report.review = review;
      report.drafts = drafts;
      if (
        review.duplicates.length &&
        !item.instructions?.targetIds.length &&
        !intakeTransactionIds(item).length &&
        !inboxAllowsFiling(item)
      ) {
        report.summary =
          "Possible duplicate found. Compare the linked evidence before preparing another entry.";
      } else if (
        match &&
        !secretaryNotesNeedReview(item) &&
        drafts.every((d) => completeSecretaryDraft(workspace.state, d)) &&
        !this.blocked(review, drafts.length > 1)
      ) {
        report.method = "template";
        report.templateId = match.template.id;
        report.summary = `Matched template “${match.template.name}” for ${drafts.length} transaction${drafts.length === 1 ? "" : "s"}.`;
      } else {
        if (matches.length > 1)
          report.warnings.push("Multiple templates match; no automatic filing was applied.");
        const useAgent = settings.useAgent && this.analysis.status().settings.runner !== "disabled";
        check(
          !continuing || useAgent,
          "Continuing this partial document requires the host agent. The remaining drafts were retained for manual review.",
        );
        if (useAgent) {
          report.method = "agent";
          this.phase = `Asking the host agent about ${item.title}`;
          const state = workspace.state;
          const preparation = secretaryPreparationContext(
            state,
            item.bookId ? [item.bookId] : state.books.map((b) => b.id),
            item.instructions?.targetIds ?? [],
            "",
            [item.id],
          );
          const context = {
            preparation,
            books: state.books.map((b) => ({
              id: b.id,
              name: b.name,
              incomeCategories: draftScope(state, "income", b.id),
              expenseCategories: draftScope(state, "expense", b.id),
            })),
            people: workspaceData(state)
              .people.filter((p) => !p.archived)
              .map(({ id, name }) => ({ id, name })),
            prefill: drafts[0]!,
            ...(item.replies?.length ? { replies: item.replies } : {}),
            pendingDrafts: documentDrafts(item)
              .filter((d) => !d.transactionId)
              .map((d) => secretaryDraftSummary(d.proposal)),
            completedDrafts: documentDrafts(item)
              .filter((d) => d.transactionId)
              .map((d) => ({
                ...secretaryDraftSummary(d.proposal),
                transactionId: d.transactionId,
              })),
            ...(item.instructions
              ? {
                  instructions: item.instructions!.text,
                  revisionMode: item.instructions.revisionMode,
                  expenseAccountId: item.instructions.expenseAccountId,
                  expenseApproval: item.instructions.expenseApproval,
                  incomeAccountId: item.instructions.incomeAccountId,
                  incomeApproval: item.instructions.incomeApproval,
                  incomeRecipientId: item.personId || "household",
                  incomeFeesAllowed: item.instructions.incomeFeesAllowed === true,
                  revisionTargets: item.instructions.targetIds.flatMap((targetId) => {
                    const target = revisionTarget(state, targetId);
                    if (!target) return [];
                    const { expectedRecord: _snapshot, ...summary } = target;
                    return [summary];
                  }),
                }
              : {}),
          };
          check(
            JSON.stringify(context).length <= 100000,
            "Workspace context is too large. Select fewer existing transactions or review manually.",
          );
          const job = await this.analysis.processSecretary(item.id, "agent", extractionId, context);
          const agent = job.result?.agent;
          report.agentJobId = job.id;
          report.runner = job.runner;
          report.modelSelection = job.modelSelection;
          check(agent?.secretary, "The host agent did not return a Secretary decision.");
          const decision = agent.secretary;
          const feedback = readSecretaryMessage(decision.message, {
            inbox: [item],
            preparation,
            transactions: (context.revisionTargets ?? []).map((t) => ({ id: t.id })),
          });
          report.message = feedback.message;
          report.feedbackWarning = feedbackWarnings(
            decision.feedbackWarning,
            feedback.feedbackWarning,
          );
          review = { ...review, candidates: [...review.candidates, ...agent.candidates] };
          review.duplicates = findDocumentDuplicates(state, item, review);
          drafts = secretaryTransactionDrafts(
            decision.transactions,
            agent.candidates,
            item,
            state,
            decision.reason,
          );
          if (intakeTransactionIds(item).length && !item.instructions?.targetIds.length) {
            const returned = new Set(drafts.map((d) => d.draftId));
            drafts.push(
              ...documentDrafts(item)
                .filter((d) => !d.transactionId && !returned.has(d.id))
                .map((d) => ({
                  ...structuredClone(d.proposal),
                  questions: [
                    ...new Set([
                      "The Secretary did not recheck this remaining entry. Retry or review it manually.",
                      ...(d.proposal.questions ?? []),
                    ]),
                  ].slice(0, 5),
                })),
            );
          }
          // An agent can read ordinary transaction lists that have no reader field labels.
          // Keep all ambiguity/currency/duplicate warnings; only retire the reader's empty result.
          if (
            drafts.length &&
            drafts.some(
              (d) =>
                completeSecretaryDraft(state, d) &&
                ["payee", "date", "amount"].every((field) =>
                  d.reviewedCandidates.some((c) => c.field === field),
                ),
            )
          ) {
            const readerEmpty =
              "No labeled fields found. Enter a draft manually using the original sources.";
            review.warnings = review.warnings.filter((w) => w !== readerEmpty);
            report.warnings = report.warnings.filter((w) => w !== readerEmpty);
          }
          report.summary = decision.reason;
          documentQuestions = agent.questions;
          report.warnings.push(...agent.questions);
          if (decision.action === "trash") {
            // Keep selected/linked financial evidence for review; explicit revision work cannot discard it.
            check(
              !intakeTransactionIds(item).length && !item.instructions?.targetIds.length,
              "An item linked to financial records or selected revisions cannot be trashed by the Secretary.",
            );
            await this.commit(workspace.slotId, item, fingerprint, { status: "trashed" });
            report.outcome = "trashed";
          } else if (decision.action === "skip") {
            await this.commit(workspace.slotId, item, fingerprint, {
              preparation: {
                preparedAt: this.clock().toISOString(),
                reportId: report.id,
                summary: report.summary,
                ...(documentQuestions.length ? { questions: documentQuestions } : {}),
              },
            });
            report.outcome = "skipped";
          }
          if (
            settings.learnTemplates &&
            decision.template &&
            decision.action === "prepare" &&
            drafts.length &&
            !secretaryNotesNeedReview(item) &&
            drafts.every(
              (d) => !d.revision && d.fees === undefined && completeSecretaryDraft(state, d),
            ) &&
            !this.blocked(review, drafts.length > 1) &&
            !agent.questions.length
          ) {
            try {
              const template = { ...decision.template, id: randomUUID(), enabled: true };
              const trial = applySecretaryTemplateBatch(template, review.sources, item, state);
              const signature = (d: DocumentProposal) =>
                JSON.stringify([
                  d.kind,
                  d.bookId,
                  d.personId,
                  d.category,
                  d.payee,
                  d.amount,
                  d.date,
                ]);
              check(
                trial &&
                  JSON.stringify(trial.map(signature).sort()) ===
                    JSON.stringify(drafts.map(signature).sort()),
                "Proposed template did not reproduce every source-backed transaction draft.",
              );
              const latest = await this.workspace();
              check(
                latest.slotId === workspace.slotId &&
                  inboxFingerprint(
                    workspaceData(latest.state).inbox.find((i) => i.id === item.id) ?? item,
                    latest.state,
                  ) === fingerprint,
                "Workspace or source changed.",
              );
              const existing = this.templates(workspace.slotId);
              if (
                existing.length < 200 &&
                !existing.some(
                  (t) =>
                    JSON.stringify({ ...t, id: "", name: "", enabled: true }) ===
                    JSON.stringify({ ...template, id: "", name: "", enabled: true }),
                )
              ) {
                this.db
                  .prepare("INSERT INTO templates VALUES (?,?,?)")
                  .run(template.id, workspace.slotId, JSON.stringify(template));
                report.templateId = template.id;
                report.warnings.push(
                  "Learned a reusable template from the verified source fields.",
                );
              }
            } catch (error) {
              report.warnings.push(
                error instanceof Error
                  ? `Template not saved: ${error.message}`
                  : "Template could not be learned.",
              );
            }
          }
        } else
          report.summary = settings.useAgent
            ? "Read available text. Enable a host runner in Settings for agent assistance."
            : "Read notes and documents with agent assistance disabled.";
      }
      report.review = review;
      report.drafts = drafts;
      if (report.outcome === "running") {
        check(
          drafts.length > 0,
          "The Secretary did not produce transaction drafts. Review the item.",
        );
        const targets = new Set(item.instructions?.targetIds ?? []);
        const selectedDuplicate = (duplicateId: string) =>
          targets.has(duplicateId) ||
          [
            ...workspace.state.purchases,
            ...workspace.state.incomes,
            ...workspace.state.householdTransactions,
          ].some((r) => targets.has(r.id) && r.receiptIds.includes(duplicateId)) ||
          workspaceData(workspace.state).inbox.some(
            (other) =>
              other.id === duplicateId &&
              intakeTransactionIds(other).length > 0 &&
              intakeTransactionIds(other).every((id) => targets.has(id)),
          );
        const completionReview = drafts.every((d) => d.revision)
          ? { ...review, duplicates: review.duplicates.filter((d) => !selectedDuplicate(d.id)) }
          : review;
        const multiple =
          drafts.length + documentDrafts(item).filter((d) => d.transactionId).length > 1;
        const allComplete =
          drafts.every((d) => completeSecretaryDraft(workspace.state, d) && !d.questions?.length) &&
          !this.blocked(completionReview, multiple) &&
          !report.warnings.some(
            (w) => !review.warnings.includes(w) && !w.startsWith("Learned a reusable template"),
          );
        const globalBlocked =
          this.blocked({ ...completionReview, duplicates: [] }, multiple) ||
          report.warnings.some(
            (w) => !review.warnings.includes(w) && !w.startsWith("Learned a reusable template"),
          );
        const entryProblem = (draft: DocumentProposal): string => {
          if (draft.questions?.length) return draft.questions.join(" ");
          if (!completeSecretaryDraft(workspace.state, draft))
            return "Complete or confirm this entry's payee, date, amount, category, book and recipient.";
          if (globalBlocked)
            return "Resolve the document-wide questions or source warnings before filing this entry.";
          if (draft.revision)
            return "Review the selected correction under its separate revision permission.";
          if (draft.bookId !== (item.bookId || "household"))
            return "Manual saving is required for this entry's book.";
          if (
            draft.fees !== undefined &&
            parseMoney(draft.fees) > 0n &&
            !item.instructions?.incomeFeesAllowed
          )
            return "Allow source-backed processing fees in this item's income permissions, or review the payout manually.";
          if (
            draft.kind === "income" &&
            draft.reviewedCandidates.some((c) => c.field === "amount" && c.calculation)
          )
            return "Review calculated income manually, including gross receipts and processing fees.";
          if (
            draft.kind === "income" &&
            draft.bookId === "household" &&
            (draft.personId || "household") !== (item.personId || "household")
          )
            return "Confirm the recipient selected for this inbox item before filing income.";
          if (hasFiledAmountEvidence(item, draft))
            return "This source amount already belongs to a saved transaction; select that record for correction.";
          const links = new Set(intakeTransactionIds(item));
          const duplicates = findDocumentDuplicates(workspace.state, item, {
            ...review,
            candidates: draft.reviewedCandidates,
          });
          if (duplicates.some((d) => !(d.evidence === "same-source" && links.has(d.id))))
            return "Compare this entry with its possible duplicate before filing.";
          return "";
        };
        const filed = report.method === "template" && allComplete && !inboxAllowsFiling(item);
        const savedDrafts = documentDrafts(item).filter((d) => d.transactionId);
        drafts = drafts.map((d, index) => {
          const draftId = d.draftId ?? `transaction-${index + 1}`;
          return {
            ...d,
            draftId: savedDrafts.some((saved) => saved.id === draftId)
              ? `${report.id}.${index + 1}`
              : draftId,
          };
        });
        const ready = new Set(drafts.filter((d) => !entryProblem(d)).map((d) => d.draftId));
        const approvals = new Map<string, InboxFilingGrant>();
        const needsApproval = new Set(
          drafts
            .filter(
              (d) =>
                ready.has(d.draftId) &&
                inboxFilingAccount(item, d.kind) &&
                inboxNeedsApproval(item, d.kind),
            )
            .map((d) => d.draftId),
        );
        if (needsApproval.size > 0) {
          try {
            check(
              this.analysis.approveInbox,
              "The host does not support inbox approval. Review these drafts manually.",
            );
            this.phase = "Independently reviewing transaction filings";
            report.filingApproval = await this.analysis.approveInbox({
              instructions: item.instructions!.text,
              book: {
                id: item.bookId || "household",
                name: workspace.state.books.find((b) => b.id === (item.bookId || "household"))!
                  .name,
              },
              ...(item.instructions?.expenseAccountId
                ? {
                    account: {
                      id: item.instructions.expenseAccountId,
                      name: workspace.state.accounts.find(
                        (a) => a.id === item.instructions!.expenseAccountId,
                      )!.name,
                    },
                  }
                : {}),
              ...(item.instructions?.incomeAccountId
                ? {
                    incomeAccount: {
                      id: item.instructions.incomeAccountId,
                      name: workspace.state.accounts.find(
                        (a) => a.id === item.instructions!.incomeAccountId,
                      )!.name,
                    },
                    incomeRecipientId: item.personId || "household",
                    incomeRecipientName: personName(workspace.state, item.personId || "household"),
                    incomeFeesAllowed: item.instructions.incomeFeesAllowed === true,
                  }
                : {}),
              sources: review.sources,
              ...(item.replies?.length ? { replies: item.replies } : {}),
              drafts: drafts.filter((d) => needsApproval.has(d.draftId)),
              otherDrafts: drafts.filter((d) => !needsApproval.has(d.draftId)),
              completedDrafts: documentDrafts(item)
                .filter((d) => d.transactionId)
                .map((d) => ({
                  ...secretaryDraftSummary(d.proposal),
                  transactionId: d.transactionId,
                })),
            });
            for (const decision of report.filingApproval.decision.decisions) {
              const draft = drafts.find((d) => d.draftId === decision.draftId)!;
              if (decision.approved)
                approvals.set(decision.draftId, {
                  key: inboxApprovalKey(item, draft),
                  reason: decision.reason,
                  runner: report.filingApproval.runner,
                });
              else {
                draft.questions = [decision.reason.slice(0, 500)];
                report.warnings.push(`Entry left for review: ${decision.reason}`);
              }
            }
          } catch (error) {
            report.warnings.push(
              `Independent approval unavailable: ${error instanceof Error ? error.message : "Review manually."}`,
            );
          }
        }
        await this.commit(workspace.slotId, item, fingerprint, {
          ...(filed ? { status: "reviewed" as const } : {}),
          ...(item.draftControl
            ? { draftControl: { ...item.draftControl, owner: "secretary" as const } }
            : {}),
          drafts: [
            ...savedDrafts,
            ...drafts.map((proposal) => ({
              id: proposal.draftId!,
              proposal,
              transactionId: "",
              ...(approvals.has(proposal.draftId!)
                ? { approval: approvals.get(proposal.draftId!)! }
                : {}),
            })),
          ],
          preparation: {
            preparedAt: this.clock().toISOString(),
            reportId: report.id,
            summary: report.summary,
            ...(documentQuestions.length ? { questions: documentQuestions } : {}),
          },
        });
        report.drafts = drafts;
        report.outcome = allComplete ? (filed ? "filed" : "prepared") : "skipped";
        report.entries = drafts.map((d) => ({
          draftId: d.draftId!,
          result: entryProblem(d) ? ("needs-review" as const) : ("prepared" as const),
          reason:
            entryProblem(d) ||
            (inboxFilingAccount(item, d.kind)
              ? "Prepared for authorized filing."
              : "Prepared for manual review and saving."),
        }));
        for (const draft of drafts)
          for (const question of draft.questions ?? [])
            report.warnings.push(`${draft.draftId}: ${question}`);
        if (ready.size && inboxAllowsFiling(item)) {
          let posted = 0;
          for (const draft of drafts.filter(
            (d) => ready.has(d.draftId) && inboxFilingAccount(item, d.kind),
          )) {
            if (inboxNeedsApproval(item, draft.kind) && !approvals.has(draft.draftId!)) continue;
            try {
              let operationId = "";
              for (let attempt = 0; attempt < 3; attempt++) {
                const latest = await this.workspace();
                check(
                  !this.closed && latest.slotId === workspace.slotId,
                  "Workspace changed while filing transactions.",
                );
                const latestItem = workspaceData(latest.state).inbox.find((i) => i.id === item.id);
                check(
                  latestItem && intakeSource(latestItem) === intakeSource(item),
                  "Inbox item changed while filing transactions.",
                );
                operationId = randomUUID();
                try {
                  await this.store.execute(workspace.slotId, {
                    id: operationId,
                    expectedRevision: latest.state.revision,
                    type: "document-entry",
                    payload: {
                      itemId: item.id,
                      source: intakeSource(item),
                      draftId: draft.draftId!,
                      recordedAt: this.clock().toISOString(),
                      actor: "secretary",
                      proposal: draft,
                    },
                  });
                  break;
                } catch (error) {
                  if (!(error instanceof DomainError) || error.code !== "conflict" || attempt === 2)
                    throw error;
                }
              }
              const entry = report.entries.find((e) => e.draftId === draft.draftId)!;
              entry.result = "filed";
              entry.reason = "Saved with its original source and audit history.";
              entry.transactionId = `${operationId}.record`;
              posted++;
              report.outcome = "filed";
              this.report(workspace.slotId, report);
            } catch (error) {
              const entry = report.entries.find((e) => e.draftId === draft.draftId)!;
              entry.result = "needs-review";
              entry.reason = error instanceof Error ? error.message : "Saving failed.";
              report.warnings.push(
                `Entry needs review: ${error instanceof Error ? error.message : "Could not save transaction."}`,
              );
              break;
            }
          }
          if (posted)
            report.summary += ` Filed ${posted} authorized transaction${posted === 1 ? "" : "s"}.`;
        }
        if (allComplete && item.instructions?.revisionMode === "apply") {
          for (const draft of drafts.filter((d) => d.revision)) {
            try {
              const latest = await this.workspace();
              check(
                !this.closed && latest.slotId === workspace.slotId,
                "Workspace changed while preparing a revision.",
              );
              const before = revisionTarget(latest.state, draft.revision!.targetId);
              check(before, "The selected transaction is no longer active.");
              for (const field of ["payee", "date", "amount"] as const) {
                if (draft[field] === before[field]) continue;
                const evidence = draft.reviewedCandidates.find(
                  (c) => c.field === field && c.value === draft[field],
                );
                check(
                  evidence &&
                    (field === "amount"
                      ? sourceContainsAmount(evidence.source.snippet, draft.amount)
                      : evidence.source.snippet.includes(draft[field])),
                  "Changed financial fields need direct source evidence before automatic revision. Review the draft manually.",
                );
              }
              const operationId = randomUUID();
              await this.store.execute(workspace.slotId, {
                id: operationId,
                expectedRevision: latest.state.revision,
                type: "document-entry",
                payload: {
                  itemId: item.id,
                  source: intakeSource(item),
                  draftId: draft.draftId!,
                  recordedAt: this.clock().toISOString(),
                  actor: "secretary",
                  proposal: draft,
                },
              });
              (report.revisions ??= []).push({
                targetId: before.id,
                transactionId: `${operationId}.record`,
                before,
                after: draft,
              });
              const entry = report.entries.find((e) => e.draftId === draft.draftId)!;
              entry.result = "filed";
              entry.reason = "Applied the authorized correction; the original record is retained.";
              entry.transactionId = `${operationId}.record`;
              report.outcome = "revised";
              this.report(workspace.slotId, report);
            } catch (error) {
              report.warnings.push(
                error instanceof Error
                  ? `Revision needs review: ${error.message}`
                  : "Revision needs manual review.",
              );
            }
          }
        }
        for (const decision of report.filingApproval?.decision.decisions ?? [])
          if (!decision.approved) {
            const entry = report.entries.find((e) => e.draftId === decision.draftId);
            if (entry) {
              entry.result = "needs-review";
              entry.reason = decision.reason;
            }
          }
        if (needsApproval.size && !report.filingApproval)
          for (const entry of report.entries.filter((e) => needsApproval.has(e.draftId))) {
            entry.result = "needs-review";
            entry.reason = "Independent approval was unavailable. Retry or review manually.";
          }
        const remaining = report.entries.filter((e) => e.result !== "filed").length;
        if (remaining && !report.revisions?.length && !filed)
          report.summary += ` ${remaining} remaining draft${remaining === 1 ? " needs" : "s need"} review. Clarify the Secretary instructions and continue the remaining drafts, or save them manually.`;
        if (report.revisions?.length)
          report.summary += ` Applied ${report.revisions.length} authorized revision${report.revisions.length === 1 ? "" : "s"}; original records retained.`;
      }
    } catch (error) {
      if (error instanceof AnalysisJobError) {
        if (error.job.mode === "agent") {
          report.agentJobId = error.job.id;
          report.runner = error.job.runner;
          report.modelSelection = error.job.modelSelection;
        } else report.readingJobId = error.job.id;
      }
      report.outcome = this.closed ? "interrupted" : "failed";
      report.summary =
        error instanceof Error ? error.message : "Processing failed. Review the item or retry.";
      if (report.drafts?.length && !this.closed && !intakeTransactionIds(item).length) {
        try {
          const savedDrafts = documentDrafts(item).filter((draft) => draft.transactionId);
          const drafts = report.drafts.map((proposal, index) => {
            const draftId = `${report.id}.${index + 1}`;
            return { id: draftId, proposal: { ...proposal, draftId }, transactionId: "" };
          });
          await this.commit(workspace.slotId, item, fingerprint, {
            drafts: [...savedDrafts, ...drafts],
            preparation: {
              preparedAt: this.clock().toISOString(),
              reportId: report.id,
              summary: report.summary.slice(0, 1500),
            },
          });
        } catch {
          report.warnings.push(
            "The current inbox item was left unchanged because it changed during processing.",
          );
        }
      }
    } finally {
      report.finishedAt = this.clock().toISOString();
      const needsReview =
        ["failed", "skipped", "interrupted"].includes(report.outcome) ||
        report.entries?.some((e) => e.result === "needs-review");
      if (notify && !this.closed && (report.message || needsReview || report.feedbackWarning))
        await this.leaveMessage(
          workspace.slotId,
          report,
          report.message && !["failed", "interrupted"].includes(report.outcome)
            ? {
                ...report.message,
                title: needsReview
                  ? `Review ${item.title}`.slice(0, 140)
                  : report.outcome === "prepared"
                    ? `Drafts prepared: ${item.title}`.slice(0, 140)
                    : report.message.title,
                body: `Recorded result: ${report.summary}\n\nSecretary note: ${report.message.body}`,
                needsReply: !!needsReview || report.message.needsReply,
              }
            : {
                title: `Review ${item.title}`.slice(0, 140),
                body: report.summary,
                needsReply: !!needsReview,
                links: [{ kind: "inbox", targetId: item.id }],
              },
          {
            kind: "inbox",
            id: report.id,
            instructions: item.instructions?.text ?? "",
            bookId: item.bookId,
            matchText: "",
            itemId: item.id,
          },
        );
      this.report(workspace.slotId, report);
      this.phase = "";
    }
  }
  stopAccepting() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.timer);
  }
  private closeDb() {
    if (this.dbClosed) return;
    this.dbClosed = true;
    this.db.close();
  }
  close() {
    this.stopAccepting();
    if (!this.ticking && !this.active && !this.activeTask && !this.activeWork) {
      this.closeDb();
      return Promise.resolve();
    }
    return Promise.resolve(this.activeWork)
      .catch(() => {})
      .then(() => {
        this.closeDb();
      });
  }
}
