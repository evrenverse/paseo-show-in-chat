import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const CARD_KIND = "card";
export const CARD_VERSION = 1;
export const MAX_BYTES = 20 * 1024 * 1024;
// The fragment a show line's path may end in; it reaches the page's own scripts, so nothing else passes.
export const ANCHOR = /^[A-Za-z0-9_-]{1,64}$/;

export const cardData = z.object({
  // The row's own id: a renderer gets the row's data, not its id.
  rowId: z.string(),
  title: z.string(),
  path: z.string(),
  kind: z.enum(["html", "image"]),
  mime: z.string(),
  width: z.number().int().positive().nullable(),
  bytes: z.number().int().nonnegative(),
  // An app that still runs an older client shows no card at all for a value it does not know: say more in `reason`.
  error: z.enum(["not-found", "not-allowed", "wrong-type", "too-large"]).nullable(),
  // What the card says instead of the error's own text.
  reason: z.string().optional(),
  // Rows written before choices existed have none.
  choices: z.array(z.string().min(1).max(100)).max(6).default([]),
  // Rows written before anchors existed open at the page's start.
  anchor: z.string().regex(ANCHOR).nullable().default(null),
});

export type CardData = z.infer<typeof cardData>;

const REASONS: Record<NonNullable<CardData["error"]>, string> = {
  "not-found": "File not found.",
  "not-allowed": "The file is outside the allowed folders.",
  "wrong-type": "This file type is not shown.",
  "too-large": "The file is too large or unreadable.",
};

/** What a card shows instead of its file, null when it shows the file. The agent is told in the same words. */
export const errorText = ({ error, reason }: CardData): string | null => error && (reason ?? REASONS[error]);

export const readRpc = defineRpc({
  name: "show-in-chat.read",
  input: z.object({ agentId: z.string(), rowId: z.string(), offset: z.number().int().nonnegative() }),
  output: z.object({ chunk: z.string(), total: z.number().int() }),
});

export const replyRpc = defineRpc({
  name: "show-in-chat.reply",
  input: z.object({ agentId: z.string(), rowId: z.string(), text: z.string().min(1).max(500) }),
  output: z.object({ status: z.enum(["sent", "answered", "failed"]) }),
});

// The card's address in the browser on the daemon's computer, the probe that tells a card it runs there, and its id.
export const linkRpc = defineRpc({
  name: "show-in-chat.link",
  input: z.object({ agentId: z.string(), rowId: z.string(), mime: z.string() }),
  output: z.object({ url: z.string(), probe: z.string(), id: z.string() }),
});
