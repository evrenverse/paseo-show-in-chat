# Show in chat for Paseo

An agent of [Paseo](https://paseo.sh) shows a file from its workspace as a card under its message by writing one
hidden line. HTML pages run their scripts in a sandboxed frame, images show as images, a PDF shows its pages, and
**Show full size** opens the file on its own screen. On the computer that runs Paseo's daemon, **Show in default browser** opens it in the
system's browser. Only the line enters the agent's context, never the file.

## Install

```sh
paseo plugin add git:evrenverse/paseo-show-in-chat
```

You need a Paseo daemon 0.20.0 or newer. The plugin runs on the daemon, and every app connected to that daemon shows
the cards. PDFs also need [Poppler](https://poppler.freedesktop.org) on the daemon's computer (`pdftoppm` and `pdfinfo`,
the package `poppler-utils` on Debian and Ubuntu, `poppler` in Homebrew).

To stay on a release instead of `main`, add its tag, for example `--ref v0.1.0`. The
[releases](https://github.com/evrenverse/paseo-show-in-chat/releases) list every version.

## Update and remove

```sh
paseo plugin update show-in-chat                # review and apply an update
paseo plugin update show-in-chat --ref v0.1.0   # switch to a release
paseo plugin remove show-in-chat
```

## How agents use it

The plugin appends an instruction of about 1,850 characters to each agent's system prompt. The agent then writes a line such as:

```html
<!-- show: /home/you/shop/docs/draft.html#pricing "Checkout draft" width=1280 choices="Take A|Take B" -->
```

- **path**: absolute, without spaces. A relative path is looked up in the folder the chat started in, then in the other
  worktrees of its repository, where it counts if exactly one has the file. An optional `#anchor` opens the page there.
- **title**: optional, defaults to the file name.
- **width**: HTML pages only. The page is laid out at that width and scaled down to fit the card. Without it the card grows
  with its page, so a page that fills the window (`height: 100vh`) needs one.
- **choices**: up to 6 buttons under the card. The clicked text goes to the agent as the user's answer.

A page's own buttons can call `paseo.reply("text")`; the user confirms it in a dialog. Each card sends at most one
answer. Up to 4 lines per turn make cards, and a line inside a code block or code span makes none. A line with a
token the plugin does not know still makes a card from what it understands, so a mistake shows up as a card (a
path with a space as "File not found") instead of nothing. After a turn with such a card the agent gets one message
with the path and the reason, so it can write the line again. The turn that follows triggers no second one.

## What can be shown

- HTML pages (`.html`, `.htm`), PDFs (`.pdf`) and `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp` and `.svg` images, up to
  20 MB. A larger file is not read.
- A PDF is turned into pictures of its pages, so its text cannot be selected or searched. The card shows the first 30
  pages, or fewer when these pass 20 MB or take longer than 20 seconds, and then ends with a line such as "30 of 221
  pages". Pages are drawn at 130 dpi, large formats with 4,000 pixels on the longer edge; on a wide screen a click
  enlarges them. An `#anchor` and a `width` are ignored. A PDF with a password is not shown.
- Files in the agent's working folder, in a worktree that git confirms as one of the same repository, or in the
  Claude Code scratch folder `/tmp/claude-<uid>`, which all Claude Code sessions of the user share. Anything else
  is refused.
- Images a page references by relative path in a `src` or `href` value, or anywhere in quotes starting with `./` or
  `../` (a script string, a CSS `url("./a.png")`), are inlined and count toward the 20 MB. Other CSS `url()`s, a
  `srcset` with sizes and paths with a query or `%20` are not. Pages get no network: inline CSS and scripts, no web fonts or CDN scripts.
- On Android, two fingers zoom in **Show full size**, up to 4x or to the page's own size if that is more, and one finger
  scrolls the zoomed page. Paseo's frame turns the WebView's own pinch zoom off there. The first tap on a card that is
  only partly in view also makes the chat scroll to it; the tap still counts.
- A card shows a snapshot taken when the turn ends, so changing the file later leaves older cards as they were.
  Snapshots live in `~/.paseo/plugin-data/show-in-chat`. Those older than 30 days are removed when the plugin
  starts; their cards then say the file could not be loaded.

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

Needs Node 22.18 or newer, which runs the TypeScript tests directly.

```sh
npm install
npm test
npm run typecheck
paseo plugin install "$PWD"       # load this checkout
paseo plugin reload show-in-chat  # pick up changes
```

## License

[MIT](LICENSE)
