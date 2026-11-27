import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const script = resolve("scripts/dependencies.mjs");

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "tillpool-dependencies-"));
  const installed = {
    name: "runtime",
    version: "1.0.0",
    license: "MIT",
    repository: "https://example.test/runtime",
    scripts: { prepare: "build", prepublish: "publish-check", test: "test" },
  };
  const lock = {
    packages: {
      "": { name: "example" },
      "node_modules/runtime": { version: "1.0.0", integrity: "runtime-integrity" },
      "node_modules/native-other": {
        version: "1.0.0",
        integrity: "native-integrity",
        optional: true,
        os: ["darwin"],
        cpu: ["arm64"],
      },
      "node_modules/dev-other": {
        version: "1.0.0",
        integrity: "dev-integrity",
        optional: true,
        dev: true,
      },
    } as Record<string, Record<string, unknown>>,
  };
  const review = {
    reviewed: "2026-10-22",
    node: "v24.22.1",
    installScriptsExecuted: false,
    admission: "Manually reviewed runtime and native support.",
    registryVerification: { command: "npm audit signatures", verifiedSignatures: 1 },
    versionPolicy: "Use stable versions matching Node 24.",
    packages: [
      {
        name: installed.name,
        version: installed.version,
        license: installed.license,
        source: installed.repository,
        integrity: "runtime-integrity",
        scope: "runtime",
        maintenance: "Reviewed upstream maintenance.",
        lifecycleScripts: {},
      },
      {
        name: "native-other",
        version: "1.0.0",
        integrity: "native-integrity",
        scope: "runtime native artifact",
        license: "MIT",
        source: "https://example.test/native",
        lifecycleScripts: {},
      },
      {
        name: "dev-other",
        version: "1.0.0",
        integrity: "dev-integrity",
        scope: "development native artifact",
        license: "MIT",
        source: "https://example.test/dev",
        lifecycleScripts: {},
      },
    ],
    productionTree: [
      {
        name: "runtime",
        version: "1.0.0",
        dependencies: {},
        optionalDependencies: {},
        optional: false,
        platform: {},
      },
      {
        name: "native-other",
        version: "1.0.0",
        dependencies: {},
        optionalDependencies: {},
        optional: true,
        platform: { os: ["darwin"], cpu: ["arm64"] },
      },
    ],
  };
  const report = join(root, "docs/reference/dependencies.json");
  const manifest = join(root, "node_modules/runtime/package.json");
  await mkdir(join(root, "docs/reference"), { recursive: true });
  await mkdir(join(root, "node_modules/runtime"), { recursive: true });
  await writeFile(manifest, JSON.stringify(installed));
  await writeFile(join(root, "package-lock.json"), JSON.stringify(lock));
  await writeFile(report, JSON.stringify(review));
  return {
    root,
    report,
    manifest,
    installed,
    lock,
    review,
    run: () => spawnSync(process.execPath, [script], { cwd: root, encoding: "utf8" }),
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}

test("dependency metadata refresh preserves review evidence and optional platform artifacts", async () => {
  const f = await fixture();
  try {
    const result = f.run();
    assert.equal(result.status, 0, result.stderr);
    const updated = JSON.parse(await readFile(f.report, "utf8"));
    const { packages: _beforePackages, ...before } = JSON.parse(JSON.stringify(f.review));
    const { packages, ...after } = updated;
    assert.deepEqual(after, before);
    assert.equal(packages.length, 3);
    assert.equal(packages[0].maintenance, "Reviewed upstream maintenance.");
    assert.deepEqual(packages[0].lifecycleScripts, {
      prepare: "build",
      prepublish: "publish-check",
    });
    assert.deepEqual(packages[1], f.review.packages[1]);
    const first = await readFile(f.report, "utf8");
    assert.equal(f.run().status, 0);
    assert.equal(await readFile(f.report, "utf8"), first);
  } finally {
    await f.cleanup();
  }
});

test("dependency metadata refresh rejects missing, corrupt, or mismatched installed manifests without overwriting evidence", async () => {
  const f = await fixture();
  try {
    const before = await readFile(f.report, "utf8");
    await rm(f.manifest);
    assert.match(f.run().stderr, /Cannot read dependency metadata/);
    assert.equal(await readFile(f.report, "utf8"), before);
    await writeFile(f.manifest, "{invalid");
    assert.match(f.run().stderr, /Cannot read dependency metadata/);
    assert.equal(await readFile(f.report, "utf8"), before);
    await writeFile(f.manifest, "null");
    assert.match(f.run().stderr, /does not match package-lock.json/);
    assert.equal(await readFile(f.report, "utf8"), before);
    await writeFile(f.manifest, JSON.stringify({ ...f.installed, version: "2.0.0" }));
    assert.match(f.run().stderr, /does not match package-lock.json/);
    assert.equal(await readFile(f.report, "utf8"), before);
  } finally {
    await f.cleanup();
  }
});

test("dependency metadata refresh rejects unreviewed optional runtime artifacts", async () => {
  const f = await fixture();
  try {
    f.review.packages.splice(1, 1);
    await writeFile(f.report, JSON.stringify(f.review));
    const before = await readFile(f.report, "utf8");
    const result = f.run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Missing review for native-other@1.0.0/);
    assert.equal(await readFile(f.report, "utf8"), before);
  } finally {
    await f.cleanup();
  }
});

test("dependency metadata refresh rejects changed artifact integrity and production dependency relationships", async () => {
  const f = await fixture();
  try {
    const before = await readFile(f.report, "utf8");
    f.lock.packages["node_modules/runtime"]!.integrity = "changed-integrity";
    await writeFile(join(f.root, "package-lock.json"), JSON.stringify(f.lock));
    assert.match(f.run().stderr, /Missing review for runtime@1.0.0/);
    assert.equal(await readFile(f.report, "utf8"), before);
    f.lock.packages["node_modules/runtime"]!.integrity = "runtime-integrity";
    f.lock.packages["node_modules/runtime"]!.dependencies = { "native-other": "1.0.0" };
    await writeFile(join(f.root, "package-lock.json"), JSON.stringify(f.lock));
    assert.match(f.run().stderr, /reviewed production dependency tree does not match/);
    assert.equal(await readFile(f.report, "utf8"), before);
  } finally {
    await f.cleanup();
  }
});

test("dependency metadata refresh rejects stale reviewed artifacts removed from the lockfile", async () => {
  const f = await fixture();
  try {
    const before = await readFile(f.report, "utf8");
    delete f.lock.packages["node_modules/native-other"];
    await writeFile(join(f.root, "package-lock.json"), JSON.stringify(f.lock));
    assert.match(f.run().stderr, /review contains artifacts absent from package-lock.json/);
    assert.equal(await readFile(f.report, "utf8"), before);
  } finally {
    await f.cleanup();
  }
});

test("dependency metadata refresh rejects unreviewed development artifacts absent on this platform", async () => {
  const f = await fixture();
  try {
    f.review.packages.pop();
    await writeFile(f.report, JSON.stringify(f.review));
    const before = await readFile(f.report, "utf8");
    const result = f.run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Missing review for dev-other@1.0.0/);
    assert.equal(await readFile(f.report, "utf8"), before);
  } finally {
    await f.cleanup();
  }
});
