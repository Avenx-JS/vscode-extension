// The community API names its fields in snake_case.
/* eslint camelcase: ["error", { properties: "never" }] */
const assert = require('assert');
const crypto = require('crypto');
const { describe, it, beforeEach, afterEach } = require('node:test');
const { createVscodeStub, load } = require('./vscodeStub');
const pkce = require('../../src/community/pkce');

const flush = () => new Promise(setImmediate);

describe('community: PKCE and URLs', () => {
  it('creates a verifier whose S256 challenge the server can check', () => {
    const { verifier, challenge, state } = pkce.createPkce();
    assert.match(verifier, /^[A-Za-z0-9_-]{43}$/);
    assert.match(challenge, /^[A-Za-z0-9_-]{43}$/);
    assert.ok(state.length >= 16);
    assert.strictEqual(challenge, crypto.createHash('sha256').update(verifier).digest('base64url'));
  });

  it('builds the redirect from the editor scheme and the extension id', () => {
    assert.strictEqual(pkce.redirectUriFor('vscode', 'avenx-js.avenx'), 'vscode://avenx-js.avenx/auth');
    assert.strictEqual(pkce.redirectUriFor('cursor', 'Avenx-JS.avenx'), 'cursor://avenx-js.avenx/auth');
  });

  it('opens the authorize page with every parameter', () => {
    const url = new URL(
      pkce.authorizeUrl('http://localhost:4200/', {
        redirectUri: 'vscode://avenx-js.avenx/auth',
        state: 's',
        challenge: 'c',
      }),
    );
    assert.strictEqual(url.pathname, '/authorize/vscode');
    assert.deepStrictEqual(Object.fromEntries(url.searchParams), {
      client_id: 'avenx-vscode',
      redirect_uri: 'vscode://avenx-js.avenx/auth',
      state: 's',
      code_challenge: 'c',
      code_challenge_method: 'S256',
    });
  });

  it('accepts only http(s) URLs without credentials', () => {
    assert.ok(pkce.isHttpUrl('https://community.example'));
    assert.ok(!pkce.isHttpUrl('file:///etc/passwd'));
    assert.ok(!pkce.isHttpUrl('https://user:pw@community.example'));
    assert.ok(!pkce.isHttpUrl(''));
  });
});

describe('community: CommunityAuthProvider', () => {
  let vscode;
  let auth;
  let context;
  let requests;
  let answers;
  const originalFetch = globalThis.fetch;

  const tokens = (suffix, expiresInMs = 15 * 60 * 1000) => ({
    accessToken: `access-${suffix}`,
    tokenType: 'Bearer',
    expiresAt: new Date(Date.now() + expiresInMs).toISOString(),
    refreshToken: `refresh-${suffix}`,
    refreshTokenExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    user: { id: 'u-1', username: 'nathan' },
  });

  beforeEach(() => {
    vscode = createVscodeStub();
    context = vscode.test.createContext();
    const { registerCommunity } = load('src/community/auth.js', { vscode });
    auth = registerCommunity(context);
    requests = [];
    answers = [];
    globalThis.fetch = /** @type {any} */ (
      async (url, init) => {
        requests.push({ url, body: init.body ? JSON.parse(String(init.body)) : undefined, headers: init.headers });
        const next = answers.shift() ?? { status: 204 };
        return {
          ok: next.status < 300,
          status: next.status,
          json: async () => next.body,
        };
      }
    );
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    auth.dispose();
  });

  /** Signs in: opens the browser, then the browser calls back with `query`. */
  async function signIn(callback = (state) => `code=the-code&state=${state}`) {
    const session = auth.createSession([]);
    await flush();
    const opened = new URL(vscode.env.opened.at(-1).toString());
    const state = opened.searchParams.get('state');
    auth.handleUri({ path: '/auth', query: callback(state) });
    return { session: await session, opened };
  }

  it('signs in through the browser and exchanges the code with the verifier', async () => {
    answers.push({ status: 200, body: tokens('1') });
    const { session, opened } = await signIn();

    assert.strictEqual(opened.origin + opened.pathname, 'http://localhost:4200/authorize/vscode');
    assert.strictEqual(requests[0].url, 'http://localhost:3000/auth/app-token');
    const { code_verifier: verifier, ...rest } = requests[0].body;
    assert.deepStrictEqual(rest, {
      client_id: 'avenx-vscode',
      redirect_uri: 'vscode://avenx-js.avenx/auth',
      code: 'the-code',
    });
    assert.strictEqual(pkce.challengeOf(verifier), opened.searchParams.get('code_challenge'));
    assert.deepStrictEqual(session.account, { id: 'u-1', label: 'nathan' });
    assert.ok(context.secrets.map.has('avenx.community.session'));
    assert.deepStrictEqual(await auth.getSessions(), [session]);
  });

  it('ignores a callback with another state and keeps waiting', async () => {
    answers.push({ status: 200, body: tokens('1') });
    const pending = auth.createSession([]);
    await flush();
    auth.handleUri({ path: '/auth', query: 'code=stolen&state=other' });
    assert.strictEqual(requests.length, 0);
    assert.match(vscode.test.messages.at(-1).message, /not started in this window/);
    const state = new URL(vscode.env.opened.at(-1).toString()).searchParams.get('state');
    auth.handleUri({ path: '/auth', query: `code=right&state=${state}` });
    await pending;
    assert.strictEqual(requests[0].body.code, 'right');
  });

  it('fails when the browser reports an error', async () => {
    await assert.rejects(
      signIn((state) => `error=access_denied&state=${state}`),
      /access_denied/,
    );
    assert.strictEqual(requests.length, 0);
  });

  it('refreshes an access token about to expire, once for parallel callers', async () => {
    answers.push({ status: 200, body: tokens('1', 1000) });
    await signIn();
    answers.push({ status: 200, body: tokens('2') });
    const [a, b] = await Promise.all([auth.getSessions(), auth.getSessions()]);
    assert.strictEqual(requests.filter((request) => request.url.endsWith('/auth/refresh')).length, 1);
    assert.deepStrictEqual(requests[1].body, { refreshToken: 'refresh-1' });
    assert.strictEqual(a[0].accessToken, 'access-2');
    assert.strictEqual(b[0].accessToken, 'access-2');
  });

  it('signs out when the refresh token is refused', async () => {
    answers.push({ status: 200, body: tokens('1', 1000) });
    await signIn();
    answers.push({ status: 401, body: { message: 'Invalid refresh token' } });
    assert.deepStrictEqual(await auth.getSessions(), []);
    assert.ok(!context.secrets.map.has('avenx.community.session'));
  });

  it('logs out on the server and forgets the tokens', async () => {
    answers.push({ status: 200, body: tokens('1') });
    await signIn();
    await vscode.commands.executeCommand('avenx.community.signOut');
    const logout = requests.at(-1);
    assert.strictEqual(logout.url, 'http://localhost:3000/auth/logout');
    assert.strictEqual(logout.headers.Authorization, 'Bearer access-1');
    assert.deepStrictEqual(await auth.getSessions(), []);
  });
});
