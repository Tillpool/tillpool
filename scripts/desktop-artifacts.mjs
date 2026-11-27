import { cp, glob, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { artifactPrefix, nativeTargets, sha256File } from "./desktop-release-files.mjs";
const { version, productName } = JSON.parse(await readFile("package.json", "utf8"));
if (
  !nativeTargets.some(
    ({ platform, arch }) => platform === process.platform && arch === process.arch,
  )
)
  throw new Error("Unsupported native release target.");
const prefix = artifactPrefix(version, process.platform, process.arch);
const sources = await Array.fromAsync(glob("out/make/**/*.zip"));
const expected = resolve(
  "out/make/zip",
  process.platform,
  process.arch,
  `${productName}-${process.platform}-${process.arch}-${version}.zip`,
);
if (sources.length !== 1 || resolve(sources[0]) !== expected)
  throw new Error(
    "Expected exactly the current version's native release ZIP. Clear stale out/make files first.",
  );
await mkdir("release", { recursive: true });
if ((await readdir("release")).length)
  throw new Error("Move existing release artifacts aside before collecting a new build.");
const zip = `${prefix}.zip`;
await cp(sources[0], join("release", zip));
await writeFile(`release/${prefix}.sha256`, `${await sha256File(join("release", zip))}  ${zip}\n`);
await cp("docs/reference/dependencies.json", `release/${prefix}-dependencies.json`);
await writeFile(
  `release/${prefix}-build.json`,
  JSON.stringify(
    {
      version,
      platform: process.platform,
      arch: process.arch,
      electron: JSON.parse(await readFile("node_modules/electron/package.json", "utf8")).version,
      commit: process.env.GITHUB_SHA ?? null,
      run: process.env.GITHUB_RUN_ID ?? null,
      signed: process.env.TILLPOOL_SIGN === "true" && process.platform !== "linux",
      format: "portable ZIP",
      automaticUpdates: false,
      provenanceRequested: process.env.TILLPOOL_ATTEST === "true",
    },
    null,
    2,
  ) + "\n",
);
