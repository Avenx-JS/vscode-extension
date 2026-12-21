# Changelog

All notable changes to the Avenx extension for VS Code are recorded here. The language server it ships has its own
changelog in [Avenx-JS/language-server](https://github.com/Avenx-JS/language-server/blob/main/CHANGELOG.md); which
server each release ships is in the [compatibility matrix](README.md#compatibility).

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). The Marketplace takes no pre-release suffix, so a version
with an odd minor (0.3.x) is a VS Code pre-release and one with an even minor (0.2.x, 0.4.x) a release. Before 1.0 a
minor release may change behaviour; every such change is listed below with its migration.

## [Unreleased]

The extension now runs the [Avenx language server](https://github.com/Avenx-JS/language-server) (pinned version:
see the compatibility matrix). Earlier versions brought the grammar, snippets and save-time `avenx check`
diagnostics; they predate this changelog.

### Added — the Avenx sidebar

- **Avenx in the activity bar**, with a badge for the application's problems.
- **Problems view:** every Avenx diagnostic of the application by file: the language server's for open files,
  `avenx check --json` for the rest (trusted workspaces). Per problem: **Fix with Copilot** (Copilot Chat with the
  file and the diagnostic; the clipboard without it), **Open Documentation** and **Report Issue on GitHub** (a
  prefilled issue in Avenx-JS/avenx-js, never with source code).
- **Atlas view:** the compiler's application model from `avenx atlas --json` as an interactive graph, in the
  sidebar and in an editor tab (**Open Atlas Graph**): kind filters, search, focus on a node's neighbourhood,
  dependencies and dependents, double click to open the source.
- **Community sign-in:** the `Avenx Community` authentication provider. Sign in in the browser (authorization code
  with PKCE through the `vscode://avenx-js.avenx/auth` URI handler); tokens in SecretStorage, refreshed as needed.
  New settings `avenx.community.url` and `avenx.community.apiUrl`.

### Fixed — documentation links

- **Open Documentation** opened `avenx-js.com/troubleshooting/errors`, which does not exist (404). It now opens the
  code's own anchor on [docs.avenx-js.com](https://docs.avenx-js.com/troubleshooting/errors/) (`#avx_w41`), also for
  diagnostics whose avenx-core still names the old address.

### Changed — finding the `avenx` CLI

- The CLI is also found in the folders above the project (a monorepo, or an example project in the avenx-core
  checkout) and, last, as a global install through the `avenx` command on the `PATH`. Before, a project without its
  own install showed "No avenx CLI" in the Problems and Atlas views.

### Added — the language server

- **Diagnostics while typing, completion, hover, go to definition, find references, rename, outline, folding, smart
  selection, semantic highlighting, formatting and code actions** for `*.component.js`, `*.page.js`, `*.bridge.js`,
  `*.guard.js`, their stylesheets and `avenx.config.json`, from the language server.
- **Status bar item** with the server state and the `avenx-core` in use; clicking it opens the output.
- **Show Output** on the server's error messages (e.g. a `.prettierrc` that cannot be read) opens the output
  (`avenx/showOutput`).
- **Commands** _Avenx: Restart Language Server_, _Avenx: Show Output_ and _Avenx: Show Server Version_.
- **Settings** `avenx.diagnostics.*`, `avenx.completion.snippets`, `avenx.format.enable`, `avenx.coreResolution`,
  `avenx.server.logLevel` and `avenx.trace.server`.
- **Setting** `avenx.diagnostics.typeCheck` (`off`, `warning`, `error`; default `off`): TypeScript type errors in
  action bodies and expressions, from the language server.
- **CSS in stylesheets and `style` attributes** from the language server: property and value completion, hover
  documentation, color swatches with the color picker and CSS validation. **Setting** `avenx.diagnostics.css`
  (default `true`) turns the validation off.
- **Workspace trust:** in Restricted Mode the server uses its bundled `avenx-core` and `avenx check` never runs.
- **Linked editing** of open and close tag names (`textDocument/linkedEditingRange`), on by default for Avenx files:
  the extension sets `"[avenx]": { "editor.linkedEditing": true }`. Set it to `false` to turn it off.
- **Repeated crashes:** after the 5th crash in 3 minutes the server stays stopped; the status item and _Avenx: Show
  Server Version_ say why, and one notification offers _Show Output_, _Restart Server_ and _Report Issue_ (a prefilled
  server issue with the versions in use). A crash while messages are being sent to the server restarts it as well.
- **Development:** `AVENX_SERVER_DEBUG_PORT` sets the server's inspector port when the extension host is debugged
  (default 6010, `0` for a free port), so two Extension Development Hosts can debug side by side; `.vscode/launch.json`
  has _Run Avenx extension_ and _Attach to Avenx server_.

### Changed — which files are Avenx files

- **Bridges and guards are JavaScript again** (#11): `*.bridge.js` and `*.guard.js` no longer use the Avenx language,
  so VS Code's TypeScript features work in them (completion, hover, signature help, auto imports, updating imports on
  file moves, `// @ts-check`, formatting, refactorings). They still go to the language server, together with
  `*.app.js`, which it did not get before: Avenx diagnostics, go to definition into components, references from
  templates and links of imports. The server's completion, hover, signature help, highlights and semantic tokens are
  dropped for these files, so nothing shows up twice.
- Bridges and guards now show VS Code's JavaScript file icon instead of the Avenx one.
- The **`avx-bridge` and `avx-guard` snippets** are offered only in `*.bridge.js` and `*.guard.js` files (no longer in
  components and pages), and insert the current forms: `export default bridge({ … })` and a class extending
  `AvenxGuard`.

- The language server and the status item take exactly the files in the `avenx` language (plus `avenx.config.json`).
  A `*.page.css` mapped to another language with `files.associations` is no longer sent to the server.
- The extension no longer activates on a workspace that only contains `*.page.css` files: it starts when an Avenx file
  is opened or the folder has an `avenx.config.json`.

### Changed — syntax highlighting

- **The grammar reads Avenx files as they are**: markup at the top level with import lines, declarations
  (`<state>`, `<computed>`, `<contract>`, `<action>`, `<resource>`), the template and style blocks. Before, it
  only highlighted a ``static template = `…` `` string inside JavaScript, so a real component was read as
  JavaScript: `@click` and `@css` showed as errors and the colors broke after the first event attribute. Action and
  resource bodies, `{{ }}`, `{{{ }}}`, compiler-tag headers (`<@if (a > b)>`, `<@for item in items key="…">`),
  `@event`, `:binding`, `data-props-*` and `data-ax-*` values are JavaScript; `<@css>` / `<@global>` blocks are CSS
  with `@def` tokens; component tags (`<UserCard>`) have their own scope.
- **Comments**: toggling a comment writes `<!-- -->` in the template, `//` in action and resource bodies and `/* */`
  in style blocks (it wrote `//` everywhere).
- The **`avx-component` and `avx-page` snippets** insert the Avenx file format instead of a JavaScript class.

### Added — `.avx` files

- **`*.component.avx` and `*.page.avx`**, which the Vite plugin compiles, are Avenx files: highlighting, snippets and
  the language server, like `*.component.js` / `*.page.js`.

### Changed — save-time `avenx check` is the fallback

- Save-time diagnostics from the project's `avenx check` run only while the language server is not running, so no
  diagnostic shows up twice.

### Behaviour changes and migration

| Change                                                        | Migration                                                       |
| ------------------------------------------------------------- | --------------------------------------------------------------- |
| `avenx.enableDiagnostics` is now `avenx.diagnostics.enable`   | None: the old name still works and shows a deprecation hint     |
| `avenx.diagnosticDelay` is now `avenx.diagnostics.debounceMs` | None: the old name still works; when both are set, the new wins |

[Unreleased]: https://github.com/Avenx-JS/vscode-extension/commits/master
