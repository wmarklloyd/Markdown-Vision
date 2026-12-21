'use strict';
const assert = require('node:assert/strict');
const { plan } = require('../../src/web/streaming-inline-format.js');
const markers = { bold: '**', italic: '*', strike: '~~', code: '`' };
const expressions = {
  bold: /(?<![\\*])\*\*[^*\n]+\*\*(?!\*)|(?<![\\_])__[^_\n]+__(?!_)/g,
  italic: /(?<![\\*])\*[^*\n]+\*(?!\*)/g,
  strike: /(?<![\\~])~~[^~\n]+~~(?!~)/g,
  code: /(?<![\\`])`[^`\n]+`(?!`)/g,
};
function reference(value, from, to, command) {
  const marker = markers[command];
  const first = from ? value.lastIndexOf('\n', from - 1) + 1 : 0;
  const following = value.indexOf('\n', to);
  const last = following < 0 ? value.length : following;
  const matches = [...value.matchAll(expressions[command])].filter(match =>
    match.index >= first && match.index < last && match.index < to && match.index + match[0].length > from);
  let start = from, end = to, preceding = from, gap = false;
  for (const [index, match] of matches.entries()) {
    if (/\S/u.test(value.slice(preceding, Math.max(preceding, match.index)))) gap = true;
    if (!index) start = Math.min(from, match.index);
    preceding = match.index + match[0].length;
    end = Math.max(to, preceding);
  }
  if (matches.length && /\S/u.test(value.slice(preceding, end))) gap = true;
  let base = '', cursor = start;
  for (const match of matches) {
    base += value.slice(cursor, match.index) + match[0].slice(marker.length, -marker.length);
    cursor = match.index + match[0].length;
  }
  base += value.slice(cursor, end);
  if (!(matches.length && !gap)) {
    base = base.split('\n').map(line => {
      const leading = /^\s*/u.exec(line)[0];
      const trailing = /\s*$/u.exec(line)[0];
      if (leading.length === line.length) return line;
      const content = line.slice(leading.length, line.length - trailing.length);
      if (command !== 'code') return leading + marker + content + marker + trailing;
      const longest = Math.max(0, ...[...content.matchAll(/`+/g)].map(match => match[0].length));
      const delimiter = '`'.repeat(Math.max(1, longest + 1));
      const pad = content.startsWith('`') || content.endsWith('`') ? ' ' : '';
      return leading + delimiter + pad + content + pad + delimiter + trailing;
    }).join('\n');
  }
  return { start, end, text: base };
}
function storeFor(value, chunkSize) {
  return {
    lengthAtRevision: () => value.length,
    async readTextRange(start, end) { return value.slice(start, end); },
    async *iterateTextRanges({ start, end }) {
      for (let offset = start; offset < end; offset += chunkSize) yield value.slice(offset, Math.min(end, offset + chunkSize));
    },
  };
}
(async () => {
  let seed = 1471;
  const random = limit => { seed = (seed * 1664525 + 1013904223) >>> 0; return Math.floor(seed / 0x100000000 * limit); };
  const alphabet = 'abc  *~_`\\\n';
  for (let test = 0; test < 10000; test++) {
    let value = '';
    const length = 3 + random(80);
    for (let index = 0; index < length; index++) value += alphabet[random(alphabet.length)];
    const from = random(value.length), to = from + 1 + random(value.length - from);
    for (const command of Object.keys(markers)) {
      const expected = reference(value, from, to, command);
      const actual = await plan(storeFor(value, 1 + random(9)), { revision: 0, start: from, end: to, command });
      let text = '';
      for await (const chunk of actual.chunks()) text += chunk;
      assert.deepEqual({ start: actual.start, end: actual.end, text }, expected,
        JSON.stringify({ value, from, to, command }));
      assert.equal(text.length, actual.length);
    }
  }
  console.log('Streaming inline formatting matches the existing editor on randomized chunk boundaries.');
})().catch(error => { console.error(error); process.exitCode = 1; });

