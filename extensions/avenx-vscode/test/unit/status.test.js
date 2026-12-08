const assert = require('assert');
const { describe, it, beforeEach } = require('node:test');
const { createDocument, createVscodeStub, load } = require('./vscodeStub');

const SERVER = { name: 'avenx-language-server', version: '0.1.0' };
const WARNING = 'statusBarItem.warningBackground';

/** A stand-in for AvenxClient with what StatusItem reads. */
function createClient(overrides = {}) {
  return {
    state: 'running',
    failure: null,
    serverInfo: SERVER,
    statusAnswers: [],
    statusCalls: [],
    /** Answers with the next queued promise or value, else null. */
    status(uri) {
      this.statusCalls.push(uri);
      return Promise.resolve(this.statusAnswers.length ? this.statusAnswers.shift() : null);
    },
    ...overrides,
  };
}

function project(avenxCore) {
  return { rootUri: 'file:///project', avenxCore };
}

describe('StatusItem', () => {
  let vscode;
  let StatusItem;
  let client;
  let status;
  let item;

  beforeEach(() => {
    vscode = createVscodeStub();
    ({ StatusItem } = load('src/status.js', { vscode }));
    client = createClient();
    status = new StatusItem(client);
    item = vscode.test.statusBarItems[0];
  });

  it('creates a named item that shows the output on click', () => {
    assert.strictEqual(item.id, 'avenx.status');
    assert.strictEqual(item.name, 'Avenx');
    assert.strictEqual(item.command, 'avenx.showOutput');
  });

  describe('update', () => {
    it('starting: spinner, no avenx/status request', async () => {
      client.state = 'starting';
      await status.update();
      assert.strictEqual(item.text, '$(loading~spin) Avenx');
      assert.match(item.tooltip, /starting/);
      assert.strictEqual(item.backgroundColor, undefined);
      assert.strictEqual(client.statusCalls.length, 0);
      assert.ok(item.visible);
    });

    it('stopped after a failure: warning with the reason and the CLI fallback', async () => {
      client.state = 'stopped';
      client.failure = 'avenx-language-server is not installed with the extension (nope).';
      await status.update();
      assert.strictEqual(item.text, '$(warning) Avenx');
      assert.match(item.tooltip, /not installed with the extension/);
      assert.match(item.tooltip, /avenx check/);
      assert.strictEqual(item.backgroundColor.id, WARNING);
    });

    it('stopped without a failure: a generic reason', async () => {
      client.state = 'stopped';
      await status.update();
      assert.match(item.tooltip, /not running/);
      assert.strictEqual(item.backgroundColor.id, WARNING);
    });

    it('running: asks avenx/status for the active Avenx file only', async () => {
      const document = createDocument('/project/src/a.component.js');
      vscode.window.activeTextEditor = { document };
      await status.update();
      assert.strictEqual(client.statusCalls[0], document.uri);

      vscode.window.activeTextEditor = { document: createDocument('/project/readme.md', { languageId: 'markdown' }) };
      await status.update();
      assert.strictEqual(client.statusCalls[1], undefined);

      vscode.window.activeTextEditor = {
        document: createDocument('/project/avenx.config.json', { languageId: 'json' }),
      };
      await status.update();
      assert.ok(client.statusCalls[2]);
    });

    it('redraws when the active editor changes', async () => {
      vscode.window.onDidChangeActiveTextEditor.fire(undefined);
      await new Promise(setImmediate);
      assert.strictEqual(client.statusCalls.length, 1);
    });

    it('ignores a stale avenx/status answer that arrives after a newer one', async () => {
      /** @type {(value: unknown) => void} */
      let answerFirst;
      client.statusAnswers.push(
        new Promise((resolve) => {
          answerFirst = resolve;
        }),
        { server: SERVER, project: project({ version: '2.0.0', source: 'workspace', supported: true }) },
      );

      const first = status.update();
      await status.update();
      assert.strictEqual(item.text, '$(check) Avenx 2.0.0 (workspace)');

      answerFirst({ server: SERVER, project: project({ version: '1.0.0', source: 'bundled' }) });
      await first;
      assert.strictEqual(item.text, '$(check) Avenx 2.0.0 (workspace)');
    });

    it('a state change while waiting wins over the older answer', async () => {
      /** @type {(value: unknown) => void} */
      let answer;
      client.statusAnswers.push(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );

      const pending = status.update();
      client.state = 'stopped';
      await status.update();
      answer({ server: SERVER, project: project({ version: '1.0.0', source: 'bundled' }) });
      await pending;
      assert.strictEqual(item.text, '$(warning) Avenx');
    });
  });

  describe('render', () => {
    it('no avenx/status answer: running with the initialize serverInfo', () => {
      status.render(null);
      assert.strictEqual(item.text, '$(check) Avenx');
      assert.strictEqual(item.tooltip, 'avenx-language-server 0.1.0: running.');
      assert.strictEqual(item.backgroundColor, undefined);
    });

    it('no serverInfo at all: a generic name', () => {
      client.serverInfo = null;
      status.render({});
      assert.strictEqual(item.tooltip, 'Avenx language server: running.');
    });

    it('running with the workspace core', () => {
      status.render({
        server: { name: 'avenx-language-server', version: '0.2.0' },
        project: project({ version: '1.4.0', source: 'workspace', supported: true }),
      });
      assert.strictEqual(item.text, '$(check) Avenx 1.4.0 (workspace)');
      assert.strictEqual(item.tooltip, 'avenx-language-server 0.2.0: running.\navenx-core 1.4.0 (workspace)');
      assert.strictEqual(item.backgroundColor, undefined);
    });

    it('a single project without a file is used', () => {
      status.render({ projects: [project({ version: '1.4.0', source: 'bundled' })] });
      assert.strictEqual(item.text, '$(check) Avenx 1.4.0 (bundled)');
    });

    it('several projects without a file: no core shown', () => {
      status.render({
        projects: [project({ version: '1.4.0', source: 'bundled' }), project({ version: '1.5.0', source: 'bundled' })],
      });
      assert.strictEqual(item.text, '$(check) Avenx');
    });

    it('an unknown source counts as bundled', () => {
      status.render({ project: project({ version: '1.4.0', source: 'somewhere' }) });
      assert.strictEqual(item.text, '$(check) Avenx 1.4.0 (bundled)');
    });

    it('unsupported core: warning background and a note', () => {
      status.render({ project: project({ version: '0.9.0', source: 'workspace', supported: false }) });
      assert.strictEqual(item.text, '$(check) Avenx 0.9.0 (workspace)');
      assert.match(item.tooltip, /not supported by the server/);
      assert.strictEqual(item.backgroundColor.id, WARNING);
    });

    it('Restricted Mode: says that the bundled core is used', () => {
      vscode.workspace.isTrusted = false;
      status.render({ project: project({ version: '1.4.0', source: 'bundled', supported: true }) });
      assert.match(item.tooltip, /Restricted mode: the bundled avenx-core is used\./);
      assert.strictEqual(item.backgroundColor, undefined);
    });

    it('trusted workspace with the bundled core: no Restricted Mode note', () => {
      status.render({ project: project({ version: '1.4.0', source: 'bundled' }) });
      assert.doesNotMatch(item.tooltip, /Restricted/);
    });
  });

  it('dispose removes the item and the editor listener', () => {
    assert.strictEqual(vscode.window.onDidChangeActiveTextEditor.listenerCount(), 1);
    status.dispose();
    assert.ok(item.disposed);
    assert.strictEqual(vscode.window.onDidChangeActiveTextEditor.listenerCount(), 0);
  });
});
