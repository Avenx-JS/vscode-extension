// A small stand-in for the `vscode` module, enough for src/ and extension.js
// to run under plain Node. `load()` requires a module of the extension with
// this stub (and optional extra stubs) in place of the real dependencies.
/** @type {any} Module._load is not typed. */
const Module = require('module');
const path = require('path');

const extensionRoot = path.resolve(__dirname, '..', '..');

/** A minimal event: `event(listener)` subscribes, `fire(value)` calls the listeners. */
function createEvent() {
  const listeners = new Set();
  const event = (listener) => {
    listeners.add(listener);
    return { dispose: () => listeners.delete(listener) };
  };
  event.fire = (value) => [...listeners].map((listener) => listener(value));
  event.listenerCount = () => listeners.size;
  return event;
}

class Position {
  constructor(line, character) {
    this.line = line;
    this.character = character;
  }
}

class Range {
  /** `new Range(start, end)` or `new Range(startLine, startCharacter, endLine, endCharacter)`. */
  constructor(...args) {
    if (args.length === 4) {
      this.start = new Position(args[0], args[1]);
      this.end = new Position(args[2], args[3]);
    } else {
      this.start = args[0];
      this.end = args[1];
    }
  }
}

class Diagnostic {
  constructor(range, message, severity) {
    this.range = range;
    this.message = message;
    this.severity = severity;
  }
}

class CompletionItem {
  constructor(label, kind) {
    this.label = label;
    this.kind = kind;
  }
}

class SnippetString {
  constructor(value) {
    this.value = value;
  }
}

class EventEmitter {
  constructor() {
    this.event = createEvent();
  }

  fire(value) {
    this.event.fire(value);
  }

  dispose() {}
}

class TreeItem {
  constructor(labelOrUri, collapsibleState) {
    if (typeof labelOrUri === 'string') {
      this.label = labelOrUri;
    } else {
      this.resourceUri = labelOrUri;
    }
    this.collapsibleState = collapsibleState;
  }
}

class ThemeIcon {
  constructor(id, color) {
    this.id = id;
    this.color = color;
  }
}

class MarkdownString {
  constructor(value = '') {
    this.value = value;
  }

  appendMarkdown(value) {
    this.value += value;
    return this;
  }

  appendText(value) {
    this.value += value;
    return this;
  }
}

class ThemeColor {
  constructor(id) {
    this.id = id;
  }
}

class Uri {
  constructor(scheme, fsPath) {
    this.scheme = scheme;
    this.fsPath = fsPath;
  }

  static file(fsPath) {
    return new Uri('file', path.resolve(fsPath));
  }

  static joinPath(base, ...segments) {
    return new Uri(base.scheme, path.join(base.fsPath, ...segments));
  }

  static parse(value) {
    const match = /^file:\/\/(.*)$/.exec(value);
    return match ? Uri.file(decodeURIComponent(match[1]).replace(/^\/([A-Za-z]:)/, '$1')) : new Uri('other', value);
  }

  toString() {
    return this.scheme === 'file' ? `file://${this.fsPath.replace(/\\/g, '/')}` : this.fsPath;
  }
}

/**
 * Settings by scope, as `WorkspaceConfiguration#inspect` reports them. Each
 * scope maps full keys (`avenx.diagnostics.enable`) to values; `defaults`
 * comes from package.json.
 */
function createConfiguration() {
  const { contributes } = require(path.join(extensionRoot, 'package.json'));
  const defaults = Object.fromEntries(
    Object.entries(contributes.configuration.properties).map(([key, schema]) => [key, schema.default]),
  );

  const scopes = {
    globalValue: {},
    workspaceValue: {},
    workspaceFolderValue: {},
    globalLanguageValue: {},
    workspaceLanguageValue: {},
    workspaceFolderLanguageValue: {},
  };

  // The order VS Code applies them in: later wins.
  const precedence = [
    'globalValue',
    'workspaceValue',
    'workspaceFolderValue',
    'globalLanguageValue',
    'workspaceLanguageValue',
    'workspaceFolderLanguageValue',
  ];

  return {
    scopes,
    defaults,
    /** Sets `key` (full name) at one scope; `undefined` removes it. */
    set(scope, key, value) {
      if (!(scope in scopes)) {
        throw new Error(`Unknown scope ${scope}`);
      }

      if (value === undefined) {
        delete scopes[scope][key];
      } else {
        scopes[scope][key] = value;
      }
    },
    reset() {
      for (const scope of Object.values(scopes)) {
        for (const key of Object.keys(scope)) {
          delete scope[key];
        }
      }
    },
    /** `vscode.workspace.getConfiguration(section)`. */
    get(section) {
      const full = (name) => (section ? `${section}.${name}` : name);
      return {
        inspect(name) {
          const key = full(name);
          const result = { key, defaultValue: defaults[key] };

          for (const scope of precedence) {
            result[scope] = scopes[scope][key];
          }

          return result;
        },
        get(name, fallback) {
          const key = full(name);

          for (const scope of [...precedence].reverse()) {
            if (scopes[scope][key] !== undefined) {
              return scopes[scope][key];
            }
          }

          return key in defaults ? defaults[key] : fallback;
        },
      };
    },
  };
}

