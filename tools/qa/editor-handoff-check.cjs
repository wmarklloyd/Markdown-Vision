'use strict';
// Run by the UI suite (renderer-ui-harness.cjs) and by MV_EDITOR_HANDOFF_ONLY=1.
// The app checks (tools/qa/drive-tauri.sh) do not run it.
// Two things a reader can do sooner than the app finishes: scroll away while
// the Reader returns to the place last edited, and Select All while the last
// edit is still being stored.
const assert = require('node:assert/strict');

// The smaller document shows in one piece; the larger one's Reader is windowed,
// as at 100 MB and 1 GB, and goes to the page before it loads the content.
module.exports = async function checkEditorHandoffs(evaluate, log) {
  for (const paragraphs of [12_000, 280_000]) await checkDocument(evaluate, log, paragraphs);
  await checkToolbar(evaluate, log);
  await checkSelectAll(evaluate, log);
  await require('./editor-format-parity-check.cjs')(evaluate, log);
  await require('./editor-reference-link-check.cjs')(evaluate, log);
  await require('./table-columns-check.cjs')(evaluate, log);
  await require('./visual-editing-check.cjs').checkVisualEditing({ webContents: { executeJavaScript: evaluate } }, log);
  await require('./long-visual-check.cjs').checkLongVisual({ webContents: { executeJavaScript: evaluate } }, log);
  await require('./visual-after-edits-check.cjs')(evaluate, log);
};

// Select All in a document the editing window holds whole. With many lines, a
// selection that ends at a line's end stopped the app for up to 20 seconds, so
// the text box shows a little less than what is selected.
async function checkSelectAll(evaluate, log) {
  const result = await evaluate(`(async () => {
    const wait = window.__handoffWait, reader = window.markdownVisionReader;
    const toggle = document.querySelector('#editorToggle'), source = document.querySelector('#markdownSource');
    if (document.body.classList.contains('is-editing')) await __act(toggle.click());
    const text = Array.from({ length: 9000 }, (_, index) => 'short line ' + index).join('\\n') + '\\n';
    const bytes = new TextEncoder().encode(text), id = 'handoff-select-all';
    await window.__desktopFixture.emitOpen({ name: 'lines.md', documentId: id, fileSession: { id, byteLength: bytes.length,
      chunkBytes: 256 * 1024, async closeSession() {}, async readRange(offset) { return bytes.slice(offset, offset + 256 * 1024); } } });
    await wait('the lines', () => reader.getDocument()?.documentId === id && !reader.isOpeningDocument() && !reader.isLargeDocumentRendering());
    const store = reader.getDocument().documentStore;
    const whole = async () => { const part = await store.readTextRange(0, store.length); return typeof part === 'string' ? part : part.text; };
    await __act(toggle.click());
    await wait('the editor', () => document.body.classList.contains('is-editing') && !toggle.disabled);
    await __act(document.querySelector('.editor-views [data-view="source"]').click());
    await wait('all of it in the text box', () => source.offsetParent && source.value === text);
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
    const all = async () => {
      source.focus();
      source.setSelectionRange(5, 5);
      const started = performance.now();
      source.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true }));
      await frame(); await frame();
      return Math.round(performance.now() - started);
    };
    const result = { ms: [], did: {} };
    const clipboard = (type) => {
      const data = new DataTransfer();
      source.dispatchEvent(new ClipboardEvent(type, { bubbles: true, cancelable: true, clipboardData: data }));
      return data.getData('text/plain').split('\\r\\n').join('\\n') === text;
    };
    const input = (inputType, data, command) => {
      source.dispatchEvent(new InputEvent('beforeinput', { inputType, data, bubbles: true, cancelable: true }));
      document.execCommand(command, false, data);
    };
    const acts = {
      typing: ['Z', () => input('insertText', 'Z', 'insertText')],
      deleting: ['', () => input('deleteContentBackward', null, 'delete')],
      cutting: ['', () => { result.cut = clipboard('cut'); }],
      tab: ['  ', () => source.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))],
    };
    for (const [name, [expected, act]] of Object.entries(acts)) {
      result.ms.push(await all());
      result.copied = clipboard('copy') && result.copied !== false;
      act();
      await wait(name, () => !reader.isEditingDocumentBusy());
      result.did[name] = await whole() === expected && source.value === expected;
      await __act(document.querySelector('[data-command="undo"]').click());
      await wait('undo of ' + name, () => !reader.isEditingDocumentBusy() && store.length === text.length);
      result.did['undo of ' + name] = await whole() === text && source.value === text;
    }
    // An input that brings nothing leaves the text and the selection.
    await all();
    source.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: 'Z', bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    result.did.nothing = source.value === text && await whole() === text;
    return result; })()`);
  const shown = JSON.stringify(result);
  log('Select All in a document of many lines: ' + shown);
  assert.ok(Math.max(...result.ms) < 400, 'Select All does not stop the app: ' + shown);
  assert.ok(result.cut && result.copied && Object.values(result.did).every(Boolean), 'and works on all of the text: ' + shown);
}

