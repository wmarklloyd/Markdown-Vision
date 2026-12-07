const { spawnSync } = require('node:child_process');
const path = require('node:path');
const result = spawnSync(require('electron'), [path.join(__dirname, 'large-transition-check.cjs'), '--no-sandbox', '--disable-gpu'], { stdio: 'inherit', windowsHide: true });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
