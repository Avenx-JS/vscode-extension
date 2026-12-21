const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { describe, it, beforeEach, afterEach } = require('node:test');
const { createVscodeStub, load } = require('./vscodeStub');

const PROJECT = path.join(__dirname, 'fixtures', 'cli-project');
const MODEL = {
  atlasVersion: 1,
  summary: { nodes: 2, edges: 1, unresolved: 0, counts: { page: 1, component: 1 } },
  nodes: [
    { id: 'page:Cart', kind: 'page', name: 'Cart', file: 'src/pages/cart.page.js' },
    { id: 'component:CartList', kind: 'component', name: 'CartList', file: 'src/components/cart-list.component.js' },
  ],
  edges: [{ from: 'page:Cart', to: 'component:CartList', kind: 'renders', confidence: 'certain' }],
  unresolved: [],
};

function fakeWebview() {
  const webview = {
    posted: [],
    options: undefined,
    html: '',
    cspSource: 'vscode-webview:',
    asWebviewUri: (uri) => uri,
    postMessage(message) {
      webview.posted.push(message);
      return Promise.resolve(true);
    },
    onDidReceiveMessage(handler) {
      webview.send = handler;
      return { dispose() {} };
    },
  };
  return webview;
}

describe('AtlasView', () => {
  let vscode;
  let atlas;
  let tmp;
  const saved = {};

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-atlas-'));
    fs.writeFileSync(path.join(tmp, 'atlas.json'), `[AVX_W68] a warning first\n${JSON.stringify(MODEL)}`);
    for (const name of ['AVENX_STUB_OUTPUT', 'AVENX_STUB_LOG']) {
      saved[name] = process.env[name];
    }
    process.env.AVENX_STUB_OUTPUT = path.join(tmp, 'atlas.json');
    process.env.AVENX_STUB_LOG = path.join(tmp, 'runs.log');
    vscode = createVscodeStub();
    vscode.workspace.foundFiles = [vscode.Uri.file(path.join(PROJECT, 'avenx.config.json'))];
    const { registerAtlasView } = load('src/atlas/atlasView.js', { vscode });
    atlas = registerAtlasView(vscode.test.createContext());
  });

  afterEach(() => {
    atlas.dispose();
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  function resolveView() {
    const webview = fakeWebview();
    vscode.window.webviewViewProviders[0].provider.resolveWebviewView({ webview, onDidDispose() {} });
    return webview;
  }

  it('serves a page with a strict content security policy and a nonce for its script', () => {
    const { html } = resolveView();
    assert.match(html, /default-src 'none'/);
    const nonce = /script-src 'nonce-([^']+)'/.exec(html)[1];
    assert.ok(html.includes(`<script nonce="${nonce}"`));
  });

  it('loads the model with avenx atlas --json when the graph is ready', async () => {
    const webview = resolveView();
    await webview.send({ type: 'ready' });
    assert.match(fs.readFileSync(process.env.AVENX_STUB_LOG, 'utf8'), / atlas --json\n/);
    const last = webview.posted.at(-1);
    assert.strictEqual(last.root, PROJECT);
    assert.strictEqual(last.loading, false);
    assert.deepStrictEqual(
      last.model.nodes.map((node) => node.id),
      ['page:Cart', 'component:CartList'],
    );
  });

  it('opens a node\u2019s source in the project', async () => {
    const webview = resolveView();
    await webview.send({ type: 'ready' });
    await webview.send({ type: 'open', loc: { file: 'src/pages/cart.page.js', line: 3, column: 2 } });
    assert.strictEqual(vscode.window.shown.uri.fsPath, path.join(PROJECT, 'src', 'pages', 'cart.page.js'));
    assert.deepStrictEqual({ ...vscode.window.shown.options.selection.start }, { line: 2, character: 1 });
  });

  it('explains Restricted Mode instead of running the CLI', async () => {
    vscode.workspace.isTrusted = false;
    const webview = resolveView();
    await webview.send({ type: 'ready' });
    assert.match(webview.posted.at(-1).error, /Restricted Mode/);
    assert.ok(!fs.existsSync(process.env.AVENX_STUB_LOG));
  });
});
