import { test } from "node:test";
import assert from "node:assert/strict";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist/types/src/display/api.js";
import {
  extractDocument,
  imageDimensions,
  type ExtractionTools,
} from "../src/shared/extraction.js";
import { MAX_ANALYSIS_TEXT } from "../src/shared/document-review.js";

const ref = {
  id: "synthetic-partial",
  storageKey: "synthetic-partial",
  name: "synthetic.pdf",
  type: "application/pdf",
  size: 3,
  sha256: "",
  location: "server" as const,
};

for (const failure of ["load", "text", "render", "ocr"] as const) {
  test(`PDF ${failure} failure on a later page retains complete earlier evidence with a partial-reading warning`, async () => {
    const cleaned: number[] = [];
    let destroyed = false;
    const pdf = {
      numPages: 3,
      loadingTask: {
        destroy: async () => {
          destroyed = true;
        },
      },
      getPage: async (number: number) => {
        assert(number <= 2, "Do not treat unread later pages as complete");
        if (number === 2 && failure === "load") throw new Error("synthetic load failure");
        return {
          getTextContent: async () => {
            if (number === 2 && failure === "text") throw new Error("synthetic text failure");
            return {
              items: [
                { str: number === 1 ? "Merchant: First Store Total: $12.00" : "", hasEOL: false },
              ],
            };
          },
          getViewport: () => ({ width: 100, height: 100 }),
          cleanup: () => {
            cleaned.push(number);
          },
        } as unknown as PDFPageProxy;
      },
    } as unknown as PDFDocumentProxy;
    const tools: ExtractionTools = {
      pdf: async () => pdf,
      render: async () => {
        if (failure === "render") throw new Error("synthetic rendering failure");
        return new Uint8Array();
      },
      recognize: async () => {
        throw new Error("synthetic OCR failure");
      },
    };
    const result = await extractDocument(ref, new Blob(["pdf"]), tools);
    assert.equal(result.text, "Merchant: First Store Total: $12.00");
    assert.equal(result.method, "pdf");
    assert.deepEqual(result.pages, [{ page: 1, method: "pdf", textLength: result.text.length }]);
    assert.match(result.warnings.join(" "), /page 2.*retained.*remaining pages/i);
    assert.deepEqual(cleaned, failure === "load" ? [1] : [1, 2]);
    assert.equal(destroyed, true);
  });
}

test("first-page failure remains unavailable and cancellation never publishes partial evidence", async () => {
  for (const cancel of [false, true]) {
    const controller = new AbortController();
    let destroyed = false;
    const pdf = {
      numPages: 2,
      loadingTask: {
        destroy: async () => {
          destroyed = true;
        },
      },
      getPage: async (number: number) => {
        if (!cancel || number === 2) {
          if (cancel) controller.abort();
          throw new Error("synthetic failure");
        }
        return {
          getTextContent: async () => ({
            items: [{ str: "First page readable evidence", hasEOL: false }],
          }),
          cleanup: () => {},
        } as unknown as PDFPageProxy;
      },
    } as unknown as PDFDocumentProxy;
    const tools: ExtractionTools = {
      pdf: async () => pdf,
      render: async () => new Uint8Array(),
      recognize: async () => "",
    };
    const reading = extractDocument(ref, new Blob(["pdf"]), tools, { signal: controller.signal });
    if (cancel) await assert.rejects(reading, { name: "AbortError" });
    else {
      const result = await reading;
      assert.equal(result.method, "unavailable");
      assert.equal(result.text, "");
      assert.deepEqual(result.pages, []);
      assert.match(result.warnings.join(" "), /Could not read/);
    }
    assert.equal(destroyed, true);
  }
});

test("partial PDF evidence retains OCR method and page boundaries across completed pages", async () => {
  const pdf = {
    numPages: 3,
    loadingTask: { destroy: async () => {} },
    getPage: async (number: number) => {
      if (number === 3) throw new Error("synthetic unreadable final page");
      return {
        getTextContent: async () => ({
          items: [{ str: number === 1 ? "Merchant: First Store" : "", hasEOL: false }],
        }),
        getViewport: () => ({ width: 100, height: 100 }),
        cleanup: () => {},
      } as unknown as PDFPageProxy;
    },
  } as unknown as PDFDocumentProxy;
  const result = await extractDocument(ref, new Blob(["pdf"]), {
    pdf: async () => pdf,
    render: async () => new Uint8Array(),
    recognize: async () => "Merchant: Scanned Store Total: $42.00",
  });
  assert.equal(result.method, "ocr");
  assert.equal(result.text, "Merchant: First Store\fMerchant: Scanned Store Total: $42.00");
  assert.deepEqual(
    result.pages?.map((p) => [p.page, p.method, p.textLength]),
    [
      [1, "pdf", 21],
      [2, "ocr", 37],
    ],
  );
  assert.match(result.warnings.join(" "), /page 3.*retained.*remaining pages/i);
});

test("JPEG dimension inspection rejects truncated fill bytes cleanly and skips standalone markers", () => {
  assert.throws(
    () => imageDimensions(new Uint8Array([0xff, 0xd8, 0xff, 0xff, 0xff, 0xff, 0xff])),
    /valid PNG or JPEG/,
  );
  // SOI, standalone RST0 (0xd0), SOF0 with 320x240 dimensions
  const jpeg = new Uint8Array([
    0xff, 0xd8, 0xff, 0xd0, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0xf0, 0x01, 0x40, 0x01, 0x01, 0x11,
    0x00,
  ]);
  assert.deepEqual(imageDimensions(jpeg), { width: 320, height: 240 });
});

test("PDF extraction enforces rendered pixel bounds after Math.ceil and stops cleanly at exact text budget", async () => {
  const hugeSubpixelPdf = {
    numPages: 1,
    loadingTask: { destroy: async () => {} },
    getPage: async () =>
      ({
        getTextContent: async () => ({ items: [] }),
        getViewport: () => ({ width: 0.001, height: 1_000_000_000 }),
        cleanup: () => {},
      }) as unknown as PDFPageProxy,
  } as unknown as PDFDocumentProxy;
  let rendered = false;
  const hugeResult = await extractDocument(ref, new Blob(["pdf"]), {
    pdf: async () => hugeSubpixelPdf,
    render: async () => {
      rendered = true;
      return new Uint8Array();
    },
    recognize: async () => "",
  });
  assert.equal(rendered, false);
  assert.equal(hugeResult.method, "unavailable");
  assert.match(hugeResult.warnings.join(" "), /exceed the reading limit/);

  let fetchedPage2 = false;
  const exactBudgetPdf = {
    numPages: 2,
    loadingTask: { destroy: async () => {} },
    getPage: async (number: number) => {
      if (number === 2) fetchedPage2 = true;
      return {
        getTextContent: async () => ({
          items: [{ str: "A".repeat(MAX_ANALYSIS_TEXT), hasEOL: false }],
        }),
        getViewport: () => ({ width: 100, height: 100 }),
        cleanup: () => {},
      } as unknown as PDFPageProxy;
    },
  } as unknown as PDFDocumentProxy;
  const exact = await extractDocument(ref, new Blob(["pdf"]), {
    pdf: async () => exactBudgetPdf,
    render: async () => new Uint8Array(),
    recognize: async () => "",
  });
  assert.equal(exact.text.length, MAX_ANALYSIS_TEXT);
  assert.equal(fetchedPage2, false);
  assert.equal(exact.pages?.length, 1);
  assert.match(exact.warnings.join(" "), /50,000 characters/);
});
