const assert = require('assert');
const path = require('path');
const { describe, it, beforeEach, afterEach } = require('node:test');
const { createVscodeStub, load } = require('./vscodeStub');

const PROJECT = path.join(__dirname, 'fixtures', 'cli-project');
const RECORDED = path.join(__dirname, 'fixtures', 'avenx-check.json');
const CARD = path.join(PROJECT, 'src', 'components', 'card.component.js');

describe('ProblemsView', () => {
  let vscode;
  let context;
  let module;
  let view;
  const saved = {};

  beforeEach(() => {
    for (const name of ['AVENX_STUB_OUTPUT', 'AVENX_STUB_LOG', 'AVENX_STUB_DELAY']) {
      saved[name] = process.env[name];
      delete process.env[name];
    }
    process.env.AVENX_STUB_OUTPUT = RECORDED;
    vscode = createVscodeStub();
    vscode.test.addWorkspaceFolder(PROJECT);
    vscode.workspace.foundFiles = [vscode.Uri.file(path.join(PROJECT, 'avenx.config.json'))];
    context = vscode.test.createContext();
    module = load('src/problems/problemsView.js', { vscode });
    view = module.registerProblemsView(context);
  });

  afterEach(() => {
    view.dispose();
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  });

  const files = () => view.getChildren();
  const problems = () => files().flatMap((file) => view.getChildren(file));

  it('checks the whole application and groups the problems by file, errors first', async () => {
    await view.check();
    assert.deepStrictEqual(
      files().map((file) => path.relative(PROJECT, file.uri.fsPath)),
      [path.join('src', 'components', 'card.component.js'), path.join('src', 'components', 'other.component.js')],
    );
    const card = view.getChildren(files()[0]).map((node) => node.problem);
    assert.deepStrictEqual(
      card.map((problem) => [problem.code, problem.severity, problem.line, problem.column]),
      [
        ['AVX_E12', 'error', 3, 8],
        ['AVX_W03', 'warning', 0, 0],
      ],
    );
    assert.deepStrictEqual(view.view.badge, { value: 3, tooltip: '2 errors, 1 warning' });
    const item = view.getTreeItem(view.getChildren(files()[0])[0]);
    assert.strictEqual(item.label, '"missing" is not declared in the component.');
    assert.strictEqual(item.description, 'AVX_E12 · Ln 4');
    assert.match(item.contextValue, /avenxProblemDocs/);
  });

  it('shows what the language server says about a file instead of the last check', async () => {
    await view.check();
    const live = new vscode.Diagnostic(new vscode.Range(5, 2, 5, 9), 'Live message', vscode.DiagnosticSeverity.Error);
    live.source = 'avenx';
    live.code = {
      value: 'AVX_E99',
      target: { toString: () => 'https://avenx-js.com/troubleshooting/errors#avx-e99-x' },
    };
    const ignored = new vscode.Diagnostic(new vscode.Range(0, 0, 0, 1), 'Not ours', vscode.DiagnosticSeverity.Error);
    ignored.source = 'eslint';
    vscode.languages.diagnostics = [[vscode.Uri.file(CARD), [live, ignored]]];
    vscode.languages.onDidChangeDiagnostics.fire({});

    const card = view.getChildren(files().find((file) => file.uri.fsPath === CARD)).map((node) => node.problem);
    assert.deepStrictEqual(
      card.map((problem) => problem.message),
      ['Live message'],
    );
    assert.strictEqual(card[0].docsUrl, 'https://avenx-js.com/troubleshooting/errors#avx-e99-x');
  });

  it('runs no check after a save while the view is hidden, but when it is shown again', async () => {
    const log = path.join(require('os').tmpdir(), `avenx-problems-${process.pid}.log`);
    require('fs').rmSync(log, { force: true });
    process.env.AVENX_STUB_LOG = log;
    view.view.visible = false;
    vscode.workspace.onDidSaveTextDocument.fire({ fileName: CARD });
    await new Promise((resolve) => setTimeout(resolve, 1700));
    assert.ok(!require('fs').existsSync(log), 'avenx check ran for a hidden view');

    view.view.visible = true;
    view.view.onDidChangeVisibility.fire({ visible: true });
    await view.checking;
    assert.match(require('fs').readFileSync(log, 'utf8'), / check --json\n/);
    require('fs').rmSync(log, { force: true });
  });

  it('does not run the CLI in Restricted Mode and says why', async () => {
    vscode.workspace.isTrusted = false;
    await view.check();
    assert.deepStrictEqual(problems(), []);
    assert.match(view.view.message, /Restricted Mode/);
  });

  it('opens the documentation and a prefilled GitHub issue', async () => {
    await view.check();
    const node = view.getChildren(files()[0])[0];
    await vscode.commands.executeCommand('avenx.problems.openDocs', node);
    await vscode.commands.executeCommand('avenx.problems.reportIssue', node);
    const [docs, issue] = vscode.env.opened.map((uri) => uri.toString());
    assert.strictEqual(docs, 'https://docs.avenx-js.com/troubleshooting/errors/#avx_e12');
    assert.match(issue, /^https:\/\/github\.com\/Avenx-JS\/avenx-js\/issues\/new\?/);
    assert.match(decodeURIComponent(issue), /src\/components\/card\.component\.js:4:9/);
  });

  it('asks Copilot Chat in agent mode to fix the problem', async () => {
    await view.check();
    const asked = [];
    vscode.commands.registerCommand('workbench.action.chat.open', (options) => asked.push(options));
    await vscode.commands.executeCommand('avenx.problems.fixWithCopilot', view.getChildren(files()[0])[0]);
    assert.strictEqual(asked.length, 1);
    assert.strictEqual(asked[0].mode, 'agent');
    assert.match(asked[0].query, /#file:src\/components\/card\.component\.js at line 4/);
    assert.strictEqual(vscode.window.shown.uri.fsPath, CARD);
  });

  it('puts the prompt on the clipboard without Copilot Chat', async () => {
    await view.check();
    await vscode.commands.executeCommand('avenx.problems.fixWithCopilot', view.getChildren(files()[0])[0]);
    assert.match(vscode.env.clipboard.text, /AVX_E12/);
    assert.match(vscode.test.messages.at(-1).message, /Copilot Chat is not available/);
  });
});
