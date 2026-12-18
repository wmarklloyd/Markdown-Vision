'use strict';
// DocumentCore: one API for text and host sessions, leased revisions, edits,
// UI state and the memory governor.
const assert = require('node:assert/strict');
const path = require('node:path');

global.MarkdownVisionOpenDocumentStore = require(path.join(__dirname, '../../src/web/open-document-store.js'));
const { DocumentCore, UiState, Governor, createTextSession } = require(path.join(__dirname, '../../src/web/document-core.js'));

async function collect(iterator) {
  let text = '';
  for await (const chunk of iterator) text += chunk;
  return text;
}

async function sameCallsForTextAndSessions() {
  const text = '# Title\r\n\r\nA line with 😀 emoji.\r\nLast line';
  const fromText = await DocumentCore.open(text).ready;
  const fromSession = await DocumentCore.open(createTextSession(text, { chunkBytes: 5 })).ready;
  for (const doc of [fromText, fromSession]) {
    const rev = doc.current();
    assert.equal(rev.length, doc.length);
    const whole = await rev.read();
    assert.equal(whole.includes('\r'), false, 'line endings are normalized in source offsets');
    assert.equal(await collect(rev.iterate(0, rev.length, { chunkChars: 3 })), whole);
    const emoji = whole.indexOf('😀');
    assert.equal(await rev.read(emoji, emoji + 2), '😀');
    assert.equal(await rev.lineAt(whole.indexOf('Last')), 3);
    assert.equal(await rev.offsetAt(3), whole.indexOf('Last'));
    rev.release();
    assert.throws(() => rev.read(0, 1), /released/);
    await doc.dispose();
    assert.throws(() => doc.current(), /closed/);
  }
}

async function editsMakeNewRevisionsAndOldLeasesStayReadable() {
  const doc = await DocumentCore.open('alpha beta gamma').ready;
  const before = doc.current();
  const events = [];
  doc.on('revision', (event) => events.push(event));
  const result = await doc.apply([{ start: 0, end: 5, text: 'ALPHA' }, { start: 11, end: 16, text: 'G' }],
    { label: 'Two edits' });
  assert.equal(events.length, 1);
  assert.equal(events[0].label, 'Two edits');
  assert.equal(result.revision, doc.revisionId);
  const after = doc.current();
  assert.equal(await after.read(), 'ALPHA beta G');
  assert.equal(await before.read(), 'alpha beta gamma', 'a leased revision keeps its text');
  before.release();
  after.release();
  await doc.dispose();
}

async function saveStreamsThroughTheHostContract() {
  const doc = await DocumentCore.open('line one\nline two\n').ready;
  await doc.apply([{ start: 0, end: 4, text: 'LINE' }]);
  const chunks = [];
  let committed = 0;
  const host = {
    async beginSaveAs() { return { status: 'ready', saveId: 'save-as-1' }; },
    async writeSaveChunk(saveId, sequence, bytes) {
      assert.equal(saveId, 'save-as-1');
      assert.equal(sequence, chunks.length);
      chunks.push(Buffer.from(bytes));
      return { status: 'written' };
    },
    async commitSave() { committed += 1; return { status: 'saved' }; },
    async cancelSave() { throw new Error('save was cancelled'); },
  };
  const saved = [];
  doc.on('saved', (result) => saved.push(result));
  await doc.save({ host, as: true });
  assert.equal(committed, 1);
  assert.equal(saved.length, 1);
  assert.equal(Buffer.concat(chunks).toString('utf8'), 'LINE one\nline two\n');
  await doc.dispose();
}

function uiStateIsSparseAndKeyedByOffset() {
  const state = new UiState();
  assert.equal(state.size, 0);
  state.set(1024, 'reader-page', { openDetails: [2] });
  state.set(1024, 'other', 1);
  state.set('footer:1', 'reader-page', { revealedSpoilers: [0] });
  assert.equal(state.size, 3);
  assert.deepEqual(state.get(1024, 'reader-page'), { openDetails: [2] });
  state.set(2048, 'reader-page', { openDetails: [0] });
  state.deleteKey('reader-page');
  assert.equal(state.get(2048, 'reader-page'), undefined);
  assert.equal(state.get(1024, 'other'), 1);
  state.set(1024, 'reader-page', { openDetails: [2] });
  state.set(1024, 'reader-page', null);
  assert.equal(state.get(1024, 'reader-page'), undefined);
  assert.equal(state.get('footer:1', 'reader-page'), undefined, 'deleteKey covers every offset');
  assert.equal(state.size, 1);
  state.clear();
  assert.equal(state.size, 0);
}

function governorSharesOneBudget() {
  const governor = new Governor({ residentBytes: 1000 });
  const unregister = governor.register('reader', { usage: () => 300, limitShare: 3 });
  governor.register('editor', { usage: () => 100, limitShare: 1 });
  assert.equal(governor.limitFor('reader'), 750);
  assert.equal(governor.limitFor('editor'), 250);
  assert.deepEqual(governor.usage(), { total: 400, budget: 1000, consumers: { reader: 300, editor: 100 } });
  unregister();
  assert.equal(governor.limitFor('editor'), 1000);
}

// The Reader adopts stores that a host adapter opened, some already open and
// without a ready promise.
async function adoptsAnAlreadyOpenStore() {
  const store = { length: 5, revision: 0, readTextRange: async (start, end) => 'hello'.slice(start, end) };
  const core = DocumentCore.fromStore(store);
  assert.equal(await core.ready, core);
  assert.equal(core.length, 5);
  assert.throws(() => DocumentCore.fromStore({}), TypeError);
}

(async () => {
  await sameCallsForTextAndSessions();
  await adoptsAnAlreadyOpenStore();
  await editsMakeNewRevisionsAndOldLeasesStayReadable();
  await saveStreamsThroughTheHostContract();
  uiStateIsSparseAndKeyedByOffset();
  governorSharesOneBudget();
  console.log('DocumentCore tests passed.');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
