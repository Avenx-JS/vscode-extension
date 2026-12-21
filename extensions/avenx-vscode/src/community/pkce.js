// Wire format: the community API names its fields in snake_case.
/* eslint camelcase: ["error", { properties: "never" }] */
// PKCE (RFC 7636) and the sign-in URLs of the browser flow. No `vscode`
// here, so it is tested under plain Node.
const crypto = require('crypto');

const CLIENT_ID = 'avenx-vscode';

/** @returns {{ verifier: string, challenge: string, state: string }} */
function createPkce() {
  const verifier = crypto.randomBytes(32).toString('base64url');

  return { verifier, challenge: challengeOf(verifier), state: crypto.randomBytes(16).toString('base64url') };
}

/**
 * @param {string} verifier
 * @returns {string} base64url(SHA-256(verifier)), the S256 challenge.
 */
function challengeOf(verifier) {
  return crypto.createHash('sha256').update(verifier).digest('base64url');
}

/**
 * @param {string} scheme `vscode.env.uriScheme`: vscode, vscode-insiders, cursor, …
 * @param {string} extensionId `publisher.name`.
 * @returns {string} Where the browser hands the code back.
 */
function redirectUriFor(scheme, extensionId) {
  return `${scheme}://${extensionId.toLowerCase()}/auth`;
}

/**
 * @param {string} webUrl The community web app.
 * @param {{ redirectUri: string, state: string, challenge: string }} request
 * @returns {string} The page that signs the user in and asks for approval.
 */
function authorizeUrl(webUrl, { redirectUri, state, challenge }) {
  const query = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: redirectUri,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });

  return `${trimSlash(webUrl)}/authorize/vscode?${query}`;
}

/**
 * @param {string} url
 * @returns {string}
 */
function trimSlash(url) {
  return url.replace(/\/+$/, '');
}

/**
 * @param {string} value
 * @returns {boolean} Whether it is an http(s) URL without credentials.
 */
function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password;
  } catch {
    return false;
  }
}

module.exports = {
  CLIENT_ID,
  authorizeUrl,
  challengeOf,
  createPkce,
  isHttpUrl,
  redirectUriFor,
  trimSlash,
};
