// Serve only emitted public assets, under a project path with no application server.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { chromium, firefox } from "playwright";
import { mixedPdf } from "../test/support/ocr-fixtures.ts";
import { downloadBytes, localWorkspace } from "./browser-test-utils.mjs";

const root = "dist/pages";
const prefix = "/synthetic-project/";
const types = {
  ".js": "application/javascript",
  ".mjs": "application/javascript",
  ".html": "text/html",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
};
const files = new Set();
async function inventory(dir = "") {
  for (const item of await readdir(join(root, dir), { withFileTypes: true })) {
    const path = dir + item.name;
    if (item.isDirectory()) await inventory(path + "/");
    else {
      assert(item.isFile(), path);
      files.add(path);
    }
  }
}
await inventory();
assert.deepEqual([...new Set([...files].map((path) => path.split("/")[0]))].sort(), [
  "assets",
  "build.json",
  "icon.svg",
  "index.html",
  "ocr",
  "robots.txt",
  "sw.js",
]);
assert(files.has("assets/THIRD_PARTY_LICENSES.md"));
const initialHtml = await readFile(join(root, "index.html"), "utf8");
const updateHtml = initialHtml.replace("<html ", '<html data-upgrade="yes" ');
assert.notEqual(updateHtml, initialHtml);
const updateRoot = await mkdtemp(join(tmpdir(), "tillpool-pages-update-"));
let updateWorker;
try {
  await cp(root, updateRoot, { recursive: true });
  await writeFile(join(updateRoot, "index.html"), updateHtml);
  execFileSync(process.execPath, ["scripts/precache.mjs", updateRoot, "--anonymous"]);
  updateWorker = await readFile(join(updateRoot, "sw.js"));
} finally {
  await rm(updateRoot, { recursive: true, force: true });
}
const pdf = Array.from(new Uint8Array(await mixedPdf().arrayBuffer()));
const reader = [...files].find(
  (path) => /^assets\/extraction-[\w-]+\.js$/.test(path) && !path.includes("worker"),
);
assert(reader);
assert.equal(
  await readFile(join(root, "assets/TILLPOOL_LICENSE.txt"), "utf8"),
  await readFile("LICENSE", "utf8"),
);

async function checkOfflineRecovery(source, destination, url) {
  await source.goto(url + "#?page=inbox");
  await source
    .locator(".inbox-heading-actions")
    .getByRole("button", { name: "Add notes or documents", exact: true })
    .click();
  const original = Buffer.from("Synthetic original for offline Pages recovery.\n");
  await source.getByLabel("Choose inbox attachments", { exact: true }).setInputFiles({
    name: "synthetic-original.txt",
    mimeType: "text/plain",
    buffer: original,
  });
  await source.getByRole("button", { name: "Save to inbox", exact: true }).click();
  await source.getByRole("button", { name: "Review saved item", exact: true }).click();
  const item = source.locator(".inbox-focused-item");
  assert.equal(await item.getByRole("button", { name: "Instructions", exact: true }).count(), 0);
  await item.getByRole("button", { name: /^Source/ }).click();
  const itemUrl = source.url();
  assert.match(itemUrl, /[&]item=/);
  const saved = await source.evaluate(localWorkspace);

  await source.goto(url + "#?page=backup");
  const passphrase = "synthetic offline recovery passphrase";
  await source.getByLabel("Recovery passphrase", { exact: true }).fill(passphrase);
  const pendingBackup = source.waitForEvent("download");
  await source.getByRole("button", { name: "Save complete recovery bundle", exact: true }).click();
  const backup = await pendingBackup;
  assert.match(backup.suggestedFilename(), /^tillpool-.*\.tillrec$/);
  await destination.getByLabel("Complete recovery file", { exact: true }).setInputFiles({
    name: backup.suggestedFilename(),
    mimeType: "application/octet-stream",
    buffer: await downloadBytes(backup),
  });
  await destination
    .locator("#restore-complete-copy")
    .getByLabel("Backup passphrase", { exact: true })
    .fill(passphrase);
  await destination.getByRole("button", { name: "Verify and preview", exact: true }).click();
  await destination
    .getByRole("heading", { name: "Verified recovery preview", exact: true })
    .waitFor();
  await destination
    .getByRole("button", { name: "Confirm and activate restored workspace", exact: true })
    .click();
  await destination
    .getByRole("status")
    .filter({ hasText: "Recovery activated." })
    .first()
    .waitFor();
  assert.deepEqual((await destination.evaluate(localWorkspace)).state, saved.state);
  await destination.goto(itemUrl);
  await destination.reload();
  const restoredItem = destination.locator(".inbox-focused-item");
  const pendingOriginal = destination.waitForEvent("download");
  await restoredItem.getByRole("button", { name: "Download", exact: true }).click();
  const attachment = await pendingOriginal;
  assert.equal(attachment.suggestedFilename(), "synthetic-original.txt");
  assert.deepEqual(await downloadBytes(attachment), original);
}

