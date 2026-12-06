#!/usr/bin/env node
/**
 * Release checks of .github/workflows/release.yml (see "Releasing" in the
 * README). Run before anything is published:
 *
 *   node scripts/release.js check v0.2.0 [--github-output] [--notes <file>]
 *
 * Fails unless the tag names the version in package.json, CHANGELOG.md has a
 * section for it and the compatibility matrix in README.md has a row for it
 * that names the pinned server version (`avenx.languageServer` in
 * package.json). The VS Code Marketplace takes only major.minor.patch, so
 * pre-releases are told apart by an odd minor version (0.3.x), as VS Code
 * recommends; a release (even minor) must not pin a server pre-release.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const RELEASE_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const SERVER_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/;

/**
 * The extension version a release tag names.
 * @param {string} tag `v0.2.0`.
 * @returns {string | null} Null unless the tag is `v` + major.minor.patch.
 */
function versionOfTag(tag) {
  const match = /^v(.+)$/.exec(tag || '');
  return match && RELEASE_VERSION.test(match[1]) ? match[1] : null;
}

/**
 * Whether a version is a VS Code pre-release: an odd minor version.
 * @param {string} version
 * @returns {boolean}
 */
function isPreRelease(version) {
  return Number(version.split('.')[1]) % 2 === 1;
}

/**
 * The body of the `## [version]` section of a Keep-a-Changelog file, without
 * the link definitions at the end of the file.
 * @param {string} changelog
 * @param {string} version
 * @returns {string | null}
 */
function changelogSection(changelog, version) {
  const lines = changelog.split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith(`## [${version}]`));
  if (start < 0) {
    return null;
  }
  const end = lines.findIndex((line, index) => index > start && /^## /.test(line));
  return lines
    .slice(start + 1, end < 0 ? undefined : end)
    .filter((line) => !/^\[[^\]]+\]:\s/.test(line))
    .join('\n')
    .trim();
}

/**
 * The rows of the table under `## Compatibility`, by the first cell.
 * @param {string} readme
 * @returns {Map<string, string[]>} Cells without backticks.
 */
function compatibilityMatrix(readme) {
  const rows = new Map();
  const lines = readme.split(/\r?\n/);
  const heading = lines.findIndex((line) => /^## Compatibility\b/.test(line));
  if (heading < 0) {
    return rows;
  }
  for (const line of lines.slice(heading + 1)) {
    if (/^## /.test(line)) {
      break;
    }
    if (!line.startsWith('|') || /^\|\s*-/.test(line)) {
      continue;
    }
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim().replace(/`/g, ''));
    rows.set(cells[0], cells.slice(1));
  }
  return rows;
}

/**
 * Checks that a tag can be released.
 * @param {{ tag: string, packageVersion: string, serverVersion: string, changelog: string, readme: string }} input
 * @returns {{ version: string | null, serverVersion: string, preRelease: boolean, notes: string | null, problems: string[] }}
 */
function checkRelease({ tag, packageVersion, serverVersion, changelog, readme }) {
  const problems = [];
  const version = versionOfTag(tag);
  if (!version) {
    problems.push(
      `The tag "${tag}" is not "v" followed by major.minor.patch (v0.2.0). The Marketplace takes no ` +
        'pre-release suffix: a pre-release is a version with an odd minor (v0.3.0).',
    );
    return { version, serverVersion, preRelease: false, notes: null, problems };
  }
  const preRelease = isPreRelease(version);
  if (version !== packageVersion) {
    problems.push(
      `The tag names ${version}, package.json has ${packageVersion}. ` +
        `Bump it first: npm version ${version} --no-git-tag-version`,
    );
  }
  if (!SERVER_VERSION.test(serverVersion || '')) {
    problems.push(
      `package.json pins no server version: "avenx": { "languageServer": "<exact version>" } (got "${serverVersion}").`,
    );
  } else if (!preRelease && serverVersion.includes('-')) {
    problems.push(
      `${version} is a release (even minor), but pins the server pre-release ${serverVersion}. ` +
        'Pin a released server, or release the extension as a pre-release (odd minor).',
    );
  }
  const notes = changelogSection(changelog, version);
  if (notes === null) {
    problems.push(`CHANGELOG.md has no "## [${version}]" section.`);
  } else if (!notes) {
    problems.push(`The "## [${version}]" section of CHANGELOG.md is empty.`);
  }
  const row = compatibilityMatrix(readme).get(version);
  if (!row) {
    problems.push(`The compatibility matrix in README.md has no row for ${version}.`);
  } else if (row[0] !== serverVersion) {
    problems.push(
      `The compatibility matrix in README.md gives the server ${row[0]} for ${version}, ` +
        `package.json pins ${serverVersion}.`,
    );
  }
  return { version, serverVersion, preRelease, notes, problems };
}

/** Reads the files `checkRelease` needs. */
function readExtension(root = ROOT) {
  const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
  const pkg = JSON.parse(read('package.json'));
  return {
    packageVersion: pkg.version,
    serverVersion: pkg.avenx && pkg.avenx.languageServer,
    changelog: read('CHANGELOG.md'),
    readme: read('README.md'),
  };
}

function main(argv) {
  const [command, tag, ...options] = argv;
  if (command !== 'check' || !tag) {
    console.error('Usage: node scripts/release.js check <tag> [--github-output] [--notes <file>]');
    return 2;
  }
  const result = checkRelease({ tag, ...readExtension() });
  if (result.problems.length) {
    for (const problem of result.problems) {
      console.error(`::error::${problem}`);
    }
    return 1;
  }
  console.log(
    `Releasing the extension ${result.version}${result.preRelease ? ' as a pre-release' : ''} ` +
      `with avenx-language-server ${result.serverVersion}.`,
  );
  if (options.includes('--github-output')) {
    fs.appendFileSync(
      process.env.GITHUB_OUTPUT,
      `version=${result.version}\nserver-version=${result.serverVersion}\npre-release=${result.preRelease}\n`,
    );
  }
  const notesIndex = options.indexOf('--notes');
  if (notesIndex >= 0) {
    fs.writeFileSync(options[notesIndex + 1], `${result.notes}\n`);
  }
  return 0;
}

module.exports = { versionOfTag, isPreRelease, changelogSection, compatibilityMatrix, checkRelease, readExtension };

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}
