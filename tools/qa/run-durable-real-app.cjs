'use strict';
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-app-owner-'));
if (path.dirname(path.resolve(directory)) !== path.resolve(os.tmpdir())) throw new Error('Invalid test directory');
try {
  const result = spawnSync(require('electron'), [path.join(__dirname, 'test-durable-real-app.cjs'),
    '--no-sandbox', '--disable-gpu'], { stdio: 'inherit', windowsHide: true,
    env: { ...process.env, MV_DURABLE_TEST_DIRECTORY: directory },
    timeout: process.env.MV_DURABLE_LARGE_BYTES ? 900000
      : process.env.MV_DURABLE_FOOTNOTE_INDEX === '1' ? 180000
        : process.env.MV_DURABLE_SPILLED_REFERENCES === '1' ? 120000 : 60000 });
  if (result.error) throw result.error;
  process.exitCode = result.status === 0 && fs.existsSync(path.join(directory, 'workflow-passed')) ? 0 : 1;
  if (process.exitCode && result.status === 0) console.error('The application exited before the workflow completed.');
} finally {
  fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
