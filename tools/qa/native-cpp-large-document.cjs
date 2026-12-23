// Acceptance check for the shipping Windows host (native-cpp, WebView2).
//
// Opens a generated mixed-GFM document in an isolated-test build, drives it
// through the WebView2 DevTools protocol, and checks the core-engine standards
// in docs/project/CORE_ENGINE_AUDIT_AND_PLAN_2026-12-17.md (open, scroll to the end and back, Find):
//   100 MB  responsive: first content < 1 s, open < 15 s, peak memory < 2,000 MiB
//   1 GB    working:    open and tail Find complete; peak memory over 4 GiB is reported, not failed
//
// Build first:   npm run qa:native-build
// Then:          npm run qa:native-100mb   |   npm run qa:native-1gb
// Options:       --bytes N  --exe PATH  --fixture-dir DIR  --out FILE.json  --port N
//                --timeout-minutes N  --no-guard
//                --limit-minutes N   stop a run that takes longer, and report where it was
//                --smoke   open and Find must succeed; timing budgets are reported, not enforced
//                --until open|scroll|blocks|edit|recover|saveas|find|features|print|pdf   --console   print the page's console messages
//
// The DevTools port reaches WebView2 through WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS. An elevated
// host ignores that variable; there, set the machine policy instead (see core-engine-check.yml):
// HKLM\SOFTWARE\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments
//   "Markdown-Vision.exe" = "--remote-debugging-port=<port>"
'use strict';
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runBlocksStep } = require('./long-blocks-check.cjs');

const root = path.resolve(__dirname, '..', '..');
const GiB = 1024 ** 3;
const argument = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] !== undefined ? process.argv[index + 1] : fallback;
};
const bytes = Number(argument('bytes', '100000000'));
const exe = path.resolve(argument('exe', path.join(root, 'dist', 'qa-native', 'Markdown-Vision.exe')));
const fixtureDir = path.resolve(argument('fixture-dir', path.join(os.tmpdir(), 'markdown-vision-qa')));
// --footnotes: a document with a footnote about every 256 KB.
const withFootnotes = process.argv.includes('--footnotes');
const outFile = argument('out', null);
const port = Number(argument('port', '9361'));
const timeoutMs = Number(argument('timeout-minutes', bytes > 500e6 ? '40' : '10')) * 60000;
const useGuard = !process.argv.includes('--no-guard');
const smoke = process.argv.includes('--smoke');
// Prints the page's console messages, with seconds since launch.
const showConsole = process.argv.includes('--console');
// Adds each worker's JavaScript heap to the edit step's progress log.
const showWorkerHeaps = process.argv.includes('--worker-heaps');
// Times a forced garbage collection at the start of the Find, Print and PDF
// steps (which then start without garbage).
const timeCollections = process.argv.includes('--time-collections');
// Adds the renderer's memory by allocator (a DevTools memory dump) to the log.
const showAllocators = process.argv.includes('--allocators');

// Takes a memory-infra dump through the browser's DevTools endpoint and
// returns each renderer's top allocators in MiB.
async function allocatorDump(port) {
  const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const socket = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let nextId = 0;
  const waiting = new Map();
  const events = [];
  let complete;
  const done = new Promise((resolve) => { complete = resolve; });
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id && waiting.has(message.id)) { waiting.get(message.id)(message); waiting.delete(message.id); }
    if (message.method === 'Tracing.dataCollected') events.push(...message.params.value);
    if (message.method === 'Tracing.tracingComplete') complete();
  };
  const send = (method, params = {}) => new Promise((resolve) => {
    const id = ++nextId;
    waiting.set(id, resolve);
    socket.send(JSON.stringify({ id, method, params }));
  });
  await send('Tracing.start', { traceConfig: { includedCategories: ['disabled-by-default-memory-infra'],
    memoryDumpConfig: { triggers: [] } } });
  await send('Tracing.requestMemoryDump', { deterministic: false, levelOfDetail: 'detailed' });
  await send('Tracing.end');
  await done;
  socket.close();
  const lines = [];
  for (const event of events) {
    const allocators = event.args?.dumps?.allocators;
    if (!allocators) continue;
    const sizes = [];
    for (const [name, value] of Object.entries(allocators)) {
      if (name.split('/').length > 2) continue;
      const size = value.attrs?.size?.value;
      if (size) sizes.push([name, Math.round(parseInt(size, 16) / 1048576)]);
    }
    sizes.sort((left, right) => right[1] - left[1]);
    const top = sizes.filter(([, size]) => size >= 20).slice(0, 12);
    if (top.length) lines.push(`pid ${event.pid}: ` + top.map(([name, size]) => `${name} ${size}`).join(', '));
  }
  return lines.join(' | ');
}
// The last step to run: open, scroll, edit or find (default). Each plan
// phase's exit names the steps it covers; later steps belong to later phases.
// The edit step types at the start, middle and end, checks Undo and Redo,
// saves, and compares the saved file with the original. It works on a copy.
const until = argument('until', 'print');
// Writes each printed PDF there, as <scope>.pdf.
const savePdfDirectory = argument('save-pdf', null);
// Extra Page.printToPDF parameters, as JSON.
const pdfOptions = JSON.parse(argument('pdf-options', '{}'));
// Keeps the saved PDF of the 'pdf' step beside the fixture.
const keepPdf = process.argv.includes('--keep-pdf');
// Pages per PDF batch, in place of the app's (to measure the batch size).
const pdfBatchPages = Number(argument('pdf-batch-pages', '0')) || 0;
// Extra styles for the PDF step, to try a style change without a build.
const pdfCss = process.argv.includes('--pdf-css') ? process.argv[process.argv.indexOf('--pdf-css') + 1] : '';
// Bytes per PDF part file, in place of the host's 2 GB (to make parts at a
// small size).
const pdfPartBytes = Number(argument('pdf-part-bytes', '0')) || 0;
// MiB of garbage the host lets build up between batches, in place of its own
// limit (0: never collects), to measure the limit.
const collectMib = argument('collect-mib', null);
// The saved PDF: one file, or its numbered parts in order; and the
// joiner's temporary files.
function savedPdfFiles(pdfPath) {
  if (fs.existsSync(pdfPath)) return [pdfPath];
  const stem = path.basename(pdfPath, '.pdf');
  const escaped = stem.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&');
  const pattern = new RegExp('^' + escaped + ' \\(part (\\d+) of (\\d+)\\)\\.pdf$');
  return fs.readdirSync(path.dirname(pdfPath)).map((name) => [name, pattern.exec(name)]).filter(([, match]) => match)
    .sort((left, right) => Number(left[1][1]) - Number(right[1][1])).map(([name]) => path.join(path.dirname(pdfPath), name));
}
function pdfTemporaryFiles(pdfPath) {
  const base = path.basename(pdfPath);
  return fs.readdirSync(path.dirname(pdfPath)).filter((name) => name.startsWith(base) && /\.partial/.test(name))
    .map((name) => path.join(path.dirname(pdfPath), name));
}
// 'pdf' (the whole document to a PDF file) runs only when asked for, with
// --until pdf: at 1 GB it writes about a million pages.
const STEPS = ['open', 'scroll', 'blocks', 'edit', 'recover', 'saveas', 'find', 'features', 'print', 'pdf'];
// --skip edit,recover,saveas runs the later steps without these.
const skipped = new Set(argument('skip', '').split(',').filter(Boolean));
const runs = (step) => STEPS.indexOf(step) <= STEPS.indexOf(until) && !skipped.has(step);

function validateArguments() {
if (!tauri && process.platform !== 'win32') throw new Error('The native C++ host check runs on Windows only.');
if (!Number.isSafeInteger(bytes) || bytes < 4096) throw new Error('--bytes must be an integer of at least 4096.');
if (!STEPS.includes(until)) throw new Error(`--until must be one of ${STEPS.join(', ')}.`);
if (!fs.existsSync(exe)) throw new Error(`Build the isolated test host first (npm run qa:native-build). Missing: ${exe}`);
if (!tauri && !fs.existsSync(path.join(path.dirname(exe), 'web', 'index.html'))) {
  throw new Error('The isolated test host needs its adjacent web folder. Rebuild with npm run qa:native-build.');
}
}

// --host tauri drives the macOS and Linux app (built with its qa feature).
const tauri = argument('host', 'windows') === 'tauri' ? require('./host-tauri.cjs')({ port }) : null;

// Standards. The responsive budget applies up to 100 MB, the working budget above it.
// A document that large is rare and may use what the system has: going over
// 4 GiB is reported so it gets looked at, and does not fail the check.
const responsive = bytes <= 100_000_000;
const budget = responsive
  ? { firstContentMs: 1000, openMs: 15000, peakBytes: 2000 * 1024 ** 2, findMs: 10000, firstMatchMs: 1000, typingP95Ms: 50 }
  : { firstContentMs: 2000, openMs: null, peakBytes: 4 * GiB, peakReportedOnly: true, findMs: null, typingP95Ms: null };
// Stop a run that is far over budget before it destabilizes the machine.
const guardBytes = Math.min(budget.peakBytes * 3, 6 * GiB);

