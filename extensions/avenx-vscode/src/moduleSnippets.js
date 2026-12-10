const vscode = require('vscode');
const { MODULE_LANGUAGE_ID, MODULE_PATTERN } = require('./avenxFiles');
const SNIPPETS = require('../snippets/modules.json');

/**
 * The bridge and guard snippets (snippets/modules.json). Bridges and guards
 * are `javascript` documents, and a snippet contribution for `javascript`
 * would show up in every JavaScript file (VS Code 1.91 cannot limit one to a
 * file pattern), so they come from a completion provider instead: each
 * snippet only in the files its `files` suffix names, e.g. `avx-bridge` in
 * `*.bridge.js`.
 */
class ModuleSnippets {
  constructor() {
    this.disposable = vscode.languages.registerCompletionItemProvider(
      { scheme: 'file', language: MODULE_LANGUAGE_ID, pattern: MODULE_PATTERN },
      { provideCompletionItems: (document, position) => this.provide(document, position) },
    );
  }

  /**
   * @param {{ fileName: string, lineAt: (line: number) => { text: string } }} document
   * @param {vscode.Position} position
   * @returns {vscode.CompletionItem[]}
   */
  provide(document, position) {
    const before = document.lineAt(position.line).text.slice(0, position.character);

    return Object.values(SNIPPETS)
      .filter((snippet) => document.fileName.endsWith(snippet.files))
      .map((snippet) => {
        const item = new vscode.CompletionItem(snippet.prefix, vscode.CompletionItemKind.Snippet);
        item.insertText = new vscode.SnippetString(snippet.body.join('\n'));
        item.detail = snippet.description;
        item.documentation = snippet.body.join('\n');
        // A JavaScript word ends at `-`: replace all of `avx-br` that was typed.
        const typed = typedPrefix(before, snippet.prefix);
        item.range = new vscode.Range(position.line, position.character - typed, position.line, position.character);
        return item;
      });
  }

  /** Unregisters the provider. */
  dispose() {
    this.disposable.dispose();
  }
}

/**
 * How many characters before the cursor start the snippet's prefix, e.g. 6
 * for `avx-br|` and `avx-bridge`.
 * @param {string} before The line up to the cursor.
 * @param {string} prefix
 */
function typedPrefix(before, prefix) {
  for (let length = Math.min(before.length, prefix.length); length > 0; length--) {
    const start = before.length - length;

    if (prefix.startsWith(before.slice(start)) && (start === 0 || !/[\w-]/.test(before[start - 1]))) {
      return length;
    }
  }

  return 0;
}

module.exports = { ModuleSnippets, typedPrefix };
