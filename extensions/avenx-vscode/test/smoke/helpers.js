// Shared by the smoke suites; runs inside the VS Code extension host.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vscode = require('vscode');

const EXTENSION_ID = 'avenx-js.avenx';
const TIMEOUT_MS = 60_000;

/** Written by test/smoke/stub-cli.js, one line per run, in the workspace. */
const STUB_CLI_LOG = '.avenx-stub-cli.log';

/**
 * Resolves with what `check` returns once it returns something truthy,
 * polling until the timeout.
 */
async function waitFor(description, check, timeoutMs = TIMEOUT_MS) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const value = await check();

    if (value) {
      return value;
    }

    await delay(100);
  }

  throw new Error(`Timed out waiting for ${description}.`);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function workspaceRoot() {
  return vscode.workspace.workspaceFolders[0].uri.fsPath;
}

/** The fixture component with the undeclared `{{ missing }}` on line 4. */
function cardUri() {
  return vscode.Uri.file(path.join(workspaceRoot(), 'src', 'components', 'card.component.js'));
}

/** Opens the fixture component and activates the extension. */
async function openCardAndActivate() {
  const extension = vscode.extensions.getExtension(EXTENSION_ID);
  assert.ok(extension, `${EXTENSION_ID} is not installed.`);

  const uri = cardUri();
  const document = await vscode.workspace.openTextDocument(uri);
  const editor = await vscode.window.showTextDocument(document);
  assert.strictEqual(document.languageId, 'avenx');

  const api = await extension.activate();
  await api.ready();
  return { api, uri, document, editor };
}

/** Fails unless the server runs. */
function assertRunning(api) {
  assert.ok(api.client, `The language client was not created: ${api.failure}`);
  assert.ok(api.client.isRunning(), `The language server is not running: ${api.failure}`);
}

/** The diagnostics of `uri` about `{{ missing }}`, optionally of one source. */
function missingDiagnostics(uri, source) {
  return vscode.languages
    .getDiagnostics(uri)
    .filter((diagnostic) => /missing/.test(diagnostic.message) && (!source || diagnostic.source === source));
}

/** Waits for the server's diagnostic about `{{ missing }}` (source `avenx`). */
function waitForServerDiagnostic(uri) {
  return waitFor('the server diagnostic about {{ missing }}', () => {
    const found = missingDiagnostics(uri, 'avenx');
    return found.length > 0 ? found : null;
  });
}

/**
 * The `avenx/status` project of `uri`, once the server has found it (right
 * after a start the projects are still being discovered).
 */
function waitForProject(api, uri) {
  return waitFor('avenx/status to know the project of the fixture component', async () => {
    const status = await api.client?.sendRequest('avenx/status', { uri: uri.toString() }).catch(() => null);
    return status?.project ?? null;
  });
}

/** The process id of the running server. */
function serverPid(api) {
  const pid = api.client?.serverProcess?.pid;
  assert.ok(pid, 'The server process is unknown.');
  return pid;
}

/** Whether a process exists. */
function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

/** The runs of the stub `avenx` CLI so far. */
function stubCliRuns() {
  const log = path.join(workspaceRoot(), STUB_CLI_LOG);
  return fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
}

/** Makes the document dirty and saves it, which triggers save-time checks. */
async function editAndSave(editor) {
  const end = editor.document.lineAt(editor.document.lineCount - 1).range.end;
  await editor.edit((edit) => edit.insert(end, '\n'));
  assert.ok(await editor.document.save(), 'The document was not saved.');
}

/**
 * Updates `avenx.<name>` at a target and returns a function that removes it.
 * @param {string} name
 * @param {unknown} value
 * @param {vscode.ConfigurationTarget} [target]
 */
async function setSetting(name, value, target = vscode.ConfigurationTarget.Workspace) {
  await vscode.workspace.getConfiguration('avenx').update(name, value, target);
  return () => vscode.workspace.getConfiguration('avenx').update(name, undefined, target);
}

module.exports = {
  STUB_CLI_LOG,
  assertRunning,
  cardUri,
  delay,
  editAndSave,
  isAlive,
  missingDiagnostics,
  openCardAndActivate,
  serverPid,
  setSetting,
  stubCliRuns,
  waitFor,
  waitForProject,
  waitForServerDiagnostic,
  workspaceRoot,
};
