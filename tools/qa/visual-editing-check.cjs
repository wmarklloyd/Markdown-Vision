'use strict';
// Visual view edits text wherever it stands. Type into every text of a
// document and the rest of its source stays as it was; what a key or a button
// does to the structure is right; and little is left that only the Markdown
// can change.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const fixtures = path.resolve(__dirname, '../../tests/fixtures');

async function openVisual(window, markdown) {
  return window.webContents.executeJavaScript(`(async () => {
    const reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    const until = async (test) => { for (let i = 0; i < 400; i += 1) { if (test()) return true; await new Promise((done) => setTimeout(done, 10)); } return false; };
    if (document.body.classList.contains('is-editing')) { toggle.click(); await until(() => !document.body.classList.contains('is-editing')); }
    await reader.showDocument(${JSON.stringify(markdown)}, 'visual-editing.md');
    await settle();
    toggle.click();
    await until(() => document.body.classList.contains('is-editing'));
    document.querySelector('.editor-views [data-view="visual"]').click();
    const source = document.querySelector('#markdownSource'), preview = document.querySelector('#editorPreview');
    const ready = await until(() => source.value.length === ${markdown.length} && preview.isContentEditable && preview.childElementCount);
    return ready || source.value.length + ' of ' + ${markdown.length};
  })()`);
}

async function typeEverywhere(window, name, markdown) {
  assert.equal(await openVisual(window, markdown), true, `${name} opens in Visual view`);
  return window.webContents.executeJavaScript(`(async () => {
    const source = document.querySelector('#markdownSource'), preview = document.querySelector('#editorPreview');
    const original = source.value, mark = '\\ue123', selection = window.getSelection();
    const visible = (node) => !node.parentElement.closest('button,textarea,[hidden],.visual-block-actions,.json-tools,.code-color-mirror,.code-width-mirror,'
      + '.code-block-controls,.markdown-alert-title,.footnote-backref,.footnote-ref,iframe,video');
    const locked = [];
    const walker = document.createTreeWalker(preview, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.data.trim() || !visible(node) || node.parentElement.isContentEditable) continue;
      locked.push(node.parentElement.tagName + ': ' + node.data.trim().slice(0, 70));
    }
    const buttons = [...preview.querySelectorAll(':scope > :not([hidden]) [data-visual-edit="source"]')].map((button) => {
      const block = button.closest('[data-visual-block]');
      return (block.firstElementChild?.tagName || '?') + ': ' + block.textContent.trim().slice(0, 60);
    });
    const fields = [...preview.querySelectorAll('[data-mv-text]')];
    const failed = [];
    let typed = 0;
    let expected = original;
    for (const [index, field] of fields.entries()) {
      const before = source.value;
      for (let outer = field.closest('details'); outer; outer = outer.parentElement.closest('details')) outer.open = true;
      field.focus();
      const texts = document.createTreeWalker(field, NodeFilter.SHOW_TEXT);
      let last = null;
      while (texts.nextNode()) if (!texts.currentNode.parentElement.closest('.footnote-ref,[hidden]')) last = texts.currentNode;
      selection.collapse(last || field, last ? last.data.trimEnd().length : 0);
      document.execCommand('insertText', false, mark);
      const after = source.value;
      const rest = after.replace(mark, '');
      if (after.length === before.length + 1 && after.split(mark).length === before.split(mark).length + 1
          && after.replaceAll(mark, '') === original) typed += 1;
      else if (failed.length < 12) {
        let at = 0;
        while (before[at] === after[at] && at < after.length) at += 1;
        failed.push({ text: field.textContent.slice(0, 80), before: before.slice(Math.max(0, at - 30), at + 50), after: after.slice(Math.max(0, at - 30), at + 50) });
      }
      const now = after.replaceAll(mark, '');
      if (now !== original) {
        let at = 0;
        while (now[at] === original[at]) at += 1;
        failed.push({ elsewhere: [original.slice(Math.max(0, at - 60), at + 60), now.slice(Math.max(0, at - 60), at + 60)] });
        break;
      }
      if (index % 50 === 49) await new Promise((resolve) => setTimeout(resolve, 0));
    }
    return { fields: fields.length, typed, failed, locked, buttons };
  })()`);
}

