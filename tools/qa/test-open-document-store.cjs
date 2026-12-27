'use strict';

const assert = require('node:assert/strict');
const { OpenDocumentStore, DocumentContextProbe, SavedDocumentIndexBuilder } = require('../../src/web/open-document-store.js');
const { MarkdownContextIndex } = require('../../src/web/markdown-context-index.js');
const { RemoteDocumentStore } = require('../../src/web/remote-document-store.js');

function byteSession(text, chunkBytes = 7, options = {}) {
  const bytes = new TextEncoder().encode(text);
  let closed = 0;
  let reads = 0;
  return {
    bytes,
    get closed() { return closed; },
    get reads() { return reads; },
    session: {
      byteLength: bytes.length,
      chunkBytes,
      async readRange(offset) {
        reads += 1;
        if (options.failAtRead === reads) throw new Error('injected read failure');
        const length = options.shortReads ? Math.min(chunkBytes, 1, bytes.length - offset) : Math.min(chunkBytes, bytes.length - offset);
        return bytes.slice(offset, offset + length);
      },
      async closeSession() { closed += 1; },
    }
  };
}

// Every byte as Windows-1252, written out apart from the store's own table.
const WINDOWS_1252 = Array.from({ length: 256 }, (_, byte) => String.fromCharCode(byte));
WINDOWS_1252.splice(0x80, 32, ...'\u20ac\x81\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\x8d\u017d\x8f'
  + '\x90\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\x9d\u017e\u0178');
const windows1252 = (bytes) => Array.from(bytes, (byte) => WINDOWS_1252[byte]).join('');

// The longest valid UTF-8 character at each place, else one Windows-1252 byte.
function damagedUtf8(bytes) {
  const strict = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let text = '';
  for (let at = 0; at < bytes.length;) {
    let length = 1;
    let character = null;
    for (; length <= 4 && character === null; length += 1) {
      try { if (at + length <= bytes.length) character = strict.decode(bytes.subarray(at, at + length)); } catch {}
    }
    text += character ?? WINDOWS_1252[bytes[at]];
    at += character === null ? 1 : length - 1;
  }
  return text;
}

// A host's reads are freed once used; a session that does not give its reads
// away keeps them, and both give the same document.
async function ownedReadsAreFreed() {
  const source = 'alpha\r\nb\u{1F600}eta\nomega caf\u00e9\rlast '.repeat(40);
  const open = async (ownedReads, chunkBytes, pageBytes) => {
    const fixture = byteSession(source, chunkBytes);
    const reads = [];
    const { readRange } = fixture.session;
    fixture.session.readRange = async (offset) => { const bytes = await readRange(offset); reads.push(bytes); return bytes; };
    const store = OpenDocumentStore.open({ ...fixture.session, ownedReads }, { pageBytes, cacheBytes: 0 });
    await store.ready;
    const text = await store.readTextRange(0, store.length, { maxChars: store.length });
    await store.dispose();
    return { text, reads };
  };
  for (const [chunkBytes, pageBytes] of [[7, 11], [11, 11], [64, 64]]) {
    const kept = await open(false, chunkBytes, pageBytes);
    const freed = await open(true, chunkBytes, pageBytes);
    assert.equal(freed.text, source.replace(/\r\n?/g, '\n'));
    assert.equal(kept.text, freed.text);
    assert.ok(freed.reads.every((bytes) => bytes.buffer.detached), 'every owned read is freed');
    assert.ok(kept.reads.every((bytes) => !bytes.buffer.detached), 'other reads are left alone');
  }
}

async function basicUnicodeAndLineEndings() {
  const source = '\uFEFFalpha\r\nb😀eta\nomega\rlast';
  const fixture = byteSession(source, 5);
  const pages = [];
  const store = OpenDocumentStore.open(fixture.session, {
    pageBytes: 11,
    cacheBytes: 64,
    onPage: (page) => pages.push(page),
  });
  await store.ready;
  const normalized = 'alpha\nb😀eta\nomega\nlast';
  assert.equal(store.length, normalized.length, 'length uses UTF-16 offsets after BOM/line-ending normalization');
  assert.equal(await store.readTextRange(0, store.length), normalized);
  assert.equal(store.encoding.bom, true);
  assert.equal(store.encoding.lineEnding, '\r\n');
  assert.equal(store.encoding.mixedLineEndings, true);
  assert.equal(store.encoding.validUtf8, true);
  assert.equal(store.canEdit, true, 'a file with mixed line endings can be edited');
  assert.equal(store.savesInPlace, false, 'mixed line endings are saved as a copy');
  assert.ok(pages.some(({ text }) => text.includes('😀') || text === '😀'), 'the callback surfaces decoded pages');
  assert.ok(fixture.reads > store.pageCount, 'small host reads are aggregated into bounded pages');
  await store.dispose();
  assert.equal(fixture.closed, 1);
}

async function concurrentConsumersShareHostRead() {
  const bytes = new TextEncoder().encode('0123456789'.repeat(200));
  let active = 0;
  let maxActive = 0;
  const store = OpenDocumentStore.open({ byteLength: bytes.length, chunkBytes: 64,
    async readRange(offset) {
      active += 1;
      maxActive = Math.max(maxActive, active);
      if (active > 1) throw new Error('host rejects concurrent reads');
      await new Promise((resolve) => setImmediate(resolve));
      active -= 1;
      return bytes.slice(offset, offset + 64);
    },
  }, { pageBytes: 64, cacheBytes: 0 });
  await store.ready;
  const [first, second, third] = await Promise.all([
    store.readTextRange(0, 128), store.readTextRange(256, 384), store.readTextRange(512, 640),
  ]);
  assert.equal(first, '0123456789'.repeat(200).slice(0, 128));
  assert.equal(second, '0123456789'.repeat(200).slice(256, 384));
  assert.equal(third, '0123456789'.repeat(200).slice(512, 640));
  assert.equal(maxActive, 1, 'all consumers serialize access to the single-read host session');
  await store.dispose();
}

async function cancelledQueuedReadDoesNotReachHost() {
  const bytes = new TextEncoder().encode('x'.repeat(256));
  let gate = null;
  let releaseGate;
  let started;
  let hostReads = 0;
  const store = OpenDocumentStore.open({ byteLength: bytes.length, chunkBytes: 64,
    async readRange(offset) {
      hostReads += 1;
      if (gate) { started(); await gate; gate = null; }
      return bytes.slice(offset, offset + 64);
    },
  }, { pageBytes: 64, cacheBytes: 0 });
  await store.ready;
  const before = hostReads;
  const firstStarted = new Promise((resolve) => { started = resolve; });
  gate = new Promise((resolve) => { releaseGate = resolve; });
  const first = store.readTextRange(0, 64);
  await firstStarted;
  const controller = new AbortController();
  const cancelled = store.readTextRange(64, 128, { signal: controller.signal });
  controller.abort();
  releaseGate();
  assert.equal((await first).length, 64);
  await assert.rejects(cancelled, { name: 'AbortError' });
  assert.equal(hostReads, before + 1, 'a cancelled queued read never reaches the single-read host');
  assert.equal((await store.readTextRange(128, 192)).length, 64, 'cancellation does not poison later reads');
  await store.dispose();
}

async function indexingHonorsPageConsumerBackpressure() {
  const bytes = new TextEncoder().encode('page data '.repeat(100));
  let reads = 0;
  let resume;
  let markStarted;
  const started = new Promise((resolve) => { markStarted = resolve; });
  const gate = new Promise((resolve) => { resume = resolve; });
  const seen = [];
  const store = OpenDocumentStore.open({ byteLength: bytes.length, chunkBytes: 64,
    async readRange(offset) { reads += 1; return bytes.slice(offset, offset + 64); },
  }, { pageBytes: 64, onPage: async ({ textStart, text }) => {
    seen.push({ textStart, text });
    if (seen.length === 1) { markStarted(); await gate; }
  } });
  await started;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reads, 1, 'indexing does not read ahead while its bounded page consumer is blocked');
  resume();
  await store.ready;
  assert.equal(seen.map(({ text }) => text).join(''), new TextDecoder().decode(bytes));
  assert.ok(seen.every((page, index) => index === 0 || page.textStart === seen[index - 1].textStart + seen[index - 1].text.length));
  await store.dispose();
}

// The sets of the command prompt and of other PCs, a set chosen by the reader,
// and a tree listing that Windows PowerShell has misread.
async function codePagesAreReadAndChosen() {
  const bytesOf = (text) => Uint8Array.from(Buffer.from(text, 'latin1'));
  const read = async (bytes, options = {}, pageBytes = 4096) => {
    const store = OpenDocumentStore.open({ byteLength: bytes.length, chunkBytes: 7,
      async readRange(offset) { return bytes.slice(offset, offset + 7); } }, { pageBytes, cacheBytes: 0, ...options });
    await store.ready;
    const text = await store.readTextRange(0, store.length);
    let pages = '';
    for await (const page of store.originalTextPages()) pages += page.text;
    assert.equal(pages, text);
    const result = { text, encoding: store.encoding, savesInPlace: store.savesInPlace };
    await store.dispose();
    return result;
  };
  // dir in the command prompt: 0x82 is an e with an acute, 0x9c the pound sign.
  const listing = bytesOf(' Volume in drive C has no label.\r\n\r\n Directory of C:\\x\r\n\r\ncaf\x82.txt\r\n\x9c10.md\r\n');
  const listed = await read(listing);
  assert.equal(listed.encoding.charset, 'cp437');
  assert.ok(listed.text.includes('caf\u00e9.txt\n\u00a310.md'), 'dir names');
  assert.equal(listed.savesInPlace, false);
  assert.equal((await read(listing, { codePages: { oem: 850, ansi: 1252 } })).encoding.charset, 'cp850');
  // Without a heading the set can be chosen.
  const bare = bytesOf('caf\x82.txt\r\n');
  assert.equal((await read(bare)).text, 'caf\u201a.txt\n');
  const chosen = await read(bare, { charset: 'cp437' });
  assert.equal(chosen.text, 'caf\u00e9.txt\n');
  assert.equal(chosen.encoding.chosen, true);
  assert.equal((await read(bare, { charset: 'cp852' })).text, 'caf\u00e9.txt\n');
  assert.equal((await read(bytesOf('\xcf\xf0\xe8\xe2\xe5\xf2\n'), { codePages: { ansi: 1251, oem: 866 } })).text,
    '\u041f\u0440\u0438\u0432\u0435\u0442\n');
  // Double-byte sets, cut anywhere by the pages.
  const double = [['shift_jis', [0x93, 0xfa, 0x96, 0x7b], '\u65e5\u672c'], ['gbk', [0xd6, 0xd0, 0x81, 0x30, 0x81, 0x30], '\u4e2d\u0080'],
    ['big5', [0xa4, 0xa4], '\u4e2d'], ['euc-kr', [0xc7, 0xd1], '\ud55c']];
  for (const [charset, codes, character] of double) {
    const bytes = Uint8Array.from([...'ab'.split('').map((c) => c.charCodeAt(0)), ...Array(9).fill(codes).flat(), 10]);
    for (const pageBytes of [1, 2, 3, 5, 16, 4096]) {
      assert.equal((await read(bytes, { charset }, pageBytes)).text, `ab${character.repeat(9)}\n`, `${charset}, pages of ${pageBytes}`);
    }
  }
  // PowerShell's tree > file: tree's ANSI bytes read as code page 437.
  const misread = 'Folder PATH listing\r\nVolume serial number is 1234-ABCD\r\nC:.\r\n\u00aa   caf\u0398.txt\r\n'
    + '\u00aa   \u00fa10.md\r\n\u00aa   \r\n+---src\r\n        a.js\r\n';
  const wide = Uint8Array.from(Buffer.from(`\uFEFF${misread}`, 'utf16le'));
  const repaired = await read(wide);
  assert.equal(repaired.encoding.repaired, true);
  assert.equal(repaired.savesInPlace, false);
  assert.ok(repaired.text.includes('\u00a6   caf\u00e9.txt\n\u00a6   \u00a310.md'), 'names and bars put back');
  // The same saved as UTF-8 is not saved over, and a sound listing is left.
  assert.equal((await read(new TextEncoder().encode(misread))).savesInPlace, false);
  const sound = misread.replace(/\u00aa/g, '\u00a6').replace('\u0398', '\u00e9').replace('\u00fa', '\u00a3');
  const kept = await read(new TextEncoder().encode(sound));
  assert.equal(kept.text, sound.replace(/\r\n/g, '\n'));
  assert.equal(kept.savesInPlace, true);
}

