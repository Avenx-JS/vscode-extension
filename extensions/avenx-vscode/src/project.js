const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

// The npm names avenx-core has been published under.
const CLI_PACKAGES = ['avenx-core', '@avenx-js/core', 'avenx-js'];

/**
 * @param {string} file
 * @returns {boolean}
 */
function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * @param {string} modulesDir A `node_modules` folder.
 * @returns {string | undefined} The CLI script of an Avenx package in it.
 */
function cliIn(modulesDir) {
  return CLI_PACKAGES.map((name) => path.join(modulesDir, ...name.split('/'), 'bin', 'avenx.js')).find(isFile);
}

/**
 * @param {string} dir
 * @returns {boolean} Whether `dir` is a checkout of avenx-core itself.
 */
function isAvenxCheckout(dir) {
  try {
    return CLI_PACKAGES.includes(JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).name);
  } catch {
    return false;
  }
}

/**
 * The CLI the project resolves, as Node does: its own `node_modules`, then
 * those of the folders above it (a project inside a monorepo, or an example
 * project inside the avenx-core checkout).
 * @param {string} root A project folder.
 * @returns {string | null}
 */
function findProjectCli(root) {
  for (let dir = path.resolve(root); ; dir = path.dirname(dir)) {
    const installed = cliIn(path.join(dir, 'node_modules'));
    if (installed) {
      return installed;
    }
    const own = path.join(dir, 'bin', 'avenx.js');
    if (isFile(own) && (dir === path.resolve(root) || isAvenxCheckout(dir))) {
      return own;
    }
    if (path.dirname(dir) === dir) {
      return null;
    }
  }
}

/**
 * A global install (`npm install -g`), found through the `avenx` command on
 * the PATH: `<prefix>/bin/avenx` with the package in `<prefix>/lib/node_modules`,
 * or on Windows `<prefix>\avenx.cmd` beside `<prefix>\node_modules`.
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string | null}
 */
function findGlobalCli(env = process.env) {
  const dirs = (env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean);

  for (const dir of dirs) {
    const command = ['avenx', 'avenx.cmd'].map((name) => path.join(dir, name)).find(isFile);
    if (!command) {
      continue;
    }
    const script = fs.realpathSync(command);
    if (script.endsWith('.js')) {
      return script;
    }
    const installed = cliIn(path.join(dir, '..', 'lib', 'node_modules')) ?? cliIn(path.join(dir, 'node_modules'));
    if (installed) {
      return path.normalize(installed);
    }
  }
  return null;
}

/**
 * @param {string} root A project folder.
 * @param {NodeJS.ProcessEnv} [env] For tests: the environment with the PATH.
 * @returns {string | null} The `avenx` CLI script for the project: its own,
 *   else a global install.
 */
function getAvenxCliPath(root, env = process.env) {
  return findProjectCli(root) ?? findGlobalCli(env);
}

/**
 * The Avenx projects of the workspace: folders with an `avenx.config.json`,
 * nearest first. Node modules are never searched.
 * @returns {Promise<string[]>} Absolute project folders.
 */
async function findProjectRoots() {
  const configs = await vscode.workspace.findFiles('**/avenx.config.json', '**/node_modules/**', 20);
  const roots = [...new Set(configs.map((uri) => path.dirname(uri.fsPath)))];

  return roots.sort((a, b) => a.split(path.sep).length - b.split(path.sep).length || a.localeCompare(b));
}

/**
 * Runs the project's own `avenx` CLI. That runs workspace code, so callers
 * check `vscode.workspace.isTrusted` first.
 * @param {string} root The project folder, the working directory.
 * @param {string[]} args CLI arguments.
 * @param {{ timeoutMs?: number, signal?: AbortSignal }} [options]
 * @returns {Promise<{ stdout: string, stderr: string, code: number | null }>}
 */
function runAvenxCli(root, args, { timeoutMs = 60_000, signal } = {}) {
  const cliPath = getAvenxCliPath(root);

  if (!cliPath) {
    return Promise.reject(
      new Error(
        `No avenx CLI for ${root}. Install avenx-core in the project (npm install) or globally (npm install -g).`,
      ),
    );
  }

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliPath, ...args], {
      cwd: root,
      windowsHide: true,
      // The extension host's Node, run as plain Node.
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NO_COLOR: '1', FORCE_COLOR: '0' },
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill(), timeoutMs);
    const abort = () => child.kill();
    signal?.addEventListener('abort', abort, { once: true });

    child.stdout.on('data', (data) => {
      stdout += data.toString();
    });
    child.stderr.on('data', (data) => {
      stderr += data.toString();
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      resolve({ stdout, stderr, code });
    });
  });
}

/**
 * The first JSON object in a CLI's output. Warnings printed before it (some
 * versions print them to stdout) are skipped.
 * @param {string} output
 * @returns {any | null}
 */
function parseJsonOutput(output) {
  const trimmed = output.trim();

  if (!trimmed) {
    return null;
  }

  for (let start = trimmed.indexOf('{'); start >= 0; start = trimmed.indexOf('{', start + 1)) {
    if (start === 0 || trimmed[start - 1] === '\n') {
      try {
        return JSON.parse(trimmed.slice(start));
      } catch {
        // Not where the JSON starts; try the next line that opens an object.
      }
    }
  }

  return null;
}

/**
 * The project-relative form of a path that `avenx` reported, absolute or
 * relative to the project.
 * @param {string} root
 * @param {string} file
 * @returns {string} An absolute path.
 */
function resolveProjectFile(root, file) {
  return path.normalize(path.isAbsolute(file) ? file : path.join(root, file));
}

/**
 * The version of the project's avenx-core, if it is installed.
 * @param {string} root
 * @returns {string | null}
 */
function avenxCoreVersion(root) {
  for (const name of ['avenx-core', path.join('@avenx-js', 'core')]) {
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(root, 'node_modules', name, 'package.json'), 'utf8'));
      if (typeof manifest.version === 'string') {
        return manifest.version;
      }
    } catch {
      // Not installed under this name.
    }
  }

  return null;
}

module.exports = {
  avenxCoreVersion,
  findProjectRoots,
  getAvenxCliPath,
  parseJsonOutput,
  resolveProjectFile,
  runAvenxCli,
};
