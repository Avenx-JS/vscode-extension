const vscode = require('vscode');
const os = require('os');
const path = require('path');
const { avenxCoreVersion, findProjectRoots, parseJsonOutput, resolveProjectFile, runAvenxCli } = require('../project');
const { hasAvenxExtension } = require('../avenxFiles');
const { DOCS_URL, copilotPromptFor, docsUrlFor, firstLine, hasSpecificDocs, issueUrlFor } = require('./links');

const VIEW_ID = 'avenx.problems';

/** After the last save, before the whole application is checked again. */
const RECHECK_DELAY_MS = 1500;

/**
 * @typedef {import('./links').Problem & { uri: vscode.Uri, root: string, range: vscode.Range }} ProblemEntry
 * @typedef {{ type: 'project', root: string, files: FileNode[] }} ProjectNode
 * @typedef {{ type: 'file', uri: vscode.Uri, root: string, problems: ProblemNode[] }} FileNode
 * @typedef {{ type: 'problem', problem: ProblemEntry }} ProblemNode
 * @typedef {ProjectNode | FileNode | ProblemNode} Node
 */

/**
 * @param {string | undefined} source
 * @returns {boolean} Whether a diagnostic is Avenx's: the language server's
 *   `avenx`, `avenx(css)`, `avenx(ts)` or the save-time `Avenx` fallback.
 */
function isAvenxSource(source) {
  return typeof source === 'string' && source.toLowerCase().startsWith('avenx');
}

/**
 * @param {vscode.DiagnosticSeverity} severity
 * @returns {'error' | 'warning' | 'info'}
 */
function severityName(severity) {
  if (severity === vscode.DiagnosticSeverity.Error) {
    return 'error';
  }

  return severity === vscode.DiagnosticSeverity.Warning ? 'warning' : 'info';
}

/**
 * @param {vscode.Diagnostic['code']} code
 * @returns {{ code: string | undefined, docsUrl: string | undefined }}
 */
function readCode(code) {
  if (code === undefined || code === null) {
    return { code: undefined, docsUrl: undefined };
  }

  if (typeof code === 'object') {
    return { code: String(code.value), docsUrl: code.target?.toString(true) };
  }

  return { code: String(code), docsUrl: undefined };
}

/**
 * The "Avenx" sidebar's problem list: every Avenx diagnostic of the
 * application, grouped by file. Open files show what the language server
 * reports while typing; the rest comes from the project's `avenx check --json`,
 * run when the view opens, after saves and on refresh, in trusted workspaces.
 * @implements {vscode.TreeDataProvider<Node>}
 */
class ProblemsView {
  /**
   * @param {vscode.ExtensionContext} context
   */
  constructor(context) {
    this.context = context;
    this.changed = new vscode.EventEmitter();
    this.onDidChangeTreeData = this.changed.event;
    /** @type {Map<string, ProblemEntry[]>} Absolute path → problems from `avenx check`. */
    this.checked = new Map();
    /** @type {string[]} */
    this.roots = [];
    this.checking = null;
    this.checkFailed = null;
    this.recheckTimer = undefined;
    this.hasChecked = false;
    this.stale = false;
    /** @type {Node[]} */
    this.tree = [];

    this.view = vscode.window.createTreeView(VIEW_ID, { treeDataProvider: this, showCollapseAll: true });
    this.disposables = [
      this.view,
      this.changed,
      vscode.languages.onDidChangeDiagnostics(() => this.rebuild()),
      vscode.workspace.onDidSaveTextDocument((document) => {
        if (hasAvenxExtension(document.fileName) || path.basename(document.fileName) === 'avenx.config.json') {
          this.scheduleCheck();
        }
      }),
      vscode.workspace.onDidCloseTextDocument(() => this.rebuild()),
      vscode.workspace.onDidGrantWorkspaceTrust(() => this.check()),
      this.view.onDidChangeVisibility(({ visible }) => {
        if (visible && (!this.hasChecked || this.stale)) {
          this.check();
        }
      }),
    ];

    this.rebuild();
  }

  /**
   * Checks the whole application again soon, once saves have settled. A view
   * nobody looks at runs nothing: it is stale until it is shown again.
   */
  scheduleCheck() {
    if (!this.view.visible) {
      this.stale = true;
      return;
    }
    clearTimeout(this.recheckTimer);
    this.recheckTimer = setTimeout(() => this.check(), RECHECK_DELAY_MS);
  }

  /**
   * Runs `avenx check --json` in every project. One run at a time: a request
   * while one runs waits for it and runs once more.
   * @returns {Promise<void>}
   */
  async check() {
    if (this.checking) {
      this.pending = true;
      return this.checking;
    }

    this.hasChecked = true;
    this.stale = false;
    this.checking = Promise.resolve(
      vscode.window.withProgress({ location: { viewId: VIEW_ID } }, () => this.runChecks()),
    ).finally(() => {
      this.checking = null;
      if (this.pending) {
        this.pending = false;
        this.check();
      }
    });

    return this.checking;
  }

