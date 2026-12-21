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
async function act(window, { markdown, find, at, to, keys = [], command, answer, choose, paste, type }) {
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
    await window.webContents.executeJavaScript(`${answer === undefined ? '' : `window.prompt = () => ${JSON.stringify(answer)};`} document.querySelector('[data-command="${command}"]').disabled
      ? Promise.reject(new Error('${command} is not available')) : document.querySelector('[data-command="${command}"]').click()`);
  }
  if (choose) await window.webContents.executeJavaScript(`(() => {
    const form = document.querySelector('dialog[open] form');
    form.querySelector('select').value = '${choose}';
    form.requestSubmit();
  })()`);
  if (paste !== undefined) await window.webContents.executeJavaScript(`(() => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', ${JSON.stringify(paste)});
    document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  })()`);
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
      const inputType = { Enter: shiftKey ? 'insertLineBreak' : 'insertParagraph', Backspace: 'deleteContentBackward', Delete: 'deleteContentForward' }[key];
      const field = active.closest('[data-mv-text],[data-direct-table-cell],#editorPreview');
      if (field && inputType) {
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

  ['typing beside a line break of two spaces', { markdown: 'one  \nthree four\n\nx', find: 'three', type: 'X' }, 'one  \nthreeX four\n\nx'],
  ['typing beside a line break of a backslash', { markdown: 'one\\\nthree four\n\nx', find: 'one', type: 'X' }, 'oneX\\\nthree four\n\nx'],
  ['Enter after a text with line breaks', { markdown: 'one  \ntwo', find: 'two', keys: ['Enter'], type: 'x' }, 'one  \ntwo\n\nx'],
  ['Shift+Enter in a paragraph', { markdown: 'one two\n\nx', find: 'one', keys: ['Shift+Enter'] }, 'one  \ntwo\n\nx'],
  ['Shift+Enter, then more', { markdown: 'one two\n\nx', find: 'two', keys: ['Shift+Enter'], type: 'more' }, 'one two  \nmore\n\nx'],
  ['Shift+Enter in an item', { markdown: '- one\n- two three\n- four', find: 'two', keys: ['Shift+Enter'] }, '- one\n- two  \n  three\n- four'],
  ['Shift+Enter in a numbered item', { markdown: '1. one two', find: 'one', keys: ['Shift+Enter'] }, '1. one  \n   two'],
  ['Shift+Enter in a heading', { markdown: '# one two', find: 'one', keys: ['Shift+Enter'] }, '# one<br> two'],
  ['Shift+Enter in a plain quote', { markdown: '> one two', find: 'one', keys: ['Shift+Enter'] }, '> one  \n> two'],
  ['Undo of Shift+Enter', { markdown: '- one two\n- x', find: 'one', keys: ['Shift+Enter', 'Undo'] }, '- one two\n- x'],
  ['a heading in an item', { markdown: '- one\n- two', find: 'one', command: 'heading' }, '- # one\n- two'],
  ['a heading in a plain quote', { markdown: '> one', find: 'one', at: 'start', to: 'one', command: 'heading' }, '> # one'],
  ['code in an item', { markdown: '- one\n- two', find: 'two', command: 'codeblock' }, '- one\n- ```\n  two\n  ```'],
  ['a divider after a list', { markdown: '- one\n- two\n\nx', find: 'one', at: 'start', to: 'one', command: 'divider' }, '- one\n- two\n\n---\n\nx'],
  ['a divider with the caret in a list', { markdown: '- one\n- two\nx', find: 'two', command: 'divider' }, '- one\n- two\nx\n\n---'],
  ['a divider after a quote', { markdown: '> one\n\nx', find: 'one', at: 'start', to: 'one', command: 'divider' }, '> one\n\n---\n\nx'],
  ['a divider keeps the selected text', { markdown: '# one two\nx y', find: 'one', at: 'start', to: 'one', command: 'divider' }, '# one two\n\n---\n\nx y'],
  ['a divider in a paragraph', { markdown: 'one two', find: 'one', command: 'divider' }, 'one\n\n---\n\ntwo'],
  ['a divider after a table', { markdown: '| a | b |\n| - | - |\n| c | d |\n\nx', find: 'c', command: 'divider' }, '| a | b |\n| - | - |\n| c | d |\n\n---\n\nx'],
  ['a table after a list', { markdown: '- one\n\nx', find: 'one', command: 'table', answer: '2', type: 'N' },
    '- one\n\n| N | Header 2 |\n| --- | --- |\n| Cell | Cell |\n\nx'],
  ['a table after a paragraph', { markdown: 'one', find: 'one', command: 'table', answer: '2' }, 'one\n\n| Header 1 | Header 2 |\n| --- | --- |\n| Cell | Cell |'],
  ['a spoiler in a cell', { markdown: '| a b | c |\n| - | - |', find: 'a', at: 'start', to: 'a', command: 'spoiler' }, '| <span class="markdown-spoiler">a</span> b | c |\n| - | - |'],
  ['Delete empties a cell', { markdown: '| a | b |\n| - | - |\n| one | two |', find: 'one', at: 'start', to: 'one', keys: ['Delete'] }, '| a | b |\n| - | - |\n|  | two |'],
  ['Delete empties an item', { markdown: '- one\n- two', find: 'one', at: 'start', to: 'one', keys: ['Delete'] }, '- \n- two'],

  ['a list over a table', { markdown: 'one\nmore\n\n| a |\n| - |\n| b |\n\ntwo\n\nx', find: 'one', at: 'start', to: 'two', command: 'list' }, '- one\nmore\n\n| a |\n| - |\n| b |\n\n- two\n\nx'],
  ['a heading over a nested list', { markdown: 'one\nmore\n\n- a\n  - b\n\ntwo', find: 'one', at: 'start', to: 'two', command: 'heading' }, '# one more\n\n- a\n  - b\n\n# two'],
  ['numbers for some nested items', { markdown: '- a\n  - b\n- c\n- d', find: 'b', at: 'start', to: 'c', command: 'ordered' }, '- a\n  1. b\n2. c\n- d'],
  ['a quote over a table', { markdown: 'one\n\n| a |\n| - |\n| b |', find: 'one', at: 'start', to: 'b', command: 'quote' }, '> one\n\n> | a |\n> | - |\n> | b |'],
  ['a divider after a table and text', { markdown: 'one\n\n| a |\n| - |\n| b |\n\nx', find: 'one', at: 'start', to: 'b', command: 'divider' }, 'one\n\n| a |\n| - |\n| b |\n\n---\n\nx'],
  ['a list in a quote', { markdown: '- [ ] t\n\n> one\n\nx', find: 'one', at: 'start', to: 'one', command: 'list' }, '- [ ] t\n\n> - one\n\nx'],
  ['a task in a quote', { markdown: '> one', find: 'one', command: 'task' }, '> - [ ] one'],
  ['a plain quote no longer', { markdown: '> one\n\nx', find: 'one', command: 'quote' }, 'one\n\nx'],
  ['an alert over a table', { markdown: 'one\n\n| a |\n| - |\n| b |\n\nx', find: 'one', at: 'start', to: 'b', command: 'alert', choose: 'TIP' }, '> [!TIP]\n> one\n> \n> | a |\n> | - |\n> | b |\n\nx'],
  ['lines pasted in a list', { markdown: '- one two\n- x', find: 'one', paste: 'A\nB *b*\n\nC' }, '- oneA\n- B \\*b\\*\n- C two\n- x'],
  ['lines pasted in a numbered list', { markdown: '1. one\n   - s', find: 'one', paste: 'A\nB\nC' }, '1. oneA\n2. B\n3. C\n   - s'],
  ['lines pasted in a quote', { markdown: '> one\n\nx', find: 'one', at: 'start', to: 'one', paste: 'A\n\nB' }, '> A\n>\n> B\n\nx'],
  ['lines pasted over blocks', { markdown: 'one two\n\n- a\n  - b\n\nthree four', find: 'two', at: 'start', to: 'three', paste: 'A\nB' }, 'one A\n\nB four'],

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
  // Paragraphs with line breaks stand together like others.
  await openVisual(window, 'one  \ntwo\n\nthree  \nfour\n\nfive');
  const shown = await window.webContents.executeJavaScript(`[...document.querySelector('#editorPreview').children].map((node) => node.textContent.trim())`);
  if (shown.length !== 3) problems.push({ name: 'paragraphs with line breaks', actual: shown });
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