for (const [name, type] of Object.entries({ chromium, firefox })) {
  const unexpected = [];
  const updateRequests = [];
  let release = "initial";
  const server = createServer(async (req, res) => {
    const path = req.url.slice(prefix.length) || "index.html";
    const workerScript = path === "sw.js" && req.headers["service-worker"] === "script";
    // The browser can identify a static URL when fetching the worker script.
    const unexpectedReferrer =
      req.headers.referer && !(workerScript && workerReferrers.has(req.headers.referer));
    if (
      req.method !== "GET" ||
      !req.url.startsWith(prefix) ||
      !files.has(path) ||
      req.headers.cookie ||
      unexpectedReferrer
    ) {
      unexpected.push({
        request: req.method + " " + req.url,
        hasCookie: !!req.headers.cookie,
        hasReferrer: !!req.headers.referer,
      });
      res.writeHead(404).end();
      return;
    }
    res.setHeader("Content-Type", types[extname(path)] ?? "application/octet-stream");
    if (release !== "initial") {
      if (path === "sw.js") return res.end(updateWorker);
      if (path !== "build.json") updateRequests.push(path);
      if (path === "index.html") return res.end(release === "broken" ? initialHtml : updateHtml);
    }
    res.end(await readFile(join(root, path)));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  const origin = "http://127.0.0.1:" + port;
  const url = origin + prefix;
  const workerReferrers = new Set([origin + "/", url, url + "index.html", url + "sw.js"]);
  const browser = await type.launch();
  try {
    async function monitoredContext() {
      const context = await browser.newContext();
      // Exercise the app's browser download fallback in headless sessions.
      await context.addInitScript(() => {
        window.showSaveFilePicker = undefined;
      });
      context.on("request", (request) => {
        if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== origin)
          unexpected.push(request.url());
      });
      context.on("page", (page) => page.on("pageerror", (e) => unexpected.push(e.message)));
      return context;
    }
    const context = await monitoredContext();
    const page = await context.newPage();
    await page.setContent(`<iframe src="${url}" referrerpolicy="no-referrer"></iframe>`);
    const frame = page.frameLocator("iframe");
    await frame.getByText("Open Tillpool in its own tab to access your workspace.").waitFor();
    assert.equal(await frame.getByRole("button").count(), 0);
    await page.goto(url + "#?page=transactions&record=synthetic-private-id");
    await page.getByLabel("Household name", { exact: true }).waitFor();
    assert.equal(
      await page.locator('meta[name="referrer"]').getAttribute("content"),
      "no-referrer",
    );
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, {
      timeout: 90000,
    });
    const cached = await page.evaluate(async () => {
      const names = await caches.keys();
      const cache = await caches.open(names.find((n) => n.startsWith("tillpool-")));
      return (await cache.keys()).map((r) => r.url);
    });
    const expected = [...files].filter((f) => !["build.json", "sw.js", "robots.txt"].includes(f));
    assert.deepEqual(
      cached.map((key) => key.split("?")[0]).sort(),
      expected.map((f) => url + f).sort(),
    );
    // Shut down the origin as well as switching the browser offline. A network fallback cannot pass.
    await new Promise((done) => server.close(done));
    await context.setOffline(true);
    await page.getByLabel("Household name", { exact: true }).fill("Synthetic private workspace");
    await page.getByLabel("Household checking balance (USD)").fill("123.45");
    await page.getByRole("button", { name: "Create workspace", exact: true }).click();
    await page.goto(url + "#?page=settings&settingsSection=automation");
    await page.getByRole("heading", { name: "Preferences", exact: true }).waitFor();
    assert.equal(await page.getByText(/secretary/i).count(), 0);
    await page.goto(url + "#?page=inbox&inboxTab=messages&secretaryMessage=synthetic-message");
    await page.getByRole("heading", { name: "Document inbox", exact: true }).waitFor();
    assert.equal(await page.getByText(/secretary/i).count(), 0);
    await page.locator(".sidebar .nav-item[data-page=accounts]:visible").click();
    await page.getByRole("heading", { name: "Accounts", exact: true }).waitFor();
    assert.equal(new URL(page.url()).search, "");
    assert.match(new URL(page.url()).hash, /^#\?page=accounts/);
    const saved = await page.evaluate(localWorkspace);
    assert.equal(saved.state.name, "Synthetic private workspace");
    await page.close();
    const reopened = await context.newPage();
    await reopened.goto(url + "#?page=transactions&record=synthetic-private-id");
    await reopened.getByRole("heading", { name: "Transactions", exact: true }).waitFor();
    assert.deepEqual(await reopened.evaluate(localWorkspace), saved);
    await reopened.reload();
    await reopened.getByRole("heading", { name: "Transactions", exact: true }).waitFor();
    const analysis = await reopened.evaluate(
      async ({ reader, pdf }) => {
        const { analyzeLocalDocument } = await import("./" + reader);
        const blob = new Blob([new Uint8Array(pdf)], { type: "application/pdf" });
        return analyzeLocalDocument(
          {
            id: "synthetic",
            storageKey: "synthetic",
            name: "synthetic.pdf",
            type: blob.type,
            size: blob.size,
            sha256: "",
            location: "browser",
          },
          blob,
        );
      },
      { reader, pdf },
    );
    assert.deepEqual(
      analysis.pages.map((p) => p.method),
      ["pdf", "ocr"],
    );
    assert.match(analysis.text, /Total: \$42\.00/);

    // An inconsistent release must leave the working offline cache in place.
    release = "broken";
    server.listen(port, "127.0.0.1");
    await once(server, "listening");
    await context.setOffline(false);
    assert.equal(
      await reopened.evaluate(async () => {
        const reg = await navigator.serviceWorker.ready;
        const outcome = new Promise((resolve) => {
          reg.addEventListener(
            "updatefound",
            () => {
              const worker = reg.installing;
              worker.addEventListener("statechange", () => {
                if (["installed", "redundant"].includes(worker.state)) resolve(worker.state);
              });
            },
            { once: true },
          );
        });
        await reg.update();
        return outcome;
      }),
      "redundant",
    );
    assert.deepEqual([...new Set(updateRequests.splice(0))], ["index.html"]);
    await context.setOffline(true);
    await reopened.reload();
    await reopened.getByRole("heading", { name: "Transactions", exact: true }).waitFor();
    assert.equal(await reopened.locator("html").getAttribute("data-upgrade"), null);
    assert.deepEqual(await reopened.evaluate(localWorkspace), saved);

    release = "update";
    await context.setOffline(false);
    await reopened.evaluate(async () => (await navigator.serviceWorker.ready).update());
    const secondTab = await context.newPage();
    await secondTab.goto(url + "#?page=accounts");
    await secondTab.getByRole("heading", { name: "Accounts", exact: true }).waitFor();
    await reopened.getByRole("button", { name: "Update app", exact: true }).click();
    await reopened.getByText("Close other Tillpool tabs before applying the update.").waitFor();
    assert.equal(await secondTab.locator("html").getAttribute("data-upgrade"), null);
    await secondTab.close();
    await reopened.getByRole("button", { name: "Update app", exact: true }).click();
    await reopened.locator('html[data-upgrade="yes"]').waitFor();
    await reopened.getByRole("heading", { name: "Transactions", exact: true }).waitFor();
    assert.deepEqual(await reopened.evaluate(localWorkspace), saved);
    // Browser retries and reloads can repeat a request for the same asset.
    const updatedFiles = new Set(updateRequests);
    assert.deepEqual([...updatedFiles], ["index.html"]);
    await context.setOffline(true);
    await reopened.reload();
    await reopened.locator('html[data-upgrade="yes"]').waitFor();
    assert.deepEqual(await reopened.evaluate(localWorkspace), saved);

    // Seed the separate recovery profile with the actual release artifact.
    release = "initial";
    const cleanContext = await monitoredContext();
    const recoveryPage = await cleanContext.newPage();
    await recoveryPage.goto(url + "#?page=backup");
    await recoveryPage
      .getByRole("heading", { name: "Restore a recovery bundle", exact: true })
      .waitFor();
    await recoveryPage.waitForFunction(() => !!navigator.serviceWorker.controller, null, {
      timeout: 90000,
    });
    await new Promise((done) => server.close(done));
    await cleanContext.setOffline(true);
    await checkOfflineRecovery(reopened, recoveryPage, url);
    assert.deepEqual(unexpected, []);
    console.log(
      name,
      browser.version(),
      "passed project-path install, offline OCR and recovery, inconsistent release rejection, and single-tab incremental update",
    );
    console.log(
      "Updated app downloads",
      updatedFiles.size,
      "distinct file in",
      updateRequests.length,
      "request(s),",
      updateRequests.length * Buffer.byteLength(updateHtml),
      "bytes, plus the service worker",
    );
  } catch (error) {
    if (unexpected.length) console.error("Unexpected requests or page errors", unexpected);
    throw error;
  } finally {
    if (server.listening) server.close();
    await browser.close();
  }
}
