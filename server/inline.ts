import { readFile } from "node:fs/promises";
import { MAX_BYTES } from "../shared/contracts.ts";
import { kindOf, mimeOf, resolveAllowed } from "./files.ts";

// src and href values (double-, single- or unquoted), and quoted literals starting with ./ or ../ (pages set image
// paths in scripts).
const REF = /\b(src|href)=(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))|(['"])(\.\.?\/[^'"\r\n]*)\5/gi;

export async function inlineImages(html: string, dir: string, roots: readonly string[]): Promise<string> {
  const uris = new Map<string, string | null>();
  let budget = MAX_BYTES - html.length;
  for (const match of html.matchAll(REF)) {
    const value = match[2] ?? match[3] ?? match[4] ?? match[6];
    if (kindOf(value) !== "image" || uris.has(value)) continue;
    const uri = await dataUri(value, dir, roots, budget);
    uris.set(value, uri);
    budget -= uri?.length ?? 0;
  }
  return html.replace(REF, (whole, name, double, single, bare, quote, literal) => {
    const uri = uris.get(double ?? single ?? bare ?? literal);
    // Its own quotes: a single-quoted src can sit inside a double-quoted JS string or event attribute.
    const own = double !== undefined ? '"' : single !== undefined ? "'" : "";
    return !uri ? whole : name ? name + "=" + own + uri + own : quote + uri + quote;
  });
}

async function dataUri(value: string, dir: string, roots: readonly string[], budget: number): Promise<string | null> {
  const file = await resolveAllowed(value, dir, roots);
  if (!file.ok || file.kind !== "image") return null;
  // Past the snapshot cap the page is too large anyway, and its card says so: the image is never read.
  if (Math.ceil(file.size / 3) * 4 > budget) throw new RangeError(`${value} passes the snapshot cap`);
  try {
    return `data:${mimeOf(file.real)};base64,${(await readFile(file.real)).toString("base64")}`;
  } catch {
    return null;
  }
}
