// The `--extensionTestsPath` of every smoke suite; runs inside the VS Code
// extension host. Runs the suite named by AVENX_SMOKE_SUITE and, once it has
// passed, writes AVENX_SMOKE_PASSED: the exit code of VS Code alone does not
// tell a failed suite from a VS Code that crashed while it was closing.
const fs = require('fs');
const path = require('path');

async function run() {
  const { run: runSuite } = require(path.join(__dirname, `${process.env.AVENX_SMOKE_SUITE}.suite.js`));
  await runSuite();
  fs.writeFileSync(process.env.AVENX_SMOKE_PASSED, '');
}

module.exports = { run };