// '|' is the caret, '[[' and ']]' a selection, in the text as it is shown.
async function act(window, { markdown, find, at, to, keys = [], command, type }) {
  assert.equal(await openVisual(window, markdown), true, `opens: ${markdown}`);
  await window.webContents.executeJavaScript(`(() => {
    const preview = document.querySelector('#editorPreview');
    const point = (text, after) => {
      const walker = document.createTreeWalker(preview, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode, index = node.data.indexOf(text);
        if (index >= 0 && node.parentElement.isContentEditable) return [node, index + (after ? text.length : 0)];
      }
      throw new Error('no editable text: ' + text + ' in ' + preview.innerHTML);
    };
    const find = ${JSON.stringify(find ?? null)}, at = ${JSON.stringify(at ?? 'end')}, to = ${JSON.stringify(to ?? null)};
    let start;
    if (find === '') {
      const field = preview.querySelector('[data-mv-text]:empty');
      start = [field, 0];
    } else start = point(find, at === 'end');
    const host = (start[0].nodeType === 3 ? start[0].parentElement : start[0]).closest('[data-mv-text],[data-direct-table-cell]') || preview;
    host.focus();
    const end = to === null ? start : point(to, true);
    if (host.contains(end[0])) window.getSelection().setBaseAndExtent(...start, ...end);
    else {
      // Dragged with the mouse.
      const place = ([node, offset], after) => {
        const range = document.createRange();
        range.setStart(node, after ? offset - 1 : offset);
        range.setEnd(node, after ? offset : offset + 1);
        const box = range.getBoundingClientRect();
        return { clientX: after ? box.right - 0.5 : box.left + 0.5, clientY: (box.top + box.bottom) / 2, bubbles: true, cancelable: true, buttons: 1 };
      };
      host.dispatchEvent(new MouseEvent('mousedown', place(start)));
      end[0].parentElement.dispatchEvent(new MouseEvent('mousemove', place(end, true)));
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    }
  })()`);
  if (command) {
    await window.webContents.executeJavaScript(`document.querySelector('[data-command="${command}"]').disabled
      ? Promise.reject(new Error('${command} is not available')) : document.querySelector('[data-command="${command}"]').click()`);
  }
  // As a key press reaches the page: the key first, then what it types.
  for (const key of [...keys, ...(type ? [...type] : [])]) {
    if (key === 'Undo') {
      await window.webContents.executeJavaScript(`(async () => {
        const source = document.querySelector('#markdownSource'), before = source.value;
        for (let i = 0; i < 200 && document.querySelector('[data-command="undo"]').disabled; i += 1) await new Promise((done) => setTimeout(done, 10));
        document.querySelector('[data-command="undo"]').click();
        for (let i = 0; i < 200 && source.value === before; i += 1) await new Promise((done) => setTimeout(done, 10));
        await new Promise((done) => setTimeout(done, 30));
      })()`);
      continue;
    }
    await window.webContents.executeJavaScript(`(() => {
      const key = ${JSON.stringify(key.replace('Shift+', ''))}, shiftKey = ${key.startsWith('Shift+')};
      const target = document.activeElement;
      if (!target.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }))) return;
      const active = document.activeElement;
      const command = { Enter: shiftKey ? 'insertLineBreak' : 'insertParagraph', Backspace: 'delete', Delete: 'forwardDelete' }[key];
      const inputType = { Enter: 'insertParagraph', Backspace: 'deleteContentBackward', Delete: 'deleteContentForward' }[key];
      const field = active.closest('[data-mv-text],#editorPreview');
      if (field && inputType && !shiftKey) {
        if (!field.dispatchEvent(new InputEvent('beforeinput', { inputType, bubbles: true, cancelable: true }))) return;
      }
      if (command) document.execCommand(command);
      else if (key.length === 1) document.execCommand('insertText', false, key);
    })()`);
  }
  return window.webContents.executeJavaScript(`document.querySelector('#markdownSource').value`);
}

