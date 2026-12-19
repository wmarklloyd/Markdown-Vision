'use strict';

// Revisioned document session with a file-backed recovery journal.
// The application bridge, durable editor history and save/rebind are still
// required before this session can own the production editing workflow.
const fs = require('node:fs/promises');
const { randomUUID, createHash } = require('node:crypto');
const { openDocumentFile } = require('./document-file.cjs');
const { OpenDocumentStore } = require('../web/open-document-store.js');
const { FileInsertBuffer } = require('./document-insert-buffer.cjs');
const { appendEditChunks, replayEdits } = require('./document-edit-journal.cjs');
const { writeRecoveryCopy } = require('./document-recovery-copy.cjs');

const identityKeys = ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs'];
function identity(stat) {
  return Object.fromEntries(identityKeys.map(key => [key, String(stat[key])]));
}

async function validateJournalHeader(journal, sourcePath) {
  const headerBytes = Buffer.alloc(64 * 1024);
  const { bytesRead } = await journal.read(headerBytes, 0, headerBytes.length, 0);
  const newline = headerBytes.indexOf(10, 0);
  if (newline < 0 || newline >= bytesRead) throw new Error('The recovery journal has an incomplete header');
  const entry = JSON.parse(headerBytes.subarray(0, newline).toString('utf8'));
  if (entry.version !== 3 || typeof entry.sourcePath !== 'string' || !entry.sourcePath
      || (sourcePath !== undefined && entry.sourcePath !== sourcePath)
      || !entry.original || !Number.isSafeInteger(entry.baseBytes) || entry.baseBytes < 0
      || !/^[0-9a-f]{64}$/.test(entry.baseHash)) throw new Error('The recovery journal header is invalid');
  return { position: newline + 1, entry };
}

async function originalConflict(sourcePath, original) {
  try {
    const current = await fs.stat(sourcePath, { bigint: true });
    return identityKeys.every(key => String(current[key]) === original[key]) ? null : 'changed';
  } catch (error) {
    if (error.code === 'ENOENT') return 'missing';
    throw error;
  }
}

async function preserveIncompleteTail(journal, journalPath, start, end) {
  const backupPath = `${journalPath}.incomplete-${randomUUID()}`;
  const backup = await fs.open(backupPath, 'wx', 0o600);
  try {
    const buffer = Buffer.alloc(64 * 1024);
    let position = start;
    while (position < end) {
      const { bytesRead } = await journal.read(buffer, 0, Math.min(buffer.length, end - position), position);
      if (!bytesRead) throw new Error('The incomplete recovery record could not be preserved');
      let written = 0;
      while (written < bytesRead) {
        const result = await backup.write(buffer, written, bytesRead - written);
        if (!result.bytesWritten) throw new Error('The recovery backup write made no progress');
        written += result.bytesWritten;
      }
      position += bytesRead;
    }
    await backup.sync();
    return backupPath;
  } finally {
    await backup.close();
  }
}

