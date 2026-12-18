((root, factory) => {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MarkdownVisionIndexedDbInsertBuffer = api;
})(globalThis, root => {
  'use strict';

  // Holds inserted text in fixed-size IndexedDB slabs; the source tree
  // stores only slab references. The same database keeps the edit journal:
  // a record of each revision the store publishes (the edits with their
  // slabs, or a move to an earlier revision) and the base file's identity.
  // A session that ends without dispose() leaves the database behind, and
  // the next start can replay its journal onto the unchanged file.
  const SLAB_CHARS = 32 * 1024;
  const DATABASE_VERSION = 2;
  const NAME_PATTERN = /^markdown-vision-inserts-locked-[0-9a-f-]{36}$/i;

  function openDatabase(name, version) {
    return new Promise((resolve, reject) => {
      const request = version ? root.indexedDB.open(name, version) : root.indexedDB.open(name);
      request.onupgradeneeded = () => {
        const database = request.result;
        for (const store of ['slabs', 'journal', 'meta']) {
          if (!database.objectStoreNames.contains(store)) database.createObjectStore(store);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Could not open insertion storage'));
      request.onblocked = () => reject(new Error('Insertion storage could not be opened'));
    });
  }

  function requestResult(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Insertion storage request failed'));
    });
  }

  // Holds a database's lock exclusively when no live session holds it.
  // Resolves to a release function, or null when the lock is taken.
  function takeAbandonedLock(name) {
    const locks = root.navigator?.locks;
    if (!locks) return Promise.resolve(null);
    return new Promise((resolve, reject) => {
      void locks.request(name, { ifAvailable: true }, (lock) => {
        if (!lock) {
          resolve(null);
          return undefined;
        }
        return new Promise((release) => resolve(release));
      }).catch(reject);
    });
  }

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
        const database = await openDatabase(name, DATABASE_VERSION);
        return new IndexedDbInsertBuffer(name, database, unlock);
      } catch (error) {
        unlock?.();
        throw error;
      }
    }

    // Removes databases no live session holds, except those whose journal
    // can still be recovered (findRecoverable lists them).
    static async removeAbandoned() {
      await IndexedDbInsertBuffer.findRecoverable({ removeOthers: true });
    }

    // Abandoned databases with a document identity and at least one journal
    // record, newest first: { name, meta, records }. With removeOthers,
    // abandoned databases without them are removed (startup leaves that to
    // the background cleanup, so it does not delay the first document).
    static async findRecoverable({ removeOthers = false } = {}) {
      const locks = root.navigator?.locks;
      if (!locks || typeof root.indexedDB?.databases !== 'function') return [];
      const found = [];
      for (const { name } of await root.indexedDB.databases()) {
        if (!NAME_PATTERN.test(name)) continue;
        const release = await takeAbandonedLock(name);
        if (!release) continue;
        try {
          let entry = null;
          try {
            const database = await openDatabase(name);
            try {
              if (database.objectStoreNames.contains('journal') && database.objectStoreNames.contains('meta')) {
                const tx = database.transaction(['journal', 'meta'], 'readonly');
                const [meta, records] = await Promise.all([
                  requestResult(tx.objectStore('meta').get('document')),
                  requestResult(tx.objectStore('journal').count()),
                ]);
                if (meta && typeof meta === 'object' && records > 0) entry = { name, meta, records };
              }
            } finally { database.close(); }
          } catch { entry = null; }
          if (entry) found.push(entry);
          else if (removeOthers) await deleteDatabase(name).catch(() => {});
        } finally { release(); }
      }
      return found.sort((left, right) => (Number(right.meta.updatedAt) || 0) - (Number(left.meta.updatedAt) || 0));
    }

    // Removes an abandoned database the user chose not to recover.
    static async discardRecoverable(name) {
      if (!NAME_PATTERN.test(name)) return false;
      const release = await takeAbandonedLock(name);
      if (!release) return false;
      try { await deleteDatabase(name); }
      finally { release(); }
      return true;
    }

    // Takes over an abandoned database: its slabs, meta and journal records
    // (in order). New slabs and records continue after the old ones, so the
    // journal stays valid for a later recovery.
    static async adopt(name) {
      if (!NAME_PATTERN.test(name)) throw new Error('Unknown insertion storage');
      const unlock = await takeAbandonedLock(name);
      if (!unlock) throw new Error('The unsaved changes are open in another window');
      try {
        const database = await openDatabase(name, DATABASE_VERSION);
        try {
          const tx = database.transaction(['slabs', 'journal', 'meta'], 'readonly');
          const [meta, records, keys, lastSlab] = await Promise.all([
            requestResult(tx.objectStore('meta').get('document')),
            requestResult(tx.objectStore('journal').getAll()),
            requestResult(tx.objectStore('journal').getAllKeys()),
            new Promise((resolve, reject) => {
              const request = tx.objectStore('slabs').openKeyCursor(null, 'prev');
              request.onsuccess = () => resolve(request.result ? request.result.primaryKey : 0);
              request.onerror = () => reject(request.error);
            }),
          ]);
          const buffer = new IndexedDbInsertBuffer(name, database, unlock);
          buffer.nextId = Number.isSafeInteger(lastSlab) ? lastSlab : 0;
          buffer.journalSequence = keys.length ? keys[keys.length - 1] : 0;
          return { buffer, meta: meta || null, records };
        } catch (error) {
          database.close();
          throw error;
        }
      } catch (error) {
        unlock();
        throw error;
      }
    }

    constructor(name, database, unlock = null) {
      this.name = name;
      this.database = database;
      this.unlock = unlock;
      this.nextId = 0;
      this.journalSequence = 0;
      this.disposed = false;
      this.cleanup = Promise.resolve();
      this.disposePromise = null;
    }

    // The base file's identity and how to reopen it.
    writeMeta(meta) {
      return this._transaction('readwrite', (store) => store.put({ ...meta, updatedAt: Date.now() }, 'document'), 'meta');
    }

    // Resolves once the record is stored. Records are kept in order.
    appendJournal(record) {
      const key = ++this.journalSequence;
      return this._transaction('readwrite', (store) => store.put(record, key), 'journal');
    }

    // True when every slab exists, for checking a journal before replaying it.
    async hasSlabs(ids) {
      const keys = await this._transaction('readonly', (store) => store.getAllKeys());
      const present = new Set(keys);
      for (const id of ids) if (!present.has(id)) return false;
      return true;
    }

    _transaction(mode, action, storeName = 'slabs') {
      if (this.disposed) return Promise.reject(new Error('Insertion storage is closed'));
      return new Promise((resolve, reject) => {
        let tx;
        let request;
        try {
          tx = this.database.transaction(storeName, mode);
          request = action(tx.objectStore(storeName));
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

    // Deletes the storage, unless preserve is set (a recovery that has not
    // been applied yet): then it is only closed, and the journal stays for a
    // later start.
    async dispose() {
      if (!this.disposePromise) {
        this.disposePromise = (async () => {
          await this.cleanup;
          this.disposed = true;
          this.database.close();
          try { if (!this.preserve) await deleteDatabase(this.name); }
          finally { this.unlock?.(); }
        })();
      }
      return this.disposePromise;
    }
  }

  return { IndexedDbInsertBuffer, SLAB_CHARS };
});