/** A fake diagnostic collection that records what is set. */
function createDiagnosticCollection(name) {
  const entries = new Map();
  return {
    name,
    entries,
    disposed: false,
    set(uri, diagnostics) {
      entries.set(uri.toString(), diagnostics);
    },
    delete(uri) {
      entries.delete(uri.toString());
    },
    get(uri) {
      return entries.get(uri.toString());
    },
    clear() {
      entries.clear();
    },
    dispose() {
      this.disposed = true;
      entries.clear();
    },
  };
}

/** A fresh stub; every test file gets its own. */
function createVscodeStub() {
  const configuration = createConfiguration();
  const onDidChangeActiveTextEditor = createEvent();
  const onDidSaveTextDocument = createEvent();
  const onDidCloseTextDocument = createEvent();
  const onDidGrantWorkspaceTrust = createEvent();
  const onDidChangeConfiguration = createEvent();
  const commands = new Map();
  const messages = [];
  const statusBarItems = [];
  const outputLines = [];
  /** One entry (`preserveFocus`) per `show` of an output channel. */
  const outputShows = [];
  const workspaceFolders = [];

  const vscode = {
    Position,
    Range,
    Diagnostic,
    CompletionItem,
    CompletionItemKind: { Snippet: 27 },
    SnippetString,
    ThemeColor,
    Uri,
    EventEmitter,
    TreeItem,
    ThemeIcon,
    MarkdownString,
    TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
    ProgressLocation: { SourceControl: 1, Window: 10, Notification: 15 },
    ViewColumn: { Active: -1, Beside: -2, One: 1 },
    DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2, Hint: 3 },
    StatusBarAlignment: { Left: 1, Right: 2 },
    ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 },
    ExtensionMode: { Production: 1, Development: 2, Test: 3 },
    version: '1.91.0',

    env: {
      uriScheme: 'vscode',
      clipboard: {
        text: '',
        async writeText(text) {
          vscode.env.clipboard.text = text;
        },
      },
      /** Every URI opened with `openExternal`. */
      opened: [],
      async openExternal(uri) {
        vscode.env.opened.push(uri);
        return true;
      },
    },

    workspace: {
      isTrusted: true,
      workspaceFolders,
      getConfiguration: (section) => configuration.get(section),
      getWorkspaceFolder(uri) {
        return workspaceFolders.find(
          (folder) => uri.fsPath === folder.uri.fsPath || uri.fsPath.startsWith(folder.uri.fsPath + path.sep),
        );
      },
      textDocuments: [],
      /** Answers with `foundFiles`: Uris, or nothing. */
      foundFiles: [],
      async findFiles() {
        return vscode.workspace.foundFiles;
      },
      asRelativePath(pathOrUri) {
        const fsPath = typeof pathOrUri === 'string' ? pathOrUri : pathOrUri.fsPath;
        const folder = workspaceFolders.find((entry) => fsPath.startsWith(entry.uri.fsPath + path.sep));
        return folder ? path.relative(folder.uri.fsPath, fsPath).split(path.sep).join('/') : fsPath;
      },
      onDidSaveTextDocument,
      onDidCloseTextDocument,
      onDidGrantWorkspaceTrust,
      onDidChangeConfiguration,
    },

    window: {
      activeTextEditor: undefined,
      treeViews: [],
      webviewViewProviders: [],
      uriHandlers: [],
      createTreeView(id, options) {
        const view = {
          id,
          options,
          selection: [],
          visible: true,
          message: undefined,
          badge: undefined,
          description: undefined,
          onDidChangeVisibility: createEvent(),
          dispose() {},
        };
        vscode.window.treeViews.push(view);
        return view;
      },
      registerTreeDataProvider(id, provider) {
        vscode.window.treeViews.push({ id, provider, dispose() {} });
        return { dispose() {} };
      },
      registerWebviewViewProvider(id, provider) {
        vscode.window.webviewViewProviders.push({ id, provider });
        return { dispose() {} };
      },
      registerUriHandler(handler) {
        vscode.window.uriHandlers.push(handler);
        return { dispose() {} };
      },
      async withProgress(_options, task) {
        return task(
          { report() {} },
          { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) },
        );
      },
      async showTextDocument(uri, options) {
        vscode.window.shown = { uri, options };
      },
      onDidChangeActiveTextEditor,
      createStatusBarItem(id, alignment, priority) {
        const item = {
          id,
          alignment,
          priority,
          visible: false,
          disposed: false,
          show() {
            this.visible = true;
          },
          dispose() {
            this.disposed = true;
          },
        };
        statusBarItems.push(item);
        return item;
      },
      createOutputChannel(name) {
        return {
          name,
          appendLine: (line) => outputLines.push(line),
          show: (preserveFocus) => outputShows.push(preserveFocus),
          dispose() {},
        };
      },
      /** Answers with `nextChoice`, then resets it. */
      nextChoice: undefined,
      async showWarningMessage(message, ...items) {
        messages.push({ type: 'warning', message, items });
        const choice = vscode.window.nextChoice;
        vscode.window.nextChoice = undefined;
        return choice;
      },
      async showErrorMessage(message, ...items) {
        messages.push({ type: 'error', message, items });
        const choice = vscode.window.nextChoice;
        vscode.window.nextChoice = undefined;
        return choice;
      },
      async showInformationMessage(message, ...items) {
        messages.push({ type: 'information', message, items });
        return undefined;
      },
    },

    languages: {
      collections: [],
      onDidChangeDiagnostics: createEvent(),
      /** What `getDiagnostics()` answers: [Uri, Diagnostic[]] pairs. */
      diagnostics: [],
      getDiagnostics() {
        return vscode.languages.diagnostics;
      },
      /** `{ selector, provider, disposed }` per registered completion provider. */
      completionProviders: [],
      registerCompletionItemProvider(selector, provider) {
        const entry = { selector, provider, disposed: false };
        vscode.languages.completionProviders.push(entry);
        return {
          dispose() {
            entry.disposed = true;
          },
        };
      },
      createDiagnosticCollection(name) {
        const collection = createDiagnosticCollection(name);
        vscode.languages.collections.push(collection);
        return collection;
      },
    },

    authentication: {
      providers: [],
      registerAuthenticationProvider(id, label, provider) {
        vscode.authentication.providers.push({ id, label, provider });
        return { dispose() {} };
      },
      async getSession(id, scopes, options) {
        const entry = vscode.authentication.providers.find((candidate) => candidate.id === id);
        const sessions = await entry?.provider.getSessions(scopes);
        return sessions?.[0] ?? (options?.createIfNone ? entry?.provider.createSession(scopes) : undefined);
      },
    },

    commands: {
      registered: commands,
      executed: [],
      registerCommand(id, handler) {
        commands.set(id, handler);
        return { dispose: () => commands.delete(id) };
      },
      async getCommands() {
        return [...commands.keys()];
      },
      executeCommand(id, ...args) {
        vscode.commands.executed.push(id);
        const handler = commands.get(id);
        return Promise.resolve(handler?.(...args));
      },
    },

    // Test helpers, not part of the API.
    test: {
      configuration,
      /** An ExtensionContext with in-memory state and secrets. */
      createContext(extensionMode = 3) {
        const state = new Map();
        const secrets = new Map();
        const onDidChangeSecrets = createEvent();
        return {
          subscriptions: [],
          extensionMode,
          extensionUri: Uri.file(extensionRoot),
          extension: { id: 'avenx-js.avenx', packageJSON: require(path.join(extensionRoot, 'package.json')) },
          workspaceState: {
            get: (key) => state.get(key),
            update: async (key, value) => state.set(key, value),
          },
          secrets: {
            map: secrets,
            get: async (key) => secrets.get(key),
            store: async (key, value) => {
              secrets.set(key, value);
              onDidChangeSecrets.fire({ key });
            },
            delete: async (key) => {
              secrets.delete(key);
              onDidChangeSecrets.fire({ key });
            },
            onDidChange: onDidChangeSecrets,
          },
        };
      },
      messages,
      statusBarItems,
      outputLines,
      outputShows,
      /** Adds a workspace folder at `fsPath`. */
      addWorkspaceFolder(fsPath) {
        workspaceFolders.push({ uri: Uri.file(fsPath), name: path.basename(fsPath), index: workspaceFolders.length });
      },
      /** Fires `onDidChangeConfiguration` for the full keys given. */
      changeConfiguration(...keys) {
        return onDidChangeConfiguration.fire({
          affectsConfiguration: (section) => keys.some((key) => key === section || key.startsWith(`${section}.`)),
        });
      },
    },
  };

  return vscode;
}

