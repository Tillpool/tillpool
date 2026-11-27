import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { sendJobMessage } from "../src/server/job-process.js";

test("utility workers wait for matching final-result acknowledgement and remove their listener", () => {
  const original = Object.getOwnPropertyDescriptor(process, "parentPort");
  const parent = new EventEmitter();
  const posted: { type: string; id: string; value: unknown }[] = [];
  Object.assign(parent, { postMessage: (value: (typeof posted)[number]) => posted.push(value) });
  Object.defineProperty(process, "parentPort", { configurable: true, value: parent });
  let exited = false;
  try {
    sendJobMessage({ result: "synthetic reading" }, () => {
      exited = true;
    });
    assert.equal(exited, false);
    assert.equal(posted.length, 1);
    assert.equal(posted[0]!.type, "job-final");
    assert.deepEqual(posted[0]!.value, { result: "synthetic reading" });
    parent.emit("message", { data: { type: "job-final-ack", id: "unrelated" } });
    assert.equal(exited, false);
    parent.emit("message", { data: { type: "cancel" } });
    assert.equal(exited, false);
    parent.emit("message", { data: { type: "job-final-ack", id: posted[0]!.id } });
    assert.equal(exited, true);
    assert.equal(parent.listenerCount("message"), 0);
  } finally {
    // Always release the acknowledgement deadline, including when an assertion fails.
    parent.emit("message", { data: { type: "job-final-ack", id: posted[0]?.id } });
    if (original) Object.defineProperty(process, "parentPort", original);
    else Reflect.deleteProperty(process, "parentPort");
  }
});

test("a failed utility result send removes its acknowledgement listener", () => {
  const original = Object.getOwnPropertyDescriptor(process, "parentPort");
  const parent = new EventEmitter();
  Object.assign(parent, {
    postMessage() {
      throw new Error("Synthetic closed transport");
    },
  });
  Object.defineProperty(process, "parentPort", { configurable: true, value: parent });
  try {
    assert.throws(() => sendJobMessage({ result: "synthetic" }, () => {}), /closed transport/);
    assert.equal(parent.listenerCount("message"), 0);
  } finally {
    if (original) Object.defineProperty(process, "parentPort", original);
    else Reflect.deleteProperty(process, "parentPort");
  }
});
