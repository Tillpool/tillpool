import { createCanvas, loadImage } from "@napi-rs/canvas";
import { mkdir, readFile, writeFile } from "node:fs/promises";
const root = "build/desktop-icons/Tillpool";
await mkdir("build/desktop-icons", { recursive: true });
const logo = await loadImage(await readFile("assets/icon.svg"));
function png(size) {
  const canvas = createCanvas(size, size);
  const context = canvas.getContext("2d");
  context.drawImage(logo, 0, 0, size, size);
  return canvas.toBuffer("image/png");
}
const applicationIcon = png(512);
await writeFile(`${root}.png`, applicationIcon);
await writeFile("dist/desktop/desktop-icon.png", applicationIcon);
const small = png(256),
  ico = Buffer.alloc(22);
ico.writeUInt16LE(1, 2);
ico.writeUInt16LE(1, 4);
ico.writeUInt16LE(1, 10);
ico.writeUInt16LE(32, 12);
ico.writeUInt32LE(small.length, 14);
ico.writeUInt32LE(22, 18);
await writeFile(`${root}.ico`, Buffer.concat([ico, small]));
const chunks = [
  ["ic08", 256],
  ["ic09", 512],
  ["ic10", 1024],
].map(([type, size]) => {
  const data = png(size),
    header = Buffer.alloc(8);
  header.write(type);
  header.writeUInt32BE(data.length + 8, 4);
  return Buffer.concat([header, data]);
});
const header = Buffer.alloc(8);
header.write("icns");
header.writeUInt32BE(
  chunks.reduce((n, chunk) => n + chunk.length, 8),
  4,
);
await writeFile(`${root}.icns`, Buffer.concat([header, ...chunks]));