const recentLog = [];
const log = (...values) => {
  const line = [new Date().toISOString().slice(11, 19), ...values];
  recentLog.push(line.join(' ').slice(0, 300));
  if (recentLog.length > 12) recentLog.shift();
  console.log(...line);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const mib = (value) => Math.round(value / 1048576);
const hostDirectory = path.dirname(exe).toLowerCase();
function hostProcesses() {
  if (tauri) return tauri.processes();
  const script = "Get-CimInstance Win32_Process -Filter \"Name='msedgewebview2.exe' OR Name='Markdown-Vision.exe'\" | "
    + "ForEach-Object { '{0}|{1}|{2}|{3}' -f $_.ProcessId,$_.PrivatePageCount,$_.WorkingSetSize,$_.CommandLine }";
  const output = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' });
  const processes = [];
  for (const line of output.split(/\r?\n/)) {
    const [pid, privateBytes, workingSet, ...command] = line.split('|');
    // Only processes started from this test build: its exe or its test-profile folder.
    if (pid && command.join('|').toLowerCase().includes(hostDirectory)) {
      processes.push({ pid: Number(pid), privateBytes: Number(privateBytes), workingSet: Number(workingSet), command: command.join('|') });
    }
  }
  return processes;
}

// Private memory by process kind, largest first, for the progress log.
function memoryDetail() {
  return hostProcesses().map((item) => ({ kind: /--type=([\w-]+)/.exec(item.command)?.[1]
    || (/markdown-vision\.exe/i.test(item.command) ? 'host' : 'browser'), bytes: item.privateBytes }))
    .sort((left, right) => right.bytes - left.bytes).slice(0, 4)
    .map((item) => `${item.kind} ${Math.round(item.bytes / 1048576)}`).join(', ');
}

function stopHost() {
  for (const { pid } of hostProcesses()) {
    try { process.kill(pid); } catch { /* already exited */ }
  }
}

function ensureFixture() {
  fs.mkdirSync(fixtureDir, { recursive: true });
  const file = path.join(fixtureDir, `mixed-gfm-${withFootnotes ? 'unusual-notes' : 'long-blocks'}-${bytes}.md`);
  if (fs.existsSync(file) && fs.statSync(file).size === bytes) return file;
  if (fs.existsSync(file)) fs.rmSync(file);
  log(`Generating ${bytes.toLocaleString()} byte fixture at ${file}`);
  const result = spawnSync(process.execPath, [path.join(root, 'tools', 'generate-large-document.cjs'), file, String(bytes), ...(withFootnotes ? ['--footnotes'] : [])],
    { stdio: 'inherit' });
  if (result.status !== 0) throw new Error('Fixture generation failed.');
  return file;
}

// Types markers at the start, middle and end of the document through the
// source editor, checks Undo and Redo, saves, and verifies the saved file:
// without the markers it must equal the original byte for byte.
const MARKERS = { start: 'MVEDITSTART', middle: 'MVEDITMIDDLE', end: 'MVEDITEND', undo: 'MVEDITUNDO', recover: 'MVRECOVERED',
  savedAs: 'MVSAVEDAS' };
async function runEditStep({ evaluate, command, sample, stopIfHidden, result, fixture, original, workerHeaps, port }) {
  const begun = Date.now();
  // With --worker-heaps: collects garbage, then logs memory, so live data
  // can be told from garbage not yet collected.
  const memorySnapshot = async (label) => {
    await command('HeapProfiler.collectGarbage', {}, 60000);
    const heap = await evaluate(`({ used: Math.round(performance.memory.usedJSHeapSize / 1048576),
      total: Math.round(performance.memory.totalJSHeapSize / 1048576) })`);
    log(`edit: ${label}: ${memoryDetail()}; main heap ${JSON.stringify(heap)}`);
  };
  await command('Page.enable');
  if (showWorkerHeaps) await memorySnapshot('before editing');
  const fail = (message) => { result.failures.push(`edit: ${message}`); log(`edit failed: ${message}`); return null; };
  const waitFor = async (label, expression, limitMs = timeoutMs) => {
    const started = Date.now();
    let lastLog = started;
    for (;;) {
      const state = await evaluate(expression, 60000);
      if (Date.now() - lastLog > 5000) { lastLog = Date.now(); log(`edit: waiting for ${label}  ${mib(sample('edit', true))} MiB (${memoryDetail()})`
        + (showWorkerHeaps ? ` workers: ${await workerHeaps()}` : ''), JSON.stringify(state));
        if (showAllocators) log(`edit: allocators: ${await allocatorDump(port).catch((error) => error.message)}`);
        if (showWorkerHeaps) await memorySnapshot(`after GC, waiting for ${label}`); }
      if (state?.unresponsive) return fail(`${label}: renderer unresponsive (${state.unresponsive})`);
      if (state?.hidden) stopIfHidden(state, `edit ${label}`);
      if (state?.ready) return state;
      sample('edit');
      if (Date.now() - started > limitMs) return fail(`${label}: not ready after ${Math.round(limitMs / 1000)} s (${JSON.stringify(state)})`);
      await sleep(100);
    }
  };
  // The editor opens in Visual view; the check asks for Markdown view.
  const editorState = `(() => { const source = document.querySelector('#markdownSource');
    const editing = document.body.classList.contains('is-editing');
    const view = document.querySelector('.editor-views [data-view="source"]');
    if (editing && view && view.getAttribute('aria-pressed') !== 'true' && !view.disabled) view.click();
    // The toggle is disabled while the Reader settles; retry it then.
    const toggle = document.querySelector('#editorToggle');
    if (!editing && !toggle.disabled && performance.now() - (window.__mvToggleAt || 0) > 2000) {
      window.__mvToggleAt = performance.now();
      toggle.click();
    }
    const reader = window.markdownVisionReader;
    return { ready: editing && source && !source.disabled && source.value.length > 0 && source.offsetParent !== null,
      editing, length: source?.value.length || 0, toggleDisabled: toggle.disabled,
      rendering: reader?.isLargeDocumentRendering?.() || false, opening: reader?.isOpeningDocument?.() || false,
      heapMiB: Math.round((performance.memory?.usedJSHeapSize || 0) / 1048576),
      heapTotalMiB: Math.round((performance.memory?.totalJSHeapSize || 0) / 1048576),
      contextRebuild: typeof markdownContextRebuild === 'undefined' ? 'n/a' : markdownContextRebuild?.mode || null,
      hidden: document.visibilityState === 'hidden' }; })()`;
  const key = async (keyName, code, keyCode, modifiers = 2) => {
    for (const type of ['keyDown', 'keyUp']) {
      await command('Input.dispatchKeyEvent', { type, key: keyName, code, windowsVirtualKeyCode: keyCode, modifiers });
    }
  };
  // Records, for each typed character, the time from the input event to the
  // next frame, and how much of it the page was busy.
  await evaluate(`(() => { window.__mvTyping = []; const source = document.querySelector('#markdownSource');
    if (!source.__mvTyping) { source.__mvTyping = true; source.addEventListener('input', (event) => {
      const at = window.__mvKeyAt ?? event.timeStamp; let busy = null;
      const free = new MessageChannel(); free.port1.onmessage = () => { busy ??= performance.now() - at; free.port1.close(); };
      free.port2.postMessage(0);
      requestAnimationFrame(() => { const frame = performance.now() - at; window.__mvTyping.push(frame);
        (window.__mvTypingBusy ||= []).push(Math.min(frame, busy ?? frame)); }); }); }
    return true; })()`);
  const typeText = async (text) => {
    for (const character of text) await command('Input.insertText', { text: character });
  };
  const sourceHas = (text) => evaluate(`document.querySelector('#markdownSource').value.includes(${JSON.stringify(text)})`);

  // Opens the editor where the Reader is, in Markdown view, with the caret
  // at the start, middle or end of the editor's window.
  const fileReads = () => evaluate(`window.markdownVisionReader.fileReadStats?.() ?? null`);
  let readsBeforeStart = null;
  const readsAtEditStart = await fileReads();
  const editAt = async (where, marker) => {
    await evaluate(`(() => { if (document.body.classList.contains('is-editing')) document.querySelector('#editorToggle').click();
      return true; })()`);
    // Leaving the editor refreshes the Reader, which restores its own
    // position; scroll only once that is done, and again if it moved.
    // The toggle is briefly disabled while an edit is being stored; click
    // again until the editor closes.
    const settledExpression = `(() => { let editing = document.body.classList.contains('is-editing');
      const toggle = document.querySelector('#editorToggle');
      if (editing && !toggle.disabled) { toggle.click(); editing = document.body.classList.contains('is-editing'); }
      const rendering = window.markdownVisionReader.isLargeDocumentRendering();
      const opening = window.markdownVisionReader.isOpeningDocument();
      return { ready: !editing && !rendering && !opening, editing, rendering, opening }; })()`;
    const readerSettled = async () => (await evaluate(settledExpression))?.ready === true;
    if (!await waitFor(`the Reader after leaving the editor`, settledExpression, 120000)) return false;
    // The windowed Reader maps a deep scroll to a page and remounts there, so
    // scroll until the page in view is at the start, middle or end.
    const wanted = where === 'start' ? 0 : where === 'end' ? 1 : 0.5;
    let fraction = null;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      // A Reader selection (the caret put back after the last edit) would
      // place the editor there; the step edits where the Reader is.
      const view = await evaluate(`(() => { const shell = document.querySelector('#readerShell') || document.scrollingElement;
        const length = window.markdownVisionReader.getDocument()?.documentStore?.length || 1;
        const box = shell.getBoundingClientRect();
        const middle = (box.top + box.bottom) / 2;
        const page = [...document.querySelectorAll('#markdownOutput [data-source-start]')].find((node) => {
          const rect = node.getBoundingClientRect(); return rect.top <= middle && rect.bottom >= middle; });
        return page ? { start: Number(page.dataset.sourceStart), end: Number(page.dataset.sourceEnd), length } : null; })()`);
      fraction = view ? view.start / view.length : null;
      // The page in view holds the start, the middle or the end.
      const close = Boolean(view) && (where === 'start' ? view.start === 0 : where === 'end' ? view.end >= view.length
        : view.start <= view.length / 2 && view.length / 2 < view.end);
      if (close && attempt > 0 && await readerSettled()) break;
      // The middle has no scroll position of its own in a windowed Reader:
      // go there as a jump (an outline link, say) does.
      await evaluate(`(async () => { const shell = document.querySelector('#readerShell') || document.scrollingElement;
        window.getSelection().removeAllRanges();
        if (${where === 'middle'}) {
          const length = window.markdownVisionReader.getDocument()?.documentStore?.length || 0;
          if (length) await window.markdownVisionReader.mountReaderSourceRange(length >> 1, (length >> 1) + 1);
          const page = [...document.querySelectorAll('#markdownOutput [data-source-start]')].find((node) =>
            Number(node.dataset.sourceStart) <= (length >> 1) && (length >> 1) < Number(node.dataset.sourceEnd));
          if (page) page.scrollIntoView({ block: 'start' });
          else shell.scrollTop = shell.scrollHeight / 2;
        } else shell.scrollTop = ${where === 'start' ? '0' : 'shell.scrollHeight'};
        return true; })()`);
      await sleep(1000);
    }
    await evaluate(`(() => { window.getSelection().removeAllRanges(); return true; })()`);
    log(`edit: ${mib(sample('edit', true))} MiB; the Reader is at ${fraction === null ? 'an unknown place' : `${(fraction * 100).toFixed(1)}%`}`);
    log(`edit: open the editor at the ${where}`);
    if (!await waitFor(`open the editor at the ${where}`, editorState, 120000)) return false;
    log(`edit: type at the ${where}  ${mib(sample('edit', true))} MiB`);
    await evaluate(`(() => { const source = document.querySelector('#markdownSource'); source.focus();
      const at = ${where === 'start' ? '0' : where === 'end' ? 'source.value.length' : "source.value.indexOf(String.fromCharCode(10), Math.floor(source.value.length / 2)) + 1"};
      source.setSelectionRange(at, at); return { at, length: source.value.length }; })()`).then((placed) => {
        if (!Number.isSafeInteger(placed?.at)) throw new Error(`the caret could not be placed at the ${where}`);
        log(`edit: caret at ${placed.at} of ${placed.length} in the editor`); });
    if (where === 'start') readsBeforeStart = await fileReads();
    await typeText(marker);
    if (!await sourceHas(marker)) {
      const detail = await evaluate(`(async () => { const source = document.querySelector('#markdownSource');
        const store = window.markdownVisionReader.getDocument()?.documentStore;
        const length = store?.length ?? 0;
        const tail = store ? await store.readTextRange(Math.max(0, length - 80), length) : '';
        return JSON.stringify({ value: source.value.length, readOnly: source.readOnly, disabled: source.disabled,
          active: document.activeElement?.id, selection: [source.selectionStart, source.selectionEnd],
          valueTail: source.value.slice(-60), storeLength: length, storeTail: tail,
          storeRevision: store?.revision, editing: document.body.classList.contains('is-editing') }); })()`);
      return fail(`the ${where} marker is not in the editor: ${detail}`) ?? false;
    }
    return true;
  };

  // --before-edit <script>: tries a change of the page without a build.
  if (argument('before-edit', '')) await evaluate(`(() => { ${argument('before-edit', '')}; return true; })()`);
  if (!await editAt('start', MARKERS.start)) return;
  // The edit's reads: typing, the context rebuild and the Reader's rescan
  // after the 750 ms pause.
  await sleep(2500);
  {
    const after = await fileReads();
    if (after && readsBeforeStart) {
      result.checks.fileReads = { startEditBytes: after.bytes - readsBeforeStart.bytes, startEditReads: after.reads - readsBeforeStart.reads,
        startEditTextChars: after.textChars - readsBeforeStart.textChars, startEditTextReads: after.textReads - readsBeforeStart.textReads };
      log('edit: file bytes read by the start edit', JSON.stringify(result.checks.fileReads));
    }
  }
  // A separate burst that Undo removes and Redo restores.
  await typeText(MARKERS.undo);
  await sleep(300);
  log('edit: Undo and Redo');
  await key('z', 'KeyZ', 90);
  if (!await waitFor('Undo', `(() => { const value = document.querySelector('#markdownSource').value;
    return { ready: !value.includes(${JSON.stringify(MARKERS.undo)}) && value.includes(${JSON.stringify(MARKERS.start)}) }; })()`, 10000)) return;
  await key('y', 'KeyY', 89);
  if (!await waitFor('Redo', `({ ready: document.querySelector('#markdownSource').value.includes(${JSON.stringify(MARKERS.undo)}) })`, 10000)) return;
  await key('z', 'KeyZ', 90);
  if (!await waitFor('Undo after Redo', `({ ready: !document.querySelector('#markdownSource').value.includes(${JSON.stringify(MARKERS.undo)}) })`, 10000)) return;
  // What a keystroke costs the engine itself: the same text in a bare box.
  result.checks.textBox = await evaluate(`(async () => {
    const source = document.querySelector('#markdownSource');
    const probe = source.cloneNode(); probe.id = ''; probe.value = source.value;
    source.after(probe); probe.focus(); probe.setSelectionRange(0, 0);
    const bare = { chars: probe.value.length, insert: [], layout: [], value: [], caret: [] };
    const timed = (list, action) => { const at = performance.now(); action(); list.push(Math.round((performance.now() - at) * 10) / 10); };
    for (let i = 0; i < 6; i += 1) {
      timed(bare.insert, () => document.execCommand('insertText', false, 'x'));
      timed(bare.value, () => probe.value.length);
      timed(bare.caret, () => probe.selectionStart);
      timed(bare.layout, () => probe.scrollHeight);
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    probe.remove();
    return bare; })()`);
  if (!await editAt('middle', MARKERS.middle)) return;
  log('edit: text box', JSON.stringify(result.checks.textBox));
  // Formatting is available right after a structural edit (Enter then
  // Backspace leaves the text as it was) and for the whole document.
  if (!skipped.has('formatting')) {
    // Timed in the page: resolves with the milliseconds until the check holds.
    const formattingReady = (check) => evaluate(`(async () => { const started = performance.now();
      const source = document.querySelector('#markdownSource'), button = document.querySelector('[data-command="bold"]');
      const length = window.markdownVisionReader.getDocument().documentStore.length;
      while (!(${check})) {
        if (performance.now() - started > 10000) return null;
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      return { ms: Math.round(performance.now() - started), whole: source.value.length >= length }; })()`, 30000);
    await command('Input.insertText', { text: '\n' });
    await key('Backspace', 'Backspace', 8, 0);
    const edited = await formattingReady('!button.disabled');
    if (!Number.isFinite(edited?.ms)) return fail('formatting is not available after a structural edit');
    await key('a', 'KeyA', 65);
    const selected = await formattingReady('source.selectionStart === 0 && /^.?\\n*$/.test(source.value.slice(source.selectionEnd)) && !button.disabled');
    if (!Number.isFinite(selected?.ms)) return fail('formatting is not available for Select All');
    result.checks.formatting = { afterEditMs: edited.ms, selectAllMs: selected.ms, wholeInWindow: selected.whole };
    await key('ArrowRight', 'ArrowRight', 39, 0);
    await sleep(200);
    log('edit: formatting available', JSON.stringify(result.checks.formatting), mib(sample('edit', true)), 'MiB');
  }
  if (!await editAt('end', MARKERS.end)) return;
  const typing = await evaluate('window.__mvTyping.slice()');
  const sorted = Array.isArray(typing) ? typing.slice().sort((a, b) => a - b) : [];
  const p95 = (times) => (times.length ? Math.round(times[Math.floor(times.length * 0.95)]) : null);
  const typingP95Ms = p95(sorted);
  const rounded = (times) => (Array.isArray(times) ? times.map(Math.round) : []);
  result.checks.typingMs = { frame: rounded(typing), busy: rounded(await evaluate('window.__mvTypingBusy')) };
  log('edit: each keystroke', JSON.stringify(result.checks.typingMs));
  const typingBusyP95Ms = p95((await evaluate('(window.__mvTypingBusy || []).slice().sort((a, b) => a - b)')) || []);

  {
    const before = await fileReads();
    if (before && readsAtEditStart && result.checks.fileReads) {
      result.checks.fileReads.editStepBytes = before.bytes - readsAtEditStart.bytes;
      result.checks.fileReads.editStepTextChars = before.textChars - readsAtEditStart.textChars;
      if (argument('log-page', '')) log('page:', JSON.stringify(await evaluate(argument('log-page', ''))));
      // Edits, Undo and Redo read the parts they touch, never the whole file.
      // The word count reads the parts the scan left to it once, and then the
      // chunks around each edit.
      const wordChars = before.wordChars - readsAtEditStart.wordChars;
      const otherChars = result.checks.fileReads.editStepTextChars - wordChars;
      Object.assign(result.checks.fileReads, { wordChars, otherChars });
      log('edit: read before Save', JSON.stringify(result.checks.fileReads));
      // The start edit takes away a heading. Headings in footnotes, which the
      // --footnotes document has, are numbered after all others, so there the
      // Reader scans the document once more: its pages, its references and its
      // headings' IDs.
      if (otherChars > 32e6 + (withFootnotes ? bytes * 3 : 0)) result.failures.push(`the edits read ${Math.round(otherChars / 1e6)} million characters of the document`);
      if (wordChars > bytes + 4e6) result.failures.push(`the word count read ${Math.round(wordChars / 1e6)} million characters`);
    }
  }
  log('edit: save');
  // Save, and wait until the editor reports no unsaved changes.
  const saveStarted = Date.now();
  await key('s', 'KeyS', 83);
  const saved = await waitFor('Save', `(() => { const save = document.querySelector('#editorSave');
    const error = document.querySelector('#editorSaveError');
    const dirty = document.querySelector('#editorDirty').textContent.trim();
    // The test build's interface is English: the indicator reads "Saved".
    return { ready: save.disabled && document.querySelector('#editorCancelSave').hidden && error.hidden
      && (!dirty || dirty === 'Saved'), error: error.hidden ? '' : error.textContent,
      dirty: document.querySelector('#editorDirty').textContent, saveDisabled: save.disabled,
      cancelHidden: document.querySelector('#editorCancelSave').hidden, title: document.title }; })()`,
    Math.max(60000, bytes / 1e6 * 1000));
  if (!saved) return;
  const saveMs = Date.now() - saveStarted;

  // The saved file without the markers must equal the original.
  const verify = await verifySavedFile(fixture, original);
  if (verify.error) { fail(verify.error); return; }
  result.checks.edit = { typingP95Ms, typingBusyP95Ms, typedCharacters: sorted.length, saveMs, totalMs: Date.now() - begun,
    savedBytes: verify.savedBytes, markers: verify.markers, positions: verify.positions };
  log('edit complete', JSON.stringify(result.checks.edit));
}

