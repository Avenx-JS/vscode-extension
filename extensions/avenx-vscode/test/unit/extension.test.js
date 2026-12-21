const assert = require('assert');
const path = require('path');
const { describe, it, beforeEach, afterEach } = require('node:test');
const { createDocument, createVscodeStub, load } = require('./vscodeStub');
const { createLanguageClientStub } = require('./languageClientStub');

const flush = () => new Promise(setImmediate);
const manifestCommands = () => require('../../package.json').contributes.commands.map((command) => command.command);

describe('extension', () => {
  let vscode;
  let lsp;
  let extension;
  let context;
  let savedServerModule;

  /** Activates the extension; `mode` is an ExtensionMode. */
  async function activate({ mode = vscode.ExtensionMode.Production } = {}) {
    context = vscode.test.createContext(mode);
    return extension.activate(context);
  }

  const cliCollection = () => vscode.languages.collections.find((collection) => collection.name === 'avenx-cli');
  const statusItem = () => vscode.test.statusBarItems[0];
  const restarts = () => vscode.test.outputLines.filter((line) => line.startsWith('[client] Restarting'));

  beforeEach(() => {
    vscode = createVscodeStub();
    lsp = createLanguageClientStub();
    lsp.test.requests['avenx/status'] = () => ({
      server: { name: 'avenx-language-server', version: '0.1.0' },
      project: { rootUri: 'file:///p', avenxCore: { version: '1.4.0', source: 'bundled', supported: true } },
    });
    extension = load('extension.js', { vscode, 'vscode-languageclient/node': lsp });
    savedServerModule = process.env.AVENX_TEST_SERVER_MODULE;
    delete process.env.AVENX_TEST_SERVER_MODULE;
  });

  afterEach(async () => {
    await extension.deactivate();

    if (savedServerModule === undefined) {
      delete process.env.AVENX_TEST_SERVER_MODULE;
    } else {
      process.env.AVENX_TEST_SERVER_MODULE = savedServerModule;
    }
  });

  describe('activate', () => {
    it('starts the server once, over IPC, with the settings as initializationOptions', async () => {
      const api = await activate();
      await api.ready();

      assert.strictEqual(lsp.test.clients.length, 1);
      const [client] = lsp.test.clients;
      assert.strictEqual(api.client, client);
      assert.strictEqual(api.failure, null);
      assert.strictEqual(client.state, lsp.State.Running);
      assert.strictEqual(client.serverOptions.run.transport, lsp.TransportKind.ipc);
      assert.match(client.serverOptions.run.module, /avenx-language-server\.js$/);
      assert.deepStrictEqual(client.clientOptions.initializationOptions, {
        logLevel: 'info',
        useWorkspaceAvenxCore: true,
      });
    });

    it('registers the server, sidebar and community commands', async () => {
      await activate();
      assert.deepStrictEqual([...vscode.commands.registered.keys()].sort(), [
        'avenx.atlas.openPanel',
        'avenx.atlas.refresh',
        'avenx.community.open',
        'avenx.community.signIn',
        'avenx.community.signOut',
        'avenx.openDocumentation',
        'avenx.problems.copyMessage',
        'avenx.problems.fixWithCopilot',
        'avenx.problems.open',
        'avenx.problems.openDocs',
        'avenx.problems.refresh',
        'avenx.problems.reportIssue',
        'avenx.restartServer',
        'avenx.showOutput',
        'avenx.showServerVersion',
      ]);
    });

    it('contributes a command for every command it registers', async () => {
      await activate();
      const contributed = new Set(manifestCommands());
      for (const id of vscode.commands.registered.keys()) {
        assert.ok(contributed.has(id), `${id} is not in package.json`);
      }
    });

    it('registers the Avenx sidebar: problems, Atlas and the community account', async () => {
      await activate();
      assert.deepStrictEqual(
        vscode.window.treeViews.map((view) => view.id),
        ['avenx.problems', 'avenx.community'],
      );
      assert.deepStrictEqual(
        vscode.window.webviewViewProviders.map((entry) => entry.id),
        ['avenx.atlas'],
      );
      assert.deepStrictEqual(
        vscode.authentication.providers.map((entry) => [entry.id, entry.label]),
        [['avenx-community', 'Avenx Community']],
      );
      assert.strictEqual(vscode.window.uriHandlers.length, 1);
    });

    it('answers workspace/configuration for avenx with the resolved settings', async () => {
      vscode.test.configuration.set('workspaceValue', 'avenx.enableDiagnostics', false);
      const api = await activate();
      const middleware = api.client.clientOptions.middleware.workspace.configuration;

      const answers = await middleware(
        { items: [{ section: 'avenx' }, { section: 'editor' }] },
        undefined,
        async () => [{ enableDiagnostics: false }, { tabSize: 2 }],
      );

      assert.strictEqual(answers[0].diagnostics.enable, false);
      assert.deepStrictEqual(answers[1], { tabSize: 2 });
    });
  });

  describe('app files, bridges and guards (JavaScript documents)', () => {
    const bridge = () => createDocument('/p/session.bridge.js', { languageId: 'javascript' });
    const component = () => createDocument('/p/card.component.js');

    /** Calls a middleware hook like the library: the document, other arguments, `next` last. */
    async function call(api, name, document) {
      const calls = [];
      const next = (...args) => {
        calls.push(args);
        return 'from the server';
      };
      const result = await api.client.clientOptions.middleware[name](document, 'position', 'token', next);
      return { result, calls };
    }

    it('the server gets them', async () => {
      const api = await activate();
      assert.ok(
        api.client.clientOptions.documentSelector.some(
          (filter) => filter.language === 'javascript' && filter.pattern === '**/*.{app,bridge,guard}.js',
        ),
      );
    });

    it('what TypeScript answers there is dropped from the server: nothing shows up twice', async () => {
      const api = await activate();
      const { MODULE_FILTERED_MIDDLEWARE } = load('src/client.js', { vscode, 'vscode-languageclient/node': lsp });

      for (const name of [
        'provideHover',
        'provideCompletionItem',
        'provideSignatureHelp',
        'provideDocumentHighlights',
      ]) {
        assert.ok(MODULE_FILTERED_MIDDLEWARE.includes(name), name);
      }

      for (const name of MODULE_FILTERED_MIDDLEWARE) {
        const { result, calls } = await call(api, name, bridge());
        assert.strictEqual(result, null, name);
        assert.deepStrictEqual(calls, [], `${name} was sent to the server`);
      }
    });

    it('components and pages keep every server answer', async () => {
      const api = await activate();
      const document = component();
      const { result, calls } = await call(api, 'provideHover', document);
      assert.strictEqual(result, 'from the server');
      assert.deepStrictEqual(calls, [[document, 'position', 'token']]);
    });

    it('Avenx diagnostics, definition, references and document links stay with the server', async () => {
      const api = await activate();
      const { middleware } = api.client.clientOptions;

      for (const name of [
        'provideDiagnostics',
        'provideDefinition',
        'provideReferences',
        'provideImplementation',
        'provideDocumentLinks',
        'provideCodeActions',
      ]) {
        assert.strictEqual(middleware[name], undefined, `${name} is filtered`);
      }
    });

    it('the bridge and guard snippets are registered', async () => {
      await activate();
      assert.strictEqual(vscode.languages.completionProviders.length, 1);
      assert.match(vscode.languages.completionProviders[0].selector.pattern, /bridge,guard/);
    });
  });

  describe('Avenx: Restart Language Server', () => {
    it('two quick restarts run one after the other: never two servers at once', async () => {
      const api = await activate();

      vscode.commands.executeCommand('avenx.restartServer');
      vscode.commands.executeCommand('avenx.restartServer');
      await api.ready();

      assert.strictEqual(lsp.test.clients.length, 3, 'the initial start and one start per restart');
      assert.strictEqual(lsp.test.maxAlive, 1, 'a server was started before the previous one had stopped');
      assert.deepStrictEqual(
        lsp.test.clients.map((client) => client.state),
        [lsp.State.Stopped, lsp.State.Stopped, lsp.State.Running],
      );
      assert.strictEqual(api.client, lsp.test.clients[2]);
      assert.strictEqual(restarts().length, 2);
    });

    it('a restart requested while the server is still starting waits for the start', async () => {
      context = vscode.test.createContext(vscode.ExtensionMode.Production);
      const activation = extension.activate(context);
      vscode.commands.executeCommand('avenx.restartServer');
      const api = await activation;
      await api.ready();

      assert.strictEqual(lsp.test.clients.length, 2);
      assert.strictEqual(lsp.test.maxAlive, 1);
    });

    it('a restart after a failed start tries again', async () => {
      lsp.test.failNextStart = new Error('spawn failed');
      const api = await activate();
      assert.match(api.failure, /could not start: spawn failed/);

      await vscode.commands.executeCommand('avenx.restartServer');
      await api.ready();
      assert.strictEqual(api.failure, null);
      assert.strictEqual(api.client.state, lsp.State.Running);
    });
  });

  describe('restart on settings changes', () => {
    for (const key of ['avenx.coreResolution', 'avenx.server.logLevel']) {
      it(`${key} restarts the server`, async () => {
        const api = await activate();
        vscode.test.changeConfiguration(key);
        await api.ready();

        assert.strictEqual(lsp.test.clients.length, 2);
        assert.match(restarts()[0], new RegExp(`${key.replace('.', '\\.')} changed`));
      });
    }

    it('the new avenx.server.logLevel goes to the new server', async () => {
      const api = await activate();
      vscode.test.configuration.set('globalValue', 'avenx.server.logLevel', 'debug');
      vscode.test.changeConfiguration('avenx.server.logLevel');
      await api.ready();
      assert.strictEqual(api.client.clientOptions.initializationOptions.logLevel, 'debug');
    });

    it('the client being replaced is not sent the change that restarts it; the new one is', async () => {
      const api = await activate();
      const oldClient = api.client;
      const sent = [];
      const middleware = (client) => (sections) =>
        client.clientOptions.middleware.workspace.didChangeConfiguration(sections, async (s) => {
          sent.push([client, s]);
        });

      // VS Code calls our listener first (registered before the client's own).
      vscode.test.changeConfiguration('avenx.server.logLevel');
      await middleware(oldClient)(['avenx']);
      assert.deepStrictEqual(sent, [], 'the stopping client would fail with "Starting server failed"');

      await api.ready();
      await middleware(api.client)(['avenx']);
      assert.deepStrictEqual(sent, [[api.client, ['avenx']]]);
    });

    it('other avenx changes still reach the running server', async () => {
      const api = await activate();
      const sent = [];
      vscode.test.changeConfiguration('avenx.diagnostics.enable');
      await api.client.clientOptions.middleware.workspace.didChangeConfiguration(['avenx'], async (s) => {
        sent.push(s);
      });
      assert.deepStrictEqual(sent, [['avenx']]);
    });

    for (const key of ['avenx.diagnostics.enable', 'avenx.trace.server', 'editor.tabSize']) {
      it(`${key} does not restart the server`, async () => {
        const api = await activate();
        vscode.test.changeConfiguration(key);
        await api.ready();
        assert.strictEqual(lsp.test.clients.length, 1);
      });
    }
  });

  describe('Restricted Mode', () => {
    it('the server gets the bundled avenx-core', async () => {
      vscode.workspace.isTrusted = false;
      const api = await activate();
      assert.strictEqual(api.client.clientOptions.initializationOptions.useWorkspaceAvenxCore, false);
    });

    it('granting trust restarts the server with the workspace avenx-core', async () => {
      vscode.workspace.isTrusted = false;
      const api = await activate();

      vscode.workspace.isTrusted = true;
      vscode.workspace.onDidGrantWorkspaceTrust.fire();
      await api.ready();

      assert.strictEqual(lsp.test.clients.length, 2);
      assert.strictEqual(api.client.clientOptions.initializationOptions.useWorkspaceAvenxCore, true);
      assert.match(restarts()[0], /workspace is trusted now/);
    });
  });

  describe('CLI fallback hand-over', () => {
    it('the server could not be found: failure, warning status item, CLI diagnostics active', async () => {
      process.env.AVENX_TEST_SERVER_MODULE = path.join(__dirname, 'does-not-exist.js');
      const api = await activate({ mode: vscode.ExtensionMode.Test });
      await flush();

      assert.strictEqual(lsp.test.clients.length, 0);
      assert.strictEqual(api.client, null);
      assert.match(api.failure, /not installed with the extension/);
      assert.ok(vscode.test.outputLines.some((line) => /avenx check diagnostics are used instead/.test(line)));
      assert.strictEqual(statusItem().text, '$(warning) Avenx');
      assert.match(statusItem().tooltip, /not installed/);
    });

    it('AVENX_TEST_SERVER_MODULE is ignored outside tests', async () => {
      process.env.AVENX_TEST_SERVER_MODULE = path.join(__dirname, 'does-not-exist.js');
      const api = await activate({ mode: vscode.ExtensionMode.Production });
      assert.strictEqual(api.failure, null);
      assert.match(api.client.serverOptions.run.module, /avenx-language-server\.js$/);
    });

    it('AVENX_TEST_SERVER_MODULE picks the server module in tests', async () => {
      process.env.AVENX_TEST_SERVER_MODULE = __filename;
      const api = await activate({ mode: vscode.ExtensionMode.Test });
      assert.strictEqual(api.client.serverOptions.run.module, __filename);
    });

    it('the server takes over: CLI diagnostics are cleared, saves no longer run the CLI', async () => {
      lsp.test.failNextStart = new Error('boom');
      const api = await activate();
      const collection = cliCollection();
      const uri = vscode.Uri.file('/p/a.component.js');
      collection.set(uri, ['from avenx check']);

      await vscode.commands.executeCommand('avenx.restartServer');
      await api.ready();

      assert.strictEqual(collection.entries.size, 0, 'CLI diagnostics would show next to the server ones');

      // The CLI is inactive now: a save schedules nothing.
      vscode.workspace.onDidSaveTextDocument.fire(createDocument('/p/a.component.js'));
      assert.strictEqual(vscode.languages.collections.length, 1);
    });

    it('a server without diagnostics leaves the CLI active', async () => {
      lsp.test.initializeResult = { capabilities: {}, serverInfo: { name: 'avenx-language-server' } };
      const api = await activate();
      const collection = cliCollection();
      collection.set(vscode.Uri.file('/p/a.component.js'), ['from avenx check']);

      await vscode.commands.executeCommand('avenx.restartServer');
      await api.ready();
      assert.strictEqual(collection.entries.size, 1);
    });

    it('the server stops on its own: the CLI takes over again', async () => {
      const api = await activate();
      const collection = cliCollection();
      const uri = vscode.Uri.file('/p/a.component.js');
      collection.set(uri, ['x']);

      api.client.setState(lsp.State.Stopped);
      await flush();

      // Active again: it keeps what it gets (clearing is only on hand-over to the server).
      collection.set(uri, ['from avenx check']);
      assert.deepStrictEqual(collection.get(uri), ['from avenx check']);
      assert.strictEqual(statusItem().text, '$(warning) Avenx');
    });
  });

  describe('repeated crashes', () => {
    const errors = () => vscode.test.messages.filter((message) => message.type === 'error');

    /** Crashes the running server `times` times; vscode-languageclient restarts it while it may. */
    async function crash(api, times) {
      for (let i = 0; i < times; i++) {
        await api.client.crash();
      }

      await flush();
    }

    it('up to 4 crashes: restarted, no failure, no notification', async () => {
      const api = await activate();
      await crash(api, 4);

      assert.strictEqual(api.client.state, lsp.State.Running);
      assert.strictEqual(api.failure, null);
      assert.deepStrictEqual(errors(), []);
      assert.strictEqual(api.crashNotifications, 0);
    });

    it('failed writes to a crashed server do not stop the client: the close restarts it', async () => {
      await activate();
      const { errorHandler } = lsp.test.clients[0].clientOptions;

      for (let count = 1; count <= 10; count++) {
        const result = await errorHandler.error(new Error('Channel closed'), undefined, count);
        assert.deepStrictEqual(result, { action: lsp.ErrorAction.Continue, handled: true });
      }

      assert.strictEqual((await errorHandler.closed()).action, lsp.CloseAction.Restart);
    });

    it('the 5th crash: failure, warning status item, CLI fallback and one notification instead of the library one', async () => {
      const api = await activate();
      await flush();
      const collection = cliCollection();
      const uri = vscode.Uri.file('/p/a.component.js');
      await crash(api, 5);

      assert.strictEqual(api.client.state, lsp.State.Stopped);
      assert.strictEqual(api.failure, 'The Avenx language server crashed 5 times in 3 minutes and is not restarted.');
      assert.strictEqual(statusItem().text, '$(warning) Avenx');
      assert.match(statusItem().tooltip, /crashed 5 times in 3 minutes/);
      assert.ok(vscode.test.outputLines.some((line) => /crashed 5 times.*avenx check diagnostics are used/.test(line)));

      // The CLI is active again: it keeps what it gets.
      collection.set(uri, ['from avenx check']);
      assert.deepStrictEqual(collection.get(uri), ['from avenx check']);

      assert.strictEqual(errors().length, 1);
      assert.deepStrictEqual(errors()[0].items, ['Show Output', 'Restart Server', 'Report Issue']);
      assert.deepStrictEqual(lsp.test.closeMessages, [], 'the library would show its generic notification too');
      assert.strictEqual(api.crashNotifications, 1);
    });

    it('Show Server Version gives the reason', async () => {
      const api = await activate();
      await crash(api, 5);
      await vscode.commands.executeCommand('avenx.showServerVersion');
      assert.match(vscode.test.messages.at(-1).message, /crashed 5 times in 3 minutes/);
    });

    it('"Restart Server" starts a new server and clears the failure', async () => {
      const api = await activate();
      vscode.window.nextChoice = 'Restart Server';
      await crash(api, 5);
      await api.ready();

      assert.ok(vscode.commands.executed.includes('avenx.restartServer'));
      assert.strictEqual(lsp.test.clients.length, 2);
      assert.strictEqual(api.client.state, lsp.State.Running);
      assert.strictEqual(api.failure, null);
    });

    it('"Show Output" shows the output', async () => {
      const api = await activate();
      vscode.window.nextChoice = 'Show Output';
      await crash(api, 5);
      assert.ok(vscode.commands.executed.includes('avenx.showOutput'));
    });

    it('"Report Issue" opens a prefilled server issue with the server and core versions', async () => {
      const api = await activate();
      // The status item asks avenx/status, which records the core in use.
      await flush();
      vscode.window.nextChoice = 'Report Issue';
      await crash(api, 5);

      assert.strictEqual(vscode.env.opened.length, 1);
      const url = new URL(vscode.env.opened[0].toString());
      assert.strictEqual(`${url.origin}${url.pathname}`, 'https://github.com/Avenx-JS/language-server/issues/new');
      const body = url.searchParams.get('body');
      assert.match(body, /avenx-language-server: 0\.1\.0/);
      assert.match(body, /avenx-core: 1\.4\.0 \(bundled\)/);
      assert.match(body, /crashed 5 times/);
      assert.match(url.searchParams.get('title'), /crashes/);
    });

    it('a new server gets a fresh restart budget', async () => {
      const api = await activate();
      await crash(api, 5);
      await vscode.commands.executeCommand('avenx.restartServer');
      await api.ready();

      await crash(api, 4);
      assert.strictEqual(api.client.state, lsp.State.Running);
      assert.strictEqual(api.crashNotifications, 1);
    });
  });

  describe('server debug port', () => {
    let savedPort;

    beforeEach(() => {
      savedPort = process.env.AVENX_SERVER_DEBUG_PORT;
    });

    afterEach(() => {
      if (savedPort === undefined) {
        delete process.env.AVENX_SERVER_DEBUG_PORT;
      } else {
        process.env.AVENX_SERVER_DEBUG_PORT = savedPort;
      }
    });

    const inspect = (api) => api.client.serverOptions.debug.options.execArgv.find((arg) => arg.startsWith('--inspect'));

    it('6010 by default', async () => {
      delete process.env.AVENX_SERVER_DEBUG_PORT;
      assert.strictEqual(inspect(await activate()), '--inspect=6010');
    });

    it('AVENX_SERVER_DEBUG_PORT picks it; 0 is a free port', async () => {
      process.env.AVENX_SERVER_DEBUG_PORT = '0';
      const api = await activate();
      assert.strictEqual(inspect(api), '--inspect=0');

      process.env.AVENX_SERVER_DEBUG_PORT = '6020';
      await vscode.commands.executeCommand('avenx.restartServer');
      await api.ready();
      assert.strictEqual(inspect(api), '--inspect=6020');
    });

    it('not a port: 6010, and the output says so', async () => {
      process.env.AVENX_SERVER_DEBUG_PORT = 'abc';
      assert.strictEqual(inspect(await activate()), '--inspect=6010');
      assert.ok(vscode.test.outputLines.some((line) => /AVENX_SERVER_DEBUG_PORT=abc is not a port/.test(line)));
    });

    it('debugPort', () => {
      const { debugPort } = load('src/client.js', { vscode, 'vscode-languageclient/node': lsp });
      assert.deepStrictEqual(debugPort(undefined), { port: 6010, invalid: false });
      assert.deepStrictEqual(debugPort(''), { port: 6010, invalid: false });
      assert.deepStrictEqual(debugPort('0'), { port: 0, invalid: false });
      assert.deepStrictEqual(debugPort(' 9229 '), { port: 9229, invalid: false });
      assert.deepStrictEqual(debugPort('65536'), { port: 6010, invalid: true });
      assert.deepStrictEqual(debugPort('-1'), { port: 6010, invalid: true });
      assert.deepStrictEqual(debugPort('1.5'), { port: 6010, invalid: true });
    });

    it('isDebugging: the check vscode-languageclient uses for the debug options', () => {
      const { isDebugging } = load('src/client.js', { vscode, 'vscode-languageclient/node': lsp });
      assert.strictEqual(isDebugging([]), false);
      assert.strictEqual(isDebugging(['--inspect']), true);
      assert.strictEqual(isDebugging(['--inspect-brk=9229']), true);
      assert.strictEqual(isDebugging(['--debug=5858']), true);
      assert.strictEqual(isDebugging(['--inspect-port=0']), false);
      assert.strictEqual(isDebugging(['--max-old-space-size=4096']), false);
    });
  });

  describe('status item', () => {
    /** Records every text the status item shows. */
    function recordTexts() {
      const item = statusItem();
      const texts = [];
      let text = item.text;
      Object.defineProperty(item, 'text', {
        get: () => text,
        set: (value) => {
          text = value;
          texts.push(value);
        },
      });
      return texts;
    }

    it('shows starting right away, then the core version once running: never "not running"', async () => {
      context = vscode.test.createContext(vscode.ExtensionMode.Production);
      const activation = extension.activate(context);
      assert.strictEqual(statusItem().text, '$(loading~spin) Avenx', 'not starting before the queued start runs');
      const texts = recordTexts();

      await activation;
      await flush();
      assert.strictEqual(statusItem().text, '$(check) Avenx 1.4.0 (bundled)');
      assert.ok(!texts.includes('$(warning) Avenx'), `shown: ${texts.join(', ')}`);
    });

    it('a restart shows starting, not "not running", while the old server stops', async () => {
      const api = await activate();
      await flush();
      const texts = recordTexts();

      await vscode.commands.executeCommand('avenx.restartServer');
      await api.ready();
      await flush();

      assert.ok(texts.includes('$(loading~spin) Avenx'));
      assert.ok(!texts.includes('$(warning) Avenx'), `shown: ${texts.join(', ')}`);
      assert.strictEqual(statusItem().text, '$(check) Avenx 1.4.0 (bundled)');
    });

    it('a failed start ends starting: the warning shows', async () => {
      lsp.test.failNextStart = new Error('boom');
      await activate();
      await flush();
      assert.strictEqual(statusItem().text, '$(warning) Avenx');
    });

    it('redraws on avenx/statusChanged', async () => {
      const api = await activate();
      await flush();
      lsp.test.requests['avenx/status'] = () => ({
        project: { avenxCore: { version: '2.0.0', source: 'workspace' } },
      });
      api.client.notificationHandlers.get('avenx/statusChanged')();
      await flush();
      assert.strictEqual(statusItem().text, '$(check) Avenx 2.0.0 (workspace)');
    });

    it('shows the output on avenx/showOutput, without taking the focus', async () => {
      const api = await activate();
      await flush();
      assert.deepStrictEqual(vscode.test.outputShows, []);
      api.client.notificationHandlers.get('avenx/showOutput')();
      assert.deepStrictEqual(vscode.test.outputShows, [true]);
    });
  });

  describe('Avenx: Show Server Version', () => {
    it('running: the server and the avenx-core of the active file', async () => {
      await activate();
      vscode.window.activeTextEditor = { document: createDocument('/p/a.component.js') };
      await vscode.commands.executeCommand('avenx.showServerVersion');

      const message = vscode.test.messages.at(-1);
      assert.strictEqual(message.type, 'information');
      assert.strictEqual(message.message, 'avenx-language-server 0.1.0 · avenx-core 1.4.0 (bundled)');
    });

    it('running, several projects and no file: one line per project', async () => {
      lsp.test.requests['avenx/status'] = () => ({
        server: { name: 'avenx-language-server', version: '0.1.0' },
        projects: [
          { rootUri: vscode.Uri.file('/a').toString(), avenxCore: { version: '1.0.0', source: 'workspace' } },
          { rootUri: vscode.Uri.file('/b').toString(), avenxCore: { version: '1.4.0', source: 'bundled' } },
        ],
      });
      await activate();
      await vscode.commands.executeCommand('avenx.showServerVersion');

      const { message } = vscode.test.messages.at(-1);
      assert.strictEqual(
        message,
        [
          'avenx-language-server 0.1.0',
          `${path.resolve('/a')}: avenx-core 1.0.0 (workspace)`,
          `${path.resolve('/b')}: avenx-core 1.4.0 (bundled)`,
        ].join(' · '),
      );
    });

    it('running, avenx/status unsupported: the initialize serverInfo', async () => {
      delete lsp.test.requests['avenx/status'];
      await activate();
      await vscode.commands.executeCommand('avenx.showServerVersion');
      assert.strictEqual(vscode.test.messages.at(-1).message, 'avenx-language-server 0.1.0');
    });

    it('not running: a warning with the reason that offers a restart', async () => {
      lsp.test.failNextStart = new Error('boom');
      const api = await activate();

      vscode.window.nextChoice = 'Restart Server';
      await vscode.commands.executeCommand('avenx.showServerVersion');

      const message = vscode.test.messages.at(-1);
      assert.strictEqual(message.type, 'warning');
      assert.match(message.message, /could not start: boom/);
      assert.deepStrictEqual(message.items, ['Restart Server', 'Show Output']);

      await api.ready();
      assert.ok(vscode.commands.executed.includes('avenx.restartServer'));
      assert.strictEqual(api.client.state, lsp.State.Running);
    });

    it('not running: "Show Output" shows the output', async () => {
      lsp.test.failNextStart = new Error('boom');
      await activate();
      vscode.window.nextChoice = 'Show Output';
      await vscode.commands.executeCommand('avenx.showServerVersion');
      assert.ok(vscode.commands.executed.includes('avenx.showOutput'));
    });
  });

  describe('deactivate', () => {
    it('stops the server with a 2 s timeout', async () => {
      const api = await activate();
      const client = api.client;
      await extension.deactivate();

      assert.deepStrictEqual(client.stopTimeouts, [2000]);
      assert.strictEqual(client.state, lsp.State.Stopped);
      assert.strictEqual(api.client, null);
    });

    it('resolves when the server does not stop in time', async () => {
      const api = await activate();
      const client = api.client;
      lsp.test.failNextStop = new Error('Stopping the server timed out');

      await extension.deactivate();
      assert.deepStrictEqual(client.stopTimeouts, [2000]);
      assert.ok(vscode.test.outputLines.some((line) => /Stopping the server failed: .*timed out/.test(line)));
    });

    it('without a server: nothing to stop', async () => {
      lsp.test.failNextStart = new Error('boom');
      await activate();
      await extension.deactivate();
    });
  });
});
