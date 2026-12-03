const fs = require('fs');
const os = require('os');
const path = require('path');
const { runTests } = require('@vscode/test-electron');

/**
 * Starts VS Code with the extension on test/smoke/fixture and runs
 * test/smoke/suite.js inside it. Downloads VS Code into .vscode-test on the
 * first run; VSCODE_VERSION picks the version (default: the lowest the
 * extension supports).
 */
async function main() {
  const extensionDevelopmentPath = path.resolve(__dirname, '..', '..');
  const extensionTestsPath = path.resolve(__dirname, 'suite.js');
  const { engines } = require(path.join(extensionDevelopmentPath, 'package.json'));

  // A copy outside the extension, so that the project does not resolve the
  // extension's own node_modules/avenx-core as its workspace core.
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-smoke-'));
  fs.cpSync(path.resolve(__dirname, 'fixture'), workspace, { recursive: true });

  try {
    await runTests({
      version: process.env.VSCODE_VERSION ?? engines.vscode.replace(/^\^/, ''),
      extensionDevelopmentPath,
      extensionTestsPath,
      launchArgs: [workspace, '--disable-extensions', '--disable-workspace-trust'],
    });
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error('Avenx smoke test failed:', error);
  process.exit(1);
});