async function streamedSavedIndexMatchesFreshIndex() {
  const sources = ['', 'abc', '\uFEFF😀\r\nline\rnext\n[ref]: https://example.test\n',
    'é😀\r\n'.repeat(75), 'a\n'.repeat(1300)];
  for (const source of sources) {
    const bytes = new TextEncoder().encode(source);
    for (const pageBytes of [1, 7, 64, 256, 4096]) {
      const builder = new SavedDocumentIndexBuilder(pageBytes, { bom: false, lineEnding: '\n' });
      for (let offset = 0; offset < bytes.length; offset += 11) builder.append(bytes.slice(offset, offset + 11));
      const index = builder.finish();
      const store = OpenDocumentStore.open({ byteLength: bytes.length, chunkBytes: 7,
        async readRange(offset) { return bytes.slice(offset, offset + 7); } }, { pageBytes, cacheBytes: 0 });
      await store.ready;
      assert.equal(index.byteLength, bytes.length);
      assert.equal(index.totalTextLength, store.length);
      assert.equal(index.totalLines, store.totalLines);
      assert.equal(index.needsDocumentContext, store.needsDocumentContext);
      assert.deepEqual(index.encoding, store.encoding);
      assert.deepEqual(index.linePrefix, store.linePrefix);
      assert.deepEqual(index.pages, store.pages,
        `streamed index matches a fresh index with ${pageBytes}-byte pages`);
      await store.dispose();
    }
  }
}

// A host that copies unchanged ranges from the open file must produce the
// bytes a full save writes, and the index built from the copied pages must
// read back like a fresh index of those bytes.
async function saveCopiesUnchangedPagesFromTheOpenFile() {
  let seed = 7;
  const next = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 4294967296; };
  const words = ['alpha', 'beta 😀', 'gamma', 'ž ü ø', '[ref]', '# Heading', '- item', '日本語', ''];
  const outcomes = { saves: 0, copies: 0, copiedBytes: 0, withoutCopies: 0, lineEndings: {} };
  for (let round = 0; round < 160; round += 1) {
    const lineEnding = ['\n', '\r\n', '\r', 'mixed'][Math.floor(next() * 4)];
    outcomes.lineEndings[JSON.stringify(lineEnding)] = (outcomes.lineEndings[JSON.stringify(lineEnding)] || 0) + 1;
    const bom = next() < 0.3;
    const lines = [];
    const count = 20 + Math.floor(next() * 200);
    for (let index = 0; index < count; index += 1) {
      let line = '';
      const length = Math.floor(next() * 6);
      for (let word = 0; word < length; word += 1) line += (word ? ' ' : '') + words[Math.floor(next() * words.length)];
      lines.push(line);
    }
    const ending = (index) => lineEnding === 'mixed' ? ['\n', '\r\n'][index % 2] : lineEnding;
    let text = bom ? '\uFEFF' : '';
    lines.forEach((line, index) => { text += line + (index < lines.length - 1 || next() < 0.5 ? ending(index) : ''); });
    const bytes = new TextEncoder().encode(text);
    const pageBytes = 8 + Math.floor(next() * 60);
    const store = OpenDocumentStore.open({ byteLength: bytes.length, chunkBytes: 7, hostSessionId: 'open-file',
      async readRange(offset) { return bytes.slice(offset, offset + 7); } }, { pageBytes, cacheBytes: 0 });
    await store.ready;
    const edits = Math.floor(next() * 4);
    for (let edit = 0; edit < edits; edit += 1) {
      const start = Math.floor(next() * (store.length + 1));
      const end = Math.min(store.length, start + Math.floor(next() * 12));
      const inserted = ['', 'x', '\n', 'new 😀 text\n', words[Math.floor(next() * words.length)]][Math.floor(next() * 5)];
      // Edits never split a surrogate pair, as the editor's never do.
      const around = await store.readTextRange(Math.max(0, start - 1), Math.min(store.length, end + 1));
      if (/[\ud800-\udbff]$/.test(around.slice(0, start - Math.max(0, start - 1)))
          || /^[\udc00-\udfff]/.test(around.slice(end - Math.max(0, start - 1)))) continue;
      await store.replaceRange(start, end, inserted);
    }
    const save = async (copying, reading = false) => {
      const chunks = [];
      const read = [];
      let expected = 0;
      let copies = 0;
      const host = {
        async beginSave() { return { status: 'ready', saveId: 'recipe' }; },
        async writeSaveChunk(id, sequence, chunk) {
          assert.equal(sequence, expected++, 'chunks arrive in order');
          chunks.push(Buffer.from(chunk));
          return true;
        },
        async commitSave() { return { status: 'saved' }; },
        async cancelSave() {},
      };
      if (copying) {
        host.copySaveRange = async (id, sequence, sessionId, byteStart, byteLength) => {
          assert.equal(sequence, expected++, 'copies are numbered with the chunks');
          assert.equal(sessionId, 'open-file');
          assert.ok(byteStart >= 0 && byteLength > 0 && byteStart + byteLength <= bytes.length);
          copies += 1;
          outcomes.copiedBytes += byteLength;
          chunks.push(Buffer.from(bytes.subarray(byteStart, byteStart + byteLength)));
          return true;
        };
      }
      const saved = await store.saveRevision(host, { buildSavedIndex: true, chunkChars: 5,
        ...(reading ? { onTextChunk: (text) => { read.push(text); } } : {}) });
      return { saved, written: Buffer.concat(chunks), copies, read: read.join('') };
    };
    const plain = await save(false);
    const recipe = await save(true);
    // A save that reads its text (Save As) still copies, and sees all of it.
    const reading = await save(true, true);
    const label = `round ${round} (${JSON.stringify(lineEnding)}, bom ${bom}, pageBytes ${pageBytes}, edits ${edits})`;
    assert.ok(recipe.written.equals(plain.written), `${label}: copied save writes the same bytes`);
    assert.ok(reading.written.equals(plain.written), `${label}: a copied save that reads its text writes the same bytes`);
    assert.equal(reading.copies, recipe.copies, `${label}: reading the text does not stop copying`);
    assert.equal(reading.read, await store.readTextRange(0, store.length), `${label}: the reader sees the whole text in order`);
    assert.equal(recipe.saved.writtenBytes, plain.written.length, `${label}: written bytes include copies`);
    assert.equal(recipe.saved.writtenChars, store.length, `${label}: written text includes copies`);
    if (lineEnding === 'mixed' || lineEnding === '\r') assert.equal(recipe.copies, 0, `${label}: nothing is copied`);
    outcomes.saves += 1;
    outcomes.copies += recipe.copies;
    if (!recipe.copies) outcomes.withoutCopies += 1;
    if (recipe.saved.savedIndex) {
      const written = recipe.written;
      let reads = 0;
      const reopened = OpenDocumentStore.open({ byteLength: written.length, chunkBytes: 7,
        async readRange(offset) { reads += 1; return new Uint8Array(written.subarray(offset, offset + 7)); } },
      { pageBytes, cacheBytes: 0, savedIndex: recipe.saved.savedIndex });
      await reopened.ready;
      assert.equal(reads, 0, `${label}: the recipe's index is accepted`);
      const fresh = OpenDocumentStore.open({ byteLength: written.length, chunkBytes: 7,
        async readRange(offset) { return new Uint8Array(written.subarray(offset, offset + 7)); } }, { pageBytes, cacheBytes: 0 });
      await fresh.ready;
      assert.equal(await reopened.readTextRange(0, reopened.length), await fresh.readTextRange(0, fresh.length), label);
      assert.equal(reopened.totalLines, fresh.totalLines, label);
      assert.deepEqual(reopened.encoding, fresh.encoding, label);
      if (fresh.needsDocumentContext) assert.ok(reopened.needsDocumentContext, `${label}: context is not lost`);
      for (let offset = 0; offset <= fresh.length; offset += 1 + Math.floor(fresh.length / 40)) {
        assert.deepEqual(await reopened.offsetToLineColumn(offset), await fresh.offsetToLineColumn(offset), label);
      }
      await reopened.dispose();
      await fresh.dispose();
    } else if (lineEnding !== 'mixed' && lineEnding !== '\r') {
      assert.fail(`${label}: a clean save builds an index`);
    }
    await store.dispose();
  }
  assert.ok(outcomes.copies > outcomes.saves, `most saves copy pages: ${JSON.stringify(outcomes)}`);
  if (process.env.MV_QA_TIMING) process.stdout.write(`recipe saves: ${JSON.stringify(outcomes)}\n`);
  return outcomes;
}

