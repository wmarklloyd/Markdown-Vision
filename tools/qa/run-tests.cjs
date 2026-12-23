'use strict';
// Runs the project's tests and prints only their outcome; full logs go to
// dist/qa-logs. One run at a time: the UI and app checks measure time.
//
//   node tools/qa/run-tests.cjs suites
//   node tools/qa/run-tests.cjs ui
//   node tools/qa/run-tests.cjs app BUILD [CHECK ...]   BUILD: a folder in dist
//
// Exits with 0 if all passed, 1 if something failed, 2 if it could not run.
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const logs = path.join(root, 'dist', 'qa-logs');
const lock = path.join(logs, 'running.json');
const [kind, ...rest] = process.argv.slice(2);

const SUITES = [
  'test-document-core', 'test-durable-session-registry', 'test-electron-stream-save',
  'test-experimental-durable-session', 'test-experimental-owner', 'test-file-insert-storage',
  'test-markdown-context-index', 'test-markdown-page-index', 'test-markdown-page-reconstruction',
  'test-markdown-page-stream', 'test-markdown-scan-index', 'test-open-document-store', 'test-paged-source-editor',
  'test-safe-console', 'test-rendered-search', 'test-pdf-join', 'test-streaming-inline-format', 'test-word-count', 'test-table-columns',
  'test-edit-journal', 'test-code-language-detection', 'test-json-stream', 'check-markdown-semantic-oracle',
];
const OTHER = ['test-document-file', 'test-gfm-rendering', 'check-web-asset-lists', 'check-native-error-localization',
  'check-native-dialog-labels', 'test-localization-generation', 'check-desktop-bridge-fixture'];

// The app checks, smallest first: [bytes, last step, more options].
const APP_CHECKS = {
  '200kb': [200_000, 'pdf', ['--pdf-batch-pages', '20']],
  '200kb-footnotes': [200_000, 'pdf', ['--pdf-batch-pages', '20', '--footnotes']],
  '100mb': [100_000_000, 'print', []],
  '100mb-footnotes': [100_000_000, 'print', ['--footnotes']],
  '1gb': [1_000_000_000, 'print', []],
  '1gb-footnotes': [1_000_000_000, 'print', ['--footnotes']],
  // JSON files: long lines, the checker and the colors (native-json-check.cjs).
  json: [3_000_000, null],
  '1gb-json': [1_000_000_000, null],
};

const cannotRun = (message) => { console.log(`CANNOT RUN: ${message}`); process.exit(2); };
const processLives = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

function takeLock() {
  fs.mkdirSync(logs, { recursive: true });
  if (fs.existsSync(lock)) {
    const other = JSON.parse(fs.readFileSync(lock, 'utf8'));
    if (processLives(other.pid)) cannotRun(`"${other.kind}" is still running (process ${other.pid}, since ${other.since}). Wait for it.`);
  }
  fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, kind, since: new Date().toISOString() }));
  process.on('exit', () => fs.rmSync(lock, { force: true }));
}

// The lock screen of this Windows session. While someone works over Remote
// Desktop, the computer's own console is another session, with its own one.
const sessionsOf = (filter) => [...(spawnSync('tasklist', ['/FO', 'CSV', '/NH', '/FI', filter], { encoding: 'utf8' }).stdout || '')
  .matchAll(/^"[^"]*","\d+","[^"]*","(\d+)"/gm)].map((match) => match[1]);
const ownSession = process.platform === 'win32' ? sessionsOf(`PID eq ${process.pid}`)[0] : null;
const screenLocked = () => process.platform === 'win32'
  && sessionsOf('IMAGENAME eq LogonUI.exe').some((session) => ownSession === undefined || session === ownSession);