  /** Checks every project and keeps what each one reports. */
  async runChecks() {
    this.roots = await findProjectRoots();

    if (!vscode.workspace.isTrusted) {
      this.checked.clear();
      this.checkFailed = null;
      this.rebuild();
      return;
    }

    const checked = new Map();
    const failures = [];

    for (const root of this.roots) {
      try {
        const { stdout, stderr } = await runAvenxCli(root, ['check', '--json']);
        const report = parseJsonOutput(stdout);

        if (!report || !Array.isArray(report.diagnostics)) {
          throw new Error(firstLine(stderr) || 'avenx check printed no report.');
        }

        for (const item of report.diagnostics) {
          const entry = fromCheckRecord(root, item);
          if (entry) {
            const key = entry.uri.fsPath;
            checked.set(key, [...(checked.get(key) ?? []), entry]);
          }
        }
      } catch (error) {
        failures.push(`${path.basename(root)}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    this.checked = checked;
    this.checkFailed = failures.length > 0 ? failures.join(' · ') : null;
    this.rebuild();
  }

  /** Merges the live diagnostics with the last check and redraws. */
  rebuild() {
    /** @type {Map<string, ProblemEntry[]>} */
    const byFile = new Map();
    const open = new Set(vscode.workspace.textDocuments.map((document) => document.uri.fsPath));

    for (const [uri, diagnostics] of vscode.languages.getDiagnostics()) {
      const own = diagnostics.filter((diagnostic) => isAvenxSource(diagnostic.source));
      if (uri.scheme !== 'file' || own.length === 0) {
        continue;
      }
      const root = this.rootOf(uri.fsPath);
      byFile.set(
        uri.fsPath,
        own.map((diagnostic) => fromDiagnostic(uri, root, diagnostic)),
      );
    }

    for (const [file, problems] of this.checked) {
      // An open file shows only what the server says about its current text.
      if (!byFile.has(file) && !open.has(file)) {
        byFile.set(file, problems);
      }
    }

    this.tree = this.buildTree(byFile);
    this.updateMessage(byFile);
    this.changed.fire(undefined);
  }

  /**
   * @param {Map<string, ProblemEntry[]>} byFile
   * @returns {Node[]}
   */
  buildTree(byFile) {
    /** @type {Map<string, FileNode[]>} */
    const filesByRoot = new Map();
    const sorted = [...byFile.entries()].sort(([a], [b]) => a.localeCompare(b));

    for (const [file, problems] of sorted) {
      const root = problems[0]?.root ?? path.dirname(file);
      const node = {
        type: /** @type {const} */ ('file'),
        uri: vscode.Uri.file(file),
        root,
        problems: [...problems]
          .sort((a, b) => severityRank(a.severity) - severityRank(b.severity) || a.line - b.line || a.column - b.column)
          .map((problem) => ({ type: /** @type {const} */ ('problem'), problem })),
      };
      filesByRoot.set(root, [...(filesByRoot.get(root) ?? []), node]);
    }

    if (filesByRoot.size <= 1) {
      return [...filesByRoot.values()].flat();
    }

    return [...filesByRoot.entries()].map(([root, files]) => ({ type: 'project', root, files }));
  }

  /**
   * @param {Map<string, ProblemEntry[]>} byFile
   */
  updateMessage(byFile) {
    const all = [...byFile.values()].flat();
    const errors = all.filter((problem) => problem.severity === 'error').length;
    const warnings = all.filter((problem) => problem.severity === 'warning').length;
    const parts = [];

    if (this.checkFailed) {
      parts.push(`avenx check failed: ${this.checkFailed}`);
    } else if (!vscode.workspace.isTrusted) {
      parts.push('Restricted Mode: only open files are checked. Trust the workspace to check the whole application.');
    } else if (this.hasChecked && this.roots.length === 0) {
      parts.push('No Avenx project (avenx.config.json) in this workspace.');
    }

    if (all.length === 0 && this.hasChecked && !this.checkFailed && this.roots.length > 0) {
      parts.push('No problems in the application.');
    }

    this.view.message = parts.join('\n') || undefined;
    this.view.badge =
      errors + warnings > 0
        ? { value: errors + warnings, tooltip: `${plural(errors, 'error')}, ${plural(warnings, 'warning')}` }
        : undefined;
    this.view.description = all.length > 0 ? `${plural(errors, 'error')}, ${plural(warnings, 'warning')}` : undefined;
  }

  /**
   * @param {string} file
   * @returns {string} The innermost project of the file, else its workspace folder.
   */
  rootOf(file) {
    const inside = this.roots.filter((root) => file === root || file.startsWith(root + path.sep));
    const innermost = inside.sort((a, b) => b.length - a.length)[0];
    const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(file));

    return innermost ?? folder?.uri.fsPath ?? path.dirname(file);
  }

  /**
   * @param {Node} [node]
   * @returns {Node[]}
   */
  getChildren(node) {
    if (!node) {
      return this.tree;
    }

    if (node.type === 'project') {
      return node.files;
    }

    return node.type === 'file' ? node.problems : [];
  }

  /**
   * @param {Node} node
   * @returns {vscode.TreeItem}
   */
  getTreeItem(node) {
    if (node.type === 'project') {
      const item = new vscode.TreeItem(path.basename(node.root), vscode.TreeItemCollapsibleState.Expanded);
      item.iconPath = new vscode.ThemeIcon('project');
      item.description = vscode.workspace.asRelativePath(node.root);
      return item;
    }

    if (node.type === 'file') {
      const item = new vscode.TreeItem(node.uri, vscode.TreeItemCollapsibleState.Expanded);
      const relative = path.relative(node.root, node.uri.fsPath);
      item.description = `${path.dirname(relative) === '.' ? '' : path.dirname(relative)} · ${node.problems.length}`;
      item.contextValue = 'avenxProblemFile';
      return item;
    }

    const { problem } = node;
    const item = new vscode.TreeItem(firstLine(problem.message), vscode.TreeItemCollapsibleState.None);
    item.description = [problem.code, `Ln ${problem.line + 1}`].filter(Boolean).join(' · ');
    item.iconPath = new vscode.ThemeIcon(
      problem.severity === 'error' ? 'error' : problem.severity === 'warning' ? 'warning' : 'info',
      new vscode.ThemeColor(
        problem.severity === 'error'
          ? 'problemsErrorIcon.foreground'
          : problem.severity === 'warning'
            ? 'problemsWarningIcon.foreground'
            : 'problemsInfoIcon.foreground',
      ),
    );
    const tooltip = new vscode.MarkdownString(undefined, true);
    tooltip.appendMarkdown(`**${problem.code ?? problem.severity}** · ${problem.source}\n\n`);
    tooltip.appendText(problem.message);
    tooltip.appendMarkdown(`\n\n[$(book) Documentation](${docsUrlFor(problem)})`);
    item.tooltip = tooltip;
    item.contextValue = hasSpecificDocs(problem) ? 'avenxProblem avenxProblemDocs' : 'avenxProblem';
    item.command = { command: 'avenx.problems.open', title: 'Open', arguments: [node] };
    return item;
  }

  /**
   * The problem a command was run on: the item's own, else the selection.
   * @param {ProblemNode | undefined} node
   * @returns {ProblemEntry | undefined}
   */
  problemOf(node) {
    const target = node ?? this.view.selection[0];
    return target?.type === 'problem' ? target.problem : undefined;
  }

  /**
   * @param {ProblemNode} [node]
   */
  async open(node) {
    const problem = this.problemOf(node);
    if (problem) {
      await vscode.window.showTextDocument(problem.uri, { selection: problem.range, preview: true });
    }
  }

  /**
   * @param {ProblemNode} [node]
   */
  async openDocs(node) {
    const problem = this.problemOf(node);
    await vscode.env.openExternal(vscode.Uri.parse(problem ? docsUrlFor(problem) : DOCS_URL, true));
  }

  /**
   * @param {ProblemNode} [node]
   */
  async reportIssue(node) {
    const problem = this.problemOf(node);
    if (!problem) {
      return;
    }
    const url = issueUrlFor(problem, {
      avenxCore: avenxCoreVersion(problem.root),
      extension: this.context.extension.packageJSON.version,
      vscode: vscode.version,
      os: `${os.type()} ${os.release()} (${os.arch()})`,
    });
    await vscode.env.openExternal(vscode.Uri.parse(url, true));
  }

  /**
   * Opens Copilot Chat with a prompt about the problem. Without Copilot Chat
   * the prompt goes to the clipboard.
   * @param {ProblemNode} [node]
   */
  async fixWithCopilot(node) {
    const problem = this.problemOf(node);
    if (!problem) {
      return;
    }
    await vscode.window.showTextDocument(problem.uri, { selection: problem.range, preview: true });
    const prompt = copilotPromptFor(problem);
    const commands = await vscode.commands.getCommands(true);

    if (commands.includes('workbench.action.chat.open')) {
      // Agent mode edits the file itself; older versions know no mode.
      for (const options of [{ query: prompt, mode: 'agent' }, { query: prompt }]) {
        try {
          await vscode.commands.executeCommand('workbench.action.chat.open', options);
          return;
        } catch {
          // Try the next form.
        }
      }
    }

    await vscode.env.clipboard.writeText(prompt);
    const choice = await vscode.window.showInformationMessage(
      'GitHub Copilot Chat is not available. The fix prompt is on the clipboard.',
      'Install GitHub Copilot',
    );
    if (choice) {
      await vscode.commands.executeCommand('workbench.extensions.search', '@id:GitHub.copilot-chat');
    }
  }

  /**
   * @param {ProblemNode} [node]
   */
  async copyMessage(node) {
    const problem = this.problemOf(node);
    if (problem) {
      await vscode.env.clipboard.writeText(`${problem.code ? `[${problem.code}] ` : ''}${problem.message}`);
    }
  }

  /** Stops the pending check and the listeners. */
  dispose() {
    clearTimeout(this.recheckTimer);
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }
}

/**
 * @param {string} root
 * @param {any} item One diagnostic of `avenx check --json`.
 * @returns {ProblemEntry | null}
 */
function fromCheckRecord(root, item) {
  if (!item || typeof item.file !== 'string' || !item.file) {
    return null;
  }

  const file = resolveProjectFile(root, item.file);
  // Lines and columns count from 1.
  const line = Number.isInteger(item.line) ? Math.max(0, item.line - 1) : 0;
  const column = Number.isInteger(item.column) ? Math.max(0, item.column - 1) : 0;
  const endLine = Number.isInteger(item.endLine) ? Math.max(line, item.endLine - 1) : line;
  const endColumn = Number.isInteger(item.endColumn)
    ? Math.max(0, item.endColumn - 1)
    : Number.isInteger(item.length)
      ? column + item.length
      : column + 1;
  const uri = vscode.Uri.file(file);

  return {
    uri,
    root,
    range: new vscode.Range(line, column, endLine, endLine === line ? Math.max(endColumn, column) : endColumn),
    code: typeof item.code === 'string' ? item.code : undefined,
    docsUrl: typeof item.docsUrl === 'string' ? item.docsUrl : undefined,
    message: typeof item.message === 'string' && item.message ? item.message : 'Avenx validation error.',
    severity: item.severity === 'warning' ? 'warning' : item.severity === 'error' ? 'error' : 'info',
    source: 'avenx check',
    relativePath: path.relative(root, file).split(path.sep).join('/'),
    workspacePath: vscode.workspace.asRelativePath(uri, false),
    line,
    column,
  };
}

/**
 * @param {vscode.Uri} uri
 * @param {string} root
 * @param {vscode.Diagnostic} diagnostic
 * @returns {ProblemEntry}
 */
function fromDiagnostic(uri, root, diagnostic) {
  return {
    uri,
    root,
    range: diagnostic.range,
    ...readCode(diagnostic.code),
    message: diagnostic.message,
    severity: severityName(diagnostic.severity),
    source: diagnostic.source ?? 'avenx',
    relativePath: path.relative(root, uri.fsPath).split(path.sep).join('/'),
    workspacePath: vscode.workspace.asRelativePath(uri, false),
    line: diagnostic.range.start.line,
    column: diagnostic.range.start.character,
  };
}

/**
 * @param {string} severity
 * @returns {number}
 */
function severityRank(severity) {
  return severity === 'error' ? 0 : severity === 'warning' ? 1 : 2;
}

/**
 * @param {number} count
 * @param {string} noun
 * @returns {string}
 */
function plural(count, noun) {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/**
 * Registers the view and its commands.
 * @param {vscode.ExtensionContext} context
 * @returns {ProblemsView}
 */
function registerProblemsView(context) {
  const view = new ProblemsView(context);

  context.subscriptions.push(
    view,
    vscode.commands.registerCommand('avenx.problems.refresh', () => view.check()),
    vscode.commands.registerCommand('avenx.problems.open', (node) => view.open(node)),
    vscode.commands.registerCommand('avenx.problems.openDocs', (node) => view.openDocs(node)),
    vscode.commands.registerCommand('avenx.problems.reportIssue', (node) => view.reportIssue(node)),
    vscode.commands.registerCommand('avenx.problems.fixWithCopilot', (node) => view.fixWithCopilot(node)),
    vscode.commands.registerCommand('avenx.problems.copyMessage', (node) => view.copyMessage(node)),
    vscode.commands.registerCommand('avenx.openDocumentation', () =>
      vscode.env.openExternal(vscode.Uri.parse(DOCS_URL)),
    ),
  );

  return view;
}

module.exports = {
  ProblemsView,
  fromCheckRecord,
  isAvenxSource,
  registerProblemsView,
};