async function saveBuildsIndexFromAcceptedBytes() {
  const fixture = byteSession('\uFEFFfirst 😀\r\nsecond\r\n[ref]: https://example.test\r\n', 7);
  const store = OpenDocumentStore.open(fixture.session, { pageBytes: 16, cacheBytes: 0 });
  await store.ready;
  await store.replaceRange(6, 6, 'added 🐝\n');
  const chunks = [];
  const host = {
    async beginSave() { return { status: 'ready', saveId: 'saved-index' }; },
    async writeSaveChunk(id, sequence, bytes) { chunks.push(bytes.slice()); return { status: 'written' }; },
    async commitSave() { return { status: 'saved' }; },
    async cancelSave() {},
  };
  const saved = await store.saveRevision(host, { buildSavedIndex: true, chunkChars: 7 });
  assert.ok(saved.savedIndex, 'a successful save returns the index built from accepted bytes');
  const bytes = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
  const fresh = OpenDocumentStore.open({ byteLength: bytes.length, chunkBytes: 7,
    async readRange(offset) { return new Uint8Array(bytes.subarray(offset, offset + 7)); } },
  { pageBytes: store.pageBytes, cacheBytes: 0 });
  await fresh.ready;
  assert.deepEqual(saved.savedIndex.pages, fresh.pages, 'saved index matches indexing the actual saved bytes');
  assert.deepEqual(saved.savedIndex.encoding, fresh.encoding);
  assert.equal(saved.savedIndex.totalTextLength, fresh.length);
  let reads = 0;
  const reopened = OpenDocumentStore.open({ byteLength: bytes.length, chunkBytes: 7,
    async readRange(offset) { reads += 1; return new Uint8Array(bytes.subarray(offset, offset + 7)); } },
  { pageBytes: store.pageBytes, cacheBytes: 0, savedIndex: saved.savedIndex });
  await reopened.ready;
  assert.equal(reads, 0, 'a validated saved index reopens without a full host read');
  assert.equal(await reopened.readTextRange(0, reopened.length), await fresh.readTextRange(0, fresh.length));
  for (let offset = 0; offset <= reopened.length; offset += 3) {
    assert.deepEqual(await reopened.offsetToLineColumn(offset), await fresh.offsetToLineColumn(offset));
  }
  await reopened.dispose();
  reads = 0;
  const invalid = OpenDocumentStore.open({ byteLength: bytes.length, chunkBytes: 7,
    async readRange(offset) { reads += 1; return new Uint8Array(bytes.subarray(offset, offset + 7)); } },
  { pageBytes: store.pageBytes, savedIndex: { ...saved.savedIndex, byteLength: bytes.length + 1 } });
  await invalid.ready;
  assert.ok(reads > 0, 'invalid metadata falls back to indexing the actual bytes');
  assert.equal(await invalid.readTextRange(0, invalid.length), await fresh.readTextRange(0, fresh.length));
  await invalid.dispose();
  await fresh.dispose();
  await store.dispose();
}

async function streamedDocumentContextDetection() {
  const plain = byteSession('x'.repeat(64), 8);
  const plainStore = OpenDocumentStore.open(plain.session, { pageBytes: 16, cacheBytes: 32 });
  await plainStore.ready;
  assert.equal(plainStore.canEdit, true);
  assert.equal(plainStore.savesInPlace, true);
  assert.equal(plainStore.needsDocumentContext, false, 'plain text avoids a document-context render pass');
  await plainStore.dispose();

  const linked = byteSession('x'.repeat(14) + '[link](https://example.test)', 8);
  const linkedStore = OpenDocumentStore.open(linked.session, { pageBytes: 16, cacheBytes: 32 });
  await linkedStore.ready;
  assert.equal(linkedStore.needsDocumentContext, false,
    'an ordinary inline URL does not force a second full document parse');
  await linkedStore.dispose();

  const anchor = byteSession('x'.repeat(15) + '](#section)', 8);
  const anchorStore = OpenDocumentStore.open(anchor.session, { pageBytes: 16, cacheBytes: 32 });
  await anchorStore.ready;
  assert.equal(anchorStore.needsDocumentContext, true,
    'the bounded source scan detects a local anchor split across indexed pages');
  await anchorStore.dispose();

  const reference = byteSession('x'.repeat(15) + '\n\n[label]: https://example.test', 8);
  const referenceStore = OpenDocumentStore.open(reference.session, { pageBytes: 16, cacheBytes: 32 });
  await referenceStore.ready;
  assert.equal(referenceStore.needsDocumentContext, true,
    'the bounded source scan detects a reference definition split across indexed pages');
  await referenceStore.dispose();

  const multiline = byteSession('[Early][long label]\n\n[long\nlabel]: https://example.test/multiline', 7);
  const multilineStore = OpenDocumentStore.open(multiline.session, { pageBytes: 16, cacheBytes: 32 });
  await multilineStore.ready;
  assert.equal(multilineStore.needsDocumentContext, true,
    'a multiline reference definition split across file reads enables document context');
  await multilineStore.dispose();

  const quotedDefinition = byteSession('[jump][quoted]\n\n> [quoted]: https://example.test/quoted', 9);
  const quotedDefinitionStore = OpenDocumentStore.open(quotedDefinition.session,
    { pageBytes: 16, cacheBytes: 32 });
  await quotedDefinitionStore.ready;
  assert.equal(quotedDefinitionStore.needsDocumentContext, true,
    'reference definitions inside block quotes enable document context');
  await quotedDefinitionStore.dispose();

  const listedDefinition = byteSession('[jump][listed]\n\n- [listed]: https://example.test/listed', 9);
  const listedDefinitionStore = OpenDocumentStore.open(listedDefinition.session,
    { pageBytes: 16, cacheBytes: 32 });
  await listedDefinitionStore.ready;
  assert.equal(listedDefinitionStore.needsDocumentContext, true,
    'reference definitions inside list items enable document context');
  await listedDefinitionStore.dispose();

  const editedPlain = byteSession('ordinary paragraph\nmore plain text', 9);
  const editedPlainStore = OpenDocumentStore.open(editedPlain.session, { pageBytes: 16, cacheBytes: 32 });
  await editedPlainStore.ready;
  await editedPlainStore.replaceRange(10, 10, ' ordinary');
  assert.equal(editedPlainStore.needsDocumentContext, false,
    'ordinary edits keep the full-document context pass disabled');
  await editedPlainStore.dispose();

  const insertedDefinition = byteSession('x[label]: https://example.test', 9);
  const insertedDefinitionStore = OpenDocumentStore.open(insertedDefinition.session, { pageBytes: 16, cacheBytes: 32 });
  await insertedDefinitionStore.ready;
  await insertedDefinitionStore.replaceRange(1, 1, '\n');
  assert.equal(insertedDefinitionStore.needsDocumentContext, true,
    'an edit that creates a reference definition at a line boundary enables document context');
  await insertedDefinitionStore.checkoutRevision(0);
  assert.equal(insertedDefinitionStore.needsDocumentContext, true,
    'undo keeps context enabled so rendering the restored revision remains correct');
  await insertedDefinitionStore.checkoutRevision(1);
  assert.equal(insertedDefinitionStore.needsDocumentContext, true,
    'redo keeps context enabled after restoring the reference definition');
  await insertedDefinitionStore.dispose();

  const editMultiline = 'x[long\nlabel]: https://example.test/multiline';
  const editedMultilineStore = OpenDocumentStore.open(byteSession(editMultiline, 7).session,
    { pageBytes: 16, cacheBytes: 32 });
  await editedMultilineStore.ready;
  assert.equal(editedMultilineStore.needsDocumentContext, false);
  await editedMultilineStore.replaceRange(0, 1, '');
  assert.equal(editedMultilineStore.needsDocumentContext, true,
    'an edit that exposes a multiline definition enables context for the active revision');
  await editedMultilineStore.dispose();

  const footnoteSource = `${'plain text before the note.\n\n'.repeat(20)}x[^note]: Footnote body.`;
  const insertedFootnoteStore = OpenDocumentStore.open(byteSession(footnoteSource, 9).session,
    { pageBytes: 16, cacheBytes: 32 });
  await insertedFootnoteStore.ready;
  assert.equal(insertedFootnoteStore.needsDocumentContext, false,
    'an inline-looking sequence does not trigger context before its definition line is formed');
  const footnoteRevision = await insertedFootnoteStore.replaceRange(footnoteSource.indexOf('x[^note]') + 1,
    footnoteSource.indexOf('x[^note]') + 1, '\n');
  assert.equal(insertedFootnoteStore.needsDocumentContext, true,
    'a footnote definition added at the end of a multi-page document enables document context');
  await insertedFootnoteStore.checkoutRevision(0);
  assert.equal(insertedFootnoteStore.needsDocumentContext, true,
    'undo keeps context enabled after removing a footnote definition');
  await insertedFootnoteStore.checkoutRevision(footnoteRevision.revision);
  assert.equal(insertedFootnoteStore.needsDocumentContext, true,
    'redo keeps context enabled after restoring a footnote definition');
  await insertedFootnoteStore.dispose();

  const insertedAnchor = byteSession('ordinary link https://example.test', 9);
  const insertedAnchorStore = OpenDocumentStore.open(insertedAnchor.session, { pageBytes: 16, cacheBytes: 32 });
  await insertedAnchorStore.ready;
  await insertedAnchorStore.replaceRange(15, 15, '](#section)');
  assert.equal(insertedAnchorStore.needsDocumentContext, true,
    'an inserted local anchor enables document context');
  await insertedAnchorStore.dispose();
}

async function boundedDocumentContextProbe() {
  const reference = new DocumentContextProbe();
  const source = `plain text\n[${'r'.repeat(999)}]: https://example.test`;
  for (let offset = 0; offset < source.length; offset += 37) {
    reference.append(source.slice(offset, offset + 37));
  }
  assert.equal(reference.needsDocumentContext, true,
    'a maximum length reference label is detected across small read boundaries');
  assert.equal(typeof reference.labelChars, 'number', 'the context probe retains counters instead of accumulating source text');

  const multilineReference = new DocumentContextProbe();
  const multilineSource = `[${'🐝'.repeat(500)}\n${'🐝'.repeat(499)}]: /destination`;
  for (let offset = 0; offset < multilineSource.length; offset += 31) {
    multilineReference.append(multilineSource.slice(offset, offset + 31));
  }
  assert.equal(multilineReference.needsDocumentContext, true,
    'a 999-code-point multiline label survives chunk and surrogate boundaries');
  const ambiguous = new DocumentContextProbe();
  ambiguous.append('[' + 'x'.repeat(2050));
  assert.equal(ambiguous.needsDocumentContext, true, 'long ambiguous labels fail conservatively without unbounded state');
  const nestedCandidate = new DocumentContextProbe();
  for (const part of ['[unclosed\n\n', '[real', ']: /destination']) nestedCandidate.append(part);
  assert.equal(nestedCandidate.needsDocumentContext, true,
    'an unclosed earlier candidate cannot hide a subsequent definition');

  const anchor = new DocumentContextProbe();
  for (const part of ['ordinary [link](https://example.test)\n', 'then ](  <#local-section)']) {
    anchor.append(part);
  }
  assert.equal(anchor.needsDocumentContext, true, 'split local anchors are detected');
  const spacedAnchor = new DocumentContextProbe();
  for (const part of ['](', ' '.repeat(3000), '<', '#section)']) spacedAnchor.append(part);
  assert.equal(spacedAnchor.needsDocumentContext, true, 'local anchors survive arbitrarily split destination whitespace');

  const quotedReference = new DocumentContextProbe();
  for (const part of ['[jump][quoted]\n\n> ', '[quoted]: https://example.test/quoted']) {
    quotedReference.append(part);
  }
  assert.equal(quotedReference.needsDocumentContext, true,
    'a block-quoted definition split across input chunks is detected');

  const listedReference = new DocumentContextProbe();
  listedReference.append('- [listed]: https://example.test/listed');
  assert.equal(listedReference.needsDocumentContext, true,
    'a list-contained definition is detected');

  const plain = new DocumentContextProbe();
  for (const part of ['ordinary [link](', 'https://example.test)']) plain.append(part);
  assert.equal(plain.needsDocumentContext, false, 'ordinary links avoid the context pass');
}

