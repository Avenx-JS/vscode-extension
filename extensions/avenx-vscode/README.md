# Avenx for VS Code

Official Visual Studio Code extension for [Avenx-JS](https://github.com/Avenx-JS/avenx-js).

The extension starts the [Avenx language server](https://github.com/Avenx-JS/language-server) and adds syntax
highlighting, snippets and file icons for Avenx files.

## Features

From the language server, as you type:

- **Diagnostics** from the Avenx compiler (`AVX_*` codes), accessibility checks and component tag naming.
- **Completion** of state keys, computed values, actions, components, compiler tags and attributes.
- **Hover, go to definition, find references and rename** for template symbols, components and style blocks.
- **Outline, folding and smart selection**, and **semantic highlighting**.
- **Linked editing:** renaming an open tag (`<user-card>`) renames its close tag (`</user-card>`) as you type. On by
  default for Avenx files; see [Settings](#settings) to turn it off.
- **Formatting** with Prettier and the avenx-core plugin.
- **Code actions:** quick fixes for common diagnostics, extract into `<computed>`, extract a component.

Without the server:

- **Syntax highlighting** of components, pages and stylesheets: imports, `<state>` / `<computed>` / `<contract>`,
  `<action>` / `<resource>` with JavaScript bodies, the template (`{{ }}`, `{{{ }}}`, `<@…>` compiler tags with
  their expressions, components, `@event`, `:binding`, `data-ax-*`, `@css`) and `<@css>` / `<@global>` blocks
  with `@def` tokens. Toggling a comment in the template writes `<!-- -->`, in an action body `//`.
- **Snippets** (see below).
- **Save-time diagnostics** from the project's `avenx check`, used only while the language server is not running
  (see [When the server does not start](#when-the-server-does-not-start)).

## The Avenx sidebar

The Avenx logo in the activity bar opens a sidebar with three views.

- **Problems:** every Avenx diagnostic of the application, grouped by file, with a badge on the logo. Open files
  show what the language server reports as you type; the rest comes from the project's `avenx check --json`, run
  when the view opens, after you save and from the refresh button. Each problem has:
  - **Fix with Copilot** ($(sparkle)): opens Copilot Chat (agent mode where available) with the file, the
    diagnostic and its documentation. Without Copilot Chat the prompt goes to the clipboard.
  - **Open Documentation** ($(book)): the diagnostic's entry in the
    [error reference](https://docs.avenx-js.com/troubleshooting/errors/). The view's own book button opens the
    [Avenx documentation](https://docs.avenx-js.com).
  - **Report Issue on GitHub** ($(github)): a new issue in
    [Avenx-JS/avenx-js](https://github.com/Avenx-JS/avenx-js/issues), filled in with the code, message, location and
    versions. It never includes your source code; you review it before submitting.
- **Atlas:** the compiler's semantic model of the application ([Avenx Atlas](https://docs.avenx-js.com/core-concepts/atlas/),
  from `avenx atlas --json`) as a graph: routes, guards, pages, components and bridges by default, and handlers,
  bindings, actions, computed values, getters, state and events at a click on their kind. Search with Enter selects
  a node; a selected node lists what it depends on and what uses it, **Focus** shows only what is within two steps,
  and a double click opens its source. Drag to pan, scroll to zoom. **Open Atlas Graph** opens it in an editor tab.
  It reloads after you save.
- **Community:** sign in with your Avenx Community account. VS Code opens the community in your browser, you sign
  in and approve there, and the browser hands VS Code a single-use code (OAuth 2.0 with PKCE). VS Code never sees
  your password; the session's tokens are kept in the system keychain (SecretStorage) and appear under
  **Accounts**. Set `avenx.community.url` and `avenx.community.apiUrl` to the community you use.

## Supported files

| Files                                                          | Language   | What you get                                                                                             |
| -------------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------- |
| `*.component.js`, `*.page.js`, `*.component.avx`, `*.page.avx` | Avenx      | Everything in [Features](#features), from the language server                                            |
| `*.component.css`, `*.page.css`                                | Avenx      | Diagnostics, completion, navigation and formatting for stylesheets, from the language server             |
| `*.app.js`, `*.bridge.js`, `*.guard.js`                        | JavaScript | VS Code's JavaScript features (TypeScript); plus Avenx diagnostics, navigation and links from the server |
| `avenx.config.json`                                            | JSON       | Read by the language server                                                                              |

You don't need a `files.associations` entry for these files.

App files, bridges and guards are plain JavaScript modules, so they keep the JavaScript language: completion, hover,
signature help, imports, refactorings and formatting come from VS Code's built-in TypeScript support. The language
server adds what TypeScript cannot know (Avenx diagnostics, go to definition into components, references from
templates, links of imports) and stays out of the rest, so nothing shows up twice. They get VS Code's JavaScript file
icon.

The extension goes by the language VS Code gives a file. If you map an Avenx file to another language (e.g.
`"*.page.css": "css"`), the language server leaves it alone; the save-time `avenx check` fallback goes by file name
and still reports on it.

The extension starts when you open an Avenx file or a folder with an `avenx.config.json`.

## Requirements

- VS Code 1.91 or later.
- An Avenx project, i.e. a folder with an `avenx.config.json`.

The language server comes with the extension and runs on VS Code's own Node.js. It analyses the project with the
project's `avenx-core` from `node_modules` when that version is supported. Otherwise it uses the `avenx-core` it
brings along. The status bar shows which one is in use.

## Compatibility

Each release ships one version of `avenx-language-server`. Which `avenx-core` versions that server supports is in the
[server's compatibility matrix](https://github.com/Avenx-JS/language-server#compatibility).

| Extension             | avenx-language-server |
| --------------------- | --------------------- |
| `master` (unreleased) | `0.1.0`               |

Versions with an odd minor (0.3.x) are pre-releases: install them with **Switch to Pre-Release Version** on the
extension page. They may ship a server pre-release, for testing with `avenx-core` release candidates.

## Workspace trust

Loading the project's `avenx-core` and running `avenx check` both run code from the workspace. In Restricted Mode:

- the language server uses its bundled `avenx-core`;
- `avenx check` never runs, so the **Problems** view shows only open files;
- `avenx atlas` never runs, so the **Atlas** view asks you to trust the workspace;
- everything else works.

When you trust the workspace, the server restarts and switches to the project's `avenx-core`.

## Commands

| Command                                                  | What it does                                                   |
| -------------------------------------------------------- | -------------------------------------------------------------- |
| **Avenx: Restart Language Server**                       | Stops and starts the server, e.g. after updating `avenx-core`. |
| **Avenx: Show Output**                                   | Opens the "Avenx Language Server" output.                      |
| **Avenx: Show Server Version**                           | Shows the server version and the `avenx-core` in use.          |
| **Avenx: Check the Application**                         | Runs `avenx check` on the whole application (Problems view).   |
| **Avenx: Open Atlas Graph**                              | Opens the Atlas graph in an editor tab.                        |
| **Avenx: Reload Atlas**                                  | Loads the application model again.                             |
| **Avenx: Open Avenx Documentation**                      | Opens docs.avenx-js.com.                                       |
| **Avenx: Sign in to the Avenx Community** / **Sign out** | Browser sign-in to the community, and sign-out.                |

Clicking the Avenx status bar item opens the output too.

## Settings

| Setting                                | Default                 | Description                                                                                   |
| -------------------------------------- | ----------------------- | --------------------------------------------------------------------------------------------- |
| `avenx.diagnostics.enable`             | `true`                  | Show Avenx diagnostics.                                                                       |
| `avenx.diagnostics.debounceMs`         | `150`                   | Milliseconds to wait after the last change before diagnostics are computed.                   |
| `avenx.diagnostics.accessibility`      | `true`                  | Report accessibility problems (`AVX_W65`…`AVX_W75`).                                          |
| `avenx.diagnostics.componentTagNaming` | `true`                  | Report component tags in the wrong casing.                                                    |
| `avenx.diagnostics.typeCheck`          | `off`                   | `off`, `warning` or `error`: report TypeScript type errors in action bodies and expressions.  |
| `avenx.diagnostics.css`                | `true`                  | Report CSS problems in stylesheet sections and `style` attributes.                            |
| `avenx.completion.snippets`            | `true`                  | Offer snippet completions from the language server.                                           |
| `avenx.format.enable`                  | `true`                  | Format Avenx files with Prettier and the avenx-core plugin.                                   |
| `avenx.coreResolution`                 | `workspace`             | `workspace`: the project's `avenx-core` when supported; `bundled`: always the server's own.   |
| `avenx.server.logLevel`                | `info`                  | `error`, `warn`, `info` or `debug`.                                                           |
| `avenx.trace.server`                   | `off`                   | Traces the messages between VS Code and the server (`off`, `messages`, `compact`, `verbose`). |
| `avenx.community.url`                  | `http://localhost:4200` | The Avenx Community web app, where you sign in.                                               |
| `avenx.community.apiUrl`               | `http://localhost:3000` | The Avenx Community API that issues the session.                                              |

Changing `avenx.coreResolution` or `avenx.server.logLevel` restarts the server.

To format on save with this extension:

```json
{
  "[avenx]": {
    "editor.defaultFormatter": "avenx-js.avenx",
    "editor.formatOnSave": true
  }
}
```

Linked editing of tag names is on for Avenx files by default (the extension sets `"[avenx]": { "editor.linkedEditing":
true }`). To turn it off:

```json
{
  "[avenx]": {
    "editor.linkedEditing": false
  }
}
```

### Renamed settings

Version 0.2.0 renamed two settings. The old names still work and show a deprecation hint:

| Old                       | New                            |
| ------------------------- | ------------------------------ |
| `avenx.enableDiagnostics` | `avenx.diagnostics.enable`     |
| `avenx.diagnosticDelay`   | `avenx.diagnostics.debounceMs` |

When both are set, the new name wins.

## When the server does not start

If the language server cannot start, the status bar item turns yellow and its tooltip says why. **Avenx: Show Output**
has the details.

Highlighting and snippets keep working. In a trusted workspace, saving an Avenx file then runs the project's
`avenx check --json` and shows its findings. The CLI (also for the Problems and Atlas views) is looked up as Node
resolves it: `node_modules/avenx-core`, `node_modules/@avenx-js/core` or `node_modules/avenx-js` in the project or a
folder above it, the project's own `bin/avenx.js` (or that of an avenx-core checkout above it), and last a global
install (`npm install -g`), found through the `avenx` command on the `PATH`.

As soon as the server runs, it takes over diagnostics and the save-time check stops, so no diagnostic shows up twice.

If the server crashes, it is restarted, up to 4 times in 3 minutes. After the 5th crash it stays stopped: the status
bar item turns yellow and says why, the save-time check takes over, and a notification offers **Show Output**,
**Restart Server** and **Report Issue** (a prefilled issue on the language server with the versions in use).

## Snippets

| Prefix              | Inserts                         |
| ------------------- | ------------------------------- |
| `avx-component`     | State, an action and a template |
| `avx-page`          | A page template                 |
| `avx-if`            | A conditional compiler tag      |
| `avx-for`           | A loop compiler tag             |
| `avx-suspense`      | A suspense block                |
| `avx-error`         | An error boundary               |
| `avx-deadlock`      | A deadlock block                |
| `avx-defer`         | A defer block                   |
| `avx-interpolation` | An escaped interpolation        |
| `avx-unescaped`     | An unescaped interpolation      |
| `avx-data`          | A `data-ax-*` attribute         |
| `avx-event`         | An event binding                |
| `avx-css`           | A scoped `<@css>` block         |
| `avx-global`        | A `<@global>` block             |

In bridges and guards (JavaScript files):

| Prefix       | Inserts                                             |
| ------------ | --------------------------------------------------- |
| `avx-bridge` | A bridge built on `bridge()`, in `*.bridge.js` only |
| `avx-guard`  | An `AvenxGuard` class, in `*.guard.js` only         |

## Development

```bash
cd extensions/avenx-vscode
npm install --install-links
npm test              # unit, grammar and release tests (no VS Code needed)
npm run test:unit     # only the unit tests (test/unit, a few seconds)
npm run test:smoke    # the smoke suites in VS Code (downloads VS Code once)
npm run test:smoke -- restart fallback   # only some smoke suites
npm run package       # builds the .vsix (needs @vscode/vsce)
npm run lint          # ESLint
npm run format        # Prettier (or: npm run format:check)
npm run typecheck     # tsc against the VS Code API of engines.vscode
```

**Unit tests** (`test/unit/*.test.js`, `node:test`) load `extension.js` and `src/` with a stub of the `vscode` module
(`test/unit/vscodeStub.js`) and of `vscode-languageclient` (`test/unit/languageClientStub.js`): settings resolution,
the status item, the `avenx check` fallback (with a stub CLI and a recorded `avenx check --json` output), restarts,
Restricted Mode and deactivation.

**Smoke suites** (`test/smoke/<name>.suite.js`) run in a real VS Code, each with its own copy of `test/smoke/fixture`
(`modules`: `test/smoke/modules-fixture`) and its own user-data dir:

| Suite        | Checks                                                                                            |
| ------------ | ------------------------------------------------------------------------------------------------- |
| `basic`      | Server starts, reports a diagnostic, completes `count`, links tag names; renamed settings work    |
| `restart`    | Two quick _Restart Language Server_ commands leave exactly one server process; diagnostics return |
| `settings`   | `avenx.server.logLevel` and `avenx.coreResolution` restart the server; other settings do not      |
| `fallback`   | No server: warning status item, `avenx check` diagnostics on save; then the server takes over     |
| `crash`      | The server is killed 5 times: restarted 4 times, then failure, fallback and one notification      |
| `modules`    | Bridges, guards, app files stay JavaScript: TS completion, one hover, definition via the server   |
| `restricted` | Restricted Mode: the bundled avenx-core is used and `avenx check` never runs                      |

`AVENX_TEST_SERVER_MODULE` replaces the server module only when the extension runs in a test
(`ExtensionMode.Test`). When a suite fails, the runner prints the end of the "Avenx Language Server" log; all logs are in
`.vscode-test/suites/<name>/user-data/logs`, and CI uploads them as an artifact.

The local setup with the sibling `language-server` checkout is described in
[CONTRIBUTING.md](https://github.com/Avenx-JS/vscode-extension/blob/master/CONTRIBUTING.md).

The language server is a regular dependency (`avenx-language-server`) and is not bundled: it ships in the `.vsix`
under `node_modules`.

**Debugging:** open `extensions/avenx-vscode` in VS Code and start **Run Avenx extension** (F5). In the Extension
Development Host the server listens for a debugger on the port in `AVENX_SERVER_DEBUG_PORT`, 6010 by default; the
"Avenx Language Server" output names it. Then start **Attach to Avenx server** and confirm the port. For two
Development Hosts side by side, use **Run Avenx extension (server on a free debug port)**: it sets
`AVENX_SERVER_DEBUG_PORT=0`, and the port Node picks is in the output (`Debugger listening on ws://127.0.0.1:<port>/…`).

Layout:

| Path                     | Contents                                                      |
| ------------------------ | ------------------------------------------------------------- |
| `extension.js`           | Activation, commands, restarts, hand-over to the CLI fallback |
| `src/client.js`          | The language client (node IPC), restarts after crashes        |
| `src/avenxFiles.js`      | Which files are Avenx files: selector, status, activation     |
| `src/moduleSnippets.js`  | The `avx-bridge` / `avx-guard` snippets in JavaScript files   |
| `src/status.js`          | The status bar item (`avenx/status`)                          |
| `src/settings.js`        | Settings, including the renamed ones                          |
| `src/cliDiagnostics.js`  | Save-time `avenx check` diagnostics (fallback)                |
| `syntaxes/`, `snippets/` | Grammar and snippets                                          |
| `test/`                  | Grammar tests, release checks                                 |
| `test/unit/`             | Unit tests with a stubbed `vscode` module                     |
| `test/smoke/`            | Smoke suites in VS Code and their runner                      |
| `scripts/release.js`     | The checks the release workflow runs                          |

### Releasing

The extension is published to the VS Code Marketplace and Open VSX by
[`.github/workflows/release.yml`](../../.github/workflows/release.yml) when a version tag is pushed. Each release pins
one server version, `avenx.languageServer` in `package.json`, which must be on npm already: release the server first.
In development the extension uses the sibling checkout instead (`file:../../../language-server/packages/server`).

1. **Release pull request** on a branch from `master`:
   - `npm version 0.2.0 --no-git-tag-version` (odd minor for a pre-release);
   - set `avenx.languageServer` in `package.json` to the server version to ship (a release must not pin a server
     pre-release);
   - in `CHANGELOG.md`, rename `## [Unreleased]` to `## [0.2.0] - YYYY-MM-DD` and start a new empty `## [Unreleased]`;
   - in the compatibility matrix above, add a row `0.2.0` with the pinned server version.

   Label it `skip-changelog`.

2. **Tag the merge commit** on `master`: `git tag v0.2.0 && git push origin v0.2.0`.

3. The workflow then checks the tag, version, CHANGELOG and matrix (`node scripts/release.js check v0.2.0` locally),
   installs the pinned server from npm, runs the grammar tests and the smoke test against it, packages the `.vsix`
   (`--pre-release` for an odd minor), waits for a reviewer of the `marketplace` environment, publishes to both
   registries and creates the GitHub release: the CHANGELOG section, the merged pull requests and the `.vsix`. A
   failed run can be re-run; versions already published are skipped.

**Setup (once, by a repository admin):** an environment `marketplace` with required reviewers, limited to `v*` tags,
holding the secrets `VSCE_PAT` (an Azure DevOps token with _Marketplace → Manage_ for the publisher `avenx-js`) and
`OVSX_PAT` (an Open VSX access token of the `avenx-js` namespace). They exist nowhere else. Labels for the release notes
as in the server repository (`type: feature`, `type: bug`, …, `skip-changelog`).

## License

MIT
