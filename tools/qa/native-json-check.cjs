// Acceptance check for large JSON files in the shipping Windows host.
//
//   node tools/qa/native-json-check.cjs --exe dist/BUILD/Markdown-Vision.exe [--bytes 3000000] [--out FILE.json] [--port N]
//
// The Markdown checks (native-cpp-large-document.cjs) never open JSON, whose
// long lines, checker and colors have paths of their own. This opens, in an
// isolated-test build:
//   a one-line file of --bytes characters: opening without a freeze, wrapping,
//     the file's end, the editor opening at the Reader's place, the colors of
//     windows that start inside a string, typing;
//   a formatted file (750,000 characters, or --bytes past 100 MB): one move of
//     the scrollbar, and Ctrl+End, reach its end in the Reader and the editor;
//   up to 100 MB also: a file whose errors are far apart (Go to JSON issue
//     visits each) and one with errors everywhere (scrolling stays quick).
'use strict';
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const argument = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] !== undefined ? process.argv[index + 1] : fallback;
};
const exe = path.resolve(argument('exe', 'dist/qa-native/Markdown-Vision.exe'));
const bytes = Number(argument('bytes', '3000000'));
const port = Number(argument('port', '9371'));
const outFile = argument('out', null);
const folder = path.join(os.tmpdir(), 'markdown-vision-qa');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const failures = [];
const checks = {};
const expect = (ok, message) => { if (!ok) { failures.push(message); console.log(`- ${message}`); } };

const row = (index) => ({ row: `R${String(index).padStart(8, '0')}`, note: 'the quick, brown: fox '.repeat(1 + index * 7 % 5), n: index * 37 % 1000 });
// Writes records until the file has this many characters.
function fixture(name, size, record, [open, between, close]) {
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `${name}-${size}.json`);
  if (fs.existsSync(file)) return file;
  const partial = `${file}.partial`;
  const output = fs.openSync(partial, 'w');
  let written = fs.writeSync(output, open);
  for (let index = 0; written < size;) {
    const batch = [];
    for (let count = 0; count < 5000; count += 1, index += 1) batch.push(record(index));
    written += fs.writeSync(output, batch.join(between) + (written + batch.join(between).length < size ? between : ''));
  }
  fs.writeSync(output, close);
  fs.closeSync(output);
  fs.renameSync(partial, file);
  return file;
}
const oneLine = ['[', ', ', ']'];
const lines = ['[\n  ', ',\n  ', '\n]\n'];

// Only the processes of this build.
function stopHost() {
  const script = "Get-CimInstance Win32_Process -Filter \"Name='msedgewebview2.exe' OR Name='Markdown-Vision.exe'\" | ForEach-Object { '{0}|{1}' -f $_.ProcessId,$_.CommandLine }";
  const listed = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' });
  for (const line of listed.split(/\r?\n/)) {
    const [pid, ...command] = line.split('|');
    if (pid && command.join('|').toLowerCase().includes(path.dirname(exe).toLowerCase())) {
      try { process.kill(Number(pid)); } catch { /* already gone */ }
    }
  }
}

// Runs in the page before each step.
const helpers = `
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (q) => document.querySelector(q);
  const until = async (test, ms, what) => { const end = performance.now() + ms; for (;;) { const value = test(); if (value) return value; if (performance.now() > end) throw new Error('timed out: ' + what); await wait(50); } };
  const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  let shell;
  const editor = () => $('#standaloneSourceField textarea');
  const status = () => $('#standaloneJsonTools [role="status"]')?.textContent || '';
  const rowNear = (text, at) => { const found = text.slice(Math.max(0, at - 200), at + 200).match(/R(\\d{8})/); return found ? Number(found[1]) : null; };
  const edit = async () => { $('#editorToggle').click(); await until(() => editor()?.value && !$('#editorWorkspace').hidden && status(), 20000, 'the editor'); await wait(700); };
`;

