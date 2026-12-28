import { mkdtemp, readdir, rm } from "node:fs/promises";
import { join } from "node:path";

export function createWorkingDirectory(
  data: string,
  purpose: "reading-work" | "media-work" | "recovery-stage",
) {
  return mkdtemp(join(data, `${purpose}-${process.pid}-`));
}

export async function removeInterruptedWorkingDirectories(data: string) {
  for (const entry of await readdir(data, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const owner = /^(?:reading-work|media-work|recovery-stage)-([1-9]\d{0,9})-[a-zA-Z0-9]{6}$/.exec(
      entry.name,
    );
    if (!owner) continue;
    try {
      process.kill(Number(owner[1]), 0);
      continue;
    } catch (error) {
      // A reused PID or an indeterminate check must leave the directory alone.
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") continue;
    }
    await rm(join(data, entry.name), { recursive: true, force: true }).catch(() =>
      console.warn(
        `Could not remove private working copies from an interrupted job: ${entry.name}`,
      ),
    );
  }
}
