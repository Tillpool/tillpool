// Read-only checks against explicitly supplied Tillpool service origins.
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join, relative } from "node:path";
import { parseArgs } from "node:util";
import { SCHEMA_VERSION } from "../src/shared/schema.ts";

function serviceOrigin(input) {
  const url = URL.parse(input);
  if (
    !url ||
    url.username ||
    url.password ||
    url.href !== url.origin + "/" ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)))
  )
    throw new Error("Use a bare HTTPS or loopback HTTP origin without credentials.");
  return url.origin;
}

// Read URLs only from the local Vite build. Never follow a link from the remote response.
function entryFiles(html) {
  const files = new Set();
  let script = false,
    stylesheet = false;
  for (const [tag] of html.matchAll(/<(?:script|link)\b[^>]*>/gi)) {
    if (!/\b(?:type="module"|rel="(?:stylesheet|modulepreload)")/.test(tag)) continue;
    const file = /\b(?:href|src)="\.\/(assets\/[\w.-]+\.(?:css|m?js))"/.exec(tag)?.[1];
    if (!file) throw new Error("Unexpected entry asset in local build.");
    if (tag.startsWith("<script") && file.endsWith(".js")) script = true;
    if (tag.includes('rel="stylesheet"') && file.endsWith(".css")) stylesheet = true;
    files.add(file);
  }
  if (!script || !stylesheet) throw new Error("Missing entry script or stylesheet in local build.");
  return files;
}

async function checkCopy(source, copy) {
  async function inventory(root) {
    const files = new Map();
    for (const file of await readdir(root, { recursive: true, withFileTypes: true })) {
      const name = relative(root, join(file.parentPath, file.name));
      if (!file.isFile() && !file.isDirectory())
        throw new Error(`Unexpected browser build entry: ${name}`);
      files.set(name, file.isFile());
    }
    return files;
  }
  const files = await inventory(source),
    other = await inventory(copy);
  if (files.size !== other.size)
    throw new Error("Browser build inventory differs from service copy.");
  for (const [name, isFile] of files) {
    if (
      other.get(name) !== isFile ||
      (isFile && !(await readFile(join(source, name))).equals(await readFile(join(copy, name))))
    )
      throw new Error(`Browser build differs from service copy at ${name}.`);
  }
}

async function request(origin, path, status = 200) {
  const response = await fetch(origin + path, {
    redirect: "manual",
    credentials: "omit",
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  }).catch((error) => {
    throw new Error(`Could not fetch ${origin}${path} (${error.cause?.code ?? error.name}).`, {
      cause: error,
    });
  });
  // Never print or buffer a workspace response, even if the access check fails.
  if (path === "/api/workspace" || response.status !== status) await response.body?.cancel();
  if (response.status !== status)
    throw new Error(`${origin}${path} expected HTTP ${status}, got ${response.status}.`);
  return response;
}

// Parse only the JSON header emitted by precache.mjs. Never execute a worker.
async function offlineManifest(root, entries) {
  const worker = await readFile(join(root, "sw.js"), "utf8");
  const header = /^const OFFLINE_BUILD = (.+);\n/.exec(worker);
  if (!header) throw new Error("Missing offline manifest in local worker.");
  const { assets, version } = JSON.parse(header[1]);
  const build = JSON.parse(await readFile(join(root, "build.json"), "utf8"));
  if (!Array.isArray(assets) || !version || version !== build.version)
    throw new Error("Offline manifest does not match the local build marker.");
  const files = new Map();
  for (const [path, integrity] of assets) {
    if (
      typeof path !== "string" ||
      !/^(?:index\.html|icon\.svg|(?:assets|ocr)(?:\/[\w-][\w.-]*)+)$/.test(path) ||
      files.has(path)
    )
      throw new Error("Unexpected offline asset in local worker.");
    files.set(path, integrity);
  }
  for (const path of ["index.html", "icon.svg", ...entries])
    if (!files.has(path)) throw new Error(`Missing offline entry in local worker: ${path}.`);
  return files;
}

async function checkEdition(origin, prefix, root, offlineAssets) {
  const html = await readFile(join(root, "index.html"));
  const entries = entryFiles(html.toString());
  const manifest = offlineAssets ? await offlineManifest(root, entries) : new Map();
  for (const file of new Set(["", ...entries, "build.json", "sw.js", ...manifest.keys()])) {
    const path = prefix + file;
    const expected = file ? await readFile(join(root, file)) : html;
    if (
      manifest.has(file) &&
      manifest.get(file) !== "sha256-" + createHash("sha256").update(expected).digest("base64")
    )
      throw new Error(`Offline integrity mismatch in local build at ${path}.`);
    const response = await request(origin, path);
    let offset = 0;
    const mismatch = new Error(`Served bytes differ from local build at ${origin}${path}.`);
    for await (const bytes of response.body) {
      if (!expected.subarray(offset, offset + bytes.length).equals(bytes)) throw mismatch;
      offset += bytes.length;
    }
    if (offset !== expected.length) throw mismatch;
  }
  return manifest.size;
}

export async function checkHosting(inputs, dist = "dist", { offlineAssets = false } = {}) {
  if (!inputs.length) throw new Error("Supply at least one Tillpool service origin.");
  const origins = inputs.map(serviceOrigin);
  const web = join(dist, "web"),
    browser = join(dist, "static");
  await checkCopy(browser, join(web, "local"));
  for (const origin of origins) {
    const health = await (await request(origin, "/health")).json();
    if (health?.ok !== true || health.schemaVersion !== SCHEMA_VERSION)
      throw new Error(`Unexpected health or schema at ${origin}.`);
    await request(origin, "/api/workspace", 401);
    const serviceCount = await checkEdition(origin, "/", web, offlineAssets);
    const browserCount = await checkEdition(origin, "/local/", browser, offlineAssets);
    console.log(
      `${origin} passed health, locked API, HTML, entry assets and offline worker checks in both modes.` +
        (offlineAssets
          ? ` Matched ${serviceCount} service and ${browserCount} browser offline assets.`
          : ""),
    );
  }
}

if (import.meta.main) {
  try {
    const { values, positionals } = parseArgs({
      options: { "offline-assets": { type: "boolean" } },
      allowPositionals: true,
    });
    await checkHosting(positionals, "dist", { offlineAssets: values["offline-assets"] });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
