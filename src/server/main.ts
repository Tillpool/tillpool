import { checkPrivateServiceData } from "./private-directory.js";
import { resolveServiceHost, startService } from "./runtime.js";
import { parseArgs } from "node:util";
import { mkdirSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { resolve, join } from "node:path";
import { homedir } from "node:os";
import { SQLiteSessions } from "./sessions.js";
const { values } = parseArgs({
  options: {
    host: { type: "string", default: "127.0.0.1" },
    port: { type: "string", default: "3000" },
    data: { type: "string", default: join(homedir(), ".local/share/tillpool") },
    "web-root": { type: "string", default: "dist/web" },
    documents: { type: "string" },
    "session-cookie": { type: "string", default: "tillpool_session" },
  },
});
const host = await resolveServiceHost(values.host);
const port = Number(values.port);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid port.");
const data = resolve(values.data);
await checkPrivateServiceData(data, values["web-root"]);
mkdirSync(data, { recursive: true, mode: 0o700 });
chmodSync(data, 0o700);
const keyPath = join(data, "service-key.txt");
try {
  writeFileSync(keyPath, `${randomBytes(32).toString("base64url")}\n`, { flag: "wx", mode: 0o600 });
} catch (e) {
  if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
}
chmodSync(keyPath, 0o600);
const accessKey = readFileSync(keyPath, "utf8").trim();
if (accessKey.length < 40) throw new Error("Service key is invalid.");
const sessions = new SQLiteSessions(join(data, "ledger.sqlite"), accessKey);
const runtime = await startService({
  data,
  accessKey,
  sessions,
  webRoot: values["web-root"],
  host,
  port,
  cookieName: values["session-cookie"],
  documentsDirectory: values.documents,
}).catch((error: unknown) => {
  sessions.close();
  throw error;
});
console.log(
  `Tillpool listening on http://${host === "::1" ? "[::1]" : host}:${port}. Access key: ${keyPath}`,
);
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => {
    void runtime.close().finally(() => {
      sessions.close();
      process.exit(0);
    });
  });
