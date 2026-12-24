// npm can receive HTTP 200 with a non-JSON body from a registry attestation endpoint.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";

if (!process.env.npm_execpath) throw new Error("Run npm run audit:signatures");
const classifyTransportError = process.argv[2] === "--classify-transport-error";
const retryDelays = [2000, 5000, 10000, 20000];
for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
  const cache = attempt > 0 ? mkdtempSync(join(tmpdir(), "tillpool-signatures-")) : null;
  try {
    const result = spawnSync(
      process.execPath,
      [
        process.env.npm_execpath,
        "audit",
        "signatures",
        "--registry=https://registry.npmjs.org/",
        ...(cache ? ["--cache", cache, "--maxsockets=4"] : []),
      ],
      { encoding: "utf8" },
    );
    if (result.error) throw result.error;
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
    process.exitCode = result.status ?? 1;
    if (result.status === 0) break;
    const malformedAttestation =
      result.status === 1 &&
      result.stderr.includes("code FETCH_ERROR") &&
      result.stderr.includes(
        "invalid json response body at https://registry.npmjs.org/-/npm/v1/attestations/",
      );
    if (!malformedAttestation || attempt === retryDelays.length) {
      // The CI caller can distinguish an exhausted download retry from an audit failure.
      if (classifyTransportError) process.exitCode = malformedAttestation ? 75 : 1;
      break;
    }
    console.error("Retrying the registry attestation download with a fresh npm cache.");
    await setTimeout(retryDelays[attempt]);
  } finally {
    if (cache) rmSync(cache, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
