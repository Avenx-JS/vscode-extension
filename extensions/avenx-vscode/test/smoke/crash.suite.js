const assert = require('assert');
const vscode = require('vscode');
const {
  assertRunning,
  editAndSave,
  isAlive,
  missingDiagnostics,
  openCardAndActivate,
  serverPid,
  waitFor,
  waitForServerDiagnostic,
} = require('./helpers');

/** `source` of the diagnostics from `avenx check` (collection `avenx-cli`). */
const CLI_SOURCE = 'Avenx';

/**
 * The server process is killed 5 times. vscode-languageclient restarts it 4
 * times, then gives up: the failure says why, the status item turns yellow,
 * saving yields the (stub) `avenx check` diagnostics, and exactly one
 * notification was shown. Avenx: Restart Language Server brings it back.
 */
async function run() {
  const { api, uri, editor } = await openCardAndActivate();
  assertRunning(api);
  await waitForServerDiagnostic(uri);

  const client = api.client;

  for (let crash = 1; crash <= 5; crash++) {
    const pid = serverPid(api);
    process.kill(pid);
    await waitFor(`server process ${pid} to exit (crash ${crash})`, () => !isAlive(pid));

    if (crash < 5) {
      await waitFor(`the server to be restarted after crash ${crash}`, () => {
        const current = api.client?.serverProcess?.pid;
        return api.client?.isRunning() && current && current !== pid;
      });
      assert.strictEqual(api.failure, null, `The extension gave up after crash ${crash}.`);
    }
  }

  await waitFor('the failure after the 5th crash', () => api.failure);
  assert.match(api.failure, /crashed 5 times in 3 minutes/);
  assert.strictEqual(api.client, client, 'The extension replaced the client on its own.');
  assert.ok(!api.client.isRunning(), 'The server was restarted after the 5th crash.');

  await waitFor('the status item to show the failure', () => api.status.warning);
  assert.strictEqual(api.status.text, '$(warning) Avenx');
  assert.match(api.status.tooltip, /crashed 5 times/);
  assert.strictEqual(api.crashNotifications, 1);

  await editAndSave(editor);
  await waitFor('the save-time avenx check diagnostics', () => missingDiagnostics(uri, CLI_SOURCE).length > 0);

  // Restart Server (the notification's action) hands back to the server.
  await vscode.commands.executeCommand('avenx.restartServer');
  await api.ready();
  assertRunning(api);
  assert.strictEqual(api.failure, null);
  await waitForServerDiagnostic(uri);
  await waitFor('the CLI diagnostics to go away', () => missingDiagnostics(uri, CLI_SOURCE).length === 0);
  assert.strictEqual(api.crashNotifications, 1, 'A second notification was shown.');

  console.log('Avenx smoke suite "crash" passed.');
}

module.exports = { run };
