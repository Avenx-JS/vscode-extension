const vscode = require('vscode');

/**
 * Settings renamed in 0.2.0. The old names keep working until the next major
 * version: a new setting that is set anywhere wins, else the old one, else
 * the default.
 */
const RENAMED = {
  'diagnostics.enable': 'enableDiagnostics',
  'diagnostics.debounceMs': 'diagnosticDelay',
};

/** Settings whose change needs a server restart. */
const RESTART_SETTINGS = ['avenx.coreResolution', 'avenx.server.logLevel'];

/**
 * @param {object | undefined} inspected What `WorkspaceConfiguration#inspect` returns.
 * @returns {boolean} Whether any scope sets the setting.
 */
function isSet(inspected) {
  if (!inspected) {
    return false;
  }

  return [
    inspected.globalValue,
    inspected.workspaceValue,
    inspected.workspaceFolderValue,
    inspected.globalLanguageValue,
    inspected.workspaceLanguageValue,
    inspected.workspaceFolderLanguageValue,
  ].some((value) => value !== undefined);
}

/**
 * The value of `avenx.<name>` for a scope, with the old name as fallback.
 * @param {string} name Without the `avenx.` prefix, e.g. `diagnostics.enable`.
 * @param {vscode.ConfigurationScope} [scope]
 */
function get(name, scope) {
  const config = vscode.workspace.getConfiguration('avenx', scope);
  const oldName = RENAMED[name];

  if (oldName && !isSet(config.inspect(name)) && isSet(config.inspect(oldName))) {
    return config.get(oldName);
  }

  return config.get(name);
}

/** The values of `avenx.diagnostics.typeCheck`. */
const TYPE_CHECK_LEVELS = ['off', 'warning', 'error'];

/**
 * The `avenx` section as the server reads it (`workspace/configuration`):
 * new names only, old names resolved.
 * @param {vscode.ConfigurationScope} [scope]
 */
function serverSettings(scope) {
  const debounce = Number(get('diagnostics.debounceMs', scope));
  const typeCheck = get('diagnostics.typeCheck', scope);

  return {
    diagnostics: {
      enable: get('diagnostics.enable', scope) !== false,
      debounceMs: Number.isFinite(debounce) ? Math.max(0, debounce) : 150,
      accessibility: get('diagnostics.accessibility', scope) !== false,
      componentTagNaming: get('diagnostics.componentTagNaming', scope) !== false,
      typeCheck: TYPE_CHECK_LEVELS.includes(typeCheck) ? typeCheck : 'off',
      css: get('diagnostics.css', scope) !== false,
    },
    completion: {
      snippets: get('completion.snippets', scope) !== false,
    },
    format: {
      enable: get('format.enable', scope) !== false,
    },
    coreResolution: get('coreResolution', scope) === 'bundled' ? 'bundled' : 'workspace',
  };
}

/**
 * Whether the server may load the project's avenx-core: only in a trusted
 * workspace, and only when `avenx.coreResolution` is `workspace`.
 */
function useWorkspaceAvenxCore() {
  return vscode.workspace.isTrusted && get('coreResolution') !== 'bundled';
}

/** @returns {string} `avenx.server.logLevel`, `info` when invalid. */
function logLevel() {
  const value = get('server.logLevel');
  return ['error', 'warn', 'info', 'debug'].includes(value) ? value : 'info';
}

module.exports = {
  RESTART_SETTINGS,
  get,
  logLevel,
  serverSettings,
  useWorkspaceAvenxCore,
};
