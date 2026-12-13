import { test } from "node:test";
import assert from "node:assert/strict";
import { mayProbe, reachable } from "../client/browser.ts";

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

test("only the desktop app and a web app opened on this computer probe", () => {
  assert.equal(mayProbe("web", true, "app.example"), true);
  assert.equal(mayProbe("web", false, "localhost"), true);
  assert.equal(mayProbe("web", false, "127.0.0.1"), true);
  assert.equal(mayProbe("web", false, "[::1]"), true);
  assert.equal(mayProbe("web", false, "192.168.1.5"), false);
  assert.equal(mayProbe("web", false, "app.example"), false);
  assert.equal(mayProbe("ios", false, ""), false);
  assert.equal(mayProbe("android", false, ""), false);
});

test("a failed probe is tried again", async () => {
  let calls = 0;
  const get = async (): Promise<string> => {
    calls++;
    if (calls === 1) throw new TypeError("fetch failed");
    return "abc";
  };
  assert.equal(await reachable("http://127.0.0.1:4/probe", "abc", get), false);
  assert.equal(await reachable("http://127.0.0.1:4/probe", "abc", get), true);
  assert.equal(calls, 2);
});
