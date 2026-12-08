const assert = require('assert');
const vscode = require('vscode');
const {
  assertRunning,
  delay,
  editAndSave,
  missingDiagnostics,
  openCardAndActivate,
  stubCliRuns,
  waitFor,
  waitForProject,
  waitForServerDiagnostic,
} = require('./helpers');

/**
 * Restricted Mode: the workspace is not trusted and has its own avenx-core
 * (whose bin/avenx.js is the stub CLI). The server uses the bundled
 * avenx-core, the status item says so, and saving never runs `avenx check`.
 *
 * Granting trust cannot be done from a test (VS Code has no API for it); the
 * restart on onDidGrantWorkspaceTrust is covered by test/unit/extension.test.js.
 */
async function run() {
  assert.strictEqual(vscode.workspace.isTrusted, false, 'The workspace is trusted; the runner should not trust it.');

  const { api, uri, editor } = await openCardAndActivate();
  assertRunning(api);

  const project = await waitForProject(api, uri);
  assert.strictEqual(project.avenxCore.source, 'bundled', 'The workspace avenx-core is used in Restricted Mode.');

  await waitFor('the status item to mention Restricted Mode', () =>
    /Restricted mode: the bundled avenx-core is used/.test(api.status.tooltip ?? ''),
  );
  assert.match(api.status.text, /\(bundled\)$/);

  await waitForServerDiagnostic(uri);

  // Even with the server stopped (the CLI fallback would be active), saving
  // does not run the workspace's avenx CLI.
  await api.client.stop();
  await delay(500);
  await editAndSave(editor);
  await delay(1500);
  assert.deepStrictEqual(stubCliRuns(), [], 'avenx check ran in Restricted Mode.');
  assert.strictEqual(missingDiagnostics(uri, 'Avenx').length, 0);

  console.log('Avenx smoke suite "restricted" passed.');
}

module.exports = { run };
