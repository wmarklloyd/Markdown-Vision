'use strict';

// Runs electron-edit-journal.cjs, which needs a real IndexedDB.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const tempRoot = path.resolve(os.tmpdir()) + path.sep;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-edit-journal-'));
if (!path.resolve(dir).startsWith(tempRoot)) throw new Error('Temporary directory is outside system temp');
try {
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'mv-journal-proof', version: '1.0.0', main: 'main.cjs' }));
  fs.writeFileSync(path.join(dir, 'main.cjs'), `require(${JSON.stringify(path.resolve(__dirname, 'electron-edit-journal.cjs'))});\n`);
  const result = spawnSync(require('electron'), [dir, '--no-sandbox', '--disable-gpu'], {
    cwd: dir, env: { ...process.env, MV_IDB_PROOF_DIR: dir }, stdio: 'inherit', windowsHide: true, timeout: 300_000,
  });
  const errorPath = path.join(dir, 'proof-error.txt');
  if (fs.existsSync(errorPath)) throw new Error(fs.readFileSync(errorPath, 'utf8'));
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Electron test exited with ${result.status ?? result.signal}`);
  const proof = JSON.parse(fs.readFileSync(path.join(dir, 'proof-result.json'), 'utf8'));
  if (proof.rounds !== 12 || proof.recovered !== 24 || !proof.checkouts || !proof.multi) {
    throw new Error(`The journal proof was incomplete: ${JSON.stringify(proof)}`);
  }
  console.log(JSON.stringify(proof));
  console.log('Edit journal checks passed.');
} finally {
  if (!path.resolve(dir).startsWith(tempRoot)) throw new Error('Refusing to remove a directory outside system temp');
  fs.rmSync(dir, { recursive: true, force: true });
}
