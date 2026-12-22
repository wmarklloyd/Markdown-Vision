'use strict';

const { openSession } = require('./durable-document-session.cjs');
const { randomUUID } = require('node:crypto');

// This process has one authenticated parent over Node's private IPC channel.
// It owns the session for its entire lifetime, independently of any renderer.
let session = null;
let opening = false;
let openAbort = null;
let openTask = null;
let exportOnly = false;
let exportAbort = null;
let pendingOpenPage = null;
let closing = false;
const transientLeases = new Map();
let editStream = null;

class EditChunks {
  constructor() { this.item = null; this.waiter = null; this.done = false; this.error = null; }
  [Symbol.asyncIterator]() { return this; }
  next() {
    if (this.error) return Promise.reject(this.error);
    if (this.item) {
      const item = this.item;
      this.item = null;
      item.accept();
      return Promise.resolve({ value: item.text, done: false });
    }
    if (this.done) return Promise.resolve({ done: true });
    return new Promise((resolve, reject) => { this.waiter = { resolve, reject }; });
  }
  push(text) {
    if (this.error) return Promise.reject(this.error);
    if (this.done || this.item) return Promise.reject(new Error('The edit stream is unavailable'));
    if (this.waiter) {
      const waiter = this.waiter;
      this.waiter = null;
      waiter.resolve({ value: text, done: false });
      return Promise.resolve();
    }
    return new Promise((accept, reject) => { this.item = { text, accept, reject }; });
  }
  finish() {
    this.done = true;
    if (this.waiter) { this.waiter.resolve({ done: true }); this.waiter = null; }
  }
  fail(error) {
    if (this.error) return;
    this.error = error;
    if (this.waiter) { this.waiter.reject(error); this.waiter = null; }
    if (this.item) { this.item.reject(error); this.item = null; }
  }
}

