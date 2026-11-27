// Owns disposable profiles only; accepts no live address, access key or existing data path.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { _electron, chromium } from "playwright";
import { createCanvas } from "@napi-rs/canvas";
import { getCurrentFuseWire, FuseV1Options, FuseState } from "@electron/fuses";
import { applyCommand, createState } from "../build/src/shared/domain.js";
import { exportRecovery, prepareRecovery } from "../build/src/shared/recovery.js";
import { nativeRecoveryHash } from "../build/src/server/recovery.js";
import { canonical } from "../build/src/shared/validation.js";
import { listPackage, extractFile } from "@electron/asar";
import { readTar } from "./browser-test-utils.mjs";
import { windowsRunner } from "../build/test/support/windows-runner.js";
import { mixedPdf } from "../build/test/support/ocr-fixtures.js";

const packaged = process.argv.includes("--packaged");
const directory = await mkdtemp(join(tmpdir(), "tillpool-desktop-check-"));
const evidence = await mkdtemp(join(tmpdir(), "tillpool-desktop-evidence-"));
const profile = join(directory, "profile"),
  passphrase = "synthetic desktop recovery passphrase";
const toolDirectory = join(directory, "synthetic-tools"),
  videoPidPath = join(directory, "video-pid.json"),
  videoPids = new Set();
const launchEnvironment = {
  ...process.env,
  PATH: `${toolDirectory}${delimiter}${process.env.PATH ?? ""}`,
  TILLPOOL_SYNTHETIC_VIDEO_PID: videoPidPath,
};
const root = resolve(`out/Tillpool-${process.platform}-${process.arch}`);
const executable =
  process.platform === "darwin"
    ? join(root, "Tillpool.app/Contents/MacOS/Tillpool")
    : join(root, process.platform === "win32" ? "Tillpool.exe" : "Tillpool");
const resources =
  process.platform === "darwin"
    ? join(root, "Tillpool.app/Contents/Resources")
    : join(root, "resources");
const image = createCanvas(900, 300),
  context = image.getContext("2d");
context.fillStyle = "white";
context.fillRect(0, 0, 900, 300);
context.fillStyle = "black";
context.font = "48px sans-serif";
context.fillText("SYNTHETIC RECEIPT", 40, 80);
context.fillText("TOTAL 12.34", 40, 180);
const originals = new Map([
  ["synthetic-original", Buffer.alloc(2 * 1024 * 1024 + 123, 65)],
  ["Synthetic-original", image.toBuffer("image/png")],
  ["Synthetic-pdf", Buffer.from(await mixedPdf().arrayBuffer())],
]);
const refs = [...originals].reverse().map(([id, bytes]) => ({
  id,
  storageKey: id,
  name:
    id === "Synthetic-pdf"
      ? "Receipt.pdf"
      : id === "Synthetic-original"
        ? "Receipt.png"
        : "Supporting résumé.txt",
  type:
    id === "Synthetic-pdf"
      ? "application/pdf"
      : id === "Synthetic-original"
        ? "image/png"
        : "text/plain",
  size: bytes.length,
  sha256: createHash("sha256").update(bytes).digest("hex"),
  location: "server",
}));
let fixture = createState(
  {
    name: "Synthetic desktop transfer",
    people: ["Alex"],
    businesses: [],
    mainBalance: "1000",
    mainCardBalance: "0",
  },
  "desktop-fixture",
  "2026-11-01T12:00:00.000Z",
);
fixture = applyCommand(fixture, {
  id: "attach-originals",
  expectedRevision: fixture.revision,
  type: "workspace-change",
  payload: {
    kind: "intake",
    value: {
      id: "synthetic-inbox",
      title: "Synthetic retained originals",
      text: "Portable evidence",
      kind: "expense",
      bookId: "household",
      personId: "",
      documents: refs,
      status: "new",
      recordedAt: "2026-11-01T12:00:00.000Z",
      transactionIds: [],
    },
  },
});
const parts = [];
for await (const chunk of exportRecovery(
  fixture,
  passphrase,
  async (doc) =>
    (async function* () {
      yield originals.get(doc.id);
    })(),
  { hash: nativeRecoveryHash },
))
  parts.push(chunk);
