'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { installSafeConsole } = require('../safe-console.cjs');

const safeLog = installSafeConsole();
const byteLength = Number(process.argv[2] || 100_000_000);
const fixtureKind = process.argv[3] || 'prose';
if (!Number.isSafeInteger(byteLength) || byteLength < 1) {
  throw new RangeError('Pass a positive safe-integer byte count for the native-file route.');
}
if (!['prose', 'fenced-code', 'mixed-gfm', 'dense-gfm'].includes(fixtureKind)) {
  throw new Error('Fixture kind must be prose, fenced-code, mixed-gfm, or dense-gfm.');
}

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-vision-native-open-'));
const fixturePath = path.join(tempRoot, 'native-fixture.md');
const appRoot = path.join(tempRoot, 'electron-app');
const expectedTempRoot = path.resolve(os.tmpdir()) + path.sep;
if (!path.resolve(tempRoot).startsWith(expectedTempRoot)) throw new Error('The temporary fixture path escaped the system temp directory.');
fs.mkdirSync(appRoot);
fs.writeFileSync(path.join(appRoot, 'package.json'), JSON.stringify({
  name: 'markdown-vision-native-large-check', version: '1.0.0', main: 'main.cjs',
}));
fs.writeFileSync(path.join(appRoot, 'main.cjs'), `require(${JSON.stringify(path.resolve(__dirname, 'large-document-native-100mb-check.cjs'))});\n`);

function writeAll(file, buffer) {
  let offset = 0;
  while (offset < buffer.length) {
    const written = fs.writeSync(file, buffer, offset, buffer.length - offset);
    if (!written) throw new Error('Could not finish writing the native-file fixture.');
    offset += written;
  }
}

function fillWithBytes(file, byteCount, batch) {
  while (byteCount > 0) {
    const length = Math.min(byteCount, batch.length);
    writeAll(file, length === batch.length ? batch : batch.subarray(0, length));
    byteCount -= length;
  }
}

function createProseFixture(target, totalBytes) {
  const start = Buffer.from('# Native file fixture\n\n<details><summary>Native disclosure</summary>Disclosure body.</details>\n\nMV-FIXTURE-FIRST\n\n');
  const middle = Buffer.from('\n\n## Native midpoint\n\nMV-FIXTURE-MIDDLE\n\n');
  const end = Buffer.from('\n\n## Native end\n\nMV-FIXTURE-LAST\n\n');
  const midpoint = Math.floor(totalBytes / 2);
  const endStart = totalBytes - end.length;
  if (midpoint < start.length || midpoint + middle.length > endStart) throw new Error('Fixture size is too small for its markers.');
  const paragraph = Buffer.from(`${'Markdown Vision keeps this paragraph readable and searchable. '.repeat(128)}\n\n`);
  const paragraphsPerBatch = Math.floor((256 * 1024) / paragraph.length);
  const batch = Buffer.from(paragraph.toString().repeat(paragraphsPerBatch));
  const file = fs.openSync(target, 'wx');
  try {
    writeAll(file, start);
    fillWithBytes(file, midpoint - start.length, batch);
    writeAll(file, middle);
    fillWithBytes(file, endStart - midpoint - middle.length, batch);
    writeAll(file, end);
    if (fs.fstatSync(file).size !== totalBytes) throw new Error('Native-file fixture size is incorrect.');
  } finally {
    fs.closeSync(file);
  }
}

function createFencedCodeFixture(target, totalBytes) {
  const start = Buffer.from('# Native code fixture\n\n```text\n');
  const end = Buffer.from('\nMV-FIXTURE-LAST\n```\n\n# After code\n');
  const bodyBytes = totalBytes - start.length - end.length;
  const middle = Buffer.from('\nMV-FIXTURE-MIDDLE\n');
  const fillerBytes = bodyBytes - middle.length;
  if (fillerBytes < 1) throw new Error('Fixture size is too small for the code-fence markers.');
  const batch = Buffer.alloc(256 * 1024, 0x78);
  const file = fs.openSync(target, 'wx');
  try {
    writeAll(file, start);
    const beforeMiddle = Math.floor(fillerBytes / 2);
    fillWithBytes(file, beforeMiddle, batch);
    writeAll(file, middle);
    fillWithBytes(file, fillerBytes - beforeMiddle, batch);
    writeAll(file, end);
    if (fs.fstatSync(file).size !== totalBytes) throw new Error('Native code fixture size is incorrect.');
  } finally {
    fs.closeSync(file);
  }
}

