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
