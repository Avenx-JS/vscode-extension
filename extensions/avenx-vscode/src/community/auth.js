// Wire format: the community API names its fields in snake_case.
/* eslint camelcase: ["error", { properties: "never" }] */
const vscode = require('vscode');
const settings = require('../settings');
const { CLIENT_ID, authorizeUrl, createPkce, isHttpUrl, redirectUriFor, trimSlash } = require('./pkce');

const PROVIDER_ID = 'avenx-community';
const PROVIDER_LABEL = 'Avenx Community';
const SECRET_KEY = 'avenx.community.session';
/** How long the browser sign-in may take. */
const SIGN_IN_TIMEOUT_MS = 5 * 60 * 1000;
/** Refresh this long before the access token expires. */
const REFRESH_MARGIN_MS = 60 * 1000;

/**
 * @typedef {object} StoredSession
 * @property {string} apiUrl The API that issued the tokens.
 * @property {string} accessToken Access token (15 minutes).
 * @property {string} expiresAt Single-use refresh token.
 * @property {string} refreshToken Single-use refresh token.
 * @property {string} refreshTokenExpiresAt ISO time.
 * @property {{ id: string, username: string }} user The signed-in account.
 */

/** An error answer of the community API, with its status. */
class CommunityApiError extends Error {
  /**
   * @param {number} status
   * @param {string} message
   */
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * Signs in to the Avenx Community through the browser: the extension opens
 * the community's /authorize/vscode page with a PKCE challenge, the user signs
 * in and approves there, the browser hands a single-use code back through the
 * extension's URI handler, and the extension exchanges it, with the verifier
 * only it knows, for a session of its own. The password never passes through
 * VS Code. Tokens live in SecretStorage; the access token (15 minutes) is
 * refreshed when a session is asked for.
 * @implements {vscode.AuthenticationProvider}
 * @implements {vscode.UriHandler}
 */
class CommunityAuthProvider {
  /**
   * @param {vscode.ExtensionContext} context
   */
  constructor(context) {
    this.context = context;
    this.changed = new vscode.EventEmitter();
    this.onDidChangeSessions = this.changed.event;
    this.accountChanged = new vscode.EventEmitter();
    /** Fires with the signed-in username, or null. */
    this.onDidChangeAccount = this.accountChanged.event;
    /** @type {Map<string, { resolve: (code: string) => void, reject: (error: Error) => void }>} */
    this.pending = new Map();
    /** @type {Promise<StoredSession | null> | null} */
    this.refreshing = null;
    this.disposables = [
      this.changed,
      this.accountChanged,
      context.secrets.onDidChange((event) => {
        // Another window signed in or out.
        if (event.key === SECRET_KEY) {
          this.announce();
        }
      }),
    ];
  }

  /** @returns {string} The community web app. */
  webUrl() {
    return trimSlash(String(settings.get('community.url') ?? ''));
  }

  /** @returns {string} The community API. */
  apiUrl() {
    return trimSlash(String(settings.get('community.apiUrl') ?? ''));
  }

  /**
   * The community has no scopes: there is one session, whatever is asked.
   * @returns {Promise<vscode.AuthenticationSession[]>}
   */
  async getSessions() {
    const stored = await this.fresh();
    return stored ? [toSession(stored)] : [];
  }

  /**
   * Signs in through the browser.
   * @returns {Promise<vscode.AuthenticationSession>}
   */
  async createSession() {
    const webUrl = this.webUrl();
    const apiUrl = this.apiUrl();

    if (!isHttpUrl(webUrl) || !isHttpUrl(apiUrl)) {
      throw new Error('Set avenx.community.url and avenx.community.apiUrl to the community web app and API.');
    }

    const { verifier, challenge, state } = createPkce();
    const redirectUri = redirectUriFor(vscode.env.uriScheme, this.context.extension.id);
    const code = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: 'Signing in to the Avenx Community: finish in your browser…',
        cancellable: true,
      },
      async (_progress, token) => {
        const received = this.waitForCode(state, token);
        const opened = await vscode.env.openExternal(
          vscode.Uri.parse(authorizeUrl(webUrl, { redirectUri, state, challenge }), true),
        );
        if (!opened) {
          this.settle(state, new Error('The browser did not open.'));
        }
        return received;
      },
    );

