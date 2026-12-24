import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  protocol,
  session,
  shell,
  type IpcMainInvokeEvent,
} from "electron";
import http from "node:http";
import { isAbsolute, join } from "node:path";
import { mkdirSync } from "node:fs";
import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { startDesktopBackend } from "./backend.js";
import { DESKTOP_URL, desktopProxyTarget, externalUrl, isDesktopUrl } from "./security.js";
import { FileExport, exportName, safeDownloadName } from "./file-export.js";

app.setName(app.isPackaged ? "Tillpool" : "Tillpool Development");
const dataFlag = process.argv.find(
  (arg) => arg === "--tillpool-data" || arg.startsWith("--tillpool-data="),
);
if (dataFlag !== undefined) {
  if (dataFlag === "--tillpool-data")
    throw new Error("--tillpool-data requires --tillpool-data=/absolute/path.");
  const customData = dataFlag.slice("--tillpool-data=".length);
  if (!customData || !isAbsolute(customData))
    throw new Error("--tillpool-data requires an absolute directory.");
  mkdirSync(customData, { recursive: true, mode: 0o700 });
  app.setPath("userData", customData);
}
app.enableSandbox();
protocol.registerSchemesAsPrivileged([
  {
    scheme: "tillpool",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
      codeCache: true,
    },
  },
]);
let window: BrowserWindow | undefined;
let backend: Awaited<ReturnType<typeof startDesktopBackend>> | undefined;
const localAgent = new http.Agent({ keepAlive: true, proxyEnv: {} });
const files = new FileExport();
let quitting = false,
  selecting = false,
  openingExternal = false,
  navigationGeneration = 0;
