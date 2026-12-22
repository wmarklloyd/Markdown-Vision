'use strict';
// Every formatting command does to a whole large document what it does to text
// that fits the editing window.
const assert = require('node:assert/strict');

const commands = ['bold', 'italic', 'strike', 'code', 'underline', 'subscript', 'superscript', 'highlight',
  'spoiler', 'heading', 'list', 'ordered', 'task', 'quote', 'codeblock', 'alert', 'link', 'divider', 'table', 'video'];

module.exports = async function checkFormatParity(evaluate, log) {
  const result = await evaluate(`(async () => {
    const reader = window.markdownVisionReader, source = document.querySelector('#markdownSource');
    // The text box holds 64 Ki characters here, as in WebKit, not 256: with all
    // of them selected, the browser itself takes about a second a frame.
    const paged = window.MarkdownVisionPagedSourceEditor, usualWindow = paged.DEFAULT_WINDOW_CHARS;
    paged.DEFAULT_WINDOW_CHARS = 64 * 1024;
    const toggle = document.querySelector('#editorToggle'), dialog = () => document.querySelector('dialog[open]');
    const wait = async (label, check, ms = 60000) => {
      const started = performance.now();
      for (;;) {
        const value = await check();
        if (value) return value;
        if (performance.now() - started > ms) throw new Error('Timed out: ' + label);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    };
    if (document.body.classList.contains('is-editing')) await __act(toggle.click());
    let text = '';
    for (let index = 0; index < 9000; index += 1) text += 'Line ' + index + ' of the parity document.\\n\\n';
    const bytes = new TextEncoder().encode(text), id = 'parity';
    await window.__desktopFixture.emitOpen({ name: 'parity.md', documentId: id, fileSession: { id, byteLength: bytes.length,
      chunkBytes: 256 * 1024, async closeSession() {}, async readRange(offset) { return bytes.slice(offset, offset + 256 * 1024); } } });
    await wait('the document', () => reader.getDocument()?.documentId === id && !reader.isOpeningDocument() && !reader.isLargeDocumentRendering());
    const store = reader.getDocument().documentStore;
    await __act(toggle.click());
    await wait('the editor', () => document.body.classList.contains('is-editing') && !toggle.disabled);
    await __act(document.querySelector('.editor-views [data-view="source"]').click());
    await wait('the source', () => source.value);
    const whole = () => store.readTextRange(0, store.length, { maxChars: store.length + 1 });
    const F = window.MarkdownVisionStreamingInlineFormat;
    const outcomes = {};
    const selectAll = async () => {
      source.focus();
      source.setSelectionRange(0, 0);
      await __act(source.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true })));
    };
    for (const command of ${JSON.stringify(commands)}) {
      await selectAll();
      const revision = store.revision;
      const button = document.querySelector('[data-command="' + command + '"]');
      if (button.disabled) { outcomes[command] = 'disabled'; continue; }
      const prompt = window.prompt;
      window.prompt = () => command === 'table' ? '3' : 'https://youtu.be/dQw4w9WgXcQ';
      await __act(button.click());
      window.prompt = prompt;
      const open = dialog();
      if (open) {
        const url = open.querySelector('input[name="url"]');
        if (url) url.value = 'https://example.com/';
        await __act(open.querySelector('form').requestSubmit());
      }
      try { await wait(command, () => store.revision !== revision && !source.readOnly, 20000); }
      catch { outcomes[command] = 'no change: ' + document.querySelector('#visualRestrictionAnnouncement').textContent; continue; }
      const after = await whole();
      let expected = null;
      const body = text.slice(0, -1), tail = '\\n';
      if (command === 'bold' || command === 'italic' || command === 'strike' || command === 'code') {
        const marker = { bold: '**', italic: '*', strike: '~~', code: '\\x60' }[command];
        expected = text.split('\\n').map((line) => line ? marker + line + marker : line).join('\\n');
      } else if (F.htmlMarks[command]) expected = F.applyLines(F.lineProgram(command), text);
      else if (command === 'alert') expected = F.applyLines(F.lineProgram('alert', { type: 'NOTE' }), body) + tail;
      else if (command === 'link') expected = '[' + text + '](https://example.com/)';
      else if (!['divider', 'table', 'video'].includes(command)) {
        expected = F.applyLines(F.lineProgram(command, { readFence: reader.readCodeFence }), body) + tail;
      }
      outcomes[command] = expected === null
        ? (after.startsWith(text) && after.length > text.length ? 'ok' : 'text lost: ' + after.length + ' of ' + text.length)
        : after === expected ? 'ok' : 'differs: ' + JSON.stringify(after.slice(0, 80)) + ' length ' + after.length + ' of ' + expected.length;
      await __act(document.querySelector('[data-command="undo"]').click());
      await wait('undo of ' + command, async () => !source.readOnly && store.length === text.length && await whole() === text, 20000)
        .catch(() => { outcomes[command] += '; undo failed'; });
    }
    // Copy and Cut take all of the selection, not the part in the text box.
    let clipboard = '';
    const write = navigator.clipboard.write, writeText = navigator.clipboard.writeText;
    navigator.clipboard.write = async (items) => { clipboard = await (await items[0].getType('text/plain')).text(); };
    navigator.clipboard.writeText = async (value) => { clipboard = value; };
    await selectAll();
    source.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true }));
    outcomes.copy = await wait('copy', () => clipboard === text, 20000).then(() => 'ok', () => 'copied ' + clipboard.length);
    clipboard = '';
    source.dispatchEvent(new ClipboardEvent('cut', { bubbles: true, cancelable: true }));
    outcomes.cut = await wait('cut', () => clipboard === text && store.length === 0, 20000)
      .then(() => 'ok', () => 'cut ' + clipboard.length + ', left ' + store.length);
    navigator.clipboard.write = write;
    navigator.clipboard.writeText = writeText;
    await __act(document.querySelector('[data-command="undo"]').click());
    await wait('undo of cut', () => store.length === text.length);
    // Visual view shows one section; Select All there takes the whole document.
    // It has the usual window, in WebKit too.
    const shown = source.value.length;
    paged.DEFAULT_WINDOW_CHARS = usualWindow;
    await __act(document.querySelector('.editor-views [data-view="visual"]').click());
    const preview = document.querySelector('#editorPreview');
    await wait('Visual view', () => preview.offsetParent && preview.querySelector('p'));
    const visualAll = async () => {
      preview.focus();
      await __act(preview.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true })));
      await wait('Select All in Visual view', () => !document.querySelector('[data-command="heading"]').disabled
        && getSelection().toString().length > 100);
    };
    for (const command of ['bold', 'underline', 'heading', 'quote', 'codeblock']) {
      await visualAll();
      const revision = store.revision;
      await __act(document.querySelector('[data-command="' + command + '"]').click());
      try { await wait(command, () => store.revision !== revision && !source.readOnly, 20000); }
      catch { outcomes['visual ' + command] = 'no change'; continue; }
      const after = await whole();
      const expected = command === 'bold' ? text.split('\\n').map((line) => line ? '**' + line + '**' : line).join('\\n')
        : command === 'underline' ? F.applyLines(F.lineProgram(command), text)
          : F.applyLines(F.lineProgram(command, { readFence: reader.readCodeFence }), text.slice(0, -1)) + '\\n';
      outcomes['visual ' + command] = after === expected ? 'ok' : 'differs: length ' + after.length + ' of ' + expected.length;
      await __act(document.querySelector('[data-command="undo"]').click());
      await wait('undo of visual ' + command, async () => store.length === text.length && await whole() === text, 20000);
    }
    await visualAll();
    preview.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: 'x', bubbles: true, cancelable: true }));
    outcomes['visual typing'] = await wait('typing', () => store.length === 1, 20000).then(() => 'ok', () => 'left ' + store.length);
    await __act(document.querySelector('[data-command="undo"]').click());
    await wait('undo of typing', () => store.length === text.length).catch((error) => {
      throw new Error(error.message + ' ' + JSON.stringify({ outcomes, length: store.length, of: text.length,
        undo: document.querySelector('[data-command="undo"]').disabled, view: document.querySelector('#editorPanes').dataset.view,
        readOnly: source.readOnly, saveError: document.querySelector('#editorSaveError')?.hidden === false }));
    });
    return { length: text.length, shown, outcomes };
  })()`);
  log(`Formatting a ${result.length}-character selection (${result.shown} in the text box): ${JSON.stringify(result.outcomes)}`);
  assert.ok(result.shown < result.length, 'the selection is longer than the text box');
  assert.deepEqual(Object.entries(result.outcomes).filter(([, value]) => value !== 'ok'), []);
};
