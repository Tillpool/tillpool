import { test } from "node:test";
import assert from "node:assert/strict";
import { backupFreshness } from "../src/shared/backup-freshness.js";

test("backup freshness distinguishes missing, due, recent and invalid clocks", () => {
  const now = Date.parse("2026-10-30T12:00:00Z");
  assert.match(backupFreshness(null, 24, now), /No successful/);
  assert.match(backupFreshness("2026-10-29T12:00:00Z", 24, now), /overdue/);
  assert.match(backupFreshness("2026-10-30T11:00:00Z", 24, now), /Within.*newer edits/);
  for (const date of ["broken", "2026-10-31T00:00:00Z"])
    assert.match(backupFreshness(date, 24, now), /clock/);
});
