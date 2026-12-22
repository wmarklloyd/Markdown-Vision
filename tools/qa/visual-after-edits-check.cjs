'use strict';
// Visual view of a long document follows its edits: after typing, formatting
// of the whole document and Undo it stays in Visual view, scrolls on through
// the rest, and what it shows begins with a whole block.
const assert = require('assert');

const PARTS = 2500;
const part = (index) => `## Part ${index}\n\nPlain text in paragraph ${index}, with a [link](https://example.com/${index}) and **bold** words.\n\n`
  + `- item ${index}\n- item two\n\n\`\`\`js\nconst part = ${index};\n\nconst next = part + 1;\n\`\`\`\n\n`;

module.exports = async function checkVisualAfterEdits(evaluate, log) {
  await checkEdits(evaluate, log, part, false);
  await checkEdits(evaluate, log, part, true);
};

async function checkEdits(evaluate, log, make, formatted) {
  const text = Array.from({ length: PARTS }, (_, index) => make(index)).join('');
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  await evaluate(`(async () => {
    const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
    const wait = window.__afterEditsWait = async (label, check, ms = 20000) => {
      const started = performance.now();
      while (!await check()) {
        if (performance.now() - started > ms) throw new Error('Timed out: ' + label);
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    };
    if (document.body.classList.contains('is-editing')) await __act(toggle.click());
    await wait('the Reader', () => !document.body.classList.contains('is-editing'));
    // Opened as a file: only a file's whole text can be selected past the window.
    const bytes = new TextEncoder().encode(${JSON.stringify(text)}), id = 'visual-after-edits-${formatted}';
    await window.__desktopFixture.emitOpen({ name: 'after-edits.md', documentId: id, fileSession: { id, byteLength: bytes.length,
      chunkBytes: 256 * 1024, async closeSession() {}, async readRange(offset) { return bytes.slice(offset, offset + 256 * 1024); } } });
    await wait('the document', () => reader.getDocument()?.documentId === id && !reader.isOpeningDocument() && !reader.isLargeDocumentRendering(), 60000);
    document.querySelector('#readerShell').scrollTop = 0; getSelection().removeAllRanges();
    await __act(toggle.click());
    await wait('the editor', () => document.body.classList.contains('is-editing') && !toggle.disabled);
    await __act(document.querySelector('.editor-views [data-view="visual"]').click());
    const preview = document.querySelector('#editorPreview');
    await wait('Visual view', () => preview.isContentEditable && preview.childElementCount > 10);
    window.__afterEditsState = () => {
      const top = preview.getBoundingClientRect().top;
      const texts = [...preview.children].map((node) => node.textContent.trim());
      const from = [...preview.children].findIndex((node) => node.getBoundingClientRect().bottom > top + 1);
      const shown = from < 0 ? null : texts.slice(from).map((value) => /(?:Part|paragraph|item|part =) (\\d+)/.exec(value)?.[1]).find(Boolean);
      return { view: document.querySelector('#editorPanes').dataset.view, blocks: texts.length, part: shown === undefined ? null : Number(shown),
        odd: texts.filter((value) => value && !/^(?:Part \\d|Pla|item \\d|JavaScript|const part)/.test(value)).slice(0, 3).map((value) => value.slice(0, 40)),
        length: reader.getDocument().documentStore.length };
    }; })()`);

  const steps = [];
  const look = async (label, expected = null) => {
    // The part follows the scroll once what was typed is stored.
    let state;
    for (let tries = 0; tries < 100; tries += 1) {
      state = await evaluate('window.__afterEditsState()');
      if (state.blocks && !state.odd.length && (expected === null || Math.abs(state.part - expected) < PARTS / 10)) break;
      await pause(50);
    }
    steps.push({ label, ...state });
    const seen = JSON.stringify(steps);
    assert.equal(state.view, 'visual', `it stays in Visual view, ${label}: ${seen}`);
    assert.deepEqual(state.odd, [], `every block shown is a whole one, ${label}: ${seen}`);
    if (expected !== null) assert.ok(state.part !== null && Math.abs(state.part - expected) < PARTS / 10, `it shows the part scrolled to, ${label}: ${seen}`);
  };
  const scrollTo = async (share, label) => {
    await evaluate(`void (document.querySelector('#editorPreview').scrollTop = document.querySelector('#editorPreview').scrollHeight * ${share})`);
    await pause(100);
    await look(`${label}, scrolled to ${share * 100}%`, PARTS * share);
  };
  // Types into the first paragraph that begins on screen.
  const type = (words) => evaluate(`(async () => {
    const preview = document.querySelector('#editorPreview'), top = preview.getBoundingClientRect().top;
    const store = window.markdownVisionReader.getDocument().documentStore, revision = store.revision;
    const node = [...preview.querySelectorAll(':scope > p')].find((block) => block.getBoundingClientRect().top >= top).firstChild;
    preview.focus(); getSelection().collapse(node, 3);
    document.execCommand('insertText', false, ${JSON.stringify(words)});
    await window.__afterEditsWait('the typed text', () => store.revision !== revision); })()`);
  const command = (name, selectAll) => evaluate(`(async () => {
    const preview = document.querySelector('#editorPreview'), button = document.querySelector('[data-command="${name}"]');
    const store = window.markdownVisionReader.getDocument().documentStore, revision = store.revision;
    if (${selectAll}) {
      preview.focus();
      preview.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true }));
      await window.__afterEditsWait('Select All', () => !button.disabled && getSelection().toString().length > 100);
    }
    button.click();
    await window.__afterEditsWait('${name}', () => store.revision !== revision && !document.querySelector('#markdownSource').readOnly); })()`);

  await look('opened', 0);
  await type('typed '.repeat(60));
  await scrollTo(0.5, 'after typing at the start');
  await type('typed '.repeat(60));
  await scrollTo(0.9, 'after typing in the middle');
  await scrollTo(0.2, 'back up');
  const plain = steps.at(-1);
  if (!formatted) {
    await command('undo', false);
    await look('Undo of typing');
    await scrollTo(0.7, 'after Undo');
    log(`Visual view after typing: ${JSON.stringify(steps.map(({ label, part: shown }) => `${label}: part ${shown}`))}`);
    return;
  }
  await command('bold', true);
  await look('Bold on the whole document', plain.part);
  assert.ok(steps.at(-1).length >= plain.length + PARTS * 12, `Bold took the whole document: ${JSON.stringify(steps)}`);
  // As in a short document, what makes the blocks stays outside the format.
  const end = await evaluate(`(async () => { const store = window.markdownVisionReader.getDocument().documentStore;
    return store.readTextRange(store.length - 260, store.length); })()`);
  assert.ok(end.endsWith(`## **Part ${PARTS - 1}**\n\n**Plain text in paragraph ${PARTS - 1}, with a [link](https://example.com/${PARTS - 1}) and bold words.**\n\n`
    + `- **item ${PARTS - 1}**\n- **item two**\n\n\`\`\`js\nconst part = ${PARTS - 1};\n\nconst next = part + 1;\n\`\`\`\n\n`), end);
  await scrollTo(0.7, 'right after Bold');
  await pause(1500); // The document is scanned again after an edit.
  await scrollTo(0.4, 'some time after Bold');
  const before = steps.at(-1).part;
  await command('undo', false);
  // It stays where it was read.
  await look('Undo', before);
  assert.equal(steps.at(-1).length, plain.length, `Undo took Bold back: ${JSON.stringify(steps)}`);
  await scrollTo(0.6, 'right after Undo');
  // What goes in after everything goes in here too, not in Markdown view.
  await command('divider', true);
  await look('a divider after everything', PARTS - 1);
  const last = await evaluate(`(async () => { const store = window.markdownVisionReader.getDocument().documentStore;
    return store.readTextRange(store.length - 20, store.length); })()`);
  assert.ok(last.endsWith('\`\`\`\n\n\n\n---\n'), JSON.stringify(last));
  log(`Visual view after Bold: ${JSON.stringify(steps.map(({ label, part: shown }) => `${label}: part ${shown}`))}`);
}
