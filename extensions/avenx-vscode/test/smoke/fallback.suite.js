const assert = require('assert');
const vscode = require('vscode');
const {
  assertRunning,
  editAndSave,
  missingDiagnostics,
  openCardAndActivate,
  stubCliRuns,
  waitFor,
  waitForServerDiagnostic,
} = require('./helpers');

/** `source` of the diagnostics from `avenx check` (collection `avenx-cli`). */
const CLI_SOURCE = 'Avenx';

/**
 * The runner sets AVENX_TEST_SERVER_MODULE to a path that does not exist, so
 * the server cannot start. The status item shows the failure, and saving the
 * fixture component yields diagnostics from the project's (stub) `avenx`
 * CLI. Once the server can start, a restart hands over to it: the CLI
 * diagnostics go away and nothing shows up twice.
 */
async function run() {
  assert.ok(process.env.AVENX_TEST_SERVER_MODULE, 'The runner did not set AVENX_TEST_SERVER_MODULE.');

  const { api, uri, editor } = await openCardAndActivate();

  assert.strictEqual(api.client, null, 'A language client was created although the server is missing.');
  assert.match(api.failure ?? '', /not installed with the extension/);
  await waitFor('the status item to show the failure', () => api.status.warning);
  assert.strictEqual(api.status.text, '$(warning) Avenx');
  assert.match(api.status.tooltip, /not installed with the extension/);
  assert.match(api.status.tooltip, /avenx check/);

  // Nothing runs before a save.
  assert.deepStrictEqual(stubCliRuns(), []);
  assert.deepStrictEqual(missingDiagnostics(uri), []);

  await editAndSave(editor);
  const cliDiagnostics = await waitFor('the save-time avenx check diagnostics', () => {
    const found = missingDiagnostics(uri, CLI_SOURCE);
    return found.length > 0 ? found : null;
  });

  assert.deepStrictEqual(stubCliRuns(), ['check --json']);
  assert.strictEqual(cliDiagnostics.length, 1);
  assert.strictEqual(cliDiagnostics[0].code, 'AVX_STUB');
  assert.match(cliDiagnostics[0].message, /stub avenx CLI/);
  assert.strictEqual(cliDiagnostics[0].range.start.line, 3);
  assert.strictEqual(cliDiagnostics[0].range.start.character, 8);

  // The server becomes available: a restart hands over to it.
  delete process.env.AVENX_TEST_SERVER_MODULE;
  await vscode.commands.executeCommand('avenx.restartServer');
  await api.ready();
  assertRunning(api);
  assert.strictEqual(api.failure, null);

  await waitForServerDiagnostic(uri);
  await waitFor('the CLI diagnostics to go away', () => missingDiagnostics(uri, CLI_SOURCE).length === 0);
  assert.strictEqual(missingDiagnostics(uri).length, 1, 'A diagnostic shows up twice after the hand-over.');
  await waitFor('the status item to show the running server', () => !api.status.warning);

  // The server provides diagnostics now: saving no longer runs the CLI.
  await editAndSave(editor);
  await new Promise((resolve) => setTimeout(resolve, 1000));
  assert.strictEqual(stubCliRuns().length, 1, 'avenx check ran although the server provides diagnostics.');
  assert.strictEqual(missingDiagnostics(uri, CLI_SOURCE).length, 0);

  console.log('Avenx smoke suite "fallback" passed.');
}

module.exports = { run };