// Runs a script with its output in a log file; gives its exit code.
const run = (name, args, env = {}) => new Promise((resolve) => {
  const file = path.join(logs, `${name}.log`);
  const output = fs.openSync(file, 'w');
  const child = spawn(process.execPath, args, { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', output, output] });
  child.on('close', (code) => { fs.closeSync(output); resolve({ name, file, code: code ?? 1 }); });
});
const report = ({ name, file, code }, lines) => {
  console.log(`${code === 0 ? 'PASS' : 'FAIL'} ${name}${code === 0 ? '' : `   log: ${path.relative(root, file)}`}`);
  for (const line of lines) console.log(`  ${line.slice(0, 400)}`);
  return code === 0;
};
const logLines = (file) => fs.readFileSync(file, 'utf8').split(/\r?\n/);

async function suites() {
  const waiting = [...SUITES.map((name) => [name, [`tools/qa/${name}.cjs`]]), ...OTHER.map((name) => [name, [`tools/${name}.cjs`]]),
    ['export-localization', ['tools/export-localization.cjs', '--check-generated']]];
  let passed = 0;
  let failed = 0;
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (waiting.length) {
      const result = await run(...waiting.shift());
      if (result.code === 0) passed += 1;
      else { failed += 1; report(result, logLines(result.file).filter((line) => line.trim()).slice(-8)); }
    }
  }));
  console.log(`suites: ${passed} passed, ${failed} failed`);
  return failed === 0;
}

async function ui() {
  const result = await run('ui', ['tools/run-renderer-ui-harness.cjs']);
  const lines = logLines(result.file);
  const error = lines.findIndex((line) => /^(AssertionError|Error|TypeError|RangeError|ReferenceError)/.test(line));
  return report(result, result.code === 0 ? [] : error < 0 ? lines.filter((line) => line.trim()).slice(-8) : lines.slice(error, error + 14));
}

async function app() {
  const [build, ...chosen] = rest;
  const exe = path.join(root, 'dist', build || '', 'Markdown-Vision.exe');
  if (!build || !fs.existsSync(exe)) cannotRun(`there is no build at ${path.relative(root, exe)}`);
  const names = chosen.length ? chosen : Object.keys(APP_CHECKS);
  for (const name of names) if (!APP_CHECKS[name]) cannotRun(`unknown check "${name}"; choose from ${Object.keys(APP_CHECKS).join(', ')}`);
  let failed = 0;
  for (const [index, name] of names.entries()) {
    const remaining = names.slice(index).join(' ');
    if (screenLocked()) cannotRun(`the screen is locked, and the app does not draw while it is. Not run: ${remaining}`);
    const [bytes, until, options] = APP_CHECKS[name];
    const json = path.join(logs, `app-${name}.json`);
    fs.rmSync(json, { force: true });
    const result = await run(`app-${name}`, until === null
      ? ['tools/qa/native-json-check.cjs', '--exe', exe, '--bytes', String(bytes), '--out', json]
      : ['tools/qa/native-cpp-large-document.cjs', '--exe', exe, '--bytes', String(bytes),
        '--until', until, '--console', '--out', json, ...options]);
    if (result.code !== 0 && screenLocked()) cannotRun(`the screen was locked during ${name}, so its result does not count. Not run: ${remaining}`);
    const lines = logLines(result.file).filter((line) => /^\s*- /.test(line) || /^FAIL/.test(line));
    let figures = 'no figures were written';
    try {
      const { checks, peak } = JSON.parse(fs.readFileSync(json, 'utf8'));
      figures = until === null ? JSON.stringify(checks) : JSON.stringify({ openMs: checks.open?.openMs, firstContentMs: checks.open?.pageFirstContentMs,
        typingP95Ms: checks.edit?.typingP95Ms, findMs: (checks.find || []).map((find) => find.ms), peakMiB: peak?.privateMiB });
    } catch { /* the run stopped before its report */ }
    if (!report(result, [...(result.code === 0 ? [] : lines), figures])) failed += 1;
  }
  console.log(`app: ${names.length - failed} passed, ${failed} failed`);
  return failed === 0;
}

const kinds = { suites, ui, app };
if (!kinds[kind]) cannotRun('say what to run: suites, ui, or app BUILD');
takeLock();
kinds[kind]().then((passed) => { process.exitCode = passed ? 0 : 1; }, (error) => { console.error(error); process.exitCode = 2; });
