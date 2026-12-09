const vscode = require('vscode');
const fs = require('fs');
const { LanguageClient, RequestType, NotificationType, State, TransportKind } = require('vscode-languageclient/node');
const settings = require('./settings');

/** `avenx/status` of avenx-language-server: the server and the avenx-core of each project. */
const StatusRequest = new RequestType('avenx/status');
/** `avenx/statusChanged`: projects changed; ask `avenx/status` again. */
const StatusChangedNotification = new NotificationType('avenx/statusChanged');
/** `avenx/showOutput`: the user chose "Show Output" on an error message of the server. */
const ShowOutputNotification = new NotificationType('avenx/showOutput');

const CLIENT_ID = 'avenx';
const CLIENT_NAME = 'Avenx Language Server';

const DOCUMENT_SELECTOR = [
  { scheme: 'file', language: 'avenx' },
  { scheme: 'untitled', language: 'avenx' },
  { scheme: 'file', pattern: '**/*.page.css' },
  { scheme: 'file', language: 'json', pattern: '**/avenx.config.json' },
];

/**
 * The server module: avenx-language-server from the extension's node_modules.
 * Not bundled: the server finds its bundled avenx-core through node_modules.
 *
 * In tests only (`ExtensionMode.Test`), `AVENX_TEST_SERVER_MODULE` replaces
 * it, e.g. with a path that does not exist to test the CLI fallback.
 * @param {boolean} [testMode] Whether the extension runs in a test.
 * @returns {string}
 */
function serverModule(testMode = false) {
  const override = testMode ? process.env.AVENX_TEST_SERVER_MODULE : undefined;

  if (override) {
    if (!fs.existsSync(override)) {
      throw new Error(`Cannot find module '${override}' (AVENX_TEST_SERVER_MODULE)`);
    }

    return override;
  }

  return require.resolve('avenx-language-server/bin/avenx-language-server.js');
}

/**
 * Starts and restarts avenx-language-server and tells the rest of the
 * extension what state it is in.
 */
class AvenxClient {
  /**
   * @param {object} options
   * @param {vscode.LogOutputChannel} options.outputChannel Kept across restarts.
   * @param {(running: boolean) => void} options.onDidChangeRunning Called with whether the server provides diagnostics.
   * @param {() => void} options.onDidChangeStatus Called when the state or the projects change.
   * @param {boolean} [options.testMode] Whether the extension runs in a test (see `serverModule`).
   */
  constructor({ outputChannel, onDidChangeRunning, onDidChangeStatus, testMode = false }) {
    this.outputChannel = outputChannel;
    this.testMode = testMode;
    this.onDidChangeRunning = onDidChangeRunning;
    this.onDidChangeStatus = onDidChangeStatus;
    /** @type {LanguageClient | null} */
    this.client = null;
    /** Why the server could not start, if it could not. */
    this.failure = null;
    this.disposables = [];
    /** A start is requested or running: the state is `starting` until it is done. */
    this.starting = false;
    /** The client a requested restart replaces; it gets no more settings changes. */
    this.retiring = null;
  }

  /**
   * Called synchronously when a start or restart is requested, before it runs
   * (they are queued): from now on the state is `starting`, so the status item
   * does not show the server as stopped in between, and the client being
   * replaced is not sent the settings change that caused the restart (it would
   * fail while the client stops).
   */
  announceStart() {
    this.starting = true;
    this.retiring = this.client;
    this.onDidChangeStatus();
  }

  /** @returns {'starting' | 'running' | 'stopped'} */
  get state() {
    if (this.starting) {
      return 'starting';
    }

    if (!this.client) {
      return 'stopped';
    }

    if (this.client.state === State.Running) {
      return 'running';
    }

    return this.client.state === State.Starting ? 'starting' : 'stopped';
  }

  /** Whether the running server publishes the compiler's diagnostics. */
  get providesDiagnostics() {
    return this.state === 'running' && Boolean(this.client.initializeResult?.capabilities?.diagnosticProvider);
  }

