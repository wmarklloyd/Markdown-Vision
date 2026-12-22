'use strict';

const assert = require('node:assert/strict');
const { OpenDocumentStore } = require('../../src/web/open-document-store.js');
const { FileInsertBuffer } = require('../../src/electron/document-insert-buffer.cjs');

async function main() {
  const inserts = await FileInsertBuffer.create();
  const store = OpenDocumentStore.open({ byteLength: 0, chunkBytes: 4096, async readRange() { return new Uint8Array(); } },
    { insertTextBuffer: inserts, maxRetainedRevisions: 2 });
  try {
    await store.ready;
    await store.replaceRange(0, 0, 'AAAA');
    const release = store.retainRevision(1);
    await store.replaceRange(0, 4, 'BBBB');
    await store.replaceRange(0, 4, 'CCCC');
    store.releaseRevision(2);
    const before = inserts.endBytes;
    const collected = await store.collectUnusedInsertText();
    assert.equal(collected.complete, true);
    assert.ok(collected.removed >= 1, 'unreachable insertion slabs are reclaimed');
    assert.equal(await store.readTextRange(0, 4, { revision: 1 }), 'AAAA', 'a retained revision remains readable');
    await store.replaceRange(0, 4, 'DDDD');
    assert.equal(inserts.endBytes, before, 'later insertions reuse reclaimed file space');
    assert.equal(await store.readTextRange(0, 4, { revision: 1 }), 'AAAA');
    assert.equal(await store.readTextRange(0, 4), 'DDDD');
    release();
    let unblock;
    let reportStarted;
    const started = new Promise(resolve => { reportStarted = resolve; });
    const proceed = new Promise(resolve => { unblock = resolve; });
    const read = inserts.read.bind(inserts);
    let holdFirstRead = true;
    inserts.read = async (...args) => {
      if (holdFirstRead) { holdFirstRead = false; reportStarted(); await proceed; }
      return read(...args);
    };
    const reading = store.readTextRange(0, 4, { revision: store.revision });
    await started;
    const readingRevision = store.revision;
    await store.replaceRange(4, 4, 'E');
    store.releaseRevision(readingRevision);
    await store.collectUnusedInsertText();
    unblock();
    assert.equal(await reading, 'DDDD', 'a concurrent read retains its revision during collection');
    inserts.read = read;
  } finally { await store.dispose(); }
  console.log('File-backed insertion storage checks passed.');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
