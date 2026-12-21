const vscode = require('vscode');
const crypto = require('crypto');
const path = require('path');
const { findProjectRoots, parseJsonOutput, resolveProjectFile, runAvenxCli } = require('../project');
const { hasAvenxExtension } = require('../avenxFiles');
const { firstLine } = require('../problems/links');

const VIEW_ID = 'avenx.atlas';
const REFRESH_DELAY_MS = 2000;

/**
 * Loads Avenx Atlas, the compiler's semantic model of the application, with
 * the project's `avenx atlas --json`, and shows it as a graph: in the sidebar
 * and, larger, in an editor tab. Every open graph shows the same project.
 * @implements {vscode.WebviewViewProvider}
 */
class AtlasView {
  /**
   * @param {vscode.ExtensionContext} context
   */
  constructor(context) {
    this.context = context;
    /** @type {Set<vscode.Webview>} */
    this.webviews = new Set();
    /** @type {string[]} */
    this.roots = [];
    /** @type {string | null} */
    this.root = context.workspaceState.get('avenx.atlas.root') ?? null;
    /** @type {{ model?: any, error?: string, loading: boolean }} */
    this.state = { loading: false };
    this.loaded = false;
    this.loading = null;
    /** @type {vscode.WebviewPanel | undefined} */
    this.panel = undefined;
    this.refreshTimer = undefined;
    this.disposables = [
      vscode.workspace.onDidSaveTextDocument((document) => {
        if (this.loaded && (hasAvenxExtension(document.fileName) || document.fileName.endsWith('.js'))) {
          clearTimeout(this.refreshTimer);
          this.refreshTimer = setTimeout(() => this.load(), REFRESH_DELAY_MS);
        }
      }),
      vscode.workspace.onDidGrantWorkspaceTrust(() => this.load()),
    ];
  }

  /**
   * @param {vscode.WebviewView} webviewView
   */
  resolveWebviewView(webviewView) {
    this.attach(webviewView.webview, 'view');
    webviewView.onDidDispose(() => this.webviews.delete(webviewView.webview));
  }

