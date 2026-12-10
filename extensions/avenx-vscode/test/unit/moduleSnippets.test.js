const assert = require('assert');
const { describe, it, beforeEach } = require('node:test');
const { createDocument, createVscodeStub, load } = require('./vscodeStub');

describe('ModuleSnippets: avx-bridge and avx-guard', () => {
  let vscode;
  let moduleSnippets;
  let snippets;

  beforeEach(() => {
    vscode = createVscodeStub();
    moduleSnippets = load('src/moduleSnippets.js', { vscode });
    snippets = new moduleSnippets.ModuleSnippets();
  });

  const labels = (fsPath, text = '', position = new vscode.Position(0, text.length)) =>
    snippets.provide(createDocument(fsPath, { languageId: 'javascript', text }), position).map((item) => item.label);

  it('registers for app files, bridges and guards in the javascript language only', () => {
    const [{ selector }] = vscode.languages.completionProviders;
    assert.deepStrictEqual(selector, { scheme: 'file', language: 'javascript', pattern: '**/*.{app,bridge,guard}.js' });
  });

  it('avx-bridge in a bridge, avx-guard in a guard, nothing in an app file', () => {
    assert.deepStrictEqual(labels('/p/session.bridge.js'), ['avx-bridge']);
    assert.deepStrictEqual(labels('/p/auth.guard.js'), ['avx-guard']);
    assert.deepStrictEqual(labels('/p/main.app.js'), []);
  });

  it('inserts the current bridge() and AvenxGuard forms as snippets', () => {
    const [bridge] = snippets.provide(
      createDocument('/p/s.bridge.js', { languageId: 'javascript' }),
      new vscode.Position(0, 0),
    );
    assert.strictEqual(bridge.kind, vscode.CompletionItemKind.Snippet);
    assert.match(bridge.insertText.value, /^import \{ bridge \} from 'avenx-core\/runtime';/);
    assert.match(bridge.insertText.value, /export default bridge\(\{/);

    const [guard] = snippets.provide(
      createDocument('/p/a.guard.js', { languageId: 'javascript' }),
      new vscode.Position(0, 0),
    );
    assert.match(guard.insertText.value, /export default class \$\{1:AuthGuard\} extends AvenxGuard/);
  });

  it('replaces everything typed of the prefix, across the "-"', () => {
    const [item] = snippets.provide(
      createDocument('/p/s.bridge.js', { languageId: 'javascript', text: 'avx-br' }),
      new vscode.Position(0, 6),
    );
    assert.strictEqual(item.range.start.character, 0);
    assert.strictEqual(item.range.end.character, 6);
  });

  it('typedPrefix', () => {
    const { typedPrefix } = moduleSnippets;
    assert.strictEqual(typedPrefix('avx-br', 'avx-bridge'), 6);
    assert.strictEqual(typedPrefix('  avx', 'avx-bridge'), 3);
    assert.strictEqual(typedPrefix('', 'avx-bridge'), 0);
    assert.strictEqual(typedPrefix('max-br', 'avx-bridge'), 0, 'not the end of another word');
    assert.strictEqual(typedPrefix('foo(', 'avx-bridge'), 0);
  });

  it('dispose unregisters the provider', () => {
    snippets.dispose();
    assert.ok(vscode.languages.completionProviders[0].disposed);
  });
});
