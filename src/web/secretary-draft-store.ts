import { secretaryClock } from "../shared/secretary.js";
import { check, id, object, text, validDate } from "../shared/validation.js";
import {
  validateSecretaryTaskTiming,
  type SecretaryTaskTiming,
} from "../shared/secretary-queue.js";
import {
  validateSecretaryTaskRequest,
  type SecretaryTaskRequest,
} from "../shared/secretary-tasks.js";
import { browserDatabase } from "./browser-database.js";

export interface SecretaryTaskDraft {
  delivery?: SecretaryDeliveryDraft;
  submittedTiming?: SecretaryTaskTiming;
  request: SecretaryTaskRequest;
  choice: "review" | "manual" | "auto";
  requestId?: string;
  submitted: boolean;
}
export interface SecretaryDeliveryDraft {
  mode: "available" | "once" | "repeat";
  at: string;
  frequency: "daily" | "weekly" | "monthly";
  startDate: string;
  time: string;
  timeZone: string;
  day: string;
}
function parseSecretaryDelivery(value: unknown): SecretaryDeliveryDraft {
  const v = object(value);
  check(
    ["available", "once", "repeat"].includes(String(v.mode)) &&
      ["daily", "weekly", "monthly"].includes(String(v.frequency)),
    "Invalid saved review schedule.",
  );
  for (const [key, length] of [
    ["at", 16],
    ["startDate", 10],
    ["time", 5],
    ["timeZone", 100],
    ["day", 2],
  ] as const)
    check(typeof v[key] === "string" && v[key].length <= length, "Invalid saved review schedule.");
  return v as unknown as SecretaryDeliveryDraft;
}
export function secretaryDeliveryTiming(delivery: SecretaryDeliveryDraft): SecretaryTaskTiming {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  if (delivery.mode === "available") return { kind: "available", timeZone };
  if (delivery.mode === "once") {
    validDate(delivery.at.slice(0, 10));
    check(
      /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(delivery.at),
      "Choose a date and time for this review.",
    );
    const at = new Date(delivery.at);
    const local = secretaryClock(at, timeZone);
    check(
      local.date === delivery.at.slice(0, 10) &&
        local.minutes === Number(delivery.at.slice(11, 13)) * 60 + Number(delivery.at.slice(14)),
      `That local time does not exist in ${timeZone}. Choose another review time.`,
    );
    return validateSecretaryTaskTiming({ kind: "once", at: at.toISOString(), timeZone });
  }
  check(
    delivery.frequency === "daily" || /^\d{1,2}$/.test(delivery.day),
    "Choose a weekday or day of the month.",
  );
  return validateSecretaryTaskTiming({ ...delivery, kind: "repeat", day: Number(delivery.day) });
}
export function emptySecretaryTaskDraft(): SecretaryTaskDraft {
  return {
    request: {
      instructions: "",
      bookId: "",
      matchText: "",
      allowTrash: false,
      allowVoid: false,
      allowMedia: false,
      allowMediaRetire: false,
      allowMediaDelete: false,
    },
    choice: "review",
    submitted: false,
  };
}
export function parseSecretaryTaskDraft(value: unknown): SecretaryTaskDraft {
  const v = object(value),
    raw = object(v.request);
  if (typeof raw.instructions !== "string" || raw.instructions.length > 10000)
    throw Error("Invalid saved task instructions.");
  const request = validateSecretaryTaskRequest({
    ...raw,
    instructions: raw.instructions.trim() || "Draft",
  });
  request.instructions = raw.instructions;
  delete request.requestId;
  if (!["review", "manual", "auto"].includes(String(v.choice)) || typeof v.submitted !== "boolean")
    throw Error("Invalid saved task choices.");
  const delivery = v.delivery === undefined ? undefined : parseSecretaryDelivery(v.delivery);
  const submittedTiming =
    v.submittedTiming === undefined ? undefined : validateSecretaryTaskTiming(v.submittedTiming);
  check(
    !submittedTiming || (v.requestId !== undefined && submittedTiming.kind === delivery?.mode),
    "Invalid saved review submission time.",
  );
  return {
    request,
    choice: v.choice as SecretaryTaskDraft["choice"],
    submitted: v.submitted,
    ...(submittedTiming ? { submittedTiming } : {}),
    ...(delivery ? { delivery } : {}),
    ...(v.requestId === undefined ? {} : { requestId: id(v.requestId) }),
  };
}
export function emptySecretaryReply() {
  return "";
}
export function parseSecretaryReply(value: unknown) {
  // Preserve whitespace while still bounding retained input.
  text(value, "Saved reply", 10000, true);
  return value as string;
}
export { secretaryDraftScope } from "./secretary-context.js";
export interface SecretaryDraftRecord {
  version: string;
  value: unknown;
}
export class SecretaryDraftConflict extends Error {
  constructor() {
    super("This draft changed in another tab. Choose which copy to keep.");
  }
}
const db = browserDatabase(
  "tillpool-secretary-drafts-v1",
  (db) => db.createObjectStore("drafts"),
  "Close other tabs to open saved drafts.",
);
function request<T>(r: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
function done(t: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error ?? Error("Draft save was interrupted."));
  });
}
const queues = new Map<string, Promise<unknown>>();
function ordered<T>(key: string, work: () => Promise<T>): Promise<T> {
  const result = (queues.get(key) ?? Promise.resolve()).catch(() => {}).then(work);
  queues.set(key, result);
  void result
    .finally(() => {
      if (queues.get(key) === result) queues.delete(key);
    })
    .catch(() => {});
  return result;
}
export function readSecretaryDraft(scope: string, name: string) {
  const key = JSON.stringify([scope, name]);
  return ordered(key, async () => {
    const t = (await db()).transaction("drafts", "readonly"),
      complete = done(t);
    try {
      const value = (await request(t.objectStore("drafts").get(key))) as
        | SecretaryDraftRecord
        | undefined;
      await complete;
      return value;
    } catch (error) {
      await complete.catch(() => {});
      throw error;
    }
  });
}
export function writeSecretaryDraft(
  scope: string,
  name: string,
  value: unknown,
  expectedVersion: () => string | undefined,
) {
  const key = JSON.stringify([scope, name]);
  if (JSON.stringify(value).length > 30000)
    return Promise.reject(Error("This draft is too large to save."));
  return ordered(key, async () => {
    const t = (await db()).transaction("drafts", "readwrite"),
      complete = done(t);
    try {
      const current = (await request(t.objectStore("drafts").get(key))) as
        | SecretaryDraftRecord
        | undefined;
      if (current?.version !== expectedVersion()) throw new SecretaryDraftConflict();
      const record = { version: crypto.randomUUID(), value };
      t.objectStore("drafts").put(record, key);
      await complete;
      return record;
    } catch (error) {
      try {
        t.abort();
      } catch {
        /* Already completed. */
      }
      await complete.catch(() => {});
      throw error;
    }
  });
}
