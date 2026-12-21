const { contributes } = require('../package.json');

/**
 * Which files are Avenx files: the one place the extension decides it.
 *
 * - Components, pages and their stylesheets use the `avenx` language; their
 *   file extensions are those of the language in package.json
 *   (`contributes.languages`).
 * - App files, bridges and guards are plain JavaScript modules and keep the
 *   `javascript` language, so VS Code's TypeScript features work in them.
 *   The server gets them too, for Avenx diagnostics and navigation; the
 *   client drops the server's answers that TypeScript gives (see
 *   `MODULE_FILTERED_MIDDLEWARE` in client.js).
 * - `avenx.config.json` keeps the `json` language and goes to the server.
 *
 * The rest of the extension goes by the language id and these suffixes.
 */

const LANGUAGE_ID = 'avenx';
const MODULE_LANGUAGE_ID = 'javascript';
const CONFIG_FILE = 'avenx.config.json';

/** `.component.js`, `.page.js`, … from package.json. */
const FILE_EXTENSIONS = Object.freeze([
  ...contributes.languages.find((language) => language.id === LANGUAGE_ID).extensions,
]);

/** Avenx JavaScript modules: they stay `javascript`, the server reads them. */
const MODULE_EXTENSIONS = Object.freeze(['.app.js', '.bridge.js', '.guard.js']);

/** `**\/*.{app,bridge,guard}.js` */
const MODULE_PATTERN = `**/*.{${MODULE_EXTENSIONS.map((extension) => extension.slice(1, -'.js'.length)).join(',')}}.js`;

/** The documents the language server gets. */
const DOCUMENT_SELECTOR = Object.freeze([
  { scheme: 'file', language: LANGUAGE_ID },
  { scheme: 'untitled', language: LANGUAGE_ID },
  { scheme: 'file', language: MODULE_LANGUAGE_ID, pattern: MODULE_PATTERN },
  { scheme: 'file', language: 'json', pattern: `**/${CONFIG_FILE}` },
]);

/**
 * What package.json `activationEvents` must be (a unit test checks it): an
 * Avenx file is opened, or the workspace is an Avenx project.
 */
const ACTIVATION_EVENTS = Object.freeze([
  `onLanguage:${LANGUAGE_ID}`,
  `workspaceContains:**/${CONFIG_FILE}`,
  // The browser hands the community sign-in code back through the URI handler.
  'onUri',
  'onAuthenticationRequest:avenx-community',
]);

/**
 * @typedef {{ languageId: string, fileName: string, uri: { scheme: string } }} DocumentLike
 */

/**
 * @param {DocumentLike} document
 * @returns {boolean} Whether the document is one the server gets (see DOCUMENT_SELECTOR).
 */
function isAvenxDocument(document) {
  if (document.uri.scheme === 'output') {
    return false;
  }

  return (
    document.languageId === LANGUAGE_ID ||
    isModuleDocument(document) ||
    (document.languageId === 'json' && isConfigFile(document.fileName))
  );
}

/**
 * @param {DocumentLike} document
 * @returns {boolean} Whether it is an app file, bridge or guard in the `javascript` language.
 */
function isModuleDocument(document) {
  return (
    document.uri.scheme === 'file' &&
    document.languageId === MODULE_LANGUAGE_ID &&
    MODULE_EXTENSIONS.some((extension) => document.fileName.endsWith(extension))
  );
}

/**
 * By file name only, whatever language the editor gives the file: whether
 * `avenx check` reports on it.
 * @param {string} fileName
 */
function hasAvenxExtension(fileName) {
  return [...FILE_EXTENSIONS, ...MODULE_EXTENSIONS].some((extension) => fileName.endsWith(extension));
}

/** @param {string} fileName */
function isConfigFile(fileName) {
  return fileName === CONFIG_FILE || fileName.endsWith(`/${CONFIG_FILE}`) || fileName.endsWith(`\\${CONFIG_FILE}`);
}

module.exports = {
  ACTIVATION_EVENTS,
  CONFIG_FILE,
  DOCUMENT_SELECTOR,
  FILE_EXTENSIONS,
  LANGUAGE_ID,
  MODULE_EXTENSIONS,
  MODULE_LANGUAGE_ID,
  MODULE_PATTERN,
  hasAvenxExtension,
  isAvenxDocument,
  isModuleDocument,
};
