import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { access, chmod, mkdir, mkdtemp, readFile, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import contribute from "../index.server.ts";
import { INSTRUCTION } from "../server/lines.ts";
import { SnapshotStore, validId } from "../server/store.ts";
import { cardData } from "../shared/contracts.ts";
import { A4, tinyPdf, withPoppler } from "./tiny-pdf.ts";

type Handler = (first: unknown, context: unknown) => unknown;
type Row = { type: string; id: string; kind: string; version: number; data: Record<string, unknown> };

const home = await mkdtemp(path.join(tmpdir(), "show-home-"));
process.env.PASEO_HOME = home;
test.after(() => rm(home, { recursive: true, force: true }));

const MB = 1024 * 1024;
const PNG = Buffer.from("89504e470d0a1a0a", "hex");
const openRequest = (over: object = {}) => ({ agentId: "a1", provider: "claude", purpose: "interactive", background: false, ...over });
const exists = (file: string) => access(file).then(() => true, () => false);

async function setup(t: TestContext) {
  t.mock.method(console, "log", () => {});
  const error = t.mock.method(console, "error", () => {});
  const hooks = new Map<string, Handler>();
  const handlers = new Map<string, Handler>();
  const stop = contribute({
    addHook: (name: string, handler: Handler) => hooks.set(name, handler),
    handle: (contract: { name: string }, handler: Handler) => handlers.set(contract.name, handler),
  } as unknown as PluginServerContext);
  t.after(stop);

  const cwd = await mkdtemp(path.join(tmpdir(), "show-cwd-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  let said = "";
  const refetch = t.mock.fn(async (_options: unknown): Promise<unknown> => ({
    entries: [{ turnId: "t1", item: { type: "assistant_message", text: said } }],
  }));
  const append = t.mock.fn(async (_row: Row) => {});
  const send = t.mock.fn(async (_text: string, _options: unknown) => {});
  const refresh = t.mock.fn(async (): Promise<unknown> => ({ agent: { archivedAt: null } }));
  const ref = t.mock.fn((_agentId: string) => ({ timeline: { refetch, append }, refresh, send }));
  const paseo = { agents: { ref } };
  const agent = { id: "a1", cwd, background: false };

  const hook = (name: string, payload: unknown) => hooks.get(name)!(payload, { paseo });
  const turn = (text: string, over: object = {}) => {
    said = text;
    return hook("agent.turn.after", { agent, turnId: "t1", outcome: { kind: "completed" }, ...over });
  };
  const rpc = (name: string, input: object) => handlers.get(name)!(input, { paseo }) as Promise<unknown>;
  const read = (rowId: string) => rpc("show-in-chat.read", { agentId: "a1", rowId, offset: 0 });
  const reply = (rowId: string, text: string) => rpc("show-in-chat.reply", { agentId: "a1", rowId, text });
  const link = (rowId: string, mime: string) => rpc("show-in-chat.link", { agentId: "a1", rowId, mime }) as Promise<{ url: string }>;
  const rows = () => append.mock.calls.map((call) => call.arguments[0]);
  const file = (name: string, content: string | Buffer) => writeFile(path.join(cwd, name), content);
  return { cwd, agent, hook, turn, read, reply, link, rows, file, refetch, refresh, send, ref, error };
}

test("open.before appends the instruction, not for background agents nor history opens", async (t) => {
  const { hook } = await setup(t);
  assert.deepEqual(await hook("agent.open.before", { request: openRequest({ appendSystemPrompt: ["x"] }) }), openRequest({ appendSystemPrompt: ["x", INSTRUCTION] }));
  assert.equal(await hook("agent.open.before", { request: openRequest({ background: true }) }), undefined);
  assert.equal(await hook("agent.open.before", { request: openRequest({ purpose: "history" }) }), undefined);
});

test("a show line of a completed turn appends a card whose snapshot read returns the page", async (t) => {
  const { turn, read, rows, file, refetch, ref, error } = await setup(t);
  const page = "<!doctype html><p>Draft</p>";
  await file("page.html", page);
  assert.equal(await turn('Here.\n<!-- show: page.html "Page" width=1280 -->'), undefined);
  assert.deepEqual(ref.mock.calls[0]!.arguments, ["a1"]);
  assert.deepEqual(refetch.mock.calls[0]!.arguments, [{ direction: "tail", limit: 1, wholeTurns: true }]);
  const [row, ...rest] = rows();
  assert.deepEqual(rest, []);
  assert.ok(validId(row!.id));
  const data = { rowId: row!.id, title: "Page", path: "page.html", kind: "html", mime: "text/html", width: 1280, bytes: page.length, error: null, choices: [], anchor: null };
  assert.deepEqual(row, { type: "plugin", id: row!.id, kind: "card", version: 1, data });
  assert.deepEqual(cardData.parse(row!.data), data);
  assert.deepEqual(await read(row!.id), { chunk: page, total: page.length });
  assert.equal(await readFile(path.join(home, "plugin-data", "show-in-chat", "a1", `${row!.id}.snap`), "utf8"), page);
  assert.equal(error.mock.callCount(), 0);
});

test("a line's choices reach its row", async (t) => {
  const { turn, rows, file } = await setup(t);
  await file("page.html", "<p>x</p>");
  await turn('<!-- show: page.html choices="A|B" -->');
  assert.deepEqual(rows()[0]!.data.choices, ["A", "B"]);
  assert.deepEqual(cardData.parse(rows()[0]!.data).choices, ["A", "B"]);
});

test("a line's anchor reaches its row apart from the path, an error row has none", async (t) => {
  const { turn, rows, file } = await setup(t);
  await file("page.html", "<p>x</p>");
  await turn("<!-- show: page.html#draft-a --> <!-- show: missing.html#draft-a -->");
  assert.deepEqual(rows().map(({ data: { path, anchor, error } }) => ({ path, anchor, error })), [
    { path: "page.html", anchor: "draft-a", error: null },
    { path: "missing.html", anchor: null, error: "not-found" },
  ]);
  assert.equal(cardData.parse(rows()[0]!.data).anchor, "draft-a");
  assert.equal(cardData.parse({ ...rows()[0]!.data, anchor: undefined }).anchor, null);
});

test("a page in another worktree of cwd's repository is allowed, one outside it is not", async (t) => {
  const { cwd, turn, rows } = await setup(t);
  const other = await mkdtemp(path.join(tmpdir(), "show-wt-"));
  t.after(() => rm(other, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { stdio: "ignore" });
  git("init", "-q");
  git("commit", "-q", "--allow-empty", "-m", "x");
  git("worktree", "add", "-q", "-b", "b", path.join(other, "wt"));
  await writeFile(path.join(other, "wt", "page.html"), "<p>x</p>");
  await writeFile(path.join(other, "page.html"), "<p>x</p>");
  await turn(`<!-- show: ${path.join(other, "wt", "page.html")} --> <!-- show: ${path.join(other, "page.html")} -->`);
  assert.deepEqual(rows().map((row) => row.data.error), [null, "not-allowed"]);
});

test("a page reached by a symlink inlines images next to its real file", async (t) => {
  const { cwd, turn, read, rows, file } = await setup(t);
  await mkdir(path.join(cwd, "drafts"));
  await file("drafts/page.html", '<img src="dot.png">');
  await file("drafts/dot.png", PNG);
  await symlink(path.join(cwd, "drafts", "page.html"), path.join(cwd, "link.html"));
  await turn("<!-- show: link.html -->");
  const inlined = `<img src="data:image/png;base64,${PNG.toString("base64")}">`;
  const [row] = rows();
  assert.deepEqual(row!.data, { rowId: row!.id, title: "link.html", path: "link.html", kind: "html", mime: "text/html", width: null, bytes: inlined.length, error: null, choices: [], anchor: null });
  assert.deepEqual(await read(row!.id), { chunk: inlined, total: inlined.length });
});

test("an image card carries base64 of the file and no width", async (t) => {
  const { turn, read, rows, file } = await setup(t);
  await file("shot.png", PNG);
  await turn("<!-- show: shot.png width=640 -->");
  const [row] = rows();
  assert.deepEqual(row!.data, { rowId: row!.id, title: "shot.png", path: "shot.png", kind: "image", mime: "image/png", width: null, bytes: PNG.length, error: null, choices: [], anchor: null });
  const base64 = PNG.toString("base64");
  assert.deepEqual(await read(row!.id), { chunk: base64, total: base64.length });
});

test("a PDF gets the card of a page, also with a name like an option, and ignores width and anchor", withPoppler, async (t) => {
  const { turn, read, rows, file } = await setup(t);
  await file("-r.pdf", tinyPdf([A4]));
  await turn('<!-- show: -r.pdf#page-2 width=640 choices="A|B" -->');
  const [row] = rows();
  const { chunk, total } = (await read(row!.id)) as { chunk: string; total: number };
  assert.match(chunk, /^<!doctype html>[^]*<img alt="Page 1" src="data:image\/jpeg;base64,/);
  assert.deepEqual(row!.data, { rowId: row!.id, title: "-r.pdf", path: "-r.pdf", kind: "html", mime: "text/html", width: null, bytes: total, error: null, choices: ["A", "B"], anchor: null });
});

test("a PDF that cannot be shown gets a card with its own reason", withPoppler, async (t) => {
  const { turn, rows, file } = await setup(t);
  await file("locked.pdf", tinyPdf([A4], { locked: true }));
  await file("big.pdf", Buffer.alloc(21 * MB));
  await turn("<!-- show: locked.pdf --> <!-- show: big.pdf --> <!-- show: missing.pdf -->");
  assert.deepEqual(
    rows().map(({ data: { error, reason } }) => [error, reason]),
    [
      // An error of its own would fail the schema of an app that still runs the older client.
      ["too-large", "The PDF is protected with a password."],
      ["too-large", undefined],
      ["not-found", undefined],
    ],
  );
  assert.equal(cardData.parse(rows()[0]!.data).reason, "The PDF is protected with a password.");
});

test("refused lines still get a card with the reason and no snapshot", async (t) => {
  const { turn, read, rows, file } = await setup(t);
  await file("big.html", Buffer.alloc(21 * MB));
  await file("big.png", Buffer.alloc(21 * MB));
  await file("notes.txt", "text");
  await turn('<!-- show: missing.html choices="A|B" --> <!-- show: big.html choices="A|B" --> <!-- show: big.png --> <!-- show: notes.txt -->');
  const card = (name: string, kind: string, mime: string, bytes: number, error: string) => ({ title: name, path: name, kind, mime, width: null, bytes, error, choices: [], anchor: null });
  assert.deepEqual(
    rows().map((row) => row.data),
    [
      card("missing.html", "html", "text/html", 0, "not-found"),
      card("big.html", "html", "text/html", 21 * MB, "too-large"),
      card("big.png", "image", "image/png", 21 * MB, "too-large"),
      card("notes.txt", "html", "application/octet-stream", 0, "wrong-type"),
    ].map((data, i) => ({ rowId: rows()[i]!.id, ...data })),
  );
  for (const row of rows()) await assert.rejects(read(row.id) as Promise<unknown>);
});

test("failed cards tell the agent once, with path and reason, behind a turn that has already begun", async (t) => {
  const { turn, file, send } = await setup(t);
  await file("ok.html", "<p>x</p>");
  await file("cut.pdf", "not a PDF");
  await turn("<!-- show: ok.html -->");
  assert.equal(send.mock.callCount(), 0);
  await turn("<!-- show: missing.html --> <!-- show: ok.html --> <!-- show: cut.pdf -->");
  assert.equal(send.mock.callCount(), 1);
  const [text, options] = send.mock.calls[0]!.arguments;
  assert.match(text, /\nmissing\.html: File not found\.\ncut\.pdf: .*(damaged|Poppler).*\n/);
  assert.ok(!text.includes("ok.html"));
  assert.deepEqual(options, { activeTurnBehavior: "queue" });
});

test("the turn right after the message about a failed card sends none, a later one does", async (t) => {
  const { turn, send } = await setup(t);
  const line = "<!-- show: missing.html -->";
  await turn(line);
  await turn(line);
  assert.equal(send.mock.callCount(), 1);
  await turn(line);
  assert.equal(send.mock.callCount(), 2);
  // The turn after the message may also fail or be stopped.
  await turn("", { outcome: { kind: "canceled", reason: "stopped" } });
  await turn(line);
  assert.equal(send.mock.callCount(), 3);
});

test("an agent archived or deleted meanwhile is not woken by a failed card", async (t) => {
  const { agent, hook, turn, refresh, rows, send } = await setup(t);
  const line = "<!-- show: missing.html -->";
  for (const found of [{ agent: { archivedAt: "2026-12-27T10:00:00.000Z" } }, { agent: null }, null]) {
    refresh.mock.mockImplementationOnce(async () => found);
    await turn(line);
  }
  assert.equal(rows().length, 3);
  assert.equal(send.mock.callCount(), 0);
  // One archived after its message starts afresh when it comes back.
  await turn(line);
  await hook("agent.archive.after", { agent, archivedAt: "2026-12-27T10:00:00.000Z" });
  await turn(line);
  assert.equal(send.mock.callCount(), 2);
});

test("a line whose file cannot be read gets a too-large card and the next line its own", async (t) => {
  const { cwd, turn, rows, file, error } = await setup(t);
  await file("locked.html", "<p>x</p>");
  await chmod(path.join(cwd, "locked.html"), 0);
  await file("ok.html", "<p>ok</p>");
  await turn("<!-- show: locked.html --> <!-- show: ok.html -->");
  assert.deepEqual(
    rows().map((row) => [row.data.path, row.data.error]),
    [
      ["locked.html", "too-large"],
      ["ok.html", null],
    ],
  );
  assert.equal(error.mock.callCount(), 1);
});

test("a snapshot that cannot be written still gives the line a too-large card", async (t) => {
  const broken = await mkdtemp(path.join(tmpdir(), "show-home-broken-"));
  t.after(() => rm(broken, { recursive: true, force: true }));
  // The store's folder is a regular file, so its mkdir fails, also as root.
  await writeFile(path.join(broken, "plugin-data"), "");
  process.env.PASEO_HOME = broken;
  const { turn, read, rows, file } = await setup(t).finally(() => (process.env.PASEO_HOME = home));
  await file("page.html", "<p>x</p>");
  await turn("<!-- show: page.html --> <!-- show: page.html -->");
  assert.deepEqual(
    rows().map((row) => [row.data.path, row.data.error]),
    [
      ["page.html", "too-large"],
      ["page.html", "too-large"],
    ],
  );
  await assert.rejects(read(rows()[0]!.id));
});

test("the same path twice gives two cards that keep the text of their turn", async (t) => {
  const { turn, read, rows, file } = await setup(t);
  await file("page.html", "old");
  await turn("<!-- show: page.html --> <!-- show: page.html -->");
  await file("page.html", "new");
  const [first, second] = rows();
  assert.notEqual(first!.id, second!.id);
  assert.deepEqual(await read(first!.id), { chunk: "old", total: 3 });
  assert.deepEqual(await read(second!.id), { chunk: "old", total: 3 });
});

test("no card for a failed turn, a background agent or a turn without show lines", async (t) => {
  const { agent, turn, rows, file, refetch } = await setup(t);
  await file("page.html", "x");
  const line = "<!-- show: page.html -->";
  await turn(line, { outcome: { kind: "failed", error: { message: "boom" } } });
  await turn(line, { turnId: null });
  await turn(line, { agent: { ...agent, background: true } });
  assert.equal(refetch.mock.callCount(), 0);
  await turn("Done, no picture.");
  assert.deepEqual(rows(), []);
});

test("a turn that a newer one already follows still gets its card", async (t) => {
  const { turn, rows, file, refetch } = await setup(t);
  await file("page.html", "<p>x</p>");
  const ended = { turnId: "t1", item: { type: "assistant_message", text: "<!-- show: page.html -->" } };
  const newer = [
    { turnId: "t2", item: { type: "user_message", text: "Next." } },
    { turnId: "t2", item: { type: "assistant_message", text: "<!-- show: other.html -->" } },
  ];
  refetch.mock.mockImplementation(async (options) => ({ entries: (options as { limit: number }).limit === 1 ? newer : [ended, ...newer] }));
  await turn("");
  assert.deepEqual(rows().map((row) => row.data.path), ["page.html"]);
});

test("a hook logs its own failure and returns nothing", async (t) => {
  const { hook, turn, refetch, rows, error } = await setup(t);
  refetch.mock.mockImplementation(async () => {
    throw new Error("offline");
  });
  assert.equal(await turn("<!-- show: page.html -->"), undefined);
  for (const name of ["agent.open.before", "agent.turn.after"]) assert.equal(await hook(name, undefined), undefined);
  assert.equal(error.mock.callCount(), 3);
  assert.deepEqual(rows(), []);
});

test("a reply reaches the agent once per card", async (t) => {
  const { turn, reply, rows, file, send, ref } = await setup(t);
  await file("choice.html", "<button>A</button>");
  await turn("<!-- show: choice.html -->");
  const [row] = rows();
  assert.deepEqual(await reply(row!.id, "Option A"), { status: "sent" });
  assert.deepEqual(ref.mock.calls.at(-1)!.arguments, ["a1"]);
  assert.deepEqual(send.mock.calls[0]!.arguments, ["Option A", { activeTurnBehavior: "steer" }]);
  assert.deepEqual(await reply(row!.id, "Option B"), { status: "answered" });
  assert.deepEqual(await reply("../a1", "x"), { status: "failed" });
  assert.deepEqual(await reply("unknown-row", "x"), { status: "failed" });
  assert.equal(send.mock.callCount(), 1);
});

test("a failed send spends the card's reply", async (t) => {
  const { turn, reply, rows, file, send, error } = await setup(t);
  await file("choice.html", "<button>A</button>");
  await turn("<!-- show: choice.html -->");
  send.mock.mockImplementation(async () => {
    throw new Error("agent gone");
  });
  const [row] = rows();
  assert.deepEqual(await reply(row!.id, "A"), { status: "failed" });
  assert.equal(error.mock.callCount(), 1);
  assert.deepEqual(await reply(row!.id, "A"), { status: "answered" });
  assert.equal(send.mock.callCount(), 1);
});

test("a claim that throws fails the reply, logged, and sends nothing", async (t) => {
  const { turn, reply, rows, file, send, error } = await setup(t);
  await file("choice.html", "<button>A</button>");
  await turn("<!-- show: choice.html -->");
  t.mock.method(SnapshotStore.prototype, "claimReply", async () => {
    throw new Error("disk gone");
  });
  assert.deepEqual(await reply(rows()[0]!.id, "A"), { status: "failed" });
  assert.equal(error.mock.callCount(), 1);
  assert.equal(send.mock.callCount(), 0);
});

test("the plugin start prunes snapshots older than 30 days", async (t) => {
  const folder = path.join(home, "plugin-data", "show-in-chat", "old-agent");
  await mkdir(folder, { recursive: true });
  const old = path.join(folder, "old-row.snap");
  await writeFile(old, "x");
  const days31 = (Date.now() - 31 * 24 * 3600 * 1000) / 1000;
  await utimes(old, days31, days31);
  await setup(t);
  for (let i = 0; i < 100 && (await exists(old)); i++) await sleep(10);
  assert.equal(await exists(old), false);
});

test("a card's link serves its page", async (t) => {
  const { turn, link, rows, file } = await setup(t);
  const page = "<!doctype html><p>Draft</p>";
  await file("page.html", page);
  await turn("<!-- show: page.html -->");
  const { url } = await link(rows()[0]!.id, "text/html");
  assert.equal(await (await fetch(url)).text(), page);
});
