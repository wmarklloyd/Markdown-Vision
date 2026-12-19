const { open } = require('node:fs/promises');
const { deflateSync } = require('node:zlib');

// Blocks too long to be one page, which the app shows in pieces, and one it
// shows as plain text: each under a heading of its own, a quarter into the
// document. They shrink with the document; from 100 MB on they are over the
// app's limits (1 MiB for a page, 4 MiB for a block it keeps whole). Each
// comes with what its pages must show: its text without spaces, and counts
// of elements.
function longBlocks(total) {
  if (total < 100_000) return [];
  const size = Math.min(1_500_000, Math.floor(total * 0.012));
  const lines = (bytes, line) => {
    const list = [];
    for (let index = 0, length = 0; length < bytes; index += 1) {
      list.push(line(index));
      length += list[index].length + 1;
    }
    return list;
  };
  const words = (bytes) => lines(bytes, (index) => `unit${index}`).join(' ');
  const body = words(60);
  const paragraph = (name, bytes) => {
    const text = `**MV-${name}-FIRST** ${words(bytes)} **MV-${name}-LAST**`;
    return { source: text, text: text.replaceAll('**', ''), strong: 2 };
  };
  const code = lines(size, (index) => `const value${index} = ${index};`);
  const items = lines(size, (index) => `${index + 1}. Entry ${index} ${body}`);
  const rows = lines(size, (index) => `| Row ${index} | ${body} |`);
  const quotes = lines(size, (index) => `> Saying ${index} ${body}\n>`);
  const unbroken = 'abcdefghij'.repeat(Math.max(500, Math.min(20_000, Math.floor(total / 5000))));
  return [
    { id: 'mv-long-paragraph', ...paragraph('PARAGRAPH', size) },
    { id: 'mv-longest-paragraph', ...paragraph('LONGEST', Math.min(5_000_000, Math.floor(total * 0.045))) },
    { id: 'mv-long-code', source: `~~~js\n${code.join('\n')}\n~~~`, text: code.join('') },
    { id: 'mv-long-list', source: items.join('\n'), text: items.map((item) => item.replace(/^\d+\. /, '')).join(''), li: items.length },
    { id: 'mv-long-table', source: `| Name | Text |\n| --- | --- |\n${rows.join('\n')}`,
      text: 'NameText' + rows.join('').replaceAll('|', ''), td: rows.length * 2 },
    { id: 'mv-long-quote', source: quotes.join('\n').slice(0, -2), text: quotes.join('').replace(/[>\n]/g, ''), quoted: quotes.length },
    { id: 'mv-unbroken-text', source: unbroken, text: unbroken },
    { id: 'mv-large-picture', source: `![MV picture](data:image/png;base64,${noisePng(Math.min(1_500_000, Math.floor(total * 0.011))).toString('base64')})`,
      text: '', img: 1 },
  ].map((block) => ({ ...block, text: block.text.replace(/\s+/g, '') }));
}

// A picture that does not compress, of about this many bytes.
function noisePng(bytes) {
  const width = Math.max(8, Math.floor(Math.sqrt(bytes / 3)));
  const raw = Buffer.alloc((width * 3 + 1) * width);
  let seed = 1;
  for (let index = 0; index < raw.length; index += 1) {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    raw[index] = index % (width * 3 + 1) ? seed >>> 16 : 0;
  }
  const crc = (data) => {
    let value = ~0;
    for (const byte of data) {
      value ^= byte;
      for (let bit = 0; bit < 8; bit += 1) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
    }
    return ~value >>> 0;
  };
  const chunk = (type, data) => {
    const named = Buffer.concat([Buffer.from(type), data]);
    const result = Buffer.alloc(named.length + 8);
    result.writeUInt32BE(data.length, 0);
    named.copy(result, 4);
    result.writeUInt32BE(crc(named), named.length + 4);
    return result;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(width, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 0 })), chunk('IEND', Buffer.alloc(0))]);
}

// With --footnotes also footnotes in unusual places, and a heading whose
// other name comes from a link at the document's end. The expected text of
// each footnote, in the order of the references on the page.
const unusualNotes = {
  id: 'mv-unusual-footnotes',
  source: `- Listed[^mv-list] entry

> Quoted[^mv-quote] text

Nested^[Outer remark ^[inner remark] end.] and headed[^mv-head], twice[^mv-twice] and twice[^mv-twice].

> [^mv-quote]: Defined in a quote.

[^mv-list]: First definition.

[^mv-list]: Second definition.

[^mv-head]: Headed remark.

    ### MV note heading

    Linked to [its heading](#mv-note-heading).

[^mv-twice]: Remark 000000, twice.

[^mv-unused]: Never shown.

### MV renamed heading

Named by a link at the end.`,
  notes: ['Second definition.', 'Defined in a quote.', 'Outer remark', 'Headed remark.', 'Remark 000000, twice.', 'Remark 000000, twice.'],
  headings: { 'mv-note-heading': 'MV note heading', 'mv-late-name': 'MV renamed heading' },
  // Seven references and their links back, and the two links to headings.
  links: 16,
};
module.exports = { longBlocks, unusualNotes };

