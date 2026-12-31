import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const script = resolve("scripts/test.mjs");
const helpers = await import(pathToFileURL(script).href);

test("test selection includes every file by default and accepts only explicit known names", () => {
  const available = ["zeta.test.js", "alpha.test.js"];
  assert.deepEqual(helpers.selectTests(available, []), ["alpha.test.js", "zeta.test.js"]);
  assert.deepEqual(
    helpers.selectTests(available, ["alpha", "test/alpha.test.ts", "build\\test\\zeta.test.js"]),
    ["alpha.test.js", "zeta.test.js"],
  );
  assert.deepEqual(available, ["zeta.test.js", "alpha.test.js"]);
  for (const selector of ["typo", "../alpha", "/test/alpha.test.js", "*.test.js", "--test-only"])
    assert.throws(() => helpers.selectTests(available, [selector]));
  assert.throws(() => helpers.selectTests([], []), /No compiled tests/);
});

test("test concurrency follows available CPUs and rejects malformed overrides", () => {
  assert.equal(helpers.testConcurrency(undefined, 3), 3);
  assert.equal(helpers.testConcurrency("1", 3), 1);
  assert.equal(helpers.testConcurrency("4", 3), 4);
  for (const value of ["", "0", "-1", "1.5", "3x", "Infinity", "9007199254740992"])
    assert.throws(() => helpers.testConcurrency(value), /positive integer/);
});

test("focused runner excludes unselected failures while a default run propagates every failure", async () => {
  const root = await mkdtemp(join(tmpdir(), "tillpool-development-tests-"));
  try {
    await mkdir(join(root, "build/test"), { recursive: true });
    await writeFile(
      join(root, "build/test/alpha.test.js"),
      "require('node:fs').appendFileSync('marker', 'alpha\\n'); require('node:test')('synthetic passing test', () => {});",
    );
    await writeFile(
      join(root, "build/test/zeta.test.js"),
      "require('node:test')('synthetic failing test', () => { throw new Error('Synthetic failure'); });",
    );
    const run = (selectors: string[], override = "1") =>
      spawnSync(process.execPath, [script, ...selectors], {
        cwd: root,
        encoding: "utf8",
        env: { ...process.env, TILLPOOL_TEST_CONCURRENCY: override },
      });
    const focused = run(["test/alpha.test.ts"]);
    assert.equal(focused.status, 0, focused.stdout + focused.stderr);
    assert.match(focused.stdout, /Focused run: 1 test files/);
    assert.equal(await readFile(join(root, "marker"), "utf8"), "alpha\n");
    const full = run([]);
    assert.equal(full.status, 1);
    assert.match(full.stdout, /Full run: 2 test files/);
    assert.match(full.stdout, /Synthetic failure/);
    for (const result of [run(["typo"]), run(["alpha"], "bad")]) assert.equal(result.status, 1);
    assert.equal(await readFile(join(root, "marker"), "utf8"), "alpha\nalpha\n");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Secretary browser scenarios run once in order and reject unknown selections before launch", async () => {
  const root = await mkdtemp(join(tmpdir(), "tillpool-secretary-runner-"));
  try {
    const runner = "secretary-browser-checks.mjs";
    await writeFile(join(root, runner), await readFile(join("scripts", runner)));
    for (const name of ["queue", "tasks", "bad-case"])
      await writeFile(
        join(root, `secretary-${name}-browser-check.mjs`),
        `console.log("ran ${name}"); process.exitCode = ${name === "bad-case" ? 1 : 0};`,
      );
    const run = (...names: string[]) =>
      spawnSync(process.execPath, [runner, ...names], { cwd: root, encoding: "utf8" });
    const focused = run("tasks", "queue", "tasks");
    assert.equal(focused.status, 0, focused.stderr);
    assert.deepEqual(focused.stdout.match(/^ran .+$/gm), ["ran tasks", "ran queue"]);
    const unknown = run("queue", "missing");
    assert.equal(unknown.status, 1);
    assert.match(unknown.stderr, /Unknown.*missing/);
    assert.doesNotMatch(unknown.stdout, /ran /);
    const all = run();
    assert.equal(all.status, 1);
    assert.deepEqual(all.stdout.match(/^ran .+$/gm), ["ran bad-case", "ran queue", "ran tasks"]);
    assert.match(all.stderr, /Failed checks: secretary-bad-case/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Secretary evaluation builds synthetic prompts offline and bounds explicit case selection", () => {
  const plan = (...args: string[]) =>
    spawnSync(process.execPath, ["scripts/secretary-model-eval.mjs", ...args], {
      encoding: "utf8",
      env: { ...process.env, PATH: "" },
    });
  const all = plan();
  assert.equal(all.status, 0, all.stderr);
  const report = JSON.parse(all.stdout);
  assert.equal(report.mode, "dry-run");
  assert.equal(report.providerCalls, report.cases.length);
  assert(report.cases.includes("grouped-order-tax"));
  assert(report.cases.includes("missing-tax-profile"));
  assert(report.cases.every((id: string) => report.promptCharacters[id] > 0));
  const pair = plan(
    "--case",
    "missing-tax-profile",
    "--case",
    "refund-references",
    "--repeat",
    "2",
  );
  assert.equal(pair.status, 0, pair.stderr);
  const selected = JSON.parse(pair.stdout);
  assert.deepEqual(selected.cases, ["missing-tax-profile", "refund-references"]);
  assert.deepEqual(Object.keys(selected.promptCharacters), selected.cases);
  assert.equal(selected.providerCalls, 4);
  for (const args of [
    ["--case", ""],
    ["--case", "new-budget", "--case", "unknown"],
    ["--case", "new-budget", "--case", "new-budget"],
    ["--repeat", "4"],
  ])
    assert.equal(plan(...args).status, 1);
});