// The toolbar follows the selection in Visual view. With thousands of blocks
// shown, each change of it once took seconds.
async function checkToolbar(evaluate, log) {
  const result = await evaluate(`(async () => {
    const wait = window.__handoffWait, reader = window.markdownVisionReader;
    const toggle = document.querySelector('#editorToggle'), preview = document.querySelector('#editorPreview');
    if (document.body.classList.contains('is-editing')) await __act(toggle.click());
    const text = Array.from({ length: 4000 }, (_, index) => 'Line **' + index + '** of many.').join('\\n\\n');
    const bytes = new TextEncoder().encode(text), id = 'handoff-toolbar';
    await window.__desktopFixture.emitOpen({ name: 'toolbar.md', documentId: id, fileSession: { id, byteLength: bytes.length,
      chunkBytes: 256 * 1024, async closeSession() {}, async readRange(offset) { return bytes.slice(offset, offset + 256 * 1024); } } });
    await wait('the document', () => reader.getDocument()?.documentId === id && !reader.isOpeningDocument() && !reader.isLargeDocumentRendering(), 60000);
    await __act(toggle.click());
    await wait('the editor', () => document.body.classList.contains('is-editing') && !toggle.disabled);
    await __act(document.querySelector('.editor-views [data-view="visual"]').click());
    await wait('Visual view', () => preview.offsetParent && preview.querySelectorAll('p').length === 4000, 60000);
    preview.focus();
    getSelection().selectAllChildren(preview);
    const started = performance.now();
    for (let change = 0; change < 10; change += 1) document.dispatchEvent(new Event('selectionchange'));
    return { ms: Math.round(performance.now() - started), bold: document.querySelector('[data-command="bold"]').getAttribute('aria-pressed') }; })()`);
  assert.equal(result.bold, 'false', JSON.stringify(result));
  assert.ok(result.ms < 1500, `the toolbar follows ten selections of 4,000 paragraphs: ${JSON.stringify(result)}`);
  log(`The toolbar with 4,000 paragraphs selected, ten times: ${result.ms} ms`);
}

