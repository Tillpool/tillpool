import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { copyFile, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

let launcher: Promise<string> | undefined;
export async function windowsRunner(script: string) {
  launcher ??= (async () => {
    const directory = await mkdtemp(join(tmpdir(), "tillpool-synthetic-launcher-"));
    process.once("exit", () => rmSync(directory, { recursive: true, force: true }));
    const source = join(directory, "launcher.cs"),
      executable = join(directory, "launcher.exe");
    const template = await readFile(resolve("test/support/windows-runner.cs"), "utf8");
    await writeFile(
      source,
      template.replace("__NODE_EXECUTABLE__", `@"${process.execPath.replaceAll('"', '""')}"`),
    );
    const compiler = join(
      process.env.SystemRoot ?? "C:\\Windows",
      "Microsoft.NET/Framework64/v4.0.30319/csc.exe",
    );
    execFileSync(compiler, ["/nologo", "/target:exe", `/out:${executable}`, source], {
      stdio: "pipe",
      windowsHide: true,
    });
    return executable;
  })();
  const executable = script.replace(/\.mjs$/, ".exe");
  await copyFile(await launcher, executable);
  return executable;
}
