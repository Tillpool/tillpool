import { createCanvas } from "@napi-rs/canvas";
export function receiptImage() {
  const canvas = createCanvas(1200, 500),
    context = canvas.getContext("2d");
  context.fillStyle = "white";
  context.fillRect(0, 0, 1200, 500);
  context.fillStyle = "black";
  context.font = "48px sans-serif";
  context.fillText("Merchant: Acme Supplies", 40, 80);
  context.fillText("Date: 2026-10-19", 40, 170);
  context.fillText("Total: $42.00", 40, 270);
  return canvas;
}
export function mixedPdf(): Blob {
  const image = receiptImage().toBuffer("image/jpeg");
  const text = "BT /F1 18 Tf 30 200 Td (Merchant: Text Store) Tj 0 -30 Td (Total: $12.00) Tj ET",
    scan = "q 600 0 0 250 0 0 cm /Im0 Do Q";
  const objects = [
    Buffer.from("<< /Type /Catalog /Pages 2 0 R >>"),
    Buffer.from("<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>"),
    Buffer.from(
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 250] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>",
    ),
    Buffer.from(
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 250] /Resources << /XObject << /Im0 8 0 R >> >> /Contents 7 0 R >>",
    ),
    Buffer.from("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"),
    Buffer.from(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`),
    Buffer.from(`<< /Length ${scan.length} >>\nstream\n${scan}\nendstream`),
    Buffer.concat([
      Buffer.from(
        `<< /Type /XObject /Subtype /Image /Width 1200 /Height 500 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.length} >>\nstream\n`,
      ),
      image,
      Buffer.from("\nendstream"),
    ]),
  ];
  const chunks = [Buffer.from("%PDF-1.4\n")],
    offsets = [0];
  let size = chunks[0]!.length;
  for (const [index, object] of objects.entries()) {
    offsets.push(size);
    const chunk = Buffer.concat([
      Buffer.from(`${index + 1} 0 obj\n`),
      object,
      Buffer.from("\nendobj\n"),
    ]);
    chunks.push(chunk);
    size += chunk.length;
  }
  chunks.push(
    Buffer.from(
      `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets
        .slice(1)
        .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
        .join(
          "",
        )}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${size}\n%%EOF`,
    ),
  );
  return new Blob(chunks.map((chunk) => Uint8Array.from(chunk)));
}
