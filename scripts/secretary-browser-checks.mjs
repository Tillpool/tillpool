import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

const checks = readdirSync(import.meta.dirname)
  .filter((name) => /^secretary-.+-browser-check\.mjs$/.test(name))
  .sort();
if (!checks.length) throw new Error("No Secretary browser checks found");

const failures = [];
for (const name of checks) {
  console.log(`\nRunning ${name}`);
  const result = spawnSync(process.execPath, [join(import.meta.dirname, name)], {
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.signal) throw new Error(`${name} stopped by ${result.signal}`);
  if (result.status !== 0) failures.push(name);
}
if (failures.length) {
  console.error("Failed checks:", failures.join(", "));
  process.exitCode = 1;
} else {
  console.log(`All ${checks.length} Secretary browser checks passed.`);
}
