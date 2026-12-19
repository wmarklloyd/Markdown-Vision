((root, factory) => {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MarkdownVisionPageReconstruction = api;
})(globalThis, root => {
  'use strict';

  // Pages are small, but one with embedded pictures may hold their data
  // (MAX_PAGE_SOURCE_CHARS in markdown-scan-index.js).
  const MAX_PAGE_CHARS = 64 * 1024 * 1024;
  const MAX_PENDING_REQUESTS = 128;
  const { readPageText } = root.MarkdownVisionOpenDocumentStore
    ?? (typeof require === 'function' ? require('./open-document-store.js') : {});
  const postSource = root.MarkdownVisionMarkdownPageStream?.postSource
    ?? ((worker, message) => worker.postMessage(message));
  // The definitions that text in square brackets in the source can name. Each
  // request takes its own, so no worker holds all of a document's.
  function referencesIn(source, references) {
    const named = {};
    const take = (label) => {
      const key = label.trim().replace(/\s+/g, ' ').toLowerCase().toUpperCase();
      if (Object.hasOwn(references, key)) named[key] = references[key];
    };
    const bracket = /[[\]\\]/g;
    let open = -1;
    for (let match = bracket.exec(source); match; match = bracket.exec(source)) {
      if (match[0] === '\\') bracket.lastIndex += 1;
      else if (match[0] === '[') open = match.index + 1;
      else if (open >= 0) {
        const label = source.slice(open, match.index);
        open = -1;
        take(label);
        // Without the marks of a quote that goes on in the next line, and
        // without the escapes of a table cell.
        if (label.includes('\n')) take(label.replace(/\n[ \t>]*/g, ' '));
        if (label.includes('\\|')) take(label.replaceAll('\\|', '|'));
      }
    }
    return named;
  }
  function abortError() { return new DOMException('The page request was canceled', 'AbortError'); }

  class MarkdownPageReconstruction {
    constructor({ store, documentId, revision, references, worker, options = {} }) {
      if (!store || typeof store.retainRevision !== 'function' || typeof store.readTextRange !== 'function'
          || typeof documentId !== 'string' || !documentId || !Number.isSafeInteger(revision) || revision < 0
          || store.revision !== revision || !worker || typeof worker.postMessage !== 'function'
          || !references || typeof references !== 'object' || Array.isArray(references)) {
        throw new TypeError('A current revisioned document, references, and worker are required');
      }
      this.store = store;
      this.documentId = documentId;
      this.revision = revision;
      this.worker = worker;
      this.references = references;
      this.options = options;
      this.disposed = false;
      this.pending = null;
      this.pendingCount = 0;
      this.nextId = 1;
      this.abort = new AbortController();
      this.worker.onmessage = (event) => this._receive(event.data);
      this.worker.onerror = () => this._fail(new Error('The Markdown page worker stopped'));
      this.worker.onmessageerror = () => this._fail(new Error('The Markdown page worker response could not be read'));
      this.ready = this._send({ type: 'page-context-start', documentId, revision }, 'page-context-ready');
      this.ready.catch(() => this.dispose());
      this.queue = this.ready.then(() => undefined);
      // The queue always has a rejection handler even when no page was asked for.
      this.queue.catch(() => {});
    }

    _current() {
      if (this.disposed) throw new Error('The Markdown page service is closed');
      if (this.store.revision !== this.revision) throw new Error('The Markdown page revision is stale');
    }

    _send(message, expected) {
      if (this.pending) return Promise.reject(new Error('The Markdown page worker is busy'));
      const id = this.nextId++;
      return new Promise((resolve, reject) => {
        this.pending = { id, expected, resolve, reject };
        try { postSource(this.worker, { ...message, id }); }
        catch (error) { this.pending = null; reject(error); }
      });
    }

    _receive(data) {
      const pending = this.pending;
      if (!pending || data?.id !== pending.id) return;
      this.pending = null;
      if (data.type === 'error') return pending.reject(new Error(data.message || 'Markdown page reconstruction failed'));
      if (data.type !== pending.expected || data.documentId !== this.documentId || data.revision !== this.revision) {
        return pending.reject(new Error('The Markdown page worker returned an invalid response'));
      }
      pending.resolve(data);
    }

    _fail(error) {
      if (this.pending) { this.pending.reject(error); this.pending = null; }
      this.dispose();
    }

    reconstruct(request) {
      return this._page(request, (message) => this._send({ ...message, type: 'reconstruct-page' }, 'page-reconstructed'))
        .then((result) => {
          if (typeof result.html !== 'string') throw new Error('The reconstructed Markdown page does not match its source');
          return result.html;
        });
    }

    // Counts query's matches in the page's rendered text (see
    // rendered-search.js); resolves to the worker's result.
    search({ query, locale, from = 0, allowedTags = null, returnText = false, ...request }) {
      if (typeof query !== 'string' || !query || !Number.isSafeInteger(from) || from < 0) {
        return Promise.reject(new RangeError('Invalid Markdown page search'));
      }
      return this._page(request, (message) => this._send({ ...message, type: 'search-page', query, locale, from,
        allowedTags, returnText }, 'page-searched'));
    }

    _page({ start, end, headings = [], footnotes = [], part = null, source: suppliedSource = null, signal = null }, send) {
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start
          || end - start > MAX_PAGE_CHARS || !Array.isArray(headings) || !Array.isArray(footnotes)
          || (suppliedSource !== null && (typeof suppliedSource !== 'string' || suppliedSource.length !== end - start))) {
        return Promise.reject(new RangeError('Invalid Markdown page source range or assignments'));
      }
      if (this.disposed || this.pendingCount >= MAX_PENDING_REQUESTS) {
        return Promise.reject(new Error(this.disposed ? 'The Markdown page service is closed' : 'Too many pending page requests'));
      }
      if (signal?.aborted) return Promise.reject(abortError());
      const combined = signal ? new AbortController() : null;
      const cancel = () => combined?.abort();
      if (combined) {
        signal.addEventListener('abort', cancel, { once: true });
        this.abort.signal.addEventListener('abort', cancel, { once: true });
      }
      this.pendingCount += 1;
      const operation = this.queue.then(async () => {
        this._current();
        if (signal?.aborted) throw abortError();
        const release = suppliedSource === null ? await this.store.retainRevision(this.revision) : null;
        try {
          this._current();
          if (signal?.aborted) throw abortError();
          if (suppliedSource === null && typeof release !== 'function') {
            throw new Error('The Markdown page revision could not be retained');
          }
          // Source from the pinned render can be verified without a reread.
          const readStarted = performance.now();
          const source = suppliedSource ?? await readPageText(this.store, start, end, {
            revision: this.revision, signal: combined?.signal || this.abort.signal,
          });
          this._current();
          if (signal?.aborted) throw abortError();
          if (typeof source !== 'string' || source.length !== end - start) throw new Error('The Markdown page source is incomplete');
          const reply = send({ documentId: this.documentId, revision: this.revision, sourceStart: start, source,
            headings, footnotes, ...(part ? { part } : {}), references: referencesIn(source, this.references),
            options: this.options });
          const readMs = performance.now() - readStarted;
          const result = await reply;
          if (result.timing) result.timing.read = readMs;
          this._current();
          if (signal?.aborted) throw abortError();
          if (result.sourceStart !== start || result.sourceEnd !== end) {
            throw new Error('The reconstructed Markdown page does not match its source');
          }
          return result;
        } finally {
          if (typeof release === 'function') release();
        }
      });
      this.queue = operation.then(() => undefined, () => undefined);
      const settled = operation.finally(() => {
        this.pendingCount -= 1;
        if (combined) {
          signal.removeEventListener('abort', cancel);
          this.abort.signal.removeEventListener('abort', cancel);
        }
      });
      if (!signal) return settled;
      // A running worker cannot be interrupted safely. Return cancellation to
      // the caller immediately while the queue still waits for its response.
      return new Promise((resolve, reject) => {
        const rejectCanceled = () => reject(abortError());
        signal.addEventListener('abort', rejectCanceled, { once: true });
        settled.then(resolve, reject).finally(() => signal.removeEventListener('abort', rejectCanceled));
        if (signal.aborted) rejectCanceled();
      });
    }

    dispose() {
      if (this.disposed) return;
      this.disposed = true;
      this.abort.abort();
      if (this.pending) { this.pending.reject(new Error('The Markdown page service is closed')); this.pending = null; }
      this.worker.terminate?.();
    }
  }

  return { MarkdownPageReconstruction, referencesIn, MAX_PAGE_CHARS, MAX_PENDING_REQUESTS };
});
