'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { installSafeConsole } = require('../safe-console.cjs');

const safeLog = installSafeConsole();
const byteLength = Number(process.argv[2] || 100_000_000);
const fixtureKind = process.argv[3] || 'prose';
if (!Number.isSafeInteger(byteLength) || byteLength < 1) {
  throw new RangeError('Pass a positive safe-integer byte count for the native-file route.');
}
if (!['prose', 'fenced-code', 'mixed-gfm', 'dense-gfm', 'staged-image'].includes(fixtureKind)) {
  throw new Error('Fixture kind must be prose, fenced-code, mixed-gfm, dense-gfm, or staged-image.');
}

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-vision-native-open-'));
const fixturePath = path.join(tempRoot, 'native-fixture.md');
const appRoot = path.join(tempRoot, 'electron-app');
const expectedTempRoot = path.resolve(os.tmpdir()) + path.sep;
if (!path.resolve(tempRoot).startsWith(expectedTempRoot)) throw new Error('The temporary fixture path escaped the system temp directory.');
const resourceGuard = process.env.MV_NATIVE_DOC_RESOURCE_GUARD === '1' && byteLength >= 1_000_000_000;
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

function createStagedImageFixture(target, totalBytes) {
  const start = Buffer.from('# Staged image fixture\n\n![Unsaved staged image](assets/mv-qa-image.png)\n\nMV-FIXTURE-FIRST\n\n');
  const end = Buffer.from('\n\nMV-FIXTURE-LAST\n');
  const bodyLength = totalBytes - start.length - end.length;
  if (bodyLength < 1) throw new Error('Fixture size is too small for the staged image case.');
  const paragraph = Buffer.from('Staged image print fixture prose remains readable and searchable. '.repeat(64) + '\n\n');
  const file = fs.openSync(target, 'wx');
  try {
    writeAll(file, start);
    fillWithBytes(file, bodyLength, paragraph);
    writeAll(file, end);
    if (fs.fstatSync(file).size !== totalBytes) throw new Error('Staged image fixture size is incorrect.');
  } finally {
    fs.closeSync(file);
  }
}

