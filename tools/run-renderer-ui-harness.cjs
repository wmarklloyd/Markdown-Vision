const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { installSafeConsole } = require('./safe-console.cjs');
const safeLog = installSafeConsole();

// On GitHub Actions, a failing run is reported as an ::error annotation that carries the end of the
// harness output, because the public API exposes annotations but not step logs.
const annotate = process.env.GITHUB_ACTIONS === 'true';
const tailLimit = 120;
const tail = [];
let partial = '';
function remember(chunk) {
  const lines = (partial + chunk).split(/\r?\n/);
  partial = lines.pop();
  for (const line of lines) {
    tail.push(line.length > 2000 ? `${line.slice(0, 2000)}…` : line);
    if (tail.length > tailLimit) tail.shift();
  }
}
function escapeAnnotation(text) {
  return text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

const appRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-vision-electron-harness-'));
const harnessPath = path.join(__dirname, 'renderer-ui-harness.cjs');
fs.writeFileSync(path.join(appRoot, 'package.json'), JSON.stringify({ name: 'markdown-vision-renderer-harness', version: '1.0.0', main: 'main.cjs' }));
fs.writeFileSync(path.join(appRoot, 'main.cjs'), `require(${JSON.stringify(harnessPath)});\n`);

function finish(status) {
  fs.rmSync(appRoot, { recursive: true, force: true });
  if (status !== 0 && annotate) {
    if (partial) remember('\n');
    const failure = tail.filter((line) => /error|fail|timed out|assert|expected|harness stage/i.test(line)).slice(-1)[0]
      || 'Renderer UI harness failed';
    const title = escapeAnnotation(failure.slice(0, 200)).replace(/:/g, '%3A').replace(/,/g, '%2C');
    process.stdout.write(`::error title=${title}::${escapeAnnotation(tail.join('\n'))}\n`);
  }
  process.exitCode = status;
}

const electronPath = require('electron');
const child = spawn(electronPath, [appRoot, `--user-data-dir=${path.join(appRoot, 'user-data')}`,
  '--no-sandbox', '--disable-gpu'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
child.stdout.on('data', (chunk) => { process.stdout.write(chunk); remember(chunk.toString('utf8')); });
child.stderr.on('data', (chunk) => { process.stderr.write(chunk); remember(chunk.toString('utf8')); });
child.on('error', (error) => {
  safeLog('error', error?.stack || String(error));
  remember(`${error?.stack || error}\n`);
  finish(1);
});
child.on('close', (code, signal) => {
  if (code !== 0) {
    const message = `Electron renderer harness exited with status ${code ?? `signal ${signal}`}.`;
    safeLog('error', message);
    remember(`${message}\n`);
  }
  finish(code ?? 1);
});
