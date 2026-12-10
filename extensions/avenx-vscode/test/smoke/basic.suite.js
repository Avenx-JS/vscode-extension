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

  await linkedEditing(uri);
  await renamedSettingsStillWork(uri);

  console.log(`Avenx smoke suite "basic" passed (${serverInfo.name} ${serverInfo.version}).`);
}

/**
 * Linked editing (#6): on by default for Avenx files in a fresh profile, so
 * the editor asks the server; the server links the fixture's `<div>` and
 * `</div>`. `"[avenx]": { "editor.linkedEditing": false }` turns it off.
 */
async function linkedEditing(uri) {
  const editorConfig = () => vscode.workspace.getConfiguration('editor', { uri, languageId: 'avenx' });
  assert.strictEqual(editorConfig().get('linkedEditing'), true, 'editor.linkedEditing is not on for [avenx].');

  // The command the editor itself runs (VS Code 1.91 has no public `vscode.`
  // alias). It answers with editor ranges: 1-based lines and columns.
  /** @type {{ ranges: { startLineNumber: number, startColumn: number, endLineNumber: number, endColumn: number }[] } | undefined} */
  const linked = await vscode.commands.executeCommand(
    '_executeLinkedEditingProvider',
    uri,
    new vscode.Position(2, 2), // in `<div>`
  );
  assert.ok(linked, 'The server returned no linked editing ranges for <div>.');
  const ranges = linked.ranges.map((range) => [
    range.startLineNumber - 1,
    range.startColumn - 1,
    range.endLineNumber - 1,
    range.endColumn - 1,
  ]);
  assert.deepStrictEqual(ranges, [
    [2, 1, 2, 4], // <div>
    [4, 2, 4, 5], // </div>
  ]);

  const target = vscode.ConfigurationTarget.Workspace;

  try {
    await editorConfig().update('linkedEditing', false, target, true);
    assert.strictEqual(
      editorConfig().get('linkedEditing'),
      false,
      '"[avenx]": { "editor.linkedEditing": false } is ignored.',
    );
  } finally {
    await editorConfig().update('linkedEditing', undefined, target, true);
  }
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
