'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { startDocumentOwner } = require('../../src/electron/document-owner-client.cjs');
const { RemoteDocumentStore } = require('../../src/web/remote-document-store.js');
const { PagedSourceEditor } = require('../../src/web/paged-source-editor.js');

async function main() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mv-owner-'));
  const source = path.join(dir, 'document.md');
  const journal = path.join(dir, 'draft');
  await fs.writeFile(source, 'original\n');
  let owner = startDocumentOwner();
  try {
    const opened = await owner.request('open', { source, journal, create: true });
    assert.equal(opened.length, 9);
    const lease = await owner.request('retain', { revision: 0 });
    await owner.request('edit', { start: 0, end: 0, text: 'draft ', revision: 0 });
    assert.equal(await owner.request('read', { start: 0, end: 15, revision: 1 }), 'draft original\n');
    await owner.request('checkout', { target: 0, revision: 1 });
    await owner.request('checkout', { target: 1, revision: 0 });
    await owner.request('release', { leaseId: lease.leaseId });
    await owner.close();
    owner = startDocumentOwner();
    const recovered = await owner.request('open', { source, journal, create: false });
    assert.equal(recovered.revision, 1);
    assert.equal(await owner.request('read', { start: 0, end: 15, revision: 1 }), 'draft original\n');
    const store = new RemoteDocumentStore({
      retain: revision => owner.request('retain', { revision }),
      release: leaseId => owner.request('release', { leaseId }),
      pin: revision => owner.request('pin', { revision }),
      unpin: leaseId => owner.request('unpin', { leaseId }),
      read: (start, end, revision) => owner.request('read', { start, end, revision }),
      edit: (start, end, text, revision) => owner.request('edit', { start, end, text, revision }),
      applyEdits: (edits, revision) => owner.request('apply-edits', { edits, revision }),
      beginEdit: (start, end, length, revision) => owner.request('begin-edit', { start, end, length, revision }),
      beginMultiEdit: (edits, revision) => owner.request('begin-multi-edit', { edits, revision }),
      editChunk: text => owner.request('edit-chunk', { text }),
      finishEdit: () => owner.request('finish-edit'),
      cancelEdit: () => owner.request('cancel-edit'),
      checkout: (target, revision) => owner.request('checkout', { target, revision }),
      lineToOffset: (line, revision) => owner.request('line-to-offset', { line, revision }),
      offsetToLineColumn: (offset, revision) => owner.request('offset-to-line-column', { offset, revision }),
    }, recovered);
    const beforeReadLease = (await fs.stat(journal)).size;
    const releaseReadLease = await store.retainRevision();
    assert.equal(await store.readTextRange(0, 5), 'draft');
    releaseReadLease();
    await owner.request('status');
    assert.equal((await fs.stat(journal)).size, beforeReadLease,
      'ordinary reading leases must not grow the durable edit journal');
    const releaseHistoryLease = await store.retainHistoryRevision();
    assert.ok((await fs.stat(journal)).size > beforeReadLease,
      'undo history leases remain durable');
    releaseHistoryLease();
    const editor = new PagedSourceEditor(store);
    assert.deepEqual(await store.offsetToLineColumn(7), { line: 0, column: 7 });
    assert.equal(await store.lineToOffset(1), 15);
    await editor.open(0);
    await editor.applyInput('changed draft original\n');
    assert.equal(store.revision, 2);
    await editor.undo(0);
    assert.equal(editor.text, 'draft original\n');
    await editor.redo(0);
    assert.equal(editor.text, 'changed draft original\n');
    await editor.dispose();
    const largeText = 'A'.repeat(300_000) + '😀';
    await store.replaceRange(0, store.length, largeText);
    assert.equal(store.length, largeText.length);
    assert.equal(await store.readTextRange(store.length - 4, store.length), 'AA😀');
    await owner.request('begin-edit', { start: 0, end: 0, length: 100_000, revision: store.revision });
    await owner.request('edit-chunk', { text: 'B'.repeat(10_000) });
    await owner.request('cancel-edit');
    const unchanged = await owner.request('status');
    assert.equal(unchanged.revision, store.revision);
    assert.equal(unchanged.length, largeText.length);
    const savedChunks = [];
    const host = {
      async beginSave() { return { status: 'ready', saveId: 'test' }; },
      async writeSaveChunk(_id, _sequence, bytes) { savedChunks.push(Buffer.from(bytes)); },
      async commitSave() { return { status: 'saved' }; },
      async cancelSave() { throw new Error('Unexpected save cancellation'); },
    };
    const saved = await store.saveRevision(host, { bom: true, lineEnding: '\r\n', chunkChars: 300_001 });
    assert.equal(saved.result.status, 'saved');
    assert.deepEqual(Buffer.concat(savedChunks), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(largeText)]));
    const multi = await store.applyEdits([
      { start: 0, end: 0, text: '**' + 'Z'.repeat(4 * 1024 * 1024) },
      { start: store.length, end: store.length, text: '**' },
    ]);
    assert.equal(multi.length, largeText.length + 4 + 4 * 1024 * 1024);
    const multiRevision = multi.revision;
    const preservedHistory = await store.retainHistoryRevision(multiRevision);
    await store.replaceRange(0, 0, 'Q');
    const newerRevision = store.revision;
    await owner.close();
    owner = startDocumentOwner();
    const reopened = await owner.request('open', { source, journal, create: false });
    assert.equal(reopened.revision, newerRevision);
    await owner.request('checkout', { target: multiRevision, revision: newerRevision });
    preservedHistory();
    assert.equal(await owner.request('read', { start: 0, end: 2, revision: multiRevision }), '**');
    assert.equal(await owner.request('read', { start: multi.length - 2, end: multi.length, revision: multiRevision }), '**');
    await owner.request('begin-multi-edit', { revision: multiRevision, edits: [
      { start: 0, end: 0, textLength: 100_000 },
      { start: multi.length, end: multi.length, textLength: 1 },
    ] });
    await owner.request('edit-chunk', { text: 'partial' });
    await owner.request('cancel-edit');
    const afterCancelledMulti = await owner.request('status');
    assert.equal(afterCancelledMulti.revision, multiRevision, 'cancelled multi-range edits publish no partial revision');
    assert.equal(afterCancelledMulti.length, multi.length);
  } finally {
    await owner.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
  console.log('Document owner process checks passed.');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
