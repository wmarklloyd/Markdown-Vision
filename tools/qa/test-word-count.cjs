'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const web = path.join(__dirname, '../../src/web');
const { DocumentWordCount, WordStream, SEGMENT_LATER, readStats, countedLength } = require(path.join(web, 'word-count.js'));
const { OpenDocumentStore } = require(path.join(web, 'open-document-store.js'));
const { createTextSession } = require(path.join(web, 'document-core.js'));
const segmenter = new Intl.Segmenter('ja', { granularity: 'word' });

function expected(text) {
  let count = 0;
  for (const [run] of text.matchAll(/\S+/g)) {
    if (!/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u.test(run)) count += 1;
    else for (const part of segmenter.segment(run)) if (part.isWordLike) count += 1;
  }
  return count;
}
const open = (text) => OpenDocumentStore.open(createTextSession(text));
async function totals(counter) { counter.start(); await counter.settled(); return counter.totals; }

async function countsWholeDocument() {
  for (const text of ['', ' ', 'one', 'one two\n\tthree ', '日本語の文章 and English\n', 'word '.repeat(50_000)]) {
    const counter = new DocumentWordCount(open(text), { segmenter });
    assert.deepEqual(await totals(counter), { count: expected(text), approximate: false }, JSON.stringify(text.slice(0, 40)));
  }
  // A run longer than a chunk is one word; in scripts that need a dictionary
  // the count is approximate.
  assert.deepEqual(await totals(new DocumentWordCount(open(`a ${'x'.repeat(200_000)} b`), { segmenter })),
    { count: 3, approximate: false });
  assert.deepEqual(await totals(new DocumentWordCount(open('漢'.repeat(200_000)), { segmenter })), { count: 1, approximate: true });
  assert.deepEqual(await totals(new DocumentWordCount(open('你好世界 example'))), { count: 2, approximate: true },
    'without a word segmenter the count is approximate');
}

// Text counted as it streams in, in pieces of any size, gives the count the
// store's own pass gives; edits then read only the chunks they touch.
async function streamedCountsSeedTheDocument() {
  const samples = ['', ' ', 'one', 'a'.repeat(5000), '漢'.repeat(3000), `x ${'日本語の文章 and words\n'.repeat(900)}`, 'one two\tthree\n'.repeat(700)];
  for (const text of samples) {
    for (const piece of [1, 7, 333, 1024, 1025, 9000]) {
      const stream = new WordStream({ segmenter, chunkChars: 1024 });
      for (let offset = 0; offset < text.length; offset += piece) stream.push(text.slice(offset, offset + piece));
      const chunks = stream.finish();
      assert.equal(countedLength(chunks), text.length);
      const store = open(text);
      const direct = new DocumentWordCount(store, { segmenter, chunkChars: 1024 });
      const wanted = await totals(direct);
      const read = store.readTextRange.bind(store);
      let chars = 0;
      store.readTextRange = (start, end, options) => { chars += end - start; return read(start, end, options); };
      const counter = new DocumentWordCount(store, { segmenter, chunkChars: 1024, counted: { revision: store.revision, chunks } });
      assert.deepEqual(await totals(counter), wanted, `${text.length} characters in pieces of ${piece}`);
      assert.equal(chars, 0, 'counted text is not read again');
      assert.deepEqual(counter.chunks, direct.chunks, 'the same chunks');
      const previousRevision = store.revision;
      const at = text.length >> 1;
      const { revision } = await store.applyEdits([{ start: at, end: at, text: ' new words ' }]);
      counter.edit({ previousRevision, revision, start: at, removedLength: 0, insertedLength: 11 });
      await counter.settled();
      assert.ok(chars <= 4096, `an edit read ${chars} characters`);
      const recounted = await totals(new DocumentWordCount(store, { segmenter, chunkChars: 1024 }));
      assert.equal(counter.totals.approximate, recounted.approximate);
      // An approximate count depends on where the chunks fall.
      if (!recounted.approximate) assert.equal(counter.totals.count, recounted.count);
    }
  }
}

// Undo and Redo move between revisions; only the chunks of the edits between
// them are read again, also when the last count had not finished.
async function checkoutsRetraceEdits() {
  let seed = 11;
  const random = (limit) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % limit; };
  let text = 'some plain words and 日本語の文章 here\n'.repeat(3000);
  const store = open(text);
  const read = store.readTextRange.bind(store);
  let chars = 0;
  store.readTextRange = (start, end, options) => { chars += end - start; return read(start, end, options); };
  const counter = new DocumentWordCount(store, { segmenter, chunkChars: 1024 });
  await totals(counter);
  const texts = new Map([[store.revision, text]]);
  const releases = [store.retainRevision(store.revision)];
  for (let round = 0; round < 300; round += 1) {
    chars = 0;
    if (round % 3 === 2) {
      const revisions = [...texts.keys()];
      const revision = revisions[random(revisions.length)];
      await store.checkoutRevision(revision);
      counter.checkout(revision);
      text = texts.get(revision);
    } else {
      const start = random(text.length);
      const end = Math.min(text.length, start + random(30));
      const inserted = ['new words ', 'x', '\n', ' 日本語 '][random(4)];
      const previousRevision = store.revision;
      const { revision } = await store.applyEdits([{ start, end, text: inserted }]);
      text = text.slice(0, start) + inserted + text.slice(end);
      texts.set(revision, text);
      releases.push(store.retainRevision(revision));
      counter.edit({ previousRevision, revision, start, removedLength: end - start, insertedLength: inserted.length });
      assert.ok(chars <= 8192, `round ${round} read ${chars} characters again`);
    }
    if (round % 4) {
      await counter.settled();
      assert.deepEqual(counter.totals, { count: expected(text), approximate: false }, `round ${round}`);
    }
  }
  // One step back after a settled count reads a chunk or two.
  await counter.settled();
  const before = store.revision;
  const { revision } = await store.applyEdits([{ start: 500, end: 500, text: 'undone words ' }]);
  counter.edit({ previousRevision: before, revision, start: 500, removedLength: 0, insertedLength: 13 });
  await counter.settled();
  chars = 0;
  await store.checkoutRevision(before);
  counter.checkout(before);
  await counter.settled();
  assert.equal(counter.totals.count, expected(text));
  assert.ok(chars <= 8192, `Undo read ${chars} characters`);
  for (const release of releases) release?.();
}

