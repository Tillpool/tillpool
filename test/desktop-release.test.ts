import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmod,
  lstat,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const version = "1.2.3",
  electron = "99.1.0",
  commit = "a".repeat(40),
  run = "12345";
const targets = [
  { platform: "linux", arch: "x64" },
  { platform: "win32", arch: "x64" },
  { platform: "darwin", arch: "x64" },
  { platform: "darwin", arch: "arm64" },
];
const prefix = (platform: string, arch: string) => `tillpool-${version}-${platform}-${arch}`;
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

test(
  "Linux package permissions remove shared writes and special bits without changing bytes or symlink targets",
  { skip: process.platform !== "linux" },
  async () => {
    const { restrictLinuxPackagePermissions } = await import(
      pathToFileURL(resolve("scripts/desktop-permissions.mjs")).href
    );
    const root = await mkdtemp(join(tmpdir(), "tillpool-linux-permissions-"));
    try {
      const app = join(root, "app"),
        executable = join(app, "Tillpool"),
        resource = join(app, "resource.pak"),
        outside = join(root, "outside");
      await mkdir(app);
      await writeFile(executable, "synthetic executable");
      await writeFile(resource, "synthetic resource");
      await writeFile(outside, "untouched outside file");
      await chmod(app, 0o777);
      await chmod(executable, 0o6777);
      await chmod(resource, 0o666);
      await chmod(outside, 0o666);
      await symlink(outside, join(app, "linked-resource"));
      await restrictLinuxPackagePermissions(app);
      assert.equal((await lstat(app)).mode & 0o7777, 0o755);
      assert.equal((await lstat(executable)).mode & 0o7777, 0o755);
      assert.equal((await lstat(resource)).mode & 0o7777, 0o644);
      assert.equal((await lstat(outside)).mode & 0o7777, 0o666);
      assert.equal(await readFile(executable, "utf8"), "synthetic executable");
      assert.equal(await readFile(resource, "utf8"), "synthetic resource");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

test("release tags resolve lightweight and annotated tag refs without accepting a same-named branch", async () => {
  const { resolveReleaseTag } = await import(
    pathToFileURL(resolve("scripts/desktop-release-files.mjs")).href
  );
  const ref = "repos/example/project/git/ref/tags/v1.2.3",
    annotated = `repos/example/project/git/tags/${"b".repeat(40)}`;
  const calls: string[] = [];
  assert.equal(
    resolveReleaseTag("example/project", "v1.2.3", (path: string) => {
      calls.push(path);
      return { type: "commit", sha: commit };
    }),
    commit,
  );
  assert.deepEqual(calls, [ref]);
  calls.length = 0;
  assert.equal(
    resolveReleaseTag("example/project", "v1.2.3", (path: string) => {
      calls.push(path);
      return path === ref ? { type: "tag", sha: "b".repeat(40) } : { type: "commit", sha: commit };
    }),
    commit,
  );
  assert.deepEqual(calls, [ref, annotated]);
  assert.throws(
    () =>
      resolveReleaseTag("example/project", "v1.2.3", (path: string) => {
        if (path.includes("/git/ref/tags/")) throw new Error("Tag ref does not exist");
        return { type: "commit", sha: commit };
      }),
    /Tag ref does not exist/,
  );
  assert.throws(
    () => resolveReleaseTag("example/project", "v1.2.3", () => ({ type: "tree", sha: commit })),
    /resolve to a commit/,
  );
  assert.throws(
    () => resolveReleaseTag("example/project", "v1.2.3", () => ({ type: "tag", sha: commit })),
    /nesting is too deep/,
  );
});

async function fixture(signed = false, provenance = false, macos = false, target = "all") {
  const root = await mkdtemp(join(tmpdir(), "tillpool-desktop-release-"));
  const dependencies = JSON.stringify({ synthetic: "review evidence" });
  await mkdir(join(root, "docs/reference"), { recursive: true });
  await mkdir(join(root, "node_modules/electron"), { recursive: true });
  await writeFile(join(root, "docs/reference/dependencies.json"), dependencies);
  await writeFile(
    join(root, "node_modules/electron/package.json"),
    JSON.stringify({ version: electron }),
  );
  await writeFile(
    join(root, "package.json"),
    JSON.stringify({ version, productName: "Tillpool", devDependencies: { electron } }),
  );
  const release = join(root, "release");
  const metadata = (platform: string, arch: string) => ({
    version,
    platform,
    arch,
    electron,
    commit,
    run,
    signed: signed && platform !== "linux",
    format: "portable ZIP",
    automaticUpdates: false,
    provenanceRequested: provenance,
  });
  return {
    root,
    release,
    metadata,
    async artifacts() {
      await mkdir(release);
      for (const { platform, arch } of targets.filter(
        ({ platform, arch }) =>
          (macos || platform !== "darwin") &&
          (target === "all" || target === `${platform}-${arch}`),
      )) {
        const name = prefix(platform, arch),
          zip = `${name}.zip`,
          bytes = Buffer.from(`PK synthetic artifact for ${platform}/${arch}`);
        await writeFile(join(release, zip), bytes);
        await writeFile(join(release, `${name}.sha256`), `${hash(bytes)}  ${zip}\n`);
        await writeFile(
          join(release, `${name}-build.json`),
          JSON.stringify(metadata(platform, arch)),
        );
        await writeFile(join(release, `${name}-dependencies.json`), dependencies);
      }
    },
    async source(
      name = `Tillpool-${process.platform}-${process.arch}-${version}.zip`,
      directory?: string,
    ) {
      const path = join(root, directory ?? `out/make/zip/${process.platform}/${process.arch}`);
      await mkdir(path, { recursive: true });
      await writeFile(join(path, name), "PK synthetic native build");
    },
    run(script = "desktop-release", args = ["verify-files"], overrides = {}) {
      return spawnSync(process.execPath, [resolve(`scripts/${script}.mjs`), ...args], {
        cwd: root,
        encoding: "utf8",
        env: {
          ...process.env,
          GITHUB_SHA: commit,
          GITHUB_RUN_ID: run,
          TILLPOOL_SIGN: String(signed),
          TILLPOOL_ATTEST: String(provenance),
          TILLPOOL_MACOS_BUILDS: String(macos),
          TARGET: target,
          GITHUB_OUTPUT: "",
          ...overrides,
        },
      });
    },
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}

test("release verification accepts default and macOS opt-in sets with exact source, run and build settings", async () => {
  for (const macos of [false, true]) {
    for (const signed of [false, true]) {
      const f = await fixture(signed, signed, macos);
      try {
        await f.artifacts();
        const result = f.run();
        assert.equal(result.status, 0, result.stderr);
        assert.equal((await readdir(f.release)).length, macos ? 16 : 8);
      } finally {
        await f.cleanup();
      }
    }
  }
});

test(
  "desktop drafts verify every requested ZIP attestation before creating a release",
  { skip: process.platform === "win32" },
  async () => {
    const f = await fixture(false, true);
    try {
      await f.artifacts();
      const gh = join(f.root, "gh");
      await writeFile(
        gh,
        `#!${process.execPath}
const { appendFileSync } = require("node:fs");
const args = process.argv.slice(2);
appendFileSync("gh-calls.jsonl", JSON.stringify(args) + "\\n");
if (args[0] === "api") console.log(JSON.stringify({ type: "commit", sha: process.env.GITHUB_SHA }));
if (args[0] === "attestation" && args[2].endsWith("win32-x64.zip") && process.env.REJECT_ATTESTATION === "1") process.exit(1);
`,
        { mode: 0o700 },
      );
      const env = {
        PATH: `${f.root}:${process.env.PATH}`,
        GITHUB_REPOSITORY: "example/tillpool",
        RELEASE_TAG: `v${version}`,
      };
      const calls = join(f.root, "gh-calls.jsonl");
      const readCalls = async () =>
        (await readFile(calls, "utf8"))
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line));
      const failed = f.run("desktop-release", ["publish"], { ...env, REJECT_ATTESTATION: "1" });
      assert.notEqual(failed.status, 0);
      assert.deepEqual(
        (await readCalls()).map(([command]) => command),
        ["api", "attestation", "attestation"],
      );
      await assert.rejects(readFile(join(f.root, "release-notes.txt")), { code: "ENOENT" });

      await writeFile(calls, "");
      const passed = f.run("desktop-release", ["publish"], env);
      assert.equal(passed.status, 0, passed.stderr);
      const invoked = await readCalls();
      assert.deepEqual(
        invoked.slice(1, 3),
        ["linux", "win32"].map((platform) => [
          "attestation",
          "verify",
          join("release", `${prefix(platform, "x64")}.zip`),
          "--repo",
          "example/tillpool",
          "--signer-workflow",
          "example/tillpool/.github/workflows/desktop-release.yml",
          "--source-digest",
          commit,
          "--deny-self-hosted-runners",
        ]),
      );
      assert.deepEqual(invoked[3]?.slice(0, 3), ["release", "create", `v${version}`]);
    } finally {
      await f.cleanup();
    }
  },
);

test("release verification refuses macOS artifacts unless enabled and requires them when enabled", async () => {
  for (const macos of [false, true]) {
    const f = await fixture(false, false, macos);
    try {
      await f.artifacts();
      const result = f.run("desktop-release", ["verify-files"], {
        TILLPOOL_MACOS_BUILDS: String(!macos),
      });
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /exactly the selected native ZIPs/);
    } finally {
      await f.cleanup();
    }
  }
});

test("focused release verification requires exactly the chosen target and rejects mixed artifacts", async () => {
  for (const { platform, arch } of targets) {
    const target = `${platform}-${arch}`;
    const f = await fixture(false, false, platform === "darwin", target);
    try {
      await f.artifacts();
      const result = f.run();
      assert.equal(result.status, 0, result.stderr);
      assert.equal((await readdir(f.release)).length, 4);
      assert.match(
        f.run("desktop-release", ["verify-files"], { TARGET: "all" }).stderr,
        /exactly the selected native ZIPs/,
      );
      await writeFile(join(f.release, "unexpected-other-target.zip"), "synthetic extra artifact");
      assert.match(f.run().stderr, /exactly the selected native ZIPs/);
    } finally {
      await f.cleanup();
    }
  }
});

test("only prerelease versions can publish a focused draft; stable releases retain all-target coverage", async () => {
  const { releaseKind } = await import(
    pathToFileURL(resolve("scripts/desktop-release-files.mjs")).href
  );
  for (const version of ["1.2.3", "1.2.3+build-test"]) {
    assert.equal(releaseKind(version, "all"), false);
    assert.throws(() => releaseKind(version, "linux-x64"), /stable draft requires all/);
  }
  for (const version of ["1.2.3-test.1", "1.2.3-rc.1+build"]) {
    assert.equal(releaseKind(version, "all"), true);
    assert.equal(releaseKind(version, "linux-x64"), true);
  }
  const f = await fixture();
  try {
    const result = f.run("desktop-release", ["validate"], { TARGET: "linux-x64" });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /stable draft requires all/);
  } finally {
    await f.cleanup();
  }
});