async function rangeAndCacheBounds() {
  const source = Array.from({ length: 200 }, (_, index) => `line ${index}\n`).join('');
  const fixture = byteSession(source, 13);
  const store = OpenDocumentStore.open(fixture.session, { pageBytes: 19, cacheBytes: 64 });
  await store.ready;
  assert.ok(store.pageCount > 10);
  assert.ok(store.cachedPageBytes <= 64);
  let output = '';
  let chunks = 0;
  for await (const chunk of store.iterateTextRanges({ chunkChars: 17 })) {
    assert.ok(chunk.length <= 17);
    output += chunk;
    chunks += 1;
  }
  assert.equal(output, source);
  assert.ok(chunks > 10);
  assert.ok(store.cachedPageBytes <= 64, 'the decoded page cache stays within its byte budget');
  const paired = byteSession('a😀b', 2);
  const pairedStore = OpenDocumentStore.open(paired.session, { pageBytes: 3, cacheBytes: 32 });
  await pairedStore.ready;
  const pairedChunks = [];
  for await (const chunk of pairedStore.iterateTextRanges({ chunkChars: 2 })) pairedChunks.push(chunk);
  assert.deepEqual(pairedChunks, ['a😀', 'b'], 'stream boundaries preserve UTF-16 surrogate pairs');
  const added = 'q\ud800z\udc00😀end';
  await pairedStore.replaceRange(0, pairedStore.length, added);
  const tinyChunks = [];
  for await (const chunk of pairedStore.iterateTextRanges({ chunkChars: 1 })) tinyChunks.push(chunk);
  assert.equal(tinyChunks.join(''), added, 'streaming preserves isolated surrogates and valid pairs');
  assert.ok(tinyChunks.includes('😀'), 'a valid surrogate pair stays together even with one-character chunks');
  await pairedStore.dispose();
  await store.dispose();

  const capped = byteSession('x'.repeat(100), 16);
  const cappedStore = OpenDocumentStore.open(capped.session, { pageBytes: 16, maxMaterializedChars: 32 });
  await cappedStore.ready;
  await assert.rejects(cappedStore.readTextRange(0, 64), /Use iterateTextRanges/);
  await assert.rejects(cappedStore.readTextRange(0, 64, { maxChars: Number.POSITIVE_INFINITY }), /Use iterateTextRanges/);
  await assert.rejects(cappedStore.readTextRange(0, 64, { maxChars: Number.MAX_SAFE_INTEGER }), /Use iterateTextRanges/);
  await cappedStore.dispose();

  const pressured = byteSession('read despite cache pressure', 8);
  const pressuredStore = OpenDocumentStore.open(pressured.session, { pageBytes: 8, cacheBytes: 128 });
  await pressuredStore.ready;
  pressuredStore.pageCache.clear();
  pressuredStore.cacheBytes = 0;
  pressuredStore.pageCache.set = () => { throw new RangeError('injected cache allocation failure'); };
  assert.equal(await pressuredStore.readTextRange(0, pressuredStore.length), 'read despite cache pressure');
  assert.equal(pressuredStore.cachedPageBytes, 0, 'a cache allocation failure does not prevent a page read');
  await pressuredStore.dispose();

  const touchPressured = byteSession('cached page remains readable', 8);
  const touchPressuredStore = OpenDocumentStore.open(touchPressured.session, { pageBytes: 8, cacheBytes: 128 });
  await touchPressuredStore.ready;
  touchPressuredStore.pageCache.set = () => { throw new RangeError('injected cache touch failure'); };
  assert.equal(await touchPressuredStore.readTextRange(0, touchPressuredStore.length), 'cached page remains readable');
  assert.equal(touchPressuredStore.cachedPageBytes, 0, 'an LRU refresh allocation failure drops the cache but keeps the cached page result');
  await touchPressuredStore.dispose();

  const dense = byteSession('\n'.repeat(4200), 1700);
  const denseStore = OpenDocumentStore.open(dense.session, { pageBytes: 1500, cacheBytes: 128 });
  await denseStore.ready;
  for (const line of [1, 1023, 1024, 1025, 2048, 3072, 4200]) {
    assert.equal(await denseStore.lineToOffset(line), line);
  }
  assert.deepEqual(await denseStore.offsetToLineColumn(3500), { line: 3500, column: 0 });
  await denseStore.dispose();

  const mediumLines = byteSession(('x'.repeat(31) + '\n').repeat(2200), 256 * 1024);
  const mediumLineStore = OpenDocumentStore.open(mediumLines.session, { pageBytes: 256 * 1024, cacheBytes: 128 });
  await mediumLineStore.ready;
  assert.equal(mediumLineStore.totalLines, 2200);
  for (const line of [1023, 1024, 1025, 2048, 2199]) {
    assert.equal(await mediumLineStore.lineToOffset(line), line * 32);
  }
  assert.deepEqual(await mediumLineStore.offsetToLineColumn(2048 * 32), { line: 2048, column: 0 });
  await mediumLineStore.dispose();

  const sparseLines = byteSession(('x'.repeat(8190) + '\n\n').repeat(40), 256 * 1024);
  const sparseLineStore = OpenDocumentStore.open(sparseLines.session, { pageBytes: 256 * 1024, cacheBytes: 128 });
  const sparseStarted = Date.now();
  await sparseLineStore.ready;
  assert.ok(Date.now() - sparseStarted < 1000,
    'pages with fewer than 1,024 newlines index without pathological regex backtracking');
  assert.equal(sparseLineStore.totalLines, 80, 'sparse line counts include blank lines across page boundaries');
  assert.equal(await sparseLineStore.lineToOffset(64), 32 * 8192, 'line offsets remain exact at a page boundary');
  assert.equal(await sparseLineStore.lineToOffset(79), 39 * 8192 + 8191, 'line offsets remain exact near the document end');
  assert.deepEqual(await sparseLineStore.offsetToLineColumn(32 * 8192), { line: 64, column: 0 });
  await sparseLineStore.dispose();
}

async function revisionedEditsAndLineIndex() {
  const original = 'one\n😀two\nthree';
  const fixture = byteSession(original, 6);
  const store = OpenDocumentStore.open(fixture.session, { pageBytes: 5, cacheBytes: 128 });
  await store.ready;
  const revision0 = store.revision;
  assert.equal(await store.lineToOffset(1), 4);
  assert.equal(await store.lineToOffset(2), 10);
  assert.deepEqual(await store.offsetToLineColumn(6), { line: 1, column: 2 });
  assert.equal((await store.replaceRange(4, 4, '')).revision, revision0, 'empty edits do not create a revision');

  const edited = await store.replaceRange(6, 9, 'TWO');
  assert.equal(edited.revision, 1);
  assert.equal(await store.readTextRange(0, store.length), 'one\n😀TWO\nthree');
  assert.equal(await store.readTextRange(0, original.length, { revision: revision0 }), original,
    'an earlier immutable revision remains readable');
  assert.equal(await store.lineToOffset(2), 10);
  assert.deepEqual(await store.offsetToLineColumn(10), { line: 2, column: 0 });

  await store.replaceRange(4, 4, 'new\n');
  assert.equal(await store.readTextRange(0, store.length), 'one\nnew\n😀TWO\nthree');
  assert.equal(await store.lineToOffset(2), 8);
  assert.deepEqual(await store.offsetToLineColumn(9), { line: 2, column: 1 });
  await assert.rejects(store.replaceRange(0, 1, 'x', { baseRevision: 0 }), /changed before this edit/);

  let written = '';
  let maxChunk = 0;
  const saved = await store.writeRevision(async (chunk) => {
    maxChunk = Math.max(maxChunk, chunk.length);
    written += chunk;
  }, { chunkChars: 4, revision: 2 });
  assert.equal(saved.revision, 2);
  assert.equal(saved.writtenChars, written.length);
  assert.equal(written, 'one\nnew\n😀TWO\nthree');
  assert.ok(maxChunk <= 4, 'save iteration does not materialize the full document');
  await store.dispose();
}

async function revisionCheckoutSupportsUndoRedoAndBranches() {
  const fixture = byteSession('abc', 8);
  const store = OpenDocumentStore.open(fixture.session, { pageBytes: 8, maxRetainedRevisions: 3 });
  await store.ready;
  const first = await store.replaceRange(1, 2, 'B');
  const second = await store.replaceRange(1, 2, 'C');
  const third = await store.replaceRange(1, 2, 'D');
  assert.deepEqual(third, { revision: 3, length: 3 });

  await store.checkoutRevision(first.revision);
  assert.equal(await store.readTextRange(0, store.length), 'aBc', 'checkout restores an earlier edit for undo');
  await store.checkoutRevision(second.revision);
  assert.equal(await store.readTextRange(0, store.length), 'aCc', 'checkout restores a later edit for redo');

  await store.checkoutRevision(first.revision);
  const branch = await store.replaceRange(1, 2, 'X', { baseRevision: first.revision });
  assert.equal(branch.revision, 4, 'edits after undo receive a unique monotonic revision ID');
  assert.equal(await store.readTextRange(0, store.length), 'aXc');
  await assert.rejects(store.readTextRange(0, 3, { revision: second.revision }), /no longer available/,
    'branching prunes an older redo snapshot when the bounded history is full');
  assert.equal(store.roots.size, 3, 'checkout and branching keep retained revisions within the configured bound');
  assert.ok(store.roots.has(first.revision), 'the active undo base is protected while older redo history is pruned');
  await assert.rejects(store.checkoutRevision(0), /no longer available/,
    'checkout reports a revision pruned by the bounded history window');
  await store.dispose();
}

async function printRetainsItsDocumentRevision() {
  const fixture = byteSession('abc', 8);
  const store = OpenDocumentStore.open(fixture.session, { pageBytes: 8, maxRetainedRevisions: 2 });
  await store.ready;
  const printRevision = store.revision;
  const release = store.retainRevision(printRevision);
  await store.replaceRange(1, 1, '1');
  await store.replaceRange(2, 2, '2');
  await store.replaceRange(3, 3, '3');
  assert.equal(store.lengthAtRevision(printRevision), 3,
    'a print snapshot remains available while newer edits exceed the history limit');
  assert.equal(await store.readTextRange(0, 3, { revision: printRevision }), 'abc');
  assert.equal(store.releaseRevision(printRevision), false, 'a pinned print snapshot cannot be released by history cleanup');
  assert.equal(release(), true);
  assert.equal(release(), false, 'the print snapshot lease releases only once');
  assert.equal(store.roots.has(printRevision), false,
    'a former print snapshot returns to normal history eviction after printing');
  await store.dispose();
}

