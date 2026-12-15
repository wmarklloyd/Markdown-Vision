'use strict';
(function exposeReaderPageVirtualizer(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.MarkdownVisionReaderPageVirtualizer = api;
})(typeof self !== 'undefined' ? self : globalThis, function createReaderPageVirtualizer() {
  const DEFAULT_MAX_RESIDENT_PAGES = 24;
  const DEFAULT_EDGE_PAGES = 4;
  const DEFAULT_TAIL_PAGES = 6;
  const DEFAULT_MAX_PAGE_CHARS = 512 * 1024;
  const INTERACTIVE_CONTENT = 'input,textarea,select,button,details,summary,video,audio,iframe,object,embed';

  function streamsAvailable() {
    return typeof CompressionStream === 'function'
      && typeof DecompressionStream === 'function'
      && typeof Blob !== 'undefined'
      && typeof Response !== 'undefined';
  }

  async function transformStream(stream, Constructor) {
    const transformed = stream.pipeThrough(new Constructor('gzip'));
    return new Uint8Array(await new Response(transformed).arrayBuffer());
  }

  async function compressText(text) {
    const source = new Blob([text]).stream();
    return transformStream(source, CompressionStream);
  }

  async function decompressText(bytes) {
    const source = new Blob([bytes]).stream();
    const result = await transformStream(source, DecompressionStream);
    return new TextDecoder().decode(result);
  }

  function sectionAnchors(section) {
    return [...section.querySelectorAll('[id], [data-section-anchor]')]
      .flatMap((element) => [element.id, element.getAttribute('data-section-anchor')])
      .filter((value) => typeof value === 'string' && value.length > 0);
  }

  function accessibleTextPrefix(root, limit = 160) {
    const walker = root.ownerDocument.createTreeWalker(root,
      root.ownerDocument.defaultView?.NodeFilter?.SHOW_TEXT ?? 4);
    let label = '';
    let node;
    while (label.length < limit && (node = walker.nextNode())) {
      const sampleLimit = Math.min(node.data.length, Math.max(256, (limit - label.length) * 2));
      label += node.data.slice(0, sampleLimit).replace(/\s+/g, ' ').slice(0, limit - label.length);
    }
    return label.trim().slice(0, limit);
  }

  function sectionAccessibilitySummary(section) {
    const heading = section.querySelector('h1,h2,h3,h4,h5,h6');
    if (heading) {
      return {
        headingTag: heading.tagName.toLowerCase(),
        headingId: heading.id || '',
        label: accessibleTextPrefix(heading),
      };
    }
    return { headingTag: '', headingId: '', label: accessibleTextPrefix(section) };
  }

  class ReaderPageVirtualizer {
    constructor(root, options = {}) {
      if (!root || typeof root.querySelectorAll !== 'function') throw new TypeError('A reader article is required');
      this.root = root;
      this.scrollRoot = options.scrollRoot || null;
      this.maxResidentPages = Number.isSafeInteger(options.maxResidentPages)
        ? Math.max(4, options.maxResidentPages) : DEFAULT_MAX_RESIDENT_PAGES;
      this.edgePages = Number.isSafeInteger(options.edgePages) ? Math.max(0, options.edgePages) : DEFAULT_EDGE_PAGES;
      this.tailPages = Number.isSafeInteger(options.tailPages) ? Math.max(0, options.tailPages) : DEFAULT_TAIL_PAGES;
      this.maxPageChars = Number.isSafeInteger(options.maxPageChars)
        ? Math.max(1024, options.maxPageChars) : DEFAULT_MAX_PAGE_CHARS;
      this.onRestore = typeof options.onRestore === 'function' ? options.onRestore : () => {};
      this.onRestoreFailure = typeof options.onRestoreFailure === 'function' ? options.onRestoreFailure : null;
      this.onError = typeof options.onError === 'function' ? options.onError : () => {};
      this.records = [];
      this.byNode = new WeakMap();
      this.byPageIndex = new Map();
      this.anchors = new Map();
      this.holdAll = false;
      this.paused = false;
      this.complete = false;
      this.disposed = false;
      this.trimTimer = null;
      this.trimTask = null;
      this.trimAgain = false;
      this.pendingRestores = new Set();
      this.enabled = streamsAvailable() && typeof IntersectionObserver === 'function';
      this.observer = this.enabled ? new IntersectionObserver((entries) => this._observe(entries), {
        root: this.scrollRoot,
        rootMargin: options.rootMargin || '900px 0px',
        threshold: 0,
      }) : null;
      this.selectionCoverage = this._readSelectionCoverage();
      this.selectionHandler = () => {
        this.selectionCoverage = this._readSelectionCoverage();
        this._scheduleTrim();
      };
      this.focusHandler = () => this._scheduleTrim();
      this.blurHandler = () => this._scheduleTrim();
      if (typeof document !== 'undefined') {
        document.addEventListener('selectionchange', this.selectionHandler);
        document.addEventListener('focusin', this.focusHandler, true);
        document.addEventListener('focusout', this.blurHandler, true);
      }
    }

    register(section) {
      if (this.disposed || !this.enabled || !section || section.parentElement !== this.root
          || section.dataset.readerVirtualizerRegistered === 'true') return false;
      const sourceLength = Number(section.dataset.sourceLength);
      if (!Number.isSafeInteger(sourceLength) || sourceLength <= 0 || sourceLength > this.maxPageChars
          || section.querySelector(INTERACTIVE_CONTENT)
          || section.querySelector(':scope > pre, :scope > .markdown-table-scroll')) return false;
      section.dataset.readerVirtualizerRegistered = 'true';
      const record = {
        section,
        index: this.records.length,
        pageIndex: Array.prototype.indexOf.call(this.root.childNodes, section),
        sourceStart: Number(section.dataset.sourceStart),
        sourceEnd: Number(section.dataset.sourceEnd),
        sourceLength,
        payload: null,
        inRange: false,
        wasSeen: false,
        lastSeen: 0,
        pinned: false,
        virtual: false,
        pending: null,
        restore: null,
        anchors: sectionAnchors(section),
        accessibility: sectionAccessibilitySummary(section),
      };
      this.records.push(record);
      this.byNode.set(section, record);
      if (record.pageIndex >= 0) this.byPageIndex.set(record.pageIndex, record);
      for (const anchor of record.anchors) if (!this.anchors.has(anchor)) this.anchors.set(anchor, record);
      this.observer.observe(section);
      this._scheduleTrim();
      return true;
    }

    registerExisting() {
      for (const section of this.root.querySelectorAll(':scope > .large-markdown-section')) this.register(section);
      this._scheduleTrim();
    }

    markComplete() {
      this.complete = true;
      this._scheduleTrim();
    }

    setPaused(value) {
      this.paused = Boolean(value);
      if (!this.paused) this._scheduleTrim();
    }

    setHoldAll(value) {
      this.holdAll = Boolean(value);
      if (!this.holdAll) this._scheduleTrim();
    }

    get hasVirtualizedPages() {
      return this.records.some((record) => record.virtual);
    }

    getStats() {
      let residentPages = 0;
      let virtualPages = 0;
      let compressedBytes = 0;
      let sourceChars = 0;
      for (const record of this.records) {
        if (record.virtual) {
          virtualPages += 1;
          compressedBytes += record.payload?.byteLength || 0;
        } else if (this.root.contains(record.section)) residentPages += 1;
        sourceChars += record.sourceLength;
      }
      return { pages: this.records.length, residentPages, virtualPages, compressedBytes, sourceChars };
    }

    async expandAll(onProgress) {
      if (this.disposed) return;
      this.setHoldAll(true);
      let restored = 0;
      const total = this.records.reduce((count, record) => count + Number(record.virtual), 0);
      for (const record of this.records) {
        if (record.virtual) {
          await this._restore(record);
          restored += 1;
        }
        onProgress?.({ restored, total });
      }
    }

    async revealAnchor(id) {
      if (this.disposed || typeof id !== 'string') return null;
      const record = this.anchors.get(id);
      if (!record) return null;
      record.pinned = true;
      clearTimeout(record.pinTimer);
      record.pinTimer = setTimeout(() => {
        record.pinned = false;
        record.pinTimer = null;
        this._scheduleTrim();
      }, 3000);
      await this._restore(record);
      if (!this.root.contains(record.section)) return null;
      return record.section.querySelector(`#${CSS.escape(id)}`)
        || record.section.querySelector(`[data-section-anchor="${CSS.escape(id)}"]`)
        || record.section;
    }

    async restorePageIndex(pageIndex) {
      if (!Number.isSafeInteger(pageIndex) || pageIndex < 0) return null;
      const section = this.root.childNodes[pageIndex] || null;
      const record = this.byPageIndex.get(pageIndex);
      if (record?.virtual) await this._restore(record);
      return section;
    }

    async restorePageRange(firstPageIndex, lastPageIndex) {
      const first = Math.max(0, Math.min(firstPageIndex, lastPageIndex));
      const last = Math.max(first, Math.max(firstPageIndex, lastPageIndex));
      for (let pageIndex = first; pageIndex <= last; pageIndex += 1) {
        await this.restorePageIndex(pageIndex);
      }
    }

    pinPageIndex(pageIndex) {
      const record = this.byPageIndex.get(pageIndex);
      if (!record || this.disposed) return null;
      const token = {};
      record.pinTokens ||= new Set();
      record.pinTokens.add(token);
      return { record, token };
    }

    releasePagePin(pin) {
      if (!pin?.record?.pinTokens) return;
      pin.record.pinTokens.delete(pin.token);
      if (!pin.record.pinTokens.size) pin.record.pinTokens = null;
      this._scheduleTrim();
    }

    pinNodes(firstNode, lastNode = firstNode) {
      this.releasePins();
      for (const node of [firstNode, lastNode]) {
        const section = node?.parentElement?.closest?.('.large-markdown-section');
        const record = section ? this.byNode.get(section) : null;
        if (record) record.pinned = true;
      }
    }

    releasePins() {
      for (const record of this.records) {
        record.pinned = false;
        clearTimeout(record.pinTimer);
        record.pinTimer = null;
      }
      this._scheduleTrim();
    }

    dispose() {
      if (this.disposed) return;
      this.disposed = true;
      clearTimeout(this.trimTimer);
      this.observer?.disconnect();
      if (typeof document !== 'undefined') {
        document.removeEventListener('selectionchange', this.selectionHandler);
        document.removeEventListener('focusin', this.focusHandler, true);
        document.removeEventListener('focusout', this.blurHandler, true);
      }
      for (const record of this.records) {
        clearTimeout(record.pinTimer);
        record.section?.removeAttribute('data-reader-virtualizer-registered');
        record.section?.removeAttribute('data-reader-virtualized');
        record.section?.removeAttribute('data-reader-restore-failed');
        record.section?.removeAttribute('role');
        record.section?.removeAttribute('aria-label');
        record.section?.removeAttribute('aria-busy');
      }
      this.records.length = 0;
      this.byPageIndex.clear();
      this.anchors.clear();
      this.pendingRestores.clear();
    }

    _observe(entries) {
      if (this.disposed) return;
      const now = performance.now();
      for (const entry of entries) {
        const record = this.byNode.get(entry.target);
        if (!record) continue;
        record.inRange = entry.isIntersecting;
        record.wasSeen ||= entry.isIntersecting;
        if (entry.isIntersecting) {
          record.lastSeen = now;
          if (record.pinned) {
            record.pinned = false;
            clearTimeout(record.pinTimer);
            record.pinTimer = null;
          }
        }
      }
      const incoming = entries.filter((entry) => entry.isIntersecting)
        .map((entry) => this.byNode.get(entry.target)).filter(Boolean);
      for (const record of incoming) if (record.virtual && !record.restoreFailed) void this._restore(record);
      this._scheduleTrim();
    }

    _readSelectionCoverage() {
      const selection = typeof window !== 'undefined' ? window.getSelection?.() : null;
      if (!selection || selection.isCollapsed || selection.rangeCount < 1) return null;
      const range = selection.getRangeAt(0);
      const directChildIndex = (node) => {
        let child = node;
        while (child && child.parentNode !== this.root) child = child.parentNode;
        return child?.parentNode === this.root
          ? Array.prototype.indexOf.call(this.root.childNodes, child)
          : -1;
      };
      const startChild = directChildIndex(range.startContainer);
      const endChild = directChildIndex(range.endContainer);
      const firstPageIndex = startChild >= 0 ? startChild
        : range.startContainer === this.root ? range.startOffset : -1;
      const lastPageIndex = endChild >= 0 ? endChild
        : range.endContainer === this.root ? range.endOffset - 1 : -1;
      if (firstPageIndex >= 0 && lastPageIndex >= 0) {
        return {
          firstPageIndex: Math.min(firstPageIndex, lastPageIndex),
          lastPageIndex: Math.max(firstPageIndex, lastPageIndex),
        };
      }
      // Selections that begin or end outside the reader (for example, browser
      // select-all) need the DOM's exact intersection check instead.
      return { range };
    }

    _selectionCovers(record) {
      const coverage = this.selectionCoverage;
      if (!coverage) return false;
      if (Number.isSafeInteger(coverage.firstPageIndex) && Number.isSafeInteger(coverage.lastPageIndex)) {
        return record.pageIndex >= coverage.firstPageIndex && record.pageIndex <= coverage.lastPageIndex;
      }
      try {
        return coverage.range?.intersectsNode(record.section) === true;
      } catch {
        return false;
      }
    }

    _isPinned(record) {
      if (record.pinned || record.pinTokens?.size) return true;
      if (!this.root.contains(record.section)) return true;
      if (typeof document !== 'undefined' && record.section.contains(document.activeElement)) return true;
      return this._selectionCovers(record);
    }

    _isPaused() {
      return this.paused || (typeof document !== 'undefined'
        && document.body?.classList.contains('is-editing'));
    }

    _scheduleTrim() {
      if (this.disposed) return;
      if (this.trimTask) {
        this.trimAgain = true;
        return;
      }
      if (this.trimTimer !== null) return;
      this.trimTimer = setTimeout(() => {
        this.trimTimer = null;
        this._trim();
      }, 0);
    }

    _trim() {
      if (this.disposed || this.holdAll || this._isPaused()) return;
      if (this.trimTask) {
        this.trimAgain = true;
        return;
      }
      const candidates = this.records.filter((record) => !record.virtual && !record.pending && !record.restoreFailed
        && !record.inRange && !this._isPinned(record)
        && (this.complete || record.index < this.records.length - this.tailPages)
        && record.index >= this.edgePages
        && this.root.contains(record.section))
        .sort((a, b) => (a.lastSeen || a.index) - (b.lastSeen || b.index));
      const resident = this.records.reduce((count, record) => count + Number(!record.virtual && this.root.contains(record.section)), 0);
      const needed = resident - this.maxResidentPages;
      if (needed <= 0 || !candidates.length) return;
      this.trimTask = (async () => {
        let remaining = needed;
        for (const record of candidates) {
          if (remaining <= 0 || this.disposed || this.holdAll || this.paused) break;
          if (await this._virtualize(record)) remaining -= 1;
        }
      })().catch((error) => this.onError(error)).finally(() => {
        this.trimTask = null;
        if (this.trimAgain) {
          this.trimAgain = false;
          this._scheduleTrim();
        }
      });
    }

    async _virtualize(record) {
      if (this.disposed || this.holdAll || this._isPaused() || record.virtual || record.pending
          || record.restoreFailed || record.inRange || this._isPinned(record) || !this.root.contains(record.section)) return false;
      record.pending = 'compress';
      try {
        // Eligible pages contain no interactive controls, so serialize the
        // live children directly instead of holding a second cloned subtree.
        const html = record.section.innerHTML;
        const payload = await compressText(html);
        if (this.disposed || this.holdAll || this._isPaused() || record.inRange || this._isPinned(record)
            || !this.root.contains(record.section)) return false;
        record.restore = [...record.section.querySelectorAll('.markdown-table-scroll')]
          .map((node) => ({ left: node.scrollLeft, top: node.scrollTop }));
        record.payload = payload;
        const shell = [];
        if (record.accessibility.headingTag) {
          const heading = record.section.ownerDocument.createElement(record.accessibility.headingTag);
          heading.className = 'reader-virtual-heading';
          if (record.accessibility.headingId) heading.id = record.accessibility.headingId;
          heading.textContent = record.accessibility.label;
          shell.push(heading);
        }
        record.section.replaceChildren(...shell);
        record.section.setAttribute('role', 'group');
        if (record.accessibility.label) record.section.setAttribute('aria-label', record.accessibility.label);
        record.section.dataset.readerVirtualized = 'true';
        record.virtual = true;
        return true;
      } catch (error) {
        this.onError(error);
        return false;
      } finally {
        record.pending = null;
      }
    }

    async _restore(record) {
      if (this.disposed || !record.virtual || !record.payload) return;
      if (record.restoreFailed) return;
      if (record.pending === 'restore') return record.pendingPromise;
      record.pending = 'restore';
      record.section.setAttribute('aria-busy', 'true');
      const task = (async () => {
        try {
          const html = await decompressText(record.payload);
          if (this.disposed || !this.root.contains(record.section)) return;
          record.section.innerHTML = html;
          record.payload = null;
          record.virtual = false;
          record.section.removeAttribute('data-reader-virtualized');
          record.section.removeAttribute('role');
          record.section.removeAttribute('aria-label');
          record.section.removeAttribute('aria-busy');
          this.onRestore(record.section);
          const scrollers = record.section.querySelectorAll('.markdown-table-scroll');
          record.restore?.forEach((state, index) => {
            if (scrollers[index]) {
              scrollers[index].scrollLeft = state.left;
              scrollers[index].scrollTop = state.top;
            }
          });
          record.restore = null;
        } catch (error) {
          record.section.removeAttribute('aria-busy');
          if (this.disposed || !this.root.contains(record.section)) throw error;
          record.restoreFailed = true;
          try {
            const fallback = await this.onRestoreFailure?.(record, error);
            if (!this.disposed && this.root.contains(record.section) && fallback) {
              if (typeof fallback === 'string') record.section.textContent = fallback;
              else if (fallback.nodeType) record.section.replaceChildren(fallback);
              record.section.dataset.readerRestoreFailed = 'true';
              record.section.removeAttribute('data-reader-virtualized');
              record.section.removeAttribute('role');
              record.section.removeAttribute('aria-label');
              record.payload = null;
              record.virtual = false;
            }
          } catch (fallbackError) {
            this.onError(fallbackError);
          }
          this.onError(error);
          throw error;
        } finally {
          record.pending = null;
          record.pendingPromise = null;
          this._scheduleTrim();
        }
      })();
      record.pendingPromise = task;
      return task;
    }
  }

  return { ReaderPageVirtualizer, streamsAvailable };
});
