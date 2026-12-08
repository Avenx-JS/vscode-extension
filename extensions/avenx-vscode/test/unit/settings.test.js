const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { describe, it, beforeEach } = require('node:test');
const { createVscodeStub, load, extensionRoot } = require('./vscodeStub');
const shape = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'server-settings.json'), 'utf8'));

const SCOPES = [
  'globalValue',
  'workspaceValue',
  'workspaceFolderValue',
  'globalLanguageValue',
  'workspaceLanguageValue',
  'workspaceFolderLanguageValue',
];

/** The renamed settings: new name, old name, a non-default value of each. */
const RENAMED = [
  { name: 'diagnostics.enable', oldName: 'enableDiagnostics', value: false, other: true },
  { name: 'diagnostics.debounceMs', oldName: 'diagnosticDelay', value: 400, other: 900 },
];

/** Keys of an object tree, as `a.b` paths. */
function keyPaths(object, prefix = '') {
  return Object.entries(object).flatMap(([key, value]) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? keyPaths(value, `${prefix}${key}.`)
      : [`${prefix}${key}`],
  );
}

describe('settings', () => {
  let vscode;
  let settings;
  let config;

  beforeEach(() => {
    vscode = createVscodeStub();
    config = vscode.test.configuration;
    settings = load('src/settings.js', { vscode });
  });

  describe('get: old and new names', () => {
    for (const { name, oldName, value, other } of RENAMED) {
      const defaultValue = () => config.defaults[`avenx.${name}`];

      it(`${name}: the default when neither name is set`, () => {
        assert.strictEqual(settings.get(name), defaultValue());
      });

      for (const scope of SCOPES) {
        it(`${name}: only the new name at ${scope}`, () => {
          config.set(scope, `avenx.${name}`, value);
          assert.strictEqual(settings.get(name), value);
        });

        it(`${name}: only the old name ${oldName} at ${scope}`, () => {
          config.set(scope, `avenx.${oldName}`, value);
          assert.strictEqual(settings.get(name), value);
        });

        for (const oldScope of SCOPES) {
          it(`${name}: new name at ${scope} wins over old name at ${oldScope}`, () => {
            config.set(scope, `avenx.${name}`, value);
            config.set(oldScope, `avenx.${oldName}`, other);
            assert.strictEqual(settings.get(name), value);
          });
        }
      }

      it(`${name}: the new name set to its default still wins over the old name`, () => {
        config.set('workspaceValue', `avenx.${name}`, defaultValue());
        config.set('globalValue', `avenx.${oldName}`, value);
        assert.strictEqual(settings.get(name), defaultValue());
      });
    }

    it('a setting that was not renamed is read as is', () => {
      config.set('workspaceValue', 'avenx.format.enable', false);
      assert.strictEqual(settings.get('format.enable'), false);
    });
  });

  describe('serverSettings', () => {
    it('with defaults, matches the shared fixture', () => {
      assert.deepStrictEqual(settings.serverSettings(), shape.settings);
    });

    it('resolves old names into new ones', () => {
      config.set('workspaceValue', 'avenx.enableDiagnostics', false);
      config.set('globalLanguageValue', 'avenx.diagnosticDelay', 500);

      const result = settings.serverSettings();
      assert.strictEqual(result.diagnostics.enable, false);
      assert.strictEqual(result.diagnostics.debounceMs, 500);
      assert.ok(!('enableDiagnostics' in result) && !('diagnosticDelay' in result));
    });

    for (const [value, expected] of [
      [-20, 0],
      [Number.NaN, 150],
      ['300', 300],
      ['soon', 150],
      [Infinity, 150],
      [null, 0],
    ]) {
      it(`debounceMs ${JSON.stringify(value)} (${String(value)}) → ${expected}`, () => {
        config.set('workspaceValue', 'avenx.diagnostics.debounceMs', value);
        assert.strictEqual(settings.serverSettings().diagnostics.debounceMs, expected);
      });
    }

    for (const [value, expected] of [
      ['warning', 'warning'],
      ['error', 'error'],
      ['loud', 'off'],
      [true, 'off'],
      [1, 'off'],
    ]) {
      it(`diagnostics.typeCheck ${JSON.stringify(value)} → ${expected}`, () => {
        config.set('workspaceValue', 'avenx.diagnostics.typeCheck', value);
        assert.strictEqual(settings.serverSettings().diagnostics.typeCheck, expected);
      });
    }

    it('booleans are only false when set to false', () => {
      config.set('workspaceValue', 'avenx.diagnostics.accessibility', 'no');
      config.set('workspaceValue', 'avenx.completion.snippets', false);
      const result = settings.serverSettings();
      assert.strictEqual(result.diagnostics.accessibility, true);
      assert.strictEqual(result.completion.snippets, false);
    });

    it('coreResolution: only "bundled" turns it to bundled', () => {
      config.set('workspaceValue', 'avenx.coreResolution', 'nonsense');
      assert.strictEqual(settings.serverSettings().coreResolution, 'workspace');
      config.set('workspaceValue', 'avenx.coreResolution', 'bundled');
      assert.strictEqual(settings.serverSettings().coreResolution, 'bundled');
    });

    it("matches the server's DEFAULT_SETTINGS (installed avenx-language-server)", async (t) => {
      let server;

      try {
        // Not exported: found next to the server's package.json.
        const manifest = require.resolve('avenx-language-server/package.json', { paths: [extensionRoot] });
        const file = path.join(path.dirname(manifest), 'src', 'settings.js');
        server = await import(pathToFileURL(file).href);
      } catch (error) {
        t.skip(`avenx-language-server is not installed: ${error.message}`);
        return;
      }

      // Every setting the server reads is answered, with the server's default
      // and type. The client may answer more (an older server ignores them).
      const ours = keyPaths(settings.serverSettings());
      const read = (object, key) => key.split('.').reduce((value, part) => value?.[part], object);

      for (const key of keyPaths(server.DEFAULT_SETTINGS)) {
        assert.ok(ours.includes(key), `The server reads avenx.${key}, which serverSettings() does not answer.`);
        assert.strictEqual(read(shape.settings, key), read(server.DEFAULT_SETTINGS, key), `default of ${key}`);
      }

      if (server.TYPE_CHECK_LEVELS) {
        assert.deepStrictEqual([...server.TYPE_CHECK_LEVELS], ['off', 'warning', 'error']);
      }
    });
  });

  describe('logLevel', () => {
    for (const level of ['error', 'warn', 'info', 'debug']) {
      it(`${level} is kept`, () => {
        config.set('globalValue', 'avenx.server.logLevel', level);
        assert.strictEqual(settings.logLevel(), level);
      });
    }

    for (const value of ['verbose', '', 3, null]) {
      it(`${JSON.stringify(value)} → info`, () => {
        config.set('globalValue', 'avenx.server.logLevel', value);
        assert.strictEqual(settings.logLevel(), 'info');
      });
    }
  });

  describe('useWorkspaceAvenxCore', () => {
    it('trusted workspace, coreResolution workspace → true', () => {
      assert.strictEqual(settings.useWorkspaceAvenxCore(), true);
    });

    it('trusted workspace, coreResolution bundled → false', () => {
      config.set('workspaceValue', 'avenx.coreResolution', 'bundled');
      assert.strictEqual(settings.useWorkspaceAvenxCore(), false);
    });

    it('Restricted Mode → false, whatever coreResolution says', () => {
      vscode.workspace.isTrusted = false;
      config.set('globalValue', 'avenx.coreResolution', 'workspace');
      assert.strictEqual(settings.useWorkspaceAvenxCore(), false);
    });
  });

  it('RESTART_SETTINGS are contributed settings of the extension', () => {
    const { contributes } = require(path.join(extensionRoot, 'package.json'));
    assert.deepStrictEqual(settings.RESTART_SETTINGS, ['avenx.coreResolution', 'avenx.server.logLevel']);

    for (const name of settings.RESTART_SETTINGS) {
      assert.ok(contributes.configuration.properties[name], `${name} is not contributed`);
    }
  });
});
