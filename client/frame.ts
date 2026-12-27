import { ANCHOR } from "../shared/contracts.ts";

const BRIDGE_SOURCE = "show-in-chat";
const REPLY_MAX = 500;

// Runs before the page's own scripts, right after the bootstrap of Paseo's frame. It guards against mistakes, not
// against a hostile page (README, Security).
const SCRIPT = `(function () {
  "use strict";
  // The frame has no storage: on web the real one throws, and pages that read it while loading would stop there.
  function memoryStorage() {
    var items = new Map();
    return {
      getItem: function (key) { key = String(key); return items.has(key) ? items.get(key) : null; },
      setItem: function (key, value) { items.set(String(key), String(value)); },
      removeItem: function (key) { items.delete(String(key)); },
      clear: function () { items.clear(); },
      key: function (index) { var keys = Array.from(items.keys()); return index < keys.length ? keys[index] : null; },
      get length() { return items.size; }
    };
  }
  Object.defineProperty(window, "localStorage", { configurable: true, value: memoryStorage() });
  Object.defineProperty(window, "sessionStorage", { configurable: true, value: memoryStorage() });
  // Paseo's frame cancels every link click and scrolls to an in-page target; a page routed by its hash needs the
  // hash itself. Followed, a "#…" link would resolve against the embedding page's URL and load that.
  addEventListener("click", function (event) {
    var link = event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (!link) return;
    event.preventDefault();
    var href = link.getAttribute("href");
    if (href.charAt(0) === "#") location.hash = href.slice(1);
  }, true);
  window.paseo = {
    reply: function (text) {
      // Only on the owner's own click or key press: a call while loading or from a timer would open the dialog
      // unasked, again after each "Cancel".
      // shortcut: a browser without navigator.userActivation lets every call through, to mend if a page's unasked dialog shows there.
      var activation = window.navigator && navigator.userActivation;
      if (activation && !activation.isActive) return;
      // parent is the embedding window on web and Paseo's stand-in for it in the native apps.
      parent.postMessage({ source: ${JSON.stringify(BRIDGE_SOURCE)}, type: "reply", text: String(text).slice(0, ${REPLY_MAX}) }, "*");
    }
  };
})();`;

/** The text a page asks to send, or null: only the script's own message shape counts. A page can post anything. */
export function readReply(message: unknown): string | null {
  const data = message as { source?: unknown; type?: unknown; text?: unknown } | null | undefined;
  if (data?.source !== BRIDGE_SOURCE || data.type !== "reply" || typeof data.text !== "string" || !data.text) return null;
  return data.text.slice(0, REPLY_MAX);
}

/**
 * What the dialog shows once a page asks to send `text`; `open` is what it shows now. The request the owner is
 * reading stays, so a page cannot swap the text under "Send", and a card that has replied asks nothing.
 */
export function nextRequest(open: string | null, replied: boolean, text: string): string | null {
  return replied || open !== null || !text ? open : text;
}

/**
 * The load that follows load `n` (from 0) once Paseo's frame blanked it as a navigation, or null: it stays blank.
 * Paseo takes a page for navigated away when its ready message comes over 50 ms after its load, as on a busy
 * computer, and when the browser reloads the frame because its chat row moved. Neither can be told from a page that
 * really left, so that one asks for its address on every load.
 */
export const nextLoad = (n: number): number | null => (n < 3 ? n + 1 : null);

/** The page with the script in front of everything it runs, opened at `anchor` if valid. */
export function pageHtml(html: string, anchor?: string | null): string {
  // A page routed by its hash reads it while loading, so the fragment is set before any of its scripts run.
  const fragment = anchor && ANCHOR.test(anchor) ? `\nlocation.hash = ${JSON.stringify(anchor)};` : "";
  // Paseo's frame puts its own head first and this text after it: a BOM left behind the script would end that head
  // as a character and push the page's own head into the body.
  const page = html.charCodeAt(0) === 0xfeff ? html.slice(1) : html;
  return `<script>${SCRIPT}${fragment}</script>${page}`;
}

/** A page that shows a picture, given as base64, at most as wide as the frame. */
export const picturePage = (mime: string, base64: string): string =>
  `<body style="margin:0"><img alt="" style="display:block;max-width:100%;margin:auto" src="data:${mime};base64,${base64}">`;
