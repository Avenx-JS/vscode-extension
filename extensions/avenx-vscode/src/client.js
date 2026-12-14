const vscode = require('vscode');
const fs = require('fs');
const {
  CloseAction,
  ErrorAction,
  LanguageClient,
  RequestType,
  NotificationType,
  State,
  TransportKind,
} = require('vscode-languageclient/node');
const settings = require('./settings');
const { DOCUMENT_SELECTOR, isModuleDocument } = require('./avenxFiles');
const { version: extensionVersion } = require('../package.json');

/** `avenx/status` of avenx-language-server: the server and the avenx-core of each project. */
const StatusRequest = new RequestType('avenx/status');
/** `avenx/statusChanged`: projects changed; ask `avenx/status` again. */
const StatusChangedNotification = new NotificationType('avenx/statusChanged');
/** `avenx/showOutput`: the user chose "Show Output" on an error message of the server. */
const ShowOutputNotification = new NotificationType('avenx/showOutput');

const CLIENT_ID = 'avenx';
const CLIENT_NAME = 'Avenx Language Server';

/** The inspector port of the server when the extension host is debugged. */
const DEFAULT_DEBUG_PORT = 6010;

/**
 * How often vscode-languageclient restarts a crashed server within 3 minutes
 * before it gives up (its default): the next crash ends it.
 */
const MAX_RESTARTS = 4;

const REPORT_ISSUE_URL = 'https://github.com/Avenx-JS/language-server/issues/new';

/**
 * The server's inspector port when the extension host is debugged:
 * `AVENX_SERVER_DEBUG_PORT`, else 6010. `0` lets Node pick a free port (it
 * prints "Debugger listening on ws://127.0.0.1:<port>/…" to the output), so
 * two Extension Development Hosts can debug side by side.
 * @param {string | undefined} value The environment variable.
 * @returns {{ port: number, invalid: boolean }} `invalid`: the value is not a port; 6010 is used.
 */
function debugPort(value = process.env.AVENX_SERVER_DEBUG_PORT) {
  if (value === undefined || value.trim() === '') {
    return { port: DEFAULT_DEBUG_PORT, invalid: false };
  }

  const port = Number(value);

  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    return { port: DEFAULT_DEBUG_PORT, invalid: true };
  }

  return { port, invalid: false };
}

/**
 * Whether the extension host runs under a debugger, so vscode-languageclient
 * starts the server with the `debug` options (same check as the library).
 * @param {string[]} [execArgv]
 */
function isDebugging(execArgv = process.execArgv) {
  return execArgv.some((arg) => /^--(inspect|debug)(-brk)?(=|$)/.test(arg));
}

/**
 * A new issue on the server repository with the versions in use.
 * @param {{ server: any, cores: string[], reason: string }} details
 */
function reportIssueUri({ server, cores, reason }) {
  const body = [
    '<!-- What were you doing when the server crashed? Please attach the "Avenx Language Server" output. -->',
    '',
    `- ${reason}`,
    `- avenx-language-server: ${server?.version ?? 'unknown'}`,
    `- avenx-core: ${cores.length > 0 ? cores.join(', ') : 'unknown'}`,
    `- Avenx extension: ${extensionVersion}`,
    `- VS Code: ${vscode.version}`,
    `- OS: ${process.platform} ${process.arch}`,
  ].join('\n');
  // encodeURIComponent, not URLSearchParams: Uri would keep its `+` for a space as a `+`.
  const title = 'The language server crashes repeatedly';
  return vscode.Uri.parse(`${REPORT_ISSUE_URL}?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`);
}

/**
 * Requests TypeScript answers in app files, bridges and guards (they are
 * `javascript` documents): the server's answers for them are dropped, so
 * nothing shows up twice. What TypeScript cannot do stays with the server:
 * Avenx diagnostics and their code actions, definition, references and
 * implementation into components and templates, document links.
 *
 * The client owns this filter rather than the server, so editors without
 * their own TypeScript server can still get everything from it.
 */
const MODULE_FILTERED_MIDDLEWARE = Object.freeze([
  'provideHover',
  'provideCompletionItem',
  'provideSignatureHelp',
  'provideDocumentHighlights',
  'provideDocumentSymbols',
  'provideFoldingRanges',
  'provideSelectionRanges',
  'provideDocumentSemanticTokens',
  'provideDocumentSemanticTokensEdits',
  'provideDocumentRangeSemanticTokens',
  'provideDocumentFormattingEdits',
  'provideDocumentRangeFormattingEdits',
  'provideOnTypeFormattingEdits',
  'provideLinkedEditingRange',
  'provideInlayHints',
]);

/**
 * Middleware that answers MODULE_FILTERED_MIDDLEWARE requests for app files,
 * bridges and guards with nothing and passes everything else on. Each hook
 * gets the document first and `next` last.
 * @returns {Record<string, (...args: any[]) => any>}
 */
