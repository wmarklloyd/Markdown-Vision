((root, factory) => {
  const api = factory(typeof module === 'object' && module.exports
    ? require('./open-document-store.js') : root.MarkdownVisionOpenDocumentStore);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MarkdownVisionRemoteDocumentStore = api;
})(globalThis, sourceStore => {
  'use strict';
  const { writeEncodedTextRanges } = sourceStore;
  const withRemoteReadBudget = sourceStore.createTextReadBudget();

  // The owner is authoritative. Local metadata changes only after an owner
  // acknowledges a transaction, and range reads always name a revision.
  class RemoteDocumentStore {
    constructor(bridge, initial) {
      this.bridge = bridge;
      this.ownerSessionId = initial.id;
      this.ready = Promise.resolve();
      this.maxRetainedRevisions = 256;
      this.lengths = new Map();
      this.leases = new Map();
      this.readPins = new Map();
      this._update(initial);
    }

    _update(state) {
      if (!Number.isSafeInteger(state?.revision) || !Number.isSafeInteger(state?.length)) {
        throw new Error('The document owner returned invalid revision metadata');
      }
      this.revision = state.revision;
      this.length = state.length;
      this.encoding = state.encoding;
      this.canEdit = state.canEdit;
      this.needsDocumentContext = state.needsDocumentContext;
      this.lengths.set(state.revision, state.length);
      this._trimLengths();
      return state;
    }

    _trimLengths() {
      for (const revision of this.lengths.keys()) {
        if (this.lengths.size <= this.maxRetainedRevisions) break;
        if (revision !== this.revision && !this.leases.has(revision) && !this.readPins.has(revision)) this.lengths.delete(revision);
      }
    }

    lengthAtRevision(revision) {
      if (!this.lengths.has(revision)) throw new RangeError('The document revision length is unavailable');
      return this.lengths.get(revision);
    }

    async retainRevision(revision = this.revision) {
      return this._retainRevision(revision, false);
    }

    async retainHistoryRevision(revision = this.revision) {
      return this._retainRevision(revision, true);
    }

    async _retainRevision(revision, durable) {
      // Render, search and print leases only need to live as long as the
      // connected renderer. Undo history must also survive owner replay, so
      // it uses the journaled lease protocol instead.
      const { leaseId } = await (durable ? this.bridge.retain(revision) : this.bridge.pin(revision));
      this.leases.set(revision, (this.leases.get(revision) || 0) + 1);
      let released = false;
      return () => {
        if (released) return false;
        released = true;
        const remaining = this.leases.get(revision) - 1;
        if (remaining) this.leases.set(revision, remaining);
        else this.leases.delete(revision);
        this._trimLengths();
        // Release is queued by the owner. A failed release must not turn into
        // an unhandled promise rejection during editor cleanup.
        void (durable ? this.bridge.release(leaseId) : this.bridge.unpin(leaseId)).catch(() => {});
        return true;
      };
    }

    releaseRevision() { return false; }

    async _pinForRead(revision) {
      let pin = this.readPins.get(revision);
      if (!pin) {
        pin = { ready: this.bridge.pin(revision), readers: 0 };
        this.readPins.set(revision, pin);
      }
      pin.readers += 1;
      let lease;
      try { lease = await pin.ready; }
      catch (error) {
        if (this.readPins.get(revision) === pin) this.readPins.delete(revision);
        this._trimLengths();
        throw error;
      }
      return async () => {
        if (--pin.readers) return;
        this.readPins.delete(revision);
        this._trimLengths();
        await this.bridge.unpin(lease.leaseId);
      };
    }

    sameSourceRange(leftRevision, leftStart, rightRevision, rightStart, length) {
      return this.bridge.sameSourceRange({ leftRevision, leftStart, rightRevision, rightStart, length });
    }

    lineToOffset(line, options = {}) {
      options.signal?.throwIfAborted();
      return this.bridge.lineToOffset(line, options.revision ?? this.revision);
    }

    offsetToLineColumn(offset, options = {}) {
      options.signal?.throwIfAborted();
      return this.bridge.offsetToLineColumn(offset, options.revision ?? this.revision);
    }

    async readTextRange(start, end, options = {}) {
      const revision = options.revision ?? this.revision;
      if (options.signal?.aborted) throw options.signal.reason;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start
          || end > this.lengthAtRevision(revision)) throw new RangeError('Invalid document range');
      if (end - start > sourceStore.materializedReadLimit(options.maxChars)) {
        throw new RangeError('Use iterateTextRanges for a large document range');
      }
      const release = await this._pinForRead(revision);
      try {
        return await withRemoteReadBudget(end - start, options.signal,
          () => this._collectRemoteText(start, end, revision, options.signal));
      } finally { await release(); }
    }

    async _collectRemoteText(start, end, revision, signal) {
        const chunks = [];
        for (let offset = start; offset < end;) {
          signal?.throwIfAborted();
          const next = offset + Math.min(end - offset, 256 * 1024);
          const text = await this.bridge.read(offset, next, revision);
          if (typeof text !== 'string' || text.length !== next - offset) throw new Error('Incomplete document range');
          chunks.push(text);
          offset = next;
        }
        signal?.throwIfAborted();
        return chunks.join('');
    }

    async replaceRange(start, end, text, options = {}) {
      if (options.signal?.aborted) throw options.signal.reason;
      const revision = options.baseRevision ?? this.revision;
      if (text.length <= 256 * 1024) return this._update(await this.bridge.edit(start, end, text, revision));
      await this.bridge.beginEdit(start, end, text.length, revision);
      try {
        for (let offset = 0; offset < text.length; offset += 64 * 1024) {
          if (options.signal?.aborted) throw options.signal.reason;
          await this.bridge.editChunk(text.slice(offset, offset + 64 * 1024));
        }
        if (options.signal?.aborted) throw options.signal.reason;
        return this._update(await this.bridge.finishEdit());
      } catch (error) {
        await this.bridge.cancelEdit().catch(() => {});
        throw error;
      }
    }

    async replaceRangeFromChunks(start, end, chunks, textLength, options = {}) {
      if (!Number.isSafeInteger(textLength) || textLength < 0) throw new RangeError('Invalid streamed edit length');
      if (!chunks || typeof chunks[Symbol.asyncIterator] !== 'function') {
        throw new TypeError('Replacement chunks must be an async iterable');
      }
      options.signal?.throwIfAborted();
      const revision = options.baseRevision ?? this.revision;
      await this.bridge.beginEdit(start, end, textLength, revision);
      let written = 0;
      try {
        for await (const chunk of chunks) {
          options.signal?.throwIfAborted();
          if (typeof chunk !== 'string' || written + chunk.length > textLength) {
            throw new RangeError('Invalid streamed edit chunk');
          }
          for (let offset = 0; offset < chunk.length; offset += 64 * 1024) {
            options.signal?.throwIfAborted();
            await this.bridge.editChunk(chunk.slice(offset, offset + 64 * 1024));
          }
          written += chunk.length;
        }
        options.signal?.throwIfAborted();
        if (written !== textLength) throw new RangeError('Incomplete streamed edit');
        return this._update(await this.bridge.finishEdit());
      } catch (error) {
        await this.bridge.cancelEdit().catch(() => {});
        throw error;
      }
    }

    async checkoutRevision(revision) {
      return this._update(await this.bridge.checkout(revision, this.revision));
    }

    async dispose() { await this.bridge.close(); }

    async acceptSavedFileSession(fileSession, revision) {
      if (!fileSession) return false;
      await this.bridge.acceptSavedFileSession(fileSession, revision);
      return true;
    }

    async applyEdits(edits, options = {}) {
      options.signal?.throwIfAborted();
      if (!Array.isArray(edits) || edits.some(edit => typeof edit?.text !== 'string')) {
        throw new TypeError('Document edits must contain replacement text');
      }
      const revision = options.baseRevision ?? this.revision;
      const metadata = edits.map(edit => ({ start: edit.start, end: edit.end, textLength: edit.text.length }));
      await this.bridge.beginMultiEdit(metadata, revision);
      try {
        for (const edit of edits) {
          for (let offset = 0; offset < edit.text.length; offset += 64 * 1024) {
            options.signal?.throwIfAborted();
            await this.bridge.editChunk(edit.text.slice(offset, offset + 64 * 1024));
          }
        }
        options.signal?.throwIfAborted();
        return this._update(await this.bridge.finishEdit());
      } catch (error) {
        await this.bridge.cancelEdit().catch(() => {});
        throw error;
      }
    }

    async *iterateTextRanges(options = {}) {
      const revision = options.revision ?? this.revision;
      const length = this.lengthAtRevision(revision);
      const release = await this._pinForRead(revision);
      try {
        yield* sourceStore.readRevisionWindows(length, 256 * 1024 - 1,
          (start, end) => withRemoteReadBudget(end - start, options.signal,
            () => this.bridge.read(start, end, revision)), options);
      } finally { await release(); }
    }

    async saveRevision(host, options = {}) {
      const revision = options.revision ?? this.revision;
      const release = await this.retainRevision(revision);
      const totalChars = this.lengthAtRevision(revision);
      const bom = options.bom ?? this.encoding.bom;
      const lineEnding = options.lineEnding ?? this.encoding.lineEnding;
      if (typeof bom !== 'boolean' || !['\n', '\r\n', '\r'].includes(lineEnding)) {
        release();
        throw new TypeError('Invalid document encoding');
      }
      let saveId;
      let committing = false;
      try {
        options.signal?.throwIfAborted();
        const begin = options.saveAs ? host.beginSaveAs : host.beginSave;
        const started = options.startedSave ?? await begin.call(host, {
          documentId: options.documentId ?? null, revision, bom, lineEnding, ...(options.beginMetadata || {}),
        });
        if (started?.status === 'canceled' || started?.status === 'cancelled') {
          return { revision, writtenChars: 0, writtenBytes: 0, chunkCount: 0, result: started };
        }
        saveId = typeof started === 'string' ? started : started?.saveId;
        if (!saveId || (started?.status && started.status !== 'ready')) throw new Error('The host could not begin saving');
        let sequence = 0;
        const ranges = this.iterateTextRanges({ revision, signal: options.signal, chunkChars: options.chunkChars });
        const written = await writeEncodedTextRanges(ranges, async (bytes, progress) => {
          const accepted = await host.writeSaveChunk(saveId, sequence, bytes, progress);
          if (accepted === false || accepted?.status === 'error') {
            throw new Error(accepted?.message || 'The host rejected a save chunk');
          }
          sequence += 1;
          options.onProgress?.({ ...progress, writtenChars: progress.writtenChars + progress.chunkChars,
            writtenBytes: progress.writtenBytes + bytes.length, sequence, chunkBytes: bytes.length });
        }, { revision, totalChars, bom, lineEnding, signal: options.signal, onTextChunk: options.onTextChunk });
        options.signal?.throwIfAborted();
        const metadata = typeof options.commitMetadata === 'function'
          ? await options.commitMetadata({ revision, written, chunkCount: sequence }) : options.commitMetadata || {};
        options.signal?.throwIfAborted();
        options.onCommit?.({ revision, written, chunkCount: sequence });
        options.signal?.throwIfAborted();
        committing = true;
        const result = await host.commitSave(saveId, { revision, chunkCount: sequence, writtenBytes: written.writtenBytes,
          ...metadata });
        if (result === false || result?.status === 'error') throw new Error('The host could not commit the saved file');
        return { ...written, chunkCount: sequence, result };
      } catch (error) {
        if (saveId && !committing) await host.cancelSave(saveId).catch(() => {});
        throw error;
      } finally { release(); }
    }
  }

  return { RemoteDocumentStore };
});
