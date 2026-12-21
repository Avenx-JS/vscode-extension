const vscode = require('vscode');
const { AvenxClient } = require('./src/client');
const { CliDiagnostics } = require('./src/cliDiagnostics');
const { StatusItem } = require('./src/status');
const { ModuleSnippets } = require('./src/moduleSnippets');
const settings = require('./src/settings');
const { registerProblemsView } = require('./src/problems/problemsView');
const { registerAtlasView } = require('./src/atlas/atlasView');
const { registerCommunity } = require('./src/community/auth');

/** @type {AvenxClient | undefined} */
let avenxClient;

/**
 * Starts avenx-language-server. Grammar and snippets need no code and work
 * without it. Until the server is running and provides diagnostics, and
 * whenever it is not, save-time `avenx check` diagnostics stand in for it,
 * in trusted workspaces only.
 * @param {vscode.ExtensionContext} context
 */
async function activate(context) {
  const outputChannel = vscode.window.createOutputChannel('Avenx Language Server', { log: true });
  const cli = new CliDiagnostics();

  const client = new AvenxClient({
    outputChannel,
    // Server diagnostics replace the CLI's, so no diagnostic shows up twice.
    onDidChangeRunning: (providesDiagnostics) => cli.setActive(!providesDiagnostics),
    onDidChangeStatus: () => statusItem?.update(),
    testMode: context.extensionMode === vscode.ExtensionMode.Test,
  });
  avenxClient = client;
  const statusItem = new StatusItem(client);

  // One start, stop or restart at a time.
  let queue = Promise.resolve();
  const enqueue = (task) => {
    queue = queue.then(task, task);
    return queue;
  };
  const restart = (reason) => {
    client.announceStart();
    return enqueue(async () => {
      outputChannel.appendLine(`[client] Restarting the server: ${reason}.`);
      await client.restart();
    });
  };

  context.subscriptions.push(
    outputChannel,
    cli,
    statusItem,
    new ModuleSnippets(),
    vscode.workspace.onDidSaveTextDocument((document) => cli.onDidSave(document)),
    vscode.workspace.onDidCloseTextDocument((document) => cli.onDidClose(document)),
    vscode.workspace.onDidGrantWorkspaceTrust(() => restart('the workspace is trusted now')),
    vscode.workspace.onDidChangeConfiguration((event) => {
      const changed = settings.RESTART_SETTINGS.find((name) => event.affectsConfiguration(name));

      if (changed) {
        restart(`${changed} changed`);
      }
    }),
    vscode.commands.registerCommand('avenx.restartServer', () => restart('requested')),
    vscode.commands.registerCommand('avenx.showOutput', () => outputChannel.show(true)),
    vscode.commands.registerCommand('avenx.showServerVersion', () => showServerVersion(client)),
  );

  // The Avenx sidebar: application problems, the Atlas graph, the community
  // account. They need no language server, so they come up before it starts.
  const sidebar = {
    problems: registerProblemsView(context),
    atlas: registerAtlasView(context),
    community: registerCommunity(context),
  };

  client.announceStart();
  await enqueue(() => client.start());

  return {
    /** The LanguageClient, for tests. */
    get client() {
      return client.client;
    },
    /** Why the server could not start, if it could not. */
    get failure() {
      return client.failure;
    },
    /** How often "crashed too often, not restarted" was shown, for tests. */
    get crashNotifications() {
      return client.crashNotifications;
    },
    /** What the status bar item shows, for tests. */
    get status() {
      const { text, tooltip, backgroundColor } = statusItem.item;
      return { text, tooltip, warning: backgroundColor !== undefined };
    },
    /** Waits until queued starts and restarts are done. */
    ready: () => queue,
    /** The sidebar's problems view, Atlas view and community sign-in, for tests. */
    sidebar,
  };
}

/**
 * @param {AvenxClient} client
 */
async function showServerVersion(client) {
  if (client.state !== 'running') {
    const reason = client.failure ?? 'The Avenx language server is not running.';
    const choice = await vscode.window.showWarningMessage(reason, 'Restart Server', 'Show Output');

    if (choice === 'Restart Server') {
      vscode.commands.executeCommand('avenx.restartServer');
    } else if (choice === 'Show Output') {
      vscode.commands.executeCommand('avenx.showOutput');
    }

    return;
  }

  const editor = vscode.window.activeTextEditor;
  const status = await client.status(editor?.document.uri);
  const server = status?.server ?? client.serverInfo;
  const parts = [server ? `${server.name} ${server.version ?? ''}`.trim() : 'Avenx language server'];
  const core = status?.project?.avenxCore ?? (status?.projects?.length === 1 ? status.projects[0].avenxCore : null);

  if (core) {
    parts.push(`avenx-core ${core.version} (${core.source === 'workspace' ? 'workspace' : 'bundled'})`);
  } else if (status?.projects?.length > 1) {
    for (const project of status.projects) {
      const root = vscode.Uri.parse(project.rootUri).fsPath;
      parts.push(`${root}: avenx-core ${project.avenxCore.version} (${project.avenxCore.source})`);
    }
  }

  vscode.window.showInformationMessage(parts.join(' · '));
}

/** Stops the server when VS Code shuts the extension down. */
function deactivate() {
  return avenxClient?.stop();
}

module.exports = {
  activate,
  deactivate,
};
