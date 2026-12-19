'use strict';

const assert = require('node:assert/strict');
const { MarkdownPageReconstruction, referencesIn } = require('../../src/web/markdown-page-reconstruction.js');
const { OpenDocumentStore } = require('../../src/web/open-document-store.js');
const { createTextSession } = require('../../src/web/document-core.js');

async function main() {
  let leases = 0;
  let reads = 0;
  let activeReads = 0;
  let maxReads = 0;
  let releaseRead;
  const gate = new Promise((resolve) => { releaseRead = resolve; });
  const store = {
    revision: 4,
    async retainRevision(revision) { assert.equal(revision, 4); await Promise.resolve(); leases += 1; return () => { leases -= 1; }; },
    async readTextRange(start, end, options) {
      assert.equal(options.revision, 4);
      assert.equal(options.maxChars, end - start);
      reads += 1;
      activeReads += 1;
      maxReads = Math.max(maxReads, activeReads);
      if (reads === 1) await gate;
      activeReads -= 1;
      return 'abcdefghij'.slice(start, end);
    },
  };
  const worker = {
    messages: [],
    postMessage(message) {
      this.messages.push(message);
      queueMicrotask(() => this.onmessage({ data: message.type === 'page-context-start'
        ? { type: 'page-context-ready', id: message.id, documentId: message.documentId, revision: message.revision }
        : { type: 'page-reconstructed', id: message.id, documentId: message.documentId, revision: message.revision,
          sourceStart: message.sourceStart, sourceEnd: message.sourceStart + message.source.length, html: message.source } }));
    },
    terminate() { this.terminated = true; },
  };
  const service = new MarkdownPageReconstruction({ store, worker, documentId: 'doc', revision: 4, references: {} });
  await service.ready;
  const first = service.reconstruct({ start: 0, end: 5 });
  const second = service.reconstruct({ start: 5, end: 10 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reads, 1, 'only one bounded page read is in flight');
  releaseRead();
  assert.deepEqual(await Promise.all([first, second]), ['abcde', 'fghij']);
  assert.equal(maxReads, 1);
  assert.equal(worker.messages.filter(({ type }) => type === 'page-context-start').length, 1);
  assert.ok(worker.messages.filter(({ type }) => type === 'reconstruct-page')
    .every((message) => Object.keys(message.references).length === 0), 'a page without brackets takes no definitions');
  const all = { A: { href: '1' }, 'B C': { href: '2' }, 'D|E': { href: '3' }, F: { href: '4' }, UNUSED: { href: '5' } };
  assert.deepEqual(Object.keys(referencesIn('[a] [x][b\n> c] [d\\|e] \\[f] [toString]', all)).sort(),
    ['A', 'B C', 'D|E'], 'a page takes the definitions its brackets name and no others');
  assert.equal(await service.reconstruct({ start: 0, end: 5, source: 'abcde' }), 'abcde');
  assert.equal(reads, 2, 'verification reuses the original bounded source without another host read');
  store.revision = 5;
  await assert.rejects(service.reconstruct({ start: 0, end: 5 }), /stale/);
  assert.equal(reads, 2, 'a stale request does not access the old source');
  service.dispose();
  service.dispose();
  assert.equal(leases, 0, 'disposing the service releases its revision once');
  assert.equal(worker.terminated, true);
  await assert.rejects(service.reconstruct({ start: 0, end: 5 }), /closed/);

  let resumeDelayedRead;
  let delayedStarted;
  const started = new Promise((resolve) => { delayedStarted = resolve; });
  const delayedStore = {
    revision: 4,
    retainRevision() { leases += 1; return () => { leases -= 1; }; },
    async readTextRange() {
      delayedStarted();
      return new Promise((resolve) => { resumeDelayedRead = resolve; });
    },
  };
  const delayedWorker = { ...worker, messages: [], terminated: false };
  const delayedService = new MarkdownPageReconstruction({ store: delayedStore, worker: delayedWorker,
    documentId: 'delayed', revision: 4, references: {} });
  await delayedService.ready;
  const delayedPage = delayedService.reconstruct({ start: 0, end: 5 });
  await started;
  assert.equal(leases, 1, 'an outstanding store read retains its source revision');
  delayedService.dispose();
  resumeDelayedRead('abcde');
  await assert.rejects(delayedPage, /closed/, 'a late read cannot publish after disposal');
  assert.equal(delayedWorker.messages.filter(({ type }) => type === 'reconstruct-page').length, 0);
  assert.equal(leases, 0);

  let finishProof;
  let proofStarted;
  const proofStartedPromise = new Promise((resolve) => { proofStarted = resolve; });
  const proofStore = { ...store, revision: 4 };
  const proofWorker = {
    postMessage(message) {
      if (message.type === 'page-context-start') {
        queueMicrotask(() => this.onmessage({ data: { type: 'page-context-ready', id: message.id,
          documentId: message.documentId, revision: message.revision } }));
      } else {
        proofStarted();
        finishProof = () => this.onmessage({ data: { type: 'page-reconstructed', id: message.id,
          documentId: message.documentId, revision: message.revision,
          sourceStart: message.sourceStart, sourceEnd: message.sourceStart + message.source.length, html: message.source } });
      }
    },
    terminate() {},
  };
  const proofService = new MarkdownPageReconstruction({ store: proofStore, worker: proofWorker,
    documentId: 'proof', revision: 4, references: {} });
  await proofService.ready;
  const proof = proofService.reconstruct({ start: 0, end: 5, source: 'abcde' });
  await proofStartedPromise;
  assert.equal(leases, 0, 'already supplied source does not pin a store revision');
  proofStore.revision = 5;
  finishProof();
  await assert.rejects(proof, /stale/, 'proof arriving after an edit cannot be published');
  proofService.dispose();

  let releaseWorker;
  let workerStarted;
  const pendingWorker = new Promise((resolve) => { workerStarted = resolve; });
  const cancelWorker = {
    messages: [],
    postMessage(message) {
      this.messages.push(message);
      if (message.type === 'page-context-start') {
        queueMicrotask(() => this.onmessage({ data: { type: 'page-context-ready', id: message.id,
          documentId: message.documentId, revision: message.revision } }));
      } else if (!releaseWorker) {
        workerStarted();
        releaseWorker = () => this.onmessage({ data: { type: 'page-reconstructed', id: message.id,
          documentId: message.documentId, revision: message.revision,
          sourceStart: message.sourceStart, sourceEnd: message.sourceStart + message.source.length, html: message.source } });
      } else {
        queueMicrotask(() => this.onmessage({ data: { type: 'page-reconstructed', id: message.id,
          documentId: message.documentId, revision: message.revision,
          sourceStart: message.sourceStart, sourceEnd: message.sourceStart + message.source.length, html: message.source } }));
      }
    },
    terminate() {},
  };
  const cancelStore = { ...store, revision: 4 };
  const cancelService = new MarkdownPageReconstruction({ store: cancelStore, worker: cancelWorker,
    documentId: 'cancel', revision: 4, references: {} });
  await cancelService.ready;
  const activeController = new AbortController();
  const active = cancelService.reconstruct({ start: 0, end: 5, source: 'abcde', signal: activeController.signal });
  await pendingWorker;
  const queuedController = new AbortController();
  const queued = cancelService.reconstruct({ start: 5, end: 10, signal: queuedController.signal });
  const successor = cancelService.reconstruct({ start: 5, end: 10, source: 'fghij' });
  queuedController.abort();
  activeController.abort();
  await assert.rejects(queued, { name: 'AbortError' }, 'a queued page request rejects promptly on cancellation');
  await assert.rejects(active, { name: 'AbortError' }, 'an in-flight page request rejects without waiting for the worker');
  assert.equal(cancelWorker.messages.filter(({ type }) => type === 'reconstruct-page').length, 1,
    'a canceled worker request cannot allow a later request to overlap the worker');
  releaseWorker();
  assert.equal(await successor, 'fghij', 'the worker queue continues after the canceled request settles');
  assert.equal(cancelWorker.messages.filter(({ type }) => type === 'reconstruct-page').length, 2,
    'the canceled queued request never reaches the worker');
  cancelService.dispose();

  let readStarted;
  const readReady = new Promise((resolve) => { readStarted = resolve; });
  let observedReadAbort = false;
  const abortableStore = {
    revision: 4,
    retainRevision() { leases += 1; return () => { leases -= 1; }; },
    readTextRange(start, end, { signal }) {
      readStarted();
      return new Promise((resolve, reject) => signal.addEventListener('abort', () => {
        observedReadAbort = true;
        reject(new DOMException('Canceled read', 'AbortError'));
      }, { once: true }));
    },
  };
  const abortReadWorker = { ...worker, messages: [], terminated: false };
  const abortReadService = new MarkdownPageReconstruction({ store: abortableStore, worker: abortReadWorker,
    documentId: 'read-cancel', revision: 4, references: {} });
  await abortReadService.ready;
  const readController = new AbortController();
  const canceledRead = abortReadService.reconstruct({ start: 0, end: 5, signal: readController.signal });
  await readReady;
  readController.abort();
  await assert.rejects(canceledRead, { name: 'AbortError' });
  await abortReadService.queue;
  assert.equal(observedReadAbort, true, 'page cancellation reaches the shared store read');
  assert.equal(leases, 0, 'canceling a read releases the pinned revision');
  assert.equal(abortReadWorker.messages.filter(({ type }) => type === 'reconstruct-page').length, 0);
  abortReadService.dispose();

  // A page longer than one store read (a long paragraph, or pictures in the
  // source) is read whole from the real store, which refuses longer reads.
  const longText = 'word \u{1F600} '.repeat(400000);
  const longStore = OpenDocumentStore.open(createTextSession(longText));
  await longStore.ready;
  await assert.rejects(longStore.readTextRange(0, longStore.length, { maxChars: longStore.length }), RangeError);
  const longWorker = { ...worker, messages: [], terminated: false };
  const longService = new MarkdownPageReconstruction({ store: longStore, worker: longWorker,
    documentId: 'long', revision: longStore.revision, references: {} });
  await longService.ready;
  assert.equal(await longService.reconstruct({ start: 0, end: longStore.length }), longText, 'a 3 MiB page is read whole');
  longService.dispose();
  await longStore.dispose();

  process.stdout.write('Markdown page reconstruction coordinator checks passed.\n');
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
