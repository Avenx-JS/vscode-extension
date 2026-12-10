# Avenx for VS Code

Official Visual Studio Code extension for [Avenx-JS](https://github.com/Avenx-JS/avenx-js).

The extension starts the [Avenx language server](https://github.com/Avenx-JS/language-server) and adds syntax
highlighting, snippets and file icons for Avenx files (`*.component.js`, `*.page.js`, `*.component.avx`, `*.page.avx`, `*.bridge.js`,
`*.guard.js`, `*.component.css`, `*.page.css`).

- **Language server:** diagnostics, completion, hover, go to definition, references, rename, formatting and code
  actions.
- **Without the server:** syntax highlighting, snippets and save-time diagnostics from the project's `avenx check`.

Features, settings, commands and snippets are documented in the
[extension README](extensions/avenx-vscode/README.md).

## Repository layout

| Path                                                     | Contents                                                                   |
| -------------------------------------------------------- | -------------------------------------------------------------------------- |
| `extensions/avenx-vscode`                                | The VS Code extension (published as `avenx-js.avenx`)                      |
| `extensions/avenx-vscode/syntaxes/avenx.tmLanguage.json` | The TextMate grammar, reusable in other editors (Sublime Text, Zed, Helix) |

## Development

Requires VS Code 1.91 or later and Node.js. The extension depends on the language server as a sibling checkout
(`../language-server/packages/server`).

```bash
cd extensions/avenx-vscode
npm install --install-links
npm test              # grammar tests
npm run test:smoke    # starts VS Code with the extension and checks the language server
npm run package       # builds the .vsix (needs @vscode/vsce)
```

Press F5 in VS Code with `extensions/avenx-vscode` open to run an Extension Development Host.

Lint, formatting and the type check (`npm run lint`, `npm run format:check`, `npm run typecheck`) and the setup are
described in [CONTRIBUTING.md](CONTRIBUTING.md).

## Issues

Report bugs at [Avenx-JS/vscode-extension/issues](https://github.com/Avenx-JS/vscode-extension/issues).

## License

MIT
