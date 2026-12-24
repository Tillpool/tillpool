import { readFile, writeFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { imageDimensions, MAX_IMAGE_PIXELS } from "../shared/extraction.js";
import { analyzeDocument } from "./document-analysis.js";
import { MAX_ANALYSIS_BYTES } from "../shared/document-review.js";
import type { DocumentRef } from "../shared/workspace.js";
import { jobAbortSignal, sendJobMessage } from "./job-process.js";
const signal = jobAbortSignal();
const [input, output, metadata, operation, settings] = process.argv.slice(2);
try {
  if (!input || !output || !metadata || !settings) throw new Error("Missing media input.");
  const ref = JSON.parse(metadata) as DocumentRef;
  const { quality, maxDimension } = JSON.parse(settings) as {
    quality: number;
    maxDimension: number;
  };
  let result: unknown;
  if (operation === "video") {
    const format = /\.(webm|mkv)$/i.test(ref.name) ? "matroska" : "mov";
    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        "ffmpeg",
        [
          "-nostdin",
          "-xerror",
          "-v",
          "error",
          "-protocol_whitelist",
          "file,pipe",
          "-f",
          format,
          "-i",
          input,
          "-map",
          "0:v:0",
          "-map",
          "0:a?",
          "-vf",
          `scale=w=min(${maxDimension}\\,iw):h=min(${maxDimension}\\,ih):force_original_aspect_ratio=decrease:force_divisible_by=2`,
          "-c:v",
          "libx264",
          "-crf",
          String(Math.round(40 - quality / 5)),
          "-preset",
          "veryfast",
          "-threads",
          "2",
          "-c:a",
          "aac",
          "-b:a",
          "128k",
          "-movflags",
          "+faststart",
          "-f",
          "mp4",
          output,
        ],
        { stdio: "ignore", signal, killSignal: "SIGKILL", windowsHide: true },
      );
      let failure: Error | undefined;
      child.on("error", (error) => {
        failure = error;
      });
      child.on("close", (code) =>
        code === 0 && !failure
          ? resolve()
          : reject(failure ?? new Error("Video processing failed; original retained.")),
      );
    });
    result = { type: "video/mp4", extension: ".mp4" };
  } else {
    if (ref.size > MAX_ANALYSIS_BYTES || (await stat(input)).size > MAX_ANALYSIS_BYTES)
      throw new Error("Image/OCR processing accepts up to 50 MB per original.");
    const bytes = await readFile(input, { signal });
    if (
      bytes.length !== ref.size ||
      createHash("sha256").update(bytes).digest("hex") !== ref.sha256
    )
      throw new Error("Original checksum failed.");
    if (operation === "ocr") {
      result = await analyzeDocument(ref, new Blob([bytes]), {
        signal,
        progress: (p) => sendJobMessage({ progress: p.stage }),
      });
    } else {
      const dimensions = imageDimensions(bytes);
      if (
        !dimensions.width ||
        !dimensions.height ||
        dimensions.width * dimensions.height > MAX_IMAGE_PIXELS
      )
        throw new Error("Image must contain at most 12 million pixels.");
      const image = await loadImage(bytes);
      const ratio = Math.min(1, maxDimension / Math.max(image.width, image.height));
      const canvas = createCanvas(
        Math.max(1, Math.round(image.width * ratio)),
        Math.max(1, Math.round(image.height * ratio)),
      );
      const context = canvas.getContext("2d");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      await writeFile(output, await canvas.encode("jpeg", quality), { flag: "wx", mode: 0o600 });
      result = { type: "image/jpeg", extension: ".jpg" };
    }
  }
  sendJobMessage({ result }, () => process.exit(0));
} catch (error) {
  sendJobMessage(
    { error: error instanceof Error ? error.message : "Media processing failed." },
    () => process.exit(1),
  );
}
