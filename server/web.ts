import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { SHOWN_MIMES } from "./files.ts";
import type { SnapshotStore } from "./store.ts";

// The card's rules, as Paseo 0.21.1's HtmlFrame sets them: a page in the browser loads nothing it could not in the card.
export const CSP =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-src 'none'; object-src 'none'";

// An image in the card is an inert data: image; in the browser an SVG would run its scripts, so it gets none.
export const IMAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox";

const HEADERS = {
  "Content-Security-Policy": CSP,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
};

type Card = { agentId: string; rowId: string; mime: string };

/**
 * Serves card snapshots to the browser on this computer: at 127.0.0.1 only, each card at an address holding a secret.
 * The probe tells a card whether its app runs on this computer: only there does it reach this listener.
 */
export class SnapshotWeb {
  private readonly store: SnapshotStore;
  private readonly id = randomBytes(16).toString("hex");
  private readonly cards = new Map<string, Card>();
  private readonly tokens = new Map<string, string>();
  private listening: Promise<{ server: Server; origin: string }> | null = null;

  constructor(store: SnapshotStore) {
    this.store = store;
  }

  async link(agentId: string, rowId: string, mime: string): Promise<{ url: string; probe: string; id: string }> {
    if (!SHOWN_MIMES.has(mime) || !(await this.store.exists(agentId, rowId))) throw new Error("show-in-chat: no such card");
    const { origin } = await this.listen();
    const key = `${agentId}/${rowId}`;
    let token = this.tokens.get(key);
    if (!token) {
      token = randomBytes(16).toString("hex");
      this.tokens.set(key, token);
      this.cards.set(token, { agentId, rowId, mime });
    }
    return { url: `${origin}/${token}`, probe: `${origin}/probe`, id: this.id };
  }

  async close(): Promise<void> {
    const listening = this.listening;
    this.listening = null;
    if (!listening) return;
    // A listener that never started has nothing to close.
    const started = await listening.catch(() => null);
    if (started) await new Promise<void>((resolve) => started.server.close(() => resolve()));
  }

  private listen(): Promise<{ server: Server; origin: string }> {
    this.listening ??= new Promise((resolve, reject) => {
      const server = createServer((request, response) => {
        this.serve(request, response).catch((error: unknown) => {
          console.error("serve failed", error);
          if (!response.headersSent) response.writeHead(500, HEADERS);
          response.end();
        });
      });
      // Rejects the start; any later error (an accept EMFILE) is logged instead of thrown into the daemon.
      server.on("error", (error) => {
        console.error("listener failed", error);
        reject(error);
      });
      // A daemon that stops is not held open by this listener, nor is a test run.
      server.listen(0, "127.0.0.1", () => {
        server.unref();
        resolve({ server, origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
      });
    });
    return this.listening;
  }

  private async serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const name = request.url?.slice(1) ?? "";
    // A page on a rebound DNS name reaches this listener under its own name; only the addresses handed out count.
    if (request.headers.host !== `127.0.0.1:${request.socket.localPort}`) {
      response.writeHead(404, HEADERS);
      response.end();
      return;
    }
    if (request.method === "GET" && name === "probe") {
      response.writeHead(200, { ...HEADERS, "Content-Type": "text/plain", "Access-Control-Allow-Origin": "*" });
      response.end(this.id);
      return;
    }
    const card = request.method === "GET" ? this.cards.get(name) : undefined;
    const content = card ? await this.store.content(card.agentId, card.rowId) : null;
    if (!card || content === null) {
      response.writeHead(404, HEADERS);
      response.end();
      return;
    }
    const html = card.mime === "text/html";
    const type = html ? "text/html; charset=utf-8" : card.mime;
    response.writeHead(200, { ...HEADERS, "Content-Security-Policy": html ? CSP : IMAGE_CSP, "Content-Type": type });
    response.end(html ? content : Buffer.from(content, "base64"));
  }
}