test("release verification rejects missing targets and unexpected attachments", async () => {
  const f = await fixture();
  try {
    await f.artifacts();
    const file = join(f.release, `${prefix("win32", "x64")}.zip`),
      original = await readFile(file);
    await rm(file);
    assert.match(f.run().stderr, /exactly the selected native ZIPs/);
    await writeFile(file, original);
    await writeFile(join(f.release, "unrelated-private-file.txt"), "synthetic extra file");
    assert.match(f.run().stderr, /exactly the selected native ZIPs/);
    await rm(join(f.release, "unrelated-private-file.txt"));
    await rm(file);
    await mkdir(file);
    assert.match(f.run().stderr, /exactly the selected native ZIPs/);
  } finally {
    await f.cleanup();
  }
});

test("release verification rejects stale or mixed platform metadata and missing CI context", async () => {
  const f = await fixture();
  try {
    await f.artifacts();
    const file = join(f.release, `${prefix("win32", "x64")}-build.json`);
    for (const change of [
      { version: "1.2.2" },
      { platform: "linux" },
      { arch: "arm64" },
      { electron: "99.0.0" },
      { commit: "b".repeat(40) },
      { run: "12344" },
      { signed: true },
      { provenanceRequested: true },
      { automaticUpdates: true },
    ]) {
      await writeFile(file, JSON.stringify({ ...f.metadata("win32", "x64"), ...change }));
      const result = f.run();
      assert.notEqual(result.status, 0, JSON.stringify(change));
      assert.match(result.stderr, /metadata does not match this workflow/);
    }
    await writeFile(file, JSON.stringify(f.metadata("win32", "x64")));
    assert.match(
      f.run("desktop-release", ["verify-files"], { GITHUB_SHA: "" }).stderr,
      /exact workflow commit/,
    );
    assert.match(
      f.run("desktop-release", ["verify-files"], { GITHUB_RUN_ID: "" }).stderr,
      /exact workflow commit/,
    );
    assert.match(
      f.run("desktop-release", ["verify-files"], { TILLPOOL_SIGN: "" }).stderr,
      /explicit signing/,
    );
    assert.match(
      f.run("desktop-release", ["verify-files"], { TILLPOOL_ATTEST: "" }).stderr,
      /explicit signing/,
    );
  } finally {
    await f.cleanup();
  }
});

