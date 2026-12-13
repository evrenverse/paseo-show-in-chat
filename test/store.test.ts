import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CHUNK_CHARS, SnapshotStore, validId } from "../server/store.ts";

let tmp = "";
let root = "";
before(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "show-in-chat-store-"));
  root = path.join(tmp, "root");
  // Decoys where a naive join of "../x" would land, outside and inside root.
  await mkdir(path.join(root, "a"), { recursive: true });
  for (const name of ["x.snap", "root/x.snap", "root/a/x.snap"]) await writeFile(path.join(tmp, name), "secret");
});
after(() => rm(tmp, { recursive: true, force: true }));

test("write then read in chunks gives back the text and its total", async () => {
  const store = new SnapshotStore(root);
  const text = "ä".repeat(CHUNK_CHARS) + "<p>end</p>";
  await store.write("agent-1", "row-1", text);
  const first = await store.read("agent-1", "row-1", 0);
  const second = await store.read("agent-1", "row-1", CHUNK_CHARS);
  assert.ok(first && second);
  assert.equal(first.total, text.length);
  assert.equal(first.chunk.length, CHUNK_CHARS);
  assert.deepEqual(second, { chunk: "<p>end</p>", total: text.length });
  assert.equal(first.chunk + second.chunk, text);
  assert.deepEqual(await store.read("agent-1", "row-1", text.length), { chunk: "", total: text.length });
});

test("read of an unknown or invalid id or offset is null and never leaves root", async () => {
  const store = new SnapshotStore(root);
  await store.write("agent-1", "row-2", "x");
  assert.equal(await store.read("agent-1", "nope", 0), null);
  assert.equal(await store.read("nope", "row-2", 0), null);
  for (const [agentId, rowId] of [["..", "x"], ["../x", "row-2"], ["a", "../x"], ["a", "../../x"], ["", "row-2"], ["agent-1", "/x"]])
    assert.equal(await store.read(agentId, rowId, 0), null, `${agentId} ${rowId}`);
  for (const offset of [-1, 1.5, Number.NaN]) assert.equal(await store.read("agent-1", "row-2", offset), null, String(offset));
});

test("ids are 1 to 128 of [A-Za-z0-9_-]", () => {
  for (const id of ["a", "A_z-9", "x".repeat(128), "5b1c2a9e-0f6d-4e1a-9a7b-3c2d1e0f9a8b"]) assert.equal(validId(id), true, id);
  for (const id of ["", ".", "..", "../x", "a/b", "a\\b", "a.b", "x".repeat(129), "ä", "a\n", " a", 7 as unknown as string])
    assert.equal(validId(id), false, JSON.stringify(id));
});

test("claimReply claims once per row, answered ever after, also on a new store, and unknown without a card", async () => {
  await new SnapshotStore(root).write("agent-2", "row-1", "x");
  assert.equal(await new SnapshotStore(root).claimReply("agent-2", "row-1"), "claimed");
  assert.equal(await new SnapshotStore(root).claimReply("agent-2", "row-1"), "answered");
  const store = new SnapshotStore(root);
  for (const [agentId, rowId] of [["agent-2", "nope"], ["nope", "row-1"], ["..", "x"], ["a", "../x"]])
    assert.equal(await store.claimReply(agentId, rowId), "unknown", `${agentId} ${rowId}`);
  assert.deepEqual((await readdir(tmp)).sort(), ["root", "x.snap"]);
  assert.deepEqual((await readdir(root)).sort(), ["a", "agent-1", "agent-2", "x.snap"]);
  assert.deepEqual((await readdir(path.join(root, "a"))).sort(), ["x.snap"]);
});

test("prune removes files older than the age and keeps newer ones", async () => {
  const pruneRoot = path.join(tmp, "prune");
  const store = new SnapshotStore(pruneRoot);
  const now = Date.now();
  const day = 24 * 3600 * 1000;
  await store.write("agent-1", "old", "x");
  await store.write("agent-1", "new", "x");
  await store.write("agent-2", "old", "x");
  assert.equal(await store.claimReply("agent-1", "old"), "claimed");
  for (const name of ["agent-1/old.snap", "agent-1/old.replied", "agent-2/old.snap"]) {
    const at = new Date(now - 31 * day);
    await utimes(path.join(pruneRoot, name), at, at);
  }
  await utimes(path.join(pruneRoot, "agent-1/new.snap"), new Date(now - 29 * day), new Date(now - 29 * day));
  assert.equal(await store.prune(30 * day, now), 3);
  assert.deepEqual(await readdir(path.join(pruneRoot, "agent-1")), ["new.snap"]);
  assert.deepEqual(await readdir(path.join(pruneRoot, "agent-2")), []);
  assert.equal(await new SnapshotStore(path.join(tmp, "missing")).prune(30 * day, now), 0);
});

test("content returns the whole snapshot past one chunk and null when missing", async () => {
  const store = new SnapshotStore(root);
  const text = "x".repeat(CHUNK_CHARS + 5);
  await store.write("agent-1", "whole", text);
  assert.equal(await store.content("agent-1", "whole"), text);
  assert.equal(await store.content("agent-1", "nope"), null);
  assert.equal(await store.content("../x", "r"), null);
});
