const assert = require('assert');
const path = require('path');
const vscode = require('vscode');

const EXTENSION_ID = 'avenx-js.avenx';
const TIMEOUT_MS = 60_000;

/**
 * Resolves with what `check` returns once it returns something, polling
 * until the timeout.
 */
async function waitFor(description, check) {
  const deadline = Date.now() + TIMEOUT_MS;

  while (Date.now() < deadline) {
    const value = await check();

    if (value) {
      return value;
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error(`Timed out waiting for ${description}.`);
}

/**
 * The extension starts avenx-language-server, and the server reports the
 * undeclared `{{ missing }}` of the fixture component once, as `avenx`.
 */
async function run() {
  const extension = vscode.extensions.getExtension(EXTENSION_ID);
  assert.ok(extension, `${EXTENSION_ID} is not installed.`);

  const root = vscode.workspace.workspaceFolders[0].uri.fsPath;
  const uri = vscode.Uri.file(path.join(root, 'src', 'components', 'card.component.js'));
  const document = await vscode.workspace.openTextDocument(uri);
  await vscode.window.showTextDocument(document);
  assert.strictEqual(document.languageId, 'avenx');

  const api = await extension.activate();
  await api.ready();
  assert.ok(api.client, `The language client was not created: ${api.failure}`);
  assert.ok(api.client.isRunning(), `The language server is not running: ${api.failure}`);

  const serverInfo = api.client.initializeResult.serverInfo;
  assert.strictEqual(serverInfo.name, 'avenx-language-server');

  const diagnostics = await waitFor('the undeclared-variable diagnostic', () => {
    const found = vscode.languages.getDiagnostics(uri).filter((diagnostic) => /missing/.test(diagnostic.message));
    return found.length > 0 ? found : null;
  });

  assert.strictEqual(diagnostics.length, 1, `Expected one diagnostic, got: ${JSON.stringify(diagnostics)}`);
  assert.strictEqual(diagnostics[0].source, 'avenx');
  assert.strictEqual(diagnostics[0].range.start.line, 3);

  // The fixture has no node_modules: the server's own avenx-core.
  const status = await api.client.sendRequest('avenx/status', { uri: uri.toString() });
  assert.ok(status.project, `avenx/status has no project for the fixture component: ${JSON.stringify(status)}`);
  assert.strictEqual(status.project.avenxCore.source, 'bundled');

  const completions = await vscode.commands.executeCommand(
    'vscode.executeCompletionItemProvider',
    uri,
    new vscode.Position(3, 8),
  );
  assert.ok(
    completions.items.some((item) => (typeof item.label === 'string' ? item.label : item.label.label) === 'count'),
    'The state key "count" is not offered as a completion.',
  );

  console.log(`Avenx smoke test passed (${serverInfo.name} ${serverInfo.version}).`);
}

module.exports = { run };