  /** The `serverInfo` the server answered `initialize` with, or null. */
  get serverInfo() {
    return this.client?.initializeResult?.serverInfo ?? null;
  }

  /**
   * Starts the server; on failure the CLI fallback takes over.
   * @returns {Promise<boolean>} Whether the server is running.
   */
  async start() {
    this.failure = null;
    this.starting = true;
    this.retiring = null;

    let module;

    try {
      module = serverModule(this.testMode);
    } catch (error) {
      return this.failed(`avenx-language-server is not installed with the extension (${error.message}).`);
    }

    const serverOptions = {
      run: { module, transport: TransportKind.ipc },
      debug: {
        module,
        transport: TransportKind.ipc,
        options: { execArgv: ['--nolazy', '--inspect=6010'] },
      },
    };

    const clientOptions = {
      documentSelector: DOCUMENT_SELECTOR,
      outputChannel: this.outputChannel,
      initializationOptions: {
        logLevel: settings.logLevel(),
        useWorkspaceAvenxCore: settings.useWorkspaceAvenxCore(),
      },
      synchronize: { configurationSection: 'avenx' },
      middleware: {
        workspace: {
          didChangeConfiguration: (sections, next) => (client === this.retiring ? Promise.resolve() : next(sections)),
          // The server only knows the new setting names; old ones are resolved here.
          configuration: async (params, token, next) => {
            const answers = await next(params, token);

            if (!Array.isArray(answers)) {
              return answers;
            }

            return params.items.map((item, index) =>
              item.section === 'avenx'
                ? settings.serverSettings(item.scopeUri ? vscode.Uri.parse(item.scopeUri) : undefined)
                : answers[index],
            );
          },
        },
      },
    };

    const client = new LanguageClient(CLIENT_ID, CLIENT_NAME, serverOptions, clientOptions);
    this.client = client;

    this.disposables.push(
      client.onDidChangeState(() => {
        this.onDidChangeRunning(this.providesDiagnostics);
        this.onDidChangeStatus();
      }),
    );

    try {
      await client.start();
      this.disposables.push(
        client.onNotification(StatusChangedNotification, () => this.onDidChangeStatus()),
        client.onNotification(ShowOutputNotification, () => this.outputChannel.show(true)),
      );
    } catch (error) {
      return this.failed(`The Avenx language server could not start: ${error.message}`);
    }

    this.starting = false;
    this.onDidChangeRunning(this.providesDiagnostics);
    this.onDidChangeStatus();
    return true;
  }

  /**
   * Records why the server is not running and hands over to the CLI fallback.
   * @param {string} message Shown in the output and the status item.
   * @returns {false}
   */
  failed(message) {
    this.starting = false;
    this.failure = message;
    this.outputChannel.appendLine(`[client] ${message} Save-time avenx check diagnostics are used instead.`);
    this.onDidChangeRunning(false);
    this.onDidChangeStatus();
    return false;
  }

  /** Stops the server, waiting at most 2 seconds. */
  async stop() {
    const client = this.client;
    this.client = null;

    for (const disposable of this.disposables.splice(0)) {
      disposable.dispose();
    }

    if (client) {
      try {
        await client.stop(2000);
      } catch (error) {
        this.outputChannel.appendLine(`[client] Stopping the server failed: ${error.message}`);
      }
    }

    this.onDidChangeRunning(false);
    this.onDidChangeStatus();
  }

  /**
   * Stops and starts the server.
   * @returns {Promise<boolean>} Whether the server is running.
   */
  async restart() {
    this.announceStart();
    await this.stop();
    return this.start();
  }

  /**
   * `avenx/status` for a file, or null when the server does not answer it.
   * @param {vscode.Uri} [uri]
   */
  async status(uri) {
    if (this.state !== 'running') {
      return null;
    }

    try {
      return await this.client.sendRequest(StatusRequest, uri ? { uri: uri.toString() } : {});
    } catch {
      return null;
    }
  }
}

module.exports = {
  AvenxClient,
  DOCUMENT_SELECTOR,
  serverModule,
};