    const tokens = await post(apiUrl, '/auth/app-token', {
      client_id: CLIENT_ID,
      redirect_uri: redirectUri,
      code,
      code_verifier: verifier,
    });
    const stored = { apiUrl, ...pickTokens(tokens) };
    await this.store(stored);
    const session = toSession(stored);
    this.changed.fire({ added: [session], removed: [], changed: [] });
    this.accountChanged.fire(stored.user.username);
    vscode.window.showInformationMessage(`Signed in to the Avenx Community as ${stored.user.username}.`);
    return session;
  }

  /**
   * Ends the one session, on the server too as far as it can be reached.
   */
  async removeSession() {
    const stored = await this.read();
    await this.context.secrets.delete(SECRET_KEY);

    if (stored) {
      try {
        await post(stored.apiUrl, '/auth/logout', undefined, stored.accessToken);
      } catch {
        // Expired or offline: the server's session ends with its tokens.
      }
      this.changed.fire({ added: [], removed: [toSession(stored)], changed: [] });
    }
    this.accountChanged.fire(null);
  }

  /**
   * The URI handler: `vscode://avenx-js.avenx/auth?code=…&state=…`.
   * @param {vscode.Uri} uri
   */
  handleUri(uri) {
    if (uri.path !== '/auth') {
      return;
    }
    const query = new URLSearchParams(uri.query);
    const state = query.get('state') ?? '';
    const code = query.get('code');
    const error = query.get('error');

    if (!this.pending.has(state)) {
      vscode.window.showWarningMessage(
        'This Avenx Community sign-in was not started in this window, or it has expired. Sign in again.',
      );
      return;
    }

    this.settle(state, code ? code : new Error(error ? `Sign-in failed: ${error}` : 'Sign-in returned no code.'));
  }

  /**
   * @param {string} state
   * @param {vscode.CancellationToken} token
   * @returns {Promise<string>}
   */
  waitForCode(state, token) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.settle(state, new Error('Sign-in timed out.')), SIGN_IN_TIMEOUT_MS);
      const cancel = token.onCancellationRequested(() => this.settle(state, new Error('Sign-in cancelled.')));
      this.pending.set(state, {
        resolve: (code) => {
          clearTimeout(timer);
          cancel.dispose();
          resolve(code);
        },
        reject: (error) => {
          clearTimeout(timer);
          cancel.dispose();
          reject(error);
        },
      });
    });
  }

  /**
   * @param {string} state
   * @param {string | Error} outcome
   */
  settle(state, outcome) {
    const waiter = this.pending.get(state);
    if (!waiter) {
      return;
    }
    this.pending.delete(state);
    if (outcome instanceof Error) {
      waiter.reject(outcome);
    } else {
      waiter.resolve(outcome);
    }
  }

  /** @returns {Promise<StoredSession | null>} */
  async read() {
    const raw = await this.context.secrets.get(SECRET_KEY);
    if (!raw) {
      return null;
    }
    try {
      const stored = JSON.parse(raw);
      return stored && typeof stored.accessToken === 'string' && stored.user ? stored : null;
    } catch {
      return null;
    }
  }

  /** @param {StoredSession} stored */
  store(stored) {
    return this.context.secrets.store(SECRET_KEY, JSON.stringify(stored));
  }

  /**
   * The stored session with a valid access token, refreshed if it is about to
   * expire. A refused refresh signs out.
   * @returns {Promise<StoredSession | null>}
   */
  async fresh() {
    const stored = await this.read();
    if (!stored || Date.parse(stored.expiresAt) - Date.now() > REFRESH_MARGIN_MS) {
      return stored;
    }
    // One refresh at a time: refresh tokens are single-use.
    this.refreshing ??= this.refresh(stored).finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  /**
   * @param {StoredSession} stored
   * @returns {Promise<StoredSession | null>}
   */
  async refresh(stored) {
    try {
      const tokens = await post(stored.apiUrl, '/auth/refresh', { refreshToken: stored.refreshToken });
      const next = { apiUrl: stored.apiUrl, ...pickTokens(tokens) };
      await this.store(next);
      this.changed.fire({ added: [], removed: [], changed: [toSession(next)] });
      return next;
    } catch (error) {
      if (error instanceof CommunityApiError && (error.status === 401 || error.status === 400)) {
        await this.context.secrets.delete(SECRET_KEY);
        this.changed.fire({ added: [], removed: [toSession(stored)], changed: [] });
        this.accountChanged.fire(null);
        return null;
      }
      // Offline: keep the session, the next request tries again.
      return stored;
    }
  }

  /** Tells the account view who is signed in. */
  async announce() {
    const stored = await this.read();
    this.accountChanged.fire(stored?.user.username ?? null);
  }

  /** Fails pending sign-ins and stops listening. */
  dispose() {
    for (const state of [...this.pending.keys()]) {
      this.settle(state, new Error('VS Code is closing.'));
    }
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }
}

/**
 * @param {StoredSession} stored
 * @returns {vscode.AuthenticationSession}
 */
function toSession(stored) {
  return {
    id: stored.user.id,
    accessToken: stored.accessToken,
    account: { id: stored.user.id, label: stored.user.username },
    scopes: [],
  };
}

