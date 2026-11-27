import { appendFile } from "node:fs/promises";
import { releaseTargets } from "./desktop-release-files.mjs";
const target = process.env.TARGET ?? "all";
const macos = process.env.TILLPOOL_MACOS_BUILDS === "true";
const include = releaseTargets(macos, target);
const matrix = JSON.stringify({ include });
if (process.env.GITHUB_OUTPUT)
  await appendFile(
    process.env.GITHUB_OUTPUT,
    `matrix=${matrix}\nmacos_builds=${macos}\ntarget=${target}\n`,
  );
else console.log(matrix);
