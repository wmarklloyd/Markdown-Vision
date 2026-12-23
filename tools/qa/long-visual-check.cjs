'use strict';
// Visual view of a document longer than the part it shows at once: it
// scrolls through the whole of it, and Find counts and shows what it shows.
const assert = require('assert');

const part = (index) => `## Part ${index}\n\nPlain arboryx text in paragraph ${index}, with a [link](https://example.com/arboryx/${index}) `
  + `and **arb**oryx split.\n\n- item arboryx ${index}\n- item two\n\n\`\`\`js\nconst arboryx = ${index};\n\`\`\`\n\n`;

async function checkLongVisual(window, log = console.log) {
  const parts = 2500;
  const markdown = Array.from({ length: parts }, (_, index) => part(index)).join('');
  // The editor holds a window of the document, not all of it.
  const opened = await window.webContents.executeJavaScript(`(async () => {
    const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
    const until = async (test) => { for (let i = 0; i < 1500; i += 1) { if (test()) return true; await new Promise((done) => setTimeout(done, 20)); } return false; };
    if (document.body.classList.contains('is-editing')) { toggle.click(); await until(() => !document.body.classList.contains('is-editing')); }
    await reader.showDocument(${JSON.stringify(markdown)}, 'long-visual.md');
    toggle.click();
    await until(() => document.body.classList.contains('is-editing') && !toggle.disabled);
    document.querySelector('.editor-views [data-view="visual"]').click();
    const preview = document.querySelector('#editorPreview');
    return until(() => preview.isContentEditable && preview.childElementCount > 10);
  })()`);
  assert.equal(opened, true, 'the long document opens in Visual view');
  // Each scroll step is an evaluation of its own, and the waits are here, not
  // in the hidden page, whose timers may be slowed. Each part logs its time.
  const evaluate = (code) => window.webContents.executeJavaScript(code);
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const timed = async (label, work) => {
    const started = Date.now();
    log(`Long Visual view, ${label}: started`);
    const value = await work();
    log(`Long Visual view, ${label}: ${Date.now() - started} ms`);
    return value;
  };
  // The part number of the first block on screen.
  const firstShown = () => evaluate(`(() => {
    const preview = document.querySelector('#editorPreview');
    const box = preview.getBoundingClientRect();
    for (const node of preview.children) {
      if (node.getBoundingClientRect().bottom <= box.top + 1) continue;
      const text = node.textContent;
      const found = /Part (\\d+)/.exec(text) || /paragraph (\\d+)/.exec(text) || /item arboryx (\\d+)/.exec(text) || /= (\\d+)/.exec(text);
      if (found) return Number(found[1]);
    }
    return null;
  })()`);
  const until = async (test, ms = 5000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (await test()) return true; await pause(40); }
    return false;
  };
  const run = async (step, count) => {
    const seen = [];
    for (let index = 0; index < count; index += 1) {
      await evaluate(`void (document.querySelector('#editorPreview').scrollTop += ${step})`);
      await pause(50);
      seen.push(await firstShown());
    }
    const numbers = seen.filter(Number.isFinite);
    return { from: numbers[0], to: numbers.at(-1), steady: numbers.every((value, index) => !index || (step > 0 ? value >= numbers[index - 1] : value <= numbers[index - 1])) };
  };
  const result = { bar: await evaluate(`document.querySelector('#visualSectionNavigation').hidden`) };
  result.down = await timed('scroll down', () => run(2000, 25));
  result.middle = await timed('scrollbar middle', async () => {
    await evaluate(`void (document.querySelector('#editorPreview').scrollTop = document.querySelector('#editorPreview').scrollHeight / 2)`);
    await until(async () => await firstShown() > 500);
    return firstShown();
  });
  result.up = await timed('scroll up', () => run(-2000, 25));
  // Past the text the editor holds, with a store that is slow to read: the
  // view does not go back to where it was when the read began.
  result.slow = await timed('scroll past the loaded text', async () => {
    await evaluate(`void (() => {
      const editor = window.MarkdownVisionPagedSourceEditor.PagedSourceEditor.prototype, open = editor.open;
      window.__slowReads = 0;
      window.__restoreOpen = () => { editor.open = open; };
      editor.open = async function (...args) {
        window.__slowReads += 1;
        await new Promise((resolve) => setTimeout(resolve, 200));
        return open.apply(this, args);
      };
    })()`);
    const scrolled = await run(-3000, 45);
    scrolled.reads = await evaluate('window.__restoreOpen(), window.__slowReads');
    return scrolled;
  });
  result.end = await timed('scrollbar end', async () => {
    await evaluate(`void (document.querySelector('#editorPreview').scrollTop = document.querySelector('#editorPreview').scrollHeight)`);
    await until(() => evaluate(`document.querySelector('#editorPreview').textContent.includes('paragraph ${parts - 1},')`));
    return evaluate(`[...document.querySelector('#editorPreview').children].map((node) => /(?:Part|paragraph|arboryx =?) (\\d+)/.exec(node.textContent)?.[1]).filter(Boolean).map(Number).at(-1)`);
  });
  // Find runs in three evaluations, each well inside the harness's limit on a
  // slow computer: the search, the navigation and an edit.
  const findHelpers = `
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const until = async (test, ms = 30000) => { const end = Date.now() + ms; while (Date.now() < end) { if (test()) return true; await wait(40); } return false; };
    const preview = document.querySelector('#editorPreview');
    const input = document.querySelector('#searchInput');
    const count = document.querySelector('#searchCount');
    const next = document.querySelector('#nextSearchMatch');
    // The text under the selected match's highlight, and its block.
    const selected = () => {
      const mark = document.querySelector('#editorSearchOverlay .is-active');
      if (!mark) return null;
      const box = mark.getBoundingClientRect();
      const view = preview.getBoundingClientRect();
      const point = document.caretRangeFromPoint(box.left + 2, box.top + box.height / 2);
      const element = point && (point.startContainer.nodeType === 3 ? point.startContainer.parentElement : point.startContainer);
      const block = element?.closest('[data-visual-block]');
      return { block: block ? block.textContent.trim().slice(0, 24) : '', shown: box.top >= view.top && box.bottom <= view.bottom };
    };
    const search = async (query) => {
      input.value = query;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(100);
      await until(() => !count.hasAttribute('aria-busy') && /\\d/.test(count.textContent) && !count.textContent.includes('…'));
      await wait(400);
      return count.textContent.replace(/\\D+/g, ' ').trim();
    };
  `;
  const findScript = (body) => window.webContents.executeJavaScript(`(async () => {${findHelpers}\n${body}\n})()`);
  const found = await timed('Find', () => findScript(`
    document.querySelector('#searchButton').click();
    const out = {};
    out.found = await search('arboryx');
    out.steps = [selected()];
    for (let index = 0; index < 4; index += 1) { next.click(); await wait(600); out.steps.push(selected()); }
    return out;`));
  const far = await timed('Find far', () => findScript(`
    const out = {};
    out.hidden = await search('example.com');
    out.far = await search('paragraph 2400,');
    out.farSelected = selected();
    return out;`));
  const edited = await timed('Find after an edit', () => findScript(`
    // An edit is found once the Reader has it.
    preview.scrollTop = 0;
    await wait(500);
    await until(() => preview.querySelector('p'), 5000);
    const text = preview.querySelector('p');
    const host = text.closest('[contenteditable="true"]') || text;
    host.focus();
    const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
    window.getSelection().collapse(walker.nextNode(), 0);
    document.execCommand('insertText', false, 'arboryx ');
    await wait(800);
    return { edited: await search('arboryx') };`));
  // The Markdown side is scrolled until it loads another part, with the caret
  // still in Visual: what is typed then goes in at a caret, or nowhere. It
  // once replaced 32 KB somewhere else in the document.
  const split = await timed('split view edits', () => evaluate(`(async () => {
    const wait = (ms) => new Promise((done) => setTimeout(done, ms));
    const until = async (test) => { for (let i = 0; i < 250; i += 1) { if (await test()) return true; await wait(20); } return false; };
    const reader = window.markdownVisionReader, source = document.querySelector('#markdownSource'), preview = document.querySelector('#editorPreview');
    const text = async () => {
      const store = reader.getDocument().documentStore;
      let all = '';
      for (let at = 0; at < store.length; at += 200000) {
        const part = await store.readTextRange(at, Math.min(store.length, at + 200000));
        all += typeof part === 'string' ? part : part.text;
      }
      return all;
    };
    const change = (before, after) => {
      let from = 0, kept = 0;
      while (from < before.length && before[from] === after[from]) from += 1;
      while (kept < before.length - from && kept < after.length - from && before.at(-1 - kept) === after.at(-1 - kept)) kept += 1;
      return { removed: before.length - from - kept, added: after.slice(from, after.length - kept) };
    };
    const place = (paragraph) => {
      (paragraph.closest('[contenteditable="true"]') || preview).focus();
      window.getSelection().collapse(document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT).nextNode(), 6);
    };
    const paragraph = () => {
      const box = preview.getBoundingClientRect();
      return [...preview.querySelectorAll('p')].find((node) => /^Plain/.test(node.textContent) && node.getBoundingClientRect().top >= box.top);
    };
    const paragraphShown = (words) => {
      const box = preview.getBoundingClientRect();
      return [...preview.querySelectorAll('p')].some((node) => {
        const at = node.getBoundingClientRect();
        return node.textContent.includes(words) && at.top < box.bottom && at.bottom > box.top;
      });
    };
    document.querySelector('.editor-views [data-view="split"]').click();
    preview.scrollTop = 0;
    await wait(500);
    place(paragraph());
    const before = await text(), window0 = source.value;
    for (let i = 0; i < 3; i += 1) { source.scrollTop = source.scrollHeight; await wait(400); }
    const swapped = await until(() => source.value !== window0);
    await wait(300);
    const inStep = source.value.includes(paragraph()?.textContent.match(/paragraph \\d+/)[0]);
    document.execCommand('insertText', false, 'QQ');
    await wait(500);
    const stray = change(before, await text());
    place(paragraph());
    const middle = await text();
    document.execCommand('insertText', false, 'ZZ');
    await wait(500);
    const typed = change(middle, await text());
    // Text selected while another part is loading keeps the part shown, and
    // typing replaces the selection only. It once replaced the whole part.
    document.querySelector('.editor-views [data-view="source"]').click();
    await wait(300);
    source.focus();
    source.setSelectionRange(5, 5);
    const store = reader.getDocument().documentStore, read = store.readTextRange;
    let reads = 0;
    store.readTextRange = async function (...args) { const text = await read.apply(this, args); reads += 1; await wait(150); return text; };
    const shown = source.value;
    source.scrollTop = source.scrollTop > 2000 ? 0 : source.scrollHeight;
    const loading = await until(() => reads > 0);
    source.setSelectionRange(source.value.length >> 1, (source.value.length >> 1) + 4);
    await wait(700);
    store.readTextRange = read;
    const chosen = await text(), selected = source.value.slice(source.selectionStart, source.selectionEnd);
    document.execCommand('insertText', false, '@@@@@@');
    await wait(500);
    const whileLoading = { loading, kept: selected.length === 4, ...change(chosen, await text()) };
    // A text box that is not what the editor holds is put right, not stored.
    // As a key does it: execCommand alone sends no beforeinput event.
    const type = (data) => {
      if (source.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data, bubbles: true, cancelable: true }))) {
        document.execCommand('insertText', false, data);
      }
    };
    const spoil = () => { source.value = 'x'.repeat(1000) + source.value.slice(3000); source.setSelectionRange(10, 14); };
    const whole = await text();
    spoil();
    type('@');
    await wait(500);
    spoil();
    document.querySelector('[data-command="bold"]').click();
    await wait(500);
    const outOfStep = change(whole, await text());
    type('@');
    await wait(500);
    const again = change(whole, await text());
    // Windows line endings put in as text; typing goes on after it. (Over
    // Select All: test-paged-source-editor.cjs, as this page's store has none.)
    source.focus();
    const words = source.value.indexOf('\\nPlain', source.value.length >> 1) + 1;
    source.setSelectionRange(words, words + 4);
    const plain = await text();
    type('one\\r\\ntwo');
    await wait(500);
    type('@');
    await wait(500);
    const pasted = change(plain, await text());
    // Split view: Undo on the Markdown side shows on the Visual side.
    document.querySelector('.editor-views [data-view="split"]').click();
    await wait(300);
    source.focus();
    type('beside');
    const typedShown = await until(() => preview.textContent.includes('two@beside'));
    source.dispatchEvent(new InputEvent('beforeinput', { inputType: 'historyUndo', bubbles: true, cancelable: true }));
    const undoShown = await until(() => preview.textContent.includes('two@') && !preview.textContent.includes('beside'));
    // Find goes to a match while its text is typed; the focus stays there.
    const box = document.querySelector('#searchInput'), found = {};
    const beforeFind = await text();
    for (const view of ['source', 'split']) {
      document.querySelector('.editor-views [data-view="' + view + '"]').click();
      await wait(300);
      source.focus();
      source.setSelectionRange(5, 5);
      document.querySelector('#searchButton').click();
      const seen = [];
      for (const query of ['paragraph 19', 'paragraph 1900']) {
        box.value = query;
        box.dispatchEvent(new Event('input', { bubbles: true }));
        await until(() => document.querySelector('#searchCount').textContent.startsWith('1 ')
          && source.value.slice(source.selectionStart, source.selectionEnd) === query);
        await wait(300);
        seen.push(document.activeElement.id);
      }
      const at = source.scrollTop;
      found[view] = { seen, scrolled: at > 1000, visual: view === 'source' || paragraphShown('paragraph 1900,') };
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      found[view].closed = document.querySelector('#searchPanel').hidden;
    }
    found.unchanged = await text() === beforeFind;
    // Typing near the start of the loaded text loads what is before it (it
    // reaches the document's end here); the Markdown side keeps the focus.
    source.focus();
    source.setSelectionRange(4000, 4000);
    const last = source.value;
    document.execCommand('insertText', false, 'near');
    const more = await until(() => Math.abs(source.value.length - last.length) > 100 || source.value.slice(0, 200) !== last.slice(0, 200));
    await wait(300);
    const near = { more, focus: document.activeElement.id, caret: source.value.slice(source.selectionStart - 4, source.selectionStart) };
    // A click on a selection of the whole loaded part: the browser clears it
    // only after the button is let go, and it does not come back.
    source.setSelectionRange(0, source.value.length, 'forward');
    source.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    source.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
    source.setSelectionRange(100, 100);
    const partLength = source.value.length;
    await wait(1200);
    const clicked = { reaches: reader.getDocument().documentStore.length > partLength + 1000, same: source.value.length === partLength,
      start: source.selectionStart, end: source.selectionEnd };
    // The document's scrollbar leaves the focus in the text.
    const bar = document.querySelector('#sourceDocumentScroll');
    clicked.bar = !bar.hidden && !bar.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    document.querySelector('.editor-views [data-view="visual"]').click();
    return { found, near, clicked, swapped, inStep, stray, typed, whileLoading, outOfStep, again, pasted, typedShown, undoShown };
  })()`));
  Object.assign(result, found, far, edited, { split });
  log('Long Visual view: ' + JSON.stringify(result));
  assert.equal(result.bar, true, 'no section bar: the document scrolls');
  assert.ok(result.down.steady && result.down.to > result.down.from + 100, `scrolls down steadily: ${JSON.stringify(result.down)}`);
  assert.ok(Math.abs(result.middle - parts / 2) < parts / 10, `the scrollbar's middle is the document's: ${result.middle}`);
  assert.ok(result.up.steady && result.up.to < result.up.from - 100, `scrolls up steadily: ${JSON.stringify(result.up)}`);
  assert.ok(result.slow.reads > 0 && result.slow.steady && result.slow.to < result.slow.from - 300,
    `scrolls steadily past the loaded text: ${JSON.stringify(result.slow)}`);
  assert.equal(result.end, parts - 1, 'the scrollbar reaches the end of the document');
  assert.equal(result.found, '1 10 000', 'Find counts what Visual view shows: not the link addresses, and the split word');
  const blocks = result.steps.map((step) => step && step.shown && step.block);
  assert.deepEqual(blocks.map((block) => block && block.slice(0, 7)),
    ['Plain a', 'Plain a', 'item ar', 'JavaScr', 'Plain a'], `each match is shown in turn: ${JSON.stringify(result.steps)}`);
  assert.equal(result.hidden, '0', 'text only in link addresses is not found');
  assert.equal(result.far, '1 1', 'a match far into the document is found');
  assert.ok(result.farSelected?.shown && result.farSelected.block.startsWith('Plain arboryx text in pa'), `and shown: ${JSON.stringify(result.farSelected)}`);
  assert.equal(result.edited, '1 10 001', 'Find counts an edit');
  assert.ok(split.swapped && split.inStep, `Visual follows when the Markdown side loads another part: ${JSON.stringify(split)}`);
  assert.ok(split.stray.removed === 0 && ['', 'QQ'].includes(split.stray.added), `typing after that replaces nothing: ${JSON.stringify(split.stray)}`);
  assert.deepEqual(split.typed, { removed: 0, added: 'ZZ' }, 'an edit made then goes in where the caret is');
  assert.deepEqual(split.whileLoading, { loading: true, kept: true, removed: 4, added: '@@@@@@' }, 'typing over text selected while a part loads replaces that text only');
  assert.deepEqual(split.outOfStep, { removed: 0, added: '' }, 'a text box out of step with the document stores nothing');
  assert.deepEqual(split.again, { removed: 0, added: '@' }, 'and typing goes on after that');
  assert.deepEqual(split.pasted, { removed: 4, added: 'one\ntwo@' }, 'pasted Windows line endings become the document\'s, and typing goes on');
  assert.deepEqual([split.typedShown, split.undoShown], [true, true], 'Visual shows typing and Undo from the Markdown side');
  const kept = { seen: ['searchInput', 'searchInput'], scrolled: true, visual: true, closed: true };
  assert.deepEqual(split.found, { source: kept, split: kept, unchanged: true }, 'Find keeps the focus while its text is typed, and shows the match');
  assert.deepEqual(split.near, { more: true, focus: 'markdownSource', caret: 'near' }, 'the Markdown side keeps the focus when more text loads');
  assert.equal(split.clicked.start, split.clicked.end, 'a click on a selection up to the edge clears it');
  assert.deepEqual([split.clicked.reaches, split.clicked.same, split.clicked.bar], [true, true, true], 'the click loads nothing, and the scrollbar takes no focus');
}

module.exports = { checkLongVisual };
