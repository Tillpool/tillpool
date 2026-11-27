import { execFileSync } from "node:child_process";
import { appendFile, mkdir, rm, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { join } from "node:path";

const root = join(process.env.RUNNER_TEMP ?? "", "tillpool-signing");
if (!process.env.RUNNER_TEMP || !process.env.GITHUB_ENV)
  throw new Error("Signing preparation is only supported on a disposable CI runner.");
const required = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`Missing release secret: ${name}`);
  return value;
};
const keychain = join(root, "release.keychain-db");
function security(args) {
  try {
    execFileSync("security", args, { stdio: "pipe" });
  } catch {
    throw new Error("Unable to configure the temporary release keychain.");
  }
}
if (process.argv[2] === "clean") {
  if (process.platform === "darwin") {
    try {
      security(["delete-keychain", keychain]);
    } catch {
      /* It may not have been created. */
    }
  }
  await rm(root, { recursive: true, force: true });
} else {
  await mkdir(root, { recursive: true, mode: 0o700 });
  if (process.platform === "darwin") {
    const certificate = join(root, "certificate.p12"),
      key = join(root, "AuthKey.p8");
    await writeFile(certificate, Buffer.from(required("MAC_CERTIFICATE_BASE64"), "base64"), {
      mode: 0o600,
    });
    await writeFile(key, required("MAC_NOTARY_KEY"), { mode: 0o600 });
    required("MAC_SIGN_IDENTITY");
    required("MAC_NOTARY_KEY_ID");
    required("MAC_NOTARY_ISSUER");
    const password = randomBytes(32).toString("hex");
    security(["create-keychain", "-p", password, keychain]);
    security(["set-keychain-settings", "-lut", "21600", keychain]);
    security(["unlock-keychain", "-p", password, keychain]);
    security([
      "import",
      certificate,
      "-k",
      keychain,
      "-P",
      required("MAC_CERTIFICATE_PASSWORD"),
      "-T",
      "/usr/bin/codesign",
      "-T",
      "/usr/bin/security",
    ]);
    security([
      "set-key-partition-list",
      "-S",
      "apple-tool:,apple:,codesign:",
      "-s",
      "-k",
      password,
      keychain,
    ]);
    await appendFile(
      process.env.GITHUB_ENV,
      `MAC_SIGN_KEYCHAIN=${keychain}\nMAC_NOTARY_KEY_PATH=${key}\n`,
    );
  } else if (process.platform === "win32") {
    const certificate = join(root, "certificate.pfx");
    required("WINDOWS_CERT_PASSWORD");
    await writeFile(certificate, Buffer.from(required("WINDOWS_CERTIFICATE_BASE64"), "base64"), {
      mode: 0o600,
    });
    await appendFile(process.env.GITHUB_ENV, `WINDOWS_CERT_PATH=${certificate}\n`);
  }
}
