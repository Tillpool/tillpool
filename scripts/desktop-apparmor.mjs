// Print exact executable profiles; never changes the host or disables Chromium's sandbox.
import { isAbsolute } from "node:path";
const paths = process.argv.slice(2);
if (!paths.length || paths.some((path) => !isAbsolute(path) || /["\\\n*?{}[\]]/.test(path)))
  throw new Error("Supply absolute executable paths without AppArmor pattern characters.");
console.log("abi <abi/4.0>,\ninclude <tunables/global>");
for (const [index, path] of paths.entries())
  console.log(`profile tillpool-electron-${index} "${path}" flags=(unconfined) {\n  userns,\n}`);
