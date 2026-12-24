import { test } from "node:test";
import assert from "node:assert/strict";
import { formatBytes, loadSnapshot } from "../client/load.ts";

test("chunks are joined in order and a second call for the row reads nothing", async () => {
  const text = "abcdefgh";
  const offsets: number[] = [];
  const read = async ({ offset }: { offset: number }) => {
    offsets.push(offset);
    return { chunk: text.slice(offset, offset + 3), total: text.length };
  };
  assert.equal(await loadSnapshot(read, "a1", "joined"), text);
  assert.deepEqual(offsets, [0, 3, 6]);
  assert.equal(await loadSnapshot(read, "a1", "joined"), text);
  assert.deepEqual(offsets, [0, 3, 6]);
});

test("a failed read rejects and is not kept", async () => {
  let calls = 0;
  const read = async () => {
    calls++;
    if (calls === 1) throw new Error("show-in-chat: no such card");
    return { chunk: "ok", total: 2 };
  };
  await assert.rejects(loadSnapshot(read, "a1", "failed"), /no such card/);
  assert.equal(await loadSnapshot(read, "a1", "failed"), "ok");
  assert.equal(calls, 2);
});

test("a lost connection waits and goes on where it stopped", async () => {
  const text = "abcdefgh";
  const offsets: number[] = [];
  let lost = 2;
  const read = async ({ offset }: { offset: number }) => {
    offsets.push(offset);
    if (offset === 3 && lost-- > 0) throw Object.assign(new Error("Transport closed (code 1006)"), { name: "DaemonConnectionError" });
    return { chunk: text.slice(offset, offset + 3), total: text.length };
  };
  let waits = 0;
  assert.equal(await loadSnapshot(read, "a1", "lost", async () => void waits++), text);
  assert.deepEqual(offsets, [0, 3, 3, 3, 6]);
  assert.equal(waits, 2);
});

test("a snapshot that stops short rejects instead of reading forever", async () => {
  await assert.rejects(loadSnapshot(async () => ({ chunk: "", total: 5 }), "a1", "short"));
});

test("sizes read in decimal units", () => {
  assert.equal(formatBytes(3_800_000), "3.8 MB");
  assert.equal(formatBytes(52_000), "52 KB");
});
