'use strict';
// A paragraph with reference links is edited in Visual view, and the links keep
// their reference form.
const assert = require('node:assert/strict');

module.exports = async function checkReferenceLinks(evaluate, log) {
  const result = await evaluate(`(async () => {
    const reader = window.markdownVisionReader, source = document.querySelector('#markdownSource');
    const toggle = document.querySelector('#editorToggle'), preview = document.querySelector('#editorPreview');
    const wait = async (label, check, ms = 20000) => {
      const started = performance.now();
      for (;;) {
        if (await check()) return;
        if (performance.now() - started > ms) throw new Error('Timed out: ' + label);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    };
    const paragraph = 'Arboryx **formatted text** and \\x60inline code\\x60 with a\\n[forward reference][fixture-link].\\n'
      + 'Also [shortcut] and [collapsed][] here.';
    const definitions = '[fixture-link]: https://example.com/a "Title"\\n[shortcut]: https://example.com/b\\n'
      + '[collapsed]: https://example.com/c\\n';
    const results = {};
    for (const [size, filler] of [['small', 1], ['large', 9000]]) {
      if (document.body.classList.contains('is-editing')) await __act(toggle.click());
      let text = paragraph + '\\n\\n';
      for (let index = 0; index < filler; index += 1) text += 'Line ' + index + ' of the reference document.\\n\\n';
      text += definitions;
      const bytes = new TextEncoder().encode(text), id = 'references-' + size;
      await window.__desktopFixture.emitOpen({ name: id + '.md', documentId: id, fileSession: { id, byteLength: bytes.length,
        chunkBytes: 256 * 1024, async closeSession() {}, async readRange(offset) { return bytes.slice(offset, offset + 256 * 1024); } } });
      await wait('the document', () => reader.getDocument()?.documentId === id && !reader.isOpeningDocument()
        && !reader.isLargeDocumentRendering(), 60000);
      const store = reader.getDocument().documentStore;
      document.querySelector('#readerShell').scrollTop = 0;
      getSelection().removeAllRanges();
      await __act(toggle.click());
      await wait('the editor', () => document.body.classList.contains('is-editing') && !toggle.disabled);
      await __act(document.querySelector('.editor-views [data-view="visual"]').click());
      await wait('the paragraph', () => preview.querySelector('a[href="https://example.com/a"]'));
      const node = preview.querySelector('a[href="https://example.com/a"]').closest('p');
      const locked = !node || Boolean(node.closest('.visual-protected-block'));
      if (locked) { results[size] = { locked }; continue; }
      // Italic on the first word, then typing inside a link.
      preview.focus();
      const range = document.createRange(), first = node.firstChild;
      range.setStart(first, 0);
      range.setEnd(first, 'Arboryx'.length);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      let revision = store.revision;
      await __act(document.querySelector('[data-command="italic"]').click());
      await wait('italic', () => store.revision !== revision);
      const link = preview.querySelector('a[href="https://example.com/b"]');
      range.setStart(link.firstChild, 5);
      range.collapse(true);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      revision = store.revision;
      await __act(document.execCommand('insertText', false, 'X'));
      await wait('typing', () => store.revision !== revision);
      await new Promise((resolve) => setTimeout(resolve, 300));
      const after = await store.readTextRange(0, store.length, { maxChars: store.length + 1 });
      results[size] = { locked, paragraph: after.slice(0, after.indexOf('\\n\\nLine 0 ')),
        definitionsKept: after.endsWith(definitions) };
    }
    return results;
  })()`);
  log(`Reference links in Visual view: ${JSON.stringify(result)}`);
  const expected = '*Arboryx* **formatted text** and \x60inline code\x60 with a\n[forward reference][fixture-link].\n'
    + 'Also [shortXcut][shortcut] and [collapsed][] here.';
  for (const size of ['small', 'large']) {
    assert.deepEqual(result[size], { locked: false, paragraph: expected, definitionsKept: true }, size);
  }
};
