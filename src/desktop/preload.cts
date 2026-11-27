// Sandboxed preloads support CommonJS and only Electron's limited built-in modules.
const { contextBridge, ipcRenderer } = require("electron") as typeof import("electron");
contextBridge.exposeInMainWorld(
  "tillpoolDesktop",
  Object.freeze({
    createFile: async (name: string) => {
      const token: string | null = await ipcRenderer.invoke("export:open", name);
      if (!token) throw new Error("Export cancelled.");
      let closed = false;
      return Object.freeze({
        write: async (bytes: Uint8Array) => {
          if (closed || !(bytes instanceof Uint8Array)) throw new Error("Export is not open.");
          for (let offset = 0; offset < bytes.length; offset += 1024 * 1024)
            await ipcRenderer.invoke(
              "export:write",
              token,
              bytes.slice(offset, offset + 1024 * 1024),
            );
        },
        close: async () => {
          if (!closed) {
            await ipcRenderer.invoke("export:close", token);
            closed = true;
          }
        },
        abort: async () => {
          if (!closed) {
            await ipcRenderer.invoke("export:abort", token);
            closed = true;
          }
        },
      });
    },
  }),
);
