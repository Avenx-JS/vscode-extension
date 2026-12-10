const assert = require('assert');
const { describe, it } = require('node:test');
const { createDocument, createVscodeStub, extensionRoot, load } = require('./vscodeStub');

const manifest = require(`${extensionRoot}/package.json`);

describe('avenxFiles: which files are Avenx files', () => {
  const files = load('src/avenxFiles.js', {});

  it('the file extensions are those of the avenx language in package.json', () => {
    const language = manifest.contributes.languages.find((entry) => entry.id === 'avenx');
    assert.deepStrictEqual(files.FILE_EXTENSIONS, language.extensions);
    assert.deepStrictEqual(files.FILE_EXTENSIONS, [
      '.component.js',
      '.page.js',
      '.component.avx',
      '.page.avx',
      '.component.css',
      '.page.css',
    ]);
  });

  it('app files, bridges and guards are not in the avenx language: they stay JavaScript', () => {
    assert.deepStrictEqual(files.MODULE_EXTENSIONS, ['.app.js', '.bridge.js', '.guard.js']);

    for (const extension of files.MODULE_EXTENSIONS) {
      assert.ok(!files.FILE_EXTENSIONS.includes(extension), extension);
    }

    assert.strictEqual(files.MODULE_PATTERN, '**/*.{app,bridge,guard}.js');
  });

  it('package.json activationEvents are ACTIVATION_EVENTS', () => {
    assert.deepStrictEqual(manifest.activationEvents, files.ACTIVATION_EVENTS);
  });

  it('the document selector: the avenx language, the JavaScript modules, avenx.config.json', () => {
    assert.deepStrictEqual(files.DOCUMENT_SELECTOR, [
      { scheme: 'file', language: 'avenx' },
      { scheme: 'untitled', language: 'avenx' },
      { scheme: 'file', language: 'javascript', pattern: '**/*.{app,bridge,guard}.js' },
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
      ['/p/main.app.js', 'javascript', true],
      ['/p/session.bridge.js', 'javascript', true],
      ['/p/auth.guard.js', 'javascript', true],
      ['/p/session.bridge.js', 'typescript', false],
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

  describe('isModuleDocument (TypeScript answers in it)', () => {
    it('a bridge, guard or app file in the javascript language, on disk', () => {
      for (const name of ['main.app.js', 'session.bridge.js', 'auth.guard.js']) {
        assert.ok(files.isModuleDocument(createDocument(`/p/${name}`, { languageId: 'javascript' })), name);
      }
    });

    it('not a component, a plain JavaScript file or an unsaved bridge', () => {
      assert.ok(!files.isModuleDocument(createDocument('/p/a.component.js')));
      assert.ok(!files.isModuleDocument(createDocument('/p/a.js', { languageId: 'javascript' })));
      const untitled = {
        ...createDocument('/p/a.bridge.js', { languageId: 'javascript' }),
        uri: { scheme: 'untitled' },
      };
      assert.ok(!files.isModuleDocument(untitled));
    });
  });

  it('client.js uses this definition', () => {
    const vscode = createVscodeStub();
    const lsp = require('./languageClientStub').createLanguageClientStub();
    const client = load('src/client.js', { vscode, 'vscode-languageclient/node': lsp });
    assert.deepStrictEqual(client.DOCUMENT_SELECTOR, files.DOCUMENT_SELECTOR);
  });

  it('avenx check reports by file name: every Avenx file and module, also a .page.css mapped to css', () => {
    const vscode = createVscodeStub();
    const { isAvenxFile } = load('src/cliDiagnostics.js', { vscode });

    for (const extension of [...files.FILE_EXTENSIONS, ...files.MODULE_EXTENSIONS]) {
      assert.ok(isAvenxFile(createDocument(`/p/a${extension}`)), extension);
    }

    assert.ok(isAvenxFile(createDocument('/p/a.page.css', { languageId: 'css' })));
    assert.ok(!isAvenxFile(createDocument('/p/a.css', { languageId: 'css' })));
    assert.ok(!isAvenxFile(createDocument('/p/a.js', { languageId: 'javascript' })));
    assert.ok(!isAvenxFile(createDocument('/p/avenx.config.json', { languageId: 'json' })));
  });
});
