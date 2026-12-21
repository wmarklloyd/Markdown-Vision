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
  const result = await window.webContents.executeJavaScript(`(async () => {
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const until = async (test, ms = 60000) => { const end = Date.now() + ms; while (Date.now() < end) { if (test()) return true; await wait(40); } return false; };
    const preview = document.querySelector('#editorPreview');
    const numberOf = (text) => Number((/Part (\\d+)/.exec(text) || /paragraph (\\d+)/.exec(text)
      || /item arboryx (\\d+)/.exec(text) || /= (\\d+)/.exec(text) || [])[1]);
    const firstShown = () => {
      const box = preview.getBoundingClientRect();
      for (const node of preview.children) {
        if (node.getBoundingClientRect().bottom <= box.top + 1) continue;
        const number = numberOf(node.textContent);
        if (Number.isFinite(number)) return number;
      }
      return NaN;
    };
    const out = { bar: document.querySelector('#visualSectionNavigation').hidden };
    const run = async (step, count) => {
      const seen = [];
      for (let index = 0; index < count; index += 1) { preview.scrollTop += step; await wait(50); seen.push(firstShown()); }
      const numbers = seen.filter(Number.isFinite);
      return { from: numbers[0], to: numbers.at(-1), steady: numbers.every((value, index) => !index || (step > 0 ? value >= numbers[index - 1] : value <= numbers[index - 1])) };
    };
    out.down = await run(700, 80);
    preview.scrollTop = preview.scrollHeight / 2;
    await until(() => firstShown() > 500, 5000);
    out.middle = firstShown();
    out.up = await run(-700, 80);
    preview.scrollTop = preview.scrollHeight;
    await until(() => preview.textContent.includes('paragraph ${parts - 1},'), 5000);
    out.end = [...preview.children].map((node) => numberOf(node.textContent)).filter(Number.isFinite).at(-1);

    return out;
  })()`);
  Object.assign(result, await window.webContents.executeJavaScript(`(async () => {
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const until = async (test, ms = 60000) => { const end = Date.now() + ms; while (Date.now() < end) { if (test()) return true; await wait(40); } return false; };
    const preview = document.querySelector('#editorPreview');
    const numberOf = (text) => Number((/Part (\\d+)/.exec(text) || /paragraph (\\d+)/.exec(text)
      || /item arboryx (\\d+)/.exec(text) || /= (\\d+)/.exec(text) || [])[1]);
    const firstShown = () => {
      const box = preview.getBoundingClientRect();
      for (const node of preview.children) {
        if (node.getBoundingClientRect().bottom <= box.top + 1) continue;
        const number = numberOf(node.textContent);
        if (Number.isFinite(number)) return number;
      }
      return NaN;
    };
    const out = {};
    const input = document.querySelector('#searchInput');
    const count = document.querySelector('#searchCount');
    const next = document.querySelector('#nextSearchMatch');
    document.querySelector('#searchButton').click();
    // The text under the selected match's highlight, and its block's number.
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
    out.found = await search('arboryx');
    out.steps = [selected()];
    for (let index = 0; index < 4; index += 1) { next.click(); await wait(600); out.steps.push(selected()); }
    out.hidden = await search('example.com');
    out.far = await search('paragraph 2400,');
    out.farSelected = selected();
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
    out.edited = await search('arboryx');
    return out;
  })()`));
  log('Long Visual view: ' + JSON.stringify(result));
  assert.equal(result.bar, true, 'no section bar: the document scrolls');
  assert.ok(result.down.steady && result.down.to > result.down.from + 100, `scrolls down steadily: ${JSON.stringify(result.down)}`);
  assert.ok(Math.abs(result.middle - parts / 2) < parts / 10, `the scrollbar's middle is the document's: ${result.middle}`);
  assert.ok(result.up.steady && result.up.to < result.up.from - 100, `scrolls up steadily: ${JSON.stringify(result.up)}`);
  assert.equal(result.end, parts - 1, 'the scrollbar reaches the end of the document');
  assert.equal(result.found, '1 10 000', 'Find counts what Visual view shows: not the link addresses, and the split word');
  const blocks = result.steps.map((step) => step && step.shown && step.block);
  assert.deepEqual(blocks.map((block) => block && block.slice(0, 7)),
    ['Plain a', 'Plain a', 'item ar', 'JavaScr', 'Plain a'], `each match is shown in turn: ${JSON.stringify(result.steps)}`);
  assert.equal(result.hidden, '0', 'text only in link addresses is not found');
  assert.equal(result.far, '1 1', 'a match far into the document is found');
  assert.ok(result.farSelected?.shown && result.farSelected.block.startsWith('Plain arboryx text in pa'), `and shown: ${JSON.stringify(result.farSelected)}`);
  assert.equal(result.edited, '1 10 001', 'Find counts an edit');
}

module.exports = { checkLongVisual };
