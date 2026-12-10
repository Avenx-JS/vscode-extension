const assert = require('assert');
const { describe, it } = require('node:test');
const { createDocument, createVscodeStub, extensionRoot, load } = require('./vscodeStub');

const manifest = require(`${extensionRoot}/package.json`);

describe('avenxFiles: which files are Avenx files', () => {
  const files = load('src/avenxFiles.js', {});

  it('the file extensions are those of the avenx language in package.json', () => {
    const language = manifest.contributes.languages.find((entry) => entry.id === 'avenx');
    assert.deepStrictEqual(files.FILE_EXTENSIONS, language.extensions);
    assert.ok(files.FILE_EXTENSIONS.includes('.page.css'));
    assert.ok(files.FILE_EXTENSIONS.includes('.component.css'));
  });

  it('package.json activationEvents are ACTIVATION_EVENTS', () => {
    assert.deepStrictEqual(manifest.activationEvents, files.ACTIVATION_EVENTS);
  });

  it('the document selector goes by language only, plus avenx.config.json', () => {
    assert.deepStrictEqual(files.DOCUMENT_SELECTOR, [
      { scheme: 'file', language: 'avenx' },
      { scheme: 'untitled', language: 'avenx' },
      { scheme: 'file', language: 'json', pattern: '**/avenx.config.json' },
    ]);
    assert.ok(
      files.DOCUMENT_SELECTOR.every((filter) => filter.language),
      'a filter without a language would send a document of another language (e.g. a .page.css mapped to css)',
    );
  });

  describe('isAvenxDocument (selector, status item)', () => {
    /** @type {[string, string, boolean][]} */
    const cases = [
      ['/p/a.component.js', 'avenx', true],
      ['/p/a.page.css', 'avenx', true],
      ['/p/a.component.css', 'avenx', true],
      ['/p/avenx.config.json', 'json', true],
      ['/p/a.page.css', 'css', false],
      ['/p/a.js', 'javascript', false],
      ['/p/my-avenx.config.json', 'json', false],
      ['/p/avenx.config.json', 'plaintext', false],
    ];

    for (const [fsPath, languageId, expected] of cases) {
      it(`${fsPath} (${languageId}): ${expected}`, () => {
        assert.strictEqual(files.isAvenxDocument(createDocument(fsPath, { languageId })), expected);
      });
    }

    it('never an output channel', () => {
      const document = { ...createDocument('/p/a.component.js'), uri: { scheme: 'output' } };
      assert.strictEqual(files.isAvenxDocument(document), false);
    });
  });

  it('client.js and the status item use this definition', () => {
    const vscode = createVscodeStub();
    const lsp = require('./languageClientStub').createLanguageClientStub();
    const client = load('src/client.js', { vscode, 'vscode-languageclient/node': lsp });
    assert.deepStrictEqual(client.DOCUMENT_SELECTOR, files.DOCUMENT_SELECTOR);
  });

  it('avenx check reports by file name, also on a .page.css mapped to css', () => {
    const vscode = createVscodeStub();
    const { isAvenxFile } = load('src/cliDiagnostics.js', { vscode });

    for (const extension of files.FILE_EXTENSIONS) {
      assert.ok(isAvenxFile(createDocument(`/p/a${extension}`)), extension);
    }

    assert.ok(isAvenxFile(createDocument('/p/a.page.css', { languageId: 'css' })));
    assert.ok(!isAvenxFile(createDocument('/p/a.css', { languageId: 'css' })));
    assert.ok(!isAvenxFile(createDocument('/p/avenx.config.json', { languageId: 'json' })));
  });
});
