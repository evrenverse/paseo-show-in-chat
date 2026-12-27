import { execFileSync } from "node:child_process";

/** Skips a test that needs Poppler where it is missing. */
export const withPoppler = ((): { skip: string | false } => {
  try {
    execFileSync("pdftoppm", ["-v"], { stdio: "ignore" });
    return { skip: false };
  } catch {
    return { skip: "Poppler (pdftoppm) is not installed" };
  }
})();

export const A4: [number, number] = [595.28, 841.89];

/**
 * A PDF with one blank page per size, in points. `picture` is drawn over every page: gray bytes, `side` pixels wide and
 * high. `locked` asks for a password that nobody knows.
 */
export function tinyPdf(sizes: [number, number][], { picture, locked = false }: { picture?: { side: number; bytes: Buffer }; locked?: boolean } = {}): Buffer {
  const stream = (dictionary: string, bytes: Buffer) =>
    Buffer.concat([Buffer.from(`<< ${dictionary} /Length ${bytes.length} >>\nstream\n`), bytes, Buffer.from("\nendstream")]);
  const { side, bytes } = picture ?? { side: 1, bytes: Buffer.from([255]) };
  const objects: (string | Buffer)[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${sizes.length} /Kids [${sizes.map((_, i) => `${4 + 2 * i} 0 R`).join(" ")}] >>`,
    stream(`/Type /XObject /Subtype /Image /Width ${side} /Height ${side} /ColorSpace /DeviceGray /BitsPerComponent 8`, bytes),
    ...sizes.flatMap(([width, height], i) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /P 3 0 R >> >> /Contents ${5 + 2 * i} 0 R >>`,
      stream("", Buffer.from(`${width} 0 0 ${height} 0 0 cm /P Do`)),
    ]),
  ];
  let file = Buffer.from("%PDF-1.4\n");
  const offsets: number[] = [];
  for (const [i, object] of objects.entries()) {
    offsets.push(file.length);
    file = Buffer.concat([file, Buffer.from(`${i + 1} 0 obj\n`), Buffer.from(object), Buffer.from("\nendobj\n")]);
  }
  const zeros = `<${"0".repeat(64)}>`;
  const encrypt = locked ? ` /ID [${zeros} ${zeros}] /Encrypt << /Filter /Standard /V 1 /R 2 /O ${zeros} /U ${zeros} /P -4 >>` : "";
  const table = offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  const end = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${table}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${encrypt} >>\nstartxref\n${file.length}\n%%EOF\n`;
  return Buffer.concat([file, Buffer.from(end)]);
}
