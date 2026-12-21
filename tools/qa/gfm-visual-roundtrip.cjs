'use strict';
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const spec = process.env.MARKDOWN_VISION_GFM_SPEC;
if (!spec) throw new Error('Set MARKDOWN_VISION_GFM_SPEC to the pinned GFM spec.txt');
const lines = fs.readFileSync(spec, 'utf8').replace(/\r\n?/g, '\n').split('\n');
const examples = [];
for (let i = 0; i < lines.length; i++) {
  if (!/^`{32} example(?: .*)?$/.test(lines[i])) continue;
  const text = [];
  for (i++; i < lines.length && lines[i] !== '.'; i++) text.push(lines[i].replace(/→/g, '\t'));
  while (i < lines.length && !/^`{32}$/.test(lines[i])) i++;
  examples.push(text.length ? text.join('\n') + '\n' : '');
}
assert.equal(examples.length, 672, 'The pinned specification must contain 672 examples');
if (!process.env.MARKDOWN_VISION_GFM_PROFILE) throw new Error('Use tools/run-gfm-browser-audits.cjs to provide an isolated profile');
app.setPath('userData', process.env.MARKDOWN_VISION_GFM_PROFILE);

app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
  try {
    await window.loadFile(path.resolve(__dirname, '../../src/web/index.html'));
    const skipped = [], failed = [];
    let checked = 0;
    for (let base = 0; base < examples.length; base += 20) {
      const block = examples.slice(base, base + 20);
      const results = await window.webContents.executeJavaScript(`(async () => {
        const items = ${JSON.stringify(block)}, reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
        const preview = document.querySelector('#editorPreview'), source = document.querySelector('#markdownSource');
        const editing = () => document.body.classList.contains('is-editing');
        const until = async (test) => { for (let i = 0; i < 500; i += 1) { if (test()) return true; await new Promise((done) => setTimeout(done, 10)); } return false; };
        const results = [];
        for (const [index, markdown] of items.entries()) {
          try {
            if (editing()) { toggle.click(); await until(() => !editing()); }
            const input = markdown + '\\nMVVISUALCANARY73624';
            await reader.showDocument(input, 'audit.md');
            await until(() => !toggle.disabled);
            toggle.click();
            await until(editing);
            document.querySelector('.editor-views [data-view="visual"]').click();
            if (!await until(() => source.value === input && preview.childElementCount)) { results.push({ index, output: source.value }); continue; }
            const paragraph = [...preview.querySelectorAll('p')].find((node) => node.textContent === 'MVVISUALCANARY73624');
            const field = paragraph && (paragraph.querySelector('[data-mv-text]') || paragraph);
            if (!field?.isContentEditable) { results.push({ index, skipped: true }); continue; }
            (field.closest('[contenteditable="true"]') || field).focus();
            const text = document.createTreeWalker(field, NodeFilter.SHOW_TEXT).nextNode();
            window.getSelection().setBaseAndExtent(text, text.length, text, text.length);
            document.execCommand('insertText', false, '!');
            await until(() => source.value === input + '!');
            results.push(source.value === input + '!' ? { index, ok: true } : { index, output: source.value });
          } catch (error) { results.push({ index, error: String(error) }); }
        }
        return results;
      })()`);
      for (const result of results) {
        const number = base + result.index + 1;
        if (result.skipped) skipped.push(number);
        else if (result.ok) checked++;
        else failed.push({ example: number, markdown: block[result.index], ...result });
      }
    }
    // These examples deliberately leave a fence or HTML block open, so the
    // appended text is part of that block and not an independent paragraph.
    assert.deepEqual(skipped, [96, 97, 107, 109, 142, 215], JSON.stringify(failed.slice(0, 5)));
    assert.deepEqual(failed, [], 'Editing the following paragraph must preserve the preceding Markdown');
    console.log(`Visual editing preserved ${checked} official examples; ${skipped.length} have no separate following paragraph.`);
  } finally {
    window.destroy();
  }
}).then(() => { app.quit(); }).catch((error) => { console.error(error); app.exit(1); });
