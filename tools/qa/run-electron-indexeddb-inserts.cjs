'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const tempRoot = path.resolve(os.tmpdir()) + path.sep;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-idb-inserts-'));
if (!path.resolve(dir).startsWith(tempRoot)) throw new Error('Temporary directory is outside system temp');
try {
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'mv-idb-proof', version: '1.0.0', main: 'main.cjs' }));
  const benchmark = Boolean(process.env.MV_IDB_BENCHMARK_MIB);
  const entry = benchmark ? 'electron-benchmark-indexeddb-inserts.cjs' : 'electron-indexeddb-inserts.cjs';
  fs.writeFileSync(path.join(dir, 'main.cjs'), `require(${JSON.stringify(path.resolve(__dirname, entry))});\n`);
  const result = spawnSync(require('electron'), [dir, '--no-sandbox', '--disable-gpu'], {
    cwd: dir, env: { ...process.env, MV_IDB_PROOF_DIR: dir },
    stdio: 'inherit', windowsHide: true, timeout: process.env.MV_IDB_HISTORY_BYTES ? 1_800_000 : benchmark ? 240_000 : 60_000,
  });
  const errorPath = path.join(dir, 'proof-error.txt');
  if (fs.existsSync(errorPath)) throw new Error(fs.readFileSync(errorPath, 'utf8'));
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Electron test exited with ${result.status ?? result.signal}`);
  const proof = JSON.parse(fs.readFileSync(path.join(dir, 'proof-result.json'), 'utf8'));
  if (benchmark ? proof.insertedChars !== Number(process.env.MV_IDB_BENCHMARK_MIB) * 1024 * 1024
    : proof.insertedChars < 512 * 1024 || proof.revision !== 2) throw new Error('The insertion-storage proof was incomplete');
  console.log(JSON.stringify(proof));
} finally {
  if (!path.resolve(dir).startsWith(tempRoot)) throw new Error('Refusing to remove a directory outside system temp');
  fs.rmSync(dir, { recursive: true, force: true });
}
