import { DatabaseSync, backup } from "node:sqlite";
import { mkdirSync, chmodSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { validateState } from "../build/src/shared/domain.js";
import { verifyReceipts } from "../build/src/shared/backup.js";

const directory = resolve(process.argv[2] ?? join(homedir(), ".local/share/tillpool"));
const folder = join(directory, "checkpoints");
mkdirSync(folder, { recursive: true, mode: 0o700 });
chmodSync(folder, 0o700);
const stamp = `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomBytes(4).toString("hex")}`;
const staging = join(folder, `.ledger-${stamp}.tmp`);
const path = join(folder, `ledger-${stamp}.sqlite`);
const source = new DatabaseSync(join(directory, "ledger.sqlite"), { readOnly: true });
try {
  await backup(source, staging);
  chmodSync(staging, 0o600);
  const snapshot = new DatabaseSync(staging, { readOnly: true });
  let active;
  try {
    active = snapshot
      .prepare(
        "SELECT d.slot,d.state FROM datasets d JOIN meta m ON m.value=d.slot WHERE m.key='active'",
      )
      .get();
  } finally {
    snapshot.close();
  }
  if (active) await verifyReceipts(validateState(JSON.parse(active.state)));
  renameSync(staging, path);
  const result = {
    checkpoint: path,
    validated: true,
    activeStateHash: active ? createHash("sha256").update(active.state).digest("hex") : null,
  };
  writeFileSync(`${path}.json`, `${JSON.stringify(result, null, 2)}\n`, {
    mode: 0o600,
    flag: "wx",
  });
  console.log(JSON.stringify(result));
} finally {
  rmSync(staging, { force: true });
  source.close();
}