test("release verification detects changed ZIP bytes, checksum names and dependency reviews", async () => {
  const f = await fixture();
  try {
    await f.artifacts();
    const name = prefix("linux", "x64"),
      zip = join(f.release, `${name}.zip`),
      bytes = await readFile(zip),
      checksum = join(f.release, `${name}.sha256`),
      originalChecksum = await readFile(checksum);
    await writeFile(zip, "changed synthetic ZIP bytes");
    assert.match(f.run().stderr, /checksum does not match/);
    await writeFile(zip, bytes);
    await writeFile(checksum, `${hash(bytes)}  other.zip\n`);
    assert.match(f.run().stderr, /checksum does not match/);
    await writeFile(checksum, originalChecksum);
    await writeFile(join(f.release, `${name}-dependencies.json`), "{}");
    assert.match(f.run().stderr, /dependency review does not match/);
  } finally {
    await f.cleanup();
  }
});

test("native artifact collection produces matching checksums and refuses to overwrite previous output", async () => {
  const f = await fixture();
  try {
    await f.source();
    const result = f.run("desktop-artifacts", []);
    assert.equal(result.status, 0, result.stderr);
    const name = prefix(process.platform, process.arch),
      bytes = await readFile(join(f.release, `${name}.zip`));
    assert.equal(
      await readFile(join(f.release, `${name}.sha256`), "utf8"),
      `${hash(bytes)}  ${name}.zip\n`,
    );
    assert.deepEqual(
      JSON.parse(await readFile(join(f.release, `${name}-build.json`), "utf8")),
      f.metadata(process.platform, process.arch),
    );
    assert.match(f.run("desktop-artifacts", []).stderr, /Move existing release artifacts aside/);
    assert.deepEqual(await readFile(join(f.release, `${name}.zip`)), bytes);
  } finally {
    await f.cleanup();
  }
});

