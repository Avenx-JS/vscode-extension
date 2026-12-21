const assert = require('assert');
const vscode = require('vscode');
const { openCardAndActivate, waitFor } = require('./helpers');

/**
 * The Avenx sidebar in a real VS Code: the activity bar container opens, the
 * problems view lists what the project's `avenx check --json` reports, the
 * Atlas view loads `avenx atlas --json`, and the community sign-in is a
 * registered authentication provider.
 */
async function run() {
  const { api } = await openCardAndActivate();

  await vscode.commands.executeCommand('workbench.view.extension.avenx');

  const commands = await vscode.commands.getCommands(true);
  for (const id of [
    'avenx.problems.refresh',
    'avenx.problems.openDocs',
    'avenx.problems.reportIssue',
    'avenx.problems.fixWithCopilot',
    'avenx.atlas.openPanel',
    'avenx.community.signIn',
  ]) {
    assert.ok(commands.includes(id), `${id} is not registered.`);
  }

  const { problems, atlas } = api.sidebar;
  await problems.check();
  const stub = await waitFor('the stub CLI problem in the Avenx view', () =>
    problems
      .getChildren()
      .flatMap((file) => problems.getChildren(file))
      .find((node) => node.problem.code === 'AVX_STUB'),
  );
  assert.strictEqual(stub.problem.relativePath, 'src/components/card.component.js');

  await atlas.load();
  assert.ok(!atlas.state.error, `Atlas failed: ${atlas.state.error}`);
  assert.deepStrictEqual(
    atlas.state.model.nodes.map((node) => node.id),
    ['component:Card'],
  );
  atlas.openPanel();
  assert.ok(atlas.panel, 'The Atlas editor tab did not open.');

  // Signed out: no session, and asking silently does not open a browser.
  const session = await vscode.authentication.getSession('avenx-community', [], { silent: true });
  assert.strictEqual(session, undefined);

  console.log('Avenx smoke suite "sidebar" passed.');
}

module.exports = { run };