function createMixedGfmFixture(target, totalBytes, patternBytes) {
  const start = Buffer.from('# Native mixed GFM fixture\n\nMV-FIXTURE-FIRST\n\n<details><summary>Native disclosure</summary>Disclosure body.</details>\n\n');
  const middle = Buffer.from('\n\n## Native midpoint\n\nMV-FIXTURE-MIDDLE\n\n');
  const end = Buffer.from('\n\n## Native end\n\nMV-FIXTURE-LAST\n\n');
  const midpoint = Math.floor(totalBytes / 2);
  const endStart = totalBytes - end.length;
  if (midpoint < start.length || midpoint + middle.length > endStart) throw new Error('Fixture size is too small for its markers.');
  const structure = [
    '## Repeated GFM section',
    'Paragraph with **bold**, *emphasis*, ~~strike~~, `inline code`, and a [link](https://example.test).',
    '',
    '- [x] completed task',
    '- parent item',
    '  - nested child',
    '',
    '> quoted text',
    '',
    '> [!TIP]',
    '> A GitHub-style alert.',
    '',
    '| Left | Right |',
    '| --- | --- |',
    '| cell | value |',
    '',
    '```js',
    'const bounded = true;',
    '```',
    '',
  ].join('\n');
  const paddingLength = patternBytes - structure.length;
  if (paddingLength < 0) throw new Error('Mixed GFM structure exceeds its repeat block.');
  const fillerBlock = (byteCount) => {
    if (byteCount < 2) return Buffer.from('\n').subarray(0, byteCount);
    const paragraph = 'Mixed document prose remains readable, searchable, and responsive. '.repeat(64);
    const paragraphLength = Buffer.byteLength(paragraph);
    let text = '';
    while (text.length + paragraphLength + 2 <= byteCount) text += `${paragraph}\n\n`;
    const tailLength = byteCount - Buffer.byteLength(text);
    if (tailLength >= 2) {
      const remaining = tailLength - 2;
      text += `${('x '.repeat(Math.ceil(remaining / 2))).slice(0, remaining)}\n\n`;
    } else if (tailLength === 1) text += '\n';
    const result = Buffer.from(text);
    if (result.length !== byteCount) throw new Error('Mixed GFM filler block has an unexpected byte length.');
    return result;
  };
  const batch = Buffer.concat([Buffer.from(structure), fillerBlock(paddingLength)]);
  if (batch.length !== patternBytes) throw new Error('Mixed GFM repeat block has an unexpected byte length.');
  const file = fs.openSync(target, 'wx');
  const fill = (byteCount) => {
    while (byteCount >= batch.length) {
      writeAll(file, batch);
      byteCount -= batch.length;
    }
    for (const chunk of [8192, byteCount]) {
      if (!byteCount) break;
      const length = Math.min(chunk, byteCount);
      writeAll(file, fillerBlock(length));
      byteCount -= length;
    }
  };
  try {
    writeAll(file, start);
    fill(midpoint - start.length);
    writeAll(file, middle);
    fill(endStart - midpoint - middle.length);
    writeAll(file, end);
    if (fs.fstatSync(file).size !== totalBytes) throw new Error('Native-file fixture size is incorrect.');
  } finally {
    fs.closeSync(file);
  }
}

try {
  if (typeof fs.statfsSync === 'function') {
    const stats = fs.statfsSync(tempRoot, { bigint: true });
    const freeBytes = stats.bavail * stats.bsize;
    if (freeBytes < BigInt(byteLength) * 2n) throw new Error('Not enough free temp space remains for the fixture and cleanup margin.');
  }
  if (fixtureKind === 'fenced-code') createFencedCodeFixture(fixturePath, byteLength);
  else if (fixtureKind === 'mixed-gfm') createMixedGfmFixture(fixturePath, byteLength, 1024 * 1024);
  else if (fixtureKind === 'dense-gfm') createMixedGfmFixture(fixturePath, byteLength, 64 * 1024);
  else createProseFixture(fixturePath, byteLength);
  safeLog('log', `Wrote ${byteLength} bytes of ${fixtureKind} Markdown to the temporary native fixture.`);
  const electronPath = require('electron');
  const result = spawnSync(electronPath, [appRoot, '--no-sandbox', '--disable-gpu'], {
    stdio: 'inherit',
    windowsHide: true,
    env: { ...process.env, MV_NATIVE_DOC_FIXTURE: fixturePath, MV_NATIVE_DOC_BYTES: String(byteLength),
      MV_NATIVE_DOC_KIND: fixtureKind, MV_NATIVE_DOC_PRINT: process.env.MV_NATIVE_DOC_PRINT || '0' },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) safeLog('error', `Native-file Electron check exited with status ${result.status ?? `signal ${result.signal}`}.`);
  process.exitCode = result.status ?? 1;
} finally {
  const resolvedTempRoot = path.resolve(tempRoot);
  if (!resolvedTempRoot.startsWith(expectedTempRoot)) throw new Error('Refusing to remove a path outside the system temp directory.');
  fs.rmSync(resolvedTempRoot, { recursive: true, force: true });
}
