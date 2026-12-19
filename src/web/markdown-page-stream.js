((root, factory) => {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MarkdownVisionMarkdownPageStream = api;
})(globalThis, () => {
  'use strict';

  const MAX_PAGE_CHARS = 256 * 1024;
  const MAX_CARRY_CHARS = 1024 * 1024;
  const PLAIN_PARAGRAPH_LINKIFY_TAIL_CHARS = 512;
  const MAX_PLAIN_PARAGRAPH_CHUNK_CHARS = 32 * 1024;
  const MAX_SOURCE_BLOCK_CHUNK_CHARS = 64 * 1024;
  const MAX_CONTEXT_ENTRIES = 250_000;
  const MAX_CONTEXT_CHARACTERS = 32 * 1024 * 1024;
  const REFERENCE_LOOKUP_KEYS = 256;
  const REFERENCE_TRANSFER_CHARS = 256 * 1024;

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

  function validReferenceLookupKeys(keys) {
    return Array.isArray(keys) && keys.length > 0 && keys.length <= REFERENCE_LOOKUP_KEYS
      && keys.every(key => typeof key === 'string' && key.length > 0)
      && keys.reduce((units, key) => units + key.length, 0) <= MAX_CARRY_CHARS;
  }

  function validReferenceLookupResult(keys, result) {
    const { consumed, entries } = result || {};
    if (!Number.isSafeInteger(consumed) || consumed < 1 || consumed > keys.length || !Array.isArray(entries)) return false;
    const requestedKeys = new Set(keys.slice(0, consumed));
    let chars = 0;
    for (const entry of entries) {
      if (!Array.isArray(entry) || entry.length !== 2 || !requestedKeys.delete(entry[0])
          || typeof entry[1]?.href !== 'string' || typeof entry[1]?.title !== 'string') return false;
      chars += entry[0].length + entry[1].href.length + entry[1].title.length;
    }
    return entries.length <= 1 || chars <= REFERENCE_TRANSFER_CHARS;
  }

  function boundedSemanticContextJson(context) {
    if (!context) return null;
    const limit = 128 * 1024;
    const { references, footnotes, anchorAliases } = context;
    let remaining = limit;
    for (const record of [references, footnotes?.refs, anchorAliases]) {
      for (const key in record) {
        if (!Object.hasOwn(record, key)) continue;
        const value = record[key];
        remaining -= 64 + 6 * (key.length + (typeof value === 'string' ? value.length
          : (value?.href?.length || 0) + (value?.title?.length || 0)));
        if (remaining < 0) return null;
      }
    }
    const refs = Object.fromEntries(Object.keys(footnotes?.refs || {}).map(label => [label, -1]));
    const json = JSON.stringify({ references, footnotes: { refs }, anchorAliases });
    return json.length <= limit ? json : null;
  }

  class MarkdownContextBudgetExceededError extends Error {
    constructor() {
      super('Document cross-reference metadata exceeds the safe memory budget');
      this.name = 'MarkdownContextBudgetExceededError';
      this.code = 'MARKDOWN_CONTEXT_LIMIT';
    }
  }

  // References use normalized Markdown-it keys. A generation belongs to one
  // parser job and is accessed a page at a time after collection is complete.
  class MarkdownReferenceStorage {
    static async _open(indexedDB, name, locks, create) {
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
            if (create) {
              request.result.createObjectStore('definitions');
              request.result.createObjectStore('heading-ids');
              request.result.createObjectStore('heading-aliases');
              request.result.createObjectStore('footnote-labels');
              request.result.createObjectStore('footnote-bodies');
              request.result.createObjectStore('reader-footer-pages');
              request.result.createObjectStore('reader-compressed-pages');
              request.result.createObjectStore('backtick-positions');
              const occurrences = request.result.createObjectStore('footnote-occurrences', { keyPath: 'id' });
              occurrences.createIndex('label', 'label', { unique: true });
            } else request.transaction.abort();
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

    static create(indexedDB, name, locks) {
      return this._open(indexedDB, name, locks, true);
    }

    static openExisting(indexedDB, name, locks) {
      return this._open(indexedDB, name, locks, false);
    }

    constructor(indexedDB, name, database, unlock) {
      this.indexedDB = indexedDB;
      this.name = name;
      this.database = database;
      this.unlock = unlock;
      this.disposal = null;
    }

    _withStore(mode, action, name = 'definitions') {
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

    async addFirst(entries) {
      await this._withStore('readwrite', store => {
        for (const [key, value] of entries) {
          const request = store.add(value, key);
          request.onerror = event => {
            // Duplicate definitions keep the first destination in source order.
            if (request.error?.name === 'ConstraintError') event.preventDefault();
          };
        }
      });
    }

    async get(keys, name = 'definitions') {
      const results = new Map();
      await this._withStore('readonly', store => {
        for (const key of keys) {
          const request = store.get(key);
          request.onsuccess = () => results.set(key, request.result);
        }
      }, name);
      return results;
    }

    writeBacktickPositions(entries) {
      return this._withStore('readwrite', store => {
        for (const [width, position] of entries) store.put(position, width);
      }, 'backtick-positions');
    }

    clearBacktickPositions() {
      return this._withStore('readwrite', store => store.clear(), 'backtick-positions');
    }

    // Size the transport by returned values. A destination or title can be
    // much longer than its label, so a fixed key count alone is insufficient.
    async readTransfer(keys) {
      let consumed = 0;
      let chars = 0;
      const entries = [];
      await this._withStore('readonly', store => {
        const next = () => {
          if (consumed === keys.length) return;
          const key = keys[consumed];
          const request = store.get(key);
          request.onsuccess = () => {
            const value = request.result;
            const size = value ? key.length + value.href.length + value.title.length : 0;
            if (consumed && chars + size > REFERENCE_TRANSFER_CHARS) return;
            if (value) entries.push([key, value]);
            chars += size;
            consumed += 1;
            next();
          };
        };
        next();
      });
      return { consumed, entries };
    }

    async seedHeadingIds(ids, suffixes) {
      await this._withStore('readwrite', store => {
        for (const id of ids) store.put(true, ['id', id]);
        for (const [base, suffix] of suffixes) store.put(suffix, ['suffix', base]);
      }, 'heading-ids');
    }

    async writeHeadingAliases(pass, aliases) {
      await this._withStore('readwrite', store => {
        for (const [label, id] of aliases) store.put(id, [pass, label]);
      }, 'heading-aliases');
    }

    async readHeadingAliases(pass, labels) {
      const aliases = new Map();
      await this._withStore('readonly', store => {
        for (const label of labels) {
          const request = store.get([pass, label]);
          request.onsuccess = () => {
            if (typeof request.result === 'string') aliases.set(label, request.result);
          };
        }
      }, 'heading-aliases');
      return aliases;
    }

    async writeFootnoteLabels(labels) {
      await this._withStore('readwrite', store => {
        for (const label of labels) store.put(true, label);
      }, 'footnote-labels');
    }

    async readFootnoteLabels(labels) {
      const known = new Set();
      await this._withStore('readonly', store => {
        for (const label of labels) {
          const request = store.get(label);
          request.onsuccess = () => {
            if (request.result === true) known.add(label);
          };
        }
      }, 'footnote-labels');
      return known;
    }

    async writeFootnoteBodies(bodies) {
      await this._withStore('readwrite', store => {
        for (const [label, body] of bodies) store.put(body, label);
      }, 'footnote-bodies');
    }

    async readFootnoteBodies(labels) {
      const bodies = new Map();
      await this._withStore('readonly', store => {
        for (const label of labels) {
          const request = store.get(label);
          request.onsuccess = () => {
            if (request.result !== undefined) bodies.set(label, request.result);
          };
        }
      }, 'footnote-bodies');
      return bodies;
    }

    clearFootnoteBodies() {
      return this._withStore('readwrite', store => store.clear(), 'footnote-bodies');
    }

    async writeFootnoteOccurrences(entries) {
      await this._withStore('readwrite', store => {
        for (const [id, item] of entries) {
          store.put({ id, label: item.label, count: item.count, inline: item.inline === true });
        }
      }, 'footnote-occurrences');
    }

    async readFootnoteOccurrences({ labels, start, end }) {
      const entries = new Map();
      await this._withStore('readonly', store => {
        const collect = request => {
          request.onsuccess = () => {
            const record = request.result;
            if (record) entries.set(record.id, record);
          };
        };
        if (labels) {
          const byLabel = store.index('label');
          for (const label of labels) collect(byLabel.get(label.slice(1)));
        } else {
          for (let id = start; id < end; id += 1) collect(store.get(id));
        }
      }, 'footnote-occurrences');
      return entries;
    }

    clearFootnoteOccurrences() {
      return this._withStore('readwrite', store => store.clear(), 'footnote-occurrences');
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
      const result = await this.get([page], 'reader-compressed-pages');
      const bytes = result.get(page);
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

    async allocateHeadingIds(headings) {
      const assignments = [];
      const ids = new Map();
      const suffixes = new Map();
      const occurrences = new Map();
      for (const { base, shortId } of headings) {
        ids.set(base, false);
        if (shortId) ids.set(shortId, false);
        suffixes.set(base, 1);
        occurrences.set(base, (occurrences.get(base) || 0) + 1);
      }
      await this._withStore('readwrite', store => {
        let reads = ids.size + suffixes.size;
        let suffix = null;
        let candidateExists = null;
        const markUsed = id => {
          ids.set(id, true);
          store.put(true, ['id', id]);
        };
        const advance = () => {
          while (assignments.length < headings.length) {
            const { base, shortId } = headings[assignments.length];
            let id = base;
            if (ids.get(base)) {
              suffix ??= suffixes.get(base);
              for (;;) {
                id = base + '-' + suffix;
                const used = ids.get(id) ?? candidateExists;
                if (used === null) {
                  const request = store.get(['id', id]);
                  request.onsuccess = () => {
                    candidateExists = request.result === true;
                    advance();
                  };
                  return;
                }
                candidateExists = null;
                suffix += 1;
                if (!used) break;
              }
              suffixes.set(base, suffix);
              store.put(suffix, ['suffix', base]);
              suffix = null;
            }
            markUsed(id);
            const section = shortId && !ids.get(shortId) ? shortId : null;
            if (section) markUsed(section);
            assignments.push({ id, section });
          }
        };
        const afterInitialRead = () => {
          if (--reads > 0) return;
          for (const [base, count] of occurrences) {
            const expected = ids.get(base) ? count : count - 1;
            const suffixStart = suffixes.get(base);
            for (let step = 0; step < expected; step += 1) {
              const candidate = base + '-' + (suffixStart + step);
              if (ids.has(candidate)) continue;
              ids.set(candidate, false);
              reads += 1;
              const request = store.get(['id', candidate]);
              request.onsuccess = () => {
                ids.set(candidate, request.result === true);
                if (--reads === 0) advance();
              };
            }
          }
          if (reads === 0) advance();
        };
        // Batch ordinary lookups. A suffix collision outside the page's
        // candidates is read on demand and discarded as soon as it is checked.
        for (const id of ids.keys()) {
          const request = store.get(['id', id]);
          request.onsuccess = () => {
            ids.set(id, request.result === true);
            afterInitialRead();
          };
        }
        for (const base of suffixes.keys()) {
          const request = store.get(['suffix', base]);
          request.onsuccess = () => {
            suffixes.set(base, request.result ?? 1);
            afterInitialRead();
          };
        }
      }, 'heading-ids');
      return assignments;
    }

    dispose() {
      if (this.disposal) return this.disposal;
      this.database.close();
      this.disposal = MarkdownReferenceStorage.remove(this.indexedDB, this.name).finally(() => this.unlock?.());
      return this.disposal;
    }

    close() {
      this.database.close();
      this.unlock?.();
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

  class MarkdownContextBudget {
    constructor({ maxEntries = MAX_CONTEXT_ENTRIES, maxCharacters = MAX_CONTEXT_CHARACTERS } = {}) {
      if (!Number.isSafeInteger(maxEntries) || maxEntries < 0
          || !Number.isSafeInteger(maxCharacters) || maxCharacters < 0) {
        throw new RangeError('Invalid Markdown context budget');
      }
      this.maxEntries = maxEntries;
      this.maxCharacters = maxCharacters;
      this.entries = 0;
      this.characters = 0;
    }

    _entryCharacters(key, value) {
      let characters = key.length;
      if (typeof value === 'string') return characters + value.length;
      if (value && typeof value === 'object') {
        for (const [name, part] of Object.entries(value)) {
          characters += name.length;
          if (typeof part === 'string') characters += part.length;
        }
      }
      return characters;
    }

    wrap(record = Object.create(null)) {
      for (const key of Reflect.ownKeys(record)) {
        if (typeof key !== 'string') continue;
        this.entries += 1;
        this.characters += this._entryCharacters(key, record[key]);
      }
      if (this.entries > this.maxEntries || this.characters > this.maxCharacters) {
        throw new MarkdownContextBudgetExceededError();
      }
      return new Proxy(record, {
        set: (target, key, value) => {
          if (typeof key !== 'string') return Reflect.set(target, key, value, target);
          const exists = Object.prototype.hasOwnProperty.call(target, key);
          const previousCharacters = exists ? this._entryCharacters(key, target[key]) : 0;
          const nextEntries = this.entries + (exists ? 0 : 1);
          const nextCharacters = this.characters - previousCharacters + this._entryCharacters(key, value);
          if (nextEntries > this.maxEntries || nextCharacters > this.maxCharacters) {
            throw new MarkdownContextBudgetExceededError();
          }
          if (!exists) this.entries = nextEntries;
          this.characters = nextCharacters;
          return Reflect.set(target, key, value, target);
        },
        deleteProperty: (target, key) => {
          if (typeof key === 'string' && Object.prototype.hasOwnProperty.call(target, key)) {
            this.entries -= 1;
            this.characters -= this._entryCharacters(key, target[key]);
          }
          return Reflect.deleteProperty(target, key);
        },
      });
    }
  }

  class OversizedMarkdownBlockError extends Error {
    constructor(limit) {
      super(`A Markdown block exceeds the ${limit}-character page limit`);
      this.name = 'OversizedMarkdownBlockError';
      this.code = 'MARKDOWN_BLOCK_TOO_LARGE';
    }
  }

  // Describes the source boundaries only. A complete block still requires
  // document-wide reference and ordered-render state before it can be
  // reconstructed, so this is deliberately not a parser restart guarantee.
  function describeMarkdownPage(page) {
    if (!page || !Number.isSafeInteger(page.start) || !Number.isSafeInteger(page.end)
        || page.start < 0 || page.end < page.start) throw new RangeError('Invalid Markdown page range');
    const chunk = page.code || page.paragraph || page.sourceBlock;
    const kind = page.container ? 'container' : page.code ? (page.plainCode ? 'plain-code' : 'fence') : page.paragraph ? 'paragraph'
      : page.sourceBlock ? 'source-block' : 'markdown';
    if (chunk && (typeof chunk.first !== 'boolean' || typeof chunk.done !== 'boolean')) {
      throw new TypeError('Invalid Markdown continuation boundary');
    }
    return {
      start: page.start, end: page.end, kind,
      startsBlock: page.container ? page.container.first : chunk ? chunk.first : true,
      endsBlock: page.container ? page.container.done : chunk ? chunk.done : true,
      restartable: false,
    };
  }

  class MarkdownPageStream {
    constructor({ parser, pageChars = 256 * 1024, maxCarryChars = 1024 * 1024 } = {}) {
      if (!parser || typeof parser.parse !== 'function') throw new TypeError('A Markdown parser is required');
      if (!Number.isSafeInteger(pageChars) || pageChars < 1
          || !Number.isSafeInteger(maxCarryChars) || maxCarryChars < pageChars) {
        throw new RangeError('Invalid Markdown page limits');
      }
      if (pageChars > MAX_PAGE_CHARS || maxCarryChars > MAX_CARRY_CHARS) {
        throw new RangeError('Markdown page limits exceed the configured memory bounds');
      }
      this.parser = parser;
      this.pageChars = pageChars;
      this.maxCarryChars = maxCarryChars;
      this.buffer = '';
      this.sourceOffset = 0;
      this.closed = false;
      this.fence = null;
      this.plainParagraph = null;
      this.sourceBlock = null;
    }

    append(text, { final = false } = {}) {
      if (this.closed) throw new Error('The Markdown page stream is closed');
      if (typeof text !== 'string') throw new TypeError('Markdown source must be text');
      if (text.includes('\r')) throw new Error('Markdown page input must use normalized LF line endings');
      if (text.length > this.maxCarryChars) throw new OversizedMarkdownBlockError(this.maxCarryChars);
      const pages = [];
      let pending = text;
      while (true) {
        if (this.fence) {
          const result = this._appendFence(pending, final);
          pages.push(...result.pages);
          if (!result.closed) return pages;
          pending = result.remainder;
          this.fence = null;
        }

        this.buffer += pending;
        pending = '';
        const awaitingLookahead = this._drainPages(pages, final);
        if (this.fence) return pages;
        if (awaitingLookahead) return pages;
        if (this.buffer.length > this.maxCarryChars) {
          if (!this._beginOversizedFence()) throw new OversizedMarkdownBlockError(this.maxCarryChars);
          pending = this.fence.body;
          this.fence.body = '';
          continue;
        }
        if (final) {
          if (this.buffer.length > this.pageChars) throw new OversizedMarkdownBlockError(this.pageChars);
          if (this.buffer.length) pages.push(this._take(this.buffer.length));
          this.closed = true;
        }
        return pages;
      }
    }

    _drainPages(pages, final = false) {
      while (true) {
        if (this.plainParagraph) {
          if (!this._drainPlainParagraph(pages, final)) return;
          continue;
        }
        if (this.sourceBlock) {
          if (!this._drainSourceBlock(pages, final)) return;
          continue;
        }
        if (this.container) {
          if (!final && this.buffer.length <= this.maxCarryChars) return true;
          if (this._drainContainer(pages, final)) continue;
        }
        if (this.buffer.length > this.pageChars && this._needsFenceStreaming()) {
          if (!this._beginOversizedFence()) throw new OversizedMarkdownBlockError(this.maxCarryChars);
          const body = this.fence.body;
          this.fence.body = '';
          const result = this._appendFence(body, final);
          pages.push(...result.pages);
          if (!result.closed) return;
          this.fence = null;
          this.buffer = result.remainder + this.buffer;
          continue;
        }
        const roots = this.buffer.length > this.pageChars ? this._rootBlockStarts() : null;
        // A container can end before its blank separator. Consume complete
        // blank lines independently so the next root starts at line zero.
        if (roots && (!roots.length || roots[0].line > 0)) {
          const blank = /^(?:[ \t]*\n)+/.exec(this.buffer)?.[0].length || 0;
          if (blank) {
            pages.push(this._take(Math.min(blank, this.pageChars)));
            continue;
          }
        }
        // Page size controls transport, while the carry budget controls the
        // largest block we can parse intact. Apply the budget to the block
        // itself, not to that block plus the input that established its end.
        if (roots?.[0]?.line === 0) {
          const nextStart = roots.length > 1 ? this._lineOffset(roots[1].line) : null;
          const nextLineComplete = nextStart !== null && this.buffer.indexOf('\n', nextStart) !== -1;
          const end = nextStart !== null && (final || nextLineComplete) ? nextStart
            : final && nextStart === null ? this.buffer.length : null;
          // A partial following line may start inside the carry limit even
          // when its last bytes arrive outside it. Give that line one page
          // of lookahead before treating the first block as oversized.
          const awaitingBoundary = nextStart !== null && nextStart <= this.maxCarryChars
            && this.buffer.length <= this.maxCarryChars + this.pageChars;
          if (end === null && (this.buffer.length <= this.maxCarryChars || awaitingBoundary)) return awaitingBoundary;
          if (end > this.pageChars && end <= this.maxCarryChars) {
            pages.push(this._take(end));
            continue;
          }
          if ((end === null || end > this.maxCarryChars)
              && ['ordered_list_open', 'bullet_list_open', 'blockquote_open', 'table_open'].includes(roots[0].type)
              && this._drainContainer(pages, final)) continue;
        }
        if (this.buffer.length > this.pageChars && this._beginOversizedPlainParagraph()) continue;
        const cut = this._findCut(roots);
        if (this.sourceBlock) continue;
        if (cut === null) return;
        pages.push(this._take(cut));
      }
    }

    _drainContainer(pages, final) {
      // Reparse only at a direct child boundary. A nested list, lazy quote
      // continuation or multiline item belongs to its parent until then.
      const previous = this.container;
      this.container = null;
      const prefix = previous?.tablePrefix || '';
      const tokens = [];
      this.parser.block.parse(prefix + this.buffer, this.parser, {}, tokens);
      const root = tokens[0];
      if (!root?.map || root.map[0] !== 0 || previous && previous.type !== root.type) return false;
      const table = root.type === 'table_open';
      const quote = root.type === 'blockquote_open';
      const ordered = root.type === 'ordered_list_open';
      const skip = prefix ? 2 : 0;
      const offsets = [0];
      for (let i = 0; i < this.buffer.length; i++) if (this.buffer[i] === '\n') offsets.push(i + 1);
      const end = offsets[root.map[1] - skip] ?? this.buffer.length;
      // A partial indentation can still become a nested item on the next read.
      const done = end <= this.maxCarryChars && (final || this.buffer.indexOf('\n', end) !== -1);
      let cut = done ? end : 0;
      let count = 0, items = 0;
      const target = Math.max(this.pageChars, Math.floor(this.maxCarryChars / 2));
      if (!done) {
        for (const token of tokens) {
          if (!token.map || token.map[0] >= root.map[1]) continue;
          if (table ? token.type !== 'tr_open' || token.level !== 2 || token.map[0] < 2
              : quote ? token.level !== 1 || token.nesting < 0
                : token.type !== 'list_item_open' || token.level !== 1) continue;
          const start = offsets[token.map[0] - skip];
          if (start > this.maxCarryChars || start > target && cut) break;
          if (items && start > 0 && offsets[token.map[0] - skip + 1] !== undefined
              && (!quote || /^ {0,3}>/.test(this.buffer.slice(start, start + 4)))) {
            cut = start;
            count = items;
          }
          items++;
        }
      }
      if (!cut) {
        // Save the parser's open container stack before dropping the bounded
        // prefix. Only accept a single physical line with one inline leaf:
        // continuations that require indentation parsing need their own state.
        const inline = tokens.findIndex(token => token.type === 'inline');
        const stack = tokens.slice(0, inline);
        if (!prefix && inline > 0 && !this.buffer.trimEnd().includes('\n')
            && stack.every(token => token.nesting === 1
              && ['ul', 'ol', 'li', 'blockquote', 'p'].includes(token.tag))
            && tokens[inline].content && stack.at(-1).tag === 'p') {
          const body = tokens[inline].content;
          const markerChars = this.buffer.indexOf(body);
          if (markerChars >= 0 && markerChars < 256 && !this.buffer.slice(markerChars + body.length).trim()) {
            this.sourceBlock = { first: true, inlineCandidate: true, structure: {
              start: this.sourceOffset, bodyStart: this.sourceOffset + markerChars,
              ancestors: stack.filter(token => !token.hidden).map(token => ({
                tag: token.tag, ...(token.tag === 'ol' ? { ordinal: Number(token.attrGet('start') ?? 1) } : {}),
              })),
            } };
            return true;
          }
        }
        return false;
      }
      const ordinal = ordered ? previous?.ordinal ?? Number(root.attrGet('start') ?? 1) : undefined;
      if (!done) {
        // An inert header supplies only column count and alignment. Reusing
        // the real header would repeat links, footnotes and other side effects.
        let tablePrefix = prefix;
        if (table && !prefix) {
          const columns = tokens.filter(t => t.type === 'th_open' && t.level === 3).length;
          tablePrefix = '|' + 'x|'.repeat(columns) + '\n' + this.buffer.slice(offsets[1], offsets[2]);
        }
        this.container = { type: root.type, tablePrefix, ordinal: ordered ? ordinal + count : undefined };
      }
      const page = this._take(cut);
      page.container = { first: !previous, done, ordinal, prefix };
      pages.push(page);
      return true;
    }

    _beginOversizedPlainParagraph() {
      const tokens = [];
      if (typeof this.parser.block?.parse === 'function') {
        this.parser.block.parse(this.buffer, this.parser, {}, tokens);
      } else {
        tokens.push(...this.parser.parse(this.buffer, {}));
      }
      const first = tokens.find((token) => token.level === 0 && token.map
        && (token.nesting === 1 || token.nesting === 0));
      if (!first || first.type !== 'paragraph_open' || first.map[0] !== 0) return false;
      const paragraphEnd = this._lineOffset(first.map[1]);
      if (paragraphEnd <= this.pageChars) return false;
      const roots = tokens.filter((token) => token.level === 0 && token.map
        && (token.nesting === 1 || token.nesting === 0));
      this.plainParagraph = {
        first: true,
        linkifyTail: '',
        ...(roots.length > 1 ? { remainingBlockChars: paragraphEnd, terminalTextChars: paragraphEnd } : {}),
      };
      return true;
    }

    _plainParagraphIsSafe(text) {
      // These inline delimiters can change text that was emitted by an earlier
      // chunk. Also reject HTML and entities; the plain path must preserve the
      // source text literally. Linkify is checked with a bounded tail so URLs
      // and email addresses split across input ranges cannot be misrendered.
      if (/[`\\*_~\[\]!<>&^]/u.test(text)) return false;
      const candidate = this.plainParagraph.linkifyTail + text;
      return !this.parser.linkify?.match?.(candidate)?.length;
    }

    _plainParagraphCut(textLength, chunkLimit) {
      let cut = Math.min(chunkLimit, textLength);
      if (cut < textLength) {
        const whitespace = Math.max(this.buffer.lastIndexOf(' ', cut - 1),
          this.buffer.lastIndexOf('\t', cut - 1), this.buffer.lastIndexOf('\n', cut - 1));
        if (whitespace >= Math.floor(cut * 0.75)) cut = whitespace + 1;
      }
      if (cut < this.buffer.length && cut > 0) {
        const before = this.buffer.charCodeAt(cut - 1);
        const after = this.buffer.charCodeAt(cut);
        if (before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff) cut -= 1;
      }
      return cut;
    }

    _emitPlainParagraphChunk(pages, consumeLength, textLength, done) {
      const paragraph = this.plainParagraph;
      const start = this.sourceOffset;
      const text = this.buffer.slice(0, textLength);
      this.buffer = this.buffer.slice(consumeLength);
      this.sourceOffset += consumeLength;
      pages.push({ type: 'plain-paragraph', start, end: this.sourceOffset,
        paragraph: { text, first: paragraph.first, done } });
      paragraph.first = false;
      if (paragraph.remainingBlockChars !== undefined) {
        paragraph.remainingBlockChars -= consumeLength;
        paragraph.terminalTextChars -= textLength;
      }
      if (!done) paragraph.linkifyTail = (paragraph.linkifyTail + text)
        .slice(-PLAIN_PARAGRAPH_LINKIFY_TAIL_CHARS);
      else this.plainParagraph = null;
    }

    _drainPlainParagraph(pages, final) {
      const paragraph = this.plainParagraph;
      let remaining = paragraph.remainingBlockChars;
      let terminalText = paragraph.terminalTextChars;
      if (remaining === undefined) {
        const tokens = [];
        if (typeof this.parser.block?.parse === 'function') {
          this.parser.block.parse(this.buffer, this.parser, {}, tokens);
        } else {
          tokens.push(...this.parser.parse(this.buffer, {}));
        }
        const roots = tokens.filter((token) => token.level === 0 && token.map
          && (token.nesting === 1 || token.nesting === 0));
        const first = roots[0];
        if (!first || first.type !== 'paragraph_open' || first.map[0] !== 0) {
          this.plainParagraph = null;
          this.sourceBlock = { first: true };
          return true;
        }
        if (roots.length > 1) {
          remaining = this._lineOffset(first.map[1]);
          terminalText = remaining;
          paragraph.remainingBlockChars = remaining;
          paragraph.terminalTextChars = terminalText;
        } else if (final) {
          remaining = this.buffer.length;
          terminalText = this.buffer.length;
        }
      }

      const blockComplete = Number.isSafeInteger(remaining) && this.buffer.length >= remaining;
      const availableText = Number.isSafeInteger(terminalText)
        ? Math.min(this.buffer.length, terminalText) : this.buffer.length;
      const chunkLimit = Math.min(this.pageChars, MAX_PLAIN_PARAGRAPH_CHUNK_CHARS);
      if (!blockComplete && availableText <= chunkLimit) return false;
      const cut = this._plainParagraphCut(availableText, chunkLimit);
      const done = blockComplete && cut >= availableText;
      if (!cut && !done) throw new OversizedMarkdownBlockError(this.maxCarryChars);
      const textLength = done ? availableText : cut;
      const consumeLength = done ? remaining : cut;
      const text = this.buffer.slice(0, textLength);
      if (!this._plainParagraphIsSafe(text)) {
        this.plainParagraph = null;
        this.sourceBlock = { first: true, inlineCandidate: true, inlineContinuation: !paragraph.first };
        return true;
      }
      this._emitPlainParagraphChunk(pages, consumeLength, textLength, done);
      return true;
    }

    _rootBlockStarts() {
      const tokens = [];
      if (typeof this.parser.block?.parse === 'function') {
        this.parser.block.parse(this.buffer, this.parser, {}, tokens);
      } else {
        tokens.push(...this.parser.parse(this.buffer, {}));
      }
      const roots = [];
      for (const token of tokens) {
        if (token.level !== 0 || !token.map || (token.nesting !== 1 && token.nesting !== 0)) continue;
        const [line] = token.map;
        if (!Number.isInteger(line) || line < 0 || roots.at(-1)?.line === line) continue;
        roots.push({ line, type: token.type });
      }
      if ((!roots.length || roots[0].line > 0)
          && tokens.some((token) => token.map?.[0] === 0)) {
        roots.unshift({ line: 0, type: 'source-fallback-root' });
      }
      return roots;
    }

    _safeSourceBlockCut(text, limit) {
      let cut = Math.min(text.length, limit);
      if (cut < text.length) {
        const newline = text.lastIndexOf('\n', cut - 1);
        if (newline >= Math.floor(cut * 0.75)) cut = newline + 1;
      }
      if (cut < text.length && cut > 0) {
        const before = text.charCodeAt(cut - 1);
        const after = text.charCodeAt(cut);
        if (before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff) cut -= 1;
      }
      return cut;
    }

    _drainSourceBlock(pages, final) {
      const sourceBlock = this.sourceBlock;
      const roots = this._rootBlockStarts();
      const boundary = roots.length > 1 ? this._lineOffset(roots[1].line) : null;
      const available = boundary === null ? this.buffer.length : boundary;
      if (!available && boundary === null && !final) return false;
      const chunkLimit = Math.min(this.pageChars, MAX_SOURCE_BLOCK_CHUNK_CHARS);
      const cut = this._safeSourceBlockCut(this.buffer, Math.min(available, chunkLimit));
      if (sourceBlock.inlineCandidate && !final && boundary === null && cut >= available) return false;
      const done = boundary !== null && cut >= boundary
        || final && boundary === null && cut >= this.buffer.length;
      if (!cut) {
        if (done) {
          this.sourceBlock = null;
          return true;
        }
        return false;
      }
      const start = this.sourceOffset;
      const text = this.buffer.slice(0, cut);
      this.buffer = this.buffer.slice(cut);
      this.sourceOffset += cut;
      pages.push({ type: 'source-block', start, end: this.sourceOffset,
        sourceBlock: { text, first: sourceBlock.first, done, inlineCandidate: sourceBlock.inlineCandidate === true,
          inlineContinuation: sourceBlock.inlineContinuation === true,
          ...(sourceBlock.structure ? { structure: sourceBlock.structure } : {}) } });
      sourceBlock.first = false;
      if (done) this.sourceBlock = null;
      return true;
    }

    _beginOversizedFence() {
      // Keep normal fences on the regular parser path (including syntax
      // highlighting). Only switch once an otherwise unbreakable top-level
      // fence cannot fit in one rendered page.
      const match = /^(?:[ \t]*\n)* {0,3}(`{3,}|~{3,})([^\n]*)\n/.exec(this.buffer);
      if (!match || (match[1][0] === '`' && match[2].includes('`'))) return false;
      const header = match[0];
      const info = match[2].trim().split(/\s+/, 1)[0].slice(0, 80);
      this.fence = {
        marker: match[1][0],
        markerLength: match[1].length,
        indent: /^ */.exec(header.slice(header.lastIndexOf('\n', header.length - 2) + 1))[0].length,
        info,
        prefix: header,
        body: this.buffer.slice(header.length),
        code: '',
        lineCandidate: '',
        atLineStart: true,
        first: true,
        endsWithNewline: false,
      };
      this.buffer = '';
      return true;
    }

    _needsFenceStreaming() {
      const match = /^(?:[ \t]*\n)* {0,3}(`{3,}|~{3,})([^\n]*)\n/.exec(this.buffer);
      if (!match || (match[1][0] === '`' && match[2].includes('`'))) return false;
      const marker = match[1][0];
      const markerLength = match[1].length;
      let lineStart = match[0].length;
      while (lineStart < this.buffer.length) {
        const newline = this.buffer.indexOf('\n', lineStart);
        const lineEnd = newline < 0 ? this.buffer.length : newline;
        const line = this.buffer.slice(lineStart, lineEnd);
        const closingIndent = /^ */.exec(line)[0].length;
        // CommonMark permits a closing fence to use up to three spaces,
        // regardless of the opening fence's indentation.
        if (closingIndent <= 3) {
          let markerEnd = closingIndent;
          while (line[markerEnd] === marker) markerEnd += 1;
          if (markerEnd - closingIndent >= markerLength
              && /^[ \t]*$/.test(line.slice(markerEnd))) {
            return (newline < 0 ? this.buffer.length : newline + 1) > this.pageChars;
          }
        }
        if (newline < 0) return true;
        lineStart = newline + 1;
      }
      return true;
    }

    _canBeFenceCloserPrefix(line) {
      let index = 0;
      while (line[index] === ' ' && index < 4) index += 1;
      if (index > 3) return false;
      let markers = 0;
      while (line[index + markers] === this.fence.marker) markers += 1;
      const markerEnd = index + markers;
      if (markers < this.fence.markerLength) return markerEnd === line.length;
      for (let cursor = markerEnd; cursor < line.length; cursor += 1) {
        if (line[cursor] !== ' ' && line[cursor] !== '\t') return false;
      }
      return true;
    }

    _isFenceCloser(line) {
      let index = 0;
      while (line[index] === ' ' && index < 4) index += 1;
      if (index > 3) return false;
      const start = index;
      while (line[index] === this.fence.marker) index += 1;
      if (index - start < this.fence.markerLength) return false;
      while (index < line.length && (line[index] === ' ' || line[index] === '\t')) index += 1;
      return index === line.length;
    }

    _safeCodeCut(text, limit) {
      let cut = Math.min(text.length, limit);
      if (cut < text.length) {
        const lastLineBreak = text.lastIndexOf('\n', cut - 1);
        if (lastLineBreak >= Math.floor(cut * 0.75)) cut = lastLineBreak + 1;
      }
      if (cut < text.length && cut > 0) {
        const before = text.charCodeAt(cut - 1);
        const after = text.charCodeAt(cut);
        if (before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff) cut -= 1;
      }
      return cut;
    }

    _emitFenceChunk(text, { done = false, closingLength = 0 } = {}) {
      const fence = this.fence;
      const start = this.sourceOffset;
      const end = start + fence.prefix.length + text.length + closingLength;
      const page = {
        type: 'fence-code', start, end,
        code: {
          text,
          sourceStart: start + fence.prefix.length,
          sourceEnd: start + fence.prefix.length + text.length,
          info: fence.info, first: fence.first, done,
          ...(done ? { terminalNewline: fence.endsWithNewline } : {}),
        },
      };
      this.sourceOffset = end;
      fence.prefix = '';
      fence.first = false;
      return page;
    }

    _appendFenceCode(text, pages) {
      if (!text) return;
      this.fence.code += text;
      this.fence.endsWithNewline = text.endsWith('\n');
      while (this.fence.code.length >= this.pageChars) {
        const cut = this._safeCodeCut(this.fence.code, this.pageChars);
        if (!cut) return;
        pages.push(this._emitFenceChunk(this.fence.code.slice(0, cut)));
        this.fence.code = this.fence.code.slice(cut);
      }
    }

    _appendFence(text, final) {
      const pages = [];
      // An apparent closer can contain arbitrarily many marker characters
      // and trailing spaces. After one carry window, retain only its grammar
      // state. A later non-space makes the entire prefix literal code again.
      const deferred = this.fence.deferredCloser;
      if (deferred) {
        const newline = text.indexOf('\n');
        const line = newline < 0 ? text : text.slice(0, newline);
        let index = 0;
        if (!deferred.padding) while (line[index] === this.fence.marker) index++;
        const valid = /^[ \t]*$/.test(line.slice(index));
        if (valid) {
          deferred.length += line.length;
          deferred.padding ||= index < line.length;
          if (newline < 0 && !final) return { pages, closed: false, remainder: '' };
          pages.push(this._emitFenceChunk(this.fence.code, {
            done: true, closingLength: deferred.length + (newline < 0 ? 0 : 1),
          }));
          return { pages, closed: true, remainder: newline < 0 ? '' : text.slice(newline + 1) };
        }
        if (this.fence.code) pages.push(this._emitFenceChunk(this.fence.code));
        this.fence.code = '';
        const replay = this._emitFenceChunk('');
        replay.code.replay = true;
        this.sourceOffset += deferred.length;
        replay.end = replay.code.sourceEnd = this.sourceOffset;
        pages.push(replay);
        this.fence.deferredCloser = null;
        this.fence.atLineStart = false;
      }
      const input = this.fence.lineCandidate + this.fence.body + text;
      this.fence.body = '';
      this.fence.lineCandidate = '';
      let cursor = 0;

      while (cursor < input.length) {
        if (this.fence.atLineStart) {
          const newline = input.indexOf('\n', cursor);
          const lineEnd = newline < 0 ? input.length : newline;
          const candidate = input.slice(cursor, lineEnd);
          const possibleCloser = this._canBeFenceCloserPrefix(candidate);
          if (possibleCloser && newline < 0 && !final) {
            if (candidate.length > this.maxCarryChars && this._isFenceCloser(candidate)) {
              this.fence.deferredCloser = { length: candidate.length, padding: /[ \t]$/.test(candidate) };
            } else this.fence.lineCandidate = candidate;
            cursor = input.length;
            break;
          }
          if (possibleCloser && this._isFenceCloser(candidate)) {
            const closingLength = candidate.length + (newline < 0 ? 0 : 1);
            pages.push(this._emitFenceChunk(this.fence.code, { done: true, closingLength }));
            this.fence.code = '';
            return { pages, closed: true, remainder: newline < 0 ? '' : input.slice(newline + 1) };
          }
          this.fence.atLineStart = false;
          this._appendFenceCode(candidate + (newline < 0 ? '' : '\n'), pages);
          if (newline < 0) {
            cursor = input.length;
            break;
          }
          this.fence.atLineStart = true;
          cursor = newline + 1;
          continue;
        }

        const newline = input.indexOf('\n', cursor);
        const lineEnd = newline < 0 ? input.length : newline + 1;
        this._appendFenceCode(input.slice(cursor, lineEnd), pages);
        if (newline < 0) {
          cursor = input.length;
          break;
        }
        this.fence.atLineStart = true;
        cursor = lineEnd;
      }

      if (final) {
        if (this.fence.lineCandidate) {
          if (this._isFenceCloser(this.fence.lineCandidate)) {
            pages.push(this._emitFenceChunk(this.fence.code, {
              done: true, closingLength: this.fence.lineCandidate.length,
            }));
            this.fence.code = '';
            return { pages, closed: true, remainder: '' };
          }
          this.fence.endsWithNewline = false;
          this._appendFenceCode(this.fence.lineCandidate, pages);
          this.fence.lineCandidate = '';
        }
        pages.push(this._emitFenceChunk(this.fence.code, { done: true }));
        this.fence.code = '';
        return { pages, closed: true, remainder: '' };
      }
      return { pages, closed: false, remainder: '' };
    }

    _findCut(blockStarts) {
      if (this.buffer.length <= this.pageChars) return null;
      // Boundary detection only needs block maps. Running the full parse here
      // would tokenize every inline span, only for the worker to parse each
      // emitted page again with its document-wide reference context.
      const roots = blockStarts.map((root) => root.line);
      if (roots.length < 2) {
        const first = blockStarts[0];
        if (first?.line === 0 && first.type !== 'paragraph_open') this.sourceBlock = { first: true };
        return null;
      }
      let cut = null;
      let line = 0;
      let scan = 0;
      for (let index = 0; index < this.buffer.length; index += 1) {
        if (this.buffer.charCodeAt(index) !== 10) continue;
        line += 1;
        while (scan < roots.length && roots[scan] <= line) {
          const start = index + 1;
          if (scan > 0 && start <= this.pageChars) cut = start;
          scan += 1;
        }
      }
      if (cut !== null) return cut;
      const firstNextLine = roots[1];
      const start = this._lineOffset(firstNextLine);
      if (start > this.pageChars) {
        this.sourceBlock = { first: true };
        return null;
      }
      return start;
    }

    _lineOffset(line) {
      if (line <= 0) return 0;
      let offset = 0;
      for (let current = 0; current < line; current += 1) {
        const newline = this.buffer.indexOf('\n', offset);
        if (newline < 0) return this.buffer.length;
        offset = newline + 1;
      }
      return offset;
    }

    _take(length) {
      const source = this.buffer.slice(0, length);
      const start = this.sourceOffset;
      this.buffer = this.buffer.slice(length);
      this.sourceOffset += length;
      return { source, start, end: this.sourceOffset };
    }
  }

  return {
    MarkdownPageStream,
    describeMarkdownPage,
    OversizedMarkdownBlockError,
    MarkdownContextBudget,
    MarkdownContextBudgetExceededError,
    MarkdownReferenceStorage,
    boundedSemanticContextJson,
    REFERENCE_LOOKUP_KEYS,
    REFERENCE_TRANSFER_CHARS,
    validReferenceLookupKeys,
    validReferenceLookupResult,
    postSource,
    takeSource,
    MAX_CARRY_CHARS,
    MAX_CONTEXT_ENTRIES,
    MAX_CONTEXT_CHARACTERS,
  };
});
