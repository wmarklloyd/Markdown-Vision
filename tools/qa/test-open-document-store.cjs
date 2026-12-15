'use strict';

const assert = require('node:assert/strict');
const { OpenDocumentStore, DocumentContextProbe } = require('../../src/web/open-document-store.js');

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
  assert.equal(store.canEdit, false, 'mixed line endings remain readable but are not editable in paged mode');
  assert.ok(pages.some(({ text }) => text.includes('😀') || text === '😀'), 'the callback surfaces decoded pages');
  assert.ok(fixture.reads > store.pageCount, 'small host reads are aggregated into bounded pages');
  await store.dispose();
  assert.equal(fixture.closed, 1);
}

async function streamedDocumentContextDetection() {
  const plain = byteSession('x'.repeat(64), 8);
  const plainStore = OpenDocumentStore.open(plain.session, { pageBytes: 16, cacheBytes: 32 });
  await plainStore.ready;
  assert.equal(plainStore.canEdit, true);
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
}

async function boundedDocumentContextProbe() {
  const reference = new DocumentContextProbe();
  const source = `plain text\n[${'r'.repeat(999)}]: https://example.test`;
  for (let offset = 0; offset < source.length; offset += 37) {
    reference.append(source.slice(offset, offset + 37));
  }
  assert.equal(reference.needsDocumentContext, true,
    'a maximum length reference label is detected across small read boundaries');
  assert.ok(reference.tail.length <= 1024, 'the context probe retains only a bounded overlap');

  const anchor = new DocumentContextProbe();
  for (const part of ['ordinary [link](https://example.test)\n', 'then ](  <#local-section)']) {
    anchor.append(part);
  }
  assert.equal(anchor.needsDocumentContext, true, 'split local anchors are detected');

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
  await assert.rejects(store.readTextRange(0, original.length, { revision: saveRevision }), /no longer available/,
    'old snapshots are evicted after the bounded retention window');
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
  assert.equal(invalidStore.length, 4);
  assert.equal(await invalidStore.readTextRange(0, invalidStore.length), new TextDecoder().decode(invalidBytes));
  assert.equal(invalidStore.encoding.validUtf8, false);
  assert.equal(invalidStore.canEdit, false, 'invalid UTF-8 stays readable but does not expose unsafe editing');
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
    seed = (seed * 1103515245 + 12345) >>> 0;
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
    const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
    const expected = decoder.decode(bytes).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    assert.equal(await store.readTextRange(0, store.length), expected,
      `UTF-8 decoding remains stable across page boundaries (${iteration})`);
    assert.equal(store.encoding.validUtf8, (() => {
      try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); return true; }
      catch { return false; }
    })());
    await store.dispose();
  }
}

(async () => {
  const checks = [
    basicUnicodeAndLineEndings, streamedDocumentContextDetection, boundedDocumentContextProbe,
    rangeAndCacheBounds, revisionedEditsAndLineIndex, revisionCheckoutSupportsUndoRedoAndBranches,
    streamingSaveKeepsItsSnapshot, streamedSaveCanBeCancelled,
    encodedStreamingSavePreservesSafeEncoding, saveRevisionStreamsPinnedBytesWithBackpressure,
    repeatedTypingCoalescesAndSerializes,
    deletedInsertBuffersAreReleasedWithTheirRevisions,
    disposeCancelsAndReleasesAnActiveInsertion,
    shortReadsAndInvalidUtf8, deterministicEditFuzz, failedOpenClosesOnce,
    failedIndexAllocationClosesOnce,
    concurrentDisposeAwaitsOneClose, failedRangeEditIsAtomic, failedInsertRollsBackItsSlabs,
    nativeContentHashContract, decoderBoundaryFuzz,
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
