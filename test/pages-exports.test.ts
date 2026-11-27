import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { test } from "node:test";

test("Pages export links keep imported server document IDs out of request paths", async () => {
  // This isolated test process loads the same compile-time option as the Pages bundle.
  Object.assign(globalThis, { __TILLPOOL_PAGES__: true });
  const { applyCommand, validateState } = await import("../src/shared/domain.js");
  const { buildYearEndPackage } = await import("../src/shared/business-finance.js");
  const original = validateState(
    JSON.parse(await readFile("test/fixtures/current-state.json", "utf8")),
  );
  const state = applyCommand(original, {
    id: "synthetic-intake",
    expectedRevision: original.revision,
    type: "workspace-change",
    payload: {
      kind: "intake",
      value: {
        id: "synthetic-source",
        kind: "other",
        title: "Synthetic source",
        text: "",
        status: "new",
        bookId: "household",
        personId: "",
        transactionIds: [],
        recordedAt: "2026-03-01T00:00:00.000Z",
        documents: [
          {
            id: "synthetic-document",
            storageKey: "synthetic-document",
            name: "synthetic.pdf",
            type: "application/pdf",
            size: 1,
            sha256: "a".repeat(64),
            location: "server",
          },
        ],
      },
    },
  });
  for (const base of [undefined, "https://example.test/tillpool/"]) {
    const result = await buildYearEndPackage(state, 2026, "all", base);
    const row = result.evidence.find((row) => row.sourceId === "synthetic-source");
    assert.ok(row);
    assert.equal(row.link, (base ?? "") + "#?page=inbox&item=synthetic-source");
    assert.equal(row.currentLink, row.link);
    const receipt = result.evidence.find((row) => row.sourceType === "embedded receipt");
    assert.ok(receipt);
    assert.equal(
      receipt.link,
      (base ?? "") + "#?page=transactions&record=" + encodeURIComponent(receipt.recordId),
    );
    assert.equal(receipt.currentLink, receipt.link);
  }
});
