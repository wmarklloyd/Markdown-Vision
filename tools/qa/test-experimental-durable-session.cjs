'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const { openSession } = require('../../src/electron/durable-document-session.cjs');

async function child(source, journal) {
  const session = await openSession(source, journal, { create: true });
  const first = await session.edit(6, 10, '😀 beta', 0);
  const second = await session.edit(session.store.length, session.store.length, '\nunsaved', first.revision);
  process.send({ revision: second.revision, length: second.length, scratch: session.store.addText.filename });
  // Parent terminates this process without giving the session a chance to close.
  setInterval(() => {}, 1000);
}

async function interruptedChild(source, journal) {
  const session = await openSession(source, journal, { create: true });
  await session.edit(0, 0, 'saved edit ', 0);
  process.send({ state: 'acknowledged', scratch: session.store.addText.filename });
  await once(process, 'message');
  async function* interruptedStream() {
    yield 'unfinished';
    process.send({ state: 'writing' });
    await new Promise(() => {});
  }
  await session.editChunks(0, 0, interruptedStream(), 100, 1);
}

async function test() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mv-session-proof-'));
  const source = path.join(dir, 'source.md');
  const journal = path.join(dir, 'recovery.log');
  try {
    await fs.writeFile(source, 'alpha beta\n');
    const canceledJournal = path.join(dir, 'canceled.log');
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(openSession(source, canceledJournal, { create: true, signal: controller.signal }),
      error => error.name === 'AbortError');
    await assert.rejects(fs.stat(canceledJournal), { code: 'ENOENT' });
    await assert.rejects(fs.stat(`${canceledJournal}.base`), { code: 'ENOENT' });
    const progressiveSource = path.join(dir, 'progressive.md');
    const progressiveJournal = path.join(dir, 'progressive.log');
    const progressiveText = 'plain content\n'.repeat(50000);
    await fs.writeFile(progressiveSource, progressiveText);
    let firstPage;
    const phases = [];
    const loading = new AbortController();
    const progressive = await openSession(progressiveSource, progressiveJournal, {
      create: true,
      signal: loading.signal,
      onProgress: event => phases.push(event),
      async onPage(page) {
        if (!firstPage) firstPage = { ...page, snapshotBytes: (await fs.stat(`${progressiveJournal}.base`)).size };
      },
    });
    assert.equal(firstPage.provisional, true);
    assert.ok(firstPage.snapshotBytes < Buffer.byteLength(progressiveText),
      'first content is available while the snapshot is still being copied');
    assert.equal(firstPage.text, progressiveText.slice(0, firstPage.text.length));
    assert.ok(phases.some(event => event.phase === 'snapshot-index' && event.loadedBytes === event.totalBytes));
    loading.abort();
    progressive.store.pageCache.clear();
    progressive.store.cacheBytes = 0;
    assert.equal(await progressive.store.readTextRange(0, 13), 'plain content',
      'cancelling the completed loading operation does not disable later document reads');
    await progressive.close();
    const encodingSource = path.join(dir, 'encoding.md');
    const encodingJournal = path.join(dir, 'encoding.log');
    const encodingCopy = path.join(dir, 'encoding-copy.md');
    await fs.writeFile(encodingSource, '\ufefffirst\r\nsecond\r\n');
    const encodedSession = await openSession(encodingSource, encodingJournal, { create: true });
    await encodedSession.edit(0, 5, 'edited', 0);
    await encodedSession.saveRecoveryCopy(encodingCopy);
    assert.equal(await fs.readFile(encodingCopy, 'utf8'), '\ufeffedited\r\nsecond\r\n',
      'recovery copies preserve the original BOM and line endings');
    await encodedSession.close();
    const historyJournal = path.join(dir, 'history.log');
    const history = await openSession(source, historyJournal, { create: true });
    await history.edit(0, 0, 'one ', 0);
    await history.edit(0, 0, 'two ', 1);
    await history.checkoutRevision(1, 2);
    assert.equal(await history.store.readTextRange(0, history.store.length), 'one alpha beta\n');
    await history.checkoutRevision(2, 1);
    assert.equal(await history.store.readTextRange(0, history.store.length), 'two one alpha beta\n');
    await history.checkoutRevision(1, 2);
    assert.equal((await history.edit(0, 0, 'branch ', 1)).revision, 3,
      'an edit after undo uses a new revision rather than reusing the abandoned revision');
    await history.close();
    const historyRecovered = await openSession(source, historyJournal);
    assert.equal(historyRecovered.store.revision, 3);
    assert.equal(await historyRecovered.store.readTextRange(0, historyRecovered.store.length), 'branch one alpha beta\n');
    await historyRecovered.checkoutRevision(2, 3);
    await historyRecovered.close();
    const checkoutRecovered = await openSession(source, historyJournal);
    assert.equal(checkoutRecovered.store.revision, 2, 'a checkout itself survives reopening');
    assert.equal(await checkoutRecovered.store.readTextRange(0, checkoutRecovered.store.length), 'two one alpha beta\n');
    await checkoutRecovered.close();
    const leaseJournal = path.join(dir, 'lease.log');
    const leased = await openSession(source, leaseJournal, { create: true });
    await leased.edit(0, 0, 'pinned ', 0);
    const lease = await leased.retainRevision(1);
    for (let revision = 1; revision <= 300; revision++) {
      await leased.edit(leased.store.length, leased.store.length, '.', revision);
    }
    assert.equal(await leased.store.readTextRange(0, 6, { revision: 1 }), 'pinned');
    await leased.close();
    const leaseRecovered = await openSession(source, leaseJournal);
    assert.deepEqual(leaseRecovered.listRevisionLeases(), [lease]);
    assert.equal(await leaseRecovered.store.readTextRange(0, 6, { revision: 1 }), 'pinned',
      'a journaled lease keeps an old revision available through replay beyond the retention window');
    await leaseRecovered.checkoutRevision(1, 301);
    await leaseRecovered.releaseRevision(lease.leaseId);
    assert.deepEqual(leaseRecovered.listRevisionLeases(), []);
    await leaseRecovered.close();
    const releaseRecovered = await openSession(source, leaseJournal);
    assert.equal(releaseRecovered.store.revision, 1);
    assert.deepEqual(releaseRecovered.listRevisionLeases(), [], 'released leases stay released after replay');
    await releaseRecovered.close();
    const interruptedJournal = path.join(dir, 'interrupted.log');
    const interrupted = fork(__filename, ['interrupted-child', source, interruptedJournal],
      { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    const interruptedExit = once(interrupted, 'exit');
    const [firstAck] = await once(interrupted, 'message');
    const writing = once(interrupted, 'message');
    interrupted.send('continue');
    assert.equal((await writing)[0].state, 'writing');
    interrupted.kill();
    await interruptedExit;
    await fs.unlink(firstAck.scratch);
    const interruptedRecovery = await openSession(source, interruptedJournal);
    assert.equal(await interruptedRecovery.store.readTextRange(0, interruptedRecovery.store.length), 'saved edit alpha beta\n');
    assert.ok(interruptedRecovery.incompleteTailPath, 'the unfinished edit is preserved for inspection');
    await interruptedRecovery.close();
    const owner = fork(__filename, ['child', source, journal], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    const exiting = once(owner, 'exit');
    const [ack] = await once(owner, 'message');
    assert.equal(ack.revision, 2, 'two edits were acknowledged by the owner');
    owner.kill();
    await exiting;
    await fs.unlink(ack.scratch);

    const progress = [];
    const recovered = await openSession(source, journal, { onProgress: item => progress.push(item) });
    assert.ok(progress.some(item => item.phase === 'verify-index' && item.loadedBytes === item.totalBytes),
      'recovery reports size-aware snapshot verification');
    assert.equal(recovered.store.revision, 2);
    assert.equal(await recovered.store.readTextRange(0, recovered.store.length), 'alpha 😀 beta\n\nunsaved');
    await assert.rejects(recovered.edit(0, 0, 'stale', 0), /changed/);
    const next = await recovered.edit(0, 5, 'recovered', 2);
    assert.equal(next.revision, 3, 'the recovered session can keep editing');
    await recovered.close();

    const reopened = await openSession(source, journal);
    assert.equal(await reopened.store.readTextRange(0, reopened.store.length), 'recovered 😀 beta\n\nunsaved');
    const concurrent = await Promise.allSettled([
      reopened.edit(0, 0, 'first ', 3), reopened.edit(0, 0, 'stale ', 3),
    ]);
    assert.equal(concurrent[0].status, 'fulfilled');
    assert.equal(concurrent[1].status, 'rejected', 'a concurrent stale edit is not committed');
    await reopened.close();
    const final = await openSession(source, journal);
    assert.equal(await final.store.readTextRange(0, final.store.length), 'first recovered 😀 beta\n\nunsaved');
    const originalLength = final.store.length;
    const insertion = ('line 😀 abcdefghijklmnopqrstuvwxyz\n').repeat(4000);
    const inserted = await final.edit(originalLength, originalLength, insertion, 4);
    const release = final.store.retainRevision(inserted.revision);
    const split = originalLength + 32767;
    await final.edit(split, split + 5, 'replacement\n', inserted.revision);
    const expected = 'first recovered 😀 beta\n\nunsaved' + insertion.slice(0, 32767)
      + 'replacement\n' + insertion.slice(32772);
    assert.equal(await final.store.readTextRange(0, final.store.length), expected,
      'a replacement crossing file-backed pieces preserves text');
    assert.equal(await final.store.readTextRange(originalLength, originalLength + insertion.length,
      { revision: inserted.revision }), insertion, 'a pinned revision keeps its original inserted text');
    const line = 1500;
    const offset = await final.store.lineToOffset(line);
    assert.equal(offset, expected.split('\n', line).join('\n').length + 1,
      'line navigation works across file-backed insertion pieces');
    release();
    await final.close();
    const replayed = await openSession(source, journal);
    assert.equal(await replayed.store.readTextRange(0, replayed.store.length), expected,
      'chunked journal replay restores multi-slab edits');
    const stableRevision = replayed.store.revision;
    async function* shortStream() { yield 'short'; }
    await assert.rejects(replayed.editChunks(0, 0, shortStream(), 6, stableRevision), /ended before/);
    assert.equal(replayed.store.revision, stableRevision, 'an incomplete streamed edit publishes no revision');
    assert.equal(await replayed.store.readTextRange(0, replayed.store.length), expected);
    const chunk = 'abcdefgh'.repeat(1024);
    async function* largeStream() { for (let index = 0; index < 512; index++) yield chunk; }
    const streamed = await replayed.editChunks(replayed.store.length, replayed.store.length,
      largeStream(), chunk.length * 512, stableRevision);
    assert.equal(streamed.length, expected.length + 4 * 1024 * 1024);
    assert.equal(await replayed.store.readTextRange(streamed.length - 8192, streamed.length), chunk,
      'large streamed transaction remains range-readable');
    await replayed.close();
    const largeRecovered = await openSession(source, journal);
    assert.equal(largeRecovered.store.length, streamed.length);
    assert.equal(await largeRecovered.store.readTextRange(streamed.length - 8192, streamed.length), chunk,
      'a large streamed edit survives journal replay');
    await largeRecovered.close();
    const tail = '{"incomplete":';
    await fs.appendFile(journal, tail);
    const tailRecovered = await openSession(source, journal);
    assert.equal(tailRecovered.store.length, streamed.length, 'complete edits survive an interrupted final record');
    assert.equal(await fs.readFile(tailRecovered.incompleteTailPath, 'utf8'), tail,
      'the incomplete bytes are preserved separately');
    const afterTail = await tailRecovered.edit(0, 0, 'new ', tailRecovered.store.revision);
    assert.equal(afterTail.revision, streamed.revision + 1, 'edits can continue after recovery');
    await tailRecovered.close();
    const journalSize = (await fs.stat(journal)).size;
    const damaged = await fs.open(journal, 'r+');
    const last = Buffer.alloc(1);
    await damaged.read(last, 0, 1, journalSize - 1);
    const originalByte = last[0];
    last[0] ^= 1;
    await damaged.write(last, 0, 1, journalSize - 1);
    await damaged.close();
    await assert.rejects(openSession(source, journal), /integrity check/);
    const restored = await fs.open(journal, 'r+');
    last[0] = originalByte;
    await restored.write(last, 0, 1, journalSize - 1);
    await restored.close();
    await fs.writeFile(source, 'changed externally');
    const conflicted = await openSession(source, journal);
    assert.equal(await conflicted.checkOriginalConflict(), 'changed');
    assert.equal(await conflicted.store.readTextRange(0, 'new first recovered 😀 beta'.length), 'new first recovered 😀 beta',
      'original bytes and edits remain recoverable after an external change');
    const copyPath = path.join(dir, 'recovered.md');
    const savedRevision = conflicted.store.revision;
    let editedDuringSave = false;
    const saved = await conflicted.saveRecoveryCopy(copyPath, {
      async onTextChunk() {
        if (editedDuringSave) return;
        editedDuringSave = true;
        await conflicted.edit(0, 0, 'later ', savedRevision);
      },
    });
    assert.equal(saved.revision, savedRevision);
    assert.ok((await fs.readFile(copyPath, 'utf8')).startsWith('new first recovered 😀 beta'),
      'the copy uses the pinned revision even when editing continues');
    assert.equal(await conflicted.store.readTextRange(0, 10), 'later new ');
    await assert.rejects(conflicted.saveRecoveryCopy(copyPath), { code: 'EEXIST' });
    assert.ok((await fs.readFile(copyPath, 'utf8')).startsWith('new first recovered 😀 beta'),
      'saving a copy never overwrites an existing destination');
    const canceledCopy = path.join(dir, 'canceled-copy.md');
    const saveAbort = new AbortController();
    await assert.rejects(conflicted.saveRecoveryCopy(canceledCopy, {
      signal: saveAbort.signal, onTextChunk() { saveAbort.abort(); },
    }), error => error.name === 'AbortError');
    await assert.rejects(fs.stat(canceledCopy), { code: 'ENOENT' });
    assert.equal((await fs.readdir(dir)).filter(name => name.endsWith('.mv-recovery')).length, 0,
      'cancelling a copy removes its staging file');
    assert.equal(await fs.readFile(source, 'utf8'), 'changed externally', 'the external document remains untouched');
    await conflicted.close();
    await fs.unlink(source);
    const missing = await openSession(source, journal);
    assert.equal(await missing.checkOriginalConflict(), 'missing');
    assert.equal(await missing.store.readTextRange(0, 6), 'later ');
    await missing.close();
    const base = await fs.open(`${journal}.base`, 'r+');
    await base.write(Buffer.from('X'), 0, 1, 0);
    await base.close();
    await assert.rejects(openSession(source, journal), /snapshot failed its integrity check/);
    console.log('Experimental durable session survived an owner-process crash; conflict and torn-write checks passed.');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

if (process.argv[2] === 'child') {
  child(process.argv[3], process.argv[4]).catch(error => { console.error(error); process.exitCode = 1; });
} else if (process.argv[2] === 'interrupted-child') {
  interruptedChild(process.argv[3], process.argv[4]).catch(error => { console.error(error); process.exitCode = 1; });
} else test().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