/**
 * A fake text document.
 * @param {string} fsPath
 * @param {object} [options]
 */
function createDocument(fsPath, { languageId = 'avenx', text = '' } = {}) {
  const lines = text.split('\n');
  return {
    uri: Uri.file(fsPath),
    fileName: path.resolve(fsPath),
    languageId,
    lineCount: lines.length,
    lineAt: (line) => ({ text: lines[line] }),
  };
}

/**
 * Requires a file of the extension with `vscode` (and every other name in
 * `stubs`) replaced. Modules of the extension are loaded fresh each time, so
 * module-level state does not leak between tests.
 * @param {string} relativePath From the extension root, e.g. `src/settings.js`.
 * @param {Record<string, unknown>} stubs `{ vscode, 'vscode-languageclient/node': ... }`
 */
function load(relativePath, stubs) {
  const ownFile = (file) => file.startsWith(extensionRoot) && !file.includes(`${path.sep}node_modules${path.sep}`);

  for (const file of Object.keys(require.cache)) {
    if (ownFile(file) && !file.includes(`${path.sep}test${path.sep}`)) {
      delete require.cache[file];
    }
  }

  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (Object.prototype.hasOwnProperty.call(stubs, request)) {
      return stubs[request];
    }

    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    return require(path.join(extensionRoot, relativePath));
  } finally {
    Module._load = originalLoad;
  }
}

module.exports = {
  createDocument,
  createEvent,
  createVscodeStub,
  extensionRoot,
  load,
};
