const assert = require('assert');
const { describe, it } = require('node:test');
const {
  copilotPromptFor,
  docsUrlFor,
  hasSpecificDocs,
  issueUrlFor,
  ERRORS_DOCS_URL,
} = require('../../src/problems/links');

/** @type {import('../../src/problems/links').Problem} */
const PROBLEM = {
  code: 'AVX_W68',
  docsUrl: undefined,
  message: 'Form control <input> has no associated <label>.\nSecond line.',
  severity: /** @type {const} */ ('warning'),
  source: 'avenx check',
  relativePath: 'src/pages/checkout.page.js',
  workspacePath: 'app/src/pages/checkout.page.js',
  line: 7,
  column: 2,
};

describe('links: documentation', () => {
  it('links an Avenx code to its own anchor on docs.avenx-js.com', () => {
    assert.strictEqual(ERRORS_DOCS_URL, 'https://docs.avenx-js.com/troubleshooting/errors/');
    assert.strictEqual(docsUrlFor({ code: 'AVX_W41' }), `${ERRORS_DOCS_URL}#avx_w41`);
    assert.ok(hasSpecificDocs({ code: 'AVX_W41' }));
  });

  it('prefers the anchor over a page an older avenx-core names', () => {
    const stale = 'https://avenx-js.com/troubleshooting/errors#avx-w68-compiler-a11y-form-label';
    assert.strictEqual(docsUrlFor({ code: 'AVX_W68', docsUrl: stale }), `${ERRORS_DOCS_URL}#avx_w68`);
  });

  it('uses the page the language server named for other codes', () => {
    const url = 'https://docs.avenx-js.com/guides/eslint/';
    assert.strictEqual(docsUrlFor({ code: 'no-unused-vars', docsUrl: url }), url);
    const own = 'https://github.com/Avenx-JS/language-server/tree/main/packages/server#codes-of-the-server';
    assert.strictEqual(docsUrlFor({ code: 'AVX_LS01', docsUrl: own }), own);
  });

  it('falls back to the reference for other codes and never follows a non-https link', () => {
    assert.strictEqual(docsUrlFor({ code: 'TS2304' }), ERRORS_DOCS_URL);
    assert.strictEqual(docsUrlFor({ code: 'X', docsUrl: 'javascript:alert(1)' }), ERRORS_DOCS_URL);
    assert.ok(!hasSpecificDocs({ code: undefined }));
  });
});

describe('links: GitHub issue', () => {
  it('opens a new issue in the Avenx repository, filled in, without source code', () => {
    const url = new URL(
      issueUrlFor(PROBLEM, { avenxCore: '1.4.0', extension: '0.2.0', vscode: '1.99.0', os: 'Darwin' }),
    );
    assert.strictEqual(url.origin + url.pathname, 'https://github.com/Avenx-JS/avenx-js/issues/new');
    assert.strictEqual(url.searchParams.get('title'), '[AVX_W68] Form control <input> has no associated <label>.');
    assert.strictEqual(url.searchParams.get('labels'), 'bug');
    const body = url.searchParams.get('body');
    assert.match(body, /`src\/pages\/checkout\.page\.js:8:3`/);
    assert.match(body, /avenx-core: 1\.4\.0/);
    assert.match(body, /Second line\./);
  });

  it('shortens a huge message so GitHub accepts the URL', () => {
    const url = issueUrlFor({ ...PROBLEM, message: 'x'.repeat(20000) });
    assert.ok(url.length < 9000, `${url.length}`);
  });
});

describe('links: Copilot prompt', () => {
  it('attaches the file and names the diagnostic and its documentation', () => {
    const prompt = copilotPromptFor(PROBLEM);
    assert.match(prompt, /#file:app\/src\/pages\/checkout\.page\.js at line 8/);
    assert.match(prompt, /\[AVX_W68\] Form control/);
    assert.match(prompt, /troubleshooting\/errors/);
  });
});
