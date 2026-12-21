#!/usr/bin/env node
// A stand-in for a project's `avenx` CLI, copied into the workspace of the
// fallback and restricted smoke suites (bin/avenx.js, or
// node_modules/avenx-core/bin/avenx.js). Each run is logged to
// .avenx-stub-cli.log in the project; `check --json` reports the undeclared
// `{{ missing }}` of the fixture component in the format of `avenx check --json`.
const fs = require('fs');
const path = require('path');

fs.appendFileSync(path.join(process.cwd(), '.avenx-stub-cli.log'), `${process.argv.slice(2).join(' ')}\n`);

if (process.argv[2] === 'check' && process.argv.includes('--json')) {
  const report = {
    diagnostics: [
      {
        file: 'src/components/card.component.js',
        line: 4,
        column: 9,
        length: 7,
        severity: 'error',
        code: 'AVX_STUB',
        message: '"missing" is not declared (reported by the stub avenx CLI).',
      },
    ],
  };
  process.stdout.write(JSON.stringify(report));
}

if (process.argv[2] === 'atlas' && process.argv.includes('--json')) {
  const model = {
    atlasVersion: 1,
    summary: { nodes: 1, edges: 0, unresolved: 0, counts: { component: 1 } },
    nodes: [{ id: 'component:Card', kind: 'component', name: 'Card', file: 'src/components/card.component.js' }],
    edges: [],
    unresolved: [],
  };
  // Like the real CLI, a compiler warning may come first.
  process.stdout.write(`[AVX_W00] a warning before the model\n${JSON.stringify(model)}`);
}
