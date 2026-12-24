import { FusesPlugin } from "@electron-forge/plugin-fuses";
import { FuseV1Options, FuseVersion } from "@electron/fuses";
import { resolve } from "node:path";
import { MakerZIP } from "@electron-forge/maker-zip";
import { restrictLinuxPackagePermissions } from "./scripts/desktop-permissions.mjs";

const signed = process.env.TILLPOOL_SIGN === "true";
const required = (name) => {
  if (!process.env[name]) throw new Error(`Signed build requires ${name}.`);
  return process.env[name];
};
const signing = !signed
  ? {}
  : process.platform === "darwin"
    ? {
        osxSign: {
          identity: required("MAC_SIGN_IDENTITY"),
          keychain: required("MAC_SIGN_KEYCHAIN"),
          continueOnError: false,
          optionsForFile: () => ({
            hardenedRuntime: true,
            entitlements: resolve("resources/desktop/entitlements.plist"),
          }),
        },
        osxNotarize: {
          appleApiKey: required("MAC_NOTARY_KEY_PATH"),
          appleApiKeyId: required("MAC_NOTARY_KEY_ID"),
          appleApiIssuer: required("MAC_NOTARY_ISSUER"),
        },
      }
    : process.platform === "win32"
      ? {
          windowsSign: {
            certificateFile: required("WINDOWS_CERT_PATH"),
            certificatePassword: required("WINDOWS_CERT_PASSWORD"),
          },
        }
      : {};
export default {
  hooks: {
    postPackage: async (_config, { platform, outputPaths }) => {
      if (platform === "linux")
        for (const directory of outputPaths) await restrictLinuxPackagePermissions(directory);
    },
  },
  packagerConfig: {
    name: "Tillpool",
    executableName: "Tillpool",
    appBundleId: "io.github.bluehexagons.tillpool",
    appCategoryType: "public.app-category.finance",
    icon: "build/desktop-icons/Tillpool",
    asar: {
      unpack: "**/*.{node,dll,dylib,so}",
      // Windows canvas needs its ICU data beside the native library on the real filesystem.
      unpackDir: "node_modules/@napi-rs/canvas-*",
    },
    prune: true,
    // Explicit allowlist: household data, local operator notes and source never enter a package.
    ignore: (path) =>
      path !== "" &&
      !/^\/(?:package\.json$|node_modules(?:\/|$)|build(?:$|\/src(?:$|\/(?:desktop|server|shared)(?:\/|$)))|dist(?:$|\/desktop(?:\/|$)))/.test(
        path.replaceAll("\\", "/"),
      ),
    ...signing,
  },
  rebuildConfig: {},
  makers: [new MakerZIP({}, ["darwin", "win32", "linux"])],
  plugins: [
    new FusesPlugin({
      version: FuseVersion.V1,
      strictlyRequireAllFuses: true,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
      // Stock Electron ships the shared snapshot; a browser-specific one requires a custom build.
      [FuseV1Options.LoadBrowserProcessSpecificV8Snapshot]: false,
      [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
      [FuseV1Options.WasmTrapHandlers]: true,
    }),
  ],
};
