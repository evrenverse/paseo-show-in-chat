// Runs in the outer page. The inner one has the same origin, so its touches can be heard from here.
const SCRIPT = `(function (width, fills, page) {
  "use strict";
  // Paseo's stand-in for the embedding window.
  var app = parent, box = document.querySelector("div"), frame = document.querySelector("iframe");
  var scale = 1, zoom = 1, pinch = null;
  function fit() {
    // Not innerWidth and innerHeight: Android reports them grown by a frame that is still too large.
    var wide = box.clientWidth, high = box.clientHeight;
    // A card only scales down, and lays a narrower page out at its own width; a screen fills its width both ways.
    var laidOut = width === null ? wide : fills ? width : Math.max(width, wide);
    scale = wide / laidOut;
    frame.style.width = laidOut + "px";
    frame.style.height = high / scale + "px";
    frame.style.transform = "scale(" + scale * zoom + ")";
    frame.style.willChange = "";
    box.style.overflow = zoom > 1 ? "auto" : "hidden";
  }
  function onTouch(event) {
    var a = event.touches[0], b = event.touches[1];
    if (!b) {
      if (!pinch) return;
      // From a moved picture to a scrolled page: one finger scrolls it natively from here on.
      var left = pinch.left + pinch.dx, top = pinch.top + pinch.dy;
      pinch = null;
      fit();
      box.scrollTo(-left, -top);
      return;
    }
    if (event.cancelable) event.preventDefault();
    event.stopImmediatePropagation();
    var spread = Math.hypot(a.screenX - b.screenX, a.screenY - b.screenY);
    var x = (a.screenX + b.screenX) / 2, y = (a.screenY + b.screenY) / 2;
    if (!pinch) {
      var corner = frame.getBoundingClientRect();
      pinch = {
        spread: spread, x: x, y: y, zoom: zoom, left: corner.left, top: corner.top, dx: 0, dy: 0,
        // The point between the fingers, seen from the frame's corner.
        fromLeft: (a.clientX + b.clientX) / 2 * scale * zoom, fromTop: (a.clientY + b.clientY) / 2 * scale * zoom
      };
      // Moves the drawn picture while the fingers are down; the page is drawn sharp again once they are gone.
      frame.style.willChange = "transform";
      return;
    }
    zoom = Math.min(Math.max(4, 1 / scale), Math.max(1, pinch.zoom * spread / pinch.spread));
    pinch.dx = x - pinch.x + pinch.fromLeft * (1 - zoom / pinch.zoom);
    pinch.dy = y - pinch.y + pinch.fromTop * (1 - zoom / pinch.zoom);
    frame.style.transform = "translate(" + pinch.dx + "px, " + pinch.dy + "px) scale(" + scale * zoom + ")";
  }
  addEventListener("resize", fit);
  addEventListener("message", function (event) {
    if (event.source === frame.contentWindow) app.postMessage(event.data, "*");
  });
  if (fills) frame.addEventListener("load", function () {
    ["touchstart", "touchmove", "touchend", "touchcancel"].forEach(function (type) {
      frame.contentWindow.addEventListener(type, onTouch, { capture: true, passive: false });
    });
  });
  fit();
  frame.srcdoc = page;
})`;

/**
 * For Android: a page that lays `html` out at `width` (null: the frame's own) and scales it to the frame from the
 * inside, in a frame of its own. A transform around the WebView looks the same, but Android goes on counting in the
 * unscaled page: a tap that wobbles 3 dp is dropped as a scroll, one beside a small button misses it, and the first tap
 * on a card makes the chat jump. With `fills` for a whole screen, two fingers zoom, which Paseo's frame turns off
 * in the WebView, and one finger scrolls the zoomed page.
 */
export function scaledPage(html: string, width: number | null, fills: boolean): string {
  // No "<" of the page may end the script or open a comment in it.
  const text = JSON.stringify(html).replaceAll("<", "\\u003c");
  // The box clips the frame: one that fills the window unclipped and scrolls counts as the window itself for Android,
  // which then lays the page out at the window's width.
  return `<style>div{position:fixed;inset:0;overflow:hidden}iframe{position:absolute;top:0;left:0;border:0;transform-origin:0 0}</style><div><iframe></iframe></div><script>${SCRIPT}(${width},${fills},${text})</script>`;
}