function moduleMiddleware() {
  return Object.fromEntries(
    MODULE_FILTERED_MIDDLEWARE.map((name) => [
      name,
      (document, ...rest) => {
        const next = rest.pop();
        return isModuleDocument(document) ? null : next(document, ...rest);
      },
    ]),
  );
}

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
    /** The last `serverInfo` and the avenx-core versions seen, for an issue report after a crash. */
    this.lastServerInfo = null;
    /** @type {Map<string, string>} rootUri → `1.4.0 (workspace)` */
    this.cores = new Map();
    /** How often the "crashed too often" notification was shown, for tests. */
    this.crashNotifications = 0;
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
    this.cores.clear();
    this.starting = true;
    this.retiring = null;

    let module;

    try {
      module = serverModule(this.testMode);
    } catch (error) {
      return this.failed(`avenx-language-server is not installed with the extension (${error.message}).`);
    }

    const { port, invalid } = debugPort();

    if (invalid) {
      this.outputChannel.appendLine(
        `[client] AVENX_SERVER_DEBUG_PORT=${process.env.AVENX_SERVER_DEBUG_PORT} is not a port (0-65535); using ${port}.`,
      );
    }

    if (isDebugging()) {
      this.outputChannel.appendLine(
        port === 0
          ? '[client] Debugging: the server inspector listens on a free port (see "Debugger listening on" below).'
          : `[client] Debugging: the server inspector listens on port ${port} (AVENX_SERVER_DEBUG_PORT).`,
      );
    }

    const serverOptions = {
      run: { module, transport: TransportKind.ipc },
      debug: {
        module,
        transport: TransportKind.ipc,
        options: { execArgv: ['--nolazy', `--inspect=${port}`] },
      },
    };

    /** The library's default handler, created with the client below. */
    const restartPolicy = { /** @type {import('vscode-languageclient').ErrorHandler} */ handler: null };

    const clientOptions = {
      documentSelector: [...DOCUMENT_SELECTOR],
      outputChannel: this.outputChannel,
      // The library's restart policy (4 restarts in 3 minutes); when it gives
      // up, the failure is recorded and one actionable notification replaces
      // the library's generic one.
      errorHandler: {
        // Not the library's default: it stops the client after 3 errors. When
        // the server crashes while messages are being sent, each of them fails
        // ("Channel closed") before the close is noticed, and a stopping
        // client does not restart the server. The close decides (`closed`);
        // the errors are only logged.
        error: () => ({ action: ErrorAction.Continue, handled: true }),
        closed: async () => {
          const result = await restartPolicy.handler.closed();

          if (result.action !== CloseAction.DoNotRestart || client !== this.client) {
            return result;
          }

          return { action: CloseAction.DoNotRestart, message: this.crashed(), handled: true };
        },
      },
      initializationOptions: {
        logLevel: settings.logLevel(),
        useWorkspaceAvenxCore: settings.useWorkspaceAvenxCore(),
      },
      synchronize: { configurationSection: 'avenx' },
      middleware: {
        ...moduleMiddleware(),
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
    restartPolicy.handler = client.createDefaultErrorHandler(MAX_RESTARTS);
    this.client = client;

    this.disposables.push(
      client.onDidChangeState(() => {
        this.lastServerInfo = this.serverInfo ?? this.lastServerInfo;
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

  /**
   * The server crashed too often and is not restarted: records why, so the
   * status item and Show Server Version say it, and offers what to do. The
   * state change that follows hands over to the CLI fallback.
   * @returns {string} The reason.
   */
  crashed() {
    const reason = `The Avenx language server crashed ${MAX_RESTARTS + 1} times in 3 minutes and is not restarted.`;
    this.failure = reason;
    this.outputChannel.appendLine(`[client] ${reason} Save-time avenx check diagnostics are used instead.`);
    this.crashNotifications++;

    const details = { server: this.lastServerInfo, cores: [...new Set(this.cores.values())], reason };
    vscode.window
      .showErrorMessage(reason, 'Show Output', 'Restart Server', 'Report Issue')
      .then((choice) => {
        if (choice === 'Show Output') {
          return vscode.commands.executeCommand('avenx.showOutput');
        }

        if (choice === 'Restart Server') {
          return vscode.commands.executeCommand('avenx.restartServer');
        }

        if (choice === 'Report Issue') {
          return vscode.env.openExternal(reportIssueUri(details));
        }

        return undefined;
      })
      .then(undefined, (error) => this.outputChannel.appendLine(`[client] ${error.message}`));

    return reason;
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

    let status;

    try {
      status = await this.client.sendRequest(StatusRequest, uri ? { uri: uri.toString() } : {});
    } catch {
      return null;
    }

    for (const project of [status?.project, ...(status?.projects ?? [])]) {
      if (project?.avenxCore?.version) {
        this.cores.set(project.rootUri, `${project.avenxCore.version} (${project.avenxCore.source})`);
      }
    }

    return status;
  }
}

module.exports = {
  AvenxClient,
  DOCUMENT_SELECTOR,
  MODULE_FILTERED_MIDDLEWARE,
  debugPort,
  isDebugging,
  reportIssueUri,
  serverModule,
};
