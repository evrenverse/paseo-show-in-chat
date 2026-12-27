# show-in-chat

A Paseo plugin: agents show a file from their workspace as a card in the chat by writing one hidden line. The plugin
sits at the repository root (`paseo-plugin.json`, `index.server.ts`, `index.client.tsx`, `server/`, `client/`,
`shared/`). Users install it from Git; see `README.md`.

## Hard rules

1. **No npm publish.** `package.json` keeps `"private": true`. Only the owner pushes.
2. **Build against the daemon that runs.** `@getpaseo/plugin` and `requirements.paseo` in `paseo-plugin.json` must
   not ask for a newer Paseo than the running daemon (0.20.0 is the minimum: the card needs `HtmlFrame`). Paseo
   refuses such a plugin at install, and the error names the daemon version. Check with
   `paseo plugin install <path>`.
3. **Never restart the daemon from a script.** Load the plugin with
   `paseo plugin install <absolute path of this repository>` and pick up changes with
   `paseo plugin reload show-in-chat`.
4. **Don't rely on Paseo's MCP tools.** Tools a plugin registers in `agent.open.before` reach an agent only while
   `daemon.tools.enabled` is on, and a user can turn it off. The plugin talks to agents through the appended system
   prompt.
5. **English only**: code, UI texts, docs, commits.
6. **No private data** in tracked files or commits: no local paths, account details, names of other projects or
   usage numbers.

## Checks

`npm test` and `npm run typecheck`. CI (`.github/workflows/ci.yml`) runs both on every pull request and every push to
`main`. The PDF tests are skipped where Poppler is missing.

## Releases

`npm version <patch|minor|major> --no-git-tag-version` sets the version in `package.json` and `package-lock.json`.
When that commit reaches `main`, CI tags it `v<version>` and creates the GitHub release.

## Local notes

`docs/superpowers/` (specs, plans, issue drafts) and `TODO.md` stay out of Git (`.gitignore`).
