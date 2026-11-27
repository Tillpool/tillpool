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
import { isAbsolute, join } from "node:path";
import { mkdirSync } from "node:fs";
import { startDesktopBackend } from "./backend.js";
import { DESKTOP_URL, desktopProxyTarget, externalUrl, isDesktopUrl } from "./security.js";
import { FileExport, exportName } from "./file-export.js";

app.setName(app.isPackaged ? "Tillpool" : "Tillpool Development");
const customData = process.argv
  .find((arg) => arg.startsWith("--tillpool-data="))
  ?.slice("--tillpool-data=".length);
if (customData && !isAbsolute(customData))
  throw new Error("--tillpool-data requires an absolute directory.");
if (customData) {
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
const files = new FileExport();
let quitting = false,
  selecting = false;
function trusted(event: IpcMainInvokeEvent) {
  if (
    !window ||
    event.sender !== window.webContents ||
    event.senderFrame !== window.webContents.mainFrame ||
    !isDesktopUrl(event.senderFrame.url)
  )
    throw new Error("Untrusted export request.");
  return window;
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => {
    if (window?.isMinimized()) window.restore();
    window?.show();
    window?.focus();
  });
  app.on("before-quit", (event) => {
    if (quitting) return;
    event.preventDefault();
    quitting = true;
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
      isolated.protocol.handle("tillpool", async (request) => {
        try {
          const target = desktopProxyTarget(request.url, activeBackend.origin);
          if (target.pathname === "/api/login" || target.pathname === "/api/logout")
            return new Response("Desktop uses local authentication.", { status: 403 });
          const headers = new Headers(request.headers);
          for (const name of [
            "cookie",
            "authorization",
            "host",
            "origin",
            "referer",
            "connection",
            "accept-encoding",
            "x-forwarded-host",
            "x-forwarded-proto",
          ])
            headers.delete(name);
          headers.set("cookie", `tillpool_desktop=${activeBackend.token}`);
          headers.set("origin", activeBackend.origin);
          const options = {
            method: request.method,
            headers,
            body: request.body,
            signal: request.signal,
            redirect: "error",
            duplex: "half",
          } as RequestInit;
          const response = await fetch(target, options);
          const outgoing = new Headers(response.headers);
          for (const name of [
            "set-cookie",
            "connection",
            "keep-alive",
            "transfer-encoding",
            "content-length",
          ])
            outgoing.delete(name);
          return new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers: outgoing,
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
      const openExternal = async (value: string) => {
        const url = externalUrl(value);
        if (!url || !window) return;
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
        if (mainFrame && !inPlace) void files.abort();
      });
      isolated.on("will-download", (event, item, source) => {
        if (source !== contents) {
          event.preventDefault();
          return;
        }
        item.setSaveDialogOptions({
          title: "Save Tillpool file",
          defaultPath: join(app.getPath("downloads"), exportName(item.getFilename())),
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
        if (selecting) throw new Error("A save dialog is already open.");
        selecting = true;
        try {
          const answer = await dialog.showSaveDialog(owner, {
            title: "Save Tillpool export",
            defaultPath: join(app.getPath("downloads"), exportName(name)),
            properties: ["showOverwriteConfirmation"],
          });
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
                if (!isDesktopUrl(contents.getURL())) return;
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
        applicationMenu.getMenuItemById("navigate-back")!.enabled =
          contents.navigationHistory.canGoBack();
        applicationMenu.getMenuItemById("navigate-forward")!.enabled =
          contents.navigationHistory.canGoForward();
      };
      contents.on("did-navigate", updateHistoryMenu);
      contents.on("did-navigate-in-page", updateHistoryMenu);
      updateHistoryMenu();
      window.once("ready-to-show", () => window?.show());
      await window.loadURL(DESKTOP_URL);
    })
    .catch((error: unknown) => {
      dialog.showErrorBox(
        "Tillpool could not start",
        error instanceof Error ? error.message : "Local storage could not be opened.",
      );
      app.quit();
    });
}
