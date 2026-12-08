const assert = require('assert');
const vscode = require('vscode');
const {
  assertRunning,
  delay,
  isAlive,
  openCardAndActivate,
  serverPid,
  setSetting,
  waitFor,
  waitForProject,
  waitForServerDiagnostic,
} = require('./helpers');

/**
 * Changing avenx.server.logLevel or avenx.coreResolution restarts the server
 * (a new client and process); other avenx settings do not. The workspace has
 * its own avenx-core in node_modules, which avenx.coreResolution switches.
 */
async function run() {
  const { api, uri } = await openCardAndActivate();
  assertRunning(api);
  await waitForServerDiagnostic(uri);

  assert.strictEqual((await coreOf(api, uri)).source, 'workspace', 'The workspace avenx-core is not used.');

  // Not a restart setting: the same server keeps running.
  const before = api.client;
  const removeDebounce = await setSetting('diagnostics.debounceMs', 300);

  try {
    await delay(1000); // time for onDidChangeConfiguration to queue a restart, if it would
    await api.ready();
    assert.strictEqual(api.client, before, 'avenx.diagnostics.debounceMs restarted the server.');
  } finally {
    await removeDebounce();
  }

  const removeLogLevel = await restartsWith(api, 'server.logLevel', 'debug', vscode.ConfigurationTarget.Global);
  await waitForServerDiagnostic(uri);

  const removeCoreResolution = await restartsWith(api, 'coreResolution', 'bundled');
  assert.strictEqual((await coreOf(api, uri)).source, 'bundled', 'avenx.coreResolution: bundled is not applied.');
  await waitForServerDiagnostic(uri);

  // Back to the defaults: restarts again, with the workspace avenx-core.
  await removeLogLevel();
  await removeCoreResolution();
  await waitFor('the server to restart with the workspace avenx-core', async () => {
    await api.ready();
    return api.client?.isRunning() && (await coreOf(api, uri)).source === 'workspace';
  });

  console.log('Avenx smoke suite "settings" passed.');
}

/**
 * Sets `avenx.<name>` and checks that the server restarts: a new client and a
 * new process, the old one gone.
 * @returns {Promise<() => Thenable<void>>} Removes the setting again.
 */
async function restartsWith(api, name, value, target) {
  const oldClient = api.client;
  const oldPid = serverPid(api);
  const oldServerInfo = oldClient.initializeResult.serverInfo;

  const remove = await setSetting(name, value, target);

  await waitFor(`a restart after avenx.${name} changed`, async () => {
    await api.ready();
    return api.client && api.client !== oldClient && api.client.isRunning();
  });

  assert.notStrictEqual(serverPid(api), oldPid, `avenx.${name}: the server process did not change.`);
  assert.notStrictEqual(api.client.initializeResult.serverInfo, oldServerInfo, 'No new initialize answer.');
  await waitFor(`the old server (${oldPid}) to exit`, () => !isAlive(oldPid));
  return remove;
}

async function coreOf(api, uri) {
  return (await waitForProject(api, uri)).avenxCore;
}

module.exports = { run };
