import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

export const CHUNK_CHARS = 1_000_000;

// The RPCs pass client-supplied ids: the typeof check covers callers that skip the schema.
export const validId = (id: string): boolean => typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id);

const ifMissing =
  <T>(value: T) =>
  (error: NodeJS.ErrnoException): T => {
    if (error.code === "ENOENT") return value;
    throw error;
  };

export class SnapshotStore {
  private readonly root: string;
  constructor(root: string) {
    this.root = root;
  }

  private file(agentId: string, rowId: string, ext: ".snap" | ".replied"): string {
    return path.join(this.root, agentId, rowId + ext);
  }

  async write(agentId: string, rowId: string, content: string): Promise<void> {
    if (!validId(agentId) || !validId(rowId)) throw new Error("show-in-chat: invalid snapshot id");
    await mkdir(path.join(this.root, agentId), { recursive: true });
    await writeFile(this.file(agentId, rowId, ".snap"), content);
  }

  /** The whole snapshot, or null when there is none. */
  async content(agentId: string, rowId: string): Promise<string | null> {
    if (!validId(agentId) || !validId(rowId)) return null;
    return readFile(this.file(agentId, rowId, ".snap"), "utf8").catch(ifMissing(null));
  }

  async exists(agentId: string, rowId: string): Promise<boolean> {
    if (!validId(agentId) || !validId(rowId)) return false;
    return Boolean(await stat(this.file(agentId, rowId, ".snap")).catch(ifMissing(null)));
  }

  async read(agentId: string, rowId: string, offset: number): Promise<{ chunk: string; total: number } | null> {
    if (!Number.isSafeInteger(offset) || offset < 0) return null;
    // shortcut: read loads the whole file per chunk; keep the text in memory per row if 20 MB files feel slow.
    const text = await this.content(agentId, rowId);
    return text === null ? null : { chunk: text.slice(offset, offset + CHUNK_CHARS), total: text.length };
  }

  /** `claimed` for the first reply to a card that has a snapshot, `answered` ever after, also across restarts. */
  async claimReply(agentId: string, rowId: string): Promise<"claimed" | "answered" | "unknown"> {
    if (!validId(agentId) || !validId(rowId)) return "unknown";
    if (!(await stat(this.file(agentId, rowId, ".snap")).catch(ifMissing(null)))) return "unknown";
    try {
      await writeFile(this.file(agentId, rowId, ".replied"), "", { flag: "wx" });
      return "claimed";
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") return "answered";
      throw error;
    }
  }

  async prune(maxAgeMs: number, now: number): Promise<number> {
    const entries = await readdir(this.root, { recursive: true, withFileTypes: true }).catch(ifMissing([]));
    let removed = 0;
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const file = path.join(entry.parentPath, entry.name);
      if (now - (await stat(file)).mtimeMs <= maxAgeMs) continue;
      await rm(file, { force: true });
      removed++;
    }
    return removed;
  }
}
