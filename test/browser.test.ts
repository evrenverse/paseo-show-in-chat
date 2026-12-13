import { test } from "node:test";
import assert from "node:assert/strict";
import { reachable } from "../client/browser.ts";

test("the probe counts only when it answers the id", async () => {
  const get = async () => "abc";
  assert.equal(await reachable("http://127.0.0.1:1/probe", "abc", get), true);
  assert.equal(await reachable("http://127.0.0.1:1/probe", "xyz", get), false);
});

test("one probe per address", async () => {
  let calls = 0;
  const get = async () => {
    calls++;
    return "abc";
  };
  for (let i = 0; i < 3; i++) await reachable("http://127.0.0.1:2/probe", "abc", get);
  assert.equal(calls, 1);
});

test("a failed probe is not reachable", async () => {
  const get = async (): Promise<string> => {
    throw new TypeError("fetch failed");
  };
  assert.equal(await reachable("http://127.0.0.1:3/probe", "abc", get), false);
});
