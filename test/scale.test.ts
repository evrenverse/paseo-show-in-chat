import { test } from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { scaledPage } from "../client/scale.ts";

type Finger = { screenX: number; screenY: number; clientX: number; clientY: number };
type Listener = (event: Record<string, unknown>) => void;

/** Runs the outer page's script in a stub phone 400 x 800 dp and loads the inner page. */
function run(width: number | null, fills: boolean, html = "<p>x</p>") {
  const script = /<script>([\s\S]*)<\/script>/.exec(scaledPage(html, width, fills))![1];
  const outer: Record<string, Listener> = {};
  const inner: Record<string, Listener> = {};
  const loaded: (() => void)[] = [];
  const posted: unknown[] = [];
  const scrolled: number[][] = [];
  let corner = { left: 0, top: 0 };
  const box = {
    style: {} as Record<string, string>, clientWidth: 400, clientHeight: 800,
    scrollTo: (left: number, top: number) => { scrolled.push([left, top]); corner = { left: -left, top: -top }; },
  };
  const frame = {
    style: {} as Record<string, string>,
    srcdoc: "",
    contentWindow: { addEventListener: (type: string, listener: Listener) => (inner[type] = listener) },
    addEventListener: (_type: string, listener: () => void) => loaded.push(listener),
    getBoundingClientRect: () => corner,
  };
  const page: Record<string, any> = {
    parent: { postMessage: (message: unknown) => posted.push(message) },
    document: { querySelector: (tag: string) => (tag === "iframe" ? frame : box) },
    addEventListener: (type: string, listener: Listener) => (outer[type] = listener),
  };
  page.window = page;
  runInNewContext(script, page);
  loaded.forEach((load) => load());
  let prevented = 0;
  /** `scale`: the page's own units per dp are 1 / scale, as its touches count from its scrolled corner. */
  const touch = (type: string, scale: number, ...at: [number, number][]) =>
    inner[type]?.({
      type, cancelable: true, preventDefault: () => prevented++, stopImmediatePropagation: () => {},
      touches: at.map(([x, y]): Finger => ({ screenX: x, screenY: y + 100, clientX: (x - corner.left) / scale, clientY: (y - corner.top) / scale })),
    });
  return { frame, box, outer, inner, posted, scrolled, touch, prevented: () => prevented };
}

test("the page comes back out of the outer page's script unchanged", () => {
  for (const html of ['<script>a("</script><!-- <script>")</script>', "\u2028 ' \" \\ ` ${x} \ud83d\ude00", ""]) assert.equal(run(1280, false, html).frame.srcdoc, html);
  assert.equal(scaledPage("<script></script>", 1280, false).split("</script>").length, 2);
});
test("a page wider than the frame is laid out at its width and scaled down to fit, again after a rotation", () => {
  const { frame, outer, box } = run(1280, false);
  assert.deepEqual({ ...frame.style }, { width: "1280px", height: "2560px", transform: "scale(0.3125)", willChange: "" });
  assert.equal(box.style.overflow, "hidden");
  Object.assign(box, { clientWidth: 800, clientHeight: 400 });
  outer.resize({});
  assert.deepEqual({ ...frame.style }, { width: "1280px", height: "640px", transform: "scale(0.625)", willChange: "" });
});
test("a narrower page is laid out at the card's width, but fills a screen", () => {
  assert.equal(run(200, false).frame.style.transform, "scale(1)");
  assert.equal(run(200, false).frame.style.width, "400px");
  assert.equal(run(200, true).frame.style.transform, "scale(2)");
  assert.equal(run(null, true).frame.style.width, "400px");
});
test("only the inner page's messages go on to the app", () => {
  const { outer, frame, posted } = run(1280, false);
  outer.message({ source: frame.contentWindow, data: { type: "reply" } });
  outer.message({ source: {}, data: { type: "other" } });
  assert.deepEqual(posted, [{ type: "reply" }]);
});
test("two fingers magnify around the point between them, and the view stays where they let go", () => {
  const { frame, box, touch, scrolled } = run(1280, true);
  const fit = 400 / 1280;
  touch("touchstart", fit, [100, 200], [200, 200]);
  touch("touchmove", fit, [50, 200], [250, 200]);
  // Twice as large, with (150, 200) still under the fingers: the corner moves by as much as the point is away from it.
  assert.equal(frame.style.transform, "translate(-150px, -200px) scale(0.625)");
  touch("touchend", fit, [50, 200]);
  assert.equal(frame.style.transform, "scale(0.625)");
  assert.deepEqual(scrolled, [[150, 200]]);
  assert.equal(box.style.overflow, "auto");
  // From there on both fingers moving together carry the page with them.
  touch("touchstart", fit * 2, [100, 300], [200, 300]);
  touch("touchmove", fit * 2, [110, 330], [210, 330]);
  touch("touchend", fit * 2);
  assert.deepEqual(scrolled[1], [140, 170]);
});
test("a page zooms between the fit and 4x, one wider than four screens up to 1:1", () => {
  const zoomed = (width: number | null, spread: number) => {
    const { frame, touch } = run(width, true);
    touch("touchstart", 1, [100, 200], [200, 200]);
    touch("touchmove", 1, [100, 200], [100 + spread, 200]);
    touch("touchend", 1);
    return frame.style.transform;
  };
  assert.equal(zoomed(null, 5000), "scale(4)");
  assert.equal(zoomed(null, 20), "scale(1)");
  assert.equal(zoomed(3200, 5000), "scale(1)");
});
test("one finger is the page's own, and a card does not zoom", () => {
  const screen = run(1280, true);
  screen.touch("touchstart", 1, [100, 200]);
  screen.touch("touchmove", 1, [100, 250]);
  screen.touch("touchend", 1);
  assert.equal(screen.prevented(), 0);
  assert.equal(screen.frame.style.transform, "scale(0.3125)");
  assert.deepEqual(run(1280, false).inner, {});
});
