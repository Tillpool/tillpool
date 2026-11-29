import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import {
  releaseKind,
  releaseTargets,
  resolveReleaseTag,
  verifyReleaseFiles,
} from "./desktop-release-files.mjs";
const { version, devDependencies } = JSON.parse(await readFile("package.json", "utf8"));
const macos = process.env.TILLPOOL_MACOS_BUILDS === "true";
const target = process.env.TARGET ?? "all";
const command = process.argv[2];
if (!["validate", "verify-files", "publish"].includes(command))
  throw new Error("Choose validate, verify-files or publish.");
const verify = () =>
  verifyReleaseFiles({
    version,
    electron: devDependencies.electron,
    commit: process.env.GITHUB_SHA,
    run: process.env.GITHUB_RUN_ID,
    signed: process.env.TILLPOOL_SIGN,
    provenance: process.env.TILLPOOL_ATTEST,
    macos,
    target,
  });
if (command === "verify-files") {
  await verify();
  process.exit(0);
}
const tag = process.env.RELEASE_TAG;
const prerelease = releaseKind(version, target);
const targets = releaseTargets(macos, target);
if (tag !== `v${version}`)
  throw new Error(`Draft publication requires the existing tag v${version}.`);
const repository = process.env.GITHUB_REPOSITORY;
const commit = resolveReleaseTag(repository, tag, (path) =>
  JSON.parse(execFileSync("gh", ["api", path, "--jq", ".object"], { encoding: "utf8" })),
);
if (commit !== process.env.GITHUB_SHA)
  throw new Error("Release tag must point to the exact workflow source commit.");
if (command === "validate") process.exit(0);
const files = await verify();
if (process.env.TILLPOOL_ATTEST === "true") {
  for (const zip of files.filter((file) => file.endsWith(".zip"))) {
    execFileSync(
      "gh",
      [
        "attestation",
        "verify",
        zip,
        "--repo",
        repository,
        "--signer-workflow",
        `${repository}/.github/workflows/desktop-release.yml`,
        "--source-digest",
        commit,
        "--deny-self-hosted-runners",
      ],
      { stdio: "inherit" },
    );
  }
}
const platforms = targets
  .map(({ platform, arch }) =>
    platform === "linux"
      ? `Linux ${arch} (glibc)`
      : platform === "win32"
        ? `Windows ${arch}`
        : `macOS ${arch === "arm64" ? "Apple Silicon" : "Intel"}`,
  )
  .join(", ");
const notes = `Tillpool Desktop ${version}\n\n${prerelease ? "Test prerelease for manual QA. Start with disposable synthetic records and a separate profile. Human QA is still pending.\n\n" : ""}Portable ZIP apps for ${platforms}. Extract the entire ZIP before launching. Data stays in the app's separate user data folder. Use complete encrypted .tillrec bundles to transfer between editions. There is no automatic updater.\n\nVerify the ZIP against its attached SHA-256 file. Per-platform build metadata records source, runtime and signing status. See [Desktop instructions](https://github.com/${repository}/blob/${tag}/docs/reference/desktop.md) for sandbox requirements, isolated profiles, backup and manual updates, and the [testing matrix](https://github.com/${repository}/blob/${tag}/docs/reference/testing-matrix.md) for coverage and remaining checks. Review and test each native artifact before publishing this draft.\n`;
await writeFile("release-notes.txt", notes);
execFileSync(
  "gh",
  [
    "release",
    "create",
    tag,
    "--repo",
    repository,
    "--draft",
    "--verify-tag",
    ...(prerelease ? ["--prerelease"] : []),
    "--title",
    `Tillpool Desktop ${version}`,
    "--notes-file",
    "release-notes.txt",
    ...files,
  ],
  { stdio: "inherit" },
);
