// Links and texts for one Avenx problem: its documentation, a GitHub issue
// about it and a Copilot prompt to fix it. No `vscode` here, so it is tested
// under plain Node.

const DOCS_URL = 'https://docs.avenx-js.com';
const ERRORS_DOCS_URL = `${DOCS_URL}/troubleshooting/errors/`;
const ISSUES_URL = 'https://github.com/Avenx-JS/avenx-js/issues/new';

/** GitHub refuses issue URLs much longer than this. */
const MAX_ISSUE_URL = 7000;

/**
 * @typedef {object} Problem
 * @property {string} [code] E.g. `AVX_W68`, `TS2304`.
 * @property {string} [docsUrl] The page the language server named.
 * @property {string} message The full message.
 * @property {'error' | 'warning' | 'info'} severity How bad it is.
 * @property {string} source `avenx`, `avenx(css)`, `avenx(ts)` or `avenx check`.
 * @property {string} relativePath The file, relative to the project.
 * @property {string} [workspacePath] The file as `#file:` names it, relative to its workspace folder.
 * @property {number} line 0-based.
 * @property {number} column 0-based.
 */

/**
 * The documentation of a problem. An avenx-core code links to its own anchor on
 * the error reference, which the docs give every code (`#avx_w41`), whatever page
 * an older avenx-core names; any other problem to the page the language server
 * gave, else the error reference.
 * @param {Pick<Problem, 'code' | 'docsUrl'>} problem
 * @returns {string}
 */
function docsUrlFor({ code, docsUrl }) {
  if (code && /^AVX_[A-Z]\d+$/.test(code)) {
    return `${ERRORS_DOCS_URL}#${code.toLowerCase()}`;
  }

  if (docsUrl && /^https:\/\//.test(docsUrl)) {
    return docsUrl;
  }

  return ERRORS_DOCS_URL;
}

/**
 * Whether the documentation is about this very code, not the whole reference.
 * @param {Pick<Problem, 'code' | 'docsUrl'>} problem
 * @returns {boolean}
 */
function hasSpecificDocs(problem) {
  return docsUrlFor(problem) !== ERRORS_DOCS_URL;
}

/**
 * A new issue in the Avenx repository, filled in. Never the source code: only
 * the diagnostic, the file's project-relative path and versions.
 * @param {Problem} problem
 * @param {{ avenxCore?: string | null, extension?: string, vscode?: string, os?: string }} versions
 * @returns {string}
 */
function issueUrlFor(problem, versions = {}) {
  const title = `${problem.code ? `[${problem.code}] ` : ''}${firstLine(problem.message)}`.slice(0, 120);
  const body = [
    '## Diagnostic',
    '',
    `- **Code:** ${problem.code ? `\`${problem.code}\`` : '(none)'}`,
    `- **Severity:** ${problem.severity}`,
    `- **Source:** ${problem.source}`,
    `- **Location:** \`${problem.relativePath}:${problem.line + 1}:${problem.column + 1}\``,
    `- **Documentation:** ${docsUrlFor(problem)}`,
    '',
    '```text',
    problem.message,
    '```',
    '',
    '## What I expected',
    '',
    '<!-- Why do you think this diagnostic is wrong or unclear? -->',
    '',
    '## Steps to reproduce',
    '',
    '<!-- The smallest component or page that shows it. -->',
    '',
    '## Environment',
    '',
    `- avenx-core: ${versions.avenxCore ?? 'unknown'}`,
    `- Avenx for VS Code: ${versions.extension ?? 'unknown'}`,
    `- VS Code: ${versions.vscode ?? 'unknown'}`,
    `- OS: ${versions.os ?? 'unknown'}`,
    '',
    '_Opened from the Avenx view in VS Code._',
  ].join('\n');

  const url = (text) => `${ISSUES_URL}?${new URLSearchParams({ title, body: text, labels: 'bug' })}`;
  let full = url(body);

  if (full.length > MAX_ISSUE_URL) {
    // A very long message: keep the start, GitHub refuses the rest.
    const cut = body.replace(problem.message, `${problem.message.slice(0, 1500)}…`);
    full = url(cut);
  }

  return full;
}

/**
 * The prompt for Copilot Chat. `#file:` attaches the file as context.
 * @param {Problem} problem
 * @returns {string}
 */
function copilotPromptFor(problem) {
  const file = problem.workspacePath ?? problem.relativePath;

  return [
    `Fix this Avenx ${problem.severity} in #file:${file} at line ${problem.line + 1}.`,
    '',
    `${problem.code ? `[${problem.code}] ` : ''}${problem.message}`,
    '',
    `Avenx is a compiled JavaScript framework (components in *.component.js / *.avx, pages, bridges). The documentation of this diagnostic: ${docsUrlFor(problem)}`,
    'Change only what the fix needs and keep the Avenx template syntax.',
  ].join('\n');
}

/**
 * @param {string} text
 * @returns {string}
 */
function firstLine(text) {
  return String(text).split('\n')[0].trim();
}

module.exports = {
  DOCS_URL,
  ERRORS_DOCS_URL,
  copilotPromptFor,
  docsUrlFor,
  firstLine,
  hasSpecificDocs,
  issueUrlFor,
};