const bundle = Buffer.concat(parts);
let running;
async function launch() {
  if (!packaged) {
    const electron = await _electron.launch({
      args: [resolve("."), `--tillpool-data=${profile}`],
      timeout: 40000,
      chromiumSandbox: true,
      env: launchEnvironment,
    });
    const page = await electron.firstWindow();
    return { electron, page, close: () => electron.close() };
  }
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise((done) => probe.close(done));
  const child = spawn(
    executable,
    [
      `--tillpool-data=${profile}`,
      `--remote-debugging-port=${port}`,
      "--remote-debugging-address=127.0.0.1",
    ],
    { stdio: ["ignore", "ignore", "pipe"], env: launchEnvironment },
  );
  let stderr = "";
  child.stderr.on("data", (bytes) => {
    stderr = (stderr + bytes).slice(-20000);
  });
  let exited = false;
  const exitedPromise = once(child, "exit").then(([code]) => {
    exited = true;
    return code;
  });
  try {
    let connected;
    for (let attempt = 0; attempt < 150; attempt++) {
      if (exited) throw new Error(`Packaged application exited during startup.\n${stderr}`);
      try {
        connected = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 1000 });
        break;
      } catch {
        await new Promise((done) => setTimeout(done, 200));
      }
    }
    if (!connected)
      throw new Error(`Packaged application did not expose its test CDP endpoint.\n${stderr}`);
    const browser = connected;
    let page;
    for (let attempt = 0; attempt < 150; attempt++) {
      page = browser
        .contexts()
        .flatMap((context) => context.pages())
        .find((page) => page.url().startsWith("tillpool://app"));
      if (page) break;
      await new Promise((done) => setTimeout(done, 200));
    }
    if (!page) throw new Error(`No desktop window opened.\n${stderr}`);
    return {
      page,
      close: async () => {
        await page.close();
        await browser.close();
        const timeout = setTimeout(() => child.kill(), 10000);
        try {
          assert.equal(await exitedPromise, 0, stderr);
        } finally {
          clearTimeout(timeout);
        }
      },
    };
  } catch (error) {
    if (!exited) child.kill();
    await exitedPromise;
    throw error;
  }
}
async function api(page, path, body) {
  return page.evaluate(
    async ({ path, body }) => {
      const response = await fetch(
        path,
        body === undefined
          ? {}
          : {
              method: "POST",
              headers: { "content-type": "application/json", "x-tillpool-request": "1" },
              body: JSON.stringify(body),
            },
      );
      const value = await response.json();
      if (!response.ok) throw new Error(`${path}: ${response.status} ${JSON.stringify(value)}`);
      return value;
    },
    { path, body },
  );
}
async function waitJob(page, path) {
  for (let attempt = 0; attempt < 600; attempt++) {
    const job = path.startsWith("/api/media/jobs/")
      ? (await api(page, "/api/media/status")).jobs.find((job) => path.endsWith(job.id))
      : await api(page, path);
    if (!["running", "queued"].includes(job.status)) return job;
    await new Promise((done) => setTimeout(done, 200));
  }
  throw new Error(`Job timed out: ${path}`);
}
async function videoPid() {
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const value = JSON.parse(await readFile(videoPidPath, "utf8"));
      videoPids.add(value.pid);
      return value.pid;
    } catch (error) {
      if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
    }
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error("Synthetic ffmpeg did not start.");
}
async function assertVideoStopped(pid) {
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      process.kill(pid, 0);
    } catch (error) {
      if (error.code === "ESRCH") {
        videoPids.delete(pid);
        return;
      }
      throw error;
    }
    await new Promise((done) => setTimeout(done, 100));
  }
  assert.fail("Synthetic ffmpeg survived desktop cancellation/shutdown.");
}
try {
  await mkdir(toolDirectory);
  const fakeVideo = join(toolDirectory, process.platform === "win32" ? "ffmpeg.mjs" : "ffmpeg");
  await writeFile(
    fakeVideo,
    `#!${process.execPath}\nimport { writeFileSync } from "node:fs";
if (process.argv.includes("-encoders")) { console.log("libx264 aac"); process.exit(0); }
writeFileSync(process.env.TILLPOOL_SYNTHETIC_VIDEO_PID, JSON.stringify({pid:process.pid,parent:process.ppid}));
setInterval(() => {}, 1000);
`,
    { mode: 0o700 },
  );
  if (process.platform === "win32") await windowsRunner(fakeVideo);
  if (packaged) {
    if (process.platform === "linux") {
      const paths = [
        root,
        ...(await readdir(root, { recursive: true })).map((name) => join(root, name)),
      ];
      for (const path of paths) {
        const info = await lstat(path);
        if (!info.isSymbolicLink())
          assert.equal(info.mode & 0o7022, 0, `Unsafe Linux package permissions: ${path}`);
      }
    }
    const wire = await getCurrentFuseWire(executable);
    for (const option of [
      FuseV1Options.RunAsNode,
      FuseV1Options.LoadBrowserProcessSpecificV8Snapshot,
      FuseV1Options.EnableNodeOptionsEnvironmentVariable,
      FuseV1Options.EnableNodeCliInspectArguments,
      FuseV1Options.GrantFileProtocolExtraPrivileges,
    ])
      assert.equal(wire[option], FuseState.DISABLE);
    assert.equal(wire[FuseV1Options.OnlyLoadAppFromAsar], FuseState.ENABLE);
    const archive = join(resources, "app.asar");
    await stat(archive);
    const inventory = listPackage(archive).map((name) => name.replaceAll("\\", "/"));
    assert.ok(inventory.includes("/build/src/desktop/main.js"));
    assert.ok(inventory.includes("/dist/desktop/index.html"));
    for (const name of inventory) {
      assert.match(
        name,
        /^\/(?:package\.json$|node_modules(?:\/|$)|build(?:$|\/src(?:\/|$))|dist(?:$|\/desktop(?:\/|$)))/,
      );
      assert.doesNotMatch(
        name,
        /^\/node_modules\/(?:(?:electron|playwright|typescript)(?:\/|$)|@electron-forge\/)/,
      );
    }
    if (process.platform === "win32")
      await stat(
        join(resources, "app.asar.unpacked/node_modules/@napi-rs/canvas-win32-x64-msvc/icudtl.dat"),
      );
    const packagedManifest = JSON.parse(extractFile(archive, "package.json"));
    assert.equal(packagedManifest.main, "build/src/desktop/main.js");
  }
  running = await launch();
  const { page, electron } = running;
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.getByRole("button", { name: "Create workspace", exact: true }).waitFor();
  assert.deepEqual(
    await page.evaluate(() => [
      typeof window.require,
      typeof window.process,
      Object.keys(window.tillpoolDesktop),
    ]),
    ["undefined", "undefined", ["createFile"]],
  );
  assert.equal(await page.evaluate(() => location.protocol), "tillpool:");
  if (electron) {
    const preferences = await electron.evaluate(({ BrowserWindow, app }) => ({
      preferences: BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences(),
      versions: process.versions,
      gpu: app.getGPUFeatureStatus(),
    }));
    assert.equal(preferences.preferences.sandbox, true);
    assert.equal(preferences.preferences.contextIsolation, true);
    assert.equal(preferences.preferences.nodeIntegration, false);
    await writeFile(join(evidence, "runtime.json"), JSON.stringify(preferences, null, 2));
  }
  assert.equal(
    await page.evaluate(async () => (await fetch("/api/logout", { method: "POST" })).status),
    403,
  );
  assert.equal(
    await page.evaluate(async () => {
      try {
        await fetch("http://127.0.0.1:1/");
        return false;
      } catch {
        return true;
      }
    }),
    true,
  );
  await page.goto("tillpool://app/?page=backup");
  await page.getByLabel("Complete recovery file", { exact: true }).setInputFiles({
    name: "synthetic.tillrec",
    mimeType: "application/octet-stream",
    buffer: bundle,
  });
  const restore = page
    .getByRole("heading", { name: "Restore a recovery bundle", exact: true })
    .locator("..");
  await restore.getByLabel("Backup passphrase", { exact: true }).fill(passphrase);
  await page.getByRole("button", { name: "Verify and preview", exact: true }).click();
  await page.getByRole("heading", { name: "Verified recovery preview", exact: true }).waitFor();
  await page
    .getByRole("button", { name: "Confirm and activate restored workspace", exact: true })
    .click();
  await page.getByRole("status").filter({ hasText: "Recovery activated." }).first().waitFor();
  assert.equal(canonical((await api(page, "/api/workspace")).state), canonical(fixture));
  for (const ref of refs) {
    const downloaded = await page.evaluate(
      async (id) =>
        Array.from(new Uint8Array(await (await fetch(`/api/documents/${id}`)).arrayBuffer())),
      ref.id,
    );
    assert.equal(createHash("sha256").update(Buffer.from(downloaded)).digest("hex"), ref.sha256);
  }
  if (electron) {
    await page.locator(".sidebar").getByRole("link", { name: "Inbox", exact: true }).click();
    await page
      .locator(".inbox-heading-actions")
      .getByRole("button", { name: "Add notes or documents", exact: true })
      .click();
    const note = page.getByLabel("Notes or pasted text", { exact: true });
    await note.fill("Synthetic native history draft");
    const timeOrigin = await page.evaluate(() => performance.timeOrigin);
    await page.locator(".sidebar").getByRole("link", { name: "Accounts", exact: true }).click();
    assert.equal(
      await electron.evaluate(
        ({ Menu }) => Menu.getApplicationMenu().getMenuItemById("navigate-back").enabled,
      ),
      true,
    );
    await electron.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById("navigate-back").click(),
    );
    await page.waitForURL((url) => url.searchParams.get("page") === "inbox");
    assert.equal(
      await electron.evaluate(
        ({ Menu }) => Menu.getApplicationMenu().getMenuItemById("navigate-forward").enabled,
      ),
      true,
    );
    await electron.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById("navigate-forward").click(),
    );
    await page.waitForURL((url) => url.searchParams.get("page") === "accounts");
    await electron.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById("navigate-back").click(),
    );
    await page.waitForURL((url) => url.searchParams.get("page") === "inbox");
    await page
      .locator(".inbox-heading-actions")
      .getByRole("button", { name: "Add notes or documents", exact: true })
      .click();
    assert.equal(await note.inputValue(), "Synthetic native history draft");
    await electron.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById("open-backup").click(),
    );
    await page.waitForURL((url) => url.searchParams.get("page") === "backup");
    assert.equal(
      await page.evaluate(() => performance.timeOrigin),
      timeOrigin,
      "The File menu must not reload unsent forms",
    );
    assert.equal(
      await electron.evaluate(
        ({ Menu }) => Menu.getApplicationMenu().getMenuItemById("navigate-forward").enabled,
      ),
      false,
    );
    await electron.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById("navigate-back").click(),
    );
    await page.waitForURL((url) => url.searchParams.get("page") === "inbox");
    await page
      .locator(".inbox-heading-actions")
      .getByRole("button", { name: "Add notes or documents", exact: true })
      .click();
    assert.equal(await note.inputValue(), "Synthetic native history draft");
    await note.fill("");
    await electron.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById("open-backup").click(),
    );
    await page.waitForURL((url) => url.searchParams.get("page") === "backup");
    assert.equal(canonical((await api(page, "/api/workspace")).state), canonical(fixture));
  }
  for (const width of [1100, 680]) {
    await page.setViewportSize({ width, height: 850 });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
    );
    await page.screenshot({ path: join(evidence, `backup-${width}.png`), fullPage: true });
  }
  if (electron) {
    // Exercise real Chromium downloads, including a destination that cannot be a file.
    // These hooks belong only to this disposable development test, never the packaged app.
    const downloaded = join(directory, "downloaded-original.txt"),
      blocked = join(directory, "download-target-directory");
    await mkdir(blocked);
    await electron.evaluate(({ dialog }) => {
      globalThis.tillpoolDownloadCheck = {
        original: dialog.showErrorBox,
        errors: [],
        state: null,
      };
      dialog.showErrorBox = (title, message) => {
        globalThis.tillpoolDownloadCheck.errors.push({ title, message });
      };
    });
    try {
      for (const [expected, destination] of [
        ["completed", downloaded],
        ["interrupted", blocked],
        ["cancelled", join(directory, "cancelled-original.txt")],
      ]) {
        await electron.evaluate(
          ({ session }, { expected, destination }) => {
            globalThis.tillpoolDownloadCheck.state = null;
            session
              .fromPartition("persist:tillpool-desktop")
              .once("will-download", (_event, item) => {
                item.once("done", (_event, state) => {
                  globalThis.tillpoolDownloadCheck.state = state;
                });
                item.setSavePath(destination);
                if (expected === "cancelled") item.cancel();
              });
          },
          { expected, destination },
        );
        await page.evaluate(() => {
          const anchor = document.createElement("a");
          anchor.href = "/api/documents/synthetic-original";
          anchor.download = "Supporting résumé.txt";
          anchor.click();
        });
        let result;
        for (let attempt = 0; attempt < 100; attempt++) {
          result = await electron.evaluate(() => ({
            state: globalThis.tillpoolDownloadCheck.state,
            errors: globalThis.tillpoolDownloadCheck.errors,
          }));
          if (result.state) break;
          await new Promise((done) => setTimeout(done, 100));
        }
        assert.equal(result?.state, expected);
        assert.equal(result.errors.length, expected === "completed" ? 0 : 1);
        if (expected === "interrupted") {
          assert.equal(result.errors[0].title, "File could not be saved");
          assert.match(result.errors[0].message, /download did not finish/i);
          assert.equal((await stat(blocked)).isDirectory(), true);
        }
      }
      assert.deepEqual(await readFile(downloaded), originals.get("synthetic-original"));
    } finally {
      await electron.evaluate(({ dialog }) => {
        dialog.showErrorBox = globalThis.tillpoolDownloadCheck.original;
        delete globalThis.tillpoolDownloadCheck;
      });
    }
    const output = join(directory, "export.tillrec");
    await electron.evaluate(({ dialog }, path) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: path });
    }, output);
    await page.getByLabel("Recovery passphrase", { exact: true }).fill(passphrase);
    await page.getByRole("button", { name: "Save complete recovery bundle", exact: true }).click();
    await page.getByRole("status").filter({ hasText: "Recovery bundle saved." }).first().waitFor();
    const data = await readFile(output),
      restoredFiles = new Map();
    const verified = await prepareRecovery(
      (async function* () {
        yield data;
      })(),
      passphrase,
      {
        async begin(doc) {
          const chunks = [];
          restoredFiles.set(doc.id, chunks);
          return {
            async write(bytes) {
              chunks.push(bytes);
            },
            async finish() {},
          };
        },
        async commit() {},
        async abort() {},
      },
      "server",
      { hash: nativeRecoveryHash },
    );
    assert.equal(canonical(verified.state), canonical(fixture));
    for (const ref of refs)
      assert.deepEqual(Buffer.concat(restoredFiles.get(ref.id)), originals.get(ref.id));
    await verified.discard();
    // Exercise the bridge above the browser fallback limit and cancellation without touching a real dialog.
    const large = join(directory, "large.bin");
    await electron.evaluate(({ dialog }, path) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: path });
    }, large);
    await page.evaluate(async () => {
      const writer = await window.tillpoolDesktop.createFile("large.bin");
      for (let n = 0; n < 34; n++) await writer.write(new Uint8Array(1024 * 1024));
      await writer.close();
    });
    assert.equal((await stat(large)).size, 34 * 1024 * 1024);
    await electron.evaluate(({ dialog }) => {
      dialog.showSaveDialog = async () => ({ canceled: true });
    });
    assert.equal(
      await page.evaluate(async () => {
        try {
          await window.tillpoolDesktop.createFile("cancel.bin");
          return false;
        } catch {
          return true;
        }
      }),
      true,
    );
    const archive = join(directory, "open.tar");
    await electron.evaluate(({ dialog }, path) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: path });
    }, archive);
    await page.getByLabel("I understand this archive is unencrypted").check();
    await page.getByRole("button", { name: "Download open data archive", exact: true }).click();
    await page
      .getByRole("status")
      .filter({ hasText: "Open data archive prepared for download" })
      .first()
      .waitFor();
    assert.ok(readTar(await readFile(archive)).size > 5);
  }
  console.log("Recovery import, native streaming export and open archive passed.");
  if (electron)
    await electron.evaluate(({ utilityProcess, app }) => {
      // Only this disposable synthetic run captures worker diagnostics; normal apps stay quiet.
      app.on("child-process-gone", (_event, details) => {
        console.error("Synthetic utility exit", details.name, details.reason, details.exitCode);
      });
      const fork = utilityProcess.fork.bind(utilityProcess);
      utilityProcess.fork = (path, args, options) => {
        const child = fork(path, args, { ...options, stdio: "pipe" });
        child.stdout?.resume();
        child.stderr?.on("data", (bytes) => {
          console.error("Synthetic utility stderr", args?.[0], String(bytes).slice(0, 4000));
        });
        child.once("exit", (code) => console.error("Synthetic job exit", args?.[0], code));
        return child;
      };
    });
  // Actual worker processing catches packaged N-API, ASAR and local OCR asset failures.
  const reading = await api(page, "/api/analysis/jobs", {
    itemId: "synthetic-inbox",
    mode: "extract",
  });
  const completed = await waitJob(page, `/api/analysis/jobs/${reading.id}`);
  assert.equal(completed.status, "completed", JSON.stringify(completed));
  assert.match(
    completed.result.documents.find((doc) => doc.sourceId === "Synthetic-original").text,
    /TOTAL\s+12[.,]34/,
    JSON.stringify(completed.result.documents.find((doc) => doc.sourceId === "Synthetic-original")),
  );
  const pdfResult = completed.result.documents.find((doc) => doc.sourceId === "Synthetic-pdf");
  assert.deepEqual(
    pdfResult.pages.map((p) => p.method),
    ["pdf", "ocr"],
    JSON.stringify(pdfResult),
  );
  assert.match(pdfResult.text.split("\f")[0], /Total: \$12\.00/);
  assert.match(pdfResult.text.split("\f")[1], /Total: \$42\.00/);
  const workspace = await api(page, "/api/workspace");
  const media = await api(page, "/api/media/jobs", {
    operation: "optimize",
    quality: 30,
    maxDimension: 640,
    ids: ["Synthetic-original"],
    slotId: workspace.slotId,
    expectedRevision: workspace.state.revision,
  });
  const mediaStatus = await waitJob(page, `/api/media/jobs/${media.id}`);
  assert.equal(mediaStatus.results[0].outcome, "applied", JSON.stringify(mediaStatus));
  const beforeOcr = await api(page, "/api/workspace");
  const pdfOcr = await api(page, "/api/media/jobs", {
    operation: "ocr",
    ids: ["Synthetic-pdf"],
    slotId: beforeOcr.slotId,
    expectedRevision: beforeOcr.state.revision,
  });
  const pdfStatus = await waitJob(page, `/api/media/jobs/${pdfOcr.id}`);
  assert.equal(pdfStatus.results[0].outcome, "applied", JSON.stringify(pdfStatus));
  const savedPdf = (await api(page, "/api/media/status")).entries.find(
    (entry) => entry.document.id === "Synthetic-pdf",
  ).record.ocr;
  assert.deepEqual(
    savedPdf.pages.map((p) => p.method),
    ["pdf", "ocr"],
  );
  assert.match(savedPdf.text, /Total: \$42\.00/);
  const afterOcr = await api(page, "/api/workspace");
  assert.deepEqual(afterOcr.state.entries, beforeOcr.state.entries);
  assert.deepEqual(afterOcr.state.householdTransactions, beforeOcr.state.householdTransactions);

  // A disposable executable exercises external-tool cancellation without relying on host ffmpeg.
  const videoBytes = Buffer.from("synthetic video bytes for cancellation only"),
    videoRef = {
      id: "synthetic-video",
      storageKey: "synthetic-video",
      name: "Synthetic.mp4",
      type: "video/mp4",
      location: "server",
      size: videoBytes.length,
      sha256: createHash("sha256").update(videoBytes).digest("hex"),
    };
  await api(page, "/api/documents/start", { document: videoRef });
  await page.evaluate(
    async (bytes) => {
      const response = await fetch("/api/documents/synthetic-video/chunk?offset=0", {
        method: "POST",
        headers: { "content-type": "application/octet-stream", "x-tillpool-request": "1" },
        body: new Uint8Array(bytes),
      });
      if (!response.ok) throw new Error("Synthetic video upload failed.");
    },
    [...videoBytes],
  );
  await api(page, "/api/documents/synthetic-video/finish", {});
  const current = await api(page, "/api/workspace");
  await api(page, "/api/command", {
    slotId: current.slotId,
    command: {
      id: "attach-synthetic-video",
      expectedRevision: current.state.revision,
      type: "workspace-change",
      payload: {
        kind: "intake",
        value: {
          id: "synthetic-video-inbox",
          title: "Synthetic video cancellation",
          text: "Disposable external tool regression",
          kind: "expense",
          bookId: "household",
          personId: "",
          documents: [videoRef],
          status: "new",
          recordedAt: "2026-11-01T12:00:00.000Z",
          transactionIds: [],
        },
      },
    },
  });
  const startVideo = async () => {
    const workspace = await api(page, "/api/workspace");
    return api(page, "/api/media/jobs", {
      operation: "optimize",
      quality: 30,
      maxDimension: 640,
      ids: [videoRef.id],
      slotId: workspace.slotId,
      expectedRevision: workspace.state.revision,
    });
  };
  const earlyVideo = await startVideo();
  await api(page, `/api/media/jobs/${earlyVideo.id}/cancel`, {});
  assert.equal((await waitJob(page, `/api/media/jobs/${earlyVideo.id}`)).status, "cancelled");
  try {
    await stat(videoPidPath);
    await assertVideoStopped(await videoPid());
    await rm(videoPidPath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const video = await startVideo(),
    cancelledPid = await videoPid();
  await api(page, `/api/media/jobs/${video.id}/cancel`, {});
  assert.equal((await waitJob(page, `/api/media/jobs/${video.id}`)).status, "cancelled");
  await assertVideoStopped(cancelledPid);
  await rm(videoPidPath);
  await startVideo();
  const shutdownPid = await videoPid();
  const beforeRestart = await api(page, "/api/workspace");
  assert.deepEqual(errors, []);
  await running.close();
  running = undefined;
  await assertVideoStopped(shutdownPid);
  running = await launch();
  await running.page.getByRole("button", { name: "Desktop", exact: true }).waitFor();
  assert.equal(
    canonical((await api(running.page, "/api/workspace")).state),
    canonical(beforeRestart.state),
  );
  await running.close();
  running = undefined;
  console.log(
    JSON.stringify({
      status: "passed",
      packaged,
      platform: process.platform,
      arch: process.arch,
      evidence,
      checks: [
        "sandbox",
        "private origin",
        "complete recovery import",
        "original checksums",
        ...(packaged
          ? [
              "release fuses",
              "package allowlist",
              ...(process.platform === "linux" ? ["owner-only package writes"] : []),
            ]
          : [
              "native history and in-app navigation",
              "native save, cancellation and 34 MiB stream",
              "download completion and failure",
            ]),
        "utility-process OCR",
        "selectable/scanned PDF review and media OCR",
        "native image optimization",
        "external video cancellation and shutdown",
        "restart persistence",
      ],
    }),
  );
} finally {
  await running?.close();
  for (const pid of videoPids) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      /* Owned synthetic tool already stopped. */
    }
  }
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
