const assert = require('assert');
const {
  changelogSection,
  checkRelease,
  compatibilityMatrix,
  isPreRelease,
  readExtension,
  versionOfTag,
} = require('../scripts/release.js');

const CHANGELOG = [
  '# Changelog',
  '',
  '## [Unreleased]',
  '',
  '## [0.3.0] - 2027-01-10',
  '',
  '- Pre-release.',
  '',
  '## [0.2.0] - 2026-12-20',
  '',
  '- Release.',
  '',
  '[Unreleased]: https://github.com/Avenx-JS/vscode-extension/compare/v0.2.0...HEAD',
  '',
].join('\n');

const README = [
  '# Avenx',
  '',
  '## Compatibility',
  '',
  '| Extension | avenx-language-server |',
  '| --------- | --------------------- |',
  '| `0.3.0`   | `0.2.0-next.0`        |',
  '| `0.2.0`   | `0.1.0`               |',
  '',
  '## Development',
  '',
].join('\n');

const release = (tag, serverVersion, overrides = {}) =>
  checkRelease({
    tag,
    packageVersion: versionOfTag(tag),
    serverVersion,
    changelog: CHANGELOG,
    readme: README,
    ...overrides,
  });

function testTags() {
  assert.strictEqual(versionOfTag('v0.2.0'), '0.2.0');
  for (const tag of ['0.2.0', 'v0.2', 'v0.2.0-next.0', 'v02.0.0', '', undefined]) {
    assert.strictEqual(versionOfTag(tag), null, String(tag));
  }
  assert.strictEqual(isPreRelease('0.2.0'), false);
  assert.strictEqual(isPreRelease('0.3.1'), true);
  assert.strictEqual(isPreRelease('1.10.0'), false);
}

function testFiles() {
  assert.strictEqual(changelogSection(CHANGELOG, '0.3.0'), '- Pre-release.');
  assert.strictEqual(changelogSection(CHANGELOG, '0.2.0'), '- Release.');
  assert.strictEqual(changelogSection(CHANGELOG.replace(/\n/g, '\r\n'), '0.2.0'), '- Release.');
  assert.strictEqual(changelogSection(CHANGELOG, '0.4.0'), null);
  assert.deepStrictEqual(compatibilityMatrix(README).get('0.2.0'), ['0.1.0']);
  assert.strictEqual(compatibilityMatrix('# None\n').size, 0);
}

function testCheckRelease() {
  assert.deepStrictEqual(release('v0.2.0', '0.1.0'), {
    version: '0.2.0',
    serverVersion: '0.1.0',
    preRelease: false,
    notes: '- Release.',
    problems: [],
  });
  assert.deepStrictEqual(release('v0.3.0', '0.2.0-next.0').problems, []);
  assert.strictEqual(release('v0.3.0', '0.2.0-next.0').preRelease, true);

  assert.match(release('v0.2.0-next.0', '0.1.0').problems[0], /odd minor/);
  assert.match(release('v0.2.0', '0.1.0', { packageVersion: '0.1.9' }).problems[0], /npm version 0.2.0/);
  assert.match(release('v0.2.0', undefined).problems[0], /pins no server version/);
  assert.match(release('v0.2.0', '^0.1.0').problems[0], /pins no server version/);
  // A release does not ship a server pre-release.
  assert.match(release('v0.2.0', '0.2.0-next.0').problems[0], /pins the server pre-release/);
  assert.match(release('v0.2.0', '0.1.1').problems[0], /gives the server 0.1.0 for 0.2.0, package.json pins 0.1.1/);
  assert.deepStrictEqual(release('v0.5.0', '0.1.0').problems, [
    'CHANGELOG.md has no "## [0.5.0]" section.',
    'The compatibility matrix in README.md has no row for 0.5.0.',
  ]);
}

function testExtension() {
  const extension = readExtension();
  assert.ok(changelogSection(extension.changelog, 'Unreleased') !== null, 'CHANGELOG.md has no [Unreleased] section.');
  assert.ok(extension.serverVersion, 'package.json pins no server version (avenx.languageServer).');
  const row = compatibilityMatrix(extension.readme).get(extension.packageVersion);
  if (row) {
    assert.strictEqual(row[0], extension.serverVersion, 'The README matrix row of this version names another server.');
  }
}

testTags();
testFiles();
testCheckRelease();
testExtension();
console.log('Avenx release checks passed.');
