'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { installSafeConsole } = require('../safe-console.cjs');

const safeLog = installSafeConsole();
const appRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-vision-100mb-ui-'));
const checkPath = path.resolve(__dirname, 'large-document-100mb-ui-check.cjs');
fs.writeFileSync(path.join(appRoot, 'package.json'), JSON.stringify({
  name: 'markdown-vision-100mb-ui-check', version: '1.0.0', main: 'main.cjs',
}));
fs.writeFileSync(path.join(appRoot, 'main.cjs'), `require(${JSON.stringify(checkPath)});\n`);
try {
  const electronPath = require('electron');
  const result = spawnSync(electronPath, [appRoot, '--no-sandbox', '--disable-gpu'], {
    stdio: 'inherit', windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) safeLog('error', `100 MB UI check exited with status ${result.status ?? `signal ${result.signal}`}.`);
  process.exitCode = result.status ?? 1;
} finally {
  fs.rmSync(appRoot, { recursive: true, force: true });
}
