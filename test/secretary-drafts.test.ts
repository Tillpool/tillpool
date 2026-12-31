import assert from "node:assert/strict";
import { test } from "node:test";
import {
  emptySecretaryTaskDraft,
  parseSecretaryTaskDraft,
  parseSecretaryReply,
  secretaryDraftScope,
  secretaryDeliveryTiming,
} from "../src/web/secretary-draft-store.js";

test("saved task drafts retain exact input, scope, grants and retry identity without executing work", () => {
  const draft = emptySecretaryTaskDraft();
  draft.request = {
    ...draft.request,
    instructions: "  Review synthetic records.\n",
    bookId: "household",
    matchText: "synthetic",
    allowVoid: true,
    permissionMode: "manual",
  };
  draft.choice = "manual";
  draft.requestId = "stable-submission";
  assert.deepEqual(parseSecretaryTaskDraft(JSON.parse(JSON.stringify(draft))), draft);
  const reused = parseSecretaryTaskDraft({
    ...draft,
    request: { ...draft.request, requestId: "historical-request" },
  });
  assert.equal(reused.request.requestId, undefined);
  assert.equal(reused.requestId, "stable-submission");
  draft.submitted = true;
  assert.equal(parseSecretaryTaskDraft(draft).submitted, true);
  assert.equal(parseSecretaryTaskDraft(emptySecretaryTaskDraft()).request.instructions, "");
  assert.equal(parseSecretaryReply("  Keep this reply.\n"), "  Keep this reply.\n");
});

test("review delivery drafts preserve unfinished fields while dispatch requires a valid schedule", () => {
  const draft = {
    ...emptySecretaryTaskDraft(),
    delivery: {
      mode: "repeat" as const,
      at: "",
      frequency: "monthly" as const,
      startDate: "",
      time: "",
      timeZone: "",
      day: "",
    },
  };
  assert.deepEqual(parseSecretaryTaskDraft(JSON.parse(JSON.stringify(draft))), draft);
  assert.throws(() => secretaryDeliveryTiming(draft.delivery));
  const ready = {
    ...draft.delivery,
    startDate: "2026-11-03",
    time: "09:00",
    timeZone: "America/Chicago",
    day: "31",
  };
  assert.deepEqual(secretaryDeliveryTiming(ready), {
    kind: "repeat",
    frequency: "monthly",
    startDate: "2026-11-03",
    time: "09:00",
    timeZone: "America/Chicago",
    day: 31,
  });
  const submitted = {
    ...draft,
    delivery: { ...ready, mode: "once" as const, at: "2026-11-03T09:00" },
    requestId: "saved-timing",
    submittedTiming: { kind: "once" as const, at: "2026-11-03T15:00:00.000Z" },
  };
  assert.deepEqual(
    parseSecretaryTaskDraft(JSON.parse(JSON.stringify(submitted))),
    submitted,
    "A lost-response retry retains its original absolute time across a browser time-zone change.",
  );
  const previous = process.env.TZ;
  try {
    process.env.TZ = "America/Chicago";
    assert.throws(
      () => secretaryDeliveryTiming({ ...submitted.delivery, at: "2027-03-14T02:30" }),
      /does not exist/,
    );
    assert.deepEqual(secretaryDeliveryTiming({ ...submitted.delivery, at: "2026-11-01T01:30" }), {
      kind: "once",
      at: "2026-11-01T06:30:00.000Z",
      timeZone: "America/Chicago",
    });
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
  assert.throws(() => secretaryDeliveryTiming({ ...ready, frequency: "weekly", day: "" }));
  assert.throws(() => secretaryDeliveryTiming({ ...ready, mode: "once", at: "2026-02-30T09:00" }));
  assert.throws(() =>
    parseSecretaryTaskDraft({ ...draft, delivery: { ...ready, timeZone: "x".repeat(101) } }),
  );
});

test("drafts reject malformed saved input and isolate browser/service and restored workspace slots", () => {
  for (const raw of [
    null,
    [],
    {},
    { ...emptySecretaryTaskDraft(), choice: "execute" },
    { ...emptySecretaryTaskDraft(), requestId: "not a safe id" },
    {
      ...emptySecretaryTaskDraft(),
      request: { ...emptySecretaryTaskDraft().request, instructions: "x".repeat(10001) },
    },
    {
      ...emptySecretaryTaskDraft(),
      request: { ...emptySecretaryTaskDraft().request, instructions: "Test", allowVoid: "yes" },
    },
  ])
    assert.throws(() => parseSecretaryTaskDraft(raw));
  assert.throws(() => parseSecretaryReply("x".repeat(10001)));
  assert.throws(() => parseSecretaryReply({ text: "untrusted" }));
  assert.notEqual(secretaryDraftScope(true, "same-slot"), secretaryDraftScope(false, "same-slot"));
  assert.notEqual(secretaryDraftScope(false, "original"), secretaryDraftScope(false, "restored"));
  assert.throws(() => secretaryDraftScope(false, "invalid slot"));
});
