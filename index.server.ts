import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import path from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { allowedRoots, isPdf, kindOf, mimeOf, resolveAllowed, worktreeRoots, type FileKind } from "./server/files.ts";
import { inlineImages } from "./server/inline.ts";
import { INSTRUCTION, parseShowLines, turnText, type ShowLine } from "./server/lines.ts";
import { PdfError, pdfPage } from "./server/pdf.ts";
import { SnapshotStore } from "./server/store.ts";
import { SnapshotWeb } from "./server/web.ts";
import { CARD_KIND, CARD_VERSION, MAX_BYTES, errorText, linkRpc, readRpc, replyRpc, type CardData } from "./shared/contracts.ts";

// A hook never throws, so an agent always opens and runs as without the plugin.
async function guard<T>(hook: string, body: () => T | Promise<T>): Promise<T | undefined> {
  try {
    return await body();
  } catch (error) {
    console.error(`${hook} failed`, error);
  }
}

// The snapshot's text (HTML with images inlined or made from a PDF, or an image's base64) and its size; content null over the cap.
// A file over the cap is never read.
async function snapshot(real: string, kind: FileKind, size: number, roots: readonly string[]): Promise<{ bytes: number; content: string | null }> {
  if (size > MAX_BYTES) return { bytes: size, content: null };
  if (kind === "image") {
    const file = await readFile(real);
    return { bytes: file.length, content: file.length > MAX_BYTES ? null : file.toString("base64") };
  }
  const html = isPdf(real) ? await pdfPage(real) : await inlineImages(await readFile(real, "utf8"), path.dirname(real), roots);
  const bytes = Buffer.byteLength(html);
  return { bytes, content: bytes > MAX_BYTES ? null : html };
}

async function card(rowId: string, line: ShowLine, cwd: string, roots: readonly string[]): Promise<{ data: CardData; content: string | null }> {
  const resolved = await resolveAllowed(line.path, cwd, roots);
  const file = resolved.ok ? resolved.real : line.path;
  const kind = resolved.ok ? resolved.kind : (kindOf(line.path) ?? "html");
  const data: CardData = {
    rowId,
    title: line.title ?? path.basename(line.path),
    path: line.path,
    kind,
    mime: mimeOf(file),
    width: kind === "html" && !isPdf(file) ? line.width : null,
    bytes: 0,
    error: resolved.ok ? null : resolved.error,
    choices: line.choices,
    anchor: isPdf(file) ? null : line.anchor,
  };
  if (!resolved.ok) return { data, content: null };
  // A line that cannot be read or inlined (a RangeError on huge images) still gets its card.
  const { bytes, content } = await snapshot(resolved.real, kind, resolved.size, roots).catch((error: unknown) => {
    console.error(`show ${line.path} failed`, error);
    if (error instanceof PdfError) data.reason = error.message;
    return { bytes: 0, content: null };
  });
  return { data: { ...data, bytes, error: content === null ? "too-large" : null }, content };
}

export default function contribute(server: PluginServerContext): () => void {
  const home = process.env.PASEO_HOME?.trim() || path.join(homedir(), ".paseo");
  const store = new SnapshotStore(path.join(home, "plugin-data", "show-in-chat"));
  void store.prune(30 * 24 * 3600 * 1000, Date.now()).catch((error: unknown) => console.error("prune failed", error));
  const web = new SnapshotWeb(store);

  server.addHook("agent.open.before", (payload) =>
    guard("agent.open.before", () => {
      const { request } = payload;
      // A history open only reads the timeline, also of an archived agent.
      if (request.background || request.purpose === "history") return;
      return { ...request, appendSystemPrompt: [...(request.appendSystemPrompt ?? []), INSTRUCTION] };
    }),
  );

  // The agents that were told about a failed card and have ended no turn since.
  const told = new Set<string>();
  server.addHook("agent.archive.after", (payload) => guard("agent.archive.after", () => void told.delete(payload.agent.id)));

  server.addHook("agent.turn.after", (payload, { paseo }) =>
    guard("agent.turn.after", async () => {
      const { agent, turnId, outcome } = payload;
      // The turn right after the message sends none, so a line that fails again starts no loop.
      const justTold = told.delete(agent.id);
      if (agent.background || outcome.kind !== "completed" || turnId === null) return;
      const handle = paseo.agents.ref(agent.id);
      const { timeline } = handle;
      const read = (limit: number) => timeline.refetch({ direction: "tail", limit, wholeTurns: true });
      let { entries } = await read(1);
      // A waiting message can start the next turn before this read; the ended turn then lies just before it.
      if (!entries.some((entry) => entry.turnId === turnId)) ({ entries } = await read(20));
      const lines = parseShowLines(turnText(entries, turnId));
      if (!lines.length) return;
      const roots = [...new Set([...allowedRoots(agent.cwd, userInfo().uid), ...(await worktreeRoots(agent.cwd))])];
      const failures: string[] = [];
      for (const line of lines) {
        const rowId = randomUUID();
        // One failing line (a refused append) never costs the others their cards.
        try {
          let { data, content } = await card(rowId, line, agent.cwd, roots);
          // A snapshot that cannot be written (a full disk, a read-only home) still gives the line its card.
          if (content !== null) {
            await store.write(agent.id, rowId, content).catch((error: unknown) => {
              console.error(`snapshot ${line.path} failed`, error);
              data = { ...data, error: "too-large" };
            });
          }
          // A card that shows no file offers no choice and opens at no anchor.
          const shown = data.error ? { ...data, choices: [], anchor: null } : data;
          await timeline.append({ type: "plugin", id: rowId, kind: CARD_KIND, version: CARD_VERSION, data: shown });
          if (shown.error) failures.push(`${line.path}: ${errorText(shown)}`);
        } catch (error) {
          console.error(`card ${line.path} failed`, error);
        }
      }
      console.log(`turn ${agent.id} cards=${lines.length}`);
      if (!failures.length || justTold) return;
      // A message would wake an agent that was archived meanwhile.
      const current = (await handle.refresh())?.agent;
      if (!current || current.archivedAt) return;
      told.add(agent.id);
      // Queued: it never goes into a turn that has already begun.
      await handle.send(
        "This comes from the show-in-chat plugin, not from the user. The user's card shows this instead of the file:\n" +
          `${failures.join("\n")}\n` +
          "If the user should still see the file, fix the cause and write the line again. Otherwise just end your turn.",
        { activeTurnBehavior: "queue" },
      );
    }),
  );

  server.handle(readRpc, async ({ agentId, rowId, offset }) => {
    const result = await store.read(agentId, rowId, offset);
    if (!result) throw new Error("show-in-chat: no such card");
    return result;
  });

  // Claims before it sends: a send that fails spends the card's one reply, so it never reaches the agent twice.
  // `answered` tells a card that lost its own state (a reload, the screen) that its one reply is spent.
  server.handle(replyRpc, async ({ agentId, rowId, text }, { paseo }) => {
    try {
      const claim = await store.claimReply(agentId, rowId);
      if (claim !== "claimed") return { status: claim === "answered" ? "answered" : "failed" } as const;
      await paseo.agents.ref(agentId).send(text, { activeTurnBehavior: "steer" });
      return { status: "sent" } as const;
    } catch (error) {
      console.error("reply failed", error);
      return { status: "failed" } as const;
    }
  });

  server.handle(linkRpc, ({ agentId, rowId, mime }) => web.link(agentId, rowId, mime));

  return () => void web.close();
}
