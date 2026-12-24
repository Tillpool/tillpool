import { createHash } from "node:crypto";
import { readdir, readFile, realpath, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { isDeepStrictEqual } from "node:util";

const lock = JSON.parse(await readFile("package-lock.json", "utf8"));
const destination = "docs/reference/dependencies.json";
const review = JSON.parse(await readFile(destination, "utf8"));
const key = ({ name, version, integrity }) => JSON.stringify([name, version, integrity]);
const reviewed = new Map(review.packages.map((entry, index) => [key(entry), { entry, index }]));
const localPaths = new Set();
for (const { path, name, version, files, links } of review.localPackages ?? []) {
  const info = lock.packages[path];
  if (!info?.dev || info.name !== name || info.version !== version) {
    throw new Error(`Local build dependency ${path} does not match the reviewed lock entry.`);
  }
  const actualFiles = [];
  for (const entry of await readdir(path, { recursive: true, withFileTypes: true })) {
    const rel = relative(path, join(entry.parentPath, entry.name)).replaceAll("\\", "/");
    if (!entry.isFile() && !entry.isDirectory())
      throw new Error(`Unexpected entry in local dependency ${path}/${rel}.`);
    if (entry.isFile()) actualFiles.push(rel);
  }
  const reviewedFiles = Object.keys(files).sort();
  actualFiles.sort();
  if (!isDeepStrictEqual(actualFiles, reviewedFiles))
    throw new Error(`Local dependency file inventory changed under ${path}.`);
  for (const [file, expected] of Object.entries(files)) {
    const actual = createHash("sha256")
      .update(await readFile(join(path, file)))
      .digest("hex");
    if (actual !== expected)
      throw new Error(`Review the changed local dependency file ${path}/${file}.`);
  }
  localPaths.add(path);
  const target = await realpath(path);
  for (const link of links) {
    if (
      !lock.packages[link]?.link ||
      lock.packages[link].resolved !== path ||
      (await realpath(link)) !== target
    ) {
      throw new Error(`Local dependency link ${link} does not match its reviewed source.`);
    }
    localPaths.add(link);
  }
}
const packages = [];
const matched = new Set();
const productionTree = [];
const installHooks = [
  "preinstall",
  "install",
  "postinstall",
  "prepublish",
  "preprepare",
  "prepare",
  "postprepare",
];

for (const [path, info] of Object.entries(lock.packages)) {
  if (!path || localPaths.has(path)) continue;
  const name = info.name ?? path.split("node_modules/").at(-1);
  const entryKey = key({ name, ...info });
  const previous = reviewed.get(entryKey);
  let manifest;
  try {
    manifest = JSON.parse(await readFile(`${path}/package.json`, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT" || !info.optional) {
      throw new Error(`Cannot read dependency metadata at ${path}; run npm ci and retry.`, {
        cause: error,
      });
    }
    // Keep reviewed metadata for optional artifacts that are not installed on this platform.
  }
  if (manifest !== undefined && (manifest?.name !== name || manifest?.version !== info.version)) {
    throw new Error(`Installed dependency ${path} does not match package-lock.json.`);
  }
  if (!previous) {
    throw new Error(
      `Missing review for ${name}@${info.version}; review this exact locked artifact.`,
    );
  }
  if (previous) {
    matched.add(entryKey);
    const entry = { ...previous.entry };
    if (manifest) {
      entry.license = manifest.license;
      entry.source = manifest.repository ?? entry.source;
      entry.lifecycleScripts = Object.fromEntries(
        Object.entries(manifest.scripts ?? {}).filter(([name]) => installHooks.includes(name)),
      );
    }
    for (const field of ["dependencies", "optionalDependencies"]) {
      if (field in entry) entry[field] = info[field] ?? {};
    }
    if ("optional" in entry) entry.optional = !!info.optional;
    packages.push(entry);
  }
  if (!info.dev) {
    productionTree.push({
      name,
      version: info.version,
      dependencies: info.dependencies ?? {},
      optionalDependencies: info.optionalDependencies ?? {},
      optional: !!info.optional,
      platform: Object.fromEntries(
        ["os", "cpu", "libc"].filter((field) => field in info).map((field) => [field, info[field]]),
      ),
    });
  }
}

if (packages.length !== review.packages.length || matched.size !== review.packages.length) {
  throw new Error("The dependency review contains artifacts absent from package-lock.json.");
}
if (!isDeepStrictEqual(productionTree, review.productionTree)) {
  throw new Error("The reviewed production dependency tree does not match package-lock.json.");
}
packages.sort((a, b) => reviewed.get(key(a)).index - reviewed.get(key(b)).index);
// Dates, audit/signature results, and install history are review evidence, not generated claims.
await writeFile(
  destination,
  JSON.stringify({ ...review, packages, productionTree }, null, 2) + "\n",
);
