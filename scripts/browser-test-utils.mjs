import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function screenshotDirectory(scenario) {
  const root = process.env.BASALTWATER_VISUAL_EVIDENCE || tmpdir();
  return mkdtemp(join(root, `tillpool-${scenario}-evidence-`));
}

export function readTar(bytes) {
  const files = new Map();
  for (let offset = 0; offset < bytes.length && bytes[offset];) {
    const name = bytes
      .subarray(offset, offset + 100)
      .toString()
      .replace(/\0.*$/, "");
    const size = Number.parseInt(bytes.subarray(offset + 124, offset + 136).toString(), 8);
    assert.equal(files.has(name), false);
    files.set(name, bytes.subarray(offset + 512, offset + 512 + size));
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

export async function downloadBytes(file) {
  const chunks = [];
  for await (const chunk of await file.createReadStream()) chunks.push(chunk);
  return Buffer.concat(chunks);
}

// Standalone function serialized by Playwright into the isolated context.
export async function localWorkspace() {
  const db = await new Promise((resolve, reject) => {
    const r = indexedDB.open("tillpool-v1", 1);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const t = db.transaction(["datasets", "meta"], "readonly");
      let value;
      const active = t.objectStore("meta").get("active");
      active.onsuccess = () => {
        const r = t.objectStore("datasets").get(active.result);
        r.onsuccess = () => {
          value = r.result;
        };
      };
      t.oncomplete = () => resolve(value);
      t.onabort = () => reject(t.error);
    });
  } finally {
    db.close();
  }
}

export async function seedBrowser(page, state) {
  await page.evaluate(async (fixture) => {
    const db = await new Promise((resolve, reject) => {
      const r = indexedDB.open("tillpool-v1", 1);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    await new Promise((resolve, reject) => {
      const t = db.transaction(["datasets", "meta"], "readwrite");
      t.objectStore("datasets").put({ slotId: "synthetic-monthly-slot", state: fixture });
      t.objectStore("meta").put("synthetic-monthly-slot", "active");
      t.oncomplete = resolve;
      t.onabort = () => reject(t.error);
    });
    db.close();
  }, state);
}
