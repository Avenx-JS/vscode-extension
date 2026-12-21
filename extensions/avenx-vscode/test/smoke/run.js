const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { downloadAndUnzipVSCode } = require('@vscode/test-electron');

/**
 * Runs the smoke suites: each starts VS Code with the extension on its own
 * copy of test/smoke/fixture, with its own user-data dir, and runs
 * test/smoke/<name>.suite.js inside it (through host.js). Downloads VS Code
 * into .vscode-test on the first run; VSCODE_VERSION picks the version
 * (default: the lowest the extension supports).
 *
 *   node test/smoke/run.js                 every suite
 *   node test/smoke/run.js restart fallback  only these
 *
 * The logs of each suite (extension host, "Avenx Language Server") stay in
 * .vscode-test/suites/<name>/user-data/logs; CI uploads them on failure.
 */

const extensionRoot = path.resolve(__dirname, '..', '..');
const suitesRoot = path.join(extensionRoot, '.vscode-test', 'suites');

/** A path that does not exist: makes serverModule() fail (fallback suite). */
const NO_SERVER = path.join(os.tmpdir(), 'avenx-smoke-no-such-server', 'avenx-language-server.js');

/** How long VS Code may take to exit after its suite has passed. */
const EXIT_GRACE_MS = 30_000;

/**
 * @typedef {object} Suite
 * @property {string} name `test/smoke/<name>.suite.js`
 * @property {string} [fixture] The project under test/smoke to copy (default: `fixture`).
 * @property {boolean} [untrusted] Open the workspace in Restricted Mode.
 * @property {boolean} [workspaceCore] Install the extension's avenx-core into the workspace's node_modules.
 * @property {boolean} [stubCli] Install test/smoke/stub-cli.js as the project's `avenx` CLI.
 * @property {Record<string, string>} [env] For VS Code and so the extension host.
 * @property {Record<string, unknown>} [userSettings] Written to the user-data dir's settings.json.
 */

/** @type {Suite[]} */
const SUITES = [
  { name: 'basic' },
  { name: 'restart' },
  { name: 'settings', workspaceCore: true },
  { name: 'fallback', stubCli: true, env: { AVENX_TEST_SERVER_MODULE: NO_SERVER } },
  { name: 'crash', stubCli: true },
  { name: 'sidebar', stubCli: true },
  { name: 'modules', fixture: 'modules-fixture', workspaceCore: true },
  {
    name: 'restricted',
    untrusted: true,
    workspaceCore: true,
    stubCli: true,
    userSettings: {
      'security.workspace.trust.enabled': true,
      'security.workspace.trust.startupPrompt': 'never',
      'security.workspace.trust.banner': 'never',
      'security.workspace.trust.untrustedFiles': 'open',
      'security.workspace.trust.emptyWindow': false,
    },
  },
];

/**
 * A copy of the fixture outside the extension, so that the project does not
 * resolve the extension's own node_modules/avenx-core as its workspace core.
 * @param {Suite} suite
 */
function createWorkspace(suite) {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), `avenx-smoke-${suite.name}-`));
  fs.cpSync(path.join(__dirname, suite.fixture ?? 'fixture'), workspace, { recursive: true });

  if (suite.workspaceCore) {
    for (const name of ['avenx-core', 'acorn']) {
      fs.cpSync(path.join(extensionRoot, 'node_modules', name), path.join(workspace, 'node_modules', name), {
        recursive: true,
        dereference: true,
      });
    }
  }

  if (suite.stubCli) {
    // Where cliDiagnostics.js looks: the project's avenx-core if it has one, else bin/avenx.js.
    const target = suite.workspaceCore
      ? path.join(workspace, 'node_modules', 'avenx-core', 'bin', 'avenx.js')
      : path.join(workspace, 'bin', 'avenx.js');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(__dirname, 'stub-cli.js'), target);
  }

  return workspace;
}

/**
 * A fresh user-data dir with the suite's settings.
 * @param {Suite} suite
 */