// Types a marker in the middle of the document, waits until the edit is
// stored, kills the renderer, accepts the recovery prompt after the host
// reloads the page, and saves. The saved file must hold the edit step's
// markers and the recovered one.
async function runRecoverStep({ evaluate, command, sample, stopIfHidden, result, fixture, original, reconnect }) {
  const begun = Date.now();
  const fail = (message) => { result.failures.push(`recover: ${message}`); log(`recover failed: ${message}`); return null; };
  const waitFor = async (label, expression, limitMs = timeoutMs) => {
    const started = Date.now();
    let lastLog = started;
    for (;;) {
      const state = await evaluate(expression, 60000);
      if (Date.now() - lastLog > 5000) { lastLog = Date.now(); log(`recover: waiting for ${label}  ${mib(sample('recover', true))} MiB`, JSON.stringify(state)); }
      if (state?.hidden) stopIfHidden(state, `recover ${label}`);
      if (state?.ready) return state;
      sample('recover');
      if (Date.now() - started > limitMs) return fail(`${label}: not ready after ${Math.round(limitMs / 1000)} s (${JSON.stringify(state)})`);
      await sleep(250);
    }
  };
  const editing = `(() => { const toggle = document.querySelector('#editorToggle');
    const editing = document.body.classList.contains('is-editing');
    if (!editing && !toggle.disabled && performance.now() - (window.__mvToggleAt || 0) > 2000) {
      window.__mvToggleAt = performance.now(); toggle.click(); }
    const view = document.querySelector('.editor-views [data-view="source"]');
    if (editing && view && view.getAttribute('aria-pressed') !== 'true' && !view.disabled) view.click();
    const source = document.querySelector('#markdownSource');
    return { ready: editing && source && !source.disabled && source.value.length > 0 && source.offsetParent !== null,
      hidden: document.visibilityState === 'hidden' }; })()`;
  // The edit step left the editor open at the end; type at the start of
  // its window, which is in the last part of the document.
  if (!await waitFor('the editor', editing, 120000)) return;
  const before = await evaluate(`window.markdownVisionReader.getDocument().documentStore.revision`);
  await evaluate(`(() => { const source = document.querySelector('#markdownSource'); source.focus();
    source.setSelectionRange(0, 0); return true; })()`);
  for (const character of MARKERS.recover) await command('Input.insertText', { text: character });
  // Stored: the store has the marker and the editor has nothing pending.
  const stored = await waitFor('the edit to be stored', `(async () => {
    const store = window.markdownVisionReader.getDocument().documentStore;
    const dirty = document.querySelector('#editorDirty').textContent.trim();
    const source = document.querySelector('#markdownSource');
    return { ready: store.revision !== ${Number(before)} && source.value.includes(${JSON.stringify(MARKERS.recover)})
      && !window.markdownVisionReader.isEditingDocumentBusy(), revision: store.revision, dirty }; })()`, 60000);
  if (!stored) return;
  await sleep(500);
  const renderers = hostProcesses().filter((item) => /--type=renderer/.test(item.command));
  if (!renderers.length) return fail('no renderer process to stop');
  log(`recover: stopping ${renderers.length} renderer process(es) at revision ${stored.revision}`);
  const killed = Date.now();
  for (const { pid } of renderers) { try { process.kill(pid); } catch { /* exited */ } }
  await sleep(1500);
  await reconnect();
  const prompt = await waitFor('the recovery prompt', `(() => { const dialog = document.querySelector('#recoveryDialog');
    const open = Boolean(dialog?.open);
    if (open) document.querySelector('#recoveryRecover').click();
    return { ready: open, hidden: document.visibilityState === 'hidden', text: dialog?.textContent.trim().slice(0, 160) }; })()`, 60000);
  if (!prompt) return;
  log(`recover: prompt "${prompt.text}"`);
  const opened = await waitFor('the recovered document', `(async () => { const reader = window.markdownVisionReader;
    const store = reader?.getDocument?.()?.documentStore;
    const error = document.querySelector('#openErrorDialog');
    const ready = Boolean(store) && !reader.isOpeningDocument() && !reader.isLargeDocumentRendering();
    return { ready, revision: store?.revision ?? null, unsaved: reader?.hasUnsavedChanges?.() ?? null,
      error: error?.open ? error.textContent.trim().slice(0, 300) : null, hidden: document.visibilityState === 'hidden' }; })()`);
  if (!opened) return;
  if (opened.error) return fail(`recovery reported: ${opened.error}`);
  if (opened.revision !== stored.revision) return fail(`recovered revision ${opened.revision}, expected ${stored.revision}`);
  const recoveredMs = Date.now() - killed;
  log(`recover: recovered revision ${opened.revision} in ${recoveredMs} ms; unsaved ${opened.unsaved}`);
  if (opened.unsaved !== true) return fail('the recovered edits do not show as unsaved');
  if (!await waitFor('the editor after recovery', editing, 120000)) return;
  await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 's', code: 'KeyS', windowsVirtualKeyCode: 83, modifiers: 2 });
  await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 's', code: 'KeyS', windowsVirtualKeyCode: 83, modifiers: 2 });
  const saved = await waitFor('Save', `(() => { const save = document.querySelector('#editorSave');
    const error = document.querySelector('#editorSaveError');
    const dirty = document.querySelector('#editorDirty').textContent.trim();
    return { ready: save.disabled && document.querySelector('#editorCancelSave').hidden && error.hidden
      && (!dirty || dirty === 'Saved'), error: error.hidden ? '' : error.textContent, dirty }; })()`,
    Math.max(60000, bytes / 1e6 * 1000));
  if (!saved) return;
  const verify = await verifySavedFile(fixture, original, [MARKERS.recover]);
  if (verify.error) { fail(verify.error); return; }
  result.checks.recover = { recoveredMs, revision: opened.revision, totalMs: Date.now() - begun, savedBytes: verify.savedBytes,
    markers: verify.markers };
  log('recover complete', JSON.stringify(result.checks.recover));
}

// SHA-256 of a file with every occurrence of an ASCII marker removed, and
// how many there were.
async function strippedHash(file, marker = null) {
  const crypto = require('node:crypto');
  const digest = crypto.createHash('sha256');
  let count = 0;
  let carry = '';
  const keep = marker ? marker.length - 1 : 0;
  for await (const chunk of fs.createReadStream(file, { encoding: 'latin1', highWaterMark: 4 * 1024 * 1024 })) {
    let text = carry + chunk;
    if (marker) {
      const parts = text.split(marker);
      count += parts.length - 1;
      text = parts.join('');
    }
    carry = keep ? text.slice(Math.max(0, text.length - keep)) : '';
    digest.update(Buffer.from(text.slice(0, text.length - carry.length), 'latin1'));
  }
  digest.update(Buffer.from(carry, 'latin1'));
  return { hex: digest.digest('hex'), count };
}

// The store's content hash: SHA-256 chained over 256 KiB chunks.
// Occurrences of an ASCII word in a file, read in 16 MiB chunks.
function countInFile(file, word) {
  const needle = Buffer.from(word);
  const handle = fs.openSync(file, 'r');
  const chunk = Buffer.alloc(16 * 1024 * 1024 + needle.length);
  let carried = 0;
  let count = 0;
  try {
    for (;;) {
      const read = fs.readSync(handle, chunk, carried, chunk.length - carried, null);
      const length = carried + read;
      let at = chunk.indexOf(needle, 0);
      while (at !== -1 && at + needle.length <= length) { count += 1; at = chunk.indexOf(needle, at + needle.length); }
      if (!read) break;
      const keep = Math.min(length, needle.length - 1);
      chunk.copy(chunk, 0, length - keep, length);
      carried = keep;
    }
  } finally {
    fs.closeSync(handle);
  }
  return count;
}

async function chainHash(file) {
  const crypto = require('node:crypto');
  let hash = Buffer.alloc(32);
  const handle = await fs.promises.open(file, 'r');
  try {
    const buffer = Buffer.alloc(256 * 1024);
    let any = false;
    for (;;) {
      let filled = 0;
      while (filled < buffer.length) {
        const { bytesRead } = await handle.read(buffer, filled, buffer.length - filled, null);
        if (!bytesRead) break;
        filled += bytesRead;
      }
      if (!filled) break;
      any = true;
      hash = crypto.createHash('sha256').update(hash).update(buffer.subarray(0, filled)).digest();
      if (filled < buffer.length) break;
    }
    if (!any) hash = crypto.createHash('sha256').update(hash).digest();
  } finally { await handle.close(); }
  return hash.toString('hex');
}

// Whether the app holds its own copy of an open file of this size.
function hasPrivateCopy(size) {
  if (tauri) return tauri.hasPrivateCopy(size);
  return fs.readdirSync(os.tmpdir()).filter((name) => /^Markdown Vision \{[^}]+\}\.tmp$/.test(name)).some((name) => {
    try { return fs.statSync(path.join(os.tmpdir(), name)).size === size; } catch { return false; }
  });
}

