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
  const window = new BrowserWindow({ show: false });
  try {
    await window.loadFile(path.resolve(__dirname, '../../src/web/index.html'));
    const skipped = [], failed = [];
    let checked = 0;
    for (let base = 0; base < examples.length; base += 20) {
      const block = examples.slice(base, base + 20);
      const results = await window.webContents.executeJavaScript(`(() => {
        const items = ${JSON.stringify(block)}, reader = window.markdownVisionReader, toggle = document.querySelector('#editorToggle');
        const preview = document.querySelector('#editorPreview'), source = document.querySelector('#markdownSource');
        return items.map((markdown, index) => { try {
          if (toggle.getAttribute('aria-pressed') === 'true') toggle.click();
          const input = markdown + '\\nMVVISUALCANARY73624'; reader.showDocument(input, 'audit.md'); toggle.click();
          const paragraph = [...preview.querySelectorAll('p')].find((node) => node.textContent === 'MVVISUALCANARY73624' && node.isContentEditable);
          if (!paragraph) return { index, skipped: true };
          paragraph.focus(); const text = paragraph.firstChild;
          window.getSelection().setBaseAndExtent(text, text.length, text, text.length);
          document.execCommand('insertText', false, '!');
          return source.value === input + '!' ? { index, ok: true } : { index, output: source.value };
        } catch (error) { return { index, error: String(error) }; } });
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
    assert.deepEqual(skipped, [96, 97, 107, 109, 142, 215]);
    assert.deepEqual(failed, [], 'Editing the following paragraph must preserve the preceding Markdown');
    console.log(`Visual editing preserved ${checked} official examples; ${skipped.length} have no separate following paragraph.`);
  } finally {
    window.destroy();
  }
}).then(() => { app.quit(); }).catch((error) => { console.error(error); app.exit(1); });
