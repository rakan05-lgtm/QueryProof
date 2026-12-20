'use strict';
// Run from a checkout or the extracted download. Test runs never publish the app.
const { spawnSync } = require('node:child_process');
const { resolve } = require('node:path');
const cwd = resolve(__dirname, '..');
const node = process.execPath;
const python = process.env.PYTHON || (process.platform === 'win32' ? 'py' : 'python3');
const run = (program, ...args) => {
  console.log('\n' + [program === node ? 'node' : program, ...args].join(' '));
  const result = spawnSync(program, args, {
    cwd,
    stdio: 'inherit',
    env: { ...process.env, PYTHON: python },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
};
for (const file of ['app', 'lab-ui', 'engine', 'lab', 'worker', 'examples', 'more', 'icons']) {
  run(node, '--check', 'dist/' + file + '.js');
}
for (const suite of ['verify', 'proof-review']) run(node, 'tests/' + suite + '.cjs', '--native');
for (const suite of ['lab', 'runner-review', 'ui-review', 'site-review'])
  run(node, 'tests/' + suite + '.cjs');
run(python, '-E', 'tests/package_review.py');
console.log('\nAll seven suites passed. Browser checks are documented in dist/QA.md.');