// The scan leaves chunks that need a segmenter to the page, which reads only
// those again.
async function segmentingIsLeftToThePage() {
  const text = `${'日本語の文章 and words\n'.repeat(400)}${'plain words only\n'.repeat(400)}`;
  const stream = new WordStream({ segmenter: SEGMENT_LATER, chunkChars: 1024 });
  stream.push(text);
  const chunks = stream.finish();
  assert.equal(countedLength(chunks), text.length);
  const store = open(text);
  const counter = new DocumentWordCount(store, { segmenter, chunkChars: 1024, counted: { revision: store.revision, chunks } });
  assert.equal(counter.totals, null, 'the count is not complete yet');
  const before = readStats.chars;
  assert.deepEqual(await totals(counter), { count: expected(text), approximate: false });
  const read = readStats.chars - before;
  assert.ok(read > 0 && read < text.length * 0.65, `the plain chunks are not read again (${read} of ${text.length})`);
}

async function editsRecountOnlyTheirChunks() {
  let seed = 7;
  const random = (limit) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % limit; };
  const words = ['alpha', 'b', ' ', '  ', '\n', '日本語の文章', 'x'.repeat(300), '\t', '.', 'two words'];
  let text = Array.from({ length: 3000 }, () => words[random(words.length)]).join('');
  const store = open(text);
  const read = store.readTextRange.bind(store);
  let chars = 0;
  store.readTextRange = (start, end, options) => { chars += end - start; return read(start, end, options); };
  const counter = new DocumentWordCount(store, { segmenter, chunkChars: 1024 });
  assert.equal((await totals(counter)).count, expected(text));
  for (let round = 0; round < 400; round += 1) {
    const start = random(text.length + 1);
    const end = Math.min(text.length, start + random(round % 10 ? 12 : 4000));
    const inserted = random(3) ? words[random(words.length)] : '';
    if (start === end && !inserted) continue;
    const previousRevision = store.revision;
    const { revision } = await store.applyEdits([{ start, end, text: inserted }]);
    text = text.slice(0, start) + inserted + text.slice(end);
    chars = 0;
    counter.edit({ previousRevision, revision, start, removedLength: end - start, insertedLength: inserted.length });
    if (round % 3) { // some edits arrive while the last one is still counted
      await counter.settled();
      assert.equal(counter.totals.count, expected(text), `round ${round}`);
      assert.ok(chars <= (end - start) + 16 * 1024, `round ${round} read ${chars} characters again`);
    }
  }
  await counter.settled();
  assert.equal(counter.totals.count, expected(text));
  // Saved and reopened: the counts still hold.
  const saved = open(text);
  saved.readTextRange = () => { throw new Error('A saved document must not be counted again'); };
  counter.rebind(saved, store.revision);
  await counter.settled();
  assert.equal(counter.totals.count, expected(text));
}

// A save closes the file a count is reading from before the saved store takes
// its place: the count goes on there, whichever comes first.
async function survivesASaveWhileReading() {
  const text = 'several words in a line\n'.repeat(40_000);
  const { error } = console;
  console.error = () => {};
  try {
    for (const failsFirst of [true, false]) {
      const store = open(text);
      let fail;
      let reading;
      const read = new Promise((resolve) => { reading = resolve; });
      store.readTextRange = () => new Promise((resolve, reject) => { fail = () => reject(new Error('closed')); reading(); });
      const counter = new DocumentWordCount(store, {});
      counter.start();
      await read;
      if (failsFirst) { fail(); await counter.settled(); }
      counter.rebind(open(text), store.revision);
      if (!failsFirst) fail();
      await counter.settled();
      assert.equal(counter.totals?.count, 200_000);
    }
  } finally { console.error = error; }
}

async function pausesAndResumes() {
  const text = 'word '.repeat(400_000);
  let changes = 0;
  const counter = new DocumentWordCount(open(text), { onChange: () => { changes += 1; } });
  counter.start();
  counter.pause();
  await counter.settled();
  assert.equal(counter.totals, null, 'a paused count reports nothing');
  assert.equal(changes, 0);
  assert.equal((await totals(counter)).count, 400_000);
  assert.equal(changes, 1);
}

(async () => {
  await countsWholeDocument();
  await streamedCountsSeedTheDocument();
  await segmentingIsLeftToThePage();
  await checkoutsRetraceEdits();
  await editsRecountOnlyTheirChunks();
  await survivesASaveWhileReading();
  await pausesAndResumes();
  console.log('The document word count matches a full count after every edit.');
})().catch((error) => { console.error(error); process.exitCode = 1; });
