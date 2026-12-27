# Show in chat for Paseo

Your [Paseo](https://paseo.sh) agent shows you the page, the PDF or the picture it made, right under its message, on
your phone too. Showing a file costs the agent one hidden line; the file is not read into its context for that.

<p>
  <img src="docs/images/page.png" width="32%" alt="An HTML draft as a card in the chat, with the two answer buttons Take A and Take B under it">
  <img src="docs/images/pdf.png" width="32%" alt="A PDF as a card that shows its pages one below the other">
  <img src="docs/images/answer.png" width="32%" alt="A button inside a shown page sends an answer to the agent, after you confirm it in a dialog">
</p>

The pictures show invented files in a simplified Paseo window.

- **Pages that work:** HTML runs its scripts in a sandboxed frame, scaled down to the card if it was made for a wide
  screen.
- **PDFs and images:** a PDF shows its pages, an image shows as itself.
- **Answer with a click:** up to six buttons under the card, or the page's own, send your choice to the agent.
- **Show full size** opens the file on its own screen. On the computer that runs Paseo's daemon, **Show in default
  browser** opens it in the system's browser.
- **It stays as it was:** for 30 days a card shows the file as it was when the turn ended, even if the agent changes it
  later.

## Install

```sh
paseo plugin add git:evrenverse/paseo-show-in-chat
```

You need:

- a Paseo daemon 0.20.0 or newer with plugins switched on; Paseo ships with them off:

  ```sh
  paseo daemon config set pluginsEnabled true
  ```

- for PDFs, [Poppler](https://poppler.freedesktop.org) on the daemon's computer (`pdftoppm` and `pdfinfo`, the package
  `poppler-utils` on Debian and Ubuntu, `poppler` in Homebrew).

The plugin runs on the daemon, and every app connected to that daemon shows the cards.

To install a release instead of `main`, add its tag, for example `--ref v0.4.1`. The
[releases](https://github.com/evrenverse/paseo-show-in-chat/releases) list every version. A plain `update` offers `main`
again, so name the release there too.

## Update and remove

```sh
paseo plugin update show-in-chat                # review and apply what is on main
paseo plugin update show-in-chat --ref v0.4.1   # switch to a release
paseo plugin remove show-in-chat
```

## Use

Ask for something to look at: "show me two drafts", "show me the PDF". The agent knows how; it writes a line such as

```html
<!-- show: /home/you/shop/docs/draft.html#pricing "Checkout draft" width=1280 choices="Take A|Take B" -->
```

| Part | Meaning |
| --- | --- |
| path | absolute, without spaces. A relative path is looked up in the folder the chat started in, then in the other worktrees of its repository, where it counts if exactly one has the file. An optional `#anchor` opens the page there |
| title | optional, defaults to the file name |
| `width` | HTML pages only. The page is laid out at that width and scaled down to fit the card. Without it the card grows with its page up to 900 px and then scrolls, so a page that fills the window (`height: 100vh`) needs one |
| `choices` | up to 6 buttons under the card. The clicked text goes to the agent at once, as your answer |

- A page's own buttons can call `paseo.reply("text")`; you confirm it in a dialog. Each card sends at most one answer.
- The cards appear when the turn ends; a stopped or failed turn makes none. Up to 4 lines per turn make cards, and a
  line inside a code block or code span makes none.
- A mistake shows up as a card instead of nothing: a line with a token the plugin does not know still makes a card from
  what it understands, and a path with a space gives "File not found". After a turn with a card that could not show its
  file the agent gets one message with the path and the reason, so it can write the line again. The turn that follows
  triggers no second one.

### What can be shown

- HTML pages (`.html`, `.htm`), PDFs (`.pdf`) and `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp` and `.svg` images, up to
  20 MB. A larger file is not read.
- Files in the agent's working folder, in a worktree that git confirms as one of the same repository, or in the
  Claude Code scratch folder `/tmp/claude-<uid>`, which all Claude Code sessions of the user share. Anything else
  is refused.
- Images a page references by relative path in a `src` or `href` value, or anywhere in quotes starting with `./` or
  `../` (a script string, a CSS `url("./a.png")`), are inlined and count toward the 20 MB.

## Limits

- Pages load nothing from the network: inline CSS and scripts, no web fonts or CDN scripts. What a hostile page can
  still send out is under [Security](#security).
- Images in other CSS `url()`s, in a `srcset` with sizes and at paths with a query or `%20` are not inlined.
- A PDF is turned into pictures of its pages, so its text cannot be selected or searched. The card shows the first 30
  pages, or fewer when these pass 20 MB or take longer than 20 seconds, and then ends with a line such as "30 of 221
  pages". Pages are drawn at 130 dpi, large formats with 4,000 pixels on the longer edge; on a wide screen a click
  enlarges them. An `#anchor` and a `width` are ignored. A PDF with a password is not shown.
- Providers that ignore appended system prompts never get the instruction, so their agents show no cards.
- Cards older than 30 days lose their file and say that it could not be loaded.
- On Android, two fingers zoom in **Show full size**, up to 4x or to the page's own size if that is more, and one finger
  scrolls the zoomed page. Paseo's frame turns the WebView's own pinch zoom off there. The first tap on a card that is
  only partly in view also makes the chat scroll to it; the tap still counts.

## What it does on your machine

Paseo runs plugins unsandboxed, so here is everything this one touches:

- It appends an instruction of about 1,850 characters (roughly 450 tokens) to the system prompt of every agent that is
  not a background agent (`INSTRUCTION` in `server/lines.ts`). Installing, removing or updating the plugin changes it.
  Paseo then reopens each idle session right before its next message, which restarts the provider session and misses
  the prompt cache once.
- When a turn completes, it reads that turn's messages to find the lines, and then the files they name and the images a
  page references, if they lie in the allowed folders. It asks `git` for the worktrees of the agent's repository, and
  runs `pdfinfo` and `pdftoppm` for a PDF; its page pictures go through a temporary folder that is deleted right after.
- It stores a snapshot of each shown file in `$PASEO_HOME/plugin-data/show-in-chat/` (default `~/.paseo`). Those older
  than 30 days are removed when the plugin starts. Removing the plugin leaves that folder in place; delete it by hand if
  you want the snapshots gone.
- It sends an agent your answer when you click one, and one message of its own when a card could not show its file.
- It opens a listener on `127.0.0.1` for **Show in default browser**, see [Security](#security).
- It makes no network requests. What a shown page can do is under [Security](#security).

## Security

Pages run in Paseo's sandboxed `HtmlFrame`. They cannot reach the Paseo session, its storage or cookies, and the
frame's Content Security Policy blocks fetch, XHR, WebSockets, forms, popups and loading anything from the network.
That keeps an ordinary page offline: a stray link, a CDN script or a web font goes nowhere.

It does not stop a hostile page, one written by a prompt-injected agent or taken from an untrusted repository. A page
with scripts can still send data out through channels the policy does not cover. Measured in December 2026 against
Paseo 0.21.1's web frame in Chrome 159, Firefox 159 and WebKit 27.2:

- **WebRTC**, in every engine: STUN and TURN requests to any host or IP address. Removing `RTCPeerConnection` from the
  page does not help, as a child frame the page creates brings its own.
- **Navigation**, on web: a page that loads another address sends that request before Paseo stops it and blanks the
  frame. The card loads the page again up to three times, as Paseo also blanks pages that were only slow, so the
  request goes out up to four times; then the card says so. Chrome also looks up and connects to the host of a frame
  the page creates.
- **Link hints** in Firefox: `<link rel=preconnect>` looks up and connects to its host.

The native apps were not tested. The allowed folders guard against mistakes, such as a path that leaves the workspace
by accident, not against a hostile agent, which can copy any file it can read into its working folder.

So a card opens no channel to an agent that already has network access through its shell. For an agent sandboxed
without network it does: its pages can send out what it read.

**Show in default browser** gets the snapshot from a listener the plugin starts on `127.0.0.1`, at an address holding
a secret per card. Only the desktop app and a web app opened at `localhost` or `127.0.0.1` look for that listener, and
they show the button only when it answers with the daemon's id, so not on a phone or another computer. A page gets
the frame's Content Security Policy, an image one without scripts, but the page runs outside Paseo's frame: its links
and navigation work as on any page, and `paseo.reply()` does nothing there. The listener answers only requests for
`127.0.0.1`. A page already open in the browser stops working when the daemon restarts; the button then fetches a new
address.

## Development

```sh
npm ci
npm test
npm run typecheck
paseo plugin install "$PWD"       # load this checkout
paseo plugin reload show-in-chat  # pick up changes
```

Tests run TypeScript directly with `node --test`, so they need Node 22.18 or newer. The PDF tests are skipped where
Poppler is missing.

## License

[MIT](LICENSE). This plugin is not affiliated with Paseo.
