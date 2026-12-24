import { mkdir, cp, rm, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
const root = process.argv[2];
const versions = Object.fromEntries(
  await Promise.all(
    ["tesseract.js", "tesseract.js-core", "@tesseract.js-data/eng", "pdfjs-dist"].map(
      async (name) => [
        name,
        JSON.parse(await readFile(join("node_modules", name, "package.json"), "utf8")).version,
      ],
    ),
  ),
);
const destination = join(root, "ocr");
await rm(destination, { recursive: true, force: true });
await mkdir(destination, { recursive: true });
for (const [source, name] of [
  ["tesseract.js/dist/worker.min.js", "worker.min.js"],
  ["tesseract.js/dist/worker.min.js.LICENSE.txt", "worker.min.js.LICENSE.txt"],
  ["tesseract.js/LICENSE.md", "TESSERACT_LICENSE.txt"],
  ["tesseract.js-core/LICENSE", "CORE_AND_TRAINED_DATA_LICENSE.txt"],
  ["pdfjs-dist/LICENSE", "PDFJS_LICENSE.txt"],
  ["tesseract.js-core/tesseract-core-lstm.wasm.js", "tesseract-core-lstm.wasm.js"],
  ["@tesseract.js-data/eng/4.0.0/eng.traineddata.gz", "eng.traineddata.gz"],
  ["pdfjs-dist/cmaps", "cmaps"],
  ["pdfjs-dist/wasm", "wasm"],
  ["pdfjs-dist/iccs", "iccs"],
  ["pdfjs-dist/standard_fonts", "standard_fonts"],
])
  await cp(join("node_modules", source), join(destination, name), { recursive: true });

await writeFile(
  join(destination, "THIRD_PARTY_NOTICES.txt"),
  `Tesseract.js ${versions["tesseract.js"]} and Tesseract.js-core ${versions["tesseract.js-core"]}: Apache-2.0.
https://github.com/naptha/tesseract.js
https://github.com/naptha/tesseract.js-core
English trained data from @tesseract.js-data/eng ${versions["@tesseract.js-data/eng"]}: upstream naptha/tessdata Apache-2.0 (npm wrapper declares MIT).
https://github.com/naptha/tessdata
PDF.js ${versions["pdfjs-dist"]}: Apache-2.0. Font licenses are included in standard_fonts/.
https://github.com/mozilla/pdf.js
Bundled worker third-party notices: worker.min.js.LICENSE.txt.
`,
);