async function streamingSaveKeepsItsSnapshot() {
  const original = '0123456789'.repeat(40);
  const fixture = byteSession(original, 16);
  const store = OpenDocumentStore.open(fixture.session, {
    pageBytes: 31,
    cacheBytes: 128,
    maxRetainedRevisions: 4,
  });
  await store.ready;
  const saveRevision = store.revision;
  let output = '';
  let madeConcurrentEdits = false;
  await store.writeRevision(async (chunk) => {
    output += chunk;
    if (madeConcurrentEdits) return;
    madeConcurrentEdits = true;
    for (let index = 0; index < 12; index += 1) {
      const end = store.length;
      await store.replaceRange(end, end, String(index));
    }
  }, { revision: saveRevision, chunkChars: 19 });
  assert.equal(output, original, 'a save continues from its captured revision while editing continues');
  assert.equal(store.pinnedRevisions.has(saveRevision), false, 'the save releases its revision lease when finished');
  await store.replaceRange(store.length, store.length, '!');
  await assert.rejects(store.readTextRange(0, original.length, { revision: saveRevision }), /no longer available/,
    'the old snapshot returns to normal eviction after the save');
  await store.dispose();
}

async function streamedSaveCanBeCancelled() {
  const source = 'save me\n'.repeat(100);
  const fixture = byteSession(source, 16);
  const store = OpenDocumentStore.open(fixture.session, { pageBytes: 32, cacheBytes: 64 });
  await store.ready;
  const controller = new AbortController();
  let chunks = 0;
  await assert.rejects(store.writeRevision(async () => {
    chunks += 1;
    if (chunks === 2) controller.abort();
  }, { chunkChars: 12, signal: controller.signal }), { name: 'AbortError' });
  assert.equal(chunks, 2);
  assert.equal(await store.readTextRange(0, 8), 'save me\n', 'cancelling save does not poison the open document');
  await store.dispose();
}

async function encodedStreamingSavePreservesSafeEncoding() {
  const original = '\uFEFFone\r\n\u{1F600}two\r\nlast';
  const fixture = byteSession(original, 5);
  const store = OpenDocumentStore.open(fixture.session, { pageBytes: 11, cacheBytes: 64 });
  await store.ready;
  const chunks = [];
  const saved = await store.writeEncodedRevision(async (bytes) => chunks.push(bytes.slice()), { chunkChars: 2 });
  const output = new Uint8Array(chunks.reduce((total, bytes) => total + bytes.length, 0));
  let offset = 0;
  for (const bytes of chunks) { output.set(bytes, offset); offset += bytes.length; }
  assert.deepEqual(output, fixture.bytes, 'safe UTF-8 input, BOM, and CRLF endings stream back byte-for-byte');
  assert.equal(saved.bom, true);
  assert.equal(saved.lineEnding, '\r\n');
  assert.equal(saved.writtenChars, store.length);
  assert.equal(saved.writtenBytes, fixture.bytes.length);
  assert.ok(chunks.every((bytes) => bytes.length <= 15), 'encoded output chunks remain bounded around surrogate and CRLF expansion');
  await store.dispose();

  const mixed = byteSession('first\r\nsecond\nthird', 4);
  const mixedStore = OpenDocumentStore.open(mixed.session, { pageBytes: 7, cacheBytes: 32 });
  await mixedStore.ready;
  const normalizedChunks = [];
  const normalizedSave = await mixedStore.writeEncodedRevision(async (bytes) => normalizedChunks.push(bytes.slice()));
  const normalized = Buffer.concat(normalizedChunks.map((bytes) => Buffer.from(bytes))).toString('utf8');
  assert.equal(normalized, 'first\nsecond\nthird', 'mixed endings normalize to UTF-8 LF for a safe Save As stream');
  assert.equal(normalizedSave.bom, false);
  assert.equal(normalizedSave.lineEnding, '\n');
  await mixedStore.dispose();
}

async function saveRevisionStreamsPinnedBytesWithBackpressure() {
  const source = '\uFEFFalpha\r\n\u{1F600}omega';
  const fixture = byteSession(source, 4);
  const store = OpenDocumentStore.open(fixture.session, { pageBytes: 9, cacheBytes: 32 });
  await store.ready;
  const savedRevision = store.revision;
  const savedLength = store.length;
  const chunks = [];
  const calls = [];
  let currentRevisionAfterBegin = null;
  const host = {
    async beginSave(request) {
      calls.push(['begin', request.revision, request.bom, request.lineEnding]);
      await store.replaceRange(store.length, store.length, '!');
      currentRevisionAfterBegin = store.revision;
      return { status: 'ready', saveId: 'save-1' };
    },
    async writeSaveChunk(saveId, sequence, bytes, progress) {
      assert.equal(saveId, 'save-1');
      assert.equal(sequence, chunks.length, 'each chunk waits for the prior host acknowledgment');
      assert.equal(progress.revision, savedRevision);
      chunks.push(bytes.slice());
      calls.push(['chunk', sequence]);
      await Promise.resolve();
      return true;
    },
    async commitSave(saveId, result) {
      calls.push(['commit', result.chunkCount, result.writtenBytes]);
      assert.equal(saveId, 'save-1');
      assert.equal(result.revision, savedRevision);
      return { status: 'saved', revision: savedRevision };
    },
    async cancelSave() { calls.push(['cancel']); return true; },
  };
  const saveProgress = [];
  const saved = await store.saveRevision(host, { documentId: 'doc-1', chunkChars: 5,
    onProgress: value => saveProgress.push(value) });
  const output = new Uint8Array(chunks.reduce((total, bytes) => total + bytes.length, 0));
  let offset = 0;
  for (const bytes of chunks) { output.set(bytes, offset); offset += bytes.length; }
  assert.deepEqual(output, fixture.bytes, 'Save streams the exact pinned revision, including its BOM and CRLF');
  assert.equal(saved.revision, savedRevision);
  assert.equal(saved.result.status, 'saved');
  assert.equal(currentRevisionAfterBegin, savedRevision + 1, 'editing can continue while the prior revision is saved');
  assert.deepEqual(calls[0], ['begin', savedRevision, true, '\r\n']);
  assert.deepEqual(calls.at(-1), ['commit', saved.chunkCount, fixture.bytes.length]);
  assert.equal(calls.some(([kind]) => kind === 'cancel'), false);
  assert.ok(chunks.every((bytes) => bytes.length <= 23), 'host transfer chunks stay bounded');
  assert.equal(saveProgress.at(-1).writtenChars, savedLength,
    'save progress includes the acknowledged final chunk');
  assert.equal(saveProgress.at(-1).writtenBytes, fixture.bytes.length,
    'save byte progress reaches the exact encoded byte count');
  await store.dispose();

  const saveAsFixture = byteSession('prefix assets/mv-12345678-1234-1234-1234-123456789abc.png suffix', 5);
  const saveAsStore = OpenDocumentStore.open(saveAsFixture.session, { pageBytes: 13, cacheBytes: 32 });
  await saveAsStore.ready;
  const streamedText = [];
  const saveAsBytes = [];
  const saveAsCalls = [];
  let saveAsCommitted = false;
  const saveAsHost = {
    async beginSaveAs(request) {
      saveAsCalls.push(['begin-as', request.documentId, request.labels?.save]);
      return { status: 'ready', saveId: 'save-as-1' };
    },
    async writeSaveChunk(id, sequence, bytes) {
      assert.equal(id, 'save-as-1');
      assert.equal(sequence, saveAsBytes.length);
      saveAsBytes.push(bytes.slice());
      return true;
    },
    async commitSave(id, metadata) {
      assert.equal(id, 'save-as-1');
      saveAsCalls.push(['commit', metadata.imageReferences.join(','), metadata.requiredImageReferences.join(',')]);
      saveAsCommitted = true;
      return { status: 'saved' };
    },
    async cancelSave() { saveAsCalls.push(['cancel']); },
  };
  const streamedAs = await saveAsStore.saveRevision(saveAsHost, {
    documentId: 'doc-as', saveAs: true, chunkChars: 7,
    beginMetadata: { labels: { save: 'Save (localized)' } },
    onTextChunk: (text) => streamedText.push(text),
    commitMetadata: () => ({ imageReferences: ['asset.png'], requiredImageReferences: ['asset.png'] }),
  });
  assert.equal(streamedText.join(''), 'prefix assets/mv-12345678-1234-1234-1234-123456789abc.png suffix',
    'the Save As scanner hook receives bounded text fragments without joining the document');
  assert.equal(Buffer.concat(saveAsBytes.map((bytes) => Buffer.from(bytes))).toString('utf8'), streamedText.join(''));
  assert.deepEqual(saveAsCalls[0], ['begin-as', 'doc-as', 'Save (localized)']);
  assert.match(saveAsCalls[1][1], /asset\.png/);
  assert.equal(saveAsCommitted, true);
  assert.equal(streamedAs.result.status, 'saved');
  await saveAsStore.dispose();

  const cancelledSaveAsStore = OpenDocumentStore.open(byteSession('cancel dialog', 4).session, { pageBytes: 8 });
  await cancelledSaveAsStore.ready;
  let cancelledSaveAsWrites = 0;
  const cancelledDialog = await cancelledSaveAsStore.saveRevision({
    async beginSaveAs() { return { status: 'canceled' }; },
    async writeSaveChunk() { cancelledSaveAsWrites += 1; },
    async commitSave() { assert.fail('a canceled dialog must not commit'); },
    async cancelSave() { assert.fail('a canceled dialog has no staging session to cancel'); },
  }, { documentId: 'doc-cancel', saveAs: true });
  assert.equal(cancelledDialog.result.status, 'canceled');
  assert.equal(cancelledSaveAsWrites, 0);
  await cancelledSaveAsStore.dispose();

  const metadataFailureStore = OpenDocumentStore.open(byteSession('metadata failure', 4).session, { pageBytes: 8 });
  await metadataFailureStore.ready;
  let metadataFailureCancelled = 0;
  await assert.rejects(metadataFailureStore.saveRevision({
    async beginSaveAs() { return { status: 'ready', saveId: 'metadata-failure' }; },
    async writeSaveChunk() { return true; },
    async commitSave() { assert.fail('metadata failure must prevent commit'); },
    async cancelSave(id) { assert.equal(id, 'metadata-failure'); metadataFailureCancelled += 1; },
  }, { saveAs: true, commitMetadata() { throw new Error('injected metadata failure'); } }), /injected metadata failure/);
  assert.equal(metadataFailureCancelled, 1, 'metadata failure cancels the staged Save As destination');
  await metadataFailureStore.dispose();

  const cancelledFixture = byteSession('cancel stream '.repeat(12), 8);
  const cancelledStore = OpenDocumentStore.open(cancelledFixture.session, { pageBytes: 16 });
  await cancelledStore.ready;
  let attempts = 0;
  let cancellations = 0;
  await assert.rejects(cancelledStore.saveRevision({
    async beginSave() { return 'save-cancel'; },
    async writeSaveChunk() {
      attempts += 1;
      if (attempts === 2) throw new Error('injected host write failure');
      return true;
    },
    async commitSave() { assert.fail('failed chunk transfer must not commit'); },
    async cancelSave(id) { assert.equal(id, 'save-cancel'); cancellations += 1; return true; },
  }, { chunkChars: 8 }), /injected host write failure/);
  assert.equal(cancellations, 1, 'a failed chunk transfer cancels and cleans up its host staging session');
  assert.equal(await cancelledStore.readTextRange(0, 6), 'cancel', 'save failure leaves the live document usable');
  await cancelledStore.dispose();
}

