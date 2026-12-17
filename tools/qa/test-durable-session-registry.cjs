'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createDurableSessionRegistry } = require('../../src/electron/durable-session-registry.cjs');
const { startDocumentOwner } = require('../../src/electron/document-owner-client.cjs');
const { openSession } = require('../../src/electron/durable-document-session.cjs');

async function main() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mv-registry-'));
  const source = path.join(directory, 'document.md');
  const journals = path.join(directory, 'sessions');
  await fs.writeFile(source, 'original\n');
  let latestOwner;
  let reportOwnerFailure;
  const ownerFailed = new Promise(resolve => { reportOwnerFailure = resolve; });
  const registry = createDurableSessionRegistry({ directory: journals,
    startOwner(options) { latestOwner = startDocumentOwner(options); return latestOwner; },
    onOwnerFailure(owner, sessionId) { reportOwnerFailure({ owner, sessionId }); },
    getDocumentPath(owner, id) {
    assert.equal(owner, 1);
    assert.equal(id, 'open-document');
    return source;
  } });
  let id;
  try {
    ({ id } = await registry.open(1, 'open-document'));
    const lease = await registry.retain(1, id, 0);
    await assert.rejects(registry.pinPrintSource(2, id, 'open-document', 0, 9), /unavailable/);
    await assert.rejects(registry.pinPrintSource(1, id, 'other-document', 0, 9), /changed/);
    await assert.rejects(registry.pinPrintSource(1, id, 'open-document', 0, 8), /length changed/);
    const print = await registry.pinPrintSource(1, id, 'open-document', 0, 9);
    const edited = await registry.edit(1, id, 0, 0, 'draft ', 0);
    assert.equal(edited.revision, 1);
    assert.equal(await print.read(0, 9), 'original\n', 'a print range still uses its pinned revision after an edit');
    await print.release();
    await print.release();
    assert.throws(() => print.read(0, 9), /released/);
    const oldPin = await registry.request(1, id, 'pin', { revision: 1 });
    assert.equal(latestOwner.terminate(), true);
    assert.deepEqual(await ownerFailed, { owner: 1, sessionId: id });
    assert.equal(registry.recovery(1).ownerFailed, true);
    const recoveredProgress = [];
    const [restarted, sameRestart] = await Promise.all([
      registry.recover(1, id, progress => recoveredProgress.push(progress)),
      registry.recover(1, id),
    ]);
    assert.equal(restarted.revision, 1, 'acknowledged edits survive an owner failure');
    assert.equal(sameRestart.revision, 1, 'concurrent recovery requests share the same restart');
    assert.ok(recoveredProgress.some(progress => progress.phase === 'verify-index'));
    assert.equal(registry.recovery(1).ownerFailed, false);
    assert.equal(await registry.read(1, id, 0, 15, 1), 'draft original\n');
    const newPin = await registry.request(1, id, 'pin', { revision: 1 });
    assert.notEqual(oldPin.leaseId, newPin.leaseId, 'transient lease IDs do not repeat after restart');
    await assert.rejects(registry.request(1, id, 'unpin', { leaseId: oldPin.leaseId }), /unavailable/);
    await registry.request(1, id, 'unpin', { leaseId: newPin.leaseId });
    assert.throws(() => registry.status(2, id), /unavailable/);
    assert.equal(registry.transfer(id, 2, 3), false);
    assert.equal(registry.transfer(id, 1, 2), true);
    assert.throws(() => registry.status(1, id), /unavailable/);
    assert.equal(await registry.read(2, id, 0, 15, 1), 'draft original\n');
    await registry.checkout(2, id, 0, 1);
    assert.equal(await registry.read(2, id, 0, 9, 0), 'original\n');
    await registry.checkout(2, id, 1, 0);
    await registry.release(2, id, lease.leaseId);
    await registry.close(2, id);
    const recovered = await openSession(source, path.join(journals, `${id}.journal`));
    try {
      assert.equal(await recovered.store.readTextRange(0, 15), 'draft original\n');
    } finally { await recovered.close(); }
    await fs.writeFile(source, 'prose\n'.repeat(1_000_000));
    let firstPage;
    const pageArrived = new Promise(resolve => { firstPage = resolve; });
    let pageCount = 0;
    const heldOpen = registry.open(1, 'open-document', null, page => {
      pageCount += 1;
      firstPage(page);
    }, { streamPages: true, openToken: 'held-open' });
    const heldPage = await pageArrived;
    assert.equal(heldPage.pageId, 1);
    assert.ok(heldPage.text.length > 64 * 1024, 'the parser receives complete decoded pages');
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(pageCount, 1, 'a slow parser applies backpressure instead of buffering more pages');
    assert.throws(() => registry.acknowledgeOpenPage(2, heldPage.pageId), /unavailable/);
    assert.throws(() => registry.acknowledgeOpenPage(1, heldPage.pageId, 'stale-open'), /unavailable/);
    const cancelledOpen = assert.rejects(heldOpen, /cancel|abort/i);
    await registry.cancelOpen(1);
    await cancelledOpen;
    assert.equal(registry.recovery(1), null, 'cancelling a blocked page does not publish a session');

    let streamedLength = 0;
    let expectedPageId = 1;
    let acknowledgementError = null;
    const streamed = await registry.open(1, 'open-document', null, page => {
      assert.equal(page.pageId, expectedPageId++);
      assert.equal(page.textStart, streamedLength);
      streamedLength += page.text.length;
      void registry.acknowledgeOpenPage(1, page.pageId).catch(error => { acknowledgementError = error; });
    }, { streamPages: true });
    assert.equal(acknowledgementError, null);
    assert.equal(streamedLength, 6_000_000);
    assert.equal(streamed.length, streamedLength);
    await registry.close(1, streamed.id);
    const readOnly = Buffer.concat([Buffer.from('mixed\r\nlines\n'), Buffer.from([0xff])]);
    await fs.writeFile(source, readOnly);
    const view = await registry.open(1, 'open-document');
    assert.equal(view.canEdit, false);
    assert.equal(await registry.read(1, view.id, 0, view.length, 0), 'mixed\nlines\n\uFFFD');
    await assert.rejects(registry.edit(1, view.id, 0, 0, 'edit', 0), /read-only/);
    await fs.writeFile(source, 'externally replaced\n');
    await registry.close(1, view.id);
    assert.deepEqual(await fs.readFile(path.join(journals, `${view.id}.journal.base`)), readOnly,
      'externally changed source retains its recovery copy');
    await fs.writeFile(source, 'cancel this document\n'.repeat(300_000));
    let cancellationRequested = false;
    await assert.rejects(registry.open(1, 'open-document', null, () => {
      if (!cancellationRequested) {
        cancellationRequested = true;
        void registry.cancelOpen(1);
      }
    }));
    assert.equal(cancellationRequested, true, 'opening can be cancelled while the snapshot is being indexed');
    assert.equal(registry.recovery(1), null, 'cancelled opening must not publish a session');
    const leftovers = await fs.readdir(journals);
    assert.deepEqual(leftovers.sort(), [`${id}.journal`, `${id}.journal.base`,
      `${view.id}.journal`, `${view.id}.journal.base`].sort(),
      'clean close and cancellation remove unused snapshots while preserving recoverable sessions');
  } finally {
    if (id) await registry.close(2, id);
    await fs.rm(directory, { recursive: true, force: true });
  }
  console.log('Durable session registry checks passed.');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