  /** Opens the graph in an editor tab beside the current one. */
  openPanel() {
    if (this.panel) {
      this.panel.reveal();
      return;
    }

    this.panel = vscode.window.createWebviewPanel(
      'avenx.atlasGraph',
      'Avenx Atlas',
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false },
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [this.mediaRoot()] },
    );
    this.panel.iconPath = vscode.Uri.joinPath(this.context.extensionUri, 'icons', 'avenx-activity.svg');
    this.attach(this.panel.webview, 'panel');
    this.panel.onDidDispose(() => {
      if (this.panel) {
        this.webviews.delete(this.panel.webview);
      }
      this.panel = undefined;
    });
  }

  /**
   * @param {vscode.Webview} webview
   * @param {'view' | 'panel'} host
   */
  attach(webview, host) {
    webview.options = { enableScripts: true, localResourceRoots: [this.mediaRoot()] };
    webview.html = this.html(webview, host);
    this.webviews.add(webview);
    webview.onDidReceiveMessage((message) => this.onMessage(webview, message));
  }

  /** @returns {vscode.Uri} The folder of the webview's script and styles. */
  mediaRoot() {
    return vscode.Uri.joinPath(this.context.extensionUri, 'media');
  }

  /**
   * @param {vscode.Webview} webview
   * @param {any} message
   */
  async onMessage(webview, message) {
    switch (message?.type) {
      case 'ready':
        if (!this.loaded) {
          await this.load();
        } else {
          this.post(webview);
        }
        break;
      case 'refresh':
        await this.load();
        break;
      case 'selectProject':
        if (typeof message.root === 'string' && this.roots.includes(message.root)) {
          this.root = message.root;
          await this.context.workspaceState.update('avenx.atlas.root', this.root);
          await this.load();
        }
        break;
      case 'open':
        await this.openSource(message.loc);
        break;
      case 'openPanel':
        this.openPanel();
        break;
      default:
        break;
    }
  }

  /**
   * @param {{ file?: string, line?: number, column?: number } | undefined} loc
   */
  async openSource(loc) {
    if (!loc || typeof loc.file !== 'string' || !this.root) {
      return;
    }
    const file = resolveProjectFile(this.root, loc.file);
    const line = Number.isInteger(loc.line) ? Math.max(0, loc.line - 1) : 0;
    const column = Number.isInteger(loc.column) ? Math.max(0, loc.column - 1) : 0;
    const position = new vscode.Position(line, column);
    await vscode.window.showTextDocument(vscode.Uri.file(file), {
      selection: new vscode.Range(position, position),
      viewColumn: this.panel?.active ? vscode.ViewColumn.One : undefined,
      preview: true,
    });
  }

  /**
   * Loads the model of the chosen project, one load at a time.
   * @returns {Promise<void>}
   */
  load() {
    if (this.loading) {
      this.reloadAfter = true;
      return this.loading;
    }

    this.loading = this.loadNow().finally(() => {
      this.loading = null;
      if (this.reloadAfter) {
        this.reloadAfter = false;
        this.load();
      }
    });
    return this.loading;
  }

  /** Runs `avenx atlas --json` and posts the result to every graph. */
  async loadNow() {
    this.loaded = true;
    this.roots = await findProjectRoots();

    if (!this.root || !this.roots.includes(this.root)) {
      this.root = this.roots[0] ?? null;
    }

    if (!this.root) {
      this.state = { loading: false, error: 'No Avenx project (avenx.config.json) in this workspace.' };
      this.postAll();
      return;
    }

    if (!vscode.workspace.isTrusted) {
      this.state = {
        loading: false,
        error:
          'Atlas runs the project\u2019s avenx CLI, which Restricted Mode does not allow. Trust the workspace to see the graph.',
      };
      this.postAll();
      return;
    }

    this.state = { ...this.state, loading: true, error: undefined };
    this.postAll();

    try {
      const { stdout, stderr } = await runAvenxCli(this.root, ['atlas', '--json']);
      const model = parseJsonOutput(stdout);

      if (!model || !Array.isArray(model.nodes) || !Array.isArray(model.edges)) {
        throw new Error(
          firstLine(lastError(stderr)) || 'avenx atlas printed no model. Does this avenx-core have Atlas?',
        );
      }

      this.state = { loading: false, model };
    } catch (error) {
      this.state = { loading: false, error: error instanceof Error ? error.message : String(error) };
    }

    this.postAll();
  }

  /** Posts the current state to every open graph. */
  postAll() {
    for (const webview of this.webviews) {
      this.post(webview);
    }
  }

  /**
   * @param {vscode.Webview} webview
   */
  post(webview) {
    webview.postMessage({
      type: 'state',
      root: this.root,
      projects: this.roots.map((root) => ({
        root,
        label: vscode.workspace.asRelativePath(root) || path.basename(root),
      })),
      ...this.state,
    });
  }

  /**
   * @param {vscode.Webview} webview
   * @param {'view' | 'panel'} host
   * @returns {string}
   */
  html(webview, host) {
    const nonce = crypto.randomBytes(16).toString('base64');
    const script = webview.asWebviewUri(vscode.Uri.joinPath(this.mediaRoot(), 'atlas.js'));
    const style = webview.asWebviewUri(vscode.Uri.joinPath(this.mediaRoot(), 'atlas.css'));
    const csp = [
      "default-src 'none'",
      `style-src ${webview.cspSource}`,
      `script-src 'nonce-${nonce}'`,
      `img-src ${webview.cspSource} data:`,
    ].join('; ');

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="stylesheet" href="${style}">
  <title>Avenx Atlas</title>
</head>
<body data-host="${host}">
  <header class="toolbar">
    <select id="project" title="Project" hidden></select>
    <input id="search" type="search" placeholder="Find a node…" aria-label="Find a node">
    <div class="buttons">
      <button id="fit" title="Fit to view" aria-label="Fit to view">⤢</button>
      <button id="refresh" title="Reload the model" aria-label="Reload the model">↻</button>
      <button id="expand" title="Open in editor" aria-label="Open in editor">⧉</button>
    </div>
  </header>
  <div id="kinds" class="kinds" role="group" aria-label="Node kinds"></div>
  <div id="summary" class="summary"></div>
  <main id="stage" class="stage" tabindex="0" aria-label="Atlas graph">
    <svg id="graph" xmlns="http://www.w3.org/2000/svg"><g id="viewport"></g></svg>
    <div id="status" class="status"></div>
  </main>
  <aside id="details" class="details" hidden></aside>
  <script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
  }

  /** Closes the editor tab and stops listening. */
  dispose() {
    clearTimeout(this.refreshTimer);
    this.panel?.dispose();
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }
}

/**
 * @param {string} stderr
 * @returns {string} The last line that looks like an error, else the first.
 */
function lastError(stderr) {
  const lines = stderr
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.reverse().find((line) => /error|failed|cannot|unknown/i.test(line)) ?? lines[lines.length - 1] ?? '';
}

/**
 * @param {vscode.ExtensionContext} context
 * @returns {AtlasView}
 */
function registerAtlasView(context) {
  const atlas = new AtlasView(context);

  context.subscriptions.push(
    atlas,
    vscode.window.registerWebviewViewProvider(VIEW_ID, atlas, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.commands.registerCommand('avenx.atlas.refresh', () => atlas.load()),
    vscode.commands.registerCommand('avenx.atlas.openPanel', () => atlas.openPanel()),
  );

  return atlas;
}

module.exports = {
  AtlasView,
  registerAtlasView,
};
