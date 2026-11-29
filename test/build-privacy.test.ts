import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

for (const [mode, outputDir] of [
  ["browser", "static"],
  ["pages", "pages"],
] as const)
  test(`${mode} build restricts resources and excludes unrelated public files`, async () => {
    const root = await mkdtemp(join(tmpdir(), "tillpool-public-build-"));
    try {
      await mkdir(join(root, "public/assets"), { recursive: true });
      await writeFile(join(root, "public/assets/tillpool-transactions.csv"), "synthetic,123.45\n");
      await writeFile(join(root, "index.html"), "<!doctype html><title>Synthetic build</title>");
      execFileSync(process.execPath, [
        resolve("node_modules/vite/bin/vite.js"),
        "build",
        root,
        "--mode",
        mode,
        "--config",
        resolve("vite.config.ts"),
        "--logLevel",
        "error",
      ]);
      const output = join(root, "dist", outputDir);
      const html = await readFile(join(output, "index.html"), "utf8");
      assert.match(html, /http-equiv="Content-Security-Policy"/);
      assert.match(html, /name="referrer" content="no-referrer"/);
      await assert.rejects(readFile(join(output, "assets/tillpool-transactions.csv")), {
        code: "ENOENT",
      });
      for (const name of ["icon.svg", "robots.txt"]) {
        assert.deepEqual(await readFile(join(output, name)), await readFile(join("public", name)));
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
