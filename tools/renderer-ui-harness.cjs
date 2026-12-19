const assert = require('node:assert/strict');
const pageHelpers = require('./harness-page-helpers.cjs');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');
const { installSafeConsole } = require('./safe-console.cjs');
const safeLog = installSafeConsole();

const localeScreenshotDirectory = process.env.MARKDOWN_VISION_LOCALE_SCREENSHOTS;
if (localeScreenshotDirectory) fs.mkdirSync(localeScreenshotDirectory, { recursive: true });
function writeLocaleScreenshotGallery() {
  if (!localeScreenshotDirectory) return;
  const kinds = [
    ['Settings', 'settings'], ['Search', 'search'], ['Editor', 'editor'], ['About and updates', 'about'],
    ['Save before creating a file', 'new-file'], ['Visual link dialog', 'visual-edit-dialog'],
    ['Reader script sample', 'glyph-reader'], ['Editor script and code sample', 'glyph-editor'],
  ];
  const locales = fs.readdirSync(localeScreenshotDirectory)
    .filter(name => /^[a-z-]+-settings\.png$/.test(name))
    .map(name => name.replace(/-settings\.png$/, '')).sort();
  if (locales.length !== 21) throw new Error(`Expected 21 locale screenshot sets, found ${locales.length}`);
  for (const locale of locales) for (const [, suffix] of kinds) {
    if (!fs.existsSync(path.join(localeScreenshotDirectory, `${locale}-${suffix}.png`))) {
      throw new Error(`Missing locale screenshot: ${locale}-${suffix}.png`);
    }
  }
  const sections = locales.map(locale => `<section><h2>${locale}</h2><div class="screens">${kinds.map(([label, suffix]) =>
    `<figure><figcaption>${label}</figcaption><a href="${locale}-${suffix}.png"><img loading="lazy" src="${locale}-${suffix}.png" alt="${locale}: ${label}"></a></figure>`).join('')}</div></section>`);
  const html = [
    '<!doctype html>', '<html lang="en">', '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>Markdown Vision locale review</title>',
    '<style>body{font:16px system-ui,sans-serif;margin:2rem;background:#202124;color:#eee}h1{margin-bottom:.4rem}p{max-width:70ch;color:#bbb}section{border-top:1px solid #555;padding:1rem 0}h2{font-size:1.2rem}.screens{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:1rem}figure{margin:0;padding:.6rem;background:#303134;border-radius:.5rem}figcaption{margin:0 0 .5rem;color:#ddd}img{display:block;width:100%;height:auto}a:focus-visible{outline:3px solid #e78664}</style>',
    '<h1>Markdown Vision locale review</h1>',
    '<p>Rendered preview captures for draft locales. These images support review and do not replace native-language, accessibility, or packaged-platform checks.</p>',
    ...sections, '</html>',
  ].join('\n');
  fs.writeFileSync(path.join(localeScreenshotDirectory, 'index.html'), html, 'utf8');
}

const sourceRoot = path.resolve(__dirname, '..');
const sourceHtml = fs.readFileSync(path.join(sourceRoot, 'src/web/index.html'), 'utf8');
const installedVersion = /id="installedVersion" data-version="([^"]+)"/.exec(sourceHtml)?.[1];
assert.ok(installedVersion, 'Could not read the installed version from the shared app page.');
const newerVersion = installedVersion.replace(/(\d+)$/, (_, patch) => String(Number(patch) + 1));
const copyFiles = [
  'index.html', 'styles.css', 'app.js', 'editor-ui.js', 'code-highlighting.js', 'large-markdown-worker.js', 'markdown-page-stream.js',
  'open-document-store.js',
  'remote-document-store.js',
  'markdown-context-index.js',
  'markdown-scan-index.js',
  'document-core.js',
  'streaming-inline-format.js',
  'indexeddb-insert-buffer.js',
  'markdown-page-reconstruction.js',
  'rendered-search.js',
  'word-count.js',
  'reader-page-virtualizer.js',
  'paged-source-editor.js',
  'markdown-rendering.js',
  'vendor/markdown-it.js', 'vendor/markdown-it-footnote.js', 'vendor/highlight.min.js', 'vendor/highlight-powershell.min.js',
  'fonts/arboryx/Arboryx-Bold.ttf',
  'fonts/arboryx/Arboryx-BoldItalic.ttf',
  'fonts/arboryx/Arboryx-Italic.ttf',
  'fonts/arboryx/Arboryx-Regular.ttf',
  'fonts/arboryx/ArboryxMono-Bold.ttf',
  'fonts/arboryx/ArboryxMono-BoldItalic.ttf',
  'fonts/arboryx/ArboryxMono-Italic.ttf',
  'fonts/arboryx/ArboryxMono-Regular.ttf',
  'fonts/arboryx/OFL.txt',
];
const wait = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));
let harnessStage = 'renderer harness setup';

function settleWithin(promise, label, timeoutMs = 20000) {
  let timer;
  return Promise.race([
    Promise.resolve(promise),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs} ms`)), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function evaluate(window, source) {
  try {
    const timeoutMs = process.env.MV_LOCALE_ONLY === '1' ? 15000 : 120000;
    await window.webContents.executeJavaScript(pageHelpers);
    return await settleWithin(window.webContents.executeJavaScript(source),
      `Renderer evaluation during ${harnessStage}`, timeoutMs);
  } catch (error) {
    safeLog('error', `Renderer evaluation failed (${source.length} chars): ${source.slice(0, 260)}`);
    safeLog('error', error?.stack || String(error));
    throw error;
  }
}

async function waitFor(window, expression, label, timeoutMs = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await evaluate(window, expression)) return;
    await wait(25);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function checkLargeMultilineTableCell(window) {
  harnessStage = 'GFM large multiline table cell';
  const snapshot = async () => {
    try {
      const rendererPid = window.webContents.getOSProcessId();
      const memory = app.getAppMetrics().find((metric) => metric.pid === rendererPid)?.memory;
      if (!memory) return null;
      return { privateMiB: memory.privateBytes ? Math.round(memory.privateBytes / 1024) : null,
        workingSetMiB: memory.workingSetSize ? Math.round(memory.workingSetSize / 1024) : null };
    } catch (error) {
      safeLog('error', `Could not sample renderer memory: ${error.message || error}`);
      return null;
    }
  };
  const before = await snapshot();
  let peak = before ? { ...before } : null;
  let samplePending = false;
  const sample = async () => {
    if (samplePending) return;
    samplePending = true;
    try {
      const current = await snapshot();
      if (current) peak = {
        privateMiB: Math.max(peak?.privateMiB || 0, current.privateMiB),
        workingSetMiB: Math.max(peak?.workingSetMiB || 0, current.workingSetMiB),
      };
    } finally { samplePending = false; }
  };
  const sampler = setInterval(() => { void sample(); }, 200);
  const started = Date.now();
  let result;
  try {
    result = await evaluate(window, `(async () => {
    const stage = (name) => console.log('MV_LARGE_TABLE_STAGE:' + name + ' ' + performance.now().toFixed(1));
    const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
    const heartbeat = { count: 0, maxDelayMs: 0, last: performance.now(), timer: null };
    heartbeat.timer = setInterval(() => {
      const now = performance.now();
      heartbeat.maxDelayMs = Math.max(heartbeat.maxDelayMs, now - heartbeat.last - 50);
      heartbeat.last = now;
      heartbeat.count += 1;
    }, 50);
    window.__largeCellHeartbeat = heartbeat;
    stage('start');
    if (document.body.classList.contains('is-editing')) await __act(toggle.click());
    stage('source-generation-start');
    const cellLines = Array.from({ length: 5000 }, (_, index) =>
      'cell-' + String(index).padStart(5, '0') + '-wide');
    const markdown = '| Description | Other |\\n| --- | --- |\\n| ' + cellLines.join('<br>') + ' | keep |';
    stage('source-generation-end ' + markdown.length);
    stage('reader-parse-start');
    await __act(reader.showDocument(markdown, 'large-multiline-cell.md'));
    stage('reader-parse-end');
    stage('edit-activation-start');
    await __act(toggle.click());
    stage('edit-activation-end');
    const cell = document.querySelector('#editorPreview td[role=\"textbox\"]');
    if (!cell) throw new Error('The large multiline table cell was not editable');
    window.__originalCellStringSplit = String.prototype.split;
    window.__largeCellSplitCalls = 0;
    window.__originalCellMatchAll = String.prototype.matchAll;
    window.__largeCellDenseMatchAllCalls = 0;
    String.prototype.split = function(separator, ...args) {
      const value = String(this);
      if (separator === '\\n' && value.length > 65536 && value.startsWith('cell-00000')) {
        window.__largeCellSplitCalls += 1;
      }
      return window.__originalCellStringSplit.call(this, separator, ...args);
    };
    String.prototype.matchAll = function(pattern, ...args) {
      const value = String(this);
      const anyCodeUnit = '[' + String.fromCharCode(92) + 's' + String.fromCharCode(92) + 'S]';
      if (value.length > 65536 && pattern instanceof RegExp && pattern.source.includes(anyCodeUnit)) {
        window.__largeCellDenseMatchAllCalls += 1;
      }
      return window.__originalCellMatchAll.call(this, pattern, ...args);
    };
    try {
      const caretWalker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      let caretNode = null;
      while (caretWalker.nextNode()) {
        if (caretWalker.currentNode.data === cellLines[4998]) { caretNode = caretWalker.currentNode; break; }
      }
      if (!caretNode) throw new Error('Could not find the final editable table-cell line');
      const caretRange = document.createRange();
      caretRange.setStart(caretNode, 5); caretRange.collapse(true);
      const selection = window.getSelection();
      selection.removeAllRanges(); selection.addRange(caretRange);
      const expectedCaret = cellLines.slice(0, 4998).reduce((length, line) => length + line.length + 1, 0) + 5;
      stage('dialog-open-start');
      await __act(cell.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', altKey: true, bubbles: true })));
      stage('dialog-open-end');
      const dialog = document.querySelector('#visualEditDialog');
      const field = dialog.querySelector('textarea[name=\"cell\"]');
      const opened = dialog.open && field.value.startsWith('cell-00000-wide\\ncell-00001-wide')
        && field.value.endsWith('cell-04999-wide');
      const caretStart = field.selectionStart;
      const caretPreserved = caretStart === expectedCaret;
      field.value += '\\nlast-added';
      stage('form-submit-start');
      dialog.querySelector('form').requestSubmit();
      stage('form-submit-end');
      const source = document.querySelector('#markdownSource');
      return { opened, caretPreserved, caretStart, expectedCaret, closed: !dialog.open,
        preservedBreaks: source.value.includes('cell-00000-wide<br>cell-00001-wide'),
        addedLine: source.value.includes('cell-04999-wide<br>last-added | keep |'),
        splitCalls: window.__largeCellSplitCalls, denseMatchAllCalls: window.__largeCellDenseMatchAllCalls };
    } finally {
      String.prototype.split = window.__originalCellStringSplit;
      String.prototype.matchAll = window.__originalCellMatchAll;
      delete window.__originalCellStringSplit;
      delete window.__originalCellMatchAll;
    }
  })()`);
  } finally {
    clearInterval(sampler);
    await sample();
    const after = await snapshot();
    safeLog('log', `Large table renderer memory/time: ${JSON.stringify({
      elapsedMs: Date.now() - started, before, peak, after })}`);
  }
  const heartbeat = await evaluate(window, `(() => {
    const probe = window.__largeCellHeartbeat;
    if (probe?.timer) clearInterval(probe.timer);
    delete window.__largeCellHeartbeat;
    return probe ? { count: probe.count, maxDelayMs: Math.round(probe.maxDelayMs) } : null;
  })()`);
  safeLog('log', `Large table renderer heartbeat: ${JSON.stringify(heartbeat)}`);
  const { caretPreserved, caretStart, expectedCaret, ...tableResult } = result;
  assert.equal(caretPreserved, true,
    `large table-cell caret maps to the exact Markdown offset (${caretStart} vs ${expectedCaret})`);
  assert.deepEqual(tableResult, { opened: true, closed: true, preservedBreaks: true, addedLine: true,
    splitCalls: 0, denseMatchAllCalls: 0 },
    'editing a 95 KB multiline table cell preserves its breaks without per-character arrays or regex matches');
  const mappedEdits = await evaluate(window, `(async () => {
    const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
    if (document.body.classList.contains('is-editing')) await __act(toggle.click());
    const escaped = String.fromCharCode(92);
    const markdown = '| Escaped | Entity | Break | Astral | Multi-code-point entity |\\n'
      + '| --- | --- | --- | --- | --- |\\n'
      + '| left' + escaped + '|right | prefix &amp; suffix | line<br>break | face &#x1F600; done | start &NotEqualTilde; end |';
    await __act(reader.showDocument(markdown, 'table-cell-source-map.md'));
    await __act(toggle.click());
    await __act(document.querySelector('[data-view="visual"]').click());
    const source = document.querySelector('#markdownSource'), preview = document.querySelector('#editorPreview');
    const cells = [...preview.querySelectorAll('tbody tr:last-child td[data-direct-table-cell]')];
    if (cells.length !== 5) throw new Error('Expected five directly editable mapped cells, got ' + cells.length);
    const multiPointVisible = cells[4].innerText;
    if (!multiPointVisible.includes('≂' + String.fromCharCode(0x338))) {
      throw new Error('The multi-code-point entity did not render as two code points: ' + JSON.stringify(multiPointVisible));
    }
    const edit = async (cell, needle, replacement) => {
      const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      let node = null, offset = -1;
      while (walker.nextNode()) {
        const found = walker.currentNode.data.indexOf(needle);
        if (found >= 0) { node = walker.currentNode; offset = found; break; }
      }
      if (!node) throw new Error('Could not find visible table-cell text ' + JSON.stringify(needle));
      const selection = window.getSelection(), range = document.createRange();
      range.setStart(node, offset); range.setEnd(node, offset + needle.length);
      selection.removeAllRanges(); selection.addRange(range);
      (await __act(cell.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: replacement,
        bubbles: true, cancelable: true }))));
      node.data = node.data.slice(0, offset) + replacement + node.data.slice(offset + needle.length);
      const caret = document.createRange(); caret.setStart(node, offset + replacement.length); caret.collapse(true);
      selection.removeAllRanges(); selection.addRange(caret);
      await __act(cell.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: replacement, bubbles: true })));
      return source.value;
    };
    const escapedPipe = (await edit(cells[0], 'right', 'RIGHT'));
    const decodedEntity = (await edit(cells[1], 'suffix', 'SUFFIX'));
    const htmlBreak = (await edit(cells[2], 'break', 'BREAK'));
    const surrogatePair = (await edit(cells[3], '😀', '😎'));
    const multiCodePointEntity = (await edit(cells[4], String.fromCharCode(0x338), 'x'));
    await __act(toggle.click());
    return { editable: cells.map((cell) => cell.isContentEditable), escapedPipe, decodedEntity, htmlBreak,
      surrogatePair, multiPointVisible, multiCodePointEntity };
  })()`);
  safeLog('log', `Mapped table-cell edit result: ${JSON.stringify(mappedEdits)}`);
  assert.deepEqual(mappedEdits.editable, [true, true, true, true, true],
    'escaped pipe, entity, HTML break, astral entity, and multi-code-point entity cells stay directly editable');
  assert.match(mappedEdits.escapedPipe, /left\\\|RIGHT \| prefix &amp; suffix/,
    'editing after an escaped pipe preserves the source escape and offset');
  assert.match(mappedEdits.decodedEntity, /left\\\|RIGHT \| prefix &amp; SUFFIX/,
    'editing after a decoded entity preserves its original source spelling and offset');
  assert.match(mappedEdits.htmlBreak, /line<br>BREAK \| face &#x1F600; done/,
    'editing after an HTML break preserves the source tag and following cell');
  assert.match(mappedEdits.surrogatePair, /face 😎 done \|/,
    'editing an astral entity does not split its UTF-16 surrogate pair');
  assert.match(mappedEdits.multiCodePointEntity, /start ≂x end \|/,
    'editing the second code point of a multi-code-point entity preserves the first code point');
  return result;
}

async function checkSourceListIndentIsScoped(window) {
  harnessStage = 'GFM source-list indentation';
  const snapshot = async () => {
    try {
      const rendererPid = window.webContents.getOSProcessId();
      const memory = app.getAppMetrics().find((metric) => metric.pid === rendererPid)?.memory;
      if (!memory) return null;
      return { privateMiB: memory.privateBytes ? Math.round(memory.privateBytes / 1024) : null,
        workingSetMiB: memory.workingSetSize ? Math.round(memory.workingSetSize / 1024) : null };
    } catch (error) {
      safeLog('error', `Could not sample renderer memory: ${error.message || error}`);
      return null;
    }
  };
  const before = await snapshot();
  let peak = before ? { ...before } : null;
  let samplePending = false;
  const sample = async () => {
    if (samplePending) return;
    samplePending = true;
    try {
      const current = await snapshot();
      if (current) peak = {
        privateMiB: Math.max(peak?.privateMiB || 0, current.privateMiB || 0),
        workingSetMiB: Math.max(peak?.workingSetMiB || 0, current.workingSetMiB || 0),
      };
    } finally { samplePending = false; }
  };
  const sampler = setInterval(() => { void sample(); }, 200);
  const started = Date.now();
  let result;
  try {
    result = await evaluate(window, `(async () => {
    const stage = (name) => console.log('MV_SOURCE_LIST_STAGE:' + name + ' ' + performance.now().toFixed(1));
    const heartbeat = { count: 0, maxDelayMs: 0, last: performance.now(), timer: null };
    heartbeat.timer = setInterval(() => {
      const now = performance.now();
      heartbeat.maxDelayMs = Math.max(heartbeat.maxDelayMs, now - heartbeat.last - 50);
      heartbeat.last = now;
      heartbeat.count += 1;
    }, 50);
    window.__sourceListHeartbeat = heartbeat;
    stage('start');
    const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
    const originalView = document.querySelector('.editor-views [aria-pressed="true"]')?.dataset.view || 'visual';
    if (document.body.classList.contains('is-editing')) await __act(toggle.click());
    stage('reader-reset-start');
    await __act(reader.showDocument('start', 'large-list-indent.md')); await __act(toggle.click());
    await __act(document.querySelector('.editor-views [data-view="source"]').click());
    stage('reader-reset-end');
    const source = document.querySelector('#markdownSource');
    stage('prefix-generation-start');
    const prefix = 'intro ' + 'x'.repeat(2 * 1024 * 1024) + '\\n\\n';
    const list = '- [ ] Parent\\n- [x] Child\\n  - [ ] Grandchild\\n- [ ] Last';
    source.value = prefix + list + '\\n\\nAfter';
    stage('prefix-assignment-end ' + source.value.length);
    const originalRenderBlocks = reader.renderBlocks;
    const parsedLengths = [];
    reader.renderBlocks = (markdown, ...args) => {
      parsedLengths.push(markdown.length);
      return originalRenderBlocks.call(reader, markdown, ...args);
    };
    let handled = false;
    try {
      const caret = prefix.length + list.indexOf('Child') + 3;
      source.focus(); source.setSelectionRange(caret, caret);
      stage('tab-dispatch-start ' + caret);
      handled = !(await __act(source.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))));
      stage('tab-dispatch-end');
    } finally {
      reader.renderBlocks = originalRenderBlocks;
    }
    const edited = source.value.slice(prefix.length, source.value.indexOf('\\n\\nAfter'));
    const maximumParsedLength = Math.max(0, ...parsedLengths);
    const fence = String.fromCharCode(96).repeat(3);
    await __act(reader.showDocument(fence + 'md\\n- first\\n- second\\n' + fence, 'fenced-list.md'));
    await __act(document.querySelector('.editor-views [data-view="source"]').click());
    const fencedCaret = source.value.indexOf('- second');
    source.focus(); source.setSelectionRange(fencedCaret, fencedCaret);
    await __act(source.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })));
    const fencedCodeTab = source.value;
    await __act(reader.showDocument('restored', 'large-list-indent.md'));
    await __act(document.querySelector('.editor-views [data-view="' + originalView + '"]')?.click());
    const restored = source.value;
    await __act(toggle.click());
    if (heartbeat.timer) clearInterval(heartbeat.timer);
    stage('complete');
    return { handled, edited, fencedCodeTab, restored, maximumParsedLength,
      heartbeat: { count: heartbeat.count, maxDelayMs: Math.round(heartbeat.maxDelayMs) } };
  })()`);
  } finally {
    clearInterval(sampler);
    await sample();
    const after = await snapshot();
    safeLog('log', `Large source-list renderer memory/time: ${JSON.stringify({
      elapsedMs: Date.now() - started, before, peak, after })}`);
  }
  safeLog('log', `Large source-list renderer heartbeat: ${JSON.stringify(result?.heartbeat || null)}`);
  const { heartbeat: _heartbeat, ...assertedResult } = result || {};
  assert.equal(assertedResult.handled, true, 'Tab is handled for the selected list item');
  assert.equal(assertedResult.edited, '- [ ] Parent\n  - [x] Child\n    - [ ] Grandchild\n- [ ] Last',
    'source-list indentation preserves the nested task subtree and checked state');
  assert.equal(assertedResult.fencedCodeTab, '```md\n- first\n  - second\n```',
    'Tab inside a fenced code block still inserts spaces instead of changing the list structure');
  assert.equal(assertedResult.restored, 'restored', 'the focused large-source check resets the document');
  assert.ok(assertedResult.maximumParsedLength < 1024, `list indentation parsed ${assertedResult.maximumParsedLength} characters outside the local list`);
  if (result?.heartbeat) assert.ok(result.heartbeat.maxDelayMs < 1000,
    `source-list interaction blocked the renderer heartbeat for ${result.heartbeat.maxDelayMs} ms`);
  return result;
}

async function checkLargeSourceQuoteToggle(window) {
  const stageMetrics = Object.create(null);
  const snapshot = async () => {
    try {
      const rendererPid = window.webContents.getOSProcessId();
      const memory = app.getAppMetrics().find((metric) => metric.pid === rendererPid)?.memory;
      if (!memory) return null;
      return { privateMiB: memory.privateBytes ? Math.round(memory.privateBytes / 1024) : null,
        workingSetMiB: memory.workingSetSize ? Math.round(memory.workingSetSize / 1024) : null };
    } catch (error) {
      safeLog('error', `Could not sample renderer memory: ${error.message || error}`);
      return null;
    }
  };

  async function runStage(label, script) {
    harnessStage = `GFM source quote: ${label}`;
    const before = await snapshot();
    let peak = before ? { ...before } : null;
    let samplePending = false;
    const sample = async () => {
      if (samplePending) return;
      samplePending = true;
      try {
        const current = await snapshot();
        if (current) peak = {
          privateMiB: Math.max(peak?.privateMiB || 0, current.privateMiB || 0),
          workingSetMiB: Math.max(peak?.workingSetMiB || 0, current.workingSetMiB || 0),
        };
      } finally { samplePending = false; }
    };
    const sampler = setInterval(() => { void sample(); }, 100);
    const started = Date.now();
    safeLog('log', `Starting large source quote stage: ${label}`);
    let value;
    try {
      const stageScript = `(async () => {
        console.log(${JSON.stringify(`MV_SOURCE_QUOTE_STAGE:${label}`)});
        const probe = window.__largeSourceQuoteProbe;
        const action = probe ? { label: ${JSON.stringify(label)}, started: performance.now() } : null;
        if (probe) probe.action = action;
        let result;
        try { result = await (${script}); }
        finally {
          if (action) action.finished = performance.now();
          if (probe) probe.action = null;
        }
        return { value: result, phases: action ? {
          totalMs: action.finished - action.started,
          preExecCommandMs: action.execEntry === undefined ? null : action.execEntry - action.started,
          execCommandMs: action.execEntry === undefined || action.execExit === undefined ? null : action.execExit - action.execEntry,
          inputHandlerMs: action.inputCapture === undefined || action.inputBubble === undefined ? null : action.inputBubble - action.inputCapture,
          postExecCommandMs: action.execExit === undefined ? null : action.finished - action.execExit,
          execCommand: action.execCommand || null, execTextLength: action.execTextLength ?? null,
          inputCount: action.inputCount || 0, inputType: action.inputType || null, inputEvents: action.inputEvents || [],
          beforeInputEvents: action.beforeInputEvents || [],
        } : null };
      })()`;
      value = await evaluate(window, stageScript);
    } finally {
      clearInterval(sampler);
      await sample();
      const after = await snapshot();
      stageMetrics[label] = { elapsedMs: Date.now() - started, phases: value?.phases || null, before, peak, after };
      safeLog('log', `Large source quote stage result: ${JSON.stringify({
        label, elapsedMs: Date.now() - started, renderer: value?.value, phases: value?.phases, before, peak, after })}`);
    }
    await wait(70);
    const heartbeat = await evaluate(window, `(() => {
      const probe = window.__largeSourceQuoteHeartbeat;
      if (!probe) return null;
      const result = { count: probe.count, maxDelayMs: Math.round(probe.maxDelayMs) };
      probe.count = 0; probe.maxDelayMs = 0; probe.last = performance.now();
      return result;
    })()`);
    if (stageMetrics[label]) stageMetrics[label].heartbeat = heartbeat;
    safeLog('log', `Large source quote stage heartbeat: ${JSON.stringify({ label, ...heartbeat })}`);
    return value?.value;
  }

  function assertBulkStage(label) {
    const measurement = stageMetrics[label];
    assert.ok(measurement, `Missing source bulk edit metrics for ${label}`);
    assert.ok(measurement.elapsedMs < 1000,
      `${label} took ${measurement.elapsedMs} ms; expected a responsive bounded replacement`);
    // Undo and redo check out a stored revision; they are not input events.
    if (!/\b(?:undo|redo)\b/.test(label)) assert.equal(measurement.phases?.inputCount, 1,
      `${label} must dispatch exactly one source input event; got ${measurement.phases?.inputCount}`);
    assert.equal(measurement.phases?.execCommand, null,
      `${label} must not use the per-character native execCommand replacement path`);
    assert.ok((measurement.heartbeat?.maxDelayMs || 0) < 1000,
      `${label} blocked the renderer for ${measurement.heartbeat?.maxDelayMs} ms`);
  }

  await runStage('setup', `(async () => {
    const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
    if (document.body.classList.contains('is-editing')) await __act(toggle.click());
    const plain = Array.from({ length: 6000 }, (_, index) => 'row-' + String(index).padStart(5, '0') + '-wide').join('\\n');
    const preBulk = plain + '\\nPRE-BULK';
    const quoted = preBulk.split('\\n').map((line) => '> ' + line).join('\\n');
    const underlined = quoted.split('\\n').map((line) => '<ins>' + line + '</ins>').join('\\n');
    const bold = plain.split('\\n').map((line) => '**' + line + '**').join('\\n');
    const codeMarker = String.fromCharCode(96);
    const code = plain.split('\\n').map((line) => codeMarker + line + codeMarker).join('\\n');
    await __act(reader.showDocument(plain, 'large-source-quote.md')); await __act(toggle.click());
    await __act(document.querySelector('.editor-views [data-view="source"]').click());
    const source = document.querySelector('#markdownSource');
    window.__largeSourceQuotePlain = plain;
    window.__largeSourceQuotePreBulk = preBulk;
    window.__largeSourceQuoteExpected = quoted;
    window.__largeSourceUnderlineExpected = underlined;
    window.__largeSourceBoldExpected = bold;
    window.__largeSourceCodeExpected = code;
    window.__largeSourceQuoteProbe = { action: null };
    window.__originalStringSplit = String.prototype.split;
    window.__fullBlockSplitCalls = 0;
    window.__fullBlockSplitFirst = null;
    const bulkFormatStages = new Set(['quote wrap', 'underline wrap', 'bold wrap', 'inline code bulk wrap',
      'bold unwrap', 'inline code wrap', 'inline code unwrap']);
    String.prototype.split = function(separator, ...args) {
      const value = String(this);
      const stage = window.__largeSourceQuoteProbe?.action?.label || null;
      if (separator === '\\n' && value.length > 65536 && value.startsWith('row-00000') && bulkFormatStages.has(stage)) {
        window.__fullBlockSplitCalls += 1;
        if (!window.__fullBlockSplitFirst) window.__fullBlockSplitFirst = {
          stage,
          stack: new Error().stack || ''
        };
      }
      return window.__originalStringSplit.call(this, separator, ...args);
    };
    window.__originalDocumentExecCommand = document.execCommand;
    document.execCommand = function(...args) {
      const action = window.__largeSourceQuoteProbe?.action;
      if (action) {
        action.execEntry = performance.now();
        action.execCommand = String(args[0] || '');
        action.execTextLength = String(args[2] || '').length;
      }
      try { return window.__originalDocumentExecCommand.apply(this, args); }
      finally { if (action) action.execExit = performance.now(); }
    };
    window.__largeSourceQuoteInputCapture = (event) => {
      const action = window.__largeSourceQuoteProbe?.action;
      if (!action) return;
      action.inputCapture ??= performance.now();
      action.inputType = event.inputType || event.type;
      action.inputCount = (action.inputCount || 0) + 1;
      (action.inputEvents ||= []).push({ type: event.inputType || event.type, data: event.data,
        length: document.querySelector('#markdownSource')?.value.length,
        start: document.querySelector('#markdownSource')?.selectionStart,
        end: document.querySelector('#markdownSource')?.selectionEnd });
    };
    window.__largeSourceQuoteBeforeInputCapture = (event) => {
      const action = window.__largeSourceQuoteProbe?.action;
      if (!action) return;
      (action.beforeInputEvents ||= []).push({ type: event.inputType, data: event.data,
        length: source.value.length, start: source.selectionStart, end: source.selectionEnd });
    };
    window.__largeSourceQuoteInputBubble = (event) => {
      const action = window.__largeSourceQuoteProbe?.action;
      if (action) action.inputBubble = performance.now();
    };
    source.addEventListener('input', window.__largeSourceQuoteInputCapture, true);
    source.addEventListener('input', window.__largeSourceQuoteInputBubble);
    source.addEventListener('beforeinput', window.__largeSourceQuoteBeforeInputCapture, true);
    const heartbeat = { count: 0, maxDelayMs: 0, last: performance.now(), timer: null };
    heartbeat.timer = setInterval(() => {
      const now = performance.now();
      heartbeat.maxDelayMs = Math.max(heartbeat.maxDelayMs, now - heartbeat.last - 50);
      heartbeat.last = now;
      heartbeat.count += 1;
    }, 50);
    window.__largeSourceQuoteHeartbeat = heartbeat;
    return { chars: source.value.length };
  })()`);

  const nativeTypeBeforeBulk = await runStage('insertText transaction before bulk quote', `(async () => {
    const source = document.querySelector('#markdownSource');
    const start = source.value.length, data = '\\nPRE-BULK';
    source.focus(); source.setSelectionRange(start, start);
    (await __act(source.dispatchEvent(new InputEvent('beforeinput', {
      inputType: 'insertText', data, bubbles: true, cancelable: true }))));
    source.setRangeText(data, start, start, 'end');
    await __act(source.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data, bubbles: true })));
    return source.value === window.__largeSourceQuotePreBulk;
  })()`);
  assert.equal(nativeTypeBeforeBulk, true, 'native typing creates the pre-bulk state B');
  const quoteWrapped = await runStage('quote wrap', `(async () => {
    const source = document.querySelector('#markdownSource');
    source.focus(); source.setSelectionRange(0, source.value.length);
    await __act(document.querySelector('[data-command="quote"]').click());
    return source.value === window.__largeSourceQuoteExpected;
  })()`);
  if (process.env.MV_LARGE_SOURCE_QUOTE_ONLY !== '1') {
    // The full suite retains its broad formatting checks. Focused mode below
    // verifies input latency and history without spending minutes on the old
    // per-character command path.
  }
  const cleanupSourceQuote = () => runStage('cleanup', `(async () => {
    const source = document.querySelector('#markdownSource');
    const splitCalls = window.__fullBlockSplitCalls;
    const splitFirst = window.__fullBlockSplitFirst;
    const matchAllCalls = window.__fullInlineMatchAllCalls || 0;
    String.prototype.split = window.__originalStringSplit;
    if (window.__originalStringMatchAll) String.prototype.matchAll = window.__originalStringMatchAll;
    document.execCommand = window.__originalDocumentExecCommand;
    source.removeEventListener('input', window.__largeSourceQuoteInputCapture, true);
    source.removeEventListener('input', window.__largeSourceQuoteInputBubble);
    source.removeEventListener('beforeinput', window.__largeSourceQuoteBeforeInputCapture, true);
    delete window.__originalStringSplit; delete window.__originalStringMatchAll;
    delete window.__originalDocumentExecCommand;
    delete window.__largeSourceQuoteInputCapture; delete window.__largeSourceQuoteInputBubble;
    delete window.__largeSourceQuoteBeforeInputCapture;
    delete window.__largeSourceQuotePlain; delete window.__fullBlockSplitCalls;
    delete window.__largeSourceQuotePreBulk;
    delete window.__fullBlockSplitFirst; delete window.__fullInlineMatchAllCalls;
    delete window.__largeSourceQuoteExpected; delete window.__largeSourceUnderlineExpected;
    delete window.__largeSourceBoldExpected; delete window.__largeSourceCodeExpected;
    const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
    await __act(reader.showDocument('restored', 'large-source-quote.md'));
    await __act(document.querySelector('.editor-views [data-view="visual"]').click());
    await __act(toggle.click());
    const heartbeat = window.__largeSourceQuoteHeartbeat;
    if (heartbeat?.timer) clearInterval(heartbeat.timer);
    delete window.__largeSourceQuoteHeartbeat; delete window.__largeSourceQuoteProbe;
    return { splitCalls, splitFirst, matchAllCalls };
  })()`);
  const toolbarUndo = await runStage('toolbar undo bulk quote', `(async () => {
    const source = document.querySelector('#markdownSource');
    await __act(document.querySelector('[data-command="undo"]').click());
    return source.value === window.__largeSourceQuotePreBulk;
  })()`);
  const toolbarRedo = await runStage('toolbar redo bulk quote', `(async () => {
    const source = document.querySelector('#markdownSource');
    await __act(document.querySelector('[data-command="redo"]').click());
    return source.value === window.__largeSourceQuoteExpected;
  })()`);
  assertBulkStage('quote wrap');
  assertBulkStage('toolbar undo bulk quote');
  assertBulkStage('toolbar redo bulk quote');
  const typingAfterBulk = await runStage('ordinary typing after bulk quote', `(async () => {
    const source = document.querySelector('#markdownSource');
    const start = source.value.length, data = ' tail';
    source.focus(); source.setSelectionRange(start, start);
    (await __act(source.dispatchEvent(new InputEvent('beforeinput', {
      inputType: 'insertText', data, bubbles: true, cancelable: true }))));
    source.setRangeText(data, start, start, 'end');
    await __act(source.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data, bubbles: true })));
    return { value: source.value === window.__largeSourceQuoteExpected + ' tail' };
  })()`);
  const typingUndo = await runStage('custom undo later typing', `(async () => {
    const source = document.querySelector('#markdownSource');
    const before = new InputEvent('beforeinput', { inputType: 'historyUndo', bubbles: true, cancelable: true });
    await __act(source.dispatchEvent(before));
    return { prevented: before.defaultPrevented,
      restoredBulk: source.value === window.__largeSourceQuoteExpected,
      length: source.value.length, tail: source.value.slice(-40), active: document.activeElement?.id };
  })()`);
  const keyboardBulkUndo = await runStage('beforeinput undo bulk quote', `(async () => {
    const source = document.querySelector('#markdownSource');
    const before = new InputEvent('beforeinput', { inputType: 'historyUndo', bubbles: true, cancelable: true });
    await __act(source.dispatchEvent(before));
    return { prevented: before.defaultPrevented, restored: source.value === window.__largeSourceQuotePreBulk,
      length: source.value.length, tail: source.value.slice(-40) };
  })()`);
  const nativeUndoBeforeBulk = await runStage('custom undo pre-bulk typing', `(async () => {
    const source = document.querySelector('#markdownSource');
    const before = new InputEvent('beforeinput', { inputType: 'historyUndo', bubbles: true, cancelable: true });
    await __act(source.dispatchEvent(before));
    return { prevented: before.defaultPrevented,
      restoredOriginal: source.value === window.__largeSourceQuotePlain,
      length: source.value.length, tail: source.value.slice(-40) };
  })()`);
  const nativeRedoBeforeBulk = await runStage('custom redo pre-bulk typing', `(async () => {
      const source = document.querySelector('#markdownSource');
      const before = new InputEvent('beforeinput', { inputType: 'historyRedo', bubbles: true, cancelable: true });
      await __act(source.dispatchEvent(before));
      return { prevented: before.defaultPrevented,
        restoredPreBulk: source.value === window.__largeSourceQuotePreBulk };
    })()`);
  const keyboardBulkRedo = await runStage('beforeinput redo bulk quote', `(async () => {
    const source = document.querySelector('#markdownSource');
    const before = new InputEvent('beforeinput', { inputType: 'historyRedo', bubbles: true, cancelable: true });
    await __act(source.dispatchEvent(before));
    return { prevented: before.defaultPrevented,
      restored: source.value === window.__largeSourceQuoteExpected };
  })()`);
  const typingRedo = await runStage('custom redo later typing', `(async () => {
    const source = document.querySelector('#markdownSource');
    const before = new InputEvent('beforeinput', { inputType: 'historyRedo', bubbles: true, cancelable: true });
    await __act(source.dispatchEvent(before));
    return { prevented: before.defaultPrevented,
      restoredLaterTyping: source.value === window.__largeSourceQuoteExpected + ' tail' };
  })()`);
  assert.equal(toolbarUndo, true, 'toolbar Undo restores the text before a bulk quote');
  assert.equal(toolbarRedo, true, 'toolbar Redo reapplies a bulk quote');
  assert.equal(typingAfterBulk.value, true, 'ordinary typing after a bulk edit updates the source');
  assert.equal(typingUndo.prevented, true, 'custom history handles undo of later ordinary typing');
  assert.equal(typingUndo.restoredBulk, true, 'undo order returns D to the bulk-formatted state C');
  assert.equal(keyboardBulkUndo.prevented, true, 'custom history handles the bulk undo step');
  assert.equal(keyboardBulkUndo.restored, true, 'bulk undo returns C to the pre-bulk state B');
  assert.equal(nativeUndoBeforeBulk.prevented, true, 'custom history handles typing undo before the bulk edit');
  assert.equal(nativeUndoBeforeBulk.restoredOriginal, true, 'undo order reaches original state A');
  assert.equal(nativeRedoBeforeBulk.prevented, true, 'custom history handles redo of pre-bulk typing');
  assert.equal(nativeRedoBeforeBulk.restoredPreBulk, true, 'redo order restores pre-bulk state B');
  assert.equal(keyboardBulkRedo.prevented, true, 'custom history handles redo of the bulk quote');
  assert.equal(keyboardBulkRedo.restored, true, 'redo order restores bulk-formatted state C');
  assert.equal(typingRedo.prevented, true, 'custom history handles redo of later ordinary typing');
  assert.equal(typingRedo.restoredLaterTyping, true, 'redo order restores final state D exactly');
  for (const label of ['custom undo later typing', 'beforeinput undo bulk quote', 'custom undo pre-bulk typing',
    'custom redo pre-bulk typing', 'beforeinput redo bulk quote', 'custom redo later typing']) assertBulkStage(label);

  const execCommandTypingDiagnostic = await runStage('legacy multiline execCommand diagnostic', `(async () => {
    const source = document.querySelector('#markdownSource');
    source.focus(); source.setSelectionRange(source.value.length, source.value.length);
    await __act(document.execCommand('insertText', false, '\\nDIAGNOSTIC'));
    const action = window.__largeSourceQuoteProbe.action;
    return { changed: source.value.endsWith('\\nDIAGNOSTIC'), beforeInputEvents: action.beforeInputEvents || [],
      inputEvents: action.inputEvents || [], inputCount: action.inputCount || 0 };
  })()`);
  const resetAfterExecCommandDiagnostic = await runStage('reset source after legacy execCommand diagnostic', `(async () => {
    await __act(window.markdownVisionReader.showDocument(window.__largeSourceQuoteExpected, 'large-source-quote.md'));
    await __act(document.querySelector('.editor-views [data-view="source"]').click());
    return document.querySelector('#markdownSource').value === window.__largeSourceQuoteExpected;
  })()`);
  assert.equal(execCommandTypingDiagnostic.changed, true);
  assert.ok(execCommandTypingDiagnostic.inputCount >= 1,
    'the legacy multiline execCommand diagnostic records its browser-generated input events');
  assert.equal(resetAfterExecCommandDiagnostic, true,
    'the legacy execCommand diagnostic is isolated from the remaining formatter tests');

  const underlineFormatted = await runStage('underline wrap', `(async () => {
    const source = document.querySelector('#markdownSource');
    source.setSelectionRange(0, source.value.length);
    await __act(document.querySelector('[data-command="underline"]').click());
    return { matches: source.value === window.__largeSourceUnderlineExpected,
      text: source.value.slice(0, 80), tail: source.value.slice(-80), length: source.value.length };
  })()`);
  const underlineUndo = await runStage('toolbar undo bulk underline', `(async () => {
    const source = document.querySelector('#markdownSource');
    await __act(document.querySelector('[data-command="undo"]').click());
    return { matches: source.value === window.__largeSourceQuoteExpected,
      text: source.value.slice(0, 80), tail: source.value.slice(-80), length: source.value.length };
  })()`);
  const underlineRedo = await runStage('toolbar redo bulk underline', `(async () => {
    const source = document.querySelector('#markdownSource');
    await __act(document.querySelector('[data-command="redo"]').click());
    return { matches: source.value === window.__largeSourceUnderlineExpected,
      text: source.value.slice(0, 80), tail: source.value.slice(-80), length: source.value.length };
  })()`);
  assertBulkStage('underline wrap');
  assertBulkStage('toolbar undo bulk underline');
  assertBulkStage('toolbar redo bulk underline');
  assert.ok(underlineFormatted.text.startsWith('<ins>'),
    `bulk underline transforms the full selection: ${JSON.stringify(underlineFormatted)}`);
  assert.equal(underlineFormatted.matches, true,
    `bulk underline output exactly matches the full expected source: ${JSON.stringify(underlineFormatted)}`);
  assert.equal(underlineUndo.matches, true,
  `toolbar Undo restores the state before bulk underline: ${JSON.stringify(underlineUndo)}`);
  assert.equal(underlineRedo.matches, true,
    `toolbar Redo reapplies bulk underline: ${JSON.stringify(underlineRedo)}`);

  const resetForBold = await runStage('reset source for bulk bold', `(async () => {
    const reader = window.markdownVisionReader;
    await __act(reader.showDocument(window.__largeSourceQuotePlain, 'large-source-quote.md'));
    await __act(document.querySelector('.editor-views [data-view="source"]').click());
    return document.querySelector('#markdownSource').value === window.__largeSourceQuotePlain;
  })()`);
  assert.equal(resetForBold, true);
  const boldFormatted = await runStage('bold wrap', `(async () => {
    const source = document.querySelector('#markdownSource');
    source.setSelectionRange(0, source.value.length);
    await __act(document.querySelector('[data-command="bold"]').click());
    return source.value === window.__largeSourceBoldExpected;
  })()`);
  const boldUndo = await runStage('toolbar undo bulk bold', `(async () => {
    const source = document.querySelector('#markdownSource');
    await __act(document.querySelector('[data-command="undo"]').click());
    return source.value === window.__largeSourceQuotePlain;
  })()`);
  const boldRedo = await runStage('toolbar redo bulk bold', `(async () => {
    const source = document.querySelector('#markdownSource');
    await __act(document.querySelector('[data-command="redo"]').click());
    return source.value === window.__largeSourceBoldExpected;
  })()`);
  for (const label of ['bold wrap', 'toolbar undo bulk bold', 'toolbar redo bulk bold']) assertBulkStage(label);
  assert.equal(boldFormatted, true, 'bulk bold formatting matches the complete expected source');
  assert.equal(boldUndo, true, 'toolbar Undo restores the source before bulk bold');
  assert.equal(boldRedo, true, 'toolbar Redo reapplies bulk bold exactly');

  const resetForCode = await runStage('reset source for bulk code', `(async () => {
    const reader = window.markdownVisionReader;
    await __act(reader.showDocument(window.__largeSourceQuotePlain, 'large-source-quote.md'));
    await __act(document.querySelector('.editor-views [data-view="source"]').click());
    return document.querySelector('#markdownSource').value === window.__largeSourceQuotePlain;
  })()`);
  assert.equal(resetForCode, true);
  const codeBulkFormatted = await runStage('inline code bulk wrap', `(async () => {
    const source = document.querySelector('#markdownSource');
    source.setSelectionRange(0, source.value.length);
    await __act(document.querySelector('[data-command="code"]').click());
    return source.value === window.__largeSourceCodeExpected;
  })()`);
  const codeBulkUndo = await runStage('toolbar undo bulk code', `(async () => {
    const source = document.querySelector('#markdownSource');
    await __act(document.querySelector('[data-command="undo"]').click());
    return source.value === window.__largeSourceQuotePlain;
  })()`);
  const codeBulkRedo = await runStage('toolbar redo bulk code', `(async () => {
    const source = document.querySelector('#markdownSource');
    await __act(document.querySelector('[data-command="redo"]').click());
    return source.value === window.__largeSourceCodeExpected;
  })()`);
  for (const label of ['inline code bulk wrap', 'toolbar undo bulk code', 'toolbar redo bulk code']) assertBulkStage(label);
  assert.equal(codeBulkFormatted, true, 'bulk inline code formatting matches the complete expected source');
  assert.equal(codeBulkUndo, true, 'toolbar Undo restores the source before bulk inline code');
  assert.equal(codeBulkRedo, true, 'toolbar Redo reapplies bulk inline code exactly');

  const resetForHistoryInput = await runStage('reset source for typing history checks', `(async () => {
    const reader = window.markdownVisionReader;
    await __act(reader.showDocument(window.__largeSourceQuotePlain, 'large-source-quote.md'));
    await __act(document.querySelector('.editor-views [data-view="source"]').click());
    return document.querySelector('#markdownSource').value === window.__largeSourceQuotePlain;
  })()`);
  assert.equal(resetForHistoryInput, true);
  const coalescedTyping = await runStage('coalesced ordinary typing', `(async () => {
    const source = document.querySelector('#markdownSource');
    source.focus(); source.setSelectionRange(source.value.length, source.value.length);
    for (const character of ['a', 'b', 'c']) {
      const start = source.selectionStart;
      (await __act(source.dispatchEvent(new InputEvent('beforeinput', {
        inputType: 'insertText', data: character, bubbles: true, cancelable: true }))));
      source.setRangeText(character, start, start, 'end');
      await __act(source.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: character, bubbles: true })));
    }
    return source.value === window.__largeSourceQuotePlain + 'abc';
  })()`);
  const coalescedTypingUndo = await runStage('undo coalesced ordinary typing', `(async () => {
    const source = document.querySelector('#markdownSource');
    const before = new InputEvent('beforeinput', { inputType: 'historyUndo', bubbles: true, cancelable: true });
    await __act(source.dispatchEvent(before));
    return { prevented: before.defaultPrevented, restored: source.value === window.__largeSourceQuotePlain };
  })()`);
  const coalescedTypingRedo = await runStage('redo coalesced ordinary typing', `(async () => {
    const source = document.querySelector('#markdownSource');
    const before = new InputEvent('beforeinput', { inputType: 'historyRedo', bubbles: true, cancelable: true });
    await __act(source.dispatchEvent(before));
    return { prevented: before.defaultPrevented, restored: source.value === window.__largeSourceQuotePlain + 'abc' };
  })()`);
  assert.equal(coalescedTyping, true, 'three ordinary character inputs create the expected full source');
  assert.equal(stageMetrics['coalesced ordinary typing'].phases?.inputCount, 3,
    'coalescing fixture observes each ordinary input event');
  assert.deepEqual(coalescedTypingUndo, { prevented: true, restored: true },
    'one custom undo coalesces adjacent ordinary typing into a single transaction');
  assert.deepEqual(coalescedTypingRedo, { prevented: true, restored: true },
    'one custom redo restores the coalesced typing transaction');

  const resetForPaste = await runStage('reset source for paste history checks', `(async () => {
    const reader = window.markdownVisionReader;
    await __act(reader.showDocument(window.__largeSourceQuotePlain, 'large-source-quote.md'));
    await __act(document.querySelector('.editor-views [data-view="source"]').click());
    return document.querySelector('#markdownSource').value === window.__largeSourceQuotePlain;
  })()`);
  assert.equal(resetForPaste, true);
  const pasteEdit = await runStage('paste insertion', `(async () => {
    const source = document.querySelector('#markdownSource'), text = 'PASTED';
    const start = source.value.length;
    source.focus(); source.setSelectionRange(start, start);
    (await __act(source.dispatchEvent(new InputEvent('beforeinput', {
      inputType: 'insertFromPaste', data: text, bubbles: true, cancelable: true }))));
    source.setRangeText(text, start, start, 'end');
    await __act(source.dispatchEvent(new InputEvent('input', { inputType: 'insertFromPaste', data: text, bubbles: true })));
    return source.value === window.__largeSourceQuotePlain + text;
  })()`);
  const pasteUndo = await runStage('undo paste insertion', `(async () => {
    const source = document.querySelector('#markdownSource');
    const before = new InputEvent('beforeinput', { inputType: 'historyUndo', bubbles: true, cancelable: true });
    await __act(source.dispatchEvent(before));
    return { prevented: before.defaultPrevented, restored: source.value === window.__largeSourceQuotePlain };
  })()`);
  const pasteRedo = await runStage('redo paste insertion', `(async () => {
    const source = document.querySelector('#markdownSource');
    const before = new InputEvent('beforeinput', { inputType: 'historyRedo', bubbles: true, cancelable: true });
    await __act(source.dispatchEvent(before));
    return { prevented: before.defaultPrevented, restored: source.value === window.__largeSourceQuotePlain + 'PASTED' };
  })()`);
  assert.equal(pasteEdit, true, 'paste input is captured as one exact range edit');
  assert.equal(stageMetrics['paste insertion'].phases?.inputCount, 1);
  assert.deepEqual(pasteUndo, { prevented: true, restored: true }, 'custom undo restores the exact source before paste');
  assert.deepEqual(pasteRedo, { prevented: true, restored: true }, 'custom redo restores the pasted text');

  const resetForComposition = await runStage('reset source for composition history checks', `(async () => {
    const reader = window.markdownVisionReader;
    await __act(reader.showDocument(window.__largeSourceQuotePlain, 'large-source-quote.md'));
    await __act(document.querySelector('.editor-views [data-view="source"]').click());
    return document.querySelector('#markdownSource').value === window.__largeSourceQuotePlain;
  })()`);
  assert.equal(resetForComposition, true);
  const compositionEdit = await runStage('composition text updates', `(async () => {
    const source = document.querySelector('#markdownSource'), start = source.value.length;
    source.focus(); source.setSelectionRange(start, start);
    await __act(source.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })));
    (await __act(source.dispatchEvent(new InputEvent('beforeinput', {
      inputType: 'insertCompositionText', data: 'n', bubbles: true, cancelable: true }))));
    source.setRangeText('n', start, start, 'end');
    await __act(source.dispatchEvent(new InputEvent('input', { inputType: 'insertCompositionText', data: 'n', bubbles: true })));
    source.setSelectionRange(start, start + 1);
    (await __act(source.dispatchEvent(new InputEvent('beforeinput', {
      inputType: 'insertCompositionText', data: 'ñ', bubbles: true, cancelable: true }))));
    source.setRangeText('ñ', start, start + 1, 'end');
    await __act(source.dispatchEvent(new InputEvent('input', { inputType: 'insertCompositionText', data: 'ñ', bubbles: true })));
    await __act(source.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'ñ' })));
    return source.value === window.__largeSourceQuotePlain + 'ñ';
  })()`);
  const compositionUndo = await runStage('undo composition update sequence', `(async () => {
    const source = document.querySelector('#markdownSource');
    const before = new InputEvent('beforeinput', { inputType: 'historyUndo', bubbles: true, cancelable: true });
    await __act(source.dispatchEvent(before));
    return { prevented: before.defaultPrevented, restored: source.value === window.__largeSourceQuotePlain };
  })()`);
  const compositionRedo = await runStage('redo composition update sequence', `(async () => {
    const source = document.querySelector('#markdownSource');
    const before = new InputEvent('beforeinput', { inputType: 'historyRedo', bubbles: true, cancelable: true });
    await __act(source.dispatchEvent(before));
    return { prevented: before.defaultPrevented, restored: source.value === window.__largeSourceQuotePlain + 'ñ' };
  })()`);
  assert.equal(compositionEdit, true, 'composition updates replace the composing text without losing the final character');
  assert.equal(stageMetrics['composition text updates'].phases?.inputCount, 2);
  assert.deepEqual(compositionUndo, { prevented: true, restored: true },
    'composition updates coalesce into one undo transaction');
  assert.deepEqual(compositionRedo, { prevented: true, restored: true },
    'redo restores the completed composition text');

  if (process.env.MV_LARGE_SOURCE_QUOTE_ONLY === '1') {
    const cleanup = await cleanupSourceQuote();
    assert.equal(cleanup.splitCalls, 0, 'bulk source formatting does not split the full source into line arrays');
    const nativeRangeSetup = await runStage('direct setRangeText prepare', `(() => {
      const original = 'a\\n'.repeat(50000), replacement = 'b\\n'.repeat(50000);
      const area = document.createElement('textarea');
      area.style.cssText = 'position:fixed;left:-10000px;top:0;width:200px;height:30px';
      document.body.append(area); area.value = original; area.focus();
      area.setSelectionRange(0, original.length);
      window.__directRangeUndoProbe = { area, original, replacement };
      return { originalChars: original.length, replacementChars: replacement.length };
    })()`);
    const nativeRangeApply = await runStage('direct setRangeText apply/readback', `(async () => {
      const { area, original, replacement } = window.__directRangeUndoProbe;
      area.setRangeText(replacement, 0, original.length, 'end');
      await __act(area.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: null, bubbles: true })));
      return { afterRange: area.value === replacement, chars: area.value.length };
    })()`);
    const nativeRangeUndo = await runStage('native undo after setRangeText', `(async () => {
      const { area, original } = window.__directRangeUndoProbe;
      const undoResult = await __act(document.execCommand('undo'));
      return { undoResult, nativeUndoRestoredOriginal: area.value === original };
    })()`);
    const nativeRangeRedo = await runStage('native redo after setRangeText', `(async () => {
      const { area, replacement } = window.__directRangeUndoProbe;
      const redoResult = await __act(document.execCommand('redo'));
      return { redoResult, nativeRedoRestoredReplacement: area.value === replacement };
    })()`);
    const nativeRangeCleanup = await runStage('cleanup direct range probe', `(() => {
      window.__directRangeUndoProbe.area.remove();
      delete window.__directRangeUndoProbe;
      return true;
    })()`);
    const nativeRangeHistory = { ...nativeRangeSetup, ...nativeRangeApply, ...nativeRangeUndo, ...nativeRangeRedo };
    assert.equal(nativeRangeApply.afterRange, true);
    assert.equal(nativeRangeUndo.nativeUndoRestoredOriginal, false,
      'setRangeText does not create a native undo entry; custom bulk history is required');
    assert.equal(nativeRangeRedo.nativeRedoRestoredReplacement, true,
      'without a native range undo entry, native redo leaves the direct replacement intact');
    assert.equal(nativeRangeCleanup, true);
    return { nativeTypeBeforeBulk, quoteWrapped, toolbarUndo, toolbarRedo, typingAfterBulk, typingUndo,
      keyboardBulkUndo, nativeUndoBeforeBulk, nativeRedoBeforeBulk, keyboardBulkRedo, typingRedo,
      underlineFormatted, underlineUndo, underlineRedo,
      boldFormatted, boldUndo, boldRedo, codeBulkFormatted, codeBulkUndo, codeBulkRedo,
      coalescedTyping, coalescedTypingUndo, coalescedTypingRedo, pasteEdit, pasteUndo, pasteRedo,
      compositionEdit, compositionUndo, compositionRedo, nativeRangeHistory };
  }

  const resetForInline = await runStage('reset source for inline-formatting checks', `(async () => {
    const reader = window.markdownVisionReader;
    await __act(reader.showDocument(window.__largeSourceQuotePlain, 'large-source-quote.md'));
    await __act(document.querySelector('.editor-views [data-view="source"]').click());
    return document.querySelector('#markdownSource').value === window.__largeSourceQuotePlain;
  })()`);
  assert.equal(resetForInline, true, 'source inline-formatting checks start from the unformatted fixture');

  await runStage('inline instrumentation setup', `(() => {
    window.__originalStringMatchAll = String.prototype.matchAll;
    window.__fullInlineMatchAllCalls = 0;
    String.prototype.matchAll = function(...args) {
      const value = String(this);
      const stack = new Error().stack || '';
      if (value.length > 65536
          && (value.startsWith('row-00000') || value.startsWith('**row-00000-wide**')
            || (value.charCodeAt(0) === 96 && value.startsWith('row-00000', 1)))
          && stack.split('\\n')[2]?.includes('at sourceInlineToggle ')) {
        window.__fullInlineMatchAllCalls += 1;
      }
      return window.__originalStringMatchAll.apply(this, args);
    };
    return true;
  })()`);
  const inlineFormatted = await runStage('bold wrap', `(async () => {
    const source = document.querySelector('#markdownSource');
    source.setSelectionRange(0, source.value.length);
    await __act(document.querySelector('[data-command="bold"]').click());
    return source.value.startsWith('**row-00000-wide**\\n**row-00001-wide**')
      && source.value.endsWith('**row-05999-wide**');
  })()`);
  const inlineRoundTrip = await runStage('bold unwrap', `(async () => {
    const source = document.querySelector('#markdownSource');
    source.setSelectionRange(0, source.value.length);
    await __act(document.querySelector('[data-command="bold"]').click());
    return source.value === window.__largeSourceQuotePlain;
  })()`);
  const codeMarker = String.fromCharCode(96);
  const codeFormatted = await runStage('inline code wrap', `(async () => {
    const source = document.querySelector('#markdownSource'), marker = String.fromCharCode(96);
    source.setSelectionRange(0, source.value.length);
    await __act(document.querySelector('[data-command="code"]').click());
    return source.value.startsWith(marker + 'row-00000-wide' + marker + '\\n'
      + marker + 'row-00001-wide' + marker) && source.value.endsWith(marker + 'row-05999-wide' + marker);
  })()`);
  const codeRoundTrip = await runStage('inline code unwrap', `(async () => {
    const source = document.querySelector('#markdownSource');
    source.setSelectionRange(0, source.value.length);
    await __act(document.querySelector('[data-command="code"]').click());
    return source.value === window.__largeSourceQuotePlain;
  })()`);
  const cleanup = await cleanupSourceQuote();

  const result = { nativeTypeBeforeBulk, quoteWrapped, toolbarUndo, toolbarRedo, typingAfterBulk,
    keyboardBulkUndo: { prevented: keyboardBulkUndo.prevented, restored: keyboardBulkUndo.restored },
    typingUndo: { prevented: typingUndo.prevented, restoredBulk: typingUndo.restoredBulk },
    nativeUndoBeforeBulk: { prevented: nativeUndoBeforeBulk.prevented, restoredOriginal: nativeUndoBeforeBulk.restoredOriginal },
    nativeRedoBeforeBulk: { prevented: nativeRedoBeforeBulk.prevented, restoredPreBulk: nativeRedoBeforeBulk.restoredPreBulk },
    keyboardBulkRedo, typingRedo,
    underlineFormatted: underlineFormatted.matches, underlineUndo: underlineUndo.matches,
    underlineRedo: underlineRedo.matches,
    inlineFormatted, inlineRoundTrip, codeFormatted, codeRoundTrip,
    coalescedTyping, coalescedTypingUndo, coalescedTypingRedo, pasteEdit, pasteUndo, pasteRedo,
    compositionEdit, compositionUndo, compositionRedo,
    splitCalls: cleanup.splitCalls, splitFirst: cleanup.splitFirst, matchAllCalls: cleanup.matchAllCalls, formattingError: null };
  assert.deepEqual(result,
    { nativeTypeBeforeBulk: true, quoteWrapped: true, toolbarUndo: true, toolbarRedo: true,
      typingAfterBulk: { value: true },
      typingUndo: { prevented: true, restoredBulk: true },
      keyboardBulkUndo: { prevented: true, restored: true },
      nativeUndoBeforeBulk: { prevented: true, restoredOriginal: true },
      nativeRedoBeforeBulk: { prevented: true, restoredPreBulk: true },
      keyboardBulkRedo: { prevented: true, restored: true },
      typingRedo: { prevented: true, restoredLaterTyping: true },
      underlineFormatted: true, underlineUndo: true, underlineRedo: true,
      inlineFormatted: true, inlineRoundTrip: true, codeFormatted: true, codeRoundTrip: true,
      coalescedTyping: true, coalescedTypingUndo: { prevented: true, restored: true },
      coalescedTypingRedo: { prevented: true, restored: true },
      pasteEdit: true, pasteUndo: { prevented: true, restored: true }, pasteRedo: { prevented: true, restored: true },
      compositionEdit: true, compositionUndo: { prevented: true, restored: true },
      compositionRedo: { prevented: true, restored: true },
      splitCalls: 0, splitFirst: null, matchAllCalls: 0, formattingError: null },
    'source quote, HTML, bold, and inline code toggles handle many lines without line or match arrays');
  return result;
}

async function checkLocalizedInterface(window, indexFile) {
  const originalLoadFile = window.loadFile;
  window.loadFile = (...args) => {
    const locale = args[1]?.query?.previewLocale || args[1]?.query?.testSystemLanguage || 'default';
    harnessStage = `localized interface load ${locale}`;
    safeLog('log', `Loading localized interface: ${locale}`);
    return settleWithin(originalLoadFile.apply(window, args), harnessStage, 20000).then((value) => {
      safeLog('log', `Loaded localized interface: ${locale}`);
      return value;
    });
  };
  harnessStage = 'localized interface initial English page';
  await window.loadFile(indexFile, { query: { previewLocale: 'en' } });
  const tableFormats = await evaluate(window, `(async () => {
    let stage = 'start';
    try {
    const reader = window.markdownVisionReader;
    const toggle = document.querySelector('#editorToggle');
    const source = document.querySelector('#markdownSource');
    const first = () => document.querySelector('#editorPreview tbody td');
    const select = async (node, start, end) => {
      first().focus();
      window.getSelection().setBaseAndExtent(node, start, node, end);
      await new Promise((resolve) => requestAnimationFrame(resolve));
    };
    const key = async (key) => (await __act(first().dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true }))));
    await __act(reader.showDocument('| A | B |\\n| :--- | ---: |\\n| text \\\\| here | untouched |', 'table-format.md'));
    await __act(toggle.click());
    stage = 'first table selection';
    if (!first()) return { error: 'table was not rendered', stage, html: document.querySelector('#editorPreview').innerHTML };
    await select(first().firstChild, 0, 6);
    const selectionDebug = { text: window.getSelection().toString(), active: document.activeElement?.outerHTML?.slice(0, 160),
      boldDisabled: document.querySelector('[data-command="bold"]').disabled,
      italicDisabled: document.querySelector('[data-command="italic"]').disabled };
    (await key('b'));
    selectionDebug.afterShortcut = { source: source.value, text: window.getSelection().toString() };
    await __act(document.querySelector('[data-command="italic"]').click());
    selectionDebug.afterItalic = { source: source.value, text: window.getSelection().toString() };
    const combined = source.value;
    const marked = first().querySelector('em strong,strong em')?.textContent;
    (await key('z'));
    const undo = first().querySelector('strong')?.textContent;
    (await key('y'));
    const redo = first().querySelector('em strong,strong em')?.textContent;
    await __act(toggle.click());
    await __act(reader.showDocument(combined, 'table-format.md'));
    await __act(toggle.click());
    stage = 'reopen formatted table';
    const reopened = first().isContentEditable;
    const reopenedMark = first().querySelector('em strong,strong em');
    if (!reopenedMark) return { error: 'formatted inline runs were not rendered after reopening', stage, combined, selectionDebug, html: first().outerHTML };
    await select(reopenedMark.firstChild, 0, reopenedMark.textContent.length);
    (await key('b'));
    const italic = first().querySelector('em')?.textContent;
    const removed = !first().querySelector('strong');
    const italicText = first().querySelector('em').firstChild;
    select(italicText, 2, 2);
    await __act(document.execCommand('insertText', false, '字'));
    const edited = first().querySelector('em')?.textContent;
    const written = source.value;
    const second = first().nextElementSibling;
    window.getSelection().setBaseAndExtent(first().querySelector('em').firstChild, 0, second.firstChild, 2);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    (await key('b'));
    const crossed = source.value;
    await __act(toggle.click());
    return { combined, marked, undo, redo, reopened, italic, removed, edited, written, crossed };
    } catch (error) { return { error: String(error), stage, stack: error.stack, html: document.querySelector('#editorPreview').innerHTML.slice(0, 500) }; }
  })()`);
  assert.equal(tableFormats.error, undefined, `table format setup: ${JSON.stringify(tableFormats)}`);
  assert.equal(tableFormats.marked, 'text |');
  assert.equal(tableFormats.undo, 'text |');
  assert.equal(tableFormats.redo, 'text |');
  assert.equal(tableFormats.reopened, true);
  assert.equal(tableFormats.italic, 'text |');
  assert.equal(tableFormats.removed, true);
  assert.equal(tableFormats.edited, 'te字xt |');
  assert.equal(tableFormats.crossed, tableFormats.written, 'a selection across cells must not change the table');
  assert.ok(tableFormats.combined.includes('\\|') && tableFormats.combined.endsWith(' here | untouched |'));
  const tableInlineStyles = await evaluate(window, `(async () => {
    const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
    const source = document.querySelector('#markdownSource'), preview = document.querySelector('#editorPreview');
    const results = [];
    for (const [command, selector] of [['strike','del,s'],['highlight','mark'],['underline','ins,u'],['subscript','sub'],['superscript','sup'],['code','code']]) {
      await __act(reader.showDocument('| A | B |\\n| --- | --- |\\n| a \\\\| b | untouched |', 'styles.md')); await __act(toggle.click());
      let cell = preview.querySelector('tbody td'); cell.focus(); let text = cell.firstChild;
      window.getSelection().setBaseAndExtent(text, 0, text, text.length);
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const button = document.querySelector('[data-command="' + command + '"]'), disabled = button.disabled;
      await __act(button.click()); const markdown = source.value, applied = cell.querySelector(selector)?.textContent;
      await __act(toggle.click()); await __act(reader.showDocument(markdown, 'styles.md')); await __act(toggle.click());
      cell = preview.querySelector('tbody td'); const mark = cell.querySelector(selector);
      const reopened = cell.isContentEditable, retained = mark?.textContent;
      if (mark?.firstChild) {
        cell.focus(); text = mark.firstChild;
        window.getSelection().setBaseAndExtent(text, text.length, text, text.length);
        await __act(document.execCommand('insertText', false, '!'));
      }
      const edited = source.value; await __act(toggle.click());
      results.push({command, disabled, markdown, applied, reopened, retained, edited});
    }
    return results;
  })()`);
  for (const style of tableInlineStyles) {
    assert.equal(style.disabled, false, `${style.command}: formatting is available in a selected cell`);
    assert.equal(style.applied, 'a | b', `${style.command}: formatting preserves cell text`);
    assert.equal(style.reopened, true, `${style.command}: formatted cell remains editable after reopening`);
    assert.equal(style.retained, 'a | b', `${style.command}: formatting survives reopening`);
    assert.match(style.markdown, /a \\\| b/);
    assert.match(style.edited, style.command === 'code' ? /a \\\| b!/ : /a \\\| b\\!/);
    assert.ok(style.edited.endsWith(' | untouched |'), `${style.command}: adjacent cells remain unchanged`);
  }
  const escapedTableCells = await evaluate(window, `(() => {
    const reader = window.markdownVisionReader;
    return [1, 2, 3, 4, 5].map(count => {
      const row = '| ' + String.fromCharCode(96) + 'a' + String.fromCharCode(92).repeat(count)
        + '|b' + String.fromCharCode(96) + ' | untouched |';
      return reader.tableCellRanges(row).length;
    });
  })()`);
  assert.deepEqual(escapedTableCells, [2, 2, 2, 2, 2], 'escaped pipes in code spans remain in the same table cell');
  const tableCodeRoundTrips = await evaluate(window, `(async () => {
    const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
    const source = document.querySelector('#markdownSource'), preview = document.querySelector('#editorPreview');
    return (await __actEach('map', [1, 2, 3, 4, 5], async count => {
      const tick = String.fromCharCode(96), slash = String.fromCharCode(92);
      const row = '| ' + tick + 'a' + slash.repeat(count) + '|b' + tick + ' | untouched |';
      await __act(reader.showDocument('| A | B |\\n| --- | --- |\\n' + row, 'code.md')); await __act(toggle.click());
      let cell = preview.querySelector('tbody td'), code = cell.querySelector('code');
      const original = code?.textContent, editable = cell.isContentEditable;
      if (editable && code?.firstChild) {
        cell.focus(); const text = code.firstChild;
        window.getSelection().setBaseAndExtent(text, text.length, text, text.length);
        await __act(document.execCommand('insertText', false, '!'));
      }
      const markdown = source.value; await __act(toggle.click()); await __act(reader.showDocument(markdown, 'code.md')); await __act(toggle.click());
      cell = preview.querySelector('tbody td'); code = cell.querySelector('code');
      const result = {original, editable, retained: code?.textContent, cells: cell.parentElement.children.length, markdown};
      await __act(toggle.click()); return result;
    }));
  })()`);
  for (const result of tableCodeRoundTrips) {
    assert.equal(result.editable, true, 'a code span with an escaped pipe can be edited');
    assert.equal(result.retained, result.original + '!', 'code text survives editing and reopening');
    assert.equal(result.cells, 2, 'editing code preserves table cell boundaries');
    assert.ok(result.markdown.endsWith(' | untouched |'), 'editing code preserves adjacent cells');
  }
  const repairedLabels = {
    ar: ['عمود جديد', 'تحديث النص', 'إبقاء دون تغيير'],
    'zh-hans': ['新列', '更新文本', '保持不变'],
    ko: ['새 열', '텍스트 업데이트', '변경하지 않음'],
    ru: ['Новый столбец', 'Обновить текст', 'Оставить без изменений'],
  };
  await window.loadFile(indexFile, { query: { previewLocale: 'en' } });
  const englishCasing = await evaluate(window, `({
    dotted: window.markdownVisionReader.caseInsensitivePositions('I ı İ i', 'i'),
    dotless: window.markdownVisionReader.caseInsensitivePositions('I ı İ i', 'ı')
  })`);
  assert.deepEqual(englishCasing, {
    dotted: [{ start: 0, end: 1 }, { start: 4, end: 5 }, { start: 6, end: 7 }],
    dotless: [{ start: 2, end: 3 }],
  }, 'English search uses English casing for dotted and dotless I');
  const englishFontLabels = await evaluate(window, `['fontInput', 'monoFontInput'].map(id => {
    const input = document.getElementById(id);
    const label = document.querySelector('label[for="' + id + '"]');
    return { text: label?.textContent, accessible: input.getAttribute('aria-label'), associated: label?.control === input };
  })`);
  assert.deepEqual(englishFontLabels, [
    { text: 'Variable-width font', accessible: 'Variable-width font', associated: true },
    { text: 'Fixed-width font', accessible: 'Fixed-width font', associated: true },
  ], 'English font controls have visible, associated labels');
  await evaluate(window, "localStorage.setItem('markdown-vision-preferences', JSON.stringify({ language: 'en' }))");
  await window.loadFile(indexFile, { query: { testSystemLanguage: 'pl-PL' } });
  assert.equal(await evaluate(window, 'document.documentElement.lang'), 'pl');
  assert.equal(await evaluate(window, 'document.querySelector("#languageSelect")'), null);
  await window.loadFile(indexFile, { query: { testSystemLanguage: 'pl-PL', testLanguageOverride: 'fr-CA' } });
  assert.equal(await evaluate(window, 'document.documentElement.lang'), 'fr');
  await window.loadFile(indexFile, { query: { testSystemLanguage: 'pl-PL', testLanguageOverride: 'unsupported' } });
  assert.equal(await evaluate(window, 'document.documentElement.lang'), 'pl');
  await evaluate(window, "localStorage.removeItem('markdown-vision-preferences')");
  const resolved = await evaluate(window, `[
    resolveSystemLanguage(['zh-TW']), resolveSystemLanguage(['zh-CN']),
    resolveSystemLanguage(['pt-PT']), resolveSystemLanguage(['invalid_tag', 'pl-PL']),
    resolveSystemLanguage(['zz-ZZ']), resolveSystemLanguage(['zh_HK']),
    resolveSystemLanguage(['zh-Hans-TW']), resolveSystemLanguage(['zh-Hant-CN']),
    resolveSystemLanguage(['zh_TW.UTF-8@traditional']), resolveSystemLanguage(['fr_CA.ISO-8859-1']),
    resolveSystemLanguage(['invalid@modifier', 'de_DE.UTF-8'])
  ]`);
  assert.deepEqual(resolved, ['zh-hant', 'zh-hans', 'pt-br', 'pl', 'en', 'zh-hant', 'zh-hans', 'zh-hant',
    'zh-hant', 'fr', 'de']);
  await window.loadFile(indexFile, { query: { previewLocale: 'ar', testMacShortcuts: '1' } });
  const macRecovery = await evaluate(window, `(() => {
    const path = '/Users/example/ملفات/Alt+Enter {draft}.md';
    const prefix = 'Windows could not restore the original file during the save. The original is at ';
    return { path, message: window.markdownVisionReader.localizedNativeError(prefix + path) };
  })()`);
  assert.ok(macRecovery.message.includes(`\u2068${macRecovery.path}\u2069`),
    'Arabic recovery paths remain intact and isolated when macOS shortcut labels are active');
  await window.loadFile(indexFile);
  const withoutLocaleApi = await evaluate(window, `(() => {
    const original = Intl.Locale;
    try {
      Intl.Locale = undefined;
      return [resolveSystemLanguage(['zh_HK']), resolveSystemLanguage(['zh-Hans-TW']),
        resolveSystemLanguage(['pt-PT']), resolveSystemLanguage(['invalid_tag', 'pl-PL'])];
    } finally { Intl.Locale = original; }
  })()`);
  assert.deepEqual(withoutLocaleApi, ['zh-hant', 'zh-hans', 'pt-br', 'pl']);
  const regionalVariants = [
    ['ar-EG', 'ar'], ['zh-SG', 'zh-hans'], ['zh-MO', 'zh-hant'], ['cs-CZ', 'cs'],
    ['nl-BE', 'nl'], ['fr-CA', 'fr'], ['de-AT', 'de'], ['hi-IN', 'hi'],
    ['id-ID', 'id'], ['it-CH', 'it'], ['ja-JP', 'ja'], ['ko-KR', 'ko'],
    ['pl-PL', 'pl'], ['pt-PT', 'pt-br'], ['ru-RU', 'ru'], ['es-MX', 'es'],
    ['sv-FI', 'sv'], ['th-TH', 'th'], ['tr-TR', 'tr'], ['uk-UA', 'uk'], ['vi-VN', 'vi'],
    ['pl_PL.UTF-8', 'pl'], ['zh_TW.utf8', 'zh-hant'], ['pt_BR.UTF-8', 'pt-br'],
  ];
  const actualVariants = await evaluate(window, `(() => {
    const variants = ${JSON.stringify(regionalVariants)};
    const normal = variants.map(([tag]) => resolveSystemLanguage([tag]));
    const original = Intl.Locale;
    try { Intl.Locale = undefined; return { normal, fallback: variants.map(([tag]) => resolveSystemLanguage([tag])) }; }
    finally { Intl.Locale = original; }
  })()`);
  assert.deepEqual(actualVariants.normal, regionalVariants.map(([, expected]) => expected));
  assert.deepEqual(actualVariants.fallback, regionalVariants.map(([, expected]) => expected));
  const withoutMaximize = await evaluate(window, `(() => {
    const original = Intl.Locale;
    try { Intl.Locale = class { constructor() { this.language = 'zh'; } }; return resolveSystemLanguage(['zh-HK']); }
    finally { Intl.Locale = original; }
  })()`);
  assert.equal(withoutMaximize, 'zh-hant', 'Chinese fallback works without locale maximization');
  for (const [variant, expected] of [['fr-CA', 'fr'], ['zh-TW', 'zh-hant'], ['zh-CN', 'zh-hans'], ['pt-PT', 'pt-br']]) {
    await window.loadFile(indexFile, { query: { previewLocale: variant } });
    assert.equal(await evaluate(window, 'document.querySelector("#searchPanel").lang'), expected, variant);
  }
  await window.loadFile(indexFile, { query: { previewLocale: 'pl', testMacShortcuts: '1' } });
  const macMenu = await evaluate(window, `({ actual: window.__nativeMenuLabels,
    about: window.markdownVisionReader.interfaceText('About Markdown Vision…'),
    quit: window.markdownVisionReader.interfaceText('Quit Markdown Vision') })`);
  assert.equal(macMenu.actual['app-about'], macMenu.about, 'macOS About menu translation');
  assert.equal(macMenu.actual['app-quit'], macMenu.quit, 'macOS Quit menu translation');
  const macHint = await evaluate(window, `window.markdownVisionReader.interfaceText('Double-click or press Alt+Enter to edit this item')`);
  assert.match(macHint, /⌥\+Enter/, 'macOS editor instructions use the Option key');
  assert.doesNotMatch(macHint, /Alt\+Enter/, 'macOS editor instructions should not show the Alt key');
  const userValue = await evaluate(window, `window.markdownVisionReader.interfaceText('Update failed: {error}', { error: 'Alt+Enter is part of a file name' })`);
  assert.ok(userValue.includes('Alt+Enter is part of a file name'), 'shortcut formatting must not change inserted user data');
  const dynamicMacHints = await evaluate(window, `(async () => {
    await __act(window.markdownVisionReader.showDocument('- Item\\n\\n| Header |\\n| --- |\\n| Value |\\n', 'shortcuts.md'));
    await __act(document.querySelector('#editorToggle').click());
    return { list: document.querySelector('#editorPreview li')?.title,
      cell: document.querySelector('#editorPreview td[role="textbox"]')?.title };
  })()`);
  assert.match(dynamicMacHints.list, /⌥\+Enter/, 'dynamic list hint uses Option');
  assert.match(dynamicMacHints.cell, /⌥\+Enter/, 'dynamic table hint uses Option');
  const optionAction = await evaluate(window, `(async () => {
    const cell = document.querySelector('#editorPreview td[role="textbox"]');
    const event = new KeyboardEvent('keydown', { key: 'Enter', altKey: true, bubbles: true, cancelable: true });
    await __act(cell.dispatchEvent(event));
    return { handled: event.defaultPrevented, dialog: document.querySelector('#visualEditDialog').open };
  })()`);
  assert.deepEqual(optionAction, { handled: true, dialog: true }, 'Option+Enter opens the advertised table action');
  const pluralExamples = {
    'pt-br': { 0: ['0 resultados da busca', '0 palavras'], 1: ['1 resultado da busca', '1 palavra'],
      2: ['2 resultados da busca', '2 palavras'] },
    cs: { 0: ['0 výsledků hledání', '0 slov'], 1: ['1 výsledek hledání', '1 slovo'],
      2: ['2 výsledky hledání', '2 slova'], 5: ['5 výsledků hledání', '5 slov'], 11: ['11 výsledků hledání', '11 slov'],
      12: ['12 výsledků hledání', '12 slov'], 21: ['21 výsledků hledání', '21 slov'], 22: ['22 výsledků hledání', '22 slov'], 100: ['100 výsledků hledání', '100 slov'] },
    pl: { 0: ['0 wyników wyszukiwania', '0 słów'], 1: ['1 wynik wyszukiwania', '1 słowo'],
      2: ['2 wyniki wyszukiwania', '2 słowa'], 5: ['5 wyników wyszukiwania', '5 słów'], 11: ['11 wyników wyszukiwania', '11 słów'],
      12: ['12 wyników wyszukiwania', '12 słów'], 21: ['21 wyników wyszukiwania', '21 słów'], 22: ['22 wyniki wyszukiwania', '22 słowa'], 100: ['100 wyników wyszukiwania', '100 słów'],
      101: ['101 wyników wyszukiwania', '101 słów'], 102: ['102 wyniki wyszukiwania', '102 słowa'],
      112: ['112 wyników wyszukiwania', '112 słów'], 122: ['122 wyniki wyszukiwania', '122 słowa'] },
    ru: { 0: ['0 результатов поиска', '0 слов'], 1: ['1 результат поиска', '1 слово'],
      2: ['2 результата поиска', '2 слова'], 5: ['5 результатов поиска', '5 слов'], 11: ['11 результатов поиска', '11 слов'],
      12: ['12 результатов поиска', '12 слов'], 21: ['21 результат поиска', '21 слово'], 22: ['22 результата поиска', '22 слова'], 100: ['100 результатов поиска', '100 слов'],
      101: ['101 результат поиска', '101 слово'], 102: ['102 результата поиска', '102 слова'],
      112: ['112 результатов поиска', '112 слов'], 122: ['122 результата поиска', '122 слова'] },
    uk: { 0: ['0 результатів пошуку', '0 слів'], 1: ['1 результат пошуку', '1 слово'],
      2: ['2 результати пошуку', '2 слова'], 5: ['5 результатів пошуку', '5 слів'], 11: ['11 результатів пошуку', '11 слів'],
      12: ['12 результатів пошуку', '12 слів'], 21: ['21 результат пошуку', '21 слово'], 22: ['22 результати пошуку', '22 слова'], 100: ['100 результатів пошуку', '100 слів'],
      101: ['101 результат пошуку', '101 слово'], 102: ['102 результати пошуку', '102 слова'],
      112: ['112 результатів пошуку', '112 слів'], 122: ['122 результати пошуку', '122 слова'] },
  };
  for (const [locale, examples] of Object.entries(pluralExamples)) {
    await window.loadFile(indexFile, { query: { previewLocale: locale } });
    for (const [count, expected] of Object.entries(examples)) {
      const actual = await evaluate(window, `[counterText('search', { count: ${Number(count)} }), counterText('words', { count: ${Number(count)} })]`);
      assert.deepEqual(actual, expected, `${locale}: count ${count}`);
    }
  }
  const localizedSearchLocales = await evaluate(window, `['en', ...Object.keys(previewMessages)]`);
  for (const locale of localizedSearchLocales) {
    await window.loadFile(indexFile, { query: { previewLocale: locale } });
    const recoveryNotice = await evaluate(window, `({ actual: window.markdownVisionReader.interfaceText(rendererRecoveryNoticeSource),
      expected: rendererRecoveryNotice[${JSON.stringify(locale)}] || rendererRecoveryNoticeSource })`);
    assert.equal(recoveryNotice.actual, recoveryNotice.expected,
      `${locale}: renderer recovery notice is localized`);
    assert.equal(await evaluate(window, 'document.documentElement.lang'), locale,
      `${locale}: document language metadata follows the selected interface locale`);
    assert.equal(await evaluate(window, 'document.documentElement.getAttribute("dir")'), null,
      `${locale}: interface localization does not impose direction on user documents`);
    assert.deepEqual(await evaluate(window, `({
      reader: document.querySelector('#markdownOutput').getAttribute('lang'),
      editor: document.querySelector('#editorPreview').getAttribute('lang'),
      source: document.querySelector('#markdownSource').getAttribute('lang'),
    })`), { reader: '', editor: '', source: '' },
    `${locale}: user-document surfaces do not inherit the interface language`);
    await waitFor(window, 'window.__nativeMenuLabels && Object.keys(window.__nativeMenuLabels).length >= 8',
      `${locale}: native menu labels become available`);
    const nativeMenu = await evaluate(window, `(() => {
      const mac = /Mac|iPhone|iPad/i.test(navigator.platform + ' ' + navigator.userAgent);
      const sources = {
        'file-menu': 'File', 'file-new': 'New', 'file-open': 'Open…',
        'file-save': 'Save', 'file-save-as': 'Save As…', 'file-print': 'Print…',
        'file-close': 'Close', 'help-menu': 'Help',
        'app-about': mac ? 'About Markdown Vision…' : 'About Markdown Vision',
        'app-quit': mac ? 'Quit Markdown Vision' : 'Quit',
      };
      return Object.fromEntries(Object.entries(sources)
        .map(([key, source]) => [key, [window.__nativeMenuLabels[key], interfaceText(source)]]));
    })()`);
    for (const [key, [actual, expected]] of Object.entries(nativeMenu)) {
      assert.equal(actual, expected, `${locale}: native menu item ${key}`);
    }
    const searchLabels = await evaluate(window, `(() => {
      const input = document.querySelector('#searchInput');
      const button = document.querySelector('#searchButton');
      const panel = document.querySelector('#searchPanel');
      const expected = counterLocale === 'en' ? {
        searchText: 'Search text', searchPanel: 'Text search',
        previousMatch: 'Previous match', nextMatch: 'Next match', closeSearch: 'Close search',
      } : counterMessages;
      return {
        locale: counterLocale,
        placeholder: input.placeholder,
        buttonTitle: button.title,
        buttonLabel: button.getAttribute('aria-label'),
        panelLabel: panel.getAttribute('aria-label'),
        previousLabel: document.querySelector('#previousSearchMatch').getAttribute('aria-label'),
        nextLabel: document.querySelector('#nextSearchMatch').getAttribute('aria-label'),
        closeLabel: document.querySelector('#closeSearch').getAttribute('aria-label'),
        zeroCount: document.querySelector('#searchCount').textContent,
        expected: {
          searchText: expected.searchText,
          searchPanel: expected.searchPanel,
          previousMatch: expected.previousMatch,
          nextMatch: expected.nextMatch,
          closeSearch: expected.closeSearch,
          zeroCount: counterText('search', { count: 0 }),
        },
      };
    })()`);
    assert.equal(searchLabels.locale, locale, `${locale}: active search locale`);
    assert.equal(searchLabels.placeholder, searchLabels.expected.searchText, `${locale}: search placeholder`);
    assert.equal(searchLabels.buttonTitle, searchLabels.expected.searchText, `${locale}: search button title`);
    assert.equal(searchLabels.buttonLabel, searchLabels.expected.searchText, `${locale}: search button accessible name`);
    assert.equal(searchLabels.panelLabel, searchLabels.expected.searchPanel, `${locale}: search panel accessible name`);
    assert.equal(searchLabels.previousLabel, searchLabels.expected.previousMatch, `${locale}: previous-match label`);
    assert.equal(searchLabels.nextLabel, searchLabels.expected.nextMatch, `${locale}: next-match label`);
    assert.equal(searchLabels.closeLabel, searchLabels.expected.closeSearch, `${locale}: close-search label`);
    assert.equal(searchLabels.zeroCount, searchLabels.expected.zeroCount, `${locale}: zero-result counter`);
    const pluralOutputs = await evaluate(window, `(() => {
      const rules = new Intl.PluralRules(counterLocale);
      const candidates = [0, 1, 2, 3, 4, 5, 11, 12, 14, 20, 21, 22, 25, 100, 101, 102, 111,
        1000, 1000000, 1000001, 0.5, 1.1, 1.2, 1.5, 2.5, 5.5];
      const representatives = new Map();
      for (const count of candidates) {
        const category = rules.select(count);
        if (!representatives.has(category)) representatives.set(category, count);
      }
      const format = (forms, count) => {
        const category = counterLocale === 'pt-br' && count === 0 ? 'other' : rules.select(count);
        const template = typeof forms === 'string' ? forms : (forms[category] ?? forms.other);
        const number = new Intl.NumberFormat(counterLocale).format(count);
        return template.replace('{count}', counterLocale === 'ar' ? '\\u2068' + number + '\\u2069' : number);
      };
      return [...representatives].map(([category, count]) => ({ category, count,
        search: counterText('search', { count }), searchExpected: format(counterMessages.search, count),
        words: counterText('words', { count }), wordsExpected: format(counterMessages.words, count) }));
    })()`);
    for (const output of pluralOutputs) {
      assert.equal(output.search, output.searchExpected, `${locale}: search plural category ${output.category}`);
      assert.equal(output.words, output.wordsExpected, `${locale}: word-count plural category ${output.category}`);
    }
    if (locale !== 'en') {
      for (const text of ['Search text', 'Text search', 'Previous match', 'Next match', 'Close search']) {
        assert.ok(!Object.values(searchLabels).includes(text), `${locale}: English search label leaked into the interface`);
      }
      const untranslatedStaticText = await evaluate(window, `(() => {
        const rendered = new Set();
        for (const element of document.querySelectorAll('body *')) {
          if (!element.children.length) {
            const text = element.textContent.trim().replace(/\\s+/g, ' ');
            if (text) rendered.add(text);
          }
          for (const attribute of ['title', 'aria-label', 'aria-description', 'aria-valuetext', 'placeholder']) {
            const value = element.getAttribute(attribute)?.trim();
            if (value) rendered.add(value);
          }
        }
        return Object.entries(counterMessages.ui)
          .filter(([source, translated]) => source !== translated && rendered.has(source))
          .map(([source]) => source);
      })()`);
      assert.deepEqual(untranslatedStaticText, [], `${locale}: English static interface text leaked through`);
      const untranslatedInteractiveText = await evaluate(window, `(async () => {
        await __act(window.markdownVisionReader.showDocument('- Item\\n\\n| Header |\\n| --- |\\n| Value |\\n', 'locale-review.md'));
        await __act(document.querySelector('#editorToggle').click());
        const cell = document.querySelector('#editorPreview td[role="textbox"]');
        if (!cell) return { leaked: ['Table editor preview did not render'], dialogOpen: false };
        await __act(cell.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', altKey: true, bubbles: true, cancelable: true })));
        const rendered = new Set();
        for (const element of document.querySelectorAll('body *')) {
          const inEditorPreview = element.closest('#editorPreview');
          const inUserDocument = element.closest('#markdownOutput, #markdownSource') || inEditorPreview;
          if (!inUserDocument && !element.children.length) {
            const text = element.textContent.trim().replace(/\\s+/g, ' ');
            if (text) rendered.add(text);
          }
          if (!inUserDocument || element.matches('#editorPreview') || inEditorPreview) {
            for (const attribute of ['title', 'aria-label', 'aria-description', 'aria-valuetext', 'placeholder']) {
              const value = element.getAttribute(attribute)?.trim();
              if (value) rendered.add(value);
            }
          }
        }
        return {
          leaked: Object.entries(counterMessages.ui)
            .filter(([source, translated]) => source !== translated && rendered.has(source))
            .map(([source]) => source),
          dialogOpen: document.querySelector('#visualEditDialog')?.open,
        };
      })()`);
      assert.equal(untranslatedInteractiveText.dialogOpen, true, `${locale}: visual table editor opens`);
      assert.deepEqual(untranslatedInteractiveText.leaked, [],
        `${locale}: English text leaked into visual table editor controls`);
    }
  }
  await window.loadFile(indexFile, { query: { previewLocale: 'pt-br' } });
  const portugueseWordCounter = await evaluate(window, `(async () => {
    await __act(window.markdownVisionReader.showDocument('', 'empty.md'));
    await __act(document.querySelector('#editorToggle').click());
    const source = document.querySelector('#markdownSource');
    return (await __actEach('map', ['', 'palavra', 'duas palavras'], async value => {
      source.value = value;
      await __act(source.dispatchEvent(new Event('input', { bubbles: true })));
      return document.querySelector('#editorStats').textContent;
    }));
  })()`);
  assert.deepEqual(portugueseWordCounter, ['0 palavras', '1 palavra', '2 palavras'],
    'Portuguese editor word counter uses the correct zero, singular, and plural forms');
  await window.loadFile(indexFile, { query: { previewLocale: 'ar' } });
  const arabicCounts = await evaluate(window, `[0, 1, 2, 3, 11, 100].map(count => ({
    search: counterText('search', { count }), words: counterText('words', { count }),
    number: new Intl.NumberFormat('ar').format(count)
  }))`);
  for (const count of arabicCounts) {
    assert.equal(count.search, `عدد نتائج البحث: \u2068${count.number}\u2069`, 'Arabic search count');
    assert.equal(count.words, `عدد الكلمات: \u2068${count.number}\u2069`, 'Arabic word count');
  }
  const inputLabelLocales = await evaluate(window, `['en', ...Object.keys(previewMessages)]`);
  for (const locale of inputLabelLocales) {
    await window.loadFile(indexFile, { query: { previewLocale: locale } });
    assert.equal(await evaluate(window, 'window.markdownVisionReader.interfaceDirection'),
      locale === 'ar' ? 'rtl' : 'ltr', `${locale}: native interface direction`);
    const inputLabels = await evaluate(window, `['#searchInput', '#fontInput', '#monoFontInput'].map(selector => {
      const field = document.querySelector(selector);
      const label = document.getElementById(field.getAttribute('aria-labelledby'));
      return { inputLanguage: field.getAttribute('lang'), labelLanguage: label?.lang,
        labelText: label?.textContent, accessibleName: field.getAttribute('aria-label') };
    })`);
    for (const label of inputLabels) {
      assert.equal(label.inputLanguage, '', `${locale}: input language is not forced to the interface language`);
      assert.equal(label.labelLanguage, locale, `${locale}: accessible label language`);
      assert.ok(label.labelText, `${locale}: accessible label is present`);
      assert.equal(label.labelText, label.accessibleName, `${locale}: accessible label text`);
    }
    const fieldDirections = await evaluate(window, `(() => {
      const fields = ['#searchInput', '#fontInput', '#monoFontInput'].map(selector => document.querySelector(selector));
      return fields.map(field => {
        field.value = 'مرحبا';
        const arabic = getComputedStyle(field).direction;
        field.value = 'Latin';
        return [field.dir, arabic, getComputedStyle(field).direction];
      });
    })()`);
    for (const directions of fieldDirections) {
      assert.deepEqual(directions, ['auto', 'rtl', 'ltr'], `${locale}: mixed-script input direction`);
    }
  }
  await window.loadFile(indexFile, { query: { previewLocale: 'en' } });
  const englishCopyLanguage = await evaluate(window, `(async () => {
    await __act(window.markdownVisionReader.showDocument('~~~\\ncode\\n~~~', 'code.md'));
    const button = document.querySelector('#markdownOutput .code-copy-button');
    return { language: button.getAttribute('lang'), label: button.getAttribute('aria-label'),
      documentLanguage: document.querySelector('#markdownOutput').getAttribute('lang') };
  })()`);
  assert.deepEqual(englishCopyLanguage, { language: 'en', label: 'Copy code', documentLanguage: '' },
    'English interface controls inside user documents carry the interface language');
  const englishErrorLanguage = await evaluate(window, `(async () => {
    const previous = window.desktop.reportOpenError;
    try {
      delete window.desktop.reportOpenError;
      await reportDocumentOpenError('Markdown Vision could not read this file.');
      return document.querySelector('#openErrorMessage bdi')?.lang;
    } finally {
      document.querySelector('#openErrorDialog').close();
      window.desktop.reportOpenError = previous;
    }
  })()`);
  assert.equal(englishErrorLanguage, 'en', 'recognized English app errors retain the interface language');
  const canonicalFontSearch = await evaluate(window, `(() => {
    const original = installedFonts;
    try {
      installedFonts = ['Café Sans'];
      fontWidthKinds.set('Café Sans', 'Variable-width');
      return getFontSuggestions(fontPickers.find(picker => picker.key === 'system'), 'Cafe\\u0301');
    } finally { installedFonts = original; fontWidthKinds.delete('Café Sans'); }
  })()`);
  assert.deepEqual(canonicalFontSearch, ['Café Sans'], 'font search accepts canonically equivalent Unicode names');
  const unicodeSearch = await evaluate(window, `(async () => {
    const text = 'İx target target';
    await __act(window.markdownVisionReader.showDocument(text, 'unicode.md'));
    await __act(document.querySelector('#searchButton').click());
    const input = document.querySelector('#searchInput');
    input.value = 'target';
    await __act(input.dispatchEvent(new Event('input', { bubbles: true })));
    return { text: document.querySelector('#markdownOutput').textContent,
      marks: __searchMarks().map(mark => mark.text) };
  })()`);
  assert.deepEqual(unicodeSearch, { text: 'İx target target', marks: ['target', 'target'] },
    'case folding before a search hit must not shift highlights or alter document text');
  const editorUnicodeSearch = await evaluate(window, `(async () => {
    await __act(window.markdownVisionReader.showDocument('İx target i', 'unicode.md'));
    const input = document.querySelector('#searchInput');
    input.value = 'i';
    await __act(input.dispatchEvent(new Event('input', { bubbles: true })));
    const reader = __searchMarks().map(mark => mark.text);
    await __act(document.querySelector('#editorToggle').click());
    await __act(document.querySelector('.editor-views [data-view="source"]').click());
    const editor = window.markdownVisionEditorSearch.find('i', false);
    const source = document.querySelector('#markdownSource').value;
    await __act(document.querySelector('#editorToggle').click());
    return { reader, count: editor.count, source };
  })()`);
  assert.deepEqual(editorUnicodeSearch, { reader: ['İ', 'i'], count: 2, source: 'İx target i' },
    'reader and editor search agree on case-folding expansions');
  const canonicalSearch = await evaluate(window, `(async () => {
    const text = 'Cafe\\u0301 café';
    await __act(window.markdownVisionReader.showDocument(text, 'accents.md'));
    const input = document.querySelector('#searchInput');
    input.value = 'café';
    await __act(input.dispatchEvent(new Event('input', { bubbles: true })));
    const reader = __searchMarks().map(mark => mark.text);
    await __act(document.querySelector('#editorToggle').click());
    await __act(document.querySelector('.editor-views [data-view="source"]').click());
    const count = window.markdownVisionEditorSearch.find('café', false).count;
    const source = document.querySelector('#markdownSource').value;
    await __act(document.querySelector('#editorToggle').click());
    return { reader, count, source };
  })()`);
  assert.deepEqual(canonicalSearch, { reader: ['Cafe\u0301', 'café'], count: 2, source: 'Cafe\u0301 café' },
    'reader and editor find canonically equivalent accents without changing the document');
  const canonicalFallback = await evaluate(window, `(() => {
    const original = Intl.Segmenter;
    try {
      Intl.Segmenter = undefined;
      return window.markdownVisionReader.caseInsensitivePositions('Cafe\\u0301 café', 'café');
    } finally { Intl.Segmenter = original; }
  })()`);
  assert.deepEqual(canonicalFallback, [{ start: 0, end: 5 }, { start: 6, end: 10 }],
    'canonical search works without Intl.Segmenter');
  const sigmaSearch = await evaluate(window, `(async () => {
    await __act(window.markdownVisionReader.showDocument('Σ σ ς', 'greek.md'));
    const input = document.querySelector('#searchInput');
    input.value = 'σ';
    await __act(input.dispatchEvent(new Event('input', { bubbles: true })));
    const reader = __searchMarks().map(mark => mark.text);
    await __act(document.querySelector('#editorToggle').click());
    await __act(document.querySelector('.editor-views [data-view="source"]').click());
    const count = window.markdownVisionEditorSearch.find('σ', false).count;
    await __act(document.querySelector('#editorToggle').click());
    return { reader, count };
  })()`);
  assert.deepEqual(sigmaSearch, { reader: ['Σ', 'σ', 'ς'], count: 3 },
    'Greek sigma variants match consistently in reader and editor');
  const germanSearch = await evaluate(window, `(async () => {
    await __act(window.markdownVisionReader.showDocument('Straße STRASSE straẞe', 'german.md'));
    const input = document.querySelector('#searchInput');
    input.value = 'strasse';
    await __act(input.dispatchEvent(new Event('input', { bubbles: true })));
    const reader = __searchMarks().map(mark => mark.text);
    await __act(document.querySelector('#editorToggle').click());
    await __act(document.querySelector('.editor-views [data-view="source"]').click());
    const count = window.markdownVisionEditorSearch.find('straße', false).count;
    await __act(document.querySelector('#editorToggle').click());
    return { reader, count };
  })()`);
  assert.deepEqual(germanSearch, { reader: ['Straße', 'STRASSE', 'straẞe'], count: 3 },
    'German sharp s and ss match in reader and editor without changing the displayed text');
  const germanFormattedSearch = await evaluate(window, `(async () => {
    await __act(window.markdownVisionReader.showDocument('Stra**ße** STRA**SSE**', 'german-formatting.md'));
    const input = document.querySelector('#searchInput');
    input.value = 'strasse';
    await __act(input.dispatchEvent(new Event('input', { bubbles: true })));
    const marks = __searchMarks();
    const result = { count: searchMatchCount, marks: marks.map(mark => [mark.match, mark.text]),
      partial: window.markdownVisionReader.caseInsensitivePositions('ß', 's') };
    await __act(document.querySelector('#editorToggle').click());
    await __act(document.querySelector('.editor-views [data-view="split"]').click());
    result.editorCount = window.markdownVisionEditorSearch.find('straße', false).count;
    await __act(document.querySelector('#editorToggle').click());
    return result;
  })()`);
  assert.deepEqual(germanFormattedSearch, { count: 2, marks: [['0', 'Stra'], ['0', 'ße'], ['1', 'STRA'], ['1', 'SSE']],
    partial: [{ start: 0, end: 1 }], editorCount: 2 },
    'German search maps expanded characters across formatting and avoids overlapping highlights');
  const reorderedMarks = await evaluate(window, `(() => {
    const text = 'e\\u0301\\u0327';
    const query = 'e\\u0327\\u0301';
    const original = Intl.Segmenter;
    const normal = window.markdownVisionReader.caseInsensitivePositions(text, query);
    try {
      Intl.Segmenter = undefined;
      return { normal, fallback: window.markdownVisionReader.caseInsensitivePositions(text, query) };
    } finally { Intl.Segmenter = original; }
  })()`);
  assert.deepEqual(reorderedMarks, { normal: [{ start: 0, end: 3 }], fallback: [{ start: 0, end: 3 }] },
    'canonically reordered combining marks map to the whole original character');
  const formattedUnicodeSearch = await evaluate(window, `(async () => {
    await __act(window.markdownVisionReader.showDocument('İ**test**', 'unicode.md'));
    await __act(document.querySelector('#editorToggle').click());
    await __act(document.querySelector('.editor-views [data-view="split"]').click());
    const found = window.markdownVisionEditorSearch.find('i\u0307t', false);
    const result = { count: found.count, scope: window.markdownVisionEditorSearch.scope(0),
      source: document.querySelector('#markdownSource').value };
    await __act(document.querySelector('#editorToggle').click());
    return result;
  })()`);
  assert.deepEqual(formattedUnicodeSearch, { count: 1, scope: '', source: 'İ**test**' },
    'formatted Unicode match maps to both source and visual panes');
  const formattedCanonicalSearch = await evaluate(window, `(async () => {
    const source = 'Ca**fe\\u0301**';
    await __act(window.markdownVisionReader.showDocument(source, 'accents.md'));
    await __act(document.querySelector('#editorToggle').click());
    await __act(document.querySelector('.editor-views [data-view="split"]').click());
    const found = window.markdownVisionEditorSearch.find('café', false);
    const result = { count: found.count, scope: window.markdownVisionEditorSearch.scope(0),
      source: document.querySelector('#markdownSource').value };
    await __act(document.querySelector('#editorToggle').click());
    return result;
  })()`);
  assert.deepEqual(formattedCanonicalSearch, { count: 1, scope: '', source: 'Ca**fe\u0301**' },
    'canonical search across formatting maps to both editor panes');
  const formattedSearchCases = await evaluate(window, `(async () => {
    const search = async (content, query) => {
      await __act(window.markdownVisionReader.showDocument(content, 'formatted.md'));
      await __act(document.querySelector('#editorToggle').click());
      await __act(document.querySelector('.editor-views [data-view="split"]').click());
      const found = window.markdownVisionEditorSearch.find(query, false);
      const result = { count: found.count,
        scopes: Array.from({ length: found.count }, (_, index) => window.markdownVisionEditorSearch.scope(index)) };
      await __act(document.querySelector('#editorToggle').click());
      return result;
    };
    return [(await search('pre**fix** pre**fix**', 'prefix')), (await search('a\\\\*b ab', 'ab'))];
  })()`);
  assert.deepEqual(formattedSearchCases, [{ count: 2, scopes: ['', ''] }, { count: 1, scopes: [''] }],
    'formatted search handles repeated matches and literal escaped punctuation');
  const readerFormattedSearch = await evaluate(window, `(async () => {
    const markdown = 'Ca**fe\\u0301** and ca**fé**\\n\\nSeparate text';
    await __act(window.markdownVisionReader.showDocument(markdown, 'formatted.md'));
    if (document.querySelector('#searchPanel').hidden) await __act(document.querySelector('#searchButton').click());
    const input = document.querySelector('#searchInput');
    input.value = 'café';
    await __act(input.dispatchEvent(new Event('input', { bubbles: true })));
    const marks = __searchMarks();
    const result = { groups: marks.map(mark => [mark.match, mark.text]),
      count: searchMatchCount, active: marks.filter(mark => mark.active).map(mark => mark.match),
      text: document.querySelector('#markdownOutput').textContent };
    await __act(document.querySelector('#nextSearchMatch').click());
    result.nextActive = __searchMarks('active').map(mark => mark.match);
    await __act(document.querySelector('#closeSearch').click());
    result.restored = document.querySelector('#markdownOutput').textContent;
    return result;
  })()`);
  assert.deepEqual(readerFormattedSearch, { groups: [['0', 'Ca'], ['0', 'fe\u0301'], ['1', 'ca'], ['1', 'fé']],
    count: 2, active: ['0', '0'], nextActive: ['1', '1'], text: 'Cafe\u0301 and café\nSeparate text',
    restored: 'Cafe\u0301 and café\nSeparate text' }, 'reader search groups matches across formatting');
  const highlightedCaret = await evaluate(window, `(async () => {
    await __act(window.markdownVisionReader.showDocument('Ca**fe\\u0301**', 'caret.md'));
    await __act(document.querySelector('#editorToggle').click());
    await __act(document.querySelector('.editor-views [data-view="source"]').click());
    await __act(document.querySelector('#editorToggle').click());
    await __act(document.querySelector('#searchButton').click());
    const input = document.querySelector('#searchInput');
    input.value = 'café';
    await __act(input.dispatchEvent(new Event('input', { bubbles: true })));
    const mark = __searchMarks().find(part => part.node.parentElement.closest('strong'));
    window.getSelection().collapse(mark.node, mark.start + 1);
    await __act(document.dispatchEvent(new Event('selectionchange')));
    await __act(document.querySelector('#editorToggle').click());
    const source = document.querySelector('#markdownSource');
    return { position: source.selectionStart, value: source.value };
  })()`);
  assert.deepEqual(highlightedCaret, { position: 'Ca**f'.length, value: 'Ca**fe\u0301**' },
    'reader caret inside a search highlight maps to the original Markdown');
  await evaluate(window, `(__act(document.querySelector('#editorToggle').click())); (__act(document.querySelector('#closeSearch').click()));`);
  const readerBlockBoundary = await evaluate(window, `(async () => {
    await __act(window.markdownVisionReader.showDocument('alpha\\n\\nbeta', 'blocks.md'));
    await __act(document.querySelector('#searchButton').click());
    const input = document.querySelector('#searchInput');
    input.value = 'alphabeta';
    await __act(input.dispatchEvent(new Event('input', { bubbles: true })));
    return { count: searchMatchCount, marks: __searchMarks().length };
  })()`);
  assert.deepEqual(readerBlockBoundary, { count: 0, marks: 0 }, 'reader search does not join separate paragraphs');
  const multilingualFormattedSearch = await evaluate(window, `(async () => {
    const input = document.querySelector('#searchInput');
    return (await __actEach('map', [
      ['\\u0645\\u0631**\\u062d\\u0628\\u0627** \\u0645\\u0631**\\u062d\\u0628\\u0627**', '\\u0645\\u0631\\u062d\\u0628\\u0627'],
      ['\\u65e5**\\u672c\\u8a9e** \\u65e5**\\u672c\\u8a9e**', '\\u65e5\\u672c\\u8a9e'],
      ['\\u041f\\u0440**\\u0438\\u0432\\u0435\\u0442** \\u043f\\u0440**\\u0438\\u0432\\u0435\\u0442**', '\\u043f\\u0440\\u0438\\u0432\\u0435\\u0442']
    ], async ([markdown, query]) => {
      await __act(window.markdownVisionReader.showDocument(markdown, 'multilingual.md'));
      input.value = query;
      await __act(input.dispatchEvent(new Event('input', { bubbles: true })));
      const count = searchMatchCount;
      const first = __searchMarks('active').map(mark => mark.match);
      await __act(document.querySelector('#nextSearchMatch').click());
      const second = __searchMarks('active').map(mark => mark.match);
      return { count, first, second, label: document.querySelector('#searchCount').textContent,
        expectedLabel: counterText('position', { current: 2, total: 2 }) };
    }));
  })()`);
  for (const result of multilingualFormattedSearch) {
    assert.deepEqual(result, { count: 2, first: ['0', '0'], second: ['1', '1'],
      label: result.expectedLabel, expectedLabel: result.expectedLabel },
    'multilingual formatted matches are counted and navigated as whole results');
  }
  const readerLinksAndCode = await evaluate(window, `(async () => {
    const source = '[ca**fé**](https://example.invalid)\\n\\n~~~\\ncafé\\n~~~';
    await __act(window.markdownVisionReader.showDocument(source, 'links.md'));
    const input = document.querySelector('#searchInput');
    input.value = 'café';
    await __act(input.dispatchEvent(new Event('input', { bubbles: true })));
    const link = document.querySelector('#markdownOutput a');
    const code = document.querySelector('#markdownOutput pre code');
    const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    let copied = '';
    Object.defineProperty(navigator, 'clipboard', { configurable: true,
      value: { writeText: async text => { copied = text; } } });
    await __act(code.parentElement.querySelector('.code-copy-button').click());
    const result = { count: searchMatchCount, href: link.getAttribute('href'),
      linkText: link.textContent, codeText: code.textContent, copied,
      copyButton: !!code.parentElement.querySelector('.code-copy-button') };
    if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
    else delete navigator.clipboard;
    await __act(document.querySelector('#closeSearch').click());
    result.restoredLink = link.textContent;
    result.restoredCode = code.textContent;
    return result;
  })()`);
  assert.deepEqual(readerLinksAndCode, { count: 2, href: 'https://example.invalid', linkText: 'café',
    codeText: 'café\n', copied: 'café', copyButton: true, restoredLink: 'café', restoredCode: 'café\n' },
    'reader search preserves links and code blocks');
  await evaluate(window, `(async () => {
    await __act(window.markdownVisionReader.showDocument('<details><summary>Section</summary>hidden target</details>', 'details.md'));
    await __act(document.querySelector('#searchButton').click());
    const input = document.querySelector('#searchInput');
    input.value = 'target';
    await __act(input.dispatchEvent(new Event('input', { bubbles: true })));
  })()`);
  assert.equal(await evaluate(window, 'searchMatchCount'), 1, 'collapsed content is included in search');
  assert.equal(await evaluate(window, `document.querySelector('#markdownOutput details').open`), true,
    'navigating to a hidden match expands its section');
  await evaluate(window, `document.querySelector('#markdownOutput details').open = false;
    (__act(document.querySelector('#nextSearchMatch').click()))`);
  assert.equal(await evaluate(window, `document.querySelector('#markdownOutput details').open`), true,
    'navigating back to a collapsed match reopens its section');
  const summarySearch = await evaluate(window, `(async () => {
    await __act(window.markdownVisionReader.showDocument('<details><summary>target</summary>hidden text</details>', 'summary.md'));
    const input = document.querySelector('#searchInput');
    input.value = 'target';
    await __act(input.dispatchEvent(new Event('input', { bubbles: true })));
    return { count: searchMatchCount, open: document.querySelector('#markdownOutput details').open };
  })()`);
  assert.deepEqual(summarySearch, { count: 1, open: false }, 'a visible summary match does not expand its section');
  const searchCases = await evaluate(window, `(__actEach('map', [
    ['İx target target', 'i'], ['😀 İ test 😀', 'test'],
    ['Σίσυφος ΣΊΣΥΦΟΣ', 'σίσυφος'], ['İ a.b a.b', 'a.b'], ['日本語 日本語', '日本語']
  ], async ([text, query]) => {
    await __act(window.markdownVisionReader.showDocument(text, 'unicode.md'));
    const input = document.querySelector('#searchInput');
    input.value = query;
    await __act(input.dispatchEvent(new Event('input', { bubbles: true })));
    return { text: document.querySelector('#markdownOutput').textContent,
      marks: __searchMarks().map(mark => mark.text) };
  }))`);
  assert.deepEqual(searchCases, [
    { text: 'İx target target', marks: ['İ'] }, { text: '😀 İ test 😀', marks: ['test'] },
    { text: 'Σίσυφος ΣΊΣΥΦΟΣ', marks: ['Σίσυφος', 'ΣΊΣΥΦΟΣ'] },
    { text: 'İ a.b a.b', marks: ['a.b', 'a.b'] }, { text: '日本語 日本語', marks: ['日本語', '日本語'] },
  ], 'multilingual and literal search highlights must preserve the source text');
  const searchOffsets = await evaluate(window, `[
    ['İİ', 'i'], ['😀İxİ', 'i'], ['İİ', 'i\\u0307'], ['a.b a.b', '.'], ['日本語', '']
  ].map(([text, query]) => window.markdownVisionReader.caseInsensitivePositions(text, query))`);
  assert.deepEqual(searchOffsets, [
    [{ start: 0, end: 1 }, { start: 1, end: 2 }],
    [{ start: 2, end: 3 }, { start: 4, end: 5 }],
    [{ start: 0, end: 1 }, { start: 1, end: 2 }],
    [{ start: 1, end: 2 }, { start: 5, end: 6 }], [],
  ], 'case-folded search offsets must refer to original UTF-16 text');
  const clearedUnicodeSearch = await evaluate(window, `(async () => {
    const original = 'İx target 😀 target';
    await __act(window.markdownVisionReader.showDocument(original, 'unicode.md'));
    const input = document.querySelector('#searchInput');
    input.value = 'target';
    await __act(input.dispatchEvent(new Event('input', { bubbles: true })));
    input.value = 'i';
    await __act(input.dispatchEvent(new Event('input', { bubbles: true })));
    const marks = __searchMarks().map(mark => mark.text);
    await __act(document.querySelector('#closeSearch').click());
    return { marks, text: document.querySelector('#markdownOutput').textContent,
      remaining: __searchMarks().length };
  })()`);
  assert.deepEqual(clearedUnicodeSearch, { marks: ['İ'], text: 'İx target 😀 target', remaining: 0 },
    'changing and clearing a multilingual query preserves the document');
  await window.loadFile(indexFile, { query: { previewLocale: 'ar' } });
  const emptyTaskVariants = await evaluate(window, `['- [ ]', '- [x]', '- [ ] ', '- [x] '].map(line => {
    const item = window.markdownVisionReader.readListItem(line);
    return { task: item?.task, spacing: item?.taskSpacing, body: item?.body,
      bodyStart: item?.bodyStart, length: line.length };
  })`);
  assert.deepEqual(emptyTaskVariants, [
    { task: '[ ]', spacing: '', body: '', bodyStart: 5, length: 5 },
    { task: '[x]', spacing: '', body: '', bodyStart: 5, length: 5 },
    { task: '[ ]', spacing: ' ', body: '', bodyStart: 6, length: 6 },
    { task: '[x]', spacing: ' ', body: '', bodyStart: 6, length: 6 },
  ], 'empty checked and unchecked task markers remain distinct from item text');
  const fileNameLanguage = await evaluate(window, `(async () => {
    await __act(window.markdownVisionReader.showDocument('test', 'ملف.md'));
    const name = document.querySelector('#fileName');
    return { text: name.textContent, language: name.getAttribute('lang'), direction: name.dir };
  })()`);
  assert.deepEqual(fileNameLanguage, { text: 'ملف.md', language: '', direction: 'auto' },
    'user-provided file names do not inherit the interface language');
  const editedEmptyTask = await evaluate(window, `(async () => {
    const reader = window.markdownVisionReader;
    await __act(reader.showDocument('- [x]', 'empty-task.md'));
    await __act(document.querySelector('#editorToggle').click());
    const checkbox = document.querySelector('#editorPreview input[type="checkbox"]');
    const accessible = document.getElementById(checkbox?.getAttribute('aria-labelledby'));
    const fallback = { label: checkbox?.getAttribute('aria-label'), language: accessible?.lang,
      text: accessible?.textContent, expected: reader.interfaceText('Task') };
    const control = document.querySelector('#editorPreview [data-visual-edit="list-item"]');
    if (!control) return { available: false };
    await __act(control.click());
    const dialog = document.querySelector('#visualEditDialog');
    dialog.querySelector('[name="text"]').value = 'Finished';
    dialog.querySelector('form').requestSubmit();
    const updated = document.querySelector('#editorPreview input[type="checkbox"]');
    return { available: true, value: document.querySelector('#markdownSource').value, fallback,
      updated: { label: updated?.getAttribute('aria-label'), language: updated?.getAttribute('lang'),
        reference: updated?.getAttribute('aria-labelledby') } };
  })()`);
  assert.deepEqual(editedEmptyTask, { available: true, value: '- [x] Finished',
    fallback: { label: 'المهمة', language: 'ar', text: 'المهمة', expected: 'المهمة' },
    updated: { label: 'Finished', language: '', reference: null } },
    'editing an empty checked task keeps the marker and inserts a separator');
  const addedEmptyTask = await evaluate(window, `(async () => {
    const reader = window.markdownVisionReader;
    await __act(document.querySelector('#editorToggle').click());
    await __act(reader.showDocument('- [x]', 'empty-task.md'));
    await __act(document.querySelector('#editorToggle').click());
    await __act(document.querySelector('#editorPreview [data-visual-edit="list-structure"]').click());
    const dialog = document.querySelector('#visualEditDialog');
    dialog.querySelector('select[name="operation"]').value = 'add';
    dialog.querySelector('form').requestSubmit();
    return { value: document.querySelector('#markdownSource').value, newItem: reader.interfaceText('New item') };
  })()`);
  assert.equal(addedEmptyTask.value, `- [x]\n- [ ] ${addedEmptyTask.newItem}`,
    'adding after an empty task separates the new checkbox from its localized text');
  const complexTaskLabel = await evaluate(window, `(async () => {
    await __act(document.querySelector('#editorToggle').click());
    await __act(window.markdownVisionReader.showDocument('- [ ] English task label\\n- **bold**\\n', 'task.md'));
    await __act(document.querySelector('#editorToggle').click());
    const checkbox = document.querySelector('#editorPreview input[type="checkbox"]');
    return { label: checkbox?.getAttribute('aria-label'), lang: checkbox?.getAttribute('lang'), disabled: checkbox?.disabled };
  })()`);
  assert.deepEqual(complexTaskLabel, { label: 'English task label', lang: '', disabled: false },
    'a document-provided task label does not inherit the interface language');
  const nestedTaskLabel = await evaluate(window, `(async () => {
    await __act(document.querySelector('#editorToggle').click());
    await __act(window.markdownVisionReader.showDocument('- [ ] Parent task\\n  - Nested child', 'nested-task.md'));
    await __act(document.querySelector('#editorToggle').click());
    const checkbox = document.querySelector('#editorPreview input[type="checkbox"]');
    return { label: checkbox?.getAttribute('aria-label'), language: checkbox?.getAttribute('lang'), disabled: checkbox?.disabled };
  })()`);
  assert.deepEqual(nestedTaskLabel, { label: 'Parent task', language: '', disabled: false },
    'a parent task label excludes nested items and translated editor controls');
  const emptyNestedTask = await evaluate(window, `(async () => {
    await __act(document.querySelector('#editorToggle').click());
    const reader = window.markdownVisionReader;
    await __act(reader.showDocument('- [ ]\\n  - Nested child', 'empty-nested-task.md'));
    await __act(document.querySelector('#editorToggle').click());
    const checkbox = document.querySelector('#editorPreview input[type="checkbox"]');
    const label = document.getElementById(checkbox?.getAttribute('aria-labelledby'));
    return { label: checkbox?.getAttribute('aria-label'), expected: reader.interfaceText('Task'), language: label?.lang };
  })()`);
  assert.deepEqual(emptyNestedTask, { label: 'المهمة', expected: 'المهمة', language: 'ar' },
    'an empty parent task uses the localized fallback instead of a child item');
  for (const [locale, text, expected] of [
    ['zh-hans', '你好世界', '2 个词'], ['ja', '日本語の文章', '3 語'],
    ['th', 'ภาษาไทย', '2 คำ'], ['zh-hant', '漢字 hello', '2 個詞'],
    ['en', '日本語の文章', '3 words'], ['en', 'ภาษาไทย', '2 words'],
    ['ja', 'English text', '2 語'],
  ]) {
    await window.loadFile(indexFile, { query: { previewLocale: locale } });
    const label = await evaluate(window, `(async () => {
      await __act(window.markdownVisionReader.showDocument(${JSON.stringify(text)}, 'words.md'));
      await __act(document.querySelector('#editorToggle').click());
      return document.querySelector('#editorStats').textContent;
    })()`);
    assert.equal(label, expected, `${locale}: word segmentation`);
  }
  await window.loadFile(indexFile, { query: { previewLocale: 'zh-hans', testNoSegmenter: '1' } });
  const fallback = await evaluate(window, `(async () => {
    await __act(window.markdownVisionReader.showDocument('你好世界 example', 'words.md'));
    await __act(document.querySelector('#editorToggle').click());
    return document.querySelector('#editorStats').textContent;
  })()`);
  assert.equal(fallback, '估计词数：2', 'word count describes the fallback as approximate without Intl.Segmenter');
  const fallbackLatin = await evaluate(window, `(async () => {
    const source = document.querySelector('#markdownSource');
    source.value = 'one two';
    await __act(source.dispatchEvent(new Event('input', { bubbles: true })));
    return document.querySelector('#editorStats').textContent;
  })()`);
  assert.equal(fallbackLatin, '2 个词', 'space-separated fallback is not marked approximate');
  const previousSize = window.getContentSize();
  window.setContentSize(320, 500);
  for (const locale of ['ar', 'zh-hans', 'zh-hant', 'cs', 'nl', 'fr', 'de', 'hi', 'id', 'it', 'ja',
    'ko', 'pl', 'pt-br', 'ru', 'es', 'sv', 'th', 'tr', 'uk', 'vi']) {
    await window.loadFile(indexFile, { query: { previewLocale: locale, testNoSegmenter: '1' } });
    const approximate = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader;
      await __act(reader.showDocument('你好世界 example', 'words.md'));
      await __act(document.querySelector('#editorToggle').click());
      const count = document.querySelector('#editorStats');
      const status = count.parentElement;
      return { text: count.textContent, expected: reader.interfaceText('Approximate word count: {count}', { count: 2 }),
        language: count.lang, direction: getComputedStyle(count).direction,
        content: status.scrollWidth, width: status.clientWidth };
    })()`);
    assert.equal(approximate.text, approximate.expected, `${locale}: approximate word count`);
    assert.equal(approximate.language, locale, `${locale}: approximate count language`);
    assert.equal(approximate.direction, locale === 'ar' ? 'rtl' : 'ltr', `${locale}: approximate count direction`);
    assert.ok(approximate.content <= approximate.width + 1, `${locale}: approximate count overflows`);
    assert.doesNotMatch(approximate.text, /Approximate word count/, `${locale}: approximate count is untranslated`);
  }
  window.setContentSize(...previousSize);
  for (const [locale, count] of [['ar', '٣'], ['hi', '३'], ['th', '๓'], ['ja', '３'], ['en', '3']]) {
    await window.loadFile(indexFile, { query: { previewLocale: locale } });
    const table = await evaluate(window, `(async () => {
      window.prompt = () => ${JSON.stringify(count)};
      await __act(window.markdownVisionReader.showDocument('', 'table.md'));
      await __act(document.querySelector('#editorToggle').click());
      await __act(document.querySelector('.editor-views [data-view="source"]').click());
      await __act(document.querySelector('#editorTools [data-command="table"]').click());
      const source = document.querySelector('#markdownSource');
      return { value: source.value, selection: source.value.slice(source.selectionStart, source.selectionEnd),
        heading: window.markdownVisionReader.interfaceText('Header {number}', { number: 1 }, false),
        cell: window.markdownVisionReader.interfaceText('Cell') };
    })()`);
    const lines = table.value.split('\n');
    assert.equal(lines.length, 3, `${locale}: table should have three rows`);
    assert.equal(lines[0].split('|').length, 5, `${locale}: table should have three columns`);
    assert.equal(table.selection, table.heading, `${locale}: first header selection`);
    assert.ok(lines[2].includes(table.cell), `${locale}: localized table cells`);
  }
  for (const value of [null, '', '١', '९', '٣x', '-٣']) {
    await window.loadFile(indexFile, { query: { previewLocale: 'ar' } });
    const content = await evaluate(window, `(async () => {
      window.prompt = () => ${JSON.stringify(value)};
      await __act(window.markdownVisionReader.showDocument('Existing text', 'table.md'));
      await __act(document.querySelector('#editorToggle').click());
      await __act(document.querySelector('.editor-views [data-view="source"]').click());
      await __act(document.querySelector('#editorTools [data-command="table"]').click());
      return document.querySelector('#markdownSource').value;
    })()`);
    assert.equal(content, 'Existing text', `invalid column count ${String(value)} must not alter the document`);
  }
  for (const locale of ['ar', 'zh-hans', 'zh-hant', 'cs', 'nl', 'fr', 'de', 'hi', 'id', 'it', 'ja',
    'ko', 'pl', 'pt-br', 'ru', 'es', 'sv', 'th', 'tr', 'uk', 'vi']) {
    await window.loadFile(indexFile, { query: { previewLocale: locale } });
    const task = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader;
      await __act(reader.showDocument('- [ ] Example task\\n', 'task.md'));
      const checkbox = document.querySelector('#markdownOutput input[type=checkbox]');
      return { label: checkbox.getAttribute('aria-label'), lang: checkbox.lang, expected: reader.interfaceText('Task') };
    })()`);
    assert.equal(task.lang, locale);
    assert.equal(task.label, task.expected);
    assert.notEqual(task.label, 'Task');
    const editorTasks = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader;
      await __act(reader.showDocument('- [ ]\\n- [ ] Example task', 'task-labels.md'));
      await __act(document.querySelector('#editorToggle').click());
      const [empty, written] = document.querySelectorAll('#editorPreview input[type=checkbox]');
      const label = document.getElementById(empty?.getAttribute('aria-labelledby'));
      const result = { emptyLabel: empty?.getAttribute('aria-label'), emptyLanguage: label?.lang,
        emptyLabelText: label?.textContent, expected: reader.interfaceText('Task'),
        writtenLabel: written?.getAttribute('aria-label'), writtenLanguage: written?.getAttribute('lang'),
        writtenReference: written?.getAttribute('aria-labelledby') };
      await __act(document.querySelector('#editorToggle').click());
      return result;
    })()`);
    assert.equal(editorTasks.emptyLabel, editorTasks.expected, `${locale}: empty task label`);
    assert.equal(editorTasks.emptyLabelText, editorTasks.expected, `${locale}: empty task accessible text`);
    assert.equal(editorTasks.emptyLanguage, locale, `${locale}: empty task accessible language`);
    assert.equal(editorTasks.writtenLabel, 'Example task', `${locale}: document task label`);
    assert.equal(editorTasks.writtenLanguage, '', `${locale}: document task language`);
    assert.equal(editorTasks.writtenReference, null, `${locale}: document task uses stale translated label`);
    const tablePrompt = await evaluate(window, `(async () => {
      const previousPrompt = window.prompt;
      let promptText = '';
      try {
        window.prompt = text => { promptText = text; return null; };
        await __act(window.markdownVisionReader.showDocument('existing content', 'prompt.md'));
        await __act(document.querySelector('#editorToggle').click());
        await __act(document.querySelector('.editor-views [data-view="source"]').click());
        await __act(document.querySelector('[data-command="table"]').click());
        const result = { promptText, expected: window.markdownVisionReader.interfaceText('Number of columns (2–8)'),
          content: document.querySelector('#markdownSource').value };
        await __act(document.querySelector('.editor-views [data-view="visual"]').click());
        await __act(document.querySelector('#editorToggle').click());
        return result;
      } finally { window.prompt = previousPrompt; }
    })()`);
    assert.equal(tablePrompt.promptText, tablePrompt.expected, `${locale}: table prompt language`);
    assert.notEqual(tablePrompt.promptText, 'Number of columns (2–8)', `${locale}: untranslated table prompt`);
    assert.equal(tablePrompt.content, 'existing content', `${locale}: canceled table prompt altered the document`);
    const tableCell = await evaluate(window, `(async () => {
      await __act(window.markdownVisionReader.showDocument('| Header |\\n| --- |\\n| User text |\\n', 'table.md'));
      await __act(document.querySelector('#editorToggle').click());
      const cell = document.querySelector('#editorPreview td[role="textbox"]');
      const label = cell && document.getElementById(cell.getAttribute('aria-labelledby'));
      const description = cell && document.getElementById(cell.getAttribute('aria-describedby'));
      const result = { exists: !!cell, text: cell?.textContent, lang: cell?.lang,
        labelLanguage: label?.lang, label: label?.textContent,
        descriptionLanguage: description?.lang, description: description?.textContent,
        expectedDescription: window.markdownVisionReader.interfaceText('Type to edit this cell. Press Alt+Enter for table options.'),
        expected: window.markdownVisionReader.interfaceText('Edit table cell') };
      await __act(cell?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', altKey: true, bubbles: true })));
      const dialog = document.querySelector('#visualEditDialog');
      const operation = dialog.querySelector('select[name="operation"]');
      if (operation?.querySelector('option[value="add-column"]')) {
        operation.value = 'add-column';
        dialog.querySelector('form').requestSubmit();
        result.markdown = document.querySelector('#markdownSource').value;
        result.newColumn = window.markdownVisionReader.interfaceText('New column');
      }
      await __act(document.querySelector('#editorToggle').click());
      result.renderedHeaders = [...document.querySelectorAll('#markdownOutput thead th')].map(cell => cell.textContent.trim());
      return result;
    })()`);
    assert.equal(tableCell.exists, true, `${locale}: editable table cell missing`);
    assert.equal(tableCell.text, 'User text');
    assert.ok(tableCell.newColumn && tableCell.newColumn !== 'New column', `${locale}: untranslated new column`);
    if (repairedLabels[locale]) assert.equal(tableCell.newColumn, repairedLabels[locale][0], `${locale}: corrupted column label`);
    assert.ok(tableCell.markdown?.includes('| ' + tableCell.newColumn + ' |'), `${locale}: new column header missing`);
    assert.deepEqual(tableCell.renderedHeaders, ['Header', tableCell.newColumn], `${locale}: localized table header did not render`);
    assert.equal(tableCell.lang, '', `${locale}: document cell inherited UI language`);
    assert.equal(tableCell.labelLanguage, locale, `${locale}: table label language missing`);
    assert.equal(tableCell.label, tableCell.expected);
    assert.equal(tableCell.descriptionLanguage, locale, `${locale}: table instructions language`);
    assert.equal(tableCell.description, tableCell.expectedDescription, `${locale}: table instructions`);
    const nestedTable = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader;
      await __act(reader.showDocument('> | Header |\\n> | --- |\\n> | Text |\\n', 'nested-table.md'));
      await __act(document.querySelector('#editorToggle').click());
      const cell = document.querySelector('#editorPreview [data-visual-edit="table-cell-nested"]');
      const description = cell && document.getElementById(cell.getAttribute('aria-describedby'));
      const result = { found: !!cell, language: description?.lang, text: description?.textContent,
        expected: reader.interfaceText('Select a cell to edit it or change the table. Press Alt+Enter while typing.') };
      await __act(document.querySelector('.editor-views [data-view="source"]').click());
      await __act(document.querySelector('.editor-views [data-view="visual"]').click());
      const refreshed = document.querySelector('#editorPreview [data-visual-edit="table-cell-nested"]');
      const refreshedDescription = refreshed && document.getElementById(refreshed.getAttribute('aria-describedby'));
      result.refreshedLanguage = refreshedDescription?.lang;
      result.refreshedText = refreshedDescription?.textContent;
      await __act(document.querySelector('#editorToggle').click());
      return result;
    })()`);
    assert.equal(nestedTable.found, true, `${locale}: nested table cell missing`);
    assert.equal(nestedTable.language, locale, `${locale}: nested table instructions language`);
    assert.equal(nestedTable.text, nestedTable.expected, `${locale}: nested table instructions`);
    assert.equal(nestedTable.refreshedLanguage, locale, `${locale}: refreshed nested table instructions language`);
    assert.equal(nestedTable.refreshedText, nestedTable.expected, `${locale}: refreshed nested table instructions`);
    const font = await evaluate(window, `(() => {
      const input = document.querySelector('#fontInput');
      const status = document.getElementById(input.getAttribute('aria-describedby'));
      const slider = document.querySelector('#fontSize');
      const line = document.querySelector('#lineHeight');
      return { statusRole: status?.getAttribute('role'), lang: status?.lang, direction: status?.dir,
        sizeText: slider.getAttribute('aria-valuetext'), sizeOutput: document.querySelector('#fontSizeOutput').value,
        lineText: line.getAttribute('aria-valuetext'), lineOutput: document.querySelector('#lineHeightOutput').value };
    })()`);
    assert.equal(font.statusRole, 'status');
    assert.equal(font.lang, locale);
    assert.equal(font.direction, locale === 'ar' ? 'rtl' : 'ltr', `${locale}: font status direction`);
    assert.equal(font.sizeText, font.sizeOutput);
    assert.equal(font.lineText, font.lineOutput);
    if (locale === 'pl') assert.match(font.lineOutput, /,/);
    const fontCountLabels = await evaluate(window, `(() => {
      const originalFonts = installedFonts;
      const originalKinds = new Map(fontWidthKinds);
      const originalValues = fontPickers.map(picker => picker.input.value);
      const originalStatus = fontPickers.map(picker => picker.status.textContent);
      try {
        installedFonts = ['Harness Fixed One', 'Harness Fixed Two', 'Harness Variable One', 'Harness Variable Two'];
        fontWidthKinds.clear();
        fontWidthKinds.set('Harness Fixed One', 'Fixed-width');
        fontWidthKinds.set('Harness Fixed Two', 'Fixed-width');
        fontWidthKinds.set('Harness Variable One', 'Variable-width');
        fontWidthKinds.set('Harness Variable Two', 'Variable-width');
        return fontPickers.map(picker => {
          picker.input.value = '';
          updateFontSuggestions(picker, '');
          const name = picker.key === 'mono' ? 'fixedFonts' : 'proportionalFonts';
          const count = getFontSuggestions(picker, '').length;
          return { locale: counterLocale, name, count, label: picker.status.textContent,
            expected: counterText(name, { count }), number: new Intl.NumberFormat(counterLocale).format(count) };
        });
      } finally {
        installedFonts = originalFonts;
        fontWidthKinds.clear();
        for (const [name, kind] of originalKinds) fontWidthKinds.set(name, kind);
        fontPickers.forEach((picker, index) => {
          picker.input.value = originalValues[index];
          picker.status.textContent = originalStatus[index];
        });
        closeFontSuggestions();
      }
    })()`);
    for (const result of fontCountLabels) {
      assert.equal(result.count, 4, `${locale}: deterministic ${result.name} font count`);
      assert.equal(result.label, result.expected, `${locale}: rendered ${result.name} count label`);
      assert.ok(result.label.includes(result.number), `${locale}: ${result.name} count is formatted locally`);
      assert.ok(!result.label.includes('{count}'), `${locale}: ${result.name} count placeholder is replaced`);
      if (locale === 'ar') {
        assert.ok(result.label.includes(`\u2068${result.number}\u2069`), 'Arabic font count is isolated in RTL text');
      }
    }
    await evaluate(window, `(async () => {
      await __act(document.querySelector('#settingsButton').click());
      const input = document.querySelector('#fontInput');
      await loadSystemFonts();
      input.focus();
      await Promise.resolve();
      input.value = 'Arboryx';
      await __act(input.dispatchEvent(new Event('input', { bubbles: true })));
    })()`);
    await waitFor(window, '!document.querySelector("#fontSuggestions").hidden', `${locale} font suggestions`);
    if (locale === 'ar') {
      await waitFor(window, 'document.querySelector("#fontStatus").textContent.includes("Arboryx")', 'Arabic filtered font feedback');
      const status = await evaluate(window, 'document.querySelector("#fontStatus").textContent');
      assert.ok(status.includes('\u2068Arboryx\u2069'), 'Arabic font feedback isolates a Latin query');
      const localizedOne = await evaluate(window, "new Intl.NumberFormat('ar').format(1)");
      assert.ok(status.includes(`\u2068${localizedOne}\u2069`), 'Arabic font feedback isolates the localized count');
    }
    const selection = await evaluate(window, `(async () => {
      const input = document.querySelector('#fontInput');
      const option = document.querySelector('#fontSuggestions [role=option]');
      const tabIndex = option.tabIndex;
      const fontNameDirection = option.querySelector('span').dir;
      const fontNameLanguage = option.querySelector('span').getAttribute('lang');
      const alignment = getComputedStyle(option).textAlign;
      await __act(input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })));
      const active = input.getAttribute('aria-activedescendant');
      const expected = document.getElementById(active)?.dataset.font;
      await __act(input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
      return { tabIndex, fontNameDirection, fontNameLanguage, alignment, active, expected, value: input.value, expanded: input.getAttribute('aria-expanded') };
    })()`);
    assert.equal(selection.tabIndex, -1);
    assert.equal(selection.fontNameDirection, 'auto');
    assert.equal(selection.fontNameLanguage, '', 'font names do not inherit the interface language');
    assert.equal(selection.alignment, 'start', 'font suggestions follow the interface direction');
    assert.ok(selection.active);
    assert.equal(selection.value, selection.expected);
    assert.equal(selection.expanded, 'false');
    const syntheticSelection = await evaluate(window, `(async () => {
      const input = document.querySelector('#fontInput');
      input.value = 'Arboryx';
      await __act(input.dispatchEvent(new Event('input', { bubbles: true })));
      const option = document.querySelector('#fontSuggestions [role=option]');
      const expected = option.dataset.font;
      await __act(option.click());
      return { expected, actual: input.value };
    })()`);
    assert.equal(syntheticSelection.actual, syntheticSelection.expected, 'assistive technology click selects the font');
    await evaluate(window, "(__act(document.querySelector('#settingsButton').click()))");
    const editorLabel = await evaluate(window, `(() => {
      const source = document.querySelector('#markdownSource');
      const label = document.getElementById(source.getAttribute('aria-labelledby'));
      return { elementLanguage: source.lang, labelLanguage: label?.lang, label: label?.textContent,
        documentLanguages: ['#markdownSource', '#editorPreview', '#markdownOutput', '#printDocument']
          .map(selector => document.querySelector(selector).getAttribute('lang')),
        expected: window.markdownVisionReader.interfaceText('Markdown source') };
    })()`);
    assert.equal(editorLabel.elementLanguage, '', 'document text does not inherit the interface language');
    assert.deepEqual(editorLabel.documentLanguages, ['', '', '', ''], `${locale}: document language should be unspecified`);
    assert.equal(editorLabel.labelLanguage, locale);
    assert.equal(editorLabel.label, editorLabel.expected);
    const documentLanguage = await evaluate(window, `(async () => {
      await __act(window.markdownVisionReader.showDocument('<span lang="fr">Bonjour</span> <span lang="ar" dir="rtl">نص</span> <span dir="auto">Text</span> <span dir="invalid">Text</span> <bdi>نص</bdi> <bdo dir="rtl">text</bdo>', 'language.md'));
      const spans = document.querySelectorAll('#markdownOutput span');
      return { language: spans[0]?.getAttribute('lang'), arabicLanguage: spans[1]?.getAttribute('lang'),
        arabicDirection: spans[1]?.getAttribute('dir'), automaticDirection: spans[2]?.getAttribute('dir'),
        invalidDirection: spans[3]?.getAttribute('dir'), isolated: document.querySelector('#markdownOutput bdi')?.textContent,
        override: document.querySelector('#markdownOutput bdo')?.getAttribute('dir') };
    })()`);
    assert.deepEqual(documentLanguage, { language: 'fr', arabicLanguage: 'ar', arabicDirection: 'rtl',
      automaticDirection: 'auto', invalidDirection: null, isolated: 'نص', override: 'rtl' }, `${locale}: document language or direction was not preserved`);
    const documentDirections = await evaluate(window, `(async () => {
      await __act(window.markdownVisionReader.showDocument('# عنوان عربي\\n\\nEnglish paragraph.\\n\\nفقرة عربية.\\n\\n<div dir="ltr"><p id="explicit-direction">نص عربي</p></div>\\n\\n<ul><li id="mixed-item">نص عربي<p id="nested-english">English text</p></li></ul>\\n\\n| English | عربي | صريح |\\n| --- | --- | ---: |\\n| Text | نص | مثال |\\n\\n\`\`\`\\nconst x = 1;\\n\`\`\`', 'direction.md'));
      const root = document.querySelector('#markdownOutput');
      const paragraphs = root.querySelectorAll(':scope > section > p');
      return { heading: getComputedStyle(root.querySelector('h1')).direction,
        english: getComputedStyle(paragraphs[0]).direction, arabic: getComputedStyle(paragraphs[1]).direction,
        explicit: getComputedStyle(root.querySelector('#explicit-direction')).direction,
        item: getComputedStyle(root.querySelector('#mixed-item')).direction,
        nested: getComputedStyle(root.querySelector('#nested-english')).direction,
        cell: getComputedStyle(root.querySelector('tbody tr').cells[1]).direction,
        cellAlignment: getComputedStyle(root.querySelector('tbody tr').cells[1]).textAlign,
        explicitAlignment: getComputedStyle(root.querySelector('tbody tr').cells[2]).textAlign,
        code: root.querySelector('pre').getAttribute('dir') };
    })()`);
    assert.deepEqual(documentDirections, { heading: 'rtl', english: 'ltr', arabic: 'rtl', explicit: 'ltr', item: 'rtl', nested: 'ltr',
      cell: 'rtl', cellAlignment: 'start', explicitAlignment: 'right', code: null },
      `${locale}: document block direction`);
    const arabicEdit = await evaluate(window, `(async () => {
      await __act(window.markdownVisionReader.showDocument('فقرة عربية.', 'arabic.md'));
      await __act(document.querySelector('#editorToggle').click());
      const paragraph = document.querySelector('#editorPreview p');
      const direction = getComputedStyle(paragraph).direction;
      paragraph.textContent = 'فقرة عربية معدلة.';
      await __act(paragraph.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' })));
      const source = document.querySelector('#markdownSource').value;
      await __act(document.querySelector('#editorToggle').click());
      return { direction, source };
    })()`);
    assert.deepEqual(arabicEdit, { direction: 'rtl', source: 'فقرة عربية معدلة.' }, `${locale}: Arabic visual edit`);
    const arabicTableEdit = await evaluate(window, `(async () => {
      await __act(window.markdownVisionReader.showDocument('| Heading | عنوان |\\n| :--- | ---: |\\n| Text | نص |', 'table.md'));
      await __act(document.querySelector('#editorToggle').click());
      const cell = document.querySelector('#editorPreview tbody tr td:nth-child(2)');
      const direction = getComputedStyle(cell).direction;
      const alignment = getComputedStyle(cell).textAlign;
      cell.textContent = 'نص معدل';
      await __act(cell.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' })));
      const source = document.querySelector('#markdownSource').value;
      await __act(document.querySelector('#editorToggle').click());
      return { direction, alignment, source };
    })()`);
    assert.equal(arabicTableEdit.direction, 'rtl', `${locale}: Arabic table direction`);
    assert.equal(arabicTableEdit.alignment, 'right', `${locale}: explicit table alignment`);
    assert.equal(arabicTableEdit.source, '| Heading | عنوان |\n| :--- | ---: |\n| Text | نص معدل |',
      `${locale}: table edit changed Markdown alignment`);
    if (locale === 'ar') {
      const directions = await evaluate(window, `(async () => {
        const input = document.querySelector('#searchInput');
        const previous = document.querySelector('#previousSearchMatch');
        await __act(document.querySelector('#searchButton').click());
        const name = document.querySelector('#fileName');
        name.textContent = 'report.md';
        const latinNameDirection = getComputedStyle(name).direction;
        name.textContent = '\\u0645\\u0644\\u0641.md';
        const arabicNameDirection = getComputedStyle(name).direction;
        const inputLeft = input.getBoundingClientRect().left;
        const previousLeft = previous.getBoundingClientRect().left;
        const openButtonLeft = document.querySelector('#openButton').getBoundingClientRect().left;
        const searchButtonLeft = document.querySelector('#searchButton').getBoundingClientRect().left;
        const searchPanelLeft = document.querySelector('#searchPanel').getBoundingClientRect().left;
        const editorWasHidden = document.querySelector('#editorWorkspace').hidden;
        if (editorWasHidden) await __act(document.querySelector('#editorToggle').click());
        const oldView = document.querySelector('#editorPanes').dataset.view;
        await __act(document.querySelector('.editor-views [data-view="split"]').click());
        const sourcePane = document.querySelector('#editorSourcePane').getBoundingClientRect();
        const visualPane = document.querySelector('.preview-pane').getBoundingClientRect();
        const sourcePaneLeft = sourcePane.left;
        const visualPaneLeft = visualPane.left;
        await __act(document.querySelector('.editor-views [data-view="' + oldView + '"]').click());
        const result = {
          panel: document.querySelector('#searchPanel').dir,
          settings: document.querySelector('#settingsPanel').dir,
          input: input.dir,
          placeholderAlignment: getComputedStyle(input).textAlign,
          inputLeft, previousLeft,
          openButtonLeft, searchButtonLeft, searchPanelLeft,
          documentDirection: getComputedStyle(document.querySelector('#markdownOutput')).direction,
          headerDirection: getComputedStyle(document.querySelector('.editor-header')).direction,
          statusDirection: getComputedStyle(document.querySelector('.editor-status')).direction,
          panesDirection: getComputedStyle(document.querySelector('#editorPanes')).direction,
          sourcePaneLeft, visualPaneLeft,
          headerWidth: document.querySelector('.editor-header').clientWidth,
          headerContentWidth: document.querySelector('.editor-header').scrollWidth,
          saveBounds: document.querySelector('#editorSaveActions').getBoundingClientRect().toJSON(),
          saveHidden: document.querySelector('#editorSaveActions').hidden,
          viewportWidth: innerWidth,
          sourceButtonLeft: document.querySelector('.editor-views [data-view="source"]').getBoundingClientRect().left,
          visualButtonLeft: document.querySelector('.editor-views [data-view="visual"]').getBoundingClientRect().left,
          fileNameDirection: document.querySelector('#fileName').dir,
          latinNameDirection, arabicNameDirection,
        };
        if (editorWasHidden) await __act(document.querySelector('#editorToggle').click());
        return result;
      })()`);
      assert.equal(directions.panel, 'rtl');
      assert.equal(directions.settings, 'rtl');
      assert.equal(directions.input, 'auto');
      assert.equal(directions.placeholderAlignment, 'right');
      assert.ok(directions.inputLeft > directions.previousLeft, 'Arabic search controls follow right-to-left order');
      assert.ok(directions.openButtonLeft > directions.searchButtonLeft, 'Arabic toolbar follows right-to-left order');
      assert.ok(directions.searchPanelLeft >= 0 && directions.searchPanelLeft < 2, 'Arabic search panel opens on the left');
      assert.equal(directions.documentDirection, 'ltr', 'Interface direction does not override document content');
      assert.equal(directions.headerDirection, 'rtl', 'Arabic editor controls use right-to-left order');
      assert.ok(directions.sourceButtonLeft > directions.visualButtonLeft, 'Arabic view buttons follow right-to-left order');
      assert.equal(directions.statusDirection, 'rtl', 'Arabic editor status uses right-to-left order');
      assert.equal(directions.panesDirection, 'ltr', 'Arabic controls do not change physical editor pane positions');
      assert.ok(directions.sourcePaneLeft < directions.visualPaneLeft, 'Arabic split view keeps Markdown left and visual right');
      assert.ok(directions.headerContentWidth <= directions.headerWidth + 1, 'Arabic editor header fits the compact window');
      assert.equal(directions.saveHidden, false, 'Arabic save controls are visible while editing');
      assert.ok(directions.saveBounds.left >= 0 && directions.saveBounds.right <= directions.viewportWidth,
        'Arabic save controls remain within the window');
      assert.equal(directions.fileNameDirection, 'auto', 'The document name determines its own direction');
      assert.equal(directions.latinNameDirection, 'ltr', 'Latin document names stay left to right in Arabic');
      assert.equal(directions.arabicNameDirection, 'rtl', 'Arabic document names use right-to-left direction');
      const newDialogDirection = await evaluate(window, `(() => {
        const dialog = document.querySelector('#newFileDialog');
        dialog.showModal();
        const actions = dialog.querySelector('.visual-edit-actions');
        const result = { language: dialog.lang, direction: getComputedStyle(dialog).direction,
          actionDirection: getComputedStyle(actions).direction,
          contentWidth: actions.scrollWidth, width: actions.clientWidth };
        dialog.close();
        return result;
      })()`);
      assert.deepEqual(newDialogDirection, { language: 'ar', direction: 'rtl', actionDirection: 'rtl',
        contentWidth: newDialogDirection.contentWidth, width: newDialogDirection.width },
      'Arabic new-document confirmation follows the interface language and direction');
      assert.ok(newDialogDirection.contentWidth <= newDialogDirection.width + 1,
        'Arabic new-document actions fit the compact dialog');
      await evaluate(window, `(async () => {
        await __act(window.markdownVisionReader.showDocument('Original draft', 'draft.md'));
        if (document.querySelector('#editorWorkspace').hidden) await __act(document.querySelector('#editorToggle').click());
        const source = document.querySelector('#markdownSource');
        source.value = 'Keep this draft';
        await __act(source.dispatchEvent(new Event('input', { bubbles: true })));
        await __act(document.querySelector('#newFileButton').click());
      })()`);
      assert.equal(await evaluate(window, 'document.querySelector("#newFileDialog").open'), true,
        'Arabic new-document confirmation opens for unsaved edits');
      await evaluate(window, `(__act(document.querySelector('#newFileDialog button[value="cancel"]').click()))`);
      await waitFor(window, `!document.querySelector('#newFileDialog').open`, 'closing Arabic new-document confirmation');
      assert.equal(await evaluate(window, `document.querySelector('#markdownSource').value`), 'Keep this draft');
      assert.equal(await evaluate(window, 'window.markdownVisionReader.hasUnsavedChanges()'), true);
      await evaluate(window, `(__act(document.querySelector('#editorToggle').click()))`);
    }
    const version = JSON.stringify(installedVersion);
    const result = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader;
      await __act(reader.showDocument('[Example](https://example.invalid)\\n', 'locale.md'));
      await __act(document.querySelector('#editorToggle').click());
      await __act(document.querySelector('#editorPreview a').click());
      const dialog = document.querySelector('#visualEditDialog');
      const title = document.querySelector('#visualEditTitle').textContent;
      dialog.querySelector('[name=label]').value = '';
      dialog.querySelector('form').requestSubmit();
      return {
        open: dialog.open,
        lang: dialog.lang,
        dir: dialog.dir,
        title,
        expectedTitle: reader.interfaceText('Edit link'),
        error: document.querySelector('#visualEditError').textContent,
        expectedError: reader.interfaceText('Enter text without a closing bracket.'),
        userInputLanguage: dialog.querySelector('[name=label]').getAttribute('lang'),
        userInputDirection: dialog.querySelector('[name=label]').dir,
        version: document.querySelector('#installedVersion').textContent,
        expectedVersion: reader.interfaceText('Version {version}', { version: ${version} }),
        menu: window.__nativeMenuLabels,
        expectedMenu: reader.interfaceText('File'),
        expectedQuit: reader.interfaceText('Quit'),
      };
    })()`);
    assert.equal(result.open, true, locale);
    assert.equal(result.lang, locale);
    assert.equal(result.dir, locale === 'ar' ? 'rtl' : '');
    assert.equal(result.title, result.expectedTitle);
    assert.notEqual(result.title, 'Edit link');
    assert.equal(result.error, result.expectedError);
    assert.notEqual(result.error, 'Enter text without a closing bracket.');
    assert.equal(result.userInputLanguage, '', `${locale}: document text inherited the interface language`);
    assert.equal(result.userInputDirection, 'auto', `${locale}: document input direction is fixed`);
    assert.equal(result.version, result.expectedVersion);
    assert.equal(result.menu['file-menu'], result.expectedMenu);
    assert.equal(result.menu['app-quit'], result.expectedQuit);
    const nativeError = await evaluate(window, `(() => {
      const reader = window.markdownVisionReader;
      const path = 'C:\\\\Recovery folder\\\\draft {final}.md';
      return {
        localized: reader.localizedNativeError(new Error('The update process failed.')),
        expected: reader.interfaceText('The update process failed.'),
        unknown: reader.localizedNativeError('An unrecognized native error'),
        recovery: reader.localizedNativeError('Windows could not restore the original file during the save. The original is at ' + path),
        expectedRecovery: reader.interfaceText('Windows could not restore the original file during the save. The original is at {path}.', { path }),
        path,
      };
    })()`);
    assert.equal(nativeError.localized, nativeError.expected);
    assert.notEqual(nativeError.localized, 'The update process failed.');
    assert.equal(nativeError.unknown, 'An unrecognized native error');
    assert.equal(nativeError.recovery, nativeError.expectedRecovery);
    assert.ok(nativeError.recovery.includes(nativeError.path), 'recovery path is preserved exactly');
    const fallbackOpen = await evaluate(window, `(async () => {
      const previousReport = window.desktop.reportOpenError;
      const dialog = document.querySelector('#openErrorDialog');
      const readDialog = () => ({ open: dialog.open, lang: dialog.lang, dir: dialog.dir,
        focused: document.activeElement?.id,
        title: document.querySelector('#openErrorTitle').textContent,
        message: document.querySelector('#openErrorMessage').textContent,
        detailLanguage: document.querySelector('#openErrorMessage bdi')?.lang,
        close: document.querySelector('#openErrorClose').textContent });
      try {
        delete window.desktop.reportOpenError;
        await reportDocumentOpenError('Markdown Vision could not read this file.');
        const noReporter = readDialog();
        await __act(document.querySelector('#openErrorClose').click());
        const dismissed = !dialog.open;
        window.desktop.reportOpenError = async () => { throw new Error('Dialog unavailable'); };
        await reportDocumentOpenError('Markdown Vision could not read this file.');
        return { noReporter, dismissed, failedReporter: readDialog(), expected: {
          open: true, lang: counterLocale, dir: counterLocale === 'ar' ? 'rtl' : '',
          focused: 'openErrorClose',
          title: window.markdownVisionReader.interfaceText('Could not open document'),
          detailLanguage: counterLocale,
          close: window.markdownVisionReader.interfaceText('Close'),
          message: window.markdownVisionReader.interfaceText(
            'The document could not be opened. Your current changes are still available. {message}',
            { message: window.markdownVisionReader.interfaceText('Markdown Vision could not read this file.') }) } };
      } finally { window.desktop.reportOpenError = previousReport; if (dialog.open) dialog.close(); }
    })()`);
    assert.deepEqual(fallbackOpen.noReporter, fallbackOpen.expected, `${locale}: missing localized fallback open error`);
    assert.equal(fallbackOpen.dismissed, true, `${locale}: close button did not dismiss the error dialog`);
    assert.deepEqual(fallbackOpen.failedReporter, fallbackOpen.expected, `${locale}: failed native dialog did not fall back`);
    if (locale === 'ar') {
      const incompleteRecovery = await evaluate(window, `(async () => {
        const previous = window.desktop.reportOpenError;
        const dialog = document.querySelector('#openErrorDialog');
        try {
          delete window.desktop.reportOpenError;
          await reportDocumentOpenError('Windows could not restore the original file during the save. The original is at ');
          const detail = document.querySelector('#openErrorMessage bdi');
          return { text: detail.textContent, language: detail.getAttribute('lang') };
        } finally { window.desktop.reportOpenError = previous; if (dialog.open) dialog.close(); }
      })()`);
      assert.equal(incompleteRecovery.language, '', 'An incomplete untranslated system detail has no forced language');
      assert.ok(incompleteRecovery.text.startsWith('Windows could not restore'), 'The incomplete detail remains available');
    }
    await evaluate(window, 'document.querySelector("#visualEditDialog").close(); document.querySelector(".about-menu").open = true');
    await waitFor(window, '!document.querySelector("#retryUpdateCheck").hidden', `${locale} offline update status`);
    const updateError = await evaluate(window, 'document.querySelector("#latestVersion").textContent');
    assert.doesNotMatch(updateError, /Unable to check for updates/);
    const updateErrors = await evaluate(window, `(async () => {
      const previousFetch = window.fetch;
      const previousInstall = window.desktop.installUpdate;
      const previousPlatform = window.desktop.getPlatformInfo;
      const previousArchitecture = window.desktop.updateArchitecture;
      try {
        delete window.desktop.installUpdate;
        window.fetch = async () => ({ ok: true, json: async () => [] });
        window.desktop.getPlatformInfo = async () => ({ platform: 'linux', architecture: 'unknown' });
        await checkForUpdates();
        const results = [document.querySelector('#latestVersion').textContent];
        window.desktop.getPlatformInfo = async () => ({ platform: 'unknown' });
        await checkForUpdates();
        results.push(document.querySelector('#latestVersion').textContent);
        window.desktop.installUpdate = async () => {};
        window.desktop.updateArchitecture = async () => 'x64';
        window.fetch = async () => ({ ok: true, json: async () => ({ tag_name: 'v999.0.0', assets: [] }) });
        await checkForUpdates();
        results.push(document.querySelector('#latestVersion').textContent);
        return { actual: results, expected: ['Unsupported architecture', 'Unsupported platform',
          'Installer verification is unavailable'].map(text => window.markdownVisionReader.interfaceText(text)) };
      } finally {
        window.fetch = previousFetch;
        window.desktop.installUpdate = previousInstall;
        window.desktop.getPlatformInfo = previousPlatform;
        window.desktop.updateArchitecture = previousArchitecture;
      }
    })()`);
    assert.deepEqual(updateErrors.actual, updateErrors.expected, `${locale}: specific update errors`);
    assert.notEqual(updateErrors.actual[0], 'Unsupported architecture', `${locale}: untranslated architecture error`);
    assert.notEqual(updateErrors.actual[1], 'Unsupported platform', `${locale}: untranslated platform error`);
    assert.notEqual(updateErrors.actual[2], 'Installer verification is unavailable', `${locale}: untranslated verification error`);
  }
  window.setContentSize(320, 500);
  const locales = ['ar', 'zh-hans', 'zh-hant', 'cs', 'nl', 'fr', 'de', 'hi', 'id', 'it', 'ja',
    'ko', 'pl', 'pt-br', 'ru', 'es', 'sv', 'th', 'tr', 'uk', 'vi'];
  for (const locale of locales) {
    await window.loadFile(indexFile, { query: { previewLocale: locale } });
    if (localeScreenshotDirectory) {
      window.setContentSize(480, 700);
      await waitFor(window, 'innerWidth === 480', `${locale}: screenshot viewport`);
      await evaluate(window, `(__act(document.querySelector('#settingsButton').click()))`);
      await waitFor(window, '!document.querySelector("#settingsPanel").hidden', `${locale}: screenshot settings`);
      const screenshot = await window.capturePage();
      fs.writeFileSync(path.join(localeScreenshotDirectory, `${locale}-settings.png`), screenshot.toPNG());
      await evaluate(window, `(__act(document.querySelector('#closeSettings').click()))`);
      await waitFor(window, 'document.querySelector("#settingsPanel").hidden', `${locale}: close screenshot settings`);
      await evaluate(window, `(async () => {
        await __act(window.markdownVisionReader.showDocument('# Search preview\\n\\nLocalized search controls.', 'search-preview.md'));
        await __act(document.querySelector('#searchButton').click());
      })()`);
      await waitFor(window, `!document.querySelector('#searchPanel').hidden &&
        document.querySelector('#searchInput').value === ''`, `${locale}: screenshot search`);
      await wait(180);
      const searchScreenshot = await window.capturePage();
      fs.writeFileSync(path.join(localeScreenshotDirectory, `${locale}-search.png`), searchScreenshot.toPNG());
      await evaluate(window, `(__act(document.querySelector('#closeSearch').click()))`);
      window.setContentSize(1000, 750);
      await waitFor(window, 'innerWidth === 1000', `${locale}: editor screenshot viewport`);
      await evaluate(window, `(__act(document.querySelector('#editorToggle').click()))`);
      await waitFor(window, '!document.querySelector("#editorWorkspace").hidden', `${locale}: screenshot editor`);
      await wait(180);
      const editorScreenshot = await window.capturePage();
      fs.writeFileSync(path.join(localeScreenshotDirectory, `${locale}-editor.png`), editorScreenshot.toPNG());
      await evaluate(window, `document.querySelector('.about-menu').open = true`);
      await waitFor(window, 'document.querySelector(".about-menu").open', `${locale}: screenshot About`);
      await wait(180);
      const aboutScreenshot = await window.capturePage();
      fs.writeFileSync(path.join(localeScreenshotDirectory, `${locale}-about.png`), aboutScreenshot.toPNG());
      await evaluate(window, `document.querySelector('.about-menu').open = false; document.querySelector('#newFileDialog').showModal()`);
      await waitFor(window, 'document.querySelector("#newFileDialog").open', `${locale}: screenshot new-file dialog`);
      await wait(120);
      const newFileScreenshot = await window.capturePage();
      fs.writeFileSync(path.join(localeScreenshotDirectory, `${locale}-new-file.png`), newFileScreenshot.toPNG());
      await evaluate(window, `document.querySelector('#newFileDialog').close()`);
      await evaluate(window, `(__act(document.querySelector('#editorToggle').click()))`);
      await waitFor(window, 'document.querySelector("#editorWorkspace").hidden', `${locale}: close screenshot editor`);
      await evaluate(window, `(async () => {
        const locale = ${JSON.stringify(locale)};
        const language = new Intl.DisplayNames([locale], { type: "language" }).of(locale);
        const content = ['# ' + language, '', language + ' 0123456789', '', '~~~text', language, '~~~']
          .join(String.fromCharCode(10));
        await __act(window.markdownVisionReader.showDocument(content, locale + '-glyph-review.md'));
      })()`);
      await waitFor(window, '!document.querySelector("#readerShell").hidden', `${locale}: glyph fallback reader`);
      await wait(180);
      const glyphReaderScreenshot = await window.capturePage();
      fs.writeFileSync(path.join(localeScreenshotDirectory, `${locale}-glyph-reader.png`), glyphReaderScreenshot.toPNG());
      await evaluate(window, `(__act(document.querySelector('#editorToggle').click()))`);
      await waitFor(window, '!document.querySelector("#editorWorkspace").hidden', `${locale}: glyph fallback editor`);
      await wait(180);
      const glyphEditorScreenshot = await window.capturePage();
      fs.writeFileSync(path.join(localeScreenshotDirectory, `${locale}-glyph-editor.png`), glyphEditorScreenshot.toPNG());
      await evaluate(window, `(__act(document.querySelector('#editorToggle').click()))`);
      await waitFor(window, 'document.querySelector("#editorWorkspace").hidden', `${locale}: close glyph editor`);
      await evaluate(window, `(async () => {
        await __act(window.markdownVisionReader.showDocument('[Localized link](https://example.invalid)', 'dialog-preview.md'));
        await __act(document.querySelector('#editorToggle').click());
      })()`);
      await waitFor(window, '!document.querySelector("#editorWorkspace").hidden', `${locale}: visual-dialog editor`);
      await evaluate(window, `(__act(document.querySelector('#editorPreview a').click()))`);
      await waitFor(window, 'document.querySelector("#visualEditDialog").open', `${locale}: visual link dialog`);
      await wait(180);
      const visualDialogScreenshot = await window.capturePage();
      fs.writeFileSync(path.join(localeScreenshotDirectory, `${locale}-visual-edit-dialog.png`), visualDialogScreenshot.toPNG());
      await evaluate(window, `document.querySelector('#visualEditDialog').close(); (__act(document.querySelector('#editorToggle').click()))`);
      await waitFor(window, 'document.querySelector("#editorWorkspace").hidden', `${locale}: close visual-dialog editor`);
      window.setContentSize(320, 500);
      await waitFor(window, 'innerWidth === 320', `${locale}: restore narrow viewport`);
    }
    if (locale === 'tr') {
      const turkishSearch = await evaluate(window, `(async () => {
        const reader = window.markdownVisionReader;
        const text = 'I ı İ i I\\u0307';
        await __act(reader.showDocument(text, 'turkish.md'));
        await __act(document.querySelector('#searchButton').click());
        const input = document.querySelector('#searchInput');
        const find = async query => {
          input.value = query;
          await __act(input.dispatchEvent(new Event('input', { bubbles: true })));
          return __searchMarks().map(mark => mark.text);
        };
        const dotted = (await find('i'));
        const dotless = (await find('ı'));
        await __act(document.querySelector('#closeSearch').click());
        await __act(document.querySelector('#editorToggle').click());
        await __act(document.querySelector('.editor-views [data-view="source"]').click());
        const editorDotted = window.markdownVisionEditorSearch.find('i', false).count;
        const editorDotless = window.markdownVisionEditorSearch.find('ı', false).count;
        await __act(document.querySelector('.editor-views [data-view="visual"]').click());
        await __act(document.querySelector('#editorToggle').click());
        return { dotted, dotless, editorDotted, editorDotless };
      })()`);
      assert.deepEqual(turkishSearch, { dotted: ['İ', 'i', 'I\u0307'], dotless: ['I', 'ı'], editorDotted: 3, editorDotless: 2 },
        'Turkish dotted and dotless I match according to the selected interface language');
    }
    const readError = await evaluate(window, `window.markdownVisionReader.localizedNativeError('Markdown Vision could not read this file.')`);
    assert.notEqual(readError, 'Markdown Vision could not read this file.', `${locale}: document read error was not translated`);
    const managedMethodError = await evaluate(window, `(() => {
      const error = 'Unknown native method: test.operation';
      return { known: isKnownNativeError(error),
        actual: localizedNativeError(error),
        expected: window.markdownVisionReader.interfaceText('Unknown native method: {method}', { method: 'test.operation' }) };
    })()`);
    assert.equal(managedMethodError.known, true, `${locale}: managed Windows bridge error is recognized`);
    assert.equal(managedMethodError.actual, managedMethodError.expected,
      `${locale}: managed Windows bridge error and method name are localized`);
    const errorLayout = await evaluate(window, `(async () => {
      const previousReport = window.desktop.reportOpenError;
      const dialog = document.querySelector('#openErrorDialog');
      try {
        delete window.desktop.reportOpenError;
        await reportDocumentOpenError('C:\\\\' + 'longfilename'.repeat(30) + '.md');
        const close = document.querySelector('#openErrorClose');
        close.focus();
        const box = dialog.getBoundingClientRect();
        const closeBox = close.getBoundingClientRect();
        return { left: box.left, right: box.right, width: innerWidth,
          scroll: dialog.scrollWidth, client: dialog.clientWidth,
          closeTop: closeBox.top, closeBottom: closeBox.bottom, viewportHeight: innerHeight,
          detailLanguage: document.querySelector('#openErrorMessage bdi')?.getAttribute('lang') };
      } finally { window.desktop.reportOpenError = previousReport; if (dialog.open) dialog.close(); }
    })()`);
    assert.ok(errorLayout.left >= 0 && errorLayout.right <= errorLayout.width, `${locale}: open error dialog exceeds viewport`);
    assert.ok(errorLayout.scroll <= errorLayout.client + 1, `${locale}: open error text overflows`);
    assert.ok(errorLayout.closeTop >= 0 && errorLayout.closeBottom <= errorLayout.viewportHeight,
      `${locale}: focused close button is outside the viewport`);
    assert.equal(errorLayout.detailLanguage, '', `${locale}: system open error inherited the interface language`);
    const displayedCounts = await evaluate(window, `[0, 1, 2, 5, 21].map(count => ({
      number: new Intl.NumberFormat(counterLocale).format(count),
      search: counterText('search', { count }), words: counterText('words', { count })
    }))`);
    for (const count of displayedCounts) {
      for (const text of [count.search, count.words]) {
        assert.ok(text.includes(count.number), `${locale}: count is not formatted for the locale`);
        assert.doesNotMatch(text, /\{count\}/, `${locale}: count placeholder was not replaced`);
      }
    }
    const footnote = await evaluate(window, `(async () => {
      await __act(window.markdownVisionReader.showDocument('Text[^1] and again[^1].\\n\\n[^1]: Note', 'footnote.md'));
      const backs = [...document.querySelectorAll('#markdownOutput .footnote-backref')];
      return { links: backs.map(back => ({ label: back.getAttribute('aria-label'), lang: back.getAttribute('lang'),
        href: back.getAttribute('href'), target: !!document.getElementById(back.getAttribute('href').slice(1)) })),
        expected: window.markdownVisionReader.interfaceText('Back to footnote reference') };
    })()`);
    assert.equal(footnote.links.length, 2, `${locale}: footnote return links`);
    assert.equal(new Set(footnote.links.map(link => link.href)).size, 2, `${locale}: distinct footnote destinations`);
    for (const link of footnote.links) {
      assert.equal(link.label, footnote.expected, `${locale}: footnote return label`);
      assert.notEqual(link.label, 'Back to footnote reference', `${locale}: untranslated footnote return label`);
      assert.equal(link.lang, locale, `${locale}: footnote label language`);
      assert.match(link.href, /^#fnref/);
      assert.ok(link.target, `${locale}: footnote destination is missing`);
    }
    const footnoteEditor = await evaluate(window, `(async () => {
      await __act(document.querySelector('#editorToggle').click());
      const button = document.querySelector('#editorPreview [data-visual-edit="footnote-text"]');
      const label = button?.textContent;
      await __act(button?.click());
      const dialog = document.querySelector('#visualEditDialog');
      const result = { label, expectedLabel: window.markdownVisionReader.interfaceText('Edit note'),
        open: dialog.open, title: document.querySelector('#visualEditTitle').textContent,
        expectedTitle: window.markdownVisionReader.interfaceText('Edit footnote'),
        field: dialog.querySelector('[name="text"]')?.parentElement.textContent,
        dialogLanguage: dialog.lang, dialogDirection: getComputedStyle(dialog).direction,
        inputLanguage: dialog.querySelector('[name="text"]')?.getAttribute('lang'),
        inputDirection: dialog.querySelector('[name="text"]')?.getAttribute('dir'),
        expectedField: window.markdownVisionReader.interfaceText('Note text') };
      if (dialog.open) {
        dialog.querySelector('[name="text"]').value = '';
        dialog.querySelector('form').requestSubmit();
        result.error = document.querySelector('#visualEditError').textContent;
        result.expectedError = window.markdownVisionReader.interfaceText('Enter the note text on one line.');
        result.dialogWidth = dialog.clientWidth;
        result.dialogContent = dialog.scrollWidth;
        dialog.querySelector('[name="text"]').value = 'Updated note';
        dialog.querySelector('form').requestSubmit();
        result.savedSource = document.querySelector('#markdownSource').value;
      }
      if (dialog.open) dialog.close();
      await __act(document.querySelector('#editorToggle').click());
      return result;
    })()`);
    assert.equal(footnoteEditor.open, true, `${locale}: footnote editor did not open`);
    assert.equal(footnoteEditor.label, footnoteEditor.expectedLabel, `${locale}: footnote edit control`);
    assert.equal(footnoteEditor.title, footnoteEditor.expectedTitle, `${locale}: footnote editor title`);
    assert.equal(footnoteEditor.field, footnoteEditor.expectedField, `${locale}: footnote editor field`);
    assert.equal(footnoteEditor.dialogLanguage, locale, `${locale}: footnote dialog language`);
    assert.equal(footnoteEditor.dialogDirection, locale === 'ar' ? 'rtl' : 'ltr', `${locale}: footnote dialog direction`);
    assert.equal(footnoteEditor.inputLanguage, '', `${locale}: document text inherited the interface language`);
    assert.equal(footnoteEditor.inputDirection, 'auto', `${locale}: document text direction is not automatic`);
    assert.equal(footnoteEditor.error, footnoteEditor.expectedError, `${locale}: footnote validation message`);
    assert.match(footnoteEditor.savedSource, /\[\^1\]: Updated note/,
      `${locale}: footnote edit locates and updates its unique definition`);
    assert.ok(footnoteEditor.dialogContent <= footnoteEditor.dialogWidth + 1,
      `${locale}: translated validation message overflows the dialog`);
    const editorOperations = await evaluate(window, `(async () => { try {
      const reader = window.markdownVisionReader;
      const original = '- [ ] \\n- [ ] Second item\\n';
      await __act(reader.showDocument(original, 'operations.md'));
      await __act(document.querySelector('#editorToggle').click());
      const listItem = document.querySelector('#editorPreview [data-visual-edit="list-item"]');
      const listOptions = document.querySelector('#editorPreview [data-visual-edit="list-structure"]');
      const actionLabels = [
        { actual: listItem.textContent, language: listItem.lang, expected: reader.interfaceText('Edit item') },
        { actual: listOptions.textContent, language: listOptions.lang, expected: reader.interfaceText('List options') },
      ];
      await __act(listItem.click());
      const dialog = document.querySelector('#visualEditDialog');
      const update = dialog.querySelector('select[name="operation"] option[value="save"]').textContent;
      const bounds = dialog.getBoundingClientRect();
      const updateSelect = dialog.querySelector('select[name="operation"]');
      const selectBounds = updateSelect.getBoundingClientRect();
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d');
      context.font = getComputedStyle(updateSelect).font;
      const layout = { left: bounds.left, right: bounds.right, width: innerWidth,
        scroll: dialog.scrollWidth, client: dialog.clientWidth,
        selectLeft: selectBounds.left, selectRight: selectBounds.right,
        textWidth: context.measureText(update).width, availableTextWidth: selectBounds.width - 35 };
      dialog.querySelector('[name="text"]').value = 'Updated task';
      dialog.querySelector('form').requestSubmit();
      const updated = document.querySelector('#markdownSource').value;
      await __act(document.querySelector('#editorPreview [data-visual-edit="list-structure"][data-index="1"]').click());
      const keep = dialog.querySelector('select[name="operation"] option[value="save"]').textContent;
      layout.keepTextWidth = context.measureText(keep).width;
      const structureSelect = dialog.querySelector('select[name="operation"]');
      const fullSelection = dialog.querySelector('.visual-edit-full-selection');
      layout.operationTextWidths = (await __actEach('map', [...structureSelect.options], async option => {
        structureSelect.value = option.value;
        await __act(structureSelect.dispatchEvent(new Event('change', { bubbles: true })));
        return { text: option.textContent, width: context.measureText(option.textContent).width,
          fullText: fullSelection.textContent, visible: !fullSelection.hidden,
          fullWidth: fullSelection.clientWidth, fullScrollWidth: fullSelection.scrollWidth,
          hiddenFromAccessibility: fullSelection.getAttribute('aria-hidden') };
      }));
      structureSelect.value = 'save';
      await __act(structureSelect.dispatchEvent(new Event('change', { bubbles: true })));
      dialog.querySelector('form').requestSubmit();
      const unchanged = document.querySelector('#markdownSource').value;
      await __act(document.querySelector('#editorToggle').click());
      return { update, keep, updated, unchanged, original, layout, actionLabels,
        expectedUpdate: reader.interfaceText('Update text'), expectedKeep: reader.interfaceText('Keep unchanged') };
      } catch (error) { return { error: String(error.stack || error) }; }
    })()`);
    assert.ok(!editorOperations.error, `${locale}: ${editorOperations.error}`);
    for (const label of editorOperations.actionLabels) {
      assert.equal(label.actual, label.expected, `${locale}: list action label`);
      assert.equal(label.language, locale, `${locale}: list action language`);
    }
    assert.equal(editorOperations.update, editorOperations.expectedUpdate, `${locale}: update text operation`);
    assert.equal(editorOperations.keep, editorOperations.expectedKeep, `${locale}: keep unchanged operation`);
    if (repairedLabels[locale]) {
      assert.equal(editorOperations.update, repairedLabels[locale][1], `${locale}: corrupted update label`);
      assert.equal(editorOperations.keep, repairedLabels[locale][2], `${locale}: corrupted keep label`);
    }
    assert.equal(editorOperations.updated, editorOperations.original.replace('- [ ] ', '- [ ] Updated task'),
      `${locale}: update text did not apply the edit`);
    assert.equal(editorOperations.unchanged, editorOperations.updated, `${locale}: keep unchanged modified the document`);
    assert.ok(editorOperations.layout.left >= 0 && editorOperations.layout.right <= editorOperations.layout.width &&
      editorOperations.layout.scroll <= editorOperations.layout.client + 1 &&
      editorOperations.layout.selectLeft >= editorOperations.layout.left &&
      editorOperations.layout.selectRight <= editorOperations.layout.right, `${locale}: editor operation dialog overflows`);
    assert.ok(editorOperations.layout.textWidth <= editorOperations.layout.availableTextWidth,
      `${locale}: update operation text does not fit in the selector`);
    assert.ok(editorOperations.layout.keepTextWidth <= editorOperations.layout.availableTextWidth,
      `${locale}: keep operation text does not fit in the selector`);
    for (const option of editorOperations.layout.operationTextWidths) {
      if (option.width > editorOperations.layout.availableTextWidth) {
        assert.equal(option.visible, true, `${locale}: truncated list operation has no full label`);
        assert.equal(option.fullText, option.text, `${locale}: full list operation label differs`);
        assert.ok(option.fullScrollWidth <= option.fullWidth + 1, `${locale}: expanded list operation overflows`);
        assert.equal(option.hiddenFromAccessibility, 'true', `${locale}: duplicated list operation is announced twice`);
      }
    }
    if (locale === 'cs') {
      const resizeState = await evaluate(window, `(async () => {
        const reader = window.markdownVisionReader;
        await __act(reader.showDocument('- [ ] First\\n- [ ] Second\\n', 'resize.md'));
        await __act(document.querySelector('#editorToggle').click());
        await __act(document.querySelector('#editorPreview [data-visual-edit="list-structure"][data-index="1"]').click());
        const dialog = document.querySelector('#visualEditDialog');
        const select = dialog.querySelector('select[name="operation"]');
        const full = dialog.querySelector('.visual-edit-full-selection');
        select.value = 'indent';
        await __act(select.dispatchEvent(new Event('change', { bubbles: true })));
        const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        select.style.width = '80px';
        await frame();
        const narrow = { visible: !full.hidden, text: full.textContent };
        select.style.width = '600px';
        await frame();
        const wide = { visible: !full.hidden };
        select.style.width = '80px';
        await frame();
        const narrowAgain = { visible: !full.hidden, text: full.textContent };
        dialog.close();
        await __act(document.querySelector('#editorToggle').click());
        return { narrow, wide, narrowAgain, expected: reader.interfaceText('Indent under previous item') };
      })()`);
      assert.deepEqual(resizeState.narrow, { visible: true, text: resizeState.expected }, 'long list action at narrow width');
      assert.equal(resizeState.wide.visible, false, 'full list action is hidden when the selector is wide enough');
      assert.deepEqual(resizeState.narrowAgain, { visible: true, text: resizeState.expected }, 'long list action after narrowing');
      const fallbackResize = await evaluate(window, `(async () => {
        const original = window.ResizeObserver;
        window.ResizeObserver = undefined;
        try {
          await __act(window.markdownVisionReader.showDocument('- [ ] First\\n- [ ] Second\\n', 'fallback-resize.md'));
          await __act(document.querySelector('#editorToggle').click());
          await __act(document.querySelector('#editorPreview [data-visual-edit="list-structure"][data-index="1"]').click());
          const dialog = document.querySelector('#visualEditDialog');
          const select = dialog.querySelector('select[name="operation"]');
          const full = dialog.querySelector('.visual-edit-full-selection');
          select.value = 'indent';
          select.style.width = '80px';
          await __act(window.dispatchEvent(new Event('resize')));
          const narrow = !full.hidden;
          select.style.width = '600px';
          await __act(window.dispatchEvent(new Event('resize')));
          const wide = !full.hidden;
          dialog.close();
          await __act(document.querySelector('#editorToggle').click());
          return { narrow, wide };
        } finally { window.ResizeObserver = original; }
      })()`);
      assert.deepEqual(fallbackResize, { narrow: true, wide: false }, 'list action resize fallback');
    }
    const tableActions = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader;
      await __act(reader.showDocument('| Header |\\n| --- |\\n| Value |\\n', 'table.md'));
      await __act(document.querySelector('#editorToggle').click());
      const button = document.querySelector('#editorPreview [data-visual-edit="table-options"]');
      const label = button.textContent;
      const language = button.lang;
      await __act(button.click());
      const dialog = document.querySelector('#visualEditDialog');
      const options = ['add-row', 'add-column'].map(value => dialog.querySelector('option[value="' + value + '"]').textContent);
      const select = dialog.querySelector('select[name="operation"]');
      const context = document.createElement('canvas').getContext('2d');
      context.font = getComputedStyle(select).font;
      const optionWidths = options.map(text => context.measureText(text).width);
      const availableWidth = select.getBoundingClientRect().width - 35;
      dialog.close();
      await __act(document.querySelector('#editorToggle').click());
      return { label, language, options, optionWidths, availableWidth, expectedLabel: reader.interfaceText('Table options'),
        expectedOptions: ['Add row below', 'Add column after'].map(text => reader.interfaceText(text)) };
    })()`);
    assert.equal(tableActions.label, tableActions.expectedLabel, `${locale}: table action label`);
    assert.equal(tableActions.language, locale, `${locale}: table action language`);
    assert.deepEqual(tableActions.options, tableActions.expectedOptions, `${locale}: table operation labels`);
    assert.ok(tableActions.optionWidths.every(width => width <= tableActions.availableWidth),
      `${locale}: a table operation label does not fit in the selector`);
    await evaluate(window, `(async () => {
      window.__copyClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
      window.__copyExecCommand = document.execCommand;
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async value => { window.__localizedCopied = value; } } });
      await __act(window.markdownVisionReader.showDocument('\`\`\`\\ncode\\n\`\`\`', 'copy.md'));
      await __act(document.querySelector('#markdownOutput .code-copy-button').click());
    })()`);
    await waitFor(window, `document.querySelector('#codeCopyStatus')?.textContent === window.markdownVisionReader.interfaceText('Code copied')`,
      `${locale}: translated copy success`);
    const copyLabel = await evaluate(window, `({ label: document.querySelector('#markdownOutput .code-copy-button').getAttribute('aria-label'),
      expected: window.markdownVisionReader.interfaceText('Copy code'), copied: window.__localizedCopied,
      statusLanguage: document.querySelector('#codeCopyStatus').lang, statusDirection: document.querySelector('#codeCopyStatus').dir })`);
    assert.equal(copyLabel.label, copyLabel.expected, `${locale}: copy button label`);
    assert.equal(copyLabel.copied, 'code', `${locale}: copying changed code text`);
    assert.equal(copyLabel.statusLanguage, locale, `${locale}: copy feedback language`);
    assert.equal(copyLabel.statusDirection, locale === 'ar' ? 'rtl' : '', `${locale}: copy feedback direction`);
    await evaluate(window, `(async () => {
      navigator.clipboard.writeText = async () => { throw new Error('fixture'); };
      document.execCommand = () => false;
      await __act(document.querySelector('#markdownOutput .code-copy-button').click());
    })()`);
    await waitFor(window, `document.querySelector('#codeCopyStatus')?.textContent === window.markdownVisionReader.interfaceText('Could not copy code')`,
      `${locale}: translated copy failure`);
    const copyStatusLayout = await evaluate(window, `(() => {
      const status = document.querySelector('#codeCopyStatus');
      const bounds = status.getBoundingClientRect();
      return { left: bounds.left, right: bounds.right, viewport: innerWidth,
        contentWidth: status.scrollWidth, width: status.clientWidth };
    })()`);
    assert.ok(copyStatusLayout.left >= 0 && copyStatusLayout.right <= copyStatusLayout.viewport &&
      copyStatusLayout.contentWidth <= copyStatusLayout.width, `${locale}: copy feedback overflows the window`);
    await evaluate(window, `(() => {
      if (window.__copyClipboardDescriptor) Object.defineProperty(navigator, 'clipboard', window.__copyClipboardDescriptor);
      else delete navigator.clipboard;
      document.execCommand = window.__copyExecCommand;
    })()`);
    const recoveryPaths = await evaluate(window, `(() => {
      const prefix = 'Windows could not restore the original file during the save. The original is at ';
      return ['C:\\\\Users\\\\Mark\\\\draft {version} Alt+Enter.md', 'C:\\\\ملفات\\\\draft ١.md', 'C:\\\\100%\\\\file.md']
        .map(path => ({ path, message: window.markdownVisionReader.localizedNativeError(prefix + path) }));
    })()`);
    for (const item of recoveryPaths) {
      assert.ok(item.message.includes(item.path), `${locale}: recovery path changed`);
      if (locale === 'ar') assert.ok(item.message.includes(`\u2068${item.path}\u2069`), 'Arabic recovery path is not isolated');
    }
    const menuLabels = await evaluate(window, `(() => {
      const sources = { 'file-menu': 'File', 'file-new': 'New', 'file-open': 'Open…',
        'file-save': 'Save', 'file-save-as': 'Save As…', 'file-print': 'Print…',
        'file-close': 'Close', 'app-menu': 'Markdown Vision', 'help-menu': 'Help',
        'app-about': 'About Markdown Vision', 'app-quit': 'Quit' };
      return { actual: window.__nativeMenuLabels,
        expected: Object.fromEntries(Object.entries(sources).map(([id, text]) => [id, window.markdownVisionReader.interfaceText(text)])) };
    })()`);
    assert.deepEqual(menuLabels.actual, menuLabels.expected, `${locale}: native menu labels`);
    const insertedLink = await evaluate(window, `(async () => {
      await __act(window.markdownVisionReader.showDocument('', 'link.md'));
      await __act(document.querySelector('#editorToggle').click());
      await __act(document.querySelector('.editor-views [data-view="source"]').click());
      const source = document.querySelector('#markdownSource');
      source.focus();
      source.value = 'read the docs';
      source.setSelectionRange(0, source.value.length);
      await __act(document.querySelector('#editorTools [data-command="link"]').click());
      const dialog = document.querySelector('#visualEditDialog');
      const label = dialog.querySelector('input[name="label"]');
      const url = dialog.querySelector('input[name="url"]');
      const prefilled = label.value;
      url.value = 'https://example.invalid';
      await __act(dialog.querySelector('button[type="submit"]').click());
      return { value: source.value, selected: source.value.slice(source.selectionStart, source.selectionEnd), prefilled,
        title: dialog.querySelector('#visualEditTitle').textContent,
        expectedTitle: window.markdownVisionReader.interfaceText('Link'), expected: 'read the docs' };
    })()`);
    assert.equal(insertedLink.value, `[${insertedLink.expected}](https://example.invalid)`, `${locale}: inserted link`);
    assert.equal(insertedLink.selected, insertedLink.expected, `${locale}: inserted link text selection`);
    assert.equal(insertedLink.prefilled, insertedLink.expected, `${locale}: selected link text prefilled`);
    assert.equal(insertedLink.title, insertedLink.expectedTitle, `${locale}: link dialog title`);
    await window.loadFile(indexFile, { query: { previewLocale: locale } });
    const localizedControls = await evaluate(window, `({
      search: document.querySelector('#searchInput').placeholder,
      searchLabel: document.querySelector('#searchInput').getAttribute('aria-label'),
      settings: document.querySelector('#settingsPanel .settings-heading strong').textContent,
      open: document.querySelector('#openButton').getAttribute('aria-label'),
      editorStatusLanguage: document.querySelector('.editor-status').lang,
      saveStatusLanguage: document.querySelector('#editorDirty').lang,
      documentLanguage: document.querySelector('#editorPreview').getAttribute('lang'),
      selectedLocale: counterLocale,
      expectedSearch: previewMessages[${JSON.stringify(locale)}].searchText,
      expectedZero: counterText('search', { count: 0 }),
    })`);
    assert.equal(localizedControls.selectedLocale, locale, `${locale}: selected interface language`);
    assert.equal(localizedControls.editorStatusLanguage, locale, `${locale}: editor status language`);
    assert.equal(localizedControls.saveStatusLanguage, locale, `${locale}: save status language`);
    assert.equal(localizedControls.documentLanguage, '', `${locale}: document language must not be forced`);
    assert.equal(localizedControls.search, localizedControls.expectedSearch, `${locale}: search placeholder language`);
    const documentNames = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader;
      await __act(reader.showDocument(''));
      const suggested = reader.getDocument().name;
      const title = document.title;
      await __act(document.querySelector('#editorToggle').click());
      await __act(document.querySelector('#newFileButton').click());
      const newFile = reader.getDocument().name;
      await __act(document.querySelector('#editorToggle').click());
      await __act(reader.showDocument('existing', 'Untitled.md', 'existing-document'));
      return { suggested, title, newFile, existing: reader.getDocument().name, expected: reader.interfaceText('Untitled.md') };
    })()`);
    assert.equal(documentNames.suggested, documentNames.expected, `${locale}: new document name`);
    assert.equal(documentNames.title, documentNames.expected, `${locale}: new document window title`);
    assert.equal(documentNames.newFile, documentNames.expected, `${locale}: new file action name`);
    assert.equal(documentNames.existing, 'Untitled.md', `${locale}: existing document name changed`);
    assert.ok(documentNames.suggested.endsWith('.md'), `${locale}: suggested filename has no Markdown extension`);
    const untranslatedAttributes = await evaluate(window, `Array.from(document.querySelectorAll('[title], [aria-label], [aria-description], [placeholder]'))
      .flatMap(element => ['title', 'aria-label', 'aria-description', 'placeholder']
        .filter(attribute => element.hasAttribute(attribute) && element.getAttribute(attribute)
          && interfaceText(element.getAttribute(attribute)) !== element.getAttribute(attribute))
        .map(attribute => [element.id || element.tagName, attribute, element.getAttribute(attribute)]))`);
    assert.deepEqual(untranslatedAttributes, [], `${locale}: interface attributes contain known untranslated text`);
    const untranslatedText = await evaluate(window, `Array.from(document.querySelectorAll(
      '.topbar *, .editor-header *, #newFileDialog *, #visualEditDialog *'))
      .filter(element => !element.children.length && element.textContent.trim()
        && interfaceText(element.textContent.trim()) !== element.textContent.trim())
      .map(element => [element.id || element.tagName, element.textContent.trim()])`);
    assert.deepEqual(untranslatedText, [], `${locale}: interface contains known untranslated text`);
    assert.notEqual(localizedControls.search, 'Search text', `${locale}: search placeholder is English`);
    assert.equal(localizedControls.searchLabel, localizedControls.search, `${locale}: search accessible name differs`);
    assert.notEqual(localizedControls.settings, 'Settings', `${locale}: settings heading is English`);
    assert.notEqual(localizedControls.open, 'Open Markdown file', `${locale}: open accessible name is English`);
    const staticLabels = await evaluate(window, `(() => {
      const labels = {
        '#newFileButton': 'New Markdown file', '#openButton': 'Open Markdown file',
        '#printButton': 'Print document', '.about-menu summary': 'About Markdown Vision',
        '#editorWorkspace': 'Markdown editor', '.editor-views': 'Editor view',
        '#editorSourcePane': 'Markdown source', '#editorPreview': 'Visual editor',
        '#visualRestriction': 'Visual editing restriction'
      };
      return Object.entries(labels).map(([selector, source]) => ({ selector,
        actual: document.querySelector(selector).getAttribute('aria-label'),
        expected: window.markdownVisionReader.interfaceText(source) }));
    })()`);
    for (const label of staticLabels) {
      assert.equal(label.actual, label.expected, `${locale}: ${label.selector} accessible label`);
    }
    const dynamicLabels = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader;
      await __act(reader.showDocument('test', 'labels.md'));
      const editor = document.querySelector('#editorToggle');
      await __act(editor.click());
      const editing = editor.getAttribute('aria-label');
      const divider = document.querySelector('#editorDivider');
      await __act(document.querySelector('.editor-views [data-view="split"]').click());
      const horizontal = { label: divider.getAttribute('aria-label'), text: divider.getAttribute('aria-valuetext'),
        value: Number(divider.getAttribute('aria-valuenow')) };
      await __act(document.querySelector('.editor-views [data-view="split-vertical"]').click());
      const vertical = { label: divider.getAttribute('aria-label'), text: divider.getAttribute('aria-valuetext'),
        value: Number(divider.getAttribute('aria-valuenow')) };
      await __act(editor.click());
      const reading = editor.getAttribute('aria-label');
      const theme = document.querySelector('#themeButton');
      const originalTheme = document.documentElement.dataset.theme;
      await __act(theme.click());
      const changedTheme = document.documentElement.dataset.theme;
      const themeLabel = theme.getAttribute('aria-label');
      await __act(theme.click());
      return { editing, reading, themeLabel, originalTheme, changedTheme, horizontal, vertical,
        expectedEditing: reader.interfaceText('Return to reader'), expectedReading: reader.interfaceText('Edit Markdown'),
        expectedTheme: reader.interfaceText(changedTheme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'),
        expectedHorizontal: { label: reader.interfaceText('Markdown pane width'),
          text: reader.interfaceText('{percent}% Markdown', { percent: horizontal.value }) },
        expectedVertical: { label: reader.interfaceText('Visual pane height'),
          text: reader.interfaceText('{percent}% Visual', { percent: vertical.value }) } };
    })()`);
    assert.equal(dynamicLabels.editing, dynamicLabels.expectedEditing, `${locale}: editing mode label`);
    assert.equal(dynamicLabels.reading, dynamicLabels.expectedReading, `${locale}: reading mode label`);
    assert.notEqual(dynamicLabels.originalTheme, dynamicLabels.changedTheme, `${locale}: theme did not change`);
    assert.equal(dynamicLabels.themeLabel, dynamicLabels.expectedTheme, `${locale}: theme action label`);
    for (const [actual, expected] of [[dynamicLabels.horizontal, dynamicLabels.expectedHorizontal],
      [dynamicLabels.vertical, dynamicLabels.expectedVertical]]) {
      assert.equal(actual.label, expected.label, `${locale}: split pane accessible label`);
      assert.equal(actual.text, expected.text, `${locale}: split pane localized value`);
    }
    const navigationLabels = await evaluate(window, `['#previousSearchMatch', '#nextSearchMatch', '#closeSearch'].map(selector => {
      const button = document.querySelector(selector);
      return { label: button.getAttribute('aria-label'), title: button.getAttribute('title') };
    })`);
    const navigationExpected = await evaluate(window, `[counterMessages.previousMatch, counterMessages.nextMatch, counterMessages.closeSearch]`);
    navigationLabels.forEach((button, index) => {
      assert.equal(button.label, navigationExpected[index], `${locale}: search navigation accessible label`);
      if (button.title !== null) assert.equal(button.title, navigationExpected[index], `${locale}: search navigation tooltip`);
    });
    const inputLanguages = await evaluate(window, `['#searchInput', '#fontInput', '#monoFontInput'].map(selector => {
      const input = document.querySelector(selector);
      const label = document.getElementById(input.getAttribute('aria-labelledby'));
      return { input: input.getAttribute('lang'), label: label?.textContent, labelLanguage: label?.lang,
        accessibleName: input.getAttribute('aria-label') };
    })`);
    for (const input of inputLanguages) {
      assert.equal(input.input, '', `${locale}: user input inherited the interface language`);
      assert.equal(input.labelLanguage, locale, `${locale}: input label language`);
      assert.equal(input.label, input.accessibleName, `${locale}: input label text`);
    }
    const visibleFontLabels = await evaluate(window, `['fontInput', 'monoFontInput'].map(id => {
      const input = document.getElementById(id);
      const label = document.querySelector('label[for="' + id + '"]');
      return { text: label?.textContent, accessible: input.getAttribute('aria-label'),
        associated: label?.control === input, visible: !!label && getComputedStyle(label).display !== 'none' };
    })`);
    for (const label of visibleFontLabels) {
      assert.equal(label.text, label.accessible, `${locale}: visible font label differs from its accessible name`);
      assert.equal(label.associated, true, `${locale}: font label is associated with the wrong input`);
      assert.equal(label.visible, true, `${locale}: font label is not visible`);
    }
    const counts = await evaluate(window, `(async () => {
      await __act(window.markdownVisionReader.showDocument('unique-localization-token', 'locale.md'));
      await __act(document.querySelector('#searchButton').click());
      const input = document.querySelector('#searchInput');
      input.value = 'not-present-localization-token';
      await __act(input.dispatchEvent(new Event('input', { bubbles: true })));
      const none = document.querySelector('#searchCount').textContent;
      const box = document.querySelector('.search-box');
      const noneWidth = { scroll: box.scrollWidth, client: box.clientWidth };
      input.value = 'unique-localization-token';
      await __act(input.dispatchEvent(new Event('input', { bubbles: true })));
      const one = document.querySelector('#searchCount').textContent;
      await __act(document.querySelector('#closeSearch').click());
      return { none, one, noneWidth };
    })()`);
    assert.notEqual(counts.none, counts.one, `${locale}: search result count did not update`);
    assert.equal(counts.none, localizedControls.expectedZero, `${locale}: zero-result language`);
    if (locale === 'pt-br') {
      assert.equal(counts.none, '0 resultados da busca', 'Portuguese search shows the plural for zero results');
    }
    if (locale === 'th') {
      assert.equal(counts.none, `ผลการค้นหา ${new Intl.NumberFormat('th').format(0)} รายการ`,
        'Thai search uses a natural result-count phrase');
    }
    assert.ok(counts.noneWidth.scroll <= counts.noneWidth.client + 1, `${locale}: search controls overflow at narrow width`);
    assert.doesNotMatch(counts.none, /\b(?:match|matches|search result|search results)\b/i, `${locale}: zero results are English`);
    assert.doesNotMatch(counts.one, /\b(?:match|matches|search result|search results)\b/i, `${locale}: one result is English`);
    if (['ar', 'ja', 'pl'].includes(locale)) {
      const manyResults = await evaluate(window, `(async () => {
        await __act(window.markdownVisionReader.showDocument(Array(1001).fill('needle').join(' '), 'many-results.md'));
        await __act(document.querySelector('#searchButton').click());
        const input = document.querySelector('#searchInput');
        input.value = 'needle';
        await __act(input.dispatchEvent(new Event('input', { bubbles: true })));
        const count = document.querySelector('#searchCount');
        const box = document.querySelector('.search-box');
        const result = { text: count.textContent, number: new Intl.NumberFormat(counterLocale).format(1001),
          countWidth: count.clientWidth, countScroll: count.scrollWidth,
          boxWidth: box.clientWidth, boxScroll: box.scrollWidth };
        await __act(document.querySelector('#closeSearch').click());
        return result;
      })()`);
      assert.ok(manyResults.text.includes(manyResults.number), `${locale}: large result total is not localized`);
      assert.ok(manyResults.countScroll <= manyResults.countWidth + 1 && manyResults.boxScroll <= manyResults.boxWidth + 1,
        `${locale}: large result count overflows the search panel`);
    }
    const expectedPositions = {
      pl: ['1 z 2', '2 z 2'], 'pt-br': ['1 de 2', '2 de 2'],
      ja: ['2 件中 1 件目', '2 件中 2 件目'],
      ar: null,
    };
    if (Object.hasOwn(expectedPositions, locale)) {
      const positions = await evaluate(window, `(async () => {
        await __act(window.markdownVisionReader.showDocument('target target', 'positions.md'));
        await __act(document.querySelector('#searchButton').click());
        const input = document.querySelector('#searchInput');
        input.value = 'target';
        await __act(input.dispatchEvent(new Event('input', { bubbles: true })));
        const first = document.querySelector('#searchCount').textContent;
        await __act(document.querySelector('#nextSearchMatch').click());
        const second = document.querySelector('#searchCount').textContent;
        await __act(document.querySelector('#closeSearch').click());
        return [first, second];
      })()`);
      if (locale === 'ar') {
        assert.match(positions[0], /^\u2068[1١]\u2069 من \u2068[2٢]\u2069$/, 'Arabic first result position');
        assert.match(positions[1], /^\u2068[2٢]\u2069 من \u2068[2٢]\u2069$/, 'Arabic second result position');
      } else {
        assert.deepEqual(positions, expectedPositions[locale], `${locale}: search position text`);
      }
    }
    const layout = await evaluate(window, `(async () => {
      await __act(window.markdownVisionReader.showDocument('[Example](https://example.invalid)\\n', 'locale.md'));
      await __act(document.querySelector('#editorToggle').click());
      await __act(document.querySelector('#editorPreview a').click());
      const dialog = document.querySelector('#visualEditDialog');
      const actions = document.querySelector('#visualEditActions');
      const box = dialog.getBoundingClientRect();
      return {
        open: dialog.open,
        dialogLeft: box.left,
        dialogRight: box.right,
        viewport: innerWidth,
        actionWidth: actions.clientWidth,
        actionScrollWidth: actions.scrollWidth,
      };
    })()`);
    assert.equal(layout.open, true, locale);
    assert.ok(layout.dialogLeft >= 0 && layout.dialogRight <= layout.viewport, `${locale}: dialog exceeds viewport`);
    assert.ok(layout.actionScrollWidth <= layout.actionWidth + 1, `${locale}: dialog actions overflow`);
    const about = await evaluate(window, `(() => {
      document.querySelector('#visualEditDialog').close();
      document.querySelector('.about-menu').open = true;
      const panel = document.querySelector('.about-panel');
      const rect = panel.getBoundingClientRect();
      return { left: rect.left, right: rect.right, width: innerWidth, scrollWidth: panel.scrollWidth, clientWidth: panel.clientWidth };
    })()`);
    assert.ok(about.left >= 0 && about.right <= about.width, `${locale}: About panel exceeds viewport`);
    assert.ok(about.scrollWidth <= about.clientWidth + 1, `${locale}: About text overflows`);
    const settings = await evaluate(window, `(async () => {
      document.querySelector('.about-menu').open = false;
      await __act(document.querySelector('#settingsButton').click());
      const panel = document.querySelector('#settingsPanel');
      const rect = panel.getBoundingClientRect();
      return { hidden: panel.hidden, left: rect.left, right: rect.right, width: innerWidth,
        scrollWidth: panel.scrollWidth, clientWidth: panel.clientWidth };
    })()`);
    assert.equal(settings.hidden, false, `${locale}: settings did not open`);
    assert.ok(settings.left >= 0 && settings.right <= settings.width, `${locale}: Settings panel exceeds viewport`);
    assert.ok(settings.scrollWidth <= settings.clientWidth + 1, `${locale}: Settings content overflows`);
    await evaluate(window, `(async () => {
      window.__desktopFixture.setScenario('save-error-result');
      const source = document.querySelector('#markdownSource');
      source.value += '\\nUnsaved changes';
      await __act(source.dispatchEvent(new Event('input', { bubbles: true })));
      await __act(document.querySelector('#editorSave').click());
    })()`);
    await waitFor(window, '!document.querySelector("#editorSaveError").hidden', `${locale}: save error`);
    const saveError = await evaluate(window, `({
      message: document.querySelector('#editorSaveError').textContent,
      explanation: window.markdownVisionReader.interfaceText('Could not save the draft. Your edits are still open.'),
      dirty: window.markdownVisionReader.hasUnsavedChanges(),
      detailLanguage: document.querySelector('#editorSaveError bdi')?.getAttribute('lang'),
    })`);
    assert.ok(saveError.message.startsWith(saveError.explanation), `${locale}: missing localized save explanation`);
    assert.ok(saveError.message.includes('Fixture save failure'), `${locale}: missing system error detail`);
    assert.equal(saveError.detailLanguage, '', `${locale}: system error detail inherited the interface language`);
    assert.equal(saveError.dirty, true, `${locale}: save failure lost dirty state`);
  }
  window.setContentSize(480, 700);
  for (const zoom of [1.5, 2]) {
  window.webContents.setZoomFactor(zoom);
  for (const locale of ['ar', 'zh-hans', 'zh-hant', 'cs', 'nl', 'fr', 'de', 'hi', 'id', 'it', 'ja',
    'ko', 'pl', 'pt-br', 'ru', 'es', 'sv', 'th', 'tr', 'uk', 'vi']) {
    await window.loadFile(indexFile, { query: { previewLocale: locale } });
    window.webContents.setZoomFactor(zoom);
    assert.ok(Math.abs(window.webContents.getZoomFactor() - zoom) < 0.01, `${locale}: requested zoom was not applied`);
    await waitFor(window, `Math.abs(innerWidth - ${480 / zoom}) < 3`, `${locale}: zoomed viewport`);
    const searchLayout = await evaluate(window, `(async () => {
      await __act(window.markdownVisionReader.showDocument('a short document', 'scale.md'));
      await __act(document.querySelector('#searchButton').click());
      const panel = document.querySelector('#searchPanel');
      const box = panel.querySelector('.search-box');
      const rect = panel.getBoundingClientRect();
      return { visible: !panel.hidden, left: rect.left, right: rect.right, viewport: innerWidth,
        width: box.clientWidth, content: box.scrollWidth };
    })()`);
    assert.equal(searchLayout.visible, true, `${locale}: scaled search is hidden`);
    assert.ok(searchLayout.left >= 0 && searchLayout.right <= searchLayout.viewport + 1, `${locale}: scaled search exceeds viewport`);
    assert.ok(searchLayout.content <= searchLayout.width + 1, `${locale}: scaled search content overflows`);
    if (zoom === 2 && ['ar', 'ja', 'pl'].includes(locale)) {
      const scaledManyResults = await evaluate(window, `(async () => {
        await __act(window.markdownVisionReader.showDocument(Array(1001).fill('needle').join(' '), 'scaled-results.md'));
        const input = document.querySelector('#searchInput');
        input.value = 'needle';
        await __act(input.dispatchEvent(new Event('input', { bubbles: true })));
        const count = document.querySelector('#searchCount');
        const box = document.querySelector('.search-box');
        return { text: count.textContent, total: new Intl.NumberFormat(counterLocale).format(1001),
          width: count.clientWidth, content: count.scrollWidth, boxWidth: box.clientWidth, boxContent: box.scrollWidth };
      })()`);
      assert.ok(scaledManyResults.text.includes(scaledManyResults.total), `${locale}: scaled result total is not localized`);
      assert.ok(scaledManyResults.content <= scaledManyResults.width + 1 &&
        scaledManyResults.boxContent <= scaledManyResults.boxWidth + 1, `${locale}: scaled result total overflows`);
    }
    const settingsLayout = await evaluate(window, `(async () => {
      await __act(document.querySelector('#closeSearch').click());
      await __act(document.querySelector('#settingsButton').click());
      const panel = document.querySelector('#settingsPanel');
      const rect = panel.getBoundingClientRect();
      return { visible: !panel.hidden, left: rect.left, right: rect.right, viewport: innerWidth,
        width: panel.clientWidth, content: panel.scrollWidth };
    })()`);
    assert.equal(settingsLayout.visible, true, `${locale}: scaled settings are hidden`);
    assert.ok(settingsLayout.left >= 0 && settingsLayout.right <= settingsLayout.viewport + 1, `${locale}: scaled settings exceed viewport`);
    assert.ok(settingsLayout.content <= settingsLayout.width + 1, `${locale}: scaled settings content overflows`);
    if (locale === 'ar') {
      const editorLayout = await evaluate(window, `(async () => {
        await __act(document.querySelector('#closeSettings').click());
        await __act(document.querySelector('#editorToggle').click());
        const header = document.querySelector('.editor-header');
        const toolbar = document.querySelector('.toolbar');
        const actions = document.querySelector('#editorSaveActions');
        const rect = actions.getBoundingClientRect();
        return { width: header.clientWidth, content: header.scrollWidth, hidden: actions.hidden,
          toolbarWidth: toolbar.clientWidth, toolbarContent: toolbar.scrollWidth,
          left: rect.left, right: rect.right, viewport: innerWidth };
      })()`);
      assert.equal(editorLayout.hidden, false, `${locale}: scaled save controls are hidden`);
      assert.ok(editorLayout.content <= editorLayout.width + 1, `${locale}: scaled editor header overflows`);
      assert.ok(editorLayout.toolbarContent <= editorLayout.toolbarWidth + 1, `${locale}: scaled toolbar overflows`);
      assert.ok(editorLayout.left >= 0 && editorLayout.right <= editorLayout.viewport + 1,
        `${locale}: scaled save controls exceed the viewport`);
    }
    const updateLayouts = await evaluate(window, `(() => {
      const menu = document.querySelector('.about-menu');
      menu.open = true;
      const panel = menu.querySelector('.about-panel');
      const status = document.querySelector('#latestVersion');
      return ['Unsupported architecture', 'Unsupported platform', 'Installer verification is unavailable'].map(text => {
        status.textContent = window.markdownVisionReader.interfaceText(text);
        const bounds = panel.getBoundingClientRect();
        return { left: bounds.left, right: bounds.right, viewport: innerWidth,
          width: panel.clientWidth, content: panel.scrollWidth };
      });
    })()`);
    for (const layout of updateLayouts) {
      assert.ok(layout.left >= 0 && layout.right <= layout.viewport + 1 && layout.content <= layout.width + 1,
        `${locale}: scaled update error overflows`);
    }
    const scaledActions = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader;
      await __act(reader.showDocument('- [ ] First\\n- [ ] Second\\n', 'scaled-list.md'));
      if (!document.body.classList.contains('is-editing')) await __act(document.querySelector('#editorToggle').click());
      const toolbar = document.querySelector('.toolbar');
      const toolbarControls = [...toolbar.querySelectorAll(':scope > button, :scope > .about-menu > summary')]
        .filter(control => control.getClientRects().length)
        .map(control => { const rect = control.getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }; });
      const views = document.querySelector('.editor-views').getBoundingClientRect();
      const topbar = document.querySelector('.topbar').getBoundingClientRect();
      const workspaceElement = document.querySelector('#editorWorkspace');
      const workspace = workspaceElement.getBoundingClientRect();
      await __act(document.querySelector('#editorPreview [data-visual-edit="list-structure"][data-index="1"]').click());
      const dialog = document.querySelector('#visualEditDialog');
      const select = dialog.querySelector('select[name="operation"]');
      const full = dialog.querySelector('.visual-edit-full-selection');
      const context = document.createElement('canvas').getContext('2d');
      context.font = getComputedStyle(select).font;
      const options = (await __actEach('map', [...select.options], async option => {
        select.value = option.value;
        await __act(select.dispatchEvent(new Event('change', { bubbles: true })));
        return { text: option.textContent, width: context.measureText(option.textContent).width,
          visible: !full.hidden, displayed: full.textContent, fullWidth: full.clientWidth, fullScroll: full.scrollWidth };
      }));
      const rect = dialog.getBoundingClientRect();
      const result = { options, available: select.clientWidth - 35, left: rect.left, right: rect.right,
        viewport: innerWidth, content: dialog.scrollWidth, width: dialog.clientWidth,
        toolbarWidth: toolbar.clientWidth, toolbarContent: toolbar.scrollWidth, toolbarControls,
        viewsWidth: views.width, viewsLeft: views.left, viewsRight: views.right, viewsTop: views.top, viewsBottom: views.bottom,
        barTop: topbar.top, barBottom: topbar.bottom, workspaceTop: workspace.top };
      dialog.close();
      await __act(document.querySelector('#editorToggle').click());
      return result;
    })()`);
    assert.ok(scaledActions.left >= 0 && scaledActions.right <= scaledActions.viewport + 1 &&
      scaledActions.content <= scaledActions.width + 1, `${locale}: scaled list dialog overflows`);
    assert.ok(scaledActions.toolbarContent <= scaledActions.toolbarWidth + 1 && scaledActions.toolbarControls.length >= 7 &&
      scaledActions.toolbarControls.every(control => control.left >= -1 && control.right <= scaledActions.viewport + 1) &&
      scaledActions.viewsWidth >= 80 && scaledActions.viewsLeft >= -1 && scaledActions.viewsRight <= scaledActions.viewport + 1,
      `${locale}: scaled toolbar controls are clipped: ${JSON.stringify(scaledActions)}`);
    assert.ok(scaledActions.toolbarControls.every(control => control.top >= scaledActions.barTop - 1 && control.bottom <= scaledActions.barBottom + 1) &&
      scaledActions.viewsTop >= scaledActions.barTop - 1 && scaledActions.viewsBottom <= scaledActions.barBottom + 1 &&
      scaledActions.workspaceTop >= scaledActions.barBottom - 1, `${locale}: toolbar overlaps the editor: ${JSON.stringify(scaledActions)}`);
    for (const option of scaledActions.options) {
      if (option.width > scaledActions.available) {
        assert.equal(option.visible, true, `${locale}: scaled list operation is clipped`);
        assert.equal(option.displayed, option.text, `${locale}: scaled list operation text differs`);
        assert.ok(option.fullScroll <= option.fullWidth + 1, `${locale}: scaled full operation overflows`);
      }
    }
    if (zoom === 2) {
      await window.loadFile(indexFile, { query: { previewLocale: locale, testNoSegmenter: '1' } });
      window.webContents.setZoomFactor(zoom);
      assert.ok(Math.abs(window.webContents.getZoomFactor() - zoom) < 0.01, `${locale}: fallback zoom was not applied`);
      await waitFor(window, `Math.abs(innerWidth - ${480 / zoom}) < 3`, `${locale}: zoomed fallback viewport`);
      const scaledApproximate = await evaluate(window, `(async () => {
        let stage = 'start';
        try {
        const reader = window.markdownVisionReader;
        await __act(reader.showDocument('你好世界 example', 'scaled-words.md'));
        stage = 'show document';
        await __act(document.querySelector('#editorToggle').click());
        stage = 'enter edit mode';
        await __act(document.querySelector('.editor-views [data-view="source"]').click());
        stage = 'switch to Markdown view';
        const count = document.querySelector('#editorStats');
        const cursor = document.querySelector('#editorCursor');
        const status = count.parentElement;
        const a = count.getBoundingClientRect(), b = cursor.getBoundingClientRect(), box = status.getBoundingClientRect();
        return { text: count.textContent, expected: reader.interfaceText('Approximate word count: {count}', { count: 2 }),
          width: status.clientWidth, content: status.scrollWidth,
          countLeft: a.left, countRight: a.right, countTop: a.top, countBottom: a.bottom,
          cursorLeft: b.left, cursorRight: b.right, cursorTop: b.top, cursorBottom: b.bottom,
          boxLeft: box.left, boxRight: box.right };
        } catch (error) { return { error: String(error), stack: error.stack, stage }; }
      })()`);
      assert.equal(scaledApproximate.error, undefined, `${locale}: scaled word-count setup failed: ${JSON.stringify(scaledApproximate)}`);
      assert.equal(scaledApproximate.text, scaledApproximate.expected, `${locale}: scaled approximate count`);
      assert.ok(scaledApproximate.content <= scaledApproximate.width + 1 &&
        scaledApproximate.countLeft >= scaledApproximate.boxLeft - 1 && scaledApproximate.countRight <= scaledApproximate.boxRight + 1 &&
        scaledApproximate.cursorLeft >= scaledApproximate.boxLeft - 1 && scaledApproximate.cursorRight <= scaledApproximate.boxRight + 1,
        `${locale}: scaled approximate count overflows: ${JSON.stringify(scaledApproximate)}`);
      assert.ok(scaledApproximate.countRight <= scaledApproximate.cursorLeft || scaledApproximate.cursorRight <= scaledApproximate.countLeft ||
        scaledApproximate.countBottom <= scaledApproximate.cursorTop || scaledApproximate.cursorBottom <= scaledApproximate.countTop,
        `${locale}: scaled count overlaps the cursor position`);
    }
  }
  }
  window.setContentSize(320, 500);
  for (const locale of locales) {
    await window.loadFile(indexFile, { query: { previewLocale: locale } });
    window.webContents.setZoomFactor(2);
    await waitFor(window, 'Math.abs(innerWidth - 160) < 3', `${locale}: very narrow zoomed viewport`);
    harnessStage = `localized interface narrow toolbar ${locale}`;
    const narrowToolbar = await evaluate(window, `(async () => {
      await __act(window.markdownVisionReader.showDocument('test', 'narrow.md'));
      const readBar = document.querySelector('.topbar').getBoundingClientRect();
      const readToolbar = document.querySelector('.toolbar');
      const readControls = [...readToolbar.querySelectorAll(':scope > button, :scope > .about-menu > summary')]
        .filter(control => control.getClientRects().length)
        .map(control => { const rect = control.getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }; });
      const reader = document.querySelector('#readerShell').getBoundingClientRect();
      const panelBounds = async () => {
        await __act(document.querySelector('#searchButton').click());
        const search = document.querySelector('#searchPanel');
        const searchRect = search.getBoundingClientRect();
        const searchInput = search.querySelector('#searchInput').getBoundingClientRect();
        const searchResult = { kind: 'search', left: searchRect.left, right: searchRect.right, bottom: searchRect.bottom,
          width: search.clientWidth, content: search.scrollWidth, inputWidth: searchInput.width };
        await __act(document.querySelector('#closeSearch').click());
        await __act(document.querySelector('#settingsButton').click());
        const settings = document.querySelector('#settingsPanel');
        const settingsRect = settings.getBoundingClientRect();
        const settingsResult = { kind: 'settings', left: settingsRect.left, right: settingsRect.right, bottom: settingsRect.bottom,
          width: settings.clientWidth, content: settings.scrollWidth,
          headingHeight: settings.querySelector('.settings-heading strong').getBoundingClientRect().height,
          overflowing: [...settings.querySelectorAll('*')].filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.id || node.tagName) };
        await __act(document.querySelector('#closeSettings').click());
        const menu = document.querySelector('.about-menu');
        menu.open = true;
        const about = menu.querySelector('.about-panel');
        const aboutRect = about.getBoundingClientRect();
        const aboutResult = { kind: 'about', left: aboutRect.left, right: aboutRect.right, bottom: aboutRect.bottom,
          width: about.clientWidth, content: about.scrollWidth,
          overflowing: [...about.querySelectorAll('*')].filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.id || node.tagName) };
        menu.open = false;
        return [searchResult, settingsResult, aboutResult];
      };
      const readState = { controls: readControls, barTop: readBar.top, barBottom: readBar.bottom,
        readerTop: reader.top, width: readToolbar.clientWidth, content: readToolbar.scrollWidth, panels: (await panelBounds()) };
      await __act(document.querySelector('#editorToggle').click());
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const bar = document.querySelector('.topbar').getBoundingClientRect();
      const workspaceElement = document.querySelector('#editorWorkspace');
      const workspace = workspaceElement.getBoundingClientRect();
      const initialPane = document.querySelector('.preview-pane').getBoundingClientRect();
      const initiallyVisiblePane = Math.max(0, Math.min(initialPane.bottom, workspace.bottom) - Math.max(initialPane.top, workspace.top));
      workspaceElement.scrollTop = 0;
      const toolbar = document.querySelector('.toolbar');
      const header = document.querySelector('.editor-header');
      const saveActions = document.querySelector('#editorSaveActions');
      const visibleSaveButtons = [...saveActions.querySelectorAll('button')].filter(button => !button.hidden);
      const saveButtons = visibleSaveButtons.map(button => {
        const rect = button.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      });
      const reachableSaveButtons = visibleSaveButtons.map(button => {
        button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        const rect = button.getBoundingClientRect();
        return { top: rect.top, bottom: rect.bottom };
      });
      const controls = [...toolbar.querySelectorAll(':scope > button, :scope > .about-menu > summary')]
        .filter(control => control.getClientRects().length)
        .map(control => { const rect = control.getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }; });
      const views = document.querySelector('.editor-views').getBoundingClientRect();
      const pane = document.querySelector('.preview-pane').getBoundingClientRect();
      workspaceElement.scrollTop = workspaceElement.scrollHeight;
      const scrolledPane = document.querySelector('.preview-pane').getBoundingClientRect();
      const visiblePaneHeight = Math.max(0, Math.min(scrolledPane.bottom, workspace.bottom) - Math.max(scrolledPane.top, workspace.top));
      await __act(document.querySelector('.editor-views [data-view="source"]').click());
      workspaceElement.scrollTop = workspaceElement.scrollHeight;
      const sourcePane = document.querySelector('#markdownSource').getBoundingClientRect();
      const visibleSourceHeight = Math.max(0, Math.min(sourcePane.bottom, workspace.bottom) - Math.max(sourcePane.top, workspace.top));
      return { controls, readState, barTop: bar.top, barBottom: bar.bottom, workspaceTop: workspace.top,
        viewport: innerWidth, viewportHeight: innerHeight, panels: (await panelBounds()), toolbarWidth: toolbar.clientWidth, toolbarContent: toolbar.scrollWidth,
        viewsWidth: views.width, viewsTop: views.top, viewsBottom: views.bottom, paneHeight: pane.height,
        initiallyVisiblePane, visiblePaneHeight, visibleSourceHeight, saveButtons, reachableSaveButtons, workspaceBottom: workspace.bottom,
        headerWidth: header.clientWidth, headerContent: header.scrollWidth,
        scrollable: workspaceElement.scrollHeight > workspaceElement.clientHeight };
    })()`);
    assert.ok(narrowToolbar.toolbarContent <= narrowToolbar.toolbarWidth + 1 && narrowToolbar.controls.length >= 7 &&
      narrowToolbar.controls.every(control => control.left >= -1 && control.right <= narrowToolbar.viewport + 1 &&
        control.top >= narrowToolbar.barTop - 1 && control.bottom <= narrowToolbar.barBottom + 1) &&
      narrowToolbar.viewsWidth >= 80 && narrowToolbar.viewsTop >= narrowToolbar.barTop - 1 &&
      narrowToolbar.viewsBottom <= narrowToolbar.barBottom + 1 && narrowToolbar.workspaceTop >= narrowToolbar.barBottom - 1,
      `${locale}: very narrow toolbar is clipped or overlaps the editor: ${JSON.stringify(narrowToolbar)}`);
    assert.ok(narrowToolbar.readState.content <= narrowToolbar.readState.width + 1 && narrowToolbar.readState.controls.length >= 6 &&
      narrowToolbar.readState.controls.every(control => control.left >= -1 && control.right <= narrowToolbar.viewport + 1 &&
        control.top >= narrowToolbar.readState.barTop - 1 && control.bottom <= narrowToolbar.readState.barBottom + 1) &&
      narrowToolbar.readState.readerTop >= narrowToolbar.readState.barBottom - 1,
      `${locale}: very narrow reader toolbar is clipped or overlaps the document: ${JSON.stringify(narrowToolbar.readState)}`);
    assert.ok(narrowToolbar.paneHeight >= 30, `${locale}: editor has too little space for text: ${JSON.stringify(narrowToolbar)}`);
    assert.ok(narrowToolbar.initiallyVisiblePane >= 30, `${locale}: editor text is not visible on entry: ${JSON.stringify(narrowToolbar)}`);
    assert.ok(narrowToolbar.visiblePaneHeight >= 30, `${locale}: editor text is not reachable by scrolling: ${JSON.stringify(narrowToolbar)}`);
    assert.ok(narrowToolbar.visibleSourceHeight >= 30, `${locale}: Markdown source is not reachable by scrolling: ${JSON.stringify(narrowToolbar)}`);
    assert.ok(narrowToolbar.headerContent <= narrowToolbar.headerWidth + 1 &&
      narrowToolbar.saveButtons.every(button => button.left >= -1 && button.right <= narrowToolbar.viewport + 1),
      `${locale}: save controls overflow the narrow editor: ${JSON.stringify(narrowToolbar)}`);
    assert.ok(narrowToolbar.reachableSaveButtons.every(button => button.top >= narrowToolbar.workspaceTop - 1 &&
      button.bottom <= narrowToolbar.workspaceBottom + 1), `${locale}: save controls are not reachable by scrolling`);
    for (const panel of [...narrowToolbar.readState.panels, ...narrowToolbar.panels]) {
      assert.ok(panel.left >= -1 && panel.right <= narrowToolbar.viewport + 1 && panel.bottom <= narrowToolbar.viewportHeight + 1 &&
        panel.content <= panel.width + 1, `${locale}: very narrow panel overflows: ${JSON.stringify(panel)}`);
      if (panel.kind === 'search') assert.ok(panel.inputWidth >= 80, `${locale}: search field is too narrow`);
      if (panel.kind === 'settings' && locale === 'ar') {
        assert.ok(panel.headingHeight <= 20, `${locale}: settings heading wraps awkwardly: ${JSON.stringify(panel)}`);
      }
    }
  }
  window.setContentSize(480, 700);
  window.webContents.setZoomFactor(1);
  for (const locale of locales) {
    await window.loadFile(indexFile, { query: { previewLocale: locale } });
    await evaluate(window, `(() => {
      window.desktop.updateArchitecture = async () => 'x64';
      window.desktop.installUpdate = async () => { throw new Error('Native bridge failed'); };
      window.fetch = async () => ({ ok: true, json: async () => ({ tag_name: 'v${newerVersion}',
        assets: [{ name: 'Markdown-Vision-Native-Setup-${newerVersion}-Intel-AMD-x64.exe', digest: 'sha256:' + 'a'.repeat(64) }] }) });
      window.confirm = () => true;
      document.querySelector('.about-menu').open = true;
    })()`);
    await waitFor(window, '!document.querySelector("#updateLink").hidden', `${locale}: Windows update available`);
    await evaluate(window, '(__act(document.querySelector("#updateLink").click()))');
    await waitFor(window, `document.querySelector('#latestVersion').textContent === window.markdownVisionReader.interfaceText('Could not download, verify, or start the installer. Please try again.')`,
      `${locale}: Windows update bridge failure`);
    const status = await evaluate(window, `({ retryVisible: !document.querySelector('#updateLink').hidden,
      lang: document.querySelector('#latestVersion').lang, live: document.querySelector('#latestVersion').getAttribute('aria-live') })`);
    assert.equal(status.retryVisible, true, `${locale}: update retry should remain available`);
    assert.equal(status.lang, locale);
    assert.equal(status.live, 'polite');
  }
  for (const locale of locales) {
    await window.loadFile(indexFile, { query: { previewLocale: locale } });
    await evaluate(window, `(() => {
      window.desktop.getPlatformInfo = async () => ({ platform: 'linux', architecture: 'x86_64', distribution: 'ubuntu' });
      window.desktop.installLinuxUpdate = async () => { throw new Error('The downloaded update failed verification.'); };
      window.fetch = async () => ({ ok: true, json: async () => [{ tag_name: 'v${newerVersion}',
        assets: [{ name: 'Markdown-Vision-${newerVersion}-ubuntu-x86_64.deb', browser_download_url: 'https://example.invalid/update.deb',
          digest: 'sha256:' + 'a'.repeat(64) }] }] });
      document.querySelector('.about-menu').open = true;
    })()`);
    await waitFor(window, '!document.querySelector("#updateLink").hidden', `${locale}: Linux update available`);
    await evaluate(window, '(__act(document.querySelector("#updateLink").click()))');
    await waitFor(window, `document.querySelector('#latestVersion').textContent === window.markdownVisionReader.interfaceText('Update failed: {error}',
      { error: window.markdownVisionReader.localizedNativeError('The downloaded update failed verification.') })`,
    `${locale}: Linux update failure`);
    const status = await evaluate(window, `({ text: document.querySelector('#latestVersion').textContent,
      retryVisible: !document.querySelector('#updateLink').hidden, lang: document.querySelector('#latestVersion').lang,
      detailLanguage: document.querySelector('#latestVersion bdi')?.getAttribute('lang') })`);
    assert.doesNotMatch(status.text, /The downloaded update failed verification/);
    assert.equal(status.retryVisible, true, `${locale}: Linux update retry should remain available`);
    assert.equal(status.lang, locale);
    assert.equal(status.detailLanguage, locale, `${locale}: translated update detail language`);
    await evaluate(window, `window.desktop.installLinuxUpdate = async () => { throw new Error('System <detail> {error}'); };
      (__act(document.querySelector('#updateLink').click()))`);
    await waitFor(window, `document.querySelector('#latestVersion bdi')?.textContent === 'System <detail> {error}'`,
      `${locale}: system update error`);
    assert.equal(await evaluate(window, `document.querySelector('#latestVersion bdi').getAttribute('lang')`), '',
      `${locale}: system update detail must not inherit the interface language`);
    assert.equal(await evaluate(window, `document.querySelector('#latestVersion bdi').children.length`), 0,
      `${locale}: system update detail must remain text`);
    await evaluate(window, `window.desktop.installLinuxUpdate = async () => {};
      window.desktop.restartAfterUpdate = async () => { throw new Error('System restart detail'); };
      (__act(document.querySelector('#updateLink').click()))`);
    await waitFor(window, `!document.querySelector('#restartAfterUpdate').hidden`, `${locale}: restart action`);
    await evaluate(window, `(__act(document.querySelector('#restartAfterUpdate').click()))`);
    await waitFor(window, `document.querySelector('#latestVersion bdi')?.textContent === 'System restart detail'`,
      `${locale}: system restart error`);
    const restartFailure = await evaluate(window, `({ text: document.querySelector('#latestVersion').textContent,
      detailLanguage: document.querySelector('#latestVersion bdi').getAttribute('lang'),
      disabled: document.querySelector('#restartAfterUpdate').disabled,
      expected: window.markdownVisionReader.interfaceText('Could not restart: {error}', { error: 'System restart detail' }) })`);
    assert.equal(restartFailure.text, restartFailure.expected, `${locale}: localized restart explanation`);
    assert.equal(restartFailure.detailLanguage, '', `${locale}: system restart detail language`);
    assert.equal(restartFailure.disabled, false, `${locale}: restart can be retried`);
  }
  window.loadFile = originalLoadFile;
}

async function run() {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-vision-renderer-fixture-'));
  for (const file of copyFiles) {
    const target = path.join(fixtureRoot, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(sourceRoot, 'src', 'web', file), target);
  }
  const editorScript = path.join(fixtureRoot, 'editor-ui.js');
  fs.writeFileSync(editorScript, fs.readFileSync(editorScript, 'utf8').replace(/\}\)\(\);\s*$/, `
    window.__testCounterpart = () => {
      synchronizeCounterpart();
      const match = counterpartFieldMark && source.value.slice(counterpartFieldMark.start, counterpartFieldMark.end);
      const painted = Boolean(counterpartOverlay.firstElementChild);
      const heights = withTextareaLayout(source, (text, bounds) => ({ mirror: bounds.height, native: source.scrollHeight,
        fieldWidth: source.getBoundingClientRect().width, clientWidth: source.clientWidth,
        lineHeight: getComputedStyle(source).lineHeight, font: getComputedStyle(source).font,
        mirrorFont: getComputedStyle(text.parentElement).fontFamily }));
      return { match, painted, heights, visual: counterpartVisualRange?.toString() ?? null };
    };
  })();`));
  fs.copyFileSync(path.join(sourceRoot, 'tools/desktop-bridge-fixture.cjs'), path.join(fixtureRoot, 'desktop-bridge-fixture.js'));
  const indexFile = path.join(fixtureRoot, 'index.html');
  const html = fs.readFileSync(indexFile, 'utf8');
  const scriptAnchor = '<script src="vendor/markdown-it.js"></script>';
  if (!html.includes(scriptAnchor)) throw new Error('Could not find renderer script insertion point.');
  fs.writeFileSync(indexFile, html.replace(scriptAnchor,
    '<script src="desktop-bridge-fixture.js"></script>\n' +
    `<script>
      window.__desktopFixture = createDesktopBridgeFixture("preferences-pending");
      window.desktop = window.__desktopFixture;
      // Accept the Print dialog's default choice once it is ready, as a
      // person pressing Print would; a check that drives the dialog itself
      // sets __printDialogManual.
      setInterval(() => {
        const dialog = document.querySelector('#printDialog');
        const print = document.querySelector('#printDialogPrint');
        if (!window.__printDialogManual && dialog?.open && print && !print.disabled) print.click();
      }, 20);
      if (new URLSearchParams(location.search).has('testLinuxReadingDefaults')) {
        window.__markdownVisionPlatform = 'linux';
      }
      if (new URLSearchParams(location.search).has('testMacShortcuts')) {
        Object.defineProperty(navigator, 'platform', { configurable: true, value: 'MacIntel' });
      }
      const systemLanguage = new URLSearchParams(location.search).get('testSystemLanguage');
      window.__markdownVisionLanguageOverride = new URLSearchParams(location.search).get('testLanguageOverride');
      if (systemLanguage) {
        Object.defineProperty(navigator, 'languages', { configurable: true, value: [systemLanguage] });
      }
      if (new URLSearchParams(location.search).has('testNoSegmenter')) Intl.Segmenter = undefined;
      if (new URLSearchParams(location.search).has('testNoResizeObserver')) window.ResizeObserver = undefined;
      window.__menuAttempts = 0;
      window.desktop.setNativeMenuLabels = async labels => {
        window.__menuAttempts++;
        if (new URLSearchParams(location.search).has('testMenuDelay') && window.__menuAttempts < 3) {
          throw new Error('Application menu unavailable');
        }
        window.__nativeMenuLabels = labels;
      };
      const testLanguage = new URLSearchParams(location.search).get('testNativeLanguage');
      if (testLanguage) {
        sessionStorage.setItem('test-startup-loads', Number(sessionStorage.getItem('test-startup-loads') || 0) + 1);
        window.desktop.getPreferences = async () => {
          if (new URLSearchParams(location.search).has('testPreferenceFailure')) {
            throw new Error('Native preferences unavailable');
          }
          if (new URLSearchParams(location.search).has('testSlowPreferences')) {
            await new Promise(resolve => setTimeout(resolve, 500));
          }
          return { language: testLanguage };
        };
        window.desktop.getInitialDocument = async () => {
          sessionStorage.setItem('test-initial-requests', Number(sessionStorage.getItem('test-initial-requests') || 0) + 1);
          return { content: 'Startup document', name: 'startup.md' };
        };
      }
      if (new URLSearchParams(location.search).has('testRendererRecovery')) {
        window.__rendererRecoveryNotice = null;
        window.alert = message => { window.__rendererRecoveryNotice = message; };
        window.desktop.getInitialDocument = async () => ({ rendererRecoveryOnly: true, hadDocument: true });
        window.desktop.acknowledgeRendererRecovery = async () => {
          window.__desktopFixture.calls.push(['acknowledgeRendererRecovery']);
        };
      }
      window.fetch = () => Promise.reject(new Error("Offline fixture"));
    </script>\n` +
    scriptAnchor));

  const window = new BrowserWindow({
    show: false,
    width: 1000,
    height: 750,
    webPreferences: { contextIsolation: false, nodeIntegration: false, sandbox: true, partition: `font-test-${process.pid}` },
  });
  window.webContents.on('console-message', (event) => {
    // Electron reports the level as a name; older releases used 0-3. The
    // fixture page has no Content-Security-Policy, so Electron's warning about
    // that is expected here.
    const serious = (event.level === 'warning' || event.level === 'error' || event.level >= 2)
      && !String(event.message).includes('Electron Security Warning');
    if (serious) safeLog('error', `Renderer console (${event.sourceId}:${event.lineNumber}): ${event.message}`);
    else if (event.message.startsWith('MV_LARGE_TABLE_STAGE:')
      || event.message.startsWith('MV_SOURCE_LIST_STAGE:')
      || event.message.startsWith('MV_SOURCE_QUOTE_STAGE:')) safeLog('log', event.message);
  });
  window.webContents.on('render-process-gone', (_event, details) => {
    safeLog('error', `Renderer process exited: ${JSON.stringify(details)}`);
  });
  try {
    await window.loadFile(indexFile);
    await waitFor(window, 'window.markdownVisionReader && window.__desktopFixture.calls.some(([name]) => name === "getInitialDocument")', 'renderer initialization');
    if (process.env.MV_BEFOREPRINT_FALLBACK_ONLY === '1') {
      const result = await evaluate(window, `(async () => {
        const reader = window.markdownVisionReader;
        await __act(reader.showDocument('# Direct print fallback marker\\n\\nSmall unprepared document body.', 'beforeprint-fallback.md'));
        const target = document.querySelector('#printDocument');
        target.replaceChildren();
        await __act(window.dispatchEvent(new Event('beforeprint')));
        return { text: target.textContent, heading: target.querySelector('h1')?.textContent || '',
          preparing: document.querySelector('#printProgress')?.hidden === false };
      })()`);
      assert.match(result.text, /Direct print fallback marker/,
        'an unprepared small content document still renders through the beforeprint fallback');
      assert.equal(result.heading, 'Direct print fallback marker');
      safeLog('log', 'Unprepared small-document beforeprint fallback passed.');
      return;
    }
    if (process.env.MV_READER_GFM_VIRTUALIZER_ONLY === '1') {
      const source = [
        '# Virtualized GFM state',
        '',
        '- [x] Completed task',
        '',
        '| Name | Value |',
        '| --- | --- |',
        '| Long cell | ' + 'wide-table-cell-'.repeat(24) + ' |',
        '',
        '```javascript',
        'const scrollableCodeLine = "' + 'wide-code-line-'.repeat(24) + '";',
        '```',
        '',
        '<details>',
        '<summary>Outer disclosure</summary>',
        'Outer disclosure content.',
        '<details open>',
        '<summary>Nested disclosure</summary>',
        'Nested disclosure content.',
        '</details>',
        '</details>',
        '',
        '<span class="markdown-spoiler">Spoiler secret</span>',
      ].join('\n');
      const gfmState = await evaluate(window, `new Promise((resolve, reject) => {
        const reader = window.markdownVisionReader;
        const source = ${JSON.stringify(source)};
        const store = { length: source.length, revision: 0, canEdit: true, needsDocumentContext: false,
          ready: Promise.resolve(), async readTextRange(start, end) { return source.slice(start, end); },
          async replaceRange() { throw new Error('The GFM state fixture is read-only'); }, async dispose() {} };
        const timeout = setTimeout(() => reject(new Error('GFM virtualizer state test timed out')), 20000);
        document.addEventListener('markdownvision:largedocumentrenderfailed', (event) => {
          clearTimeout(timeout); reject(new Error(event.detail?.message || 'GFM state fixture failed to render'));
        }, { once: true });
        document.addEventListener('markdownvision:largedocumentrendered', async () => {
          try {
            const virtualizer = readerPageVirtualizer;
            if (!virtualizer) throw new Error('Store-backed GFM page has no Reader virtualizer');
            const record = virtualizer.records.find(({ section }) => section.querySelector('input[type="checkbox"]')
              && section.querySelector('.markdown-table-scroll')
              && section.querySelector('pre .code-language-select'));
            if (!record) throw new Error('A single page did not contain task, table, and code controls');
            const section = record.section;
            const checkbox = section.querySelector('input[type="checkbox"]');
            const checkboxState = { checked: checkbox.checked, disabled: checkbox.disabled };
            if (!checkboxState.disabled) throw new Error('Sanitized task checkbox is unexpectedly enabled');
            const details = [...section.querySelectorAll('details')];
            if (details.length !== 2) throw new Error('The rendered fixture did not retain both nested disclosures');
            details[0].open = true;
            details[1].open = false;
            const detailsOpenBefore = details.map((disclosure) => disclosure.open);
            const spoiler = section.querySelector('.markdown-spoiler');
            if (!spoiler || spoiler.getAttribute('role') !== 'button' || spoiler.getAttribute('aria-expanded') !== 'false') {
              throw new Error('The sanitized spoiler did not become an accessible control');
            }
            spoiler.click();
            const spoilerBefore = { revealed: spoiler.classList.contains('revealed'),
              expanded: spoiler.getAttribute('aria-expanded') };
            if (!spoilerBefore.revealed || spoilerBefore.expanded !== 'true') {
              throw new Error('The rendered spoiler did not reveal before virtualization');
            }
            const select = section.querySelector('select.code-language-select');
            const pre = select.closest('pre');
            if (select.options.length !== 1 || !select.options[0].defaultSelected) {
              throw new Error('Code language selector should start with only its default language');
            }
            select.focus();
            if (![...select.options].some((option) => option.value === 'plaintext')) {
              throw new Error('Code language selector lacks its plain-text option');
            }
            select.value = 'plaintext';
            select.dispatchEvent(new Event('change', { bubbles: true }));
            const codeInfoBefore = pre.dataset.codeInfo;
            if (codeInfoBefore !== 'plaintext') throw new Error('The code language change was not applied before eviction');

            const tableScroller = section.querySelector('.markdown-table-scroll');
            const table = tableScroller.querySelector('table');
            tableScroller.style.width = '120px';
            tableScroller.style.overflowX = 'auto';
            table.style.width = '760px';
            table.style.minWidth = '760px';
            pre.style.width = '120px';
            pre.style.overflowX = 'auto';
            pre.style.whiteSpace = 'pre';
            void tableScroller.offsetWidth;
            tableScroller.scrollLeft = 37;
            pre.scrollLeft = 29;
            const before = { tableScroll: tableScroller.scrollLeft, codeScroll: pre.scrollLeft,
              codeInfo: pre.dataset.codeInfo, checked: checkbox.checked, detailsOpen: detailsOpenBefore };
            if (before.tableScroll <= 0 || before.codeScroll <= 0) {
              throw new Error('The GFM fixture did not create horizontal scroll state: ' + JSON.stringify(before));
            }

            virtualizer.observer?.disconnect();
            virtualizer.setHoldAll(false);
            record.inRange = false;
            record.pinned = false;
            if (!await virtualizer._virtualize(record)) throw new Error('GFM page was not evicted');
            if (!record.virtual || section.querySelector('input,select,button,table,pre')) {
              throw new Error('Eviction retained rich interactive GFM content');
            }
            await virtualizer._restore(record);
            const restoredCheckbox = section.querySelector('input[type="checkbox"]');
            const restoredSelect = section.querySelector('select.code-language-select');
            const restoredPre = restoredSelect.closest('pre');
            const restoredTableScroller = section.querySelector('.markdown-table-scroll');
            const restoredDetails = [...section.querySelectorAll('details')].map((disclosure) => disclosure.open);
            const restoredSpoiler = section.querySelector('.markdown-spoiler');
            const restored = { checked: restoredCheckbox.checked, disabled: restoredCheckbox.disabled,
              codeInfo: restoredPre.dataset.codeInfo, selectedLanguage: restoredSelect.value,
              tableScroll: restoredTableScroller.scrollLeft, codeScroll: restoredPre.scrollLeft,
              copyButton: Boolean(restoredPre.querySelector('.code-copy-button')), detailsOpen: restoredDetails,
              spoilerRevealed: restoredSpoiler.classList.contains('revealed'),
              spoilerExpanded: restoredSpoiler.getAttribute('aria-expanded') };
            if (restored.checked !== before.checked || restored.disabled !== checkboxState.disabled
                || restored.codeInfo !== before.codeInfo || restored.selectedLanguage !== before.codeInfo
                || restored.tableScroll !== before.tableScroll || restored.codeScroll !== before.codeScroll
                || !restored.copyButton || JSON.stringify(restored.detailsOpen) !== JSON.stringify(before.detailsOpen)
                || !restored.spoilerRevealed || restored.spoilerExpanded !== 'true') {
              throw new Error('GFM state changed across virtualize/restore: ' + JSON.stringify({ before, restored }));
            }
            const keyboardToggle = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
            restoredSpoiler.dispatchEvent(keyboardToggle);
            if (!keyboardToggle.defaultPrevented || restoredSpoiler.classList.contains('revealed')
                || restoredSpoiler.getAttribute('aria-expanded') !== 'false') {
              throw new Error('The restored spoiler did not respond to Enter');
            }
            restoredSpoiler.click();
            if (!restoredSpoiler.classList.contains('revealed')
                || restoredSpoiler.getAttribute('aria-expanded') !== 'true') {
              throw new Error('The restored spoiler did not respond to click');
            }
            restoredSelect.value = 'javascript';
            restoredSelect.dispatchEvent(new Event('change', { bubbles: true }));
            if (restoredPre.dataset.codeInfo !== 'javascript') {
              throw new Error('The restored code language selector lost its change listener');
            }

            const CompressionStreamConstructor = window.CompressionStream;
            window.CompressionStream = class FailedCompressionStream {
              constructor() { throw new Error('Injected GFM compression failure'); }
            };
            let fallbackVirtualized = false;
            try { fallbackVirtualized = await virtualizer._virtualize(record); }
            finally { window.CompressionStream = CompressionStreamConstructor; }
            if (!fallbackVirtualized || !record.compressionFailed || !record.sourceFallback || !record.virtual) {
              throw new Error('A safe task/code/table page did not degrade to its bounded source shell');
            }
            await virtualizer._restore(record);
            const sourceFallbackText = section.querySelector('pre.reader-page-source-fallback')?.textContent || '';
            const expectedSource = source.slice(record.sourceStart, record.sourceEnd);
            if (!record.sourceFallbackVisible || sourceFallbackText !== expectedSource) {
              throw new Error('The GFM low-memory fallback did not show the exact source range: ' + JSON.stringify({
                visible: record.sourceFallbackVisible, actualLength: sourceFallbackText.length,
                expectedLength: expectedSource.length, sourceStart: record.sourceStart, sourceEnd: record.sourceEnd,
                sourceLength: record.sourceLength, actualHead: sourceFallbackText.slice(0, 80),
                expectedHead: expectedSource.slice(0, 80),
              }));
            }
            record.inRange = false;
            if (!await virtualizer._virtualize(record) || !record.virtual || record.sourceFallbackVisible) {
              throw new Error('Scrolling out did not release the plain source fallback to its shell');
            }
            if (await virtualizer._virtualize(record)) {
              throw new Error('A compression-failed GFM page retried compression while shell-virtualized');
            }
            if (!await virtualizer.restorePageIndex(record.index)) {
              throw new Error('The GFM source fallback did not restore after scrolling back');
            }
            if (section.querySelector('pre.reader-page-source-fallback')?.textContent !== expectedSource) {
              throw new Error('The restored GFM fallback changed its exact Markdown source');
            }

            for (const [tag, sourceStart] of [['button', 100], ['summary', 200], ['video', 300]]) {
              const unsupported = document.createElement('section');
              unsupported.className = 'large-markdown-section';
              unsupported.dataset.sourceStart = String(sourceStart);
              unsupported.dataset.sourceEnd = String(sourceStart + 10);
              unsupported.dataset.sourceLength = '10';
              unsupported.append(document.createElement(tag));
              elements.markdownOutput.append(unsupported);
              if (virtualizer.register(unsupported)) {
                throw new Error('An unsupported ' + tag + ' page became eligible');
              }
              unsupported.remove();
            }
            const stats = virtualizer.getStats();
            virtualizer.dispose();
            readerPageVirtualizer = null;
            await store.dispose();
            clearTimeout(timeout);
            resolve({ before, restored, fallbackVirtualized, compressionFailed: record.compressionFailed,
              sourceFallbackChars: sourceFallbackText.length, stats });
          } catch (error) { clearTimeout(timeout); reject(error); }
        }, { once: true });
        reader.showDocument('', 'reader-gfm-virtualizer.md', 'reader-gfm-virtualizer-id', '', false,
          { documentStore: store, sourceReadComplete: true, documentNeedsContext: false });
      })`);
      assert.ok(gfmState.stats.pages > 0 && gfmState.fallbackVirtualized,
        'the GFM state fixture was compressed into a virtual page and exercised the source fallback');
      safeLog('log', `Focused GFM virtualizer state round-trip passed: ${JSON.stringify(gfmState)}`);
      app.quit();
      return;
    }
    if (process.env.MV_READER_WINDOW_ONLY === '1') {
      const windowResult = await evaluate(window, `new Promise(async (resolve, reject) => {
        const { ReaderPageVirtualizer } = window.MarkdownVisionReaderPageVirtualizer;
        const shell = document.createElement('div');
        shell.style.cssText = 'position:fixed;left:-10000px;top:0;width:640px;height:300px;overflow:auto';
        const root = document.createElement('article');
        root.className = 'markdown-body';
        shell.append(root);
        document.body.append(shell);
        const pages = [];
        for (let index = 0; index < 12; index += 1) {
          const section = document.createElement('section');
          section.className = 'large-markdown-section';
          section.dataset.sourceLength = '1200';
          section.dataset.sourceStart = String(index * 1200);
          section.dataset.sourceEnd = String((index + 1) * 1200);
          const heading = document.createElement('h2');
          heading.id = 'window-page-' + index;
          heading.textContent = 'Window page ' + index;
          const paragraph = document.createElement('p');
          paragraph.textContent = 'window test content '.repeat(60);
          section.append(heading, paragraph);
          root.append(section);
          pages.push(section);
        }
        const virtualizer = new ReaderPageVirtualizer(root, {
          scrollRoot: shell, maxResidentPages: 100, maxResidentEstimatedBytes: 16 * 1024 * 1024,
          windowActivationHeight: 500, windowMaxHeight: 4000,
          windowSpacerHeight: 500, windowMaxSections: 4,
        });
        try {
          pages.forEach((section) => virtualizer.register(section));
          virtualizer.markComplete();
          const waitFor = async (condition, label) => {
            const deadline = Date.now() + 5000;
            while (!condition() && Date.now() < deadline) await new Promise(requestAnimationFrame);
            if (!condition()) throw new Error('Timed out waiting for ' + label);
          };
          await waitFor(() => virtualizer.windowed && !virtualizer.windowTransitioning
            && !pages[0].hasAttribute('data-reader-outside-window'),
            'the initial Reader page to remain mounted');
          const initialVisible = pages[0].getBoundingClientRect().bottom > shell.getBoundingClientRect().top;
          if (!initialVisible) throw new Error('Window activation hid the opening page');

          const firstPageIndex = Array.prototype.indexOf.call(root.childNodes, pages[0]);
          const lastPageIndex = Array.prototype.indexOf.call(root.childNodes, pages.at(-1));
          let forwardRebases = 0;
          while (virtualizer.windowEndSection < pages.length && forwardRebases < 12) {
            const previousEnd = virtualizer.windowEndSection;
            shell.scrollTop = shell.scrollHeight;
            await __act(shell.dispatchEvent(new Event('scroll')));
            await waitFor(() => virtualizer.windowEndSection > previousEnd, 'forward scroll-window rebase');
            await waitFor(() => !virtualizer.windowTransitioning, 'forward rebase completion');
            forwardRebases += 1;
          }
          if (virtualizer.windowEndSection < pages.length) throw new Error('Forward scrolling did not reach the final page');
          let backwardRebases = 0;
          while (virtualizer.windowStartSection > 0 && backwardRebases < 12) {
            const previousStart = virtualizer.windowStartSection;
            shell.scrollTop = 0;
            await __act(shell.dispatchEvent(new Event('scroll')));
            await waitFor(() => virtualizer.windowStartSection < previousStart, 'backward scroll-window rebase');
            await waitFor(() => !virtualizer.windowTransitioning, 'backward rebase completion');
            backwardRebases += 1;
          }
          if (virtualizer.windowStartSection > 0) throw new Error('Backward scrolling did not return to the opening page');
          if (!await virtualizer.mountPageRange(lastPageIndex, lastPageIndex, { alignPage: lastPageIndex })) {
            throw new Error('Could not mount the final Reader page');
          }
          const shellRect = shell.getBoundingClientRect();
          const lastRect = pages.at(-1).getBoundingClientRect();
          if (pages.at(-1).hasAttribute('data-reader-outside-window')
              || lastRect.bottom <= shellRect.top || lastRect.top >= shellRect.bottom) {
            throw new Error('Mounting the final page did not make it visible');
          }

          const midPageIndex = Array.prototype.indexOf.call(root.childNodes, pages[6]);
          const oldWindow = virtualizer._applyWindow.bind(virtualizer);
          const midVisitsBefore = virtualizer.windowSectionVisits;
          const midTransition = oldWindow(midPageIndex, midPageIndex, midPageIndex, { alignPage: midPageIndex });
          await midTransition;
          const midVisits = virtualizer.windowSectionVisits - midVisitsBefore;
          const finalVisitsBefore = virtualizer.windowSectionVisits;
          const finalTransition = oldWindow(lastPageIndex, lastPageIndex, lastPageIndex, { alignPage: lastPageIndex });
          await finalTransition;
          const finalVisits = virtualizer.windowSectionVisits - finalVisitsBefore;
          if (midVisits > virtualizer.windowMaxSections * 2 || finalVisits > virtualizer.windowMaxSections * 2) {
            throw new Error('A window rebase visited sections outside the old/new windows: ' + JSON.stringify({
              midVisits, finalVisits, windowMaxSections: virtualizer.windowMaxSections,
            }));
          }
          const concurrentMid = oldWindow(midPageIndex, midPageIndex, midPageIndex, { alignPage: midPageIndex });
          const concurrentFinal = oldWindow(lastPageIndex, lastPageIndex, lastPageIndex, { alignPage: lastPageIndex });
          await Promise.all([concurrentMid, concurrentFinal]);
          const finalVisible = pages.at(-1).getBoundingClientRect();
          const finalShell = shell.getBoundingClientRect();
          if (virtualizer.windowStart > lastPageIndex || virtualizer.windowEnd < lastPageIndex
              || finalVisible.bottom <= finalShell.top || finalVisible.top >= finalShell.bottom) {
            throw new Error('A stale window transition overrode the latest target');
          }

          const outsidePage = pages[0];
          if (!await virtualizer.revealAnchor('window-page-0')) throw new Error('An off-window heading did not remount');
          if (outsidePage.hasAttribute('data-reader-outside-window')) throw new Error('The linked heading remained hidden');

          const removedHandlers = [];
          const originalRemoveEventListener = shell.removeEventListener.bind(shell);
          shell.removeEventListener = (type, listener, options) => {
            if (type === 'scroll' && listener === virtualizer.scrollHandler) removedHandlers.push(listener);
            return originalRemoveEventListener(type, listener, options);
          };
          virtualizer.dispose();
          shell.removeEventListener = originalRemoveEventListener;
          if (removedHandlers.length !== 1 || root.classList.contains('reader-windowed')
              || root.style.getPropertyValue('--reader-window-top-spacer')
              || root.style.getPropertyValue('--reader-window-bottom-spacer')
              || pages.some((section) => section.hasAttribute('data-reader-outside-window'))) {
            throw new Error('Dispose left Reader window state or listeners behind');
          }
          const scaleRoot = document.createElement('article');
          shell.append(scaleRoot);
          const scalePageCount = 30000;
          const scaleResidentCount = 25;
          const scaleVirtualizer = new ReaderPageVirtualizer(scaleRoot, {
            maxResidentPages: 24, maxResidentEstimatedBytes: Number.MAX_SAFE_INTEGER,
            edgePages: 0, tailPages: 0,
          });
          scaleVirtualizer.complete = true;
          const scaleFragment = document.createDocumentFragment();
          const scaleRecords = [];
          for (let index = 0; index < scalePageCount; index += 1) {
            const section = document.createElement('section');
            section.className = 'large-markdown-section';
            if (index >= scalePageCount - 2) {
              const paragraph = document.createElement('p');
              paragraph.textContent = 'Pin target ' + index;
              section.append(paragraph);
            }
            scaleFragment.append(section);
            const virtual = index < scalePageCount - scaleResidentCount;
            const record = {
              section, index, pageIndex: index, sourceStart: index * 16, sourceEnd: (index + 1) * 16,
              sourceLength: 16, sourceBacked: false, estimatedResidentBytes: 64, estimatedHeight: 32,
              payload: virtual ? new Uint8Array([1]) : null, inRange: false, wasSeen: false,
              lastSeen: index + 1, pinned: false, virtual, pending: null, restore: null,
              anchors: [], accessibility: { headingTag: '', headingId: '', label: '' },
            };
            scaleRecords.push(record);
            if (!virtual) {
              scaleVirtualizer.residentRecords.add(record);
              scaleVirtualizer.residentEstimatedBytes += record.estimatedResidentBytes;
            }
            scaleVirtualizer.byNode.set(section, record);
            scaleVirtualizer.records.push(record);
          }
          scaleRoot.append(scaleFragment);
          scaleVirtualizer._trim();
          const trimDeadline = Date.now() + 5000;
          while (scaleVirtualizer.trimTask && Date.now() < trimDeadline) await new Promise(resolve => setTimeout(resolve, 0));
          const trimScans = scaleVirtualizer.trimRecordsVisited;
          if (scaleVirtualizer.residentRecords.size !== 24 || trimScans !== scaleResidentCount
              || scaleRecords[scalePageCount - scaleResidentCount].virtual !== true) {
            throw new Error('Reader trim work grew with virtual page count instead of resident pages: ' + JSON.stringify({
              pageCount: scalePageCount, residentPages: scaleVirtualizer.residentRecords.size,
              trimScans, firstEvicted: scaleRecords[scalePageCount - scaleResidentCount].virtual,
            }));
          }
          scaleVirtualizer.setHoldAll(true);
          const pinFirst = scaleRecords.at(-2);
          const pinLast = scaleRecords.at(-1);
          scaleVirtualizer.pinNodes(pinFirst.section.querySelector('p').firstChild, pinLast.section.querySelector('p').firstChild);
          const pinProtected = scaleVirtualizer.searchPinnedRecords.size === 2
            && scaleVirtualizer._isPinned(pinFirst) && scaleVirtualizer._isPinned(pinLast);
          scaleVirtualizer.releasePins();
          if (!pinProtected || scaleVirtualizer.searchPinnedRecords.size !== 0) {
            throw new Error('Search pinning did not remain limited to the match endpoint pages');
          }
          scaleVirtualizer.dispose();
          scaleRoot.remove();
          resolve({ sections: pages.length, initialVisible, finalVisible: true, latestTransitionWon: true,
            anchorRemounted: true, disposedCleanly: true, forwardRebases, backwardRebases,
            windowVisits: { mid: midVisits, final: finalVisits },
            trimScale: { pageCount: scalePageCount, residentCount: scaleResidentCount, recordsVisited: trimScans },
            searchPins: 2, firstPageIndex });
        } catch (error) {
          virtualizer.dispose();
          reject(error);
        } finally {
          shell.remove();
        }
      })`);
      assert.equal(windowResult.initialVisible, true);
      assert.equal(windowResult.finalVisible, true);
      assert.equal(windowResult.latestTransitionWon, true);
      assert.equal(windowResult.anchorRemounted, true);
      assert.equal(windowResult.disposedCleanly, true);
      assert.ok(windowResult.forwardRebases > 0);
      assert.ok(windowResult.backwardRebases > 0);
      assert.ok(windowResult.trimScale.recordsVisited <= windowResult.trimScale.residentCount);
      assert.ok(windowResult.windowVisits.mid <= 8 && windowResult.windowVisits.final <= 8);
      safeLog('log', `Focused Reader scroll-window check passed (${windowResult.sections} pages).`);
      app.quit();
      return;
    }
    if (process.env.MV_READER_PAGE_VIRTUALIZER_ONLY === '1') {
      const virtualizedReader = await evaluate(window, `new Promise((resolve, reject) => {
        const reader = window.markdownVisionReader;
        const paragraph = 'compressible reader page text '.repeat(2500);
        const source = Array.from({ length: 72 }, (_, index) =>
          '## Virtual page ' + index + '\\n\\n'
          + (index === 0 ? '[Go to page 51](#virtual-page-51)\\n\\n' : '')
          + 'PAGE-MARKER-' + String(index).padStart(2, '0') + ' ' + paragraph + ' [page link](#virtual-page-51)'
        ).join('\\n\\n');
        const store = { length: source.length, revision: 0, canEdit: true, needsDocumentContext: false,
          ready: Promise.resolve(), async readTextRange(start, end) { return source.slice(start, end); },
          async replaceRange() { throw new Error('The page virtualization fixture does not edit source'); },
          async dispose() {} };
        const timeout = setTimeout(() => reject(new Error('Reader page virtualization check timed out')), 45000);
        document.addEventListener('markdownvision:largefirstbatch', () => {
          if (!readerPageVirtualizer) throw new Error('The Reader virtualizer was not available at first content');
          readerPageVirtualizer.setHoldAll(true);
        }, { once: true });
        document.addEventListener('markdownvision:largedocumentrenderfailed', (event) => {
          clearTimeout(timeout); reject(new Error(event.detail?.message || 'Reader page rendering failed'));
        }, { once: true });
        document.addEventListener('markdownvision:largedocumentrendered', async () => {
          try {
            const initial = readerPageVirtualizer.getStats();
            if (initial.peakResidentPages < initial.residentPages
                || initial.peakResidentEstimatedBytes < initial.residentEstimatedBytes) {
              throw new Error('Reader residency high-water marks do not cover the current resident set');
            }
            const footerRoot = document.createElement('article');
            document.body.append(footerRoot);
            const FooterVirtualizer = window.MarkdownVisionReaderPageVirtualizer.ReaderPageVirtualizer;
            const footerVirtualizer = new FooterVirtualizer(footerRoot, { windowMaxHeight: 1000000 });
            for (let index = 0; index < 3; index++) {
              const section = document.createElement('section');
              section.className = 'large-markdown-section';
              section.dataset.sourceLength = '10';
              section.textContent = 'Page ' + index;
              footerRoot.append(section);
              footerVirtualizer.register(section);
            }
            const footer = document.createElement('section');
            footer.className = 'footnotes';
            footer.textContent = 'Footnote text';
            footerRoot.append(footer);
            await footerVirtualizer._applyWindow(0);
            if (!await footerVirtualizer.mountPageRange(2, 3)) {
              throw new Error('A Find checkpoint crossing the final page and resident footnote footer could not mount');
            }
            footerVirtualizer.dispose();
            footerRoot.remove();
            if (initial.pages < 20) throw new Error('The fixture did not produce enough reader pages: ' + JSON.stringify(initial));
            if (initial.virtualPages !== 0 || !readerPageVirtualizer.holdAll) {
              throw new Error('The early-Find check did not begin before the first page eviction: ' + JSON.stringify(initial));
            }
            // The 256 KiB stream setting can yield fewer than the default
            // 24-page cache limit for this fixture. Tighten the test cache so
            // eviction remains exercised without coupling it to page count.
            readerPageVirtualizer.maxResidentPages = Math.min(readerPageVirtualizer.maxResidentPages, 8);
            const search = document.querySelector('#searchInput');
            search.value = 'PAGE-MARKER-51';
            search.dispatchEvent(new Event('input', { bubbles: true }));
            const searchWait = Date.now() + 15000;
            while ((searchMatchCount !== 1 || document.querySelector('#searchCount')?.getAttribute('aria-busy') === 'true')
                && Date.now() < searchWait) {
              await new Promise((resolve) => setTimeout(resolve, 30));
            }
            if (searchMatchCount !== 1) throw new Error('Early Find did not count the exact virtualized-page result');
            if (readerPageVirtualizer.holdAll) throw new Error('Early Find left page eviction permanently held');
            let evicted = readerPageVirtualizer.getStats();
            const evictionDeadline = Date.now() + 5000;
            while ((!evicted.virtualPages || evicted.compressedBytes <= 0) && Date.now() < evictionDeadline) {
              await new Promise((resolve) => setTimeout(resolve, 30));
              evicted = readerPageVirtualizer.getStats();
            }
            if (!evicted.virtualPages || evicted.compressedBytes <= 0) throw new Error('Find did not keep the reader page cache bounded: ' + JSON.stringify(evicted));
            const accessibleRecord = readerPageVirtualizer.records.find((record) => record.virtual);
            if (!accessibleRecord?.section.getAttribute('aria-label')
                || accessibleRecord.section.getAttribute('role') !== 'group') {
              throw new Error('An evicted reader shell has no accessible label');
            }
            if (accessibleRecord.accessibility.headingTag
                && !accessibleRecord.section.querySelector('.reader-virtual-heading')) {
              throw new Error('An evicted reader shell did not preserve its heading outline entry');
            }
            setActiveSearchMatch(0, { scroll: false });
            const active = [...CSS.highlights.get('markdown-search-active')][0];
            if (active?.toString() !== 'PAGE-MARKER-51') throw new Error('Find did not highlight the exact restored match');
            search.value = 'compressible';
            search.dispatchEvent(new Event('input', { bubbles: true }));
            const denseWait = Date.now() + 15000;
            while ((searchMatchCount !== 180000 || document.querySelector('#searchCount')?.getAttribute('aria-busy') === 'true')
                && Date.now() < denseWait) await new Promise((resolve) => setTimeout(resolve, 30));
            if (searchMatchCount !== 180000) throw new Error('Virtual Find did not count all repeated results: ' + searchMatchCount);
            const activeRangeSourceStart = () => {
              const range = [...CSS.highlights.get('markdown-search-active')][0];
              return Number(range?.startContainer?.parentElement?.closest('.large-markdown-section')?.dataset.sourceStart);
            };
            const activeTargets = [];
            for (const index of [0, 90000, 179999]) {
              setActiveSearchMatch(index, { scroll: false });
              const expectedMinimum = index === 0 ? 0 : source.length * (index === 90000 ? 0.4 : 0.9);
              const targetWait = Date.now() + 5000;
              let sourceStart = activeRangeSourceStart();
              while ((activeSearchMatchIndex !== index || !Number.isFinite(sourceStart) || sourceStart < expectedMinimum
                  || (index === 0 && sourceStart !== 0)) && Date.now() < targetWait) {
                await new Promise((resolve) => setTimeout(resolve, 20));
                sourceStart = activeRangeSourceStart();
              }
              activeTargets.push({ index: activeSearchMatchIndex, sourceStart });
            }
            if (activeTargets[0].sourceStart !== 0
                || activeTargets[1].sourceStart < source.length * 0.4
                || activeTargets[2].sourceStart < source.length * 0.9) {
              throw new Error('Dense Find navigation did not remount first/middle/last pages: ' + JSON.stringify(activeTargets));
            }
            search.value = '';
            search.dispatchEvent(new Event('input', { bubbles: true }));
            const reevictWait = Date.now() + 15000;
            while (!readerPageVirtualizer.getStats().virtualPages && Date.now() < reevictWait) {
              await new Promise((resolve) => setTimeout(resolve, 30));
            }
            const targetRecord = readerPageVirtualizer.anchors.get('virtual-page-51');
            if (!targetRecord) throw new Error('The page registry did not index the heading anchor');
            targetRecord.inRange = false;
            if (!targetRecord.virtual) await readerPageVirtualizer._virtualize(targetRecord);
            const targetEvictionWait = Date.now() + 5000;
            while (!targetRecord.virtual && Date.now() < targetEvictionWait) await new Promise((resolve) => setTimeout(resolve, 20));
            const targetEvicted = targetRecord.virtual;
            if (!targetEvicted && !targetRecord.virtual) throw new Error('The target heading page could not be evicted for the link test: '
              + JSON.stringify({ index: targetRecord.index, sourceLength: targetRecord.sourceLength,
                pending: targetRecord.pending, inRange: targetRecord.inRange, held: readerPageVirtualizer.holdAll,
                paused: readerPageVirtualizer._isPaused(), pinned: readerPageVirtualizer._isPinned(targetRecord),
                connected: document.querySelector('#markdownOutput').contains(targetRecord.section) }));
            const fragmentLink = document.querySelector('#markdownOutput a[href="#virtual-page-51"]');
            if (!fragmentLink) throw new Error('The fixture is missing its local heading link');
            const originalRevealAnchor = readerPageVirtualizer.revealAnchor.bind(readerPageVirtualizer);
            let revealAnchorCalls = 0;
            readerPageVirtualizer.revealAnchor = (id) => { revealAnchorCalls += 1; return originalRevealAnchor(id); };
            fragmentLink.click();
            const anchorWait = Date.now() + 5000;
            while ((targetRecord.virtual || !document.querySelector('#markdownOutput #virtual-page-51')?.textContent)
                && Date.now() < anchorWait) {
              await new Promise((resolve) => setTimeout(resolve, 20));
            }
            const clickRevealCalls = revealAnchorCalls;
            const target = document.querySelector('#markdownOutput #virtual-page-51');
            readerPageVirtualizer.revealAnchor = originalRevealAnchor;
            if (!target || target.textContent !== 'Virtual page 51') {
              throw new Error('Fragment remount failed: ' + JSON.stringify({ hasAnchor: readerPageVirtualizer.anchors.has('virtual-page-51'),
                link: fragmentLink.getAttribute('href'), revealAnchorCalls: clickRevealCalls,
                stats: readerPageVirtualizer.getStats(), targetText: target?.textContent }));
            }
            const restoreFailureRecord = readerPageVirtualizer.records[Math.floor(readerPageVirtualizer.records.length * 0.58)];
            if (!restoreFailureRecord) throw new Error('The fixture lacks a page for restore-failure recovery');
            const expectedRestoreSource = source.slice(restoreFailureRecord.sourceStart, restoreFailureRecord.sourceEnd);
            restoreFailureRecord.inRange = false;
            restoreFailureRecord.pinned = false;
            if (!restoreFailureRecord.virtual) await readerPageVirtualizer._virtualize(restoreFailureRecord);
            if (!restoreFailureRecord.virtual) throw new Error('Could not prepare a virtual page for the restore-failure check');
            const originalDecompressionDescriptor = Object.getOwnPropertyDescriptor(window, 'DecompressionStream');
            const originalRestoreFailure = readerPageVirtualizer.onRestoreFailure;
            const originalVirtualizerError = readerPageVirtualizer.onError;
            let restoreFailureCalls = 0;
            let restoreFailureWasCaught = false;
            readerPageVirtualizer.onRestoreFailure = (...args) => {
              restoreFailureCalls += 1;
              return originalRestoreFailure(...args);
            };
            readerPageVirtualizer.onError = () => {};
            Object.defineProperty(window, 'DecompressionStream', { configurable: true, writable: true,
              value: class InjectedDecompressionFailure { constructor() { throw new Error('Injected page decompression failure'); } } });
            try {
              await readerPageVirtualizer._restore(restoreFailureRecord);
            } catch { restoreFailureWasCaught = true; }
            finally {
              if (originalDecompressionDescriptor) Object.defineProperty(window, 'DecompressionStream', originalDecompressionDescriptor);
              else delete window.DecompressionStream;
              readerPageVirtualizer.onRestoreFailure = originalRestoreFailure;
              readerPageVirtualizer.onError = originalVirtualizerError;
            }
            if (!restoreFailureWasCaught || restoreFailureRecord.virtual || !restoreFailureRecord.restoreFailed
                || restoreFailureRecord.section.dataset.readerRestoreFailed !== 'true'
                || restoreFailureRecord.section.querySelector('pre.reader-page-source-fallback')?.textContent !== expectedRestoreSource) {
              throw new Error('A decompression failure did not recover the page from stored Markdown: ' + JSON.stringify({
                restoreFailureWasCaught, virtual: restoreFailureRecord.virtual, restoreFailed: restoreFailureRecord.restoreFailed,
                fallback: restoreFailureRecord.section.textContent.slice(0, 100),
              }));
            }
            restoreFailureRecord.inRange = true;
            readerPageVirtualizer._observe([{ target: restoreFailureRecord.section, isIntersecting: true }]);
            if (restoreFailureCalls !== 1) throw new Error('An intersecting fallback page retried decompression automatically');
            restoreFailureRecord.inRange = false;
            const observerRestoreRecord = readerPageVirtualizer.records[Math.floor(readerPageVirtualizer.records.length * 0.72)];
            if (!observerRestoreRecord) throw new Error('The fixture lacks a page for observer restore handling');
            observerRestoreRecord.inRange = false;
            observerRestoreRecord.pinned = false;
            if (!observerRestoreRecord.virtual && !await readerPageVirtualizer._virtualize(observerRestoreRecord)) {
              throw new Error('Could not prepare a virtual page for the observer restore check');
            }
            const observerExpectedSource = source.slice(observerRestoreRecord.sourceStart, observerRestoreRecord.sourceEnd);
            let unhandledRestoreRejections = 0;
            const captureUnhandledRestore = (event) => {
              unhandledRestoreRejections += 1;
              event.preventDefault();
            };
            window.addEventListener('unhandledrejection', captureUnhandledRestore);
            Object.defineProperty(window, 'DecompressionStream', { configurable: true, writable: true,
              value: class InjectedObserverDecompressionFailure { constructor() { throw new Error('Injected observer decompression failure'); } } });
            try {
              readerPageVirtualizer._observe([{ target: observerRestoreRecord.section, isIntersecting: true }]);
              const observerRestoreDeadline = Date.now() + 5000;
              while (!observerRestoreRecord.restoreFailed && Date.now() < observerRestoreDeadline) {
                await new Promise((resolve) => setTimeout(resolve, 10));
              }
              await new Promise((resolve) => setTimeout(resolve, 0));
            } finally {
              window.removeEventListener('unhandledrejection', captureUnhandledRestore);
              if (originalDecompressionDescriptor) Object.defineProperty(window, 'DecompressionStream', originalDecompressionDescriptor);
              else delete window.DecompressionStream;
            }
            if (!observerRestoreRecord.restoreFailed || observerRestoreRecord.virtual
                || observerRestoreRecord.section.dataset.readerRestoreFailed !== 'true'
                || observerRestoreRecord.section.querySelector('pre.reader-page-source-fallback')?.textContent !== observerExpectedSource
                || unhandledRestoreRejections !== 0) {
              throw new Error('An observer-triggered restore failure was not recovered without an unhandled rejection: '
                + JSON.stringify({ restoreFailed: observerRestoreRecord.restoreFailed, virtual: observerRestoreRecord.virtual,
                  unhandledRestoreRejections, fallback: observerRestoreRecord.section.textContent.slice(0, 100) }));
            }
            const compressionFailureRecord = readerPageVirtualizer.records.find((record) => !record.virtual
              && !record.pending && !record.restoreFailed && !record.sourceBacked && record.sourceStart === 0);
            if (!compressionFailureRecord) throw new Error('The fixture lacks its resident first page for compression-failure handling');
            compressionFailureRecord.inRange = false;
            compressionFailureRecord.pinned = false;
            const compressionFallbackSource = source.slice(compressionFailureRecord.sourceStart,
              compressionFailureRecord.sourceEnd);
            const residentBeforeCompressionFailure = readerPageVirtualizer.getStats().residentEstimatedBytes;
            const richPageWeight = compressionFailureRecord.residentWeightBytes;
            const originalCompressionDescriptor = Object.getOwnPropertyDescriptor(window, 'CompressionStream');
            const originalVirtualizerErrorForCompression = readerPageVirtualizer.onError;
            let compressionAttempts = 0;
            readerPageVirtualizer.onError = () => {};
            Object.defineProperty(window, 'CompressionStream', { configurable: true, writable: true,
              value: class InjectedCompressionFailure { constructor() {
                compressionAttempts += 1;
                throw new Error('Injected page compression failure');
              } } });
            try {
              if (!await readerPageVirtualizer._virtualize(compressionFailureRecord)) {
                throw new Error('An exact bounded source page did not fall back after compression failed');
              }
              const fallbackShell = compressionFailureRecord.section;
              if (!compressionFailureRecord.compressionFailed || !compressionFailureRecord.sourceFallback
                  || !compressionFailureRecord.virtual || fallbackShell.dataset.readerSourceFallback !== 'true'
                  || !fallbackShell.getAttribute('aria-label')?.includes('Markdown source')) {
                throw new Error('The low-memory source shell is missing its state or accessible label');
              }
              const headingId = compressionFailureRecord.accessibility.headingId;
              if (headingId && !fallbackShell.querySelector('#' + CSS.escape(headingId))) {
                throw new Error('The low-memory shell did not preserve its heading fragment anchor');
              }
              const afterShell = readerPageVirtualizer.getStats();
              if (afterShell.residentEstimatedBytes > residentBeforeCompressionFailure - richPageWeight + 64) {
                throw new Error('The source shell did not release the failed rich DOM resident weight: '
                  + JSON.stringify({ residentBeforeCompressionFailure, richPageWeight, afterShell }));
              }
              const detachedSearchPage = await readerPageVirtualizer.getSearchPageContent(compressionFailureRecord.pageIndex);
              if (detachedSearchPage.querySelector('pre.reader-page-source-fallback')?.textContent !== compressionFallbackSource) {
                throw new Error('Find could not read the exact source from a virtual low-memory page');
              }
              await readerPageVirtualizer._restore(compressionFailureRecord);
              const visibleFallback = fallbackShell.querySelector('.reader-page-memory-fallback');
              const sourceView = visibleFallback?.querySelector('pre.reader-page-source-fallback');
              if (!compressionFailureRecord.sourceFallbackVisible || sourceView?.textContent !== compressionFallbackSource
                  || !visibleFallback.getAttribute('aria-label')?.includes('Markdown source')
                  || visibleFallback.querySelector('.reader-virtual-heading')) {
                throw new Error('The visible low-memory page did not preserve exact raw Markdown without duplicating its heading');
              }
              const visibleWeight = compressionFailureRecord.residentWeightBytes;
              if (visibleWeight >= richPageWeight || readerPageVirtualizer.getStats().residentEstimatedBytes
                  > residentBeforeCompressionFailure - richPageWeight + visibleWeight + 64) {
                throw new Error('The plain-source fallback retained the original rich-DOM resident weight');
              }
              if (headingId && !visibleFallback.querySelector('#' + CSS.escape(headingId))) {
                throw new Error('The visible raw-source fallback lost its heading fragment anchor');
              }
              if (!await readerPageVirtualizer._virtualize(compressionFailureRecord)) {
                throw new Error('The visible source fallback could not return to its bounded shell');
              }
              if (compressionFailureRecord.sourceFallbackVisible || !compressionFailureRecord.virtual
                  || compressionAttempts !== 1) {
                throw new Error('Scrolling the fallback out did not restore its shell without retrying compression');
              }
              if (await readerPageVirtualizer._virtualize(compressionFailureRecord) || compressionAttempts !== 1) {
                throw new Error('A quarantined source fallback retried rich-page compression');
              }
              await readerPageVirtualizer.revealAnchor(headingId);
              if (!compressionFailureRecord.sourceFallbackVisible
                  || compressionFailureRecord.section.querySelector('pre.reader-page-source-fallback')?.textContent
                    !== compressionFallbackSource) {
                throw new Error('Fragment navigation did not restore the source-backed fallback page');
              }
              const fallbackFindNeedle = compressionFallbackSource.match(/Virtual page \\d+/)?.[0]
                || compressionFallbackSource.match(/PAGE-MARKER-\\d+/)?.[0];
              if (!fallbackFindNeedle) throw new Error('The fallback source fixture has no unique Find marker');
              const fallbackSearch = document.querySelector('#searchInput');
              fallbackSearch.value = fallbackFindNeedle;
              fallbackSearch.dispatchEvent(new Event('input', { bubbles: true }));
              const fallbackFindDeadline = Date.now() + 10000;
              while ((searchMatchCount !== 1 || document.querySelector('#searchCount')?.getAttribute('aria-busy') === 'true')
                  && Date.now() < fallbackFindDeadline) {
                await new Promise((resolve) => setTimeout(resolve, 20));
              }
              if (searchMatchCount !== 1) throw new Error('Find did not count the marker in the raw-Markdown fallback');
              setActiveSearchMatch(0, { scroll: false });
              const fallbackActiveHighlightText = () => [...(window.CSS?.highlights?.get('markdown-search-active') || [])][0]?.toString();
              const fallbackNavigationDeadline = Date.now() + 5000;
              while (fallbackActiveHighlightText() !== fallbackFindNeedle
                  && Date.now() < fallbackNavigationDeadline) {
                await new Promise((resolve) => setTimeout(resolve, 20));
              }
              if (fallbackActiveHighlightText() !== fallbackFindNeedle) {
                throw new Error('Find navigation did not restore and highlight the exact fallback source marker: '
                  + JSON.stringify({ fallbackFindNeedle, searchMatchCount, activeSearchMatchIndex,
                    activeText: fallbackActiveHighlightText(),
                    fallbackVisible: compressionFailureRecord.sourceFallbackVisible,
                    sourceText: compressionFailureRecord.section.querySelector('pre.reader-page-source-fallback')?.textContent.slice(0, 80),
                    searchCountText: document.querySelector('#searchCount')?.textContent }));
              }
              compressionFailureRecord.pinned = false;
              clearTimeout(compressionFailureRecord.pinTimer);
              compressionFailureRecord.pinTimer = null;
            } finally {
              if (originalCompressionDescriptor) Object.defineProperty(window, 'CompressionStream', originalCompressionDescriptor);
              else delete window.CompressionStream;
              readerPageVirtualizer.onError = originalVirtualizerErrorForCompression;
            }
            if (!compressionFailureRecord.compressionFailed || compressionAttempts !== 1) {
              throw new Error('The source-backed fallback did not quarantine its failed rich-page compression');
            }
            const runPinnedCompressionFailure = async (record, pinPage, unpinPage, label) => {
              record.inRange = false;
              record.pinned = false;
              const beforeHtml = record.section.innerHTML;
              const priorCompression = Object.getOwnPropertyDescriptor(window, 'CompressionStream');
              const priorValidation = readerPageVirtualizer.validateSourceFallback;
              const priorError = readerPageVirtualizer.onError;
              let attempts = 0;
              let validationStarted;
              const started = new Promise((resolve) => { validationStarted = resolve; });
              let resumeValidation;
              readerPageVirtualizer.validateSourceFallback = async () => {
                validationStarted();
                await new Promise((resolve) => { resumeValidation = resolve; });
                return true;
              };
              readerPageVirtualizer.onError = () => {};
              Object.defineProperty(window, 'CompressionStream', { configurable: true, writable: true,
                value: class InjectedPinnedCompressionFailure { constructor() {
                  attempts += 1;
                  throw new Error('Injected compression failure during ' + label);
                } } });
              try {
                const task = readerPageVirtualizer._virtualize(record);
                await started;
                pinPage(record);
                resumeValidation();
                const virtualized = await task;
                unpinPage(record);
                if (virtualized || record.virtual || record.sourceFallback || record.section.innerHTML !== beforeHtml
                    || attempts !== 1) {
                  throw new Error('The compression-failed ' + label + ' page was replaced: '
                    + JSON.stringify({ virtualized, virtual: record.virtual, sourceFallback: record.sourceFallback,
                      attempts, htmlPreserved: record.section.innerHTML === beforeHtml }));
                }
              } finally {
                unpinPage(record);
                readerPageVirtualizer.validateSourceFallback = priorValidation;
                readerPageVirtualizer.onError = priorError;
                if (priorCompression) Object.defineProperty(window, 'CompressionStream', priorCompression);
                else delete window.CompressionStream;
              }
            };
            readerPageVirtualizer.releasePins();
            const pinCandidates = readerPageVirtualizer.records.filter((record) => record !== compressionFailureRecord
              && !record.virtual && !record.pending && !record.restoreFailed && !record.sourceBacked && !record.compressionFailed);
            if (pinCandidates.length < 2) throw new Error('The fixture lacks resident pages for async pin checks');
            const focusedFailureRecord = pinCandidates[0];
            await runPinnedCompressionFailure(focusedFailureRecord, (record) => {
              const focusTarget = record.section.querySelector('p');
              if (!focusTarget) throw new Error('The focus-race page has no paragraph');
              focusTarget.tabIndex = 0;
              focusTarget.focus();
            }, (record) => {
              const focusTarget = record.section.querySelector('p');
              focusTarget?.blur();
              focusTarget?.removeAttribute('tabindex');
              document.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
            }, 'focus-pinned');
            const selectedFailureRecord = pinCandidates[1];
            await runPinnedCompressionFailure(selectedFailureRecord, (record) => {
              const text = record.section.querySelector('p')?.firstChild;
              if (!text || text.nodeType !== Node.TEXT_NODE) throw new Error('The selection-race page has no source text');
              const range = document.createRange();
              range.setStart(text, 0);
              range.setEnd(text, Math.min(8, text.length));
              const selection = window.getSelection();
              selection.removeAllRanges();
              selection.addRange(range);
              document.dispatchEvent(new Event('selectionchange'));
            }, () => {
              window.getSelection()?.removeAllRanges();
              document.dispatchEvent(new Event('selectionchange'));
            }, 'selection-pinned');
            const staleRecord = readerPageVirtualizer.records.find((record) => !record.virtual
              && !record.pending && !record.restoreFailed && !record.sourceBacked && !record.compressionFailed
              && record !== focusedFailureRecord && record !== selectedFailureRecord);
            if (!staleRecord) throw new Error('The fixture lacks a page for stale source-range recovery');
            staleRecord.inRange = false;
            staleRecord.pinned = false;
            const staleBeforeHtml = staleRecord.section.innerHTML;
            const originalRangeReader = store.readTextRange.bind(store);
            const staleCompressionDescriptor = Object.getOwnPropertyDescriptor(window, 'CompressionStream');
            const staleVirtualizerError = readerPageVirtualizer.onError;
            const originalRevision = store.revision;
            let rangeReadStarted;
            const rangeStarted = new Promise((resolve) => { rangeReadStarted = resolve; });
            let finishStaleRange;
            store.readTextRange = async (start, end) => {
              rangeReadStarted();
              await new Promise((resolve) => { finishStaleRange = resolve; });
              return source.slice(start, end);
            };
            readerPageVirtualizer.onError = () => {};
            Object.defineProperty(window, 'CompressionStream', { configurable: true, writable: true,
              value: class InjectedStaleRangeCompressionFailure { constructor() {
                throw new Error('Injected compression failure before stale source read');
              } } });
            try {
              const staleTask = readerPageVirtualizer._virtualize(staleRecord);
              await rangeStarted;
              store.revision = originalRevision + 1;
              finishStaleRange();
              const staleFallbackApplied = await staleTask;
              if (staleFallbackApplied || staleRecord.virtual || staleRecord.sourceFallback
                  || staleRecord.section.innerHTML !== staleBeforeHtml) {
                throw new Error('A stale source-range read replaced the rich page: '
                  + JSON.stringify({ staleFallbackApplied, virtual: staleRecord.virtual,
                    sourceFallback: staleRecord.sourceFallback, htmlPreserved: staleRecord.section.innerHTML === staleBeforeHtml }));
              }
            } finally {
              store.revision = originalRevision;
              store.readTextRange = originalRangeReader;
              readerPageVirtualizer.onError = staleVirtualizerError;
              if (staleCompressionDescriptor) Object.defineProperty(window, 'CompressionStream', staleCompressionDescriptor);
              else delete window.CompressionStream;
            }
            const assertFallbackRefused = async (record, prepare, cleanup, label) => {
              record.inRange = false;
              record.pinned = false;
              const beforeHtml = record.section.innerHTML;
              const previousCompression = Object.getOwnPropertyDescriptor(window, 'CompressionStream');
              const previousError = readerPageVirtualizer.onError;
              let attempts = 0;
              readerPageVirtualizer.onError = () => {};
              prepare();
              Object.defineProperty(window, 'CompressionStream', { configurable: true, writable: true,
                value: class InjectedIneligibleCompressionFailure { constructor() {
                  attempts += 1;
                  throw new Error('Injected compression failure for ' + label);
                } } });
              try {
                const replaced = await readerPageVirtualizer._virtualize(record);
                if (replaced || record.virtual || record.sourceFallback || attempts !== 1) {
                  throw new Error('An ' + label + ' page was incorrectly replaced after compression failed: '
                    + JSON.stringify({ replaced, virtual: record.virtual, sourceFallback: record.sourceFallback,
                      attempts, sourceLength: record.sourceLength, maxPageChars: readerPageVirtualizer.maxPageChars,
                      rangeLength: record.sourceEnd - record.sourceStart,
                      interactive: Boolean(record.section.querySelector('button,input,select,textarea')),
                      inRange: record.inRange, pinned: record.pinned, isPinned: readerPageVirtualizer._isPinned(record),
                      held: readerPageVirtualizer.holdAll, paused: readerPageVirtualizer._isPaused(),
                      connected: readerPageVirtualizer.root.contains(record.section) }));
                }
              } finally {
                cleanup();
                readerPageVirtualizer.onError = previousError;
                if (previousCompression) Object.defineProperty(window, 'CompressionStream', previousCompression);
                else delete window.CompressionStream;
              }
              if (record.section.innerHTML !== beforeHtml) throw new Error('The ' + label + ' page DOM changed');
            };
            const unboundedRecord = readerPageVirtualizer.records.find((record) => !record.virtual
              && !record.pending && !record.restoreFailed && !record.sourceBacked && !record.compressionFailed
              && record !== staleRecord && record !== focusedFailureRecord && record !== selectedFailureRecord);
            if (!unboundedRecord) throw new Error('The fixture lacks a page for an unbounded-range failure check');
            const unboundedBounds = [unboundedRecord.sourceEnd, unboundedRecord.sourceLength];
            await assertFallbackRefused(unboundedRecord, () => {
              unboundedRecord.sourceEnd = unboundedRecord.sourceStart + readerPageVirtualizer.maxPageChars + 1;
              unboundedRecord.sourceLength = readerPageVirtualizer.maxPageChars + 1;
            }, () => {
              [unboundedRecord.sourceEnd, unboundedRecord.sourceLength] = unboundedBounds;
            }, 'unbounded');
            const interactiveRecord = readerPageVirtualizer.records.find((record) => !record.virtual
              && !record.pending && !record.restoreFailed && !record.sourceBacked && !record.compressionFailed
              && record !== staleRecord && record !== focusedFailureRecord && record !== selectedFailureRecord
              && record !== unboundedRecord);
            if (!interactiveRecord) throw new Error('The fixture lacks a page for an interactive-content failure check');
            let injectedInteractive = null;
            await assertFallbackRefused(interactiveRecord, () => {
              injectedInteractive = document.createElement('button');
              injectedInteractive.type = 'button';
              injectedInteractive.textContent = 'interactive sentinel';
              interactiveRecord.section.append(injectedInteractive);
            }, () => injectedInteractive?.remove(), 'interactive');
            const focusRecord = readerPageVirtualizer.records[Math.floor(readerPageVirtualizer.records.length * 0.9)];
            if (!focusRecord) throw new Error('The fixture lacks a page for the keyboard-focus check');
            focusRecord.inRange = false;
            if (!focusRecord.virtual) await readerPageVirtualizer._virtualize(focusRecord);
            await readerPageVirtualizer._restore(focusRecord);
            focusRecord.inRange = false;
            const focusedLink = focusRecord.section.querySelector('a[href="#virtual-page-51"]');
            if (!focusedLink) throw new Error('Could not prepare a link for the keyboard-focus check');
            focusedLink.focus();
            if (!readerPageVirtualizer._isPinned(focusRecord) || await readerPageVirtualizer._virtualize(focusRecord)) {
              throw new Error('The virtualizer removed a page containing keyboard focus');
            }
            focusedLink.blur();
            document.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
            if (readerPageVirtualizer._isPinned(focusRecord) || !await readerPageVirtualizer._virtualize(focusRecord)) {
              throw new Error('A page remained pinned after keyboard focus left it');
            }
            const oldLimits = {
              maxResidentPages: readerPageVirtualizer.maxResidentPages,
              maxResidentEstimatedBytes: readerPageVirtualizer.maxResidentEstimatedBytes,
              edgePages: readerPageVirtualizer.edgePages,
              tailPages: readerPageVirtualizer.tailPages,
            };
            const selectionRecords = readerPageVirtualizer.records.slice(15, 18);
            if (selectionRecords.length !== 3) throw new Error('The fixture lacks three consecutive selectable pages');
            readerPageVirtualizer.maxResidentPages = 4;
            readerPageVirtualizer.edgePages = 0;
            readerPageVirtualizer.tailPages = 0;
            readerPageVirtualizer.setHoldAll(true);
            for (const record of selectionRecords) {
              record.inRange = false;
              await readerPageVirtualizer._restore(record);
            }
            const selectionStart = selectionRecords[0].section.querySelector('p')?.firstChild;
            const selectionEnd = selectionRecords[2].section.querySelector('p')?.firstChild;
            if (!selectionStart || !selectionEnd || selectionStart.nodeType !== Node.TEXT_NODE
                || selectionEnd.nodeType !== Node.TEXT_NODE) throw new Error('Could not prepare a cross-page text selection');
            const selection = window.getSelection();
            selection.removeAllRanges();
            const range = document.createRange();
            range.setStart(selectionStart, 0);
            range.setEnd(selectionEnd, selectionEnd.length);
            selection.addRange(range);
            document.dispatchEvent(new Event('selectionchange'));
            const selectedTextBeforeTrim = selection.toString();
            readerPageVirtualizer.setHoldAll(false);
            const selectionWait = Date.now() + 10000;
            const unrelatedRecords = readerPageVirtualizer.records.slice(1, 15);
            while (!unrelatedRecords.some((record) => record.virtual) && Date.now() < selectionWait) {
              await new Promise((resolve) => setTimeout(resolve, 25));
            }
            if (!unrelatedRecords.some((record) => record.virtual)) throw new Error('The selection test did not trigger page trimming');
            const selectedPagesEvicted = selectionRecords.map((record) => record.virtual);
            const selectedTextAfterTrim = selection.toString();
            if (selectedPagesEvicted.some(Boolean) || selectedTextAfterTrim !== selectedTextBeforeTrim) {
              throw new Error('Trimming changed a selection spanning three pages: ' + JSON.stringify({
                selectedPagesEvicted, beforeLength: selectedTextBeforeTrim.length, afterLength: selectedTextAfterTrim.length,
              }));
            }
            selection.removeAllRanges();
            document.dispatchEvent(new Event('selectionchange'));
            readerPageVirtualizer._scheduleTrim();
            const collapseWait = Date.now() + 10000;
            while (!selectionRecords.some((record) => record.virtual) && Date.now() < collapseWait) {
              await new Promise((resolve) => setTimeout(resolve, 25));
            }
            if (!selectionRecords.some((record) => record.virtual)) throw new Error('Pages stayed pinned after the selection was collapsed');
            readerPageVirtualizer.maxResidentPages = oldLimits.maxResidentPages;
            readerPageVirtualizer.maxResidentEstimatedBytes = oldLimits.maxResidentEstimatedBytes;
            readerPageVirtualizer.edgePages = oldLimits.edgePages;
            readerPageVirtualizer.tailPages = oldLimits.tailPages;
            const restored = readerPageVirtualizer.getStats();
            readerPageVirtualizer.maxResidentPages = 1000;
            const ineligibleEstimatedBytes = [...readerPageVirtualizer.residentRecords]
              .filter((record) => record.restoreFailed || record.compressionFailed)
              .reduce((total, record) => total + record.estimatedResidentBytes, 0);
            readerPageVirtualizer.maxResidentEstimatedBytes = Math.max(400000, ineligibleEstimatedBytes + 1);
            readerPageVirtualizer.edgePages = 0;
            readerPageVirtualizer.tailPages = 0;
            readerPageVirtualizer.releasePins();
            // Keep the weighted-budget check deterministic: pages actually in
            // the viewport remain protected and may exceed an artificial test
            // budget. The focus/selection tests above already cover that rule.
            readerPageVirtualizer.observer?.disconnect();
            for (const record of readerPageVirtualizer.records) record.inRange = false;
            readerPageVirtualizer._scheduleTrim();
            const weightedWait = Date.now() + 15000;
            let weighted = readerPageVirtualizer.getStats();
            while (weighted.residentEstimatedBytes > readerPageVirtualizer.maxResidentEstimatedBytes
                && Date.now() < weightedWait) {
              await new Promise((resolve) => setTimeout(resolve, 25));
              weighted = readerPageVirtualizer.getStats();
            }
            if (weighted.residentEstimatedBytes > readerPageVirtualizer.maxResidentEstimatedBytes) {
              const residentBlockers = [...readerPageVirtualizer.residentRecords].map((record) => ({
                index: record.index, bytes: record.estimatedResidentBytes, inRange: record.inRange,
                pinned: readerPageVirtualizer._isPinned(record), restoreFailed: record.restoreFailed,
                pending: record.pending, edge: record.index < readerPageVirtualizer.edgePages,
                tail: record.index >= readerPageVirtualizer.records.length - readerPageVirtualizer.tailPages,
              }));
              throw new Error('The byte-weighted budget did not trim eligible pages: ' + JSON.stringify({ weighted,
                residentBlockers, complete: readerPageVirtualizer.complete, held: readerPageVirtualizer.holdAll,
                paused: readerPageVirtualizer.paused }));
            }
            if (weighted.residentPages >= readerPageVirtualizer.maxResidentPages) {
              throw new Error('The byte-weighted test unexpectedly reached its page-count limit: ' + JSON.stringify(weighted));
            }
            readerPageVirtualizer.setHoldAll(true);
            const sourceSection = document.createElement('section');
            sourceSection.className = 'large-markdown-section large-source-block-page';
            sourceSection.dataset.sourceStart = '2000000';
            sourceSection.dataset.sourceEnd = '2000030';
            sourceSection.dataset.sourceLength = '30';
            const sourcePre = document.createElement('pre');
            sourcePre.className = 'reader-page-source-fallback large-source-block-fragment';
            sourcePre.textContent = 'unformatted large source block';
            sourceSection.append(sourcePre);
            elements.markdownOutput.append(sourceSection);
            if (!readerPageVirtualizer.register(sourceSection)) {
              throw new Error('A streamed source block was ineligible for Reader virtualization');
            }
            const sourceRecord = readerPageVirtualizer.byNode.get(sourceSection);
            sourceRecord.inRange = false;
            sourceRecord.pinned = false;
            readerPageVirtualizer.setHoldAll(false);
            if (!await readerPageVirtualizer._virtualize(sourceRecord)) {
              throw new Error('A streamed source block did not compress');
            }
            readerPageVirtualizer.setHoldAll(true);
            if (!await readerPageVirtualizer.restorePageIndex(sourceRecord.index)) {
              throw new Error('A streamed source block did not restore');
            }
            const sourceFallbackRestored = sourceRecord.section
              .querySelector('pre.reader-page-source-fallback')?.textContent || '';
            if (sourceFallbackRestored !== 'unformatted large source block') {
              throw new Error('The restored source fallback changed its text');
            }
            readerPageVirtualizer.maxResidentPages = oldLimits.maxResidentPages;
            readerPageVirtualizer.maxResidentEstimatedBytes = oldLimits.maxResidentEstimatedBytes;
            readerPageVirtualizer.edgePages = oldLimits.edgePages;
            readerPageVirtualizer.tailPages = oldLimits.tailPages;
            clearTimeout(timeout);
            readerPageVirtualizer.dispose();
            readerPageVirtualizer = null;
            resolve({ initial, evicted, restored, revealAnchorCalls: clickRevealCalls, denseTargets: activeTargets,
              selectedTextLength: selectedTextBeforeTrim.length, selectedPagesEvicted,
              weighted,
              sourceFallbackVirtualized: true,
              restoreFallbackSourceChars: restoreFailureRecord.section.querySelector('pre.reader-page-source-fallback')?.textContent.length || 0 });
          } catch (error) { clearTimeout(timeout); reject(error); }
        }, { once: true });
        reader.showDocument('', 'reader-page-virtualizer.md', 'reader-page-virtualizer-id', '', false,
          { documentStore: store });
      })`);
      assert.ok(virtualizedReader.initial.pages >= 20);
      assert.ok(virtualizedReader.evicted.virtualPages > 0);
      assert.ok(virtualizedReader.evicted.compressedBytes > 0);
      assert.equal(virtualizedReader.restored.virtualPages > 0, true,
        'restoring a fragment page leaves the rest of the document evicted');
      assert.equal(virtualizedReader.revealAnchorCalls, 1, 'a reader fragment link restores its evicted destination');
      assert.equal(virtualizedReader.sourceFallbackVirtualized, true,
        'oversized source fallback pages compress and restore through the Reader virtualizer');
      assert.ok(virtualizedReader.weighted.residentEstimatedBytes
        <= virtualizedReader.weighted.maxResidentEstimatedBytes,
      'Reader residency stays within the estimated byte budget when the page-count limit is nonbinding');
      safeLog('log', `Focused reader page virtualization check passed (${virtualizedReader.evicted.virtualPages} pages compressed).`);
      const oversizedPlainSearch = await evaluate(window, `new Promise(async (resolve, reject) => {
        const reader = window.markdownVisionReader;
        const boundary = 32 * 1024;
        const needle = 'CROSSPAGEBOUNDARYTOKEN';
        const split = 7;
        const source = 'x'.repeat(boundary - split) + needle + 'z'.repeat(boundary * 40);
        const timeout = setTimeout(() => reject(new Error('Oversized prose Find check timed out')), 45000);
        document.addEventListener('markdownvision:largedocumentrenderfailed', (event) => {
          clearTimeout(timeout); reject(new Error(event.detail?.message || 'Oversized prose rendering failed'));
        }, { once: true });
        document.addEventListener('markdownvision:largedocumentrendered', async () => {
          try {
            const virtualizer = readerPageVirtualizer;
            if (!virtualizer || virtualizer.records.length < 8) throw new Error('The long prose was not split into virtualized reader pages');
            const first = virtualizer.records[0].section.querySelector('.large-paragraph-fragment')?.textContent || '';
            const second = virtualizer.records[1].section.querySelector('.large-paragraph-fragment')?.textContent || '';
            if (!first.endsWith(needle.slice(0, split)) || !second.startsWith(needle.slice(split))) {
              throw new Error('The fixture did not place the Find token across the page edge: ' + JSON.stringify({ firstTail: first.slice(-20), secondHead: second.slice(0, 20) }));
            }
            virtualizer.observer?.disconnect();
            virtualizer.setHoldAll(false);
            for (const record of virtualizer.records.slice(0, 2)) {
              record.inRange = false;
              record.pinned = false;
              if (!await virtualizer._virtualize(record)) throw new Error('Could not virtualize the cross-page Find fragments');
            }
            if (!virtualizer.records[0].virtual || !virtualizer.records[1].virtual) {
              throw new Error('The Find fixture did not begin with both boundary pages evicted');
            }
            const originalRestorePageIndex = virtualizer.restorePageIndex.bind(virtualizer);
            let explicitRestoresDuringFind = 0;
            virtualizer.restorePageIndex = async (index) => {
              explicitRestoresDuringFind += 1;
              return originalRestorePageIndex(index);
            };
            const search = document.querySelector('#searchInput');
            search.value = needle;
            await __act(search.dispatchEvent(new Event('input', { bubbles: true })));
            const searchWait = Date.now() + 15000;
            while ((searchMatchCount !== 1 || document.querySelector('#searchCount')?.getAttribute('aria-busy') === 'true')
                && Date.now() < searchWait) await new Promise((resolve) => setTimeout(resolve, 25));
            if (searchMatchCount !== 1) throw new Error('Find did not match text across virtualized paragraph fragments: ' + searchMatchCount);
            const range = [...CSS.highlights.get('markdown-search-active')][0];
            if (range?.toString() !== needle) throw new Error('The cross-page match did not restore and highlight its exact text');
            const firstSection = range.startContainer.parentElement.closest('.large-markdown-section');
            const lastSection = range.endContainer.parentElement.closest('.large-markdown-section');
            if (firstSection === lastSection) throw new Error('The test match did not span two Reader pages');
            virtualizer.restorePageIndex = originalRestorePageIndex;
            if (explicitRestoresDuringFind > 2) {
              throw new Error('Find mounted unrelated pages instead of searching compressed page snapshots: ' + explicitRestoresDuringFind);
            }
            clearTimeout(timeout);
            resolve({ pages: virtualizer.records.length, matchCount: searchMatchCount,
              firstAndSecondWereVirtual: true, restoredAcrossPages: firstSection !== lastSection,
              explicitRestoresDuringFind });
          } catch (error) { clearTimeout(timeout); reject(error); }
        }, { once: true });
        await __act(reader.showDocument(source, 'oversized-plain-paragraph.md'));
      })`);
      assert.equal(oversizedPlainSearch.matchCount, 1,
        'Reader Find counts a match that spans two virtualized prose chunks');
      assert.equal(oversizedPlainSearch.restoredAcrossPages, true,
        'Reader Find restores and highlights the match across page shells');
      safeLog('log', `Direct large-source virtualization and cross-page Find passed (${oversizedPlainSearch.pages} pages).`);
      const oversizedCodeSearch = await evaluate(window, `new Promise(async (resolve, reject) => {
        const reader = window.markdownVisionReader;
        const pageChars = 256 * 1024;
        const opener = '~~~text\\n';
        const needle = 'CROSSCODEPAGEBOUNDARYTOKEN';
        const split = 7;
        // codeSections[1] and [2] are the second and third bounded code
        // pages, so place the marker at their shared source boundary.
        const body = 'x'.repeat(pageChars * 2 - split) + needle + 'z'.repeat(pageChars * 16);
        const source = opener + body + '\\n~~~\\n';
        const timeout = setTimeout(() => reject(new Error('Oversized code Find check timed out')), 45000);
        document.addEventListener('markdownvision:largedocumentrenderfailed', (event) => {
          clearTimeout(timeout); reject(new Error(event.detail?.message || 'Oversized code rendering failed'));
        }, { once: true });
        document.addEventListener('markdownvision:largedocumentrendered', async () => {
          try {
            const virtualizer = readerPageVirtualizer;
            if (!virtualizer || virtualizer.records.length < 8) throw new Error('The large code fence was not split into bounded reader pages');
            const codeSections = [...document.querySelectorAll('#markdownOutput > .large-markdown-section')]
              .filter((section) => section.querySelector('.large-code-fragment .large-code-segment'));
            const firstCodeSection = codeSections[1], secondCodeSection = codeSections[2];
            const firstRecord = virtualizer.byNode.get(firstCodeSection);
            const secondRecord = virtualizer.byNode.get(secondCodeSection);
            if (!firstRecord || !secondRecord) throw new Error('The fixture did not select two virtualizable code pages');
            const first = firstCodeSection.querySelector('.large-code-fragment .large-code-segment')?.textContent || '';
            const second = secondCodeSection.querySelector('.large-code-fragment .large-code-segment')?.textContent || '';
            if (!first.endsWith(needle.slice(0, split)) || !second.startsWith(needle.slice(split))) {
              throw new Error('The code fixture did not place Find text across its page edge: ' + JSON.stringify({
                firstLength: first.length, firstTail: first.slice(-40), secondHead: second.slice(0, 40),
                needle: needle.slice(0, split) + '|' + needle.slice(split),
                firstSource: [firstRecord.sourceStart, firstRecord.sourceEnd],
                secondSource: [secondRecord.sourceStart, secondRecord.sourceEnd],
              }));
            }
            if (!firstRecord.sourceBacked || !secondRecord.sourceBacked) {
              throw new Error('Large code pages are not marked for source-backed restoration');
            }
            virtualizer.observer?.disconnect();
            virtualizer.setHoldAll(false);
            for (const record of [firstRecord, secondRecord]) {
              record.inRange = false;
              record.pinned = false;
              if (!await virtualizer._virtualize(record)) throw new Error('Could not evict source-backed code pages');
            }
            if (virtualizer.getStats().compressedBytes !== 0) {
              throw new Error('Source-backed code virtualization retained compressed page copies');
            }
            const sourceBackedPages = virtualizer.getStats().sourceBackedVirtualPages;
            const search = document.querySelector('#searchInput');
            search.value = needle;
            await __act(search.dispatchEvent(new Event('input', { bubbles: true })));
            const searchWait = Date.now() + 15000;
            while ((searchMatchCount !== 1 || document.querySelector('#searchCount')?.getAttribute('aria-busy') === 'true')
                && Date.now() < searchWait) await new Promise((resolve) => setTimeout(resolve, 25));
            if (searchMatchCount !== 1) throw new Error('Find did not match across evicted code pages: ' + searchMatchCount);
            const range = [...CSS.highlights.get('markdown-search-active')][0];
            if (range?.toString() !== needle) throw new Error('The source-backed code pages did not restore an exact Find match');
            const firstSection = range.startContainer.parentElement.closest('.large-markdown-section');
            const lastSection = range.endContainer.parentElement.closest('.large-markdown-section');
            if (firstSection === lastSection) throw new Error('The code search match did not span two Reader pages');
            clearTimeout(timeout);
            resolve({ pages: virtualizer.records.length, matchCount: searchMatchCount,
              sourceBackedPages,
              restoredAcrossPages: true });
          } catch (error) {
            console.error('Oversized code Find diagnostic:', error?.stack || String(error));
            clearTimeout(timeout);
            resolve({ debugError: error?.stack || String(error) });
          }
        }, { once: true });
        try { await __act(reader.showDocument(source, 'oversized-code-fence.md')); }
        catch (error) { clearTimeout(timeout); resolve({ debugError: 'setup: ' + (error?.stack || String(error)) }); }
      })`);
      if (oversizedCodeSearch.debugError) throw new Error('Oversized code Find regression: ' + oversizedCodeSearch.debugError);
      assert.equal(oversizedCodeSearch.matchCount, 1,
        'Reader Find counts a match that spans two virtualized source-backed code pages');
      assert.equal(oversizedCodeSearch.restoredAcrossPages, true,
        'Reader Find restores and highlights streamed code across page shells');
      assert.ok(oversizedCodeSearch.sourceBackedPages > 0,
        'virtualized streamed code pages recover from source without compressed copies');
      safeLog('log', `Source-backed code virtualization and cross-page Find passed (${oversizedCodeSearch.pages} pages).`);
      const oversizedStoreRecovery = await evaluate(window, `new Promise((resolve, reject) => {
        const reader = window.markdownVisionReader;
        const source = ('plain safe prose remains available while loading. ').repeat(30000)
          + ' **unsupported inline formatting**\\n\\n# After oversized source block\\n';
        const store = { length: source.length, revision: 0, canEdit: true, needsDocumentContext: false,
          ready: Promise.resolve(), disposed: 0, async readTextRange(start, end) { return source.slice(start, end); },
          async replaceRange() { throw new Error('The recovery fixture does not edit source'); },
          async dispose() { this.disposed += 1; } };
        const OriginalWorker = window.Worker;
        let legacyStarts = 0;
        window.Worker = class extends OriginalWorker {
          postMessage(message, ...args) {
            if (message?.type === 'start') legacyStarts += 1;
            return super.postMessage(message, ...args);
          }
        };
        const timeout = setTimeout(() => { window.Worker = OriginalWorker; reject(new Error('Oversized source block render timed out')); }, 45000);
        document.addEventListener('markdownvision:largedocumentrenderfailed', (event) => {
          clearTimeout(timeout); window.Worker = OriginalWorker;
          reject(new Error(event.detail?.message || 'An oversized structured block stopped the whole reader'));
        }, { once: true });
        document.addEventListener('markdownvision:largedocumentrendered', async () => {
          try {
            const sections = [...document.querySelectorAll('#markdownOutput > .large-source-block-page')];
            const visibleText = [...document.querySelectorAll('#markdownOutput .large-paragraph-fragment, #markdownOutput .large-source-block-page pre')]
              .map((node) => node.textContent || '').join('');
            if (!sections.length || visibleText !== source.slice(0, source.indexOf('# After oversized source block'))) {
              const expected = source.slice(0, source.indexOf('# After oversized source block'));
              throw new Error('The oversized paragraph was not preserved exactly (' + visibleText.length + '/' + expected.length
                + '; tail ' + JSON.stringify(visibleText.slice(-100))
                + '; expected ' + JSON.stringify(expected.slice(-100))
                + '; sections ' + sections.length + '; virtualizer ' + JSON.stringify(readerPageVirtualizer?.getStats?.()) + ')');
            }
            if (sections.some((section, index) => index > 0
                && Number(section.dataset.sourceStart) !== Number(sections[index - 1].dataset.sourceEnd))) {
              throw new Error('Oversized source fallback page offsets are discontinuous');
            }
            if (![...document.querySelectorAll('#markdownOutput h1')].some((heading) => heading.textContent === 'After oversized source block')) {
              throw new Error('Markdown following the oversized source block was not rendered');
            }
            if (reader.getDocument()?.documentStore !== store || store.disposed !== 0) throw new Error('The source store was discarded after fallback rendering');
            if (reader.getDocument()?.partial === true || reader.getDocument()?.loading !== false) throw new Error('The document did not finish loading after fallback rendering');
            if (legacyStarts !== 0) throw new Error('The store-backed source was sent to the whole-document legacy parser');
            const search = document.querySelector('#searchInput');
            search.value = 'unsupported inline formatting';
            search.dispatchEvent(new Event('input', { bubbles: true }));
            const searchDeadline = Date.now() + 5000;
            while (searchMatchCount !== 1 && Date.now() < searchDeadline) {
              await new Promise((resolve) => setTimeout(resolve, 10));
            }
            const activeRange = [...(CSS.highlights.get('markdown-search-active') || [])][0];
            if (searchMatchCount !== 1 || activeRange?.toString() !== 'unsupported inline formatting') {
              throw new Error('Find did not navigate into the source-rendered oversized block');
            }
            clearTimeout(timeout);
            window.Worker = OriginalWorker;
            resolve({ visibleChars: visibleText.length,
              expectedFallbackChars: source.indexOf('# After oversized source block'), sourceChars: source.length,
              followingHeading: true, storeRetained: true, fallbackFind: true, legacyStarts });
          } catch (error) { clearTimeout(timeout); window.Worker = OriginalWorker; reject(error); }
        }, { once: true });
        document.addEventListener('markdownvision:largefirstbatch', () => {
          if (!readerPageVirtualizer) return;
          readerPageVirtualizer.enabled = false;
          readerPageVirtualizer.observer?.disconnect();
          readerPageVirtualizer.windowActivationHeight = Number.MAX_SAFE_INTEGER;
        }, { once: true });
        reader.showDocument('', 'oversized-store-recovery.md', 'oversized-store-recovery-id', '', false,
          { documentStore: store, loading: true });
      })`);
      assert.equal(oversizedStoreRecovery.storeRetained, true,
        'an unsupported oversized block leaves the source store available for recovery');
      assert.equal(oversizedStoreRecovery.visibleChars, oversizedStoreRecovery.expectedFallbackChars,
        'the oversized structured block remains completely visible across bounded pages');
      assert.equal(oversizedStoreRecovery.followingHeading, true,
        'normal Markdown after the oversized block continues to render');
      assert.equal(oversizedStoreRecovery.fallbackFind, true,
        'Reader Find can navigate to text in the source-rendered oversized block');
      assert.equal(oversizedStoreRecovery.legacyStarts, 0,
        'the store-backed recovery path never starts the unbounded parser');
      const oversizedDirectRecovery = await evaluate(window, `new Promise(async (resolve, reject) => {
        const reader = window.markdownVisionReader;
        const threshold = 16 * 1024 * 1024;
        const source = 'x'.repeat(threshold + 32) + ' **unsupported inline formatting**\\n\\n# After direct oversized source\\n';
        const OriginalWorker = window.Worker;
        let legacyStarts = 0;
        window.Worker = class extends OriginalWorker {
          postMessage(message, ...args) {
            if (message?.type === 'start') legacyStarts += 1;
            return super.postMessage(message, ...args);
          }
        };
        const timeout = setTimeout(() => { window.Worker = OriginalWorker; reject(new Error('Direct oversized source render timed out')); }, 60000);
        document.addEventListener('markdownvision:largedocumentrenderfailed', (event) => {
          clearTimeout(timeout); window.Worker = OriginalWorker;
          reject(new Error(event.detail?.message || 'The direct oversized source stopped rendering'));
        }, { once: true });
        document.addEventListener('markdownvision:largedocumentrendered', () => {
          try {
            const fallback = [...document.querySelectorAll('#markdownOutput .large-paragraph-fragment, #markdownOutput .large-source-block-page pre')]
              .map((node) => node.textContent || '').join('');
            if (fallback !== source.slice(0, source.indexOf('# After direct oversized source'))
                || ![...document.querySelectorAll('#markdownOutput h1')].some((heading) => heading.textContent === 'After direct oversized source')) {
              throw new Error('The direct source fallback or following Markdown was missing');
            }
            if (reader.getDocument()?.renderFailed || reader.getDocument()?.loading) throw new Error('The direct source remained in a failed state');
            if (legacyStarts !== 0) throw new Error('A large direct string was sent to the whole-document legacy parser');
            clearTimeout(timeout);
            window.Worker = OriginalWorker;
            resolve({ visibleChars: fallback.length, sourceChars: source.length, legacyStarts });
          } catch (error) { clearTimeout(timeout); window.Worker = OriginalWorker; reject(error); }
        }, { once: true });
        document.addEventListener('markdownvision:largefirstbatch', () => {
          if (!readerPageVirtualizer) return;
          readerPageVirtualizer.enabled = false;
          readerPageVirtualizer.observer?.disconnect();
          readerPageVirtualizer.windowActivationHeight = Number.MAX_SAFE_INTEGER;
        }, { once: true });
        await __act(reader.showDocument(source, 'oversized-direct-recovery.md'));
      })`);
      assert.equal(oversizedDirectRecovery.legacyStarts, 0,
        'direct inputs above the fallback bound do not enter the legacy full-source parser');
      assert.ok(oversizedDirectRecovery.visibleChars > 16 * 1024 * 1024,
        'the direct-string oversized source remains completely visible across bounded pages');
      safeLog('log', `Oversized-block continuation passed (store ${oversizedStoreRecovery.visibleChars} chars; direct ${oversizedDirectRecovery.visibleChars} chars).`);
      return;
    }
    if (process.env.MV_LARGE_TABLE_CELL_ONLY === '1') {
      await checkLargeMultilineTableCell(window);
      safeLog('log', 'Focused large multiline table-cell check passed.');
      return;
    }
    if (process.env.MV_LARGE_SOURCE_LIST_ONLY === '1') {
      await checkSourceListIndentIsScoped(window);
      safeLog('log', 'Focused large-source list-indentation check passed.');
      return;
    }
    if (process.env.MV_LARGE_SOURCE_QUOTE_ONLY === '1') {
      await checkLargeSourceQuoteToggle(window);
      safeLog('log', 'Focused large-source quote and formatting check passed.');
      return;
    }
    if (process.env.MV_EMPTY_ALERT_ONLY === '1') {
      const emptyAlert = await evaluate(window, `(async () => {
        const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
        const preview = document.querySelector('#editorPreview'), source = document.querySelector('#markdownSource');
        if (!document.body.classList.contains('is-editing')) await __act(toggle.click());
        await __act(document.querySelector('.editor-views [data-view="visual"]').click());
        await __act(toggle.click());
        await __act(reader.showDocument('', 'empty-alert.md')); await __act(toggle.click());
        await __act(document.querySelector('.editor-views [data-view="visual"]').click()); preview.focus();
        const range = document.createRange(), selection = window.getSelection();
        range.selectNodeContents(preview); range.collapse(true); selection.removeAllRanges(); selection.addRange(range);
        await __act(document.querySelector('[data-command="alert"]').click());
        const dialog = document.querySelector('#visualEditDialog'), opened = dialog.open;
        dialog.querySelector('form').requestSubmit();
        const focused = document.activeElement.matches('.markdown-alert [data-editable-list-link]');
        const activeBeforeType = { id: document.activeElement?.id, className: document.activeElement?.className,
          tagName: document.activeElement?.tagName };
        await __act(document.execCommand('insertText', false, 'hello'));
        return { opened, focused, activeBeforeType, source: source.value,
          alertHtml: preview.querySelector('.markdown-alert')?.outerHTML };
      })()`);
      safeLog('log', `Focused empty-alert state: ${JSON.stringify(emptyAlert)}`);
      assert.deepEqual({ opened: emptyAlert.opened, focused: emptyAlert.focused, source: emptyAlert.source },
        { opened: true, focused: true, source: '> [!NOTE]\n> hello' },
        'a new alert in an empty document can be typed into in Visual mode');
      return;
    }
    if (process.env.MV_MIXED_SURFACE_HISTORY_ONLY === '1') {
      const result = await evaluate(window, `(async () => {
        let stage = 'setup';
        try {
        const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
        const source = document.querySelector('#markdownSource'), preview = document.querySelector('#editorPreview');
        if (document.body.classList.contains('is-editing')) await __act(toggle.click());
        stage = 'open-document';
        await __act(reader.showDocument('alpha\\n\\nbeta\\n\\ngamma', 'mixed-surface-history.md'));
        await __act(toggle.click());
        await __act(document.querySelector('[data-view="source"]').click());

        stage = 'source-edit';
        const sourceStart = source.value.indexOf('alpha'), sourceReplacement = 'ALPHA';
        source.focus(); source.setSelectionRange(sourceStart, sourceStart + sourceReplacement.length);
        (await __act(source.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: sourceReplacement,
          bubbles: true, cancelable: true }))));
        source.setRangeText(sourceReplacement, sourceStart, sourceStart + sourceReplacement.length, 'end');
        await __act(source.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: sourceReplacement, bubbles: true })));
        const afterSourceEdit = source.value;

        stage = 'switch-visual';
        await __act(document.querySelector('[data-view="visual"]').click());
        stage = 'locate-visual-range';
        const textNode = [...preview.querySelectorAll('p')].map((p) => p.firstChild)
          .find((node) => node?.textContent === 'beta');
        if (!textNode) throw new Error('Could not locate the second Visual paragraph');
        const selection = window.getSelection(), range = document.createRange();
        range.setStart(textNode, 0); range.setEnd(textNode, textNode.length);
        selection.removeAllRanges(); selection.addRange(range);
        try { textNode.parentElement.focus(); } catch {}
        stage = 'visual-edit';
        (await __act(preview.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: 'BETA',
          bubbles: true, cancelable: true }))));
        range.deleteContents();
        const newText = document.createTextNode('BETA'); range.insertNode(newText);
        const caret = document.createRange(); caret.setStartAfter(newText); caret.collapse(true);
        selection.removeAllRanges(); selection.addRange(caret);
        await __act(newText.parentElement.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: 'BETA', bubbles: true })));
        const afterVisualEdit = source.value;

        stage = 'switch-source';
        await __act(document.querySelector('[data-view="source"]').click());
        stage = 'undo';
        const undoEvent = new InputEvent('beforeinput', { inputType: 'historyUndo', bubbles: true, cancelable: true });
        await __act(source.dispatchEvent(undoEvent));
        const afterVisualUndo = source.value;
        const sourceSurfaceAfterVisualUndo = { active: document.activeElement === source,
          view: document.querySelector('#editorPanes').dataset.view };
        stage = 'undo-source';
        await __act(document.querySelector('[data-command="undo"]').click());
        const afterSourceUndo = source.value;
        stage = 'redo-source';
        await __act(document.querySelector('[data-command="redo"]').click());
        const afterSourceRedo = source.value;
        stage = 'redo-visual';
        const redoEvent = new InputEvent('beforeinput', { inputType: 'historyRedo', bubbles: true, cancelable: true });
        await __act(source.dispatchEvent(redoEvent));
        const afterVisualRedo = source.value;
        const original = 'alpha\\n\\nbeta\\n\\ngamma';
        const afterSource = 'ALPHA\\n\\nbeta\\n\\ngamma';
        const afterVisual = 'ALPHA\\n\\nBETA\\n\\ngamma';
        stage = 'branch-undo-visual';
        await __act(document.querySelector('[data-view="visual"]').click());
        await __act(preview.dispatchEvent(new InputEvent('beforeinput', { inputType: 'historyUndo', bubbles: true, cancelable: true })));
        const beforeBranchSource = source.value;
        stage = 'branch-select-visual';
        const gammaNode = [...preview.querySelectorAll('p')].map((p) => p.firstChild)
          .find((node) => node?.textContent === 'gamma');
        if (!gammaNode) throw new Error('Could not locate gamma for Source Undo selection preservation');
        const gammaSelection = document.createRange(), visualSelection = window.getSelection();
        gammaSelection.setStart(gammaNode, 0); gammaSelection.setEnd(gammaNode, gammaNode.length);
        visualSelection.removeAllRanges(); visualSelection.addRange(gammaSelection);
        stage = 'branch-undo-source';
        await __act(preview.dispatchEvent(new InputEvent('beforeinput', { inputType: 'historyUndo', bubbles: true, cancelable: true })));
        const beforeBranch = source.value;
        const selectedAfterSourceUndo = window.getSelection().toString();
        stage = 'branch-source-edit';
        await __act(document.querySelector('[data-view="source"]').click());
        const gammaStart = source.value.indexOf('gamma');
        source.focus(); source.setSelectionRange(gammaStart, gammaStart + 5);
        (await __act(source.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: 'GAMMA',
          bubbles: true, cancelable: true }))));
        source.setRangeText('GAMMA', gammaStart, gammaStart + 5, 'end');
        await __act(source.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: 'GAMMA', bubbles: true })));
        const afterBranchEdit = source.value;
        stage = 'branch-redo';
        const branchRedo = new InputEvent('beforeinput', { inputType: 'historyRedo', bubbles: true, cancelable: true });
        await __act(source.dispatchEvent(branchRedo));
        const afterBranchRedo = source.value;
        const output = { afterSourceEdit, afterVisualEdit, afterVisualUndo, afterSourceUndo, afterSourceRedo,
          afterVisualRedo, beforeBranchSource, beforeBranch, afterBranchEdit, afterBranchRedo,
          selectedAfterSourceUndo,
          sourceSurfaceAfterVisualUndo,
          undoPrevented: undoEvent.defaultPrevented, redoPrevented: redoEvent.defaultPrevented,
          branchRedoPrevented: branchRedo.defaultPrevented,
          chronologicalUndo: afterVisualUndo === afterSource && afterSourceUndo === original,
          sourceRedoRestoresFirst: afterSourceRedo === afterSource,
          visualRedoRestoresLast: afterVisualRedo === afterVisual,
          visualEditUpdatesDraft: afterVisualEdit === afterVisual,
          redoRestoresBoth: afterVisualRedo === afterVisual,
          branchClearsBothRedos: afterBranchRedo === afterBranchEdit,
          originalLength: original.length };
        await __act(reader.showDocument('restored', 'mixed-surface-history.md'));
        await __act(toggle.click());
        return output;
        } catch (error) {
          return { error: String(error?.stack || error), stage,
            editing: document.body.classList.contains('is-editing'), view: document.querySelector('#editorPanes')?.dataset.view,
            source: document.querySelector('#markdownSource')?.value,
            paragraphs: [...document.querySelectorAll('#editorPreview p')].map((p) => p.textContent) };
        }
      })()`);
      safeLog('log', `Mixed-surface source history result: ${JSON.stringify(result)}`);
      if (result.error) throw new Error(`Mixed-surface history fixture failed at ${result.stage}: ${result.error}`);
      assert.equal(result.afterSourceEdit, 'ALPHA\n\nbeta\n\ngamma');
      assert.equal(result.afterVisualEdit, 'ALPHA\n\nBETA\n\ngamma');
      assert.equal(result.visualEditUpdatesDraft, true);
      assert.equal(result.undoPrevented, true);
      assert.equal(result.redoPrevented, true);
      assert.deepEqual(result.sourceSurfaceAfterVisualUndo, { active: true, view: 'source' },
        'Undoing Visual history from Source view should preserve the active surface');
      assert.equal(result.chronologicalUndo, true,
        `Undo must reverse the Visual edit before the older Source edit; got ${JSON.stringify(result)}`);
      assert.equal(result.sourceRedoRestoresFirst, true,
        `Source redo did not restore its place in the shared timeline: ${JSON.stringify(result)}`);
      assert.equal(result.visualRedoRestoresLast, true,
        `Visual redo did not restore its place in the shared timeline: ${JSON.stringify(result)}`);
      assert.equal(result.redoRestoresBoth, true,
        `Redo did not restore the two accepted edits: ${JSON.stringify(result)}`);
      assert.equal(result.beforeBranchSource, 'ALPHA\n\nbeta\n\ngamma');
      assert.equal(result.beforeBranch, 'alpha\n\nbeta\n\ngamma');
      assert.equal(result.selectedAfterSourceUndo, 'gamma',
        'Source history Undo from Visual mode refreshes the document and preserves the Visual selection');
      assert.equal(result.afterBranchEdit, 'alpha\n\nbeta\n\nGAMMA');
      assert.equal(result.branchRedoPrevented, true);
      assert.equal(result.branchClearsBothRedos, true,
        `A new Source edit after cross-surface undo must discard redo on both surfaces: ${JSON.stringify(result)}`);
      return;
    }
    if (process.env.MV_LOCALE_ONLY === '1') {
      await checkLocalizedInterface(window, indexFile);
      safeLog('log', 'Focused localized-interface check passed.');
      return;
    }
    // Run the large source-formatting regression without the full suite's cumulative document fixtures.
    if (process.env.MV_SOURCE_INLINE_ONLY === '1') {
      const sourceInlineResult = await evaluate(window, `(async () => {
        const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
        const plain = Array.from({ length: 6000 }, (_, index) => 'row-' + String(index).padStart(5, '0') + '-wide').join('\\n');
        const codeMarker = String.fromCharCode(96);
        await __act(reader.showDocument(plain, 'source-inline-large.md')); await __act(toggle.click());
        await __act(document.querySelector('.editor-views [data-view="source"]').click());
        const source = document.querySelector('#markdownSource');
        window.__originalStringMatchAll = String.prototype.matchAll;
        window.__largeInlineMatchAllCalls = 0;
        String.prototype.matchAll = function(...args) {
          const value = String(this);
          const stack = new Error().stack || '';
          if (value.length > 65536
              && (value.startsWith('row-00000') || value.startsWith('**row-00000-wide**')
                || (value.charCodeAt(0) === 96 && value.startsWith('row-00000', 1)))
              && stack.split('\\n')[2]?.includes('at sourceInlineToggle ')) {
            window.__largeInlineMatchAllCalls += 1;
            window.__largeInlineMatchAllStack = stack;
          }
          return window.__originalStringMatchAll.apply(this, args);
        };
        source.focus(); source.setSelectionRange(0, source.value.length);
        await __act(document.querySelector('[data-command="bold"]').click());
        const applied = source.value.startsWith('**row-00000-wide**\\n**row-00001-wide**')
          && source.value.endsWith('**row-05999-wide**');
        source.setSelectionRange(0, source.value.length);
        await __act(document.querySelector('[data-command="bold"]').click());
        const removed = source.value === plain;
        source.setSelectionRange(0, source.value.length);
        await __act(document.querySelector('[data-command="code"]').click());
        const codeApplied = source.value.startsWith(codeMarker + 'row-00000-wide' + codeMarker + '\\n'
          + codeMarker + 'row-00001-wide' + codeMarker) && source.value.endsWith(codeMarker + 'row-05999-wide' + codeMarker);
        source.setSelectionRange(0, source.value.length);
        await __act(document.querySelector('[data-command="code"]').click());
        const codeRemoved = source.value === plain;
        const matchAllCalls = window.__largeInlineMatchAllCalls;
        const matchAllStack = window.__largeInlineMatchAllStack || null;
        delete window.__largeInlineMatchAllStack;
        String.prototype.matchAll = window.__originalStringMatchAll;
        delete window.__originalStringMatchAll;
        await __act(document.querySelector('.editor-views [data-view="visual"]').click());
        await __act(toggle.click());
        return { applied, removed, codeApplied, codeRemoved, matchAllCalls, matchAllStack };
      })()`);
      assert.deepEqual(sourceInlineResult,
        { applied: true, removed: true, codeApplied: true, codeRemoved: true, matchAllCalls: 0, matchAllStack: null });
      safeLog('log', 'Focused large source inline-formatting check passed.');
      return;
    }
    await evaluate(window, `(async () => {
      await __act(window.markdownVisionReader.showDocument('# Find page coordinates', 'reader-find-pages.md'));
      const output = document.querySelector('#markdownOutput');
      output.replaceChildren();
      for (let page = 0; page < 4; page++) {
        const section = document.createElement('section');
        const heading = document.createElement('h2');
        heading.textContent = 'Page ' + page;
        const paragraph = document.createElement('p');
        paragraph.append('marker '.repeat(25_000));
        section.append(heading, paragraph);
        output.append(section);
      }
      const search = document.querySelector('#searchInput');
      search.value = 'marker';
      await __act(search.dispatchEvent(new Event('input', { bubbles: true })));
    })()`);
    await waitFor(window, 'searchMatchCount === 100000', 'reader Find counts all four pages');
    const remountedFindResult = await evaluate(window, `(async () => {
      const page = document.querySelector('#markdownOutput').children[2];
      setActiveSearchMatch(65000, { scroll: false });
      const original = page.querySelector('p');
      const oldText = original.firstChild;
      const replacement = original.cloneNode(true);
      original.replaceWith(replacement);
      setActiveSearchMatch(65000, { scroll: false });
      const range = [...CSS.highlights.get('markdown-search-active')][0];
      const result = { count: searchMatchCount, index: activeSearchMatchIndex, offset: range.startOffset,
        text: range.toString(), replacement: range.startContainer === replacement.firstChild && !oldText.isConnected };
      const search = document.querySelector('#searchInput');
      search.value = '';
      await __act(search.dispatchEvent(new Event('input', { bubbles: true })));
      return result;
    })()`);
    assert.deepEqual(remountedFindResult, { count: 100000, index: 65000, offset: 105000, text: 'marker', replacement: true },
      'a dense Find checkpoint can navigate into a replacement page without a second full scan');
    if (process.env.MV_READER_FIND_PAGES_ONLY === '1') {
      await evaluate(window, `(() => {
        const root = document.querySelector('#markdownOutput');
        const state = window.__readerFindProgress = { original: readerPageVirtualizer, held: false };
        readerPageVirtualizer = {
          async getSearchPageContent(pageIndex, { signal } = {}) {
            if (pageIndex === 1) {
              state.held = true;
              state.signal = signal;
              await new Promise((resolve) => { state.release = resolve; });
            }
            return root.childNodes[pageIndex];
          },
          pinPageIndex() { return null; }, releasePagePin() {}, releasePins() {}, pinNodes() {},
          async mountPageRange() { return true; },
        };
        document.querySelector('#searchInput').value = 'marker';
        clearSearchHighlights();
        void searchVirtualizedReader('marker', { scroll: false }, largeSearchGeneration);
      })()`);
      await waitFor(window, `window.__readerFindProgress.held && readerSearchPending && searchMatchCount > 0
        && readerSearchProgressPercent > 0 && readerSearchProgressPercent < 100
        && CSS.highlights.get('markdown-search-active')?.size === 1`,
      'virtualized Reader exposes an early result while the scan is held', 30000);
      await evaluate(window, 'setActiveSearchMatch(1, { scroll: false })');
      await waitFor(window, `activeSearchMatchIndex === 1
        && [...CSS.highlights.get('markdown-search-active')][0]?.startOffset === 7`,
      'virtualized Reader navigates known matches before the scan finishes', 30000);
      await evaluate(window, 'window.__readerFindProgress.release()');
      await waitFor(window, `!readerSearchPending && searchMatchCount === 100000`,
        'virtualized Reader completes the held scan', 30000);
      assert.equal(await evaluate(window, 'activeSearchMatchIndex'), 1,
        'finishing the scan preserves the result selected while it was running');
      await evaluate(window, `(() => {
        clearSearchHighlights();
        window.__readerFindProgress.held = false;
        void searchVirtualizedReader('marker', { scroll: false }, largeSearchGeneration);
      })()`);
      await waitFor(window, 'window.__readerFindProgress.held', 'second virtualized Reader scan reaches the held page');
      await evaluate(window, 'clearSearchHighlights()');
      assert.equal(await evaluate(window, 'window.__readerFindProgress.signal?.aborted'), true,
        'canceling Reader Find aborts the current page request');
      await evaluate(window, 'window.__readerFindProgress.release()');
      await evaluate(window, `(() => { clearSearchHighlights();
        readerPageVirtualizer = window.__readerFindProgress.original;
        delete window.__readerFindProgress;
      })()`);
      const canceledPage = await evaluate(window, `(async () => {
        const root = document.createElement('article');
        document.body.append(root);
        const section = document.createElement('section');
        section.className = 'large-markdown-section';
        section.dataset.sourceLength = '100';
        root.append(section);
        let started;
        const ready = new Promise((resolve) => { started = resolve; });
        let errors = 0;
        let fallbackRestores = 0;
        const Virtualizer = window.MarkdownVisionReaderPageVirtualizer.ReaderPageVirtualizer;
        const instance = new Virtualizer(root, { onError() { errors += 1; },
          readSourceBackedPage(record, { signal }) {
            started();
            return new Promise((resolve, reject) => signal.addEventListener('abort', () =>
              reject(new DOMException('Canceled', 'AbortError')), { once: true }));
          },
        });
        instance.register(section);
        const record = instance.byPageIndex.get(0);
        record.virtual = true;
        record.sourceBacked = true;
        instance._restore = async () => { fallbackRestores += 1; };
        const controller = new AbortController();
        const pending = instance.getSearchPageContent(0, { signal: controller.signal })
          .then(() => 'resolved', (error) => error.name);
        await ready;
        controller.abort();
        const error = await pending;
        instance.dispose();
        root.remove();
        return { error, errors, fallbackRestores };
      })()`);
      assert.deepEqual(canceledPage, { error: 'AbortError', errors: 0, fallbackRestores: 0 },
        'canceling a source-backed page does not trigger an error or start an obsolete fallback read');
      safeLog('log', 'Reader Find checkpoint replay after page replacement passed.');
      return;
    }
    if (process.env.MV_STREAMED_CODE_ONLY === '1') {
      const streamedCode = await evaluate(window, `new Promise((resolve, reject) => {
        const reader = window.markdownVisionReader;
        const fence = String.fromCharCode(96).repeat(3);
        const source = '# Before code\\n\\n' + fence + 'js\\n' + String.fromCodePoint(0x1f600).repeat(525_000)
          + '\\n' + fence + '\\n\\n# After code\\n';
        const store = { length: source.length, revision: 0, canEdit: true, needsDocumentContext: false,
          ready: Promise.resolve(), async readTextRange(start, end) { return source.slice(start, end); },
          async replaceRange() { throw new Error('The mapping check does not edit source'); }, async dispose() {} };
        window.desktop.beginSave = async () => ({ status: 'ready', saveId: 'streamed-code-map' });
        window.desktop.writeSaveChunk = async () => true;
        window.desktop.commitSave = async () => ({ status: 'saved' });
        window.desktop.cancelSave = async () => true;
        const timer = setTimeout(() => reject(new Error('Streamed code source-map check timed out')), 30000);
        document.addEventListener('markdownvision:largedocumentrenderfailed', (event) => {
          clearTimeout(timer); reject(new Error(event.detail?.message || 'Streamed code rendering failed'));
        }, { once: true });
        document.addEventListener('markdownvision:largedocumentrendered', () => {
          const segments = [...document.querySelectorAll('#markdownOutput .large-code-fragment .large-code-segment')];
          const bodyStart = source.indexOf(fence + 'js\\n') + (fence + 'js\\n').length;
          const expectedEnd = source.indexOf(fence + '\\n\\n# After code\\n');
          let sourceCursor = bodyStart, visibleCursor = 0;
          const rangesValid = segments.length > 1 && segments.every((segment) => {
            const start = Number(segment.dataset.sourceStart), end = Number(segment.dataset.sourceEnd);
            const visibleStart = Number(segment.dataset.visibleStart), visibleEnd = Number(segment.dataset.visibleEnd);
            const text = segment.firstChild?.data || '';
            const first = text.charCodeAt(0), last = text.charCodeAt(text.length - 1);
            const valid = start === sourceCursor && visibleStart === visibleCursor
              && end - start === visibleEnd - visibleStart && end - start === text.length
              && !(first >= 0xdc00 && first <= 0xdfff) && !(last >= 0xd800 && last <= 0xdbff);
            sourceCursor = end; visibleCursor = visibleEnd; return valid;
          });
          const segment = segments[0];
          const textNode = segment?.firstChild;
          const selection = window.getSelection();
          selection?.setBaseAndExtent(textNode, 100, textNode, 104);
          const prototype = window.MarkdownVisionPagedSourceEditor.PagedSourceEditor.prototype;
          const original = prototype.openSelection;
          const calls = [];
          prototype.openSelection = async function(anchor, focus, direction) {
            calls.push({ anchor, focus, direction }); return original.call(this, anchor, focus, direction);
          };
          document.querySelector('#editorToggle').click();
          const finish = () => {
            const toggle = document.querySelector('#editorToggle');
            const field = document.querySelector('#markdownSource');
            if (!document.body.classList.contains('is-editing') || !field.value.length || toggle.disabled) {
              setTimeout(finish, 10); return;
            }
            clearTimeout(timer);
            const result = { rangesValid, bodyStart, bodyEnd: sourceCursor, expectedEnd,
              visibleLength: visibleCursor, textLength: segments.map((item) => item.textContent).join('').length,
              after: [...document.querySelectorAll('#markdownOutput h1')].at(-1)?.textContent,
              selectedText: field.value.slice(field.selectionStart, field.selectionEnd),
              selectedStart: calls[0]?.anchor, selectedEnd: calls[0]?.focus };
            prototype.openSelection = original;
            resolve(result);
          };
          setTimeout(finish, 0);
        }, { once: true });
        reader.showDocument('', 'streamed-code-map.md', 'streamed-code-map-id', '', false, { documentStore: store });
      })`);
      assert.equal(streamedCode.rangesValid, true, 'streamed code segments retain contiguous source and visible offsets');
      assert.equal(streamedCode.bodyEnd, streamedCode.expectedEnd, 'code source mapping excludes the closing fence');
      assert.equal(streamedCode.visibleLength, streamedCode.textLength, 'code mapping covers the full UTF-16 body');
      assert.equal(streamedCode.after, 'After code', 'Markdown after streamed code continues to render');
      assert.equal(streamedCode.selectedText, '😀😀', 'a reader selection within streamed code survives Edit entry');
      assert.equal(streamedCode.selectedStart, streamedCode.bodyStart + 100,
        'streamed code reader selection maps to its exact document-wide source start');
      assert.equal(streamedCode.selectedEnd, streamedCode.bodyStart + 104,
        'streamed code reader selection maps to its exact document-wide source end');
      const storeFence = await evaluate(window, `new Promise((resolve, reject) => {
        const reader = window.markdownVisionReader;
        const startedInEdit = document.body.classList.contains('is-editing');
        if (startedInEdit) document.querySelector('#editorToggle').click();
        const pausedAfterReaderHandoff = largeMarkdownPaused;
        const fence = String.fromCharCode(96).repeat(3);
        const source = '# Before code\\n\\n' + fence + 'js\\n' + String.fromCodePoint(0x1f600).repeat(525_000)
          + '\\n' + fence + '\\n\\n# After code\\n';
        const reads = [];
        const store = { length: source.length, needsDocumentContext: false,
          async readTextRange(start, end) { reads.push([start, end]); return source.slice(start, end); },
          async dispose() { this._disposed = true; } };
        const timer = setTimeout(() => {
          const doc = reader.getDocument();
          reject(new Error('Isolated store-backed fence timed out: ' + JSON.stringify({
            reads: reads.length, lastRead: reads.at(-1), rendering: reader.isLargeDocumentRendering(),
            loading: doc?.loading, partial: doc?.partial, sections: document.querySelectorAll('#markdownOutput .large-markdown-section').length,
            workerPresent: Boolean(largeMarkdownWorker), progress: document.querySelector('#documentOpenProgress')?.value,
            status: document.querySelector('#documentOpenLabel')?.textContent,
            startedInEdit, editing: document.body.classList.contains('is-editing'),
            pausedAfterReaderHandoff, paused: largeMarkdownPaused,
          })));
        }, 30000);
        document.addEventListener('markdownvision:largedocumentrenderfailed', (event) => {
          clearTimeout(timer); reject(new Error(event.detail?.message || 'Store-backed fence render failed'));
        }, { once: true });
        document.addEventListener('markdownvision:largedocumentrendered', () => {
          clearTimeout(timer);
          const codePages = [...document.querySelectorAll('#markdownOutput pre.large-code-fragment')];
          resolve({ startedInEdit, pausedAfterReaderHandoff, reads: reads.length,
            maxRead: Math.max(...reads.map(([start, end]) => end - start)),
            codeLength: codePages.reduce((length, page) =>
              length + (page.querySelector(':scope > code')?.textContent.length || 0), 0),
            after: [...document.querySelectorAll('#markdownOutput h1')].at(-1)?.textContent,
            loading: reader.getDocument()?.loading === true, disposed: store._disposed === true });
        }, { once: true });
        reader.showDocument('', 'isolated-store-fence.md', 'isolated-store-fence-id', '', false, { documentStore: store });
      })`);
      assert.ok(storeFence.reads > 5 && storeFence.maxRead <= 128 * 1024,
        'the isolated store-backed fence renderer uses bounded range reads');
      assert.equal(storeFence.codeLength, 1_050_001);
      assert.equal(storeFence.after, 'After code');
      assert.equal(storeFence.loading, false);
      assert.equal(storeFence.disposed, false);
      assert.equal(storeFence.startedInEdit, true);
      assert.equal(storeFence.pausedAfterReaderHandoff, false,
        'the focused Reader-only fence render starts only after the real Edit-to-Reader transition resumes it');
      await evaluate(window, `Object.defineProperty(navigator, 'clipboard', { configurable: true,
        value: { writeText: async text => { window.__streamedCodeCopied = text; } } });`);
      await evaluate(window, `(__act(document.querySelector('#markdownOutput .large-code-page-first .code-copy-button').click()))`);
      await waitFor(window, 'window.__streamedCodeCopied?.length === 1_050_000',
        'copying a complete streamed code block through bounded source reads', 20000);
      const streamedCopyStatus = await evaluate(window, 'window.markdownVisionReader.interfaceText("Code copied")');
      assert.deepEqual(await evaluate(window, `({ length: window.__streamedCodeCopied.length,
        first: window.__streamedCodeCopied.codePointAt(0), last: window.__streamedCodeCopied.codePointAt(window.__streamedCodeCopied.length - 2),
        status: document.querySelector('#codeCopyStatus')?.textContent })`),
      { length: 1_050_000, first: 0x1f600, last: 0x1f600, status: streamedCopyStatus },
      'the paged Copy code action copies the complete body and strips its terminal newline');
      const exactPageFence = await evaluate(window, `new Promise((resolve, reject) => {
        const reader = window.markdownVisionReader;
        const fence = String.fromCharCode(96).repeat(3);
        const body = 'x'.repeat(128 * 1024 - 1) + '\\n';
        const source = fence + 'js\\n' + body + fence + '\\n';
        const store = { length: source.length, revision: 1, needsDocumentContext: false,
          async readTextRange(start, end) { return source.slice(start, end); }, async dispose() {} };
        const timer = setTimeout(() => reject(new Error('Exact-page streamed fence timed out')), 20000);
        document.addEventListener('markdownvision:largedocumentrenderfailed', (event) => {
          clearTimeout(timer); reject(new Error(event.detail?.message || 'Exact-page fence render failed'));
        }, { once: true });
        document.addEventListener('markdownvision:largedocumentrendered', () => {
          clearTimeout(timer);
          const section = document.querySelector('#markdownOutput .large-code-page-first');
          const pre = section?.querySelector('pre.large-code-fragment');
          const copy = pre?.querySelector('.code-copy-button');
          resolve({ pageCount: document.querySelectorAll('#markdownOutput .large-code-page').length,
            bodyLength: pre?.querySelector('code')?.textContent.length,
            pageLast: section?.classList.contains('large-code-page-last'),
            terminalNewline: pre?.dataset.codeTerminalNewline,
            complete: section?.dataset.codeBlockComplete, copyEnabled: copy?.disabled === false });
        }, { once: true });
        reader.showDocument('', 'exact-page-fence.md', 'exact-page-fence-id', '', false, { documentStore: store });
      })`);
      assert.deepEqual(exactPageFence, { pageCount: 1, bodyLength: 128 * 1024,
        pageLast: true, terminalNewline: 'true', complete: 'true', copyEnabled: true },
      'an empty final worker chunk marks the last visible code page and enables full-block copy');
      safeLog('log', 'Focused streamed-code source-map and store-fence checks passed.');
      return;
    }
    if (process.env.MV_STREAM_FOOTNOTE_ONLY === '1') {
      const streamedFootnote = await evaluate(window, `new Promise((resolve, reject) => {
        const reader = window.markdownVisionReader;
        const fence = String.fromCharCode(96).repeat(3);
        const source = '[go][later]\\n\\n'
          + ('streamed body\\n\\n').repeat(7000)
          + '\\nFootnote reference [^shared].\\n\\n'
          + 'Repeated reference: ' + '[^shared] '.repeat(299) + '\\n\\n'
          + '[later]: https://example.test/target\\n\\n'
          + '[^shared]: Streamed note body.\\n'
          + '    ' + fence + 'js\\n'
          + '    const footer = true;\\n'
          + '    ' + fence + '\\n'
          + '    | left | right |\\n    | --- | --- |\\n    | one | two |\\n'
          + '    \\n    Final sentence after the table.\\n';
        const sourceReads = [];
        const sourceRequests = { reader: [], print: [] };
        let sourceRequestPhase = 'reader';
        let footerAckHeld = false;
        const store = { length: source.length, revision: 0, needsDocumentContext: true, canEdit: false,
          ready: Promise.resolve(), async readTextRange(start, end, options = {}) {
            sourceReads.push({ start, end, revision: options.revision ?? null, maxChars: options.maxChars ?? null });
            return source.slice(start, end);
          },
          lengthAtRevision(revision) { if (revision !== 0) throw new Error('Unexpected footnote fixture revision'); return this.length; },
          retainRevision(revision) { if (revision !== 0) throw new Error('Unexpected footnote fixture revision'); return () => true; },
          async dispose() {} };
        const OriginalWorker = window.Worker;
        const originalPrintMarkdown = window.desktop.printMarkdown;
        const originalIsolatedPrint = window.desktop.printInIsolatedWindow;
        const restoreFootnoteHooks = () => {
          window.Worker = OriginalWorker;
          window.desktop.printMarkdown = originalPrintMarkdown;
          if (originalIsolatedPrint === undefined) delete window.desktop.printInIsolatedWindow;
          else window.desktop.printInIsolatedWindow = originalIsolatedPrint;
        };
        window.Worker = new Proxy(OriginalWorker, {
          construct(target, args, newTarget) {
            const worker = Reflect.construct(target, args, newTarget);
            const nativeAddEventListener = worker.addEventListener.bind(worker);
            let assignedMessageHandler = null;
            Object.defineProperty(worker, 'onmessage', {
              configurable: true,
              get() { return assignedMessageHandler; },
              set(handler) {
                assignedMessageHandler = handler;
                nativeAddEventListener('message', (event) => {
                  if (event.data?.type === 'stream-footnote-backlinks') backlinkBatchSeen = true;
                  if (event.data?.type === 'stream-footnote-source-request') {
                    const requestKey = sourceRequestPhase.startsWith('print') ? 'print' : 'reader';
                    sourceRequests[requestKey].push({ ranges: event.data.ranges?.map((range) => ({ ...range })) || [],
                      totalChars: event.data.totalChars });
                  }
                  handler.call(worker, event);
                });
              },
            });
            const postMessage = worker.postMessage.bind(worker);
            let backlinkBatchSeen = false;
            worker.postMessage = (message, ...rest) => {
              if (message.type === 'stream-footer-next' && backlinkBatchSeen && sourceRequestPhase === 'print-cancel') {
                backlinkBatchSeen = false;
                footerAckHeld = true;
                document.querySelector('#cancelPrint').click();
                return;
              }
              return postMessage(message, ...rest);
            };
            return worker;
          },
        });
        const timer = setTimeout(() => { restoreFootnoteHooks(); reject(new Error('Streamed footnote UI check timed out')); }, 20000);
        document.addEventListener('markdownvision:largedocumentrenderfailed', (event) => {
          clearTimeout(timer); restoreFootnoteHooks();
          reject(new Error(event.detail?.message || 'Streamed footnote rendering failed'));
        }, { once: true });
        document.addEventListener('markdownvision:largedocumentrendered', async () => {
          clearTimeout(timer);
          const output = document.querySelector('#markdownOutput');
          const note = output.querySelector('.footnotes .footnote-item');
          sourceRequestPhase = 'print-cancel';
          window.desktop.printInIsolatedWindow = undefined;
          const draft = reader.getPrintDraft?.();
          const printPrecondition = {
            editing: document.body.classList.contains('is-editing'),
            hasStore: reader.getDocument()?.documentStore === store,
            draftHasStore: draft?.documentStore === store,
            draftContentLength: draft?.content?.length ?? null,
            printBusy: reader.isPrintBusy?.() ?? null,
            printButtonDisabled: document.querySelector('#printButton').disabled,
            isolatedPrintType: typeof originalIsolatedPrint,
            documentLoading: reader.getDocument()?.loading ?? null,
            pendingEditsReady: await reader.waitForPendingEdits?.(),
          };
          const printCallsBeforeCancel = window.__desktopFixture.calls.filter(([name]) => name === 'printMarkdown').length;
          const cancelTimer = setTimeout(() => { restoreFootnoteHooks(); reject(new Error('Footer-batch print cancellation timed out: '
            + JSON.stringify({ footerAckHeld, printRequests: sourceRequests.print.length,
              printStatus: document.querySelector('#printStatusLabel')?.textContent,
              printBusy: reader.isPrintBusy?.() ?? null }))); }, 8000);
          void reader.printDocument().then(() => {
            clearTimeout(cancelTimer);
            const readerRequests = sourceRequests.reader.slice();
            const printCancelRequests = sourceRequests.print.slice();
            sourceRequestPhase = 'print-complete';
            const footerCancellation = {
              heldAck: footerAckHeld,
              platformCalls: window.__desktopFixture.calls.filter(([name]) => name === 'printMarkdown').length
                - printCallsBeforeCancel,
              readerBacklinks: note?.querySelectorAll('.footnote-backref').length || 0,
            };
            window.__footnotePrint = null;
            window.__footnotePrintOriginal = originalPrintMarkdown;
            window.desktop.printMarkdown = async function(...args) {
              const printed = document.querySelector('#printDocument .footnote-item');
              window.__footnotePrint = {
                backlinks: printed?.querySelectorAll('.footnote-backref').length || 0,
                backlinkParent: printed?.querySelector('.footnote-backref')?.parentElement?.tagName || '',
                table: Boolean(printed?.querySelector('table')),
                code: printed?.querySelector('pre > code')?.textContent || '',
              };
              return window.__footnotePrintOriginal.apply(this, args);
            };
            const progress = document.querySelector('#printProgress');
            const progressValues = [];
            let progressValue = progress.value;
            Object.defineProperty(progress, 'value', { configurable: true,
              get() { return progressValue; }, set(next) { progressValue = next; progressValues.push(next); } });
            const printTimer = setTimeout(() => { restoreFootnoteHooks(); reject(new Error('Streamed footnote Print check timed out')); }, 20000);
            void reader.printDocument().then(() => {
              clearTimeout(printTimer);
              restoreFootnoteHooks();
              resolve({
                noteText: note?.textContent || '',
                backlinks: note?.querySelectorAll('.footnote-backref').length || 0,
                backlinkParent: note?.querySelector('.footnote-backref')?.parentElement?.tagName || '',
                link: output.querySelector('a[href="https://example.test/target"]')?.getAttribute('href') || '',
                codeControls: Boolean(note?.querySelector('pre .code-block-controls')),
                tableScroll: Boolean(note?.querySelector('.markdown-table-scroll table')),
                footerCancellation,
                print: window.__footnotePrint,
                printProgress: progressValues,
                printStatus: document.querySelector('#printStatusLabel')?.textContent || '',
                printChildren: document.querySelector('#printDocument')?.childElementCount || 0,
                printPrecondition,
                sourceRequests: { reader: readerRequests, printCancel: printCancelRequests,
                  printComplete: sourceRequests.print.slice(), sourceReads: sourceReads.slice() },
              });
            }, (error) => {
              clearTimeout(printTimer);
              restoreFootnoteHooks();
              reject(error);
            });
          }, (error) => {
            clearTimeout(cancelTimer);
            restoreFootnoteHooks();
            reject(error);
          });
        }, { once: true });
        reader.showDocument('', 'streamed-footnote.md', 'streamed-footnote-id', '', false, { documentStore: store });
      })`);
      assert.match(streamedFootnote.noteText, /Streamed note body/);
      assert.equal(streamedFootnote.backlinks, 300, 'the streamed note receives every reference backlink');
      assert.equal(streamedFootnote.backlinkParent, 'P', 'the backlink is appended inside the note paragraph');
      assert.equal(streamedFootnote.link, 'https://example.test/target', 'collect/render passes preserve forward links');
      assert.equal(streamedFootnote.codeControls, true, 'Reader adds code controls to streamed footnote code');
      assert.equal(streamedFootnote.tableScroll, true, 'Reader contains a wide table inside a streamed footnote');
      assert.equal(streamedFootnote.footerCancellation.heldAck, true,
        'Print cancellation stops the worker between acknowledged backlink batches');
      assert.equal(streamedFootnote.footerCancellation.platformCalls, 0,
        'cancelled footer preparation does not open the system print dialog');
      assert.equal(streamedFootnote.footerCancellation.readerBacklinks, 300,
        'cancelling Print leaves the Reader footer intact');
      assert.equal(streamedFootnote.printPrecondition.hasStore, true,
        'the Reader footer is backed by the revision-pinned store');
      assert.equal(streamedFootnote.printPrecondition.pendingEditsReady, true,
        'Print starts after store-backed editor input settles');
      assert.equal(streamedFootnote.printPrecondition.isolatedPrintType, 'undefined',
        'this fixture explicitly exercises the in-renderer store-backed Print worker');
      assert.equal(streamedFootnote.printStatus, '', 'successful Print preparation clears its status');
      assert.ok(streamedFootnote.sourceRequests.reader.length > 0,
        'store-backed Reader resolves a streamed definition through its bounded source responder');
      assert.ok(streamedFootnote.sourceRequests.printCancel.length > 0,
        'store-backed Print requests source-backed definitions through its own bounded responder');
      for (const batch of [...streamedFootnote.sourceRequests.reader, ...streamedFootnote.sourceRequests.printCancel,
        ...streamedFootnote.sourceRequests.printComplete]) {
        assert.ok(batch.ranges.length > 0 && batch.ranges.length <= 16
          && batch.totalChars === batch.ranges.reduce((sum, range) => sum + range.sourceEnd - range.sourceStart, 0)
          && batch.totalChars <= 256 * 1024, 'footnote source batches stay inside count and byte limits');
        for (const range of batch.ranges) {
          const length = range.sourceEnd - range.sourceStart;
          assert.ok(streamedFootnote.sourceRequests.sourceReads.some((read) => read.start === range.sourceStart
            && read.end === range.sourceEnd && read.revision === 0 && read.maxChars === length),
          'Reader/Print source responses use the pinned revision and exact maximum range');
        }
      }
      assert.equal(streamedFootnote.print.backlinks, 300, 'store-backed Print attaches every backlink batch');
      assert.equal(streamedFootnote.print.backlinkParent, 'P', 'Print keeps backlinks inside the final note paragraph');
      assert.equal(streamedFootnote.print.table, true, 'Print keeps a table inside the streamed note');
      assert.match(streamedFootnote.print.code, /const footer = true/);
      assert.ok(streamedFootnote.printProgress.length >= 2
        && streamedFootnote.printProgress.every((value, index, values) => value >= 0 && value <= 1
          && (!index || value >= values[index - 1]))
        && streamedFootnote.printProgress.at(-1) === 1,
      'Print footer progress stays monotonic and reaches completion');
      safeLog('log', 'Focused streamed-footnote Reader integration check passed.');
      return;
    }

    const click = async (selector) => evaluate(window, `(__act(document.querySelector(${JSON.stringify(selector)}).click()))`);
    const checkTitle = async (expected, message) => assert.equal(await evaluate(window, 'document.title'), expected, message);
    const calls = async (name) => evaluate(window, `window.__desktopFixture.calls.filter(([call]) => call === ${JSON.stringify(name)}).length`);
    const key = async (value, modifiers = {}) => evaluate(window,
      `(__act(document.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(value)}, bubbles: true, cancelable: true, ctrlKey: ${Boolean(modifiers.ctrlKey)}, metaKey: ${Boolean(modifiers.metaKey)}, shiftKey: ${Boolean(modifiers.shiftKey)} }))))`);
    const editSource = async (text) => evaluate(window, `(async () => { const source = document.querySelector('#markdownSource'); source.value = ${JSON.stringify(text)}; (await __act(source.dispatchEvent(new Event('input', { bubbles: true })))); })()`);
    const runVisualPasteHistory = async () => evaluate(window, `(async () => {
      const reader = window.markdownVisionReader;
      const toggle = document.querySelector('#editorToggle');
      const preview = document.querySelector('#editorPreview');
      const source = document.querySelector('#markdownSource');
      if (toggle.getAttribute('aria-pressed') === 'true') await __act(toggle.click());
      await __act(reader.showDocument('Unsaved Linux test', 'visual-paste-history.md'));
      await __act(toggle.click());
      await __act(document.querySelector('[data-view="visual"]').click());
      const textNode = preview.querySelector('p')?.firstChild;
      preview.focus();
      const selection = window.getSelection();
      selection.setBaseAndExtent(textNode, textNode.length, textNode, textNode.length);
      const originalExecCommand = document.execCommand;
      document.execCommand = (command, showUI, value) => {
        if (command !== 'insertText') return originalExecCommand.call(document, command, showUI, value);
        preview.dispatchEvent(new InputEvent('beforeinput', {
          inputType: 'insertFromPaste', data: value, bubbles: true, cancelable: true,
        }));
        const range = selection.getRangeAt(0);
        range.deleteContents();
        const inserted = document.createTextNode(value);
        range.insertNode(inserted);
        range.setStartAfter(inserted);
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
        return true;
      };
      try {
        const clipboardData = new DataTransfer();
        clipboardData.setData('text/plain', 'Unsaved Linux test');
        await __act(preview.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })));
      } finally {
        document.execCommand = originalExecCommand;
      }
      const pasted = source.value;
      // Some Chromium/platform combinations deliver the corresponding input
      // event after execCommand returns. It must not create a second history
      // entry after the no-input fallback has already committed the paste.
      await __act(preview.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' })));
      await __act(preview.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })));
      const undone = source.value;
      await __act(preview.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })));
      const secondUndo = source.value;
      (await __act(preview.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey: true,
        bubbles: true, cancelable: true }))));
      return { pasted, undone, secondUndo, redone: source.value };
    })()`);
    const assertVisualPasteHistory = (result) => assert.deepEqual(result, {
      pasted: 'Unsaved Linux testUnsaved Linux test',
      undone: 'Unsaved Linux test',
      secondUndo: 'Unsaved Linux test',
      redone: 'Unsaved Linux testUnsaved Linux test',
    }, 'custom Visual paste creates exactly one undo/redo step across missing and delayed platform input events');
    const runStoreOpenWhileEditing = async (useOsOpen = false, dirtyPicker = false) => evaluate(window, `new Promise(async (resolve, reject) => {
      const useOsOpen = ${JSON.stringify(useOsOpen)};
      const dirtyPicker = ${JSON.stringify(dirtyPicker)};
      const reader = window.markdownVisionReader;
      const toggle = document.querySelector('#editorToggle');
      const sourceField = document.querySelector('#markdownSource');
      const searchField = document.querySelector('#searchInput');
      const searchButton = document.querySelector('#searchButton');
      const searchPanel = document.querySelector('#searchPanel');
      const nextSearchMatch = document.querySelector('#nextSearchMatch');
      const Store = window.MarkdownVisionOpenDocumentStore.OpenDocumentStore;
      const originalOpen = window.desktop.openMarkdownFile;
      const originalRead = window.desktop.readDocumentRange;
      const originalClose = window.desktop.closeDocumentReadSession;
      const originalConfirm = window.desktop.confirmDiscard;
      const saveMethodNames = ['beginSave', 'writeSaveChunk', 'commitSave', 'cancelSave'];
      const originalSaveMethods = Object.fromEntries(saveMethodNames.map((name) => [name, window.desktop[name]]));
      const source = '# Opened while editing\\n\\n'
        + ('Editable marker and paged reader text.\\n\\n').repeat(3000);
      const bytes = new TextEncoder().encode(source);
      const shortChunkBytes = 32 * 1024;
      const sessionId = 'open-while-editing-session';
      const documentId = 'opened-while-editing-id';
      const state = { closeCalls: [], discardConfirmCalls: [], startedInEdit: false, preview: null,
        previewSearchCount: 0, firstBatchWhileLoading: null, openComplete: null, openEvents: [] };
      const restore = () => {
        window.desktop.openMarkdownFile = originalOpen;
        window.desktop.readDocumentRange = originalRead;
        window.desktop.closeDocumentReadSession = originalClose;
        window.desktop.confirmDiscard = originalConfirm;
        for (const name of saveMethodNames) {
          if (originalSaveMethods[name] === undefined) delete window.desktop[name];
          else window.desktop[name] = originalSaveMethods[name];
        }
      };
      if (reader.isOpeningDocument()) await new Promise((done) => {
        const check = () => reader.isOpeningDocument() ? setTimeout(check, 10) : done();
        check();
      });
      if (document.body.classList.contains('is-editing')) reader.returnToReader();
      await __act(reader.showDocument('Existing clean document.', 'before-store-open.md'));
      await __act(toggle.click());
      state.startedInEdit = document.body.classList.contains('is-editing');
      window.desktop.openMarkdownFile = async () => ({ name: 'opened-while-editing.md', documentId,
        fileSession: { id: sessionId, byteLength: bytes.length, chunkBytes: shortChunkBytes } });
      window.desktop.readDocumentRange = async (id, offset) => {
        if (id !== sessionId) throw new Error('Unexpected document read session');
        await new Promise((done) => setTimeout(done, 65));
        return bytes.subarray(offset, Math.min(bytes.length, offset + shortChunkBytes));
      };
      window.desktop.closeDocumentReadSession = async (id) => { state.closeCalls.push(id); };
      window.desktop.beginSave = async () => ({ status: 'ready', saveId: 'open-while-editing-save' });
      window.desktop.writeSaveChunk = async () => true;
      window.desktop.commitSave = async () => ({ status: 'saved' });
      window.desktop.cancelSave = async () => true;
      if (dirtyPicker) {
        window.desktop.confirmDiscard = async (action) => { state.discardConfirmCalls.push(action); return true; };
        sourceField.value = '# Dirty picker draft to discard\\n';
        sourceField.dispatchEvent(new Event('input', { bubbles: true }));
        if (!reader.hasUnsavedChanges()) { restore(); reject(new Error('Dirty picker fixture did not become dirty')); return; }
      }
      const onDocumentChange = (event) => {
        if (event.detail.documentId === documentId && event.detail.preview) {
          state.preview = { editing: document.body.classList.contains('is-editing'),
            readerVisible: !document.querySelector('#readerShell').hidden,
            statusVisible: !document.querySelector('#documentOpenStatus').hidden,
            searchEnabled: !searchField.disabled,
            loading: reader.getDocument()?.loading === true,
            paused: largeMarkdownPaused };
          if (searchPanel.hidden) searchButton.click();
          searchField.value = 'Opened while editing';
          searchField.dispatchEvent(new Event('input', { bubbles: true }));
          state.preview.searchPanelVisible = !searchPanel.hidden;
          state.preview.searchButtonEnabled = !searchButton.disabled;
          state.previewSearchCount = searchMatchCount;
          state.preview.nextSearchEnabled = !nextSearchMatch.disabled;
          if (!nextSearchMatch.disabled) nextSearchMatch.click();
        }
      };
      const onFirstBatch = () => {
        const doc = reader.getDocument();
        if (doc?.documentId === documentId && doc.loading) {
          state.firstBatchWhileLoading = { editing: document.body.classList.contains('is-editing'),
            readerVisible: !document.querySelector('#readerShell').hidden,
            statusVisible: !document.querySelector('#documentOpenStatus').hidden,
            searchEnabled: !searchField.disabled, loading: doc.loading,
            paused: largeMarkdownPaused,
            sections: document.querySelectorAll('#markdownOutput .large-markdown-section').length };
          setTimeout(() => {
            if (state.firstBatchWhileLoading) state.firstBatchWhileLoading.sections
              = document.querySelectorAll('#markdownOutput .large-markdown-section').length;
          }, 0);
        }
      };
      document.addEventListener('markdownvision:documentchanged', onDocumentChange);
      document.addEventListener('markdownvision:largefirstbatch', onFirstBatch);
      const timer = setTimeout(() => {
        const doc = reader.getDocument();
        const diagnostics = JSON.stringify({
          startedInEdit: state.startedInEdit,
          openingDocument, activeDocumentOpen: Boolean(activeDocumentOpen), workspaceInert: document.querySelector('#editorWorkspace').inert,
          editorToolsInert: document.querySelector('#editorTools').inert, loading: doc?.loading, partial: doc?.partial,
          toggleDisabled: toggle.disabled, sourceLength: sourceField.value.length,
          sourceStart: window.__pagedStoreEditor?.start, sourceEnd: window.__pagedStoreEditor?.end,
          rendering: reader.isLargeDocumentRendering(), phase: document.querySelector('#documentOpenStatus').dataset.phase,
          progress: document.querySelector('#documentOpenProgress').value, preview: state.preview,
          firstBatchWhileLoading: state.firstBatchWhileLoading, openComplete: state.openComplete,
          openEvents: state.openEvents, currentDocumentId: doc?.documentId,
          toggleAttribute: toggle.getAttribute('disabled'), closeCalls: state.closeCalls });
        const cancel = activeDocumentOpen?.cancel;
        if (typeof cancel === 'function') {
          try { cancel(); } catch {}
        } else if (!document.querySelector('#cancelDocumentRead').hidden) {
          document.querySelector('#cancelDocumentRead').click();
        }
        document.removeEventListener('markdownvision:largedocumentrenderfailed', fail);
        document.removeEventListener('markdownvision:documentchanged', onDocumentChange);
        document.removeEventListener('markdownvision:largefirstbatch', onFirstBatch);
        document.removeEventListener('markdownvision:documentopencomplete', onOpenComplete);
        const settleDeadline = Date.now() + 5000;
        const finishTimeout = () => {
          if ((reader.isOpeningDocument() || activeDocumentOpen) && Date.now() < settleDeadline) {
            setTimeout(finishTimeout, 10);
            return;
          }
          restore();
          reject(new Error('Production open-while-editing lifecycle timed out: ' + diagnostics));
        };
        finishTimeout();
      }, 30000);
      const fail = (event) => {
        clearTimeout(timer); restore();
        reject(new Error(event.detail?.message || 'Store-backed Reader render failed'));
      };
      document.addEventListener('markdownvision:largedocumentrenderfailed', fail, { once: true });
      const onOpenComplete = (event) => {
        state.openEvents.push(event.detail);
        if (event.detail.documentId !== documentId) return;
        state.openComplete = { loading: event.detail.loading,
          toggleEnabled: !toggle.disabled,
          readerVisible: !document.querySelector('#readerShell').hidden,
          storePresent: Boolean(reader.getDocument()?.documentStore) };
        document.removeEventListener('markdownvision:documentopencomplete', onOpenComplete);
        const finish = () => {
          const doc = reader.getDocument();
          if (doc?.loading || toggle.disabled || !state.firstBatchWhileLoading) {
            setTimeout(finish, 10);
            return;
          }
          clearTimeout(timer);
          document.removeEventListener('markdownvision:largedocumentrenderfailed', fail);
          document.removeEventListener('markdownvision:documentchanged', onDocumentChange);
          document.removeEventListener('markdownvision:largefirstbatch', onFirstBatch);
          const opened = { name: doc.name, documentId: doc.documentId, store: doc.documentStore,
            bodyEditing: document.body.classList.contains('is-editing'),
            readerVisible: !document.querySelector('#readerShell').hidden,
            loading: doc.loading, partial: doc.partial,
            sessionByteLength: bytes.length, storeLength: doc.documentStore?.length,
            sections: document.querySelectorAll('#markdownOutput .large-markdown-section').length };
          if (toggle.disabled || opened.bodyEditing || !opened.store) {
            restore(); reject(new Error('The selected store did not settle into interactive Reader mode'));
            return;
          }
          toggle.click();
          const waitEditor = () => {
            if (!document.body.classList.contains('is-editing') || toggle.disabled
                || !sourceField.value.includes('Editable marker')) { setTimeout(waitEditor, 10); return; }
            const storeEditable = reader.getDocument()?.documentStore === opened.store
              && !sourceField.readOnly && !sourceField.disabled;
            document.querySelector('[data-view="source"]').click();
            const start = sourceField.value.indexOf('Editable marker');
            sourceField.setRangeText('Edited marker', start, start + 'Editable marker'.length, 'select');
            sourceField.dispatchEvent(new Event('input', { bubbles: true }));
            const waitEdit = () => {
              if (!reader.hasUnsavedChanges() || opened.store.revision === 0) { setTimeout(waitEdit, 10); return; }
              const edited = sourceField.value.includes('Edited marker');
              document.querySelector('#editorTools [data-command="undo"]').click();
              const waitUndo = () => {
                if (reader.hasUnsavedChanges()) { setTimeout(waitUndo, 10); return; }
                toggle.click();
                const waitReader = () => {
                  if (document.body.classList.contains('is-editing') || reader.isLargeDocumentRendering()) {
                    setTimeout(waitReader, 10); return;
                  }
                  const result = { viaOsOpen: useOsOpen, dirtyPicker,
                    discardConfirmCalls: [...state.discardConfirmCalls], startedInEdit: state.startedInEdit,
                    preview: state.preview, previewSearchCount: state.previewSearchCount,
                    firstBatchWhileLoading: state.firstBatchWhileLoading, openComplete: state.openComplete,
                    opened: { ...opened, store: undefined, retainedStore: Boolean(opened.store) },
                    storeEditable, edited, undoClean: !reader.hasUnsavedChanges(),
                    returnedToReader: !document.body.classList.contains('is-editing'),
                    readerText: document.querySelector('#markdownOutput').textContent.includes('Editable marker'),
                    searchCount: searchMatchCount, closeCalls: [...state.closeCalls] };
                  reader.showDocument('# Open-while-editing test complete\\n', 'open-while-editing-complete.md');
                  const waitForClose = () => {
                    if (!state.closeCalls.includes(sessionId)) { setTimeout(waitForClose, 10); return; }
                    result.closeCalls = [...state.closeCalls];
                    restore();
                    resolve(result);
                  };
                  waitForClose();
                };
                waitReader();
              };
              waitUndo();
            };
            waitEdit();
          };
          waitEditor();
        };
        finish();
      };
      document.addEventListener('markdownvision:documentopencomplete', onOpenComplete);
      if (useOsOpen) {
        window.__desktopFixture.emitOpen({ name: 'opened-while-editing.md', documentId,
          fileSession: { id: sessionId, byteLength: bytes.length, chunkBytes: shortChunkBytes } });
      } else {
        document.querySelector('#openButton').click();
      }
    })`);
    const assertStoreOpenWhileEditing = (result) => {
      assert.equal(typeof result.viaOsOpen, 'boolean');
      assert.equal(typeof result.dirtyPicker, 'boolean');
      assert.deepEqual(result.discardConfirmCalls, result.dirtyPicker ? ['open'] : [],
        'accepted picker replacement asks about a dirty draft exactly once');
      assert.equal(result.startedInEdit, true, 'the real Open action starts from Edit mode');
      assert.ok(result.preview, 'the native session publishes progressive content before completion');
      assert.equal(result.preview.editing, false, 'selecting a file returns the user to Reader mode');
      assert.equal(result.preview.readerVisible, true);
      assert.equal(result.preview.loading, true);
      assert.equal(result.preview.paused, false, 'selecting the file resumes the Reader renderer from Edit pause');
      assert.equal(result.preview.searchEnabled, true, 'the progressive Reader preview enables Find');
      assert.equal(result.preview.searchPanelVisible, true);
      assert.equal(result.preview.searchButtonEnabled, true);
      assert.ok(result.previewSearchCount > 0, 'Find returns a match from the progressive content before completion');
      assert.equal(result.preview.nextSearchEnabled, true, 'the Reader can navigate a match before the load completes');
      assert.ok(result.firstBatchWhileLoading?.sections > 0,
        'the selected document begins rendering while its load operation is still active');
      assert.equal(result.firstBatchWhileLoading.readerVisible, true);
      assert.equal(result.firstBatchWhileLoading.statusVisible, true, 'render progress stays visible before open completion');
      assert.equal(result.firstBatchWhileLoading.searchEnabled, true);
      assert.equal(result.firstBatchWhileLoading.paused, false);
      assert.deepEqual(result.openComplete, { loading: false, toggleEnabled: true,
        readerVisible: true, storePresent: true }, 'the completed open settles with the new store selected and editable');
      assert.equal(result.opened.loading, false, 'the open event fires after the initial paged render completes');
      assert.equal(result.opened.partial, false);
      assert.equal(result.opened.bodyEditing, false);
      assert.equal(result.opened.readerVisible, true);
      assert.equal(result.opened.retainedStore, true);
      assert.equal(result.opened.storeLength, result.opened.sessionByteLength,
        'the indexed store covers exactly the bytes advertised by the native session');
      assert.ok(result.opened.sections > 0);
      assert.equal(result.storeEditable, true, 'the selected store is editable after documentopencomplete');
      assert.equal(result.edited, true, 'the newly selected store accepts a source edit');
      assert.equal(result.undoClean, true, 'the store edit can be undone cleanly');
      assert.equal(result.returnedToReader, true);
      assert.equal(result.readerText, true, 'returning to Reader shows the selected document');
      assert.deepEqual(result.closeCalls, ['open-while-editing-session'], 'the selected read session closes once');
    };
    const runOsOpenKeepsDirtyDraft = async () => evaluate(window, `new Promise(async (resolve, reject) => {
      const reader = window.markdownVisionReader;
      const toggle = document.querySelector('#editorToggle');
      const source = document.querySelector('#markdownSource');
      const originalConfirm = window.desktop.confirmDiscard;
      const originalClose = window.desktop.closeDocumentReadSession;
      const originalRead = window.desktop.readDocumentRange;
      const calls = { confirms: [], closed: [], reads: 0 };
      const documentId = 'dirty-os-open-original';
      const sessionId = 'dirty-os-open-rejected-session';
      const draft = '# Local unsaved OS-open draft\\n';
      if (reader.isOpeningDocument()) await new Promise((done) => {
        const check = () => reader.isOpeningDocument() ? setTimeout(check, 10) : done();
        check();
      });
      if (document.body.classList.contains('is-editing')) reader.returnToReader();
      await __act(reader.showDocument('# Original document\\n', 'dirty-os-original.md', documentId));
      await __act(toggle.click());
      source.value = draft;
      await __act(source.dispatchEvent(new Event('input', { bubbles: true })));
      if (!reader.hasUnsavedChanges()) throw new Error('Dirty draft fixture did not become dirty');
      window.desktop.confirmDiscard = async (action) => { calls.confirms.push(action); return false; };
      window.desktop.closeDocumentReadSession = async (id) => { calls.closed.push(id); };
      window.desktop.readDocumentRange = async () => { calls.reads += 1; throw new Error('Rejected OS open must not read'); };
      const restore = () => {
        window.desktop.confirmDiscard = originalConfirm;
        window.desktop.closeDocumentReadSession = originalClose;
        window.desktop.readDocumentRange = originalRead;
      };
      const timer = setTimeout(() => { restore(); reject(new Error('Dirty OS-open discard guard timed out')); }, 10000);
      try {
        await window.__desktopFixture.emitOpen({ name: 'rejected-os-open.md', documentId: 'dirty-os-open-replacement',
          fileSession: { id: sessionId, byteLength: 12, chunkBytes: 8 } });
        const result = { confirms: calls.confirms, closed: calls.closed, reads: calls.reads,
          sameDocument: reader.getDocument()?.documentId === documentId,
          editing: document.body.classList.contains('is-editing'),
          draft: source.value, dirty: reader.hasUnsavedChanges(),
          sourceDocument: reader.getDocument()?.name };
        clearTimeout(timer);
        await __act(reader.showDocument('# Dirty OS-open guard check complete\\n', 'dirty-os-open-check.md'));
        restore();
        resolve(result);
      } catch (error) { clearTimeout(timer); restore(); reject(error); }
    })`);
    const assertOsOpenKeepsDirtyDraft = (result) => {
      assert.deepEqual(result.confirms, ['open']);
      assert.deepEqual(result.closed, ['dirty-os-open-rejected-session'],
        'declining an OS-open replacement closes its unaccepted native session once');
      assert.equal(result.reads, 0);
      assert.equal(result.sameDocument, true);
      assert.equal(result.editing, true, 'declining the OS-open prompt leaves Edit active');
      assert.equal(result.draft, '# Local unsaved OS-open draft\n');
      assert.equal(result.dirty, true, 'declining the OS-open prompt preserves the dirty draft');
    };
    const runOpenTransitionFailureClosesSession = async () => evaluate(window, `new Promise(async (resolve, reject) => {
      const reader = window.markdownVisionReader;
      const toggle = document.querySelector('#editorToggle');
      const originalReturn = reader.returnToReader;
      const originalClose = window.desktop.closeDocumentReadSession;
      const originalRead = window.desktop.readDocumentRange;
      const documentId = 'return-transition-failure-original';
      const sessionId = 'return-transition-failure-session';
      const closed = [];
      let reads = 0;
      const restore = () => {
        reader.returnToReader = originalReturn;
        window.desktop.closeDocumentReadSession = originalClose;
        window.desktop.readDocumentRange = originalRead;
      };
      if (document.body.classList.contains('is-editing')) reader.returnToReader();
      await __act(reader.showDocument('# Existing document\\n', 'return-transition-original.md', documentId));
      await __act(toggle.click());
      reader.returnToReader = () => { throw new Error('Injected Reader transition failure'); };
      window.desktop.closeDocumentReadSession = async (id) => { closed.push(id); };
      window.desktop.readDocumentRange = async () => { reads += 1; return new Uint8Array(); };
      const timer = setTimeout(() => { restore(); reject(new Error('Reader-transition failure cleanup timed out')); }, 10000);
      void window.__desktopFixture.emitOpen({ name: 'return-transition-failure.md', documentId: 'unused-replacement',
        fileSession: { id: sessionId, byteLength: 12, chunkBytes: 8 } }).then(async () => {
        clearTimeout(timer);
        const result = { closed, reads, sameDocument: reader.getDocument()?.documentId === documentId,
          editing: document.body.classList.contains('is-editing'),
          reported: window.__desktopFixture.calls.some(([name, value]) => name === 'reportOpenError'
            && String(value).includes('Injected Reader transition failure')) };
        reader.returnToReader = originalReturn;
        await __act(reader.showDocument('# Open transition cleanup check complete\\n', 'open-transition-check.md'));
        restore();
        resolve(result);
      }, (error) => { clearTimeout(timer); restore(); reject(error); });
    })`);
    const assertOpenTransitionFailureCleanup = (result) => {
      assert.deepEqual(result.closed, ['return-transition-failure-session'],
        'an accepted session is closed if returning to Reader fails');
      assert.equal(result.reads, 0);
      assert.equal(result.sameDocument, true);
      assert.equal(result.editing, true, 'a failed Reader transition leaves the existing editor mode intact');
      assert.equal(result.reported, true);
    };
    if (process.env.MV_EMPTY_ALERT_CHAIN_ONLY === '1') {
      const precedingAlertState = await evaluate(window, `(async () => {
        const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
        const preview = document.querySelector('#editorPreview'), source = document.querySelector('#markdownSource');
        if (toggle.getAttribute('aria-pressed') === 'true') await __act(toggle.click());
        await __act(reader.showDocument('alpha\\n\\nbeta', 'alerts.md')); await __act(toggle.click());
        const text = preview.querySelector('p').firstChild;
        preview.focus(); window.getSelection().setBaseAndExtent(text, 0, text, 5);
        await __act(document.querySelector('[data-command="alert"]').click());
        const dialog = document.querySelector('#visualEditDialog');
        dialog.querySelector('[name="operation"]').value = 'WARNING'; dialog.querySelector('form').requestSubmit();
        const visual = source.value, title = preview.querySelector('.markdown-alert-title')?.textContent;
        await __act(preview.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })));
        const undo = source.value;
        await __act(toggle.click()); await __act(reader.showDocument('one\\ntwo\\nthree', 'alerts.md')); await __act(toggle.click());
        await __act(document.querySelector('[data-view="source"]').click()); source.focus(); source.setSelectionRange(4, 7);
        await __act(document.querySelector('[data-command="alert"]').click());
        dialog.querySelector('[name="operation"]').value = 'TIP'; dialog.querySelector('form').requestSubmit();
        const sourceResult = source.value;
        source.value = '\\ntext'; (await __act(source.dispatchEvent(new Event('input', { bubbles: true }))));
        source.focus(); source.setSelectionRange(0, 0); await __act(document.querySelector('[data-command="alert"]').click());
        dialog.querySelector('form').requestSubmit();
        return { opened: true, visual, title, undo, source: sourceResult, leadingBlank: source.value,
          view: document.querySelector('#editorPanes').dataset.view };
      })()`);
      assert.equal(precedingAlertState.leadingBlank, '> [!NOTE]\n> \n\ntext');
      assertVisualPasteHistory(await runVisualPasteHistory());
      assertStoreOpenWhileEditing(await runStoreOpenWhileEditing());
      assertStoreOpenWhileEditing(await runStoreOpenWhileEditing(true));
      assertStoreOpenWhileEditing(await runStoreOpenWhileEditing(false, true));
      const chainedEmptyAlert = await evaluate(window, `(async () => {
        const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
        const preview = document.querySelector('#editorPreview'), source = document.querySelector('#markdownSource');
        if (document.body.classList.contains('is-editing')) await __act(toggle.click());
        await __act(reader.showDocument('', 'empty-alert.md')); await __act(toggle.click());
        if (!document.body.classList.contains('is-editing')) throw new Error('The empty-alert chain did not enter Edit mode');
        await __act(document.querySelector('[data-view="visual"]').click()); preview.focus();
        const range = document.createRange(), selection = window.getSelection();
        range.selectNodeContents(preview); range.collapse(true); selection.removeAllRanges(); selection.addRange(range);
        await __act(document.querySelector('[data-command="alert"]').click());
        const dialog = document.querySelector('#visualEditDialog'), opened = dialog.open;
        dialog.querySelector('form').requestSubmit();
        const focused = document.activeElement.matches('.markdown-alert [data-editable-list-link]');
        const active = { tag: document.activeElement?.tagName, id: document.activeElement?.id,
          className: document.activeElement?.className };
        await __act(document.execCommand('insertText', false, 'hello'));
        return { opened, focused, active, source: source.value,
          editing: document.body.classList.contains('is-editing'), dialogOpen: dialog.open,
          view: document.querySelector('#editorPanes').dataset.view,
          html: preview.querySelector('.markdown-alert')?.outerHTML };
      })()`);
      safeLog('log', `Empty-alert preceding-suite chain: ${JSON.stringify({ precedingAlertState, chainedEmptyAlert })}`);
      assert.deepEqual({ opened: chainedEmptyAlert.opened, focused: chainedEmptyAlert.focused, source: chainedEmptyAlert.source },
        { opened: true, focused: true, source: '> [!NOTE]\n> hello' },
        `empty alert after the prior alert/paste/store-open cases; state=${JSON.stringify(chainedEmptyAlert)}`);
      return;
    }
    if (process.env.MV_VISUAL_PASTE_HISTORY_ONLY === '1') {
      assertVisualPasteHistory(await runVisualPasteHistory());
      safeLog('log', 'Focused Visual custom-paste undo/redo check passed.');
      return;
    }
    if (process.env.MV_BROWSER_FILE_1GB_RANGE_ONLY === '1') {
      const syntheticByteLength = Number(process.env.MV_BROWSER_FILE_SYNTHETIC_BYTES || '1000000001');
      assert.ok(Number.isSafeInteger(syntheticByteLength) && syntheticByteLength > 1024 * 1024,
        'the synthetic browser File fixture must be a safely representable large byte length');
      await evaluate(window, `(async () => {
        const byteLength = ${JSON.stringify(syntheticByteLength)};
        const chunkBytes = 256 * 1024;
        const encoder = new TextEncoder();
        const header = encoder.encode('# Browser range-backed synthetic file\\n\\n');
        const tail = encoder.encode('\\n\\n## BROWSER_SYNTHETIC_TAIL\\n\\n');
        const pattern = encoder.encode(('A bounded browser File range is generated lazily. '.repeat(2560)) + '\\n\\n');
        const fixture = { byteLength, chunkBytes, ranges: [], textCalls: 0, closeCalls: 0, closed: false,
          previewAt: null, previewReads: null, previewText: '', progress: [], completed: null,
          startedAt: performance.now(), session: null };
        const tailStart = byteLength - tail.byteLength;
        const makeBytes = (start, end) => {
          const output = new Uint8Array(end - start);
          let position = start;
          while (position < end) {
            const targetOffset = position - start;
            if (position < header.byteLength) {
              const count = Math.min(end - position, header.byteLength - position);
              output.set(header.subarray(position, position + count), targetOffset);
              position += count;
            } else if (position >= tailStart) {
              const tailOffset = position - tailStart;
              const count = Math.min(end - position, tail.byteLength - tailOffset);
              output.set(tail.subarray(tailOffset, tailOffset + count), targetOffset);
              position += count;
            } else {
              const patternOffset = (position - header.byteLength) % pattern.byteLength;
              const count = Math.min(end - position, pattern.byteLength - patternOffset, tailStart - position);
              output.set(pattern.subarray(patternOffset, patternOffset + count), targetOffset);
              position += count;
            }
          }
          return output.buffer;
        };
        const file = {
          name: 'browser-synthetic-1000000001.md',
          size: byteLength,
          slice(start, end) {
            if (fixture.closed) throw new Error('A range was read after the synthetic File session closed');
            if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || end > byteLength) {
              throw new RangeError('Invalid synthetic File slice');
            }
            fixture.ranges.push([start, end]);
            const length = end - start;
            if (length > chunkBytes) throw new Error('The browser File adapter requested an oversized range');
            return { async arrayBuffer() { return makeBytes(start, end); } };
          },
          async text() { fixture.textCalls += 1; throw new Error('The browser File route must not call File.text()'); },
        };
        const progress = document.querySelector('#documentOpenProgress');
        const progressDescriptor = Object.getOwnPropertyDescriptor(HTMLProgressElement.prototype, 'value');
        Object.defineProperty(progress, 'value', {
          configurable: true,
          get() { return progressDescriptor.get.call(progress); },
          set(value) {
            fixture.progress.push({ value: Number(value), phase: document.querySelector('#documentOpenStatus')?.dataset.phase || '' });
            progressDescriptor.set.call(progress, value);
          },
        });
        document.addEventListener('markdownvision:documentchanged', (event) => {
          if (event.detail?.preview && fixture.previewAt === null) {
            fixture.previewAt = performance.now();
            fixture.previewReads = fixture.ranges.length;
            fixture.previewText = event.detail.content || '';
          }
        });
        document.addEventListener('markdownvision:documentopencomplete', (event) => {
          fixture.completed = { at: performance.now(), ...event.detail };
        }, { once: true });
        const originalCreateSession = window.createBrowserFileSession;
        if (typeof originalCreateSession !== 'function') throw new Error('Browser File session factory is unavailable');
        window.createBrowserFileSession = (selectedFile, documentId, saveHost) => {
          const session = originalCreateSession(selectedFile, documentId, saveHost);
          const close = session.close;
          session.close = async () => {
            fixture.closeCalls += 1;
            fixture.closed = true;
            return close.call(session);
          };
          fixture.session = session;
          return session;
        };
        const input = document.querySelector('#fileInput');
        Object.defineProperty(input, 'files', {
          configurable: true,
          get() { return { 0: file, length: 1, item(index) { return index === 0 ? file : null; } }; },
        });
        window.__browserSyntheticFileFixture = fixture;
        await __act(input.dispatchEvent(new Event('change', { bubbles: true })));
      })()`);
      await waitFor(window, `window.__browserSyntheticFileFixture.completed
        && window.markdownVisionReader.getDocument()?.loading !== true
        && window.markdownVisionReader.getDocument()?.documentStore?.length === window.__browserSyntheticFileFixture.byteLength`,
      'synthetic browser File completes through the real input and range-backed store route', 180000);
      const browserSyntheticResult = await evaluate(window, `new Promise(async (resolve, reject) => {
        try {
          const fixture = window.__browserSyntheticFileFixture;
          const reader = window.markdownVisionReader;
          const store = reader.getDocument()?.documentStore;
          if (!store || store.length !== fixture.byteLength) throw new Error('The browser File did not retain an exact-length store');
          const input = document.querySelector('#searchInput');
          document.querySelector('#searchButton').click();
          input.value = 'BROWSER_SYNTHETIC_TAIL';
          input.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: input.value, bubbles: true }));
          const searchDeadline = Date.now() + 120000;
          const getActiveMatch = () => window.CSS?.highlights?.get('markdown-search-active');
          while ((searchMatchCount !== 1 || !getActiveMatch()?.size) && Date.now() < searchDeadline) {
            await new Promise((done) => setTimeout(done, 25));
          }
          if (searchMatchCount !== 1 || !getActiveMatch()?.size) {
            throw new Error('Tail Find did not render one selected synthetic marker: count=' + searchMatchCount);
          }
          const match = getActiveMatch();
          const matchText = match?.size ? [...match][0].toString() : '';
          if (matchText !== 'BROWSER_SYNTHETIC_TAIL') throw new Error('Tail Find selected unexpected text: ' + JSON.stringify(matchText));
          const beforeClose = { closeCalls: fixture.closeCalls, textCalls: fixture.textCalls };
          await store.dispose();
          const completedRanges = fixture.ranges.length;
          const maxRangeBytes = Math.max(...fixture.ranges.map(([start, end]) => end - start));
          const sorted = [...fixture.progress].map(({ value }) => value);
          const monotonicProgress = sorted.every((value, index) => index === 0 || value + 1e-9 >= sorted[index - 1]);
          resolve({ byteLength: fixture.byteLength, chunkBytes: fixture.chunkBytes, ranges: completedRanges,
            maxRangeBytes, firstRange: fixture.ranges[0], lastRange: fixture.ranges.at(-1), textCalls: fixture.textCalls,
            previewAtMs: fixture.previewAt === null ? null : fixture.previewAt - fixture.startedAt,
            previewReads: fixture.previewReads, previewText: fixture.previewText, completed: fixture.completed,
            progressCount: sorted.length, monotonicProgress, finalProgress: sorted.at(-1), progress: fixture.progress,
            findCount: searchMatchCount, matchText, visibleTail: document.querySelector('#markdownOutput').textContent.includes('BROWSER_SYNTHETIC_TAIL'),
            beforeClose, closeCalls: fixture.closeCalls, closed: fixture.closed,
            rangeBoundsValid: fixture.ranges.every(([start, end]) => start >= 0 && end >= start && end <= fixture.byteLength && end - start <= fixture.chunkBytes) });
        } catch (error) { reject(error); }
      })`);
      assert.equal(browserSyntheticResult.byteLength, syntheticByteLength);
      assert.ok(browserSyntheticResult.ranges > Math.ceil(syntheticByteLength / (256 * 1024)),
        `the File-like adapter generated many bounded ranges (${browserSyntheticResult.ranges})`);
      assert.ok(browserSyntheticResult.rangeBoundsValid, 'every synthetic File slice stays within the advertised file and chunk bounds');
      assert.ok(browserSyntheticResult.maxRangeBytes <= 256 * 1024, 'no requested File slice exceeds 256 KiB');
      assert.equal(browserSyntheticResult.textCalls, 0, 'the browser route never materializes File.text()');
      assert.ok(browserSyntheticResult.previewAtMs !== null && browserSyntheticResult.previewReads < browserSyntheticResult.ranges,
        'Reader preview appears before all file ranges are read');
      assert.ok(browserSyntheticResult.previewReads <= 4, 'first Reader content is available after only a few bounded ranges');
      assert.ok(browserSyntheticResult.previewText.includes('Browser range-backed synthetic file'), 'the early preview contains the generated header');
      assert.ok(browserSyntheticResult.completed && browserSyntheticResult.completed.loading === false);
      assert.ok(browserSyntheticResult.progressCount > 0, 'large browser-file loading exposes progress');
      assert.ok(browserSyntheticResult.monotonicProgress, `browser-file progress is monotonic: ${JSON.stringify(browserSyntheticResult.progress)}`);
      assert.equal(browserSyntheticResult.finalProgress, 1, 'browser-file progress reaches completion');
      assert.equal(browserSyntheticResult.findCount, 1, 'tail Find locates the generated marker exactly once');
      assert.equal(browserSyntheticResult.matchText, 'BROWSER_SYNTHETIC_TAIL');
      assert.equal(browserSyntheticResult.visibleTail, true, 'the tail marker renders through the shared store');
      assert.equal(browserSyntheticResult.beforeClose.closeCalls, 0);
      assert.equal(browserSyntheticResult.beforeClose.textCalls, 0);
      assert.equal(browserSyntheticResult.closeCalls, 1, 'disposing the browser-file store closes its local session exactly once');
      assert.equal(browserSyntheticResult.closed, true);
      safeLog('log', `Synthetic browser File range adapter passed (${browserSyntheticResult.byteLength} bytes, ${browserSyntheticResult.ranges} reads, max ${browserSyntheticResult.maxRangeBytes} bytes/read, preview ${browserSyntheticResult.previewAtMs.toFixed(0)} ms after ${browserSyntheticResult.previewReads} reads, progress ${browserSyntheticResult.progressCount} updates (${browserSyntheticResult.monotonicProgress ? 'monotonic' : 'nonmonotonic'} to ${browserSyntheticResult.finalProgress}), tail Find=${browserSyntheticResult.findCount}, close=${browserSyntheticResult.closeCalls}). This validates the adapter, not a supported browser picker.`);
      return;
    }
    if (process.env.MV_CONTEXT_COLLECTION_FAILURE_ONLY === '1') {
      await evaluate(window, `(async () => {
        const OriginalWorker = window.Worker;
        window.__contextFailureFixture = { injected: 0, originalWorker: OriginalWorker };
        window.Worker = class extends OriginalWorker {
          postMessage(message, ...args) {
            if (message?.type === 'stream-start' && message.sourceLengthUpperBound) {
              window.__contextFailureFixture.injected++;
              setTimeout(async () => (await __act(this.dispatchEvent(new MessageEvent('message', {
                data: { type: 'error', message: 'injected context failure' },
              })))), 0);
              return;
            }
            return super.postMessage(message, ...args);
          }
        };
        const text = '[Forward][later]\\r\\n\\r\\n' + 'unicode 🐝 text\\r\\n\\r\\n'.repeat(30000)
          + '[later]: https://example.test/fallback\\r\\n';
        const transfer = new DataTransfer();
        transfer.items.add(new File([text], 'context-fallback.md', { type: 'text/markdown' }));
        const input = document.querySelector('#fileInput');
        input.files = transfer.files;
        await __act(input.dispatchEvent(new Event('change', { bubbles: true })));
      })()`);
      await waitFor(window, `document.title === 'context-fallback.md'
        && window.markdownVisionReader.getDocument()?.loading !== true
        && !!document.querySelector('#markdownOutput a[href="https://example.test/fallback"]')`,
      'fallback renders a forward reference after the indexing collector fails', 30000);
      const failureResult = await evaluate(window, `(() => {
        const result = { injected: window.__contextFailureFixture.injected,
          href: document.querySelector('#markdownOutput a')?.getAttribute('href') };
        window.Worker = window.__contextFailureFixture.originalWorker;
        return result;
      })()`);
      assert.equal(failureResult.injected, 1);
      assert.equal(failureResult.href, 'https://example.test/fallback');
      safeLog('log', 'Failed indexing context collection falls back to the full reference pass.');
      app.quit();
      return;
    }
    if (process.env.MV_BROWSER_FILE_STORE_ONLY === '1') {
      await evaluate(window, `(async () => {
        const browserSaveState = { pickerCalls: 0, writes: [], closed: false, aborted: false, file: null };
        window.__browserSaveState = browserSaveState;
        window.showSaveFilePicker = async ({ suggestedName }) => {
          browserSaveState.pickerCalls += 1;
          const name = 'browser-saved.md';
          return {
            name,
            async createWritable() {
              return {
                async write(bytes) { browserSaveState.writes.push(bytes.slice()); },
                async close() {
                  browserSaveState.closed = true;
                  browserSaveState.file = new File(browserSaveState.writes, name, { type: 'text/markdown' });
                },
                async abort() { browserSaveState.aborted = true; },
              };
            },
            async getFile() { return browserSaveState.file; },
          };
        };
        const source = '[Browser reference][later] 🐝 and [Multiline][long label]\\n\\n'
          + ('Browser-selected paragraph remains range-backed.\\n\\n'.repeat(9000))
          + '[later]: https://example.test/browser-reference\\n\\n'
          + '[long\\nlabel]: https://example.test/multiline-reference\\n\\nBROWSER_FILE_TAIL';
        const file = new File([source], 'browser-picked.md', { type: 'text/markdown' });
        const nativeText = file.text.bind(file);
        let textCalls = 0;
        const ranges = [];
        Object.defineProperty(file, 'text', { value: () => { textCalls += 1; return nativeText(); } });
        const nativeSlice = file.slice.bind(file);
        Object.defineProperty(file, 'slice', { value: (start, end, type) => {
          ranges.push([start, end]);
          return nativeSlice(start, end, type);
        }});
        const transfer = new DataTransfer();
        transfer.items.add(file);
        const input = document.querySelector('#fileInput');
        input.files = transfer.files;
        window.__browserFileFixture = { file, source, ranges, get textCalls() { return textCalls; } };
        await __act(input.dispatchEvent(new Event('change', { bubbles: true })));
      })()`);
      await waitFor(window, `document.title === 'browser-picked.md'
        && window.markdownVisionReader.getDocument()?.loading !== true
        && window.markdownVisionReader.getDocument()?.documentStore?.length === window.__browserFileFixture.source.length`,
      'browser-picked file completes through the shared range-backed store', 30000);
      const browserFileResult = await evaluate(window, `({ textCalls: window.__browserFileFixture.textCalls,
        ranges: window.__browserFileFixture.ranges,
        storeLength: window.markdownVisionReader.getDocument()?.documentStore?.length,
        title: document.title, loading: window.markdownVisionReader.getDocument()?.loading,
        referenceResolved: Boolean(document.querySelector('#markdownOutput a[href="https://example.test/browser-reference"]')),
        multilineReferenceResolved: Boolean(document.querySelector('#markdownOutput a[href="https://example.test/multiline-reference"]')),
        tailVisible: document.querySelector('#markdownOutput').textContent.includes('BROWSER_FILE_TAIL'),
        cancelHidden: document.querySelector('#cancelDocumentRead').hidden })`);
      assert.equal(browserFileResult.textCalls, 0, 'browser file import never materializes the full File.text() string');
      assert.ok(browserFileResult.ranges.length >= 2, 'browser file import reads bounded Blob slices');
      assert.equal(browserFileResult.storeLength, await evaluate(window, 'window.__browserFileFixture.source.length'));
      assert.equal(browserFileResult.title, 'browser-picked.md');
      assert.equal(browserFileResult.loading, false);
      assert.equal(browserFileResult.tailVisible, true, 'the last part of the range-backed browser file renders');
      assert.equal(browserFileResult.referenceResolved, true, 'the indexed pass retains a forward reference in Unicode source');
      assert.equal(browserFileResult.multilineReferenceResolved, true,
        'the shared store detects and resolves a multiline forward reference definition');
      assert.equal(browserFileResult.cancelHidden, true, 'the loading cancel control is cleared after completion');
      safeLog('log', `Browser file import uses ${browserFileResult.ranges.length} bounded Blob reads and remains store-backed.`);
      const browserFileSave = await evaluate(window, `new Promise(async (resolve, reject) => {
        try {
          const reader = window.markdownVisionReader;
          const toggle = document.querySelector('#editorToggle');
          const saveAs = document.querySelector('#editorSaveAs');
          if (toggle.disabled || saveAs.disabled) throw new Error('A browser file with streaming Save As support remained read-only');
          toggle.click();
          const activationDeadline = Date.now() + 10000;
          while (!document.body.classList.contains('is-editing') && Date.now() < activationDeadline) {
            await new Promise((done) => setTimeout(done, 20));
          }
          const source = document.querySelector('#markdownSource');
          if (!document.body.classList.contains('is-editing') || source.readOnly) throw new Error('The browser paged editor did not activate');
          const edit = '\\nBROWSER_FILE_EDITED';
          source.setRangeText(edit, source.value.length, source.value.length, 'end');
          source.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: edit, bubbles: true }));
          const editDeadline = Date.now() + 10000;
          while (reader.isEditingDocumentBusy() && Date.now() < editDeadline) await new Promise((done) => setTimeout(done, 20));
          const storeBeforeSave = reader.getDocument().documentStore;
          const currentSourceText = await storeBeforeSave.readTextRange(0, storeBeforeSave.length);
          const expectedText = currentSourceText;
          const preSaveTail = await storeBeforeSave.readTextRange(Math.max(0, storeBeforeSave.length - 80), storeBeforeSave.length);
          if (!reader.hasUnsavedChanges()) throw new Error('The browser paged edit did not become dirty');
          saveAs.click();
          const saveDeadline = Date.now() + 30000;
          while ((reader.hasUnsavedChanges() || !window.__browserSaveState.closed) && Date.now() < saveDeadline) {
            await new Promise((done) => setTimeout(done, 25));
          }
          if (reader.hasUnsavedChanges() || !window.__browserSaveState.closed) {
            throw new Error('Browser streaming Save As did not finish: ' + document.querySelector('#editorSaveError').textContent);
          }
          const saved = window.__browserSaveState.file;
          const savedText = await saved.text();
          resolve({ pickerCalls: window.__browserSaveState.pickerCalls, writtenBytes: window.__browserSaveState.writes
            .reduce((total, bytes) => total + bytes.byteLength, 0), savedLength: saved.size,
            savedTextMatches: savedText === expectedText, savedTail: savedText.slice(-80), expectedTail: expectedText.slice(-80),
            preSaveTail, currentSourceTail: source.value.slice(-80), storeMarkerIndex: currentSourceText.indexOf('BROWSER_FILE_EDITED'),
            storeMarkerTail: currentSourceText.indexOf('BROWSER_FILE_EDITED') >= 0
              ? currentSourceText.slice(currentSourceText.indexOf('BROWSER_FILE_EDITED') - 20,
                currentSourceText.indexOf('BROWSER_FILE_EDITED') + 40) : '',
            savedTextLength: savedText.length, expectedLength: expectedText.length,
            reopenedStoreLength: reader.getDocument()?.documentStore?.length,
            title: document.title, fallbackAborted: window.__browserSaveState.aborted });
        } catch (error) { reject(error); }
      })`);
      assert.equal(browserFileSave.pickerCalls, 1, 'browser Save As opens one file picker');
      assert.equal(browserFileSave.savedTextMatches, true,
        'browser Save As writes the paged edit and original tail exactly: ' + JSON.stringify(browserFileSave));
      assert.ok(browserFileSave.storeMarkerIndex >= 0, 'the range-backed browser editor applies the source edit to its store');
      assert.equal(browserFileSave.savedLength, browserFileSave.writtenBytes,
        'browser Save As writes exactly the streamed byte count');
      assert.equal(browserFileSave.reopenedStoreLength, browserFileSave.savedTextLength,
        'the reopened store reports UTF-16 text length after bounded UTF-8 reads');
      assert.equal(browserFileSave.title, 'browser-saved.md');
      assert.equal(browserFileSave.fallbackAborted, false);
      await evaluate(window, `(async () => {
        const source = '{"literal":"*still code*","truth":true}\\n';
        const file = new File([source], 'browser-picked.json', { type: 'application/json' });
        Object.defineProperty(file, 'text', { value: () => { throw new Error('JSON import called File.text()'); } });
        const transfer = new DataTransfer();
        transfer.items.add(file);
        const input = document.querySelector('#fileInput');
        input.files = transfer.files;
        window.__browserJsonFixture = { source };
        await __act(input.dispatchEvent(new Event('change', { bubbles: true })));
      })()`);
      await waitFor(window, `document.title === 'browser-picked.json'
        && window.markdownVisionReader.getDocument()?.loading !== true
        && window.markdownVisionReader.getDocument()?.documentStore?.length === window.__browserJsonFixture.source.length`,
      'browser-picked JSON uses the store-backed Reader path', 30000);
      const browserJsonResult = await evaluate(window, `(() => {
        const pre = document.querySelector('#markdownOutput pre.large-code-fragment');
        return { codeText: pre?.querySelector('code')?.textContent || '',
          storeLength: window.markdownVisionReader.getDocument()?.documentStore?.length,
          documentText: document.querySelector('#markdownOutput').textContent };
      })()`);
      assert.equal(browserJsonResult.storeLength, await evaluate(window, 'window.__browserJsonFixture.source.length'));
      assert.equal(browserJsonResult.codeText, await evaluate(window, 'window.__browserJsonFixture.source'),
        'JSON punctuation stays literal inside the streamed code view');
      assert.ok(!browserJsonResult.documentText.includes('still code</em>'),
        'Markdown emphasis syntax is not applied to standalone JSON');
      const printedJson = await evaluate(window, `new Promise((resolve, reject) => {
        const original = window.desktop.printMarkdown;
        const timeout = setTimeout(() => { window.desktop.printMarkdown = original;
          reject(new Error('Store-backed JSON Print check timed out')); }, 20000);
        window.desktop.printMarkdown = async () => {
          const code = document.querySelector('#printDocument pre.large-code-fragment code');
          window.__printedBrowserJson = code?.textContent || '';
          return true;
        };
        window.markdownVisionReader.printDocument().then(() => {
          clearTimeout(timeout);
          window.desktop.printMarkdown = original;
          resolve(window.__printedBrowserJson);
        }, (error) => {
          clearTimeout(timeout);
          window.desktop.printMarkdown = original;
          reject(error);
        });
      })`);
      assert.equal(printedJson, await evaluate(window, 'window.__browserJsonFixture.source'),
        'store-backed JSON Print preserves literal code content');
      return;
    }
    if (process.env.MV_STORE_OPEN_WHILE_EDITING_ONLY === '1') {
      assertStoreOpenWhileEditing(await runStoreOpenWhileEditing());
      const osOpenResult = await runStoreOpenWhileEditing(true);
      assertStoreOpenWhileEditing(osOpenResult);
      assertStoreOpenWhileEditing(await runStoreOpenWhileEditing(false, true));
      assertOsOpenKeepsDirtyDraft(await runOsOpenKeepsDirtyDraft());
      assertOpenTransitionFailureCleanup(await runOpenTransitionFailureClosesSession());
      safeLog('log', 'Focused picker, OS-open, dirty-draft guard, progressive Reader, and post-load store-edit checks passed.');
      return;
    }
    if (process.env.MV_PAGED_MARKDOWN_CONTEXT_ONLY === '1') {
      await waitFor(window, '!window.markdownVisionReader.isOpeningDocument()', 'initial empty document-open completion', 10000);
      const contextResult = await evaluate(window, `(async () => {
        try {
        const reader = window.markdownVisionReader;
        const toggle = document.querySelector('#editorToggle');
        const source = document.querySelector('#markdownSource');
        const viewSource = document.querySelector('.editor-views [data-view="source"]');
        let sequence = 0;
        let currentStore = null;
        const openStore = async (text, name) => {
          if (document.body.classList.contains('is-editing')) toggle.click();
          const bytes = new TextEncoder().encode(text);
          const id = 'markdown-context-' + (++sequence);
          let reads = 0;
          const session = { byteLength: bytes.length, chunkBytes: 256 * 1024,
            async readRange(offset) { reads += 1; return bytes.slice(offset, offset + 256 * 1024); },
            async closeSession() {} };
          const saveHost = { async beginSave() { return { status: 'started', saveId: 'context-save' }; },
            async beginSaveAs() { return { status: 'started', saveId: 'context-save-as' }; },
            async writeSaveChunk() { return true; }, async commitSave() { return { status: 'saved' }; },
            async cancelSave() { return true; } };
          const rendered = new Promise((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error('Markdown context render timed out: ' + name)), 30000);
            const complete = () => {
              const opened = reader.getDocument();
              if (opened?.documentId !== id || opened.loading === true) return;
              clearTimeout(timeout);
              document.removeEventListener('markdownvision:documentopencomplete', complete);
              resolve();
            };
            document.addEventListener('markdownvision:documentopencomplete', complete);
          });
          await window.__desktopFixture.emitOpen({ name, documentId: id,
            fileSession: { ...session, id, saveHost } });
          await rendered;
          const store = reader.getDocument()?.documentStore;
          if (!store) throw new Error('The accepted file open did not install a shared store for ' + name);
          currentStore = store;
          toggle.click();
          await new Promise((resolve, reject) => {
            const deadline = Date.now() + 10000;
            const poll = () => {
              if (document.body.classList.contains('is-editing') && !toggle.disabled) return resolve();
              if (Date.now() >= deadline) return reject(new Error('Editor did not finish hydrating for ' + name + ': '
                + JSON.stringify({ documentId: reader.getDocument()?.documentId, loading: reader.getDocument()?.loading,
                  opening: reader.isOpeningDocument(), rendering: reader.isLargeDocumentRendering(),
                  toggleDisabled: toggle.disabled, statusHidden: document.querySelector('#documentOpenStatus').hidden,
                  editing: document.body.classList.contains('is-editing') })));
              setTimeout(poll, 10);
            };
            poll();
          });
          viewSource.click();
          return { store, reads };
        };
        const selectSource = (target) => {
          const at = source.value.indexOf(target);
          if (at < 0) throw new Error('Source window does not contain ' + target + ' (length ' + source.value.length + ')');
          source.focus();
          source.setSelectionRange(at, at + target.length);
          source.dispatchEvent(new Event('select', { bubbles: true }));
          return at;
        };
        const attempt = async (text, name, target, command) => {
          const { store } = await openStore(text, name);
          const at = selectSource(target);
          await new Promise((resolve) => setTimeout(resolve, 30));
          const button = document.querySelector('#editorTools [data-command="' + command + '"]');
          const revision = store.revision;
          const before = source.value;
          const context = reader.getMarkdownSourceContext(at + (reader.getDocument().documentStore === store
            ? Number(source.dataset.sourceStart || 0) : 0), at + target.length, store, store.revision);
          const disabled = button.disabled;
          button.click();
          if (command === 'link' && !disabled) {
            await new Promise((resolve, reject) => {
              const deadline = Date.now() + 5000;
              const poll = () => {
                if (document.querySelector('#visualEditDialog').open) return resolve();
                if (Date.now() >= deadline) return reject(new Error('Link dialog did not open for ' + name));
                setTimeout(poll, 10);
              };
              poll();
            });
            const dialog = document.querySelector('#visualEditDialog');
            if (name === 'table-link.md') {
              dialog.querySelector('[name="label"]').value = 'TABLE|LINK|TARGET';
              dialog.querySelector('[name="url"]').value = 'https://example.test/generated|path';
            } else if (name === 'existing-table-link.md') {
              dialog.querySelector('[name="label"]').value = 'EDITED|TABLE|LABEL';
              dialog.querySelector('[name="url"]').value = 'https://example.test/existing|path';
            } else if (name === 'existing-table-url-only.md') {
              dialog.querySelector('[name="url"]').value = 'https://example.test/url-only|path';
            } else if (name === 'existing-link.md') {
              dialog.querySelector('[name="url"]').value = 'https://example.test/edited';
            } else dialog.querySelector('[name="url"]').value = 'https://example.test/generated';
            dialog.querySelector('form').requestSubmit();
          }
          await new Promise((resolve) => setTimeout(resolve, 30));
          const afterTarget = name === 'table-link.md' ? 'TABLE\\|LINK\\|TARGET'
            : name === 'existing-table-link.md' ? 'EDITED\\|TABLE\\|LABEL' : target;
          const afterLocal = source.value.indexOf(afterTarget);
          const afterStart = Number(source.dataset.sourceStart || 0) + Math.max(0, afterLocal);
          const afterContext = reader.getMarkdownSourceContext(afterStart, afterStart + afterTarget.length,
            store, store.revision);
          const paragraphFormattingBlockedAfter = document.querySelector('#editorTools [data-command="bold"]').disabled;
          return { disabled, disabledAfter: button.disabled, title: button.title, description: button.getAttribute('aria-description'),
            unchanged: source.value === before && store.revision === revision, value: source.value, context, afterContext,
            paragraphFormattingBlockedAfter };
        };
        const retoggleHtmlMark = async (command, target, open, close) => {
          const store = reader.getDocument()?.documentStore;
          const button = document.querySelector('#editorTools [data-command="' + command + '"]');
          const wrapped = open + target + close;
          const wrappedAt = source.value.indexOf(wrapped);
          if (wrappedAt < 0) throw new Error('Expected wrapped selection for ' + command);
          source.focus();
          source.setSelectionRange(wrappedAt, wrappedAt + wrapped.length);
          source.dispatchEvent(new Event('select', { bubbles: true }));
          await new Promise((resolve) => setTimeout(resolve, 0));
          const enabled = !button.disabled;
          if (!enabled || !store) return { enabled, unwrapped: false, value: source.value };
          const revision = store.revision;
          button.click();
          const deadline = Date.now() + 5000;
          while (store.revision <= revision) {
            if (Date.now() >= deadline) throw new Error('Retoggling ' + command + ' did not commit');
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
          return { enabled, unwrapped: true, value: source.value };
        };
        const checkHtmlMarkBodyBlocked = async (command, target) => {
          const button = document.querySelector('#editorTools [data-command="' + command + '"]');
          const targetAt = source.value.indexOf(target);
          if (targetAt < 0) throw new Error('Expected marked body for ' + command);
          const before = source.value;
          source.focus();
          source.setSelectionRange(targetAt, targetAt + target.length);
          source.dispatchEvent(new Event('select', { bubbles: true }));
          await new Promise((resolve) => setTimeout(resolve, 0));
          const disabled = button.disabled;
          button.click();
          await new Promise((resolve) => setTimeout(resolve, 30));
          return { disabled, unchanged: source.value === before, value: source.value };
        };
        const progressiveSource = '# Heading\\n\\nEARLY_EDIT_TARGET\\n\\n'
          + 'Ordinary content stays in its own paragraph.\\n\\n'.repeat(18000)
          + 'PROGRESSIVE_TAIL_TARGET\\n\\n[future]: https://example.test/future\\n';
        const progressiveDocument = await openStore(progressiveSource, 'progressive-context.md');
        const originalProgressiveRead = progressiveDocument.store.readTextRange.bind(progressiveDocument.store);
        let collectReads = 0;
        let progressReads = 0;
        let releaseCollectRead;
        let notifyCollectRead;
        const collectReadHeld = new Promise((resolve) => { notifyCollectRead = resolve; });
        const collectReadGate = new Promise((resolve) => { releaseCollectRead = resolve; });
        let releaseProgressRead;
        let notifyProgressRead;
        const progressReadHeld = new Promise((resolve) => { notifyProgressRead = resolve; });
        const progressReadGate = new Promise((resolve) => { releaseProgressRead = resolve; });
        progressiveDocument.store.readTextRange = async (start, end, options) => {
          if (options?.signal && markdownContextRebuild?.mode === 'collect' && ++collectReads === 3) {
            notifyCollectRead();
            await collectReadGate;
          } else if (options?.signal && markdownContextRebuild?.mode === 'render' && ++progressReads === 3) {
            notifyProgressRead();
            await progressReadGate;
          }
          return originalProgressiveRead(start, end, options);
        };
        source.setRangeText('\\n', 1, 1, 'end');
        source.dispatchEvent(new InputEvent('input', { inputType: 'insertLineBreak', bubbles: true }));
        const progressiveCommitDeadline = Date.now() + 5000;
        while (progressiveDocument.store.revision === 0 && Date.now() < progressiveCommitDeadline) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        const progressiveRevision = progressiveDocument.store.revision;
        const earlyOffset = progressiveSource.indexOf('EARLY_EDIT_TARGET') + 1;
        await Promise.race([collectReadHeld, new Promise((_, reject) => setTimeout(
          () => reject(new Error('The global context collection did not reach the held read')), 10000))]);
        const beforeGlobalCollection = reader.getMarkdownSourceContext(earlyOffset, earlyOffset + 5,
          progressiveDocument.store, progressiveRevision);
        releaseCollectRead();
        await Promise.race([progressReadHeld, new Promise((_, reject) => setTimeout(
          () => reject(new Error('The progressive context scan did not reach the held read')), 10000))]);
        const progressiveDeadline = Date.now() + 5000;
        let progressiveEarly;
        do {
          progressiveEarly = reader.getMarkdownSourceContext(earlyOffset, earlyOffset + 5,
            progressiveDocument.store, progressiveRevision);
          if (progressiveEarly.safe) break;
          await new Promise((resolve) => setTimeout(resolve, 20));
        } while (Date.now() < progressiveDeadline);
        const progressiveTailOffset = progressiveSource.indexOf('PROGRESSIVE_TAIL_TARGET') + 1;
        const progressiveTail = reader.getMarkdownSourceContext(progressiveTailOffset, progressiveTailOffset + 5,
          progressiveDocument.store, progressiveRevision);
        const progressiveLocal = source.value.indexOf('EARLY_EDIT_TARGET');
        source.focus();
        source.setSelectionRange(progressiveLocal, progressiveLocal + 'EARLY_EDIT_TARGET'.length);
        source.dispatchEvent(new Event('select', { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 150));
        const progressiveBold = document.querySelector('#editorTools [data-command="bold"]');
        const progressiveButtonEnabled = !progressiveBold.disabled;
        progressiveBold.click();
        const progressiveFormatDeadline = Date.now() + 5000;
        while (progressiveDocument.store.revision === progressiveRevision && Date.now() < progressiveFormatDeadline) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        const progressiveContext = { beforeGlobalCollection, early: progressiveEarly, tail: progressiveTail,
          buttonEnabled: progressiveButtonEnabled, formatted: source.value.includes('**EARLY_EDIT_TARGET**'),
          promotedRevision: readerMarkdownContextIndex?.baseRevision,
          promotedComplete: readerMarkdownContextIndex?.complete,
          afterFormat: reader.getMarkdownSourceContext(earlyOffset, earlyOffset + 5,
            progressiveDocument.store, progressiveDocument.store.revision) };
        releaseProgressRead();
        progressiveDocument.store.readTextRange = originalProgressiveRead;
        document.querySelector('#editorTools [data-command="undo"]').click();
        const progressiveUndoDeadline = Date.now() + 5000;
        while (progressiveDocument.store.revision !== progressiveRevision && Date.now() < progressiveUndoDeadline) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        document.querySelector('#editorTools [data-command="undo"]').click();
        const progressiveUndoAllDeadline = Date.now() + 5000;
        while (progressiveDocument.store.revision !== 0 && Date.now() < progressiveUndoAllDeadline) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        const denseSource = (String.fromCharCode(96) + 'code' + String.fromCharCode(96) + '\\n\\n').repeat(40000)
          + 'Ordinary prose remains editable after a dense section.\\n\\n'.repeat(10000)
          + 'DENSE_TAIL_TARGET';
        const denseDocument = await openStore(denseSource, 'dense-context.md');
        const denseTailOffset = denseSource.indexOf('DENSE_TAIL_TARGET');
        const denseContexts = {
          first: reader.getMarkdownSourceContext(1, 3, denseDocument.store, denseDocument.store.revision),
          tail: reader.getMarkdownSourceContext(denseTailOffset, denseTailOffset + 5,
            denseDocument.store, denseDocument.store.revision),
        };
        document.querySelector('#searchButton').click();
        const denseSearch = document.querySelector('#searchInput');
        denseSearch.value = 'DENSE_TAIL_TARGET';
        denseSearch.dispatchEvent(new Event('input', { bubbles: true }));
        const denseFindDeadline = Date.now() + 20000;
        while (source.value.slice(source.selectionStart, source.selectionEnd) !== 'DENSE_TAIL_TARGET'
            && Date.now() < denseFindDeadline) await new Promise((resolve) => setTimeout(resolve, 20));
        if (source.value.slice(source.selectionStart, source.selectionEnd) !== 'DENSE_TAIL_TARGET') {
          throw new Error('Find did not select the dense fixture tail');
        }
        source.focus();
        source.dispatchEvent(new Event('select', { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 50));
        const denseBold = document.querySelector('#editorTools [data-command="bold"]');
        denseContexts.boldEnabled = !denseBold.disabled;
        denseBold.click();
        const denseFormatDeadline = Date.now() + 5000;
        while (denseDocument.store.revision === 0 && Date.now() < denseFormatDeadline) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        denseContexts.formatted = source.value.includes('**DENSE_TAIL_TARGET**');
        document.querySelector('#editorTools [data-command="undo"]').click();
        const denseUndoDeadline = Date.now() + 5000;
        while (denseDocument.store.revision !== 0 && Date.now() < denseUndoDeadline) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        document.querySelector('#closeSearch').click();
        const createdSource = '[Before][long label]\\n\\nx[long\\nlabel]: https://example.test/created\\n';
        const createdDocument = await openStore(createdSource, 'created-multiline-reference.md');
        const createdDefinition = { initialNeedsContext: createdDocument.store.needsDocumentContext };
        const prefixPosition = source.value.indexOf('x[long');
        if (prefixPosition < 0) throw new Error('The multiline definition fixture was not loaded');
        source.setRangeText('', prefixPosition, prefixPosition + 1, 'end');
        source.dispatchEvent(new InputEvent('input', { inputType: 'deleteContentForward', bubbles: true }));
        const createdDeadline = Date.now() + 5000;
        while (createdDocument.store.revision === 0 && Date.now() < createdDeadline) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        createdDefinition.needsContext = createdDocument.store.needsDocumentContext;
        createdDefinition.pending = reader.getMarkdownSourceContext(1, 5, createdDocument.store, createdDocument.store.revision);
        const createdRebuildDeadline = Date.now() + 20000;
        do {
          createdDefinition.rebuilt = reader.getMarkdownSourceContext(1, 5, createdDocument.store, createdDocument.store.revision);
          if (createdDefinition.rebuilt.kind === 'link') break;
          await new Promise((resolve) => setTimeout(resolve, 25));
        } while (Date.now() < createdRebuildDeadline);
        document.querySelector('#editorTools [data-command="undo"]').click();
        const createdUndoDeadline = Date.now() + 5000;
        while (createdDocument.store.revision !== 0 && Date.now() < createdUndoDeadline) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        const existingSource = '[existing]: /existing\\n\\n' + createdSource;
        const existingDocument = await openStore(existingSource, 'additional-multiline-reference.md');
        const additionalDefinition = { initialNeedsContext: existingDocument.store.needsDocumentContext };
        const existingPrefixPosition = source.value.indexOf('x[long');
        source.setRangeText('', existingPrefixPosition, existingPrefixPosition + 1, 'end');
        source.dispatchEvent(new InputEvent('input', { inputType: 'deleteContentForward', bubbles: true }));
        const additionalCommitDeadline = Date.now() + 5000;
        while (existingDocument.store.revision === 0 && Date.now() < additionalCommitDeadline) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        const earlierReference = existingSource.indexOf('[Before]') + 1;
        additionalDefinition.pending = reader.getMarkdownSourceContext(earlierReference, earlierReference + 4,
          existingDocument.store, existingDocument.store.revision);
        const additionalRebuildDeadline = Date.now() + 20000;
        do {
          additionalDefinition.rebuilt = reader.getMarkdownSourceContext(earlierReference, earlierReference + 4,
            existingDocument.store, existingDocument.store.revision);
          if (additionalDefinition.rebuilt.kind === 'link') break;
          await new Promise((resolve) => setTimeout(resolve, 25));
        } while (Date.now() < additionalRebuildDeadline);
        document.querySelector('#editorTools [data-command="undo"]').click();
        const additionalUndoDeadline = Date.now() + 5000;
        while (existingDocument.store.revision !== 0 && Date.now() < additionalUndoDeadline) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        const htmlDependencySource = '[Earlier][target]\\n\\n<script>\\nbody\\n</script>\\n\\n[target]: /destination\\n';
        const htmlDependencyDocument = await openStore(htmlDependencySource, 'html-definition-dependency.md');
        const htmlDependency = { initial: reader.getMarkdownSourceContext(1, 5,
          htmlDependencyDocument.store, htmlDependencyDocument.store.revision) };
        const closingOffset = source.value.indexOf('</script>') + 5;
        source.setRangeText('x', closingOffset, closingOffset + 1, 'end');
        source.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: 'x', bubbles: true }));
        const htmlCommitDeadline = Date.now() + 5000;
        while (htmlDependencyDocument.store.revision === 0 && Date.now() < htmlCommitDeadline) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        htmlDependency.pending = reader.getMarkdownSourceContext(1, 5,
          htmlDependencyDocument.store, htmlDependencyDocument.store.revision);
        const htmlRebuildDeadline = Date.now() + 20000;
        do {
          htmlDependency.rebuilt = reader.getMarkdownSourceContext(1, 5,
            htmlDependencyDocument.store, htmlDependencyDocument.store.revision);
          if (htmlDependency.rebuilt.safe) break;
          await new Promise((resolve) => setTimeout(resolve, 25));
        } while (Date.now() < htmlRebuildDeadline);
        document.querySelector('#editorTools [data-command="undo"]').click();
        const htmlUndoDeadline = Date.now() + 5000;
        while (htmlDependencyDocument.store.revision !== 0 && Date.now() < htmlUndoDeadline) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        const quote = await attempt('> QUOTE_CONTEXT_TARGET', 'quote-context.md', 'QUOTE_CONTEXT_TARGET', 'list');
        const quoteInline = await attempt('> QUOTE_INLINE_TARGET', 'quote-inline.md', 'QUOTE_INLINE_TARGET', 'bold');
        const quoteCode = await attempt('> QUOTE_CODE_TARGET', 'quote-code.md', 'QUOTE_CODE_TARGET', 'code');
        const quoteLink = await attempt('> QUOTE_LINK_TARGET', 'quote-link.md', 'QUOTE_LINK_TARGET', 'link');
        const quotePrefix = await attempt('> QUOTE_PREFIX_TARGET', 'quote-prefix.md', '> QUOTE_PREFIX_TARGET', 'bold');
        const nestedQuotePrefix = await attempt('> > NESTED_QUOTE_PREFIX_TARGET', 'nested-quote-prefix.md',
          '> > NESTED_QUOTE_PREFIX_TARGET', 'bold');
        const listInline = await attempt('- LIST_INLINE_TARGET', 'list-inline.md', 'LIST_INLINE_TARGET', 'italic');
        const listUnderline = await attempt('- LIST_UNDERLINE_TARGET', 'list-underline.md', 'LIST_UNDERLINE_TARGET', 'underline');
        const listPrefix = await attempt('- LIST_PREFIX_TARGET', 'list-prefix.md', '- LIST_PREFIX_TARGET', 'bold');
        const table = await attempt('| A | B |\\n| --- | --- |\\n| TABLE_CONTEXT_TARGET | cell |',
          'table-context.md', 'TABLE_CONTEXT_TARGET', 'heading');
        const tableInline = await attempt('| A | B |\\n| --- | --- |\\n| TABLE_INLINE_TARGET | cell |',
          'table-inline.md', 'TABLE_INLINE_TARGET', 'bold');
        const tableCode = await attempt('| A | B |\\n| --- | --- |\\n| TABLE_CODE_TARGET | cell |',
          'table-code.md', 'TABLE_CODE_TARGET', 'code');
        const tableUnderline = await attempt('| A | B |\\n| --- | --- |\\n| TABLE_UNDERLINE_TARGET | cell |',
          'table-underline.md', 'TABLE_UNDERLINE_TARGET', 'underline');
        const tableHighlight = await attempt('| A | B |\\n| --- | --- |\\n| TABLE_HIGHLIGHT_TARGET | cell |',
          'table-highlight.md', 'TABLE_HIGHLIGHT_TARGET', 'highlight');
        const tableSpoiler = await attempt('| A | B |\\n| --- | --- |\\n| TABLE_SPOILER_TARGET | cell |',
          'table-spoiler.md', 'TABLE_SPOILER_TARGET', 'spoiler');
        const tableLink = await attempt('| A | B | C |\\n| --- | --- | --- |\\n| TABLE_LINK_TARGET | cell | third |',
          'table-link.md', 'TABLE_LINK_TARGET', 'link');
        const tableLinkFragment = document.createElement('div');
        tableLinkFragment.innerHTML = reader.render(tableLink.value);
        const tableLinkBodyRows = tableLinkFragment.querySelectorAll('tbody tr').length;
        const tableLinkCellCount = tableLinkFragment.querySelectorAll('tbody tr:first-child td').length;
        const tableLinkHref = tableLinkFragment.querySelector('tbody tr:first-child a')?.getAttribute('href');
        const existingTableLink = await attempt('| A | B | C |\\n| --- | --- | --- |\\n| [TABLE_EXISTING_TARGET](https://example.test/original) | cell | third |',
          'existing-table-link.md', '[TABLE_EXISTING_TARGET](https://example.test/original)', 'link');
        const existingTableLinkFragment = document.createElement('div');
        existingTableLinkFragment.innerHTML = reader.render(existingTableLink.value);
        const existingTableLinkBodyRows = existingTableLinkFragment.querySelectorAll('tbody tr').length;
        const existingTableLinkCellCount = existingTableLinkFragment.querySelectorAll('tbody tr:first-child td').length;
        const existingTableLinkHref = existingTableLinkFragment.querySelector('tbody tr:first-child a')?.getAttribute('href');
        const existingEscapedLabel = 'KEEP' + String.fromCharCode(92) + '|PIPE';
        const originalEscapedTableLink = '[' + existingEscapedLabel + '](https://example.test/old)';
        const existingTableUrlOnly = await attempt('| A | B | C |\\n| --- | --- | --- |\\n| '
          + originalEscapedTableLink + ' | cell | third |', 'existing-table-url-only.md',
          originalEscapedTableLink, 'link');
        const existingTableUrlOnlyFragment = document.createElement('div');
        existingTableUrlOnlyFragment.innerHTML = reader.render(existingTableUrlOnly.value);
        const existingTableUrlOnlyBodyRows = existingTableUrlOnlyFragment.querySelectorAll('tbody tr').length;
        const existingTableUrlOnlyCellCount = existingTableUrlOnlyFragment.querySelectorAll('tbody tr:first-child td').length;
        const existingTableUrlOnlyHref = existingTableUrlOnlyFragment.querySelector('tbody tr:first-child a')?.getAttribute('href');
        const tableRow = await attempt('| A | B |\\n| --- | --- |\\n| TABLE_ROW_TARGET | cell |',
          'table-row.md', '| TABLE_ROW_TARGET | cell |', 'bold');
        const tablePipe = await attempt('| A | B |\\n| :--- | ---: |\\n| TABLE_PIPE_TARGET | cell |',
          'table-pipe.md', '|', 'bold');
        const tableDelimiter = await attempt('| A | B |\\n| :--- | ---: |\\n| TABLE_DELIMITER_TARGET | cell |',
          'table-delimiter.md', '| :--- | ---: |', 'bold');
        const html = await attempt('<div>\\nHTML_CONTEXT_TARGET\\n</div>', 'html-context.md', 'HTML_CONTEXT_TARGET', 'bold');
        const tick = String.fromCharCode(96);
        const inlineCode = await attempt('plain ' + tick + 'INLINE_CODE_CONTEXT_TARGET' + tick + ' prose',
          'inline-code-context.md', 'INLINE_CODE_CONTEXT_TARGET', 'bold');
        const inlineCodeUnwrap = await attempt('plain ' + tick + 'CODE_UNWRAP_TARGET' + tick + ' prose',
          'inline-code-unwrap.md', 'CODE_UNWRAP_TARGET', 'code');
        const inlineCodeWholeSpan = await attempt('plain ' + tick + 'WHOLE_CODE_SPAN' + tick + ' prose',
          'inline-code-whole-span.md', tick + 'WHOLE_CODE_SPAN' + tick, 'code');
        const inlineCodePartialDelimiter = await attempt('plain ' + tick + 'PARTIAL_CODE_SPAN' + tick + ' prose',
          'inline-code-partial.md', tick, 'code');
        const inlineCodeOutside = await attempt('plain CODE_OUTSIDE_TARGET and ' + tick + 'OTHER_CODE' + tick + ' prose',
          'inline-code-outside.md', 'CODE_OUTSIDE_TARGET', 'code');
        const unsupportedMultiCode = await attempt('plain ' + tick + tick + 'MULTI' + tick + 'TICK' + tick + tick + ' prose',
          'inline-code-multi.md', 'MULTI' + tick + 'TICK', 'code');
        const caretCodeDoc = await openStore('plain ' + tick + 'CARET_CODE_TARGET' + tick + ' prose', 'caret-code.md');
        const caretCodeStart = source.value.indexOf('CARET_CODE_TARGET');
        source.focus();
        source.setSelectionRange(caretCodeStart + 3, caretCodeStart + 3);
        source.dispatchEvent(new Event('select', { bubbles: true }));
        const caretCodeButton = document.querySelector('#editorTools [data-command="code"]');
        const caretCodeEnabled = !caretCodeButton.disabled;
        const caretCodeRevision = caretCodeDoc.store.revision;
        caretCodeButton.click();
        await new Promise((resolve) => setTimeout(resolve, 30));
        const caretCodeSpan = tick + 'CARET_CODE_TARGET' + tick;
        const caretCodeMovedAfterSpan = source.selectionStart === source.value.indexOf(caretCodeSpan) + caretCodeSpan.length;
        const caretCodeUnchanged = caretCodeDoc.store.revision === caretCodeRevision;
        const linkTarget = await attempt('Text [LINK_LABEL](https://example.test/path) after.',
          'link-context.md', 'https://example.test/path', 'bold');
        const linkOtherText = await attempt('Text [LINK_LABEL](https://example.test/path) after.',
          'link-other-text.md', 'after', 'link');
        const existingLink = await attempt('Text [LINK_EDIT_TARGET](https://example.test/path) after.',
          'existing-link.md', '[LINK_EDIT_TARGET](https://example.test/path)', 'link');
        const inlineCodeCreated = await attempt('ordinary INLINE_CODE_CREATED prose',
          'inline-code-created.md', 'INLINE_CODE_CREATED', 'code');
        const createdCodeStore = reader.getDocument().documentStore;
        const createdCodeStart = source.value.indexOf('INLINE_CODE_CREATED');
        source.setSelectionRange(createdCodeStart, createdCodeStart + 'INLINE_CODE_CREATED'.length);
        source.dispatchEvent(new Event('select', { bubbles: true }));
        const createdCodeButton = document.querySelector('#editorTools [data-command="code"]');
        const createdCodeUnwrapEnabled = !createdCodeButton.disabled;
        const createdCodeRevision = createdCodeStore.revision;
        createdCodeButton.click();
        await new Promise((resolve, reject) => {
          const deadline = Date.now() + 5000;
          const poll = () => {
            if (createdCodeStore.revision > createdCodeRevision) return resolve();
            if (Date.now() >= deadline) return reject(new Error('Locally uncertain inline Code could not be toggled off'));
            setTimeout(poll, 10);
          };
          poll();
        });
        const createdCodeUnwrapped = source.value.includes('ordinary INLINE_CODE_CREATED prose')
          && !source.value.includes(tick + 'INLINE_CODE_CREATED' + tick);
        const underlineCreated = await attempt('ordinary UNDERLINE_CREATED prose',
          'underline-created.md', 'UNDERLINE_CREATED', 'underline');
        const underlineBodySelection = await checkHtmlMarkBodyBlocked('underline', 'UNDERLINE_CREATED');
        const underlineRetoggled = await retoggleHtmlMark('underline', 'UNDERLINE_CREATED', '<ins>', '</ins>');
        const highlightCreated = await attempt('ordinary HIGHLIGHT_CREATED prose',
          'highlight-created.md', 'HIGHLIGHT_CREATED', 'highlight');
        const highlightBodySelection = await checkHtmlMarkBodyBlocked('highlight', 'HIGHLIGHT_CREATED');
        const highlightRetoggled = await retoggleHtmlMark('highlight', 'HIGHLIGHT_CREATED', '<mark>', '</mark>');
        const spoilerCreated = await attempt('ordinary SPOILER_CREATED prose',
          'spoiler-created.md', 'SPOILER_CREATED', 'spoiler');
        const spoilerBodySelection = await checkHtmlMarkBodyBlocked('spoiler', 'SPOILER_CREATED');
        const spoilerRetoggled = await retoggleHtmlMark('spoiler', 'SPOILER_CREATED',
          '<span class="markdown-spoiler">', '</span>');
        const superscriptCreated = await attempt('ordinary SUPERSCRIPT_CREATED prose',
          'superscript-created.md', 'SUPERSCRIPT_CREATED', 'superscript');
        const superscriptBodySelection = await checkHtmlMarkBodyBlocked('superscript', 'SUPERSCRIPT_CREATED');
        const superscriptRetoggled = await retoggleHtmlMark('superscript', 'SUPERSCRIPT_CREATED', '<sup>', '</sup>');
        const subscriptCreated = await attempt('ordinary SUBSCRIPT_CREATED prose',
          'subscript-created.md', 'SUBSCRIPT_CREATED', 'subscript');
        const subscriptBodySelection = await checkHtmlMarkBodyBlocked('subscript', 'SUBSCRIPT_CREATED');
        const subscriptRetoggled = await retoggleHtmlMark('subscript', 'SUBSCRIPT_CREATED', '<sub>', '</sub>');
        const footnoteBody = await attempt('[^note]: FOOTNOTE_BODY_CONTEXT_TARGET',
          'footnote-body.md', 'FOOTNOTE_BODY_CONTEXT_TARGET', 'bold');
        const footnotePrefix = await attempt('[^note]: FOOTNOTE_PREFIX_TARGET',
          'footnote-prefix.md', '[^note]:', 'bold');
        const footnoteReference = await attempt('Text with [^note] reference.\\n\\n[^note]: Note body.',
          'footnote-reference.md', '[^note]', 'bold');
        const completeFence = await attempt('Before prose\\n\\n~~~js\\nCOMPLETE_FENCE_TARGET\\n~~~\\n\\nAfter prose',
          'complete-fence.md', 'COMPLETE_FENCE_TARGET', 'codeblock');
        const incompleteFence = await attempt('Before prose\\n\\n~~~js\\nINCOMPLETE_FENCE_TARGET',
          'incomplete-fence.md', 'INCOMPLETE_FENCE_TARGET', 'codeblock');
        const linkCreatedDoc = await openStore('ordinary LINK_CREATED prose', 'link-created.md');
        const linkTextAt = selectSource('LINK_CREATED');
        const linkRevision = linkCreatedDoc.store.revision;
        document.querySelector('#editorTools [data-command="link"]').click();
        await new Promise((resolve, reject) => {
          const deadline = Date.now() + 5000;
          const poll = () => {
            if (document.querySelector('#visualEditDialog').open) return resolve();
            if (Date.now() >= deadline) return reject(new Error('Link edit dialog did not open from safe prose'));
            setTimeout(poll, 10);
          };
          poll();
        });
        const linkDialog = document.querySelector('#visualEditDialog');
        linkDialog.querySelector('[name="url"]').value = 'https://example.test/new';
        linkDialog.querySelector('form').requestSubmit();
        await new Promise((resolve, reject) => {
          const deadline = Date.now() + 5000;
          const poll = () => {
            if (linkCreatedDoc.store.revision > linkRevision) return resolve();
            if (Date.now() >= deadline) return reject(new Error('Link syntax edit did not commit'));
            setTimeout(poll, 10);
          };
          poll();
        });
        const linkCreatedSource = source.value;
        const linkCreatedStart = Number(source.dataset.sourceStart || 0) + linkCreatedSource.indexOf('LINK_CREATED');
        const linkCreatedContext = reader.getMarkdownSourceContext(linkCreatedStart, linkCreatedStart + 4,
          linkCreatedDoc.store, linkCreatedDoc.store.revision);
        const createdLinkMarkdown = '[LINK_CREATED](https://example.test/new)';
        const createdLinkStart = source.value.indexOf(createdLinkMarkdown);
        source.setSelectionRange(createdLinkStart, createdLinkStart + createdLinkMarkdown.length);
        source.dispatchEvent(new Event('select', { bubbles: true }));
        const createdLinkButton = document.querySelector('#editorTools [data-command="link"]');
        const createdLinkReeditEnabled = !createdLinkButton.disabled;
        createdLinkButton.click();
        await new Promise((resolve, reject) => {
          const deadline = Date.now() + 5000;
          const poll = () => {
            if (document.querySelector('#visualEditDialog').open) return resolve();
            if (Date.now() >= deadline) return reject(new Error('Locally uncertain inline Link could not be reopened'));
            setTimeout(poll, 10);
          };
          poll();
        });
        const createdLinkRevision = linkCreatedDoc.store.revision;
        const createdLinkDialog = document.querySelector('#visualEditDialog');
        createdLinkDialog.querySelector('[name="url"]').value = 'https://example.test/revised';
        createdLinkDialog.querySelector('form').requestSubmit();
        await new Promise((resolve, reject) => {
          const deadline = Date.now() + 5000;
          const poll = () => {
            if (linkCreatedDoc.store.revision > createdLinkRevision) return resolve();
            if (Date.now() >= deadline) return reject(new Error('Inline Link re-edit did not commit'));
            setTimeout(poll, 10);
          };
          poll();
        });
        const createdLinkReedited = source.value.includes('[LINK_CREATED](https://example.test/revised)');

        const plain = await openStore('ordinary wellbeing prose\\nLater paragraph', 'plain-context.md');
        let at = source.value.indexOf('wellbeing') + 'well'.length;
        source.setRangeText('-', at, at, 'end');
        source.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: '-' }));
        await new Promise((resolve) => {
          const deadline = Date.now() + 5000;
          const poll = () => {
            if (!window.markdownVisionReader.isEditingDocumentBusy?.()
                && plain.store.revision > 0) return resolve();
            if (Date.now() > deadline) throw new Error('Punctuation edit did not commit');
            setTimeout(poll, 10);
          };
          poll();
        });
        at = source.value.indexOf('ordinary');
        source.setSelectionRange(at, at + 'ordinary'.length);
        const bold = document.querySelector('#editorTools [data-command="bold"]');
        const punctuationStayedSafe = !bold.disabled;
        const waitRevisionChange = async (previous, message) => {
          const deadline = Date.now() + 5000;
          while (plain.store.revision <= previous) {
            if (Date.now() >= deadline) throw new Error(message);
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
        };
        const beforeBoldRevision = plain.store.revision;
        const plainBefore = source.value;
        bold.click();
        await waitRevisionChange(beforeBoldRevision, 'Toolbar emphasis did not commit');
        const plainFormattingStayedSafe = source.value.includes('**ordinary**') && source.value !== plainBefore;
        const getPlainContext = () => {
          const local = source.value.indexOf('ordinary');
          const global = Number(source.dataset.sourceStart || 0) + local;
          return reader.getMarkdownSourceContext(global, global + 'ordinary'.length,
            plain.store, plain.store.revision);
        };
        const formattedContextSafe = getPlainContext().safe;
        const formattedSource = source.value;
        const undoButton = document.querySelector('#editorTools [data-command="undo"]');
        undoButton.click();
        await new Promise((resolve, reject) => {
          const deadline = Date.now() + 5000;
          const poll = () => {
            if (source.value === plainBefore) return resolve();
            if (Date.now() >= deadline) return reject(new Error('Paged Undo did not restore the formatter source'));
            setTimeout(poll, 10);
          };
          poll();
        });
        const undoContextSafe = getPlainContext().safe;
        document.querySelector('#editorTools [data-command="redo"]').click();
        await new Promise((resolve, reject) => {
          const deadline = Date.now() + 5000;
          const poll = () => {
            if (source.value === formattedSource) return resolve();
            if (Date.now() >= deadline) return reject(new Error('Paged Redo did not restore the formatted source'));
            setTimeout(poll, 10);
          };
          poll();
        });
        const redoContextSafe = getPlainContext().safe;

        const delimiterInsert = await openStore('first prose\\nselected prose\\nafter prose', 'insert-fence-context.md');
        source.setRangeText('~~~\\n', 0, 0, 'preserve');
        source.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: '~~~\\n' }));
        await new Promise((resolve) => setTimeout(resolve, 50));
        const insertAt = source.value.indexOf('selected prose');
        const insertedFenceContext = reader.getMarkdownSourceContext(insertAt, insertAt + 8,
          delimiterInsert.store, delimiterInsert.store.revision);
        const insertionBlocked = document.querySelector('#editorTools [data-command="bold"]').disabled;

        const delimiterDelete = await openStore('~~~js\\ninside code\\n~~~\\nafter code', 'delete-fence-context.md');
        source.setRangeText('', 0, 6, 'preserve');
        source.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
        await new Promise((resolve) => setTimeout(resolve, 50));
        const deletionAt = source.value.indexOf('after code');
        const deletedFenceContext = reader.getMarkdownSourceContext(deletionAt, deletionAt + 5,
          delimiterDelete.store, delimiterDelete.store.revision);
        const deletionBlocked = document.querySelector('#editorTools [data-command="bold"]').disabled;

        const marker = 'FENCE_CONTEXT_TARGET';
        const fenceBody = Array.from({ length: 48000 }, (_, index) => index === 24000
          ? 'const ' + marker + ' = true;'
          : 'const value' + index + ' = ' + index + ';').join('\\n');
        const fenced = await openStore('Before prose\\n\\n~~~js\\n' + fenceBody + '\\n~~~\\n\\nAfter prose',
          'oversized-fence-context.md');
        toggle.click();
        await new Promise((resolve, reject) => {
          const deadline = Date.now() + 10000;
          const poll = () => {
            if (!document.body.classList.contains('is-editing') && !toggle.disabled) return resolve();
            if (Date.now() >= deadline) return reject(new Error('Could not return to Reader before Find'));
            setTimeout(poll, 10);
          };
          poll();
        });
        const search = document.querySelector('#searchInput');
        search.value = marker;
        search.dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('#searchButton').click();
        await new Promise((resolve, reject) => {
          const deadline = Date.now() + 20000;
          const poll = () => {
            if (!document.querySelector('#nextSearchMatch').disabled) return resolve();
            if (Date.now() > deadline) return reject(new Error('Find did not reveal the oversized fence target'));
            setTimeout(poll, 20);
          };
          poll();
        });
        document.querySelector('#nextSearchMatch').click();
        await new Promise((resolve) => setTimeout(resolve, 40));
        const walker = document.createTreeWalker(document.querySelector('#markdownOutput'), NodeFilter.SHOW_TEXT);
        let matchNode = null;
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (node.data.includes(marker)) { matchNode = node; break; }
        }
        if (!matchNode) throw new Error('Find did not mount the oversized fence target for Reader selection');
        const matchOffset = matchNode.data.indexOf(marker);
        const readerSelection = document.createRange();
        readerSelection.setStart(matchNode, matchOffset);
        readerSelection.setEnd(matchNode, matchOffset + marker.length);
        window.getSelection().removeAllRanges();
        window.getSelection().addRange(readerSelection);
        document.dispatchEvent(new Event('selectionchange'));
        await new Promise((resolve) => setTimeout(resolve, 50));
        toggle.click();
        await new Promise((resolve, reject) => {
          const deadline = Date.now() + 10000;
          const poll = () => {
            if (document.body.classList.contains('is-editing') && !toggle.disabled) return resolve();
            if (Date.now() >= deadline) return reject(new Error('Editor did not hydrate the Reader fence selection'));
            setTimeout(poll, 10);
          };
          poll();
        });
        viewSource.click();
        const fenceAt = source.value.indexOf(marker);
        if (fenceAt < 0) throw new Error('The paged source window did not hydrate at the interior fence match');
        source.focus();
        source.setSelectionRange(fenceAt, fenceAt + marker.length);
        await new Promise((resolve) => setTimeout(resolve, 30));
        const fenceFormat = document.querySelector('#editorTools [data-command="list"]');
        const fenceCodeBlock = document.querySelector('#editorTools [data-command="codeblock"]');
        const globalFenceAt = 'Before prose\\n\\n~~~js\\n'.length + fenceBody.indexOf(marker);
        const sourceWindowStart = globalFenceAt - fenceAt;
        const fenceContext = reader.getMarkdownSourceContext(sourceWindowStart + fenceAt,
          sourceWindowStart + fenceAt + marker.length, fenced.store, fenced.store.revision);
        const fenceBefore = source.value;
        const fenceRevision = fenced.store.revision;
        fenceFormat.click(); fenceCodeBlock.click();
        await new Promise((resolve) => setTimeout(resolve, 50));
        const fencedResult = { windowStartsAfterOpener: sourceWindowStart > 16, targetVisible: fenceAt >= 0,
          context: fenceContext, listDisabled: fenceFormat.disabled, codeBlockDisabled: fenceCodeBlock.disabled,
          unchanged: source.value === fenceBefore && fenced.store.revision === fenceRevision };
        const finalFenceIndex = reader.getMarkdownSourceContext(0, 1, fenced.store, fenced.store.revision);
        const rebuildSource = '# Front heading\\n\\n[FORWARD_LABEL][future]\\n\\n'
          + 'Ordinary paragraph stays editable.\\n\\n'.repeat(2200)
          + 'TAIL_PROSE_TARGET\\n\\n' + tick + 'TAIL_CODE_TARGET' + tick
          + '.\\n\\n[future]: https://example.test/later\\n';
        const rebuilding = await openStore(rebuildSource, 'context-rebuild.md');
        const beforeRebuildRevision = rebuilding.store.revision;
        source.focus();
        source.setRangeText('\\n', 2, 2, 'end');
        source.dispatchEvent(new InputEvent('input', { inputType: 'insertLineBreak', data: null, bubbles: true }));
        const revisionDeadline = Date.now() + 5000;
        while (rebuilding.store.revision === beforeRebuildRevision && Date.now() < revisionDeadline) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        if (rebuilding.store.revision === beforeRebuildRevision) throw new Error('The structural edit did not commit');
        const tailOffset = rebuildSource.indexOf('TAIL_PROSE_TARGET') + 1;
        const codeOffset = rebuildSource.indexOf('TAIL_CODE_TARGET') + 1;
        const tailLocal = source.value.indexOf('TAIL_PROSE_TARGET');
        if (tailLocal < 0) throw new Error('The rebuild fixture tail is outside the editing window');
        source.focus();
        source.setSelectionRange(tailLocal, tailLocal + 'TAIL_PROSE_TARGET'.length);
        source.dispatchEvent(new Event('select', { bubbles: true }));
        const tailBold = document.querySelector('#editorTools [data-command="bold"]');
        const disabledWhilePending = tailBold.disabled;
        const pendingContext = reader.getMarkdownSourceContext(tailOffset, tailOffset + 5,
          rebuilding.store, rebuilding.store.revision);
        const pendingEarlierContext = reader.getMarkdownSourceContext(0, 1,
          rebuilding.store, rebuilding.store.revision);
        const rebuildDeadline = Date.now() + 20000;
        let rebuiltContext;
        do {
          rebuiltContext = reader.getMarkdownSourceContext(tailOffset, tailOffset + 5,
            rebuilding.store, rebuilding.store.revision);
          if (rebuiltContext.safe) break;
          await new Promise((resolve) => setTimeout(resolve, 25));
        } while (Date.now() < rebuildDeadline);
        const protectedCode = reader.getMarkdownSourceContext(codeOffset, codeOffset + 5,
          rebuilding.store, rebuilding.store.revision);
        const linkOffset = rebuildSource.indexOf('FORWARD_LABEL') + 1;
        const protectedLink = reader.getMarkdownSourceContext(linkOffset, linkOffset + 5,
          rebuilding.store, rebuilding.store.revision);
        const enabledAfterRebuild = !tailBold.disabled;
        const rebuiltRevision = rebuilding.store.revision;
        document.querySelector('#editorTools [data-command="undo"]').click();
        const undoDeadline = Date.now() + 5000;
        while ((rebuilding.store.revision === rebuiltRevision
            || document.querySelector('#editorTools [data-command="redo"]').disabled) && Date.now() < undoDeadline) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        const undoReusedContext = rebuilding.store.revision === beforeRebuildRevision
          && readerMarkdownContextIndex?.baseRevision === beforeRebuildRevision
          && !markdownContextRebuild && !markdownContextRebuildTimer;
        document.querySelector('#editorTools [data-command="redo"]').click();
        const redoDeadline = Date.now() + 5000;
        while ((rebuilding.store.revision !== rebuiltRevision
            || document.querySelector('#editorTools [data-command="undo"]').disabled) && Date.now() < redoDeadline) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        const redoReusedContext = rebuilding.store.revision === rebuiltRevision
          && readerMarkdownContextIndex?.baseRevision === rebuiltRevision
          && !markdownContextRebuild && !markdownContextRebuildTimer;
        const restoredTailLocal = source.value.indexOf('TAIL_PROSE_TARGET');
        source.focus();
        source.setSelectionRange(restoredTailLocal, restoredTailLocal + 'TAIL_PROSE_TARGET'.length);
        source.dispatchEvent(new Event('select', { bubbles: true }));
        const beforeTailFormat = rebuilding.store.revision;
        tailBold.click();
        const formatDeadline = Date.now() + 5000;
        while (rebuilding.store.revision === beforeTailFormat && Date.now() < formatDeadline) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        const formattedTail = source.value.includes('**TAIL_PROSE_TARGET**');
        let releaseHeldRead;
        let notifyHeldRead;
        const heldReadStarted = new Promise((resolve) => { notifyHeldRead = resolve; });
        const heldRead = new Promise((resolve) => { releaseHeldRead = resolve; });
        const realRangeRead = rebuilding.store.readTextRange.bind(rebuilding.store);
        let holdOneRead = true;
        rebuilding.store.readTextRange = async (start, end, options) => {
          if (holdOneRead && options?.signal) {
            holdOneRead = false;
            notifyHeldRead();
            await heldRead;
          }
          return realRangeRead(start, end, options);
        };
        const insertStructuralBreak = async (position) => {
          const previous = rebuilding.store.revision;
          source.setRangeText('\\n', position, position, 'end');
          source.dispatchEvent(new InputEvent('input', { inputType: 'insertLineBreak', data: null, bubbles: true }));
          const deadline = Date.now() + 5000;
          while (rebuilding.store.revision === previous && Date.now() < deadline) {
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
          if (rebuilding.store.revision === previous) throw new Error('The next structural edit did not commit');
        };
        await insertStructuralBreak(1);
        await Promise.race([heldReadStarted, new Promise((_, reject) => setTimeout(
          () => reject(new Error('The background context read did not start')), 5000))]);
        await insertStructuralBreak(1);
        const latestRevision = rebuilding.store.revision;
        releaseHeldRead();
        const latestTarget = tailOffset + 2;
        const latestDeadline = Date.now() + 20000;
        let latestContext;
        do {
          latestContext = reader.getMarkdownSourceContext(latestTarget, latestTarget + 5,
            rebuilding.store, latestRevision);
          if (latestContext.safe) break;
          await new Promise((resolve) => setTimeout(resolve, 25));
        } while (Date.now() < latestDeadline);
        const latestIndexRevision = readerMarkdownContextIndex?.baseRevision;
        rebuilding.store.readTextRange = realRangeRead;
        return { progressiveContext, progressiveRevision, denseContexts, createdDefinition, additionalDefinition, htmlDependency, quote, quoteInline, quoteCode, quoteLink, quotePrefix, nestedQuotePrefix,
          listInline, listUnderline, listPrefix,
          table, tableInline, tableCode, tableUnderline, tableHighlight, tableSpoiler,
          tableLink: { ...tableLink, bodyRows: tableLinkBodyRows, cellCount: tableLinkCellCount, href: tableLinkHref },
          existingTableLink: { ...existingTableLink, bodyRows: existingTableLinkBodyRows,
            cellCount: existingTableLinkCellCount, href: existingTableLinkHref },
          existingTableUrlOnly: { ...existingTableUrlOnly, bodyRows: existingTableUrlOnlyBodyRows,
            cellCount: existingTableUrlOnlyCellCount, href: existingTableUrlOnlyHref, escapedLabel: existingEscapedLabel }, tableRow,
          tablePipe, tableDelimiter, html, inlineCode, inlineCodeUnwrap, inlineCodeWholeSpan,
          inlineCodePartialDelimiter, inlineCodeOutside, unsupportedMultiCode,
          caretCode: { enabled: caretCodeEnabled, movedAfterSpan: caretCodeMovedAfterSpan, unchanged: caretCodeUnchanged },
          linkTarget, linkOtherText, existingLink,
          inlineCodeCreated: { ...inlineCodeCreated, unwrapEnabled: createdCodeUnwrapEnabled, unwrapped: createdCodeUnwrapped },
          underlineCreated, underlineBodySelection, underlineRetoggled,
          highlightCreated, highlightBodySelection, highlightRetoggled,
          spoilerCreated, spoilerBodySelection, spoilerRetoggled,
          superscriptCreated, superscriptBodySelection, superscriptRetoggled,
          subscriptCreated, subscriptBodySelection, subscriptRetoggled,
          footnoteBody, footnotePrefix, footnoteReference, completeFence, incompleteFence,
          linkCreated: { source: linkCreatedSource, context: linkCreatedContext, selection: linkTextAt,
            reeditEnabled: createdLinkReeditEnabled, reedited: createdLinkReedited },
          punctuationStayedSafe, plainFormattingStayedSafe, formattedContextSafe, undoContextSafe, redoContextSafe,
          insertedFenceContext, insertionBlocked, deletedFenceContext, deletionBlocked,
          fenced: fencedResult,
          contextIndex: finalFenceIndex,
          rebuild: { pendingContext, pendingEarlierContext, rebuiltContext, protectedCode, protectedLink, disabledWhilePending, enabledAfterRebuild, formattedTail,
            undoReusedContext, redoReusedContext,
            latestContext, latestRevision, latestIndexRevision,
            remainedEditing: document.body.classList.contains('is-editing') } };
        } catch (error) {
          return { __error: error?.stack || String(error) };
        }
      })()`);
      assert.equal(contextResult.__error, undefined, contextResult.__error || 'Markdown context renderer test failed');
      assert.equal(contextResult.progressiveContext.beforeGlobalCollection.safe, false,
        'no prefix is published before document-wide reference collection finishes');
      assert.equal(contextResult.progressiveContext.early.safe, true, 'the verified prefix is available before the scan finishes');
      assert.equal(contextResult.progressiveContext.tail.safe, false, 'the unscanned suffix remains conservative');
      assert.equal(contextResult.progressiveContext.buttonEnabled && contextResult.progressiveContext.formatted, true,
        'the user can format verified early text while later source is still loading');
      assert.equal(contextResult.progressiveContext.promotedRevision, contextResult.progressiveRevision,
        'an edit promotes the partial index for the revision it actually describes');
      assert.equal(contextResult.progressiveContext.promotedComplete, false);
      assert.equal(contextResult.progressiveContext.afterFormat.safe, true,
        'the verified prefix remains usable after an edit cancels the older scan');
      assert.equal(contextResult.denseContexts.first.reason, 'range-limit',
        'a dense page with incomplete parser metadata remains conservative');
      assert.equal(contextResult.denseContexts.tail.safe, true,
        'an independently indexed plain page remains editable after a dense page');
      assert.equal(contextResult.denseContexts.boldEnabled && contextResult.denseContexts.formatted, true,
        'the editor can format the known plain tail after a dense section: ' + JSON.stringify(contextResult.denseContexts));
      assert.equal(contextResult.createdDefinition.initialNeedsContext, false);
      assert.equal(contextResult.createdDefinition.needsContext, true);
      assert.equal(contextResult.createdDefinition.pending.reason, 'global-syntax-edit',
        'creating a multiline definition invalidates earlier reference context');
      assert.equal(contextResult.createdDefinition.rebuilt.kind, 'link',
        'rebuilding resolves the earlier reference after the definition is created');
      assert.equal(contextResult.additionalDefinition.initialNeedsContext, true);
      assert.equal(contextResult.additionalDefinition.pending.reason, 'global-syntax-edit',
        'creating another multiline definition invalidates earlier references even when context was already enabled');
      assert.equal(contextResult.additionalDefinition.rebuilt.kind, 'link',
        'the rebuilt index resolves the additional forward reference');
      assert.equal(contextResult.htmlDependency.initial.kind, 'link');
      assert.equal(contextResult.htmlDependency.pending.reason, 'global-syntax-edit',
        'changing an HTML terminator invalidates earlier reference context');
      assert.equal(contextResult.htmlDependency.rebuilt.safe, true,
        'a swallowed definition no longer makes the earlier text a link after rebuilding');
      for (const [kind, result] of Object.entries({ quote: contextResult.quote, table: contextResult.table,
        tableRow: contextResult.tableRow, html: contextResult.html, inlineCode: contextResult.inlineCode,
        linkTarget: contextResult.linkTarget, linkOtherText: contextResult.linkOtherText, quotePrefix: contextResult.quotePrefix,
        listPrefix: contextResult.listPrefix, tablePipe: contextResult.tablePipe,
        tableDelimiter: contextResult.tableDelimiter, footnotePrefix: contextResult.footnotePrefix,
        footnoteReference: contextResult.footnoteReference, incompleteFence: contextResult.incompleteFence,
        nestedQuotePrefix: contextResult.nestedQuotePrefix })) {
        assert.equal(result.disabled, true, `${kind} context disables unsafe source formatting`);
        assert.equal(result.unchanged, true, `${kind} context ignores a direct toolbar click`);
        assert.ok(result.description && result.title.includes('Markdown structure is uncertain'),
          `${kind} context explains the restriction accessibly`);
        assert.equal(result.context.safe, false, `${kind} context is represented by parser metadata`);
      }
      assert.equal(contextResult.linkTarget.context.kind, 'link');
      assert.equal(contextResult.existingLink.context.kind, 'link');
      assert.equal(contextResult.existingLink.disabled, false,
        'the Link command remains available when the selection exactly matches one parsed inline link');
      assert.ok(contextResult.existingLink.value.includes('[LINK_EDIT_TARGET](https://example.test/edited)'),
        'the parser-backed Link editor can update an existing inline link');
      assert.ok(['link', 'table'].includes(contextResult.existingTableLink.context.kind),
        'the selected table-cell link is identified by the page parser');
      assert.equal(contextResult.existingTableLink.disabled, false,
        'Link edits remain available when the selected table-cell link outranks table context');
      assert.ok(contextResult.existingTableLink.value.includes(
        '[EDITED\\|TABLE\\|LABEL](https://example.test/existing%7Cpath)'),
      'editing an existing table link escapes its label pipe and encodes its destination pipe');
      assert.equal(contextResult.existingTableLink.bodyRows, 1);
      assert.equal(contextResult.existingTableLink.cellCount, 3);
      assert.equal(contextResult.existingTableLink.href, 'https://example.test/existing%7Cpath');
      assert.equal(contextResult.existingTableUrlOnly.disabled, false,
        'Link can edit only the URL of an existing escaped-pipe table link');
      assert.ok(contextResult.existingTableUrlOnly.value.includes(
        '[KEEP\\|PIPE](https://example.test/url-only%7Cpath)'),
      'editing the URL preserves exactly one escape before the existing label pipe');
      assert.equal(contextResult.existingTableUrlOnly.bodyRows, 1);
      assert.equal(contextResult.existingTableUrlOnly.cellCount, 3);
      assert.equal(contextResult.existingTableUrlOnly.href, 'https://example.test/url-only%7Cpath');
      assert.equal(contextResult.inlineCodeUnwrap.disabled, false,
        'Code remains available when the selection is wholly inside one supported single-backtick span');
      assert.ok(contextResult.inlineCodeUnwrap.value.includes('plain CODE_UNWRAP_TARGET prose'),
        'the Code command unwraps the selected complete inline-code body');
      assert.equal(contextResult.inlineCodeUnwrap.afterContext.reason, 'local-syntax-edit');
      assert.equal(contextResult.inlineCodeWholeSpan.disabled, false,
        'Code remains available when the selection exactly covers a supported inline-code span');
      assert.ok(contextResult.inlineCodeWholeSpan.value.includes('plain WHOLE_CODE_SPAN prose'));
      assert.equal(contextResult.inlineCodePartialDelimiter.disabled, true,
        'Code remains blocked for a partial delimiter selection');
      assert.equal(contextResult.inlineCodeOutside.disabled, false,
        'Code can wrap text disjoint from an existing supported inline-code span in the same paragraph');
      assert.ok(contextResult.inlineCodeOutside.value.includes('`CODE_OUTSIDE_TARGET`'));
      assert.equal(contextResult.unsupportedMultiCode.disabled, true,
        'Code fails closed for unsupported multi-backtick syntax');
      assert.deepEqual(contextResult.caretCode,
        { enabled: true, movedAfterSpan: true, unchanged: true },
        'Code on a caret inside a supported span moves the caret after it without editing source');
      assert.ok(contextResult.linkCreated.source.includes('[LINK_CREATED](https://example.test/new)'),
        'the normal Link command remains available in known prose');
      assert.equal(contextResult.linkCreated.context.reason, 'local-syntax-edit',
        'link creation marks the affected paragraph uncertain until parser metadata is rebuilt');
      assert.equal(contextResult.linkCreated.reeditEnabled, true,
        'an exact parser-backed link remains editable while its paragraph has local syntax uncertainty');
      assert.equal(contextResult.linkCreated.reedited, true,
        'the Link command can update a link created moments earlier in paged source mode');
      assert.ok(contextResult.inlineCodeCreated.value.includes('`INLINE_CODE_CREATED`'),
        'the normal Inline Code command remains available in known prose');
      assert.equal(contextResult.inlineCodeCreated.afterContext.reason, 'local-syntax-edit',
        'Inline Code creation marks its paragraph uncertain');
      assert.equal(contextResult.inlineCodeCreated.unwrapEnabled, true,
        'Code can target a supported span while the paragraph carries local syntax uncertainty');
      assert.equal(contextResult.inlineCodeCreated.unwrapped, true,
        'Code can toggle off the inline span it just created');
      for (const [command, target, created, bodySelection, retoggled, wrapper] of [
        ['underline', 'UNDERLINE_CREATED', contextResult.underlineCreated, contextResult.underlineBodySelection,
          contextResult.underlineRetoggled, '<ins>'],
        ['highlight', 'HIGHLIGHT_CREATED', contextResult.highlightCreated, contextResult.highlightBodySelection,
          contextResult.highlightRetoggled, '<mark>'],
        ['spoiler', 'SPOILER_CREATED', contextResult.spoilerCreated, contextResult.spoilerBodySelection,
          contextResult.spoilerRetoggled, '<span class="markdown-spoiler">'],
        ['superscript', 'SUPERSCRIPT_CREATED', contextResult.superscriptCreated, contextResult.superscriptBodySelection,
          contextResult.superscriptRetoggled, '<sup>'],
        ['subscript', 'SUBSCRIPT_CREATED', contextResult.subscriptCreated, contextResult.subscriptBodySelection,
          contextResult.subscriptRetoggled, '<sub>'],
      ]) {
        assert.ok(created.value.includes(wrapper + target), `${command} creates its expected source wrapper`);
        assert.equal(bodySelection.disabled, true, `${command} stays blocked for a body-only selection that would nest markup`);
        assert.equal(bodySelection.unchanged, true, `${command} body-only click leaves source unchanged`);
        assert.equal(retoggled.enabled, true, `${command} can remove its exact selected wrapper while context is locally uncertain`);
        assert.equal(retoggled.unwrapped, true, `${command} source removal commits in the same Edit session`);
        assert.ok(retoggled.value.includes('ordinary ' + target + ' prose'),
          `${command} removal preserves its visible source text`);
      }
      assert.ok(contextResult.underlineCreated.value.includes('<ins>UNDERLINE_CREATED</ins>'),
        'the normal underline command remains available in known prose');
      assert.equal(contextResult.underlineCreated.afterContext.reason, 'local-syntax-edit',
        'HTML-based inline marks mark their paragraph uncertain');
      for (const [kind, result, wrapped] of [
        ['quote', contextResult.quoteInline, '**QUOTE_INLINE_TARGET**'],
        ['quote', contextResult.quoteCode, '`QUOTE_CODE_TARGET`'],
        ['list', contextResult.listInline, '*LIST_INLINE_TARGET*'],
        ['list', contextResult.listUnderline, '<ins>LIST_UNDERLINE_TARGET</ins>'],
        ['table cell', contextResult.tableInline, '**TABLE_INLINE_TARGET**'],
        ['table cell', contextResult.tableCode, '`TABLE_CODE_TARGET`'],
        ['table cell', contextResult.tableUnderline, '<ins>TABLE_UNDERLINE_TARGET</ins>'],
        ['table cell', contextResult.tableHighlight, '<mark>TABLE_HIGHLIGHT_TARGET</mark>'],
        ['table cell', contextResult.tableSpoiler, '<span class="markdown-spoiler">TABLE_SPOILER_TARGET</span>'],
      ]) {
        assert.equal(result.disabled, false, `${kind} allows safe inline formatting: ${JSON.stringify(result)}`);
        assert.ok(result.value.includes(wrapped), `${kind} inline formatting preserves its container syntax`);
        assert.equal(result.context.kind, kind === 'table cell' ? 'table' : kind);
      }
      for (const [kind, result, markdown] of [
        ['quote', contextResult.quoteLink, '[QUOTE_LINK_TARGET](https://example.test/generated)'],
        ['table cell', contextResult.tableLink, '[TABLE\\|LINK\\|TARGET](https://example.test/generated%7Cpath)'],
      ]) {
        assert.equal(result.disabled, false, `${kind} permits a single-line Link edit away from its prefix/delimiters`);
        assert.ok(result.value.includes(markdown), `${kind} Link preserves the surrounding container syntax`);
        assert.equal(result.afterContext.reason, 'local-syntax-edit', `${kind} Link then fails closed for its paragraph`);
        assert.equal(result.paragraphFormattingBlockedAfter, true,
          `${kind} Link leaves unrelated formatting disabled while permitting parser-backed Link edits`);
      }
      const tableLinkRow = contextResult.tableLink.value.split('\n').find((line) => line.includes('TABLE\\|LINK'));
      assert.ok(tableLinkRow, 'table Link output remains on the original row');
      assert.equal(tableLinkRow.replace(/\\\|/g, '').match(/\|/g)?.length, 4,
        'escaped label pipes and encoded URL pipes do not add table cell delimiters');
      assert.equal(contextResult.tableLink.bodyRows, 1, 'the table Link stays in one rendered body row');
      assert.equal(contextResult.tableLink.cellCount, 3, 'the table Link preserves all three rendered cells');
      assert.equal(contextResult.tableLink.href, 'https://example.test/generated%7Cpath',
        'the table Link URL remains usable after encoding its pipe');
      assert.equal(contextResult.quoteCode.afterContext.safe, false,
        `Inline Code in a quote remains fail-closed for unrelated commands: ${JSON.stringify(contextResult.quoteCode.afterContext)}`);
      assert.equal(contextResult.quoteCode.paragraphFormattingBlockedAfter, true,
        'Inline Code in a quote blocks unrelated paragraph formatting');
      assert.equal(contextResult.quoteCode.disabledAfter, false,
        'Code remains available to unwrap the exact inline span it just created');
      for (const result of [contextResult.listUnderline, contextResult.tableUnderline,
        contextResult.tableHighlight, contextResult.tableSpoiler]) {
        assert.equal(result.afterContext.reason, 'local-syntax-edit', `${JSON.stringify(result)}`);
        assert.equal(result.paragraphFormattingBlockedAfter, true,
          'HTML-based inline formatting in a container blocks unrelated paragraph formatting');
        assert.equal(result.disabledAfter, false,
          'the exact selected HTML wrapper remains available to toggle off');
      }
      assert.equal(contextResult.footnotePrefix.disabled, true, 'footnote definition prefixes remain uneditable');
      assert.equal(contextResult.footnotePrefix.context.kind, 'footnote-prefix');
      assert.equal(contextResult.footnoteReference.context.kind, 'link',
        'footnote references are treated as links in source context');
      assert.equal(contextResult.completeFence.context.kind, 'code');
      assert.equal(contextResult.completeFence.disabled, false,
        'Code Block can toggle a complete parsed fence when both delimiter lines are in the source window');
      assert.ok(contextResult.completeFence.value.includes('COMPLETE_FENCE_TARGET'));
      assert.doesNotMatch(contextResult.completeFence.value, /^~~~js$/m);
      assert.equal(contextResult.incompleteFence.context.kind, 'code');
      assert.equal(contextResult.incompleteFence.disabled, true,
        'Code Block stays disabled when an in-window fence has no parsed closer');
      assert.equal(contextResult.footnoteBody.disabled, false,
        'the footnote body permits inline formatting after its parsed prefix');
      assert.ok(contextResult.footnoteBody.value.includes('**FOOTNOTE_BODY_CONTEXT_TARGET**'));
      assert.equal(contextResult.punctuationStayedSafe, true, 'ordinary hyphen punctuation does not invalidate known prose');
      assert.equal(contextResult.plainFormattingStayedSafe, true, 'known prose remains formatable after a neutral edit');
      assert.equal(contextResult.formattedContextSafe, true,
        'validated toolbar bold formatting retains a safe source context');
      assert.equal(contextResult.undoContextSafe, true, 'Undo restores safe prose context');
      assert.equal(contextResult.redoContextSafe, true, 'Redo retains safe-inline formatter intent');
      assert.equal(contextResult.insertionBlocked, true, 'adding a fence opener fails closed for its affected suffix');
      assert.equal(contextResult.insertedFenceContext.reason, 'global-syntax-edit');
      assert.equal(contextResult.deletionBlocked, true, 'deleting a fence delimiter cannot reuse stale prose context');
      assert.equal(contextResult.deletedFenceContext.reason, 'global-syntax-edit');
      assert.equal(contextResult.fenced.windowStartsAfterOpener, true,
        'the source editing window is wholly inside an oversized fence');
      assert.equal(contextResult.fenced.context.kind, 'code');
      assert.equal(contextResult.fenced.listDisabled, true);
      assert.equal(contextResult.fenced.codeBlockDisabled, true,
        'code block formatting is disabled when the fence opener is outside the loaded source window');
      assert.equal(contextResult.fenced.unchanged, true, 'disabled fence format buttons cannot mutate code');
      assert.equal(contextResult.rebuild.pendingContext.safe, false, 'the structurally changed suffix starts conservatively');
      assert.equal(contextResult.rebuild.pendingEarlierContext.reason, 'global-syntax-edit',
        'a structural edit also invalidates earlier globally dependent context until rebuilding completes');
      assert.equal(contextResult.rebuild.disabledWhilePending, true, 'formatting is disabled while the source context is uncertain');
      assert.equal(contextResult.rebuild.rebuiltContext.safe, true,
        'background indexing restores distant prose context: ' + JSON.stringify(contextResult.rebuild));
      assert.equal(contextResult.rebuild.protectedCode.kind, 'inline-code', 'rebuilt context still protects inline code');
      assert.equal(contextResult.rebuild.protectedLink.kind, 'link', 'rebuilt context resolves forward references');
      assert.equal(contextResult.rebuild.enabledAfterRebuild, true, 'distant formatting becomes available in the same edit session');
      assert.equal(contextResult.rebuild.formattedTail, true, 'the user can format the distant prose after rebuilding');
      assert.equal(contextResult.rebuild.undoReusedContext, true, 'Undo reuses the prior revision context without rescanning');
      assert.equal(contextResult.rebuild.redoReusedContext, true, 'Redo reuses the rebuilt revision context without rescanning');
      assert.equal(contextResult.rebuild.latestContext.safe, true, 'a newer edit is indexed after a cancelled rebuild');
      assert.equal(contextResult.rebuild.latestIndexRevision, contextResult.rebuild.latestRevision,
        'a late result from the older revision cannot replace the latest context');
      assert.equal(contextResult.rebuild.remainedEditing, true);
      safeLog('log', 'Focused paged Markdown-context checks passed: fence, table, quote, HTML, inline code, safe prose edits and delimiter invalidation.');
      return;
    }
    const pagedEditOnly = process.env.MV_PAGED_EDIT_ONLY === '1';
    if (!pagedEditOnly) {

    assert.equal(await calls('getInitialDocument'), 1, 'startup UI path requests its initial document');
    await window.loadFile(indexFile, { query: { previewLocale: 'fr', testRendererRecovery: '1' } });
    await waitFor(window, 'window.__rendererRecoveryNotice && window.__desktopFixture.calls.some(([name]) => name === "acknowledgeRendererRecovery")',
      'renderer recovery notice and acknowledgment');
    assert.equal(await evaluate(window, 'window.__rendererRecoveryNotice'), await evaluate(window,
      "interfaceText('Markdown Vision restarted after the document view stopped unexpectedly. The original file remains on disk; unsaved edits could not be recovered.')"),
    'renderer failure notice uses the active interface language');
    await window.loadFile(indexFile);
    await waitFor(window, 'window.__desktopFixture.calls.some(([name]) => name === "getInitialDocument")', 'renderer initialization after recovery notice');
    assert.equal(await evaluate(window, 'document.querySelector("#fontInput").value'), 'Arboryx');
    assert.equal(await evaluate(window, 'document.querySelector("#monoFontInput").value'), 'Arboryx Mono');
    const measureReadingLayout = () => evaluate(window, `(() => {
      const page = document.querySelector('#markdownOutput');
      const viewport = document.querySelector('#readerShell');
      const style = getComputedStyle(page);
      return { size: parseFloat(style.fontSize), limit: parseFloat(style.maxWidth),
        width: page.getBoundingClientRect().width, viewport: viewport.clientWidth,
        horizontalOverflow: viewport.scrollWidth > viewport.clientWidth };
    })()`);
    await evaluate(window, "(__act(window.markdownVisionReader.showDocument('A responsive reading column.', 'layout.md')))");
    assert.equal(await evaluate(window, "document.querySelector('#autoFontSize').checked && document.querySelector('#autoReadingWidth').checked"), true);
    window.setContentSize(420, 400);
    await waitFor(window, 'innerWidth === 420', 'compact reading window');
    const compact = await measureReadingLayout();
    assert.equal(compact.horizontalOverflow, false);
    assert.ok(compact.width < compact.viewport && compact.width > compact.viewport * .85, 'compact reader uses the available width');
    window.setContentSize(1280, 750);
    await waitFor(window, 'innerWidth === 1280', 'wide reading window');
    const wide = await measureReadingLayout();
    assert.ok(wide.size > compact.size && wide.limit > compact.limit, 'automatic settings scale with window width');
    assert.ok(wide.width < wide.viewport * .8, 'wide window keeps a readable column');
    const packetPath = path.join(path.dirname(sourceRoot), 'LOCALIZATION-REVIEW-PACKET.md');
    if (fs.existsSync(packetPath)) {
      const packet = fs.readFileSync(packetPath, 'utf8');
      await evaluate(window, `(__act(window.markdownVisionReader.showDocument(${JSON.stringify(packet)}, 'LOCALIZATION-REVIEW-PACKET.md')))`);
      await waitFor(window, 'document.querySelector("#markdownOutput .large-markdown-section .markdown-table-scroll")',
        'streamed localization review table');
      const geometry = await evaluate(window, `(() => {
        const section = document.querySelector('#markdownOutput .large-markdown-section:has(.markdown-table-scroll)');
        const wrap = section.querySelector('.markdown-table-scroll');
        const table = wrap.querySelector('table'), cell = table.querySelector('th');
        cell.scrollIntoView({ block: 'center', inline: 'nearest' });
        const body = document.querySelector('#markdownOutput'), shell = document.querySelector('#readerShell');
        const point = cell.getBoundingClientRect(), clip = wrap.getBoundingClientRect();
        const x = Math.max(point.left + 4, clip.left + 4, 4);
        const y = Math.max(point.top + 4, 65);
        const hit = document.elementFromPoint(x, y);
      return { visibility: getComputedStyle(section).contentVisibility,
        overflowClipMargin: getComputedStyle(section).overflowClipMargin, x, cellLeft: point.left,
          wrapperLeft: clip.left, shellLeft: shell.getBoundingClientRect().left, shellRight: shell.getBoundingClientRect().right,
          wrapperRight: clip.right, bodyLeft: body.getBoundingClientRect().left, hit: !!hit && (cell === hit || cell.contains(hit)) };
      })()`);
      assert.equal(geometry.visibility, 'auto', 'off-screen streamed table sections defer layout');
      assert.notEqual(geometry.overflowClipMargin, '0px', 'viewport-wide table overflow remains visible under paint containment');
      assert.ok(geometry.wrapperLeft >= geometry.shellLeft - 1 && geometry.wrapperRight <= geometry.shellRight + 1,
        'streamed table wrapper stays within the reading viewport: ' + JSON.stringify(geometry));
      assert.ok(geometry.hit, 'first table column is visible and hit-testable: ' + JSON.stringify(geometry));
      await evaluate(window, `(__act(window.markdownVisionReader.showDocument('A responsive reading column.', 'layout.md')))`);
    }
    window.setContentSize(1000, 750);
    await waitFor(window, 'innerWidth === 1000', 'normal reading window');
    const defaultToolbar = await evaluate(window, `(() => {
      const toolbar = document.querySelector('.toolbar');
      const controls = [...toolbar.querySelectorAll(':scope > button:not([hidden]), :scope > .about-menu > summary')]
        .map((control) => control.getBoundingClientRect().toJSON());
      return { viewport: innerWidth, width: toolbar.clientWidth, contentWidth: toolbar.scrollWidth, controls };
    })()`);
    assert.ok(defaultToolbar.contentWidth <= defaultToolbar.width + 1,
      'default toolbar icons fit without horizontal overflow');
    assert.ok(defaultToolbar.controls.every((control) => control.left >= -1 && control.right <= defaultToolbar.viewport + 1),
      'every default toolbar icon remains visible in the window');
    assert.equal(await evaluate(window, `Promise.all([
      document.fonts.load('400 18px "Arboryx"'),
      document.fonts.load('italic 700 18px "Arboryx"'),
      document.fonts.load('400 18px "Arboryx Mono"')
    ]).then(faces => faces.every(group => group.length && group.every(face => face.status === 'loaded')))`), true,
    'bundled fonts and bold italic face load successfully');
    await evaluate(window, `Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.__copiedCode = text; } } }); (__act(window.markdownVisionReader.showDocument('~~~js\\nconst value = "hello";\\n~~~\\n\\n    indented <text>\\n', 'copy.md')));`);
    assert.equal(await evaluate(window, 'document.querySelectorAll("#markdownOutput pre .code-copy-button").length'), 2, 'fenced and indented blocks have copy buttons');
    await click('#markdownOutput pre:first-of-type .code-copy-button');
    await waitFor(window, 'window.__copiedCode === \'const value = "hello";\'', 'copying fenced code');
    await evaluate(window, '(__act(document.querySelectorAll("#markdownOutput pre .code-copy-button")[1].click()))');
    await waitFor(window, 'window.__copiedCode === "indented <text>\\n"', 'copying indented code exactly');
    await evaluate(window, `window.__originalExecCommand = document.execCommand.bind(document); document.execCommand = command => { if (command !== 'copy') return false; window.__fallbackCopy = document.activeElement.value; return true; }; navigator.clipboard.writeText = async () => { throw Error('Clipboard API unavailable'); }; void 0;`);
    await click('#markdownOutput pre:first-of-type .code-copy-button');
    await waitFor(window, 'window.__fallbackCopy === \'const value = "hello";\'', 'clipboard fallback');
    await evaluate(window, `document.execCommand = window.__originalExecCommand; navigator.clipboard.writeText = async text => { window.__copiedCode = text; }; void 0;`);
    const copyLayout = await evaluate(window, `(async () => {
      await __act(window.markdownVisionReader.showDocument('~~~\\n' + 'M'.repeat(60) + '\\n~~~\\n', 'layout.md'));
      const pre = document.querySelector('#markdownOutput pre');
      const code = pre.querySelector('code');
      const button = pre.querySelector('.code-copy-button');
      const lineWidth = code.getBoundingClientRect().width;
      pre.style.width = (lineWidth + parseFloat(getComputedStyle(pre).paddingLeft) + parseFloat(getComputedStyle(pre).paddingRight) + 4) + 'px';
      const near = { button: button.getBoundingClientRect().toJSON(), code: code.getBoundingClientRect().toJSON(), overflow: pre.scrollWidth > pre.clientWidth };
      pre.style.minWidth = '0';
      pre.style.width = '160px';
      const before = button.getBoundingClientRect().toJSON();
      const codeTop = code.getBoundingClientRect().top;
      const overflow = pre.scrollWidth > pre.clientWidth;
      const trackHeight = pre.offsetHeight - pre.clientHeight;
      const clearance = pre.getBoundingClientRect().top + pre.clientHeight - code.getBoundingClientRect().bottom;
      pre.scrollLeft = pre.scrollWidth;
      const after = button.getBoundingClientRect().toJSON();
      return { near, before, after, codeTop, overflow, trackHeight, clearance };
    })()`);
    assert.equal(copyLayout.near.overflow, false, 'nearly full code block does not scroll');
    assert.ok(copyLayout.near.code.top >= copyLayout.near.button.bottom, 'copy icon does not cover a nearly full line');
    assert.equal(copyLayout.overflow, true, 'long code block scrolls');
    assert.ok(copyLayout.trackHeight > 0 && copyLayout.clearance > 0, 'horizontal scrollbar has a separate track below reader code');
    assert.ok(copyLayout.codeTop >= copyLayout.before.bottom, 'copy icon does not cover an overflowing line');
    assert.ok(Math.abs(copyLayout.before.right - copyLayout.after.right) < 2, 'copy icon stays at the right while scrolling');
    assert.equal(await evaluate(window, 'document.querySelectorAll("#printDocument .code-copy-button").length'), 0, 'print output has no copy controls');
    await evaluate(window, `(async () => { await __act(window.markdownVisionReader.showDocument('First **bold** text.\\n\\nRepeat line.\\n\\nRepeat line.\\n', 'position.md')); const node = document.querySelectorAll('#markdownOutput p')[2].firstChild; window.getSelection().collapse(node, 6); (await __act(document.dispatchEvent(new Event('selectionchange')))); })()`);
    await click('#editorToggle');
    const editorHeader = await evaluate(window, `(() => {
      const topbar = document.querySelector('.topbar').getBoundingClientRect();
      const toolbar = document.querySelector('.toolbar').getBoundingClientRect();
      const tools = document.querySelector('#editorTools').getBoundingClientRect();
      const toolsNode = document.querySelector('#editorTools');
      const toolsStyle = getComputedStyle(toolsNode);
      const row = document.querySelector('.editor-tool-row').getBoundingClientRect();
      const editorHeader = document.querySelector('.editor-header').getBoundingClientRect();
      const workspace = document.querySelector('#editorWorkspace').getBoundingClientRect();
      const toggle = document.querySelector('#editorToggle').getBoundingClientRect();
      return { topbarHeight: topbar.height, toolbarTop: toolbar.top, toolbarBottom: toolbar.bottom,
        toolsTop: tools.top, toolsHeight: tools.height, topbarBottom: topbar.bottom,
        toolsBottom: tools.bottom, toolsOffsetTop: toolsNode.offsetTop, toolsPosition: toolsStyle.position,
        toolsTransform: toolsStyle.transform, rowTop: row.top, rowBottom: row.bottom,
        editorHeaderTop: editorHeader.top, editorHeaderBottom: editorHeader.bottom,
        workspaceTop: workspace.top, toggleBottom: toggle.bottom };
    })()`);
    assert.equal(editorHeader.topbarHeight, 82, 'the editing header grows to contain both toolbar rows');
    assert.equal(editorHeader.toolsHeight, 72, 'the formatting controls occupy two complete rows');
    assert.ok(editorHeader.toolsTop >= editorHeader.editorHeaderTop && editorHeader.toolsBottom <= editorHeader.editorHeaderBottom,
      `the formatting rows remain inside the editor header: ${JSON.stringify(editorHeader)}`);
    assert.ok(editorHeader.toggleBottom <= editorHeader.topbarBottom,
      `the Visual toggle remains inside the top bar: ${JSON.stringify(editorHeader)}`);
    assert.equal(editorHeader.workspaceTop, editorHeader.topbarBottom, 'the editor workspace starts below the expanded header');
    window.setContentSize(464, 750);
    await waitFor(window, 'innerWidth === 464', 'compact editing window');
    const compactFormattingRows = await evaluate(window, `Array.from(document.querySelectorAll('.editor-tool-row'), row => {
      const bounds = row.getBoundingClientRect();
      const buttons = Array.from(row.querySelectorAll('button'), button => button.getBoundingClientRect());
      return { width: row.clientWidth, contentWidth: row.scrollWidth,
        buttonsInside: buttons.every(button => button.left >= bounds.left - 1 && button.right <= bounds.right + 1) };
    })`);
    assert.equal(compactFormattingRows.length, 2, 'both formatting rows exist in the compact editor');
    assert.ok(compactFormattingRows.every(row => row.contentWidth <= row.width + 1 && row.buttonsInside),
      `all formatting buttons fit in the compact editing window: ${JSON.stringify(compactFormattingRows)}`);
    window.setContentSize(1000, 750);
    await waitFor(window, 'innerWidth === 1000', 'normal editing window');
    assert.equal(await evaluate(window, 'window.getSelection().focusNode?.parentElement?.textContent'), 'Repeat line.', 'edit opens in the selected repeated paragraph');
    assert.equal(await evaluate(window, 'window.getSelection().focusOffset'), 6, 'edit retains the character position');
    assert.equal(await evaluate(window, 'Array.from(document.querySelectorAll("#editorPreview [data-visual-block]")).indexOf(window.getSelection().focusNode.parentElement)'), 2, 'second repeated paragraph remains selected');
    await click('.editor-views [data-view="source"]');
    await click('#editorToggle');
    await evaluate(window, `(async () => { const node = document.querySelector('#markdownOutput strong').firstChild; window.getSelection().collapse(node, 2); (await __act(document.dispatchEvent(new Event('selectionchange')))); })()`);
    await click('#editorToggle');
    assert.equal(await evaluate(window, 'document.activeElement.id'), 'markdownSource', 'Markdown mode receives focus');
    assert.equal(await evaluate(window, 'document.querySelector("#markdownSource").selectionStart'), 'First **bo'.length, 'formatted reader text maps to Markdown source');
    await click('.editor-views [data-view="visual"]');
    await click('#editorToggle');
    await evaluate(window, `(async () => { await __act(window.markdownVisionReader.showDocument('~~~\\ncode text\\n~~~\\n', 'position-code.md')); const node = document.querySelector('#markdownOutput pre code').firstChild; window.getSelection().collapse(node, 4); (await __act(document.dispatchEvent(new Event('selectionchange')))); })()`);
    await click('#editorToggle');
    assert.equal(await evaluate(window, 'window.getSelection().focusNode?.parentElement?.tagName'), 'CODE', 'code block receives edit focus');
    assert.equal(await evaluate(window, 'window.getSelection().focusOffset'), 4, 'code block caret retains its position');
    await click('#editorToggle');
    await evaluate(window, `(async () => { await __act(window.markdownVisionReader.showDocument('~~~js\\ncode text\\n~~~\\n', 'position-code-language.md')); const node = document.querySelector('#markdownOutput pre code').firstChild; window.getSelection().collapse(node, 4); (await __act(document.dispatchEvent(new Event('selectionchange')))); })()`);
    await click('#editorToggle');
    assert.equal(await evaluate(window, 'document.activeElement.classList.contains("visual-code-editor")'), true, 'language-marked code receives edit focus');
    assert.equal(await evaluate(window, 'document.activeElement.selectionStart'), 4, 'language-marked code retains the character position');
    await click('#editorToggle');
    await click('#themeButton');
    await evaluate(window, `window.__desktopFixture.resolvePreferences({ theme: 'dark', font: 'Georgia', monoFont: 'Consolas', size: '20', line: '1.8', width: '800' })`);
    await waitFor(window, 'document.documentElement.dataset.theme === "light" && document.querySelector("#fontSize").value === "20" && document.querySelector("#lineHeight").value === "1.8" && document.querySelector("#readingWidth").value === "800"', 'late native preference restore without overwriting a newer theme change');
    assert.equal(await evaluate(window, 'document.querySelector("#fontInput").value'), 'Georgia');
    assert.equal(await evaluate(window, 'document.querySelector("#monoFontInput").value'), 'Consolas');
    await waitFor(window, 'window.__desktopFixture.calls.some(([name, value]) => name === "savePreferences" && value.theme === "light" && value.size === "20" && value.width === "800")', 'persisting merged preferences');
    window.setContentSize(420, 400);
    await waitFor(window, 'innerWidth === 420', 'compact window with manual settings');
    const manual = await measureReadingLayout();
    assert.equal(manual.size, 20);
    assert.equal(manual.limit, 800);
    assert.equal(manual.horizontalOverflow, false, 'manual page width is capped by the available space');
    await click('#autoFontSize');
    await click('#autoReadingWidth');
    const reset = await measureReadingLayout();
    assert.equal(reset.size, compact.size, 'switching back to automatic restores responsive text sizing');
    assert.equal(reset.limit, compact.limit, 'switching back to automatic restores responsive width');
    await waitFor(window, 'window.__desktopFixture.calls.some(([name, value]) => name === "savePreferences" && value.size === "auto" && value.width === "auto")', 'persisting automatic settings');
    window.setContentSize(1000, 750);
    await waitFor(window, 'innerWidth === 1000', 'restored reading window');
    await evaluate(window, `(() => {
      const open = window.desktop.openMarkdownFile;
      const bytes = new TextEncoder().encode('Start 😀 and finish');
      const reads = [];
      let release;
      const hold = new Promise((resolve) => { release = resolve; });
      window.__rangeFixture = { reads, release, closed: [], restore() {
        window.desktop.openMarkdownFile = open;
        delete window.desktop.readDocumentRange;
        delete window.desktop.closeDocumentReadSession;
      }};
      window.desktop.openMarkdownFile = async () => ({
        name: 'ranged.md', fileSession: { id: 'test-session', byteLength: bytes.length, chunkBytes: 8 }
      });
      window.desktop.readDocumentRange = async (id, offset) => {
        reads.push([id, offset]);
        if (offset === 0) await new Promise((resolve) => setTimeout(resolve, 120));
        if (offset === 8) await hold;
        return bytes.slice(offset, offset + 8);
      };
      window.desktop.closeDocumentReadSession = async (id) => window.__rangeFixture.closed.push(id);
    })()`);
    await click('#openButton');
    await waitFor(window, 'window.__rangeFixture.reads.length === 2 && !document.querySelector("#documentOpenStatus").hidden',
      'range-backed document reports byte progress during an in-flight read');
    assert.equal(await evaluate(window, 'document.querySelector("#documentOpenProgress").value'),
      0.1 * 8 / Buffer.byteLength('Start 😀 and finish'), 'read progress reflects received bytes within its phase');
    await evaluate(window, 'window.__rangeFixture.release()');
    const rangedRenderDeadline = Date.now() + 15000;
    let rangedRenderState = null;
    while (Date.now() < rangedRenderDeadline) {
      rangedRenderState = await evaluate(window, `(() => ({ title: document.title,
        text: document.querySelector('#markdownOutput').textContent.trim(),
        loading: window.markdownVisionReader.getDocument()?.loading,
        partial: window.markdownVisionReader.getDocument()?.partial,
        storeLength: window.markdownVisionReader.getDocument()?.documentStore?.length,
        rendering: window.markdownVisionReader.isLargeDocumentRendering(),
        phase: document.querySelector('#documentOpenStatus').dataset.phase,
        statusHidden: document.querySelector('#documentOpenStatus').hidden,
        sections: document.querySelector('#markdownOutput').childElementCount }))()`);
      if (rangedRenderState.title === 'ranged.md' && rangedRenderState.text === 'Start 😀 and finish') break;
      await wait(25);
    }
    assert.deepEqual({ title: rangedRenderState?.title, text: rangedRenderState?.text },
      { title: 'ranged.md', text: 'Start 😀 and finish' },
      `range-backed streaming render did not finish: ${JSON.stringify(rangedRenderState)}`);
    assert.equal(await evaluate(window, 'document.querySelector("#markdownOutput").textContent.trim()'), 'Start 😀 and finish');
    assert.deepEqual(await evaluate(window, 'window.__rangeFixture.closed'), [],
      'the source session remains open while the store-backed document can still read ranges');
    await evaluate(window, 'window.markdownVisionReader.getDocument().documentStore.dispose()');
    assert.deepEqual(await evaluate(window, 'window.__rangeFixture.closed'), ['test-session'],
      'disposing the shared document store closes the native range session exactly once');
    await evaluate(window, `(() => {
      const original = { open: window.desktop.openMarkdownFile,
        read: window.desktop.readDocumentRange, close: window.desktop.closeDocumentReadSession };
      const header = '[jump][late]\\n\\n';
      const filler = ('Readable paragraph. '.repeat(64) + '\\n\\n').repeat(800);
      const source = header + filler + '[late]: https://example.test/reference-target\\n';
      const bytes = new TextEncoder().encode(source);
      const chunkBytes = 64 * 1024;
      window.__rangedContextFixture = { source, bytes, reads: [], restore() {
        window.desktop.openMarkdownFile = original.open;
        window.desktop.readDocumentRange = original.read;
        window.desktop.closeDocumentReadSession = original.close;
      }};
      window.desktop.openMarkdownFile = async () => ({ name: 'ranged-context.md',
        fileSession: { id: 'ranged-context-session', byteLength: bytes.length, chunkBytes } });
      window.desktop.readDocumentRange = async (id, offset) => {
        window.__rangedContextFixture.reads.push(offset);
        return bytes.slice(offset, offset + chunkBytes);
      };
      window.desktop.closeDocumentReadSession = async () => {};
    })()`);
    await click('#openButton');
    await waitFor(window, `document.title === 'ranged-context.md'
      && document.querySelector('#markdownOutput a[href="https://example.test/reference-target"]')?.textContent === 'jump'`,
      'range-backed streaming preserves a forward reference link', 30000);
    const rangedContext = await evaluate(window, `({ sourceLength: window.__rangedContextFixture.source.length,
      reads: window.__rangedContextFixture.reads.length,
      closed: document.title === 'ranged-context.md' })`);
    assert.ok(rangedContext.sourceLength > 1_000_000, 'context handoff is exercised on a file longer than one editor window');
    assert.ok(rangedContext.reads > 10, 'native file bytes are decoded over multiple ranges');
    assert.equal(rangedContext.closed, true);
    await evaluate(window, 'window.__rangedContextFixture.restore()');
    await evaluate(window, `(() => {
      const sourceLength = 256 * 1024 * 1024;
      const chunkBytes = 1024 * 1024;
      const original = {
        open: window.desktop.openMarkdownFile,
        read: window.desktop.readDocumentRange,
        close: window.desktop.closeDocumentReadSession,
      };
      const storeApi = window.MarkdownVisionOpenDocumentStore;
      const openStore = storeApi.OpenDocumentStore.open;
      const pattern = new TextEncoder().encode('Large document paragraph.\\n\\n');
      const chunk = new Uint8Array(chunkBytes);
      for (let offset = 0; offset < chunk.length; offset += pattern.length) {
        chunk.set(pattern.subarray(0, Math.min(pattern.length, chunk.length - offset)), offset);
      }
      const fixture = { sourceLength, reads: [], closed: [], firstBatch: false, editorDisabled: null,
        startedAt: performance.now(), firstPreviewMs: null, firstRenderedMs: null,
        previewProgress: null, firstRenderedProgress: null,
        searchEnabledAtPreview: null, previewSearchCount: null,
        async onDocumentChange(event) {
          if (event.detail?.name === 'large-store.md' && event.detail.preview && fixture.firstPreviewMs === null) {
            fixture.firstPreviewMs = performance.now() - fixture.startedAt;
            fixture.previewProgress = document.querySelector('#documentOpenProgress').value;
            fixture.cancelAtPreview = { hidden: document.querySelector('#cancelDocumentRead').hidden,
              disabled: document.querySelector('#cancelDocumentRead').disabled };
            const search = document.querySelector('#searchInput');
            fixture.searchEnabledAtPreview = !search.disabled;
            search.value = 'Large document paragraph';
            await __act(search.dispatchEvent(new Event('input', { bubbles: true })));
            fixture.previewSearchCount = document.querySelector('#searchCount').textContent;
          }
        },
        onRenderBatch() {
          if (fixture.firstRenderedProgress === null) {
            fixture.firstRenderedProgress = document.querySelector('#documentOpenProgress').value;
          }
        },
        restore() {
          window.desktop.openMarkdownFile = original.open;
          window.desktop.readDocumentRange = original.read;
          window.desktop.closeDocumentReadSession = original.close;
          storeApi.OpenDocumentStore.open = openStore;
          document.removeEventListener('markdownvision:largefirstbatch', fixture.cancelOnFirstBatch);
          document.removeEventListener('markdownvision:documentchanged', fixture.onDocumentChange);
          document.removeEventListener('markdownvision:largedocumentbatch', fixture.onRenderBatch);
        },
        cancelOnFirstBatch: () => {
          fixture.firstBatch = true;
          fixture.firstRenderedMs = performance.now() - fixture.startedAt;
          fixture.editorDisabled = document.querySelector('#editorToggle').disabled;
        }
      };
      storeApi.OpenDocumentStore.open = (...args) => {
        const store = openStore(...args);
        // Documents made from text are stores too; the fixture follows the file's.
        if (!args[0]?.residentBytes) fixture.store = store;
        return store;
      };
      window.__largeStoreFixture = fixture;
      document.addEventListener('markdownvision:largefirstbatch', fixture.cancelOnFirstBatch, { once: true });
      document.addEventListener('markdownvision:documentchanged', fixture.onDocumentChange);
      document.addEventListener('markdownvision:largedocumentbatch', fixture.onRenderBatch);
      window.desktop.openMarkdownFile = async () => ({
        name: 'large-store.md', fileSession: { id: 'large-store-session', byteLength: sourceLength, chunkBytes }
      });
      window.desktop.readDocumentRange = async (id, offset) => {
        fixture.reads.push([id, offset]);
        if (offset === 0) await new Promise((resolve) => setTimeout(resolve, 220));
        return chunk.slice(0, Math.min(chunkBytes, sourceLength - offset));
      };
      window.desktop.closeDocumentReadSession = async (id) => fixture.closed.push(id);
    })()`);
    await click('#openButton');
    try {
      await waitFor(window, 'window.__largeStoreFixture.firstBatch', 'store-backed 256 MiB file open and first rendered page', 60000);
    } catch (error) {
      const state = await evaluate(window, `({ title: document.title, reads: window.__largeStoreFixture.reads.length,
        closed: window.__largeStoreFixture.closed, label: document.querySelector('#documentOpenLabel').textContent,
        phase: document.querySelector('#documentOpenStatus').dataset.phase,
        statusVisible: !document.querySelector('#documentOpenStatus').hidden,
        dialog: document.querySelector('#openErrorDialog').open,
        message: document.querySelector('#openErrorMessage').textContent,
        output: document.querySelector('#markdownOutput').textContent.slice(0, 80) })`);
      throw new Error(`${error.message}; state=${JSON.stringify(state)}`);
    }
    // The scan index reads the whole file before the first page renders, so
    // Cancel belongs to the read and index phase. Once a page shows, the
    // document is open; pages mount from the store as the reader scrolls.
    assert.deepEqual(await evaluate(window, 'window.__largeStoreFixture.cancelAtPreview'), { hidden: false, disabled: false },
      'Cancel is available while the store-backed file is read and indexed');
    await waitFor(window, `document.querySelector('#cancelDocumentRead').hidden
      && document.querySelector('#markdownOutput .large-markdown-section:not([data-reader-virtualized="true"])')`,
    'the indexed document opens with its first page mounted', 10000);
    await evaluate(window, `window.__largeStoreFixture.openText = document.querySelector('#markdownOutput').textContent.slice(0, 40);
      (__act(window.markdownVisionReader.showDocument('# Replaced large document', 'replaced.md')))`);
    try {
      await waitFor(window, 'window.__largeStoreFixture.closed.includes("large-store-session")',
        'replacing the indexed document releases its file session', 10000);
    } catch (error) {
      const state = await evaluate(window, `({ closed: window.__largeStoreFixture.closed,
        phase: document.querySelector('#documentOpenStatus').dataset.phase,
        statusVisible: !document.querySelector('#documentOpenStatus').hidden,
        cancelHidden: document.querySelector('#cancelDocumentRead').hidden,
        cancelDisabled: document.querySelector('#cancelDocumentRead').disabled,
        loading: currentDocument?.loading, partial: currentDocument?.partial,
        storeState: currentDocument?.documentStore?.state,
        storeDisposed: currentDocument?.documentStore?._disposed,
        sessionId: currentDocument?.documentStore?.closeSession?.toString(),
        operationCancel: activeDocumentOpen?.cancel?.toString(),
        sections: document.querySelectorAll('#markdownOutput .large-markdown-section').length })`);
      throw new Error(`${error.message}; state=${JSON.stringify(state)}`);
    }
    const largeStoreOpen = await evaluate(window, `({ title: document.title, reads: window.__largeStoreFixture.reads.length,
      firstOffset: window.__largeStoreFixture.reads[0]?.[1], lastOffset: window.__largeStoreFixture.reads.at(-1)?.[1],
      closed: window.__largeStoreFixture.closed, firstBatch: window.__largeStoreFixture.firstBatch,
      storeState: window.__largeStoreFixture.store.state, storeDisposed: window.__largeStoreFixture.store._disposed,
      firstPreviewMs: window.__largeStoreFixture.firstPreviewMs, firstRenderedMs: window.__largeStoreFixture.firstRenderedMs,
      previewProgress: window.__largeStoreFixture.previewProgress,
      firstRenderedProgress: window.__largeStoreFixture.firstRenderedProgress,
      searchEnabledAtPreview: window.__largeStoreFixture.searchEnabledAtPreview,
      previewSearchCount: window.__largeStoreFixture.previewSearchCount,
      editorDisabled: window.__largeStoreFixture.editorDisabled, previewText: window.__largeStoreFixture.openText })`);
    assert.equal(largeStoreOpen.title, 'replaced.md');
    assert.ok(largeStoreOpen.reads >= 256, 'the 256 MiB file is read in bounded 1 MiB ranges');
    assert.equal(largeStoreOpen.firstOffset, 0);
    assert.equal(largeStoreOpen.lastOffset, 0, 'the first page is read again from the store when it mounts');
    assert.equal(largeStoreOpen.closed.filter((id) => id === 'large-store-session').length, 1,
      'replacing the store-backed document closes its native session exactly once');
    assert.equal(largeStoreOpen.closed.filter((id) => id === 'ranged-context-session').length, 1,
      'replacing the prior range-backed document also closes its native session exactly once');
    assert.equal(largeStoreOpen.firstBatch, true);
    assert.ok(Number.isFinite(largeStoreOpen.firstPreviewMs), 'a bounded preview appears while the store indexes');
    assert.ok(Number.isFinite(largeStoreOpen.firstRenderedMs));
    assert.ok(largeStoreOpen.firstPreviewMs < largeStoreOpen.firstRenderedMs,
      'progressive preview precedes the full store render');
    assert.ok(largeStoreOpen.previewProgress > 0 && largeStoreOpen.previewProgress < 0.1,
      'the early preview reports bounded byte-read progress');
    assert.ok(largeStoreOpen.firstRenderedProgress >= 0.1,
      'rendering continues from the completed byte-read progress segment');
    assert.equal(largeStoreOpen.searchEnabledAtPreview, true,
      'Find is available while a bounded preview is still loading');
    assert.ok(largeStoreOpen.previewSearchCount.includes('…')
      && !largeStoreOpen.previewSearchCount.startsWith('0'),
    'preview Find reports matches so far while the rest of the file is loading');
    assert.equal(largeStoreOpen.storeState, 'disposed');
    assert.equal(largeStoreOpen.storeDisposed, true);
    assert.equal(largeStoreOpen.editorDisabled, true, 'store-backed documents do not expose an empty editor');
    assert.match(largeStoreOpen.previewText, /Large document paragraph/);
    await evaluate(window, `(async () => {
      const search = document.querySelector('#searchInput');
      search.value = '';
      await __act(search.dispatchEvent(new Event('input', { bubbles: true })));
    })()`);
    await evaluate(window, 'window.__largeStoreFixture.restore()');
    await evaluate(window, `(() => {
      const original = {
        open: window.desktop.openMarkdownFile,
        read: window.desktop.readDocumentRange,
        close: window.desktop.closeDocumentReadSession,
        report: window.desktop.reportOpenError,
      };
      const storeApi = window.MarkdownVisionOpenDocumentStore;
      const openStore = storeApi.OpenDocumentStore.open;
      const originalUint32ArrayFrom = Uint32Array.from;
      const chunkBytes = 1024 * 1024;
      const sourceLength = 256 * 1024 * 1024;
      const pattern = new TextEncoder().encode('Bounded preview before failure.\\n\\n');
      const chunk = new Uint8Array(chunkBytes);
      for (let offset = 0; offset < chunk.length; offset += pattern.length) {
        chunk.set(pattern.subarray(0, Math.min(pattern.length, chunk.length - offset)), offset);
      }
      const fixture = { reads: [], closed: [], store: null, indexAllocations: 0,
        restore() {
          window.desktop.openMarkdownFile = original.open;
          window.desktop.readDocumentRange = original.read;
          window.desktop.closeDocumentReadSession = original.close;
          window.desktop.reportOpenError = original.report;
          storeApi.OpenDocumentStore.open = openStore;
          Uint32Array.from = originalUint32ArrayFrom;
        }
      };
      Uint32Array.from = function(...args) {
        fixture.indexAllocations += 1;
        if (fixture.indexAllocations === 2) throw new RangeError('simulated index allocation failure');
        return originalUint32ArrayFrom.apply(this, args);
      };
      storeApi.OpenDocumentStore.open = (...args) => { fixture.store = openStore(...args); return fixture.store; };
      window.__largeReadFailureFixture = fixture;
      window.desktop.openMarkdownFile = async () => ({
        name: 'memory-pressure.md', fileSession: { id: 'memory-pressure-session', byteLength: sourceLength, chunkBytes }
      });
      delete window.desktop.reportOpenError;
      window.desktop.readDocumentRange = async (id, offset) => {
        fixture.reads.push([id, offset]);
        return chunk.slice();
      };
      window.desktop.closeDocumentReadSession = async (id) => fixture.closed.push(id);
    })()`);
    await click('#openButton');
    try {
      await waitFor(window, 'document.querySelector("#openErrorDialog").open && window.__largeReadFailureFixture.closed.length === 1',
        'a large-file indexing failure closes its session and reports the error', 10000);
    } catch (error) {
      const state = await evaluate(window, `({ reads: window.__largeReadFailureFixture.reads,
        closed: window.__largeReadFailureFixture.closed, title: document.title,
        loading: currentDocument?.loading, partial: currentDocument?.partial, phase: document.querySelector('#documentOpenStatus').dataset.phase,
        status: !document.querySelector('#documentOpenStatus').hidden, openDialog: document.querySelector('#openErrorDialog').open,
        error: document.querySelector('#openErrorMessage').textContent,
        storeState: window.__largeReadFailureFixture.store?.state,
        storeDisposed: window.__largeReadFailureFixture.store?._disposed })`);
      throw new Error(`${error.message}; state=${JSON.stringify(state)}`);
    }
    const largeReadFailure = await evaluate(window, `({ title: document.title, reads: window.__largeReadFailureFixture.reads.length,
      closed: window.__largeReadFailureFixture.closed, storeState: window.__largeReadFailureFixture.store.state,
      storeDisposed: window.__largeReadFailureFixture.store._disposed, preview: document.querySelector('#markdownOutput').textContent.slice(0, 60),
      indexAllocations: window.__largeReadFailureFixture.indexAllocations,
      phase: document.querySelector('#documentOpenStatus').dataset.phase, error: document.querySelector('#openErrorMessage').textContent })`);
    assert.equal(largeReadFailure.title, 'memory-pressure.md');
    assert.equal(largeReadFailure.reads, 2);
    assert.deepEqual(largeReadFailure.closed, ['memory-pressure-session']);
    assert.equal(largeReadFailure.storeState, 'disposed');
    assert.equal(largeReadFailure.storeDisposed, true);
    assert.equal(largeReadFailure.indexAllocations, 2, 'the injected failure occurs after one complete page was indexed');
    assert.match(largeReadFailure.preview, /Bounded preview before failure/);
    assert.equal(largeReadFailure.phase, 'partial');
    assert.match(largeReadFailure.error, /simulated index allocation failure/);
    await evaluate(window, `(() => {
      document.querySelector('#openErrorDialog').close();
      window.__largeReadFailureFixture.restore();
    })()`);
    await evaluate(window, `(() => {
      let fail;
      window.desktop.openMarkdownFile = async () => ({
        name: 'cancelled.md', fileSession: { id: 'cancel-session', byteLength: 40, chunkBytes: 8 }
      });
      window.desktop.readDocumentRange = () => new Promise((_, reject) => { fail = reject; });
      window.desktop.closeDocumentReadSession = async () => fail(new DOMException('Read cancelled', 'AbortError'));
    })()`);
    await click('#openButton');
    await waitFor(window, '!document.querySelector("#documentOpenStatus").hidden && !document.querySelector("#cancelDocumentRead").hidden',
      'Cancel is offered while a file session is open');
    await click('#cancelDocumentRead');
    await waitFor(window, 'document.querySelector("#documentOpenStatus").dataset.phase === "partial" && !document.querySelector("#openButton").disabled',
      'cancelling a file read returns control to the partial reader preview');
    await checkTitle('memory-pressure.md', 'cancelling a bounded read keeps the previous document');
    await evaluate(window, 'window.__rangeFixture.restore()');
    await evaluate(window, 'window.__desktopFixture.setScenario("default")');
    await click('#openButton');
    await waitFor(window, 'document.title === "opened.md"', 'toolbar Open');
    assert.equal(await calls('openMarkdownFile'), 1);
    await key('o', { ctrlKey: true });
    await waitFor(window, 'window.__desktopFixture.calls.filter(([name]) => name === "openMarkdownFile").length === 2', 'Ctrl+O');
    await waitFor(window, 'document.title === "opened.md"', 'keyboard Open result');

    await evaluate(window, 'window.__desktopFixture.setScenario("open-cancel")');
    await click('#openButton');
    await waitFor(window, 'window.__desktopFixture.calls.filter(([name]) => name === "openMarkdownFile").length === 3', 'canceled Open');
    await checkTitle('opened.md', 'canceled Open keeps the current document');
    await evaluate(window, 'window.__desktopFixture.setScenario("open-error")');
    await click('#openButton');
    await waitFor(window, 'window.__desktopFixture.calls.some(([name]) => name === "reportOpenError")', 'open error reporting');
    await checkTitle('opened.md', 'open error keeps the current document');
    await evaluate(window, `(() => {
      window.__savedOpenReporter = window.desktop.reportOpenError;
      delete window.desktop.reportOpenError;
    })()`);
    await click('#openButton');
    await waitFor(window, 'document.querySelector("#openErrorDialog").open', 'fallback open error reporting');
    const fallbackMessage = await evaluate(window, 'document.querySelector("#openErrorMessage").textContent');
    assert.match(fallbackMessage, /The document could not be opened/);
    assert.match(fallbackMessage, /Fixture open failure/);
    await checkTitle('opened.md', 'fallback open error keeps the current document');
    await evaluate(window, `(async () => {
      document.querySelector('#openErrorDialog').close();
      window.__savedFileSlice = File.prototype.slice;
      File.prototype.slice = () => { throw new Error('Fixture file read failure'); };
      const input = document.querySelector('#fileInput');
      const files = new DataTransfer();
      files.items.add(new File(['content'], 'failed.md', { type: 'text/markdown' }));
      input.files = files.files;
      await __act(input.dispatchEvent(new Event('change', { bubbles: true })));
    })()`);
    await waitFor(window, 'document.querySelector("#openErrorDialog").open', 'browser file read error');
    assert.match(await evaluate(window, 'document.querySelector("#openErrorMessage").textContent'), /Fixture file read failure/);
    assert.equal(await evaluate(window, 'document.querySelector("#fileInput").value'), '', 'failed file read can be retried');
    await checkTitle('opened.md', 'browser read error keeps the current document');
    await evaluate(window, `(() => {
      window.desktop.reportOpenError = window.__savedOpenReporter;
      document.querySelector('#openErrorDialog').close();
      File.prototype.slice = window.__savedFileSlice;
    })()`);

    await evaluate(window, 'window.__desktopFixture.setScenario("default")');
    await click('#editorToggle');
    await waitFor(window, '!document.querySelector("#editorWorkspace").hidden', 'editor toolbar');
    await click('.editor-views [data-view="split"]');
    await editSource('```\nvisual code\n```\n');
    await waitFor(window, 'document.querySelector("#editorPreview pre .code-copy-button")', 'copy button in visual editor');
    await click('#editorPreview pre .code-copy-button');
    await waitFor(window, 'window.__copiedCode === "visual code"', 'copying editable code');
    assert.equal(await evaluate(window, 'document.querySelector("#markdownSource").value'), '```\nvisual code\n```\n', 'copy does not modify Markdown source');
    await evaluate(window, `(() => {
      window.__originalStringSplit = String.prototype.split;
      window.__fullCodeSplitCalls = 0;
      String.prototype.split = function(separator, ...args) {
        const value = String(this);
        if (separator === '\\n' && value.length > 65536 && value.startsWith('~~~js\\n') && value.includes('\\n~~~')) {
          window.__fullCodeSplitCalls += 1;
          window.__fullCodeSplitStack = new Error('full code split').stack;
        }
        return window.__originalStringSplit.call(this, separator, ...args);
      };
    })()`);
    await editSource('~~~js\n' + 'M'.repeat(70 * 1024) + '\n~~~\n');
    const fullCodeSplitCalls = await evaluate(window, 'window.__fullCodeSplitCalls');
    await evaluate(window, 'String.prototype.split = window.__originalStringSplit; delete window.__originalStringSplit');
    assert.equal(fullCodeSplitCalls, 0, 'opening a long code block never splits its full source into a line array: '
      + await evaluate(window, 'window.__fullCodeSplitStack || "no captured call"'));
    await waitFor(window, 'document.querySelector("#editorPreview .visual-code-editor")?.value.length === 70 * 1024', 'long editable code block');
    assert.equal(await evaluate(window, `(() => {
      const field = document.querySelector('#editorPreview .visual-code-editor');
      return field.rows === 8 && field.scrollWidth > field.clientWidth && field.offsetHeight > field.clientHeight
        && field.clientHeight >= parseFloat(getComputedStyle(field).lineHeight);
    })()`), true, 'a long editable code line uses bounded rows and fits above its horizontal scrollbar');
    const jsonBefore = '~~~JSON sample\n{"x":90071992547409931,"x":1e400}\n~~~~\n';
    const jsonAfter = '~~~JSON sample\n{\n  "x": 90071992547409931,\n  "x": 1e400\n}\n~~~~\n';
    await editSource(jsonBefore);
    await waitFor(window, 'document.querySelector("#editorPreview [data-json]")', 'JSON code editor');
    await evaluate(window, 'document.querySelector("#editorPreview [data-json]").focus()');
    await evaluate(window, '(__act(document.activeElement.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))))');
    await waitFor(window, 'document.querySelector("#editorPreview [data-json]").closest("pre").querySelector(".json-tools [role=status]").dataset.state === "warning"', 'duplicate key warning');
    const jsonColors = await evaluate(window, `(() => {
      const field = document.querySelector('#editorPreview [data-json]');
      const mirror = field.parentElement.querySelector('.code-color-mirror').shadowRoot;
      const root = document.documentElement;
      const theme = root.dataset.theme;
      try {
        return ['light', 'dark'].map(mode => {
          root.dataset.theme = mode;
          const rendered = document.createElement('div');
          rendered.innerHTML = window.markdownVisionReader.render('~~~JSON\\n' + field.value + '\\n~~~');
          document.body.append(rendered);
          try {
            const code = rendered.querySelector('code');
            const key = code.querySelector('.hljs-attr');
            const number = code.querySelector('.hljs-number');
            const color = node => getComputedStyle(node).color;
            return {
              readerMatchesSource: code.textContent === field.value + '\\n' && mirror.textContent === field.value,
              editorMatchesReader: color(mirror.querySelector('.hljs-attr')) === color(key),
              numberDiffersFromKey: color(number) !== color(key),
              keyColor: color(key),
            };
          } finally {
            rendered.remove();
          }
        });
      } finally {
        root.dataset.theme = theme;
      }
    })()`);
    for (const colors of jsonColors) {
      assert.equal(colors.readerMatchesSource, true, 'color markup preserves the exact JSON text');
      assert.equal(colors.editorMatchesReader, true, 'JSON keys use the same color in reading and editing');
      assert.equal(colors.numberDiffersFromKey, true, 'JSON numbers and keys have distinct colors');
    }
    assert.notEqual(jsonColors[0].keyColor, jsonColors[1].keyColor, 'syntax palette switches with the theme');
    const jsonLayout = await evaluate(window, `(() => {
      const frame = document.querySelector('#editorPreview [data-json]').closest('pre').getBoundingClientRect();
      const tools = document.querySelector('#editorPreview [data-json]').closest('pre').querySelector('.json-tools').getBoundingClientRect();
      const field = document.querySelector('#editorPreview [data-json]').getBoundingClientRect();
      return { frameBottom: frame.bottom, fieldBottom: field.bottom, toolsTop: tools.top, toolsBottom: tools.bottom };
    })()`);
    assert.ok(jsonLayout.toolsTop >= jsonLayout.fieldBottom && jsonLayout.toolsBottom <= jsonLayout.frameBottom,
      'JSON controls fit below the code inside the selected block');
    await evaluate(window, '(__act(document.querySelector("#editorPreview [data-json]").closest("pre").querySelector(".json-tools button:nth-of-type(2)").click()))');
    assert.equal(await evaluate(window, 'document.querySelector("#markdownSource").value'), jsonAfter,
      'JSON formatting preserves duplicate properties, number tokens, and fence delimiters');
    await evaluate(window, '(__act(document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }))))');
    assert.equal(await evaluate(window, 'document.querySelector("#markdownSource").value'), jsonBefore,
      'one undo restores the original block');
    await evaluate(window, `(async () => {
      const field = document.querySelector('#editorPreview [data-json]');
      field.focus();
      await __act(field.dispatchEvent(new FocusEvent('focusin', { bubbles: true })));
      await __act(field.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, inputType: 'insertText' })));
      field.value = '{\\n  "x": }';
      await __act(field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' })));
    })()`);
    await waitFor(window, 'document.querySelector("#editorPreview [data-json]").closest("pre").querySelector(".json-tools [role=status]").dataset.state === "error"', 'live syntax error');
    assert.equal(await evaluate(window, 'document.querySelector("#editorPreview [data-json]").closest("pre").querySelector(".json-tools button:nth-of-type(2)").disabled'), true);
    await evaluate(window, '(__act(document.querySelector("#editorPreview [data-json]").closest("pre").querySelector(".json-tools button:nth-of-type(1)").click()))');
    assert.equal(await evaluate(window, 'document.activeElement.selectionStart'), 9,
      'Go to JSON issue computes the correct cursor offset on a later line without splitting the source prefix');
    assert.equal(await evaluate(window, 'document.querySelector("#markdownSource").value'), '~~~JSON sample\n{\n  "x": }\n~~~~\n',
      'invalid JSON stays in the Markdown draft');
    await editSource('~~~json\n{}\n~~~\n');
    await waitFor(window, 'document.querySelector("#editorPreview [data-json]")?.value === "{}"', 'JSON indentation fixture');
    await evaluate(window, `(async () => {
      const field = document.querySelector('#editorPreview [data-json]');
      field.focus();
      await __act(field.dispatchEvent(new FocusEvent('focusin', { bubbles: true })));
      field.setSelectionRange(1, 1);
      await __act(field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
    })()`);
    assert.equal(await evaluate(window, 'document.querySelector("#markdownSource").value'), '~~~json\n{\n  \n}\n~~~\n',
      'Enter indents between matching braces');
    await evaluate(window, '(__act(document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }))))');
    assert.equal(await evaluate(window, 'document.querySelector("#markdownSource").value'), '~~~json\n{}\n~~~\n',
      'undo restores the block before indentation');
    await evaluate(window, `(async () => {
      const value = '[\\n  "' + 'x'.repeat(300 * 1024) + '",\\n\\t0\\n]';
      const source = document.querySelector('#markdownSource');
      source.value = '~~~json\\n' + value + '\\n~~~\\n';
      await __act(source.dispatchEvent(new Event('input', { bubbles: true })));
    })()`);
    await waitFor(window, 'document.querySelector("#editorPreview [data-json]")?.value.length > 300000',
      'large JSON indentation fixture');
    const largeJsonIndent = await evaluate(window, `(async () => {
      const field = document.querySelector('#editorPreview [data-json]');
      field.focus();
      await __act(field.dispatchEvent(new FocusEvent('focusin', { bubbles: true })));
      field.setSelectionRange(1, 1);
      await __act(field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
      return field.value.startsWith('[\\n  \\n  "');
    })()`);
    assert.equal(largeJsonIndent, true,
      'JSON Enter infers indentation from a bounded source sample without scanning later lines');
    await editSource('# Unsaved draft\n');
    await click('#editorSaveAs');
    await waitFor(window, 'window.__desktopFixture.calls.some(([name, id, text, saveAs]) => name === "save" && saveAs === true && text.includes("Unsaved draft"))', 'Save As toolbar');
    await checkTitle('saved-as.md', 'Save As updates the document name');

    await editSource('# Canceled draft\n');
    await evaluate(window, 'window.__desktopFixture.setScenario("save-cancel")');
    await click('#editorSave');
    await waitFor(window, 'window.__desktopFixture.calls.at(-1)[0] === "beginSave" && !document.querySelector("#editorSave").disabled', 'canceled Save');
    await assert.equal(await evaluate(window, 'document.querySelector("#editorDirty").textContent'), 'Unsaved', 'canceled Save leaves edits dirty');

    await evaluate(window, 'window.__desktopFixture.setScenario("save-error-result")');
    await editSource('# Error draft\n');
    await click('#editorSave');
    await waitFor(window, '!document.querySelector("#editorSaveError").hidden', 'save error UI');
    await assert.equal(await evaluate(window, 'document.querySelector("#editorDirty").textContent'), 'Unsaved', 'save error leaves edits dirty');
    await evaluate(window, 'window.__desktopFixture.setScenario("default")');
    await editSource('# Clean draft\n');
    await click('#editorSave');
    await waitFor(window, 'document.querySelector("#editorDirty").textContent === "Saved"', 'toolbar Save');

    await editSource('# Keyboard draft\n');
    const savesBeforeKeyboard = await calls('save');
    await key('s', { ctrlKey: true });
    await waitFor(window, `window.__desktopFixture.calls.filter(([name]) => name === "save").length === ${savesBeforeKeyboard + 1}`, 'Ctrl+S');
    await waitFor(window, 'document.querySelector("#editorDirty").textContent === "Saved"', 'keyboard Save');
    await editSource('# Keyboard Save As\n');
    const beforeSaveAsShortcut = await calls('save');
    await key('s', { ctrlKey: true, shiftKey: true });
    await waitFor(window, `window.__desktopFixture.calls.filter(([name]) => name === "save").length === ${beforeSaveAsShortcut + 1} && window.__desktopFixture.calls.at(-1)[3] === true`, 'Ctrl+Shift+S');

    const printBefore = await calls('printMarkdown');
    await click('#printButton');
    await waitFor(window, `window.__desktopFixture.calls.filter(([name]) => name === "printMarkdown").length === ${printBefore + 1}`, 'Print toolbar');
    await key('p', { ctrlKey: true });
    await waitFor(window, `window.__desktopFixture.calls.filter(([name]) => name === "printMarkdown").length === ${printBefore + 2}`, 'Ctrl+P');

    await evaluate(window, `(async () => {
      const source = document.querySelector('#markdownSource');
      if (!document.body.classList.contains('is-editing')) await __act(document.querySelector('#editorToggle').click());
      source.value = '# Unsaved parent remains open\\n';
      await __act(source.dispatchEvent(new Event('input', { bubbles: true })));
      window.__isolatedPrintCalls = 0;
      window.__isolatedPrintResolve = null;
      window.__isolatedPrintDone = false;
      window.desktop.isIsolatedPrintWindow = false;
      window.desktop.onIsolatedPrintProgress = () => () => {};
      window.desktop.cancelIsolatedPrint = async () => true;
      window.desktop.printInIsolatedWindow = () => {
        window.__isolatedPrintCalls += 1;
        return new Promise((resolve) => { window.__isolatedPrintResolve = resolve; });
      };
      window.__isolatedPrintTask = window.markdownVisionReader.printDocument().then(() => {
        window.__isolatedPrintDone = true;
      });
      return true;
    })()`);
    await waitFor(window, '!document.querySelector("#printStatus").hidden && Boolean(window.__isolatedPrintResolve)',
      'isolated Print route starts while preserving the editing window');
    const isolatedBusy = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader;
      const switched = await __act(reader.showDocument('Replacement must wait.', 'replacement.md', 'print-route-replacement'));
      void reader.printDocument();
      return { switched, calls: window.__isolatedPrintCalls,
        title: document.title, source: document.querySelector('#markdownSource').value,
        openDisabled: document.querySelector('#openButton').disabled,
        newDisabled: document.querySelector('#newFileButton').disabled,
        saveDisabled: document.querySelector('#editorSave').disabled };
    })()`);
    assert.equal(isolatedBusy.switched, false, 'the isolated Print keeps the current source document selected');
    assert.equal(isolatedBusy.calls, 1, 'simultaneous Print requests start one isolated renderer');
    assert.equal(isolatedBusy.title, 'saved-as.md');
    assert.equal(isolatedBusy.source, '# Unsaved parent remains open\n');
    assert.equal(isolatedBusy.openDisabled, true);
    assert.equal(isolatedBusy.newDisabled, true);
    assert.equal(isolatedBusy.saveDisabled, true, 'Save remains disabled while the source revision is pinned');
    await evaluate(window, `window.__isolatedPrintResolve({ status: 'printed' })`);
    await waitFor(window, 'window.__isolatedPrintDone === true', 'isolated Print completion unlocks the parent editor');
    assert.equal(await evaluate(window, 'document.querySelector("#markdownSource").value'),
      '# Unsaved parent remains open\n', 'Print completion preserves unsaved source text');
    assert.equal(await evaluate(window, 'document.querySelector("#editorDirty").textContent'), 'Unsaved',
      'Print completion preserves the unsaved state');
    await evaluate(window, `(() => {
      delete window.desktop.isIsolatedPrintWindow;
      delete window.desktop.onIsolatedPrintProgress;
      delete window.desktop.cancelIsolatedPrint;
      delete window.desktop.printInIsolatedWindow;
      return true;
    })()`);

    await evaluate(window, `(() => {
      if (document.body.classList.contains('is-editing')) document.querySelector('#editorToggle').click();
      const largeTable = '| Name | Value |\\n| --- | --- |\\n' + '| Entry | preserved table content |\\n'.repeat(12000);
      const source = '<details><summary>Printable disclosure</summary>Disclosure body.</details>\\n\\n'
        + largeTable + '\\n\\n'
        + '[jump][later]\\n\\n' + ('Printable paragraph remains available while preparing output.\\n\\n').repeat(5000)
        + 'MV-PRINT-OVERSIZED-FIRST' + 'x'.repeat(1_100_000) + 'MV-PRINT-OVERSIZED-LAST\\n\\n'
        + '[later]: https://example.test/print-target\\n\\n~~~text\\n'
        + 'x'.repeat(400_000) + 'MV-PRINT-CODE-END\\n~~~\\n\\n# After oversized code\\n';
      const snapshots = new Map([[0, source]]);
      const store = { length: source.length, revision: 0, needsDocumentContext: true, disposed: false,
        delayNextRead: false, reads: [], pins: new Map(),
        lengthAtRevision(revision) {
          const snapshot = snapshots.get(revision);
          if (snapshot === undefined) throw new Error('missing print revision');
          return snapshot.length;
        },
        retainRevision(revision) {
          if (!snapshots.has(revision)) throw new Error('missing print revision');
          this.pins.set(revision, (this.pins.get(revision) || 0) + 1);
          let released = false;
          return () => {
            if (released) return false;
            released = true;
            const count = this.pins.get(revision) || 0;
            if (count <= 1) this.pins.delete(revision);
            else this.pins.set(revision, count - 1);
            return true;
          };
        },
        replaceRange(start, end, text) {
          const previous = snapshots.get(this.revision);
          const next = previous.slice(0, start) + text + previous.slice(end);
          this.revision += 1;
          this.length = next.length;
          snapshots.set(this.revision, next);
          return { revision: this.revision, length: this.length };
        },
        async readTextRange(start, end, { signal, revision = this.revision } = {}) {
          const sourceAtRevision = snapshots.get(revision);
          if (sourceAtRevision === undefined) throw new Error('missing print revision');
          this.reads.push([start, end, revision]);
          if (this.delayNextRead) {
            this.delayNextRead = false;
            await new Promise((resolve, reject) => {
              const timer = setTimeout(resolve, 500);
              signal?.addEventListener('abort', () => {
                clearTimeout(timer);
                reject(new DOMException('cancelled', 'AbortError'));
              }, { once: true });
            });
          }
          if (signal?.aborted) throw new DOMException('cancelled', 'AbortError');
          return sourceAtRevision.slice(start, end);
        },
        async dispose() { this.disposed = true; }
      };
      window.__storePrintFixture = { source, largeTable, store, outcomes: [], progressValues: [] };
      document.addEventListener('markdownvision:largefirstbatch', () => {
        if (!readerPageVirtualizer) return;
        readerPageVirtualizer.enabled = false;
        readerPageVirtualizer.observer?.disconnect();
        readerPageVirtualizer.windowActivationHeight = Number.MAX_SAFE_INTEGER;
      }, { once: true });
      window.markdownVisionReader.showDocument('', 'store-print.md', 'store-print-id', '', false, { documentStore: store });
    })()`);
    await waitFor(window, `document.querySelector("#markdownOutput").textContent.includes("Printable paragraph remains available")
      && document.querySelector("#markdownOutput").textContent.includes("jump")`, 'store-backed print document rendered', 15000);
    await waitFor(window, `[...document.querySelectorAll("#markdownOutput h1")].at(-1)?.textContent === "After oversized code"`,
      'store-backed reader renders past the oversized code fence', 15000);
    const readerOversizedTable = await evaluate(window, `(() => ({
      rows: [...document.querySelectorAll('#markdownOutput table tbody tr')].map(row => [...row.cells].map(cell => cell.textContent.trim()).join('|')),
      afterCodeHeading: [...document.querySelectorAll('#markdownOutput h1')].at(-1)?.textContent || ''
    }))()`);
    assert.equal(readerOversizedTable.rows.length, 12000, 'reader renders every oversized table row');
    assert.ok(readerOversizedTable.rows.every(row => row === 'Entry|preserved table content'));
    assert.equal(readerOversizedTable.afterCodeHeading, 'After oversized code',
      'reader continues to render after the oversized table and code fence');
    const storeReaderCode = await evaluate(window, `(() => {
      const pages = [...document.querySelectorAll('#markdownOutput pre.large-code-fragment > code.large-code-streamed')];
      const tail = pages.at(-1)?.lastElementChild;
      return { segmentCount: pages.length,
        tail: tail?.textContent.slice(-32) || '',
        afterHeading: [...document.querySelectorAll('#markdownOutput h1')].at(-1)?.textContent || '' };
    })()`);
    assert.ok(storeReaderCode.segmentCount > 1, 'store-backed reader keeps an oversized fence in bounded segments');
    assert.ok(storeReaderCode.tail.endsWith('MV-PRINT-CODE-END\n'), 'store-backed reader retains the oversized fence tail');
    assert.equal(storeReaderCode.afterHeading, 'After oversized code', 'reader renders Markdown after a streamed fence');
    const isolatedSnapshotCheck = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader;
      const snapshot = await reader.createIsolatedPrintSnapshot();
      const prefixLength = Math.min(96, snapshot.length);
      return reader.readIsolatedPrintRange(snapshot.token, 0, prefixLength, snapshot.revision).then((prefix) => {
        const released = reader.releaseIsolatedPrintSnapshot(snapshot.token);
        return { kind: snapshot.kind, name: snapshot.name, revision: snapshot.revision,
          length: snapshot.length, needsContext: snapshot.needsDocumentContext,
          prefix, released, pins: window.__storePrintFixture.store.pins.size };
      });
    })()`);
    assert.equal(isolatedSnapshotCheck.kind, 'store');
    assert.equal(isolatedSnapshotCheck.name, 'store-print.md');
    assert.equal(isolatedSnapshotCheck.revision, 0);
    assert.equal(isolatedSnapshotCheck.length, await evaluate(window, 'window.__storePrintFixture.source.length'));
    assert.equal(isolatedSnapshotCheck.needsContext, true);
    assert.equal(isolatedSnapshotCheck.prefix, await evaluate(window, 'window.__storePrintFixture.source.slice(0, 96)'));
    assert.equal(isolatedSnapshotCheck.released, true);
    assert.equal(isolatedSnapshotCheck.pins, 0, 'the app snapshot API releases its source revision lease');
    const inlineSnapshotCheck = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader;
      const originalDraft = reader.getPrintDraft;
      const content = 'Z'.repeat(16 * 1024 * 1024 + 17);
      reader.getPrintDraft = () => ({ content, name: 'inline-large.md' });
      const snapshot = await reader.createIsolatedPrintSnapshot();
      return Promise.all([
        reader.readIsolatedPrintRange(snapshot.token, 0, 8, snapshot.revision),
        reader.readIsolatedPrintRange(snapshot.token, snapshot.length - 8, snapshot.length, snapshot.revision),
      ]).then(([first, last]) => {
        const released = reader.releaseIsolatedPrintSnapshot(snapshot.token);
        reader.getPrintDraft = originalDraft;
        return { kind: snapshot.kind, length: snapshot.length, needsContext: snapshot.needsDocumentContext,
          first, last, released };
      });
    })()`);
    assert.equal(inlineSnapshotCheck.kind, 'store', 'large inline source snapshots use the bounded range bridge');
    assert.equal(inlineSnapshotCheck.length, 16 * 1024 * 1024 + 17,
      'inline Print no longer rejects content beyond the former 16 MiB transfer cap');
    assert.equal(inlineSnapshotCheck.needsContext, true);
    assert.equal(inlineSnapshotCheck.first, 'Z'.repeat(8));
    assert.equal(inlineSnapshotCheck.last, 'Z'.repeat(8));
    assert.equal(inlineSnapshotCheck.released, true);
    const printBeforeStore = await calls('printMarkdown');
    await evaluate(window, `(() => {
      const fixture = window.__storePrintFixture;
      window.__originalStorePrint = window.desktop.printMarkdown;
      window.desktop.printMarkdown = async function(...args) {
        const output = document.querySelector('#printDocument');
        const pages = [...output.querySelectorAll('pre.large-code-fragment > code.large-code-streamed')];
        const tail = pages.at(-1)?.lastElementChild;
        window.__storePrintObserved = {
          paragraph: output.querySelectorAll('p')[1]?.textContent || '',
          href: output.querySelector('a')?.getAttribute('href'),
          codeSegments: pages.length,
          codeTail: tail?.textContent.slice(-32) || '',
          codeTerminalNewline: pages.at(-1)?.closest('pre')?.dataset.codeTerminalNewline === 'true',
          streamedParagraphText: [...output.querySelectorAll('.large-paragraph-fragment')]
            .map((paragraph) => paragraph.textContent).join(''),
          oversizedTableRows: [...output.querySelectorAll('table tbody tr')].map(row => [...row.cells].map(cell => cell.textContent.trim()).join('|')),
          afterCodeHeading: [...output.querySelectorAll('h1')].at(-1)?.textContent || '',
        };
        return window.__originalStorePrint.apply(this, args);
      };
      fixture.store.delayNextRead = true;
      window.__storePrintResult = null;
      void window.markdownVisionReader.printDocument().then(
        () => { window.__storePrintResult = 'resolved'; },
        (error) => { window.__storePrintResult = error.name; },
      );
    })()`);
    await waitFor(window, '!document.querySelector("#cancelPrint").hidden', 'cancellable store print preparation');
    await click('#cancelPrint');
    await waitFor(window, 'window.__storePrintResult !== null && document.querySelector("#cancelPrint").hidden',
      'store print cancellation completes');
    assert.equal(await evaluate(window, 'window.__storePrintResult'), 'resolved',
      'cancelling preparation leaves the open document usable');
    assert.equal(await calls('printMarkdown'), printBeforeStore, 'cancelled preparation does not open the print dialog');
    assert.equal(await evaluate(window, 'window.__storePrintFixture.store.disposed'), false,
      'cancelling print retains the source store for later operations');
    assert.equal(await evaluate(window,
      'document.querySelector("#markdownOutput")?.textContent.includes("Printable paragraph remains available") || false'), true,
    'cancelling reader print preparation restores the original reader tree');

    await evaluate(window, `(() => {
      const fixture = window.__storePrintFixture;
      fixture.readsBeforePrint = fixture.store.reads.length;
      const progress = document.querySelector('#printProgress');
      let value = progress.value;
      Object.defineProperty(progress, 'value', { configurable: true,
        get() { return value; }, set(next) { value = next; fixture.progressValues.push(next); } });
      fixture.store.delayNextRead = true;
      window.__storePrintResult = null;
      void window.markdownVisionReader.printDocument().then(
        () => { window.__storePrintResult = 'resolved'; },
        (error) => { window.__storePrintResult = error.name; },
      );
    })()`);
    await waitFor(window, '!document.querySelector("#cancelPrint").hidden',
      'store print exposes cancellation while its revision snapshot is pinned');
    const editedDuringPrint = await evaluate(window, `(() => {
      const fixture = window.__storePrintFixture;
      const start = fixture.source.lastIndexOf('After oversized code');
      return fixture.store.replaceRange(start, start + 'After oversized code'.length, 'After print revision');
    })()`);
    assert.equal(editedDuringPrint.revision, 1, 'a new store revision can be committed while Print reads its snapshot');
    await waitFor(window, `window.__storePrintResult !== null
      || document.querySelector('#printStatusLabel').textContent === 'Could not open the print dialog.'`,
    'store-backed print preparation completes or reports its error', 15000);
    const storePrintResult = await evaluate(window, `({
      result: window.__storePrintResult,
      platformCalls: window.__desktopFixture.calls.filter(([name]) => name === 'printMarkdown').length,
      status: document.querySelector('#printStatusLabel').textContent,
    })`);
    assert.equal(storePrintResult.result, 'resolved',
      `store-backed print preparation failed before dispatch: ${storePrintResult.status}`);
    assert.equal(storePrintResult.platformCalls, printBeforeStore + 1,
      'store-backed print is prepared and sent to the platform. Result state was '
        + JSON.stringify({ status: storePrintResult.status,
          reads: await evaluate(window, 'window.__storePrintFixture.store.reads.length'),
          progress: await evaluate(window, 'window.__storePrintFixture.progressValues') }));
    const storedPrint = await evaluate(window, `(() => ({
      reads: window.__storePrintFixture.store.reads.length,
      printSectionsAfterRestore: document.querySelector('#printDocument')?.childElementCount || 0,
      progress: window.__storePrintFixture.progressValues,
      paragraph: window.__storePrintObserved?.paragraph || '',
      href: window.__storePrintObserved?.href || null,
      codeSegments: window.__storePrintObserved?.codeSegments || 0,
      codeTail: window.__storePrintObserved?.codeTail || '',
      codeTerminalNewline: window.__storePrintObserved?.codeTerminalNewline || false,
      streamedParagraphText: window.__storePrintObserved?.streamedParagraphText || '',
      oversizedTableRows: window.__storePrintObserved?.oversizedTableRows || [],
      afterCodeHeading: window.__storePrintObserved?.afterCodeHeading || '',
      statusHidden: document.querySelector('#printStatus').hidden,
      storeKept: !window.__storePrintFixture.store.disposed,
    }))()`);
    assert.ok(storedPrint.reads > 4, 'the reader originally rendered the store document through bounded ranges');
    assert.ok(storedPrint.progress.length > 2
      && storedPrint.progress.every((value, index, values) => value >= 0 && value <= 1 && (!index || value >= values[index - 1]))
      && storedPrint.progress.at(-1) === 1,
    'store print progress moves forward to completion');
    assert.ok(storedPrint.reads > await evaluate(window, 'window.__storePrintFixture.readsBeforePrint'),
      'print preparation streams bounded ranges from the store');
    assert.match(storedPrint.paragraph, /Printable paragraph remains available/);
    assert.ok(storedPrint.streamedParagraphText.length >= 1_100_000
      && storedPrint.streamedParagraphText.includes('MV-PRINT-OVERSIZED-FIRST')
      && storedPrint.streamedParagraphText.includes('MV-PRINT-OVERSIZED-LAST'),
    'store-backed Print includes every chunk of a streamed oversized prose paragraph');
    assert.equal(storedPrint.oversizedTableRows.length, 12000, 'Print retains every oversized table row');
    assert.ok(storedPrint.oversizedTableRows.every(row => row === 'Entry|preserved table content'));
    assert.equal(storedPrint.href, 'https://example.test/print-target', 'print preserves cross-page references');
    assert.ok(storedPrint.codeSegments > 1, 'store print retains an oversized fence in bounded segments');
    assert.ok(storedPrint.codeTail.endsWith('MV-PRINT-CODE-END\n'), 'store print retains the oversized fence tail');
    assert.equal(storedPrint.codeTerminalNewline, true, 'store print retains the code fence final newline');
    assert.equal(storedPrint.afterCodeHeading, 'After oversized code', 'store print retains Markdown after a streamed fence');
    assert.ok(await evaluate(window,
      'window.__storePrintFixture.store.readTextRange(window.__storePrintFixture.store.length - 32, window.__storePrintFixture.store.length)')
      .then((tail) => tail.includes('After print revision')),
    'the live store keeps the newer edit while Print uses its earlier pinned revision');
    assert.equal(await evaluate(window, 'window.__storePrintFixture.store.pins.size'), 0,
      'Print releases its revision lease after the dialog opens');
    assert.equal(storedPrint.statusHidden, true, 'print preparation status clears after the dialog opens');
    assert.equal(storedPrint.storeKept, true);
    await evaluate(window, `(() => { window.desktop.printMarkdown = window.__originalStorePrint; return true; })()`);
    await evaluate(window, `(() => {
      const target = document.querySelector('#printDocument');
      window.__originalPrintAppend = target.append;
      target.append = function(...nodes) {
        if (nodes.some((node) => node instanceof Element && node.matches('.large-markdown-section')))
          throw new RangeError('simulated print memory pressure');
        return window.__originalPrintAppend.apply(this, nodes);
      };
      window.__storePrintResult = null;
      void window.markdownVisionReader.printDocument().then(
        () => { window.__storePrintResult = 'resolved'; },
        (error) => { window.__storePrintResult = error.name; },
      );
    })()`);
    await waitFor(window, 'document.querySelector("#printStatusLabel").textContent === "Could not open the print dialog."',
      'print memory pressure reports a recoverable failure', 15000);
    const printAllocationFailure = await evaluate(window, `(() => {
      const target = document.querySelector('#printDocument');
      target.append = window.__originalPrintAppend;
      return { result: window.__storePrintResult, outputNodes: target.childNodes.length,
        readerText: document.querySelector('#markdownOutput')?.textContent.includes('Printable paragraph remains available') || false,
        storeDisposed: window.__storePrintFixture.store.disposed,
        dialogCalls: window.__desktopFixture.calls.filter(([name]) => name === 'printMarkdown').length };
    })()`);
    assert.equal(printAllocationFailure.result, 'resolved', 'recoverable print allocation failures are handled');
    assert.equal(printAllocationFailure.outputNodes, 0, 'failed print markup is cleared');
    assert.equal(printAllocationFailure.readerText, true, 'failed print allocation restores the reader content');
    assert.equal(printAllocationFailure.storeDisposed, false, 'the readable source remains available after print failure');
    assert.equal(printAllocationFailure.dialogCalls, printBeforeStore + 1, 'failed preparation never opens the print dialog');
    await evaluate(window, `(() => {
      const fixture = window.__storePrintFixture;
      fixture.store.delayNextRead = true;
      window.__storePrintResult = null;
      void window.markdownVisionReader.printDocument().then(
        () => { window.__storePrintResult = 'resolved'; },
        (error) => { window.__storePrintResult = error.name; },
      );
    })()`);
    await waitFor(window, '!document.querySelector("#cancelPrint").hidden', 'print preparation before opening another document');
    await evaluate(window, '(__act(window.markdownVisionReader.showDocument("Replacement document.", "replacement.md")))');
    await waitFor(window, 'window.__storePrintResult !== null && document.title === "replacement.md"',
      'replacing the document cancels stale print preparation');
    assert.equal(await evaluate(window, 'window.__storePrintResult'), 'resolved',
      'opening a different document cleanly cancels old print work');
    assert.equal(await calls('printMarkdown'), printBeforeStore + 1,
      'replaced print work does not open a dialog for the stale document');
    assert.equal(await evaluate(window, 'window.__storePrintFixture.store.disposed'), true,
      'replacing the document disposes its old byte session');

    // Save as PDF, in batches: each batch must carry what Chromium needs for
    // links that cross batches (addPdfLinkTargets). Modelled as Chromium and
    // the host's joiner treat it: a link is kept when its target is in the
    // batch, a destination is written for a target linked in the batch, and
    // the joiner merges destinations except the batch's placeholders.
    const pdfSource = (links) => {
      const parts = [`# PDF intro\n\n${links ? `[To the end](#${links.end}) and a note.[^first]` : 'Intro.'}\n\n`];
      for (let i = 0; i < 24; i += 1) {
        parts.push(`## PDF section ${i}\n\n${'PDF filler paragraph for batching. '.repeat(500)}\n\n`
          + (links && i % 8 === 5 ? `Back to [the intro](#${links.intro}), a note.[^n${i}]\n\n` : ''));
      }
      parts.push(`# PDF end\n\n${links ? `[Section three](#${links.three})\n\n[^first]: The first note.\n` : ''}`);
      if (links) for (let i = 5; i < 24; i += 8) parts.push(`[^n${i}]: Note ${i}.\n`);
      return parts.join('');
    };
    const showPdfSource = async (source) => {
      await evaluate(window, `(() => {
        if (document.body.classList.contains('is-editing')) document.querySelector('#editorToggle').click();
        const source = ${JSON.stringify(source)};
        const store = { length: source.length, revision: 0, needsDocumentContext: true, disposed: false,
          lengthAtRevision() { return source.length; }, retainRevision() { return () => true; },
          async readTextRange(start, end) { return source.slice(start, end); }, async dispose() { this.disposed = true; } };
        window.markdownVisionReader.showDocument('', 'pdf-links.md', 'pdf-links-' + source.length, '', false, { documentStore: store });
        return true;
      })()`);
      await waitFor(window, `document.title === 'pdf-links.md' && currentDocument?.documentStore?.length === ${source.length}
        && [...document.querySelectorAll('#markdownOutput h1')].some((heading) => heading.textContent.includes('PDF intro'))
        && Boolean(readerPrintVirtualizer(printableDocument()))`, 'PDF link document rendered', 30000);
    };
    await showPdfSource(pdfSource(null));
    const pdfIds = await evaluate(window, `(() => {
      const id = (text) => [...document.querySelectorAll('#markdownOutput h1, #markdownOutput h2')]
        .find((heading) => heading.textContent.trim().startsWith(text))?.id;
      // The Reader mounts only the pages near the view; the ids are slugs.
      return { intro: id('PDF intro'), end: id('PDF end'), three: id('PDF section 3') || 'pdf-section-3' };
    })()`);
    assert.ok(pdfIds.intro && pdfIds.end && pdfIds.three, `headings have ids: ${JSON.stringify(pdfIds)}`);
    await showPdfSource(pdfSource(pdfIds));
    const startPdf = async (cancelAfterFirstBatch) => {
      await evaluate(window, `(async () => {
        window.__printDialogManual = true;
        window.__markdownVisionPdfBatchPages = 1;
        // The native hosts have no isolated print window (Electron only).
        if (window.desktop.printInIsolatedWindow) {
          window.__pdfIsolatedPrint = window.desktop.printInIsolatedWindow;
          delete window.desktop.printInIsolatedWindow;
        }
        const fixture = window.__pdfFixture = { batches: [], finished: null, cancelled: 0, begun: null };
        window.desktop.savePdfBegin = async (name) => { fixture.begun = name; return true; };
        window.desktop.savePdfBatch = async (placeholders) => {
          const target = document.querySelector('#printDocument');
          const name = (id) => new URL('#' + id, 'https://markdownvision.invalid/').hash.slice(1);
          const links = [...target.querySelectorAll('a[href^="#"]')].map((anchor) => ({ name: anchor.hash.slice(1),
            hidden: Boolean(anchor.closest('[style*="display: none"]')) }));
          // A link leads to the first element with its name, so that one must be printed.
          const unprinted = links.map((link) => link.name).filter((name) => !target.contains(document.getElementById(decodeURIComponent(name))));
          fixture.batches.push({ placeholders, links, unprinted, ids: [...target.querySelectorAll('[id]')].map((element) => name(element.id)),
            sections: target.querySelectorAll('section').length });
          if (${cancelAfterFirstBatch}) await __act(document.querySelector('#cancelPrint').click());
          return { pages: 1, totalPages: fixture.batches.length };
        };
        window.desktop.savePdfFinish = async (title, partPattern) => { fixture.finished = title; fixture.partPattern = partPattern; return { pages: fixture.batches.length, parts: 1 }; };
        window.desktop.savePdfCancel = async () => { fixture.cancelled += 1; return true; };
        await __act(document.querySelector('#printButton').click());
        return true;
      })()`);
      try {
        await waitFor(window, `document.querySelector('#printDialog').open && !document.querySelector('#printPdfChoice').hidden
          && !document.querySelector('#printDialog input[value="pdf"]').disabled`, 'the PDF choice is offered', 15000);
      } catch (error) {
        console.error('Print dialog:', await evaluate(window, `JSON.stringify({ open: document.querySelector('#printDialog').open,
          note: document.querySelector('#printDialogNote').textContent, pdfHidden: document.querySelector('#printPdfChoice').hidden,
          radios: [...document.querySelectorAll('#printDialog input[name="printScope"]')].map((input) => input.value + ':' + input.disabled),
          status: document.querySelector('#printStatusLabel').textContent, printing: document.querySelector('#printButton').disabled,
          savePdf: typeof window.desktop.savePdfBegin, prints: window.__desktopFixture.calls.filter(([name]) => name === 'printMarkdown').length,
          reader: (() => { const v = readerPageVirtualizer; const d = printableDocument();
            return { exists: Boolean(v), disposed: v?.disposed, enabled: v?.enabled, current: v?.isSourceCurrent?.(),
              sameStore: currentDocument?.documentStore === d?.documentStore, hasStore: Boolean(d?.documentStore),
              revision: d?.documentStore?.revision, draftRevision: d?.storeRevision, pages: elements.markdownOutput.childNodes.length,
              usable: Boolean(readerPrintVirtualizer(d)) }; })() })`));
        throw error;
      }
      await evaluate(window, `(async () => {
        await __act(document.querySelector('#printDialog input[value="pdf"]').click());
        const label = document.querySelector('#printDialogPrint').textContent;
        await __act(document.querySelector('#printDialogPrint').click());
        return label;
      })()`);
    };
    await startPdf(false);
    await waitFor(window, 'window.__pdfFixture.finished !== null', 'Save as PDF finishes', 60000);
    const pdfRun = await evaluate(window, `(() => ({ ...window.__pdfFixture,
      printChildren: document.querySelector('#printDocument').childElementCount,
      statusHidden: document.querySelector('#printStatus').hidden }))()`);
    assert.equal(pdfRun.begun, 'pdf-links.pdf', 'the suggested file name');
    assert.equal(pdfRun.finished, 'pdf-links.md', 'the PDF title is the document name');
    assert.equal(pdfRun.partPattern, '{name} (part {part} of {count})', 'the host gets the pattern for part file names');
    assert.equal(pdfRun.cancelled, 0);
    assert.ok(pdfRun.batches.length >= 3, `the document goes in several batches (${pdfRun.batches.length})`);
    assert.equal(pdfRun.printChildren, 0, 'the print document is cleared afterwards');
    const destinations = new Set();
    for (const batch of pdfRun.batches) {
      assert.deepEqual(batch.unprinted, [], 'every link leads into the printed copy, not to the Reader behind it');
      const ids = new Set(batch.ids);
      const placeholders = new Set(batch.placeholders);
      for (const link of batch.links) if (ids.has(link.name) && !placeholders.has(link.name)) destinations.add(link.name);
    }
    let crossing = 0;
    for (const [index, batch] of pdfRun.batches.entries()) {
      const ids = new Set(batch.ids);
      for (const link of batch.links.filter((item) => !item.hidden)) {
        assert.ok(ids.has(link.name), `batch ${index}: the link to #${link.name} has a target in its batch`);
        assert.ok(destinations.has(link.name), `batch ${index}: the link to #${link.name} resolves in the joined PDF`);
        if (batch.placeholders.includes(link.name)) crossing += 1;
      }
    }
    // The end link, three back links, four footnote references and their notes'
    // links back.
    assert.ok(crossing >= 10, `links cross batches (${crossing})`);
    await startPdf(true);
    await waitFor(window, 'window.__pdfFixture.cancelled > 0 && document.querySelector("#printStatus").hidden',
      'cancelling Save as PDF', 30000);
    assert.equal(await evaluate(window, 'window.__pdfFixture.finished'), null, 'a cancelled PDF is not finished');
    assert.equal(await evaluate(window, 'document.querySelector("#printDocument").childElementCount'), 0);
    await evaluate(window, `(() => { window.__printDialogManual = false; delete window.__markdownVisionPdfBatchPages;
      delete window.desktop.savePdfBegin;
      if (window.__pdfIsolatedPrint) window.desktop.printInIsolatedWindow = window.__pdfIsolatedPrint;
      return true; })()`);

    await evaluate(window, `(() => {
      const source = '# Editor store print\\n\\n' + ('editor print body\\n\\n').repeat(300)
        + '\\n\\n~~~text\\n' + 'z'.repeat(400_000) + 'MV-EDITOR-PRINT-END\\n~~~\\n';
      const store = { length: source.length, revision: 0, needsDocumentContext: false,
        lengthAtRevision(revision) { if (revision !== this.revision) throw new Error('missing print revision'); return this.length; },
        retainRevision(revision) { if (revision !== this.revision) throw new Error('missing print revision'); return () => true; },
        async readTextRange(start, end) { return source.slice(start, end); }, async dispose() {} };
      window.__editorStorePrintFixture = { store, source, progress: [], workers: 0, platformPrints: 0 };
      window.markdownVisionReader.showDocument('', 'editor-store-print.md', 'editor-store-print-id', '', false,
        { documentStore: store });
    })()`);
    await waitFor(window, 'document.querySelector("#markdownOutput").textContent.includes("Editor store print")',
      'editor-mode store print fixture is rendered', 15000);
    await evaluate(window, `(async () => {
      const fixture = window.__editorStorePrintFixture;
      const OriginalWorker = window.Worker;
      window.__editorStorePrintOriginalWorker = OriginalWorker;
      window.Worker = new Proxy(OriginalWorker, { construct(target, args) {
        fixture.workers += 1;
        return Reflect.construct(target, args);
      } });
      const originalPrint = window.desktop.printMarkdown;
      window.__editorStorePrintOriginalPlatform = originalPrint;
      window.desktop.printMarkdown = async function(...args) {
        fixture.platformPrints += 1;
        return originalPrint.apply(this, args);
      };
      const progress = document.querySelector('#printProgress');
      let value = progress.value;
      Object.defineProperty(progress, 'value', { configurable: true,
        get() { return value; }, set(next) { value = next; fixture.progress.push(next); } });
      document.body.classList.add('is-editing');
      const originalWait = window.markdownVisionReader.waitForPendingEdits;
      let releasePending;
      fixture.waitStarted = false;
      fixture.waitCalls = 0;
      window.markdownVisionReader.waitForPendingEdits = () => new Promise((resolve) => {
        fixture.waitCalls += 1;
        fixture.waitStarted = true;
        releasePending = () => { window.markdownVisionReader.waitForPendingEdits = originalWait; resolve(true); };
      });
      window.__editorStorePrintResult = null;
      await __act(document.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', ctrlKey: true, bubbles: true, cancelable: true })));
      void window.markdownVisionReader.printDocument();
      fixture.releasePending = () => releasePending?.();
    })()`);
    await waitFor(window, 'window.__editorStorePrintFixture.waitStarted === true',
      'Print waits for pending store edits');
    assert.equal(await evaluate(window, 'window.__editorStorePrintFixture.waitCalls'), 1,
      'keyboard and native-facing Print requests share one pending-edit drain');
    assert.equal(await evaluate(window, 'document.querySelector("#printButton").disabled'), true,
      'the Print toolbar stays disabled while the pending-edit drain is in progress');
    assert.equal(await evaluate(window, 'window.__editorStorePrintFixture.workers'), 0,
      'Print does not capture or render a stale revision while edits are pending');
    await evaluate(window, 'window.__editorStorePrintFixture.releasePending()');
    await waitFor(window, 'window.__editorStorePrintFixture.platformPrints === 1',
      'keyboard Print completes after pending edits are applied', 15000);
    await waitFor(window, 'document.querySelector("#cancelPrint").hidden && document.querySelector("#printProgress").hidden',
      'editor-mode store print completes', 15000);
    const editorStorePrint = await evaluate(window, `(async () => {
      const fixture = window.__editorStorePrintFixture;
      const codePages = [...document.querySelectorAll('#printDocument pre.large-code-fragment > code.large-code-streamed')];
      const codeTail = codePages.at(-1)?.lastElementChild;
      const result = { workers: fixture.workers, platformPrints: fixture.platformPrints,
        progress: fixture.progress, codeSegments: codePages.length,
        codeTail: codeTail?.textContent.slice(-32) || '' };
      window.Worker = window.__editorStorePrintOriginalWorker;
      window.desktop.printMarkdown = window.__editorStorePrintOriginalPlatform;
      document.body.classList.remove('is-editing');
      await __act(window.markdownVisionReader.showDocument('Print test cleanup.', 'print-cleanup.md'));
      return result;
    })()`);
    assert.equal(editorStorePrint.workers, 1, 'editor-mode store print starts exactly one render worker');
    assert.equal(editorStorePrint.platformPrints, 1, 'editor-mode store print opens the platform dialog once');
    assert.ok(editorStorePrint.progress.length > 2
      && editorStorePrint.progress.every((value, index, values) => value >= 0 && value <= 1 && (!index || value >= values[index - 1]))
      && editorStorePrint.progress.at(-1) === 1,
    'editor-mode store print progress advances monotonically');
    assert.ok(editorStorePrint.codeSegments > 1, 'editor-mode print keeps an oversized fence in bounded segments');
    assert.ok(editorStorePrint.codeTail.endsWith('MV-EDITOR-PRINT-END\n'),
      'editor-mode store print retains the code fence tail');

    await click('#searchButton');
    await waitFor(window, '!document.querySelector("#searchPanel").hidden', 'Search toolbar');
    await evaluate(window, 'document.querySelector("#searchPanel").hidden = true');
    await key('f', { ctrlKey: true });
    await waitFor(window, '!document.querySelector("#searchPanel").hidden', 'Ctrl+F');

    const titleBeforeMac = await evaluate(window, 'document.querySelector("#printButton").title');
    assert.match(titleBeforeMac, /Ctrl/);
    assert.equal(await evaluate(window, 'window.markdownVisionReader.applyShortcutLabels("MacIntel", "Mac OS X")'), '⌘');
    assert.match(await evaluate(window, 'document.querySelector("#printButton").title'), /⌘/);
    assert.match(await evaluate(window, 'document.querySelector("#editorSave").title'), /⌘/);
    assert.equal(await evaluate(window, 'window.markdownVisionReader.applyShortcutLabels("Linux x86_64", "Linux")'), 'Ctrl');
    assert.match(await evaluate(window, 'document.querySelector("#printButton").title'), /Ctrl/);
    await evaluate(window, 'window.markdownVisionReader.applyShortcutLabels()');

    await evaluate(window, 'window.fetch = (url) => url.includes("release-feed.json") ? Promise.reject(new Error("Offline fixture")) : new Promise((resolve, reject) => { window.__rejectReleaseCheck = reject; }); (__act(document.querySelector(".about-menu summary").click()))');
    await waitFor(window, 'document.querySelector(".about-menu").open && document.querySelector("#latestVersion").textContent.includes("checking")', 'nonblocking About release check');
    await evaluate(window, 'window.__rejectReleaseCheck(new Error("Offline fixture"))');
    await waitFor(window, 'document.querySelector("#retryUpdateCheck").hidden === false', 'About offline state');
    assert.equal(await evaluate(window, 'document.querySelector("#latestVersion").textContent'), 'Release check failed');
    assert.equal(await evaluate(window, 'document.querySelector("#updateLink").hidden'), false);
    assert.match(await evaluate(window, 'document.querySelector("#updateLink").href'), /\/releases\/latest$/);
    await evaluate(window, `window.desktop.getPlatformInfo = async () => ({ platform: 'linux', architecture: 'x86_64', distribution: 'ubuntu' }); window.fetch = async () => ({ ok: true, json: async () => [{ tag_name: "v${installedVersion}", assets: [] }] }); document.querySelector(".about-menu").open = false; document.querySelector(".about-menu").open = true`);
    await waitFor(window, `document.querySelector("#latestVersion").textContent === "Latest compatible version: ${installedVersion}"`, 'About current-version state');
    assert.equal(await evaluate(window, 'document.querySelector("#updateLink").hidden'), true);
    await evaluate(window, `window.fetch = async () => ({ ok: true, json: async () => [{ tag_name: "v${newerVersion}", assets: [{name: 'Markdown-Vision-${newerVersion}-ubuntu-x86_64.deb', browser_download_url: 'https://example.com/update.deb'}] }] }); document.querySelector(".about-menu").open = false; document.querySelector(".about-menu").open = true`);
    await waitFor(window, `document.querySelector("#latestVersion").textContent === "Latest compatible version: ${newerVersion}"`, 'About newer-version state');
    assert.equal(await evaluate(window, 'document.querySelector("#updateLink").hidden'), false, 'manual release link appears without auto-updater capability');
    await evaluate(window, `window.desktop.getPlatformInfo = async () => ({ platform: 'linux', architecture: 'x86_64', distribution: 'fedora' }); window.desktop.installLinuxUpdate = async () => {}; window.fetch = async () => ({ ok: true, json: async () => [{ tag_name: 'v${newerVersion}', assets: [{name: 'Markdown-Vision-${newerVersion}-ubuntu-x86_64.deb', browser_download_url: 'https://example.com/update.deb', digest: 'sha256:' + 'a'.repeat(64)}, {name: 'Markdown-Vision-${newerVersion}-fedora-x86_64.rpm', browser_download_url: 'https://example.com/update.rpm', digest: 'sha256:' + 'b'.repeat(64)}] }] }); document.querySelector('.about-menu').open = false; document.querySelector('.about-menu').open = true;`);
    await waitFor(window, 'document.querySelector("#updateLink").textContent === "Upgrade Markdown Vision" && document.querySelector("#updateLink").href.endsWith("update.rpm")', 'Fedora in-app RPM upgrade');
    await evaluate(window, `window.fetch = async (url) => url.includes('api.github.com')
      ? { ok: false, status: 403 }
      : { ok: true, json: async () => ({ version: '${newerVersion}', assets: {
        'Markdown-Vision-${newerVersion}-ubuntu-x86_64.deb': 'a'.repeat(64),
        'Markdown-Vision-${newerVersion}-fedora-x86_64.rpm': 'b'.repeat(64) } }) };
      void checkForUpdates();`);
    await waitFor(window, `document.querySelector('#updateLink').href.endsWith('/releases/download/v${newerVersion}/Markdown-Vision-${newerVersion}-fedora-x86_64.rpm')
      && document.querySelector('#updateLink').textContent === 'Upgrade Markdown Vision'`, 'verified Fedora update from the fallback feed');
    await evaluate(window, `document.querySelector('#installedVersion').dataset.version = '2.8.99'; window.fetch = async () => ({ ok: true, json: async () => [{ tag_name: 'v2.9.0', assets: [{name: 'Markdown-Vision-2.9.0-fedora-x86_64.rpm', browser_download_url: 'https://example.com/2.9.0.rpm', digest: 'sha256:' + 'b'.repeat(64)}] }] }); document.querySelector('.about-menu').open = false; document.querySelector('.about-menu').open = true;`);
    await waitFor(window, 'document.querySelector("#latestVersion").textContent === "Latest compatible version: 2.9.0" && !document.querySelector("#updateLink").hidden', 'minor version upgrade 2.8 to 2.9');
    await evaluate(window, `document.querySelector('#installedVersion').dataset.version = '2.10.0'; document.querySelector('.about-menu').open = false; document.querySelector('.about-menu').open = true;`);
    await waitFor(window, 'document.querySelector("#latestVersion").textContent === "Latest compatible version: 2.10.0" && document.querySelector("#updateLink").hidden', 'reject older minor version');
    await evaluate(window, `document.querySelector('#installedVersion').dataset.version = '${installedVersion}'; void 0;`);
    await evaluate(window, `window.desktop.getPlatformInfo = async () => ({ platform: 'linux', architecture: 'x86_64', distribution: 'ubuntu' }); void 0;`);
    await evaluate(window, `window.__upgradeCalls = []; window.desktop.installLinuxUpdate = async (version, digest) => window.__upgradeCalls.push(['install', version, digest]); window.desktop.restartAfterUpdate = async id => window.__upgradeCalls.push(['restart', id]); window.fetch = async () => ({ ok: true, json: async () => [{ tag_name: 'v${newerVersion}', assets: [{name: 'Markdown-Vision-${newerVersion}-ubuntu-x86_64.deb', browser_download_url: 'https://example.com/update.deb', digest: 'sha256:' + 'a'.repeat(64)}] }] }); document.querySelector('.about-menu').open = false; document.querySelector('.about-menu').open = true;`);
    await waitFor(window, 'document.querySelector("#updateLink").textContent === "Upgrade Markdown Vision"', 'graphical upgrade button');
    await click('#updateLink');
    await waitFor(window, '!document.querySelector("#restartAfterUpdate").hidden', 'restart option after installation');
    await evaluate(window, `window.__oldDirtyCheck = window.markdownVisionReader.hasUnsavedChanges; window.markdownVisionReader.hasUnsavedChanges = () => true; window.__desktopFixture.setScenario('keep-editing');`);
    await click('#restartAfterUpdate');
    await waitFor(window, 'window.__desktopFixture.calls.some(([name, action]) => name === "confirmDiscard" && action === "quit")', 'unsaved changes prompt before restart');
    assert.equal(await evaluate(window, 'window.__upgradeCalls.some(([name]) => name === "restart")'), false, 'cancelled restart keeps the app open');
    await evaluate(window, `window.markdownVisionReader.hasUnsavedChanges = () => false; void 0;`);
    await click('#restartAfterUpdate');
    await waitFor(window, 'window.__upgradeCalls.some(([name]) => name === "restart")', 'restart request');
    await evaluate(window, `window.markdownVisionReader.hasUnsavedChanges = window.__oldDirtyCheck; void 0;`);

    if (!await evaluate(window, "document.body.classList.contains('is-editing')")) await click('#editorToggle');
    await editSource('# Quit handling draft\n');
    await evaluate(window, `window.__shutdownRequests = []; window.__markdownVisionRequestClose = async (quit = false) => { const action = quit ? 'quit' : 'close'; const discard = !window.markdownVisionReader.hasUnsavedChanges() || await window.desktop.confirmDiscard(action); if (discard) window.__shutdownRequests.push(action); }; window.__desktopFixture.setScenario('keep-editing'); window.__markdownVisionDispatchMenuCommand('quit')`);
    await waitFor(window, 'window.__desktopFixture.calls.some(([name, action]) => name === "confirmDiscard" && action === "quit")', 'Quit unsaved-change prompt');
    assert.deepEqual(await evaluate(window, 'window.__shutdownRequests'), [], 'choosing Keep Editing cancels Quit');
    await evaluate(window, `window.__desktopFixture.setScenario('default'); window.__markdownVisionDispatchMenuCommand('close')`);
    await waitFor(window, 'window.__shutdownRequests.includes("close")', 'Close menu dispatch');
    await evaluate(window, 'window.__markdownVisionDispatchMenuCommand("quit")');
    await waitFor(window, 'window.__shutdownRequests.includes("quit")', 'Quit menu dispatch');

    await evaluate(window, "localStorage.removeItem('markdown-vision-preferences')");
    const linuxReading = { query: { testLinuxReadingDefaults: '1' } };
    const readingPreferences = () => evaluate(window, `({
      autoSize: document.querySelector('#autoFontSize').checked,
      autoWidth: document.querySelector('#autoReadingWidth').checked,
      size: parseFloat(getComputedStyle(document.querySelector('#markdownOutput')).fontSize)
    })`);
    await window.loadFile(indexFile, linuxReading);
    const freshLinux = await readingPreferences();
    assert.ok(freshLinux.autoSize && freshLinux.autoWidth, 'fresh Linux profiles start with both automatic options');
    assert.ok(freshLinux.size >= 15 && freshLinux.size <= 17, `automatic Linux body text uses the current default: ${freshLinux.size}px`);
    window.setContentSize(420, 400);
    await waitFor(window, 'innerWidth === 420', 'compact Linux reader');
    const compactLinux = await readingPreferences();
    assert.ok(compactLinux.size >= 15 && compactLinux.size < freshLinux.size, 'Linux text scales on compact windows');
    await evaluate(window, "window.__desktopFixture.resolvePreferences({ size: '18', width: '720', theme: 'light' })");
    await waitFor(window, `window.__desktopFixture.calls.some(([name, value]) => name === 'savePreferences'
      && value.size === 'auto' && value.width === 'auto' && value.theme === 'light' && value.readingDefaultsVersion === '1')`,
    'migration of the old Linux factory defaults');
    assert.deepEqual(await readingPreferences(), compactLinux);
    await window.loadFile(indexFile, linuxReading);
    await evaluate(window, "window.__desktopFixture.resolvePreferences({ size: '18', width: '720', readingDefaultsVersion: '1' })");
    await waitFor(window, "!document.querySelector('#autoFontSize').checked && !document.querySelector('#autoReadingWidth').checked",
      'explicit Linux choices after migration are preserved');
    assert.equal((await readingPreferences()).size, 18);
    await window.loadFile(indexFile, linuxReading);
    await evaluate(window, "window.__desktopFixture.resolvePreferences({ size: '21', width: '760' })");
    await waitFor(window, "document.querySelector('#fontSize').value === '21' && document.querySelector('#readingWidth').value === '760'",
      'older custom Linux sizes are preserved');
    await evaluate(window, "localStorage.removeItem('markdown-vision-preferences')");
    window.setContentSize(1000, 750);

    const torture = fs.readFileSync(path.join(sourceRoot, 'tests/fixtures/Markdown-total-torture-test.md'), 'utf8');
    const counterpart = await evaluate(window, `(async () => {
      const markdown = ${JSON.stringify(torture)}.trimEnd();
      await __act(window.markdownVisionReader.showDocument(markdown, 'torture.md'));
      await __act(document.querySelector('#editorToggle').click());
      await __act(document.querySelector('[data-view="split"]').click());
      const preview = document.querySelector('#editorPreview');
      preview.focus();
      const marked = [...preview.querySelectorAll('mark')].find(node => node.textContent === 'marked text').firstChild;
      window.getSelection().setBaseAndExtent(marked, 0, marked, marked.length);
      const result = window.__testCounterpart();
      await __act(document.querySelector('#editorToggle').click());
      return result;
    })()`);
    assert.equal(counterpart.match, 'marked text', 'selection maps to the inline HTML text in Markdown');
    assert.equal(counterpart.painted, true, 'the matching text is visible in the Markdown pane');
    assert.ok(Math.abs(counterpart.heights.mirror - counterpart.heights.native) <= 1,
      'highlight measurement matches the native textarea wrapping: ' + JSON.stringify(counterpart.heights));
    const selectionCases = await evaluate(window, `(async () => {
      const line = 'Alpha '.repeat(20) + 'omega';
      const markdown = line + '\\n\\nSecond paragraph has **bold text** and a [link](https://example.com).';
      await __act(window.markdownVisionReader.showDocument(markdown, 'selection.md'));
      await __act(document.querySelector('#editorToggle').click());
      await __act(document.querySelector('[data-view="split"]').click());
      const source = document.querySelector('#markdownSource');
      const preview = document.querySelector('#editorPreview');
      source.focus(); source.setSelectionRange(0, line.length);
      const long = window.__testCounterpart().visual;
      const bold = [...preview.querySelectorAll('strong')].find(n => n.textContent === 'bold text').firstChild;
      preview.focus(); window.getSelection().setBaseAndExtent(bold, 0, bold, bold.length);
      const formatted = window.__testCounterpart().match;
      const first = preview.querySelector('p').firstChild;
      const last = [...preview.querySelectorAll('p')].at(-1).lastChild;
      preview.focus(); window.getSelection().setBaseAndExtent(first, 0, last, last.length);
      const multiline = window.__testCounterpart().match;
      await __act(document.querySelector('[data-view="source"]').click());
      const switched = source.value.slice(source.selectionStart, source.selectionEnd);
      await __act(document.querySelector('#editorToggle').click());
      return {line, markdown, long, formatted, multiline, switched};
    })()`);
    assert.equal(selectionCases.long, selectionCases.line, 'long source selection maps to Visual');
    assert.equal(selectionCases.formatted, 'bold text', 'formatted Visual selection maps to Markdown');
    assert.equal(selectionCases.multiline, selectionCases.markdown, 'multiline Visual selection maps to Markdown');
    assert.equal(selectionCases.switched, selectionCases.markdown, 'switching to Markdown keeps the selection');
    safeLog('log', 'Checking localized interfaces.');
    await checkLocalizedInterface(window, indexFile);
    safeLog('log', 'Localized interface checks passed.');
    await window.loadFile(indexFile, { query: { previewLocale: 'en' } });
    await waitFor(window, 'window.markdownVisionReader && window.__desktopFixture.calls.some(([name]) => name === "getInitialDocument")', 'picture fixture initialization');
    await evaluate(window, `(__act(window.markdownVisionReader.showDocument('Place picture here.', 'pictures.md', 'picture-document', 'mvimage://localhost/picture-document/')));`);
    await click('#editorToggle');
    await evaluate(window, `(() => {
      const paragraph = document.querySelector('#editorPreview p');
      paragraph.focus();
      const range = document.createRange();
      range.selectNodeContents(paragraph);
      range.collapse(false);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
      document.querySelector('#pictureFile').click = () => {};
    })()`);
    assert.equal(await evaluate(window, 'document.querySelector("#insertPicture").disabled'), false, 'picture insertion enables at a visual caret');
    await click('#insertPicture');
    const choosePicture = async (name, color) => evaluate(window, `(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const context = canvas.getContext('2d');
      context.fillStyle = ${JSON.stringify(color)};
      context.fillRect(0, 0, 1, 1);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      const file = new File([blob], ${JSON.stringify(name)}, { type: 'image/png' });
      const transfer = new DataTransfer();
      transfer.items.add(file);
      const input = document.querySelector('#pictureFile');
      Object.defineProperty(input, 'files', { configurable: true, value: transfer.files });
      await __act(input.dispatchEvent(new Event('change', { bubbles: true })));
    })()`);
    await choosePicture('red-dot.png', '#c33');
    try {
      await waitFor(window, '/!\\[red-dot\\]\\(assets\\/mv-[0-9a-f-]+\\.png\\)/i.test(document.querySelector("#markdownSource").value)', 'managed picture insertion');
    } catch (error) {
      const state = await evaluate(window, `(() => ({
        source: document.querySelector('#markdownSource').value,
        preview: document.querySelector('#editorPreview').innerHTML.slice(0, 500),
        previewEditable: document.querySelector('#editorPreview').isContentEditable,
        pictureButtonDisabled: document.querySelector('#insertPicture').disabled,
        saveError: { hidden: document.querySelector('#editorSaveError').hidden, text: document.querySelector('#editorSaveError').textContent },
        calls: window.__desktopFixture.calls.filter(([name]) => ['stageImage','discardStagedImage'].includes(name))
      }))()`);
      throw new Error(`${error.message}: ${JSON.stringify(state)}`);
    }
    const insertedPicture = await evaluate(window, 'document.querySelector("#markdownSource").value');
    assert.match(insertedPicture, /!\[red-dot\]\(assets\/mv-[0-9a-f-]+\.png\)/i, 'inserted picture uses a managed relative asset path');
    const visualHistoryKey = async (value) => evaluate(window,
      `(__act(document.querySelector('#editorPreview').dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(value)}, ctrlKey: true, bubbles: true, cancelable: true }))))`);
    await visualHistoryKey('z');
    await waitFor(window, '!document.querySelector("#markdownSource").value.includes("assets/mv-")', 'picture undo');
    await visualHistoryKey('y');
    await waitFor(window, 'document.querySelector("#markdownSource").value.includes("assets/mv-")', 'picture redo');
    await click('#editorSaveAs');
    await waitFor(window, 'window.__desktopFixture.calls.some(([name, id, text, saveAs, references]) => name === "save" && saveAs && text.includes("assets/mv-") && references?.some(path => path === text.match(/assets\\/(mv-[0-9a-f-]+\\.png)/i)?.[1]))', 'Save As preserves referenced picture assets');

    await evaluate(window, '(__act(document.querySelector("#editorPreview img").click()))');
    await waitFor(window, 'document.querySelector("#visualEditDialog").open', 'picture edit dialog');
    await evaluate(window, `(() => { const dialog = document.querySelector('#visualEditDialog'); dialog.querySelector('select[name="operation"]').value = 'replace-image'; dialog.querySelector('form').requestSubmit(); })()`);
    await choosePicture('green-dot.png', '#3c3');
    await waitFor(window, '/!\\[red-dot\\]\\(assets\\/mv-[0-9a-f-]+\\.png\\)/i.test(document.querySelector("#markdownSource").value) && window.__desktopFixture.calls.filter(([name]) => name === "stageImage").length === 2', 'picture replacement');
    await evaluate(window, '(__act(document.querySelector("#editorPreview img").click()))');
    await waitFor(window, 'document.querySelector("#visualEditDialog").open', 'picture remove dialog');
    await evaluate(window, `(() => { const dialog = document.querySelector('#visualEditDialog'); dialog.querySelector('select[name="operation"]').value = 'remove'; dialog.querySelector('form').requestSubmit(); })()`);
    await waitFor(window, '!document.querySelector("#markdownSource").value.includes("assets/mv-")', 'picture removal');
    await visualHistoryKey('z');
    await waitFor(window, 'document.querySelector("#markdownSource").value.includes("assets/mv-")', 'picture removal undo');
    await visualHistoryKey('y');
    await waitFor(window, '!document.querySelector("#markdownSource").value.includes("assets/mv-")', 'picture removal redo');
    await window.loadFile(indexFile);
    await waitFor(window, 'window.markdownVisionReader && window.__desktopFixture.calls.some(([name]) => name === "getInitialDocument")', 'GFM renderer initialization');
    safeLog('log', 'Checking GFM editing and alerts.');
    await checkLargeMultilineTableCell(window);
    await checkSourceListIndentIsScoped(window);
    const complexListSegments = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      if (document.body.classList.contains('is-editing')) await __act(toggle.click());
      const original = '- **Pen strokes** ` + String.fromCharCode(96) + `stroke(nodes)` + String.fromCharCode(96) + `: Metafont-like Hermite\\n  path through points with precise controls.\\n- Another item';
      await __act(reader.showDocument(original, 'complex-list.md')); await __act(toggle.click());
      const preview = document.querySelector('#editorPreview');
      const fields = [...preview.querySelectorAll('[data-editable-list-link]')];
      const field = fields.find((item) => item.textContent.includes('Metafont-like Hermite'));
      const code = fields.find((item) => item.textContent === 'stroke(nodes)');
      if (code) { code.focus(); window.getSelection().collapse(code.firstChild, code.firstChild.length);
        await __act(document.execCommand('insertText', false, 'X')); }
      if (field) { field.focus(); window.getSelection().collapse(field.firstChild, field.firstChild.length);
        await __act(document.execCommand('insertText', false, ' curves')); }
      const result = { fields: fields.map((item) => item.textContent), source: document.querySelector('#markdownSource').value };
      await __act(toggle.click()); return result;
    })()`);
    assert.ok(complexListSegments.fields.some((field) => field.includes('Metafont-like Hermite curves')),
      'plain text beside inline code in a wrapped list item is editable: ' + JSON.stringify(complexListSegments));
    assert.ok(complexListSegments.source.includes('Metafont-like Hermite curves\n  path through points'),
      'editing the visible text preserves the list and its continuation line');
    assert.ok(complexListSegments.source.includes('`stroke(nodes)X`'),
      'inline code in a protected list can be edited without changing its delimiters');
    const protectedTextCases = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      const examples = [
        ['# Heading with [reference][id] and surrounding text\\n\\n[id]: https://example.com',
          'surrounding text', 'surrounding text updated'],
        ['> **Quoted label** and ` + String.fromCharCode(96) + `code` + String.fromCharCode(96) + ` followed by plain words\\n> continuation here',
          'followed by plain words', 'followed by plain words updated'],
      ];
      return __actEach('map', examples, async ([original, fragment, expected]) => {
        await __act(reader.showDocument(original, 'protected.md')); await __act(toggle.click());
        const preview = document.querySelector('#editorPreview');
        let field = [...preview.querySelectorAll('[data-editable-list-link]')]
          .find((node) => node.textContent.includes(fragment));
        let text = field?.firstChild;
        if (!field) {
          const walker = document.createTreeWalker(preview, NodeFilter.SHOW_TEXT);
          while (walker.nextNode()) if (walker.currentNode.data.includes(fragment)
            && walker.currentNode.parentElement.isContentEditable) { text = walker.currentNode; field = text.parentElement; break; }
        }
        if (field && text) {
          field.focus(); window.getSelection().collapse(text, text.data.indexOf(fragment) + fragment.length);
          await __act(document.execCommand('insertText', false, ' updated'));
        }
        const value = document.querySelector('#markdownSource').value;
        await __act(toggle.click());
        return { found: !!field, value, original, fragment, expected };
      });
    })()`);
    for (const item of protectedTextCases) {
      assert.equal(item.found, true, 'visible text in protected headings and quotes remains editable: ' + JSON.stringify(item));
      assert.equal(item.value, item.original.replace(item.fragment, item.expected),
        'editing protected text preserves surrounding Markdown');
    }
    const gfmFormatting = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      const source = document.querySelector('#markdownSource'), preview = document.querySelector('#editorPreview');
      await __act(reader.showDocument('alpha beta', 'gfm.md')); await __act(toggle.click());
      let text = preview.querySelector('p').firstChild;
      preview.focus(); window.getSelection().setBaseAndExtent(text, 0, text, 5);
      await __act(document.querySelector('[data-command="underline"]').click());
      text = preview.querySelector('p').lastChild;
      window.getSelection().setBaseAndExtent(text, 1, text, 5);
      await __act(document.querySelector('[data-command="subscript"]').click());
      const markdown = source.value;
      await __act(toggle.click()); await __act(reader.showDocument(markdown, 'gfm.md')); await __act(toggle.click());
      const underline = preview.querySelector('ins'), subscript = preview.querySelector('sub');
      return { markdown, underline: underline?.textContent, subscript: subscript?.textContent,
        editable: !!underline?.isContentEditable && !!subscript?.isContentEditable,
        protected: !!underline?.closest('.visual-protected-block') };
    })()`);
    assert.deepEqual(gfmFormatting, { markdown: '<ins>alpha</ins> <sub>beta</sub>', underline: 'alpha',
      subscript: 'beta', editable: true, protected: false }, 'GitHub HTML formatting survives reopening in Visual mode');
    const codeSelection = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      const source = document.querySelector('#markdownSource'), preview = document.querySelector('#editorPreview');
      const click = async (command) => await __act(document.querySelector('[data-command="' + command + '"]').click());
      const tick = String.fromCharCode(96);
      const open = async (text) => {
        if (document.body.classList.contains('is-editing')) await __act(toggle.click());
        await __act(reader.showDocument(text, 'selection.md')); await __act(toggle.click());
      };
      const type = async (data) => !(await __act(preview.dispatchEvent(new InputEvent('beforeinput',
        {inputType: 'insertText', data, cancelable: true, bubbles: true}))));
      (await open('before selected after\\n\\nLater paragraph'));
      let text = preview.querySelector('p').firstChild;
      preview.focus(); window.getSelection().setBaseAndExtent(text, 7, text, 15);
      (await click('codeblock'));
      const selected = source.value;
      const exited = !(await __act(preview.dispatchEvent(new KeyboardEvent('keydown',
        {key: 'Enter', ctrlKey: true, cancelable: true, bubbles: true}))));
      await __act(document.execCommand('insertText', false, 'New prose'));
      const afterCode = source.value;
      (await open('start end'));
      text = preview.querySelector('p').firstChild;
      preview.focus(); window.getSelection().collapse(text, 6);
      (await click('code')); const typedCode = (await type('value')); (await click('code')); const typedPlain = (await type(' plain '));
      const inline = source.value;
      (await open('start end'));
      text = preview.querySelector('p').firstChild;
      preview.focus(); window.getSelection().collapse(text, 6);
      (await click('highlight')); const typedMark = (await type('mark')); (await click('highlight')); const typedUnmarked = (await type(' plain '));
      const highlighted = source.value;
      (await open('\\nLater paragraph'));
      await __act(document.querySelector('.editor-views [data-view="source"]').click());
      source.focus(); source.setSelectionRange(0, 0);
      (await click('codeblock')); await __act(document.execCommand('insertText', false, 'body'));
      const markdownFence = source.value;
      await __act(document.querySelector('.editor-views [data-view="visual"]').click());
      return {selected, exited, afterCode, typedCode, typedPlain, inline, typedMark, typedUnmarked,
        highlighted, markdownFence, fence: tick.repeat(3)};
    })()`);
    const codeExitOnNewLine = await evaluate(window, `(async () => {
      const toggle = document.querySelector('#editorToggle'), preview = document.querySelector('#editorPreview');
      if (document.body.classList.contains('is-editing')) await __act(toggle.click());
      await __act(window.markdownVisionReader.showDocument('Start', 'new-code.md')); await __act(toggle.click());
      preview.focus();
      const paragraph = preview.querySelector('p');
      window.getSelection().collapse(paragraph.firstChild, 5);
      const button = document.querySelector('[data-command="codeblock"]');
      await __act(button.click());
      await __act(document.execCommand('insertText', false, 'const x = 1;'));
      await __act(document.execCommand('insertLineBreak'));
      await __act(button.click());
      await __act(document.execCommand('insertText', false, 'ordinary text'));
      return document.querySelector('#markdownSource').value;
    })()`);
    assert.equal(codeExitOnNewLine, '```\nStartconst x = 1;\n```\n\nordinary text',
      'turning off a code block on a new line preserves code and starts ordinary text');
    const fence = codeSelection.fence;
    assert.equal(codeSelection.selected, 'before\n\n' + fence + '\nselected\n' + fence + '\n\nafter\n\nLater paragraph');
    assert.equal(codeSelection.exited, true);
    assert.equal(codeSelection.afterCode.replace(/\n{2,}/g, '\n\n'),
      'before\n\n' + fence + '\nselected\n' + fence + '\n\nNew prose\n\nafter\n\nLater paragraph');
    assert.deepEqual([codeSelection.typedCode, codeSelection.typedPlain, codeSelection.inline], [true, true, 'start `value` plain end']);
    assert.deepEqual([codeSelection.typedMark, codeSelection.typedUnmarked, codeSelection.highlighted],
      [true, true, 'start <mark>mark</mark> plain end']);
    assert.equal(codeSelection.markdownFence, fence + '\nbody\n' + fence + '\nLater paragraph');
    const sourceInlineBounds = await evaluate(window, `(async () => {
      const toggle = document.querySelector('#editorToggle');
      if (document.body.classList.contains('is-editing')) await __act(toggle.click());
      await __act(window.markdownVisionReader.showDocument('**keep before**\\n**first**\\n__second__\\n**keep after**', 'source-inline-bounds.md'));
      await __act(toggle.click());
      await __act(document.querySelector('.editor-views [data-view="source"]').click());
      const source = document.querySelector('#markdownSource');
      const first = source.value.indexOf('first');
      const second = source.value.indexOf('second');
      source.focus();
      source.setSelectionRange(first + 1, second + 3);
      await __act(document.querySelector('[data-command="bold"]').click());
      const changed = source.value;
      await __act(document.querySelector('.editor-views [data-view="visual"]').click());
      await __act(toggle.click());
      return changed;
    })()`);
    assert.equal(sourceInlineBounds, '**keep before**\nfirst\nsecond\n**keep after**',
      'source inline toggle expands both selected boundary markers and preserves other lines');
    const sourceFenceContext = await evaluate(window, `(async () => {
      const toggle = document.querySelector('#editorToggle');
      await __act(window.markdownVisionReader.showDocument('Before\\n\\n~~~js\\nfirst\\nsecond\\n~~~\\n\\nLater\\n\\n~~~\\nuntouched\\n~~~', 'source-fence-context.md'));
      await __act(toggle.click());
      await __act(document.querySelector('.editor-views [data-view="source"]').click());
      const source = document.querySelector('#markdownSource');
      const caret = source.value.indexOf('second') + 2;
      source.focus(); source.setSelectionRange(caret, caret);
      await __act(document.querySelector('[data-command="codeblock"]').click());
      const changed = source.value;
      await __act(document.querySelector('.editor-views [data-view="visual"]').click());
      await __act(toggle.click());
      return changed;
    })()`);
    assert.equal(sourceFenceContext, 'Before\n\nfirst\nsecond\n\nLater\n\n~~~\nuntouched\n~~~',
      'source fence toggle finds both delimiters around the caret and preserves later fences');
    const largeSourceFenceToggle = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      if (document.body.classList.contains('is-editing')) await __act(toggle.click());
      const plain = 'plain-' + 'P'.repeat(70 * 1024);
      await __act(reader.showDocument(plain, 'large-source-fence.md')); await __act(toggle.click());
      await __act(document.querySelector('.editor-views [data-view="source"]').click());
      const source = document.querySelector('#markdownSource');
      window.__originalStringSplit = String.prototype.split;
      window.__fullCodeSplitCalls = 0;
      String.prototype.split = function(separator, ...args) {
        const value = String(this);
        if (separator === '\\n' && value.length > 65536 && value.startsWith('plain-') && value.endsWith('P')) {
          window.__fullCodeSplitCalls += 1;
        }
        return window.__originalStringSplit.call(this, separator, ...args);
      };
      source.focus(); source.setSelectionRange(0, source.value.length);
      const button = document.querySelector('[data-command="codeblock"]');
      await __act(button.click());
      const fence = String.fromCharCode(96).repeat(3);
      const wrapped = source.value.startsWith(fence + '\\nplain-') && source.value.endsWith('\\n' + fence)
        && source.value.length === plain.length + 8;
      source.setSelectionRange(0, source.value.length);
      await __act(button.click());
      const unwrapped = source.value === plain;
      const splitCalls = window.__fullCodeSplitCalls;
      String.prototype.split = window.__originalStringSplit;
      delete window.__originalStringSplit;
      await __act(document.querySelector('.editor-views [data-view="visual"]').click());
      await __act(toggle.click());
      return { wrapped, unwrapped, splitCalls };
    })()`);
    assert.deepEqual(largeSourceFenceToggle, { wrapped: true, unwrapped: true, splitCalls: 0 },
      'source fence wrap and unwrap preserve a long line without splitting the selection into arrays');
    await checkLargeSourceQuoteToggle(window);
    const inlineFormatting = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      const preview = document.querySelector('#editorPreview');
      const all = [['bold', 'strong'], ['italic', 'em'], ['strike', 'del'], ['underline', 'ins'],
        ['highlight', 'mark'], ['subscript', 'sub'], ['superscript', 'sup'], ['spoiler', '.markdown-spoiler'], ['code', 'code']];
      const type = async (data) => !(await __act(preview.dispatchEvent(new InputEvent('beforeinput',
        { inputType: 'insertText', data, cancelable: true, bubbles: true }))));
      return (await __actEach('map', all, async ([command, selector]) => {
        if (document.body.classList.contains('is-editing')) await __act(toggle.click());
        await __act(reader.showDocument('before selected after', 'inline-scope.md')); await __act(toggle.click());
        const button = document.querySelector('[data-command="' + command + '"]');
        preview.focus();
        const text = preview.querySelector('p').firstChild;
        const selection = window.getSelection();
        selection.setBaseAndExtent(text, 7, text, 15);
        await __act(button.click());
        const selected = preview.querySelector(selector)?.textContent;
        const afterSelection = preview.querySelector('p').textContent;
        await __act(button.click());
        const removed = !preview.querySelector(selector);
        const plain = preview.querySelector('p').firstChild;
        selection.collapse(plain, 6);
        await __act(button.click()); const on = (await type('one')) && (await type('two'));
        await __act(button.click()); const off = (await type(' plain'));
        return { command, selected, afterSelection, removed, on, off, typed: preview.querySelector(selector)?.textContent,
          paragraph: preview.querySelector('p').textContent };
      }));
    })()`);
    for (const { command, ...actual } of inlineFormatting) {
      assert.deepEqual(actual, { selected: 'selected', afterSelection: 'before selected after',
        removed: true, on: true, off: true, typed: 'onetwo', paragraph: 'beforeonetwo plain selected after' },
      `${command}: selected text and next typed text are formatted without changing surrounding text`);
    }
    await evaluate(window, `(async () => {
      const toggle = document.querySelector('#editorToggle');
      if (document.body.classList.contains('is-editing')) await __act(toggle.click());
      await __act(window.markdownVisionReader.showDocument('start end', 'native-code-typing.md')); await __act(toggle.click());
      const preview = document.querySelector('#editorPreview'), text = preview.querySelector('p').firstChild;
      preview.focus(); window.getSelection().collapse(text, 6);
      await __act(document.querySelector('[data-command="code"]').click());
    })()`);
    window.webContents.debugger.attach('1.3');
    try {
      await window.webContents.debugger.sendCommand('Input.insertText', { text: 'first' });
      await window.webContents.debugger.sendCommand('Input.insertText', { text: 'second' });
      await evaluate(window, `(__act(document.querySelector('[data-command="code"]').click()))`);
      await window.webContents.debugger.sendCommand('Input.insertText', { text: ' plain ' });
      assert.equal(await evaluate(window, 'document.querySelector("#markdownSource").value'), 'start `firstsecond` plain end',
        'native browser input follows the inline code typing state across multiple edits');
    } finally {
      window.webContents.debugger.detach();
    }
    const blockFormatting = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      const preview = document.querySelector('#editorPreview');
      const source = document.querySelector('#markdownSource');
      return (await __actEach('map', ['heading', 'quote', 'list', 'ordered', 'task'], async (command) => {
        await __act(toggle.click()); await __act(reader.showDocument('Before\\n\\nSelected\\n\\nAfter', 'block-scope.md')); await __act(toggle.click());
        const [before, selected, after] = preview.querySelectorAll('p');
        preview.focus(); window.getSelection().setBaseAndExtent(selected.firstChild, 0, after.firstChild, 0);
        await __act(document.querySelector('[data-command="' + command + '"]').click());
        return { command, markdown: source.value, before: preview.firstElementChild.textContent,
          after: preview.lastElementChild.textContent };
      }));
    })()`);
    for (const [index, prefix] of ['# ', '> ', '- ', '1. ', '- [ ] '].entries()) {
      assert.equal(blockFormatting[index].markdown, 'Before\n\n' + prefix + 'Selected\n\nAfter',
        `${blockFormatting[index].command}: the selection endpoint leaves the adjacent paragraph alone`);
      assert.equal(blockFormatting[index].before, 'Before');
      assert.equal(blockFormatting[index].after, 'After');
    }
    const visualTaskFormatting = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      const source = document.querySelector('#markdownSource'), preview = document.querySelector('#editorPreview');
      const taskButton = document.querySelector('[data-command="task"]');
      if (document.body.classList.contains('is-editing')) await __act(toggle.click());
      await __act(reader.showDocument('alpha beta', 'visual-task.md')); await __act(toggle.click());
      const paragraphText = preview.querySelector('p').firstChild;
      preview.focus(); window.getSelection().setBaseAndExtent(paragraphText, 0, paragraphText, 5);
      const initiallyEnabled = !taskButton.disabled;
      await __act(taskButton.click());
      const paragraphMarkdown = source.value;
      const paragraphPressed = taskButton.getAttribute('aria-pressed');
      await __act(preview.querySelector('input[type="checkbox"]')?.click());
      const checkedMarkdown = source.value;
      await __act(toggle.click()); await __act(reader.showDocument('- first item\\n- second item', 'visual-task-list.md')); await __act(toggle.click());
      const items = [...preview.querySelectorAll('li')];
      const textNode = (item) => [...item.childNodes].find((node) => node.nodeType === Node.TEXT_NODE && node.data.trim())
        || item.querySelector('p')?.firstChild;
      const first = textNode(items[0]), last = textNode(items[1]);
      preview.focus(); window.getSelection().setBaseAndExtent(first, 0, last, last.length);
      await __act(taskButton.click());
      return { initiallyEnabled, paragraphMarkdown, paragraphPressed, checkedMarkdown, listMarkdown: source.value };
    })()`);
    assert.deepEqual(visualTaskFormatting, { initiallyEnabled: true, paragraphMarkdown: '- [ ] alpha beta',
      paragraphPressed: 'true', checkedMarkdown: '- [x] alpha beta', listMarkdown: '- [ ] first item\n- [ ] second item' },
    'Visual mode task-list formatting converts paragraphs and list items and preserves checked state');
    const taskNesting = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      const source = document.querySelector('#markdownSource'), preview = document.querySelector('#editorPreview');
      const original = '- [ ] Parent\\n- [x] Moving task\\n  - [x] Child task\\n- [ ] Last task';
      const tab = async (target, shiftKey = false) => !(await __act(target.dispatchEvent(new KeyboardEvent('keydown',
        { key: 'Tab', shiftKey, bubbles: true, cancelable: true }))));
      await __act(toggle.click()); await __act(reader.showDocument(original, 'nesting.md')); await __act(toggle.click());
      const field = [...preview.querySelectorAll('[data-editable-list-link]')]
        .find((item) => item.textContent === 'Moving task');
      field.focus(); window.getSelection().collapse(field.firstChild, 3);
      const visualHandled = (await tab(field));
      const nested = source.value;
      const focused = document.activeElement.textContent;
      const visualOutdentHandled = (await tab(document.activeElement, true));
      const visualRoundTrip = source.value;
      const checkboxHandlesTab = (await tab(preview.querySelector('input[type="checkbox"]')));
      await __act(toggle.click()); await __act(reader.showDocument('- [ ] Parent\\n  - [x] First child\\n    - [x] Grandchild\\n  - [ ] Second child\\n- [ ] Last task',
        'nesting.md')); await __act(toggle.click());
      await __act(document.querySelector('.editor-views [data-view="source"]').click());
      const caret = source.value.indexOf('First child') + 3;
      source.focus(); source.setSelectionRange(caret, caret);
      const sourceHandled = (await tab(source, true));
      const promoted = source.value;
      const caretPreserved = source.selectionStart === source.value.indexOf('First child') + 3;
      await __act(toggle.click()); await __act(reader.showDocument('1. [ ] Parent\\n2. [x] Ordered task', 'ordered-task.md')); await __act(toggle.click());
      await __act(document.querySelector('.editor-views [data-view="source"]').click());
      source.focus(); source.setSelectionRange(source.value.length, source.value.length);
      const numberedHandled = (await tab(source));
      const numbered = source.value;
      await __act(document.querySelector('.editor-views [data-view="visual"]').click());
      return { visualHandled, nested, focused, visualOutdentHandled, visualRoundTrip, original,
        checkboxHandlesTab, sourceHandled, promoted, caretPreserved, numberedHandled, numbered };
    })()`);
    assert.deepEqual(taskNesting, {
      visualHandled: true, nested: '- [ ] Parent\n  - [x] Moving task\n    - [x] Child task\n- [ ] Last task',
      focused: 'Moving task', visualOutdentHandled: true, visualRoundTrip: taskNesting.original,
      original: '- [ ] Parent\n- [x] Moving task\n  - [x] Child task\n- [ ] Last task',
      checkboxHandlesTab: false, sourceHandled: true,
      promoted: '- [ ] Parent\n  - [ ] Second child\n- [x] First child\n  - [x] Grandchild\n- [ ] Last task',
      caretPreserved: true, numberedHandled: true, numbered: '1. [ ] Parent\n   1. [x] Ordered task'
    }, 'Task-list shortcuts move subtrees, preserve checked states and keep Tab available on checkboxes');
    const quotedTasks = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      await __act(toggle.click()); await __act(reader.showDocument('> - [x] first\\n>   - [ ] second\\n> - [ ] third', 'tasks.md')); await __act(toggle.click());
      const boxes = [...document.querySelectorAll('#editorPreview input[type="checkbox"]')];
      const enabled = boxes.map((box) => !box.disabled);
      await __act(boxes[1].click());
      return { enabled, source: document.querySelector('#markdownSource').value,
        checked: [...document.querySelectorAll('#editorPreview input[type="checkbox"]')].map((box) => box.checked) };
    })()`);
    assert.deepEqual(quotedTasks, { enabled: [true, true, true], source: '> - [x] first\n>   - [x] second\n> - [ ] third',
      checked: [true, true, false] }, 'nested quoted tasks update only the selected Markdown checkbox');
    const gfmRoundTrips = await evaluate(window, `(async () => {
      const examples = ['~~strike~~ and ~more~', '- [ ] todo\\n- [x] done', '> - [x] quoted task',
        '| a | b |\\n| :--- | ---: |\\n| a \\\\| b | **bold** |', '[link](mailto:a@example.com)',
        '[relative](../path.md)', '[reference][label]\\n\\n[label]: https://example.com',
        '\x60\x60\x60js\\nconst x = 1;\\n\x60\x60\x60',
        '<details><summary>Title</summary>\\n\\nText\\n\\n</details>',
        'Use <ins>underlined</ins> and <sub>lower</sub>.', 'www.example.notarealtld and x@y.example',
        'A footnote[^1].\\n\\n[^1]: The note.', '> [!NOTE]\\n> A **useful** note.'];
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      const preview = document.querySelector('#editorPreview'), source = document.querySelector('#markdownSource');
      return (await __actEach('flatMap', examples, async (markdown) => {
        if (toggle.getAttribute('aria-pressed') === 'true') await __act(toggle.click());
        await __act(reader.showDocument(markdown + '\\n\\ncanary', 'roundtrip.md')); await __act(toggle.click());
        // The view may take longer than __act waits; one that never shows the paragraph fails.
        const find = () => [...preview.querySelectorAll('p')].find((node) => node.textContent === 'canary' && node.isContentEditable);
        for (let tries = 0; !find() && tries < 100; tries += 1) await new Promise((resolve) => setTimeout(resolve, 50));
        const paragraph = find();
        if (!paragraph) return [{ markdown, error: 'Could not edit the following paragraph', view: preview.innerHTML.slice(0, 600) }];
        paragraph.focus(); const text = paragraph.firstChild;
        window.getSelection().setBaseAndExtent(text, text.length, text, text.length);
        await __act(document.execCommand('insertText', false, '!'));
        return source.value === markdown + '\\n\\ncanary!' ? [] : [{ markdown, actual: source.value }];
      }));
    })()`);
    assert.deepEqual(gfmRoundTrips, [], 'editing adjacent text preserves representative GFM Markdown');
    const githubAlert = await evaluate(window, `(() => {
      const reader = window.markdownVisionReader, html = reader.render('> [!WARNING]\\n> **Careful** with this.');
      const container = document.createElement('div'); container.innerHTML = html;
      return { type: container.querySelector('blockquote')?.className,
        title: container.querySelector('.markdown-alert-title')?.textContent,
        content: container.querySelector('blockquote')?.textContent };
    })()`);
    assert.equal(githubAlert.type, 'markdown-alert markdown-alert-warning');
    assert.equal(githubAlert.title, 'Warning');
    assert.match(githubAlert.content, /Careful with this\./);
    const insertAlerts = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      const preview = document.querySelector('#editorPreview'), source = document.querySelector('#markdownSource');
      if (toggle.getAttribute('aria-pressed') === 'true') await __act(toggle.click());
      await __act(reader.showDocument('alpha\\n\\nbeta', 'alerts.md')); await __act(toggle.click());
      const text = preview.querySelector('p').firstChild;
      preview.focus(); window.getSelection().setBaseAndExtent(text, 0, text, 5);
      await __act(document.querySelector('[data-command="alert"]').click());
      const dialog = document.querySelector('#visualEditDialog');
      const opened = dialog.open;
      dialog.querySelector('[name="operation"]').value = 'WARNING';
      dialog.querySelector('form').requestSubmit();
      const visual = source.value, title = preview.querySelector('.markdown-alert-title')?.textContent;
      await __act(preview.dispatchEvent(new KeyboardEvent('keydown', {key: 'z', ctrlKey: true, bubbles: true, cancelable: true})));
      const undo = source.value;
      await __act(toggle.click()); await __act(reader.showDocument('one\\ntwo\\nthree', 'alerts.md')); await __act(toggle.click());
      await __act(document.querySelector('[data-view="source"]').click()); source.focus(); source.setSelectionRange(4, 7);
      await __act(document.querySelector('[data-command="alert"]').click());
      dialog.querySelector('[name="operation"]').value = 'TIP'; dialog.querySelector('form').requestSubmit();
      const sourceResult = source.value;
      source.value = '\\ntext'; (await __act(source.dispatchEvent(new Event('input', {bubbles: true}))));
      source.focus(); source.setSelectionRange(0, 0); await __act(document.querySelector('[data-command="alert"]').click());
      dialog.querySelector('form').requestSubmit();
      return {opened, visual, title, undo, source: sourceResult, leadingBlank: source.value};
    })()`);
    assert.deepEqual(insertAlerts, { opened: true, visual: '> [!WARNING]\n> alpha\n\nbeta', title: 'Warning',
      undo: 'alpha\n\nbeta', source: 'one\n\n> [!TIP]\n> two\n\nthree', leadingBlank: '> [!NOTE]\n> \n\ntext' },
    'alert command preserves selected text, boundaries, and Visual undo');
    assertVisualPasteHistory(await runVisualPasteHistory());
    assertStoreOpenWhileEditing(await runStoreOpenWhileEditing());
    assertStoreOpenWhileEditing(await runStoreOpenWhileEditing(true));
    assertStoreOpenWhileEditing(await runStoreOpenWhileEditing(false, true));
    const emptyAlert = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      const preview = document.querySelector('#editorPreview'), source = document.querySelector('#markdownSource');
      if (document.body.classList.contains('is-editing')) await __act(toggle.click());
      await __act(reader.showDocument('', 'empty-alert.md')); await __act(toggle.click());
      if (!document.body.classList.contains('is-editing')) throw new Error('Empty alert test did not enter Edit mode');
      await __act(document.querySelector('[data-view="visual"]').click());
      if (document.querySelector('#editorPanes').dataset.view !== 'visual') throw new Error('Empty alert test did not activate Visual mode');
      preview.focus();
      const range = document.createRange(), selection = window.getSelection();
      range.selectNodeContents(preview); range.collapse(true); selection.removeAllRanges(); selection.addRange(range);
      await __act(document.querySelector('[data-command="alert"]').click());
      const dialog = document.querySelector('#visualEditDialog'), opened = dialog.open;
      dialog.querySelector('form').requestSubmit();
      const focused = document.activeElement.matches('.markdown-alert [data-editable-list-link]');
      const activeBeforeType = { tagName: document.activeElement?.tagName, id: document.activeElement?.id,
        className: document.activeElement?.className, text: document.activeElement?.textContent?.slice(0, 80) };
      await __act(document.execCommand('insertText', false, 'hello'));
      return { opened, focused, activeBeforeType, source: source.value,
        view: document.querySelector('#editorPanes').dataset.view,
        alertHtml: preview.querySelector('.markdown-alert')?.outerHTML };
    })()`);
    assert.deepEqual({ opened: emptyAlert.opened, focused: emptyAlert.focused, source: emptyAlert.source },
      { opened: true, focused: true, source: '> [!NOTE]\n> hello' },
      `a new alert in an empty document can be typed into in Visual mode; state=${JSON.stringify(emptyAlert)}`);
    const alertTask = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      await __act(toggle.click()); await __act(reader.showDocument('> [!TIP]\\n> - [ ] task', 'alert-task.md')); await __act(toggle.click());
      const checkbox = document.querySelector('#editorPreview .markdown-alert input[type="checkbox"]');
      const enabled = !!checkbox && !checkbox.disabled;
      await __act(checkbox?.click());
      return { enabled, source: document.querySelector('#markdownSource').value };
    })()`);
    assert.deepEqual(alertTask, { enabled: true, source: '> [!TIP]\n> - [x] task' },
      'tasks inside an alert remain editable in Visual mode');
    const codeBlankLines = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      const preview = document.querySelector('#editorPreview'), source = document.querySelector('#markdownSource');
      if (toggle.getAttribute('aria-pressed') === 'true') await __act(toggle.click());
      await __act(reader.showDocument('\x60\x60\x60\\nA\\n\\n\\n\x60\x60\x60', 'code-lines.md'));
      const pre = document.querySelector('#markdownOutput pre'), rendered = pre.querySelector('code').textContent;
      const descriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard'); let copied;
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { copied = text; } } });
      await __act(pre.querySelector('.code-copy-button').click()); await new Promise((resolve) => setTimeout(resolve, 0));
      if (descriptor) Object.defineProperty(navigator, 'clipboard', descriptor); else delete navigator.clipboard;
      await __act(toggle.click()); const code = preview.querySelector('pre code'), text = code.firstChild;
      code.focus(); window.getSelection().setBaseAndExtent(text, 1, text, 1); await __act(document.execCommand('insertText', false, '!'));
      return { rendered, copied, edited: source.value };
    })()`);
    assert.deepEqual(codeBlankLines, { rendered: 'A\n\n\n', copied: 'A\n\n', edited: '```\nA!\n\n\n```' },
      'fenced code retains blank lines when displayed, copied, and edited without toolbar text entering the document');
    const codeLineEndings = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      const preview = document.querySelector('#editorPreview'), source = document.querySelector('#markdownSource');
      if (toggle.getAttribute('aria-pressed') === 'true') await __act(toggle.click());
      const original = '~~~js  \\r\\nalpha\\r\\n~~~ \\t\\r\\n';
      await __act(reader.showDocument(original, 'code-line-endings.md')); await __act(toggle.click());
      const field = preview.querySelector('.visual-code-editor');
      const initial = field.value;
      await __act(field.dispatchEvent(new Event('input', { bubbles: true })));
      const untouched = source.value;
      field.value = 'alpha!\\n~~~\\nomega';
      await __act(field.dispatchEvent(new Event('input', { bubbles: true })));
      return { initial, untouched, edited: source.value };
    })()`);
    assert.deepEqual(codeLineEndings, {
      initial: 'alpha',
      untouched: '~~~js  \nalpha\n~~~ \t\n',
      edited: '~~~~js  \nalpha!\n~~~\nomega\n~~~~ \t\n',
    }, 'Visual code edits preserve normalized source on no-op sync, widen embedded fences, and retain terminal line endings');
    const indentedCodeEdit = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
      const preview = document.querySelector('#editorPreview'), source = document.querySelector('#markdownSource');
      if (toggle.getAttribute('aria-pressed') === 'true') await __act(toggle.click());
      const original = '    alpha\\n\\tbeta\\n\\n    gamma\\n';
      await __act(reader.showDocument(original, 'indented-code-edit.md')); await __act(toggle.click());
      const field = preview.querySelector('.visual-code-editor');
      const initial = field.value;
      await __act(field.dispatchEvent(new Event('input', { bubbles: true })));
      const untouched = source.value;
      field.value = 'alpha!\\nnew\\nbeta\\n\\ngamma';
      await __act(field.dispatchEvent(new Event('input', { bubbles: true })));
      return { initial, untouched, edited: source.value };
    })()`);
    assert.deepEqual(indentedCodeEdit, {
      initial: 'alpha\nbeta\n\ngamma',
      untouched: '    alpha\n\tbeta\n\n    gamma\n',
      edited: '    alpha!\n    new\n\tbeta\n\n    gamma\n',
    }, 'indented code sync avoids rewriting unchanged blocks and inserts lines without array-based line reconstruction');
    safeLog('log', 'Checking large-document GFM rendering.');
    await evaluate(window, `(async () => {
      const toggle = document.querySelector('#editorToggle');
      if (document.body.classList.contains('is-editing')) await __act(toggle.click());
      await __act(window.markdownVisionReader.showDocument('alpha beta\\n\\n~~~\\n' + 'word '.repeat(200001) + '\\n~~~', 'word-count-scale.md'));
      await __act(toggle.click());
      await __act(document.querySelector('.editor-views [data-view="source"]').click());
      const field = document.querySelector('#markdownSource');
      field.focus();
      field.setSelectionRange(2, 2);
      window.__countsDuringInput = [];
      field.addEventListener('input', () => {
        window.__countsDuringInput.push(document.querySelector('#editorStats').textContent.replace(/[^0-9]/g, ''));
      }, { once: true });
    })()`);
    await waitFor(window, 'document.querySelector("#editorStats").textContent.replace(/[^0-9]/g, "") === "200005"',
      'large document initial word count', 15000);
    window.webContents.debugger.attach('1.3');
    try {
      await window.webContents.debugger.sendCommand('Input.insertText', { text: ' ' });
      assert.deepEqual(await evaluate(window, 'window.__countsDuringInput'), ['200006'],
        'inserting a space updates the large-document word count during the input event');
      await evaluate(window, 'document.querySelector("#markdownSource").addEventListener("input", () => window.__countsDuringInput.push(document.querySelector("#editorStats").textContent.replace(/[^0-9]/g, "")), { once: true })');
      await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent',
        { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
      await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent',
        { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
      assert.deepEqual(await evaluate(window, 'window.__countsDuringInput'), ['200006', '200005'],
        'backspace merges words and updates the count during the input event');
    } finally {
      window.webContents.debugger.detach();
    }
    await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader;
      const toggle = document.querySelector('#editorToggle');
      if (document.body.classList.contains('is-editing')) await __act(toggle.click());
      await __act(reader.showDocument('short', 'word-count-long.md'));
      await __act(toggle.click());
      await __act(document.querySelector('.editor-views [data-view="source"]').click());
      const field = document.querySelector('#markdownSource');
      window.__longWordExpected = reader.interfaceText('Approximate word count: {count}', { count: 1 });
      field.value = '日'.repeat(1_100_000);
      await __act(field.dispatchEvent(new Event('input', { bubbles: true })));
    })()`);
    await waitFor(window, 'document.querySelector("#editorStats").textContent === window.__longWordExpected',
      'bounded word counting for an oversized no-space run', 15000);
    await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader;
      const toggle = document.querySelector('#editorToggle');
      if (document.body.classList.contains('is-editing')) await __act(toggle.click());
      await __act(reader.showDocument('short', 'word-count-dense.md'));
      await __act(toggle.click());
      await __act(document.querySelector('.editor-views [data-view="source"]').click());
      const field = document.querySelector('#markdownSource');
      window.__denseWordExpected = reader.wordCountLabel(100_000);
      field.value = 'a '.repeat(100_000);
      await __act(field.dispatchEvent(new Event('input', { bubbles: true })));
    })()`);
    await waitFor(window, 'document.querySelector("#editorStats").textContent === window.__denseWordExpected',
      'yielding word counts for many short runs', 15000);
    const pagedRender = await evaluate(window, `new Promise(async (resolve, reject) => {
      const reader = window.markdownVisionReader;
      if (document.body.classList.contains('is-editing')) await __act(document.querySelector('#editorToggle').click());
      const OriginalWorker = window.Worker;
      const protocols = { stream: 0, legacy: 0 };
      window.Worker = new Proxy(OriginalWorker, {
        construct(target, args, newTarget) {
          const worker = Reflect.construct(target, args, newTarget);
          const postMessage = worker.postMessage.bind(worker);
          worker.postMessage = (message, ...rest) => {
            if (message.type === 'stream-start') protocols.stream++;
            if (message.type === 'start') protocols.legacy++;
            return postMessage(message, ...rest);
          };
          return worker;
        },
      });
      const source = ('x'.repeat(1024) + '\\n\\n').repeat(1100) + '# End\\n';
      const progress = [];
      const partialSearch = [];
      document.querySelector('#searchInput').value = 'End';
      const recordProgress = () => progress.push(document.querySelector('#documentOpenProgress').value);
      const recordPartialSearch = () => partialSearch.push({ text: document.querySelector('#searchCount').textContent,
        aria: document.querySelector('#searchCount').getAttribute('aria-label') });
      document.addEventListener('markdownvision:largedocumentbatch', recordProgress);
      document.addEventListener('markdownvision:largedocumentbatch', recordPartialSearch);
      const timer = setTimeout(() => reject(new Error('Paged render timed out')), 20000);
      document.addEventListener('markdownvision:largedocumentrendered', () => {
        clearTimeout(timer);
        recordProgress();
        document.removeEventListener('markdownvision:largedocumentbatch', recordProgress);
        document.removeEventListener('markdownvision:largedocumentbatch', recordPartialSearch);
        window.Worker = OriginalWorker;
        const sections = [...document.querySelectorAll('#markdownOutput .large-markdown-section')];
        const firstEstimatedHeight = Number(/([0-9.]+)px/.exec(sections[0]?.style.containIntrinsicSize || '')?.[1]);
        resolve({ protocols, progress, partialSearch, sections: sections.length,
          firstStart: Number(sections[0]?.dataset.sourceStart), lastEnd: Number(sections.at(-1)?.dataset.sourceEnd),
          firstEstimatedHeight,
          firstActualHeight: sections[0]?.getBoundingClientRect().height,
          paragraphs: document.querySelectorAll('#markdownOutput .large-markdown-section p').length,
          firstTextLength: document.querySelector('#markdownOutput .large-markdown-section p')?.textContent.length,
          heading: document.querySelector('#markdownOutput h1')?.textContent });
      }, { once: true });
      await __act(reader.showDocument(source, 'paged-prose.md'));
    })`);
    assert.equal(pagedRender.protocols.stream, 1, 'large prose without document-wide references renders in one pass');
    assert.equal(pagedRender.protocols.legacy, 0, 'bounded prose stays on the page renderer without falling back');
    assert.ok(pagedRender.progress.length > 1
      && pagedRender.progress.every((value, index, values) => value >= 0 && value <= 1 && (!index || value >= values[index - 1]))
      && pagedRender.progress.at(-1) === 1,
    'single-pass loading progress is monotonic and reaches 100 percent');
    await waitFor(window, 'searchMatchCount === 1 && !document.querySelector("#searchCount").textContent.endsWith("…")',
      'Find refreshes to the exact result count after rendering completes', 10000);
    assert.ok(pagedRender.sections > 1, 'the app emits multiple bounded DOM sections');
    assert.equal(pagedRender.firstStart, 0);
    assert.equal(pagedRender.lastEnd, 1100 * (1024 + 2) + 6);
    assert.ok(pagedRender.paragraphs > 0 && pagedRender.paragraphs <= 1100, 'only pages near the viewport hold their content');
    assert.equal(pagedRender.firstTextLength, 1024);
    assert.equal(pagedRender.heading, 'End');
    await evaluate(window, `(async () => { const search = document.querySelector('#searchInput'); search.value = ''; (await __act(search.dispatchEvent(new Event('input', { bubbles: true })))); })()`);
    const sectionHeightRatio = Math.max(
      pagedRender.firstEstimatedHeight / pagedRender.firstActualHeight,
      pagedRender.firstActualHeight / pagedRender.firstEstimatedHeight,
    );
    assert.ok(sectionHeightRatio < 2,
      `off-screen page height estimate tracks rendered prose height (ratio ${sectionHeightRatio.toFixed(2)})`);
    const storeBackedRender = await evaluate(window, `new Promise((resolve, reject) => {
      const reader = window.markdownVisionReader;
      const OriginalWorker = window.Worker;
      const protocols = { stream: 0, legacy: 0 };
      const source = ('s'.repeat(1024) + '\\n\\n').repeat(1100) + '# Store end\\n';
      let readCalls = 0;
      const store = {
        length: source.length,
        needsDocumentContext: false,
        async readTextRange(start, end) { readCalls++; return source.slice(start, end); },
        async dispose() { this.disposed = true; },
      };
      window.Worker = new Proxy(OriginalWorker, {
        construct(target, args, newTarget) {
          const worker = Reflect.construct(target, args, newTarget);
          const postMessage = worker.postMessage.bind(worker);
          worker.postMessage = (message, ...rest) => {
            if (message.type === 'stream-start') protocols.stream++;
            if (message.type === 'start') protocols.legacy++;
            return postMessage(message, ...rest);
          };
          return worker;
        },
      });
      const timer = setTimeout(() => reject(new Error('Store-backed render timed out')), 20000);
      document.addEventListener('markdownvision:largedocumentrendered', () => {
        clearTimeout(timer);
        window.Worker = OriginalWorker;
        const current = reader.getDocument();
        resolve({
          protocols, readCalls, sourceLength: source.length,
          lastEnd: Number(document.querySelector('#markdownOutput .large-markdown-section:last-child')?.dataset.sourceEnd),
          heading: document.querySelector('#markdownOutput h1')?.textContent,
          editorDisabled: document.querySelector('#editorToggle').disabled,
          editorSourceLength: document.querySelector('#markdownSource').value.length,
          stored: current.documentStore === store,
        });
      }, { once: true });
      reader.showDocument('', 'store-backed.md', 'store-backed-id', '', false, { documentStore: store });
    })`);
    assert.deepEqual(storeBackedRender.protocols, { stream: 1, legacy: 0 },
      'store-backed documents use the same one-pass page renderer');
    assert.ok(storeBackedRender.readCalls > 1, 'the renderer reads bounded ranges from the document store');
    assert.equal(storeBackedRender.lastEnd, storeBackedRender.sourceLength, 'store rendering consumes the full source');
    assert.equal(storeBackedRender.heading, 'Store end');
    assert.equal(storeBackedRender.editorDisabled, true, 'editing stays disabled when the test store lacks revisioned edit operations');
    assert.equal(storeBackedRender.editorSourceLength, 0);
    assert.equal(storeBackedRender.stored, true);
    }
    safeLog('log', 'Checking paged-source edit, whole-document Find, streamed Save and rebind.');
    await evaluate(window, `(() => {
      const bytesBySession = new Map();
      const originalDesktop = {};
      const editorPrototype = window.MarkdownVisionPagedSourceEditor.PagedSourceEditor.prototype;
      const originalRebind = editorPrototype.rebind;
      const originalDrain = editorPrototype.drain;
      editorPrototype.drain = async function(...args) {
        const harness = window.__pagedEditorHarness;
        if (harness?.advanceRevisionOnDrain) {
          harness.advanceRevisionOnDrain = false;
          await this.store.replaceRange(this.store.length, this.store.length, '\\nPending Save As draft');
        }
        return originalDrain.apply(this, args);
      };
      editorPrototype.rebind = async function(store) {
        try { return await originalRebind.call(this, store); }
        catch (error) {
          window.__pagedEditorHarness.lastRebindError = String(error?.message || error);
          window.__pagedEditorHarness.lastRebindDebug = { start: this.start, end: this.end, windowChars: this.windowChars,
            oldLength: this.store?.length, newLength: store?.length };
          throw error;
        }
      };
      for (const name of ['readDocumentRange', 'closeDocumentReadSession', 'beginSave', 'beginSaveAs', 'writeSaveChunk', 'commitSave', 'cancelSave']) {
        originalDesktop[name] = window.desktop[name];
      }
      const mediaName = 'mv-01234567-89ab-cdef-0123-456789abcdef.png';
      const boundaryMediaLink = '[long image](<assets%2F' + mediaName + '?query=' + 'u'.repeat(9000) + '>)';
      let sourceText = 'a'.repeat(65536 - boundaryMediaLink.indexOf('assets%2F') - 2) + boundaryMediaLink + '\\nNeedleBoundary\\n\\n'
        + Array.from({length: 100}, (_, index) => 'Paragraph ' + index + ' ' + 'x'.repeat(3000)).join('\\n\\n')
        + '\\n\\n<!-- managed media: assets/' + mediaName + ' -->'
        + '\\n\\nNeedle at end';
      for (const [offset, text] of [[2 * 65536 - 2, 'QQQQQ'], [3 * 65536 - 2, 'SSZ']]) {
        sourceText = sourceText.slice(0, offset) + text + sourceText.slice(offset + text.length);
      }
      const initialBytes = new TextEncoder().encode(sourceText);
      bytesBySession.set('paged-initial', initialBytes);
      let saveChunks = [];
      let saveNumber = 0;
      let activeSaveAs = false;
      window.desktop.readDocumentRange = async (id, offset) => bytesBySession.get(id)?.slice(offset, offset + 65536) || null;
      window.desktop.closeDocumentReadSession = async () => true;
      window.desktop.beginSave = async () => { saveChunks = []; return { status: 'ready', saveId: 'paged-ui-save' }; };
      window.desktop.beginSaveAs = async (request) => {
        saveChunks = [];
        activeSaveAs = true;
        window.__pagedEditorHarness.saveAsBegin = { documentId: request.documentId, labels: request.labels };
        return { status: 'ready', saveId: 'paged-ui-save-as' };
      };
      window.desktop.writeSaveChunk = async (saveId, sequence, bytes) => {
        if (!['paged-ui-save', 'paged-ui-save-as'].includes(saveId) || sequence !== saveChunks.length) return false;
        if (saveId === 'paged-ui-save-as' && window.__pagedEditorHarness.pauseSaveAs) {
          window.__pagedEditorHarness.pauseSaveAs = false;
          window.__pagedEditorHarness.saveAsChunkStarted = true;
          await new Promise((resolve) => setTimeout(resolve, 150));
        }
        saveChunks.push(bytes.slice()); return true;
      };
      window.desktop.commitSave = async (saveId, metadata) => {
        const length = saveChunks.reduce((total, chunk) => total + chunk.length, 0);
        const bytes = new Uint8Array(length); let offset = 0;
        for (const chunk of saveChunks) { bytes.set(chunk, offset); offset += chunk.length; }
        const sessionId = 'paged-saved-' + (++saveNumber);
        bytesBySession.set(sessionId, bytes);
        window.__pagedEditorHarness.lastSavedSession = sessionId;
        if (saveId === 'paged-ui-save-as' && activeSaveAs) {
          const text = new TextDecoder().decode(bytes);
          window.__pagedEditorHarness.saveAs = { documentId: 'paged-ui-document', saveAs: true,
            byteLength: bytes.length, text, imageReferences: metadata?.imageReferences,
            requiredImageReferences: metadata?.requiredImageReferences, chunkCount: metadata?.chunkCount };
          activeSaveAs = false;
          if (window.__pagedEditorHarness.failNextSaveAsRebind) {
            window.__pagedEditorHarness.failNextSaveAsRebind = false;
            window.__pagedEditorHarness.committedSaveWithoutSession = true;
            return { status: 'saved', documentId: 'paged-ui-document', name: 'committed-without-session.md',
              imageBase: 'https://saved-images.invalid/committed/', fileSession: null, rebindRequired: true };
          }
          return { status: 'saved', documentId: 'paged-ui-document', name: 'paged-copy.md', imageBase: '',
            fileSession: { id: sessionId, documentId: 'paged-ui-document', byteLength: bytes.length, chunkBytes: 65536 } };
        }
        return { status: 'saved', documentId: 'paged-ui-document', fileSession: {
          id: sessionId, documentId: 'paged-ui-document', byteLength: bytes.length, chunkBytes: 65536
        } };
      };
      window.desktop.cancelSave = async (saveId) => {
        if (saveId === 'paged-ui-save-as') window.__pagedEditorHarness.saveAsCanceled = true;
        return true;
      };
      const store = window.MarkdownVisionOpenDocumentStore.OpenDocumentStore.open({
        byteLength: initialBytes.length, chunkBytes: 65536,
        readRange: (offset) => initialBytes.slice(offset, offset + 65536)
      }, { pageBytes: 65536, cacheBytes: 1024 * 1024 });
      window.__pagedEditorHarness = { originalDesktop, originalRebind, originalDrain, editorPrototype, store, sourceText, bytesBySession };
      return store.ready.then(() => window.markdownVisionReader.showDocument('', 'paged-edit.md', 'paged-ui-document', '', false,
        { documentStore: store }));
    })()`);
    await waitFor(window, '!window.markdownVisionReader.isLargeDocumentRendering() && window.markdownVisionReader.getDocument()?.documentStore?.length > 300000',
      'paged source fixture reader completion', 30000);
    await waitFor(window, '!document.querySelector("#editorToggle").disabled', 'paged editor host capability gate', 30000);
    const initialReaderSelection = await evaluate(window, `(async () => {
      const output = document.querySelector('#markdownOutput');
      // The Reader mounts pages near the viewport: scroll to the end until
      // the last page is there.
      const shell = document.querySelector('#readerShell') || document.scrollingElement;
      let textNode = null;
      for (let attempt = 0; attempt < 100 && !textNode; attempt += 1) {
        shell.scrollTop = shell.scrollHeight;
        await new Promise((resolve) => setTimeout(resolve, 50));
        const walker = document.createTreeWalker(output, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) if (walker.currentNode.data.includes('Needle at end')) { textNode = walker.currentNode; break; }
      }
      if (!textNode) throw new Error('Could not find the reader text selection fixture');
      const start = textNode.data.indexOf('Needle at end');
      const range = document.createRange(); range.setStart(textNode, start); range.setEnd(textNode, start + 'Needle at end'.length);
      const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
      const store = window.markdownVisionReader.getDocument().documentStore;
      const tailStart = Math.max(0, store.length - 64);
      const tail = await store.readTextRange(tailStart, store.length, { maxChars: 64 });
      const expectedStart = tailStart + tail.lastIndexOf('Needle at end');
      const prototype = window.MarkdownVisionPagedSourceEditor.PagedSourceEditor.prototype;
      const original = prototype.openSelection;
      const calls = [];
      prototype.openSelection = async function(anchor, focus, direction) {
        calls.push({ anchor, focus, direction }); return original.call(this, anchor, focus, direction);
      };
      window.__initialReaderSelectionHandoff = { prototype, original, calls };
      document.querySelector('#editorToggle').click();
      return { expectedStart, expectedEnd: expectedStart + 'Needle at end'.length };
    })()`);
    await waitFor(window, `document.body.classList.contains("is-editing") && document.querySelector("#markdownSource").value.length > 0
      && !document.querySelector("#editorToggle").disabled`,
      'paged source hydration');
    const initialEditorSelection = await evaluate(window, `(() => {
      const { calls } = window.__initialReaderSelectionHandoff;
      const source = document.querySelector('#markdownSource');
      const result = { text: source.value.slice(source.selectionStart, source.selectionEnd),
        globalStart: calls[0]?.anchor, globalEnd: calls[0]?.focus };
      window.__initialReaderSelectionHandoff.prototype.openSelection = window.__initialReaderSelectionHandoff.original;
      delete window.__initialReaderSelectionHandoff;
      return result;
    })()`);
    assert.equal(initialEditorSelection.text, 'Needle at end',
      'a fresh selection in reader prose survives entry into the paged editor');
    assert.equal(initialEditorSelection.globalStart, initialReaderSelection.expectedStart,
      'reader prose maps to its exact document-wide source start');
    assert.equal(initialEditorSelection.globalEnd, initialReaderSelection.expectedEnd,
      'reader prose maps to its exact document-wide source end');
    await click('.editor-views [data-view="visual"]');
    await waitFor(window, `document.querySelector('#editorPanes').dataset.view === 'visual'`,
      'paged editor switches to Visual mode');
    assert.equal(await evaluate(window, 'window.getSelection()?.toString()'), 'Needle at end',
      'the Reader selection is preserved in Visual mode');
    await click('#editorTools [data-command="bold"]');
    await waitFor(window, `window.markdownVisionReader.getDocument().documentStore.revision > 0
      && window.markdownVisionReader.hasUnsavedChanges()`, 'Visual format writes a paged revision');
    const visualBolded = await evaluate(window, `(async () => {
      const store = window.markdownVisionReader.getDocument().documentStore;
      return await store.readTextRange(store.length - 32, store.length, { maxChars: 32 });
    })()`);
    assert.match(visualBolded, /\*\*Needle at end\*\*/, 'Visual formatting updates the shared source revision');
    await click('#editorTools [data-command="undo"]');
    await waitFor(window, `!window.markdownVisionReader.hasUnsavedChanges()`, 'Visual format undo returns to the saved revision');
    await click('#editorTools [data-command="redo"]');
    await waitFor(window, `window.markdownVisionReader.hasUnsavedChanges()`, 'Visual format redo restores the shared revision');
    await click('#editorTools [data-command="undo"]');
    await waitFor(window, `!window.markdownVisionReader.hasUnsavedChanges()`, 'Visual format undo leaves the source baseline intact');
    await click('.editor-views [data-view="source"]');
    const pagedBulkSetup = await evaluate(window, `(() => {
      const source = document.querySelector('#markdownSource');
      const store = window.markdownVisionReader.getDocument().documentStore;
      const originalReplaceRange = store.replaceRange.bind(store);
      const state = window.__pagedBulkHistory = { inputs: 0, replacements: 0, baselineRevision: store.revision,
        baselineDirty: window.markdownVisionReader.hasUnsavedChanges(), originalReplaceRange };
      state.listener = () => { state.inputs += 1; };
      source.addEventListener('input', state.listener, true);
      store.replaceRange = (...args) => { state.replacements += 1; return originalReplaceRange(...args); };
      const start = source.value.indexOf('Needle at end');
      if (start < 0) throw new Error('The selected paged source window does not contain the formatter fixture');
      const selectedBefore = source.value.slice(start, start + 'Needle at end'.length);
      source.focus(); source.setSelectionRange(start, start + 'Needle at end'.length);
      document.querySelector('#editorTools [data-command="bold"]').click();
      return { start, selectedBefore, formatted: source.value.slice(start, start + '**Needle at end**'.length) };
    })()`);
    assert.equal(pagedBulkSetup.selectedBefore, 'Needle at end');
    assert.equal(pagedBulkSetup.formatted, '**Needle at end**');
    await waitFor(window, `window.markdownVisionReader.getDocument().documentStore.revision > 0
      && window.markdownVisionReader.hasUnsavedChanges()
      && window.__pagedBulkHistory.inputs === 1 && window.__pagedBulkHistory.replacements === 1`,
      'one paged source bulk format writes one input range');
    const pagedBulkEdited = await evaluate(window, `(async () => {
      const state = window.__pagedBulkHistory;
      const store = window.markdownVisionReader.getDocument().documentStore;
      return { tail: await store.readTextRange(store.length - 32, store.length, { maxChars: 32 }),
        inputs: state.inputs, replacements: state.replacements, dirty: window.markdownVisionReader.hasUnsavedChanges() };
    })()`);
    assert.ok(pagedBulkEdited.tail.includes('**Needle at end**'),
      'paged source bulk formatting updates the shared store with exact source markers');
    assert.equal(pagedBulkEdited.inputs, 1, 'paged bulk format dispatches exactly one source input event');
    assert.equal(pagedBulkEdited.replacements, 1, 'paged bulk format commits exactly one store range replacement');
    await click('#editorTools [data-command="undo"]');
    await waitFor(window, `!window.markdownVisionReader.hasUnsavedChanges()
      && window.__pagedBulkHistory.inputs === 1`, 'paged source bulk undo');
    const pagedBulkUndone = await evaluate(window, `(async () => {
      const store = window.markdownVisionReader.getDocument().documentStore;
      return { tail: await store.readTextRange(store.length - 24, store.length, { maxChars: 24 }),
        inputs: window.__pagedBulkHistory.inputs };
    })()`);
    assert.ok(pagedBulkUndone.tail.endsWith('Needle at end'), 'paged source undo restores exact source text');
    assert.equal(pagedBulkUndone.inputs, 1, 'paged history undo does not synthesize a second source input');
    await click('#editorTools [data-command="redo"]');
    await waitFor(window, `window.markdownVisionReader.hasUnsavedChanges()
      && window.__pagedBulkHistory.inputs === 1`, 'paged source bulk redo');
    const pagedBulkRedone = await evaluate(window, `(async () => {
      const store = window.markdownVisionReader.getDocument().documentStore;
      const state = window.__pagedBulkHistory;
      const tail = await store.readTextRange(store.length - 32, store.length, { maxChars: 32 });
      document.querySelector('#markdownSource').removeEventListener('input', state.listener, true);
      store.replaceRange = state.originalReplaceRange;
      delete window.__pagedBulkHistory;
      return { tail, inputs: state.inputs, replacements: state.replacements };
    })()`);
    assert.ok(pagedBulkRedone.tail.includes('**Needle at end**'), 'paged source redo reapplies exact formatting');
    assert.equal(pagedBulkRedone.inputs, 1, 'paged history redo does not synthesize another source input');
    assert.equal(pagedBulkRedone.replacements, 1,
      'paged undo and redo use the PagedSourceEditor revision history after the single bulk range edit');
    await click('#editorTools [data-command="undo"]');
    await waitFor(window, `!window.markdownVisionReader.hasUnsavedChanges()`,
      'restore the paged source fixture baseline after bulk history validation');
    await evaluate(window, `(async () => {
      const source = document.querySelector('#markdownSource');
      const prototype = window.MarkdownVisionPagedSourceEditor.PagedSourceEditor.prototype;
      window.__pagedSelectionExpansionOriginal = prototype.openSelection;
      prototype.openSelection = async () => { throw new RangeError('A paged selection cannot exceed 524288 characters'); };
      source.focus(); source.setSelectionRange(0, source.value.length, 'backward');
      await __act(source.dispatchEvent(new Event('select', { bubbles: true })));
      return true;
    })()`);
    await waitFor(window, `document.querySelector('#visualRestrictionAnnouncement').textContent.includes('selection is too large')
      && !document.querySelector('#markdownSource').readOnly`, 'paged selection memory-cap announcement');
    await evaluate(window, `(() => {
      const prototype = window.MarkdownVisionPagedSourceEditor.PagedSourceEditor.prototype;
      prototype.openSelection = window.__pagedSelectionExpansionOriginal;
      delete window.__pagedSelectionExpansionOriginal;
      document.querySelector('#visualRestrictionAnnouncement').textContent = '';
      return true;
    })()`);
    await click('#searchButton');
    await evaluate(window, `(async () => {
      const store = window.__pagedEditorHarness.store;
      const original = store.iterateTextRanges;
      const state = window.__pagedFindProgress = { held: false };
      store.iterateTextRanges = async function* (options) {
        store.iterateTextRanges = original;
        for await (const chunk of original.call(this, options)) {
          yield chunk;
          if (!state.held) {
            state.held = true;
            await new Promise((resolve) => { state.release = resolve; });
          }
        }
      };
      const input = document.querySelector('#searchInput');
      input.value = 'a'.repeat(100);
      await __act(input.dispatchEvent(new Event('input', { bubbles: true })));
    })()`);
    await waitFor(window, `window.__pagedFindProgress.held && searchMatchCount > 0
      && document.querySelector('#searchCount').getAttribute('aria-busy') === 'true'
      && editorSearchProgressPercent > 0 && editorSearchProgressPercent < 100
      && document.querySelector('#markdownSource').selectionEnd - document.querySelector('#markdownSource').selectionStart === 100`,
    'paged Find exposes its first result while the remaining scan is held', 30000);
    await click('#nextSearchMatch');
    await waitFor(window, `activeSearchMatchIndex === 1
      && document.querySelector('#markdownSource').selectionStart === 100
      && document.querySelector('#searchCount').getAttribute('aria-busy') === 'true'`,
    'paged Find navigates between already discovered results while the scan continues', 30000);
    await evaluate(window, 'window.__pagedFindProgress.release()');
    await waitFor(window, `document.querySelector('#searchCount').getAttribute('aria-busy') !== 'true'`,
      'paged Find completes after the held scan resumes', 30000);
    await evaluate(window, `(async () => { const input = document.querySelector('#searchInput'); input.value = 'needleboundary'; (await __act(input.dispatchEvent(new Event('input', { bubbles: true })))); })()`);
    await waitFor(window, 'document.querySelector("#markdownSource").value.includes("NeedleBoundary") && document.querySelector("#searchCount").textContent.includes("1")',
      'paged search across a 64 KiB range boundary', 30000);
    const boundarySearchSelection = await evaluate(window, `(() => { const source = document.querySelector('#markdownSource');
      return source.value.slice(source.selectionStart, source.selectionEnd); })()`);
    assert.equal(boundarySearchSelection, 'NeedleBoundary', 'Find preserves a match split across range reads');
    await evaluate(window, `(async () => {
      const input = document.querySelector('#searchInput');
      input.value = 'qq';
      await __act(input.dispatchEvent(new Event('input', { bubbles: true })));
    })()`);
    await waitFor(window, `searchMatchCount === 2 && document.querySelector('#markdownSource').value.includes('QQQQQ')`,
      'paged Find counts non-overlapping repeated matches at the boundary');
    await click('#nextSearchMatch');
    await waitFor(window, `(() => {
      const source = document.querySelector('#markdownSource');
      return source.selectionStart === source.value.indexOf('QQQQQ') + 2;
    })()`, 'paged Find navigates to the second non-overlapping match');
    await evaluate(window, `(async () => {
      const input = document.querySelector('#searchInput');
      input.value = 'ßz';
      await __act(input.dispatchEvent(new Event('input', { bubbles: true })));
    })()`);
    await waitFor(window, `(() => {
      const source = document.querySelector('#markdownSource');
      return searchMatchCount === 1 && source.value.slice(source.selectionStart, source.selectionEnd) === 'SSZ';
    })()`, 'paged Find preserves a folded match longer than the query across a source boundary');
    await evaluate(window, `(() => {
      const store = window.__pagedEditorHarness.store;
      const original = store.iterateTextRanges;
      const state = window.__pagedFindCancellation = { chunks: 0, started: false, closed: false };
      state.restore = () => { store.iterateTextRanges = original; };
      store.iterateTextRanges = async function* (options) {
        state.restore();
        state.signal = options.signal;
        try {
          for await (const chunk of original.call(this, options)) {
            state.chunks += 1;
            if (state.chunks === 1) {
              state.started = true;
              await new Promise((resolve) => { state.release = resolve; });
            }
            yield chunk;
          }
        } finally {
          state.closed = true;
        }
      };
      window.markdownVisionEditorSearch.find('missing marker in superseded query', false);
    })()`);
    await waitFor(window, 'window.__pagedFindCancellation.started', 'obsolete Find scan to begin');
    await evaluate(window, `(async () => { const input = document.querySelector('#searchInput'); input.value = 'needle at'; (await __act(input.dispatchEvent(new Event('input', { bubbles: true })))); })()`);
    await waitFor(window, 'window.__pagedFindCancellation.signal?.aborted === true',
      'obsolete Find requests cancel their queued store reads');
    await waitFor(window, 'document.querySelector("#markdownSource").value.includes("Needle at end") && document.querySelector("#searchCount").textContent.includes("1")',
      'document-wide paged search and window navigation', 30000);
    const pagedSearchSelection = await evaluate(window, `(() => { const source = document.querySelector('#markdownSource');
      return source.value.slice(source.selectionStart, source.selectionEnd); })()`);
    assert.equal(pagedSearchSelection, 'Needle at', 'Find selects a match beyond the initial source window');
    await evaluate(window, 'window.__pagedFindCancellation.release()');
    await waitFor(window, 'window.__pagedFindCancellation.closed', 'obsolete Find iterator to close');
    assert.equal(await evaluate(window, 'window.__pagedFindCancellation.chunks'), 1,
      'a superseded query stops before reading another source chunk');
    await evaluate(window, `(async () => { const input = document.querySelector('#searchInput');
      input.value = 'paragraph'; (await __act(input.dispatchEvent(new Event('input', { bubbles: true })))); })()`);
    await waitFor(window, 'document.querySelector("#searchCount").textContent.includes("100")',
      'paged Find index for overlapping navigation', 30000);
    await evaluate(window, `(() => {
      const state = window.__pagedNavigationRace = { delayFirst: true, started: false, openOffsets: [] };
      const store = window.__pagedEditorHarness.store;
      const originalIterate = store.iterateTextRanges.bind(store);
      state.store = store;
      state.originalIterate = store.iterateTextRanges;
      store.iterateTextRanges = async function* (options) {
        if (state.delayFirst) {
          state.delayFirst = false;
          state.started = true;
          await new Promise((resolve) => { state.releaseFirst = resolve; });
        }
        yield* originalIterate(options);
      };
      const prototype = window.__pagedEditorHarness.editorPrototype;
      state.editorPrototype = prototype;
      state.originalOpen = prototype.open;
      prototype.open = async function(offset) {
        state.openOffsets.push(offset);
        return state.originalOpen.call(this, offset);
      };
      window.markdownVisionEditorSearch.show(0, true);
      return true;
    })()`);
    await waitFor(window, 'window.__pagedNavigationRace.started', 'first paged Find navigation to pause', 30000);
    await evaluate(window, 'window.markdownVisionEditorSearch.show(99, true)');
    await waitFor(window, 'window.__pagedNavigationRace.openOffsets.length === 1',
      'newer paged Find navigation to open its result window', 30000);
    await evaluate(window, 'window.__pagedNavigationRace.releaseFirst()');
    await new Promise((resolve) => setTimeout(resolve, 50));
    const pagedNavigationRace = await evaluate(window, `(() => {
      const state = window.__pagedNavigationRace;
      const result = { openCount: state.openOffsets.length, selected: document.querySelector('#markdownSource')
        .value.slice(document.querySelector('#markdownSource').selectionStart,
          document.querySelector('#markdownSource').selectionEnd) };
      state.editorPrototype.open = state.originalOpen;
      state.store.iterateTextRanges = state.originalIterate;
      return result;
    })()`);
    assert.equal(pagedNavigationRace.openCount, 1,
      'the older paged Find navigation does not open a window after the newer result was selected');
    assert.equal(pagedNavigationRace.selected.toLowerCase(), 'paragraph',
      'the newer paged Find result remains selected after the older scan completes');
    await evaluate(window, `(async () => { const input = document.querySelector('#searchInput');
      input.value = 'needle at'; (await __act(input.dispatchEvent(new Event('input', { bubbles: true })))); })()`);
    await waitFor(window, `document.querySelector("#markdownSource").value.includes("Needle at end")
      && document.querySelector("#searchCount").textContent.includes("1")`,
      'restore paged Find query after the overlapping navigation check', 30000);
    await evaluate(window, `(async () => { const source = document.querySelector('#markdownSource');
      source.setRangeText('Needled', source.selectionStart, source.selectionStart + 6, 'end');
      (await __act(source.dispatchEvent(new Event('input', { bubbles: true })))); })()`);
    await waitFor(window, 'window.markdownVisionReader.hasUnsavedChanges()', 'paged edit revision');
    await click('#editorTools [data-command="undo"]');
    try {
      await waitFor(window, 'document.querySelector("#markdownSource").value.includes("Needle at end") && !window.markdownVisionReader.hasUnsavedChanges()',
        'paged undo restores saved revision');
    } catch (error) {
      const state = await evaluate(window, `(() => ({ value: document.querySelector('#markdownSource').value.slice(-80),
        dirty: window.markdownVisionReader.hasUnsavedChanges(),
        undoDisabled: document.querySelector('#editorTools [data-command="undo"]').disabled,
        redoDisabled: document.querySelector('#editorTools [data-command="redo"]').disabled,
        error: document.querySelector('#editorSaveError').textContent }))()`);
      throw new Error(`${error.message}: ${JSON.stringify(state)}`);
    }
    await click('#editorTools [data-command="redo"]');
    await waitFor(window, 'document.querySelector("#markdownSource").value.includes("Needled at end") && window.markdownVisionReader.hasUnsavedChanges()',
      'paged redo restores edited revision');
    await evaluate(window, `(async () => { const state = window.__pagedEditorHarness;
      const replaceRange = state.store.replaceRange.bind(state.store); let fail = true;
      state.store.replaceRange = (...args) => {
        if (fail) { fail = false; return Promise.reject(new Error('Injected transient edit failure')); }
        return replaceRange(...args);
      };
      const source = document.querySelector('#markdownSource');
      source.setRangeText('!', source.selectionEnd, source.selectionEnd, 'end');
      (await __act(source.dispatchEvent(new Event('input', { bubbles: true })))); })()`);
    await waitFor(window, `!document.querySelector("#editorSaveError").hidden && !document.querySelector("#markdownSource").readOnly
      && document.querySelector("#markdownSource").value.includes("Needled! at end")`,
      'failed paged edit stays visible and recoverable');
    await evaluate(window, `(async () => { const source = document.querySelector('#markdownSource');
      source.setRangeText('?', source.selectionEnd, source.selectionEnd, 'end');
      (await __act(source.dispatchEvent(new Event('input', { bubbles: true })))); })()`);
    await waitFor(window, `document.querySelector("#editorSaveError").hidden
      && document.querySelector("#markdownSource").value.includes("Needled!? at end")`,
      'next paged input retries the complete pending edit');
    const recoveredEdit = await evaluate(window, `(async () => {
      const store = window.markdownVisionReader.getDocument().documentStore;
      return await store.readTextRange(store.length - 24, store.length);
    })()`);
    assert.ok(recoveredEdit.endsWith('Needled!? at end'), 'retry commits the visible complete textarea value');
    await click('#editorSave');
    try {
    await waitFor(window, '!window.markdownVisionReader.hasUnsavedChanges() && window.markdownVisionReader.getDocument().documentStore.revision === 0 && window.__pagedEditorHarness.lastSavedSession === "paged-saved-1"',
        'paged streamed Save and session rebind', 30000);
    } catch (error) {
      const failure = await evaluate(window, `(() => ({ dirty: window.markdownVisionReader.hasUnsavedChanges(),
        sameStore: window.markdownVisionReader.getDocument().documentStore === window.__pagedEditorHarness.store,
        revision: window.markdownVisionReader.getDocument().documentStore.revision,
        saveError: document.querySelector('#editorSaveError').textContent,
        status: document.querySelector('#editorDirty').textContent,
        length: window.markdownVisionReader.getDocument().documentStore.length }))()`);
      throw new Error(`${error.message}; paged Save state: ${JSON.stringify(failure)}`);
    }
    const pagedSaveResult = await evaluate(window, `(async () => {
      const doc = window.markdownVisionReader.getDocument();
      const tail = await doc.documentStore.readTextRange(doc.documentStore.length - 20, doc.documentStore.length);
      return { tail, revision: doc.documentStore.revision, fullLength: doc.documentStore.length };
    })()`);
    assert.ok(pagedSaveResult.tail.endsWith('Needled!? at end'));
    assert.equal(pagedSaveResult.revision, 0, 'the fresh backing store becomes the new saved baseline');
    assert.ok(pagedSaveResult.fullLength > 300000);
    await click('#editorTools [data-command="undo"]');
    try {
      await waitFor(window, `document.querySelector("#markdownSource").value.includes("Needled at end")
        && window.markdownVisionReader.hasUnsavedChanges()`, 'undo after paged Save/rebind');
    } catch (error) {
      const state = await evaluate(window, `(() => ({ tail: document.querySelector('#markdownSource').value.slice(-64),
        dirty: window.markdownVisionReader.hasUnsavedChanges(), revision: window.markdownVisionReader.getDocument().documentStore.revision,
        undoDisabled: document.querySelector('#editorTools [data-command="undo"]').disabled,
        redoDisabled: document.querySelector('#editorTools [data-command="redo"]').disabled,
        error: document.querySelector('#editorSaveError').textContent }))()`);
      throw new Error(`${error.message}: ${JSON.stringify(state)}`);
    }
    const undoAfterPagedSave = await evaluate(window, `(async () => ({
      tail: await window.markdownVisionReader.getDocument().documentStore.readTextRange(
        window.markdownVisionReader.getDocument().documentStore.length - 24,
        window.markdownVisionReader.getDocument().documentStore.length),
      revision: window.markdownVisionReader.getDocument().documentStore.revision,
      dirty: window.markdownVisionReader.hasUnsavedChanges(),
    }))()`);
    assert.ok(undoAfterPagedSave.tail.endsWith('Needled at end'));
    assert.notEqual(undoAfterPagedSave.revision, 0, 'undo after Save creates an unsaved revision on the fresh store');
    assert.equal(undoAfterPagedSave.dirty, true);
    await click('#editorTools [data-command="redo"]');
    await waitFor(window, `document.querySelector("#markdownSource").value.includes("Needled!? at end")
      && window.markdownVisionReader.hasUnsavedChanges()`, 'redo after paged Save/rebind');
    const redoAfterPagedSave = await evaluate(window, `(async () => ({
      tail: await window.markdownVisionReader.getDocument().documentStore.readTextRange(
        window.markdownVisionReader.getDocument().documentStore.length - 24,
        window.markdownVisionReader.getDocument().documentStore.length),
      dirty: window.markdownVisionReader.hasUnsavedChanges(),
    }))()`);
    assert.ok(redoAfterPagedSave.tail.endsWith('Needled!? at end'));
    assert.equal(redoAfterPagedSave.dirty, true);
    await evaluate(window, `(async () => { const source = document.querySelector('#markdownSource');
      const start = source.value.lastIndexOf('Needled');
      source.setRangeText('Needled twice', start, start + 7, 'end');
      (await __act(source.dispatchEvent(new Event('input', { bubbles: true })))); })()`);
    // Save stays disabled until the edit reaches the store; a click before
    // then does nothing.
    await waitFor(window, `window.markdownVisionReader.hasUnsavedChanges() && !document.querySelector('#editorSave').disabled`,
      'post-rebind edit');
    await click('#editorSave');
    try {
      await waitFor(window, '!window.markdownVisionReader.hasUnsavedChanges() && window.markdownVisionReader.getDocument().documentStore.revision === 0 && window.__pagedEditorHarness.lastSavedSession === "paged-saved-2"',
        'second paged streamed Save and rebind', 30000);
    } catch (error) {
      const failure = await evaluate(window, `(() => ({ dirty: window.markdownVisionReader.hasUnsavedChanges(),
        revision: window.markdownVisionReader.getDocument().documentStore.revision,
        savedSession: window.__pagedEditorHarness.lastSavedSession,
        savedTail: new TextDecoder().decode(window.__pagedEditorHarness.bytesBySession.get(window.__pagedEditorHarness.lastSavedSession)).slice(-32),
        rebindError: window.__pagedEditorHarness.lastRebindError || '',
        rebindDebug: window.__pagedEditorHarness.lastRebindDebug || null,
        saveError: document.querySelector('#editorSaveError').textContent,
        editorReadOnly: document.querySelector('#markdownSource').readOnly }))()`);
      throw new Error(`${error.message}; second paged Save state: ${JSON.stringify(failure)}`);
    }
    const secondSaveResult = await evaluate(window, `(async () => {
      const doc = window.markdownVisionReader.getDocument();
      return { tail: await doc.documentStore.readTextRange(doc.documentStore.length - 24, doc.documentStore.length),
        revision: doc.documentStore.revision, differentSession: doc.documentStore !== window.__pagedEditorHarness.store };
    })()`);
    assert.ok(secondSaveResult.tail.endsWith('Needled twice!? at end'));
    assert.equal(secondSaveResult.revision, 0, 'the second Save also establishes a fresh baseline');
    assert.equal(secondSaveResult.differentSession, true);
    const readerSelectionRestore = await evaluate(window, `(() => {
      const source = document.querySelector('#markdownSource');
      const start = source.value.lastIndexOf('Needled twice');
      if (start < 0) throw new Error('The final paged edit is not present in the active source window');
      source.focus();
      source.setSelectionRange(start, start + 'Needled twice'.length);
      return { localStart: start, text: source.value.slice(start, start + 'Needled twice'.length) };
    })()`);
    assert.equal(readerSelectionRestore.text, 'Needled twice');
    await click('#editorToggle');
    await waitFor(window, `!document.body.classList.contains('is-editing')
      && window.markdownVisionReader.getDocument()?.loading === false`, 'paged reader restoration', 30000);
    // The paged Reader may first mount the selected page.
    await waitFor(window, `window.getSelection()?.toString() === 'Needled twice'`, 'paged reader selection restore', 10000)
      .catch(() => {});
    const restoredReaderSelection = await evaluate(window, `(() => {
      const selection = window.getSelection();
      const node = selection?.anchorNode?.nodeType === Node.ELEMENT_NODE
        ? selection.anchorNode : selection?.anchorNode?.parentElement;
      const section = node?.closest('#markdownOutput > .large-markdown-section');
      return { text: selection?.toString() || '', sourceStart: Number(section?.dataset.sourceStart),
        sourceEnd: Number(section?.dataset.sourceEnd), outputEnd: Number(document.querySelector('#markdownOutput')
          ?.lastElementChild?.dataset.sourceEnd) };
    })()`);
    assert.equal(restoredReaderSelection.text, 'Needled twice',
      'returning from the paged editor restores the document-wide reader selection after releasing the textarea');
    assert.ok(restoredReaderSelection.sourceStart > restoredReaderSelection.outputEnd / 2,
      `reader selection restoration returns to the saved location near the document tail: ${JSON.stringify(restoredReaderSelection)}`);
    const readerSelectionHandoff = await evaluate(window, `(async () => {
      const store = window.markdownVisionReader.getDocument().documentStore;
      const tailStart = Math.max(0, store.length - 64);
      const tail = await store.readTextRange(tailStart, store.length, { maxChars: 64 });
      const localStart = tail.lastIndexOf('Needled twice');
      if (localStart < 0) throw new Error('The saved selection marker is absent from the document tail');
      const prototype = window.MarkdownVisionPagedSourceEditor.PagedSourceEditor.prototype;
      const original = prototype.openSelection;
      const calls = [];
      prototype.openSelection = async function(anchor, focus, direction) {
        calls.push({ anchor, focus, direction });
        return original.call(this, anchor, focus, direction);
      };
      window.__pagedReaderSelectionHandoff = { prototype, original, calls };
      document.querySelector('#editorToggle').click();
      return { expectedStart: tailStart + localStart, expectedEnd: tailStart + localStart + 'Needled twice'.length };
    })()`);
    await waitFor(window, `document.body.classList.contains('is-editing')
      && document.querySelector('#markdownSource').value.length > 0
      && !document.querySelector('#editorToggle').disabled`, 'reader selection paged edit handoff');
    const restoredPagedSelection = await evaluate(window, `(() => {
      const { calls } = window.__pagedReaderSelectionHandoff;
      const source = document.querySelector('#markdownSource');
      const result = { text: source.value.slice(source.selectionStart, source.selectionEnd),
        globalStart: calls.at(-1)?.anchor, globalEnd: calls.at(-1)?.focus };
      window.__pagedReaderSelectionHandoff.prototype.openSelection = window.__pagedReaderSelectionHandoff.original;
      delete window.__pagedReaderSelectionHandoff;
      return result;
    })()`);
    assert.equal(restoredPagedSelection.text, 'Needled twice',
      'entering paged Edit preserves the selected reader text instead of jumping to the viewport');
    assert.equal(restoredPagedSelection.globalStart, readerSelectionHandoff.expectedStart,
      'reader selection start is resolved to its document-wide UTF-16 offset');
    assert.equal(restoredPagedSelection.globalEnd, readerSelectionHandoff.expectedEnd,
      'reader selection end is resolved to its document-wide UTF-16 offset');
    const unchangedReader = await evaluate(window, `(async () => {
      const output = document.querySelector('#markdownOutput');
      const firstPage = output.firstElementChild;
      const lastPage = output.lastElementChild;
      await __act(document.querySelector('#editorToggle').click());
      return {
        reusedPages: Boolean(firstPage && lastPage && output.firstElementChild === firstPage
          && output.lastElementChild === lastPage),
        rendering: window.markdownVisionReader.isLargeDocumentRendering(),
        selected: window.getSelection().toString(),
      };
    })()`);
    assert.deepEqual(unchangedReader, { reusedPages: true, rendering: false, selected: 'Needled twice' },
      'returning from Edit at the same revision keeps the reader tree and selection without starting a render');
    await click('#editorToggle');
    await waitFor(window, `document.body.classList.contains('is-editing') && !document.querySelector('#editorToggle').disabled`,
      'paged Edit before simulated reader refresh failure');
    await evaluate(window, `(async () => {
      const source = document.querySelector('#markdownSource');
      const start = source.value.lastIndexOf('Needled twice');
      if (start < 0) throw new Error('The editor did not reopen at the tail');
      source.setRangeText('Unsaved needle', start, start + 'Needled twice'.length, 'select');
      await __act(source.dispatchEvent(new Event('input', { bubbles: true })));
    })()`);
    await waitFor(window, `window.markdownVisionReader.hasUnsavedChanges() && !document.querySelector('#editorToggle').disabled`,
      'paged edit to commit before simulated reader refresh failure');
    await evaluate(window, `(() => {
      const store = window.markdownVisionReader.getDocument().documentStore;
      const readTextRange = store.readTextRange;
      store.readTextRange = async function() {
        this.readTextRange = readTextRange;
        throw new RangeError('Injected reader refresh allocation failure');
      };
      window.__readerRefreshFailureStore = store;
      document.querySelector('#editorToggle').click();
    })()`);
    await waitFor(window, `(() => {
      const doc = window.markdownVisionReader.getDocument();
      return doc.partial && !doc.loading && doc.documentStore === window.__readerRefreshFailureStore
        && !window.__readerRefreshFailureStore._disposed
        && window.markdownVisionReader.hasUnsavedChanges() && !document.querySelector('#editorToggle').disabled;
    })()`, 'failed Reader refresh keeps the editable draft and marks the Reader incomplete');
    await click('#editorToggle');
    try {
      await waitFor(window, `(() => {
      const source = document.querySelector('#markdownSource');
      return document.body.classList.contains('is-editing') && source.value.includes('Unsaved needle');
      })()`, 'reentering Edit recovers unsaved tail text after reader refresh fails');
    } catch (error) {
      const state = await evaluate(window, `(async () => { const doc = window.markdownVisionReader.getDocument();
        const store = window.__readerRefreshFailureStore;
        const tail = await store.readTextRange(Math.max(0, store.length - 128), store.length);
        return { editing: document.body.classList.contains('is-editing'),
        activeElement: document.activeElement?.id, sourceLength: document.querySelector('#markdownSource')?.value.length,
        hasDraft: document.querySelector('#markdownSource')?.value.includes('Unsaved needle'),
        toggleDisabled: document.querySelector('#editorToggle')?.disabled,
        loading: doc?.loading, partial: doc?.partial, revision: store.revision,
        storeRetained: doc?.documentStore === store, disposed: store?._disposed, tail };
      })()`);
      throw new Error(`${error.message}: ${JSON.stringify(state)}`);
    }
    await waitFor(window, `!document.querySelector('#editorToggle').disabled`, 'Edit is ready after refresh recovery');
    await evaluate(window, `(async () => {
      const store = window.__readerRefreshFailureStore;
      const readTextRange = store.readTextRange;
      store.readTextRange = async function(...args) {
        this.readTextRange = readTextRange;
        await new Promise((resolve) => { window.__releaseCancelledReaderRead = resolve; });
        return readTextRange.apply(this, args);
      };
      await __act(document.querySelector('#editorToggle').click());
    })()`);
    await waitFor(window, `window.__releaseCancelledReaderRead && !document.querySelector('#cancelDocumentRead').hidden`,
      'Reader refresh awaits a source range with Cancel available');
    await click('#cancelDocumentRead');
    await evaluate(window, `(() => { window.__releaseCancelledReaderRead(); delete window.__releaseCancelledReaderRead; })()`);
    await waitFor(window, `(() => {
      const doc = window.markdownVisionReader.getDocument();
      return doc.partial && !doc.loading && doc.documentStore === window.__readerRefreshFailureStore
        && !window.__readerRefreshFailureStore._disposed
        && window.markdownVisionReader.hasUnsavedChanges() && !document.querySelector('#editorToggle').disabled;
    })()`, 'cancelled Reader refresh also keeps the editable draft');
    const cancelledRefreshState = await evaluate(window, `(() => {
      const doc = window.markdownVisionReader.getDocument();
      const store = window.__readerRefreshFailureStore;
      return { sameStore: doc.documentStore === store, disposed: store._disposed,
        dirty: window.markdownVisionReader.hasUnsavedChanges() };
    })()`);
    assert.deepEqual(cancelledRefreshState, { sameStore: true, disposed: false, dirty: true },
      'cancelling a same-document Reader refresh retains the live store and unsaved draft');
    await click('#editorToggle');
    await waitFor(window, `document.body.classList.contains('is-editing')
      && document.querySelector('#markdownSource').value.includes('Unsaved needle')`, 'reopen the draft after cancelling');
    await click('#editorSave');
    await waitFor(window, `window.__pagedEditorHarness.lastSavedSession === 'paged-saved-3'
      && !window.markdownVisionReader.hasUnsavedChanges()`, 'save the preserved draft after failure and cancellation');
    await evaluate(window, 'window.__pagedEditorHarness.advanceRevisionOnDrain = true');
    await click('#editorSaveAs');
    await waitFor(window, `(() => { const state = window.__pagedEditorHarness.saveAs;
      const doc = window.markdownVisionReader.getDocument();
      return state?.saveAs === true && doc?.name === 'paged-copy.md' && doc.documentStore
        && !window.markdownVisionReader.hasUnsavedChanges(); })()`, 'store-backed Save As streams and rebinds the shared store');
    const pagedSaveAs = await evaluate(window, `(() => {
      const state = window.__pagedEditorHarness.saveAs;
      return { saveAs: state.saveAs, documentId: state.documentId, length: state.byteLength,
        hasSavedDraft: state.text.includes('Unsaved needle'), mediaReferences: state.imageReferences,
        hasDrainedDraft: state.text.includes('Pending Save As draft'),
        requiredMediaReferences: state.requiredImageReferences, chunks: state.chunkCount,
        labelSave: window.__pagedEditorHarness.saveAsBegin?.labels?.save };
    })()`);
    assert.equal(pagedSaveAs.saveAs, true, 'store-backed Save As selects the streaming host path');
    assert.equal(pagedSaveAs.documentId, 'paged-ui-document', 'Save As uses the current document identity');
    assert.equal(pagedSaveAs.hasSavedDraft, true, 'Save As includes the latest shared-store draft');
    assert.equal(pagedSaveAs.hasDrainedDraft, true, 'Save As includes edits committed while draining the editor');
    assert.ok(pagedSaveAs.mediaReferences.includes('mv-01234567-89ab-cdef-0123-456789abcdef.png'),
      'Save As carries managed media references from the paged document');
    assert.equal(pagedSaveAs.mediaReferences.filter((name) => name === 'mv-01234567-89ab-cdef-0123-456789abcdef.png').length, 1,
      'Save As deduplicates media references repeated in link syntax and comments');
    assert.ok(pagedSaveAs.requiredMediaReferences.includes('mv-01234567-89ab-cdef-0123-456789abcdef.png'),
      'the bounded stream marks current-text media references as required');
    assert.ok(pagedSaveAs.chunks > 1, 'Save As sends multiple bounded revision chunks');
    assert.equal(typeof pagedSaveAs.labelSave, 'string', 'Save As carries localized labels to the host dialog');
    await evaluate(window, `(() => {
      const store = window.markdownVisionReader.getDocument().documentStore;
      return store.replaceRange(store.length, store.length, '\\nCancel probe');
    })()`);
    await evaluate(window, 'window.__pagedEditorHarness.pauseSaveAs = true');
    await click('#editorSaveAs');
    await waitFor(window, 'window.__pagedEditorHarness.saveAsChunkStarted === true', 'Save As chunk before cancellation');
    await click('#editorCancelSave');
    await waitFor(window, 'window.__pagedEditorHarness.saveAsCanceled === true', 'Save As staging cancellation cleanup');
    await waitFor(window, `window.markdownVisionReader.getDocument()?.documentStore
      && window.markdownVisionReader.hasUnsavedChanges() && !window.markdownVisionReader.isSaving?.()`,
    'cancelled Save As retains the editable store and dirty draft');
    await evaluate(window, `(() => {
      window.__pagedEditorHarness.storeBeforeFailedRebind = window.markdownVisionReader.getDocument().documentStore;
      window.__pagedEditorHarness.failNextSaveAsRebind = true;
    })()`);
    await click('#editorSaveAs');
    await waitFor(window, `window.__pagedEditorHarness.committedSaveWithoutSession === true
      && !window.markdownVisionReader.isSaving?.()
      && !window.markdownVisionReader.hasUnsavedChanges()`,
      'Save As commit survives an unavailable read-session rebind');
    const committedNoRebind = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader;
      const doc = reader.getDocument();
      const source = document.querySelector('#markdownSource');
      const savedText = window.__pagedEditorHarness.saveAs.text;
      const tail = await doc.documentStore.readTextRange(Math.max(0, doc.documentStore.length - 64),
        doc.documentStore.length, { maxChars: 64 });
      return { sameStore: doc.documentStore === window.__pagedEditorHarness.storeBeforeFailedRebind,
        storeDisposed: doc.documentStore?._disposed === true, dirty: reader.hasUnsavedChanges(),
        committedDraft: savedText.includes('Unsaved needle') && savedText.includes('Cancel probe'),
        liveDraft: tail.includes('Cancel probe'),
        fileName: doc.name, imageBase: doc.imageBase, title: document.title,
        visibleName: document.querySelector('#fileName').textContent,
        sourceReadOnly: source.readOnly, toggleDisabled: document.querySelector('#editorToggle').disabled,
        saveAsDisabled: document.querySelector('#editorSaveAs').disabled,
        message: document.querySelector('#editorSaveError').textContent };
    })()`);
    assert.deepEqual(committedNoRebind, { sameStore: true, storeDisposed: false, dirty: false,
      committedDraft: true, liveDraft: true,
      fileName: 'committed-without-session.md', imageBase: 'https://saved-images.invalid/committed/',
      title: 'committed-without-session.md', visibleName: 'committed-without-session.md',
      sourceReadOnly: true, toggleDisabled: true, saveAsDisabled: false,
      message: 'Saved — Could not open document' },
    'committed Save As keeps the saved draft, updates destination metadata, and exposes the reopen limitation');
    await click('#editorSaveAs');
    await waitFor(window, `(() => {
      const doc = window.markdownVisionReader.getDocument();
      return doc?.name === 'paged-copy.md'
        && doc.documentStore !== window.__pagedEditorHarness.storeBeforeFailedRebind
        && !window.markdownVisionReader.hasUnsavedChanges() && !document.querySelector('#markdownSource').readOnly
        && !document.querySelector('#editorToggle').disabled;
    })()`, 'Save As retry reopens and rebinds the committed draft', 30000);
    await evaluate(window, 'delete window.__readerRefreshFailureStore');
    await evaluate(window, `(async () => (await __act(window.markdownVisionReader.showDocument('# Harness end\\n', 'harness-end.md'))))()`);
    await evaluate(window, `(() => {
      for (const [name, value] of Object.entries(window.__pagedEditorHarness.originalDesktop)) window.desktop[name] = value;
      window.__pagedEditorHarness.editorPrototype.rebind = window.__pagedEditorHarness.originalRebind;
      window.__pagedEditorHarness.editorPrototype.drain = window.__pagedEditorHarness.originalDrain;
      delete window.__pagedEditorHarness;
    })()`);
    if (pagedEditOnly) {
      const storeRenderFailure = await evaluate(window, `new Promise(async (resolve, reject) => {
        const reader = window.markdownVisionReader;
        const source = 'x'.repeat(300 * 1024);
        const bytes = new TextEncoder().encode(source);
        let closeCalls = 0;
        const store = window.MarkdownVisionOpenDocumentStore.OpenDocumentStore.open({
          byteLength: bytes.length, chunkBytes: 256 * 1024,
          async readRange(offset) { return bytes.subarray(offset, offset + 256 * 1024); },
          async closeSession() { closeCalls += 1; },
        }, { pageBytes: 256 * 1024, cacheBytes: 1024 * 1024 });
        await store.ready;
        window.__storeRenderFailureStore = store;
        const OriginalWorker = window.Worker;
        window.Worker = new Proxy(OriginalWorker, {
          construct(target, args, newTarget) {
            const worker = Reflect.construct(target, args, newTarget);
            const postMessage = worker.postMessage.bind(worker);
            worker.postMessage = (message, ...rest) => {
              if (message.type === 'stream-chunk') {
                setTimeout(() => worker.onmessage?.({ data: { type: 'error', code: 'MARKDOWN_BLOCK_TOO_LARGE',
                  message: 'injected oversized paragraph' } }), 0);
                return;
              }
              return postMessage(message, ...rest);
            };
            return worker;
          },
        });
        const timer = setTimeout(() => reject(new Error('Store-backed render failure recovery timed out: '
          + JSON.stringify({ renderFailed, loading: reader.getDocument()?.loading,
            partial: reader.getDocument()?.partial, rendering: reader.isLargeDocumentRendering(),
            fallback: document.querySelector('#markdownOutput pre.reader-page-source-fallback')?.textContent.length,
            label: document.querySelector('#documentOpenLabel')?.textContent,
            storeDisposed: store._disposed, closeCalls }))), 30000);
        let renderFailed = false;
        const onFailure = () => { renderFailed = true; window.Worker = OriginalWorker; };
        document.addEventListener('markdownvision:largedocumentrenderfailed', onFailure, { once: true });
        if (document.body.classList.contains('is-editing')) {
          document.querySelector('#editorToggle').click();
          const deactivateDeadline = Date.now() + 10000;
          while (document.body.classList.contains('is-editing') && Date.now() < deactivateDeadline) {
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
        }
        reader.showDocument('', 'oversized-paragraph.md', 'store-render-failure', '', false,
          { loading: true, partial: true, documentStore: store });
        const finish = () => {
          const documentState = reader.getDocument();
          const fallback = document.querySelector('#markdownOutput pre.reader-page-source-fallback');
          const label = document.querySelector('#documentOpenLabel');
          const progress = document.querySelector('#documentOpenProgress');
          if (!renderFailed || documentState?.loading || !fallback || !label?.textContent.includes('Loading stopped')) {
            setTimeout(finish, 10);
            return;
          }
          clearTimeout(timer);
          resolve({ retainedStore: documentState.documentStore === store, partial: documentState.partial,
            storeDisposed: store._disposed, closeCalls, fallbackLength: fallback.textContent.length,
            fallbackMatches: fallback.textContent === source.slice(0, 64 * 1024),
            toggleDisabled: document.querySelector('#editorToggle').disabled,
            statusHidden: document.querySelector('#documentOpenStatus').hidden,
            progressHidden: progress.hidden, label: label.textContent, sourceLength: store.length });
        };
        requestAnimationFrame(finish);
      })`);
      assert.equal(storeRenderFailure.retainedStore && storeRenderFailure.partial && !storeRenderFailure.storeDisposed, true,
        'an oversized store-backed block keeps the full source model after Reader rendering fails');
      assert.equal(storeRenderFailure.closeCalls, 0, 'the recoverable source session stays open');
      assert.equal(storeRenderFailure.fallbackMatches, true,
        'a bounded raw Markdown preview remains visible when no rendered page could be produced');
      assert.equal(storeRenderFailure.toggleDisabled, false, 'the user can enter the bounded editor after a render failure');
      assert.equal(storeRenderFailure.statusHidden, false, 'the incomplete preview state remains visible');
      assert.equal(storeRenderFailure.progressHidden, true, 'failed rendering clears the stale progress bar');
      assert.equal(storeRenderFailure.label, await evaluate(window,
        "interfaceText('Loading stopped. This preview is incomplete.')"),
      'the status clearly labels the retained source preview as incomplete');
      const partialMetadataUpdate = await evaluate(window, `(() => {
        const reader = window.markdownVisionReader;
        const before = reader.getDocument();
        const updated = reader.updateCurrentDocumentMetadata(before.documentId,
          { name: 'partial-saved.md', imageBase: 'https://saved.invalid/partial/' });
        const after = reader.getDocument();
        const result = { updated, sameStore: before.documentStore === after.documentStore,
          loading: after.loading, partial: after.partial,
          sourceLength: after.sourceLength, name: after.name, imageBase: after.imageBase,
          title: document.title, visibleName: document.querySelector('#fileName').textContent };
        reader.updateCurrentDocumentMetadata(before.documentId,
          { name: before.name, imageBase: before.imageBase });
        return result;
      })()`);
      assert.equal(partialMetadataUpdate.updated, true, 'metadata-only Save As completion finds the current document');
      assert.equal(partialMetadataUpdate.sameStore, true, 'metadata-only completion keeps the same source store');
      assert.equal(partialMetadataUpdate.loading, false, 'metadata-only completion preserves settled loading state');
      assert.equal(partialMetadataUpdate.partial, true, 'metadata-only completion preserves incomplete Reader state');
      assert.equal(partialMetadataUpdate.sourceLength, storeRenderFailure.sourceLength,
        'metadata-only completion preserves the source length');
      assert.equal(partialMetadataUpdate.name, 'partial-saved.md', 'metadata-only completion updates the saved name');
      assert.equal(partialMetadataUpdate.imageBase, 'https://saved.invalid/partial/',
        'metadata-only completion updates the destination image base');
      assert.equal(partialMetadataUpdate.title, 'partial-saved.md', 'metadata-only completion updates the window title');
      assert.equal(partialMetadataUpdate.visibleName, 'partial-saved.md', 'metadata-only completion updates the visible document name');
      const beforeFailureEditorState = await evaluate(window,
        'document.body.classList.contains("is-editing")');
      if (!beforeFailureEditorState) await click('#editorToggle');
      try {
        await waitFor(window, `document.body.classList.contains('is-editing')
          && document.querySelector('#markdownSource')?.value.length > 0
          && !document.querySelector('#editorToggle').disabled`,
        'the retained store still hydrates the bounded Markdown editor after the Reader failure');
      } catch (error) {
        const state = await evaluate(window, `(() => { const doc = window.markdownVisionReader.getDocument();
          return { editing: document.body.classList.contains('is-editing'),
            sourceLength: document.querySelector('#markdownSource')?.value.length,
            sourceReadOnly: document.querySelector('#markdownSource')?.readOnly,
            toggleDisabled: document.querySelector('#editorToggle')?.disabled,
            saveError: document.querySelector('#editorSaveError')?.textContent,
            storeRetained: doc?.documentStore === window.__storeRenderFailureStore,
            loading: doc?.loading, partial: doc?.partial,
            status: document.querySelector('#documentOpenLabel')?.textContent } })()`);
        throw new Error(`${error.message}: ${JSON.stringify(state)}`);
      }
      await evaluate(window, `(__act(window.markdownVisionReader.showDocument('# Harness end\\n', 'harness-end.md')))`);
      safeLog('log', 'Focused paged-editor Find/Save/rebind checks passed.');
      return;
    }
    const streamedOversizedFence = await evaluate(window, `new Promise((resolve, reject) => {
      const reader = window.markdownVisionReader;
      const startedInEdit = document.body.classList.contains('is-editing');
      if (startedInEdit) document.querySelector('#editorToggle').click();
      const pausedAfterReaderHandoff = largeMarkdownPaused;
      const fence = String.fromCharCode(96).repeat(3);
      const source = '# Before code\\n\\n' + fence + 'js\\n' + String.fromCodePoint(0x1f600).repeat(525_000)
        + '\\n' + fence + '\\n\\n# After code\\n';
      const readSizes = [];
      const originalWorker = window.Worker;
      const workerTraffic = { sent: [], received: [] };
      window.Worker = new Proxy(originalWorker, {
        construct(target, args, newTarget) {
          const worker = Reflect.construct(target, args, newTarget);
          const postMessage = worker.postMessage.bind(worker);
          worker.postMessage = (message, ...rest) => {
            if (String(message?.type || '').startsWith('stream-')) workerTraffic.sent.push(message.type);
            return postMessage(message, ...rest);
          };
          worker.addEventListener('message', ({ data }) => {
            if (String(data?.type || '').startsWith('stream-')) workerTraffic.received.push(data.type);
          });
          return worker;
        },
      });
      const store = {
        length: source.length,
        needsDocumentContext: false,
        async readTextRange(start, end) {
          readSizes.push(end - start);
          if (end - start > 256 * 1024) throw new Error('unbounded source read');
          return source.slice(start, end);
        },
        async dispose() { this.disposed = true; },
      };
      const fail = (event) => {
        clearTimeout(timer);
        reject(new Error('Oversized code block render failed: ' + (event.detail?.message || 'unknown renderer error')));
      };
      const timer = setTimeout(() => reject(new Error('Oversized code block render timed out: ' + JSON.stringify({
        reads: readSizes.length, lastRead: readSizes.at(-1), maxRead: Math.max(0, ...readSizes),
        rendering: reader.isLargeDocumentRendering(), loading: reader.getDocument()?.loading,
        partial: reader.getDocument()?.partial,
        sections: document.querySelectorAll('#markdownOutput .large-markdown-section').length,
        workerPresent: typeof largeMarkdownWorker !== 'undefined' && Boolean(largeMarkdownWorker),
        workerTraffic,
        paused: largeMarkdownPaused,
        editing: document.body.classList.contains('is-editing'),
        view: document.querySelector('#editorPanes').dataset.view,
        progress: document.querySelector('#documentOpenProgress')?.value,
        status: document.querySelector('#documentOpenLabel')?.textContent,
      }))), 30000);
      document.addEventListener('markdownvision:largedocumentrenderfailed', (event) => {
        window.Worker = originalWorker;
        fail(event);
      }, { once: true });
      document.addEventListener('markdownvision:largedocumentrendered', () => {
        clearTimeout(timer);
        window.Worker = originalWorker;
        document.removeEventListener('markdownvision:largedocumentrenderfailed', fail);
        const codePages = [...document.querySelectorAll('#markdownOutput pre.large-code-fragment')];
        const pre = codePages[0];
        const lastPre = codePages.at(-1);
        const segments = codePages.flatMap((page) => [...(page.querySelector(':scope > code')?.children || [])]);
        let sourceCursor = source.indexOf(fence + 'js\\n') + (fence + 'js\\n').length;
        let visibleCursor = 0;
        const codeRangesValid = segments.every((segment) => {
          const start = Number(segment.dataset.sourceStart);
          const end = Number(segment.dataset.sourceEnd);
          const visibleStart = Number(segment.dataset.visibleStart);
          const visibleEnd = Number(segment.dataset.visibleEnd);
          const valid = start === sourceCursor && visibleStart === visibleCursor
            && end - start === visibleEnd - visibleStart && end - start === segment.textContent.length;
          sourceCursor = end;
          visibleCursor = visibleEnd;
          return valid;
        });
        resolve({ startedInEdit, pausedAfterReaderHandoff, pausedAtCompletion: largeMarkdownPaused,
          reads: readSizes.length, maxReadSize: Math.max(...readSizes), sourceLength: source.length,
          textLength: codePages.reduce((length, page) =>
            length + (page.querySelector(':scope > code')?.textContent.length || 0), 0),
          codeRangesValid, codeBodyStart: source.indexOf(fence + 'js\\n') + (fence + 'js\\n').length,
          codeBodyEnd: sourceCursor, codeBodyEndExpected: source.indexOf(fence + '\\n\\n# After code\\n'),
          codeVisibleLength: visibleCursor,
          codeInfo: pre?.dataset.codeInfo, terminalNewline: lastPre?.dataset.codeTerminalNewline,
          detected: pre?.dataset.codeDetected, controls: Boolean(pre?.querySelector('.code-block-controls')),
          after: [...document.querySelectorAll('#markdownOutput h1')].at(-1)?.textContent,
          lastEnd: Number(document.querySelector('#markdownOutput .large-markdown-section:last-child')?.dataset.sourceEnd),
        });
      }, { once: true });
      reader.showDocument('', 'oversized-fence.md', 'oversized-fence-id', '', false, { documentStore: store });
    })`);
    assert.ok(streamedOversizedFence.reads > 3, 'large fenced code uses bounded store range reads');
    assert.ok(streamedOversizedFence.maxReadSize > 64 * 1024 && streamedOversizedFence.maxReadSize <= 256 * 1024,
      'render source reads align with the bounded 256 KiB worker page size');
    assert.equal(streamedOversizedFence.textLength, 1_050_001, 'a single long code line renders without materializing its full block');
    assert.equal(streamedOversizedFence.codeRangesValid, true,
      'every rendered code segment keeps contiguous document-wide source and visible-text offsets');
    assert.equal(streamedOversizedFence.codeBodyEnd, streamedOversizedFence.codeBodyEndExpected,
      'streamed code source ranges stop immediately before the closing fence');
    assert.equal(streamedOversizedFence.codeVisibleLength, streamedOversizedFence.textLength,
      'visible code offsets account for the complete rendered body');
    assert.equal(streamedOversizedFence.codeInfo, 'js');
    assert.equal(streamedOversizedFence.terminalNewline, 'true');
    assert.equal(streamedOversizedFence.detected, '', 'large code skips an unbounded syntax-detection scan');
    assert.equal(streamedOversizedFence.controls, true, 'the completed large code block retains its copy and language controls');
    assert.equal(streamedOversizedFence.after, 'After code', 'GFM rendering resumes after the large code fence');
    assert.equal(streamedOversizedFence.lastEnd, streamedOversizedFence.sourceLength,
      'the code and surrounding Markdown cover the entire source');
    const referencedPagedRender = await evaluate(window, `new Promise(async (resolve, reject) => {
      const reader = window.markdownVisionReader;
      const OriginalWorker = window.Worker;
      const protocols = { stream: 0, legacy: 0 };
      window.Worker = new Proxy(OriginalWorker, {
        construct(target, args, newTarget) {
          const worker = Reflect.construct(target, args, newTarget);
          const postMessage = worker.postMessage.bind(worker);
          worker.postMessage = (message, ...rest) => {
            if (message.type === 'stream-start') protocols.stream++;
            if (message.type === 'start') protocols.legacy++;
            return postMessage(message, ...rest);
          };
          return worker;
        },
      });
      const source = '[go][later]\\n\\n' + ('x'.repeat(1024) + '\\n\\n').repeat(1100) + '[later]: https://example.test/target\\n';
      const timer = setTimeout(() => reject(new Error('Forward-reference render timed out')), 20000);
      document.addEventListener('markdownvision:largedocumentrendered', () => {
        clearTimeout(timer);
        window.Worker = OriginalWorker;
        resolve({ protocols, href: document.querySelector('#markdownOutput a')?.getAttribute('href') });
      }, { once: true });
      await __act(reader.showDocument(source, 'forward-reference.md'));
    })`);
    assert.deepEqual(referencedPagedRender.protocols, { stream: 1, legacy: 0 },
      'the scan collects definitions, so pages with forward references render in one pass');
    assert.equal(referencedPagedRender.href, 'https://example.test/target', 'forward references resolve across streamed pages');
    const recoveredRender = await evaluate(window, `new Promise(async (resolve, reject) => {
      const reader = window.markdownVisionReader;
      const output = document.querySelector('#markdownOutput');
      const originalAppend = output.append;
      let throwOnSection = true;
      output.append = function(...nodes) {
        if (throwOnSection && nodes.some((node) => node instanceof Element && node.matches('.large-markdown-section'))) {
          throwOnSection = false;
          throw new RangeError('simulated renderer memory pressure');
        }
        return originalAppend.apply(this, nodes);
      };
      const timer = setTimeout(() => reject(new Error('Graceful render recovery timed out')), 20000);
      document.addEventListener('markdownvision:largedocumentrenderfailed', () => {
        clearTimeout(timer);
        output.append = originalAppend;
        resolve({
          sections: output.querySelectorAll('.large-markdown-section').length,
          status: document.querySelector('#documentOpenLabel').textContent,
        });
      }, { once: true });
      await __act(reader.showDocument('# Safe preview\\n\\n' + ('x'.repeat(1024) + '\\n\\n').repeat(1100), 'render-pressure.md'));
    })`);
    await waitFor(window, 'document.querySelector("#markdownOutput .reader-page-source-fallback")?.textContent.startsWith("# Safe preview")',
      'a failed render leaves a bounded preview of the source');
    assert.equal(recoveredRender.sections, 0, 'render allocation failure releases appended page DOM');
    assert.equal(recoveredRender.status, 'Loading stopped. This preview is incomplete.',
      'render allocation failure is reported in the live status');
    await evaluate(window, `(async () => {
      if (document.body.classList.contains('is-editing')) await __act(document.querySelector('#editorToggle').click());
      window.__oversizeProtocols = { stream: 0, legacy: 0 };
      window.__originalWorker = window.Worker;
      window.Worker = new Proxy(window.__originalWorker, {
        construct(target, args, newTarget) {
          const worker = Reflect.construct(target, args, newTarget);
          const postMessage = worker.postMessage.bind(worker);
          worker.postMessage = (message, ...rest) => {
            if (message.type === 'stream-start') window.__oversizeProtocols.stream++;
            if (message.type === 'start') window.__oversizeProtocols.legacy++;
            return postMessage(message, ...rest);
          };
          return worker;
        },
      });
      const padding = '~~~\\n' + 'x'.repeat(1_000_020) + '\\n~~~\\n\\n';
      (await __act(window.markdownVisionReader.showDocument('Find **this** phrase.\\n\\nFind\\n\\nthis phrase.\\n\\n' + padding
        + 'Find *this* phrase near the end.\\n\\n' + 'marker '.repeat(20_001) + '\\n\\n**mark**er at the end.', 'streamed-search.md')));
      if (document.querySelector('#searchPanel').hidden) await __act(document.querySelector('#searchButton').click());
      const search = document.querySelector('#searchInput');
      search.value = 'find this phrase';
      await __act(search.dispatchEvent(new Event('input', { bubbles: true })));
    })()`);
    await waitFor(window, 'searchMatchCount === 2', 'streamed search finds phrases crossing inline formatting', 15000);
    const firstStreamMatch = await evaluate(window, '[...CSS.highlights.get("markdown-search-active")][0].toString()');
    assert.equal(firstStreamMatch, 'Find this phrase');
    await evaluate(window, '(__act(document.querySelector("#nextSearchMatch").click()))');
    // The index moves at once; the highlight follows when the far page mounts.
    await waitFor(window, 'activeSearchMatchIndex === 1 && [...(CSS.highlights.get("markdown-search-active") || [])][0]?.startContainer.parentElement?.textContent === "Find this phrase near the end."',
      'streamed search activates the next cross-format match', 5000);
    const lastStreamMatch = await evaluate(window, `(() => {
      const active = CSS.highlights.get('markdown-search-active');
      const match = active && [...active][0];
      return { index: activeSearchMatchIndex, count: searchMatchCount, text: match?.toString() || null,
        paragraph: match?.startContainer.parentElement?.textContent || null };
    })()`);
    assert.deepEqual(lastStreamMatch, { index: 1, count: 2,
      text: 'Find this phrase', paragraph: 'Find this phrase near the end.' });
    await evaluate(window, `(async () => {
      const search = document.querySelector('#searchInput');
      search.value = 'marker';
      await __act(search.dispatchEvent(new Event('input', { bubbles: true })));
    })()`);
    await waitFor(window, 'searchMatchCount === 20002', 'streamed search counts every match beyond the old cap', 15000);
    const oversizeProtocols = await evaluate(window, `(() => {
      window.Worker = window.__originalWorker;
      return window.__oversizeProtocols;
    })()`);
    assert.equal(oversizeProtocols.stream, 1, 'oversized blocks are checked by the page protocol first');
    assert.equal(oversizeProtocols.legacy, 0, 'an oversized fence stays on bounded streaming without invoking the full-document parser');
    await evaluate(window, '(__act(document.querySelector("#previousSearchMatch").click()))');
    await waitFor(window, '[...(CSS.highlights.get("markdown-search-active") || [])][0]?.startContainer.parentElement?.closest("p")?.textContent === "marker at the end."',
      'streamed search reaches the last of many matches', 15000);
    const lastFrequentMatch = await evaluate(window, `(() => {
      const match = [...CSS.highlights.get('markdown-search-active')][0];
      return { text: match.toString(), paragraph: match.startContainer.parentElement.closest('p').textContent };
    })()`);
    assert.deepEqual(lastFrequentMatch, { text: 'marker', paragraph: 'marker at the end.' });
    await evaluate(window, '(__act(document.querySelector("#nextSearchMatch").click()))');
    assert.equal(await evaluate(window, 'activeSearchMatchIndex'), 0, 'navigation wraps from the last result to the first');
    await evaluate(window, `(async () => {
      const output = document.querySelector('#markdownOutput');
      output.replaceChildren(document.createTextNode('marker '.repeat(1_000_001)));
      const search = document.querySelector('#searchInput');
      search.value = 'marker';
      window.__denseSearchStartedAt = performance.now();
      await __act(search.dispatchEvent(new Event('input', { bubbles: true })));
    })()`);
    await waitFor(window, 'searchMatchCount === 1_000_001', 'reader search counts one million matches without retaining a range per result', 30000);
    await click('#previousSearchMatch');
    const denseSearchLastMatch = await evaluate(window, `(() => {
      const active = CSS.highlights.get('markdown-search-active');
      const range = active && [...active][0];
      return { index: activeSearchMatchIndex, count: searchMatchCount,
        activeRangeCount: active?.size || 0, passiveRangeCount: CSS.highlights.get('markdown-search')?.size || 0,
        text: range?.toString(), offset: range?.startOffset,
        elapsedMs: performance.now() - window.__denseSearchStartedAt };
    })()`);
    const { elapsedMs, ...denseSearchState } = denseSearchLastMatch;
    assert.deepEqual(denseSearchState, { index: 1_000_000, count: 1_000_001,
      activeRangeCount: 1, passiveRangeCount: 0, text: 'marker', offset: 7_000_000 },
    'checkpoint replay reaches the last of one million matches without keeping one DOM range per result');
    safeLog('log', `One million dense reader matches counted and navigated in ${Math.round(elapsedMs)} ms.`);
    const largeCodeCopy = await evaluate(window, `(async () => {
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      code.textContent = 'small code';
      const controls = document.createElement('div');
      controls.className = 'code-block-controls';
      const button = document.createElement('button');
      button.className = 'code-copy-button';
      controls.append(button);
      pre.append(code, controls);
      document.body.append(pre);
      const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
      let copied = [];
      Object.defineProperty(navigator, 'clipboard', { configurable: true,
        value: { writeText: async (text) => { copied.push(text); } } });
      let cloneCalls = 0;
      pre.cloneNode = () => { cloneCalls++; throw new Error('copy must not clone the code block'); };
      await __act(button.click());
      await new Promise((resolve) => setTimeout(resolve, 0));
      const successfulCopy = document.getElementById('codeCopyStatus')?.textContent;
      const originalWalker = document.createTreeWalker;
      document.createTreeWalker = () => {
        let read = false;
        return { currentNode: null, nextNode() {
          if (read) return false;
          read = true;
          this.currentNode = { data: { length: MAX_CODE_COPY_CHARS + 1 } };
          return true;
        } };
      };
      await __act(button.click());
      await new Promise((resolve) => setTimeout(resolve, 0));
      document.createTreeWalker = originalWalker;
      const rejectedCopy = document.getElementById('codeCopyStatus')?.textContent;
      pre.remove();
      if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
      else delete navigator.clipboard;
      return { copied, cloneCalls, successfulCopy, rejectedCopy };
    })()`);
    assert.deepEqual(largeCodeCopy, { copied: ['small code'], cloneCalls: 0,
      successfulCopy: 'Code copied', rejectedCopy: 'Could not copy code' },
    'copy reads code without cloning the pre and rejects payloads above its bounded clipboard budget');
    await evaluate(window, '(__act(document.querySelector("#closeSearch").click()))');
    const streamProgress = await evaluate(window, `new Promise((resolve, reject) => {
      const worker = new Worker('large-markdown-worker.js');
      const source = '# Heading\\n\\n| A | B |\\n| --- | --- |\\n' + '| row | value |\\n'.repeat(4000) + '\\nAfter.';
      const progress = [];
      let tableStart, tableEnd, rowBatches = 0;
      const timer = setTimeout(() => { worker.terminate(); reject(new Error('Progress check timed out')); }, 20000);
      worker.onmessage = ({data}) => {
        if (data.type === 'error') { clearTimeout(timer); worker.terminate(); reject(new Error(data.message)); return; }
        if (data.type !== 'batch') return;
        progress.push(data.progress);
        if (data.tableStart) { tableStart = data.sourceStart; tableEnd = data.sourceEnd; }
        if (data.rows !== undefined) rowBatches++;
        if (data.done) { clearTimeout(timer); worker.terminate(); resolve({progress, tableStart, tableEnd, rowBatches, length: source.length}); }
        else worker.postMessage({type: 'next'});
      };
      worker.postMessage({type: 'start', source});
    })`);
    assert.ok(streamProgress.rowBatches > 1, 'large tables render in multiple batches');
    assert.ok(streamProgress.progress.every((value, index, values) => value >= 0 && value <= 1 && (!index || value >= values[index - 1])),
      'loading progress is bounded and never moves backwards: ' + JSON.stringify(streamProgress.progress));
    assert.equal(streamProgress.progress.at(-1), 1, 'loading progress finishes at 100%');
    assert.ok(streamProgress.tableEnd > streamProgress.tableStart, 'streamed table retains its full source range');
    const workerGfm = await evaluate(window, `new Promise((resolve, reject) => {
      const worker = new Worker('large-markdown-worker.js');
      const timer = setTimeout(() => { worker.terminate(); reject(new Error('GFM worker timed out')); }, 20000);
      let html = '';
      worker.onmessage = ({data}) => {
        if (data.type === 'error') { clearTimeout(timer); worker.terminate(); reject(new Error(data.message)); return; }
        if (data.type !== 'batch') return;
        html += data.html || '';
        if (data.done) { clearTimeout(timer); worker.terminate(); resolve(html); }
        else worker.postMessage({type: 'next'});
      };
      worker.onerror = (event) => { clearTimeout(timer); worker.terminate(); reject(new Error(event.message)); };
      worker.postMessage({type: 'start', source: '> - [x] task\\n\\n~old~ www.example.notarealtld\\n\\n<iframe src="https://example.com"></iframe>\\n\\n> [!TIP]\\n> useful\\n\\n~~~\\nline\\n\\n\\n~~~', options: {locale: 'en', alertLabels: {tip: 'Tip'}}});
    })`);
    assert.match(workerGfm, /<input[^>]*checked/, 'large-document worker decorates quoted tasks');
    assert.match(workerGfm, /<del>old<\/del>/, 'large-document worker parses single-tilde strikethrough');
    assert.match(workerGfm, /href="http:\/\/www\.example\.notarealtld"/, 'large-document worker recognizes GFM autolinks');
    assert.match(workerGfm, /&lt;iframe/, 'large-document worker applies GFM HTML filtering');
    assert.match(workerGfm, /markdown-alert-tip/, 'large-document worker renders GitHub alerts');
    assert.match(workerGfm, /<code>line\n\n\n<\/code>/, 'large-document worker retains trailing code blank lines');
    safeLog('log', 'Checking oversized code blocks.');
    const oversizedFence = await evaluate(window, `new Promise((resolve, reject) => {
      const worker = new Worker('large-markdown-worker.js');
      const timer = setTimeout(() => { worker.terminate(); reject(new Error('Oversized code worker timed out')); }, 20000);
      worker.onmessage = ({data}) => {
        if (data.type === 'error') { clearTimeout(timer); worker.terminate(); reject(new Error(data.message)); return; }
        if (data.code) {
          const result = { terminal: data.code.terminalNewline, trailing: data.code.text.endsWith('\\n\\n\\n'), length: data.code.text.length };
          clearTimeout(timer); worker.terminate(); resolve(result);
        } else if (data.done) { clearTimeout(timer); worker.terminate(); reject(new Error('Oversized code block was not streamed')); }
        else worker.postMessage({type: 'next'});
      };
      worker.onerror = (event) => { clearTimeout(timer); worker.terminate(); reject(new Error(event.message)); };
      worker.postMessage({type: 'start', source: '\x60\x60\x60\\n' + 'x'.repeat(1000002) + '\\n\\n\\n\x60\x60\x60'});
    })`);
    assert.deepEqual(oversizedFence, { terminal: true, trailing: true, length: 1000005 },
      'oversized streamed code blocks retain trailing blank lines');
    safeLog('log', 'Checking that one document engine handles every size.');
    const engineSizes = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader;
      const toggle = document.querySelector('#editorToggle');
      const source = document.querySelector('#markdownSource');
      const Editor = window.MarkdownVisionPagedSourceEditor;
      const results = [];
      const paragraph = 'Source text remains available when editing starts. '.repeat(200) + '\\n\\n';
      for (const [name, markdown] of [['empty', ''], ['note', '# Note\\n\\nOne line.'], ['large', paragraph.repeat(130)]]) {
        if (document.body.classList.contains('is-editing')) await __act(toggle.click());
        document.querySelector('#editorPanes').dataset.view = 'source';
        await __act(reader.showDocument(markdown, name + '.md'));
        const { documentStore: store, content } = reader.getDocument();
        const result = { name, stored: store instanceof window.MarkdownVisionOpenDocumentStore.OpenDocumentStore,
          scanned: store.scanIndexAbandonedRevision === undefined, wholeText: content || '',
          length: store.length === markdown.length, sourceWhileReading: source.value.length };
        await __act(toggle.click());
        result.window = source.value.length <= Editor.MAX_WINDOW_CHARS && markdown.startsWith(source.value)
          && (source.value.length > 0 || !markdown);
        source.setRangeText('Edited ', 0, 0, 'end');
        await __act(source.dispatchEvent(new Event('input', { bubbles: true })));
        result.dirty = reader.hasUnsavedChanges();
        await __act(toggle.click());
        result.sourceAfterReturn = source.value.length;
        result.dirtyAfterReturn = reader.hasUnsavedChanges();
        result.stored = result.stored && reader.getDocument().documentStore === store
          && await store.readTextRange(0, 7) === 'Edited ' && store.length === markdown.length + 7;
        result.rendered = document.querySelector('#markdownOutput').textContent.includes('Edited');
        await __act(toggle.click());
        result.reopened = source.value.startsWith('Edited ') && reader.hasUnsavedChanges();
        await __act(toggle.click());
        results.push(result);
      }
      return results;
    })()`);
    for (const result of engineSizes) {
      assert.deepEqual(result, { name: result.name, stored: true, scanned: true, wholeText: '', length: true,
        sourceWhileReading: 0, window: true, dirty: true, sourceAfterReturn: 0, dirtyAfterReturn: true,
        rendered: true, reopened: true }, 'a document of any size uses the same store, scan and editor');
    }
    const engineCommands = await evaluate(window, `(async () => {
      const reader = window.markdownVisionReader;
      const toggle = document.querySelector('#editorToggle');
      const source = document.querySelector('#markdownSource');
      const text = async () => { const store = reader.getDocument().documentStore; return store.readTextRange(0, store.length); };
      const results = {};
      // A list edit made in a dialog reaches the store.
      await __act(reader.showDocument('- [x] one', 'dialog-edit.md'));
      await __act(toggle.click());
      await __act(document.querySelector('.editor-views [data-view="visual"]').click());
      await __act(document.querySelector('#editorPreview [data-visual-edit="list-structure"]').click());
      const dialog = document.querySelector('#visualEditDialog');
      dialog.querySelector('select[name="operation"]').value = 'add';
      await __act(dialog.querySelector('form').requestSubmit());
      results.dialogEdit = (await text()).split('\\n').length === 2 && reader.hasUnsavedChanges();
      // Leaving the editor in the same moment as an edit keeps the edit.
      await __act(document.querySelector('.editor-views [data-view="source"]').click());
      source.value = 'Last words';
      source.dispatchEvent(new Event('input', { bubbles: true }));
      await __act(toggle.click());
      results.left = !document.body.classList.contains('is-editing');
      results.lastEdit = await text();
      // Undo reaches the edits made before a visit to the Reader.
      await __act(toggle.click());
      await __act(document.querySelector('[data-command="undo"]').click());
      results.undoAfterReader = (await text()).split('\\n').length === 2;
      await __act(document.querySelector('[data-command="redo"]').click());
      results.undoAfterReader &&= await text() === 'Last words';
      // Ctrl+S in the Reader saves the draft.
      await __act(toggle.click());
      const savesBefore = window.__desktopFixture.calls.filter(([name]) => name === 'save').length;
      await __act(document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true })));
      const draftSaves = () => window.__desktopFixture.calls.filter(([name]) => name === 'save').slice(savesBefore);
      for (let wait = 0; wait < 300 && (!draftSaves().length || reader.isSaving()); wait += 1) await new Promise((resolve) => setTimeout(resolve, 10));
      results.readerSave = draftSaves().length === 1 && draftSaves()[0][2] === 'Last words' && !reader.hasUnsavedChanges();
      if (document.body.classList.contains('is-editing')) await __act(toggle.click());
      // A selection recorded as a shorter document opens does not place its editor.
      await __act(reader.showDocument('A long first document.\\n\\nIts last words', 'first.md'));
      const lastWords = document.querySelector('#markdownOutput').querySelectorAll('p')[1].firstChild;
      window.getSelection().setBaseAndExtent(lastWords, 8, lastWords, 8);
      document.dispatchEvent(new Event('selectionchange'));
      reader.showDocument('Short', 'second.md');
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      await __act(toggle.click());
      results.shorterDocument = document.body.classList.contains('is-editing') && source.value === 'Short';
      await __act(toggle.click());
      // Formatting right after Enter, and inside lists and links.
      await __act(reader.showDocument('- one\\n- two\\n\\n[link](https://example.invalid)', 'formatting.md'));
      await __act(toggle.click());
      source.focus(); source.setSelectionRange(5, 5);
      source.setRangeText('\\n- new', 5, 5, 'end');
      source.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertLineBreak' }));
      source.setSelectionRange(0, '- one\\n- new\\n- two'.length);
      document.querySelector('[data-command="bold"]').click();
      await __act();
      results.listFormat = source.value;
      const link = source.value.indexOf('[link]');
      source.setSelectionRange(link, source.value.length);
      await __act(document.querySelector('[data-command="italic"]').click());
      results.linkFormat = source.value.slice(link);
      await __act(toggle.click());
      // An edit beside footnotes rescans its region and keeps the footer; an
      // edit to a footnote shows in it. Buttons in a kept footer still work.
      const notes = async (notesText, find, put) => {
        const debug = console.debug;
        const logged = [];
        console.debug = (...parts) => { logged.push(parts.join(' ')); debug.apply(console, parts); };
        try {
          await __act(reader.showDocument(notesText, 'notes.md'));
          const backs = () => [...document.querySelectorAll('#markdownOutput .footnotes')].map((part) => part.textContent).join('|');
          const before = backs();
          await __act(toggle.click());
          const text = source.value;
          const at = text.indexOf(find);
          source.setRangeText(put, at, at + find.length, 'end');
          await __act(source.dispatchEvent(new Event('input', { bubbles: true })));
          await __act(toggle.click());
          for (let wait = 0; wait < 500 && reader.isLargeDocumentRendering(); wait += 1) await new Promise((resolve) => setTimeout(resolve, 10));
          const output = document.querySelector('#markdownOutput');
          const footer = backs();
          const controls = [...output.querySelectorAll('.footnotes pre .code-language-select')];
          controls.forEach((select) => select.dispatchEvent(new Event('markdownvision:populate-languages')));
          return { region: logged.some((line) => /rescanned: \\d+ pages/.test(line)), same: footer === before, footer,
            separators: output.querySelectorAll('.footnotes-sep').length, buttons: output.querySelectorAll('.footnotes pre .code-block-controls').length,
            live: controls.every((select) => select.options.length > 2),
            numbers: [...output.querySelectorAll('.footnote-ref')].map((link) => link.textContent).join('') };
        } finally { console.debug = debug; }
      };
      const notesText = 'Start here.\\n\\nOne[^b], two[^a], again[^b].\\n\\n[^a]: Note A\\n\\n    ~~~js\\n    let a;\\n    ~~~\\n\\n[^b]: Note B\\n\\n## End\\n\\nLast.';
      const beside = await notes(notesText, 'Start', 'Begin');
      const inside = await notes(notesText, 'Note B', 'Note changed');
      const added = await notes(notesText, 'Start here.', 'Start[^a] here.');
      results.footnotes = { beside: [beside.region, beside.same, beside.separators, beside.buttons, beside.live, beside.numbers],
        inside: [inside.footer.includes('Note changed'), inside.separators, inside.numbers], added: [added.separators, added.numbers] };
      // The word count follows typing, Undo and Redo.
      await __act(reader.showDocument('one two three', 'words.md'));
      await __act(toggle.click());
      const countShown = async (count) => {
        const wanted = reader.wordCountLabel(count);
        for (let wait = 0; wait < 200 && document.querySelector('#editorStats').textContent !== wanted; wait += 1) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        return document.querySelector('#editorStats').textContent === wanted;
      };
      results.wordCount = [await countShown(3)];
      source.setRangeText(' four five', 13, 13, 'end');
      await __act(source.dispatchEvent(new Event('input', { bubbles: true })));
      results.wordCount.push(await countShown(5));
      await __act(document.querySelector('[data-command="undo"]').click());
      results.wordCount.push(source.value === 'one two three' && await countShown(3));
      await __act(document.querySelector('[data-command="redo"]').click());
      results.wordCount.push(source.value === 'one two three four five' && await countShown(5));
      await __act(toggle.click());
      // Save As carries the pictures that Undo can bring back.
      const calls = window.__desktopFixture.calls;
      const saves = () => calls.filter(([name]) => name === 'save');
      const picture = (digit) => 'mv-' + [8, 4, 4, 4, 12].map((length) => digit.repeat(length)).join('-') + '.png';
      await __act(reader.showDocument('![a](assets/' + picture('1') + ')', 'picture.md'));
      await __act(toggle.click());
      source.value = '![a](assets/' + picture('2') + ')';
      await __act(source.dispatchEvent(new Event('input', { bubbles: true })));
      let saved = saves().length;
      await __act(document.querySelector('#editorSaveAs').click());
      for (let wait = 0; wait < 200 && saves().length === saved; wait += 1) await new Promise((resolve) => setTimeout(resolve, 10));
      results.savedPictures = saves().at(-1)[4].sort().join() === [picture('1'), picture('2')].join();
      // A file with mixed line endings opens for editing; Save explains why
      // it needs a copy, and Save As writes one with consistent endings.
      for (let wait = 0; wait < 500 && reader.isSaving(); wait += 1) await new Promise((resolve) => setTimeout(resolve, 10));
      const bytes = new TextEncoder().encode('# Mixed\\r\\n\\r\\none\\ntwo\\r\\n');
      const { openMarkdownFile, readDocumentRange, closeDocumentReadSession } = window.desktop;
      window.desktop.openMarkdownFile = async () => ({ name: 'mixed.md', documentId: 'mixed-endings',
        fileSession: { id: 'mixed-endings', byteLength: bytes.length, chunkBytes: 32768 } });
      window.desktop.readDocumentRange = async (id, offset) => bytes.slice(offset, offset + 32768);
      window.desktop.closeDocumentReadSession = async () => {};
      document.querySelector('#openButton').click();
      for (let wait = 0; wait < 500 && (reader.getDocument().name !== 'mixed.md' || reader.getDocument().loading || toggle.disabled);
        wait += 1) await new Promise((resolve) => setTimeout(resolve, 10));
      await __act(toggle.click());
      source.setRangeText('X', source.value.length - 1, source.value.length - 1, 'end');
      await __act(source.dispatchEvent(new Event('input', { bubbles: true })));
      saved = saves().length;
      await __act(document.querySelector('#editorSave').click());
      results.mixedSave = saves().length === saved && document.querySelector('#editorSaveError').textContent
        .includes(reader.interfaceText('This file uses mixed line endings. Use Save As to create a copy with consistent line endings.'));
      await __act(document.querySelector('#editorSaveAs').click());
      for (let wait = 0; wait < 200 && saves().length === saved; wait += 1) await new Promise((resolve) => setTimeout(resolve, 10));
      const copy = saves().at(-1)[2];
      results.mixedCopy = copy.replace(/\\r\\n/g, '\\n') === '# Mixed\\n\\none\\ntwoX\\n'
        && [copy.replace(/\\r\\n/g, '\\n'), copy.replace(/\\r\\n/g, '\\n').replace(/\\n/g, '\\r\\n')].includes(copy);
      for (let wait = 0; wait < 500 && reader.isSaving(); wait += 1) await new Promise((resolve) => setTimeout(resolve, 10));
      Object.assign(window.desktop, { openMarkdownFile, readDocumentRange, closeDocumentReadSession });
      if (document.body.classList.contains('is-editing')) await __act(toggle.click());
      return results;
    })()`);
    assert.deepEqual(engineCommands, { dialogEdit: true, left: true, lastEdit: 'Last words', undoAfterReader: true, readerSave: true, shorterDocument: true,
      listFormat: '**- one**\n**- new**\n**- two**\n\n[link](https://example.invalid)',
      linkFormat: '*[link](https://example.invalid)*',
      footnotes: { beside: [true, true, 1, 1, true, '[1][2][1:1]'], inside: [true, 1, '[1][2][1:1]'], added: [1, '[1][2][1:1][2:1]'] }, wordCount: [true, true, true, true], savedPictures: true, mixedSave: true, mixedCopy: true },
    'commands given during or just after an edit take effect');
    await waitFor(window, '!window.markdownVisionReader.isLargeDocumentRendering()', 'lazy source fixture reader render completion', 30000);
    await window.loadFile(indexFile, { query: { previewLocale: 'fr' } });
    await waitFor(window, 'window.markdownVisionReader && window.__desktopFixture.calls.some(([name]) => name === "getInitialDocument")', 'localized alert initialization');
    const localizedAlert = await evaluate(window, `(() => {
      const wrapper = document.createElement('div');
      wrapper.innerHTML = window.markdownVisionReader.render('> [!WARNING]\\n> contenu');
      const title = wrapper.querySelector('.markdown-alert-title');
      return { text: title?.textContent, language: title?.getAttribute('lang') };
    })()`);
    assert.deepEqual(localizedAlert, { text: 'Avertissement', language: 'fr' }, 'GitHub alert labels follow the interface language');
    writeLocaleScreenshotGallery();
    safeLog('log', 'Renderer UI harness passed: Open/cancel/error, Save/Save As/cancel/error, store-backed Print progress/cancel/recovery, Search, picture insert/replace/remove and image undo/redo, Windows/macOS/Linux shortcut labels, toolbar/keyboard parity, async preference merge/persistence, About offline/current/newer states, Close/Quit prompts, and localized dialogs and update status.');
  } finally {
    window.destroy();
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }
}

app.whenReady().then(run).then(() => app.quit()).catch((error) => {
  safeLog('error', error);
  app.exit(1);
});
