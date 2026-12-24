type Read = (input: { agentId: string; rowId: string; offset: number }) => Promise<{ chunk: string; total: number }>;

// One snapshot per row while the app is open; a failed load is dropped, so the next look tries again.
const snapshots = new Map<string, Promise<string>>();

/** The whole text of a row's snapshot, read chunk by chunk and joined before anyone sees it. */
export function loadSnapshot(read: Read, agentId: string, rowId: string, wait = pause): Promise<string> {
  const key = `${agentId}/${rowId}`;
  let text = snapshots.get(key);
  if (!text) {
    text = readAll(read, agentId, rowId, wait);
    snapshots.set(key, text);
    text.catch(() => snapshots.delete(key));
  }
  return text;
}

const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 2000));

async function readAll(read: Read, agentId: string, rowId: string, wait: () => Promise<void>): Promise<string> {
  const chunks: string[] = [];
  // The offset counts UTF-16 units, as the server slices: a chunk may end inside a surrogate pair.
  for (let offset = 0; ; ) {
    // A phone loses its connection all the time, and Paseo keeps the card on screen: go on here once it is back.
    const part = await read({ agentId, rowId, offset }).catch((error: unknown) => {
      if (error instanceof Error && error.name === "DaemonConnectionError") return null;
      throw error;
    });
    if (part === null) {
      await wait();
      continue;
    }
    const { chunk, total } = part;
    chunks.push(chunk);
    offset += chunk.length;
    if (offset >= total) return chunks.join("");
    if (!chunk) throw new Error("show-in-chat: snapshot ended early");
  }
}

/** `3.8 MB`, `52 KB`: decimal units. */
export function formatBytes(bytes: number): string {
  if (bytes >= 1e6) return `${Math.round(bytes / 1e5) / 10} MB`;
  if (bytes >= 1e3) return `${Math.round(bytes / 1e3)} KB`;
  return `${bytes} B`;
}