async function repeatedTypingCoalescesAndSerializes() {
  const fixture = byteSession('', 8);
  const store = OpenDocumentStore.open(fixture.session, { pageBytes: 8, maxRetainedRevisions: 8 });
  await store.ready;
  for (let index = 0; index < 2000; index += 1) {
    const end = store.length;
    await store.replaceRange(end, end, 'x');
  }
  const countNodes = (node) => node ? 1 + countNodes(node.left) + countNodes(node.right) : 0;
  assert.equal(store.length, 2000);
  assert.equal(countNodes(store.roots.get(store.revision)), 1,
    'typing at the caret coalesces into one piece instead of growing a node per keystroke');
  assert.equal(store.roots.size, 8, 'revision roots remain bounded');
  const baseRevision = store.revision;
  const edits = await Promise.allSettled([
    store.replaceRange(0, 0, 'a', { baseRevision }),
    store.replaceRange(0, 0, 'b', { baseRevision }),
  ]);
  assert.equal(edits.filter(({ status }) => status === 'fulfilled').length, 1,
    'simultaneous revision-checked edits cannot overwrite one another');
  assert.equal(edits.filter(({ status }) => status === 'rejected').length, 1);
  await store.dispose();
}

async function deletedInsertBuffersAreReleasedWithTheirRevisions() {
  const fixture = byteSession('', 8);
  const store = OpenDocumentStore.open(fixture.session, { pageBytes: 8, maxRetainedRevisions: 2 });
  await store.ready;
  const insertedText = 'line\n'.repeat(40_000);
  await store.replaceRange(0, 0, insertedText);
  assert.equal(await store.lineToOffset(39_999), insertedText.lastIndexOf('line\n'));
  assert.equal(await store.readTextRange(insertedText.length - 15, insertedText.length), 'line\nline\nline\n');
  const insertedBuffers = new Set();
  const collectBuffers = (node) => {
    if (!node) return;
    if (node.piece.kind === 'inserted') insertedBuffers.add(node.piece.buffer);
    collectBuffers(node.left);
    collectBuffers(node.right);
  };
  collectBuffers(store.roots.get(store.revision));
  assert.ok(insertedBuffers.size > 1, 'large insertions are split into bounded slabs');
  const finalSlab = store.addText.currentSlab;

  await store.replaceRange(0, store.length, '');
  await store.replaceRange(0, 0, 'kept');
  const retainedBuffers = new Set();
  const collectRetainedBuffers = (node) => {
    if (!node) return;
    if (node.piece.kind === 'inserted') retainedBuffers.add(node.piece.buffer);
    collectRetainedBuffers(node.left);
    collectRetainedBuffers(node.right);
  };
  for (const root of store.roots.values()) collectRetainedBuffers(root);
  assert.equal(retainedBuffers.size, 1, 'evicted revisions release deleted insertion slabs instead of pinning all edits');
  assert.ok(retainedBuffers.has(finalSlab), 'the current edit may keep its partially used slab');
  assert.equal(await store.readTextRange(0, store.length), 'kept');
  await store.dispose();
  assert.equal(store.addText.currentSlab, null, 'disposing the document releases the final insertion slab');
}

async function disposeCancelsAndReleasesAnActiveInsertion() {
  const fixture = byteSession('', 8);
  const store = OpenDocumentStore.open(fixture.session, { pageBytes: 8 });
  await store.ready;
  let started;
  const preparing = new Promise((resolve) => { started = resolve; });
  const prepare = store.addText.prepare.bind(store.addText);
  store.addText.prepare = (text, signal) => {
    started();
    return prepare(text, signal);
  };
  const edit = store.replaceRange(0, 0, 'x'.repeat(2 * 1024 * 1024));
  await preparing;
  await store.dispose();
  await assert.rejects(edit, { name: 'AbortError' });
  assert.equal(store.addText.currentSlab, null, 'an aborted in-flight insertion cannot resurrect slabs after disposal');
  assert.equal(store.addText.length, 0);
  assert.equal(fixture.closed, 1);
}

async function shortReadsAndInvalidUtf8() {
  const fixture = byteSession('a\uFFFDz', 4, { shortReads: true });
  const store = OpenDocumentStore.open(fixture.session, { pageBytes: 3, cacheBytes: 32 });
  await store.ready;
  assert.equal(await store.readTextRange(0, store.length), 'a\uFFFDz');
  assert.equal(store.encoding.validUtf8, true);
  await store.dispose();

  const invalidBytes = new Uint8Array([0x61, 0xf0, 0x9f, 0x62, 0x7a]);
  const invalid = {
    byteLength: invalidBytes.length,
    chunkBytes: 2,
    async readRange(offset) { return invalidBytes.slice(offset, offset + 2); },
  };
  const invalidStore = OpenDocumentStore.open(invalid, { pageBytes: 2, cacheBytes: 32 });
  await invalidStore.ready;
  assert.equal(invalidStore.encoding.charset, 'windows-1252');
  assert.equal(await invalidStore.readTextRange(0, invalidStore.length), windows1252(invalidBytes));
  assert.equal(invalidStore.encoding.validUtf8, false);
  assert.equal(invalidStore.canEdit, true, 'invalid UTF-8 can be edited');
  assert.equal(invalidStore.savesInPlace, false, 'invalid UTF-8 is saved as a UTF-8 copy');
  await invalidStore.dispose();

  const multiPageBom = byteSession('\uFEFFA\u{1F600}B\r\nC', 1);
  const tinyPages = OpenDocumentStore.open(multiPageBom.session, { pageBytes: 1, cacheBytes: 0 });
  await tinyPages.ready;
  assert.equal(await tinyPages.readTextRange(0, tinyPages.length), 'A\u{1F600}B\nC',
    'BOM and four-byte UTF-8 sequences survive boundaries spanning multiple byte pages');
  assert.equal(tinyPages.encoding.bom, true);
  assert.equal(tinyPages.encoding.lineEnding, '\r\n');
  await tinyPages.dispose();
}

// Made-up files in each charset read correctly at any page size, also after
// their pages have left the cache, and a saved copy keeps every character.
async function charsetsAreDetectedAndKeptBySaveAs() {
  const text = '# Caf\u00e9 \u201cdegu\u00df\u201d \u2014 \u00a37 \u20ac3\r\n\r\n'
    + '\u201eFu\u00df\u201c, na\u00efve \u0160\u0153\u0178\r\n'.repeat(12) + 'end\r\n';
  const wide = `${text}\u65e5\u672c \u{1F600}\r\n`;
  const utf16 = (value, bigEndian) => {
    const bytes = Buffer.from(`\uFEFF${value}`, 'utf16le');
    return new Uint8Array(bigEndian ? bytes.swap16() : bytes);
  };
  const toWindows1252 = (value) => Uint8Array.from(value, (character) => {
    const byte = WINDOWS_1252.indexOf(character);
    assert.ok(byte >= 0, `${character} is in Windows-1252`);
    return byte;
  });
  const everyByte = Uint8Array.from({ length: 256 }, (_, byte) => byte);
  // A UTF-8 file with a stray byte stays UTF-8; the byte keeps its character.
  const damaged = Uint8Array.from([...Buffer.from('caf\u00e9 \u2014 '), 0x93, ...Buffer.from(' \u65e5\u672c')]);
  const cases = [
    ['utf-8', new TextEncoder().encode(wide), wide, true],
    ['utf-8', new TextEncoder().encode(`\uFEFF${wide}`), wide, true],
    ['utf-16le', utf16(wide, false), wide, false],
    ['utf-16be', utf16(wide, true), wide, false],
    ['utf-16le', utf16('', false), '', false],
    // Without a mark, as cmd /u writes it. It shows in the first page, which
    // must hold two characters.
    ['utf-16le', utf16(wide, false).subarray(2), wide, false, 4],
    ['utf-16be', utf16(wide, true).subarray(2), wide, false, 4],
    ['utf-16le', utf16('a.js\r\nsrc\r\n\u65e5\u672c.txt\r\n', false).subarray(2),
      'a.js\r\nsrc\r\n\u65e5\u672c.txt\r\n', false, 4],
    // A few null characters do not make a file UTF-16.
    ['utf-8', new TextEncoder().encode('one\0 two three four five\r\n'), 'one\0 two three four five\r\n', true],
    ['windows-1252', toWindows1252(text), text, false],
    ['windows-1252', toWindows1252(`${'plain ascii\r\n'.repeat(30)}${text}`), `${'plain ascii\r\n'.repeat(30)}${text}`, false],
    ['windows-1252', toWindows1252('caf\u00e9'), 'caf\u00e9', false],
    ['windows-1252', everyByte, windows1252(everyByte), false],
    ['utf-8', damaged, 'caf\u00e9 \u2014 \u201c \u65e5\u672c', false],
  ];
  for (const [charset, bytes, source, validUtf8, minPageBytes = 1] of cases) {
    const expected = source.replace(/\r\n?/g, '\n');
    for (const pageBytes of charset === 'utf-8' && !validUtf8 ? [64, 256] : [1, 2, 3, 5, 16, 64, 4096]) {
      // A mixed line ending in every byte value is not what this checks.
      if (bytes === everyByte && pageBytes < 16) continue;
      if (pageBytes < minPageBytes) continue;
      const label = `${charset}, ${bytes.length} bytes, pages of ${pageBytes}`;
      const open = () => OpenDocumentStore.open({ byteLength: bytes.length, chunkBytes: 7,
        async readRange(offset) { return bytes.slice(offset, offset + 7); } }, { pageBytes, cacheBytes: 0 });
      const store = open();
      await store.ready;
      assert.equal(store.encoding.charset, charset, label);
      assert.equal(store.encoding.validUtf8, validUtf8, label);
      assert.equal(store.savesInPlace, validUtf8 && !store.encoding.mixedLineEndings, label);
      assert.equal(await store.readTextRange(0, store.length), expected, label);
      let pages = '';
      for await (const page of store.originalTextPages()) pages += page.text;
      assert.equal(pages, expected, label);
      await store.replaceRange(0, 0, '+');
      const written = [];
      await store.writeEncodedRevision(async (chunk) => { written.push(Buffer.from(chunk)); });
      const saved = Buffer.concat(written).toString('utf8');
      const ending = store.encoding.mixedLineEndings ? '\n' : store.encoding.lineEnding;
      const mark = store.savesInPlace && store.encoding.bom ? '\uFEFF' : '';
      assert.equal(saved, `${mark}+${expected.replace(/\n/g, ending)}`, `${label}: the copy keeps every character`);
      await store.dispose();
    }
  }
}

