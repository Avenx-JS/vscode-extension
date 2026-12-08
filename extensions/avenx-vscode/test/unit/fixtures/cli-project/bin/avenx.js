// A stand-in for the project's `avenx` CLI, found by getAvenxCliPath as
// bin/avenx.js. AVENX_STUB_LOG: file to append one line per run to.
// AVENX_STUB_OUTPUT: file to print. AVENX_STUB_DELAY: ms to wait first.
const fs = require('fs');

if (process.env.AVENX_STUB_LOG) {
  fs.appendFileSync(process.env.AVENX_STUB_LOG, `${process.pid} ${process.argv.slice(2).join(' ')}\n`);
}

setTimeout(
  () => {
    if (process.env.AVENX_STUB_OUTPUT) {
      process.stdout.write(fs.readFileSync(process.env.AVENX_STUB_OUTPUT, 'utf8'));
    }
  },
  Number(process.env.AVENX_STUB_DELAY) || 0,
);