function createMixedGfmFixture(target, totalBytes, patternBytes) {
  const start = Buffer.from('# Native mixed GFM fixture\n\nMV-FIXTURE-FIRST\n\n'
    + 'Native footnote reference [^native-print].\n\n'
    + '[^native-print]: Isolated Print source-backed note with **bold text** and a bounded source range.\n\n'
    + '<details><summary>Native disclosure</summary>Disclosure body.</details>\n\n');
  const middle = Buffer.from('\n\n## Native midpoint\n\nMV-FIXTURE-MIDDLE\n\n');
  const plainProof = process.env.MV_NATIVE_DOC_PLAIN_EDIT_PROOF === '1'
    ? 'Plain paragraph for a verified line break\n\n' : '';
  const end = Buffer.from(`\n\n${plainProof}## Native end\n\nMV-FIXTURE-LAST\n\n`);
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
  if (resourceGuard) {
    if (typeof fs.statfsSync !== 'function') {
      throw new Error('A/B resource guard cannot verify free temp space on this Node runtime; refusing the 1 GB sweep.');
    }
    assertResourceBounds('start', 8 * 1024 ** 3, 4 * 1024 ** 3);
  }
  if (typeof fs.statfsSync === 'function') {
    const stats = fs.statfsSync(tempRoot, { bigint: true });
    const freeBytes = stats.bavail * stats.bsize;
    if (freeBytes < BigInt(byteLength) * 2n) throw new Error('Not enough free temp space remains for the fixture and cleanup margin.');
  }
  if (fixtureKind === 'fenced-code') createFencedCodeFixture(fixturePath, byteLength);
  else if (fixtureKind === 'staged-image') createStagedImageFixture(fixturePath, byteLength);
  else if (fixtureKind === 'mixed-gfm') createMixedGfmFixture(fixturePath, byteLength, 1024 * 1024);
  else if (fixtureKind === 'dense-gfm') createMixedGfmFixture(fixturePath, byteLength, 64 * 1024);
  else createProseFixture(fixturePath, byteLength);
  safeLog('log', `Wrote ${byteLength} bytes of ${fixtureKind} Markdown to the temporary native fixture.`);
  const electronPath = require('electron');
  const baselineHash = hashFile(fixturePath);
  const defaultReadChunk = Number(process.env.MV_NATIVE_DOC_READ_CHUNK_BYTES || 256 * 1024);
  const defaultRendererChunk = Number(process.env.MV_NATIVE_DOC_RENDER_CHUNK_CHARS || 256 * 1024);
  const readSweep = process.env.MV_NATIVE_DOC_READ_CHUNK_SWEEP
    ? process.env.MV_NATIVE_DOC_READ_CHUNK_SWEEP.split(',').map(value => Number(value.trim())) : null;
  const rendererSweep = process.env.MV_NATIVE_DOC_RENDER_CHUNK_SWEEP
    ? process.env.MV_NATIVE_DOC_RENDER_CHUNK_SWEEP.split(',').map(value => Number(value.trim())) : null;
  const rendererOrder = process.env.MV_NATIVE_DOC_RENDER_CHUNK_ORDER
    ? process.env.MV_NATIVE_DOC_RENDER_CHUNK_ORDER.split(',').map(value => Number(value.trim())) : null;
  const readChunks = readSweep || [defaultReadChunk];
  const rendererChunks = rendererSweep || [defaultRendererChunk];
  if (rendererOrder && (readSweep || rendererSweep)) {
    throw new Error('Renderer chunk order cannot be combined with another sweep.');
  }
  if (readChunks.some(value => !Number.isSafeInteger(value) || value < 1 || value > 1024 * 1024)) {
    throw new RangeError('Read chunk sizes must be positive safe integers no larger than 1 MiB.');
  }
  if (rendererChunks.some(value => ![128 * 1024, 256 * 1024].includes(value))) {
    throw new RangeError('Renderer page sizes must be 128 KiB or 256 KiB.');
  }
  if (rendererOrder && (!rendererOrder.length
      || rendererOrder.some(value => ![128 * 1024, 256 * 1024].includes(value)))) {
    throw new RangeError('Renderer page order must contain only 128 KiB or 256 KiB sizes.');
  }
  const runConfigs = [];
  if (rendererOrder) {
    for (const rendererChars of rendererOrder) {
      runConfigs.push({ group: 'renderer-page-order', readBytes: defaultReadChunk, rendererChars });
    }
  }
  if (readSweep) for (const readBytes of readChunks) runConfigs.push({ group: 'host-read', readBytes, rendererChars: defaultRendererChunk });
  if (rendererSweep) for (const rendererChars of rendererChunks) runConfigs.push({ group: 'renderer-page', readBytes: defaultReadChunk, rendererChars });
  if (!runConfigs.length) runConfigs.push({ group: 'baseline', readBytes: defaultReadChunk, rendererChars: defaultRendererChunk });
  const uniqueBySize = new Map();
  for (const config of runConfigs) {
    const key = `${config.readBytes}:${config.rendererChars}`;
    const previous = uniqueBySize.get(key);
    uniqueBySize.set(key, previous ? { ...config, group: 'baseline' } : config);
  }
  const uniqueConfigs = rendererOrder ? runConfigs : [...uniqueBySize.values()];
  const baselinePath = path.join(tempRoot, 'native-fixture-baseline.md');
  const summaryPath = path.join(tempRoot, 'native-ab-summaries.jsonl');
  const memoryLimitPath = path.join(tempRoot, 'memory-limit.txt');
  fs.copyFileSync(fixturePath, baselinePath);
  let exitCode = 0;
  for (let index = 0; index < uniqueConfigs.length; index += 1) {
    if (index) fs.copyFileSync(baselinePath, fixturePath);
    const actualHash = hashFile(fixturePath);
    if (actualHash !== baselineHash) throw new Error('The A/B fixture does not match its baseline SHA-256.');
    const { group, readBytes, rendererChars } = uniqueConfigs[index];
    safeLog('log', `Starting native-file ${group} run ${index + 1}/${uniqueConfigs.length}: host read ${readBytes} bytes, renderer page ${rendererChars} chars; fixture sha256 ${baselineHash}.`);
    const result = spawnSync(electronPath, [appRoot, '--no-sandbox', '--disable-gpu'], {
      stdio: 'inherit',
      windowsHide: true,
      env: { ...process.env, MV_NATIVE_DOC_FIXTURE: fixturePath, MV_NATIVE_DOC_BYTES: String(byteLength),
        MV_NATIVE_DOC_KIND: fixtureKind, MV_NATIVE_DOC_READ_CHUNK_BYTES: String(readBytes),
        MV_NATIVE_DOC_RENDER_CHUNK_CHARS: String(rendererChars),
        MV_NATIVE_DOC_SUMMARY_ONLY: process.env.MV_NATIVE_DOC_SUMMARY_ONLY || '0',
        MV_NATIVE_DOC_SUMMARY_FILE: summaryPath,
        MV_NATIVE_DOC_MEMORY_LIMIT_FILE: memoryLimitPath,
        MV_NATIVE_DOC_PRINT: process.env.MV_NATIVE_DOC_PRINT || '0' },
    });
    if (result.error) throw result.error;
    if (fs.existsSync(memoryLimitPath)) {
      const reason = fs.readFileSync(memoryLimitPath, 'utf8').trim();
      safeLog('error', `Native-file Electron check stopped at its memory ceiling${reason ? `: ${reason}` : '.'}`);
      exitCode = 86;
      break;
    }
    if (result.status !== 0) {
      safeLog('error', `Native-file Electron check at ${readBytes}-byte reads exited with status ${result.status ?? `signal ${result.signal}`}.`);
      exitCode = result.status ?? 1;
      break;
    }
    if (resourceGuard && index + 1 < uniqueConfigs.length) {
      assertResourceBounds(`between runs ${index + 1} and ${index + 2}`, 6 * 1024 ** 3, 0);
    }
  }
  if (exitCode === 0 && fs.existsSync(summaryPath)) {
    const summaries = fs.readFileSync(summaryPath, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
    if (summaries.length !== uniqueConfigs.length) {
      throw new Error(`Expected ${uniqueConfigs.length} per-run summaries, captured ${summaries.length}.`);
    }
    safeLog('log', 'MV_NATIVE_DOC_A_B_ALL_SUMMARIES:' + JSON.stringify(summaries));
  } else if (exitCode === 0 && process.env.MV_NATIVE_DOC_PRINT_ONLY !== '1') {
    throw new Error('The native Electron check passed without writing its required A/B summary.');
  }
  process.exitCode = exitCode;
} finally {
  const resolvedTempRoot = path.resolve(tempRoot);
  if (!resolvedTempRoot.startsWith(expectedTempRoot)) throw new Error('Refusing to remove a path outside the system temp directory.');
  fs.rmSync(resolvedTempRoot, { recursive: true, force: true });
  if (fs.existsSync(resolvedTempRoot)) throw new Error('The temporary native benchmark root was not removed.');
  safeLog('log', 'Temporary native benchmark fixture and summaries were removed.');
}

function assertResourceBounds(stage, minimumFreeRamBytes, minimumFreeTempBytes) {
  const freeRamBytes = os.freemem();
  if (freeRamBytes < minimumFreeRamBytes) {
    throw new Error(`A/B resource guard stopped at ${stage}: free RAM ${(freeRamBytes / 1024 ** 3).toFixed(2)} GiB is below ${(minimumFreeRamBytes / 1024 ** 3).toFixed(2)} GiB.`);
  }
  let freeTempBytes = null;
  if (minimumFreeTempBytes > 0 && typeof fs.statfsSync === 'function') {
    const stats = fs.statfsSync(os.tmpdir(), { bigint: true });
    freeTempBytes = stats.bavail * stats.bsize;
    if (freeTempBytes < BigInt(minimumFreeTempBytes)) {
      throw new Error(`A/B resource guard stopped at ${stage}: free temp space ${Number(freeTempBytes / 1024n ** 3n)} GiB is below ${(minimumFreeTempBytes / 1024 ** 3).toFixed(2)} GiB.`);
    }
  }
  safeLog('log', `A/B resource guard at ${stage}: free RAM ${(freeRamBytes / 1024 ** 3).toFixed(2)} GiB${freeTempBytes === null ? '' : `, free temp ${(Number(freeTempBytes) / 1024 ** 3).toFixed(2)} GiB`}.`);
}

function hashFile(filePath) {
  const hash = createHash('sha256');
  const descriptor = fs.openSync(filePath, 'r');
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    let position = 0;
    while (true) {
      const bytesRead = fs.readSync(descriptor, buffer, 0, buffer.length, position);
      if (!bytesRead) break;
      hash.update(buffer.subarray(0, bytesRead));
      position += bytesRead;
    }
  } finally { fs.closeSync(descriptor); }
  return hash.digest('hex');
}
