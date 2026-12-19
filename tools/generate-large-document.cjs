const { open } = require('node:fs/promises');

const sample = Buffer.from([
  '## Sample section', '',
  'Arboryx **formatted text** and `inline code` with a [forward reference][fixture-link].',
  'Multilingual text: 日本語、café, Ελληνικά, العربية and 😀.', '',
  '- [ ] Parent task', '  - [x] Nested task', '',
  '| Column A | Column B |', '| --- | --- |', '| Wrapped text | `value` |', '',
  '~~~js', 'const example = "text";', '~~~', '', ''
].join('\n'));
const start = Buffer.from('# Fixture start\n\nMV-FIXTURE-FIRST\n\n[Last section](#fixture-end)\n\n');
const middle = Buffer.from('## Fixture midpoint\n\nMV-FIXTURE-MIDDLE\n\n');
const end = Buffer.from('## Fixture end\n\nMV-FIXTURE-LAST\n\n[First sample](#sample-section)\n\n[fixture-link]: https://example.invalid/\n');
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
  while (byteCount >= batch.length) {
    await writeAll(file, batch);
    byteCount -= batch.length;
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
    throw new Error('Usage: node tools/generate-large-document.cjs OUTPUT.md BYTE_COUNT');
  }
  const file = await open(path, 'wx');
  try {
    await writeAll(file, start);
    await fill(file, midpoint - start.length);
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

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