async function withFile(file, script) {
  stopHost();
  await sleep(500);
  const host = spawn(exe, ['--markdown-vision-detached', file], { stdio: 'ignore',
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` } });
  let socket;
  try {
    for (let attempt = 0; attempt < 200 && !socket; attempt += 1) {
      await sleep(200);
      try {
        const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json())
          .find((target) => target.type === 'page' && /index\.html/.test(target.url));
        if (!page) continue;
        const opening = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => { opening.onopen = resolve; opening.onerror = reject; });
        socket = opening;
      } catch { /* not there yet */ }
    }
    if (!socket) throw new Error('The host did not expose a DevTools page');
    let request = '';
    const reply = new Promise((resolve, reject) => {
      let attempts = 0;
      socket.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (message.id !== 1) return;
        // The page can still be loading, which ends what runs in it.
        if (message.error && (attempts += 1) < 20) setTimeout(() => socket.send(request), 250);
        else if (message.error) reject(new Error(message.error.message));
        else resolve(message);
      };
      socket.onclose = () => reject(new Error('The page went away'));
      setTimeout(() => reject(new Error('The page did not answer in 5 minutes')), 300_000).unref();
    });
    // Opening is measured from the page's own start; a draft kept from an
    // earlier run of this test build is discarded.
    request = JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { awaitPromise: true, returnByValue: true, expression: `(async () => {
      ${helpers}
      const long = [];
      new PerformanceObserver((list) => long.push(...list.getEntries())).observe({ type: 'longtask', buffered: true });
      await until(() => { [...document.querySelectorAll('button')].find((b) => b.offsetParent && b.textContent.trim() === 'Discard changes')?.click();
        return $('#markdownOutput pre > code') && !$('#editorToggle').disabled; }, 120000, 'the document');
      shell = $('#readerShell');
      await wait(1000);
      const longestTaskMs = Math.round(Math.max(0, ...long.map((entry) => entry.duration)));
      return { longestTaskMs, ...await (async () => { ${script} })() };
    })()` } });
    socket.send(request);
    const { result } = await reply;
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  } finally {
    try { socket?.close(); } catch { /* closed */ }
    host.kill();
    stopHost();
  }
}

const readerSteps = `
  const pre = $('pre.large-code-fragment');
  const out = { wraps: pre.scrollWidth <= pre.clientWidth + 1 };
  for (let turn = 0; turn < 30; turn += 1) {
    shell.scrollTop = shell.scrollHeight; await wait(300);
    const last = [...document.querySelectorAll('.large-code-segment')].at(-1);
    if (last?.textContent.endsWith('}]') && last.getBoundingClientRect().bottom <= innerHeight + 1) { out.reachesEnd = true; break; }
  }
  // The middle of the document, by page: a long one has only a run of pages laid out.
  shell.scrollTop = shell.scrollHeight * 0.55; await wait(1500);
  const box = shell.getBoundingClientRect();
  for (let down = 80; down < 200 && !(out.readerRow >= 0); down += 14) {
    const caret = document.caretRangeFromPoint(box.left + box.width / 3, box.top + down);
    if (caret?.startContainer instanceof Text) out.readerRow = rowNear(caret.startContainer.data, caret.startOffset);
  }
  await edit();
  const field = editor();
  const view = field.getBoundingClientRect();
  const shown = document.caretPositionFromPoint(view.left + view.width / 3, view.top + 3 * 24);
  out.editorRow = shown?.offsetNode === field ? rowNear(field.value, shown.offset) : null;
  // Strings colored as punctuation are the mark of a window read from inside a string.
  out.windows = 0; out.wrongWindows = 0;
  for (let turn = 0; turn < 8; turn += 1) {
    field.scrollTop = field.scrollHeight; await wait(600);
    const texts = [...CSS.highlights.get('json-source-string') || [], ...CSS.highlights.get('json-source-key') || []]
      .map((range) => range.startContainer.data.slice(range.startOffset, range.endOffset));
    out.windows += 1;
    if (!texts.length || texts.filter((text) => /^"\\s*[,:}]/.test(text)).length > 1) out.wrongWindows += 1;
  }
  field.focus(); const middle = field.value.length >> 1; field.setSelectionRange(middle, middle); await wait(500);
  const typed = [];
  for (let key = 0; key < 24; key += 1) {
    const begun = performance.now(); document.execCommand('insertText', false, 'x'); await frame();
    typed.push(performance.now() - begun); await wait(300);
  }
  typed.sort((a, b) => a - b); out.typingMedianMs = Math.round(typed[12]); out.typingP95Ms = Math.round(typed[22]);
  return out;`;

const formattedSteps = `
  const lastRow = LAST_ROW;
  const out = { innerScrollers: 0 };
  shell.scrollTop = shell.scrollHeight; await wait(1500);
  const last = () => [...document.querySelectorAll('.large-code-segment')].at(-1);
  // In a file past 8 million pixels, a run of pages is laid out at a time.
  for (let turn = 0; turn < 20 && !(last()?.textContent.endsWith(']\\n') && last().getBoundingClientRect().bottom <= innerHeight + 40); turn += 1) {
    out.readerExtraMoves = turn + 1; shell.scrollTop = shell.scrollHeight; await wait(300);
  }
  out.readerAtEnd = last().textContent.endsWith(']\\n') && last().getBoundingClientRect().bottom <= innerHeight + 40;
  out.innerScrollers = [...document.querySelectorAll('pre.large-code-fragment')].filter((pre) => pre.scrollHeight > pre.clientHeight + 1
    && getComputedStyle(pre).overflowY !== 'visible').length;
  shell.scrollTop = 0; await wait(1500);
  await edit();
  const field = editor(); const bar = $('#sourceDocumentScroll');
  field.focus(); field.setSelectionRange(0, 0); await wait(300);
  const long = []; new PerformanceObserver((list) => long.push(...list.getEntries())).observe({ type: 'longtask' });
  const atEnd = () => field.value.endsWith(']\\n') && field.scrollTop + field.clientHeight >= field.scrollHeight - 2;
  const topRow = () => { const box = field.getBoundingClientRect(); const at = document.caretPositionFromPoint(box.left + 60, box.top + 5 * 24);
    return at?.offsetNode === field ? rowNear(field.value, at.offset) : null; };
  const press = (key, shiftKey = false) => field.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, shiftKey, bubbles: true, cancelable: true }));
  const timed = async (act, done) => { const begun = performance.now(); act(); while (!done() && performance.now() - begun < 8000) await frame(); return done() ? Math.round(performance.now() - begun) : null; };
  out.ctrlEndMs = await timed(() => press('End'), () => atEnd() && field.selectionStart === field.value.length);
  await wait(800);
  out.ctrlHomeMs = await timed(() => press('Home'), () => field.value.startsWith('[') && field.scrollTop === 0 && field.selectionStart === 0);
  await wait(800);
  press('End', true); await wait(1500);
  out.shiftEndSelects = atEnd() && field.selectionStart === 0 && field.selectionEnd === field.value.length;
  press('Home'); await wait(1500);
  if (bar && !bar.hidden) {
    out.barAtTop = bar.scrollTop === 0;
    out.barEndMs = await timed(() => { bar.scrollTop = bar.scrollHeight; }, atEnd);
    await wait(1000);
    out.barStaysAtEnd = atEnd() && bar.scrollTop + bar.clientHeight >= bar.scrollHeight - 2;
    // Dragged through the document: the text follows, and rests where the bar does.
    out.dragged = [];
    for (const part of [0.75, 0.5, 0.25]) {
      for (let step = 0; step < 6; step += 1) { bar.scrollTop = (part + 0.2 - step * 0.04) * (bar.scrollHeight - bar.clientHeight); await wait(40); }
      await wait(1800);
      out.dragged.push([part, Number((topRow() / lastRow).toFixed(3)), Number((bar.scrollTop / (bar.scrollHeight - bar.clientHeight)).toFixed(3))]);
    }
    // A small step moves the text as far.
    const before = field.scrollTop; bar.scrollTop += 200; await wait(600); out.smallStep = Math.round(field.scrollTop - before);
    out.barTopMs = await timed(() => { bar.scrollTop = 0; }, () => field.value.startsWith('[') && field.scrollTop === 0);
  }
  out.longestSwapMs = Math.round(Math.max(0, ...long.map((entry) => entry.duration)));
  return out;`;

const farSteps = `
  await edit();
  await until(() => /Invalid/.test(status()), 60000, 'the JSON check');
  const visited = [];
  for (let turn = 0; turn < 6; turn += 1) {
    $('#standaloneJsonTools button').click(); await wait(1200);
    visited.push(status().replace(/^\\D*([\\d,.\\s]*\\d)\\D.*$/, '$1').replace(/\\D/g, ''));
  }
  // A caret at the end, after the last line break, is still there and in view
  // after a visit to the Reader. (Scrolling loads more text only while nothing
  // is selected, and Go to JSON issue selects.)
  editor().setSelectionRange(editor().selectionStart, editor().selectionStart);
  for (let turn = 0; turn < 60 && !editor().value.endsWith(']\\n'); turn += 1) { editor().scrollTop = editor().scrollHeight; await wait(200); }
  editor().focus(); editor().setSelectionRange(editor().value.length, editor().value.length); await wait(600);
  $('#editorToggle').click(); await wait(2000); await edit(); await wait(1500);
  const field = editor();
  return { visited, caretFromEnd: field.value.length - field.selectionStart, atFileEnd: field.value.endsWith(']\\n'),
    pixelsBelow: Math.round(field.scrollHeight - field.clientHeight - field.scrollTop) };`;

const manySteps = `
  await edit();
  await until(() => /Invalid/.test(status()), 60000, 'the JSON check');
  const field = editor(); const steps = [];
  for (let turn = 0; turn < 10; turn += 1) { const begun = performance.now(); field.scrollTop += 300; await frame(); steps.push(performance.now() - begun); await wait(50); }
  steps.sort((a, b) => a - b);
  return { scrollMedianMs: Math.round(steps[5]), marks: document.querySelectorAll('.editor-json-error-overlay span').length };`;

async function main() {
  if (!fs.existsSync(exe)) throw new Error(`Build the isolated test host first. Missing: ${exe}`);
  const reader = checks.oneLine = await withFile(fixture('one-line', bytes, (index) => JSON.stringify(row(index)), oneLine), readerSteps);
  console.log('one line:', JSON.stringify(reader));
  expect(reader.longestTaskMs < 1000, `opening froze the page for ${reader.longestTaskMs} ms`);
  expect(reader.wraps, 'a one-line file does not wrap');
  expect(reader.reachesEnd, 'the end of a one-line file cannot be reached');
  expect(Math.abs(reader.readerRow - reader.editorRow) <= 20, `the Reader showed row ${reader.readerRow}, the editor opened at ${reader.editorRow}`);
  expect(reader.wrongWindows === 0, `${reader.wrongWindows} of ${reader.windows} editor windows are colored wrong`);
  if (bytes <= 100_000_000) expect(reader.typingP95Ms <= 100, `typing took ${reader.typingP95Ms} ms (p95)`);
  const formattedSize = bytes <= 100_000_000 ? 750_000 : bytes;
  const formattedFile = fixture('formatted', formattedSize, (index) => JSON.stringify(row(index), null, 2).replace(/\n/g, '\n  '), lines);
  const tail = Buffer.alloc(4096);
  const input = fs.openSync(formattedFile, 'r');
  fs.readSync(input, tail, 0, 4096, fs.fstatSync(input).size - 4096);
  fs.closeSync(input);
  const lastRow = Number([...tail.toString().matchAll(/R(\d{8})/g)].at(-1)[1]);
  const formatted = checks.formatted = await withFile(formattedFile, formattedSteps.replace('LAST_ROW', lastRow));
  console.log('formatted:', JSON.stringify(formatted));
  expect(formatted.readerAtEnd && formatted.innerScrollers === 0, 'the scrollbar does not reach the end of a formatted file in the Reader');
  if (bytes <= 100_000_000) expect(!formatted.readerExtraMoves, 'one move of the scrollbar stops before the end in the Reader');
  expect(formatted.ctrlEndMs !== null && formatted.ctrlHomeMs !== null, 'Ctrl+End or Ctrl+Home does not reach the end of the file');
  expect(formatted.shiftEndSelects, 'Ctrl+Shift+End does not select to the end of the file');
  expect(formatted.barEndMs > 0 && formatted.barTopMs > 0 && formatted.barAtTop && formatted.barStaysAtEnd, 'the editor scrollbar does not cover the file');
  expect((formatted.dragged || []).every(([part, text, bar]) => Math.abs(text - part) < 0.02 && Math.abs(bar - part) < 0.02),
    `the editor scrollbar and text disagree: ${JSON.stringify(formatted.dragged)}`);
  expect(formatted.smallStep === 200, `a 200 pixel step of the editor scrollbar moved the text ${formatted.smallStep} pixels`);
  if (bytes <= 100_000_000) {
    const broken = [2000, 9000, 16000, 23000];
    const far = checks.farErrors = await withFile(fixture('far-errors', 3_000_000, (index) => {
      const text = JSON.stringify(row(index));
      return broken.includes(index) ? text.replace('"n":', '"n" ') : text;
    }, lines), farSteps);
    console.log('far errors:', JSON.stringify(far));
    const expected = [...broken, ...broken].slice(0, 6).map((index) => String(index + 2));
    expect(far.visited.join() === expected.join(), `Go to JSON issue visited lines ${far.visited}, not ${expected}`);
    expect(far.atFileEnd && far.caretFromEnd === 0 && far.pixelsBelow < 200,
      `the caret at the end of the file moved: ${far.caretFromEnd} characters and ${far.pixelsBelow} pixels away`);
    const many = checks.manyErrors = await withFile(fixture('many-errors', 3_000_000, (index) => JSON.stringify(row(index)).replace(/":/g, '" '), lines), manySteps);
    console.log('many errors:', JSON.stringify(many));
    expect(many.scrollMedianMs <= 100, `scrolling text with many errors took ${many.scrollMedianMs} ms a step`);
    expect(many.marks > 0, 'the errors on screen are not marked');
  }
}

main().catch((error) => { failures.push(error.message); console.log(`- ${error.stack}`); }).finally(() => {
  if (outFile) fs.writeFileSync(outFile, JSON.stringify({ exe, bytes, checks, failures }, null, 1));
  console.log(failures.length ? 'FAIL' : 'PASS');
  process.exit(failures.length ? 1 : 0);
});
