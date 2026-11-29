import { isAbsolute } from "node:path";
import { spawn } from "node:child_process";
/** No shell; bounded I/O, deadline, and process-group cancellation on supported POSIX hosts. */
export function runProcess(
  executable: string,
  args: string[],
  options: {
    cwd: string;
    input?: string;
    env?: NodeJS.ProcessEnv;
    signal?: AbortSignal;
    timeoutMs?: number;
    maxBytes?: number;
    // Interactive, line-based protocols keep stdin open until their final response.
    // Returning true terminates this private process group after a successful exchange.
    onStdout?: (chunk: string, send: (input: string) => void) => boolean;
  },
): Promise<string> {
  return new Promise((resolve, reject) => {
    options.signal?.throwIfAborted();
    if (!isAbsolute(executable))
      throw new Error("Runner executable was not found in an absolute host path.");
    const child = spawn(executable, args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      stdio: ["pipe", "pipe", "pipe"],
      shell: false,
      windowsHide: true,
      detached: process.platform !== "win32",
    });
    let output = "",
      count = 0,
      completed = false,
      failure: Error | undefined;
    const kill = (error?: Error) => {
      failure ??= error;
      try {
        if (process.platform !== "win32" && child.pid) process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        /* Already exited. */
      }
    };
    const abort = () => kill(new Error("Analysis cancelled."));
    const timer = setTimeout(
      () => kill(new Error("The runner exceeded its time limit. Check the host runner and retry.")),
      options.timeoutMs ?? 180000,
    );
    options.signal?.addEventListener("abort", abort, { once: true });
    if (options.signal?.aborted) abort();
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      count += Buffer.byteLength(chunk);
      if (count > (options.maxBytes ?? 512000))
        kill(new Error("Runner output exceeded its limit."));
      else {
        output += chunk;
        if (!failure && !completed && options.onStdout) {
          try {
            if (options.onStdout(chunk, (input) => child.stdin.write(input))) {
              completed = true;
              kill();
            }
          } catch (error) {
            kill(error instanceof Error ? error : new Error("Runner protocol failed."));
          }
        }
      }
    });
    child.stderr.on("data", (chunk: Buffer) => {
      count += chunk.length;
      if (count > (options.maxBytes ?? 512000))
        kill(new Error("Runner output exceeded its limit."));
    });
    child.stdin.on("error", () => {});
    if (options.onStdout) child.stdin.write(options.input ?? "");
    else child.stdin.end(options.input ?? "");
    child.on("error", () => {
      failure ??= new Error(
        "Runner could not start. Check the executable path and service account permissions.",
      );
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", abort);
      if (failure) reject(failure);
      else if (code !== 0 && !completed)
        reject(
          new Error(
            "Runner failed. Check its authentication, provider/model availability and compatible CLI version on the host, then retry.",
          ),
        );
      else resolve(output);
    });
  });
}
