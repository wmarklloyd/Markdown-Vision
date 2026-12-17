'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const appRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-vision-print-integration-app-'));
const tempRoot = path.resolve(os.tmpdir()) + path.sep;
if (!path.resolve(appRoot).startsWith(tempRoot)) throw new Error('The temporary app escaped the system temp directory.');
try {
  const entry = path.resolve(__dirname, 'electron-isolated-print-integration.cjs');
  fs.writeFileSync(path.join(appRoot, 'package.json'), JSON.stringify({
    name: 'markdown-vision-print-integration', version: '1.0.0', main: 'main.cjs',
  }));
  fs.writeFileSync(path.join(appRoot, 'main.cjs'), `require(${JSON.stringify(entry)});\n`);
  const electronPath = require('electron');
  const result = spawnSync(electronPath, [appRoot, '--no-sandbox', '--disable-gpu'], {
    stdio: 'inherit', windowsHide: true, timeout: 90_000,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.exitCode = result.status ?? 1;
    process.stderr.write(`Isolated Print integration exited with status ${result.status ?? result.signal}.\n`);
  }
} finally {
  const resolvedAppRoot = path.resolve(appRoot);
  if (!resolvedAppRoot.startsWith(tempRoot)) throw new Error('Refusing to remove a path outside the system temp directory.');
  fs.rmSync(resolvedAppRoot, { recursive: true, force: true });
}
