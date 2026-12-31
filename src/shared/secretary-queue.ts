import { secretaryClock } from "./secretary.js";
import { taskPermissions } from "./secretary-permissions.js";
import { validateSecretaryTaskRequest, type SecretaryTaskRequest } from "./secretary-tasks.js";
import { check, id, integer, object, text, timestamp, validDate } from "./validation.js";

export type SecretaryTaskTiming =
  | { kind: "available"; timeZone?: string }
  | { kind: "once"; at: string; timeZone?: string }
  | {
      kind: "repeat";
      frequency: "daily" | "weekly" | "monthly";
      startDate: string;
      time: string;
      timeZone: string;
      day: number;
    };
export interface SecretaryQueuedTask {
  id: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  request: SecretaryTaskRequest;
  timing: SecretaryTaskTiming;
  state: "active" | "paused" | "cancelled" | "completed";
  lastRun?: {
    id: string;
    occurrence: string;
    startedAt: string;
    finishedAt?: string;
    outcome: "running" | "completed" | "failed" | "interrupted";
    summary: string;
    reportId?: string;
    messageId?: string;
    feedbackError?: string;
  };
}
export function oneTimeReviewRunning(job: SecretaryQueuedTask) {
  return job.timing.kind !== "repeat" && job.lastRun?.outcome === "running";
}
function reviewTimeZone(value: unknown) {
  const timeZone = text(value, "Review time zone", 100);
  try {
    new Intl.DateTimeFormat("en", { timeZone }).format();
  } catch {
    check(false, "Choose a valid IANA time zone.");
  }
  return timeZone;
}
export function validateSecretaryTaskTiming(value: unknown): SecretaryTaskTiming {
  const v = object(value);
  if (v.kind === "available" || v.kind === "once") {
    // Preserve the exact submission of older clients for idempotent retries.
    const zone = v.timeZone === undefined ? {} : { timeZone: reviewTimeZone(v.timeZone) };
    return v.kind === "once"
      ? { kind: "once", at: timestamp(v.at), ...zone }
      : { kind: "available", ...zone };
  }
  check(v.kind === "repeat", "Choose when to run this review.");
  check(
    v.frequency === "daily" || v.frequency === "weekly" || v.frequency === "monthly",
    "Choose a review frequency.",
  );
  const time = text(v.time, "Review time", 5),
    timeZone = reviewTimeZone(v.timeZone);
  check(/^([01]\d|2[0-3]):[0-5]\d$/.test(time), "Use a valid review time.");
  return {
    kind: "repeat",
    frequency: v.frequency,
    startDate: validDate(v.startDate),
    time,
    timeZone,
    day:
      v.frequency === "daily"
        ? 0
        : integer(v.day, v.frequency === "weekly" ? 0 : 1, v.frequency === "weekly" ? 6 : 31),
  };
}
export function validateSecretaryQueuedRequest(value: unknown) {
  const request = validateSecretaryTaskRequest(value);
  check(
    !request.entries &&
      !request.taxReview &&
      !request.followUpOf &&
      request.permissionMode !== "auto" &&
      !taskPermissions(request).length,
    "Queued and scheduled tasks are review-only. Run filing, cleanup and permission follow-ups immediately.",
  );
  check(!request.requestId, "Use the queue submission ID for scheduled reviews.");
  return request;
}
export function validateSecretaryQueueSubmission(value: unknown) {
  const v = object(value);
  const request = validateSecretaryQueuedRequest(v.request),
    timing = validateSecretaryTaskTiming(v.timing);
  check(
    timing.kind !== "repeat" || !request.replyTo,
    "Start a separate task before repeating a review; conversation follow-ups run once.",
  );
  return { id: id(v.id), request, timing };
}
/** Repeating work runs once on an eligible local day, without replaying missed days or DST hours. */
export function secretaryQueueOccurrence(job: SecretaryQueuedTask, now: Date): string | undefined {
  if (job.state !== "active" || job.lastRun?.outcome === "running") return;
  const timing = job.timing;
  if (timing.kind !== "repeat")
    return !job.lastRun && (timing.kind === "available" || Date.parse(timing.at) <= now.getTime())
      ? "once"
      : undefined;
  const clock = secretaryClock(now, timing.timeZone);
  const minute = Number(timing.time.slice(0, 2)) * 60 + Number(timing.time.slice(3));
  if (
    clock.date < timing.startDate ||
    clock.minutes < minute ||
    (job.lastRun && job.lastRun.occurrence >= clock.date)
  )
    return;
  if (timing.frequency === "weekly" && timing.day !== clock.day) return;
  const day = Number(clock.date.slice(8));
  const monthEnd = new Date(`${clock.date.slice(0, 7)}-01T12:00:00Z`);
  monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1, 0);
  if (timing.frequency === "monthly" && day !== Math.min(timing.day, monthEnd.getUTCDate())) return;
  return clock.date;
}
