import { availableParallelism } from "node:os";
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

export function selectTests(available, selectors) {
  if (!available.length)
    throw new Error("No compiled tests found. Run npm run build:server first.");
  if (!selectors.length) return [...available].sort();
  return [
    ...new Set(
      selectors.map((selector) => {
        const match = /^(?:(?:build\/)?test\/)?([\w-]+)(?:\.test\.(?:ts|js))?$/.exec(
          selector.replaceAll("\\", "/"),
        );
        if (!match) throw new Error(`Use an exact test name or test path: ${selector}`);
        const file = `${match[1]}.test.js`;
        if (!available.includes(file)) throw new Error(`Unknown compiled test: ${selector}`);
        return file;
      }),
    ),
  ];
}

export function testConcurrency(value, parallelism = availableParallelism()) {
  if (value === undefined) return parallelism;
  const count = Number(value);
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(count))
    throw new Error("TILLPOOL_TEST_CONCURRENCY must be a positive integer.");
  return count;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const directory = resolve("build/test"),
      available = readdirSync(directory).filter((name) => name.endsWith(".test.js")),
      selectors = process.argv.slice(2),
      files = selectTests(available, selectors),
      concurrency = testConcurrency(process.env.TILLPOOL_TEST_CONCURRENCY);
    console.log(
      `${selectors.length ? "Focused" : "Full"} run: ${files.length} test files; ${concurrency} isolated workers.`,
    );
    // A parent node:test process sets this internal marker. Forwarding it can make
    // a nested CLI silently skip every file instead of starting an isolated run.
    const environment = { ...process.env };
    delete environment.NODE_TEST_CONTEXT;
    const result = spawnSync(
      process.execPath,
      [
        "--test",
        `--test-concurrency=${concurrency}`,
        ...files.map((file) => resolve(directory, file)),
      ],
      { stdio: "inherit", env: environment },
    );
    if (result.error) throw result.error;
    if (result.signal) process.kill(process.pid, result.signal);
    else process.exitCode = result.status ?? 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