test("native artifact collection refuses absent, stale-version, wrong-target or multiple ZIPs", async () => {
  const f = await fixture();
  try {
    assert.match(f.run("desktop-artifacts", []).stderr, /current version's native release ZIP/);
    await f.source(`Tillpool-${process.platform}-${process.arch}-1.2.2.zip`);
    assert.match(f.run("desktop-artifacts", []).stderr, /current version's native release ZIP/);
    await rm(join(f.root, "out"), { recursive: true });
    await f.source(`Tillpool-other-x64-${version}.zip`, "out/make/zip/other/x64");
    assert.match(f.run("desktop-artifacts", []).stderr, /current version's native release ZIP/);
    await f.source();
    assert.match(f.run("desktop-artifacts", []).stderr, /current version's native release ZIP/);
    await assert.rejects(readdir(f.release), { code: "ENOENT" });
  } finally {
    await f.cleanup();
  }
});

test("native target selection defaults to Linux and Windows and preserves optional macOS builds", async () => {
  for (const macos of [false, true]) {
    const f = await fixture(false, false, macos);
    try {
      const all = f.run("desktop-targets", [], { TARGET: "all", PUBLISH_DRAFT: "true" });
      assert.equal(all.status, 0, all.stderr);
      assert.deepEqual(
        JSON.parse(all.stdout).include.map(
          ({ platform, arch }: { platform: string; arch: string }) => ({ platform, arch }),
        ),
        targets.filter(({ platform }) => macos || platform !== "darwin"),
      );
      for (const target of ["win32-x64", "linux-x64", "darwin-x64", "darwin-arm64"]) {
        const focused = f.run("desktop-targets", [], { TARGET: target, PUBLISH_DRAFT: "false" });
        if (!macos && target.startsWith("darwin")) {
          assert.notEqual(focused.status, 0);
          assert.match(focused.stderr, /DESKTOP_MACOS_BUILDS repository variable/);
        } else {
          assert.equal(focused.status, 0, focused.stderr);
          const [value] = JSON.parse(focused.stdout).include;
          assert.equal(`${value.platform}-${value.arch}`, target);
          assert.equal(JSON.parse(focused.stdout).include.length, 1);
        }
      }
      assert.match(
        f.run("desktop-targets", [], { TARGET: "unsupported", PUBLISH_DRAFT: "false" }).stderr,
        /documented native build targets/,
      );
    } finally {
      await f.cleanup();
    }
  }
});

test("only explicit macOS opt-in can schedule macOS jobs and its selection is saved for publication", async () => {
  const f = await fixture();
  try {
    for (const optIn of ["", "false", "TRUE", "1", "true"]) {
      const output = join(f.root, "github-output");
      await writeFile(output, "");
      const result = f.run("desktop-targets", [], {
        TARGET: "all",
        PUBLISH_DRAFT: "true",
        TILLPOOL_MACOS_BUILDS: optIn,
        GITHUB_OUTPUT: output,
      });
      assert.equal(result.status, 0, result.stderr);
      const [matrix = "", selection, target] = (await readFile(output, "utf8")).trim().split("\n");
      assert.equal(selection, `macos_builds=${optIn === "true"}`);
      assert.equal(target, "target=all");
      const include = JSON.parse(matrix.slice("matrix=".length)).include;
      assert.equal(include.length, optIn === "true" ? 4 : 2);
      assert.equal(
        include.filter(({ platform }: { platform: string }) => platform === "darwin").length,
        optIn === "true" ? 2 : 0,
      );
    }
  } finally {
    await f.cleanup();
  }
});
