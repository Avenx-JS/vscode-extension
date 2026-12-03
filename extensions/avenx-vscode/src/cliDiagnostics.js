const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const settings = require('./settings');

/**
 * Save-time diagnostics from the project's `avenx check --json`: the fallback
 * for when the language server cannot start or is not ready. The client turns
 * them off while the server provides diagnostics, so nothing shows up twice.
 * Running the CLI runs workspace code, so it never runs in an untrusted
 * workspace.
 */
class CliDiagnostics {
  constructor() {
    this.collection = vscode.languages.createDiagnosticCollection('avenx-cli');
    this.runningChecks = new Map();
    this.checkTimers = new Map();
    this.active = true;
  }

  /**
   * @param {boolean} active False: cancel what runs and clear what is shown.
   */
  setActive(active) {
    this.active = active;

    if (!active) {
      this.cancelAll();
      this.collection.clear();
    }
  }

  onDidSave(document) {
    if (this.active && vscode.workspace.isTrusted && isAvenxFile(document)) {
      this.scheduleCheck(document);
    }
  }

  onDidClose(document) {
    const key = document.uri.toString();
    this.cancel(key);
    this.collection.delete(document.uri);
  }

  cancel(key) {
    const timer = this.checkTimers.get(key);

    if (timer) {
      clearTimeout(timer);
      this.checkTimers.delete(key);
    }

    const child = this.runningChecks.get(key);

    if (child) {
      child.kill();
      this.runningChecks.delete(key);
    }
  }

  cancelAll() {
    for (const key of [...this.checkTimers.keys(), ...this.runningChecks.keys()]) {
      this.cancel(key);
    }
  }

  scheduleCheck(document) {
    const key = document.uri.toString();
    this.cancel(key);

    const configuredDelay = Number(settings.get('diagnostics.debounceMs', document.uri));
    const delay = Number.isFinite(configuredDelay) ? Math.max(0, configuredDelay) : 150;

    const timer = setTimeout(() => {
      this.checkTimers.delete(key);
      this.runCheck(document);
    }, delay);

    this.checkTimers.set(key, timer);
  }

  runCheck(document) {
    const workspaceRoot = getWorkspaceRoot(document);

    if (!workspaceRoot || !this.active || !vscode.workspace.isTrusted) {
      return;
    }

    if (settings.get('diagnostics.enable', document.uri) === false) {
      this.collection.delete(document.uri);
      return;
    }

    const cliPath = getAvenxCliPath(workspaceRoot);

    if (!cliPath) {
      this.collection.delete(document.uri);
      return;
    }

    const key = document.uri.toString();
    const child = spawn(process.execPath, [cliPath, 'check', '--json'], {
      cwd: workspaceRoot,
      windowsHide: true,
    });

    this.runningChecks.set(key, child);

    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (data) => {
      stdout += data.toString();
    });

    child.stderr.on('data', (data) => {
      stderr += data.toString();
    });

    child.on('error', (error) => {
      this.runningChecks.delete(key);
      console.warn(`[Avenx] Failed to run diagnostics: ${error.message}`);
    });

    child.on('close', () => {
      if (this.runningChecks.get(key) !== child) {
        return; // cancelled or superseded
      }

      this.runningChecks.delete(key);

      const report = parseCheckOutput(stdout);

      if (!report) {
        if (stderr.trim()) {
          console.warn(`[Avenx] Unable to parse check output: ${stderr.trim()}`);
        }

        return;
      }

      if (this.active) {
        this.collection.set(document.uri, extractDiagnostics(report, document));
      }
    });
  }

  dispose() {
    this.cancelAll();
    this.collection.dispose();
  }
}

function getWorkspaceRoot(document) {
  const workspaceFolder = vscode.workspace.getWorkspaceFolder(document.uri);
  return workspaceFolder ? workspaceFolder.uri.fsPath : null;
}

function getAvenxCliPath(workspaceRoot) {
  const candidates = [
    path.join(workspaceRoot, 'node_modules', 'avenx-core', 'bin', 'avenx.js'),
    path.join(workspaceRoot, 'node_modules', '@avenx-js', 'core', 'bin', 'avenx.js'),
    path.join(workspaceRoot, 'bin', 'avenx.js'),
  ];

  return candidates.find((candidate) => fs.existsSync(candidate)) || null;
}

const AVENX_FILE = /\.(component\.js|page\.js|bridge\.js|guard\.js|component\.css|page\.css)$/;

function isAvenxFile(document) {
  return AVENX_FILE.test(document.fileName);
}

function normalizePath(filePath) {
  return path.normalize(path.resolve(filePath));
}

function diagnosticSeverity(value) {
  return value === 'warning' ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Error;
}

function createDiagnostic(item, document) {
  // `avenx check --json` counts lines and columns from 1.
  const line = Number.isInteger(item.line) ? Math.max(0, item.line - 1) : 0;
  const column = Number.isInteger(item.column) ? Math.max(0, item.column - 1) : 0;
  const start = new vscode.Position(line, column);

  let end;

  if (Number.isInteger(item.length) && item.length > 0) {
    end = new vscode.Position(line, column + item.length);
  } else {
    const lineText = line < document.lineCount ? document.lineAt(line).text : '';
    end = new vscode.Position(line, Math.min(column + 1, lineText.length));
  }

  const diagnostic = new vscode.Diagnostic(
    new vscode.Range(start, end),
    item.message || 'Avenx validation error.',
    diagnosticSeverity(item.severity),
  );

  if (item.code) {
    diagnostic.code = item.code;
  }

  diagnostic.source = 'Avenx';

  return diagnostic;
}

function parseCheckOutput(output) {
  const trimmed = output.trim();

  if (!trimmed) {
    return null;
  }

  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

/**
 * Whether a report's `file` names the document. `avenx check --json` gives an
 * absolute path, a path relative to the project, or only the file name.
 */
function isSameFile(file, document, workspaceRoot) {
  const documentPath = normalizePath(document.fileName);

  if (path.isAbsolute(file)) {
    return normalizePath(file) === documentPath;
  }

  if (workspaceRoot && normalizePath(path.join(workspaceRoot, file)) === documentPath) {
    return true;
  }

  return path.basename(file) === file && path.basename(documentPath) === file;
}

function extractDiagnostics(report, document, workspaceRoot = getWorkspaceRoot(document)) {
  if (!report || !Array.isArray(report.diagnostics)) {
    return [];
  }

  return report.diagnostics
    .filter((item) => item && (!item.file || isSameFile(item.file, document, workspaceRoot)))
    .map((item) => createDiagnostic(item, document));
}

module.exports = {
  CliDiagnostics,
  extractDiagnostics,
  isAvenxFile,
};