// The line formats give the same text read from a store in pieces as held whole.
(async () => {
  const { planLines, applyLines, lineProgram } = require('../../src/web/streaming-inline-format.js');
  const readFence = (line, opening = '') => {
    const match = line.match(/^(`{3,}|~{3,})(.*)$/);
    if (!match) return null;
    const [, delimiter, info] = match;
    if (opening) return delimiter[0] === opening[0] && delimiter.length >= opening.length && !info.trim() ? match : null;
    return delimiter[0] === '`' && info.includes('`') ? null : match;
  };
  let seed = 29;
  const random = (limit) => { seed = (seed * 1664525 + 1013904223) >>> 0; return Math.floor(seed / 4294967296 * limit); };
  const bits = ['a', 'b', ' ', '\n', '\n', '# ', '- ', '1. ', '> ', '```', '~~~', '<ins>', '</ins>', '[!NOTE]'];
  const commands = ['heading', 'list', 'ordered', 'task', 'quote', 'codeblock', 'underline', 'spoiler'];
  for (let round = 0; round < 4000; round += 1) {
    let value = '';
    for (let count = 1 + random(16); count; count -= 1) value += bits[random(bits.length)];
    const command = commands[random(commands.length)];
    const size = 1 + random(9);
    const store = {
      lengthAtRevision: () => value.length,
      async readTextRange(start, end) { return value.slice(start, end); },
      async *iterateTextRanges({ start, end }) {
        for (let offset = start; offset < end; offset += size) yield value.slice(offset, Math.min(end, offset + size));
      },
    };
    // The whole document, so that what is held whole is the same text.
    const plan = await planLines(store, { revision: 1, start: 0, end: value.length, command, readFence });
    let text = '';
    for await (const chunk of plan.chunks()) text += chunk;
    assert.equal(text.length, plan.length);
    const trimmed = plan.end < value.length && command !== 'underline' && command !== 'spoiler';
    const whole = applyLines(lineProgram(command, { readFence, followed: trimmed }),
      trimmed ? value.slice(0, -1) : value) + (trimmed ? '\n' : '');
    assert.equal(value.slice(0, plan.start) + text + value.slice(plan.end), whole, JSON.stringify({ value, command, size }));
  }
  console.log('Line formats read from a store match the same formats on whole text.');
})().catch((error) => { console.error(error); process.exitCode = 1; });

// Formats given to all of a document in Visual view change what is shown and
// nothing else: the blocks and the text stay, and all of the text has the format.
(async () => {
  const fs = require('node:fs'), path = require('node:path');
  const { planLines } = require('../../src/web/streaming-inline-format.js');
  const vendor = path.join(__dirname, '../../src/web/vendor');
  const parser = require(path.join(vendor, 'markdown-it.js'))({ html: true, linkify: false })
    .use(require(path.join(vendor, 'markdown-it-footnote.js')));
  const readFence = (line, opening = '') => {
    const match = /^(`{3,}|~{3,})(.*)$/.exec(line);
    return match && (!opening || match[1][0] === opening[0] && match[1].length >= opening.length && !match[2].trim()) ? match : null;
  };
  const shape = (markdown) => {
    const blocks = [];
    for (const token of parser.parse(markdown, {})) {
      if (token.type !== 'inline') { blocks.push(token.type + (['fence', 'code_block', 'html_block'].includes(token.type) ? ':' + token.content : '')); continue; }
      const text = token.children.map((child) => ['text', 'code_inline', 'text_special'].includes(child.type) ? child.content
        : child.type === 'image' ? '![' + child.content + ']' : child.type === 'softbreak' || child.type === 'hardbreak' ? ' ' : '').join('');
      const links = token.children.filter(({ type }) => type === 'link_open').map((child) => child.attrGet('href'));
      blocks.push('inline:' + text.replace(/\s+/g, ' ').trim() + (links.length ? ' ' + links.join(' ') : ''));
    }
    return blocks;
  };
  const format = async (value, command, size = 64 * 1024) => {
    const store = { lengthAtRevision: () => value.length, async readTextRange(start, end) { return value.slice(start, end); },
      async *iterateTextRanges({ start, end }) {
        for (let offset = start; offset < end; offset += size) yield value.slice(offset, Math.min(end, offset + size));
      } };
    const plan = await planLines(store, { revision: 1, start: 0, end: value.length, command, readFence, visual: true });
    let text = '';
    for await (const chunk of plan.chunks()) text += chunk;
    assert.equal(text.length, plan.length);
    return value.slice(0, plan.start) + text + value.slice(plan.end);
  };
  const sample = '## Part 0 ##\n\nPlain text with a [link](https://e.com/a_b*c) and **bold** words, `code` and snake_case.\nSecond line\\\n'
    + 'third *it* line, 2 * 3\n\n- item 0\n  - [ ] nested\n1. one\n\n```js\nconst a = "**x**";\n\nconst b = 1;\n```\n\n    indented code\n\n'
    + '> quoted ***both***\n> - in list\n\n| a | **b** |\n|---|---|\n| 1 `x` | 2 \\| 3 |\n\nTitle\n===\n\n---\n\n<div>\nraw\n</div>\n\n'
    + '[ref]: https://x.y\n[^1]: note text\n\n![pic](a.png) end [^1] and [named][ref]\n';
  const bold = await format(sample, 'bold');
  assert.ok(bold.startsWith('## **Part 0** ##\n\n**Plain text with a [link](https://e.com/a_b*c) and bold words, `code` and snake_case.\nSecond line\\\nthird *it* line, 2 * 3**\n'), bold);
  for (const kept of ['\n- **item 0**\n  - [ ] **nested**\n1. **one**\n', '\n```js\nconst a = "**x**";\n\nconst b = 1;\n```\n', '\n| **a** | **b** |\n|---|---|\n| **1 `x`** | **2 \\| 3** |\n',
    '\n> **quoted *both***\n> - **in list**\n', '\n**Title**\n===\n\n---\n\n<div>\nraw\n</div>\n']) assert.ok(bold.includes(kept), kept + '\nin\n' + bold);
  const fixtures = path.join(__dirname, '../../tests/fixtures');
  const texts = [sample, ...fs.readdirSync(fixtures).filter((name) => name.endsWith('.md')).map((name) => fs.readFileSync(path.join(fixtures, name), 'utf8'))
    .map((text) => text.replace(/\r\n?/g, '\n').slice(0, 200_000))];
  let checked = 0;
  for (const text of texts) {
    const before = shape(text);
    for (const command of ['bold', 'italic', 'strike', 'code', 'underline', 'highlight', 'spoiler', 'superscript', 'subscript']) {
      const formatted = await format(text, command, 997);
      const difference = shape(formatted).findIndex((block, index) => block !== before[index]);
      if (difference >= 0) { const got = shape(formatted); assert.fail(`${command} changed block ${difference}: ${JSON.stringify(before[difference])} became ${JSON.stringify(got[difference])}`); }
      assert.equal(shape(formatted).length, before.length, command);
      checked += 1;
    }
    const plain = await format(await format(text, 'strike'), 'strike');
    assert.deepEqual(shape(plain), before, 'a format given twice comes off');
  }
  console.log(`Visual formats keep the blocks and text of ${texts.length} documents (${checked} checks).`);
})().catch((error) => { console.error(error); process.exitCode = 1; });
