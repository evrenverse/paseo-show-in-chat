import { after, before, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PdfError, pdfPage } from "../server/pdf.ts";
import { MAX_BYTES } from "../shared/contracts.ts";
import { A4, tinyPdf, withPoppler } from "./tiny-pdf.ts";

let tmp = "";
before(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "show-in-chat-pdf-"));
});
after(() => rm(tmp, { recursive: true, force: true }));

function setEnv(t: TestContext, name: "PATH" | "TMPDIR", value: string) {
  const old = process.env[name];
  process.env[name] = value;
  t.after(() => (old === undefined ? delete process.env[name] : (process.env[name] = old)));
}

async function pdf(name: string, content: Buffer | string): Promise<string> {
  const file = path.join(tmp, name);
  await writeFile(file, content);
  return file;
}

const jpegs = (html: string): Buffer[] => [...html.matchAll(/src="data:image\/jpeg;base64,([^"]+)"/g)].map((match) => Buffer.from(match[1]!, "base64"));

/** A JPEG's width and height, from its first frame header. */
function sizeOf(jpeg: Buffer): [number, number] {
  let at = 2;
  while (![0xc0, 0xc1, 0xc2].includes(jpeg[at + 1]!)) at += 2 + jpeg.readUInt16BE(at + 2);
  return [jpeg.readUInt16BE(at + 7), jpeg.readUInt16BE(at + 5)];
}

test("a PDF becomes a page with its pages as pictures at 130 dpi, a large one at most 4000 pixels long", withPoppler, async () => {
  const a0: [number, number] = [3370.39, 2383.94];
  const html = await pdfPage(await pdf("mixed.pdf", tinyPdf([A4, a0, [A4[1], A4[0]]])));
  const [portrait, plan, landscape, ...rest] = jpegs(html).map(sizeOf);
  assert.deepEqual(rest, []);
  const near = (size: [number, number], expected: [number, number]) =>
    assert.ok(size.every((edge, i) => Math.abs(edge - expected[i]!) <= 1), `${size} instead of ${expected}`);
  near(portrait!, [1075, 1520]);
  near(plan!, [4000, 2829]);
  near(landscape!, [1520, 1075]);
  assert.ok(!html.includes("of 3 pages"));
});

test("a PDF with more than 30 pages shows the first 30 and says so", withPoppler, async () => {
  const html = await pdfPage(await pdf("long.pdf", tinyPdf(Array(31).fill([72, 72]))));
  assert.equal(jpegs(html).length, 30);
  assert.match(html, /30 of 31 pages/);
});

test("pages past the snapshot cap are left out, and the page says so", withPoppler, async () => {
  const noise = { side: 2000, bytes: randomBytes(2000 * 2000) };
  const html = await pdfPage(await pdf("noise.pdf", tinyPdf(Array(12).fill([1107, 1107]), { picture: noise })));
  const shown = jpegs(html).length;
  assert.ok(shown > 0 && shown < 12, `${shown} pages`);
  assert.ok(html.length <= MAX_BYTES);
  assert.match(html, new RegExp(`${shown} of 12 pages`));
});

test("a PDF that takes too long shows the pages that were finished", async (t) => {
  const bin = path.join(tmp, "slow");
  await mkdir(bin);
  await writeFile(path.join(bin, "pdfinfo"), `#!/bin/sh\necho "Pages: 3"\nfor i in 1 2 3; do echo "Page    $i size:  595 x 842 pts (A4)"; done\n`, { mode: 0o755 });
  // The last argument is the prefix of the files to write; the second page is cut off.
  await writeFile(path.join(bin, "pdftoppm"), `#!/bin/sh\nfor prefix; do :; done\necho one > "$prefix-1.jpg"\necho tw > "$prefix-2.jpg"\nexec sleep 20\n`, { mode: 0o755 });
  setEnv(t, "PATH", `${bin}:${process.env.PATH}`);
  const html = await pdfPage("/any.pdf", 1000);
  assert.deepEqual(jpegs(html).map(String), ["one\n"]);
  assert.match(html, /1 of 3 pages/);
});

test("a PDF that cannot be shown says why", withPoppler, async () => {
  const whole = tinyPdf([A4]);
  for (const [name, content, reason] of [
    ["locked.pdf", tinyPdf([A4], { locked: true }), /password/],
    ["cut.pdf", whole.subarray(0, 300), /damaged/],
    ["text.pdf", "not a PDF", /damaged/],
  ] as const) {
    const file = await pdf(name, content);
    await assert.rejects(pdfPage(file), (error) => error instanceof PdfError && reason.test(error.message), name);
  }
});

test("without Poppler the reason names it", async (t) => {
  const file = await pdf("one.pdf", tinyPdf([A4]));
  setEnv(t, "PATH", path.join(tmp, "nowhere"));
  await assert.rejects(pdfPage(file), (error) => error instanceof PdfError && /Poppler/.test(error.message));
});

test("no temporary file is left behind", withPoppler, async (t) => {
  const scratch = path.join(tmp, "scratch");
  await mkdir(scratch);
  setEnv(t, "TMPDIR", scratch);
  await pdfPage(await pdf("done.pdf", tinyPdf([A4])));
  await assert.rejects(pdfPage(await pdf("fails.pdf", tinyPdf([A4], { locked: true }))));
  assert.deepEqual(await readdir(scratch), []);
});
