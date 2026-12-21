const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { describe, it, beforeEach, afterEach } = require('node:test');
const { createVscodeStub, load } = require('./vscodeStub');

describe('getAvenxCliPath', () => {
  let tmp;
  let getAvenxCliPath;
  const NO_PATH = { PATH: '' };

  /** Creates a file and its folders. */
  function touch(...parts) {
    const file = path.join(tmp, ...parts);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '');
    return file;
  }

  /** The real path, as the lookup returns it (macOS: /var is /private/var). */
  const real = (file) => fs.realpathSync(file);

  beforeEach(() => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-cli-')));
    ({ getAvenxCliPath } = load('src/project.js', { vscode: createVscodeStub() }));
  });

  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

  it("prefers the project's own install", () => {
    const own = touch('app', 'node_modules', 'avenx-core', 'bin', 'avenx.js');
    touch('global', 'lib', 'node_modules', 'avenx-core', 'bin', 'avenx.js');
    touch('global', 'bin', 'avenx');
    assert.strictEqual(getAvenxCliPath(path.join(tmp, 'app'), { PATH: path.join(tmp, 'global', 'bin') }), own);
  });

  it('finds an install in a folder above the project', () => {
    const hoisted = touch('repo', 'node_modules', '@avenx-js', 'core', 'bin', 'avenx.js');
    fs.mkdirSync(path.join(tmp, 'repo', 'apps', 'web'), { recursive: true });
    assert.strictEqual(getAvenxCliPath(path.join(tmp, 'repo', 'apps', 'web'), NO_PATH), hoisted);
  });

  it('finds the CLI of an avenx-core checkout above an example project', () => {
    const cli = touch('avenx-js', 'bin', 'avenx.js');
    fs.writeFileSync(path.join(tmp, 'avenx-js', 'package.json'), JSON.stringify({ name: 'avenx-core' }));
    fs.mkdirSync(path.join(tmp, 'avenx-js', 'test', 'apps', 'components'), { recursive: true });
    assert.strictEqual(getAvenxCliPath(path.join(tmp, 'avenx-js', 'test', 'apps', 'components'), NO_PATH), cli);
  });

  it('ignores a bin/avenx.js above the project that is not avenx-core', () => {
    touch('other', 'bin', 'avenx.js');
    fs.writeFileSync(path.join(tmp, 'other', 'package.json'), JSON.stringify({ name: 'something-else' }));
    fs.mkdirSync(path.join(tmp, 'other', 'app'), { recursive: true });
    assert.strictEqual(getAvenxCliPath(path.join(tmp, 'other', 'app'), NO_PATH), null);
  });

  it('falls back to a global npm install through the avenx command on the PATH', () => {
    const script = touch('prefix', 'lib', 'node_modules', 'avenx-js', 'bin', 'avenx.js');
    fs.mkdirSync(path.join(tmp, 'prefix', 'bin'));
    fs.symlinkSync(script, path.join(tmp, 'prefix', 'bin', 'avenx'));
    fs.mkdirSync(path.join(tmp, 'app'));
    const env = { PATH: [path.join(tmp, 'empty'), path.join(tmp, 'prefix', 'bin')].join(path.delimiter) };
    assert.strictEqual(getAvenxCliPath(path.join(tmp, 'app'), env), real(script));
  });

  it('finds a Windows-style global install beside avenx.cmd', () => {
    const script = touch('npm', 'node_modules', 'avenx-core', 'bin', 'avenx.js');
    touch('npm', 'avenx.cmd');
    fs.mkdirSync(path.join(tmp, 'app'));
    assert.strictEqual(getAvenxCliPath(path.join(tmp, 'app'), { Path: path.join(tmp, 'npm') }), script);
  });

  it('returns null without a project or global install', () => {
    fs.mkdirSync(path.join(tmp, 'app'));
    assert.strictEqual(getAvenxCliPath(path.join(tmp, 'app'), NO_PATH), null);
  });
});