/**
 * @param {any} tokens A response of /auth/app-token or /auth/refresh.
 * @returns {Omit<StoredSession, 'apiUrl'>}
 */
function pickTokens(tokens) {
  if (!tokens || typeof tokens.accessToken !== 'string' || typeof tokens.refreshToken !== 'string' || !tokens.user) {
    throw new Error('The community answered without tokens.');
  }
  return {
    accessToken: tokens.accessToken,
    expiresAt: tokens.expiresAt,
    refreshToken: tokens.refreshToken,
    refreshTokenExpiresAt: tokens.refreshTokenExpiresAt,
    user: { id: String(tokens.user.id), username: String(tokens.user.username) },
  };
}

/**
 * @param {string} apiUrl
 * @param {string} path
 * @param {unknown} body
 * @param {string} [accessToken]
 * @returns {Promise<any>}
 */
async function post(apiUrl, path, body, accessToken) {
  let response;
  try {
    response = await fetch(`${apiUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    throw new Error(
      `The Avenx Community (${apiUrl}) cannot be reached: ${error instanceof Error ? error.message : error}`,
      { cause: error },
    );
  }

  if (!response.ok) {
    let message = `The Avenx Community answered ${response.status}.`;
    try {
      const payload = /** @type {any} */ (await response.json());
      if (payload?.message) {
        message = Array.isArray(payload.message) ? payload.message.join(' ') : String(payload.message);
      }
    } catch {
      // Not JSON.
    }
    throw new CommunityApiError(response.status, message);
  }

  return response.status === 204 ? undefined : response.json();
}

/**
 * The "Community" view: the account, or a sign-in button (viewsWelcome)
 * while signed out.
 * @implements {vscode.TreeDataProvider<vscode.TreeItem>}
 */
class AccountView {
  /**
   * @param {CommunityAuthProvider} auth
   */
  constructor(auth) {
    this.auth = auth;
    /** @type {string | null} */
    this.username = null;
    this.changed = new vscode.EventEmitter();
    this.onDidChangeTreeData = this.changed.event;
  }

  /** @param {string | null} username */
  setAccount(username) {
    this.username = username;
    vscode.commands.executeCommand('setContext', 'avenx.community.signedIn', username !== null);
    this.changed.fire(undefined);
  }

  /**
   * @returns {vscode.TreeItem[]} The account and its actions, none while signed out.
   */
  getChildren() {
    if (!this.username) {
      return [];
    }
    const account = new vscode.TreeItem(this.username);
    account.description = 'signed in';
    account.iconPath = new vscode.ThemeIcon('account');
    account.tooltip = `Signed in to the Avenx Community (${this.auth.apiUrl()})`;

    const open = new vscode.TreeItem('Open the community');
    open.iconPath = new vscode.ThemeIcon('link-external');
    open.command = { command: 'avenx.community.open', title: 'Open the community' };

    const signOut = new vscode.TreeItem('Sign out');
    signOut.iconPath = new vscode.ThemeIcon('sign-out');
    signOut.command = { command: 'avenx.community.signOut', title: 'Sign out' };

    return [account, open, signOut];
  }

  /** @param {vscode.TreeItem} item */
  getTreeItem(item) {
    return item;
  }

  /** Stops the change events. */
  dispose() {
    this.changed.dispose();
  }
}

/**
 * @param {vscode.ExtensionContext} context
 * @returns {CommunityAuthProvider}
 */
function registerCommunity(context) {
  const auth = new CommunityAuthProvider(context);
  const account = new AccountView(auth);

  context.subscriptions.push(
    auth,
    account,
    vscode.authentication.registerAuthenticationProvider(PROVIDER_ID, PROVIDER_LABEL, auth, {
      supportsMultipleAccounts: false,
    }),
    vscode.window.registerUriHandler(auth),
    vscode.window.registerTreeDataProvider('avenx.community', account),
    auth.onDidChangeAccount((username) => account.setAccount(username)),
    vscode.commands.registerCommand('avenx.community.signIn', async () => {
      try {
        await vscode.authentication.getSession(PROVIDER_ID, [], { createIfNone: true });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!/cancel/i.test(message)) {
          vscode.window.showErrorMessage(`Avenx Community sign-in failed: ${message}`);
        }
      }
    }),
    vscode.commands.registerCommand('avenx.community.signOut', async () => {
      const sessions = await auth.getSessions();
      if (sessions.length > 0) {
        await auth.removeSession();
      }
    }),
    vscode.commands.registerCommand('avenx.community.open', () =>
      vscode.env.openExternal(vscode.Uri.parse(auth.webUrl() || 'https://avenx-js.com')),
    ),
  );

  auth.announce();
  return auth;
}

module.exports = {
  CommunityAuthProvider,
  PROVIDER_ID,
  registerCommunity,
};