const cases = [
  ['text in a nested list', { markdown: '- a\n  - b *c* d\n- b *c* d', find: ' d', type: 'X' }, '- a\n  - b *c* dX\n- b *c* d'],
  ['a repeated phrase', { markdown: '> same\n>\n> same', find: 'same', type: '!' }, '> same!\n>\n> same'],
  ['an entity and an escape stay', { markdown: '- a &amp; b \\* c <kbd>K</kbd>\n  - x', find: ' c ', type: 'Z' }, '- a &amp; b \\* c Z<kbd>K</kbd>\n  - x'],
  ['typed Markdown characters are text', { markdown: '> q', find: 'q', type: ' *a* <b>' }, '> q \\*a\\* \\<b\\>'],
  ['a heading with HTML', { markdown: '## A <kbd>K</kbd> key', find: 'key', type: 's' }, '## A <kbd>K</kbd> keys'],
  ['a setext heading', { markdown: 'Title *x*\n===', find: 'Title', type: 's' }, 'Titles *x*\n==='],
  ['a wrapped quote', { markdown: '> one\n> two\n> three', find: 'two', type: '2' }, '> one\n> two2\n> three'],
  ['a space before a wrap', { markdown: '> one\n> two\n>\n> - x', find: 'one', type: ' more' }, '> one more\n> two\n>\n> - x'],
  ['a cell with HTML', { markdown: '| a | b |\n| - | - |\n| <kbd>K</kbd> x | y |', find: ' x', type: '|' }, '| a | b |\n| - | - |\n| <kbd>K</kbd> x\\| | y |'],
  ['a reference link in a cell', { markdown: '| a |\n| - |\n| see [one][r] here |\n\n[r]: https://e.com', find: 'on', type: 's' },
    '| a |\n| - |\n| see [onse][r] here |\n\n[r]: https://e.com'],
  ['a link named by its text', { markdown: '- see [one] here\n  - x\n\n[one]: https://e.com', find: 'on', type: 's' },
    '- see [onse][one] here\n  - x\n\n[one]: https://e.com'],
  ['a footnote', { markdown: 'a[^1]\n\n[^1]: note **b** text\n', find: ' text', type: 's' }, 'a[^1]\n\n[^1]: note **b** texts\n'],
  ['a block of HTML', { markdown: '<div align="center">\n  <p>Hello <b>bold</b> there &amp; here</p>\n</div>', find: 'Hello', type: ' <x>' },
    '<div align="center">\n  <p>Hello &lt;x&gt; <b>bold</b> there &amp; here</p>\n</div>'],
  ['Markdown inside HTML', { markdown: '<details>\n<summary>More</summary>\n\nBody *text*\n\n</details>', find: 'More', type: '!' },
    '<details>\n<summary>More!</summary>\n\nBody *text*\n\n</details>'],
  ['raw preformatted HTML', { markdown: '<pre>\n*a*\n\nb\n</pre>\n\nx', find: 'b', type: '2' }, '<pre>\n*a*\n\nb2\n</pre>\n\nx'],
  ['the first of two lines in HTML', { markdown: '<div>\n<p>one\n  two</p>\n</div>', find: 'one', type: 's' }, '<div>\n<p>ones\n  two</p>\n</div>'],
  ['spaces after a text', { markdown: '> one\n> two  \n>\n> - x', find: 'one', type: 's' }, '> ones\n> two  \n>\n> - x'],
  ['code in a list', { markdown: '- a\n\n  ```js\n  one();\n  ```\n- b', find: 'one', type: '//' }, '- a\n\n  ```js\n  one//();\n  ```\n- b'],
  ['an empty item', { markdown: '- a\n- \n  - b', find: '', type: 'x' }, '- a\n- x\n  - b'],

  ['Enter in an item', { markdown: '- one two\n  - sub', find: 'one', keys: ['Enter'] }, '- one\n- two\n  - sub'],
  ['Enter after an item', { markdown: '1. one\n   - sub\n2. two', find: 'two', keys: ['Enter'], type: 'x' }, '1. one\n   - sub\n2. two\n3. x'],
  ['Enter after a task', { markdown: '> - [x] one', find: 'one', keys: ['Enter'], type: 'x' }, '> - [x] one\n> - [ ] x'],
  ['Enter in formatted text', { markdown: '- **bold text**\n  - s', find: 'bold', keys: ['Enter'] }, '- **bold**\n- **text**\n  - s'],
  ['Enter in a loose list', { markdown: '- one\n\n- two', find: 'two', keys: ['Enter'], type: 'x' }, '- one\n\n- two\n\n- x'],
  ['Enter in a quote', { markdown: '> one two *x*\n>\n> three', find: 'one', keys: ['Enter'] }, '> one\n>\n> two *x*\n>\n> three'],
  ['Enter after a quoted paragraph', { markdown: '> one\n>\n> - x', find: 'one', keys: ['Enter'], type: 'new' }, '> one\n>\n> new\n>\n> - x'],
  ['Enter in an empty nested item', { markdown: '- one\n  - two\n  - ', find: '', keys: ['Enter'], type: 'x' }, '- one\n  - two\n- x'],
  ['Enter in a paragraph with HTML', { markdown: 'one <kbd>K</kbd> two', find: 'one', keys: ['Enter'] }, 'one\n\n<kbd>K</kbd> two'],
  ['Enter in a cell', { markdown: '| a |\n| - |\n| <kbd>K</kbd> xy |', find: ' x', keys: ['Enter'] }, '| a |\n| - |\n| <kbd>K</kbd> x<br>y |'],
  ['Shift+Enter', { markdown: '> - one two', find: 'one', keys: ['Shift+Enter'] }, '> - one  \n>   two'],
  ['Backspace joins items', { markdown: '- one\n- *two*\n  - s', find: 'two', at: 'start', keys: ['Backspace'] }, '- one*two*\n  - s'],
  ['Backspace at the first item', { markdown: '- one\n  - s', find: 'one', at: 'start', keys: ['Backspace'] }, 'one\n\n  - s'],
  ['Backspace at a heading', { markdown: '> ## One\n> text', find: 'One', at: 'start', keys: ['Backspace'] }, '> One\n> text'],
  ['Delete joins paragraphs', { markdown: '> one\n>\n> two', find: 'one', keys: ['Delete'] }, '> onetwo'],
  ['Backspace after a list', { markdown: '- one\n  - two\n\nmid *x*', find: 'mid', at: 'start', keys: ['Backspace'] }, '- one\n  - twomid *x*'],
  ['Delete before a quote', { markdown: 'mid\n\n> one\n>\n> - x', find: 'mid', keys: ['Delete'] }, 'midone\n>\n> - x'],
  ['Delete after a list', { markdown: '- one\n  - two\n\nmid *x*', find: 'two', keys: ['Delete'] }, '- one\n  - twomid *x*'],
  ['Backspace at the start of a quote', { markdown: '> one <kbd>K</kbd>\n>\n> - x', find: 'one', at: 'start', keys: ['Backspace'] }, 'one <kbd>K</kbd>\n\n- x'],
  ['Undo of Enter', { markdown: '- one\n  - two\n- x', find: 'two', keys: ['Enter', 'Undo'], type: 'Z' }, '- one\n  - twoZ\n- x'],
  ['Tab', { markdown: '- one\n\n  text\n- two\n  - s', find: 'two', keys: ['Tab'] }, '- one\n\n  text\n  - two\n    - s'],
  ['Shift+Tab', { markdown: '- one\n\n  text\n  - two\n    - s', find: 'two', keys: ['Shift+Tab'] }, '- one\n\n  text\n- two\n  - s'],

  ['bold in a nested list', { markdown: '- a\n  - one two', find: 'one', at: 'start', to: 'one', command: 'bold' }, '- a\n  - **one** two'],
  ['bold within a word', { markdown: '> - a-bc', find: '-b', at: 'start', to: '-b', command: 'bold' }, '> - a<strong>-b</strong>c'],
  ['unbold', { markdown: '- a\n  - __one__ two', find: 'one', at: 'start', to: 'one', command: 'bold' }, '- a\n  - one two'],
  ['highlight in a quote', { markdown: '> - one &lt; two', find: 'one', at: 'start', to: 'one', command: 'highlight' }, '> - <mark>one</mark> &lt; two'],
  ['bold in HTML', { markdown: '<div>\n<p>one two</p>\n</div>', find: 'one', at: 'start', to: 'one', command: 'bold' },
    '<div>\n<p><strong>one</strong> two</p>\n</div>'],
  ['heading in a quote', { markdown: '> one\n> two\n>\n> - x', find: 'one', command: 'heading' }, '> # one two\n>\n> - x'],
  ['numbers for bullets', { markdown: '- a\n  - s\n- b', find: 'a', command: 'ordered' }, '1. a\n   - s\n2. b'],
  ['a task', { markdown: '> - a\n> - b', find: 'a', command: 'task' }, '> - [ ] a\n> - b'],
  ['no longer a quote', { markdown: '> one <kbd>K</kbd>\n>\n> - x', find: 'one', command: 'quote' }, 'one <kbd>K</kbd>\n\n- x'],

  ['typing over two items', { markdown: '- one\n  - two\n- three four', find: 'ne', at: 'start', to: 'three', type: 'X' }, '- oX four'],
  ['bold over two items', { markdown: '- one\n  - two\n- three four', find: 'one', at: 'start', to: 'three', command: 'bold' },
    '- **one**\n  - **two**\n- **three** four'],
  ['deleting across blocks', { markdown: 'start here\n\n- **bold text** x\n  - y\n\nlast one', find: ' here', at: 'start', to: 'bold', keys: ['Backspace'] },
    'start **text** x\n  - y\n\nlast one'],
  ['deleting whole blocks', { markdown: 'a\n\n- b\n  - c\n\nd', find: 'b', at: 'start', to: 'c', type: 'X' }, 'a\n\nX\n\nd'],
  ['deleting across cells', { markdown: '| <kbd>one</kbd> | <kbd>two</kbd> |\n| - | - |\n| x | y |', find: 'ne', at: 'start', to: 't', keys: ['Delete'] },
    '| <kbd>o</kbd> | <kbd>wo</kbd> |\n| - | - |\n| x | y |'],
];

