'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const tempRoot = path.resolve(os.tmpdir()) + path.sep;
const appRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-vision-app-print-crash-'));
if (!path.resolve(appRoot).startsWith(tempRoot)) throw new Error('The temporary app escaped the system temp directory.');
const fixturePath = path.join(appRoot, 'crash-fixture.md');
const packagePath = path.join(appRoot, 'package.json');
const targetBytes = 10_000_000;
const paragraph = Buffer.from(`## Repeated crash recovery section\n\n${'The actual Markdown Vision parent and isolated Print child must recover from a renderer crash. '.repeat(20)}\n\n`);
const marker = Buffer.from('\n\n# Crash recovery tail\n\nMV-CRASH-ORIGINAL\n');
const fixtureFd = fs.openSync(fixturePath, 'wx');
let written = 0;
try {
  const fillerBytes = targetBytes - marker.length;
  if (process.env.MV_APP_PRINT_LONG_REFERENCE === '1') {
    // Force indexed reference resolution to read a parser page larger than
    // one isolated-Print IPC range before the print renderer can finish.
    const reference = Buffer.from(`${'ordinary text '.repeat(24000)} [link][destination]\n\n[destination]: #destination\n\n# Destination\n\n`);
    fs.writeSync(fixtureFd, reference);
    written += reference.length;
  }
  while (written + paragraph.length <= fillerBytes) {
    fs.writeSync(fixtureFd, paragraph);
    written += paragraph.length;
  }
  if (written < fillerBytes) {
    const remaining = fillerBytes - written;
    const tail = Buffer.alloc(remaining, 0x20);
    Buffer.from('\n\n', 'ascii').copy(tail, Math.max(0, remaining - 2));
    fs.writeSync(fixtureFd, tail);
  }
  fs.writeSync(fixtureFd, marker);
} finally {
  fs.closeSync(fixtureFd);
}
const actualSize = fs.statSync(fixturePath).size;
if (actualSize !== targetBytes) throw new Error(`Crash fixture has ${actualSize} bytes, expected ${targetBytes}.`);
const appEntry = path.resolve(__dirname, 'electron-app-print-crash-recovery.cjs');
const requestedThreshold = process.env.MV_APP_PRINT_CRASH_AT;
const crashReason = process.env.MV_APP_PRINT_CRASH_REASON || 'crashed';
const previewLocale = process.env.MV_APP_PRINT_PREVIEW_LOCALE || 'en';
const thresholds = requestedThreshold ? [Number(requestedThreshold)] : crashReason === 'oom' ? [0.1] : [0.1, 0.99];
fs.writeFileSync(packagePath, JSON.stringify({
  name: 'markdown-vision-app-print-crash-recovery', version: '1.0.0', main: 'main.cjs',
}));
fs.writeFileSync(path.join(appRoot, 'main.cjs'), `require(${JSON.stringify(appEntry)});\n`);

const electronPath = require('electron');
let failed = false;
try {
  for (const crashAt of thresholds) {
    process.stdout.write(`\n=== Actual app isolated Print ${crashReason} at ${crashAt} (${previewLocale}) ===\n`);
    const result = spawnSync(electronPath, [appRoot, '--no-sandbox', '--disable-gpu'], {
      cwd: appRoot,
      env: { ...process.env, MV_APP_PRINT_CRASH_FIXTURE: fixturePath,
        MV_APP_PRINT_CRASH_AT: String(crashAt), MV_APP_PRINT_CRASH_REASON: crashReason,
        MV_APP_PRINT_PREVIEW_LOCALE: previewLocale },
      stdio: 'inherit', windowsHide: true, timeout: 120_000,
    });
    if (result.error) {
      process.stderr.write(`${result.error.stack || result.error}\n`);
      failed = true;
    } else if (result.status !== 0) {
      process.stderr.write(`${crashReason} recovery run at ${crashAt} exited with ${result.status ?? result.signal}.\n`);
      failed = true;
    }
  }
} finally {
  const resolvedAppRoot = path.resolve(appRoot);
  if (!resolvedAppRoot.startsWith(tempRoot)) throw new Error('Refusing to remove a path outside the system temp directory.');
  fs.rmSync(resolvedAppRoot, { recursive: true, force: true });
}
if (failed) process.exitCode = 1;
