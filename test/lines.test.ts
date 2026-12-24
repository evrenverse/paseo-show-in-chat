import { test } from "node:test";
import assert from "node:assert/strict";
import { INSTRUCTION, parseShowLines, turnText } from "../server/lines.ts";

test("path, title and width", () =>
  assert.deepEqual(parseShowLines('a <!-- show: docs/x.html "Draft A" width=1280 --> b'),
    [{ path: "docs/x.html", title: "Draft A", width: 1280, choices: [], anchor: null }]));
test("title and width are optional", () =>
  assert.deepEqual(parseShowLines("<!--show:/tmp/claude-1000/s.png-->"), [{ path: "/tmp/claude-1000/s.png", title: null, width: null, choices: [], anchor: null }]));
test("at most four lines", () => assert.equal(parseShowLines("<!-- show: a.png -->".repeat(6)).length, 4));
test("other comments are not lines", () => assert.deepEqual(parseShowLines('<!-- replies: ["yes"] --> <!-- shows: a.png -->'), []));
test("show lines in code blocks and code spans are examples, not lines", () => {
  const line = "<!-- show: a.png -->";
  for (const text of [
    "```html\n" + line + "\n```",
    "Like this:\n  ~~~\n" + line + "\n  ~~~~\nDone.",
    "````\n```\n" + line + "\n```\n````",
    "```\n" + line,
    "Write `" + line + "` in the message.",
    "``a ` " + line + "``",
  ]) assert.deepEqual(parseShowLines(text), [], JSON.stringify(text));
});
test("a show line outside code still counts", () =>
  assert.deepEqual(
    parseShowLines("Like `<!-- show: x.html -->`:\n~~~\n<!-- show: y.html -->\n~~~\n`a` <!-- show: z.html --> `b`\n```js\n`\n```"),
    [{ path: "z.html", title: null, width: null, choices: [], anchor: null }],
  ));
test("a lone backtick does not hide a show line in the next paragraph", () =>
  assert.equal(parseShowLines("The `switch\n\n<!-- show: a.png -->\n\nand `b`").length, 1));
test("attributes in any order, with choices", () =>
  assert.deepEqual(parseShowLines('<!-- show: a.html width=900 "T" choices="Take A|Take B" -->'),
    [{ path: "a.html", title: "T", width: 900, choices: ["Take A", "Take B"], anchor: null }]));
test("choices are trimmed, empties dropped, at most six of at most 100 characters", () => {
  const choices = (value: string) => parseShowLines(`<!-- show: a.png choices="${value}" -->`)[0]!.choices;
  assert.deepEqual(choices(" A | |B|"), ["A", "B"]);
  assert.deepEqual(choices("|"), []);
  assert.deepEqual(choices(""), []);
  assert.deepEqual(choices("1|2|3|4|5|6|7"), ["1", "2", "3", "4", "5", "6"]);
  assert.deepEqual(choices("x".repeat(150)), ["x".repeat(100)]);
});
test("a near-miss line still makes a card from what it understands", () =>
  assert.deepEqual(parseShowLines(`<!-- show: a.html title="T" width=1280px height=800 'x' --> <!-- show: my file.html -->`), [
    { path: "a.html", title: "T", width: 1280, choices: [], anchor: null },
    { path: "my", title: null, width: null, choices: [], anchor: null },
  ]));
test("a show line without its own --> takes nothing from the next line or the next comment", () => {
  for (const text of ['<!-- show: a.png "T"\nmore -->', '<!-- show: a.png <!-- replies: ["x"] -->'])
    assert.deepEqual(parseShowLines(text), [], JSON.stringify(text));
});
test("the first of a repeated attribute wins", () =>
  assert.deepEqual(parseShowLines('<!-- show: a.png "One" "Two" width=1 width=2 choices="A" choices="B" -->'),
    [{ path: "a.png", title: "One", width: 1, choices: ["A"], anchor: null }]));
test("a path may end in an anchor, kept only when it is letters, digits, - and _ up to 64", () => {
  assert.deepEqual(parseShowLines("<!-- show: docs/page.html#section-2 width=1280 -->"),
    [{ path: "docs/page.html", title: null, width: 1280, choices: [], anchor: "section-2" }]);
  const line = (target: string) => parseShowLines(`<!-- show: ${target} -->`)[0]!;
  assert.deepEqual([line("a.html").path, line("a.html").anchor], ["a.html", null]);
  assert.deepEqual([line("a.html#x.y").path, line("a.html#x.y").anchor], ["a.html", null]);
  assert.deepEqual([line(`a.html#${"x".repeat(65)}`).path, line(`a.html#${"x".repeat(65)}`).anchor], ["a.html", null]);
  assert.equal(line(`a.html#${"x".repeat(64)}`).anchor, "x".repeat(64));
});
test("the instruction names the line and forbids mentioning it", () => {
  assert.ok(INSTRUCTION.includes('<!-- show: <path> "<title>" width=<px> choices="<a>|<b>" -->'));
  for (const part of ["scratchpad", "worktree", "screenshot", "choices", "subagent", "paseo.reply", "network", "Never mention", "#<anchor>", "100vh"])
    assert.ok(INSTRUCTION.includes(part), part);
  assert.ok(!/last line/i.test(INSTRUCTION));
});
test("a turn's messages stay apart, so a fence closing one message does not swallow the next", () => {
  const message = (text: string, turnId = "t1") => ({ turnId, item: { type: "assistant_message", text } });
  const entries = [message("```\ncode\n```"), { turnId: "t1", item: { type: "tool_call" } }, message("Done. <!-- show: a.png -->"), message("x", "t2")];
  assert.equal(parseShowLines(turnText(entries, "t1")).length, 1);
});
