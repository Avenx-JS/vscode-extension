const { contributes } = require('../package.json');

/**
 * Which files are Avenx files: the one place the extension decides it. The
 * file extensions are those of the `avenx` language in package.json
 * (`contributes.languages`); the rest of the extension goes by the language
 * id, so a file is an Avenx file in the editor exactly when VS Code gives it
 * the `avenx` language. `avenx.config.json` keeps the `json` language but is
 * sent to the server too.
 */

const LANGUAGE_ID = 'avenx';
const CONFIG_FILE = 'avenx.config.json';

/** `.component.js`, `.page.js`, … from package.json. */
const FILE_EXTENSIONS = Object.freeze([
  ...contributes.languages.find((language) => language.id === LANGUAGE_ID).extensions,
]);

/** The documents the language server gets. */
const DOCUMENT_SELECTOR = Object.freeze([
  { scheme: 'file', language: LANGUAGE_ID },
  { scheme: 'untitled', language: LANGUAGE_ID },
  { scheme: 'file', language: 'json', pattern: `**/${CONFIG_FILE}` },
]);

/**
 * What package.json `activationEvents` must be (a unit test checks it): an
 * Avenx file is opened, or the workspace is an Avenx project.
 */
const ACTIVATION_EVENTS = Object.freeze([`onLanguage:${LANGUAGE_ID}`, `workspaceContains:**/${CONFIG_FILE}`]);

/**
 * @param {{ languageId: string, fileName: string, uri: { scheme: string } }} document
 * @returns {boolean} Whether the document is one the server gets (see DOCUMENT_SELECTOR).
 */
function isAvenxDocument(document) {
  if (document.uri.scheme === 'output') {
    return false;
  }

  return document.languageId === LANGUAGE_ID || (document.languageId === 'json' && isConfigFile(document.fileName));
}

/**
 * By file name only, whatever language the editor gives the file: whether
 * `avenx check` reports on it.
 * @param {string} fileName
 */
function hasAvenxExtension(fileName) {
  return FILE_EXTENSIONS.some((extension) => fileName.endsWith(extension));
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
  hasAvenxExtension,
  isAvenxDocument,
};
