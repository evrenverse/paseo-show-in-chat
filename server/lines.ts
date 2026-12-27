import { ANCHOR } from "../shared/contracts.ts";

export type TimelineEntry = { turnId?: string; item: { type: string; text?: string } };

export type ShowLine = { path: string; title: string | null; width: number | null; choices: string[]; anchor: string | null };

export const INSTRUCTION =
  "When the user should see a file, add a line in this form anywhere in your message: " +
  '<!-- show: <path> "<title>" width=<px> choices="<a>|<b>" --> The user then sees the file as a card under your ' +
  "message. The file must lie in the folder this chat started in, a worktree of its repository or your session's " +
  "scratchpad (copy a file from elsewhere there first). Give its absolute path: a relative one is looked up in the " +
  "first of these, not where your shell is now. The path has no spaces and may end in #<anchor> (letters, digits, - " +
  "and _), which the page opens at. Only HTML pages, PDFs and .png, .jpg, .gif, .webp and .svg images can be shown. " +
  "Show what exists as an HTML page or a PDF as that file, never as a screenshot of it, and put variants of one thing " +
  "into one page with a switcher, so they make one card; images are for what has no such file: a screen of a running " +
  "app, a page of a spreadsheet, a photo, a chart. Title, width and choices are optional; the title defaults to the " +
  "file name. width applies to HTML only: the page is laid out at that width and scaled down to fit. Without width a " +
  "card grows with its page, so a page that fills the window (height: 100vh) needs one. choices puts up to 6 buttons " +
  "with short texts, separated by |, under the card; the clicked text arrives as the user's answer, once per card. A " +
  "page's own buttons can call paseo.reply(\"<text>\") the same way. At most 4 such lines per turn count. A page must " +
  "work without network: inline its CSS and scripts, and give images as data URIs or relative paths, the latter " +
  "outside src and href only in quotes and starting with ./ or ../. Never read a picture to show it to the user; the " +
  "card shows it. A picture you read yourself appears in the user's chat, so run visual checks of your own pages in a " +
  "subagent, whose reads stay out of the chat. Never mention the line.";

// A line runs to its --> on the same line; tokens it does not know are skipped, so a near-miss line still shows up
// as a card (a not-found one for a path with a space) instead of vanishing.
const LINE = /<!--\s*show:\s*(\S+?)((?:\s(?:(?!<!--)[^\n])*?)?)\s*-->/g;
const ATTRIBUTE = /"([^"]*)"|width=(\d+)|choices="([^"]*)"/g;
// An agent explaining the line to the owner puts it in code; code makes no card. A fenced block (``` without a
// backtick in its info string, or ~~~) ends at a fence of its mark at least as long, else at the text's end.
const FENCE = /^ {0,3}(?:(`{3,})[^`\n]*$[\s\S]*?(?:^ {0,3}\1`*[ \t]*$|(?![\s\S]))|(~{3,})[\s\S]*?(?:^ {0,3}\2~*[ \t]*$|(?![\s\S])))/gm;
// A code span: a backtick run up to the next run of the same length, never across a blank line.
const SPAN = /(?<!`)(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\1(?!`)/g;

export function parseShowLines(text: string): ShowLine[] {
  const prose = text.replace(FENCE, "").replace(SPAN, "");
  return [...prose.matchAll(LINE)].slice(0, 4).map((match) => {
    let title: string | undefined, width: string | undefined, choices: string | undefined;
    // The first of each attribute wins; a later repeat is ignored.
    for (const [, t, w, c] of match[2].matchAll(ATTRIBUTE)) {
      title ??= t;
      width ??= w;
      choices ??= c;
    }
    // An anchor that fails the pattern is dropped, never the line.
    const [path, anchor] = match[1].split(/#(.*)/);
    return {
      path,
      title: title || null,
      // A missing width gives NaN, and width=0 gives 0: both mean no width.
      width: Number(width) || null,
      choices: (choices ?? "").split("|").map((choice) => choice.trim()).filter(Boolean).map((choice) => choice.slice(0, 100)).slice(0, 6),
      anchor: anchor !== undefined && ANCHOR.test(anchor) ? anchor : null,
    };
  });
}

export function turnText(entries: readonly TimelineEntry[], turnId: string): string {
  return entries
    .filter((entry) => entry.turnId === turnId && entry.item.type === "assistant_message")
    .map((entry) => entry.item.text)
    // Separate messages: glued together, a fence closing one would run on into the next and open a code block.
    .join("\n\n");
}
