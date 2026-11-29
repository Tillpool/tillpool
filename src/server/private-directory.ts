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
