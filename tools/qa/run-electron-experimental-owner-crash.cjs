'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const tempRoot = path.resolve(os.tmpdir()) + path.sep;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-electron-owner-proof-'));
if (!path.resolve(dir).startsWith(tempRoot)) throw new Error('Temporary test directory is outside the system temp directory');
try {
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'mv-owner-proof', version: '1.0.0', main: 'main.cjs' }));
  const entry = process.env.MV_OWNER_SEPARATE_PROCESS === '1'
    ? 'electron-experimental-external-owner.cjs' : 'electron-experimental-owner-crash.cjs';
  fs.writeFileSync(path.join(dir, 'main.cjs'), `require(${JSON.stringify(path.resolve(__dirname, entry))});\n`);
  const result = spawnSync(require('electron'), [dir, '--no-sandbox', '--disable-gpu', '--disable-breakpad'], {
    cwd: dir, env: { ...process.env, MV_OWNER_ELECTRON_DIR: dir },
    stdio: 'inherit', windowsHide: true, timeout: 60_000,
  });
  const errorPath = path.join(dir, 'proof-error.txt');
  if (fs.existsSync(errorPath)) throw new Error(fs.readFileSync(errorPath, 'utf8'));
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Electron proof exited with ${result.status ?? result.signal}`);
  if (!fs.existsSync(path.join(dir, 'proof-result.json'))) {
    const tracePath = path.join(dir, 'proof-trace.txt');
    const trace = fs.existsSync(tracePath) ? fs.readFileSync(tracePath, 'utf8') : '(no trace)';
    throw new Error(`Electron exited without completing the recovery proof. Trace:\n${trace}`);
  }
  const proof = JSON.parse(fs.readFileSync(path.join(dir, 'proof-result.json'), 'utf8'));
  if (proof.result !== 'passed' || proof.recoveredRevision !== 1 || proof.continuedRevision !== 3
      || proof.exhaustedHeap !== (process.env.MV_OWNER_HEAP_EXHAUSTION === '1')
      || !['crashed', 'killed', 'oom'].includes(proof.rendererExit)) {
    throw new Error('Electron did not report a verified renderer-crash recovery');
  }
  console.log(JSON.stringify(proof));
} finally {
  if (!path.resolve(dir).startsWith(tempRoot)) throw new Error('Refusing to remove a directory outside system temp');
  fs.rmSync(dir, { recursive: true, force: true });
}
