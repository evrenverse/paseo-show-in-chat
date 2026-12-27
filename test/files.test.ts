import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { allowedRoots, insideRoots, kindOf, mimeOf, resolveAllowed, worktreeRoots } from "../server/files.ts";

let tmp = "";
let cwd = "";
before(async () => {
  tmp = await realpath(await mkdtemp(path.join(os.tmpdir(), "show-in-chat-files-")));
  cwd = path.join(tmp, "proj");
  await mkdir(path.join(cwd, "d.html"), { recursive: true });
  await mkdir(path.join(tmp, "outside"));
  for (const name of ["proj/a.html", "proj/.env", "proj/x.txt", "outside/id_ed25519.png"]) await writeFile(path.join(tmp, name), "x");
  await symlink(path.join(tmp, "outside/id_ed25519.png"), path.join(cwd, "escape.png"));
  await symlink(cwd, path.join(tmp, "link"));
});
after(() => rm(tmp, { recursive: true, force: true }));

test("a relative path resolves against cwd; a missing root is skipped, a symlinked root counts by its real path", async () => {
  const ok = { ok: true, real: path.join(cwd, "a.html"), kind: "html", size: 1 };
  assert.deepEqual(await resolveAllowed("a.html", cwd, [path.join(tmp, "gone"), cwd]), ok);
  assert.deepEqual(await resolveAllowed("a.html", path.join(tmp, "link"), [path.join(tmp, "link")]), ok);
});
test("a relative path missing in cwd is looked up in the other roots, and counts if exactly one has it", async () => {
  const [one, two] = [path.join(tmp, "one"), path.join(tmp, "two")];
  for (const file of ["one/docs/only.html", "one/docs/both.html", "two/docs/both.html"]) {
    await mkdir(path.join(tmp, path.dirname(file)), { recursive: true });
    await writeFile(path.join(tmp, file), "x");
  }
  const roots = [cwd, path.join(tmp, "gone"), one, two];
  assert.deepEqual(await resolveAllowed("docs/only.html", cwd, roots), { ok: true, real: path.join(one, "docs/only.html"), kind: "html", size: 1 });
  // Two worktrees with the same file: a guess could show the wrong one.
  assert.deepEqual(await resolveAllowed("docs/both.html", cwd, roots), { ok: false, error: "not-found" });
  assert.deepEqual(await resolveAllowed("../outside/id_ed25519.png", one, roots), { ok: false, error: "not-allowed" });
});
test("a missing file is not-found", async () =>
  assert.deepEqual(await resolveAllowed("nope.html", cwd, [cwd]), { ok: false, error: "not-found" }));
test(".env, .txt and a directory named like a page are wrong-type", async () => {
  for (const name of [".env", "x.txt", "d.html"]) assert.deepEqual(await resolveAllowed(name, cwd, [cwd]), { ok: false, error: "wrong-type" }, name);
});
test("a symlink in cwd to a file outside, or a path up out of cwd, is not-allowed", async () => {
  for (const name of ["escape.png", "../outside/id_ed25519.png"]) assert.deepEqual(await resolveAllowed(name, cwd, [cwd]), { ok: false, error: "not-allowed" }, name);
});
test("roots compare whole path segments", () => {
  assert.equal(insideRoots("/tmp/claude-1000-x/a.html", ["/tmp/claude-1000"]), false);
  assert.equal(insideRoots("/home/u/projx/a.html", ["/home/u/proj"]), false);
  assert.equal(insideRoots("/home/u/proj", ["/home/u/proj"]), true);
  assert.equal(insideRoots("/home/u/proj/docs/a.html", ["/tmp/claude-1000", "/home/u/proj"]), true);
});
test("the allowed roots are cwd and the session scratchpads", () =>
  assert.deepEqual(allowedRoots("/home/u/proj", 1000), ["/home/u/proj", "/tmp/claude-1000"]));
test("kinds and mimes", () => {
  assert.deepEqual(["a.html", "a.htm", "a.PNG", "a.svg", "a.PDF", "a.txt", ".env"].map(kindOf), ["html", "html", "image", "image", "html", null, null]);
  assert.deepEqual(["a.html", "a.htm", "a.svg", "a.jpg", "a.webp", "a.pdf"].map(mimeOf), ["text/html", "text/html", "image/svg+xml", "image/jpeg", "image/webp", "text/html"]);
});
test("the worktrees of cwd's repository are roots by their real paths, one per path also with a space", async () => {
  const repo = path.join(tmp, "repo");
  const git = (...args: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { stdio: "ignore" });
  await mkdir(path.join(repo, "sub"), { recursive: true });
  git("init", "-q");
  git("commit", "-q", "--allow-empty", "-m", "x");
  git("worktree", "add", "-q", "-b", "b", path.join(tmp, "wt"));
  git("worktree", "add", "-q", "-b", "c", path.join(tmp, "w t"));
  assert.deepEqual((await worktreeRoots(path.join(repo, "sub"))).sort(), [repo, path.join(tmp, "w t"), path.join(tmp, "wt")].sort());
  // A hand-written entry lists any folder, a plain one or another repository's, as a worktree; git must confirm it.
  const other = path.join(tmp, "other");
  execFileSync("git", ["init", "-q", other]);
  for (const [id, target] of [["fake", path.join(tmp, "outside")], ["foreign", other]] as const) {
    await mkdir(path.join(repo, ".git/worktrees", id), { recursive: true });
    await writeFile(path.join(repo, ".git/worktrees", id, "gitdir"), path.join(target, ".git") + "\n");
  }
  assert.deepEqual((await worktreeRoots(path.join(repo, "sub"))).sort(), [repo, path.join(tmp, "w t"), path.join(tmp, "wt")].sort());
});
test("a folder outside any repository has no worktree roots", async () => assert.deepEqual(await worktreeRoots(path.join(tmp, "outside")), []));
