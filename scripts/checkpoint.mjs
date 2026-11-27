import { DatabaseSync, backup } from "node:sqlite";
import { mkdirSync, chmodSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { validateState } from "../build/src/shared/domain.js";
import { verifyReceipts } from "../build/src/shared/backup.js";

const directory = resolve(process.argv[2] ?? join(homedir(), ".local/share/tillpool"));
const folder = join(directory, "checkpoints");
mkdirSync(folder, { recursive: true, mode: 0o700 });
chmodSync(folder, 0o700);
const path = join(folder, `ledger-${new Date().toISOString().replace(/[:.]/g, "-")}.sqlite`);
const source = new DatabaseSync(join(directory, "ledger.sqlite"), { readOnly: true });
try {
  await backup(source, path);
  chmodSync(path, 0o600);
  const snapshot = new DatabaseSync(path, { readOnly: true });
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
  source.close();
}
