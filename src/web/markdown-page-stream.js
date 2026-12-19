((root, factory) => {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MarkdownVisionMarkdownPageStream = api;
})(globalThis, () => {
  'use strict';


  // Posts a message holding document text (`source`) to a worker. A string in
  // a message leaves a copy with the browser until the worker next collects
  // garbage: reading 1 GB, up to 700 MiB of them. So the text goes as bytes
  // the worker is given outright and frees as it reads them (takeSource).
  const sourceEncoder = new TextEncoder();
  const sourceDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
  function postSource(worker, message) {
    const { source, ...rest } = message;
    // Half a surrogate pair has no bytes of its own: such text goes as it is.
    if (typeof source !== 'string' || typeof source.isWellFormed !== 'function' || !source.isWellFormed()) {
      worker.postMessage(message);
      return;
    }
    const sourceBytes = sourceEncoder.encode(source);
    worker.postMessage({ ...rest, sourceBytes }, [sourceBytes.buffer]);
  }

  // The worker's side: puts the text back into the message as `source`.
  function takeSource(message) {
    if (!(message?.sourceBytes instanceof Uint8Array)) return message;
    message.source = sourceDecoder.decode(message.sourceBytes);
    freeBytes(message.sourceBytes);
    delete message.sourceBytes;
    return message;
  }

  // Frees a buffer now rather than at the next garbage collection.
  function freeBytes(bytes) {
    if (typeof bytes?.buffer?.transfer === 'function' && bytes.byteLength === bytes.buffer.byteLength) bytes.buffer.transfer(0);
  }

  // IndexedDB storage of one document's Reader: page metadata beyond its memory
  // budget, pages that went out of view, and footer pages. It is removed with
  // the Reader, or by removeAbandoned() after a run that ended abruptly.
  class MarkdownReferenceStorage {
    static async create(indexedDB, name, locks) {
      let unlock = null;
      if (locks) {
        await new Promise((resolve, reject) => {
          void locks.request(name, { mode: 'shared' }, () => new Promise(release => {
            unlock = release;
            resolve();
          })).catch(reject);
        });
      }
      try {
        const database = await new Promise((resolve, reject) => {
          const request = indexedDB.open(name, 1);
          request.onupgradeneeded = () => {
            request.result.createObjectStore('reader-footer-pages');
            request.result.createObjectStore('reader-compressed-pages');
          };
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
          request.onblocked = () => reject(new Error('Markdown reference storage could not open'));
        });
        return new MarkdownReferenceStorage(indexedDB, name, database, unlock);
      } catch (error) {
        unlock?.();
        throw error;
      }
    }

    constructor(indexedDB, name, database, unlock) {
      this.indexedDB = indexedDB;
      this.name = name;
      this.database = database;
      this.unlock = unlock;
      this.disposal = null;
    }

    _withStore(mode, action, name) {
      return new Promise((resolve, reject) => {
        const transaction = this.database.transaction(name, mode);
        transaction.oncomplete = resolve;
        transaction.onabort = () => reject(transaction.error || new Error('Markdown reference storage stopped'));
        try { action(transaction.objectStore(name)); }
        catch (error) {
          transaction.abort();
          reject(error);
        }
      });
    }

    writeReaderFooterPage(page, html) {
      return this._withStore('readwrite', store => store.put(html, page), 'reader-footer-pages');
    }

    deleteReaderFooterPages(pages) {
      return this._withStore('readwrite', store => {
        for (const page of pages) store.delete(page);
      }, 'reader-footer-pages');
    }

    writeCompressedPage(page, bytes) {
      return this._withStore('readwrite', store => store.put(bytes, page), 'reader-compressed-pages');
    }

    writeCompressedPages(entries) {
      return this._withStore('readwrite', store => {
        for (const [page, bytes] of entries) store.put(bytes, page);
      }, 'reader-compressed-pages');
    }

    async readCompressedPage(page) {
      let bytes;
      await this._withStore('readonly', store => {
        const request = store.get(page);
        request.onsuccess = () => { bytes = request.result; };
      }, 'reader-compressed-pages');
      if (!(bytes instanceof Uint8Array)) throw new Error('Missing compressed Reader page');
      return bytes;
    }

    async readReaderFooterPage(page) {
      let html;
      await this._withStore('readonly', store => {
        const request = store.get(page);
        request.onsuccess = () => { html = request.result; };
      }, 'reader-footer-pages');
      return html;
    }

    dispose() {
      if (this.disposal) return this.disposal;
      this.database.close();
      this.disposal = MarkdownReferenceStorage.remove(this.indexedDB, this.name).finally(() => this.unlock?.());
      return this.disposal;
    }

    static remove(indexedDB, name) {
      return new Promise((resolve, reject) => {
        const request = indexedDB.deleteDatabase(name);
        request.onsuccess = resolve;
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('Markdown reference storage was still open'));
      });
    }

    static async removeAbandoned(indexedDB, locks) {
      if (!locks || typeof indexedDB.databases !== 'function') return;
      const databases = await indexedDB.databases();
      for (const { name } of databases) {
        if (!/^markdown-vision-references-locked-[0-9a-f-]{36}$/i.test(name)) continue;
        await locks.request(name, { ifAvailable: true }, async lock => {
          if (lock) await MarkdownReferenceStorage.remove(indexedDB, name);
        }).catch(() => {});
      }
    }
  }

  return { MarkdownReferenceStorage, postSource, takeSource };
});
