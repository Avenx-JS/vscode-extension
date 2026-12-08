const assert = require('assert');
const vscode = require('vscode');
const {
  assertRunning,
  isAlive,
  missingDiagnostics,
  openCardAndActivate,
  serverPid,
  waitFor,
  waitForServerDiagnostic,
} = require('./helpers');

/**
 * Avenx: Restart Language Server, run twice in quick succession: the
 * restarts are queued, so exactly one server process ends up running, every
 * earlier one has exited, and the diagnostics come back.
 */
async function run() {
  const { api, uri } = await openCardAndActivate();
  assertRunning(api);
  await waitForServerDiagnostic(uri);

  const firstPid = serverPid(api);
  const firstClient = api.client;

  // Record every server process seen while the restarts run.
  const seen = new Set([firstPid]);
  const sampler = setInterval(() => {
    const pid = api.client?.serverProcess?.pid;

    if (pid) {
      seen.add(pid);
    }
  }, 5);

  try {
    const restarts = [
      vscode.commands.executeCommand('avenx.restartServer'),
      vscode.commands.executeCommand('avenx.restartServer'),
    ];
    await Promise.all(restarts);
    await api.ready();
  } finally {
    clearInterval(sampler);
  }

  assertRunning(api);
  assert.notStrictEqual(api.client, firstClient, 'The restart did not create a new client.');

  const currentPid = serverPid(api);
  seen.add(currentPid);
  assert.notStrictEqual(currentPid, firstPid, 'The server process did not change.');

  const others = [...seen].filter((pid) => pid !== currentPid);
  await waitFor(`the earlier server processes (${others.join(', ')}) to exit`, () =>
    others.every((pid) => !isAlive(pid)),
  );
  assert.ok(isAlive(currentPid), 'The running server process is gone.');

  const diagnostics = await waitForServerDiagnostic(uri);
  assert.strictEqual(diagnostics.length, 1, `Expected one diagnostic, got: ${JSON.stringify(diagnostics)}`);
  assert.strictEqual(missingDiagnostics(uri).length, 1, 'A diagnostic shows up twice after the restart.');

  console.log(`Avenx smoke suite "restart" passed (${seen.size} server processes seen, 1 running).`);
}

module.exports = { run };
