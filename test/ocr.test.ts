import { test } from "node:test";
import assert from "node:assert/strict";
import { receiptImage, mixedPdf } from "./support/ocr-fixtures.js";
import { analyzeDocument } from "../src/server/document-analysis.js";
import { analyzeDocumentInThread } from "../src/server/document-analysis-process.js";
import { imageDimensions } from "../src/shared/extraction.js";
import type { DocumentRef } from "../src/shared/workspace.js";
function ref(blob: Blob, type: string): DocumentRef {
  return {
    id: "synthetic",
    name: type === "application/pdf" ? "synthetic.pdf" : "synthetic.png",
    type,
    size: blob.size,
    sha256: "",
    storageKey: "synthetic",
    location: "server",
  };
}

test("bundled English OCR reads a real synthetic image and a mixed text/scanned PDF with page provenance", async () => {
  const image = new Blob([Uint8Array.from(receiptImage().toBuffer("image/png"))]);
  const progress: string[] = [];
  const result = await analyzeDocument(ref(image, "image/png"), image, {
    progress: (p) => progress.push(p.stage),
  });
  assert.equal(result.method, "ocr");
  assert.match(result.text, /Merchant: Acme Supplies/);
  assert.match(result.text, /Total: \$42\.00/);
  assert(progress.includes("Recognizing text"));
  const pdf = mixedPdf(),
    extracted = await analyzeDocument(ref(pdf, "application/pdf"), pdf);
  assert.equal(extracted.method, "ocr");
  assert.deepEqual(
    extracted.pages?.map((p) => p.method),
    ["pdf", "ocr"],
  );
  assert.equal(extracted.text.split("\f").length, 2);
  assert.match(extracted.text.split("\f")[0]!, /Text Store/);
  assert.match(extracted.text.split("\f")[1]!, /Total: \$42\.00/);
  assert(extracted.warnings.some((w) => w.startsWith("Page 2:")));
});
test("reading rejects excessive image dimensions before decoding and respects cancellation", async () => {
  const image = receiptImage().toBuffer("image/png");
  image.writeUInt32BE(100000, 16);
  assert.equal(imageDimensions(image).width, 100000);
  const blob = new Blob([Uint8Array.from(image)]),
    result = await analyzeDocument(ref(blob, "image/png"), blob);
  assert.equal(result.method, "unavailable");
  assert.match(result.warnings.join(" "), /12 million pixels/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    analyzeDocument(ref(blob, "image/png"), blob, { signal: controller.signal }),
    /abort/i,
  );
  const invalid = new Blob(["not an image"]),
    failed = await analyzeDocument(ref(invalid, "image/png"), invalid);
  assert.equal(failed.method, "unavailable");
  assert.match(failed.warnings.join(" "), /valid PNG or JPEG/);
});

test("the private PDF thread retains text/OCR provenance and progress without changing its input", async () => {
  const pdf = mixedPdf();
  const reference = ref(pdf, "application/pdf");
  const original = await pdf.arrayBuffer();
  const progress: string[] = [];
  const result = await analyzeDocumentInThread(reference, pdf, {
    progress: (p) => progress.push(p.stage),
  });
  assert.deepEqual(
    result.pages?.map((p) => p.method),
    ["pdf", "ocr"],
  );
  assert.match(result.text.split("\f")[0]!, /Total: \$12\.00/);
  assert.match(result.text.split("\f")[1]!, /Total: \$42\.00/);
  assert(progress.includes("Recognizing text"));
  assert.deepEqual(await pdf.arrayBuffer(), original);
});

test("the private PDF thread stops during reading and rejects oversized or already cancelled inputs", async () => {
  const pdf = mixedPdf();
  const reference = ref(pdf, "application/pdf");
  const controller = new AbortController();
  let progressed = false;
  await assert.rejects(
    analyzeDocumentInThread(reference, pdf, {
      signal: controller.signal,
      progress: () => {
        progressed = true;
        controller.abort();
      },
    }),
    { name: "AbortError" },
  );
  assert.equal(progressed, true);
  await assert.rejects(analyzeDocumentInThread(reference, pdf, { signal: controller.signal }), {
    name: "AbortError",
  });
  await assert.rejects(
    analyzeDocumentInThread({ ...reference, size: 51 * 1024 * 1024 }, pdf),
    /50 MB/,
  );
});
