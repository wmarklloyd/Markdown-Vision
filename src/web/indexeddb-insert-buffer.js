((root, factory) => {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MarkdownVisionIndexedDbInsertBuffer = api;
})(globalThis, root => {
  'use strict';

  // This backend is not selected by the app yet. It holds inserted text in
  // fixed-size IndexedDB slabs; the source tree stores only slab references.
  const SLAB_CHARS = 32 * 1024;

  function abortIfNeeded(signal) {
    if (signal?.aborted) throw new DOMException('The operation was cancelled', 'AbortError');
  }

  function deleteDatabase(name) {
    return new Promise((resolve, reject) => {
      const request = root.indexedDB.deleteDatabase(name);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error || new Error('Could not remove insertion storage'));
      request.onblocked = () => reject(new Error('Insertion storage is still open'));
    });
  }

  class IndexedDbInsertBuffer {
    static async create() {
      if (!root.indexedDB || typeof root.crypto?.randomUUID !== 'function') {
        throw new Error('Persistent insertion storage is unavailable');
      }
      const locks = root.navigator?.locks;
      const name = `markdown-vision-inserts-${locks ? 'locked-' : ''}${root.crypto.randomUUID()}`;
      let unlock = null;
      if (locks) await new Promise((resolve, reject) => {
        void locks.request(name, { mode: 'shared' }, () => new Promise(release => {
          unlock = release;
          resolve();
        })).catch(reject);
      });
      try {
        const database = await new Promise((resolve, reject) => {
          const request = root.indexedDB.open(name, 1);
          request.onupgradeneeded = () => request.result.createObjectStore('slabs');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error || new Error('Could not open insertion storage'));
          request.onblocked = () => reject(new Error('Insertion storage could not be opened'));
        });
        return new IndexedDbInsertBuffer(name, database, unlock);
      } catch (error) {
        unlock?.();
        throw error;
      }
    }

    static async removeAbandoned() {
      const locks = root.navigator?.locks;
      if (!locks || typeof root.indexedDB?.databases !== 'function') return;
      for (const { name } of await root.indexedDB.databases()) {
        if (!/^markdown-vision-inserts-locked-[0-9a-f-]{36}$/i.test(name)) continue;
        await locks.request(name, { ifAvailable: true }, async lock => {
          if (lock) await deleteDatabase(name);
        });
      }
    }

    constructor(name, database, unlock = null) {
      this.name = name;
      this.database = database;
      this.unlock = unlock;
      this.nextId = 0;
      this.disposed = false;
      this.cleanup = Promise.resolve();
      this.disposePromise = null;
    }

    _transaction(mode, action) {
      if (this.disposed) return Promise.reject(new Error('Insertion storage is closed'));
      return new Promise((resolve, reject) => {
        let tx;
        let request;
        try {
          tx = this.database.transaction('slabs', mode);
          request = action(tx.objectStore('slabs'));
        } catch (error) { reject(error); return; }
        tx.oncomplete = () => resolve(request?.result);
        tx.onabort = () => reject(tx.error || request?.error || new Error('Insertion storage transaction failed'));
        tx.onerror = () => {};
      });
    }

    async _remove(ids) {
      if (!ids.length || this.disposed) return;
      await this._transaction('readwrite', store => {
        let last;
        for (const id of ids) last = store.delete(id);
        return last;
      });
    }

    async prepare(text, signal) {
      async function* chunks() { yield text; }
      return this.prepareStream(chunks(), signal);
    }

    async prepareStream(chunks, signal) {
      const pieces = [];
      const ids = [];
      let parts = [];
      let buffered = 0;
      const flush = async () => {
        if (!buffered) return;
        abortIfNeeded(signal);
        const text = parts.join('');
        parts = [];
        buffered = 0;
        const data = new Uint16Array(text.length);
        let newlines = 0;
        for (let index = 0; index < text.length; index++) {
          const code = text.charCodeAt(index);
          data[index] = code;
          if (code === 10) newlines++;
        }
        const id = ++this.nextId;
        if (!Number.isSafeInteger(id)) throw new RangeError('Insertion storage has too many slabs');
        await this._transaction('readwrite', store => store.put(data, id));
        ids.push(id);
        pieces.push({ kind: 'inserted', buffer: { id, length: data.length }, start: 0, length: data.length, newlines });
      };
      try {
        for await (const text of chunks) {
          abortIfNeeded(signal);
          if (typeof text !== 'string') throw new TypeError('Insertion chunks must be strings');
          for (let offset = 0; offset < text.length;) {
            const count = Math.min(SLAB_CHARS - buffered, text.length - offset);
            parts.push(text.slice(offset, offset + count));
            buffered += count;
            offset += count;
            if (buffered === SLAB_CHARS) await flush();
          }
        }
        await flush();
        abortIfNeeded(signal);
      } catch (error) {
        try { await this._remove(ids); } catch { /* Preserve the original failure. */ }
        throw error;
      }
      let settled = false;
      return { pieces,
        commit() { settled = true; },
        rollback: () => {
          if (settled) return;
          settled = true;
          this.cleanup = this.cleanup.then(() => this._remove(ids)).catch(() => {});
        },
      };
    }

    async read(slab, start, end) {
      if (!slab || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)
          || start < 0 || end < start || end > slab.length) throw new RangeError('Invalid inserted-text range');
      const data = await this._transaction('readonly', store => store.get(slab.id));
      if (!(data instanceof Uint16Array) || data.length !== slab.length) throw new Error('An insertion slab is unavailable');
      const parts = [];
      for (let offset = start; offset < end; offset += 8192) {
        parts.push(String.fromCharCode(...data.subarray(offset, Math.min(end, offset + 8192))));
      }
      return parts.join('');
    }

    async countNewlines(slab, start, end) {
      const text = await this.read(slab, start, end);
      let count = 0;
      for (let index = 0; index < text.length; index++) if (text.charCodeAt(index) === 10) count++;
      return count;
    }

    async findNthNewline(slab, start, length, ordinal) {
      const text = await this.read(slab, start, start + length);
      let position = -1;
      for (let index = 0; index <= ordinal; index++) {
        position = text.indexOf('\n', position + 1);
        if (position < 0) return -1;
      }
      return position;
    }

    getSlabId(slab) {
      if (!slab || !Number.isSafeInteger(slab.id) || slab.id < 1) throw new RangeError('Invalid insertion slab');
      return slab.id;
    }

    // Delete only IDs at or below a captured high-water mark. Later edits
    // use higher IDs and therefore cannot be collected by an older sweep.
    async collectGarbage(liveIds, through, { signal, batchSize = 256 } = {}) {
      if (!(liveIds instanceof Set) || !Number.isSafeInteger(through) || through < 0
          || !Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 4096) {
        throw new TypeError('Invalid insertion-storage collection request');
      }
      let last = 0;
      let removed = 0;
      while (last < through) {
        abortIfNeeded(signal);
        const result = await new Promise((resolve, reject) => {
          if (this.disposed) return reject(new Error('Insertion storage is closed'));
          let tx;
          let scanned = 0;
          let deleted = 0;
          let lastKey = last;
          const abort = () => { try { tx?.abort(); } catch {} };
          try {
            tx = this.database.transaction('slabs', 'readwrite');
            signal?.addEventListener('abort', abort, { once: true });
            const store = tx.objectStore('slabs');
            const cursor = store.openKeyCursor(root.IDBKeyRange.bound(last, through, true, false));
            cursor.onsuccess = () => {
              const item = cursor.result;
              if (!item) return;
              lastKey = item.primaryKey;
              scanned++;
              if (!liveIds.has(lastKey)) { store.delete(lastKey); deleted++; }
              if (scanned < batchSize) item.continue();
            };
            tx.oncomplete = () => { signal?.removeEventListener('abort', abort); resolve({ scanned, deleted, lastKey }); };
            tx.onabort = () => {
              signal?.removeEventListener('abort', abort);
              reject(signal?.aborted ? new DOMException('The operation was cancelled', 'AbortError')
                : tx.error || new Error('Insertion-storage collection failed'));
            };
            tx.onerror = () => {};
            if (signal?.aborted) abort();
          } catch (error) { signal?.removeEventListener('abort', abort); reject(error); }
        });
        removed += result.deleted;
        if (!result.scanned) break;
        last = result.lastKey;
      }
      return { removed };
    }

    async dispose() {
      if (!this.disposePromise) {
        this.disposePromise = (async () => {
          await this.cleanup;
          this.disposed = true;
          this.database.close();
          try { await deleteDatabase(this.name); }
          finally { this.unlock?.(); }
        })();
      }
      return this.disposePromise;
    }
  }

  return { IndexedDbInsertBuffer, SLAB_CHARS };
});
