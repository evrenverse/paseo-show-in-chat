import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { MAX_BYTES } from "../shared/contracts.ts";

const MAX_PAGES = 30;
const DPI = 130;
// Pixels on a page's longer edge: at 130 dpi an A0 plan would have 6,000. At 4,000 its small print is still readable.
const MAX_EDGE = 4000;

// A page is as wide as the card; on a wider screen at most its picture's own size. There a click enlarges it, a second
// one takes that back: the small print of a plan is lost when the whole plan fits the screen.
const HEAD = `<!doctype html><meta charset="utf-8"><style>
body{margin:0;background:#ddd;font:14px sans-serif;text-align:center}
button{display:block;width:100%;padding:0;border:0;background:none}
button+button{margin-top:8px}
img{display:block;margin:auto;max-width:100%;min-width:min(100%,900px)}
@media(min-width:901px){button{cursor:zoom-in}.large{max-width:none;min-width:100%}}
/* A card less than 900 high shows its whole page. A scrollbar there would narrow the page, and with it the card's height, and so stay for good. */
@media(max-width:900px) and (max-height:899px){html{scrollbar-width:none}}
</style><script>
// The point under the pointer stays where it is.
onclick = (event) => {
  const picture = event.target.closest("button")?.firstChild;
  if (!picture) return;
  const from = picture.getBoundingClientRect();
  picture.classList.toggle("large");
  const to = picture.getBoundingClientRect();
  scrollBy(to.x + ((event.clientX - from.x) * to.width) / from.width - event.clientX, to.y + ((event.clientY - from.y) * to.height) / from.height - event.clientY);
};
</script>`;

/** Why a PDF cannot be shown, in words for the card and the agent. */
export class PdfError extends Error {}

const run = promisify(execFile);

/**
 * A page with the PDF's first pages as pictures, one below the other; it ends with "30 of 221 pages" when some are
 * missing. `real` is an absolute path, so no file name can be read as an option.
 */
export async function pdfPage(real: string, timeout = 20_000): Promise<string> {
  const deadline = Date.now() + timeout;
  // 0 would mean no timeout.
  const limits = () => ({ timeout: Math.max(1, deadline - Date.now()), killSignal: "SIGKILL" }) as const;
  const { stdout } = await run("pdfinfo", ["-f", "1", "-l", String(MAX_PAGES), real], limits()).catch((error: unknown) => {
    throw new PdfError(reason(error), { cause: error });
  });
  const total = Number(/^Pages:\s+(\d+)/m.exec(stdout)?.[1]);
  const large = [...stdout.matchAll(/^Page\s+\d+ size:\s+(\S+) x (\S+) pts/gm)].map(([, width, height]) => (Math.max(Number(width), Number(height)) / 72) * DPI > MAX_EDGE);

  const folder = await mkdtemp(path.join(tmpdir(), "show-in-chat-"));
  try {
    let failure: unknown;
    // One run per stretch of pages at the same scale: starting one per page takes four times as long.
    for (let first = 0, next = 0; first < large.length && !failure; first = next) {
      while (next < large.length && large[next] === large[first]) next++;
      const scale = large[first] ? ["-scale-to", String(MAX_EDGE)] : ["-r", String(DPI)];
      const pages = ["-f", String(first + 1), "-l", String(next)];
      await run("pdftoppm", ["-q", "-jpeg", "-cropbox", ...scale, ...pages, real, path.join(folder, "page")], limits()).catch((error: unknown) => (failure = error));
    }
    const files = (await readdir(folder)).sort();
    // The page it was stopped at is cut off.
    if (timedOut(failure)) files.pop();
    if (!files.length) throw new PdfError(reason(failure), { cause: failure });

    let html = HEAD;
    let shown = 0;
    for (const file of files) {
      const picture = `<button><img alt="Page ${shown + 1}" src="data:image/jpeg;base64,${(await readFile(path.join(folder, file))).toString("base64")}"></button>`;
      // 100 for the last line. A first page past the cap stays: its card then says that it is too large.
      if (shown && html.length + picture.length + 100 > MAX_BYTES) break;
      html += picture;
      shown++;
    }
    return shown < total ? `${html}<p>${shown} of ${total} pages</p>` : html;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

const timedOut = (error: unknown): boolean => (error as { killed?: boolean } | undefined)?.killed === true;

function reason(error: unknown): string {
  if (timedOut(error)) return "The PDF takes too long to turn into pictures.";
  const { code, stderr } = (error ?? {}) as { code?: unknown; stderr?: string };
  if (code === "ENOENT") return "Showing a PDF needs Poppler (pdftoppm), which is not installed on the computer that runs Paseo's daemon.";
  if (stderr?.includes("Incorrect password")) return "The PDF is protected with a password.";
  return "The PDF is damaged or unreadable.";
}
