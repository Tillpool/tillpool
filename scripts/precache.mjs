import { readdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { SCHEMA_VERSION } from "../src/shared/schema.ts";
const root = process.argv[2];
async function filesIn(directory) {
  const entries = await readdir(join(root, directory), { withFileTypes: true });
  return (
    await Promise.all(
      entries.map((entry) =>
        entry.isDirectory() ? filesIn(`${directory}/${entry.name}`) : `${directory}/${entry.name}`,
      ),
    )
  ).flat();
}
const files = [
  "index.html",
  "icon.svg",
  ...(await filesIn("assets")).sort(),
  ...(await filesIn("ocr")).sort(),
];
const credentials = process.argv.includes("--anonymous") ? "omit" : "same-origin";
const assets = await Promise.all(
  files.map(async (name) => [
    name,
    "sha256-" +
      createHash("sha256")
        .update(await readFile(join(root, name)))
        .digest("base64"),
  ]),
);
const workerSource = await readFile(new URL("./offline-worker.js", import.meta.url), "utf8");
const version = createHash("sha256")
  .update(await readFile(new URL(import.meta.url)))
  .update(workerSource)
  .update(JSON.stringify({ assets, credentials, schemaVersion: SCHEMA_VERSION }))
  .digest("hex")
  .slice(0, 16);
await writeFile(
  join(root, "build.json"),
  JSON.stringify({ version, schemaVersion: SCHEMA_VERSION }),
);
await writeFile(
  join(root, "sw.js"),
  `const OFFLINE_BUILD = ${JSON.stringify({ version, credentials, assets })};\n${workerSource}`,
);
