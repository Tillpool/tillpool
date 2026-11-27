import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { EventEmitter } from "node:events";

export type JobKind = "analysis" | "media";
export interface JobProcess extends EventEmitter {
  readonly pid?: number;
  readonly exitCode: number | null;
  kill(signal?: NodeJS.Signals): boolean;
}
export type JobLauncher = (kind: JobKind, args: string[]) => JobProcess;
let launcher: JobLauncher = (kind, args) =>
  fork(new URL(`./${kind}-worker.js`, import.meta.url), args, {
    execArgv: ["--max-old-space-size=384"],
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    detached: process.platform !== "win32",
  });

/** Trusted host adapter only. Electron uses isolated utility processes with RunAsNode disabled. */
export function setJobLauncher(value: JobLauncher) {
  launcher = value;
}
export function launchJob(kind: JobKind, args: string[]) {
  return launcher(kind, args);
}

interface UtilityParent {
  postMessage(value: unknown): void;
  on(event: "message", listener: (event: { data: unknown }) => void): void;
  removeListener(event: "message", listener: (event: { data: unknown }) => void): void;
}
export function utilityParent(): UtilityParent | undefined {
  return (process as NodeJS.Process & { parentPort?: UtilityParent }).parentPort;
}
let workerSignal: AbortSignal | undefined;
/** Let workers stop owned external tools before the host's forced termination deadline. */
export function jobAbortSignal(): AbortSignal {
  if (workerSignal) return workerSignal;
  const controller = new AbortController();
  workerSignal = controller.signal;
  const receive = (value: unknown) => {
    if (value && typeof value === "object" && "type" in value && value.type === "cancel")
      controller.abort();
  };
  if (process.send) process.on("message", receive);
  else utilityParent()?.on("message", ({ data }) => receive(data));
  return workerSignal;
}
export function sendJobMessage(value: unknown, sent?: () => void) {
  if (process.send) {
    if (sent) process.send(value, sent);
    else process.send(value);
  } else {
    const parent = utilityParent();
    if (!parent) throw new Error("Missing private job transport.");
    if (!sent) parent.postMessage(value);
    else {
      // MessagePort delivery has no completion callback. Wait for the main process to
      // acknowledge a final result before exiting, rather than racing its transport.
      const id = randomUUID();
      const receive = ({ data }: { data: unknown }) => {
        if (
          data &&
          typeof data === "object" &&
          "type" in data &&
          data.type === "job-final-ack" &&
          "id" in data &&
          data.id === id
        ) {
          clearTimeout(deadline);
          parent.removeListener("message", receive);
          sent();
        }
      };
      const deadline = setTimeout(() => process.exit(1), 5000);
      parent.on("message", receive);
      try {
        parent.postMessage({ type: "job-final", id, value });
      } catch (error) {
        clearTimeout(deadline);
        parent.removeListener("message", receive);
        throw error;
      }
    }
  }
}
