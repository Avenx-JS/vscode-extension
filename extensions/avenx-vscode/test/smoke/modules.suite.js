const assert = require('assert');
const path = require('path');
const vscode = require('vscode');
const { assertRunning, delay, waitFor, workspaceRoot } = require('./helpers');

const EXTENSION_ID = 'avenx-js.avenx';

/** A file of test/smoke/modules-fixture. */
const fileUri = (relative) => vscode.Uri.file(path.join(workspaceRoot(), ...relative.split('/')));

/** The labels of the completion items at a position. */
async function completionLabels(uri, position) {
  /** @type {vscode.CompletionList} */
  const list = await vscode.commands.executeCommand('vscode.executeCompletionItemProvider', uri, position);
  return list.items.map((item) => (typeof item.label === 'string' ? item.label : item.label.label));
}

/** The text of every hover at a position, one entry per provider that answered. */
async function hoverTexts(uri, position) {
  /** @type {vscode.Hover[]} */
  const hovers = await vscode.commands.executeCommand('vscode.executeHoverProvider', uri, position);
  return hovers.map((hover) =>
    hover.contents.map((content) => (typeof content === 'string' ? content : content.value)).join('\n'),
  );
}

/** The file paths of every definition location, as Location or LocationLink. */
async function definitionPaths(uri, position) {
  /** @type {(vscode.Location | vscode.LocationLink)[]} */
  const locations = await vscode.commands.executeCommand('vscode.executeDefinitionProvider', uri, position);
  return locations.map((location) => ('targetUri' in location ? location.targetUri : location.uri).fsPath);
}

/**
 * App files, bridges and guards (#11) keep the `javascript` language, so
 * VS Code's TypeScript features work in them, and still go to the server:
 * - a bridge gets TypeScript's `this.` completion (with the workspace
 *   avenx-core's types) and the server's Avenx diagnostics;
 * - a hover in a bridge shows TypeScript's hover only, not the server's too;
 * - go to definition in the app file reaches the component through the server;
 * - avx-bridge / avx-guard are offered in bridges / guards only.
 */
async function run() {
  const bridge = fileUri('src/global/session.bridge.js');
  const app = fileUri('src/main.app.js');
  const guard = fileUri('src/guards/auth.guard.js');
  const card = fileUri('src/components/card.component.js');

  const bridgeDocument = await vscode.workspace.openTextDocument(bridge);
  await vscode.window.showTextDocument(bridgeDocument);
  assert.strictEqual(bridgeDocument.languageId, 'javascript', 'A bridge is no longer a JavaScript document.');

  const extension = vscode.extensions.getExtension(EXTENSION_ID);
  const api = await extension.activate();
  await api.ready();
  assertRunning(api);

  // The bridge is synced to the server, which reports its Avenx diagnostics.
  // (The fixture's AVX_W41 on setValue does not show yet: avenx-core 1.0.0-rc.1
  // reports it with the file "bridge.js", which the server cannot place:
  // Avenx-JS/language-server#56.)
  const report = await waitFor('the server diagnostics report of the bridge', () =>
    api.client.sendRequest('textDocument/diagnostic', { textDocument: { uri: bridge.toString() } }).catch(() => null),
  );
  assert.strictEqual(report.kind, 'full', `Unexpected diagnostics report: ${JSON.stringify(report)}`);
  assert.ok(Array.isArray(report.items));

  // TypeScript completion of `this.` in an action: state and the bridge API.
  const thisDot = new vscode.Position(13, 9); // `    this.|value = newValue;`
  const labels = await waitFor('TypeScript completions for this. in the bridge', async () => {
    const found = await completionLabels(bridge, thisDot);
    return found.includes('value') && found.includes('emit') ? found : null;
  });
  assert.ok(labels.includes('setValue'));

  // One hover on an imported bridge: TypeScript's, not the server's "(bridge) prefs" as well.
  const onImport = new vscode.Position(1, 9); // `import pr|efs from './prefs.bridge.js';`
  await waitFor('the TypeScript hover on the import', async () => (await hoverTexts(bridge, onImport)).length > 0);
  await delay(500);
  const hovers = await hoverTexts(bridge, onImport);
  assert.strictEqual(hovers.length, 1, `Expected one hover, got: ${JSON.stringify(hovers)}`);
  assert.doesNotMatch(hovers[0], /\(bridge\)/, 'The server hover shows in a bridge.');

  // The app file goes to the server: definition of the imported Card reaches
  // the component. (TypeScript alone stops at the import: the component is
  // markup, not a JavaScript module. The server resolves the import binding;
  // `Card` in `app.register('Card', Card)` only leads to that import line:
  // Avenx-JS/language-server#57.)
  const appDocument = await vscode.workspace.openTextDocument(app);
  assert.strictEqual(appDocument.languageId, 'javascript');
  const onCard = new vscode.Position(1, 9); // `import Ca|rd from './components/card.component.js';`
  const fromServer = await waitFor('the server definition of Card in the app file', async () => {
    const result = await api.client.sendRequest('textDocument/definition', {
      textDocument: { uri: app.toString() },
      position: { line: onCard.line, character: onCard.character },
    });
    return Array.isArray(result) && result.length > 0 ? result : null;
  });
  assert.ok(
    fromServer.some((location) => vscode.Uri.parse(location.uri ?? location.targetUri).fsPath === card.fsPath),
    `The server does not lead to the component: ${JSON.stringify(fromServer)}`,
  );
  const paths = await definitionPaths(app, onCard);
  assert.ok(paths.includes(card.fsPath), `Go to definition does not reach the component: ${paths.join(', ')}`);

  // Snippets: avx-bridge in bridges, avx-guard in guards, neither in the app file or a component.
  const start = new vscode.Position(2, 0);
  assert.ok((await completionLabels(bridge, start)).includes('avx-bridge'));
  assert.ok(!(await completionLabels(bridge, start)).includes('avx-guard'));
  await vscode.workspace.openTextDocument(guard);
  assert.ok((await completionLabels(guard, start)).includes('avx-guard'));
  assert.ok(!(await completionLabels(app, start)).some((label) => /^avx-(bridge|guard)$/.test(label)));
  await vscode.workspace.openTextDocument(card);
  assert.ok(!(await completionLabels(card, start)).some((label) => /^avx-(bridge|guard)$/.test(label)));

  console.log('Avenx smoke suite "modules" passed.');
}

module.exports = { run };
