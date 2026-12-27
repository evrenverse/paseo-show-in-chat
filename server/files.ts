import { execFile } from "node:child_process";
import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

export type FileKind = "html" | "image";
export type Refusal = "not-found" | "not-allowed" | "wrong-type";
export type Resolved = { ok: true; real: string; kind: FileKind; size: number } | { ok: false; error: Refusal };

const MIMES: Record<string, string> = {
  ".html": "text/html",
  ".htm": "text/html",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  // Shown as a page made of its pages (pdf.ts).
  ".pdf": "text/html",
};

export const SHOWN_MIMES: ReadonlySet<string> = new Set(Object.values(MIMES));

export const mimeOf = (file: string): string => MIMES[path.extname(file).toLowerCase()] ?? "application/octet-stream";

export function kindOf(file: string): FileKind | null {
  const mime = MIMES[path.extname(file).toLowerCase()];
  return mime === "text/html" ? "html" : mime ? "image" : null;
}

export const isPdf = (file: string): boolean => path.extname(file).toLowerCase() === ".pdf";

export const allowedRoots = (cwd: string, uid: number): string[] => [cwd, `/tmp/claude-${uid}`];

const git = async (dir: string, ...args: string[]): Promise<string> =>
  (await promisify(execFile)("git", ["-C", dir, ...args], { timeout: 5000 })).stdout;

// The real paths of the worktrees of the repository cwd belongs to, bare ones skipped; none if git fails.
// -z keeps a path with a newline whole, so no prefix of it becomes a root.
export async function worktreeRoots(cwd: string): Promise<string[]> {
  try {
    const own = await realpath((await git(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir")).trim());
    const paths = (await git(cwd, "worktree", "list", "--porcelain", "-z")).split("\0\0").flatMap((record) => {
      const [first = "", ...rest] = record.split("\0");
      return first.startsWith("worktree ") && !rest.includes("bare") ? [first.slice("worktree ".length)] : [];
    });
    // The list comes from .git/worktrees/*/gitdir, which can point at any folder: a path counts only where git
    // itself finds the top of a worktree of cwd's repository.
    const confirmed = await Promise.all(
      paths.map(async (worktree) => {
        try {
          const real = await realpath(worktree);
          const [common = "", top = ""] = (await git(real, "rev-parse", "--path-format=absolute", "--git-common-dir", "--show-toplevel")).split("\n");
          return (await realpath(common)) === own && (await realpath(top)) === real ? real : null;
        } catch {
          return null;
        }
      }),
    );
    return confirmed.filter((real) => real !== null);
  } catch {
    return [];
  }
}

export const insideRoots = (real: string, roots: readonly string[]): boolean =>
  roots.some((root) => real === root || real.startsWith(root + path.sep));

// cwd is where the chat started; the agent may work in another worktree by now and name a path from there. Only a file
// that exactly one root has counts: with more, a guess could show the wrong version.
async function locate(file: string, cwd: string, roots: readonly string[]): Promise<string | null> {
  const from = (dir: string) => realpath(path.resolve(dir, file)).catch(() => null);
  const own = await from(cwd);
  if (own !== null) return own;
  const found = new Set((await Promise.all(roots.map(from))).filter((real) => real !== null));
  return found.size === 1 ? [...found][0]! : null;
}

export async function resolveAllowed(file: string, cwd: string, roots: readonly string[]): Promise<Resolved> {
  const real = await locate(file, cwd, roots);
  if (real === null) return { ok: false, error: "not-found" };
  const kind = kindOf(real);
  if (!kind) return { ok: false, error: "wrong-type" };
  const realRoots = (await Promise.all(roots.map((root) => realpath(root).catch(() => null)))).filter((root) => root !== null);
  if (!insideRoots(real, realRoots)) return { ok: false, error: "not-allowed" };
  // A directory or a pipe named like a page would fail or block the read.
  const info = await stat(real).catch(() => null);
  if (!info?.isFile()) return { ok: false, error: "wrong-type" };
  return { ok: true, real, kind, size: info.size };
}