async function openSession(sourcePath, journalPath, { create = false, readOnlyRecovery = false, onProgress, onPage, signal } = {}) {
  let source;
  let baseWriter;
  let journal;
  let store;
  let inserts;
  let journalPosition;
  let incompleteTailPath = null;
  let original;
  let journalInitialized = false;
  let createdBase = false;
  let headerEntry;
  const leaseState = { leases: new Map(), lastId: 0 };
  let indexing = true;
  let indexedBytes = 0;
  const hash = createHash('sha256');
  try {
    if (create) {
      journal = await fs.open(journalPath, 'wx+', 0o600);
      source = await openDocumentFile(sourcePath);
      original = identity(source.snapshot);
      baseWriter = await fs.open(`${journalPath}.base`, 'wx', 0o600);
      createdBase = true;
    } else {
      journal = await fs.open(journalPath, readOnlyRecovery ? 'r' : 'r+');
      const header = await validateJournalHeader(journal, sourcePath);
      journalPosition = header.position;
      original = header.entry.original;
      headerEntry = header.entry;
      source = await openDocumentFile(`${journalPath}.base`);
      if (source.byteLength !== headerEntry.baseBytes) throw new Error('The recovery snapshot has changed');
    }
    inserts = await FileInsertBuffer.create();
    store = OpenDocumentStore.open({
      byteLength: source.byteLength, chunkBytes: 256 * 1024,
      async readRange(offset) {
        if (indexing) signal?.throwIfAborted();
        if (!indexing) await source.verifyUnchanged();
        const bytes = await source.read(offset, undefined, indexing ? signal : undefined);
        if (indexing) {
          if (offset !== indexedBytes) throw new Error('Snapshot indexing read ranges out of order');
          hash.update(bytes);
          if (baseWriter) {
            let written = 0;
            while (written < bytes.length) {
              const result = await baseWriter.write(bytes, written, bytes.length - written, offset + written);
              if (!result.bytesWritten) throw new Error('The original snapshot write made no progress');
              written += result.bytesWritten;
            }
          }
          indexedBytes += bytes.length;
        }
        return bytes;
      },
      closeSession: () => source.close(),
    }, { insertTextBuffer: inserts,
      onProgress: progress => onProgress?.({ phase: create ? 'snapshot-index' : 'verify-index', ...progress }),
      onPage: create && onPage ? page => onPage({ ...page, provisional: true }) : undefined });
    await store.ready;
    signal?.throwIfAborted();
    await source.verifyUnchanged();
    const baseHash = hash.digest('hex');
    if (!create && baseHash !== headerEntry.baseHash) throw new Error('The recovery snapshot failed its integrity check');
    if (create) {
      await baseWriter.sync();
      await baseWriter.close();
      baseWriter = null;
      const baseBytes = source.byteLength;
      const snapshotSource = await openDocumentFile(`${journalPath}.base`);
      await source.close();
      source = snapshotSource;
      const header = Buffer.from(JSON.stringify({ version: 3, sourcePath, original, baseBytes, baseHash,
        ownerPid: process.pid }) + '\n');
      await journal.writeFile(header);
      await journal.sync();
      journalInitialized = true;
      journalPosition = header.length;
    }
    indexing = false;
    if (!create) {
      const stat = await journal.stat();
      const result = await replayEdits(journal, journalPosition, stat.size, store, { allowIncompleteTail: true, leaseState, signal });
      signal?.throwIfAborted();
      if (result.incomplete && !readOnlyRecovery) {
        // Preserve the uncommitted bytes before allowing new edits to append.
        incompleteTailPath = await preserveIncompleteTail(journal, journalPath, result.position, stat.size);
        await journal.truncate(result.position);
        await journal.sync();
      }
      journalPosition = result.position;
    }
    let queue = Promise.resolve();
    let failed = false;
    let closing = false;
    const activeSaves = new Set();
    const collectionAbort = new AbortController();
    let collectionTimer = null;
    let collectionPromise = Promise.resolve();
    let collectionRunning = false;
    let lastCollectionId = 0;
    function scheduleCollection() {
      if (closing || collectionTimer || collectionRunning || inserts.nextId - lastCollectionId < 4096) return;
      collectionTimer = setTimeout(() => {
        collectionTimer = null;
        collectionRunning = true;
        const watermark = inserts.nextId;
        collectionPromise = store.collectUnusedInsertText({ signal: collectionAbort.signal }).then(result => {
          lastCollectionId = watermark;
          return result.complete;
        }).catch(() => false).then(complete => {
          collectionRunning = false;
          if (complete) scheduleCollection();
        });
      }, 0);
      collectionTimer.unref?.();
    }
    async function editChunks(start, end, chunks, textLength, baseRevision) {
      if (readOnlyRecovery) throw new Error('The recovery snapshot is read-only');
      if (closing) throw new Error('The document session is closing');
      const action = queue.then(async () => {
        if (failed) throw new Error('The recovery journal is unavailable');
        if (!store.canEdit || !store.savesInPlace) throw new Error('This document is open read-only because its encoding or line endings cannot be preserved.');
        await source.verifyUnchanged();
        const prior = store.revision;
        if (baseRevision !== prior) throw new Error('The document changed before this edit could be applied');
        if (![start, end, textLength].every(value => Number.isSafeInteger(value) && value >= 0)
            || start > end || end > store.length || !Number.isSafeInteger(store.length - (end - start) + textLength)) {
          throw new RangeError('Invalid document edit range or length');
        }
        if (!chunks || typeof chunks[Symbol.asyncIterator] !== 'function') throw new TypeError('Replacement chunks must be an async iterable');
        if (start === end && textLength === 0) {
          for await (const chunk of chunks) {
            if (typeof chunk !== 'string' || chunk.length) throw new RangeError('Replacement stream exceeded its declared length');
          }
          return { revision: prior, length: store.length };
        }
        const oldPosition = journalPosition;
        try {
          const endPosition = await appendEditChunks(journal, oldPosition,
            { baseRevision: prior, revision: store.nextRevision, start, end, textLength }, chunks);
          await source.verifyUnchanged();
          await replayEdits(journal, oldPosition, endPosition, store, { leaseState });
          journalPosition = endPosition;
          scheduleCollection();
          return { revision: store.revision, length: store.length };
        } catch (error) {
          try {
            if (store.revision !== prior) {
              // The store's revision sequence cannot be rewound. Reopen the
              // session before accepting another transaction.
              failed = true;
              await store.checkoutRevision(prior);
            }
            await journal.truncate(oldPosition);
            await journal.sync();
          } catch {
            failed = true;
          }
          throw error;
        }
      });
      queue = action.then(() => undefined, () => undefined);
      return action;
    }
    async function edit(start, end, text, baseRevision) {
      if (typeof text !== 'string') throw new TypeError('Replacement text must be a string');
      async function* chunks() { yield text; }
      return editChunks(start, end, chunks(), text.length, baseRevision);
    }
    async function applyEdits(edits, baseRevision) {
      if (!Array.isArray(edits) || edits.some(edit => typeof edit?.text !== 'string')) {
        throw new TypeError('Document edits must contain replacement text');
      }
      const manifest = edits.map(edit => ({ start: edit.start, end: edit.end, textLength: edit.text.length }));
      async function* chunks() {
        for (const edit of edits) {
          for (let offset = 0; offset < edit.text.length; offset += 32 * 1024) yield edit.text.slice(offset, offset + 32 * 1024);
        }
      }
      return applyEditChunks(manifest, chunks(), baseRevision);
    }
    async function applyEditChunks(edits, replacements, baseRevision) {
      if (readOnlyRecovery) throw new Error('The recovery snapshot is read-only');
      if (closing) throw new Error('The document session is closing');
      const action = queue.then(async () => {
        if (failed) throw new Error('The recovery journal is unavailable');
        if (!store.canEdit || !store.savesInPlace) throw new Error('This document is open read-only because its encoding or line endings cannot be preserved.');
        await source.verifyUnchanged();
        const prior = store.revision;
        if (baseRevision !== prior) throw new Error('The document changed before this edit could be applied');
        if (!Array.isArray(edits)) throw new TypeError('Document edits must be an array');
        let previous = null;
        let finalLength = store.length;
        let effective = false;
        for (const edit of edits) {
          if (!Number.isSafeInteger(edit?.start) || !Number.isSafeInteger(edit?.end)
              || edit.start < 0 || edit.start > edit.end || edit.end > store.length
              || !Number.isSafeInteger(edit.textLength) || edit.textLength < 0
              || (previous && (edit.start < previous.end || edit.start === previous.start))) {
            throw new RangeError('Document edits must be ordered and non-overlapping');
          }
          finalLength += edit.textLength - (edit.end - edit.start);
          if (!Number.isSafeInteger(finalLength) || finalLength < 0) throw new RangeError('The edited document is too large');
          effective ||= edit.start !== edit.end || edit.textLength > 0;
          previous = edit;
        }
        if (!replacements || typeof replacements[Symbol.asyncIterator] !== 'function') throw new TypeError('Replacement chunks must be an async iterable');
        if (!effective) {
          for await (const chunk of replacements) {
            if (typeof chunk !== 'string' || chunk.length) throw new RangeError('Replacement stream exceeded its declared length');
          }
          return { revision: prior, length: store.length };
        }
        const manifest = JSON.stringify(edits);
        let payloadLength = manifest.length;
        for (const edit of edits) {
          payloadLength += edit.textLength;
          if (!Number.isSafeInteger(payloadLength)) throw new RangeError('The multi-edit transaction is too large for exact offsets');
        }
        const oldPosition = journalPosition;
        try {
          async function* chunks() {
            yield manifest;
            yield* replacements;
          }
          const endPosition = await appendEditChunks(journal, oldPosition,
            { kind: 'multi-stream', baseRevision: prior, revision: store.nextRevision, start: manifest.length, end: 0,
              textLength: payloadLength }, chunks());
          await source.verifyUnchanged();
          await replayEdits(journal, oldPosition, endPosition, store, { leaseState });
          journalPosition = endPosition;
          scheduleCollection();
          return { revision: store.revision, length: store.length };
        } catch (error) {
          try {
            if (store.revision !== prior) { failed = true; await store.checkoutRevision(prior); }
            await journal.truncate(oldPosition);
            await journal.sync();
          } catch { failed = true; }
          throw error;
        }
      });
      queue = action.then(() => undefined, () => undefined);
      return action;
    }
    async function checkoutRevision(target, baseRevision) {
      if (closing) throw new Error('The document session is closing');
      const action = queue.then(async () => {
        if (failed) throw new Error('The recovery journal is unavailable');
        const prior = store.revision;
        if (baseRevision !== prior) throw new Error('The document changed before this checkout could be applied');
        store.lengthAtRevision(target); // Validate before writing to the journal.
        if (target === prior) return { revision: prior, length: store.length };
        const oldPosition = journalPosition;
        try {
          async function* empty() {}
          const endPosition = await appendEditChunks(journal, oldPosition,
            { kind: 'checkout', baseRevision: prior, revision: target, start: 0, end: 0, textLength: 0 }, empty());
          await source.verifyUnchanged();
          await replayEdits(journal, oldPosition, endPosition, store, { leaseState });
          journalPosition = endPosition;
          return { revision: store.revision, length: store.length };
        } catch (error) {
          try {
            if (store.revision !== prior) await store.checkoutRevision(prior);
            await journal.truncate(oldPosition);
            await journal.sync();
          } catch { failed = true; }
          throw error;
        }
      });
      queue = action.then(() => undefined, () => undefined);
      return action;
    }
    async function changeLease(kind, revision, leaseId) {
      if (closing) throw new Error('The document session is closing');
      const action = queue.then(async () => {
        if (failed) throw new Error('The recovery journal is unavailable');
        await source.verifyUnchanged();
        if (kind === 'retain') {
          store.lengthAtRevision(revision);
          leaseId = leaseState.lastId + 1;
          if (!Number.isSafeInteger(leaseId)) throw new RangeError('Revision lease IDs cannot be represented exactly');
        } else {
          const lease = leaseState.leases.get(leaseId);
          if (!lease) throw new RangeError('The revision lease is no longer available');
          revision = lease.revision;
        }
        const oldPosition = journalPosition;
        try {
          async function* empty() {}
          const endPosition = await appendEditChunks(journal, oldPosition,
            { kind, baseRevision: store.revision, revision, start: leaseId, end: 0, textLength: 0 }, empty());
          await replayEdits(journal, oldPosition, endPosition, store, { leaseState });
          journalPosition = endPosition;
          return { leaseId, revision };
        } catch (error) {
          // Do not continue if journal publication and the in-memory lease
          // state may have diverged; reopening reconstructs the last record.
          failed = true;
          try { await journal.truncate(oldPosition); await journal.sync(); } catch {}
          throw error;
        }
      });
      queue = action.then(() => undefined, () => undefined);
      return action;
    }
    async function saveRecoveryCopy(destination, options = {}) {
      if (closing) throw new Error('The document session is closing');
      const save = (async () => {
        await queue;
        return writeRecoveryCopy(store, destination, options);
      })();
      activeSaves.add(save);
      try { return await save; } finally { activeSaves.delete(save); }
    }
    return { store, edit, editChunks, applyEdits, applyEditChunks, checkoutRevision, incompleteTailPath,
      retainRevision: revision => changeLease('retain', revision),
      releaseRevision: leaseId => changeLease('release', null, leaseId),
      listRevisionLeases: () => [...leaseState.leases].map(([leaseId, lease]) => ({ leaseId, revision: lease.revision })),
      checkOriginalConflict: () => originalConflict(sourcePath, original),
      saveRecoveryCopy,
      async close({ reclaimUnused = false, committedSave = null } = {}) {
        closing = true;
        clearTimeout(collectionTimer);
        collectionAbort.abort();
        await queue;
        await Promise.allSettled([...activeSaves]);
        await collectionPromise;
        let cleanupTarget = null;
        if (create && !failed) {
          if (committedSave?.revision === store.revision && committedSave.identity?.ino
              && committedSave.identity.ino !== '0') cleanupTarget = committedSave;
          else if (reclaimUnused && store.revision === 0 && store.nextRevision === 1 && original.ino !== '0') {
            cleanupTarget = { destination: sourcePath, identity: original };
          }
        }
        try { await store.dispose(); } finally { await journal.close(); }
        // A committed Save can replace the recovery copy only while the
        // destination still has the identity verified at the commit.
        if (cleanupTarget
            && await originalConflict(cleanupTarget.destination, cleanupTarget.identity).catch(() => 'unknown') === null) {
          const removed = await fs.unlink(journalPath).then(() => true, () => false);
          if (removed) await fs.unlink(`${journalPath}.base`).catch(() => {});
        }
      } };
  } catch (error) {
    if (store) await store.dispose().catch(() => {});
    else await source?.close().catch(() => {});
    await baseWriter?.close().catch(() => {});
    if (!store) await inserts?.dispose().catch(() => {});
    await journal?.close().catch(() => {});
    if (create && journal && !journalInitialized) {
      await fs.unlink(journalPath).catch(() => {});
      if (createdBase) await fs.unlink(`${journalPath}.base`).catch(() => {});
    }
    throw error;
  }
}