function trusted(event: IpcMainInvokeEvent) {
  if (
    !window ||
    window.isDestroyed() ||
    event.sender !== window.webContents ||
    event.senderFrame !== window.webContents.mainFrame ||
    !isDesktopUrl(event.senderFrame.url)
  )
    throw new Error("Untrusted export request.");
  return window;
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  const focusWindow = () => {
    if (!window || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  };
  app.on("second-instance", focusWindow);
  app.on("activate", focusWindow);
  app.on("before-quit", (event) => {
    if (quitting) return;
    event.preventDefault();
    quitting = true;
    localAgent.destroy();
    void Promise.allSettled([files.abort(), backend?.stop()]).finally(() => app.quit());
  });
  app.on("window-all-closed", () => app.quit());
  void app
    .whenReady()
    .then(async () => {
      const root = app.getAppPath();
      if (process.platform === "win32")
        app.setAppUserModelId(
          `io.github.bluehexagons.tillpool${app.isPackaged ? "" : ".development"}`,
        );
      backend = await startDesktopBackend(root, join(app.getPath("userData"), "workspace"), () => {
        if (!quitting) {
          dialog.showErrorBox(
            "Local storage stopped",
            "Tillpool must close because its local storage process stopped. Reopen the app to continue. Your saved records remain on this computer.",
          );
          app.quit();
        }
      });
      const activeBackend = backend;
      if (quitting) {
        await activeBackend.stop();
        return;
      }
      const isolated = session.fromPartition("persist:tillpool-desktop");
      isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
      isolated.setPermissionCheckHandler(() => false);
      isolated.webRequest.onBeforeRequest((details, callback) => {
        callback({
          cancel:
            !isDesktopUrl(details.url) &&
            !details.url.startsWith("blob:tillpool://app/") &&
            !details.url.startsWith("data:") &&
            !details.url.startsWith("devtools:"),
        });
      });
      const strippedRequestHeaders = new Set([
        "cookie",
        "authorization",
        "host",
        "origin",
        "referer",
        "connection",
        "accept-encoding",
        "x-forwarded-host",
        "x-forwarded-proto",
        "transfer-encoding",
        "keep-alive",
        "proxy-connection",
        "upgrade",
      ]);
      const strippedResponseHeaders = new Set([
        "set-cookie",
        "connection",
        "keep-alive",
        "transfer-encoding",
        "content-length",
      ]);
      isolated.protocol.handle("tillpool", async (request) => {
        try {
          const target = desktopProxyTarget(request.url, activeBackend.origin);
          if (target.pathname === "/api/login" || target.pathname === "/api/logout")
            return new Response("Desktop uses local authentication.", { status: 403 });
          const outgoingHeaders: Record<string, string> = {};
          request.headers.forEach((value, name) => {
            if (!strippedRequestHeaders.has(name.toLowerCase())) outgoingHeaders[name] = value;
          });
          outgoingHeaders.cookie = `tillpool_desktop=${activeBackend.token}`;
          outgoingHeaders.origin = activeBackend.origin;
          // Direct loopback http.request with empty proxyEnv bypasses HTTP_PROXY / NODE_USE_ENV_PROXY.
          return await new Promise<Response>((resolve, reject) => {
            const upstream = http.request({
              hostname: target.hostname,
              port: target.port,
              path: `${target.pathname}${target.search}`,
              method: request.method,
              headers: outgoingHeaders,
              agent: localAgent,
            });
            const onAbort = () => {
              upstream.destroy(new Error("Request aborted."));
              reject(new Error("Request aborted."));
            };
            if (request.signal.aborted) {
              onAbort();
              return;
            }
            request.signal.addEventListener("abort", onAbort, { once: true });
            upstream.on("error", (error) => {
              request.signal.removeEventListener("abort", onAbort);
              reject(error);
            });
            upstream.on("response", (res) => {
              const status = res.statusCode ?? 502;
              if (status >= 300 && status < 400 && res.headers.location) {
                request.signal.removeEventListener("abort", onAbort);
                res.resume();
                res.destroy();
                reject(new Error("Unexpected local redirect."));
                return;
              }
              const cleanup = () => request.signal.removeEventListener("abort", onAbort);
              res.once("end", cleanup);
              res.once("close", cleanup);
              const outgoing = new Headers();
              for (const [name, value] of Object.entries(res.headers)) {
                if (value === undefined || strippedResponseHeaders.has(name.toLowerCase()))
                  continue;
                if (Array.isArray(value)) {
                  for (const item of value) outgoing.append(name, item);
                } else {
                  outgoing.set(name, value);
                }
              }
              const bodyless =
                status === 204 || status === 205 || status === 304 || request.method === "HEAD";
              if (bodyless) {
                res.resume();
                cleanup();
              }
              resolve(
                new Response(
                  bodyless ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>),
                  {
                    status,
                    statusText: res.statusMessage ?? "",
                    headers: outgoing,
                  },
                ),
              );
            });
            if (request.body) {
              const body = Readable.fromWeb(request.body as NodeReadableStream);
              body.on("error", (error) => upstream.destroy(error));
              body.pipe(upstream);
            } else {
              upstream.end();
            }
          });
        } catch {
          return new Response("Local request unavailable.", { status: 502 });
        }
      });
      window = new BrowserWindow({
        width: 1280,
        height: 860,
        minWidth: 640,
        minHeight: 480,
        show: false,
        backgroundColor: "#f8fafb",
        title: "Tillpool",
        icon: join(root, "dist/desktop/desktop-icon.png"),
        webPreferences: {
          session: isolated,
          preload: join(root, "build/src/desktop/preload.cjs"),
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          webSecurity: true,
          webviewTag: false,
          spellcheck: false,
          navigateOnDragDrop: false,
        },
      });
      const contents = window.webContents;
      window.on("closed", () => {
        window = undefined;
      });
      const openExternal = async (value: string) => {
        const url = externalUrl(value);
        if (!url || !window || window.isDestroyed() || openingExternal || quitting) return;
        openingExternal = true;
        try {
          const answer = await dialog.showMessageBox(window, {
            type: "question",
            buttons: ["Cancel", "Open browser"],
            defaultId: 0,
            cancelId: 0,
            title: "Open external website",
            message: "Open this address in your default browser?",
            detail: url,
          });
          if (answer.response === 1) await shell.openExternal(url);
        } catch {
          if (!quitting)
            dialog.showErrorBox(
              "Could not open browser",
              "Your default browser could not open that link. Copy the address manually instead.",
            );
        } finally {
          openingExternal = false;
        }
      };
      contents.setWindowOpenHandler(({ url }) => {
        void openExternal(url);
        return { action: "deny" };
      });
      contents.on("will-navigate", (event, url) => {
        if (!isDesktopUrl(url)) {
          event.preventDefault();
          void openExternal(url);
        }
      });
      contents.on("will-redirect", (event, url) => {
        if (!isDesktopUrl(url)) event.preventDefault();
      });
      contents.on("will-attach-webview", (event) => event.preventDefault());
      contents.on("render-process-gone", () => {
        if (!quitting) {
          dialog.showErrorBox(
            "Tillpool window stopped",
            "Reopen Tillpool to continue. Saved records remain on this computer.",
          );
          app.quit();
        }
      });
      contents.on("did-start-navigation", (_event, _url, inPlace, mainFrame) => {
        if (mainFrame && !inPlace) {
          navigationGeneration++;
          void files.abort();
        }
      });
      isolated.on("will-download", (event, item, source) => {
        if (source !== contents) {
          event.preventDefault();
          return;
        }
        item.setSaveDialogOptions({
          title: "Save Tillpool file",
          defaultPath: join(app.getPath("downloads"), safeDownloadName(item.getFilename())),
          properties: ["showOverwriteConfirmation"],
        });
        item.once("done", (_event, state) => {
          if (state === "interrupted" && !quitting)
            dialog.showErrorBox(
              "File could not be saved",
              "The download did not finish. Download this file again before relying on the saved copy.",
            );
        });
      });
      ipcMain.handle("export:open", async (event, name: unknown) => {
        const owner = trusted(event);
        if (quitting) return null;
        if (selecting) throw new Error("A save dialog is already open.");
        const generation = navigationGeneration;
        selecting = true;
        try {
          const answer = await dialog.showSaveDialog(owner, {
            title: "Save Tillpool export",
            defaultPath: join(app.getPath("downloads"), exportName(name)),
            properties: ["showOverwriteConfirmation"],
          });
          if (quitting || generation !== navigationGeneration) return null;
          trusted(event);
          return answer.canceled || !answer.filePath ? null : files.begin(answer.filePath);
        } finally {
          selecting = false;
        }
      });
      ipcMain.handle("export:write", (event, token: unknown, bytes: unknown) => {
        trusted(event);
        return files.write(token, bytes);
      });
      ipcMain.handle("export:close", (event, token: unknown) => {
        trusted(event);
        return files.finish(token);
      });
      ipcMain.handle("export:abort", (event, token: unknown) => {
        trusted(event);
        return files.abort(token);
      });
      const applicationMenu = Menu.buildFromTemplate([
        ...(process.platform === "darwin" ? [{ role: "appMenu" as const }] : []),
        {
          label: "File",
          submenu: [
            {
              id: "open-backup",
              label: "Backup & restore",
              click: () => {
                if (contents.isDestroyed() || !isDesktopUrl(contents.getURL())) return;
                void contents
                  .executeJavaScript(
                    'history.pushState(null, "", "?page=backup"); window.dispatchEvent(new PopStateEvent("popstate"));',
                  )
                  .catch(() => {});
              },
            },
            {
              label: "Show data folder",
              click: () => {
                void shell.openPath(app.getPath("userData"));
              },
            },
            { type: "separator" },
            { role: "quit" },
          ],
        },
        { role: "editMenu" },
        {
          label: "Navigate",
          submenu: [
            {
              id: "navigate-back",
              label: "Back",
              accelerator: process.platform === "darwin" ? "Command+[" : "Alt+Left",
              click: () => {
                if (!contents.isDestroyed() && contents.navigationHistory.canGoBack())
                  contents.navigationHistory.goBack();
              },
            },
            {
              id: "navigate-forward",
              label: "Forward",
              accelerator: process.platform === "darwin" ? "Command+]" : "Alt+Right",
              click: () => {
                if (!contents.isDestroyed() && contents.navigationHistory.canGoForward())
                  contents.navigationHistory.goForward();
              },
            },
          ],
        },
        { role: "viewMenu" },
        { role: "windowMenu" },
      ]);
      Menu.setApplicationMenu(applicationMenu);
      const updateHistoryMenu = () => {
        if (contents.isDestroyed()) return;
        applicationMenu.getMenuItemById("navigate-back")!.enabled =
          contents.navigationHistory.canGoBack();
        applicationMenu.getMenuItemById("navigate-forward")!.enabled =
          contents.navigationHistory.canGoForward();
      };
      contents.on("did-navigate", updateHistoryMenu);
      contents.on("did-navigate-in-page", updateHistoryMenu);
      updateHistoryMenu();
      window.once("ready-to-show", () => {
        if (window && !window.isDestroyed()) window.show();
      });
      await window.loadURL(DESKTOP_URL);
    })
    .catch((error: unknown) => {
      if (!quitting)
        dialog.showErrorBox(
          "Tillpool could not start",
          error instanceof Error ? error.message : "Local storage could not be opened.",
        );
      app.quit();
    });
}
