const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vscodeOniguruma = require('vscode-oniguruma');
const vscodeTextmate = require('vscode-textmate');

const extensionRoot = path.resolve(__dirname, '..');
const grammarPath = path.join(extensionRoot, 'syntaxes', 'avenx.tmLanguage.json');

function readGrammar() {
  return JSON.parse(fs.readFileSync(grammarPath, 'utf8'));
}

function testGrammarStructure() {
  const grammar = readGrammar();

  assert.strictEqual(grammar.name, 'Avenx');
  assert.strictEqual(grammar.scopeName, 'source.avenx');

  for (const rule of [
    'import',
    'declaration',
    'declaration-with-body',
    'avenx-css-block',
    'avenx-compiler-tag',
    'avenx-interpolation',
    'avenx-unescaped-interpolation',
    'tag',
    'template-attribute',
  ]) {
    assert.ok(grammar.repository[rule], `The grammar must define the ${rule} rule.`);
  }

  // An Avenx file is markup at the top level, not JavaScript.
  const topLevel = grammar.patterns.map((pattern) => pattern.include);
  assert.ok(!topLevel.includes('source.js'), 'The top level must not be JavaScript.');
  assert.strictEqual(topLevel.at(-1), 'text.html.basic', 'HTML is the fallback for what Avenx rules leave.');
  assert.ok(
    topLevel.indexOf('#avenx-unescaped-interpolation') < topLevel.indexOf('#avenx-interpolation'),
    'Unescaped interpolation must be matched before escaped interpolation.',
  );
  assert.ok(
    topLevel.indexOf('#avenx-css-block') < topLevel.indexOf('#avenx-compiler-tag'),
    'A <@css> block must be matched before the generic compiler tag.',
  );
}

function testEmbeddedLanguages() {
  const { contributes } = JSON.parse(fs.readFileSync(path.join(extensionRoot, 'package.json'), 'utf8'));
  const [grammar] = contributes.grammars;
  const text = fs.readFileSync(grammarPath, 'utf8');
  for (const scope of Object.keys(grammar.embeddedLanguages)) {
    assert.ok(text.includes(`"${scope}`), `The grammar must emit ${scope} (embeddedLanguages in package.json).`);
  }
}

async function loadGrammar() {
  const wasmPath = require.resolve('vscode-oniguruma/release/onig.wasm');

  const wasmBuffer = fs.readFileSync(wasmPath);

  await vscodeOniguruma.loadWASM(wasmBuffer);

  const registry = new vscodeTextmate.Registry({
    onigLib: Promise.resolve({
      createOnigScanner(patterns) {
        return new vscodeOniguruma.OnigScanner(patterns);
      },
      createOnigString(s) {
        return new vscodeOniguruma.OnigString(s);
      },
    }),

    loadGrammar: async (scopeName) => {
      if (scopeName === 'source.avenx') {
        return vscodeTextmate.parseRawGrammar(fs.readFileSync(grammarPath, 'utf8'), grammarPath);
      }

      // VS Code ships the JavaScript, CSS and HTML grammars; stand-ins
      // here, since rules that include a missing grammar never match.
      return vscodeTextmate.parseRawGrammar(JSON.stringify({ scopeName, patterns: [] }), `${scopeName}.json`);
    },
  });

  return registry.loadGrammar('source.avenx');
}

/**
 * Tokenizes `lines` and returns, per line, the text and scopes of each token.
 * @returns {Array<Array<{ text: string, scopes: string[] }>>}
 */
function tokenize(grammar, lines) {
  let state = vscodeTextmate.INITIAL;
  return lines.map((line) => {
    const result = grammar.tokenizeLine(line, state);
    state = result.ruleStack;
    return result.tokens.map((token) => ({
      text: line.slice(token.startIndex, token.endIndex),
      scopes: token.scopes,
    }));
  });
}

/** Asserts that the first token `text` on line `index` has a scope starting with `scope`. */
function expectScope(lines, index, text, scope) {
  const token = lines[index].find((candidate) => candidate.text.trim() === text);
  assert.ok(token, `Line ${index + 1}: no token "${text}" in ${JSON.stringify(lines[index].map((t) => t.text))}`);
  assert.ok(
    token.scopes.some((candidate) => candidate === scope || candidate.startsWith(`${scope}.`)),
    `Line ${index + 1}: "${text}" should have ${scope}, has ${token.scopes.join(' ')}`,
  );
}

/** Asserts that no token on line `index` has a scope starting with `scope`. */
function expectNoScope(lines, index, scope) {
  for (const token of lines[index]) {
    assert.ok(
      !token.scopes.some((candidate) => candidate.startsWith(scope)),
      `Line ${index + 1}: "${token.text}" should not have ${scope}`,
    );
  }
}

