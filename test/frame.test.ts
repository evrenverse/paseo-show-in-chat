import { test } from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { nextLoad, nextRequest, pageHtml, readReply } from "../client/frame.ts";

// The script alone; a page's whole text must follow it unchanged.
const PREFIX = pageHtml("");

test("the script comes first, the page follows unchanged", () => {
  assert.match(PREFIX, /^<script>[\s\S]*<\/script>$/);
  for (const page of [
    "<p>hi</p>",
    '<!DOCTYPE html>\n<html lang="en"><head><title>x</title><script>page()</script></head><body></body></html>',
    '<p>hi</p><script>var t = "<head>";</script>',
    " \n<!doctype html><p>x</p>",
  ]) assert.equal(pageHtml(page), PREFIX + page, JSON.stringify(page));
});
test("only a leading BOM is dropped", () => {
  assert.equal(pageHtml("\uFEFF<!doctype html><p>x</p>"), PREFIX + "<!doctype html><p>x</p>");
  assert.equal(pageHtml(" \uFEFF<p>x</p>"), PREFIX + " \uFEFF<p>x</p>");
});
test("the plugin sets no policy and reports no height: both are Paseo's", () => {
  for (const part of ["Content-Security-Policy", "ResizeObserver", "height"]) assert.ok(!PREFIX.includes(part), part);
});

class Element {
  href: string;
  constructor(href: string) { this.href = href; }
  closest() { return this; }
  getAttribute() { return this.href; }
}

/** Runs the script in a stub page whose real storage throws, as an opaque origin's does. */
function runScript(anchor?: string | null, navigator?: unknown) {
  const script = /<script>([\s\S]*?)<\/script>/.exec(pageHtml("<p>x</p>", anchor))![1];
  const posted: Record<string, unknown>[] = [];
  const listeners: Record<string, (event: unknown) => void> = {};
  const page: Record<string, any> = {
    Element,
    parent: { postMessage: (message: Record<string, unknown>) => posted.push(message) },
    location: { hash: "" },
    addEventListener: (type: string, listener: (event: unknown) => void) => (listeners[type] = listener),
    get localStorage(): never { throw new Error("SecurityError"); },
  };
  if (navigator !== undefined) page.navigator = navigator;
  page.window = page;
  runInNewContext(script, page);
  // The messages come from the page's realm; JSON drops its prototypes.
  return { page, listeners, posted: () => JSON.parse(JSON.stringify(posted)) };
}

test("the script sets location.hash to the anchor before any page script", () => {
  const doc = pageHtml("<script>page()</script>", "draft-x");
  assert.ok(doc.indexOf('location.hash = "draft-x"') < doc.indexOf("page()"));
  assert.equal(runScript("draft-x").page.location.hash, "draft-x");
});
test("no anchor or an invalid one sets no fragment and leaves the script as it is", () => {
  for (const anchor of [undefined, null, "", 'a"b', "a</script>", "x".repeat(65)]) {
    assert.equal(runScript(anchor).page.location.hash, "", JSON.stringify(anchor));
    assert.equal(pageHtml("<p>x</p>", anchor), pageHtml("<p>x</p>"));
  }
});
test("the anchor appears only as a JSON string literal", () => {
  const doc = pageHtml("<p>x</p>", "draft-x");
  assert.equal(doc.split("draft-x").length, 2);
  assert.equal(doc.split('"draft-x"').length, 2);
});
test("the script runs: storage works, a reply is cut to 500, links never load, in-page ones set the hash", () => {
  const { page, listeners, posted } = runScript();
  runInNewContext('localStorage.setItem("k", 1); sessionStorage.setItem("s", "t"); paseo.reply("x".repeat(600));', page);
  assert.equal(page.localStorage.getItem("k"), "1");
  assert.equal(page.localStorage.length, 1);
  assert.equal(page.localStorage.key(0), "k");
  assert.equal(page.sessionStorage.getItem("k"), null);
  assert.deepEqual(posted(), [{ source: "show-in-chat", type: "reply", text: "x".repeat(500) }]);
  const click = (href: string) => {
    let prevented = false;
    listeners.click({ target: new Element(href), preventDefault: () => (prevented = true) });
    return prevented;
  };
  assert.equal(click("https://example.com"), true);
  assert.equal(page.location.hash, "");
  assert.equal(click("#top"), true);
  assert.equal(page.location.hash, "top");
  assert.equal(click("#"), true);
  assert.equal(page.location.hash, "");
});
test("a reply needs the owner's own click or key press where the page can tell", () => {
  const posts = (navigator?: unknown) => {
    const { page, posted } = runScript(null, navigator);
    runInNewContext('paseo.reply("A")', page);
    return posted().length;
  };
  // While loading or from a timer the page has no activation: the call would open the dialog unasked.
  assert.equal(posts({ userActivation: { isActive: false } }), 0);
  assert.equal(posts({ userActivation: { isActive: true } }), 1);
  // A browser that cannot tell lets the call through; the dialog still asks.
  assert.equal(posts({}), 1);
  assert.equal(posts(), 1);
});

test("a reply is read from the script's own message shape, nothing else", () => {
  const reply = (text: unknown) => ({ source: "show-in-chat", type: "reply", text });
  assert.equal(readReply(reply("A")), "A");
  assert.equal(readReply(reply("x".repeat(600))), "x".repeat(500));
  const ignored = [
    { ...reply("A"), source: "page" }, { type: "reply", text: "A" }, { source: "show-in-chat", type: "height", height: 4 },
    reply(7), reply(null), reply(""), null, undefined, "reply", 7, ["reply"],
  ];
  for (const message of ignored) assert.equal(readReply(message), null, JSON.stringify(message));
});
test("the dialog keeps the request the owner is reading, and a card that replied asks nothing", () => {
  assert.equal(nextRequest(null, false, "A"), "A");
  // A page must not swap the text under the owner's finger.
  assert.equal(nextRequest("A", false, "B"), "A");
  assert.equal(nextRequest(null, true, "A"), null);
  assert.equal(nextRequest(null, false, ""), null);
});

test("a blanked frame loads its page again three times, then stays blank", () => {
  const loads = [0];
  for (let next = nextLoad(0); next !== null; next = nextLoad(next)) loads.push(next);
  assert.deepEqual(loads, [0, 1, 2, 3]);
});