async function checkVisualEditing(window, log = console.log) {
  const problems = [];
  for (const [name, action, expected] of cases) {
    const actual = await act(window, action).catch((error) => 'ERROR ' + error.message);
    if (actual !== expected) problems.push({ name, expected, actual });
  }
  const locked = {};
  for (const file of fs.readdirSync(fixtures).filter((entry) => entry.endsWith('.md'))) {
    const markdown = fs.readFileSync(path.join(fixtures, file), 'utf8').replace(/\r\n?/g, '\n');
    const result = await typeEverywhere(window, file, markdown);
    locked[file] = { fields: result.fields, typed: result.typed, locked: result.locked, buttons: result.buttons };
    if (result.failed.length || result.typed !== result.fields) problems.push({ name: file, typed: result.typed, fields: result.fields, failed: result.failed });
  }
  if (process.env.MV_VISUAL_EDITING_REPORT) log(JSON.stringify(locked, null, 1));
  log('Visual editing: ' + JSON.stringify(Object.fromEntries(Object.entries(locked).map(([file, entry]) =>
    [file, { texts: entry.fields, locked: entry.locked.length, toMarkdown: entry.buttons.length }]))));
  assert.deepEqual(problems, [], 'Visual view edits every text in place: ' + JSON.stringify(problems, null, 1));
  for (const [file, entry] of Object.entries(locked)) {
    assert.ok(entry.locked.length <= 4, `${file}: text that only the Markdown can change: ${JSON.stringify(entry.locked)}`);
  }
}

module.exports = { checkVisualEditing, openVisual, typeEverywhere };
