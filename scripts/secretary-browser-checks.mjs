import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

const scenarios = new Map();
for (const file of readdirSync(import.meta.dirname).sort()) {
  const match = /^secretary-(.+)-browser-check\.mjs$/.exec(file);
  if (match) scenarios.set(match[1], file);
}
if (!scenarios.size) throw new Error("No Secretary browser checks found");

// Validate the entire selection before launching any browsers.
const requested = [...new Set(process.argv.slice(2))];
const unknown = requested.filter((name) => !scenarios.has(name));
if (unknown.length) {
  console.error(
    `Unknown Secretary browser scenarios: ${unknown.join(", ")}. Available: ${[...scenarios.keys()].join(", ")}.`,
  );
  process.exit(1);
}
const checks = requested.length
  ? requested.map((name) => scenarios.get(name))
  : [...scenarios.values()];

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
  console.log(`Secretary browser checks passed: ${checks.length}.`);
}
