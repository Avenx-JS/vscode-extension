const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { describe, it, beforeEach, afterEach } = require('node:test');
const { createDocument, createVscodeStub, load } = require('./vscodeStub');

const PROJECT = path.join(__dirname, 'fixtures', 'cli-project');
const RECORDED = path.join(__dirname, 'fixtures', 'avenx-check.json');
const CARD = path.join(PROJECT, 'src', 'components', 'card.component.js');
const CARD_TEXT = '<state count="0" />\n\n<div>\n  <p>{{ missing }}</p>\n</div>\n';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Polls `check` for up to 3 s. */
async function waitFor(description, check) {
  const deadline = Date.now() + 3000;

  while (Date.now() < deadline) {
    const value = check();

    if (value) {
      return value;
    }

    await delay(10);
  }

  throw new Error(`Timed out waiting for ${description}.`);
}

describe('CliDiagnostics', () => {
  let vscode;
  let cliModule;
  let cli;
  let collection;
  let tmp;
  let log;
  const env = {};

  /** Sets a stub CLI environment variable for this test. */
  function setEnv(name, value) {
    if (!(name in env)) {
      env[name] = process.env[name];
    }

    process.env[name] = value;
  }

  /** The stub CLI's runs so far. */
  function runs() {
    return fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
  }

  beforeEach(() => {
    vscode = createVscodeStub();
    vscode.test.addWorkspaceFolder(PROJECT);
    vscode.test.configuration.set('workspaceValue', 'avenx.diagnostics.debounceMs', 0);
    cliModule = load('src/cliDiagnostics.js', { vscode });
    cli = new cliModule.CliDiagnostics();
    collection = vscode.languages.collections[0];

    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-unit-'));
    log = path.join(tmp, 'runs.log');
    setEnv('AVENX_STUB_LOG', log);
    setEnv('AVENX_STUB_OUTPUT', RECORDED);
    setEnv('AVENX_STUB_DELAY', '0');
  });

  afterEach(() => {
    cli.dispose();

    for (const [name, value] of Object.entries(env)) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }

      delete env[name];
    }

    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('creates the avenx-cli collection and starts active', () => {
    assert.strictEqual(collection.name, 'avenx-cli');
    assert.strictEqual(cli.active, true);
  });

  it('on save, runs avenx check --json and shows the diagnostics of the file', async () => {
    const document = createDocument(CARD, { text: CARD_TEXT });
    cli.onDidSave(document);

    const diagnostics = await waitFor('the CLI diagnostics', () => collection.get(document.uri));
    assert.deepStrictEqual(
      runs().map((line) => line.split(' ').slice(1).join(' ')),
      ['check --json'],
    );
    assert.strictEqual(diagnostics.length, 2, 'only the diagnostics of card.component.js');

    const [missing, unused] = diagnostics;
    assert.strictEqual(missing.message, '"missing" is not declared in the component.');
    assert.strictEqual(missing.code, 'AVX_E12');
    assert.strictEqual(missing.source, 'Avenx');
    assert.strictEqual(missing.severity, vscode.DiagnosticSeverity.Error);
    assert.deepStrictEqual(
      [missing.range.start.line, missing.range.start.character, missing.range.end.character],
      [3, 8, 15],
    );

    assert.strictEqual(unused.severity, vscode.DiagnosticSeverity.Warning);
    // No length: one character, within the line.
    assert.deepStrictEqual([unused.range.start.character, unused.range.end.character], [0, 1]);
  });

  it('debounces saves: one run after the last one', async () => {
    vscode.test.configuration.set('workspaceValue', 'avenx.diagnostics.debounceMs', 80);
    const document = createDocument(CARD, { text: CARD_TEXT });

    cli.onDidSave(document);
    await delay(20);
    cli.onDidSave(document);
    await delay(20);
    cli.onDidSave(document);
    assert.strictEqual(runs().length, 0, 'nothing runs before the debounce');

    await waitFor('the CLI diagnostics', () => collection.get(document.uri));
    await delay(100);
    assert.strictEqual(runs().length, 1);
  });

  it('the old avenx.diagnosticDelay sets the debounce too', async () => {
    vscode.test.configuration.set('workspaceValue', 'avenx.diagnostics.debounceMs', undefined);
    vscode.test.configuration.set('workspaceValue', 'avenx.diagnosticDelay', 10_000);
    cli.onDidSave(createDocument(CARD, { text: CARD_TEXT }));
    await delay(200);
    assert.strictEqual(runs().length, 0);
    assert.strictEqual(cli.checkTimers.size, 1);
  });

  it('closing the file cancels the pending check and removes its diagnostics', async () => {
    const document = createDocument(CARD, { text: CARD_TEXT });
    collection.set(document.uri, ['old']);
    vscode.test.configuration.set('workspaceValue', 'avenx.diagnostics.debounceMs', 50);

    cli.onDidSave(document);
    cli.onDidClose(document);
    await delay(150);

    assert.strictEqual(runs().length, 0);
    assert.strictEqual(collection.get(document.uri), undefined);
  });

  it('closing the file kills the running check', async () => {
    setEnv('AVENX_STUB_DELAY', '5000');
    const document = createDocument(CARD, { text: CARD_TEXT });
    cli.onDidSave(document);

    const child = await waitFor('the check to run', () => cli.runningChecks.get(document.uri.toString()));
    await waitFor('the stub CLI to start', () => runs().length === 1);
    cli.onDidClose(document);

    await waitFor('the check to exit', () => child.exitCode !== null || child.signalCode !== null);
    assert.ok(child.killed);
    assert.strictEqual(cli.runningChecks.size, 0);
    assert.strictEqual(collection.get(document.uri), undefined);
  });

  it('setActive(false) kills running checks, cancels pending ones and clears the collection', async () => {
    setEnv('AVENX_STUB_DELAY', '5000');
    const running = createDocument(CARD, { text: CARD_TEXT });
    const other = createDocument(path.join(PROJECT, 'src', 'pages', 'home.page.js'));
    collection.set(other.uri, ['shown']);

    cli.onDidSave(running);
    const child = await waitFor('the check to run', () => cli.runningChecks.get(running.uri.toString()));
    await waitFor('the stub CLI to start', () => runs().length === 1);

    vscode.test.configuration.set('workspaceValue', 'avenx.diagnostics.debounceMs', 50);
    cli.onDidSave(other);
    assert.strictEqual(cli.checkTimers.size, 1);

    cli.setActive(false);
    assert.strictEqual(cli.checkTimers.size, 0);
    assert.strictEqual(cli.runningChecks.size, 0);
    assert.strictEqual(collection.entries.size, 0);

    await waitFor('the check to exit', () => child.exitCode !== null || child.signalCode !== null);
    assert.ok(child.killed);
    await delay(100);
    assert.strictEqual(collection.entries.size, 0, 'no diagnostics arrive after the hand-over');
    assert.strictEqual(runs().length, 1);
  });

  it('inactive: saves do not run the CLI; active again: they do', async () => {
    const document = createDocument(CARD, { text: CARD_TEXT });
    cli.setActive(false);
    cli.onDidSave(document);
    await delay(50);
    assert.strictEqual(runs().length, 0);

    cli.setActive(true);
    cli.onDidSave(document);
    await waitFor('the CLI diagnostics', () => collection.get(document.uri));
  });

  it('never runs in Restricted Mode', async () => {
    vscode.workspace.isTrusted = false;
    cli.onDidSave(createDocument(CARD, { text: CARD_TEXT }));
    await delay(50);
    assert.strictEqual(runs().length, 0);
  });

  it('only checks Avenx files', async () => {
    cli.onDidSave(createDocument(path.join(PROJECT, 'src', 'util.js'), { languageId: 'javascript' }));
    await delay(50);
    assert.strictEqual(runs().length, 0);

    for (const name of ['a.component.js', 'a.page.js', 'a.bridge.js', 'a.guard.js', 'a.component.css', 'a.page.css']) {
      assert.ok(cliModule.isAvenxFile(createDocument(path.join(PROJECT, name))), name);
    }

    assert.ok(!cliModule.isAvenxFile(createDocument(path.join(PROJECT, 'component.js'))));
  });

  it('avenx.diagnostics.enable false: no run, and the old diagnostics go away', async () => {
    const document = createDocument(CARD, { text: CARD_TEXT });
    collection.set(document.uri, ['old']);
    vscode.test.configuration.set('workspaceFolderValue', 'avenx.enableDiagnostics', false);

    cli.onDidSave(document);
    await waitFor('the diagnostics to go away', () => collection.get(document.uri) === undefined);
    await delay(50);
    assert.strictEqual(runs().length, 0);
  });

  it('a file outside the workspace folders is not checked', async () => {
    cli.onDidSave(createDocument(path.join(tmp, 'x.component.js')));
    await delay(50);
    assert.strictEqual(runs().length, 0);
  });

  it('output that is not JSON leaves the diagnostics as they are', async () => {
    const garbage = path.join(tmp, 'garbage.txt');
    fs.writeFileSync(garbage, 'Error: something broke\n');
    setEnv('AVENX_STUB_OUTPUT', garbage);
    const document = createDocument(CARD, { text: CARD_TEXT });
    collection.set(document.uri, ['old']);

    cli.onDidSave(document);
    await waitFor('the check to run and exit', () => runs().length === 1 && cli.runningChecks.size === 0);
    assert.deepStrictEqual(collection.get(document.uri), ['old']);
  });

  it('dispose cancels everything and disposes the collection', () => {
    vscode.test.configuration.set('workspaceValue', 'avenx.diagnostics.debounceMs', 1000);
    cli.onDidSave(createDocument(CARD, { text: CARD_TEXT }));
    cli.dispose();
    assert.strictEqual(cli.checkTimers.size, 0);
    assert.ok(collection.disposed);
  });

  describe('extractDiagnostics (parsing avenx check --json)', () => {
    const report = JSON.parse(fs.readFileSync(RECORDED, 'utf8'));

    it('matches absolute, project-relative and bare file names', () => {
      const document = createDocument(CARD, { text: CARD_TEXT });
      const item = report.diagnostics[0];

      for (const file of [CARD, 'src/components/card.component.js', 'card.component.js']) {
        const found = cliModule.extractDiagnostics({ diagnostics: [{ ...item, file }] }, document, PROJECT);
        assert.strictEqual(found.length, 1, file);
      }

      for (const file of ['other/card.component.js', path.join(tmp, 'card.component.js')]) {
        const found = cliModule.extractDiagnostics({ diagnostics: [{ ...item, file }] }, document, PROJECT);
        assert.strictEqual(found.length, 0, file);
      }
    });

    it('a diagnostic without file belongs to the document', () => {
      const document = createDocument(CARD, { text: CARD_TEXT });
      const found = cliModule.extractDiagnostics({ diagnostics: [{ message: 'x' }] }, document, PROJECT);
      assert.strictEqual(found.length, 1);
      assert.strictEqual(found[0].range.start.line, 0);
      assert.strictEqual(found[0].severity, vscode.DiagnosticSeverity.Error);
    });

    it('missing or broken fields fall back to safe values', () => {
      const document = createDocument(CARD, { text: CARD_TEXT });
      const [diagnostic] = cliModule.extractDiagnostics(
        { diagnostics: [{ line: 0, column: -4, length: 0, severity: 'nonsense' }, null] },
        document,
        PROJECT,
      );
      assert.strictEqual(diagnostic.message, 'Avenx validation error.');
      assert.strictEqual(diagnostic.range.start.line, 0);
      assert.strictEqual(diagnostic.range.start.character, 0);
      assert.strictEqual(diagnostic.code, undefined);
    });

    it('a report without diagnostics gives none', () => {
      const document = createDocument(CARD);
      assert.deepStrictEqual(cliModule.extractDiagnostics(null, document, PROJECT), []);
      assert.deepStrictEqual(cliModule.extractDiagnostics({ summary: {} }, document, PROJECT), []);
    });
  });
});