async function testComponentFile() {
  const grammar = await loadGrammar();
  const lines = tokenize(grammar, [
    /* 0 */ "import { formatDate } from './format.js';",
    /* 1 */ '<state count="0" open="false" />',
    /* 2 */ '<computed name="double" value="count > 1 ? count * 2 : 0" />',
    /* 3 */ '<action name="reset">',
    /* 4 */ '  if (count > 0) count = 0;',
    /* 5 */ '</action>',
    /* 6 */ '<resource name="posts" handler="load()" />',
    /* 7 */ '<div data-ax-show="open" class="box {{ open }}">',
    /* 8 */ '  <@css card />',
    /* 9 */ '  <p @css title>{{ count }} {{{ html }}}</p>',
    /* 10 */ '  <button @click="reset()" :label="count">+</button>',
    /* 11 */ '  <@if (count > 3)>',
    /* 12 */ '    <UserCard data-ax-ref="card" />',
    /* 13 */ '  <@else>',
    /* 14 */ '    <!-- {{ not an interpolation }} -->',
    /* 15 */ '  </@if>',
    /* 16 */ '  <@for item in items key="item.id">{{ item }}</@for>',
    /* 17 */ '</div>',
  ]);

  expectScope(lines, 0, 'import', 'keyword.control.import.avenx');
  expectScope(lines, 0, 'formatDate', 'variable.other.readwrite.alias.avenx');
  expectScope(lines, 0, "'./format.js'", 'string.quoted.avenx');

  expectScope(lines, 1, 'state', 'entity.name.tag.declaration.avenx');
  expectScope(lines, 1, 'count', 'entity.other.attribute-name.avenx');
  expectScope(lines, 1, '/>', 'punctuation.definition.tag.end.avenx');

  // A `>` inside an expression attribute does not end the tag.
  expectScope(lines, 2, 'count > 1 ? count * 2 : 0', 'meta.embedded.expression.avenx');
  expectScope(lines, 2, '/>', 'punctuation.definition.tag.end.avenx');

  // An action body is JavaScript, its `>` included.
  expectScope(lines, 3, 'action', 'entity.name.tag.declaration.avenx');
  expectScope(lines, 4, 'if (count > 0) count = 0;', 'meta.embedded.block.javascript');
  expectScope(lines, 5, 'action', 'entity.name.tag.declaration.avenx');
  expectScope(lines, 6, 'load()', 'meta.embedded.expression.avenx');
  expectScope(lines, 6, '/>', 'punctuation.definition.tag.end.avenx');
  expectNoScope(lines, 7, 'meta.embedded.block.javascript');

  expectScope(lines, 7, 'div', 'entity.name.tag.avenx');
  expectScope(lines, 7, 'data-ax-show', 'entity.other.attribute-name.data.avenx');
  expectScope(lines, 7, 'open', 'meta.embedded.expression.avenx');
  expectScope(lines, 7, '{{', 'punctuation.definition.interpolation.begin.avenx');

  expectScope(lines, 8, '@css', 'keyword.control.compiler.style.avenx');
  expectScope(lines, 8, 'card', 'entity.other.attribute-name.class.css.avenx');
  expectNoScope(lines, 9, 'meta.embedded.block.css');

  expectScope(lines, 9, '@css', 'entity.other.attribute-name.directive.avenx');
  expectScope(lines, 9, 'title', 'entity.other.attribute-name.class.css.avenx');
  expectScope(lines, 9, 'count', 'meta.interpolation.avenx');
  expectScope(lines, 9, 'html', 'meta.interpolation.unescaped.avenx');

  expectScope(lines, 10, '@click', 'entity.other.attribute-name.event.avenx');
  expectScope(lines, 10, 'reset()', 'meta.embedded.expression.avenx');
  expectScope(lines, 10, ':label', 'entity.other.attribute-name.binding.avenx');

  expectScope(lines, 11, '@if', 'keyword.control.compiler.avenx');
  expectScope(lines, 11, '>', 'punctuation.definition.tag.end.avenx');
  expectScope(lines, 12, 'UserCard', 'support.class.component.avenx');
  expectScope(lines, 12, 'data-ax-ref', 'entity.other.attribute-name.data.avenx');
  expectScope(lines, 12, 'card', 'string.quoted.double.avenx');
  expectScope(lines, 13, '@else', 'keyword.control.compiler.avenx');
  expectNoScope(lines, 14, 'meta.interpolation');
  expectScope(lines, 15, '@if', 'keyword.control.compiler.avenx');

  expectScope(lines, 16, '@for', 'keyword.control.compiler.avenx');
  expectScope(lines, 16, 'in', 'keyword.operator.expression.in.avenx');
  expectScope(lines, 16, 'key', 'entity.other.attribute-name.avenx');
  expectScope(lines, 16, 'item.id', 'meta.embedded.expression.avenx');
}

async function testStylesheet() {
  const grammar = await loadGrammar();
  const lines = tokenize(grammar, [
    /* 0 */ '<@global>',
    /* 1 */ '  @def primary #6366f1;',
    /* 2 */ '</@global>',
    /* 3 */ '<@css>',
    /* 4 */ '  card { color: @primary; }',
    /* 5 */ '  @media (min-width: 1px) {}',
    /* 6 */ '</@css>',
    /* 7 */ '<p>after</p>',
  ]);

  expectScope(lines, 0, '@global', 'keyword.control.compiler.style.avenx');
  expectScope(lines, 1, '@def', 'keyword.control.at-rule.def.avenx');
  expectScope(lines, 1, 'primary', 'variable.other.constant.def.avenx');
  expectScope(lines, 3, '@css', 'keyword.control.compiler.style.avenx');
  expectScope(lines, 4, '@primary', 'variable.other.constant.def.avenx');
  expectNoScope(lines, 5, 'variable.other.constant.def.avenx');
  expectScope(lines, 6, '@css', 'keyword.control.compiler.style.avenx');
  expectNoScope(lines, 7, 'meta.embedded.block.css');
  expectScope(lines, 7, 'p', 'entity.name.tag.avenx');
}

async function main() {
  testGrammarStructure();
  testEmbeddedLanguages();
  await testComponentFile();
  await testStylesheet();

  console.log('Avenx VS Code extension tests passed.');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