// Another program rewrites the open file; then Save As to a new path (the
// test build skips the dialog), an edit saved there, and the new file
// reopened through Open. The other program's version must stay as it is. The Save As copy
// must equal the document, the later save must go to the new file only,
// and the reopened document must hash as the file on disk.
async function runSaveAsStep({ evaluate, command, sample, traceMemory, stopIfHidden, result, fixture, saveAsPath }) {
  const begun = Date.now();
  const fail = (message) => { result.failures.push(`saveas: ${message}`); log(`saveas failed: ${message}`); return null; };
  // Memory is reported by part: saveas-as, saveas-save, saveas-reopen.
  let part = 'saveas-as';
  const waitFor = async (label, expression, limitMs = timeoutMs) => {
    const started = Date.now();
    let lastLog = started;
    for (;;) {
      const state = await evaluate(expression, 60000);
      if (Date.now() - lastLog > 5000) { lastLog = Date.now(); log(`saveas: waiting for ${label}  ${mib(sample(part, true))} MiB`, JSON.stringify(state)); }
      if (state?.hidden) stopIfHidden(state, `saveas ${label}`);
      if (state?.ready) return state;
      if (showWorkerHeaps) await traceMemory(part);
      sample(part);
      if (Date.now() - started > limitMs) return fail(`${label}: not ready after ${Math.round(limitMs / 1000)} s (${JSON.stringify(state)})`);
      await sleep(250);
    }
  };
  const editing = `(() => { const toggle = document.querySelector('#editorToggle');
    const editing = document.body.classList.contains('is-editing');
    if (!editing && !toggle.disabled && performance.now() - (window.__mvToggleAt || 0) > 2000) {
      window.__mvToggleAt = performance.now(); toggle.click(); }
    const view = document.querySelector('.editor-views [data-view="source"]');
    if (editing && view && view.getAttribute('aria-pressed') !== 'true' && !view.disabled) view.click();
    const source = document.querySelector('#markdownSource');
    return { ready: editing && source && !source.disabled && source.value.length > 0 && source.offsetParent !== null,
      hidden: document.visibilityState === 'hidden' }; })()`;
  const savedState = (name) => `(() => { const save = document.querySelector('#editorSave');
    const error = document.querySelector('#editorSaveError');
    const dirty = document.querySelector('#editorDirty').textContent.trim();
    const current = window.markdownVisionReader.getDocument()?.name;
    return { ready: save.disabled && document.querySelector('#editorCancelSave').hidden && error.hidden
      && (!dirty || dirty === 'Saved') && current === ${JSON.stringify(name)},
      error: error.hidden ? '' : error.textContent, dirty, name: current }; })()`;
  const press = async (key, code, keyCode, modifiers) => {
    for (const type of ['keyDown', 'keyUp']) {
      await command('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: keyCode, modifiers });
    }
  };
  const saveLimit = Math.max(60000, bytes / 1e6 * 1000);
  const newName = path.basename(saveAsPath);
  const source = await strippedHash(fixture);
  const outside = '# Rewritten by another program\n';
  const copyStarted = Date.now();
  while (!hasPrivateCopy(fs.statSync(fixture).size)) {
    if (Date.now() - copyStarted > saveLimit) return fail('the app made no copy of the open file');
    await sleep(100);
  }
  if (!await waitFor('the editor', editing, 120000)) return;
  fs.writeFileSync(fixture, outside);
  const saveAsStarted = Date.now();
  await press('S', 'KeyS', 83, 2 | 8);
  if (!await waitFor('Save As', savedState(newName), saveLimit)) return;
  const saveAsMs = Date.now() - saveAsStarted;
  if ((await strippedHash(saveAsPath)).hex !== source.hex) return fail('the Save As copy differs from the document');
  log(`saveas: saved as ${newName} in ${saveAsMs} ms`);
  // An edit saved now goes to the new file.
  if (!await waitFor('the editor after Save As', editing, 120000)) return;
  await evaluate(`(() => { const source = document.querySelector('#markdownSource'); source.focus();
    source.setSelectionRange(0, 0); return true; })()`);
  for (const character of MARKERS.savedAs) await command('Input.insertText', { text: character });
  await waitFor('the edit after Save As', `({ ready: document.querySelector('#markdownSource').value.includes(${JSON.stringify(MARKERS.savedAs)})
    && !document.querySelector('#editorSave').disabled })`, 60000);
  part = 'saveas-save';
  await press('s', 'KeyS', 83, 2);
  if (!await waitFor('Save after Save As', savedState(newName), saveLimit)) return;
  const edited = await strippedHash(saveAsPath, MARKERS.savedAs);
  if (edited.count !== 1 || edited.hex !== source.hex) return fail(`the save after Save As did not hold exactly the new edit (${edited.count})`);
  if (fs.readFileSync(fixture, 'utf8') !== outside) return fail("Save As changed the other program's file");
  // Reopen the new file through Open.
  part = 'saveas-reopen';
  await evaluate(`(() => { if (document.body.classList.contains('is-editing')) document.querySelector('#editorToggle').click(); return true; })()`);
  if (!await waitFor('the Reader', `(() => { const reader = window.markdownVisionReader;
    const editing = document.body.classList.contains('is-editing');
    if (editing && !document.querySelector('#editorToggle').disabled) document.querySelector('#editorToggle').click();
    return { ready: !editing && !reader.isOpeningDocument() && !reader.isLargeDocumentRendering() }; })()`, 120000)) return;
  const reopenStarted = Date.now();
  const previousStore = await evaluate(`(() => { window.__mvPreviousStore = new WeakRef(window.markdownVisionReader.getDocument().documentStore);
    document.querySelector('#openButton').click(); return true; })()`);
  if (previousStore !== true) return fail('Open could not be started');
  const reopened = await waitFor('the reopened file', `(() => { const reader = window.markdownVisionReader;
    const doc = reader.getDocument(); const store = doc?.documentStore;
    const error = document.querySelector('#openErrorDialog');
    return { ready: Boolean(store) && store !== window.__mvPreviousStore.deref() && doc.name === ${JSON.stringify(newName)}
      && !reader.isOpeningDocument() && !reader.isLargeDocumentRendering(),
      error: error?.open ? error.textContent.trim().slice(0, 200) : null, name: doc?.name,
      contentHash: store?.contentHash ?? null, unsaved: reader.hasUnsavedChanges(), byteLength: store?.byteLength ?? null }; })()`);
  if (!reopened) return;
  if (reopened.error) return fail(`reopen reported: ${reopened.error}`);
  const expected = await chainHash(saveAsPath);
  if (reopened.contentHash !== expected) return fail(`the reopened document hashes ${reopened.contentHash}, the file ${expected}`);
  if (reopened.unsaved) return fail('the reopened document shows unsaved changes');
  result.checks.saveas = { saveAsMs, reopenMs: Date.now() - reopenStarted, totalMs: Date.now() - begun,
    savedBytes: fs.statSync(saveAsPath).size };
  log('saveas complete', JSON.stringify(result.checks.saveas));
}

// Text at the very end of the Reader: the last section, or the last footnote.
function lastText(file) {
  if (!withFootnotes) return 'MV-FIXTURE-LAST';
  const tail = Buffer.alloc(Math.min(1 << 20, fs.statSync(file).size));
  const handle = fs.openSync(file, 'r');
  fs.readSync(handle, tail, 0, tail.length, fs.statSync(file).size - tail.length);
  fs.closeSync(handle);
  return tail.toString('latin1').match(/Remark \d{6}/g)?.at(-1) ?? 'The last note.';
}

async function verifySavedFile(saved, original, extraMarkers = []) {
  const crypto = require('node:crypto');
  const savedBytes = fs.statSync(saved).size;
  const expectedMarkers = { [MARKERS.start]: 1, [MARKERS.middle]: 1, [MARKERS.end]: 1, [MARKERS.undo]: 0 };
  for (const marker of extraMarkers) expectedMarkers[marker] = 1;
  const insertedBytes = MARKERS.start.length + MARKERS.middle.length + MARKERS.end.length
    + extraMarkers.reduce((sum, marker) => sum + marker.length, 0);
  if (savedBytes !== fs.statSync(original).size + insertedBytes) {
    return { error: `saved size ${savedBytes} is not the original plus the typed markers (${insertedBytes} bytes)`, savedBytes };
  }
  // Markers are ASCII, so latin1 text maps one character to one byte. Each
  // chunk drops whole markers and carries back a tail that may hold the
  // start of one.
  const keep = Math.max(...Object.keys(expectedMarkers).map((marker) => marker.length)) - 1;
  const hash = async (file, strip) => {
    const digest = crypto.createHash('sha256');
    const counts = Object.fromEntries(Object.keys(expectedMarkers).map((marker) => [marker, 0]));
    const offsets = {};
    let carry = '';
    let consumed = 0;
    for await (const chunk of fs.createReadStream(file, { encoding: 'latin1', highWaterMark: 4 * 1024 * 1024 })) {
      let text = carry + chunk;
      if (strip) {
        for (const marker of Object.keys(expectedMarkers)) {
          // The offset in the original file, give or take another marker.
          const at = text.indexOf(marker);
          if (at >= 0 && offsets[marker] === undefined) offsets[marker] = consumed + at;
          const parts = text.split(marker);
          counts[marker] += parts.length - 1;
          if (parts.length > 1) text = parts.join('');
        }
      }
      carry = text.slice(Math.max(0, text.length - keep));
      digest.update(Buffer.from(text.slice(0, text.length - carry.length), 'latin1'));
      consumed += text.length - carry.length;
    }
    digest.update(Buffer.from(carry, 'latin1'));
    return { hex: digest.digest('hex'), counts, offsets };
  };
  const [savedHash, originalHash] = await Promise.all([hash(saved, true), hash(original, false)]);
  for (const [marker, count] of Object.entries(expectedMarkers)) {
    if (savedHash.counts[marker] !== count) return { error: `${marker} appears ${savedHash.counts[marker]} times, expected ${count}`, savedBytes };
  }
  if (savedHash.hex !== originalHash.hex) return { error: 'the saved file without the markers differs from the original', savedBytes };
  // Each edit must land in its part of the document: the step covers the
  // start, the middle and the end, not one window.
  const length = fs.statSync(original).size;
  const at = Object.fromEntries([['start', MARKERS.start], ['middle', MARKERS.middle], ['end', MARKERS.end]]
    .map(([where, marker]) => [where, savedHash.offsets[marker] / length]));
  const placed = at.start <= 0.02 && at.middle >= 0.2 && at.middle <= 0.8 && at.end >= 0.98;
  const positions = Object.fromEntries(Object.entries(at).map(([where, fraction]) => [where, Number(fraction.toFixed(4))]));
  if (!placed) return { error: `the edits did not land at the start, middle and end (${JSON.stringify(positions)})`, savedBytes };
  return { savedBytes, markers: savedHash.counts, positions };
}

async function connect(result) {
  if (tauri) return tauri.connect(result);
  let last = 'no DevTools response';
  for (let attempt = 0; attempt < 300; attempt += 1) {
    await sleep(200);
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      last = `targets: ${JSON.stringify(targets.map((target) => ({ type: target.type, url: target.url })))}`;
      const page = targets.find((target) => target.type === 'page' && /index\.html/.test(target.url));
      if (page) {
        const socket = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
        return socket;
      }
    } catch (error) { if (!last.startsWith('targets')) last = `DevTools: ${error.cause?.code || error.message}`; }
  }
  const listed = hostProcesses();
  const withSwitch = listed.filter((item) => item.command.includes('--remote-debugging-port')).length;
  const processes = `${listed.length}, ${withSwitch} with --remote-debugging-port`;
  const browser = listed.find((item) => /msedgewebview2/i.test(item.command) && !/--type=/.test(item.command));
  const browserCommand = browser ? browser.command.slice(0, 700) : 'no browser process';
  throw new Error(`The host did not expose a DevTools page within 60 s. Last ${last}. `
    + `Host exit: ${JSON.stringify(result.hostExit ?? 'still running')}. Host processes: ${processes}. Browser command line: ${browserCommand}`);
}