async function deterministicEditFuzz() {
  const fixture = byteSession('seed\ncontent', 5);
  const store = OpenDocumentStore.open(fixture.session, { pageBytes: 7, cacheBytes: 128 });
  await store.ready;
  let oracle = 'seed\ncontent';
  let seed = 0x51a7;
  const random = (max) => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed % max;
  };
  const expectedLineStart = (text, line) => {
    let offset = 0;
    for (let index = 0; index < line; index += 1) {
      const newline = text.indexOf('\n', offset);
      if (newline < 0) return text.length;
      offset = newline + 1;
    }
    return offset;
  };
  for (let step = 0; step < 150; step += 1) {
    const start = random(oracle.length + 1);
    const end = start + random(oracle.length - start + 1);
    const replacement = ['x', '\n', 'ö', 'ab\ncd', ''][random(5)];
    const expected = oracle.slice(0, start) + replacement + oracle.slice(end);
    await store.replaceRange(start, end, replacement);
    oracle = expected;
    assert.equal(await store.readTextRange(0, store.length), oracle, `revision ${step + 1}`);
    const newlineCount = [...oracle.matchAll(/\n/g)].length;
    for (let line = 0; line <= newlineCount + 1; line += 1) {
      assert.equal(await store.lineToOffset(line), expectedLineStart(oracle, line),
        `line start ${line} after revision ${step + 1}`);
    }
    for (let offset = 0; offset <= oracle.length; offset += 1) {
      const line = [...oracle.slice(0, offset).matchAll(/\n/g)].length;
      assert.deepEqual(await store.offsetToLineColumn(offset), {
        line,
        column: offset - expectedLineStart(oracle, line),
      }, `cursor ${offset} after revision ${step + 1}`);
    }
  }
  await store.dispose();
}

async function failedOpenClosesOnce() {
  const fixture = byteSession('will fail', 3, { failAtRead: 2 });
  const store = OpenDocumentStore.open(fixture.session, { pageBytes: 4 });
  await assert.rejects(store.ready, /injected read failure/);
  assert.equal(store.state, 'failed');
  assert.equal(store.pageCount, 0, 'a failed index releases its partial page cache');
  assert.equal(store.cachedPageBytes, 0);
  assert.equal(fixture.closed, 1);
  await store.dispose();
  assert.equal(fixture.closed, 1, 'failure cleanup and later disposal do not close twice');

  let contractClose = 0;
  const unsupported = OpenDocumentStore.open({
    byteLength: 1,
    chunkBytes: 1,
    contentHashAlgorithm: 'unknown-hash',
    async readRange() { return new Uint8Array([0x61]); },
    async closeSession() { contractClose += 1; },
  });
  await assert.rejects(unsupported.ready, /unsupported content hash/);
  assert.equal(contractClose, 1, 'an unsupported session contract still releases its session');
}

async function failedIndexAllocationClosesOnce() {
  const fixture = byteSession('bounded page with an allocation failure', 8);
  const originalFrom = Uint32Array.from;
  Uint32Array.from = () => { throw new RangeError('injected allocation failure'); };
  let store;
  try {
    store = OpenDocumentStore.open(fixture.session, { pageBytes: 8, cacheBytes: 32 });
    await assert.rejects(store.ready, /injected allocation failure/);
  } finally {
    Uint32Array.from = originalFrom;
  }
  assert.equal(store.state, 'failed', 'a catchable index allocation failure settles the store as failed');
  assert.equal(store.pageCount, 0, 'a failed index releases all partially collected page metadata');
  assert.equal(store.cachedPageBytes, 0, 'a failed index releases its decoded cache');
  assert.equal(fixture.closed, 1, 'a failed index closes its native session exactly once');
  await store.dispose();
  assert.equal(fixture.closed, 1, 'disposing after allocation failure does not close the session twice');
}

async function concurrentDisposeAwaitsOneClose() {
  let releaseClose;
  let closeCalls = 0;
  const store = OpenDocumentStore.open({
    byteLength: 0,
    chunkBytes: 8,
    async readRange() { throw new Error('empty files do not read'); },
    async closeSession() {
      closeCalls += 1;
      await new Promise((resolve) => { releaseClose = resolve; });
    },
  });
  await store.ready;
  let firstDone = false;
  let secondDone = false;
  const first = store.dispose().then(() => { firstDone = true; });
  const second = store.dispose().then(() => { secondDone = true; });
  await Promise.resolve();
  assert.equal(closeCalls, 1, 'concurrent disposal calls close the session only once');
  assert.equal(firstDone, false);
  assert.equal(secondDone, false, 'every disposal caller waits for the same close operation');
  releaseClose();
  await Promise.all([first, second]);
  assert.equal(firstDone, true);
  assert.equal(secondDone, true);
}

async function failedRangeEditIsAtomic() {
  const source = 'one line\n'.repeat(100);
  const bytes = new TextEncoder().encode(source);
  let reads = 0;
  let failAt = Infinity;
  const store = OpenDocumentStore.open({
    byteLength: bytes.length,
    chunkBytes: 17,
    async readRange(offset) {
      reads += 1;
      if (reads === failAt) throw new RangeError('injected allocation failure');
      return bytes.slice(offset, offset + 17);
    },
  }, { pageBytes: 32, cacheBytes: 0 });
  await store.ready;
  const beforeRevision = store.revision;
  failAt = reads + 2;
  await assert.rejects(store.replaceRange(2, 6, 'TWO'), /injected allocation failure/);
  assert.equal(store.revision, beforeRevision);
  failAt = Infinity;
  assert.equal(await store.readTextRange(0, source.length), source,
    'a failed page load during edit leaves the published revision unchanged');
  await store.dispose();
}

async function failedInsertRollsBackItsSlabs() {
  const fixture = byteSession('', 8);
  const store = OpenDocumentStore.open(fixture.session, { pageBytes: 8 });
  await store.ready;
  const concat = store._concatRoots;
  store._concatRoots = () => { throw new RangeError('injected allocation failure'); };
  await assert.rejects(store.replaceRange(0, 0, 'x'.repeat(70_000)), /injected allocation failure/);
  assert.equal(store.length, 0);
  assert.equal(store.addText.length, 0);
  assert.equal(store.addText.currentSlab, null, 'unpublished insert slabs are reclaimed after allocation failure');
  store._concatRoots = concat;
  await store.replaceRange(0, 0, 'ok');
  assert.equal(await store.readTextRange(0, store.length), 'ok');
  await store.dispose();
}

async function nativeContentHashContract() {
  const digest = async (previous, bytes) => {
    const input = new Uint8Array(previous.length + bytes.length);
    input.set(previous);
    input.set(bytes, previous.length);
    return new Uint8Array(await crypto.subtle.digest('SHA-256', input));
  };
  const hashBytes = async (bytes) => {
    let hash = new Uint8Array(32);
    if (!bytes.length) hash = await digest(hash, new Uint8Array(0));
    for (let offset = 0; offset < bytes.length; offset += 256 * 1024) {
      hash = await digest(hash, bytes.subarray(offset, offset + 256 * 1024));
    }
    return [...hash].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  };
  const bytes = new Uint8Array(256 * 1024 + 17).fill(0x61);
  let suppliedEncoding;
  let closed = 0;
  const store = OpenDocumentStore.open({
    byteLength: bytes.length,
    chunkBytes: 256 * 1024,
    contentHashAlgorithm: 'sha256-chain-v1',
    async readRange(offset) { return bytes.slice(offset, offset + 256 * 1024); },
    async setDocumentEncoding(encoding) { suppliedEncoding = encoding; return true; },
    async closeSession() { closed += 1; },
  });
  await store.ready;
  assert.equal(suppliedEncoding.contentHash, await hashBytes(bytes));
  assert.equal(suppliedEncoding.validUtf8, true);
  await store.dispose();
  assert.equal(closed, 1);

  let emptyEncoding;
  const empty = OpenDocumentStore.open({
    byteLength: 0,
    chunkBytes: 256 * 1024,
    contentHashAlgorithm: 'sha256-chain-v1',
    async readRange() { throw new Error('empty file should not request bytes'); },
    async setDocumentEncoding(encoding) { emptyEncoding = encoding; return true; },
  });
  await empty.ready;
  assert.equal(emptyEncoding.contentHash, await hashBytes(new Uint8Array(0)));
  await empty.dispose();

  let failedClose = 0;
  const changed = OpenDocumentStore.open({
    byteLength: 3,
    chunkBytes: 256 * 1024,
    contentHashAlgorithm: 'sha256-chain-v1',
    async readRange(offset) { return new Uint8Array([0x61, 0x62, 0x63]).slice(offset); },
    async setDocumentEncoding() { return false; },
    async closeSession() { failedClose += 1; },
  });
  await assert.rejects(changed.ready, /changed while it was being read/);
  assert.equal(failedClose, 1);
}

async function decoderBoundaryFuzz() {
  let seed = 0x2189;
  const random = (max) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return seed % max;
  };
  for (let iteration = 0; iteration < 80; iteration += 1) {
    const bytes = new Uint8Array(random(80));
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = random(256);
    const chunkBytes = random(9) + 1;
    const pageBytes = random(17) + 1;
    const session = {
      byteLength: bytes.length,
      chunkBytes,
      async readRange(offset) { return bytes.slice(offset, offset + chunkBytes); },
    };
    const store = OpenDocumentStore.open(session, { pageBytes, cacheBytes: 0 });
    await store.ready;
    const valid = (() => {
      try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); return true; }
      catch { return false; }
    })();
    const { charset } = store.encoding;
    const decoded = charset === 'windows-1252' ? windows1252(bytes)
      : charset === 'utf-8' ? damagedUtf8(bytes)
        : new TextDecoder(charset, { ignoreBOM: true }).decode(bytes);
    const expected = decoded.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    assert.equal(await store.readTextRange(0, store.length), expected,
      `${charset} decoding remains stable across page boundaries (${iteration})`);
    assert.equal(store.encoding.validUtf8, charset === 'utf-8' && valid);
    await store.dispose();
  }
}

async function failedInsertionStorageCleanupStillClosesSource() {
  const fixture = byteSession('source', 4);
  const inserts = {
    prepare() {}, read() {}, countNewlines() {}, findNthNewline() {},
    async dispose() { throw new Error('injected insertion cleanup failure'); },
  };
  const store = OpenDocumentStore.open(fixture.session, { insertTextBuffer: inserts });
  await store.ready;
  await assert.rejects(store.dispose(), /injected insertion cleanup failure/);
  assert.equal(fixture.closed, 1, 'source handle closes even if insertion storage cleanup fails');
  await store.dispose();
  assert.equal(fixture.closed, 1, 'repeated cleanup does not close the source twice');
}

