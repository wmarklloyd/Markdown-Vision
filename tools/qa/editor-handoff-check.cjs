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
};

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

  const selected = await evaluate(`(async () => {
    const wait = window.__handoffWait;
    const reader = window.markdownVisionReader, store = reader.getDocument().documentStore;
    const source = document.querySelector('#markdownSource'), bold = document.querySelector('[data-command="bold"]');
    const text = (end = 60) => store.readTextRange(0, Math.min(end, store.length));
    const settled = (label) => wait(label, () => !reader.isEditingDocumentBusy());
    const key = (name) => source.dispatchEvent(new KeyboardEvent('keydown', { key: name, code: 'Key' + name.toUpperCase(), ctrlKey: true, bubbles: true, cancelable: true }));
    const type = (value) => { source.focus(); source.setSelectionRange(0, 0); document.execCommand('insertText', false, value); };
    const whole = () => source.selectionStart === 0 && source.selectionEnd === source.value.length;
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
  log(`Leaving the editor and Select All while work is under way: ${JSON.stringify({ moved, selected })}`);
}
