import { chmod, lstat, readdir } from "node:fs/promises";
import { join } from "node:path";

/** Electron's downloaded Linux files can be 0666/0777. Ship owner-writable files only. */
export async function restrictLinuxPackagePermissions(directory) {
  async function visit(path) {
    const info = await lstat(path);
    // Never chmod a symlink's target, which may be outside this owned package.
    if (info.isSymbolicLink()) return;
    if (!info.isFile() && !info.isDirectory())
      throw new Error(`Unsupported packaged file: ${path}`);
    await chmod(path, info.mode & 0o755);
    if (info.isDirectory()) for (const name of await readdir(path)) await visit(join(path, name));
  }
  await visit(directory);
}
