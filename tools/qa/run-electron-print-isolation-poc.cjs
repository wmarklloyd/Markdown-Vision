'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-vision-print-isolation-'));
const expectedRoot = path.resolve(os.tmpdir()) + path.sep;
if (!path.resolve(root).startsWith(expectedRoot)) throw new Error('The temporary app escaped the system temp directory.');
try {
  const entry = path.resolve(__dirname, 'electron-print-isolation-poc.cjs');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
    name: 'markdown-vision-print-isolation-poc', version: '1.0.0', main: 'main.cjs',
  }));
  fs.writeFileSync(path.join(root, 'main.cjs'), `require(${JSON.stringify(entry)});\n`);
  const electronPath = require('electron');
  const result = spawnSync(electronPath, [root, '--no-sandbox', '--disable-gpu'], {
    stdio: 'inherit', windowsHide: true, timeout: 90_000,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.exitCode = result.status ?? 1;
    process.stderr.write(`Electron Print isolation POC exited with status ${result.status ?? result.signal}.\n`);
  }
} finally {
  const resolvedRoot = path.resolve(root);
  if (!resolvedRoot.startsWith(expectedRoot)) throw new Error('Refusing to remove a path outside the system temp directory.');
  fs.rmSync(resolvedRoot, { recursive: true, force: true });
}
