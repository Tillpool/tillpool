import { lstatSync } from "node:fs";
import { lstat, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { check } from "../shared/validation.js";

// Resolve existing ancestors too, so a first-run directory is checked before any private write.
async function canonicalDirectory(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    const parent = dirname(path);
    if ((error as NodeJS.ErrnoException).code !== "ENOENT" || path === parent) throw error;
    try {
      const entry = await lstat(path);
      check(
        !entry.isSymbolicLink(),
        "Repair the dangling directory link before starting private storage.",
      );
    } catch (statError) {
      if ((statError as NodeJS.ErrnoException).code !== "ENOENT") throw statError;
    }
    return join(await canonicalDirectory(parent), basename(path));
  }
}
function contains(root: string, directory: string) {
  const subpath = relative(root, directory);
  return subpath !== ".." && !subpath.startsWith(`..${sep}`) && !isAbsolute(subpath);
}
export async function checkPrivateDirectory(directory: string, webRoot: string) {
  const [storage, web] = await Promise.all([
    canonicalDirectory(resolve(directory)),
    canonicalDirectory(resolve(webRoot)),
  ]);
  check(
    !contains(web, storage) && !contains(storage, web),
    "Choose separate directories for private storage and the public web root.",
  );
}

/** Check service-owned files before SQLite or configuration writers can follow an alias. */
export async function checkPrivateServiceData(directory: string, webRoot: string) {
  await checkPrivateDirectory(directory, webRoot);
  const files = ["service-key.txt", "recovery-config.json"];
  for (const name of [
    "analysis-settings.json",
    "document-storage.json",
    "media-jobs.json",
    "media-policy-activation.json",
  ])
    files.push(name, `${name}.tmp`);
  for (const name of ["ledger.sqlite", "analysis.sqlite", "secretary.sqlite"])
    files.push(name, `${name}-journal`, `${name}-shm`, `${name}-wal`);
  for (const name of files) {
    const entry = lstatSync(join(directory, name), { throwIfNoEntry: false });
    check(
      !entry || (entry.isFile() && entry.nlink === 1),
      `Private service file ${name} must be a regular file without symbolic or hard links.`,
    );
  }
}
