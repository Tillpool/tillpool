// Print exact executable profiles; never changes the host or disables Chromium's sandbox.
import { createHash } from "node:crypto";
import { isAbsolute } from "node:path";
const paths = process.argv.slice(2);
if (
  !paths.length ||
  paths.some(
    (path) =>
      !isAbsolute(path) ||
      // oxlint-disable-next-line eslint/no-control-regex
      /[\x00-\x1f\x7f"\\*?{}[\]]/.test(path),
  )
)
  throw new Error("Supply absolute executable paths without AppArmor pattern characters.");
console.log("abi <abi/4.0>,\ninclude <tunables/global>");
for (const path of paths) {
  const id = createHash("sha256").update(path).digest("hex").slice(0, 12);
  console.log(`profile tillpool-electron-${id} "${path}" flags=(unconfined) {\n  userns,\n}`);
}
