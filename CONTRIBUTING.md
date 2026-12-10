# Contributing to the Avenx VS Code extension

Thank you for your interest in contributing!

The extension starts the [Avenx language server](https://github.com/Avenx-JS/language-server) and adds the grammar,
snippets and file icons. Language features themselves (diagnostics, completion, hover, …) live in the server: a bug
or idea about what a feature answers belongs in
[Avenx-JS/language-server](https://github.com/Avenx-JS/language-server/issues), one about starting the server,
settings, commands, the status bar item, highlighting or snippets here.

## Before You Start

- Search existing issues and pull requests to avoid duplicates.
- Comment on an issue before you start, so work is not done twice; open an issue for larger changes first.

## Local setup

The extension depends on the language server as a **sibling checkout**
(`file:../../../language-server/packages/server` in `extensions/avenx-vscode/package.json`). Clone both repositories
next to each other:

```bash
git clone https://github.com/Avenx-JS/language-server.git
git clone https://github.com/Avenx-JS/vscode-extension.git

cd language-server
npm install

cd ../vscode-extension/extensions/avenx-vscode
npm install --install-links
```

`--install-links` copies the server into `node_modules` the way it ships in the `.vsix` instead of linking it. After a
change in `language-server`, run `npm install --install-links` here again to pick it up.

## Checks

All commands run in `extensions/avenx-vscode`; CI runs the same.

```bash
npm test               # grammar tests, compiler-tag sync, release checks
npm run test:smoke     # starts VS Code with the extension (downloads VS Code once)
npm run lint           # ESLint
npm run format         # Prettier (or: npm run format:check)
npm run typecheck      # tsc against the VS Code API of engines.vscode
```

`@types/vscode` is pinned to the `engines.vscode` minimum (1.91): an API that VS Code 1.91 does not have fails the
type check. Raise both together, never only the types.

Press F5 with `extensions/avenx-vscode` open to run an Extension Development Host (`.vscode/launch.json`). To debug
the language server, start **Attach to Avenx server**; `AVENX_SERVER_DEBUG_PORT` picks its inspector port (default
6010, `0` for a free port, see the extension README).

`.git-blame-ignore-revs` lists formatting-only commits. GitHub skips them in its blame view; locally run
`git config blame.ignoreRevsFile .git-blame-ignore-revs` once.

## Pull requests

- Keep each pull request focused on one issue and reference it (`Closes #123`).
- Add or update tests for every behavior change.
- Update the extension README and CHANGELOG for user-facing changes.
- Fill in the pull request template, including the commands you actually ran.