const sample = Buffer.from([
  '## Sample section', '',
  'Arboryx **formatted text** and `inline code` with a [forward reference][fixture-link].',
  'Multilingual text: 日本語、café, Ελληνικά, العربية and 😀.', '',
  '- [ ] Parent task', '  - [x] Nested task', '',
  '| Column A | Column B |', '| --- | --- |', '| Wrapped text | `value` |', '',
  '~~~js', 'const example = "text";', '~~~', '', ''
].join('\n'));
// --footnotes: a note and its definition about every 256 KB, and one at the
// start whose definition is the document's last line.
const footnotes = process.argv.includes('--footnotes');
let notes = 0;
const noteText = (number) => `A numbered remark[^n${number}].\n\n[^n${number}]: Remark ${number}, with **bold** text.\n\n`;
const note = () => Buffer.from(footnotes ? noteText(String(notes += 1).padStart(6, '0')) : '');
const noteLength = footnotes ? noteText('000000').length : 0;
const start = Buffer.from('# Fixture start\n\nMV-FIXTURE-FIRST\n\n[Last section](#fixture-end)\n\n' + (footnotes ? 'Noted at the end[^last].\n\n' : ''));
const middle = Buffer.from('## Fixture midpoint\n\nMV-FIXTURE-MIDDLE\n\n');
const end = Buffer.from((footnotes ? '[MV renamed heading][mv-late]\n\n' : '')
  + '## Fixture end\n\nMV-FIXTURE-LAST\n\n[First sample](#sample-section)\n\n[fixture-link]: https://example.invalid/\n'
  + (footnotes ? '[mv-late]: #mv-late-name\n\n[^last]: The last note.\n' : ''));
const minimumSize = start.length + middle.length + end.length;
const samplesPerBatch = Math.floor((256 * 1024) / sample.length);
const batch = Buffer.from(sample.toString().repeat(samplesPerBatch));

async function writeAll(file, buffer) {
  let offset = 0;
  while (offset < buffer.length) {
    const { bytesWritten } = await file.write(buffer, offset, buffer.length - offset);
    if (!bytesWritten) throw new Error('Could not finish writing the fixture.');
    offset += bytesWritten;
  }
}

async function fill(file, byteCount) {
  while (byteCount >= batch.length + noteLength) {
    await writeAll(file, batch);
    await writeAll(file, note());
    byteCount -= batch.length + noteLength;
  }
  const completeSamples = Math.floor(byteCount / sample.length) * sample.length;
  await writeAll(file, batch.subarray(0, completeSamples));
  await writeAll(file, Buffer.alloc(byteCount - completeSamples, 0x0a));
}

async function main() {
  const [path, size] = process.argv.slice(2);
  const total = Number(size);
  const midpoint = Math.floor(total / 2);
  if (!path || !/^\d+$/.test(size || '') || !Number.isSafeInteger(total) || total < minimumSize
      || midpoint < start.length || total - midpoint < middle.length + end.length) {
    throw new Error('Usage: node tools/generate-large-document.cjs OUTPUT.md BYTE_COUNT [--footnotes]');
  }
  const heading = (id) => `### ${id.replace('mv-', 'MV ').replaceAll('-', ' ')}`;
  const blocks = longBlocks(total);
  if (footnotes && blocks.length) blocks.push(unusualNotes);
  const unusual = Buffer.from(blocks.length
    ? [...blocks.map(({ id, source }) => `${heading(id)}\n\n${source}\n\n`), '### MV blocks end\n\n'].join('') : '');
  const before = Math.floor(total / 4);
  const file = await open(path, 'wx');
  try {
    await writeAll(file, start);
    await fill(file, before - start.length);
    await writeAll(file, unusual);
    await fill(file, midpoint - before - unusual.length);
    await writeAll(file, middle);
    await fill(file, total - midpoint - middle.length - end.length);
    await writeAll(file, end);
    const stat = await file.stat();
    if (stat.size !== total) throw new Error('Fixture byte count differs from the requested size.');
    console.log(`Wrote ${stat.size} bytes. Midpoint section starts at byte ${midpoint}.`);
  } finally {
    await file.close();
  }
}

if (require.main === module) main().catch((error) => { console.error(error.message); process.exitCode = 1; });
