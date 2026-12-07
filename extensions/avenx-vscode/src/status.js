const vscode = require('vscode');

/**
 * Status bar item: the server state and the avenx-core the active file's
 * project uses (version, workspace or bundled). Click: show the output.
 */
class StatusItem {
  /**
   * @param {import('./client').AvenxClient} client
   */
  constructor(client) {
    this.client = client;
    this.item = vscode.window.createStatusBarItem('avenx.status', vscode.StatusBarAlignment.Right, 100);
    this.item.name = 'Avenx';
    this.item.command = 'avenx.showOutput';
    this.generation = 0;
    this.disposables = [this.item, vscode.window.onDidChangeActiveTextEditor(() => this.update())];
  }

  /** Re-reads `avenx/status` and redraws. Older answers are ignored. */
  async update() {
    const generation = ++this.generation;
    const editor = vscode.window.activeTextEditor;
    const uri = editor && isAvenxDocument(editor.document) ? editor.document.uri : undefined;
    const state = this.client.state;

    if (state === 'starting') {
      this.show('$(loading~spin) Avenx', 'The Avenx language server is starting.');
      return;
    }

    if (state !== 'running') {
      const reason = this.client.failure ?? 'The Avenx language server is not running.';
      this.show(
        '$(warning) Avenx',
        `${reason}\n\nSave-time avenx check diagnostics are used in trusted workspaces.`,
        true,
      );
      return;
    }

    const status = await this.client.status(uri);

    if (generation !== this.generation) {
      return;
    }

    this.render(status);
  }

  /**
   * Shows the server and the avenx-core of the active file's project.
   * @param {any} status The `avenx/status` answer, or null.
   */
  render(status) {
    const server = status?.server ?? this.client.serverInfo;
    const serverLine = server ? `${server.name} ${server.version ?? ''}`.trim() : 'Avenx language server';
    const project = status?.project ?? (status?.projects?.length === 1 ? status.projects[0] : null);
    const core = project?.avenxCore;

    if (!core) {
      this.show('$(check) Avenx', `${serverLine}: running.`);
      return;
    }

    const source = core.source === 'workspace' ? 'workspace' : 'bundled';
    const lines = [`${serverLine}: running.`, `avenx-core ${core.version} (${source})`];

    if (core.supported === false) {
      lines.push('This avenx-core version is not supported by the server.');
    }

    if (source === 'bundled' && !vscode.workspace.isTrusted) {
      lines.push('Restricted mode: the bundled avenx-core is used.');
    }

    this.show(`$(check) Avenx ${core.version} (${source})`, lines.join('\n'), core.supported === false);
  }

  /**
   * @param {string} text
   * @param {string} tooltip
   * @param {boolean} [warning] Whether to use the warning background.
   */
  show(text, tooltip, warning = false) {
    this.item.text = text;
    this.item.tooltip = tooltip;
    this.item.backgroundColor = warning ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
    this.item.show();
  }

  /** Removes the item and its listeners. */
  dispose() {
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }
}

/**
 * @param {vscode.TextDocument} document
 * @returns {boolean} Whether the status item describes the file's project.
 */
function isAvenxDocument(document) {
  return (
    document.uri.scheme !== 'output' &&
    (document.languageId === 'avenx' ||
      /\.page\.css$/.test(document.fileName) ||
      /(^|[\\/])avenx\.config\.json$/.test(document.fileName))
  );
}

module.exports = { StatusItem };