async function inspectRecoveryJournal(journalPath) {
  const journal = await fs.open(journalPath, 'r');
  try {
    const { entry, position } = await validateJournalHeader(journal);
    const stat = await journal.stat({ bigint: true });
    if (!stat.isFile() || stat.size < BigInt(position + 76)) return null;
    // A recent owner PID is a reason to leave the draft out of startup
    // discovery. Export still opens the journal read-only, independent of
    // the result of this best-effort process check.
    if (Number.isSafeInteger(entry.ownerPid) && entry.ownerPid > 0) {
      try { process.kill(entry.ownerPid, 0); return null; }
      catch (error) { if (error.code !== 'ESRCH') return null; }
    }
    const base = await fs.lstat(`${journalPath}.base`, { bigint: true });
    if (!base.isFile() || base.size !== BigInt(entry.baseBytes)) return null;
    const fingerprint = `${stat.ino}:${stat.size}:${stat.mtimeNs}`;
    const markerPath = `${journalPath}.exported`;
    const marker = await fs.lstat(markerPath).catch(() => null);
    const exported = marker?.isFile() && marker.size <= 256 ? await fs.open(markerPath, 'r').catch(() => null) : null;
    if (exported) {
      try {
        const buffer = Buffer.alloc(256);
        const { bytesRead } = await exported.read(buffer, 0, buffer.length, 0);
        if (buffer.subarray(0, bytesRead).toString('utf8') === fingerprint) return null;
      } finally { await exported.close(); }
    }
    return { source: entry.sourcePath, journal: journalPath, fingerprint, modified: Number(stat.mtimeMs) };
  } finally { await journal.close(); }
}

module.exports = { openSession, inspectRecoveryJournal };

