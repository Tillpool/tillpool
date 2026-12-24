import { utilityProcess } from "electron";
import { join } from "node:path";

/** Database and parser work stay outside the application/renderer processes. */
export async function startDesktopBackend(root: string, directory: string, crashed: () => void) {
  const service = utilityProcess.fork(join(root, "build/src/desktop/service.js"), [], {
    stdio: "pipe",
    serviceName: "Tillpool local storage",
  });
  const jobs = new Map<string, { cancel(): void; done: Promise<void> }>();
  let stopping = false,
    exited = false,
    started = false;
  // Fatal utility errors are reported by the following exit path without source data in logs.
  service.on("error", () => {});
  service.stdout?.resume();
  service.stderr?.resume();
  const send = (value: unknown) => {
    if (exited) return;
    try {
      service.postMessage(value);
    } catch {
      /* Service exited before postMessage completed. */
    }
  };
  service.on("message", (message) => {
    if (message?.type === "job-start" && !stopping) {
      if (
        (message.kind !== "analysis" && message.kind !== "media") ||
        typeof message.id !== "string" ||
        !Array.isArray(message.args) ||
        !message.args.every((arg: unknown) => typeof arg === "string") ||
        jobs.has(message.id)
      )
        return;
      try {
        const child = utilityProcess.fork(
          join(root, "build/src/desktop/job.js"),
          [message.kind, ...message.args],
          {
            execArgv: ["--max-old-space-size=384"],
            stdio: "ignore",
            serviceName: `Tillpool ${message.kind}`,
          },
        );
        let cancelled = false;
        let deadline: ReturnType<typeof setTimeout> | undefined;
        let hardKill: ReturnType<typeof setTimeout> | undefined;
        let settleDone!: () => void;
        const done = new Promise<void>((resolve) => {
          settleDone = resolve;
          child.once("exit", () => {
            clearTimeout(deadline);
            clearTimeout(hardKill);
            resolve();
          });
        });
        jobs.set(message.id, {
          done,
          cancel() {
            if (cancelled) return;
            cancelled = true;
            // A video worker must kill/reap its ffmpeg child before it exits, on every OS.
            try {
              child.postMessage({ type: "cancel" });
            } catch {
              /* An exit notification may already be queued. */
            }
            deadline = setTimeout(() => {
              child.kill();
              hardKill = setTimeout(() => {
                if (child.pid) {
                  try {
                    process.kill(child.pid, "SIGKILL");
                  } catch {
                    /* Already exited. */
                  }
                }
                settleDone();
              }, 1500);
            }, 2000);
          },
        });
        child.on("error", () => {});
        child.on("message", (value) => {
          if (value?.type === "job-final" && typeof value.id === "string") {
            send({ type: "job-message", id: message.id, value: value.value });
            try {
              child.postMessage({ type: "job-final-ack", id: value.id });
            } catch {
              /* A cancelled worker may have exited while its final message was queued. */
            }
          } else send({ type: "job-message", id: message.id, value });
        });
        child.once("exit", (code) => {
          jobs.delete(message.id);
          send({ type: "job-exit", id: message.id, code });
        });
      } catch {
        send({ type: "job-exit", id: message.id, code: 1 });
      }
    } else if (message?.type === "job-kill") jobs.get(message.id)?.cancel();
  });
  service.once("exit", () => {
    exited = true;
    for (const job of jobs.values()) job.cancel();
    if (started && !stopping) crashed();
  });
  const ready = await new Promise<{ origin: string; token: string }>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timeout);
      service.removeListener("exit", exit);
      service.removeListener("message", onStartupMessage);
    };
    const timeout = setTimeout(() => {
      cleanup();
      stopping = true;
      service.kill();
      reject(new Error("Local storage did not start within 30 seconds."));
    }, 30000);
    const exit = () => {
      cleanup();
      reject(new Error("Local storage stopped during startup."));
    };
    const onStartupMessage = (message: { type?: string; port?: unknown; token?: unknown }) => {
      if (
        message?.type === "ready" &&
        typeof message.port === "number" &&
        Number.isInteger(message.port) &&
        message.port > 0 &&
        message.port <= 65535 &&
        typeof message.token === "string" &&
        /^[a-f0-9]{64}$/.test(message.token)
      ) {
        cleanup();
        resolve({ origin: `http://127.0.0.1:${message.port}`, token: message.token });
      } else if (message?.type === "startup-error") {
        stopping = true;
        service.kill();
        exit();
      }
    };
    service.once("exit", exit);
    service.on("message", onStartupMessage);
    send({ type: "start", directory, webRoot: join(root, "dist/desktop") });
  });
  started = true;
  let closing: Promise<void> | undefined;
  return {
    ...ready,
    stop: () =>
      (closing ??= (async () => {
        stopping = true;
        if (!exited)
          await new Promise<void>((resolve) => {
            let hardStop: ReturnType<typeof setTimeout> | undefined;
            const timeout = setTimeout(() => {
              service.kill();
              for (const job of jobs.values()) job.cancel();
              hardStop = setTimeout(() => {
                if (service.pid) {
                  try {
                    process.kill(service.pid, "SIGKILL");
                  } catch {
                    /* Already exited. */
                  }
                }
                resolve();
              }, 1500);
            }, 6000);
            service.once("exit", () => {
              clearTimeout(timeout);
              clearTimeout(hardStop);
              resolve();
            });
            send({ type: "stop" });
          });
        const pending = [...jobs.values()];
        for (const job of pending) job.cancel();
        await Promise.all(pending.map((job) => job.done));
      })()),
  };
}
