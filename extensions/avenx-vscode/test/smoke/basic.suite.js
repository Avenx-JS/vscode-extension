const assert = require('assert');
const vscode = require('vscode');
const {
  assertRunning,
  missingDiagnostics,
  openCardAndActivate,
  waitFor,
  waitForServerDiagnostic,
} = require('./helpers');

/**
 * The extension starts avenx-language-server, and the server reports the
 * undeclared `{{ missing }}` of the fixture component once, as `avenx`.
 */
async function run() {
  const { api, uri } = await openCardAndActivate();
  assertRunning(api);

  const serverInfo = api.client.initializeResult.serverInfo;
  assert.strictEqual(serverInfo.name, 'avenx-language-server');

  const diagnostics = await waitForServerDiagnostic(uri);
  assert.strictEqual(diagnostics.length, 1, `Expected one diagnostic, got: ${JSON.stringify(diagnostics)}`);
  assert.strictEqual(diagnostics[0].source, 'avenx');
  assert.strictEqual(diagnostics[0].range.start.line, 3);

  // The fixture has no node_modules: the server's own avenx-core.
  const status = await api.client.sendRequest('avenx/status', { uri: uri.toString() });
  assert.ok(status.project, `avenx/status has no project for the fixture component: ${JSON.stringify(status)}`);
  assert.strictEqual(status.project.avenxCore.source, 'bundled');

  /** @type {vscode.CompletionList} */
  const completions = await vscode.commands.executeCommand(
    'vscode.executeCompletionItemProvider',
    uri,
    new vscode.Position(3, 8),
  );
  assert.ok(
    completions.items.some((item) => (typeof item.label === 'string' ? item.label : item.label.label) === 'count'),
    'The state key "count" is not offered as a completion.',
  );

  await renamedSettingsStillWork(uri);

  console.log(`Avenx smoke suite "basic" passed (${serverInfo.name} ${serverInfo.version}).`);
}

/**
 * A workspace that only sets the old `avenx.enableDiagnostics` keeps working
 * (#23): the server, which knows only the new names, turns its diagnostics
 * off without a restart, and the new name wins once it is set.
 */
async function renamedSettingsStillWork(uri) {
  const config = () => vscode.workspace.getConfiguration('avenx');
  const shown = () => missingDiagnostics(uri).length > 0;
  const target = vscode.ConfigurationTarget.Workspace;

  try {
    await config().update('enableDiagnostics', false, target);
    await waitFor('the diagnostics to go away with avenx.enableDiagnostics: false', () => !shown());

    await config().update('diagnostics.enable', true, target);
    await waitFor('the diagnostics to come back with avenx.diagnostics.enable: true', shown);
  } finally {
    await config().update('enableDiagnostics', undefined, target);
    await config().update('diagnostics.enable', undefined, target);
  }
}

module.exports = { run };
