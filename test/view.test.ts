import { test } from "node:test";
import assert from "node:assert/strict";
import { frameBox, parseWidth } from "../client/view.ts";

test("a card with width scales a 16:10 page to the card", () =>
  assert.deepEqual(frameBox({ width: 1280, availableWidth: 640, availableHeight: null }),
    { frameWidth: 1280, frameHeight: 800, scale: 0.5, boxHeight: 400 }));
test("a card lays a narrower width page out at the card's width, never scaled up", () =>
  assert.deepEqual(frameBox({ width: 390, availableWidth: 800, availableHeight: null }),
    { frameWidth: 800, frameHeight: 500, scale: 1, boxHeight: 500 }));
test("a screen with width fills the screen at that width", () =>
  assert.deepEqual(frameBox({ width: 1280, availableWidth: 1920, availableHeight: 900 }),
    { frameWidth: 1280, frameHeight: 600, scale: 1.5, boxHeight: 900 }));
test("a screen's width param is a positive integer or none", () => {
  assert.equal(parseWidth("1280"), 1280);
  for (const value of ["", "0", "-5", "1.5", "12px", " 12", "abc", "99999999999999999999", undefined]) {
    assert.equal(parseWidth(value), null, String(value));
  }
});
