'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { startDocumentOwner } = require('./document-owner-client.cjs');
const { inspectRecoveryJournal } = require('./durable-document-session.cjs');

// The main process owns this registry, not the renderer. A renderer ID is an
// access grant, while the opaque session ID survives renderer replacement.
function createDurableSessionRegistry({ directory, getDocumentPath, onOwnerFailure, startOwner = startDocumentOwner }) {
  const sessions = new Map();
  const activeByOwner = new Map();
  const opening = new Map();

  function ownerFailure(id, entry, session) {
    if (sessions.get(id) !== entry || entry.session !== session || entry.closing) return;
    entry.failed = true;
    if (!entry.recovering) {
      try { onOwnerFailure?.(entry.owner, id); } catch {}
    }
  }

  function get(owner, id) {
    const entry = sessions.get(id);
    if (!entry || entry.owner !== owner || entry.closing) {
      throw new Error('The document session is unavailable');
    }
    return entry.session;
  }

  return {
    async newestRetainedDraft() {
      const drafts = await fs.opendir(directory).catch(error => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      if (!drafts) return null;
      let newest = null;
      for await (const file of drafts) {
        if (!file.isFile() || !/^[\da-f-]{36}\.journal$/i.test(file.name)) continue;
        const id = file.name.slice(0, -'.journal'.length);
        if (sessions.has(id)) continue;
        const draft = await inspectRecoveryJournal(path.join(directory, file.name)).catch(() => null);
        if (draft && (!newest || draft.modified > newest.modified)) newest = draft;
      }
      return newest;
    },
    async exportRetainedDraft(draft, destination, onProgress, signal) {
      const verified = await inspectRecoveryJournal(draft.journal);
      if (!verified || verified.fingerprint !== draft.fingerprint) throw new Error('The retained draft changed.');
      signal?.throwIfAborted();
      const owner = startOwner({ onProgress });
      const cancel = () => { void owner.request('cancel-open').catch(() => {}); };
      signal?.addEventListener('abort', cancel, { once: true });
      let result;
      try {
        await owner.request('open', { source: verified.source, journal: verified.journal, readOnlyRecovery: true });
        signal?.throwIfAborted();
        result = await owner.request('export-recovery-copy', { destination });
      } finally {
        signal?.removeEventListener('abort', cancel);
        await owner.close().catch(() => {});
      }
      // Remember only the exact journal version we exported. A concurrent
      // append or an ambiguous identity leaves it available at startup.
      const current = await inspectRecoveryJournal(draft.journal).catch(() => null);
      if (current?.fingerprint === verified.fingerprint) {
        await fs.writeFile(`${draft.journal}.exported`, verified.fingerprint, { flag: 'wx', mode: 0o600 }).catch(() => {});
      }
      return result.destination;
    },
    async open(owner, documentId, onProgress, onPage, { streamPages = false, openToken = null } = {}) {
      if (opening.has(owner)) throw new Error('A document session is already opening');
      if (openToken !== null && (typeof openToken !== 'string' || openToken.length > 128)) throw new Error('Invalid open token');
      const source = getDocumentPath(owner, documentId);
      const pending = { session: null, cancelled: false, openToken };
      opening.set(owner, pending);
      try {
        await fs.mkdir(directory, { recursive: true });
        if (pending.cancelled) throw new Error('The document open was cancelled');
        const id = randomUUID();
        const journalPath = path.join(directory, `${id}.journal`);
        const entry = { owner, session: null, closing: false, documentId, source, originalSource: source,
          journalPath, failed: false, recovering: null, savedRevision: 0 };
        let session;
        session = startOwner({
          onProgress: progress => onProgress?.({ ...progress, openToken }),
          onPage: page => onPage?.({ ...page, openToken }),
          onFailure: () => ownerFailure(id, entry, session),
        });
        entry.session = session;
        pending.session = session;
        let status;
        try {
          status = await session.request('open', { source, journal: journalPath, create: true, streamPages });
        } catch (error) {
          await session.close().catch(() => {});
          throw error;
        }
        if (pending.cancelled) {
          await session.close({ reclaimUnused: true }).catch(() => {});
          throw new Error('The document open was cancelled');
        }
        entry.savedRevision = status.revision;
        sessions.set(id, entry);
        activeByOwner.set(owner, id);
        return { id, ...status };
      } finally {
        opening.delete(owner);
      }
    },
    async cancelOpen(owner) {
      const pending = opening.get(owner);
      if (!pending) {
        const entry = sessions.get(activeByOwner.get(owner));
        if (!entry || entry.owner !== owner || (!entry.recovering && !entry.failed)) return false;
        entry.recoveryCancelled = true;
        if (entry.recovering) await entry.session.request('cancel-open');
        return true;
      }
      pending.cancelled = true;
      if (pending.session) await pending.session.request('cancel-open');
      return true;
    },
    acknowledgeOpenPage(owner, pageId, openToken = null) {
      const pending = opening.get(owner);
      if (!pending?.session || pending.cancelled || pending.openToken !== openToken
          || !Number.isSafeInteger(pageId) || pageId < 1) {
        throw new Error('The document open is unavailable');
      }
      return pending.session.request('ack-open-page', { pageId });
    },
    status(owner, id) {
      return get(owner, id).request('status');
    },
    recoveryCancelled(owner, id) {
      const entry = sessions.get(id);
      return Boolean(entry && entry.owner === owner && entry.recoveryCancelled);
    },
    recovery(owner) {
      const id = activeByOwner.get(owner);
      const entry = sessions.get(id);
      if (!entry || entry.owner !== owner || entry.closing) return null;
      return { id, documentId: entry.documentId, source: entry.source, savedRevision: entry.savedRevision,
        ownerFailed: entry.failed, journalPath: entry.journalPath };
    },
    async recover(owner, id, onProgress) {
      const entry = sessions.get(id);
      if (!entry || entry.owner !== owner || entry.closing) throw new Error('The document session is unavailable');
      if (!entry.failed) return entry.session.request('status');
      if (entry.recovering) return entry.recovering;
      entry.recoveryCancelled = false;
      const recover = (async () => {
        let replacement;
        replacement = startOwner({ onProgress, onFailure: () => ownerFailure(id, entry, replacement) });
        entry.session = replacement;
        try {
          const status = await replacement.request('open', {
            source: entry.originalSource, journal: entry.journalPath, create: false,
          });
          if (entry.closing || entry.owner !== owner) throw new Error('The document recovery was cancelled');
          entry.failed = false;
          return status;
        } catch (error) {
          entry.failed = true;
          await replacement.close().catch(() => {});
          if (entry.recoveryCancelled) {
            const cancelled = new Error('Document recovery was cancelled');
            cancelled.code = 'RECOVERY_CANCELLED';
            throw cancelled;
          }
          throw error;
        }
      })();
      entry.recovering = recover;
      try { return await recover; } finally { if (entry.recovering === recover) entry.recovering = null; }
    },
    recordCommittedSave(owner, documentId, revision, receipt) {
      const entry = sessions.get(activeByOwner.get(owner));
      if (!entry || entry.owner !== owner || entry.documentId !== documentId || entry.closing
          || !Number.isSafeInteger(revision) || revision < 0) return;
      entry.savedRevision = revision;
      entry.committedSave = null;
      entry.source = getDocumentPath(owner, documentId);
      entry.committedSave = receipt?.revision === revision ? receipt : null;
    },
    async read(owner, id, start, end, revision) {
      if (![start, end, revision].every(Number.isSafeInteger) || start < 0 || end < start
          || end - start > 256 * 1024) throw new RangeError('Invalid document read range');
      return get(owner, id).request('read', { start, end, revision });
    },
    async pinPrintSource(owner, id, documentId, revision, expectedLength) {
      const session = get(owner, id);
      if (sessions.get(id).documentId !== documentId) throw new Error('The Print source document changed.');
      const { leaseId, length } = await session.request('pin', { revision });
      let released = false;
      const release = async () => {
        if (released) return;
        released = true;
        await session.request('unpin', { leaseId });
      };
      if (length !== expectedLength) {
        await release();
        throw new Error('The Print source length changed.');
      }
      return {
        read(start, end) {
          if (released) throw new Error('The Print source lease was released.');
          return session.request('read', { start, end, revision });
        },
        release,
      };
    },
    edit(owner, id, start, end, text, revision) {
      if (typeof text !== 'string' || text.length > 256 * 1024) throw new RangeError('Invalid document edit');
      return get(owner, id).request('edit', { start, end, text, revision });
    },
    checkout(owner, id, target, revision) { return get(owner, id).request('checkout', { target, revision }); },
    retain(owner, id, revision) { return get(owner, id).request('retain', { revision }); },
    release(owner, id, leaseId) { return get(owner, id).request('release', { leaseId }); },
    async detach(owner, id) {
      const session = get(owner, id);
      try { return await session.request('detach-client'); }
      catch (error) {
        // A broken IPC channel can be observed before the child's exit event.
        // Wait for that event so the caller can distinguish owner failure
        // from an ordinary detach error without reopening a live journal.
        if (!session.isAvailable()) {
          // A disconnected owner normally exits promptly. If it is stuck in
          // cleanup, stop it rather than leaving recovery waiting forever;
          // its journal remains the source of the acknowledged draft.
          const watchdog = setTimeout(() => { try { session.terminate(); } catch {} }, 5000);
          watchdog.unref?.();
          try { await session.waitForExit(); } finally { clearTimeout(watchdog); }
        }
        throw error;
      }
    },
    request(owner, id, type, values = {}) {
      const allowed = new Set(['status', 'read', 'edit', 'apply-edits', 'begin-edit', 'begin-multi-edit', 'edit-chunk',
        'finish-edit', 'cancel-edit', 'checkout', 'retain', 'release', 'pin', 'unpin',
        'line-to-offset', 'offset-to-line-column', 'same-source-range']);
      if (!allowed.has(type)) throw new Error('Unknown document request');
      return get(owner, id).request(type, values);
    },
    // Only main-process code can transfer a session to a replacement window.
    transfer(id, previousOwner, newOwner) {
      const entry = sessions.get(id);
      if (!entry || entry.closing || entry.owner !== previousOwner) return false;
      entry.owner = newOwner;
      if (activeByOwner.get(previousOwner) === id) activeByOwner.delete(previousOwner);
      activeByOwner.set(newOwner, id);
      return true;
    },
    async close(owner, id) {
      const entry = sessions.get(id);
      if (!entry || entry.owner !== owner || entry.closing) return false;
      entry.closing = true;
      if (activeByOwner.get(owner) === id) {
        activeByOwner.delete(owner);
        for (const [candidateId, candidate] of [...sessions].reverse()) {
          if (candidate.owner === owner && !candidate.closing) {
            activeByOwner.set(owner, candidateId);
            break;
          }
        }
      }
      try {
        await entry.session.close({ reclaimUnused: !entry.failed,
          committedSave: entry.failed ? null : entry.committedSave });
      } finally { sessions.delete(id); }
      return true;
    },
  };
}

module.exports = { createDurableSessionRegistry };
