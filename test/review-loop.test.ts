import { test } from "node:test";
import assert from "node:assert/strict";
import {
  importRowResolved,
  nextUnresolvedRow,
  reviewPositions,
  reviewListStates,
} from "../src/web/review-loop.js";

test("next import review wraps, skips staged choices and never treats them as saved", () => {
  const rows = ["linked", "conflict", "posted", "rejected", "duplicate", "skipped", "pending"].map(
    (kind, index) => ({ row: { index }, status: { kind } }),
  );
  assert.equal(nextUnresolvedRow(rows, [], null), 1);
  assert.equal(nextUnresolvedRow(rows, [3], 1), 4);
  assert.equal(nextUnresolvedRow(rows, [1], 6), 3);
  assert.equal(nextUnresolvedRow(rows, [1, 3, 4, 6], null), undefined);
  assert.equal(rows.filter(({ status }) => importRowResolved(status.kind)).length, 3);
  assert.equal(nextUnresolvedRow([], [], null), undefined);
  assert.equal(nextUnresolvedRow(rows, [], 26), 1);
});

test("review positions expire, reject corrupt values and keep at most 24 contexts", () => {
  const now = 100_000_000;
  const valid = { key: '["workspace-a","inbox"]', y: 1234, at: now };
  assert.deepEqual(
    reviewPositions(
      [
        valid,
        null,
        { ...valid, y: -1 },
        { ...valid, at: 0 },
        { ...valid, at: now + 1 },
        { ...valid, y: Infinity },
        { ...valid, key: 12 },
      ],
      now,
    ),
    [valid],
  );
  assert.deepEqual(reviewPositions({}, now), []);
  const bounded = reviewPositions(
    Array.from({ length: 40 }, (_, i) => ({ ...valid, key: String(i) })),
    now,
  );
  assert.equal(bounded.length, 24);
  assert.equal(bounded[0]?.key, "16");
  // Workspace identity is part of every key, including identical route/filter inputs.
  const other = { ...valid, key: '["workspace-b","inbox"]', y: 42 };
  assert.equal(
    reviewPositions([valid, other], now).find((entry) => entry.key === valid.key)?.y,
    1234,
  );
});

test("list memory bounds search and expansion and retains only usable scoped state", () => {
  const now = 100_000_000;
  const valid = {
    key: '["workspace-a","new","household"]',
    y: 0,
    at: now,
    search: "synthetic",
    count: 75,
  };
  assert.deepEqual(
    reviewListStates(
      [
        valid,
        { ...valid, search: "x".repeat(501) },
        { ...valid, count: 0 },
        { ...valid, count: 10001 },
        { ...valid, search: undefined },
      ],
      now,
    ),
    [valid],
  );
});
