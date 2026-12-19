'use strict';
// DocumentCore: the one document engine every feature programs against.
//
// The same calls serve a 2 KB note and a 1 GB file. A host file arrives as a
// byte session (open, readRange, save stream); text typed or pasted into an
// untitled document becomes an in-memory byte session, so both take the same
// path through OpenDocumentStore.
//
// Phase 1 of docs/project/CORE_ENGINE_AUDIT_AND_PLAN_2026-12-17.md delivers:
//   DocumentCore.open(session | text), doc.current() revisions with read,
//   iterate, lineAt and offsetAt, doc.apply(), doc.save(), doc.on(), and
//   doc.uiState and doc.governor.
// Later phases add Undo and Redo as revision moves and the journal (Phase 2),
// rev.blocks() and rev.render() (Phase 3), and rev.find() (Phase 4).
(function exposeDocumentCore(root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MarkdownVisionDocumentCore = api;
})(typeof self !== 'undefined' ? self : globalThis, function createDocumentCore(root) {
  const TEXT_SESSION_CHUNK_BYTES = 256 * 1024;

  function storeApi() {
    const api = root?.MarkdownVisionOpenDocumentStore
      || (typeof require === 'function' ? require('./open-document-store.js') : null);
    if (!api?.OpenDocumentStore) throw new Error('OpenDocumentStore is not loaded');
    return api;
  }

  // An untitled or pasted document as a byte session. It reports no content
  // hash, so Save always goes to Save As through the host.
  function createTextSession(text, { chunkBytes = TEXT_SESSION_CHUNK_BYTES } = {}) {
    if (typeof text !== 'string') throw new TypeError('Document text must be a string');
    const bytes = new TextEncoder().encode(text);
    return {
      byteLength: bytes.length,
      chunkBytes,
      residentBytes: bytes,
      async readRange(offset) {
        return bytes.slice(offset, Math.min(bytes.length, offset + chunkBytes));
      },
      async closeSession() {},
    };
  }

  // Interactive state the UI must not keep in the DOM, keyed by the source
  // offset of what it belongs to (a Reader page, a code block, a task item).
  // Values are small and sparse: only what the reader changed is recorded.
  class UiState {
    constructor() {
      this._scopes = new Map();
      this._entries = 0;
    }

    get size() { return this._entries; }

    get(offset, key) { return this._scopes.get(offset)?.get(key); }

    set(offset, key, value) {
      if (value === undefined || value === null) {
        this.delete(offset, key);
        return;
      }
      let scope = this._scopes.get(offset);
      if (!scope) {
        scope = new Map();
        this._scopes.set(offset, scope);
      }
      if (!scope.has(key)) this._entries += 1;
      scope.set(key, value);
    }

    delete(offset, key) {
      const scope = this._scopes.get(offset);
      if (!scope?.has(key)) return false;
      scope.delete(key);
      this._entries -= 1;
      if (!scope.size) this._scopes.delete(offset);
      return true;
    }

    // Removes one key from every offset, for a consumer whose offsets expire
    // together (a Reader rendering of one revision).
    deleteKey(key) {
      for (const offset of [...this._scopes.keys()]) this.delete(offset, key);
    }

    clear() {
      this._scopes.clear();
      this._entries = 0;
    }
  }

  // One memory budget for everything the document keeps resident. Consumers
  // register a reader of their current usage; the governor reports the total
  // and tells each consumer how much it may hold.
  class Governor {
    constructor({ residentBytes = 512 * 1024 * 1024 } = {}) {
      this.residentBytes = residentBytes;
      this._consumers = new Map();
    }

    register(name, { usage, limitShare = 1 } = {}) {
      if (typeof usage !== 'function') throw new TypeError('A consumer needs a usage reader');
      this._consumers.set(name, { usage, limitShare });
      return () => this._consumers.delete(name);
    }

    limitFor(name) {
      const consumer = this._consumers.get(name);
      if (!consumer) return 0;
      let shares = 0;
      for (const entry of this._consumers.values()) shares += entry.limitShare;
      return Math.floor(this.residentBytes * consumer.limitShare / Math.max(1, shares));
    }

    usage() {
      const consumers = {};
      let total = 0;
      for (const [name, consumer] of this._consumers) {
        let bytes = 0;
        try { bytes = Math.max(0, Number(consumer.usage()) || 0); } catch {}
        consumers[name] = bytes;
        total += bytes;
      }
      return { total, budget: this.residentBytes, consumers };
    }
  }

  // An immutable, leased view of one revision. Release it when done; the
  // store keeps the revision's pieces until every lease is released.
  class Revision {
    constructor(core, id) {
      this._core = core;
      this.id = id;
      this.length = core.store.lengthAtRevision(id);
      this._release = core.store.retainRevision(id);
    }

    get released() { return this._release === null; }

    _assertLeased() {
      if (!this._release) throw new Error('This document revision was released');
    }

    read(start = 0, end = this.length, { signal, maxChars } = {}) {
      this._assertLeased();
      return this._core.store.readTextRange(start, end, {
        revision: this.id, signal, maxChars: maxChars ?? Math.max(1, end - start),
      });
    }

    // Async iterator of bounded text windows that never split a surrogate pair.
    iterate(start = 0, end = this.length, { signal, chunkChars } = {}) {
      this._assertLeased();
      const store = this._core.store;
      const { readRevisionWindows } = storeApi();
      return readRevisionWindows(this.length, store.maxMaterializedChars,
        (from, to) => store.readTextRange(from, to, { revision: this.id, signal, maxChars: to - from }),
        { start, end, signal, chunkChars });
    }

    async lineAt(offset) {
      this._assertLeased();
      return (await this._core.store.offsetToLineColumn(offset, { revision: this.id })).line;
    }

    offsetAt(line) {
      this._assertLeased();
      return this._core.store.lineToOffset(line, { revision: this.id });
    }

    release() {
      if (!this._release) return false;
      const release = this._release;
      this._release = null;
      return release();
    }
  }

  class DocumentCore {
    constructor(store, { governor } = {}) {
      this.store = store;
      this.uiState = new UiState();
      this.governor = governor || new Governor();
      this._listeners = new Map();
      this._disposed = false;
      // An adopted store may already be open and carry no ready promise.
      this.ready = Promise.resolve(store.ready).then(() => this);
    }

    // A host byte session, or a string for an untitled or pasted document.
    static open(source, options = {}) {
      const session = typeof source === 'string' ? createTextSession(source) : source;
      const { OpenDocumentStore } = storeApi();
      return new DocumentCore(OpenDocumentStore.open(session, options.store), options);
    }

    // Adopts a store that a host adapter already opened.
    static fromStore(store, options = {}) {
      if (!store || typeof store.readTextRange !== 'function') throw new TypeError('An open document store is required');
      return new DocumentCore(store, options);
    }

    get revisionId() { return this.store.revision; }
    get length() { return this.store.length; }
    get canEdit() { return this.store.canEdit; }
    get encoding() { return this.store.encoding; }

    current() {
      this._assertOpen();
      return new Revision(this, this.store.revision);
    }

    on(event, handler) {
      if (typeof handler !== 'function') throw new TypeError('An event handler is required');
      if (!this._listeners.has(event)) this._listeners.set(event, new Set());
      this._listeners.get(event).add(handler);
      return () => this._listeners.get(event)?.delete(handler);
    }

    _emit(event, detail) {
      for (const handler of this._listeners.get(event) || []) {
        try { handler(detail); } catch (error) { console.error(`DocumentCore ${event} handler failed:`, error); }
      }
    }

    // Non-overlapping { start, end, text } edits in current-revision offsets,
    // applied as one revision.
    async apply(edits, { label = '', signal, baseRevision } = {}) {
      this._assertOpen();
      const result = await this.store.applyEdits(edits, { signal, baseRevision });
      this._emit('revision', { ...result, label });
      return result;
    }

    // Streams a revision through the host's save contract.
    async save({ host, as = false, signal, revision } = {}) {
      this._assertOpen();
      const result = await this.store.saveRevision(host, { saveAs: as, signal, revision });
      this._emit('saved', result);
      return result;
    }

    _assertOpen() {
      if (this._disposed) throw new Error('This document was closed');
    }

    async dispose() {
      if (this._disposed) return;
      this._disposed = true;
      this.uiState.clear();
      this._listeners.clear();
      await this.store.dispose();
    }
  }

  return { DocumentCore, Revision, UiState, Governor, createTextSession };
});
