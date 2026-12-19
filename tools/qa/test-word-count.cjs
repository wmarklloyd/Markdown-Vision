'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const web = path.join(__dirname, '../../src/web');
const { DocumentWordCount } = require(path.join(web, 'word-count.js'));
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
  await editsRecountOnlyTheirChunks();
  await pausesAndResumes();
  console.log('The document word count matches a full count after every edit.');
})().catch((error) => { console.error(error); process.exitCode = 1; });
