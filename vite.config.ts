import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

const BUILD_MODES = new Set(["service", "browser", "pages", "desktop"]);

export default defineConfig(({ command, mode }) => {
  if (command === "build" && !BUILD_MODES.has(mode)) {
    throw new Error(
      `Unsupported Vite build mode "${mode}". Expected one of: service, browser, pages, desktop.`,
    );
  }
  return {
    base: "./",
    define: { __TILLPOOL_PAGES__: JSON.stringify(mode === "pages") },
    plugins: [
      {
        name: "release-files",
        generateBundle() {
          for (const fileName of ["icon.svg", "robots.txt"]) {
            this.emitFile({
              type: "asset",
              fileName,
              source: readFileSync(new URL(`./public/${fileName}`, import.meta.url)),
            });
          }
          this.emitFile({
            type: "asset",
            fileName: "assets/TILLPOOL_LICENSE.txt",
            source: readFileSync(new URL("./LICENSE", import.meta.url), "utf8"),
          });
        },
      },
      {
        name: "browser-privacy",
        transformIndexHtml() {
          if (mode !== "pages" && mode !== "browser") return;
          return [
            {
              tag: "meta",
              attrs: { name: "referrer", content: "no-referrer" },
              injectTo: "head-prepend",
            },
            {
              tag: "meta",
              attrs: {
                "http-equiv": "Content-Security-Policy",
                content:
                  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'",
              },
              injectTo: "head-prepend",
            },
          ];
        },
      },
    ],
    build: {
      copyPublicDir: false,
      // Keep React independently cacheable when a Tillpool screen or the ledger changes.
      rolldownOptions: {
        output: {
          chunkFileNames(chunkInfo) {
            if (
              [
                "transactions",
                "accounts",
                "income",
                "expense",
                "reconciliation",
                "media",
                "tax",
              ].includes(chunkInfo.name) &&
              chunkInfo.moduleIds.length > 0 &&
              chunkInfo.moduleIds.every(
                (id) => id.includes("/src/shared/") || id.includes("\\src\\shared\\"),
              )
            )
              return "assets/shared-[name]-[hash].js";
            return "assets/[name]-[hash].js";
          },
          codeSplitting: {
            groups: [
              { name: "react", test: /[/\\]node_modules[/\\](react|react-dom|scheduler)[/\\]/ },
            ],
          },
        },
      },
      license: { fileName: "assets/THIRD_PARTY_LICENSES.md" },
      outDir:
        mode === "pages"
          ? "dist/pages"
          : mode === "desktop"
            ? "dist/desktop"
            : mode === "service"
              ? "dist/web"
              : "dist/static",
      emptyOutDir: true,
      target: "es2022",
    },
    server: {
      host: "127.0.0.1",
      // The dev server can sit behind a proxy. Serve app sources only, so private notes,
      // databases and generated bundles in the checkout stay unreachable.
      fs: { allow: ["index.html", "src", "assets", "node_modules"] },
    },
  };
});
