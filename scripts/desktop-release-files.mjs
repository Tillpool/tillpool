import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

export const nativeTargets = [
  { runner: "ubuntu-24.04", platform: "linux", arch: "x64" },
  { runner: "windows-2025", platform: "win32", arch: "x64" },
  { runner: "macos-15-intel", platform: "darwin", arch: "x64" },
  { runner: "macos-15", platform: "darwin", arch: "arm64" },
];
// Keep local/community macOS packaging available without scheduling paid runners by default.
export function releaseTargets(macos = false, target = "all") {
  if (!macos && ["darwin-x64", "darwin-arm64"].includes(target))
    throw new Error(
      "macOS CI builds are disabled. Fork maintainers can set the DESKTOP_MACOS_BUILDS repository variable to true.",
    );
  const targets = nativeTargets.filter(
    ({ platform, arch }) =>
      (macos || platform !== "darwin") && (target === "all" || target === `${platform}-${arch}`),
  );
  if (!targets.length) throw new Error("Choose one of the documented native build targets.");
  return targets;
}

export function releaseKind(version, target = "all") {
  const prerelease = /^\d+\.\d+\.\d+-[0-9A-Za-z.-]+(?:\+[0-9A-Za-z.-]+)?$/.test(version);
  if (target !== "all" && !prerelease)
    throw new Error(
      "A stable draft requires all enabled native targets; use a prerelease version for a focused test release.",
    );
  return prerelease;
}
export const artifactPrefix = (version, platform, arch) =>
  `tillpool-${version}-${platform}-${arch}`;
export async function sha256File(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}
/** Resolve the tag ref itself; a branch with the same name must never qualify. */
export function resolveReleaseTag(repository, tag, api) {
  let path = `repos/${repository}/git/ref/tags/${encodeURIComponent(tag)}`;
  for (let depth = 0; depth < 8; depth++) {
    const object = api(path);
    if (!object || !/^[a-f0-9]{40}$/.test(object.sha ?? ""))
      throw new Error("Invalid release tag object.");
    if (object.type === "commit") return object.sha;
    if (object.type !== "tag") throw new Error("Release tag must resolve to a commit.");
    path = `repos/${repository}/git/tags/${object.sha}`;
  }
  throw new Error("Release tag nesting is too deep.");
}

/** Reject stale, mixed or incomplete downloads before creating any release. */
export async function verifyReleaseFiles({
  version,
  electron,
  commit,
  run,
  signed,
  provenance,
  macos = false,
  target = "all",
}) {
  if (!/^[a-f0-9]{40}$/.test(commit ?? "") || !/^\d+$/.test(run ?? ""))
    throw new Error("Release verification requires the exact workflow commit and run ID.");
  if (!["true", "false"].includes(signed) || !["true", "false"].includes(provenance))
    throw new Error("Release verification requires explicit signing and provenance selections.");
  const targets = releaseTargets(macos, target);
  const expected = targets.flatMap(({ platform, arch }) => {
    const prefix = artifactPrefix(version, platform, arch);
    return [".zip", ".sha256", "-build.json", "-dependencies.json"].map(
      (suffix) => prefix + suffix,
    );
  });
  const entries = await readdir("release", { withFileTypes: true });
  if (
    entries.length !== expected.length ||
    entries.some((entry) => !entry.isFile() || !expected.includes(entry.name))
  )
    throw new Error(
      "Release requires exactly the selected native ZIPs and their checksum/build/dependency files.",
    );
  const dependencies = await readFile("docs/reference/dependencies.json");
  for (const { platform, arch } of targets) {
    const prefix = artifactPrefix(version, platform, arch),
      zip = `${prefix}.zip`;
    const metadata = JSON.parse(await readFile(join("release", `${prefix}-build.json`), "utf8"));
    const required = {
      version,
      platform,
      arch,
      electron,
      commit,
      run,
      signed: signed === "true" && platform !== "linux",
      format: "portable ZIP",
      automaticUpdates: false,
      provenanceRequested: provenance === "true",
    };
    if (
      !metadata ||
      Object.keys(metadata).length !== Object.keys(required).length ||
      Object.entries(required).some(([key, value]) => metadata[key] !== value)
    )
      throw new Error(`Release build metadata does not match this workflow: ${zip}`);
    const checksum = await readFile(join("release", `${prefix}.sha256`), "utf8");
    if (checksum !== `${await sha256File(join("release", zip))}  ${zip}\n`)
      throw new Error(`Release checksum does not match: ${zip}`);
    if (!(await readFile(join("release", `${prefix}-dependencies.json`))).equals(dependencies))
      throw new Error(`Release dependency review does not match this source: ${zip}`);
  }
  return expected.map((file) => join("release", file));
}
