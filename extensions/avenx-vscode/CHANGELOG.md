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
- **Workspace trust:** in Restricted Mode the server uses its bundled `avenx-core` and `avenx check` never runs.

### Changed — save-time `avenx check` is the fallback

- Save-time diagnostics from the project's `avenx check` run only while the language server is not running, so no
  diagnostic shows up twice.

### Behaviour changes and migration

| Change                                                        | Migration                                                       |
| ------------------------------------------------------------- | --------------------------------------------------------------- |
| `avenx.enableDiagnostics` is now `avenx.diagnostics.enable`   | None: the old name still works and shows a deprecation hint     |
| `avenx.diagnosticDelay` is now `avenx.diagnostics.debounceMs` | None: the old name still works; when both are set, the new wins |

[Unreleased]: https://github.com/Avenx-JS/vscode-extension/commits/master
