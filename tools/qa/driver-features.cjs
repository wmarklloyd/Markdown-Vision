'use strict';
// The 'features' step of native-cpp-large-document.cjs: what the UI suite
// checks on small documents, checked here at the size being driven. The copy
// button, the word count, Find in the editor, a link to a heading at the
// other end, and edits in Visual view. Undo then takes the edits back.
const fs = require('node:fs');
const path = require('node:path');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The file's words, counted from start to end.
async function countWords(file) {
  const { WordStream } = require(path.join(__dirname, '../../src/web/word-count.js'));
  const stream = new WordStream({ segmenter: new Intl.Segmenter(undefined, { granularity: 'word' }) });
  for await (const text of fs.createReadStream(file, { encoding: 'utf8', highWaterMark: 1 << 20 })) stream.push(text);
  // Chunks of six numbers: the second counts words, the fourth those of them
  // that go on from the chunk before, and the sixth's bits 1 and 2 say that the
  // chunk opens and ends inside a word.
  const chunks = stream.finish();
  let words = 0;
  for (let at = 0; at < chunks.length; at += 6) {
    words += chunks[at + 1];
    if (at && chunks[at - 1] & 2 && chunks[at + 5] & 1) words -= chunks[at + 3];
  }
  return words;
}

module.exports = async function runFeaturesStep({ evaluate, command, sample, stopIfHidden, result, log, bytes, file, sections }) {
  const check = {};
  result.checks.features = check;
  const limit = Math.max(60000, bytes / 1e6 * 600);
  let highest = 0;
  const fail = (message) => { result.failures.push(`features: ${message}`); log(`features failed: ${message}`); return null; };
  // Waits for an expression that gives { ready, … }.
  const waitFor = async (label, expression, limitMs = limit) => {
    const started = Date.now();
    for (;;) {
      const state = await evaluate(expression, 60000);
      if (state?.hidden) stopIfHidden(state, `features ${label}`);
      if (state?.ready) return { ...state, ms: Date.now() - started };
      const total = sample(`features:${label.replace(/[^a-z]+/gi, '-').slice(0, 40)}`);
      if (total > highest) {
        highest = total;
        const heap = await evaluate('performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null', 60000);
        log('features memory', JSON.stringify({ label, mib: Math.round(total / 1048576), pageHeapMib: heap }));
      }
      if (Date.now() - started > limitMs) {
        const errors = await evaluate('window.__mvErrors || []', 60000);
        return fail(`${label}: ${JSON.stringify(state)} after ${Math.round(limitMs / 1000)} s${errors.length ? `; page errors: ${JSON.stringify(errors.slice(-5))}` : ''}`);
      }
      await sleep(50);
    }
  };
  const key = async (name, code, keyCode, modifiers = 2) => {
    for (const type of ['keyDown', 'keyUp']) await command('Input.dispatchKeyEvent', { type, key: name, code, windowsVirtualKeyCode: keyCode, modifiers });
  };
  const openEditor = (view) => waitFor(`the editor in ${view} view`, `(() => {
    const toggle = document.querySelector('#editorToggle'), editing = document.body.classList.contains('is-editing');
    if (!editing && !toggle.disabled && performance.now() - (window.__mvToggleAt || 0) > 2000) { window.__mvToggleAt = performance.now(); toggle.click(); }
    const button = document.querySelector('.editor-views [data-view="${view}"]');
    const shown = button?.getAttribute('aria-pressed') === 'true';
    if (editing && button && !shown && !button.disabled) button.click();
    const source = document.querySelector('#markdownSource'), preview = document.querySelector('#editorPreview');
    return { blocked: button?.disabled, hiddenButton: !button?.offsetParent, ready: editing && shown && !source.disabled && (${JSON.stringify(view)} === 'source'
      ? source.offsetParent !== null && source.value.length > 0 : preview.offsetParent !== null && preview.childElementCount > 0),
      editing, shown, hidden: document.visibilityState === 'hidden' }; })()`);
  const openReader = () => waitFor('the Reader', `(() => {
    const toggle = document.querySelector('#editorToggle'), reader = window.markdownVisionReader;
    if (document.body.classList.contains('is-editing') && !toggle.disabled) toggle.click();
    return { ready: !document.body.classList.contains('is-editing') && !reader.isLargeDocumentRendering() && !reader.isOpeningDocument()
      && document.querySelector('#markdownOutput').childElementCount > 0 }; })()`);
  // Edit returns to the Reader's selection, so the one left by the last edit goes.
  // Back from the editor, the Reader restores its place a moment later, so it
  // has to stay at the start.
  const toStart = () => waitFor('the start of the document', `(async () => { const shell = document.querySelector('#readerShell');
    shell.scrollTop = 0; getSelection().removeAllRanges(); await new Promise((resolve) => setTimeout(resolve, 400));
    const first = document.querySelector('#markdownOutput').textContent.slice(0, 400);
    return { ready: shell.scrollTop === 0 && !getSelection().rangeCount && first.includes('MV-FIXTURE-FIRST'), top: shell.scrollTop }; })()`);
  await evaluate(`(() => { if (window.__mvErrors) return true; window.__mvErrors = [];
    const note = (value) => window.__mvErrors.push(String(value?.stack || value).slice(0, 600));
    addEventListener('error', (event) => note(event.error || event.message));
    addEventListener('unhandledrejection', (event) => note(event.reason));
    const { error } = console; console.error = (...values) => { note(values.map((value) => value?.stack || value).join(' ')); error.apply(console, values); };
    return true; })()`);
  if (!fs.existsSync(file)) return fail(`Save As left no ${path.basename(file)}`);
  const original = await evaluate(`({ length: window.markdownVisionReader.getDocument().documentStore.length })`);

  // The copy button of a code block.
  if (!await openReader() || !await toStart()) return;
  await evaluate(`(() => { const write = async (text) => { window.__mvCopied = text; };
    if (navigator.clipboard) navigator.clipboard.writeText = write;
    else Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: write } });
    document.querySelector('#markdownOutput .code-copy-button')?.click(); return true; })()`);
  const copied = await waitFor('the copied code', `({ ready: window.__mvCopied !== undefined, text: window.__mvCopied,
    buttons: document.querySelectorAll('#markdownOutput .code-copy-button').length })`);
  if (!copied) return;
  if (copied.text !== 'const example = "text";') fail(`the copy button copied ${JSON.stringify(copied.text)}`);

  // The word count, against a count of the file from start to end.
  if (!await openEditor('source')) return;
  const expectedWords = await countWords(file);
  const words = await waitFor(`${expectedWords} words`, `(() => { const text = document.querySelector('#editorStats').textContent;
    return { ready: Number(text.replace(/[^0-9]/g, '')) === ${expectedWords}, text }; })()`);
  if (words) check.words = { count: expectedWords, ms: words.ms };

  // Find in the editor.
  check.find = [];
  for (const [query, expected] of process.argv.includes('--no-editor-find') ? [] : [['Arboryx', sections], ['MV-FIXTURE-MIDDLE', 1]]) {
    await evaluate(`(() => { if (!document.querySelector('#searchPanel').offsetParent) document.querySelector('#searchButton').click();
      const input = document.querySelector('#searchInput'); input.value = ${JSON.stringify(query)};
      input.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    const found = await waitFor(`${expected} matches for ${query} in the editor`, `(() => { const label = document.querySelector('#searchCount');
      const total = Math.max(0, ...(label.textContent.replace(/[,.\\u00a0\\u202f](?=\\d{3})/g, '').match(/\\d+/g) || []).map(Number));
      return { ready: label.getAttribute('aria-busy') !== 'true' && total === ${expected}, text: label.textContent,
        shown: document.querySelector('#markdownSource').value.includes(${JSON.stringify(query)}) }; })()`);
    if (!found) continue;
    check.find.push({ query, count: expected, ms: found.ms });
    if (expected === 1) {
      await waitFor(`the editor at ${query}`, `({ ready: document.querySelector('#markdownSource').value.includes(${JSON.stringify(query)}) })`);
    }
  }
  // Find in Visual view counts what it shows, as the Reader does, and shows
  // each match there.
  check.visualFind = [];
  if (!process.argv.includes('--no-editor-find') && await openEditor('visual')) {
    for (const [query, expected] of [['Arboryx', sections], ['MV-FIXTURE-MIDDLE', 1]]) {
      await evaluate(`(() => { if (!document.querySelector('#searchPanel').offsetParent) document.querySelector('#searchButton').click();
        const input = document.querySelector('#searchInput'); input.value = ${JSON.stringify(query)};
        input.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
      const found = await waitFor(`${expected} matches for ${query} in Visual view`, `(() => { const label = document.querySelector('#searchCount');
        const total = Math.max(0, ...(label.textContent.replace(/[,.\\u00a0\\u202f](?=\\d{3})/g, '').match(/\\d+/g) || []).map(Number));
        const shown = document.querySelector('#editorPreview').textContent.includes(${JSON.stringify(query)});
        return { ready: label.getAttribute('aria-busy') !== 'true' && total === ${expected} && shown, text: label.textContent, shown }; })()`);
      if (found) check.visualFind.push({ query, count: expected, ms: found.ms });
    }
  }
  await evaluate(`(() => { document.querySelector('#closeSearch').click(); return true; })()`);

  // A link added at the start, to the heading at the end.
  if (!await openReader() || !await toStart() || !await openEditor('source')) return;
  // The editor puts the caret where the Reader was as it opens; the caret goes
  // to the start once it has.
  if (!await waitFor('the caret at the start', `(async () => { const source = document.querySelector('#markdownSource');
    source.focus(); source.setSelectionRange(0, 0); await new Promise((resolve) => setTimeout(resolve, 150));
    return { ready: document.activeElement === source && source.selectionEnd === 0
      && window.markdownVisionReader.getEditingCaretOffset() === 0, caret: source.selectionStart,
        offset: window.markdownVisionReader.getEditingCaretOffset(), focused: document.activeElement?.id }; })()`)) return;
  await command('Input.insertText', { text: '[to the end](#fixture-end)\n\n' });
  if (!await waitFor('the added link in the Markdown', `({ ready: document.querySelector('#markdownSource').value.startsWith('[to the end]') })`)) return;
  if (!await openReader()) return;
  const linked = await waitFor('the added link in the Reader', `(() => { const link = [...document.querySelectorAll('#markdownOutput a[href="#fixture-end"]')].find((item) => item.textContent === 'to the end');
    if (!link) document.querySelector('#readerShell').scrollTop = 0;
    if (link) link.click(); return { ready: Boolean(link) }; })()`);
  const arrived = linked && await waitFor('the linked heading', `(() => { const shell = document.querySelector('#readerShell').getBoundingClientRect();
    const heading = [...document.querySelectorAll('#markdownOutput h2')].find((item) => item.textContent.trim() === 'Fixture end');
    const box = heading?.getBoundingClientRect();
    return { ready: Boolean(box) && box.top >= shell.top - 5 && box.bottom <= shell.bottom + 5, found: Boolean(box), top: box?.top }; })()`);
  if (arrived) check.linkMs = arrived.ms;

  // Visual view: a task's checkbox, then text.
  if (!await toStart() || !await openEditor('visual')) return;
  const box = await waitFor('a task in Visual view', `(() => { const item = document.querySelector('#editorPreview input[type="checkbox"]');
    if (item && !item.disabled && !item.checked) { item.click(); return { ready: true }; } return { ready: false, found: Boolean(item) }; })()`);
  if (box) await sleep(300);
  const typed = await waitFor('text in Visual view', `(() => { const paragraph = [...document.querySelectorAll('#editorPreview p')]
      .find((item) => item.isContentEditable && item.textContent.startsWith('MV-FIXTURE-FIRST'));
    if (!paragraph) { const near = [...document.querySelectorAll('#editorPreview p')].find((item) => item.textContent.includes('MV-FIXTURE-FIRST'));
      return { ready: false, paragraphs: document.querySelectorAll('#editorPreview p').length, editable: document.querySelector('#editorPreview').contentEditable,
        near: near?.closest('[data-visual-block], [contenteditable]')?.outerHTML.slice(0, 400) }; }
    paragraph.focus(); document.querySelector('#editorPreview').contains(document.activeElement) || paragraph.closest('[contenteditable="true"]')?.focus();
    const range = document.createRange(); range.selectNodeContents(paragraph); range.collapse(false);
    const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
    return { ready: true }; })()`);
  if (typed) await command('Input.insertText', { text: 'MVVISUAL' });
  await sleep(300);
  if (!await openEditor('source')) return;
  await waitFor('the Visual view edits in the Markdown', `(() => { const text = document.querySelector('#markdownSource').value;
    return { ready: text.includes('- [x] Parent task') && text.includes('MVVISUAL'), task: text.includes('- [x] Parent task'),
      text: text.includes('MVVISUAL') }; })()`, 20000);

  // Undo takes everything back.
  await evaluate(`(() => { document.querySelector('#markdownSource').focus(); return true; })()`);
  const length = `window.markdownVisionReader.getDocument().documentStore.length`;
  for (let tries = 0; tries < 12 && await evaluate(length) !== original.length; tries += 1) {
    await key('z', 'KeyZ', 90);
    await sleep(300);
  }
  const restored = await waitFor('the document after Undo', `(() => { const text = document.querySelector('#markdownSource').value;
    return { ready: ${length} === ${original.length} && !/MVVISUAL|\\[to the end\\]|- \\[x\\] Parent task/.test(text),
      length: ${length}, text: text.slice(0, 120) }; })()`, 20000);
  // The toolbar's commands and Visual view's other edits.
  await require('./driver-commands.cjs')({ evaluate, result, log });
  if (!await openReader()) return;
  check.restored = Boolean(restored);
  log('features complete', JSON.stringify(check));
};
