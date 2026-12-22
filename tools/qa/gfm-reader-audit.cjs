'use strict';
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const spec = process.env.MARKDOWN_VISION_GFM_SPEC;
if (!spec || !process.env.MARKDOWN_VISION_GFM_PROFILE) throw new Error('Use tools/run-gfm-browser-audits.cjs');
app.setPath('userData', process.env.MARKDOWN_VISION_GFM_PROFILE);
const lines = fs.readFileSync(spec, 'utf8').replace(/\r\n?/g, '\n').split('\n');
const examples = [];
for (let i = 0; i < lines.length; i++) {
  if (!/^`{32} example(?: .*)?$/.test(lines[i])) continue;
  const markdown = [], html = []; let target = markdown;
  for (i++; i < lines.length && !/^`{32}$/.test(lines[i]); i++) {
    if (lines[i] === '.' && target === markdown) target = html;
    else target.push(lines[i].replace(/→/g, '\t'));
  }
  examples.push({ markdown: markdown.length ? markdown.join('\n') + '\n' : '',
    expected: html.length ? html.join('\n') + '\n' : '' });
}
assert.equal(examples.length, 672);
// These CommonMark examples omit the autolink extension. The app enables it
// throughout, so their expected output is the corresponding GFM rendering.
const autolinkExpected = {
  616: '<p>&lt; <a href="http://foo.bar">http://foo.bar</a> &gt;</p>\n',
  619: '<p><a href="http://example.com">http://example.com</a></p>\n',
  620: '<p><a href="mailto:foo@bar.example.com">foo@bar.example.com</a></p>\n'
};

app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false });
  try {
    await window.loadFile(path.resolve(__dirname, '../../src/web/index.html'));
    const failures = [];
    for (let base = 0; base < examples.length; base += 25) {
      const block = examples.slice(base, base + 25).map((item, index) => ({ ...item,
        expected: autolinkExpected[base + index + 1] || item.expected }));
      const results = await window.webContents.executeJavaScript(`(() => {
        const items = ${JSON.stringify(block)};
        function normalize(html) {
          const root = document.createElement('div'); root.innerHTML = html;
          for (const code of root.querySelectorAll('pre code')) {
            for (const span of [...code.querySelectorAll('span')]) span.replaceWith(...span.childNodes);
            code.textContent = code.textContent.replace(/\\n$/, '');
          }
          for (const node of root.querySelectorAll('*')) {
            const alignment = node.getAttribute('align') || node.style.textAlign, keep = {};
            for (const name of ['href', 'src', 'alt', 'start', 'checked', 'id']) {
              if (node.hasAttribute(name) && !(name === 'id' && /^H[1-6]$/.test(node.tagName))) keep[name] = node.getAttribute(name);
            }
            for (const attribute of [...node.attributes]) node.removeAttribute(attribute.name);
            if (alignment) keep.align = alignment;
            for (const [name, value] of Object.entries(keep)) node.setAttribute(name, value);
          }
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), texts = [];
          while (walker.nextNode()) texts.push(walker.currentNode);
          for (const text of texts) {
            if (text.parentElement.closest('pre')) continue;
            text.data = text.data.replace(/[\\t\\n\\r ]+/g, ' ');
            if (text.data === ' ' && /^(?:DIV|UL|OL|TABLE|TBODY|THEAD|TFOOT|TR|BLOCKQUOTE)$/.test(text.parentElement.tagName)) text.remove();
          }
          return root.innerHTML;
        }
        return items.flatMap((item, index) => { try {
          const filtered = item.expected.replace(/<(?=\\/?(?:title|textarea|style|xmp|iframe|noembed|noframes|script|plaintext)(?=[\\t\\n\\f\\r />]))/gi, '&lt;');
          const expected = normalize(sanitizeHtml(filtered));
          const actual = normalize(window.markdownVisionReader.render(item.markdown));
          return actual === expected ? [] : [{index, expected, actual}];
        } catch (error) { return [{index, error: String(error)}]; } });
      })()`);
      for (const result of results) failures.push({ example: base + result.index + 1, ...result });
    }
    assert.deepEqual(failures, [], 'Reader output should match the official examples after applying GFM filtering and presentation normalization');
    console.log(`Reader matched ${examples.length} official examples after GFM and presentation normalization.`);
  } finally { window.destroy(); }
}).then(() => app.quit()).catch((error) => { console.error(error); app.exit(1); });