async function main() {
  validateArguments();
  stopHost();
  const original = ensureFixture();
  // Editing saves over the open file, so the edit step opens a copy.
  const fixture = runs('edit') ? path.join(os.tmpdir(), 'markdown-vision-qa-edit', path.basename(original)) : original;
  if (fixture !== original) {
    fs.mkdirSync(path.dirname(fixture), { recursive: true });
    fs.copyFileSync(original, fixture);
  }
  const result = { host: tauri ? `tauri (${process.platform})` : 'native-cpp', exe, fixture, bytes, standard: responsive ? 'responsive' : 'working',
    budget: { ...budget, peakMiB: mib(budget.peakBytes) }, checks: {}, failures: [],
    ...(tauri && process.env.GITHUB_ACTIONS ? { machine: require('./machine-speed.cjs').machineSpeed() } : {}) };
  const started = Date.now();
  // The isolated test build takes the Save As and Open paths from these.
  const saveAsPath = path.join(path.dirname(fixture), `saved-as-${path.basename(fixture)}`);
  if (fs.existsSync(saveAsPath)) fs.rmSync(saveAsPath);
  const pdfPath = path.join(path.dirname(fixture), `saved-${path.basename(fixture, '.md')}.pdf`);
  for (const file of [...savedPdfFiles(pdfPath), ...pdfTemporaryFiles(pdfPath)]) fs.rmSync(file);
  const printPath = path.join(path.dirname(fixture), `printed-${path.basename(fixture, '.md')}.pdf`);
  fs.rmSync(printPath, { force: true });
  const host = spawn(exe, ['--markdown-vision-detached', fixture], { stdio: tauri?.stdio() ?? 'ignore',
    env: { ...process.env, ...tauri?.environment(), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
      MARKDOWN_VISION_TEST_SAVE_AS_PATH: saveAsPath, MARKDOWN_VISION_TEST_OPEN_PATH: saveAsPath,
      MARKDOWN_VISION_TEST_PRINT_PATH: printPath, MARKDOWN_VISION_TEST_PDF_PATH: pdfPath, ...(pdfPartBytes ? { MARKDOWN_VISION_TEST_PDF_PART_BYTES: String(pdfPartBytes) } : {}),
      ...(collectMib !== null ? { MARKDOWN_VISION_TEST_COLLECT_MIB: collectMib } : {}) } });
  tauri?.launched(host);
  host.on('exit', (code) => { result.hostExit = { code, afterMs: Date.now() - started }; });

  let socket = await connect(result);
  let nextId = 0;
  let closed = false;
  const pending = new Map();
  const workerSessions = new Map();
  const listen = () => {
  socket.onclose = () => { closed = true; };
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
    if (message.method === 'Target.attachedToTarget') {
      workerSessions.set(message.params.sessionId, message.params.targetInfo.url);
      if (showWorkerHeaps) log(`worker started (${workerSessions.size})`);
    }
    if (message.method === 'Target.detachedFromTarget') {
      workerSessions.delete(message.params.sessionId);
      if (showWorkerHeaps) log(`worker ended (${workerSessions.size})`);
    }
    if (showConsole && message.method === 'Runtime.exceptionThrown') {
      const thrown = message.params.exceptionDetails;
      log('uncaught', String(thrown?.exception?.description || thrown?.text || '').slice(0, 600));
    }
    if (showConsole && message.method === 'Runtime.consoleAPICalled') {
      const text = (message.params.args || []).map((arg) => arg.value ?? arg.description ?? '').join(' ');
      log(`console.${message.params.type}: ${text.slice(0, 300)}`);
    }
    // A page dialog blocks the renderer; record it and dismiss it.
    if (message.method === 'Page.javascriptDialogOpening') {
      result.failures.push(`page dialog: ${message.params?.type} ${JSON.stringify(message.params?.message || '')}`);
      log('page dialog', message.params?.type, message.params?.message);
      socket.send(JSON.stringify({ id: ++nextId, method: 'Page.handleJavaScriptDialog', params: { accept: false } }));
    }
  };
  };
  listen();
  // Connects again after the renderer was replaced (the recover step).
  const reconnect = async () => {
    try { socket.close(); } catch { /* closed */ }
    socket = await connect(result);
    closed = false;
    listen();
    if (showConsole) await command('Runtime.enable');
  };
  // Resolves to the expression's value, or to { unresponsive } when the renderer cannot answer.
  const evaluate = (expression, waitMs = 30000) => new Promise((resolve) => {
    if (closed) { resolve({ unresponsive: 'DevTools connection closed' }); return; }
    const id = ++nextId;
    const timer = setTimeout(() => { pending.delete(id); resolve({ unresponsive: `no answer in ${waitMs} ms` }); }, waitMs);
    pending.set(id, (message) => {
      clearTimeout(timer);
      const value = message.result?.result?.value;
      resolve(value !== undefined ? value : { unresponsive: message.result?.exceptionDetails?.text || 'evaluation failed' });
    });
    socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  });
  // Sends a DevTools command, such as typed input.
  const command = (method, params = {}, waitMs = 30000, sessionId = undefined) => new Promise((resolve) => {
    if (closed) { resolve({ error: 'DevTools connection closed' }); return; }
    const id = ++nextId;
    const timer = setTimeout(() => { pending.delete(id); resolve({ error: `no answer in ${waitMs} ms` }); }, waitMs);
    pending.set(id, (message) => { clearTimeout(timer); resolve(message.error ? { error: message.error.message } : message.result); });
    socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  if (showWorkerHeaps) await command('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  const workerHeaps = async () => {
    const heaps = [];
    for (const [sessionId, url] of workerSessions) {
      const usage = await command('Runtime.getHeapUsage', {}, 5000, sessionId);
      // The session's first characters tell workers of one script apart.
      heaps.push(`${path.basename(String(url)).replace(/\.js.*/, '')}#${String(sessionId).slice(0, 4)} `
        + `${Math.round((usage.usedSize || 0) / 1048576)}/${Math.round((usage.totalSize || 0) / 1048576)}`);
    }
    return heaps.join(', ');
  };
  // --worker-heaps: a step's memory with the heaps that make it up, at every
  // look instead of every 2 s.
  const traceMemory = async (step) => {
    const page = await command('Runtime.getHeapUsage', {}, 5000);
    const size = (value) => Math.round((value || 0) / 1048576);
    log(step, `${mib(sample(step, true))} MiB  page ${size(page.usedSize)}/${size(page.totalSize)} embedder ${size(page.embedderHeapUsedSize)}`
      + ` backing ${size(page.backingStorageSize)}  workers: ${await workerHeaps()}`);
  };
  // The workers a step starts with. The recovery step replaces the renderer,
  // so attaching is asked for again.
  const logWorkers = async (step) => {
    if (timeCollections) {
      const before = sample(step, true);
      for (const round of [1, 2]) {
        const from = Date.now();
        await command('HeapProfiler.collectGarbage', {}, 60000);
        log(step, `collection ${round} took ${Date.now() - from} ms, ${mib(before)} MiB before`);
      }
      await sleep(500);
      log(step, `${mib(sample(step, true))} MiB after`);
    }
    if (!showWorkerHeaps) return;
    await command('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
    log(step, `workers before: ${await workerHeaps()}`);
  };
  if (showConsole) await command('Runtime.enable');

  const peak = { privateBytes: 0, workingSet: 0, largestProcess: 0 };
  const phasePeaks = {};
  const phaseProcesses = {};
  let lastSample = 0;
  const sample = (phase, force = false) => {
    if (!force && Date.now() - lastSample < 2000) return null;
    lastSample = Date.now();
    const processes = hostProcesses();
    const total = processes.reduce((sum, item) => sum + item.privateBytes, 0);
    peak.privateBytes = Math.max(peak.privateBytes, total);
    const phaseName = phase.split(' ')[0] === 'after' ? phase.split(' ')[1] : phase.split(' ')[0];
    if (total > (phasePeaks[phaseName] || 0)) {
      // Which processes hold the phase's peak: the WebView2 process type
      // from its command line, private MiB.
      phaseProcesses[phaseName] = processes.map((item) => `${/--type=([\w-]+)/.exec(item.command)?.[1]
        || (/Markdown-Vision\.exe/i.test(item.command) ? 'host' : 'browser')}${/--utility-sub-type=([\w.]+)/.exec(item.command)?.[1]
        ? ':' + /--utility-sub-type=([\w.]+)/.exec(item.command)[1].split('.').pop() : ''} ${mib(item.privateBytes)}`)
        .sort((a, b) => Number(b.split(' ').pop()) - Number(a.split(' ').pop()));
    }
    phasePeaks[phaseName] = Math.max(phasePeaks[phaseName] || 0, total);
    peak.workingSet = Math.max(peak.workingSet, processes.reduce((sum, item) => sum + item.workingSet, 0));
    peak.largestProcess = Math.max(peak.largestProcess, ...processes.map((item) => item.privateBytes), 0);
    if (useGuard && total > guardBytes) {
      throw Object.assign(new Error(`${phase}: ${mib(total)} MiB exceeded the ${mib(guardBytes)} MiB safety stop`), { guard: true });
    }
    return total;
  };

  // A hidden page (host window minimized, or the Windows session locked) gets
  // no animation frames or intersection reports, so the Reader stops moving
  // and every timing taken from then on is meaningless. Stop instead of waiting.
  const stopIfHidden = (state, phase) => {
    if (state?.hidden) {
      throw Object.assign(new Error(`${phase}: the host window is hidden (minimized or the session is locked); `
        + 'the Reader does not render a hidden window, so this run is not valid'), { guard: true });
    }
  };

  try {
    // Open.
    // A recovery prompt left by an earlier run that was stopped with unsaved
    // edits is dismissed; it would hold the startup document.
    const openState = `(() => { const reader = window.markdownVisionReader; const status = document.querySelector('#documentOpenStatus');
      if (document.querySelector('#recoveryDialog')?.open) document.querySelector('#recoveryDiscard').click();
      return { opening: reader?.isOpeningDocument?.(), rendering: reader?.isLargeDocumentRendering?.(),
        name: reader?.getDocument?.()?.name || null, failed: reader?.getDocument?.()?.renderFailed === true,
        progress: status && !status.hidden ? document.querySelector('#documentOpenProgress')?.value ?? null : null,
        text: document.querySelector('#markdownOutput')?.textContent.length || 0,
        nodes: document.getElementsByTagName('*').length, hidden: document.visibilityState === 'hidden' }; })()`;
    let firstContentMs = null;
    let lastLog = 0;
    for (;;) {
      const state = await evaluate(openState, 60000);
      const elapsed = Date.now() - started;
      if (state.unresponsive) { result.failures.push(`open: renderer unresponsive (${state.unresponsive})`); break; }
      stopIfHidden(state, 'open');
      if (firstContentMs === null && state.text > 0) firstContentMs = elapsed;
      if (state.failed) { result.failures.push('open: the document reported a render failure'); break; }
      if (state.name && state.text > 0 && !state.opening && !state.rendering) {
        // Page-relative first content excludes host process and WebView2
        // startup, which vary by about a second between identical runs.
        const pageFirstContent = await evaluate(`performance.getEntriesByName('markdownvision:first-content')[0]?.startTime ?? null`);
        result.checks.open = { firstContentMs, pageFirstContentMs: typeof pageFirstContent === 'number'
          ? Math.round(pageFirstContent) : null, openMs: elapsed, nodes: state.nodes };
        break;
      }
      const total = sample('open');
      if (total !== null && Date.now() - lastLog > 10000) {
        lastLog = Date.now();
        log(`open ${Math.round((state.progress ?? 0) * 100)}%  ${state.nodes.toLocaleString()} DOM nodes  ${mib(total)} MiB`);
      }
      if (elapsed > timeoutMs) { result.failures.push(`open: not finished after ${timeoutMs / 60000} min`); break; }
      await sleep(250);
    }
    sample('after open', true);
    if (result.checks.open) log('open complete', JSON.stringify(result.checks.open));

    // Scroll to the end and back, as a reader dragging the scroll bar would.
    // Each end counts only when its marker is on screen in a rendered page.
    if (result.checks.open && runs('scroll')) {
      const scrollTo = async (where, marker) => {
        const begun = Date.now();
        for (let step = 0; ; step += 1) {
          const state = await evaluate(`(() => { const shell = document.querySelector('#readerShell') || document.scrollingElement;
            shell.scrollTop = ${where === 'end' ? 'shell.scrollHeight' : '0'};
            const box = shell.getBoundingClientRect();
            const visible = [...document.querySelectorAll('#markdownOutput > .large-markdown-section, #markdownOutput > .footnotes')].find((section) => {
              if (section.dataset.readerVirtualized === 'true' || !section.textContent.includes('${marker}')) return false;
              const rect = section.getBoundingClientRect();
              return rect.bottom > box.top && rect.top < box.bottom;
            });
            return { found: Boolean(visible), nodes: document.getElementsByTagName('*').length,
              hidden: document.visibilityState === 'hidden' }; })()`, 60000);
          if (state.unresponsive) { result.failures.push(`scroll ${where}: renderer unresponsive (${state.unresponsive})`); return null; }
          stopIfHidden(state, `scroll ${where}`);
          if (state.found) return { ms: Date.now() - begun, steps: step + 1, nodes: state.nodes };
          sample(`scroll ${where}`);
          if (Date.now() - begun > timeoutMs) { result.failures.push(`scroll ${where}: ${marker} never came into view`); return null; }
          await sleep(250);
        }
      };
      const end = await scrollTo('end', lastText(original));
      const back = end ? await scrollTo('start', 'MV-FIXTURE-FIRST') : null;
      if (end && back) {
        result.checks.scroll = { endMs: end.ms, endSteps: end.steps, backMs: back.ms, backSteps: back.steps, nodes: back.nodes };
        log('scroll complete', JSON.stringify(result.checks.scroll));
      }
      sample('after scroll', true);
    }

    if (result.checks.open && runs('blocks') && (!runs('scroll') || result.checks.scroll)) {
      await runBlocksStep({ evaluate, sample, log, result, bytes, withFootnotes });
      sample('after blocks', true);
    }

    if (result.checks.open && runs('edit') && (!runs('scroll') || result.checks.scroll)) {
      await runEditStep({ evaluate, command, sample, stopIfHidden, result, fixture, original, workerHeaps, port });
      sample('after edit', true);
    }

    if (result.checks.edit && runs('recover')) {
      await runRecoverStep({ evaluate, command, sample, stopIfHidden, result, fixture, original, reconnect });
      sample('after recover', true);
    }

    if (result.checks.recover && runs('saveas')) {
      await logWorkers('saveas');
      await runSaveAsStep({ evaluate, command, sample, traceMemory, stopIfHidden, result, fixture, saveAsPath });
      sample('after saveas', true);
    }

    // Reader Find. Every repeated fixture section renders "Arboryx",
    // "café" and the "example" in its code once ("example.invalid" is in a
    // reference definition, which is not rendered), so their counts equal
    // the number of sections; the end marker is found once.
    if (result.checks.open && runs('find')) {
      await logWorkers('find');
      // An edit step that stopped early leaves the editor open; this step reads
      // the Reader's Find.
      for (let tries = 0; tries < 600; tries += 1) {
        if (await evaluate(`(() => { const toggle = document.querySelector('#editorToggle'), reader = window.markdownVisionReader;
          if (document.body.classList.contains('is-editing') && !toggle.disabled) toggle.click();
          return !document.body.classList.contains('is-editing') && !reader.isLargeDocumentRendering() && !reader.isOpeningDocument(); })()`) === true) break;
        await sleep(200);
      }
      const sections = countInFile(original, 'Arboryx');
      const queries = [
        { query: 'Arboryx', expected: sections, navigate: true },
        { query: 'MV-FIXTURE-LAST', expected: 1 },
        ...(bytes <= 200_000_000 ? [{ query: 'CAFÉ', expected: sections }, { query: 'example', expected: sections }] : []),
      ];
      const state = `window.markdownVisionReader.searchState()`;
      const runFind = async ({ query, expected, navigate }) => {
        const started = Date.now();
        await evaluate(`(() => { if (!document.querySelector('#searchPanel')?.offsetParent) document.querySelector('#searchButton').click();
          const input = document.querySelector('#searchInput');
          input.value = ${JSON.stringify(query)}; input.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
        const check = { query, expected };
        let navigated = 0;
        for (;;) {
          await sleep(100);
          const now = await evaluate(state, 60000);
          if (now?.unresponsive) { result.failures.push(`find ${query}: renderer unresponsive (${now.unresponsive})`); return null; }
          if (check.firstMatchMs === undefined && now.active >= 0 && now.count > 0) check.firstMatchMs = Date.now() - started;
          // Go to the next match while the count is still running.
          if (navigate && now.pending && now.active >= 0 && navigated < 3) {
            const before = now.active;
            const clicked = Date.now();
            await evaluate(`(() => { document.querySelector('#nextSearchMatch').click(); return true; })()`);
            let after = await evaluate(state);
            while (after.active === before && Date.now() - clicked < 10000) { await sleep(20); after = await evaluate(state); }
            for (let wait = 0; wait < 100 && !after.highlighted; wait += 1) { await sleep(20); after = await evaluate(state); }
            check.navigation = [...(check.navigation || []), { ms: Date.now() - clicked, to: after.active, highlighted: after.highlighted,
              whileCounting: after.pending }];
            navigated += 1;
          }
          if (!now.pending && (now.count > 0 || Date.now() - started > 5000)) {
            check.ms = Date.now() - started;
            check.count = now.count;
            check.mismatches = now.mismatches;
            check.stats = now.stats;
            check.skips = now.skips;
            break;
          }
          if (Date.now() - started > timeoutMs) {
            log('find: gave up', query, JSON.stringify(now));
            result.failures.push(`find ${query}: not complete in time`);
            return null;
          }
          sample('find');
        }
        log('find', JSON.stringify(check));
        return check;
      };
      result.checks.find = [];
      for (const query of queries) {
        const check = await runFind(query);
        if (!check) break;
        result.checks.find.push(check);
        if (check.count !== check.expected) result.failures.push(`find ${check.query}: ${check.count} matches, expected ${check.expected}`);
        if (check.mismatches) result.failures.push(`find ${check.query}: ${check.mismatches} pages differ from their worker text`);
        for (const step of check.navigation || []) {
          if (!step.highlighted) result.failures.push(`find ${check.query}: the next match is not shown`);
        }
      }
      // Pages whose DOM search text differs from the worker's.
      const pageCount = await evaluate(`document.querySelector('#markdownOutput').childNodes.length`);
      const differing = [];
      for (const pageIndex of [0, 1, 2, 3, Math.floor(pageCount / 2), pageCount - 2, pageCount - 1]) {
        if (!(pageIndex >= 0 && pageIndex < pageCount)) continue;
        const compared = await evaluate(`window.markdownVisionReader.compareRenderedSearchText(${pageIndex})`, 60000);
        if (compared && compared.same === false) differing.push(compared);
      }
      result.checks.findText = { compared: 7, differing };
      for (const page of differing) log('find: page text differs', JSON.stringify(page));
      if (differing.length) result.failures.push(`find: ${differing.length} pages' DOM text differs from the worker text`);
    }

    if (result.checks.open && runs('features')) {
      await logWorkers('features');
      await require('./driver-features.cjs')({ evaluate, command, sample, stopIfHidden, result, log, bytes,
        file: runs('saveas') ? saveAsPath : fixture, sections: countInFile(original, 'Arboryx') });
    }

    // Print. A document past the page limit asks what to print; a shorter one
    // goes straight to the system, unless the test asks for that dialog. The
    // system's window is replaced by a recorder that holds the print document
    // while Chromium paginates it (Page.printToPDF does the work of the
    // window's preview), then ends as if the window closed. realPrint uses
    // the system's own.
    // Print is disabled while typing is stored and while the Reader takes in
    // edits: wait as a person would. Resolves to the wait (at least 1 ms).
    const printEnabled = async () => {
      const from = Date.now();
      while (Date.now() - from < 120000) {
        if (await evaluate(`!document.querySelector('#printButton').disabled`) === true) return Math.max(1, Date.now() - from);
        await sleep(50);
      }
      return null;
    };
    if (result.checks.open && runs('print')) {
      await logWorkers('print');
      result.checks.print = [];
      // While editing, with no heading between the document's start and the caret.
      const beforeFirstHeading = () => evaluate(`(async () => { const reader = window.markdownVisionReader;
        const caret = document.body.classList.contains('is-editing') ? reader.getEditingCaretOffset() : null;
        if (!Number.isSafeInteger(caret) || caret > 5000) return false;
        const store = reader.getDocument().documentStore, text = await store.readTextRange(0, Math.min(store.length, caret + 200));
        const line = text.indexOf('\\n', caret);
        return !/^ {0,3}#{1,6}[ \\t]/m.test(line < 0 ? text : text.slice(0, line)); })()`);
      const runPrint = async (scope) => {
        const enabled = await printEnabled();
        if (!enabled) { result.failures.push(`print ${scope}: the Print button stayed disabled`); return null; }
        const opened = await evaluate(`(() => {
          window.__mvPrint = { calls: [], started: performance.now() };
          window.__mvSystemPrint ||= window.desktop.printMarkdown;
          window.__markdownVisionPrintDialog = ${scope !== 'document'};
          window.desktop.printMarkdown = () => {
            const target = document.querySelector('#printDocument');
            const text = target?.textContent || '';
            window.__mvPrint.calls.push({ at: performance.now(), sections: target?.childElementCount ?? 0,
              elements: target?.getElementsByTagName('*').length ?? 0, textLength: text.length,
              firstHeading: target?.querySelector('h1, h2, h3, h4, h5, h6')?.textContent.trim() || '',
              first: text.slice(0, 80), last: text.slice(-80), hasEdit: text.includes('MVPRINTEDIT') });
            return new Promise((resolve) => { window.__mvPrint.release = () => resolve(true); });
          };
          document.querySelector('#printButton').click();
          return true;
        })()`);
        if (opened?.unresponsive) { result.failures.push(`print ${scope}: renderer unresponsive`); return null; }
        // The dialog's plan, or a document that prints at once.
        const planned = Date.now();
        let dialog = null;
        for (;;) {
          await sleep(100);
          dialog = await evaluate(`(() => {
            const dialog = document.querySelector('#printDialog');
            const choice = (value) => {
              const input = dialog.querySelector('input[value="' + value + '"]');
              return { disabled: input.disabled, checked: input.checked };
            };
            return { open: dialog.open, note: document.querySelector('#printDialogNote').textContent,
              busy: document.querySelector('#printButton').disabled,
              ready: [...dialog.querySelectorAll('input[name="printScope"]')].some((input) => !input.disabled),
              called: window.__mvPrint.calls.length > 0,
              section: { ...choice('section'), heading: document.querySelector('#printSectionHeading').textContent,
                estimate: document.querySelector('#printSectionEstimate').textContent },
              range: { ...choice('range'), options: document.querySelector('#printRangeEnd').options.length } };
          })()`, 60000);
          if (dialog?.unresponsive) { result.failures.push(`print ${scope}: renderer unresponsive (${dialog.unresponsive})`); return null; }
          if (dialog.called || (dialog.open && dialog.ready)) break;
          if (!dialog.open && !dialog.busy && Date.now() - planned > 15000) {
            const state = await evaluate(`(async () => ({ busy: printBusy,
              status: document.querySelector('#printStatusLabel').textContent, saving: Boolean(window.markdownVisionReader.isSaving?.()), visualDialog: document.querySelector('#visualEditDialog').open,
              editsReady: await window.markdownVisionReader.waitForPendingEdits?.(),
              draft: (() => { const draft = printableDocument(); return draft && { store: Boolean(draft.documentStore),
                revision: draft.storeRevision, chars: draft.content?.length ?? null }; })(),
              readerReady: Boolean(readerPrintVirtualizer(printableDocument())), calls: window.__mvPrint.calls.length,
              ran: await Promise.race([printCurrentDocument().then(() => 'returned', (error) => String(error?.stack || error)),
                new Promise((resolve) => { setTimeout(() => resolve('running'), 3000); })]),
              openNow: document.querySelector('#printDialog').open, callsNow: window.__mvPrint.calls.length }))()`, 60000);
            result.failures.push(`print ${scope}: nothing opened (${JSON.stringify(state)})`);
            return null;
          }
          if (Date.now() - planned > 120000) { result.failures.push(`print ${scope}: the dialog found no choices (${dialog.note})`); return null; }
        }
        const check = { scope, planMs: Date.now() - planned, dialog };
        if (scope !== 'document' && dialog.called) { result.failures.push(`print ${scope}: printed without asking what`); return null; }
        if (scope === 'document' ? !dialog.called : dialog[scope].disabled) {
          check.unavailable = true;
          await evaluate(`(() => { document.querySelector('#printDialogCancel').click(); return true; })()`);
          await sleep(300);
          return check;
        }
        const pick = scope === 'document' ? {} : await evaluate(`(() => {
          const dialog = document.querySelector('#printDialog');
          dialog.querySelector('input[value="${scope}"]').click();
          const select = document.querySelector('#printRangeEnd');
          if (${JSON.stringify(scope)} === 'range') { select.selectedIndex = select.options.length - 1; select.dispatchEvent(new Event('change')); }
          const estimate = ${JSON.stringify(scope)} === 'section' ? '#printSectionEstimate' : '#printRangeEstimate';
          const text = document.querySelector(estimate).textContent;
          const option = select.options[select.selectedIndex]?.textContent || '';
          window.__mvPrint.started = performance.now();
          document.querySelector('#printDialogPrint').click();
          return { estimate: Number(text.replace(/[^0-9]/g, '')) || null, option };
        })()`);
        check.estimatedPages = pick.estimate ?? null;
        if (pick.option) check.option = pick.option;
        const started = Date.now();
        let prepared = null;
        for (;;) {
          await sleep(250);
          sample('print prepare');
          const now = await evaluate(`(() => ({ call: window.__mvPrint.calls[0] || null, started: window.__mvPrint.started,
            status: document.querySelector('#printStatus')?.hidden === false ? document.querySelector('#printStatusLabel')?.textContent : null,
            progress: document.querySelector('#printProgress')?.value ?? null }))()`, 60000);
          if (now?.unresponsive) { result.failures.push(`print ${scope}: renderer unresponsive (${now.unresponsive})`); return null; }
          if (now.call) { prepared = { ...now.call, prepareMs: Math.round(now.call.at - now.started) }; delete prepared.at; break; }
          if (/could not/i.test(now.status || '')) { result.failures.push(`print ${scope}: ${now.status}`); return null; }
          if (Date.now() - started > timeoutMs) { result.failures.push(`print ${scope}: not prepared in time (progress ${now.progress})`); return null; }
        }
        sample('print prepared', true);
        check.prepared = prepared;
        if (scope === 'document') {
          const first = await evaluate(`document.querySelector('#printDocument')?.textContent.includes('MV-FIXTURE-FIRST')`);
          const last = await evaluate(`document.querySelector('#printDocument')?.textContent.includes('MV-FIXTURE-LAST')`);
          if (!first || !last) result.failures.push(`print document: the print document lacks the ${!first ? 'first' : 'last'} marker`);
        } else if (scope === 'section' && dialog.section.heading) {
          // The markers typed at the start take in the first heading's #, so no
          // heading may come before the caret. The dialog then says so.
          const wanted = await beforeFirstHeading() ? 'From the current position' : prepared.firstHeading;
          if (!wanted || dialog.section.heading !== wanted) {
            result.failures.push(`print section: starts at "${prepared.firstHeading}", and the dialog says "${dialog.section.heading}"`);
          }
        }
        // Chromium's pagination of the prepared document.
        const paginateStarted = Date.now();
        let guardError = null;
        const sampler = setInterval(() => {
          try { sample('print paginate'); } catch (error) { guardError ||= error; }
        }, 1000);
        // Only Chromium can paginate for the check.
        const pdf = tauri ? null : await command('Page.printToPDF', { printBackground: true, transferMode: 'ReturnAsStream',
          preferCSSPageSize: true, ...pdfOptions }, timeoutMs).finally(() => clearInterval(sampler));
        if (tauri) clearInterval(sampler);
        if (guardError) throw guardError;
        if (!pdf) check.paginated = false;
        else if (pdf.error) result.failures.push(`print ${scope}: Chromium could not paginate (${pdf.error})`);
        else {
          let bytesRead = 0;
          let pages = 0;
          let carry = '';
          const saved = savePdfDirectory ? fs.openSync(path.join(savePdfDirectory, `${scope.replace(/\W+/g, '-')}.pdf`), 'w') : null;
          for (;;) {
            const chunk = await command('IO.read', { handle: pdf.stream, size: 8 << 20 }, 120000);
            if (chunk.error) { result.failures.push(`print ${scope}: reading the PDF failed (${chunk.error})`); break; }
            const data = chunk.base64Encoded ? Buffer.from(chunk.data, 'base64').toString('latin1') : chunk.data;
            if (saved !== null) fs.writeSync(saved, Buffer.from(data, 'latin1'));
            bytesRead += data.length;
            const text = carry + data;
            pages += (text.match(/\/Type\s*\/Page(?![s\w])/g) || []).length;
            carry = text.slice(-32).replace(/\/Type\s*\/Page(?![s\w])[\s\S]*$/, '');
            sample('print paginate');
            if (chunk.eof) break;
          }
          await command('IO.close', { handle: pdf.stream });
          if (saved !== null) fs.closeSync(saved);
          check.paginateMs = Date.now() - paginateStarted;
          check.pdfBytes = bytesRead;
          check.pages = pages;
          if (!pages) result.failures.push(`print ${scope}: the PDF has no pages`);
          if (check.estimatedPages && pages && (pages > check.estimatedPages * 2 || pages < check.estimatedPages / 2)) {
            result.failures.push(`print ${scope}: ${pages} pages, estimated ${check.estimatedPages}`);
          }
        }
        sample('print paginated', true);
        await evaluate(`(() => { window.__mvPrint.release?.(); return true; })()`);
        // The draft and the Reader are intact afterwards.
        const afterStarted = Date.now();
        let after = null;
        while (Date.now() - afterStarted < 60000) {
          await sleep(250);
          after = await evaluate(`(() => ({ printing: Boolean(document.querySelector('#printButton')?.disabled),
            printChildren: document.querySelector('#printDocument')?.childElementCount ?? -1,
            readerPages: document.querySelector('#markdownOutput')?.childNodes.length ?? 0,
            length: window.markdownVisionReader.getDocument()?.sourceLength ?? null }))()`, 60000);
          if (after?.unresponsive || (!after.printing && after.printChildren === 0)) break;
        }
        check.after = after;
        if (after?.unresponsive) result.failures.push(`print ${scope}: renderer unresponsive afterwards (${after.unresponsive})`);
        else if (!after.readerPages) result.failures.push(`print ${scope}: the Reader is empty afterwards`);
        return check;
      };
      // The whole document through the system itself. On Windows its print
      // window opens: the pages it counts must be the document's, and stay in
      // the app until it closes. On macOS and Linux the test build prints to a
      // file in place of the window, through the same code.
      const realPrint = async () => {
        await printEnabled();
        const printed = () => evaluate(`(() => ({ sections: document.querySelector('#printDocument').childElementCount,
          busy: document.querySelector('#printButton').disabled, status: document.querySelector('#printStatusLabel').textContent }))()`, 60000);
        await evaluate(`(() => { window.desktop.printMarkdown = window.__mvSystemPrint; window.__markdownVisionPrintDialog = false;
          document.querySelector('#printButton').click(); return true; })()`);
        const check = {};
        const until = async (what, test, limit = 60000) => {
          const from = Date.now();
          while (Date.now() - from < limit) { const value = await test(); if (value) return value; await sleep(250); }
          throw new Error(`${what} (${JSON.stringify(await printed())})`);
        };
        try {
          const expected = result.checks.print.find((item) => item.scope === 'document')?.pages;
          if (tauri) {
            await until('printing did not end', async () => !(await printed()).busy);
            const read = fs.existsSync(printPath) ? tauri.readPdf(printPath, tauri.readPdf(printPath, 1).pages) : { error: 'no file' };
            Object.assign(check, read);
            if (!(read.pages > 1) || read.letters.some((count) => !count)) throw new Error(`the printed file is blank or missing (${JSON.stringify(read)})`);
          } else {
            const target = await until('the print window did not open', async () =>
              (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((item) => item.url.startsWith('edge://print')));
            const preview = new WebSocket(target.webSocketDebuggerUrl);
            await new Promise((resolve, reject) => { preview.onopen = resolve; preview.onerror = reject; });
            // The preview's elements are in shadow trees.
            const inPreview = (expression) => new Promise((resolve) => {
              preview.onmessage = ({ data }) => resolve(JSON.parse(data).result?.result?.value ?? null);
              preview.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { returnByValue: true, expression: `(() => {
                const all = []; const walk = (root) => { for (const node of root.querySelectorAll('*')) { all.push(node); if (node.shadowRoot) walk(node.shadowRoot); } };
                walk(document); return (${expression}); })()` } }));
            });
            check.sheets = await until('the preview counted no pages', () => inPreview(`Number(all.filter((node) => !node.children.length)
              .map((node) => /^Total: ([\\d,]+) (?:sheet|page)/.exec(node.textContent.trim())?.[1]?.replace(/,/g, '')).find(Boolean)) || 0`));
            check.open = await printed();
            if (!check.open.sections || !check.open.busy) throw new Error('the app cleared the pages while the print window was open');
            if (expected && (check.sheets < expected / 2 || check.sheets > expected * 2)) throw new Error(`the print window has ${check.sheets} pages of ${expected}`);
            await inPreview("setTimeout(() => all.find((node) => /button/i.test(node.tagName) && node.textContent.trim() === 'Cancel').click(), 50)");
            preview.close();
          }
          check.after = await until('the app did not take back the pages', async () => { const now = await printed(); return !now.busy && !now.sections && now; });
          if (check.after.status) throw new Error(check.after.status);
        } catch (error) { result.failures.push(`print through the system: ${error.message}`); }
        fs.rmSync(printPath, { force: true });
        return check;
      };
      // Below the limit the whole document prints at once; above it the app
      // asks, and the longest range still prints.
      // The limit is 1,000 estimated pages: about 0.8 MB of the mixed fixture.
      // Read from the middle, where the fixture's sections are short
      // ("Fixture start" covers the whole document).
      await evaluate(`(() => { const shell = document.querySelector('#readerShell');
        shell.scrollTop = Math.floor(shell.scrollHeight / 2); return true; })()`);
      for (let tries = 0; tries < 40; tries += 1) {
        await sleep(250);
        const visible = await evaluate(`(() => { const shell = document.querySelector('#readerShell').getBoundingClientRect();
          return [...document.querySelectorAll('#markdownOutput h2')].some((heading) => {
            const box = heading.getBoundingClientRect(); return box.top >= shell.top && box.bottom <= shell.bottom; }); })()`);
        if (visible === true) break;
      }
      const scopes = bytes <= 600_000 ? ['document', 'section'] : ['document', 'section', 'range'];
      for (const scope of scopes) {
        const check = await runPrint(scope);
        if (!check) break;
        log('print', JSON.stringify(check));
        result.checks.print.push(check);
        if (scope === 'document' && bytes <= 600_000 && check.unavailable) result.failures.push('print: the whole document is unavailable');
        if (scope === 'document' && bytes >= 1_500_000 && !check.unavailable) result.failures.push('print: the whole document prints above the page limit');
        if (scope !== 'document' && check.unavailable) result.failures.push(`print: ${scope} is unavailable`);
      }
      if (bytes <= 600_000) {
        const check = await realPrint();
        log('print', JSON.stringify(check));
        result.checks.realPrint = check;
      }
      // While editing, the caret chooses the current section.
      if (showWorkerHeaps) log('print: opening the editor');
      const editing = await evaluate(`(() => { if (!document.body.classList.contains('is-editing')) document.querySelector('#editorToggle').click(); return true; })()`);
      let caret = null;
      for (let tries = 0; tries < 80 && editing === true; tries += 1) {
        await sleep(250);
        // The editor may open in Visual view; the edit is typed in Markdown
        // view, whose text box must be shown to take it.
        caret = await evaluate(`(() => { const source = document.querySelector('#markdownSource');
          const view = document.querySelector('.editor-views [data-view="source"]');
          if (view && view.getAttribute('aria-pressed') !== 'true' && !view.disabled) view.click();
          if (source.disabled || source.offsetParent === null) return null;
          source.focus(); if (document.activeElement !== source) return null;
          return window.markdownVisionReader.getEditingCaretOffset?.() ?? null; })()`);
        if (Number.isSafeInteger(caret)) break;
      }
      if (!Number.isSafeInteger(caret)) result.failures.push('print: no caret offset while editing');
      else {
        // An edit the Reader has not shown: Print must bring it in first.
        if (showWorkerHeaps) log('print: typing an edit');
        await evaluate(`(() => { const source = document.querySelector('#markdownSource'); source.focus();
          const line = source.value.indexOf('\\n', source.selectionStart);
          const at = line < 0 ? source.value.length : line; source.setSelectionRange(at, at); return true; })()`);
        await command('Input.insertText', { text: '\n\nMVPRINTEDIT\n\n' });
        if (await evaluate(`document.querySelector('#markdownSource').value.includes('MVPRINTEDIT')`) !== true) {
          result.failures.push('print: the edit could not be typed');
        }
        if (showWorkerHeaps) log('print: printing the edit');
        const check = await runPrint('section');
        if (!check) result.failures.push('print: nothing printed after an edit');
        if (check) {
          if (!check.unavailable && !check.prepared?.hasEdit) {
            result.failures.push('print: the section printed while editing lacks the edit');
            // Where the edit and the caret are, and the page printed.
            log('print: edit missing', JSON.stringify(await evaluate(`(async () => { const source = document.querySelector('#markdownSource');
              const reader = window.markdownVisionReader; const store = reader.getPrintDraft()?.documentStore;
              const caret = reader.getEditingCaretOffset(); const at = source.value.indexOf('MVPRINTEDIT');
              const from = Math.max(0, caret - 200);
              return { caret, windowStart: caret - source.selectionStart, selection: source.selectionStart, editInWindow: at,
                editOffset: at < 0 ? null : caret - source.selectionStart + at, length: store?.length, revision: store?.revision,
                around: await store?.readTextRange(from, Math.min(store.length, caret + 200), { maxChars: 400 }),
                pages: [...document.querySelector('#markdownOutput').childNodes].map((node) => [node.dataset?.sourceStart, node.dataset?.sourceEnd])
                  .filter(([start, end]) => Number(end) > caret - 60000 && Number(start) < caret + 60000) }; })()`, 60000)));
          }
          check.scope = 'section while editing';
          check.caret = caret;
          check.caretAfter = await evaluate(`window.markdownVisionReader.getEditingCaretOffset?.() ?? null`);
          if (!Number.isSafeInteger(check.caretAfter) || Math.abs(check.caretAfter - caret) > 1000) {
            result.failures.push(`print: the caret moved from ${caret} to ${check.caretAfter}`);
          }
          log('print', JSON.stringify(check));
          result.checks.print.push(check);
          if (check.unavailable) result.failures.push('print: the current section is unavailable while editing');
          else if (!/\S/.test(check.prepared?.firstHeading || '') && !await beforeFirstHeading()) {
            result.failures.push('print: the section printed while editing has no heading');
          }
        }
      }
      await evaluate(`(() => { if (document.body.classList.contains('is-editing')) document.querySelector('#editorToggle').click(); return true; })()`);
    }

    // The whole document to a PDF file, as a person would: Print, then the
    // PDF choice. The test build saves to MARKDOWN_VISION_TEST_PDF_PATH.
    if (result.checks.open && runs('pdf')) {
      await logWorkers('pdf');
      const check = {};
      result.checks.pdf = check;
      check.enabledMs = await printEnabled();
      // The Reader is hidden while later batches are written: it must come
      // back where it was. Start from the middle of the document.
      const readerPlace = () => evaluate(`(() => { const shell = document.querySelector('#readerShell');
        const box = shell.getBoundingClientRect();
        const section = document.elementsFromPoint(box.left + box.width / 2, box.top + box.height / 2)
          .map((element) => element.closest?.('#markdownOutput > *')).find(Boolean);
        return { scrollTop: Math.round(shell.scrollTop), section: section ? section.dataset.sourceStart ?? 'no range' : null,
          offset: section ? Math.round(section.getBoundingClientRect().top - box.top) : null, width: Math.round(box.width) }; })()`, 60000);
      const settledPlace = async () => {
        let last = await readerPlace();
        for (let tries = 0; tries < 40; tries += 1) {
          await sleep(250);
          const now = await readerPlace();
          if (now?.section && JSON.stringify(now) === JSON.stringify(last)) return now;
          last = now;
        }
        return last;
      };
      // Closing the editor puts the Reader back at its own place a moment
      // later, so ask again until the middle holds.
      for (let tries = 0; tries < 10 && !(check.placeBefore?.scrollTop > 0); tries += 1) {
        await evaluate(`(() => { const shell = document.querySelector('#readerShell'); shell.scrollTop = shell.scrollHeight / 2; return true; })()`);
        check.placeBefore = await settledPlace();
      }
      if (!(check.placeBefore?.scrollTop > 0)) result.failures.push('pdf: the Reader could not be scrolled to the middle first');
      await evaluate(`(() => { window.__markdownVisionPrintDialog = true; document.querySelector('#printButton').click(); return true; })()`);
      const planned = Date.now();
      let dialog = null;
      while (Date.now() - planned < 120000) {
        await sleep(200);
        dialog = await evaluate(`(() => { const dialog = document.querySelector('#printDialog');
          const input = dialog.querySelector('input[value="pdf"]');
          return { open: dialog.open, shown: !document.querySelector('#printPdfChoice').hidden, disabled: input.disabled,
            ready: [...dialog.querySelectorAll('input[name="printScope"]')].some((item) => !item.disabled),
            estimate: Number(document.querySelector('#printPdfEstimate').textContent.replace(/[^0-9]/g, '')) || null,
            note: document.querySelector('#printDialogNote').textContent,
            busy: document.querySelector('#printButton').disabled, saving: Boolean(window.markdownVisionReader?.isSaving?.()),
            editing: document.body.classList.contains('is-editing'),
            status: document.querySelector('#printStatus').hidden ? null : document.querySelector('#printStatusLabel').textContent,
            dialogs: [...document.querySelectorAll('dialog[open]')].map((item) => item.id) }; })()`, 60000);
        if (!dialog?.unresponsive && dialog.status && !(check.statuses ||= []).includes(dialog.status)) check.statuses.push(dialog.status);
        if (dialog?.unresponsive || (dialog.open && dialog.ready)) break;
        // Print is neither preparing nor open: the click did nothing.
        if (!dialog.open && !dialog.busy && Date.now() - planned > 15000) break;
      }
      check.planMs = Date.now() - planned;
      check.dialog = dialog;
      if (!dialog?.open || !dialog.ready || !dialog.shown || dialog.disabled) {
        result.failures.push(`pdf: the PDF choice is unavailable (${JSON.stringify({ ...dialog, statuses: check.statuses })})`);
      } else {
        check.estimatedPages = dialog.estimate;
        check.batchPages = pdfBatchPages || null;
        const button = await evaluate(`(() => { ${pdfCss ? `document.head.append(Object.assign(document.createElement('style'), { textContent: ${JSON.stringify(pdfCss)} }));` : ''}
          ${pdfBatchPages ? `window.__markdownVisionPdfBatchPages = ${pdfBatchPages};` : ''}
          document.querySelector('#printDialog input[value="pdf"]').click();
          const label = document.querySelector('#printDialogPrint').textContent;
          document.querySelector('#printDialogPrint').click(); return label; })()`);
        check.button = button;
        const started = Date.now();
        let state = null;
        let lastLog = 0;
        // Seconds, total private MiB, renderer private MiB, JS heap MiB.
        check.series = [];
        for (;;) {
          await sleep(1000);
          sample('pdf');
          state = await evaluate(`(() => ({ status: document.querySelector('#printStatus').hidden ? null
              : document.querySelector('#printStatusLabel').textContent,
            busy: Boolean(document.querySelector('#printButton')?.disabled),
            heap: performance.memory?.usedJSHeapSize ?? 0 }))()`, 120000);
          if (check.series.length < 4000 && !state?.unresponsive) {
            const processes = hostProcesses();
            const renderer = processes.filter((item) => /--type=renderer/.test(item.command))
              .reduce((largest, item) => Math.max(largest, item.privateBytes), 0);
            check.series.push([Math.round((Date.now() - started) / 1000), mib(processes.reduce((sum, item) => sum + item.privateBytes, 0)),
              mib(renderer), mib(state.heap)]);
          }
          if (state?.unresponsive) { result.failures.push(`pdf: renderer unresponsive (${state.unresponsive})`); break; }
          if (/could not/i.test(state.status || '')) { result.failures.push(`pdf: ${state.status}`); break; }
          if (!state.busy && state.status === null && savedPdfFiles(pdfPath).length) break;
          if (Date.now() - lastLog > 60000) {
            lastLog = Date.now();
            const partial = pdfTemporaryFiles(pdfPath).reduce((sum, file) => sum + (fs.existsSync(file) ? fs.statSync(file).size : 0), 0);
            log('pdf', `${state.status} after ${Math.round((Date.now() - started) / 1000)} s, ${(partial / 1048576).toFixed(0)} MiB written`);
            if (showWorkerHeaps) log('pdf', `workers: ${await workerHeaps()}`);
            if (showAllocators) log('pdf', `allocators: ${await allocatorDump(port).catch((error) => error.message)}`);
          }
          // 100 MB takes about 11 minutes.
          if (Date.now() - started > Math.max(timeoutMs, bytes / 100e6 * 20 * 60000)) { result.failures.push(`pdf: not written in time (${state.status})`); break; }
        }
        check.ms = Date.now() - started;
        sample('pdf written', true);
        check.placeAfter = await settledPlace();
        if (!check.placeBefore?.section || check.placeAfter?.section !== check.placeBefore.section
            || Math.abs(check.placeAfter.offset - check.placeBefore.offset) > 40) {
          result.failures.push(`pdf: the Reader moved from ${JSON.stringify(check.placeBefore)} to ${JSON.stringify(check.placeAfter)}`);
        }
        const files = savedPdfFiles(pdfPath);
        if (files.length) {
          const { checkPdfParts } = require('./pdf-structure.cjs');
          const checkedAt = Date.now();
          const structure = checkPdfParts(files);
          check.checkMs = Date.now() - checkedAt;
          check.files = files.map((file, index) => ({ name: path.basename(file), bytes: structure.parts[index].bytes,
            pages: structure.parts[index].pages }));
          check.bytes = structure.bytes;
          check.pages = structure.pages;
          check.objects = structure.objects;
          check.links = { ...structure.links, unresolved: structure.links.unresolved.slice(0, 10),
            unresolvedCount: structure.links.unresolved.length };
          check.destinations = structure.parts.reduce((sum, part) => sum + Object.keys(part.destinations).length, 0);
          if (structure.problems.length) result.failures.push(`pdf: ${structure.problems.length} structure problems: ${structure.problems.slice(0, 5).join('; ')}`);
          if (structure.links.unresolved.length) result.failures.push(`pdf: ${structure.links.unresolved.length} links do not resolve`);
          // The fixture's first page links to its last section and back.
          // WebKitGTK writes no links into a PDF file.
          // With --footnotes also to its note and back, within the PDF's pages.
          const expectedLinks = tauri && process.platform === 'linux' ? 0 : withFootnotes ? 4 + (bytes >= 100_000 ? require('../generate-large-document.cjs').unusualNotes.links : 0) : 2;
          if (structure.links.internal + structure.links.remote !== expectedLinks) {
            result.failures.push(`pdf: ${structure.links.internal} links within the document, expected ${expectedLinks}; unnamed ${structure.parts.map((part) => part.links.unnamed)}, named ${structure.parts.map((part) => part.links.names.join(' ')).join(' | ').slice(0, 900)}`);
          }
          if (check.estimatedPages && (check.pages > check.estimatedPages * 2 || check.pages < check.estimatedPages / 2)) {
            result.failures.push(`pdf: ${check.pages} pages, estimated ${check.estimatedPages}`);
          }
          const limit = pdfPartBytes || 2e9;
          for (const file of check.files) {
            if (file.bytes >= 2 ** 31) result.failures.push(`pdf: ${file.name} is ${file.bytes} bytes, past 2 GiB`);
          }
          if (files.length > 1 && check.files.slice(0, -1).some((file) => file.bytes < limit / 2 && !pdfPartBytes)) {
            result.failures.push('pdf: a part other than the last is under half the part size');
          }
          // The system's own PDF reader opens each part and reads its first
          // and last pages (on Windows, draws them).
          const windowsAt = Date.now();
          check.windows = [];
          for (const [index, file] of files.entries()) {
            const pages = check.files[index].pages;
            if (tauri) {
              const read = tauri.readPdf(file, pages);
              check.windows.push(read);
              if (read.pages !== pages) result.failures.push(`pdf: the system reads ${read.pages ?? read.error} pages of ${pages} in ${path.basename(file)}`);
              else if (read.letters.some((count) => !count)) result.failures.push(`pdf: the first or last page of ${path.basename(file)} has no text`);
              // With footnotes the counts above cover the links.
              if (read.links && !withFootnotes && files.length === 1 && JSON.stringify(read.links) !== JSON.stringify(['Fixture end', 'Sample section'])) {
                result.failures.push(`pdf: the links on the first and last pages lead to ${JSON.stringify(read.links)}`);
              }
              continue;
            }
            const windows = require('child_process').spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
              path.join(__dirname, 'windows-pdf-pages.ps1'), '-Path', file, '-Render', `1,${pages}`],
            { encoding: 'utf8', timeout: 30 * 60000 });
            let read;
            try { read = JSON.parse(windows.stdout.trim()); } catch { read = { error: (windows.stderr || windows.stdout || '').slice(0, 300) }; }
            check.windows.push({ pages: read.pages, error: read.error, drawn: (read.rendered || []).map((page) => page.pngBytes) });
            if (read.pages !== pages) result.failures.push(`pdf: Windows reads ${read.pages ?? read.error} pages of ${pages} in ${path.basename(file)}`);
            else if ((read.rendered || []).length !== Math.min(2, pages) || read.rendered.some((page) => page.pngBytes < 1000)) {
              result.failures.push(`pdf: Windows could not draw the first and last pages of ${path.basename(file)}`);
            }
          }
          check.windowsMs = Date.now() - windowsAt;
          if (!keepPdf) for (const file of files) fs.rmSync(file);
        } else if (!result.failures.some((failure) => failure.startsWith('pdf'))) result.failures.push('pdf: no file was written');
        // After a timeout the host still holds its files; they go at the next run.
        if (!result.failures.some((failure) => failure.startsWith('pdf: not written in time'))) {
          for (const file of pdfTemporaryFiles(pdfPath)) {
            result.failures.push(`pdf: ${path.basename(file)} was left behind`);
            try { fs.rmSync(file); } catch { /* still open */ }
          }
        }
        const after = await evaluate(`(() => ({ printChildren: document.querySelector('#printDocument')?.childElementCount ?? -1,
          readerPages: document.querySelector('#markdownOutput')?.childNodes.length ?? 0 }))()`, 60000);
        check.after = after;
        if (after?.unresponsive) result.failures.push('pdf: renderer unresponsive afterwards');
        else if (after.printChildren !== 0 || !after.readerPages) result.failures.push(`pdf: not cleaned up afterwards (${JSON.stringify(after)})`);
        log('pdf', JSON.stringify({ ms: check.ms, pages: check.pages, estimate: check.estimatedPages, bytes: check.bytes,
          objects: check.objects, parts: check.files?.length, links: check.links?.internal, remote: check.links?.remote,
          windows: check.windows?.map((read) => read.pages ?? read.error) }));
      }
    }
  } catch (error) {
    if (!error.guard) throw error;
    result.failures.push(error.message);
  } finally {
    result.peak = { privateMiB: mib(peak.privateBytes), workingSetMiB: mib(peak.workingSet), largestProcessMiB: mib(peak.largestProcess),
      byPhaseMiB: Object.fromEntries(Object.entries(phasePeaks).map(([name, bytes]) => [name, mib(bytes)])),
      processesAtPeak: phaseProcesses };
    try { socket.close(); } catch { /* closed */ }
    stopHost();
    tauri?.close();
  }

  // Compare against the standard. CI's machines are slower than the PC it was
  // set on: there a time may take as much longer as a fixed workload does,
  // and a time over the plain standard is listed even when that allows it.
  // On macOS a time is only listed, however long (the owner, 20 December).
  const overStandard = (label, ms, standardMs, factor = 1) => {
    if (!(ms > standardMs)) return;
    const limit = Math.round(standardMs * factor);
    if (ms > limit && process.platform === 'darwin') (result.overStandard ||= []).push(`${label} ${ms} ms > ${limit} ms (reported only on macOS)`);
    else if (ms > limit) result.failures.push(`${label} ${ms} ms > ${limit} ms`);
    else (result.overStandard ||= []).push(`${label} ${ms} ms > ${standardMs} ms, allowed up to ${limit} ms on this machine`);
  };
  const { thread = 1, pool = 1 } = result.machine || {};
  const open = smoke ? null : result.checks.open;
  if (smoke) result.standard += ' (smoke: timing not enforced)';
  if (until !== 'print') result.standard += ` (through ${until})`;
  if (!result.checks.open) result.failures.push('open did not complete');
  else if (runs('scroll') && !result.checks.scroll) result.failures.push('scroll to the end and back did not complete');
  else if (runs('edit') && !result.checks.edit) result.failures.push('edit, Undo, Redo and Save did not complete');
  else if (runs('recover') && !result.checks.recover) result.failures.push('recovery after the renderer was killed did not complete');
  else if (runs('saveas') && !result.checks.saveas) result.failures.push('Save As and reopen did not complete');
  else if (runs('find') && !result.checks.find) result.failures.push('find did not complete');
  else if (runs('print') && !result.checks.print) result.failures.push('print did not complete');
  if (!smoke && result.checks.edit && budget.typingP95Ms && result.checks.edit.typingP95Ms > budget.typingP95Ms) {
    // A document shown whole in the text box costs WebKit what it lays out
    // after the caret: there the app may add little to a bare box's time.
    const bare = result.checks.textBox;
    const engineMs = tauri && bare && result.checks.formatting?.wholeInWindow ? Math.max(...bare.insert.slice(1)) : 0;
    overStandard('typing p95', result.checks.edit.typingP95Ms, budget.typingP95Ms,
      Math.max(thread, engineMs ? (engineMs + 25 * thread) / budget.typingP95Ms : 0));
  }
  const firstContent = open?.pageFirstContentMs ?? open?.firstContentMs;
  if (open) overStandard('first content', firstContent, budget.firstContentMs, thread);
  if (open && budget.openMs) overStandard('open', open.openMs, budget.openMs, thread);
  // Phase 4 exit: the first match under 1 s and the full count under the
  // find budget (10 s at 100 MB); at 1 GB the count is exact and navigation
  // works while counting.
  for (const check of (!smoke && Array.isArray(result.checks.find) ? result.checks.find : [])) {
    if (budget.findMs) overStandard(`find ${check.query}`, check.ms, budget.findMs, pool);
    if (budget.firstMatchMs && check.query === 'Arboryx') {
      overStandard(`find ${check.query}: first match`, check.firstMatchMs, budget.firstMatchMs, thread);
    }
  }
  if (peak.privateBytes > budget.peakBytes) {
    const over = `peak private memory ${mib(peak.privateBytes)} MiB > ${mib(budget.peakBytes)} MiB`;
    if (budget.peakReportedOnly) (result.overStandard ||= []).push(`${over} (reported only at this size)`);
    else result.failures.push(over);
  }
  result.passed = result.failures.length === 0;

  const report = JSON.stringify(result, null, 2);
  if (outFile) fs.writeFileSync(path.resolve(outFile), report + '\n');
  console.log(report);
  if (result.overStandard) console.log(`Over the plain standard, not failed:\n  - ${result.overStandard.join('\n  - ')}`);
  console.log(result.passed ? `PASS: ${result.standard} standard at ${bytes.toLocaleString()} bytes`
    : `FAIL: ${result.standard} standard at ${bytes.toLocaleString()} bytes\n  - ${result.failures.join('\n  - ')}`);
  if (result.passed && tauri && process.env.GITHUB_ACTIONS) {
    const { open, scroll, edit, recover, saveas, find } = result.checks;
    console.log(`::notice title=${result.host} at ${bytes.toLocaleString()} bytes passed::${[...(result.overStandard || []), ''].join('%0A')}${JSON.stringify({ machine: result.machine, peak: result.peak, open, scroll, edit, recover, saveas, find })}`);
  }
  if (!result.passed && process.env.GITHUB_ACTIONS) {
    console.log(`::error title=Native document check failed::${[...result.failures, ...(result.overStandard || []), JSON.stringify({ machine: result.machine, peak: result.peak, checks: result.checks, hostExit: result.hostExit })].join('%0A')}`);
  }
  process.exitCode = result.passed ? 0 : 1;
}

const limitMinutes = Number(argument('limit-minutes', '0'));
if (limitMinutes) {
  setTimeout(() => {
    const report = [`The check was still running after ${limitMinutes} minutes.`, ...recentLog];
    console.error(report.join('\n'));
    if (process.env.GITHUB_ACTIONS) console.log(`::error title=Native document check stopped::${report.join('%0A')}`);
    try { stopHost(); } catch { /* best effort */ }
    process.exit(3);
  }, limitMinutes * 60000).unref();
}

// Ends the run even while something of the app still holds a pipe open.
main().then(() => process.stdout.write('', () => process.exit())).catch((error) => {
  console.error(error);
  if (process.env.GITHUB_ACTIONS) console.log(`::error title=Native document check error::${String(error?.stack || error).split(/\r?\n/).slice(0, 8).join('%0A')}`);
  try { stopHost(); } catch { /* best effort */ }
  process.exitCode = 2;
  process.stdout.write('', () => process.exit());
});
