import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { isFileServingAllowed, normalizePath, resolveConfig } from "vite";

test("the dev server serves app sources and refuses private or generated files", async () => {
  const config = await resolveConfig({ configFile: "vite.config.ts", logLevel: "silent" }, "serve");
  const allowed = (path: string) =>
    isFileServingAllowed(config, `/@fs/${normalizePath(resolve(path)).replace(/^\//, "")}`);
  for (const path of [
    "index.html",
    "src/web/main.tsx",
    "src/shared/domain.ts",
    "assets/icon.svg",
    "node_modules/react/index.js",
  ])
    assert.equal(allowed(path), true, path);
  for (const path of [
    ".local/AGENTS.md",
    ".basaltwater/run.json",
    ".env",
    ".git/config",
    "data/ledger.sqlite",
    "ledger.sqlite",
    "service-key.txt",
    "household.tillrec",
    "build/src/server/main.js",
    "dist/web/index.html",
    "../outside.txt",
  ])
    assert.equal(allowed(path), false, path);
});
