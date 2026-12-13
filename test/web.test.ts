import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { SnapshotStore } from "../server/store.ts";
import { get, type Server } from "node:http";
import { CSP, IMAGE_CSP, SnapshotWeb } from "../server/web.ts";

const PNG = Buffer.from("89504e470d0a1a0a", "hex");

async function setup(t: TestContext) {
  const root = await mkdtemp(path.join(tmpdir(), "show-web-"));
  const store = new SnapshotStore(root);
  const web = new SnapshotWeb(store);
  await store.write("a1", "r1", "<p>r1</p>");
  await store.write("a1", "r2", "<p>r2</p>");
  t.after(async () => {
    await web.close();
    await rm(root, { recursive: true, force: true });
  });
  return { store, web };
}

test("an html card is served whole with the card's CSP", async (t) => {
  const { store, web } = await setup(t);
  const page = "<!doctype html><p>Draft</p>";
  await store.write("a1", "r1", page);
  const { url } = await web.link("a1", "r1", "text/html");
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}$/);
  const response = await fetch(url);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), page);
  assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(response.headers.get("content-security-policy"), CSP);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
});

test("an image card is served as its bytes with its type", async (t) => {
  const { store, web } = await setup(t);
  await store.write("a1", "img", PNG.toString("base64"));
  const response = await fetch((await web.link("a1", "img", "image/png")).url);
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), PNG);
  assert.equal(response.headers.get("content-type"), "image/png");
  assert.equal(response.headers.get("content-security-policy"), IMAGE_CSP);
});

test("an image runs no scripts in the browser, as in the card where it is an inert image", () => {
  assert.doesNotMatch(IMAGE_CSP, /script-src/);
  assert.match(IMAGE_CSP, /^default-src 'none';/);
  assert.match(IMAGE_CSP, /; sandbox$/);
});

test("the probe answers the id to any origin", async (t) => {
  const { web } = await setup(t);
  const { url, probe, id } = await web.link("a1", "r1", "text/html");
  assert.equal(probe, `${new URL(url).origin}/probe`);
  const response = await fetch(probe);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), id);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
});

test("the same card gets the same address", async (t) => {
  const { web } = await setup(t);
  const first = await web.link("a1", "r1", "text/html");
  assert.equal((await web.link("a1", "r1", "text/html")).url, first.url);
  assert.notEqual((await web.link("a1", "r2", "text/html")).url, first.url);
});

test("unknown, wrong and missing addresses get 404", async (t) => {
  const { store, web } = await setup(t);
  const { url } = await web.link("a1", "r1", "text/html");
  const origin = new URL(url).origin;
  assert.equal((await fetch(url, { method: "POST" })).status, 404);
  await store.prune(-1, Date.now());
  assert.equal((await fetch(url)).status, 404);
  assert.equal((await fetch(`${origin}/${"0".repeat(32)}`)).status, 404);
  assert.equal((await fetch(`${origin}/probe/x`)).status, 404);
});

test("link refuses a card without a snapshot", async (t) => {
  const { web } = await setup(t);
  await assert.rejects(web.link("a1", "missing", "text/html"));
});

// A rebound DNS name reaches the listener with its own name as the host.
test("a request for another host gets 404", async (t) => {
  const { web } = await setup(t);
  const { url, probe } = await web.link("a1", "r1", "text/html");
  const status = (address: string) =>
    new Promise<number>((resolve, reject) => {
      get(address, { headers: { host: "evil.example" } }, (response) => {
        response.resume();
        resolve(response.statusCode!);
      }).on("error", reject);
    });
  assert.equal(await status(probe), 404);
  assert.equal(await status(url), 404);
  assert.equal((await fetch(probe)).status, 200);
});

test("link refuses bad ids and other types", async (t) => {
  const { web } = await setup(t);
  await assert.rejects(web.link("../a", "r1", "text/html"));
  await assert.rejects(web.link("a1", "r1", "application/octet-stream"));
});

test("close stops the listener", async (t) => {
  const { web } = await setup(t);
  const { probe } = await web.link("a1", "r1", "text/html");
  await web.close();
  await assert.rejects(fetch(probe));
  await web.close();
});

// Reaches into the private listener: a failure there cannot be produced from outside.
const internals = (web: SnapshotWeb) => web as unknown as { listening: Promise<{ server: Server }> | null };

test("listener errors after the start are logged, never thrown into the daemon", async (t) => {
  const { web } = await setup(t);
  const error = t.mock.method(console, "error", () => {});
  await web.link("a1", "r1", "text/html");
  const { server } = await internals(web).listening!;
  server.emit("error", new Error("accept EMFILE"));
  server.emit("error", new Error("accept EMFILE"));
  assert.equal(error.mock.callCount(), 2);
});

test("close after a failed start resolves", async (t) => {
  const { web } = await setup(t);
  const failed = Promise.reject(new Error("listen EADDRINUSE"));
  failed.catch(() => {});
  internals(web).listening = failed as Promise<{ server: Server }>;
  await web.close();
});
