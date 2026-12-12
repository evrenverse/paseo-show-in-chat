import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, truncate, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { inlineImages } from "../server/inline.ts";
import { MAX_BYTES } from "../shared/contracts.ts";

// tmp/outside.png lies outside root; sub is root/sub.
let tmp = "";
let root = "";
let sub = "";
before(async () => {
  tmp = await realpath(await mkdtemp(path.join(os.tmpdir(), "show-in-chat-inline-")));
  root = path.join(tmp, "root");
  sub = path.join(root, "sub");
  await mkdir(path.join(sub, "img"), { recursive: true });
  await mkdir(path.join(root, "docs/pages"), { recursive: true });
  await mkdir(path.join(root, "assets/images"), { recursive: true });
  for (const name of ["root/sub/img/a.png", "root/up.webp", "outside.png", "root/sub/a.css"]) await writeFile(path.join(tmp, name), name);
  for (const name of ["photo.webp", "logo.webp"]) await writeFile(path.join(root, "assets/images", name), name);
  await symlink(path.join(tmp, "outside.png"), path.join(sub, "escape.png"));
});
after(() => rm(tmp, { recursive: true, force: true }));

test("attribute and string-literal references become data URIs", async () => {
  const out = await inlineImages(`<img src="img/a.png"><script>const L='../up.webp'</script>`, sub, [root]);
  assert.match(out, /src="data:image\/png;base64,/);
  assert.match(out, /'data:image\/webp;base64,/);
});
test("single-quoted and unquoted attribute values are inlined too", async () => {
  const uri = "data:image/png;base64," + Buffer.from("root/sub/img/a.png").toString("base64");
  assert.equal(await inlineImages(`<img src='img/a.png'><img src=img/a.png alt=x><a href=img/a.png>a</a>`, sub, [root]),
    `<img src='${uri}'><img src=${uri} alt=x><a href=${uri}>a</a>`);
  const html = `<img src='nope.png'><img src=../../outside.png>`;
  assert.equal(await inlineImages(html, sub, [root]), html);
});
test("an inlined attribute keeps its own quotes, so a JS string or an event attribute around it stays intact", async () => {
  const uri = "data:image/png;base64," + Buffer.from("root/sub/img/a.png").toString("base64");
  assert.equal(await inlineImages(`<script>const h = "<img src='img/a.png'>";</script>`, sub, [root]),
    `<script>const h = "<img src='${uri}'>";</script>`);
  assert.equal(await inlineImages(`<img onclick="this.src='img/a.png'">`, sub, [root]), `<img onclick="this.src='${uri}'">`);
});
test("a page whose images pass the snapshot cap is refused before they are read", async () => {
  // A sparse file: its size is the cap, reading it would cost that much memory.
  await writeFile(path.join(sub, "huge.png"), "");
  await truncate(path.join(sub, "huge.png"), MAX_BYTES);
  await assert.rejects(inlineImages(`<img src="huge.png">`, sub, [root]), RangeError);
});
test("outside roots, missing files, web addresses and non-images stay", async () => {
  const html = `<img src="../../outside.png"><img src="nope.png"><img src="https://x/y.png"><link href="a.css">`;
  assert.equal(await inlineImages(html, sub, [root]), html);
});
test("a symlinked image that leaves the roots stays", async () => {
  // sub/escape.png is a symlink to a PNG outside root
  const html = `<img src="escape.png">`;
  assert.equal(await inlineImages(html, sub, [root]), html);
});
test("a screen draft's image and script references carry the file's bytes", async () => {
  // Each of these files holds its own name.
  const uri = (name: string) => "data:image/webp;base64," + Buffer.from(name).toString("base64");
  const photo = "../../assets/images/photo.webp";
  const logo = "../../assets/images/logo.webp";
  const html = `<img src="${photo}"><img src="${photo}"><script>A = '${logo}'; B = "${photo}"</script>`;
  assert.equal(await inlineImages(html, path.join(root, "docs/pages"), [root]),
    `<img src="${uri("photo.webp")}"><img src="${uri("photo.webp")}"><script>A = '${uri("logo.webp")}'; B = "${uri("photo.webp")}"</script>`);
});