async function atomicMultiRangeEditsDoNotMaterializeSelection() {
  const text = 'start\n' + 'x'.repeat(2 * 1024 * 1024) + '\nend';
  const fixture = byteSession(text, 4096);
  const store = OpenDocumentStore.open(fixture.session, { pageBytes: 4096, cacheBytes: 0 });
  await store.ready;
  const start = 6;
  const end = text.length - 4;
  const readsBefore = fixture.reads;
  const result = await store.applyEdits([
    { start, end: start, text: '**' }, { start: end, end, text: '**' },
  ], { baseRevision: 0 });
  assert.equal(result.revision, 1);
  assert.equal(result.length, text.length + 4);
  assert.ok(fixture.reads - readsBefore < 20, 'wrapping a large range reads bounded boundary pages, not the selection');
  assert.equal(await store.readTextRange(start, start + 5), '**xxx');
  assert.equal(await store.readTextRange(end + 2, end + 6), '**\ne');
  assert.equal(await store.readTextRange(start, start + 3, { revision: 0 }), 'xxx');
  await assert.rejects(store.applyEdits([{ start: 0, end: 2, text: '' }, { start: 1, end: 3, text: '' }]), /non-overlapping/);
  await assert.rejects(store.applyEdits([{ start: 0, end: 0, text: 'x' }], { baseRevision: 0 }), /changed/);
  const prepare = store.addText.prepare.bind(store.addText);
  let calls = 0;
  const insertionLength = store.addText.length;
  store.addText.prepare = (...args) => {
    if (++calls === 2) throw new Error('injected second insertion failure');
    return prepare(...args);
  };
  await assert.rejects(store.applyEdits([{ start: 0, end: 0, text: 'a' },
    { start: store.length, end: store.length, text: 'b' }]), /injected second insertion failure/);
  assert.equal(store.revision, 1, 'a failed multi-edit transaction publishes no revision');
  assert.equal(store.addText.length, insertionLength, 'failed staged insertions roll back in reverse order');
  store.addText.prepare = prepare;
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(store.applyEdits([{ start: 0, end: 0, text: 'a' }], { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(store.revision, 1);
  const editAbort = new AbortController();
  const beforeAbortLength = store.addText.length;
  store.addText.prepare = async (...args) => {
    const prepared = await prepare(...args);
    editAbort.abort();
    return prepared;
  };
  await assert.rejects(store.replaceRange(0, 0, 'cancelled', { baseRevision: 1, signal: editAbort.signal }),
    { name: 'AbortError' });
  assert.equal(store.revision, 1, 'a cancelled replacement publishes no revision');
  assert.equal(store.addText.length, beforeAbortLength, 'a cancelled replacement rolls back inserted text');
  store.addText.prepare = prepare;
  const mutable = [{ start: 0, end: 0, text: 'B' }];
  const queued = store.applyEdits(mutable, { baseRevision: 1 });
  mutable[0].text = 'changed after submission';
  await queued;
  assert.equal(await store.readTextRange(0, 2), 'Bs', 'queued transactions capture their submitted edits');
  const revisionBeforeStreamFailure = store.revision;
  const beforeStreamFailure = await store.readTextRange(0, 2);
  const lengthBeforeStreamFailure = store.length;
  store.addText.prepareStream = async chunks => {
    let text = '';
    for await (const chunk of chunks) text += chunk;
    return store.addText.prepare(text);
  };
  async function* shortReplacement() { yield 'x'; }
  async function* completeReplacement() { yield 'z'; }
  await assert.rejects(store.applyEditsFromChunks([
    { start: 0, end: 0, textLength: 2, chunks: shortReplacement() },
    { start: store.length, end: store.length, textLength: 1, chunks: completeReplacement() },
  ]), /ended before/);
  assert.equal(store.revision, revisionBeforeStreamFailure, 'a partially staged transaction publishes no revision');
  assert.equal(store.length, lengthBeforeStreamFailure);
  assert.equal(await store.readTextRange(0, 2), beforeStreamFailure, 'a failed streamed transaction leaves the source intact');
  await store.dispose();
}

async function revisionSourceIdentity() {
  const fixture = byteSession('header\n' + 'unchanged tail\n'.repeat(1000), 1024);
  const store = OpenDocumentStore.open(fixture.session);
  try {
    await store.ready;
    const length = store.length;
    const originalIndex = new MarkdownContextIndex(store, 0);
    originalIndex.addPage(0, length, [{ start: 0, end: 6, kind: 'link' }]);
    originalIndex.markComplete();
    const inserted = await store.replaceRange(0, 0, 'new ');
    assert.equal(store.sameSourceRange(0, 0, inserted.revision, 4, length), true);
    assert.equal(store.sameSourceRange(0, 0, inserted.revision, 0, length), false);
    const removed = await store.replaceRange(0, 4, '');
    const reads = fixture.reads;
    assert.equal(store.sameSourceRange(0, 0, removed.revision, 0, length), true);
    const reused = await originalIndex.reuseIdenticalSource(removed.revision);
    assert.equal(reused.query(1).kind, 'link');
    assert.equal(fixture.reads, reads, 'restoring an identical revision reuses the index without reading source');
    const replacement = await store.replaceRange(0, 6, 'header');
    assert.equal(store.sameSourceRange(0, 0, replacement.revision, 0, length), false);
  } finally { await store.dispose(); }
}

async function remoteReadsShareBudgetWithInteractiveEdit() {
  let active = 0;
  let peak = 0;
  let pinCount = 0;
  const pending = [];
  const remote = new RemoteDocumentStore({
    async pin() { pinCount++; return { leaseId: 1 }; },
    async unpin() { pinCount--; },
    read() {
      active++;
      peak = Math.max(peak, active);
      return new Promise(resolve => pending.push(() => { active--; resolve('x'); }));
    },
    async edit() { return { revision: 1, length: 1 }; },
  }, { revision: 0, length: 1 });
  const reads = Array.from({ length: 40 }, () => remote.readTextRange(0, 1, { revision: 0 }));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(peak, 8);
  assert.equal(pinCount, 1);
  await remote.replaceRange(0, 1, 'y');
  assert.equal(remote.revision, 1, 'the edit proceeds while background reads wait');
  while (pending.length || active) {
    while (pending.length) pending.shift()();
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.deepEqual(await Promise.all(reads), Array(40).fill('x'));
  assert.equal(pinCount, 0);
  assert.equal(peak, 8);
}

async function remoteStreamedEditValidatesAndCancels() {
  const chunks = [];
  let cancelled = 0;
  const remote = new RemoteDocumentStore({
    async beginEdit(start, end, length, revision) {
      assert.deepEqual([start, end, length, revision], [1, 2, 130001, 0]);
    },
    async editChunk(chunk) { chunks.push(chunk); },
    async finishEdit() { return { revision: 1, length: 130002 }; },
    async cancelEdit() { cancelled++; },
  }, { revision: 0, length: 2 });
  async function* fullInput() { yield 'x'.repeat(130000); yield 'y'; }
  async function* shortInput() { yield 'short'; }
  await remote.replaceRangeFromChunks(1, 2, fullInput(), 130001);
  assert.equal(chunks.join(''), 'x'.repeat(130000) + 'y');
  assert.ok(chunks.every(chunk => chunk.length <= 65536));
  remote.revision = 0;
  await assert.rejects(remote.replaceRangeFromChunks(1, 2, shortInput(), 130001), /Incomplete/);
  assert.equal(cancelled, 1);
  const controller = new AbortController();
  async function* cancelledInput() {
    yield 'first';
    controller.abort();
    yield 'later';
  }
  await assert.rejects(remote.replaceRangeFromChunks(1, 2, cancelledInput(), 130001,
    { signal: controller.signal }));
  assert.equal(cancelled, 2);
  assert.equal(remote.revision, 0);
}

async function encodedSaveChunksFitTheNativeWireBudget() {
  const source = '漢😀\n'.repeat(60_000);
  const local = OpenDocumentStore.open(byteSession(source, 256 * 1024).session);
  await local.ready;
  let pins = 0;
  const remote = new RemoteDocumentStore({
    async pin() { return { leaseId: ++pins }; },
    async unpin() { pins -= 1; },
    read: (start, end, revision) => local.readTextRange(start, end, { revision }),
  }, { revision: local.revision, length: local.length, encoding: local.encoding });
  const expected = Buffer.from('\ufeff' + source.replace(/\n/g, '\r\n'), 'utf8');
  try {
    for (const store of [local, remote]) {
      const chunks = [];
      const progress = [];
      let committed;
      const host = {
        async beginSave() { return { status: 'ready', saveId: 'bounded-encoding' }; },
        async writeSaveChunk(_id, sequence, bytes) {
          assert.equal(sequence, chunks.length);
          assert.ok(bytes.byteLength <= 256 * 1024, 'one transfer fits the WebView2 receiver');
          chunks.push(Buffer.from(bytes));
        },
        async commitSave(_id, metadata) { committed = metadata; return { status: 'saved' }; },
        async cancelSave() { assert.fail('the host can accept the complete output'); },
      };
      const result = await store.saveRevision(host, { chunkChars: source.length, bom: true, lineEnding: '\r\n',
        onProgress: current => progress.push(current) });
      assert.ok(chunks.length > 1, 'encoding expands a single requested source block past the wire limit');
      assert.deepEqual(Buffer.concat(chunks), expected);
      assert.equal(committed.writtenBytes, expected.length);
      assert.equal(result.writtenChars, source.length);
      assert.equal(progress.at(-1).writtenChars, source.length);
      assert.equal(progress.at(-1).writtenBytes, expected.length);
    }
    assert.equal(pins, 0);
  } finally { await local.dispose(); }
}

(async () => {
  const checks = [
    basicUnicodeAndLineEndings, concurrentConsumersShareHostRead, cancelledQueuedReadDoesNotReachHost,
    indexingHonorsPageConsumerBackpressure,
    streamedSavedIndexMatchesFreshIndex,
    saveBuildsIndexFromAcceptedBytes, saveCopiesUnchangedPagesFromTheOpenFile,
    streamedDocumentContextDetection, boundedDocumentContextProbe,
    rangeAndCacheBounds, ownedReadsAreFreed, revisionedEditsAndLineIndex, revisionCheckoutSupportsUndoRedoAndBranches,
    printRetainsItsDocumentRevision,
    streamingSaveKeepsItsSnapshot, streamedSaveCanBeCancelled,
    encodedStreamingSavePreservesSafeEncoding, saveRevisionStreamsPinnedBytesWithBackpressure,
    encodedSaveChunksFitTheNativeWireBudget, remoteStreamedEditValidatesAndCancels,
    remoteReadsShareBudgetWithInteractiveEdit,
    repeatedTypingCoalescesAndSerializes,
    deletedInsertBuffersAreReleasedWithTheirRevisions,
    disposeCancelsAndReleasesAnActiveInsertion,
    shortReadsAndInvalidUtf8, charsetsAreDetectedAndKeptBySaveAs, codePagesAreReadAndChosen, deterministicEditFuzz, failedOpenClosesOnce,
    failedIndexAllocationClosesOnce,
    concurrentDisposeAwaitsOneClose, failedRangeEditIsAtomic, failedInsertRollsBackItsSlabs,
    nativeContentHashContract, decoderBoundaryFuzz, failedInsertionStorageCleanupStillClosesSource,
    atomicMultiRangeEditsDoNotMaterializeSelection, revisionSourceIdentity,
  ];
  for (const check of checks) {
    const started = Date.now();
    await check();
    if (process.env.MV_QA_TIMING) process.stdout.write(`${check.name}: ${Date.now() - started} ms\n`);
  }
  process.stdout.write('OpenDocumentStore checks passed.\n');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
