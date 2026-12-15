((root, factory) => {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MarkdownVisionOpenDocumentStore = api;
})(globalThis, () => {
  'use strict';

  const DEFAULT_PAGE_BYTES = 256 * 1024;
  const MAX_PAGE_BYTES = 1024 * 1024;
  const INSERT_SLAB_CHARS = 64 * 1024;
  const LINE_CHECKPOINT_INTERVAL = 1024;
  const LINE_DENSITY_SAMPLE_CHARS = 512;
  const DENSE_LINE_SAMPLE_THRESHOLD = 16;
  const DEFAULT_CACHE_BYTES = 8 * 1024 * 1024;
  const DEFAULT_READ_LIMIT = 1024 * 1024;
  const MAX_READ_LIMIT = 4 * 1024 * 1024;

  class DocumentContextProbe {
    constructor() {
      this.needsDocumentContext = false;
      this.tail = '';
    }

    append(text) {
      if (this.needsDocumentContext || !text) return this.needsDocumentContext;
      const probeText = this.tail + text;
      if (/(?:^|\n)[ \t]{0,3}\[[^\]\n]{1,999}\]:|\]\(\s*<?#/.test(probeText)) {
        this.needsDocumentContext = true;
      }
      // Reference labels can contain up to 999 characters and may straddle
      // file-read boundaries. A bounded overlap keeps detection independent of
      // document size without missing a split definition.
      this.tail = probeText.slice(-1024);
      return this.needsDocumentContext;
    }
  }

  function assertOffset(value, name) {
    if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${name} must be a non-negative safe integer`);
  }

  function throwIfAborted(signal) {
    if (signal?.aborted) throw new DOMException('The operation was cancelled', 'AbortError');
  }

  function countNewlines(text, start = 0, end = text.length) {
    let count = 0;
    for (let index = text.indexOf('\n', start); index >= 0 && index < end; index = text.indexOf('\n', index + 1)) count += 1;
    return count;
  }

  function indexLineStarts(text) {
    const checkpoints = [];
    let sampleNewlines = 0;
    const sampleEnd = Math.min(text.length, LINE_DENSITY_SAMPLE_CHARS);
    for (let newline = text.indexOf('\n'); newline >= 0 && newline < sampleEnd;
      newline = text.indexOf('\n', newline + 1)) sampleNewlines += 1;

    if (sampleNewlines < DENSE_LINE_SAMPLE_THRESHOLD) {
      let count = 0;
      let position = 0;
      while (position < text.length) {
        let groupCount = 0;
        while (groupCount < LINE_CHECKPOINT_INTERVAL) {
          const newline = text.indexOf('\n', position);
          if (newline < 0) break;
          position = newline + 1;
          groupCount += 1;
        }
        count += groupCount;
        if (groupCount < LINE_CHECKPOINT_INTERVAL) break;
        checkpoints.push(position);
      }
      return { count, checkpoints: Uint32Array.from(checkpoints) };
    }

    // Dense lines benefit from the regular expression's native scanning. Give
    // its fixed-size expression enough trailing newlines to succeed when the
    // final source group is partial, then reject any group that crosses the
    // original page boundary.
    const searchable = text + '\n'.repeat(LINE_CHECKPOINT_INTERVAL);
    const checkpointPattern = /(?:[^\n]*\n){1024}/g;
    let count = 0;
    let processedThrough = 0;
    let match;
    while ((match = checkpointPattern.exec(searchable)) !== null) {
      const end = checkpointPattern.lastIndex;
      if (match.index >= text.length || end > text.length) break;
      count += LINE_CHECKPOINT_INTERVAL;
      checkpoints.push(end);
      processedThrough = end;
    }
    let newline = text.indexOf('\n', processedThrough);
    while (newline >= 0) {
      count += 1;
      if (count % LINE_CHECKPOINT_INTERVAL === 0) checkpoints.push(newline + 1);
      newline = text.indexOf('\n', newline + 1);
    }
    return { count, checkpoints: Uint32Array.from(checkpoints) };
  }

  function expectedUtf8Length(byte) {
    if (byte >= 0xc2 && byte <= 0xdf) return 2;
    if (byte >= 0xe0 && byte <= 0xef) return 3;
    if (byte >= 0xf0 && byte <= 0xf4) return 4;
    return 0;
  }

  // TextDecoder holds at most one incomplete, valid UTF-8 sequence at the end
  // of a streamed chunk. Save just that suffix so an evicted page can be
  // decoded independently without retaining the preceding file bytes.
  function pendingUtf8Suffix(bytes, prefix = new Uint8Array(0)) {
    const length = prefix.length + bytes.length;
    const byteAt = (index) => index < prefix.length ? prefix[index] : bytes[index - prefix.length];
    const start = Math.max(0, length - 3);
    for (let lead = length - 1; lead >= start; lead -= 1) {
      const leadByte = byteAt(lead);
      const needed = expectedUtf8Length(leadByte);
      if (!needed || lead + needed <= length) continue;
      let valid = true;
      for (let index = lead + 1; index < length; index += 1) {
        if ((byteAt(index) & 0xc0) !== 0x80) { valid = false; break; }
      }
      const firstContinuation = byteAt(lead + 1);
      if ((leadByte === 0xe0 && firstContinuation < 0xa0)
          || (leadByte === 0xed && firstContinuation >= 0xa0)
          || (leadByte === 0xf0 && firstContinuation < 0x90)
          || (leadByte === 0xf4 && firstContinuation > 0x8f)) valid = false;
      if (valid) {
        const suffix = new Uint8Array(length - lead);
        for (let index = lead; index < length; index += 1) suffix[index - lead] = byteAt(index);
        return suffix;
      }
    }
    return new Uint8Array(0);
  }

  function utf8IsValid(bytes, decoder) {
    try { decoder.decode(bytes, { stream: true }); return true; }
    catch { return false; }
  }

  function makeNode(piece, left, right, priority) {
    if (!piece) return null;
    return {
      piece,
      left: left || null,
      right: right || null,
      priority,
      length: (left?.length || 0) + piece.length + (right?.length || 0),
      newlines: (left?.newlines || 0) + piece.newlines + (right?.newlines || 0),
    };
  }

  function nodeWith(node, left = node.left, right = node.right) {
    return makeNode(node.piece, left, right, node.priority);
  }

  function merge(left, right) {
    if (!left) return right;
    if (!right) return left;
    if (left.priority <= right.priority) return nodeWith(left, left.left, merge(left.right, right));
    return nodeWith(right, merge(left, right.left), right.right);
  }

  class InsertTextBuffer {
    constructor() {
      this.currentSlab = null;
      this.length = 0;
      this.disposed = false;
    }

    dispose() {
      this.disposed = true;
      this.currentSlab = null;
      this.length = 0;
    }

    async prepare(text, signal) {
      if (this.disposed) throw new DOMException('The document store is disposed', 'AbortError');
      const oldCurrentSlab = this.currentSlab;
      const oldCurrentUsed = oldCurrentSlab?.used || 0;
      const oldCurrentNewlines = oldCurrentSlab?.newlines || 0;
      const oldLength = this.length;
      const pieces = [];
      const restore = () => {
        if (this.disposed) {
          this.currentSlab = null;
          this.length = 0;
          return;
        }
        this.currentSlab = oldCurrentSlab;
        if (oldCurrentSlab) {
          oldCurrentSlab.used = oldCurrentUsed;
          oldCurrentSlab.newlines = oldCurrentNewlines;
        }
        this.length = oldLength;
      };
      try {
        if (!Number.isSafeInteger(oldLength + text.length)) throw new RangeError('Inserted text is too large');
        let copied = 0;
        let allocatedSlabs = 0;
        while (copied < text.length) {
          if (this.disposed) throw new DOMException('The document store is disposed', 'AbortError');
          throwIfAborted(signal);
          let slab = this.currentSlab;
          if (!slab || slab.used === INSERT_SLAB_CHARS) {
            slab = { data: new Uint16Array(INSERT_SLAB_CHARS), used: 0, newlines: 0 };
            this.currentSlab = slab;
            allocatedSlabs += 1;
            if (allocatedSlabs % 8 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
          }
          const start = slab.used;
          const length = Math.min(text.length - copied, INSERT_SLAB_CHARS - start);
          let newlines = 0;
          for (let index = 0; index < length; index += 1) {
            if (index % 16_384 === 0) {
              if (this.disposed) throw new DOMException('The document store is disposed', 'AbortError');
              throwIfAborted(signal);
            }
            const code = text.charCodeAt(copied + index);
            slab.data[start + index] = code;
            if (code === 10) newlines += 1;
            if (copied + index > 0 && (copied + index) % (256 * 1024) === 0) {
              await new Promise((resolve) => setTimeout(resolve, 0));
              if (this.disposed) throw new DOMException('The document store is disposed', 'AbortError');
              throwIfAborted(signal);
            }
          }
          slab.used += length;
          slab.newlines += newlines;
          this.length += length;
          pieces.push({ kind: 'inserted', buffer: slab, start, length, newlines });
          copied += length;
        }
        let committed = false;
        return {
          pieces,
          commit: () => {
            if (committed) return;
            committed = true;
          },
          rollback: () => {
            if (committed) return;
            restore();
            committed = true;
          },
        };
      } catch (error) {
        restore();
        throw error;
      }
    }

    read(slab, start, end) {
      if (!slab || start < 0 || end < start || end > slab.used) throw new RangeError('Inserted text range is invalid');
      const parts = [];
      for (let offset = start; offset < end;) {
        const count = Math.min(end - offset, INSERT_SLAB_CHARS - (offset % INSERT_SLAB_CHARS));
        for (let base = offset; base < offset + count; base += 8192) {
          const view = slab.data.subarray(base, Math.min(offset + count, base + 8192));
          parts.push(String.fromCharCode(...view));
        }
        offset += count;
      }
      return parts.join('');
    }

    countNewlines(slab, start, end) {
      if (!slab || start < 0 || end < start || end > slab.used) throw new RangeError('Inserted text range is invalid');
      if (start === end) return 0;
      let count = 0;
      for (let offset = start; offset < end; offset += 1) {
        if (slab.data[offset] === 10) count += 1;
      }
      return count;
    }

    findNthNewline(slab, start, length, ordinal) {
      if (!slab || start < 0 || length < 0 || start + length > slab.used) throw new RangeError('Inserted text range is invalid');
      const end = start + length;
      for (let offset = start; offset < end; offset += 1) {
        if (slab.data[offset] !== 10) continue;
        if (ordinal === 0) return offset - start;
        ordinal -= 1;
      }
      return -1;
    }
  }

  function popMaximum(root) {
    if (!root.right) return [root.left, root.piece];
    const [right, piece] = popMaximum(root.right);
    return [nodeWith(root, root.left, right), piece];
  }

  function popMinimum(root) {
    if (!root.left) return [root.right, root.piece];
    const [left, piece] = popMinimum(root.left);
    return [nodeWith(root, left, root.right), piece];
  }

  class OpenDocumentStore {
    constructor(session, options = {}) {
      if (!session || !Number.isSafeInteger(session.byteLength) || session.byteLength < 0
          || !Number.isSafeInteger(session.chunkBytes) || session.chunkBytes < 1
          || session.chunkBytes > MAX_PAGE_BYTES
          || typeof session.readRange !== 'function') {
        if (typeof session?.closeSession === 'function') void Promise.resolve().then(() => session.closeSession()).catch(() => {});
        throw new TypeError('A valid byte session with readRange is required');
      }
      this.byteLength = session.byteLength;
      this.chunkBytes = session.chunkBytes;
      this.readRange = session.readRange;
      this.closeSession = session.closeSession;
      this.setDocumentEncoding = session.setDocumentEncoding;
      this.contentHashAlgorithm = session.contentHashAlgorithm;
      this._contractError = this.contentHashAlgorithm && this.contentHashAlgorithm !== 'sha256-chain-v1'
        ? new TypeError('The file session uses an unsupported content hash')
        : this.contentHashAlgorithm === 'sha256-chain-v1' && this.chunkBytes !== 256 * 1024
          ? new TypeError('The file session uses an unsupported content hash chunk size')
          : this.contentHashAlgorithm && typeof this.setDocumentEncoding !== 'function'
            ? new TypeError('The file session cannot verify its content hash') : null;
      this.onPage = options.onPage;
      this.onProgress = options.onProgress;
      this.cacheLimitBytes = Math.max(0, Number.isSafeInteger(options.cacheBytes) ? options.cacheBytes : DEFAULT_CACHE_BYTES);
      this.maxMaterializedChars = Math.max(1, Math.min(MAX_READ_LIMIT, Number.isSafeInteger(options.maxMaterializedChars)
        ? options.maxMaterializedChars : DEFAULT_READ_LIMIT));
      this.maxRetainedRevisions = Math.max(2, Number.isSafeInteger(options.maxRetainedRevisions)
        ? options.maxRetainedRevisions : 256);
      this.pageBytes = Math.max(1, Math.min(MAX_PAGE_BYTES, Number.isSafeInteger(options.pageBytes)
        ? options.pageBytes : Math.max(DEFAULT_PAGE_BYTES, this.chunkBytes)));
      // Native hash verification chains each host range in order. Keep the
      // index reads aligned with those ranges whenever the host advertises it.
      if (this.contentHashAlgorithm) this.pageBytes = this.chunkBytes;
      this.pages = [];
      this.linePrefix = [0];
      this.pageCache = new Map();
      this.cacheBytes = 0;
      this.totalTextLength = 0;
      this.totalLines = 0;
      this.needsDocumentContext = false;
      this.revision = 0;
      this._revisionSequence = 0;
      this.roots = new Map();
      this.addText = new InsertTextBuffer();
      this._editQueue = Promise.resolve();
      this._priority = 0x6d2b79f5;
      this._abort = new AbortController();
      this._disposed = false;
      this._closed = false;
      this._closePromise = null;
      this._state = 'indexing';
      this._encoding = {
        bom: false,
        lineEnding: '\n',
        validUtf8: true,
        mixedLineEndings: false,
      };
      this.ready = this._initialize();
    }

    get state() { return this._state; }
    get length() {
      if (this._state !== 'ready') throw new Error('The document index is not ready');
      return this.roots.get(this.revision)?.length || 0;
    }
    get encoding() { return { ...this._encoding }; }
    get canEdit() { return this._state === 'ready' && this._encoding.validUtf8 && !this._encoding.mixedLineEndings; }
    get cachedPageBytes() { return this.cacheBytes; }
    get pageCount() { return this.pages.length; }
    get byteProgress() { return this._indexedBytes; }

    checkoutRevision(revision) {
      const operation = this._editQueue.then(() => this._checkoutRevision(revision));
      this._editQueue = operation.then(() => undefined, () => undefined);
      return operation;
    }

    async _checkoutRevision(revision) {
      await this.ready;
      this._assertReady();
      if (!Number.isSafeInteger(revision) || revision < 0 || !this.roots.has(revision)) {
        throw new RangeError('The requested document revision is no longer available');
      }
      this.revision = revision;
      const root = this.roots.get(revision);
      return { revision, length: root?.length || 0 };
    }

    releaseRevision(revision) {
      if (!Number.isSafeInteger(revision) || revision < 0 || revision === this.revision) return false;
      return this.roots.delete(revision);
    }

    static open(session, options) { return new OpenDocumentStore(session, options); }

    async _closeSession() {
      if (!this._closePromise) {
        this._closed = true;
        this._closePromise = (async () => {
          try { await this.closeSession?.(); } catch {}
        })();
      }
      await this._closePromise;
    }

    async dispose() {
      if (this._disposed) {
        await this._closeSession();
        return;
      }
      this._disposed = true;
      this._state = 'disposed';
      this._abort.abort();
      this.pageCache.clear();
      this.cacheBytes = 0;
      this.pages.length = 0;
      this.linePrefix.length = 0;
      this.roots.clear();
      this.addText.dispose();
      await this._closeSession();
    }

    _throwIfAborted() {
      if (this._disposed || this._abort.signal.aborted) throw new DOMException('The document read was cancelled', 'AbortError');
    }

    async _readBytes(start, length) {
      const end = start + length;
      const parts = [];
      let offset = start;
      let total = 0;
      while (offset < end) {
        this._throwIfAborted();
        const bytes = await this.readRange(offset);
        this._throwIfAborted();
        if (!(bytes instanceof Uint8Array) || bytes.length < 1 || bytes.length > this.chunkBytes
            || bytes.length > this.byteLength - offset) {
          throw new Error('The file session returned an invalid byte range');
        }
        if (this.contentHashAlgorithm && bytes.length !== Math.min(this.chunkBytes, this.byteLength - offset)) {
          throw new Error('The file changed while it was being read');
        }
        const consumed = Math.min(bytes.length, end - offset);
        parts.push(bytes.subarray(0, consumed));
        total += consumed;
        offset += consumed;
      }
      if (parts.length === 1) return parts[0];
      const result = new Uint8Array(total);
      let cursor = 0;
      for (const part of parts) { result.set(part, cursor); cursor += part.length; }
      return result;
    }

    async _readPageBytes(page) {
      return this._readBytes(page.byteStart, page.byteLength);
    }

    _nextPriority() {
      // xorshift32 gives the implicit treap balanced priorities without
      // allocating/rebalancing a separate index for every edit.
      let value = this._priority;
      value ^= value << 13; value ^= value >>> 17; value ^= value << 5;
      this._priority = value >>> 0;
      return this._priority;
    }

    async _initialize() {
      try {
        if (this._contractError) throw this._contractError;
        const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
        const validationDecoder = new TextDecoder('utf-8', { fatal: true });
        let validUtf8 = true;
        let utf8Seed = new Uint8Array(0);
        let carryCr = false;
        let firstText = true;
        let sawCrLf = false;
        let sawCr = false;
        let sawLf = false;
        const contextProbe = new DocumentContextProbe();
        let contentHash = this.contentHashAlgorithm ? new Uint8Array(32) : null;
        const crypto = globalThis.crypto?.subtle;
        if (contentHash && typeof crypto?.digest !== 'function') {
          throw new Error('This environment cannot verify the file contents');
        }
        const initial = [];
        this._indexedBytes = 0;
        let lastProgressAt = 0;

        while (this._indexedBytes < this.byteLength) {
          this._throwIfAborted();
          const byteStart = this._indexedBytes;
          const byteCount = Math.min(this.pageBytes, this.byteLength - byteStart);
          const bytes = await this._readBytes(byteStart, byteCount);
          const isLast = byteStart + bytes.length === this.byteLength;
          if (contentHash) {
            const input = new Uint8Array(contentHash.length + bytes.length);
            input.set(contentHash);
            input.set(bytes, contentHash.length);
            contentHash = new Uint8Array(await crypto.digest('SHA-256', input));
          }
          if (initial.length < 3) initial.push(...bytes.subarray(0, 3 - initial.length));
          if (validUtf8) validUtf8 = utf8IsValid(bytes, validationDecoder);

          const seedBytes = utf8Seed;
          let decoded = decoder.decode(bytes, { stream: !isLast });
          if (isLast) {
            try { validationDecoder.decode(); } catch { validUtf8 = false; }
            decoded += decoder.decode();
          }
          let pageText = (carryCr ? '\r' : '') + decoded;
          carryCr = false;
          let lineEndingProbe = pageText;
          if (!isLast && lineEndingProbe.endsWith('\r')) lineEndingProbe = lineEndingProbe.slice(0, -1);
          if (lineEndingProbe.includes('\r')) {
            const withoutCrLf = lineEndingProbe.replace(/\r\n/g, '');
            if (withoutCrLf.length !== lineEndingProbe.length) sawCrLf = true;
            if (withoutCrLf.includes('\r')) sawCr = true;
            if (withoutCrLf.includes('\n')) sawLf = true;
          } else if (lineEndingProbe.includes('\n')) {
            sawLf = true;
          }
          if (firstText && pageText.length) {
            firstText = false;
            pageText = pageText.replace(/^\uFEFF/, '');
          }
          if (!isLast && pageText.endsWith('\r')) {
            carryCr = true;
            pageText = pageText.slice(0, -1);
          }
          pageText = pageText.replace(/\r\n?/g, '\n');
          this.needsDocumentContext = contextProbe.append(pageText);
          const lineIndex = indexLineStarts(pageText);
          const page = {
            byteStart,
            byteLength: bytes.length,
            textStart: this.totalTextLength,
            textLength: pageText.length,
            lineStart: this.totalLines,
            lineCount: lineIndex.count,
            lineCheckpoints: lineIndex.checkpoints,
            seedBytes,
            carryCrBefore: byteStart > 0 && this.pages.at(-1)?.carryCrAfter === true,
            final: isLast,
          };
          page.carryCrAfter = carryCr;
          this.pages.push(page);
          this.totalTextLength += page.textLength;
          this.totalLines += page.lineCount;
          this.linePrefix.push(this.totalLines);
          this._cachePage(this.pages.length - 1, pageText);
          this._indexedBytes += bytes.length;
          utf8Seed = pendingUtf8Suffix(bytes, seedBytes);

          const now = Date.now();
          if (now - lastProgressAt >= 80 || isLast) {
            this.onProgress?.({ loadedBytes: this._indexedBytes, totalBytes: this.byteLength });
            lastProgressAt = now;
          }
          this.onPage?.({
            text: pageText,
            textStart: page.textStart,
            textEnd: page.textStart + page.textLength,
            byteStart,
            byteEnd: byteStart + bytes.length,
            progress: this.byteLength ? this._indexedBytes / this.byteLength : 1,
          });
        }
        if (contentHash && this.byteLength === 0) {
          contentHash = new Uint8Array(await crypto.digest('SHA-256', contentHash));
        }
        this._encoding = {
          bom: initial.length === 3 && initial[0] === 0xef && initial[1] === 0xbb && initial[2] === 0xbf,
          lineEnding: sawCrLf ? '\r\n' : sawCr ? '\r' : '\n',
          validUtf8,
          mixedLineEndings: (sawCrLf && (sawCr || sawLf)) || (sawCr && sawLf),
        };
        if (this.byteLength === 0) this.onProgress?.({ loadedBytes: 0, totalBytes: 0 });
        if (typeof this.setDocumentEncoding === 'function') {
          const contentHashHex = contentHash
            ? [...contentHash].map((byte) => byte.toString(16).padStart(2, '0')).join('')
            : undefined;
          const accepted = await this.setDocumentEncoding({
            ...this._encoding,
            ...(contentHashHex ? { contentHash: contentHashHex } : {}),
          });
          if (accepted === false) throw new Error('The file changed while it was being read');
        }
        const original = this.totalTextLength
          ? { kind: 'original', start: 0, length: this.totalTextLength, newlines: this.totalLines }
          : null;
        const root = original ? makeNode(original, null, null, this._nextPriority()) : null;
        this.roots.set(0, root);
        this.revision = 0;
        this._state = 'ready';
        return this;
      } catch (error) {
        if (this._disposed || error?.name === 'AbortError') {
          this._state = 'disposed';
        } else {
          this._state = 'failed';
          this.pageCache.clear();
          this.cacheBytes = 0;
          this.pages.length = 0;
          this.linePrefix.length = 0;
          this.roots.clear();
          this.addText.currentSlab = null;
          this.addText.length = 0;
        }
        await this._closeSession();
        throw error;
      }
    }

    _cachePage(index, text) {
      const bytes = text.length * 2;
      if (!this.cacheLimitBytes || bytes > this.cacheLimitBytes) return;
      try {
        const previous = this.pageCache.get(index);
        if (previous) this.cacheBytes -= previous.bytes;
        this.pageCache.delete(index);
        this.pageCache.set(index, { text, bytes });
        this.cacheBytes += bytes;
        while (this.cacheBytes > this.cacheLimitBytes && this.pageCache.size) {
          const oldest = this.pageCache.keys().next().value;
          const removed = this.pageCache.get(oldest);
          this.pageCache.delete(oldest);
          this.cacheBytes -= removed.bytes;
        }
      } catch {
        // Decoded pages are rebuildable. If retaining one fails under memory
        // pressure, discard the cache and use the page currently in hand.
        this.pageCache.clear();
        this.cacheBytes = 0;
      }
    }

    _touchCachedPage(index, cached) {
      try {
        this.pageCache.delete(index);
        this.pageCache.set(index, cached);
      } catch {
        this.pageCache.clear();
        this.cacheBytes = 0;
      }
    }

    async _loadPage(index, signal) {
      this._throwIfAborted();
      throwIfAborted(signal);
      const cached = this.pageCache.get(index);
      if (cached) {
        this._touchCachedPage(index, cached);
        return cached.text;
      }
      const page = this.pages[index];
      if (!page) return '';
      const bytes = await this._readPageBytes(page);
      this._throwIfAborted();
      throwIfAborted(signal);
      const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
      let decoded = '';
      if (page.seedBytes.length) decoded += decoder.decode(page.seedBytes, { stream: true });
      decoded += decoder.decode(bytes, { stream: !page.final });
      if (page.final) decoded += decoder.decode();
      let text = (page.carryCrBefore ? '\r' : '') + decoded;
      if (this._encoding.bom && page.byteStart < 3 && page.byteStart + page.byteLength >= 3) {
        text = text.replace(/^\uFEFF/, '');
      }
      if (!page.final && text.endsWith('\r')) text = text.slice(0, -1);
      text = text.replace(/\r\n?/g, '\n');
      if (text.length !== page.textLength) throw new Error('The document changed while it was being read');
      this._cachePage(index, text);
      return text;
    }

    _assertReady() {
      if (this._state !== 'ready') throw new Error(`The document store is ${this._state}`);
    }

    _root(revision = this.revision) {
      if (!this.roots.has(revision)) throw new RangeError('The requested document revision is no longer available');
      return this.roots.get(revision);
    }

    _pageAtTextOffset(offset, preferNext = false) {
      let low = 0, high = this.pages.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        const page = this.pages[middle];
        const end = page.textStart + page.textLength;
        if (end < offset || (preferNext && end === offset)) low = middle + 1;
        else high = middle;
      }
      return Math.min(low, this.pages.length - 1);
    }

    async _readOriginalRange(start, end, signal) {
      if (start === end || !this.pages.length) return '';
      const pieces = [];
      let index = this._pageAtTextOffset(start, true);
      while (index < this.pages.length) {
        this._throwIfAborted();
        throwIfAborted(signal);
        const page = this.pages[index];
        const pageStart = page.textStart;
        const pageEnd = pageStart + page.textLength;
        if (pageStart >= end) break;
        if (pageEnd > start) {
          const text = await this._loadPage(index, signal);
          pieces.push(text.slice(Math.max(0, start - pageStart), Math.min(text.length, end - pageStart)));
        }
        index += 1;
      }
      return pieces.join('');
    }

    async _pieceText(piece, start, end, signal) {
      if (start >= end) return '';
      throwIfAborted(signal);
      if (piece.kind === 'inserted') {
        return this.addText.read(piece.buffer, piece.start + start, piece.start + end);
      }
      return this._readOriginalRange(piece.start + start, piece.start + end, signal);
    }

    async _pieceNewlines(piece, start, end) {
      if (start >= end) return 0;
      if (piece.kind === 'inserted') {
        return this.addText.countNewlines(piece.buffer, piece.start + start, piece.start + end);
      }
      return this._countOriginalNewlines(piece.start + start, piece.start + end);
    }

    async _split(root, offset) {
      if (!root) return [null, null];
      const leftLength = root.left?.length || 0;
      const pieceEnd = leftLength + root.piece.length;
      if (offset < leftLength) {
        const [left, remainder] = await this._split(root.left, offset);
        return [left, nodeWith(root, remainder, root.right)];
      }
      if (offset > pieceEnd) {
        const [remainder, right] = await this._split(root.right, offset - pieceEnd);
        return [nodeWith(root, root.left, remainder), right];
      }
      if (offset === leftLength) return [root.left, nodeWith(root, null, root.right)];
      if (offset === pieceEnd) return [nodeWith(root, root.left, null), root.right];

      const pieceOffset = offset - leftLength;
      const leftPieceLength = pieceOffset;
      const rightPieceLength = root.piece.length - pieceOffset;
      const leftPiece = { ...root.piece, length: leftPieceLength,
        newlines: await this._pieceNewlines(root.piece, 0, leftPieceLength) };
      const rightPiece = { ...root.piece, start: root.piece.start + pieceOffset, length: rightPieceLength,
        newlines: await this._pieceNewlines(root.piece, pieceOffset, root.piece.length) };
      const leftNode = makeNode(leftPiece, null, null, this._nextPriority());
      const rightNode = makeNode(rightPiece, null, null, this._nextPriority());
      return [merge(root.left, leftNode), merge(rightNode, root.right)];
    }

    _rememberRevision(revision, root) {
      this.roots.set(revision, root);
      while (this.roots.size > this.maxRetainedRevisions) {
        const oldest = this.roots.keys().next().value;
        if (oldest !== this.revision) {
          this.roots.delete(oldest);
          continue;
        }
        let nextOldest;
        for (const candidate of this.roots.keys()) {
          if (candidate !== this.revision) { nextOldest = candidate; break; }
        }
        if (nextOldest === undefined) break;
        this.roots.delete(nextOldest);
      }
    }

    _concatRoots(left, right) {
      if (!left || !right) return left || right;
      let lastPiece = left;
      while (lastPiece.right) lastPiece = lastPiece.right;
      let firstPiece = right;
      while (firstPiece.left) firstPiece = firstPiece.left;
      if (lastPiece.piece.kind !== 'inserted' || firstPiece.piece.kind !== 'inserted'
          || lastPiece.piece.buffer !== firstPiece.piece.buffer
          || lastPiece.piece.start + lastPiece.piece.length !== firstPiece.piece.start) {
        return merge(left, right);
      }
      const [leftRest, leftBoundary] = popMaximum(left);
      const [rightRest, rightBoundary] = popMinimum(right);
      const piece = {
        kind: 'inserted',
        buffer: leftBoundary.buffer,
        start: leftBoundary.start,
        length: leftBoundary.length + rightBoundary.length,
        newlines: leftBoundary.newlines + rightBoundary.newlines,
      };
      return merge(merge(leftRest, makeNode(piece, null, null, this._nextPriority())), rightRest);
    }

    async replaceRange(start, end, text, options = {}) {
      const operation = this._editQueue.then(() => this._replaceRange(start, end, text, options));
      this._editQueue = operation.then(() => undefined, () => undefined);
      return operation;
    }

    async _replaceRange(start, end, text, options = {}) {
      await this.ready;
      this._assertReady();
      assertOffset(start, 'start'); assertOffset(end, 'end');
      if (typeof text !== 'string') throw new TypeError('Replacement text must be a string');
      if (start > end || end > this.length) throw new RangeError('The replacement range is outside the document');
      if (options.baseRevision !== undefined && options.baseRevision !== this.revision) {
        throw new Error('The document changed before this edit could be applied');
      }
      if (start === end && text.length === 0) return { revision: this.revision, length: this.length };
      const currentRoot = this._root();
      const [before, tail] = await this._split(currentRoot, start);
      const [, after] = await this._split(tail, end - start);
      let inserted = null;
      let appended = null;
      try {
        if (text.length) {
          appended = await this.addText.prepare(text, this._abort.signal);
          for (const piece of appended.pieces) {
            inserted = merge(inserted, makeNode(piece, null, null, this._nextPriority()));
          }
        }
        const nextRoot = this._concatRoots(this._concatRoots(before, inserted), after);
        this._assertReady();
        const nextRevision = this._revisionSequence + 1;
        this._rememberRevision(nextRevision, nextRoot);
        appended?.commit();
        this.revision = nextRevision;
        this._revisionSequence = nextRevision;
        return { revision: nextRevision, length: nextRoot?.length || 0 };
      } catch (error) {
        appended?.rollback();
        throw error;
      }
    }

    async readTextRange(start, end, options = {}) {
      await this.ready;
      this._assertReady();
      const root = this._root(options.revision);
      const requestedLimit = options.maxChars;
      const maxChars = Number.isSafeInteger(requestedLimit) && requestedLimit >= 0
        ? Math.min(this.maxMaterializedChars, requestedLimit) : this.maxMaterializedChars;
      return this._readTextFromRoot(start, end, root, maxChars, options.signal);
    }

    async _readTextFromRoot(start, end, root, maxChars, signal) {
      throwIfAborted(signal);
      assertOffset(start, 'start'); assertOffset(end, 'end');
      const length = root?.length || 0;
      if (start > end || end > length) throw new RangeError('The read range is outside the document');
      if (end - start > maxChars) throw new RangeError('Use iterateTextRanges for a large document range');
      const output = [];
      const visit = async (node, base) => {
        throwIfAborted(signal);
        if (!node) return;
        const leftLength = node.left?.length || 0;
        const pieceStart = base + leftLength;
        const pieceEnd = pieceStart + node.piece.length;
        if (start < pieceStart) await visit(node.left, base);
        if (start < pieceEnd && end > pieceStart) {
          const localStart = Math.max(0, start - pieceStart);
          const localEnd = Math.min(node.piece.length, end - pieceStart);
          output.push(await this._pieceText(node.piece, localStart, localEnd, signal));
        }
        if (end > pieceEnd) await visit(node.right, pieceEnd);
      };
      await visit(root, 0);
      throwIfAborted(signal);
      return output.join('');
    }

    async *iterateTextRanges(options = {}) {
      await this.ready;
      this._assertReady();
      const revision = options.revision ?? this.revision;
      const root = this._root(revision);
      yield* this._iterateTextRangesFromRoot(root, options);
    }

    async *_iterateTextRangesFromRoot(root, options = {}) {
      const length = root?.length || 0;
      const start = options.start ?? 0;
      const end = options.end ?? length;
      const chunkChars = Math.max(1, Math.min(this.maxMaterializedChars,
        Number.isSafeInteger(options.chunkChars) ? options.chunkChars : 64 * 1024));
      assertOffset(start, 'start'); assertOffset(end, 'end');
      if (start > end || end > length) throw new RangeError('The iterator range is outside the document');
      let offset = start;
      while (offset < end) {
        this._throwIfAborted();
        throwIfAborted(options.signal);
        let chunkEnd = Math.min(end, offset + chunkChars);
        if (chunkEnd < end && chunkEnd > offset) {
          const edge = await this._readTextFromRoot(chunkEnd - 1, chunkEnd + 1, root, 2, options.signal);
          if (/^[\uD800-\uDBFF][\uDC00-\uDFFF]$/.test(edge)) chunkEnd += 1;
        }
        yield await this._readTextFromRoot(offset, chunkEnd, root, chunkChars + 1, options.signal);
        offset = chunkEnd;
      }
    }

    async writeRevision(writeChunk, options = {}) {
      if (typeof writeChunk !== 'function') throw new TypeError('writeChunk must be a function');
      await this.ready;
      const revision = options.revision ?? this.revision;
      this._assertReady();
      const root = this._root(revision);
      const totalChars = root?.length || 0;
      let writtenChars = 0;
      for await (const text of this._iterateTextRangesFromRoot(root, { chunkChars: options.chunkChars, signal: options.signal })) {
        throwIfAborted(options.signal);
        await writeChunk(text, { revision, writtenChars, totalChars, signal: options.signal });
        writtenChars += text.length;
      }
      return { revision, writtenChars };
    }

    async writeEncodedRevision(writeBytes, options = {}) {
      if (typeof writeBytes !== 'function') throw new TypeError('writeBytes must be a function');
      await this.ready;
      const revision = options.revision ?? this.revision;
      this._assertReady();
      const root = this._root(revision);
      return this._writeEncodedRoot(root, revision, writeBytes, options);
    }

    async _writeEncodedRoot(root, revision, writeBytes, options = {}) {
      const canPreserve = this._encoding.validUtf8 && !this._encoding.mixedLineEndings;
      const bom = options.bom === undefined ? (canPreserve && this._encoding.bom) : options.bom;
      if (typeof bom !== 'boolean') throw new TypeError('bom must be a boolean');
      const lineEnding = options.lineEnding ?? (canPreserve ? this._encoding.lineEnding : '\n');
      if (!['\n', '\r\n', '\r'].includes(lineEnding)) throw new TypeError('lineEnding must be LF, CRLF, or CR');
      const totalChars = root?.length || 0;
      let writtenChars = 0;
      let writtenBytes = 0;
      let firstChunk = true;
      const encoder = new TextEncoder();
      const emit = async (text) => {
        throwIfAborted(options.signal);
        const normalized = lineEnding === '\n' ? text : text.replace(/\n/g, lineEnding);
        const encoded = encoder.encode(normalized);
        let bytes = encoded;
        if (firstChunk && bom) {
          bytes = new Uint8Array(3 + encoded.length);
          bytes.set([0xef, 0xbb, 0xbf]);
          bytes.set(encoded, 3);
        }
        firstChunk = false;
        if (bytes.length) {
          await writeBytes(bytes, { revision, writtenChars, totalChars, writtenBytes,
            chunkChars: text.length, signal: options.signal });
          writtenBytes += bytes.length;
        }
        writtenChars += text.length;
      };
      const chunkChars = Math.max(1, Math.min(this.maxMaterializedChars,
        Number.isSafeInteger(options.chunkChars) ? options.chunkChars : 64 * 1024));
      for await (const text of this._iterateTextRangesFromRoot(root, { chunkChars, signal: options.signal })) {
        await emit(text);
      }
      if (firstChunk && bom) await emit('');
      return { revision, writtenChars, writtenBytes, bom, lineEnding };
    }

    async saveRevision(host, options = {}) {
      if (!host || typeof host.beginSave !== 'function' || typeof host.writeSaveChunk !== 'function'
          || typeof host.commitSave !== 'function' || typeof host.cancelSave !== 'function') {
        throw new TypeError('The save host must provide beginSave, writeSaveChunk, commitSave, and cancelSave');
      }
      await this.ready;
      this._assertReady();
      const revision = options.revision ?? this.revision;
      const root = this._root(revision);
      const canPreserve = this._encoding.validUtf8 && !this._encoding.mixedLineEndings;
      const bom = options.bom === undefined ? (canPreserve && this._encoding.bom) : options.bom;
      if (typeof bom !== 'boolean') throw new TypeError('bom must be a boolean');
      const lineEnding = options.lineEnding ?? (canPreserve ? this._encoding.lineEnding : '\n');
      if (!['\n', '\r\n', '\r'].includes(lineEnding)) throw new TypeError('lineEnding must be LF, CRLF, or CR');
      throwIfAborted(options.signal);
      const started = await host.beginSave({
        documentId: options.documentId ?? null,
        revision,
        bom,
        lineEnding,
        signal: options.signal,
      });
      const saveId = typeof started === 'string' ? started : started?.saveId;
      if (started?.status && started.status !== 'ready') {
        throw new Error(started.message || `The host could not begin saving (${started.status})`);
      }
      if (typeof saveId !== 'string' || !saveId) throw new Error('The host did not return a save session identifier');
      let sequence = 0;
      let commitStarted = false;
      try {
        const written = await this._writeEncodedRoot(root, revision, async (bytes, progress) => {
          throwIfAborted(options.signal);
          const accepted = await host.writeSaveChunk(saveId, sequence, bytes, progress);
          if (accepted === false || accepted?.status === 'error') {
            throw new Error(accepted?.message || 'The host rejected a save chunk');
          }
          sequence += 1;
          options.onProgress?.({ ...progress,
            writtenChars: progress.writtenChars + progress.chunkChars,
            writtenBytes: progress.writtenBytes + bytes.byteLength,
            sequence,
            chunkBytes: bytes.byteLength,
          });
        }, options);
        throwIfAborted(options.signal);
        commitStarted = true;
        const committed = await host.commitSave(saveId, {
          revision,
          chunkCount: sequence,
          writtenBytes: written.writtenBytes,
          signal: options.signal,
        });
        if (committed === false || committed?.status === 'error') {
          throw new Error(committed?.message || 'The host could not commit the saved file');
        }
        return { ...written, chunkCount: sequence, result: committed };
      } catch (error) {
        if (!commitStarted) {
          try { await host.cancelSave(saveId, { signal: options.signal }); } catch {}
        }
        throw error;
      }
    }

    async _countOriginalNewlines(start, end) {
      if (start >= end) return 0;
      let first = this._pageAtTextOffset(start, true);
      let last = this._pageAtTextOffset(end, true);
      if (first < 0 || last < 0) return 0;
      if (first === last) {
        const text = await this._loadPage(first);
        return countNewlines(text, Math.max(0, start - this.pages[first].textStart), Math.min(text.length, end - this.pages[first].textStart));
      }
      const firstPage = this.pages[first];
      const firstText = await this._loadPage(first);
      let count = countNewlines(firstText, Math.max(0, start - firstPage.textStart));
      const fullStart = first + 1;
      const fullEnd = Math.min(last, this.pages.length);
      if (fullEnd > fullStart) count += this.linePrefix[fullEnd] - this.linePrefix[fullStart];
      if (last < this.pages.length) {
        const lastPage = this.pages[last];
        const lastText = await this._loadPage(last);
        count += countNewlines(lastText, 0, Math.max(0, Math.min(lastText.length, end - lastPage.textStart)));
      }
      return count;
    }

    async _pieceNewlinesBefore(root, offset) {
      if (!root || offset <= 0) return 0;
      const leftLength = root.left?.length || 0;
      if (offset <= leftLength) return this._pieceNewlinesBefore(root.left, offset);
      let count = root.left?.newlines || 0;
      const inPiece = Math.min(root.piece.length, offset - leftLength);
      count += await this._pieceNewlines(root.piece, 0, inPiece);
      if (offset > leftLength + root.piece.length) {
        count += await this._pieceNewlinesBefore(root.right, offset - leftLength - root.piece.length);
      }
      return count;
    }

    async _findNthOriginalNewline(start, length, ordinal) {
      const before = await this._countOriginalNewlines(0, start);
      return (await this._lineStartOriginal(before + ordinal + 1)) - 1;
    }

    async _lineStartOriginal(line) {
      if (line <= 0) return 0;
      if (line > this.totalLines) return this.totalTextLength;
      let low = 0, high = this.pages.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (this.pages[middle].lineStart + this.pages[middle].lineCount < line) low = middle + 1;
        else high = middle;
      }
      const pageIndex = Math.min(low, this.pages.length - 1);
      const page = this.pages[pageIndex];
      const relativeLine = line - page.lineStart;
      if (relativeLine <= 0) return page.textStart;
      const checkpointIndex = Math.floor(relativeLine / LINE_CHECKPOINT_INTERVAL) - 1;
      const checkpointLine = checkpointIndex >= 0 ? (checkpointIndex + 1) * LINE_CHECKPOINT_INTERVAL : 0;
      let position = checkpointIndex >= 0 ? page.lineCheckpoints[checkpointIndex] : 0;
      const remaining = relativeLine - checkpointLine;
      if (remaining > 0) {
        const text = await this._loadPage(pageIndex);
        for (let count = 0; count < remaining; count += 1) {
          const newline = text.indexOf('\n', position);
          if (newline < 0) return this.totalTextLength;
          position = newline + 1;
        }
      }
      return page.textStart + position;
    }

    async _findNthNewline(root, ordinal, base = 0) {
      if (!root) return -1;
      const leftLines = root.left?.newlines || 0;
      const leftLength = root.left?.length || 0;
      if (ordinal < leftLines) return this._findNthNewline(root.left, ordinal, base);
      const pieceOrdinal = ordinal - leftLines;
      if (pieceOrdinal < root.piece.newlines) {
        let offset;
        if (root.piece.kind === 'inserted') {
          offset = this.addText.findNthNewline(root.piece.buffer, root.piece.start, root.piece.length, pieceOrdinal);
        } else {
          offset = await this._findNthOriginalNewline(root.piece.start, root.piece.length, pieceOrdinal) - root.piece.start;
        }
        return base + leftLength + offset;
      }
      return this._findNthNewline(root.right, pieceOrdinal - root.piece.newlines,
        base + leftLength + root.piece.length);
    }

    async lineToOffset(line, options = {}) {
      await this.ready;
      this._assertReady();
      assertOffset(line, 'line');
      const root = this._root(options.revision);
      return this._lineToOffsetInRoot(line, root);
    }

    async _lineToOffsetInRoot(line, root) {
      if (line === 0) return 0;
      if (line > (root?.newlines || 0)) return root?.length || 0;
      const newlinePosition = await this._findNthNewline(root, line - 1);
      return newlinePosition < 0 ? root?.length || 0 : newlinePosition + 1;
    }

    async offsetToLineColumn(offset, options = {}) {
      await this.ready;
      this._assertReady();
      assertOffset(offset, 'offset');
      const root = this._root(options.revision);
      if (offset > (root?.length || 0)) throw new RangeError('The cursor offset is outside the document');
      const line = await this._pieceNewlinesBefore(root, offset);
      const start = await this._lineToOffsetInRoot(line, root);
      return { line, column: offset - start };
    }

    async *originalTextPages() {
      await this.ready;
      this._assertReady();
      for (let index = 0; index < this.pages.length; index += 1) {
        this._throwIfAborted();
        const page = this.pages[index];
        yield { text: await this._loadPage(index), textStart: page.textStart,
          byteStart: page.byteStart, byteEnd: page.byteStart + page.byteLength };
      }
    }
  }

  return { OpenDocumentStore, DocumentContextProbe, DEFAULT_PAGE_BYTES, MAX_PAGE_BYTES };
});
