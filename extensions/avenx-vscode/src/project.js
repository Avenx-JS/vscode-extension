const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

/**
 * @param {string} root A project folder.
 * @returns {string | null} The project's `avenx` CLI script, if it has one.
 */
function getAvenxCliPath(root) {
  const candidates = [
    path.join(root, 'node_modules', 'avenx-core', 'bin', 'avenx.js'),
    path.join(root, 'node_modules', '@avenx-js', 'core', 'bin', 'avenx.js'),
    path.join(root, 'bin', 'avenx.js'),
  ];

  return candidates.find((candidate) => fs.existsSync(candidate)) || null;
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
    return Promise.reject(new Error(`No avenx CLI in ${root}. Run npm install there.`));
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