async function checkDocument(evaluate, log, PARAGRAPHS) {
  const opened = await evaluate(`(async () => {
    const toggle = document.querySelector('#editorToggle');
    if (document.body.classList.contains('is-editing')) await __act(toggle.click());
    window.__handoffWait = async (label, check, ms = 20000) => {
      const started = performance.now();
      for (;;) {
        const value = await check();
        if (value) return value;
        if (performance.now() - started > ms) throw new Error('Timed out: ' + label);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    };
    let text = '';
    for (let index = 0; index < ${PARAGRAPHS}; index += 1) {
      text += (index === ${PARAGRAPHS / 2} ? 'HANDOFFMIDDLE ' : '') + 'Paragraph ' + index + ' has enough plain words to fill its line and part of the next.\\n\\n';
    }
    // Opened as a file: only a file's whole text can be selected past the window.
    const bytes = new TextEncoder().encode(text), id = 'handoff-' + ${PARAGRAPHS};
    const saveHost = { async beginSave() { return { status: 'started', saveId: id }; },
      async beginSaveAs() { return { status: 'started', saveId: id }; }, async writeSaveChunk() { return true; },
      async commitSave() { return { status: 'saved' }; }, async cancelSave() { return true; } };
    await window.__desktopFixture.emitOpen({ name: 'handoff.md', documentId: id, fileSession: { id, saveHost,
      byteLength: bytes.length, chunkBytes: 256 * 1024, async closeSession() {},
      async readRange(offset) { return bytes.slice(offset, offset + 256 * 1024); } } });
    await window.__handoffWait('the document', () => { const opened = window.markdownVisionReader.getDocument();
      return opened?.documentId === id && !opened.loading && !opened.partial && !window.markdownVisionReader.isOpeningDocument()
        && !window.markdownVisionReader.isLargeDocumentRendering(); }, 60000);
    return { length: window.markdownVisionReader.getDocument().documentStore.length, middle: text.indexOf('HANDOFFMIDDLE') }; })()`);

  const moved = await evaluate(`(async () => {
    const wait = window.__handoffWait;
    const reader = window.markdownVisionReader, store = reader.getDocument().documentStore;
    const toggle = document.querySelector('#editorToggle'), source = document.querySelector('#markdownSource');
    const shell = document.querySelector('#readerShell');
    const edit = async () => { await __act(toggle.click());
      await wait('the editor', () => document.body.classList.contains('is-editing') && !toggle.disabled && source.value); };
    shell.scrollTop = 0; getSelection().removeAllRanges();
    await edit();
    await __act(document.querySelector('.editor-views [data-view="source"]').click());
    const input = document.querySelector('#searchInput');
    if (!document.querySelector('#searchPanel').offsetParent) await __act(document.querySelector('#searchButton').click());
    input.value = 'HANDOFFMIDDLE';
    await __act(input.dispatchEvent(new Event('input', { bubbles: true })));
    await wait('Find in the editor', () => source.value.includes('HANDOFFMIDDLE'));
    const editedAt = reader.getEditingCaretOffset();
    await __act(document.querySelector('#closeSearch').click());

    // The Reader's reads wait until it has scrolled elsewhere.
    const held = [], originals = {};
    for (const name of ['readTextRange', 'readPageText', 'readText']) {
      if (typeof store[name] !== 'function') continue;
      const original = originals[name] = store[name];
      store[name] = async function (...args) {
        if (args[0] > ${opened.length / 4}) await new Promise((resolve) => held.push(resolve));
        return original.apply(this, args);
      };
    }
    toggle.click();
    await wait('the Reader to ask for the edited page', () => held.length);
    const output = document.querySelector('#markdownOutput');
    const windowed = output.classList.contains('reader-windowed');
    if (windowed) await wait('the Reader at the edited page', () => shell.scrollTop > 0);
    else shell.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true }));
    shell.scrollTop = 0;
    // On screen, not only in the page: pages outside the window have no box.
    const first = output.querySelector('[data-source-start="0"]');
    await wait('the start of the document', () => {
      const box = first.getBoundingClientRect(), view = shell.getBoundingClientRect();
      return shell.scrollTop < 5 && box.height > 0 && box.top < view.bottom && box.bottom > view.top && first.textContent.includes('Paragraph 0 ');
    });
    for (const name of Object.keys(originals)) delete store[name];
    held.forEach((release) => release());
    await new Promise((resolve) => setTimeout(resolve, 700));
    const result = { windowed, editedAt, held: held.length, scrollTop: shell.scrollTop, selected: getSelection().rangeCount };
    await edit();
    result.caret = reader.getEditingCaretOffset();
    return result; })()`);
  assert.ok(Math.abs(moved.editedAt - opened.middle) < 100, `Find took the editor to the middle: ${JSON.stringify(moved)}`);
  assert.equal(moved.windowed, PARAGRAPHS > 20_000, JSON.stringify(moved));
  assert.ok(moved.scrollTop < 5, `the Reader stays where it was scrolled to: ${JSON.stringify(moved)}`);
  assert.ok(moved.caret < 5000, `Edit opens where the Reader is: ${JSON.stringify(moved)}`);

  // Edits and Undo load the editing window again, cut at another place. Visual
  // view still opens at the section with the caret.
  // With an edit near each end of the window, no section's end is left to
  // follow.
  const visual = [];
  for (const edits of [[0], [0, 250_000]]) visual.push(await evaluate(`(async () => {
    const wait = window.__handoffWait;
    const reader = window.markdownVisionReader, store = reader.getDocument().documentStore, length = store.length;
    const source = document.querySelector('#markdownSource'), preview = document.querySelector('#editorPreview');
    const view = (name) => document.querySelector('.editor-views [data-view="' + name + '"]');
    const settled = (label) => wait(label, () => !reader.isEditingDocumentBusy());
    const shown = () => preview.offsetParent !== null && preview.querySelector('p');
    const result = { window: [source.value.length] };
    // Shown with an edit that Undo takes back later, so its sections have to
    // follow a window that ends at another place.
    for (const edit of ${JSON.stringify(edits)}) {
      const at = edit && source.value.indexOf('Paragraph', edit);
      source.focus(); source.setSelectionRange(at, at);
      document.execCommand('insertText', false, 'Added line\\n\\n');
      await settled('an edit before Visual view');
    }
    const toggle = document.querySelector('#editorToggle');
    await __act(toggle.click());
    await wait('the Reader with the edit', () => !document.body.classList.contains('is-editing') && !toggle.disabled && !reader.isLargeDocumentRendering());
    document.querySelector('#readerShell').scrollTop = 0; getSelection().removeAllRanges();
    await new Promise((resolve) => setTimeout(resolve, 400));
    await __act(toggle.click());
    await wait('the editor again', () => document.body.classList.contains('is-editing') && !toggle.disabled && source.value);
    await __act(view('visual').click());
    await wait('Visual view before Undo', shown);
    await __act(view('source').click());
    await wait('Markdown view before Undo', () => source.offsetParent !== null);
    for (const command of ['bold', 'heading', 'bold']) {
      source.focus(); source.setSelectionRange(0, 9);
      document.dispatchEvent(new Event('selectionchange'));
      await __act(document.querySelector('[data-command="' + command + '"]').click());
      await settled(command); result.window.push(source.value.length);
      for (let tries = 0; tries < 8 && store.length !== length; tries += 1) {
        const undo = document.querySelector('[data-command="undo"]');
        if (!undo.disabled) await __act(undo.click());
        await settled('Undo'); await new Promise((resolve) => setTimeout(resolve, 60));
      }
      result.window.push(source.value.length);
    }
    result.restored = store.length === length;
    await __act(view('visual').click());
    await new Promise((resolve) => setTimeout(resolve, 600));
    result.view = document.querySelector('#editorPanes').dataset.view;
    result.shown = Boolean(shown()); result.range = [preview.dataset.visualSourceStart, preview.dataset.visualSourceEnd];
    result.text = preview.textContent.slice(0, 40);
    await __act(view('source').click());
    await wait('Markdown view', () => source.offsetParent !== null);
    return result; })()`));
  for (const result of visual) assert.ok(result.restored && result.view === 'visual' && result.shown && result.text.startsWith('Paragraph 0'),
    `Visual view opens after edits and Undo: ${JSON.stringify(visual)}`);

  const selected = await evaluate(`(async () => {
    const wait = window.__handoffWait;
    const reader = window.markdownVisionReader, store = reader.getDocument().documentStore;
    const source = document.querySelector('#markdownSource'), bold = document.querySelector('[data-command="bold"]');
    const text = (end = 60) => store.readTextRange(0, Math.min(end, store.length));
    const settled = (label) => wait(label, () => !reader.isEditingDocumentBusy());
    const key = (name) => source.dispatchEvent(new KeyboardEvent('keydown', { key: name, code: 'Key' + name.toUpperCase(), ctrlKey: true, bubbles: true, cancelable: true }));
    const type = (value) => { source.focus(); source.setSelectionRange(0, 0); document.execCommand('insertText', false, value); };
    // The text box shows it up to the letter before the last line's end.
    const whole = () => source.selectionStart === 0 && /^.?\\n*$/.test(source.value.slice(source.selectionEnd));
    const result = { windowed: source.value.length < store.length };
    source.focus();

    type('Q'); result.pending = reader.isEditingDocumentBusy(); key('a');
    await settled('the edit before Select All');
    result.afterTyping = { enabled: !bold.disabled, whole: whole() };

    key('z'); key('a');
    await settled('Undo before Select All');
    await wait('the undone text', async () => (await text()).startsWith('Paragraph 0'));
    await new Promise((resolve) => setTimeout(resolve, 100));
    result.afterUndo = { enabled: !bold.disabled, whole: whole() };
    source.setSelectionRange(0, 0); source.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));

    type('W'); key('a'); key('b');
    await settled('Bold right after Select All');
    await new Promise((resolve) => setTimeout(resolve, 100));
    await settled('Bold right after Select All');
    const end = await store.readTextRange(store.length - 20, store.length);
    result.bold = { start: await text(20), end };

    source.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    type('E'); key('a');
    // Chromium sends no beforeinput for execCommand, as it does for a key.
    source.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: 'Z', bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    await settled('typing right after Select All');
    result.replaced = { length: store.length, text: await text() };
    return result; })()`);
  const shown = JSON.stringify(selected);
  assert.equal(selected.windowed, true, `the document is longer than the editing window: ${shown}`);
  assert.equal(selected.pending, true, `Select All comes before the edit is stored: ${shown}`);
  assert.deepEqual(selected.afterTyping, { enabled: true, whole: true }, `Select All right after typing takes formatting: ${shown}`);
  assert.deepEqual(selected.afterUndo, { enabled: true, whole: true }, `Select All right after Undo takes formatting: ${shown}`);
  assert.ok(selected.bold.start.startsWith('**WParagraph') && selected.bold.end.trimEnd().endsWith('**'),
    `Bold right after Select All formats the whole document: ${shown}`);
  assert.deepEqual(selected.replaced, { length: 1, text: 'Z' }, `typing right after Select All replaces the whole document: ${shown}`);
  log(`Leaving the editor and Select All while work is under way: ${JSON.stringify({ moved, visual, selected })}`);
}