async function dispatch(message) {
  if (message.type === 'ack-open-page') {
    if (!pendingOpenPage || message.pageId !== pendingOpenPage.id) throw new Error('The document page acknowledgement is invalid');
    pendingOpenPage.resolve();
    pendingOpenPage = null;
    return { accepted: true };
  }
  if (message.type === 'cancel-open') {
    openAbort?.abort();
    exportAbort?.abort();
    return { cancelled: true };
  }
  if (message.type === 'open') {
    if (session || opening || closing) throw new Error('A document is already open');
    opening = true;
    openAbort = new AbortController();
    try {
      let previewChars = 0;
      let pageId = 0;
      openTask = openSession(message.source, message.journal, {
        create: message.create === true,
        readOnlyRecovery: message.readOnlyRecovery === true,
        signal: openAbort.signal,
        onProgress: progress => process.send?.({ type: 'progress', progress }),
        onPage: page => {
          if (message.streamPages === true) {
            const id = ++pageId;
            return new Promise((resolve, reject) => {
              const signal = openAbort.signal;
              const abort = () => {
                if (pendingOpenPage?.id === id) pendingOpenPage = null;
                reject(signal.reason || new Error('The document open was cancelled'));
              };
              pendingOpenPage = { id, resolve: () => { signal.removeEventListener('abort', abort); resolve(); } };
              signal.addEventListener('abort', abort, { once: true });
              if (signal.aborted) { abort(); return; }
              const fail = error => {
                if (!error || pendingOpenPage?.id !== id) return;
                signal.removeEventListener('abort', abort);
                pendingOpenPage = null;
                reject(error);
              };
              try {
                if (!process.send) throw new Error('The document owner is disconnected');
                process.send({ type: 'page', page: { text: page.text, textStart: page.textStart,
                  provisional: true, pageId: id } }, fail);
              } catch (error) { fail(error); }
            });
          }
          const text = page.text.slice(0, Math.max(0, 64 * 1024 - previewChars));
          if (!text) return;
          previewChars += text.length;
          process.send?.({ type: 'page', page: { text, textStart: page.textStart, provisional: true } });
        },
      });
      session = await openTask;
      exportOnly = message.readOnlyRecovery === true;
      return status();
    } finally { opening = false; openAbort = null; openTask = null; }
  }
  if (!session || closing) throw new Error('The document session is unavailable');
  if (exportOnly && !['close', 'export-recovery-copy'].includes(message.type)) {
    throw new Error('The recovery snapshot is read-only');
  }
  switch (message.type) {
    case 'export-recovery-copy': {
      if (!exportOnly || session.store.revision === 0 || exportAbort) throw new Error('The recovery export is unavailable');
      exportAbort = new AbortController();
      try {
        return await session.saveRecoveryCopy(message.destination, {
          signal: exportAbort.signal,
          onProgress: progress => process.send?.({ type: 'progress', progress: { phase: 'export', ...progress } }),
        });
      } finally { exportAbort = null; }
    }
    case 'status': return status();
    case 'same-source-range':
      return session.store.sameSourceRange(message.leftRevision, message.leftStart,
        message.rightRevision, message.rightStart, message.length);
    case 'line-to-offset':
    case 'offset-to-line-column': {
      const release = session.store.retainRevision(message.revision);
      try {
        return message.type === 'line-to-offset'
          ? await session.store.lineToOffset(message.line, { revision: message.revision })
          : await session.store.offsetToLineColumn(message.offset, { revision: message.revision });
      } finally { release(); }
    }
    case 'read': {
      const { start, end, revision } = message;
      if (![start, end, revision].every(Number.isSafeInteger) || start < 0 || end < start
          || end - start > 256 * 1024) throw new RangeError('Invalid document read range');
      return session.store.readTextRange(start, end, { revision, maxChars: 256 * 1024 });
    }
    case 'edit':
      if (typeof message.text !== 'string' || message.text.length > 256 * 1024) throw new RangeError('Invalid document edit');
      return status(await session.edit(message.start, message.end, message.text, message.revision));
    case 'apply-edits':
      return status(await session.applyEdits(message.edits, message.revision));
    case 'begin-edit': {
      if (editStream) throw new Error('An edit stream is already active');
      const channel = new EditChunks();
      const edit = session.editChunks(message.start, message.end, channel, message.length, message.revision);
      void edit.catch(error => channel.fail(error));
      editStream = { channel, edit };
      return { started: true };
    }
    case 'begin-multi-edit': {
      if (editStream) throw new Error('An edit stream is already active');
      if (!Array.isArray(message.edits)) throw new TypeError('Document edits must be an array');
      const channel = new EditChunks();
      const edit = session.applyEditChunks(message.edits, channel, message.revision);
      void edit.catch(error => channel.fail(error));
      editStream = { channel, edit };
      return { started: true };
    }
    case 'edit-chunk':
      if (!editStream || typeof message.text !== 'string' || message.text.length > 64 * 1024) {
        throw new RangeError('Invalid edit chunk');
      }
      await editStream.channel.push(message.text);
      return { accepted: true };
    case 'finish-edit': {
      if (!editStream) throw new Error('No edit stream is active');
      const active = editStream;
      active.channel.finish();
      try { return status(await active.edit); } finally { if (editStream === active) editStream = null; }
    }
    case 'cancel-edit': {
      if (!editStream) return { cancelled: true };
      const active = editStream;
      editStream = null;
      active.channel.fail(new Error('The edit was cancelled'));
      await active.edit.catch(() => {});
      return { cancelled: true };
    }
    case 'detach-client': {
      if (editStream) {
        const active = editStream;
        editStream = null;
        active.channel.fail(new Error('The editing window disconnected'));
        await active.edit.catch(() => {});
      }
      for (const release of transientLeases.values()) release();
      transientLeases.clear();
      for (const { leaseId } of session.listRevisionLeases()) await session.releaseRevision(leaseId);
      return { detached: true };
    }
    case 'checkout':
      return status(await session.checkoutRevision(message.target, message.revision));
    case 'retain': return session.retainRevision(message.revision);
    case 'release': return session.releaseRevision(message.leaseId);
    case 'pin': {
      const length = session.store.lengthAtRevision(message.revision);
      const release = session.store.retainRevision(message.revision);
      // An old renderer can finish an IPC release after an owner restart.
      // Never reuse a transient lease ID in the replacement process.
      const leaseId = randomUUID();
      transientLeases.set(leaseId, release);
      return { leaseId, length };
    }
    case 'unpin': {
      const release = transientLeases.get(message.leaseId);
      if (!release) throw new RangeError('The revision lease is unavailable');
      transientLeases.delete(message.leaseId);
      release();
      return { released: true };
    }
    case 'close':
      closing = true;
      if (editStream) {
        editStream.channel.fail(new Error('The document session is closing'));
        await editStream.edit.catch(() => {});
        editStream = null;
      }
      await session.close({ reclaimUnused: message.reclaimUnused === true, committedSave: message.committedSave });
      session = null;
      return { closed: true };
    default: throw new Error('Unknown document request');
  }
}

function status(revisionState) {
  const store = session.store;
  return { revision: revisionState?.revision ?? store.revision, length: revisionState?.length ?? store.length, encoding: store.encoding,
    canEdit: store.canEdit && store.savesInPlace, needsDocumentContext: store.needsDocumentContext };
}

process.on('message', message => {
  if (!message || !Number.isSafeInteger(message.id) || typeof message.type !== 'string') return;
  Promise.resolve().then(() => dispatch(message)).then(
    value => process.send?.({ id: message.id, ok: true, value }),
    error => process.send?.({ id: message.id, ok: false, error: error.message }),
  );
});

process.on('disconnect', () => {
  closing = true;
  openAbort?.abort();
  exportAbort?.abort();
  editStream?.channel.fail(new Error('The document owner disconnected'));
  void (async () => {
    try { await openTask; } catch { /* The aborted open cleans up its partial files. */ }
    await session?.close();
  })().finally(() => process.exit(0));
});
