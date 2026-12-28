import { createHash } from "node:crypto";
import { DatabaseSync, type StatementSync } from "node:sqlite";

export interface Sessions {
  get(token: string): number | undefined;
  set(token: string, expiry: number): void;
  delete(token: string): void;
  purge(now: number): void;
}
export class MemorySessions implements Sessions {
  private values = new Map<string, number>();
  get(token: string) {
    return this.values.get(token);
  }
  set(token: string, expiry: number) {
    this.values.set(token, expiry);
  }
  delete(token: string) {
    this.values.delete(token);
  }
  purge(now: number) {
    for (const [token, expiry] of this.values) if (expiry <= now) this.values.delete(token);
  }
}
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
export class SQLiteSessions implements Sessions {
  private db: DatabaseSync;
  private keyHash: string;
  private stmtGet: StatementSync;
  private stmtSet: StatementSync;
  private stmtDelete: StatementSync;
  private stmtPurge: StatementSync;
  constructor(path: string, accessKey: string) {
    this.keyHash = hash(accessKey);
    this.db = new DatabaseSync(path);
    this.db.exec(
      "PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, expires INTEGER NOT NULL, key_hash TEXT NOT NULL)",
    );
    this.stmtGet = this.db.prepare(
      "SELECT expires FROM sessions WHERE token_hash=? AND key_hash=?",
    );
    this.stmtSet = this.db.prepare(
      "INSERT INTO sessions(token_hash,expires,key_hash) VALUES (?,?,?) ON CONFLICT(token_hash) DO UPDATE SET expires=excluded.expires,key_hash=excluded.key_hash",
    );
    this.stmtDelete = this.db.prepare("DELETE FROM sessions WHERE token_hash=?");
    this.stmtPurge = this.db.prepare("DELETE FROM sessions WHERE expires<=? OR key_hash!=?");
  }
  get(token: string) {
    return (this.stmtGet.get(hash(token), this.keyHash) as { expires: number } | undefined)
      ?.expires;
  }
  set(token: string, expiry: number) {
    this.stmtSet.run(hash(token), expiry, this.keyHash);
  }
  delete(token: string) {
    this.stmtDelete.run(hash(token));
  }
  purge(now: number) {
    this.stmtPurge.run(now, this.keyHash);
  }
  close() {
    this.db.close();
  }
}