function createUserData(suite) {
  const userData = path.join(suitesRoot, suite.name, 'user-data');
  fs.rmSync(userData, { recursive: true, force: true });
  fs.mkdirSync(path.join(userData, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(userData, 'User', 'settings.json'),
    JSON.stringify({ 'workbench.startupEditor': 'none', ...suite.userSettings }, null, 2),
  );
  return userData;
}

/**
 * Starts VS Code like `runTests` of @vscode/test-electron, which always adds
 * `--disable-workspace-trust`; here only trusted suites get it. Once
 * `passedFile` exists, VS Code is killed if it does not exit by itself.
 * @param {string} executable
 * @param {string[]} args
 * @param {Record<string, string>} env
 * @param {string} passedFile
 * @returns {Promise<string | null>} How VS Code ended abnormally, or null after exit code 0.
 */
function launch(executable, args, env, passedFile) {
  return new Promise((resolve) => {
    const child = spawn(executable, args, { env: { ...process.env, ...env }, stdio: 'inherit' });
    let killTimer;
    const poll = setInterval(() => {
      if (fs.existsSync(passedFile)) {
        clearInterval(poll);
        killTimer = setTimeout(() => child.kill('SIGKILL'), EXIT_GRACE_MS);
      }
    }, 500);
    const finish = (problem) => {
      clearInterval(poll);
      clearTimeout(killTimer);
      resolve(problem);
    };

    child.on('error', (error) => finish(`could not start VS Code: ${error.message}`));
    child.on('exit', (code, signal) => finish(code === 0 ? null : signal ? `signal ${signal}` : `exit code ${code}`));
  });
}

/**
 * Prints the end of the "Avenx Language Server" log, so that a failure shows
 * more than the assertion.
 * @param {string} userData
 */
function printServerLog(userData) {
  const logs = path.join(userData, 'logs');

  if (!fs.existsSync(logs)) {
    return;
  }

  const files = fs
    .readdirSync(logs, { recursive: true })
    .map((file) => path.join(logs, String(file)))
    .filter((file) => /Avenx Language Server\.log$/.test(file));

  for (const file of files) {
    const lines = fs.readFileSync(file, 'utf8').trimEnd().split('\n');
    console.error(`\n--- ${path.relative(extensionRoot, file)} (last 40 lines) ---`);
    console.error(lines.slice(-40).join('\n'));
  }

  console.error(`\nAll logs: ${path.relative(extensionRoot, logs)}\n`);
}

/**
 * @param {string} executable
 * @param {Suite} suite
 * @returns {Promise<boolean>} Whether the suite passed.
 */
async function runSuite(executable, suite) {
  console.log(`\n=== Avenx smoke suite: ${suite.name}${suite.untrusted ? ' (Restricted Mode)' : ''} ===`);

  const workspace = createWorkspace(suite);
  const userData = createUserData(suite);
  const passedFile = path.join(suitesRoot, suite.name, 'passed');
  fs.rmSync(passedFile, { force: true });
  const args = [
    workspace,
    '--disable-extensions',
    '--no-sandbox',
    '--disable-gpu-sandbox',
    '--disable-updates',
    '--skip-welcome',
    '--skip-release-notes',
    ...(suite.untrusted ? [] : ['--disable-workspace-trust']),
    `--user-data-dir=${userData}`,
    `--extensions-dir=${path.join(suitesRoot, 'extensions')}`,
    `--extensionDevelopmentPath=${extensionRoot}`,
    `--extensionTestsPath=${path.join(__dirname, 'host.js')}`,
  ];

  try {
    const env = { ...suite.env, AVENX_SMOKE_SUITE: suite.name, AVENX_SMOKE_PASSED: passedFile };
    const problem = await launch(executable, args, env, passedFile);

    // The suite decides, not the exit code: VS Code sometimes crashes while
    // it closes (seen on Linux), after the suite has passed.
    if (!fs.existsSync(passedFile)) {
      console.error(`Avenx smoke suite ${suite.name} failed (${problem ?? 'VS Code exited before the suite ended'}).`);
      printServerLog(userData);
      return false;
    }

    if (problem) {
      console.warn(`Avenx smoke suite ${suite.name} passed, but VS Code did not close cleanly (${problem}).`);
    }

    return true;
  } finally {
    try {
      fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch (error) {
      // After a crash of VS Code its child processes may still hold the folder (Windows).
      console.warn(`Could not remove ${workspace}: ${error.message}`);
    }
  }
}

async function main() {
  const wanted = process.argv.slice(2);
  const unknown = wanted.filter((name) => !SUITES.some((suite) => suite.name === name));

  if (unknown.length > 0) {
    throw new Error(`Unknown suite ${unknown.join(', ')}; there are: ${SUITES.map((s) => s.name).join(', ')}`);
  }

  const suites = wanted.length > 0 ? SUITES.filter((suite) => wanted.includes(suite.name)) : SUITES;
  const { engines } = require(path.join(extensionRoot, 'package.json'));
  const executable = await downloadAndUnzipVSCode({
    version: process.env.VSCODE_VERSION ?? engines.vscode.replace(/^\^/, ''),
    cachePath: path.join(extensionRoot, '.vscode-test'),
  });

  const failed = [];

  for (const suite of suites) {
    if (!(await runSuite(executable, suite))) {
      failed.push(suite.name);
    }
  }

  if (failed.length > 0) {
    throw new Error(`${failed.length} of ${suites.length} suites failed: ${failed.join(', ')}`);
  }

  console.log(`\nAll ${suites.length} Avenx smoke suites passed.`);
}

main().catch((error) => {
  console.error('Avenx smoke test failed:', error.message ?? error);
  process.exit(1);
});
