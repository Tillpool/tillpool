import { EventEmitter } from "node:events";
import { randomBytes } from "node:crypto";
import { startService } from "../server/runtime.js";
import { MemorySessions } from "../server/sessions.js";
import { setJobLauncher, type JobKind, type JobProcess } from "../server/job-process.js";

const parent = process.parentPort;
if (!parent) throw new Error("Desktop service requires its private parent transport.");
const jobs = new Map<string, RemoteJob>();
class RemoteJob extends EventEmitter implements JobProcess {
  exitCode: number | null = null;
  constructor(readonly id: string) {
    super();
  }
  kill() {
    parent!.postMessage({ type: "job-kill", id: this.id });
    return true;
  }
}
setJobLauncher((kind: JobKind, args: string[]) => {
  const job = new RemoteJob(crypto.randomUUID());
  jobs.set(job.id, job);
  parent.postMessage({ type: "job-start", id: job.id, kind, args });
  return job;
});
let runtime: Awaited<ReturnType<typeof startService>> | undefined;
let starting = false;
parent.on("message", ({ data }) => {
  if (data?.type === "start" && !starting) {
    starting = true;
    void (async () => {
      const token = randomBytes(32).toString("hex"),
        sessions = new MemorySessions();
      sessions.set(token, Number.MAX_SAFE_INTEGER);
      runtime = await startService({
        data: data.directory,
        webRoot: data.webRoot,
        accessKey: randomBytes(32).toString("base64url"),
        sessions,
        cookieName: "tillpool_desktop",
        portableDocumentNames: true,
      });
      parent.postMessage({ type: "ready", port: runtime.port, token });
    })().catch(() => {
      parent.postMessage({ type: "startup-error" });
      process.exitCode = 1;
    });
  } else if (data?.type === "stop") {
    void Promise.resolve(runtime?.close()).finally(() => {
      for (const job of jobs.values()) job.kill();
      parent.postMessage({ type: "stopped" });
      process.exit(0);
    });
  } else if (data?.type === "job-message") jobs.get(data.id)?.emit("message", data.value);
  else if (data?.type === "job-exit") {
    const job = jobs.get(data.id);
    if (job) {
      job.exitCode = data.code;
      job.emit("close", data.code);
      jobs.delete(data.id);
    }
  }
});
