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
  const DEFAULT_MAX_RESIDENT_ESTIMATED_BYTES = 16 * 1024 * 1024;
  const READER_WINDOW_ACTIVATION_HEIGHT = 8_000_000;
  const READER_WINDOW_MAX_HEIGHT = 6_000_000;
  const READER_WINDOW_SPACER_HEIGHT = 1_000_000;
  const READER_WINDOW_MAX_SECTIONS = 128;
  let nextStateKey = 0;
  const SCROLLER_SELECTOR = '.markdown-table-scroll, pre';
  const SPOILER_SELECTOR = '.markdown-spoiler';

  // A page can be rebuilt from its source only when every interactive state it
  // holds is one the Reader knows how to record and reapply. The number of
  // controls does not matter: only changed state is recorded.
  function canSafelyVirtualizeSection(section) {
    const document = section?.ownerDocument;
    if (!document?.createTreeWalker) return false;
    const walker = document.createTreeWalker(section, 1);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const tag = node.tagName;
      if ((tag === 'SUMMARY' && !node.closest('details')) || tag === 'TEXTAREA'
          || tag === 'VIDEO' || tag === 'AUDIO' || tag === 'IFRAME'
          || tag === 'OBJECT' || tag === 'EMBED') return false;
      if (tag === 'INPUT') {
        if (node.type !== 'checkbox' || !node.disabled) return false;
      } else if (tag === 'SELECT') {
        if (!node.classList.contains('code-language-select')
            || !node.closest('.code-block-controls')) return false;
      } else if (tag === 'BUTTON') {
        if (!node.classList.contains('code-copy-button')
            || !node.closest('.code-block-controls')) return false;
      }
    }
    return true;
  }

  function defaultSelectValue(select) {
    for (const option of select.options) if (option.defaultSelected) return option.value;
    return select.options[0]?.value ?? '';
  }

  // Records only what differs from a fresh render of the page, so the stored
  // state grows with what the reader changed, not with the size of the page.
  // Returns null when nothing differs.
  function captureSectionChanges(section) {
    const changes = {};
    const openDetails = [];
    section.querySelectorAll('details').forEach((node, index) => { if (node.open) openDetails.push(index); });
    if (openDetails.length) changes.openDetails = openDetails;
    const toggledCheckboxes = [];
    section.querySelectorAll('input[type="checkbox"]').forEach((node, index) => {
      if (node.checked !== node.defaultChecked) toggledCheckboxes.push(index);
    });
    if (toggledCheckboxes.length) changes.toggledCheckboxes = toggledCheckboxes;
    const languages = [];
    section.querySelectorAll('select.code-language-select').forEach((node, index) => {
      if (node.value !== defaultSelectValue(node)) languages.push([index, node.value]);
    });
    if (languages.length) changes.codeLanguages = languages;
    const revealed = [];
    section.querySelectorAll(SPOILER_SELECTOR).forEach((node, index) => {
      if (node.classList.contains('revealed')) revealed.push(index);
    });
    if (revealed.length) changes.revealedSpoilers = revealed;
    const scrolls = [];
    section.querySelectorAll(SCROLLER_SELECTOR).forEach((node, index) => {
      if (node.scrollLeft || node.scrollTop) scrolls.push([index, node.scrollLeft, node.scrollTop]);
    });
    if (scrolls.length) changes.scrollPositions = scrolls;
    return Object.keys(changes).length ? changes : null;
  }

  // Sets every recorded control to its recorded state and every other control
  // to its rendered default. Safe whether the page came back from stored HTML
  // (which may already carry some state) or was rebuilt from source.
  function applySectionChanges(section, changes) {
    const openDetails = new Set(changes?.openDetails || []);
    section.querySelectorAll('details').forEach((node, index) => {
      const open = openDetails.has(index);
      if (node.open !== open) node.open = open;
    });
    const toggled = new Set(changes?.toggledCheckboxes || []);
    section.querySelectorAll('input[type="checkbox"]').forEach((node, index) => {
      node.checked = toggled.has(index) ? !node.defaultChecked : node.defaultChecked;
    });
    const languages = new Map(changes?.codeLanguages || []);
    section.querySelectorAll('select.code-language-select').forEach((node, index) => {
      const value = languages.has(index) ? languages.get(index) : defaultSelectValue(node);
      const codeInfo = node.closest('pre')?.dataset.codeInfo;
      if (node.value !== value || (codeInfo !== undefined && codeInfo !== value && languages.has(index))) {
        node.dispatchEvent(new Event('markdownvision:populate-languages'));
        if (![...node.options].some((option) => option.value === value)) node.add(new Option(value, value));
        node.value = value;
        node.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    const revealed = new Set(changes?.revealedSpoilers || []);
    section.querySelectorAll(SPOILER_SELECTOR).forEach((node, index) => {
      if (node.classList.contains('revealed') !== revealed.has(index)) node.click();
    });
    if (changes?.scrollPositions?.length) {
      const scrollers = section.querySelectorAll(SCROLLER_SELECTOR);
      for (const [index, left, top] of changes.scrollPositions) {
        if (!scrollers[index]) continue;
        scrollers[index].scrollLeft = left;
        scrollers[index].scrollTop = top;
      }
    }
  }

  // Minimal stand-in used when no document core supplies UI state (tests).
  function createLocalUiState() {
    const scopes = new Map();
    return {
      get(offset, key) { return scopes.get(offset)?.get(key); },
      set(offset, key, value) {
        if (value === undefined || value === null) { this.delete(offset, key); return; }
        if (!scopes.has(offset)) scopes.set(offset, new Map());
        scopes.get(offset).set(key, value);
      },
      delete(offset, key) {
        const scope = scopes.get(offset);
        if (!scope) return;
        scope.delete(key);
        if (!scope.size) scopes.delete(offset);
      },
      deleteKey(key) {
        for (const offset of [...scopes.keys()]) this.delete(offset, key);
      },
    };
  }

  const BLOCK_SELECTOR = 'p,li,tr,h1,h2,h3,h4,h5,h6,blockquote,pre,hr';

  // Size and height estimates from native element counts and the page's
  // source length. Walking every node and attribute here cost more than
  // rendering the page on dense documents.
  function estimateSectionMetrics(section, sourceLength) {
    const document = section.ownerDocument;
    const view = document.defaultView;
    const rootStyle = view?.getComputedStyle(section.parentElement || section);
    const fontSize = Number.parseFloat(rootStyle?.fontSize) || 18;
    const lineHeight = Number.parseFloat(rootStyle?.lineHeight) || fontSize * 1.6;
    const width = Math.max(fontSize * 12, section.parentElement?.clientWidth || 800);
    const averageCharactersPerLine = Math.max(24, width / (fontSize * 0.54));
    const elementCount = section.getElementsByTagName('*').length;
    const textLength = sourceLength > 0 ? sourceLength : section.textContent.length;
    let estimatedHeight;
    if (section.classList.contains('large-code-page')) {
      const pre = section.querySelector('pre.large-code-fragment');
      const maxBlockSize = Number.parseFloat(view?.getComputedStyle(pre || section).maxBlockSize) || 1200;
      estimatedHeight = Math.min(maxBlockSize, 1200) + fontSize * 1.2;
    } else {
      const blockCount = section.querySelectorAll(BLOCK_SELECTOR).length;
      const imageCount = section.getElementsByTagName('img').length;
      let codeLineBreaks = 0;
      for (const code of section.querySelectorAll('pre > code')) {
        const text = code.textContent;
        for (let index = text.indexOf('\n'); index >= 0; index = text.indexOf('\n', index + 1)) codeLineBreaks += 1;
      }
      const visualLines = Math.max(1, codeLineBreaks + blockCount, Math.ceil(textLength / averageCharactersPerLine));
      estimatedHeight = visualLines * lineHeight + blockCount * fontSize * 0.55 + imageCount * fontSize * 8;
    }
    return {
      estimatedResidentBytes: Math.max(elementCount * 200 + textLength * 2, sourceLength * 2),
      estimatedHeight: Math.max(lineHeight * 2, estimatedHeight),
    };
  }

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

  function sectionAnchorElements(section, footnoteRange) {
    const elements = [...section.querySelectorAll('[id], [data-section-anchor]')];
    if (!footnoteRange) return elements;
    return elements.filter(element => {
      if (!element.matches('li.footnote-item') || element.parentElement?.parentElement !== section) return true;
      const ordinal = /^fn([1-9]\d*)$/.exec(element.id);
      return !ordinal || Number(ordinal[1]) < footnoteRange.first || Number(ordinal[1]) > footnoteRange.last;
    });
  }

  function sectionAnchors(section, footnoteRange) {
    return sectionAnchorElements(section, footnoteRange)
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
      this.maxResidentEstimatedBytes = Number.isSafeInteger(options.maxResidentEstimatedBytes)
        ? Math.max(1024, options.maxResidentEstimatedBytes) : DEFAULT_MAX_RESIDENT_ESTIMATED_BYTES;
      this.windowActivationHeight = Number.isFinite(options.windowActivationHeight)
        ? Math.max(1, options.windowActivationHeight) : READER_WINDOW_ACTIVATION_HEIGHT;
      this.windowMaxHeight = Number.isFinite(options.windowMaxHeight)
        ? Math.max(1, options.windowMaxHeight) : READER_WINDOW_MAX_HEIGHT;
      this.windowSpacerHeight = Number.isFinite(options.windowSpacerHeight)
        ? Math.max(0, options.windowSpacerHeight) : READER_WINDOW_SPACER_HEIGHT;
      this.windowMaxSections = Number.isSafeInteger(options.windowMaxSections)
        ? Math.max(1, options.windowMaxSections) : READER_WINDOW_MAX_SECTIONS;
      this.onRestore = typeof options.onRestore === 'function' ? options.onRestore : () => {};
      this.onRestoreFailure = typeof options.onRestoreFailure === 'function' ? options.onRestoreFailure : null;
      // False once the document's source has moved past the revision these
      // pages were made from (an edit, until the Reader is rebound or
      // replaced). Pages read from the source then stay placeholders rather
      // than fail; sourceChanged() fills the ones in view.
      this.isSourceCurrent = typeof options.isSourceCurrent === 'function' ? options.isSourceCurrent : () => true;
      this.readSourceBackedPage = typeof options.readSourceBackedPage === 'function'
        ? options.readSourceBackedPage : null;
      this.restoreSourceBackedPage = typeof options.restoreSourceBackedPage === 'function'
        ? options.restoreSourceBackedPage : null;
      this.prepareSourceBackedPage = typeof options.prepareSourceBackedPage === 'function'
        ? options.prepareSourceBackedPage : null;
      this.onDispose = typeof options.onDispose === 'function' ? options.onDispose : null;
      this.compressedStorage = options.compressedStorage;
      this.validateSourceFallback = typeof options.validateSourceFallback === 'function'
        ? options.validateSourceFallback : null;
      this.isSourceFallbackCurrent = typeof options.isSourceFallbackCurrent === 'function'
        ? options.isSourceFallbackCurrent : null;
      this.restoreSourceFallbackPage = typeof options.restoreSourceFallbackPage === 'function'
        ? options.restoreSourceFallbackPage : null;
      this.restoreUnsanitizedPage = typeof options.restoreUnsanitizedPage === 'function'
        ? options.restoreUnsanitizedPage : null;
      this.sourceFallbackLabel = typeof options.sourceFallbackLabel === 'string' ? options.sourceFallbackLabel : '';
      this.onError = typeof options.onError === 'function' ? options.onError : () => {};
      this.uiState = options.uiState || createLocalUiState();
      // Page offsets belong to one rendering of one revision, so each Reader
      // instance records under its own key and removes it when disposed.
      this.stateKey = `reader-page:${++nextStateKey}`;
      this.records = [];
      this.windowSections = [];
      this.windowSectionByNode = new WeakMap();
      this.estimatedDocumentHeight = 0;
      this.windowed = false;
      this.windowStart = -1;
      this.windowEnd = -1;
      this.windowStartSection = -1;
      this.windowEndSection = -1;
      this.windowRefreshScheduled = false;
      this.windowTransitioning = false;
      this.windowTransitionVersion = 0;
      this.windowSectionVisits = 0;
      this.byNode = new WeakMap();
      this.byPageIndex = new Map();
      this.anchors = new Map();
      this.footnoteAnchorPages = [];
      this.windowAnchorSections = new Map();
      this.residentRecords = new Set();
      this.residentEstimatedBytes = 0;
      this.peakResidentPages = 0;
      this.peakResidentEstimatedBytes = 0;
      this.trimRecordsVisited = 0;
      this.searchPinnedRecords = new Set();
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
      this.scrollHandler = () => this._handleWindowScroll();
      this.scrollRoot?.addEventListener('scroll', this.scrollHandler, { passive: true });
      this.resizeObserver = typeof ResizeObserver === 'function'
        ? new ResizeObserver((entries) => this._observeWindowResizes(entries)) : null;
      if (typeof document !== 'undefined') {
        document.addEventListener('selectionchange', this.selectionHandler);
        document.addEventListener('focusin', this.focusHandler, true);
        document.addEventListener('focusout', this.blurHandler, true);
      }
    }

    register(section, { footerPage = null, footnoteRange = null } = {}) {
      if (this.disposed || !section || section.parentElement !== this.root) return false;
      const tailIndex = this.root.lastChild === section ? this.root.childNodes.length - 1 : -1;
      const pageIndex = tailIndex >= 0 ? tailIndex : Array.prototype.indexOf.call(this.root.childNodes, section);
      let windowSection = this.windowSectionByNode.get(section);
      let anchors = null;
      if (!windowSection && pageIndex >= 0) {
        const metrics = estimateSectionMetrics(section, Number(section.dataset.sourceLength) || 0);
        windowSection = { section, pageIndex, ...metrics };
        this.windowSectionByNode.set(section, windowSection);
        this.windowSections.push(windowSection);
        if (footnoteRange) this.footnoteAnchorPages.push({ ...footnoteRange, windowSection });
        anchors = sectionAnchors(section, footnoteRange);
        for (const anchor of anchors) {
          if (!this.windowAnchorSections.has(anchor)) this.windowAnchorSections.set(anchor, windowSection);
        }
        this.estimatedDocumentHeight += metrics.estimatedHeight;
        if (this.windowed) {
          this._markWindowSection(windowSection);
          this._updateWindowSpacers();
        }
        else if (this.enabled && this.estimatedDocumentHeight > this.windowActivationHeight) {
          this._scheduleWindowRefresh(pageIndex);
        }
      }
      if (!this.enabled || section.dataset.readerVirtualizerRegistered === 'true') return false;
      const sourceLength = footerPage === null ? Number(section.dataset.sourceLength) : 0;
      if ((footerPage === null && (!Number.isSafeInteger(sourceLength) || sourceLength <= 0 || sourceLength > this.maxPageChars))
          || !canSafelyVirtualizeSection(section)) return false;
      section.dataset.readerVirtualizerRegistered = 'true';
      const metrics = windowSection || estimateSectionMetrics(section, sourceLength);
      const record = {
        section,
        index: this.records.length,
        pageIndex,
        sourceStart: Number(section.dataset.sourceStart),
        sourceEnd: Number(section.dataset.sourceEnd),
        sourceLength,
        footerPage,
        sourceBacked: footerPage !== null || section.dataset.readerSourceBacked === 'true',
        sourceFallback: false,
        sourceFallbackVisible: false,
        estimatedResidentBytes: metrics.estimatedResidentBytes,
        residentWeightBytes: metrics.estimatedResidentBytes,
        lastVirtualizedBytes: 0,
        estimatedHeight: windowSection?.estimatedHeight ?? metrics.estimatedHeight,
        payload: null,
        compressionFailed: false,
        virtualizationBlocked: false,
        inRange: false,
        wasSeen: false,
        lastSeen: 0,
        pinned: false,
        virtual: false,
        pending: null,
        restore: null,
        accessibility: sectionAccessibilitySummary(section),
      };
      this.records.push(record);
      this._trackResident(record);
      this.byNode.set(section, record);
      if (record.pageIndex >= 0) this.byPageIndex.set(record.pageIndex, record);
      // In-page links resolve through this map (revealAnchor), so evicted
      // pages keep no placeholder element per anchor.
      for (const anchor of anchors || sectionAnchors(section, footnoteRange)) {
        if (!this.anchors.has(anchor)) this.anchors.set(anchor, record);
      }
      this.observer.observe(section);
      if (this.windowed) this._markWindowSection(windowSection);
      this._scheduleTrim();
      return true;
    }

    // Registers a streamed page that was never mounted. Its content comes back
    // when it nears the viewport: rebuilt from source when the parser recorded
    // its context (sourceBacked), otherwise from the page's HTML, which is
    // compressed to storage here without building any DOM.
    registerDeferred(section, { html = null, anchors = [], accessibility = null, estimatedHeight = 1200,
      sourceBacked = false } = {}) {
      if (!this.enabled || this.disposed || !section || section.parentElement !== this.root
          || this.byNode.has(section)) return false;
      const sourceStart = Number(section.dataset.sourceStart);
      const sourceEnd = Number(section.dataset.sourceEnd);
      const sourceLength = sourceEnd - sourceStart;
      if (!Number.isSafeInteger(sourceStart) || !Number.isSafeInteger(sourceEnd) || sourceLength <= 0
          || sourceLength > this.maxPageChars || (!sourceBacked && typeof html !== 'string')) return false;
      const tailIndex = this.root.lastChild === section ? this.root.childNodes.length - 1 : -1;
      const pageIndex = tailIndex >= 0 ? tailIndex : Array.prototype.indexOf.call(this.root.childNodes, section);
      // A dense rendered page holds roughly 24 bytes of DOM per source character.
      const estimatedResidentBytes = sourceLength * 24;
      const windowSection = { section, pageIndex, estimatedResidentBytes, estimatedHeight };
      this.windowSectionByNode.set(section, windowSection);
      this.windowSections.push(windowSection);
      for (const anchor of anchors) {
        if (!this.windowAnchorSections.has(anchor)) this.windowAnchorSections.set(anchor, windowSection);
      }
      this.estimatedDocumentHeight += estimatedHeight;
      section.dataset.readerVirtualizerRegistered = 'true';
      const record = {
        section, index: this.records.length, pageIndex, sourceStart, sourceEnd, sourceLength,
        footerPage: null, sourceBacked: Boolean(sourceBacked), sourceFallback: false, sourceFallbackVisible: false,
        estimatedResidentBytes, residentWeightBytes: estimatedResidentBytes, lastVirtualizedBytes: 0,
        estimatedHeight, payload: null, deferredHtml: sourceBacked ? null : html, unsanitized: !sourceBacked,
        compressionFailed: false, virtualizationBlocked: false, inRange: false, wasSeen: false, lastSeen: 0,
        pinned: false, virtual: true, pending: null,
        accessibility: accessibility || { headingTag: '', headingId: '', label: '' },
      };
      section.style.minHeight = `${Math.round(estimatedHeight)}px`;
      section.replaceChildren(...this._createVirtualShell(record, false));
      this._markVirtualShell(record, false);
      this.records.push(record);
      this.byNode.set(section, record);
      this.byPageIndex.set(pageIndex, record);
      for (const anchor of anchors) if (!this.anchors.has(anchor)) this.anchors.set(anchor, record);
      this.observer.observe(section);
      if (this.windowed) {
        this._markWindowSection(windowSection);
        this._updateWindowSpacers();
      } else if (this.estimatedDocumentHeight > this.windowActivationHeight) {
        this._scheduleWindowRefresh(pageIndex);
      }
      if (record.deferredHtml !== null) this._storeDeferredHtml(record);
      return true;
    }

    // Compresses deferred page HTML one page at a time. Until it is stored the
    // HTML stays in memory, so a page that scrolls into view early still opens.
    _storeDeferredHtml(record) {
      this.deferredStoreQueue = (this.deferredStoreQueue || Promise.resolve()).then(async () => {
        if (this.disposed || record.deferredHtml === null) return;
        let payload = await compressText(record.deferredHtml);
        if (this.compressedStorage) {
          const storage = await this.compressedStorage();
          if (this.disposed || record.deferredHtml === null) return;
          await storage.writeCompressedPage(record.pageIndex, payload);
          payload = { stored: true, byteLength: payload.byteLength };
        }
        if (this.disposed || record.deferredHtml === null || !record.virtual) return;
        record.payload = payload;
        record.deferredHtml = null;
      }).catch((error) => this.onError(error));
    }

    registerExisting() {
      for (const section of this.root.querySelectorAll(':scope > .large-markdown-section')) this.register(section);
      this._scheduleTrim();
    }

    _windowSectionIndex(pageIndex) {
      let low = 0;
      let high = this.windowSections.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (this.windowSections[middle].pageIndex < pageIndex) low = middle + 1;
        else high = middle;
      }
      return low < this.windowSections.length ? low : -1;
    }

    _visibleWindowSection() {
      if (!this.scrollRoot) return null;
      const viewport = this.scrollRoot.getBoundingClientRect();
      const first = this.windowed && this.windowStartSection >= 0 ? this.windowStartSection : 0;
      const end = this.windowed && this.windowEndSection >= 0
        ? this.windowEndSection : this.windowSections.length;
      let nearest = null;
      let nearestDistance = Number.POSITIVE_INFINITY;
      for (let index = first; index < end; index += 1) {
        const entry = this.windowSections[index];
        if (!entry || entry.section.dataset.readerOutsideWindow === 'true') continue;
        const rect = entry.section.getBoundingClientRect();
        if (rect.bottom <= viewport.top || rect.top >= viewport.bottom) continue;
        const distance = Math.abs(rect.top - viewport.top);
        if (distance < nearestDistance) {
          nearest = entry;
          nearestDistance = distance;
        }
      }
      return nearest;
    }

    _buildWindow(centerPageIndex, requestedFirstPage = centerPageIndex, requestedLastPage = centerPageIndex) {
      if (!this.windowSections.length) return null;
      let center = this._windowSectionIndex(centerPageIndex);
      if (center < 0) center = this.windowSections.length - 1;
      let first = this._windowSectionIndex(Math.min(requestedFirstPage, requestedLastPage));
      if (first < 0) first = center;
      let last = this._windowSectionIndex(Math.max(requestedFirstPage, requestedLastPage));
      if (last < 0) last = center;
      let start = Math.min(first, last);
      let end = Math.max(first, last) + 1;
      let height = 0;
      for (let index = start; index < end; index += 1) height += this.windowSections[index].estimatedHeight;

      const coverage = this.selectionCoverage;
      if (coverage && Number.isSafeInteger(coverage.firstPageIndex) && Number.isSafeInteger(coverage.lastPageIndex)
          && coverage.lastPageIndex - coverage.firstPageIndex < this.windowMaxSections) {
        const selectionStart = this._windowSectionIndex(coverage.firstPageIndex);
        const selectionEnd = this._windowSectionIndex(coverage.lastPageIndex);
        if (selectionStart >= 0 && selectionEnd >= selectionStart
            && Math.max(end, selectionEnd + 1) - Math.min(start, selectionStart) <= this.windowMaxSections) {
          start = Math.min(start, selectionStart);
          end = Math.max(end, selectionEnd + 1);
          height = 0;
          for (let index = start; index < end; index += 1) height += this.windowSections[index].estimatedHeight;
        }
      }

      while (end - start < this.windowMaxSections && height < this.windowMaxHeight
          && (start > 0 || end < this.windowSections.length)) {
        const canLeft = start > 0;
        const canRight = end < this.windowSections.length;
        const leftDistance = center - start;
        const rightDistance = end - 1 - center;
        const takeLeft = canLeft && (!canRight || leftDistance <= rightDistance);
        const candidate = takeLeft ? this.windowSections[start - 1] : this.windowSections[end];
        if (height + candidate.estimatedHeight > this.windowMaxHeight && end > start) {
          if (takeLeft) {
            if (canRight && height + this.windowSections[end].estimatedHeight <= this.windowMaxHeight) {
              height += this.windowSections[end].estimatedHeight;
              end += 1;
              continue;
            }
            if (canRight) {
              const right = this.windowSections[end];
              if (height + right.estimatedHeight > this.windowMaxHeight) break;
              height += right.estimatedHeight;
              end += 1;
              continue;
            }
            break;
          }
          if (canLeft && height + this.windowSections[start - 1].estimatedHeight <= this.windowMaxHeight) {
            height += this.windowSections[start - 1].estimatedHeight;
            start -= 1;
            continue;
          }
          if (canLeft) {
            const left = this.windowSections[start - 1];
            if (height + left.estimatedHeight > this.windowMaxHeight) break;
            height += left.estimatedHeight;
            start -= 1;
            continue;
          }
          break;
        }
        height += candidate.estimatedHeight;
        if (takeLeft) start -= 1;
        else end += 1;
      }
      return { start, end, height };
    }

    _updateWindowSpacers() {
      if (!this.windowed) return;
      const top = this.windowStartSection > 0 ? this.windowSpacerHeight : 0;
      const bottom = this.windowEndSection < this.windowSections.length ? this.windowSpacerHeight : 0;
      this.root.style.setProperty('--reader-window-top-spacer', `${top}px`);
      this.root.style.setProperty('--reader-window-bottom-spacer', `${bottom}px`);
    }

    _markWindowSection(entry) {
      if (!this.windowed || !entry) return;
      this.windowSectionVisits += 1;
      const inside = entry.pageIndex >= this.windowStart && entry.pageIndex <= this.windowEnd;
      const isOutside = entry.section.dataset.readerOutsideWindow === 'true';
      if (inside && isOutside) entry.section.removeAttribute('data-reader-outside-window');
      else if (!inside && !isOutside) entry.section.dataset.readerOutsideWindow = 'true';
    }

    async _applyWindow(centerPageIndex, requestedFirstPage = centerPageIndex,
      requestedLastPage = centerPageIndex, { anchor = null, alignPage = null } = {}) {
      const next = this._buildWindow(centerPageIndex, requestedFirstPage, requestedLastPage);
      if (!next) return;
      const transitionVersion = ++this.windowTransitionVersion;
      const previousWindowed = this.windowed;
      const previousStart = this.windowStartSection;
      const previousEnd = this.windowEndSection;
      let anchorEntry = anchor || this._visibleWindowSection();
      const nextFirstPage = this.windowSections[next.start].pageIndex;
      const nextLastPage = this.windowSections[next.end - 1].pageIndex;
      if (anchorEntry && (anchorEntry.pageIndex < nextFirstPage || anchorEntry.pageIndex > nextLastPage)) {
        anchorEntry = null;
        alignPage ??= centerPageIndex;
      }
      const anchorTop = anchorEntry?.section.getBoundingClientRect().top;
      this.windowTransitioning = true;
      this.windowed = true;
      this.windowStartSection = next.start;
      this.windowEndSection = next.end;
      this.windowStart = this.windowSections[next.start].pageIndex;
      this.windowEnd = this.windowSections[next.end - 1].pageIndex;
      this.root.classList.add('reader-windowed');
      if (!previousWindowed || previousStart < 0 || previousEnd < 0) {
        for (let index = 0; index < this.windowSections.length; index += 1) {
          this._markWindowSection(this.windowSections[index]);
        }
      } else {
        for (let index = previousStart; index < previousEnd; index += 1) {
          if (index < next.start || index >= next.end) this._markWindowSection(this.windowSections[index]);
        }
        for (let index = next.start; index < next.end; index += 1) {
          if (index < previousStart || index >= previousEnd) this._markWindowSection(this.windowSections[index]);
        }
      }
      this._updateWindowSpacers();
      if (this.resizeObserver) {
        this.resizeObserver.disconnect();
        for (let index = next.start; index < next.end; index += 1) {
          this.resizeObserver.observe(this.windowSections[index].section);
        }
      }
      await new Promise((resolve) => {
        const view = this.root.ownerDocument.defaultView;
        if (view?.requestAnimationFrame) view.requestAnimationFrame(resolve);
        else setTimeout(resolve, 0);
      });
      if (this.disposed || transitionVersion !== this.windowTransitionVersion) return false;
      const shell = this.scrollRoot;
      if (shell && alignPage !== null) {
        const targetIndex = this._windowSectionIndex(alignPage);
        const target = targetIndex >= 0 ? this.windowSections[targetIndex] : null;
        if (target && target.pageIndex >= this.windowStart && target.pageIndex <= this.windowEnd) {
          const top = target.section.getBoundingClientRect().top;
          const box = shell.getBoundingClientRect();
          shell.scrollTop += top - box.top - 16;
        }
      } else if (shell && anchorEntry && Number.isFinite(anchorTop)) {
        const top = anchorEntry.section.getBoundingClientRect().top;
        shell.scrollTop += top - anchorTop;
      }
      if (transitionVersion === this.windowTransitionVersion) this.windowTransitioning = false;
      return transitionVersion === this.windowTransitionVersion;
    }

    _scheduleWindowRefresh(pageIndex) {
      if (this.disposed || this.windowRefreshScheduled) return;
      this.windowRefreshScheduled = true;
      const view = this.root.ownerDocument.defaultView;
      const run = () => {
        this.windowRefreshScheduled = false;
        if (this.disposed) return;
        if (!this.windowed && (this.estimatedDocumentHeight > this.windowActivationHeight
            || this.root.scrollHeight > this.windowActivationHeight)) {
          const visible = this._visibleWindowSection();
          const center = visible?.pageIndex ?? this.windowSections[0]?.pageIndex ?? pageIndex;
          void this._applyWindow(center, center, center, { anchor: visible });
        }
      };
      if (view?.requestAnimationFrame) view.requestAnimationFrame(run);
      else setTimeout(run, 0);
    }

    _handleWindowScroll() {
      if (!this.windowed || this.windowTransitioning || this.windowRefreshScheduled
          || this.windowStartSection < 0 || !this.scrollRoot) return;
      const viewport = this.scrollRoot.getBoundingClientRect();
      const first = this.windowSections[this.windowStartSection];
      const last = this.windowSections[this.windowEndSection - 1];
      const margin = Math.max(240, this.scrollRoot.clientHeight * 0.6);
      // Each spacer stands for the rest of the document on its side. Close to
      // the window the window steps along with the reader; deeper in a spacer
      // (a scroll bar drag or a jump) the position maps proportionally to a
      // page, so the reader lands there in one move instead of mounting pages
      // at every step on the way.
      const deep = Math.max(this.scrollRoot.clientHeight * 3, 2400);
      const middle = (viewport.top + viewport.bottom) / 2;
      const step = Math.floor(this.windowMaxSections / 3);
      let centerPage = null;
      let alignPage = null;
      let visible = null;
      const firstTop = first.section.getBoundingClientRect().top;
      const lastBottom = last.section.getBoundingClientRect().bottom;
      if (this.windowStartSection > 0 && firstTop > viewport.top + margin) {
        const depth = firstTop - middle;
        let index = Math.max(0, this.windowStartSection - step);
        if (depth > deep && this.windowSpacerHeight > 0) {
          const fraction = Math.min(1, Math.max(0, 1 - depth / this.windowSpacerHeight));
          index = Math.min(this.windowStartSection - 1, Math.round(fraction * (this.windowStartSection - 1)));
          alignPage = this.windowSections[index].pageIndex;
        }
        centerPage = this.windowSections[index].pageIndex;
      } else if (this.windowEndSection < this.windowSections.length && lastBottom < viewport.bottom - margin) {
        const depth = middle - lastBottom;
        const remaining = this.windowSections.length - this.windowEndSection;
        let index = Math.min(this.windowSections.length - 1, this.windowEndSection + step);
        if (depth > deep && this.windowSpacerHeight > 0) {
          const fraction = Math.min(1, Math.max(0, depth / this.windowSpacerHeight));
          index = this.windowEndSection + Math.round(fraction * (remaining - 1));
          alignPage = this.windowSections[index].pageIndex;
        }
        centerPage = this.windowSections[index].pageIndex;
      }
      if (centerPage === null) return;
      this.windowRefreshScheduled = true;
      visible = alignPage === null ? this._visibleWindowSection() : null;
      const view = this.root.ownerDocument.defaultView;
      const run = () => {
        this.windowRefreshScheduled = false;
        if (!this.disposed && this.windowed) {
          const anchorPage = alignPage ?? visible?.pageIndex ?? centerPage;
          void this._applyWindow(centerPage, anchorPage, anchorPage, {
            anchor: visible,
            alignPage: alignPage ?? (visible ? null : centerPage),
          });
        }
      };
      if (view?.requestAnimationFrame) view.requestAnimationFrame(run);
      else setTimeout(run, 0);
    }

    _observeWindowResizes(entries) {
      if (!this.windowed || this.disposed) return;
      let changed = false;
      for (const entry of entries) {
        const item = this.windowSectionByNode.get(entry.target);
        // A hidden Reader (editing, saving a PDF) has no sizes to learn.
        if (!item || (!entry.contentRect.width && !entry.contentRect.height)) continue;
        const next = Math.max(1, entry.contentRect.height);
        if (Math.abs(next - item.estimatedHeight) > 2) {
          this.estimatedDocumentHeight += next - item.estimatedHeight;
          item.estimatedHeight = next;
          const record = this.byNode.get(item.section);
          if (record) record.estimatedHeight = next;
          changed = true;
        }
      }
      if (changed) this._updateWindowSpacers();
    }

    markComplete() {
      this.complete = true;
      if (!this.windowed && this.enabled && (this.estimatedDocumentHeight > this.windowActivationHeight
          || this.root.scrollHeight > this.windowActivationHeight)) {
        const visible = this._visibleWindowSection();
        const center = visible?.pageIndex ?? this.windowSections[0]?.pageIndex ?? 0;
        void this._applyWindow(center, center, center, { anchor: visible });
      }
      this._scheduleTrim();
    }

    setPaused(value) {
      this.paused = Boolean(value);
      if (!this.paused) this._scheduleTrim();
    }

    // Fills the placeholders in view once the source is current again.
    sourceChanged() {
      if (this.disposed || !this.scrollRoot || !this.isSourceCurrent()) return;
      const viewport = this.scrollRoot.getBoundingClientRect();
      for (const record of this.byPageIndex.values()) {
        if (!record.virtual || record.restoreFailed || !this.root.contains(record.section)) continue;
        const box = record.section.getBoundingClientRect();
        if (box.bottom >= viewport.top && box.top <= viewport.bottom) void this._restore(record).catch(() => {});
      }
    }

    setHoldAll(value) {
      this.holdAll = Boolean(value);
      if (!this.holdAll) this._scheduleTrim();
    }

    get hasVirtualizedPages() {
      return this.records.some((record) => record.virtual);
    }

    getStats() {
      let virtualPages = 0;
      let compressedBytes = 0;
      let storedCompressedBytes = 0;
      let sourceChars = 0;
      let sourceBackedVirtualPages = 0;
      let sourceFallbackPages = 0;
      let sourceFallbackVisiblePages = 0;
      let compressionFailedPages = 0;
      for (const record of this.records) {
        if (record.virtual) {
          virtualPages += 1;
          if (record.sourceBacked) sourceBackedVirtualPages += 1;
          if (record.sourceFallback) sourceFallbackPages += 1;
          if (record.payload?.stored) storedCompressedBytes += record.payload.byteLength;
          else compressedBytes += record.payload?.byteLength || 0;
        }
        if (record.sourceFallbackVisible) sourceFallbackVisiblePages += 1;
        if (record.compressionFailed) compressionFailedPages += 1;
        sourceChars += record.sourceLength;
      }
      return { pages: this.records.length, residentPages: this.residentRecords.size,
        residentEstimatedBytes: this.residentEstimatedBytes,
        peakResidentPages: this.peakResidentPages, peakResidentEstimatedBytes: this.peakResidentEstimatedBytes,
        maxResidentEstimatedBytes: this.maxResidentEstimatedBytes, virtualPages, sourceBackedVirtualPages,
        sourceFallbackPages, sourceFallbackVisiblePages,
        compressionFailedPages, compressedBytes, storedCompressedBytes, sourceChars, trimRecordsVisited: this.trimRecordsVisited,
        windowSectionVisits: this.windowSectionVisits };
    }

    _trackResident(record) {
      if (!record || record.virtual || this.residentRecords.has(record) || !this.root.contains(record.section)) return;
      this.residentRecords.add(record);
      this.residentEstimatedBytes += record.residentWeightBytes;
      this.peakResidentPages = Math.max(this.peakResidentPages, this.residentRecords.size);
      this.peakResidentEstimatedBytes = Math.max(this.peakResidentEstimatedBytes, this.residentEstimatedBytes);
    }

    _untrackResident(record) {
      if (!record || !this.residentRecords.delete(record)) return;
      this.residentEstimatedBytes = Math.max(0, this.residentEstimatedBytes - record.residentWeightBytes);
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
      const windowEntry = this.windowAnchorSections.get(id) || this._footnoteAnchorPage(id);
      const record = this.anchors.get(id) || this.byPageIndex.get(windowEntry?.pageIndex);
      const pageIndex = record?.pageIndex ?? windowEntry?.pageIndex;
      if (!Number.isSafeInteger(pageIndex)) return null;
      if (record) {
        record.pinned = true;
        clearTimeout(record.pinTimer);
        record.pinTimer = setTimeout(() => {
          record.pinned = false;
          record.pinTimer = null;
          this._scheduleTrim();
        }, 3000);
      }
      // A scroll can take the Reader elsewhere before the page is in; the link
      // still leads to its place.
      let mounted = null;
      for (let attempt = 0; mounted === null && attempt < 3; attempt += 1) {
        mounted = await this.mountPageRange(pageIndex, pageIndex, { alignPage: pageIndex });
      }
      if (!mounted) return null;
      const section = record?.section || windowEntry?.section;
      if (!section || !this.root.contains(section)) return null;
      return section.querySelector(`#${CSS.escape(id)}`)
        || section.querySelector(`[data-section-anchor="${CSS.escape(id)}"]`)
        || section;
    }

    _footnoteAnchorPage(id) {
      const match = /^fn([1-9]\d*)$/.exec(id);
      if (!match) return null;
      const ordinal = Number(match[1]);
      let low = 0;
      let high = this.footnoteAnchorPages.length;
      while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (this.footnoteAnchorPages[middle].last < ordinal) low = middle + 1;
        else high = middle;
      }
      const page = this.footnoteAnchorPages[low];
      return page && page.first <= ordinal ? page.windowSection : null;
    }

    async restorePageIndex(pageIndex) {
      if (!Number.isSafeInteger(pageIndex) || pageIndex < 0) return null;
      const section = this.root.childNodes[pageIndex] || null;
      if (this.windowed) {
        await this.mountPageRange(pageIndex, pageIndex, { alignPage: pageIndex });
      } else {
        await this._restorePageContent(pageIndex);
      }
      return section;
    }

    async _restorePageContent(pageIndex) {
      const section = this.root.childNodes[pageIndex] || null;
      const record = this.byPageIndex.get(pageIndex);
      if (record?.virtual) await this._restore(record);
      return section;
    }

    async getSearchPageContent(pageIndex, { signal } = {}) {
      const checkCanceled = () => {
        if (signal?.aborted) throw new DOMException('The Reader search was canceled', 'AbortError');
      };
      checkCanceled();
      if (!Number.isSafeInteger(pageIndex) || pageIndex < 0) return null;
      const section = this.root.childNodes[pageIndex] || null;
      const record = this.byPageIndex.get(pageIndex);
      if (!record?.virtual) return section;
      // A search of an older revision stops, also when an edit lands while
      // it reads a page; the refreshed Reader runs it again.
      const staleSource = () => new DOMException('The Reader is refreshing after an edit', 'AbortError');
      if ((record.sourceBacked || record.sourceFallback) && !this.isSourceCurrent()) throw staleSource();
      if (record.sourceFallback && this.restoreSourceFallbackPage) {
        try { const page = await this.restoreSourceFallbackPage(record, { signal }); checkCanceled(); return page; }
        catch (error) {
          if (signal?.aborted || error?.name === 'AbortError') throw error;
          if (!this.isSourceCurrent()) throw staleSource();
          this.onError(error);
          return section;
        }
      }
      if (record.sourceBacked && this.readSourceBackedPage) {
        try {
          const page = await this.readSourceBackedPage(record, { signal });
          checkCanceled();
          return page;
        } catch (error) {
          if (signal?.aborted || error?.name === 'AbortError') throw error;
          if (!this.isSourceCurrent()) throw staleSource();
          this.onError(error);
          try { await this._restore(record); } catch {}
          return this.root.contains(record.section) ? record.section : null;
        }
      }
      if (!record.payload && record.deferredHtml == null) return section;
      try {
        const payload = record.payload;
        const html = record.deferredHtml ?? await this._readPayload(record, payload);
        checkCanceled();
        if (this.disposed || record.payload !== payload || !record.virtual) {
          return this.root.childNodes[pageIndex] || null;
        }
        const detachedPage = this.root.ownerDocument.createElement('div');
        // Deferred pages hold the parser's HTML before sanitization; it never
        // reaches the DOM except through the Reader's sanitizer.
        if (record.unsanitized) {
          if (!this.restoreUnsanitizedPage) throw new Error('This page cannot be read before it is sanitized');
          this.restoreUnsanitizedPage(detachedPage, html, record);
        } else detachedPage.innerHTML = html;
        return detachedPage;
      } catch (error) {
        if (signal?.aborted || error?.name === 'AbortError') throw error;
        this.onError(error);
        try { await this._restore(record); } catch {}
        return this.root.contains(record.section) ? record.section : null;
      }
    }

    async restorePageRange(firstPageIndex, lastPageIndex) {
      return this.mountPageRange(firstPageIndex, lastPageIndex);
    }

    // The first and last page indices whose source covers [start, end], or
    // null when no registered page does.
    pagesForSourceRange(start, end) {
      const sections = this.windowSections;
      const bounds = (entry) => [Number(entry.section.dataset.sourceStart), Number(entry.section.dataset.sourceEnd)];
      const find = (offset) => {
        let low = 0;
        let high = sections.length;
        while (low < high) {
          const middle = (low + high) >> 1;
          if (bounds(sections[middle])[1] < offset) low = middle + 1;
          else high = middle;
        }
        const entry = sections[low];
        if (!entry) return null;
        const [entryStart, entryEnd] = bounds(entry);
        return offset >= entryStart && offset <= entryEnd ? entry.pageIndex : null;
      };
      const first = find(Math.min(start, end));
      const last = find(Math.max(start, end));
      return first === null || last === null ? null : [first, last];
    }

    // True when every page in the range is in the DOM with its content.
    pageRangeResident(firstPageIndex, lastPageIndex) {
      for (let pageIndex = firstPageIndex; pageIndex <= lastPageIndex; pageIndex += 1) {
        const section = this.root.childNodes[pageIndex];
        if (!section?.isConnected || this.byPageIndex.get(pageIndex)?.virtual) return false;
      }
      return true;
    }

    // True once mounted; false if the pages cannot be; null if the Reader moved
    // elsewhere meanwhile.
    async mountPageRange(firstPageIndex, lastPageIndex, { alignPage = firstPageIndex } = {}) {
      if (this.disposed || !Number.isSafeInteger(firstPageIndex) || !Number.isSafeInteger(lastPageIndex)) return false;
      const first = Math.min(firstPageIndex, lastPageIndex);
      const last = Math.max(firstPageIndex, lastPageIndex);
      if (first < 0 || last >= this.root.childNodes.length) return false;

      if (this.windowed) {
        const firstIndex = this._windowSectionIndex(first);
        const afterLastIndex = this._windowSectionIndex(last + 1);
        const lastIndex = afterLastIndex < 0 ? this.windowSections.length - 1 : afterLastIndex - 1;
        // Footnote footer nodes are direct children outside the virtualized
        // section index. Mount the indexed portion of the checkpoint while
        // allowing these already-resident nodes to remain in the range.
        if (firstIndex < 0 || lastIndex < firstIndex) {
          for (let pageIndex = first; pageIndex <= last; pageIndex += 1) await this._restorePageContent(pageIndex);
          return !this.disposed;
        }
        let requestedHeight = 0;
        for (let index = firstIndex; index <= lastIndex; index += 1) {
          requestedHeight += this.windowSections[index].estimatedHeight;
          if (index - firstIndex + 1 > this.windowMaxSections
              || requestedHeight > this.windowMaxHeight) return false;
        }
        const indexedFirst = this.windowSections[firstIndex].pageIndex;
        const indexedLast = this.windowSections[lastIndex].pageIndex;
        const centeredPage = Number.isSafeInteger(alignPage) && alignPage >= indexedFirst && alignPage <= indexedLast
          && this.windowSections[this._windowSectionIndex(alignPage)]?.pageIndex === alignPage
          ? alignPage : indexedFirst;
        const applied = await this._applyWindow(centeredPage, indexedFirst, indexedLast, { alignPage: centeredPage });
        if (!applied) return this.disposed ? false : null;
        const transitionVersion = this.windowTransitionVersion;
        for (let pageIndex = first; pageIndex <= last; pageIndex += 1) {
          await this._restorePageContent(pageIndex);
          if (this.disposed) return false;
          if (transitionVersion !== this.windowTransitionVersion) return null;
        }
      } else {
        for (let pageIndex = first; pageIndex <= last; pageIndex += 1) {
          await this._restorePageContent(pageIndex);
        }
      }
      return true;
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
        if (record) this.searchPinnedRecords.add(record);
      }
    }

    releasePins() {
      this.searchPinnedRecords.clear();
      this._scheduleTrim();
    }

    dispose() {
      if (this.disposed) return;
      this.disposed = true;
      this.uiState.deleteKey?.(this.stateKey);
      this.onDispose?.();
      this.windowTransitionVersion += 1;
      this.windowTransitioning = false;
      this.windowRefreshScheduled = false;
      clearTimeout(this.trimTimer);
      this.observer?.disconnect();
      this.resizeObserver?.disconnect();
      this.scrollRoot?.removeEventListener('scroll', this.scrollHandler);
      this.root.classList.remove('reader-windowed');
      this.root.style.removeProperty('--reader-window-top-spacer');
      this.root.style.removeProperty('--reader-window-bottom-spacer');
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
      for (const entry of this.windowSections) entry.section?.removeAttribute('data-reader-outside-window');
      this.records.length = 0;
      this.residentRecords.clear();
      this.residentEstimatedBytes = 0;
      this.searchPinnedRecords.clear();
      this.byPageIndex.clear();
      this.anchors.clear();
      this.footnoteAnchorPages.length = 0;
      this.windowAnchorSections.clear();
      this.windowSections.length = 0;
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
      for (const record of incoming) {
        if (record.virtual && !record.restoreFailed) {
          // _restore reports failures and leaves a readable source fallback in
          // the section, but deliberately rethrows for callers that need to
          // react. IntersectionObserver has no caller to receive that error.
          void this._restore(record).catch(() => {});
        }
      }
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
      if (record.pinned || record.pinTokens?.size || this.searchPinnedRecords.has(record)) return true;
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
      const residentPages = this.residentRecords.size;
      const residentEstimatedBytes = this.residentEstimatedBytes;
      let excessPages = Math.max(0, residentPages - this.maxResidentPages);
      let excessBytes = Math.max(0, residentEstimatedBytes - this.maxResidentEstimatedBytes);
      if (excessPages <= 0 && excessBytes <= 0) return;
      const candidates = [];
      for (const record of this.residentRecords) {
        this.trimRecordsVisited += 1;
        if (!record.pending && !record.restoreFailed && (!record.compressionFailed || record.sourceFallbackVisible)
            && !record.inRange && !this._isPinned(record)
            && (this.complete || record.index < this.records.length - this.tailPages)
            && record.index >= this.edgePages && this.root.contains(record.section)) candidates.push(record);
      }
      candidates.sort((a, b) => (a.lastSeen || a.index) - (b.lastSeen || b.index));
      if (!candidates.length) return;
      this.trimTask = (async () => {
        for (const record of candidates) {
          if ((excessPages <= 0 && excessBytes <= 0) || this.disposed || this.holdAll || this.paused) break;
          if (await this._virtualize(record)) {
            excessPages = Math.max(0, excessPages - 1);
            excessBytes = Math.max(0, excessBytes - record.lastVirtualizedBytes);
          }
        }
      })().catch((error) => this.onError(error)).finally(() => {
        this.trimTask = null;
        if (this.trimAgain) {
          this.trimAgain = false;
          this._scheduleTrim();
        }
      });
    }

    async _readPayload(record, payload) {
      if (!payload.stored) return decompressText(payload);
      const storage = await this.compressedStorage();
      const bytes = await storage.readCompressedPage(record.pageIndex);
      if (this.disposed || bytes.byteLength !== payload.byteLength) throw new Error('Invalid Reader page');
      return decompressText(bytes);
    }

    async _virtualize(record) {
      if (this.disposed || this.holdAll || this._isPaused() || record.virtual || record.pending
          || record.restoreFailed || record.virtualizationBlocked
          || (record.compressionFailed && !record.sourceFallbackVisible) || record.inRange
          || this._isPinned(record) || !this.root.contains(record.section)) return false;
      record.pending = 'compress';
      try {
        if (record.sourceFallback && record.sourceFallbackVisible) {
          if (!this._canReplaceWithSourceShell(record)) return false;
          record.lastVirtualizedBytes = record.residentWeightBytes;
          this._holdShellHeight(record);
          record.section.replaceChildren(...this._createVirtualShell(record, true));
          this._markVirtualShell(record, true);
          record.virtual = true;
          record.sourceFallbackVisible = false;
          this._untrackResident(record);
          return true;
        }
        // Source-backed streamed code can be reconstructed from bounded file
        // reads, so virtualize it without retaining a second copy of the text.
        let sourceBacked = record.sourceBacked && this.readSourceBackedPage
          && this.restoreSourceBackedPage;
        if (!sourceBacked && this.prepareSourceBackedPage && this.readSourceBackedPage
            && this.restoreSourceBackedPage) {
          try { sourceBacked = await this.prepareSourceBackedPage(record) === true; }
          catch { sourceBacked = false; }
        }
        let payload = sourceBacked ? null : await compressText(record.section.innerHTML);
        if (payload && this.compressedStorage) {
          if (this.disposed) return false;
          const storage = await this.compressedStorage();
          if (this.disposed) return false;
          await storage.writeCompressedPage(record.pageIndex, payload);
          payload = { stored: true, byteLength: payload.byteLength };
        }
        if (this.disposed || this.holdAll || this._isPaused() || record.inRange || this._isPinned(record)
            || !this.root.contains(record.section)) return false;
        if (!canSafelyVirtualizeSection(record.section)) {
          record.virtualizationBlocked = true;
          return false;
        }
        this.uiState.set(this._stateOffset(record), this.stateKey, captureSectionChanges(record.section));
        record.sourceBacked = Boolean(sourceBacked);
        record.payload = payload;
        record.lastVirtualizedBytes = record.residentWeightBytes;
        this._holdShellHeight(record);
        record.section.replaceChildren(...this._createVirtualShell(record, false));
        this._markVirtualShell(record, false);
        record.virtual = true;
        this._untrackResident(record);
        return true;
      } catch (error) {
        // A failed compression may be memory pressure. Keep rich DOM for any
        // page that became visible, focused, selected, pinned, or stale while
        // the async operation ran. Otherwise replace it only after verifying
        // an exact bounded source range from the same document revision.
        record.compressionFailed = true;
        if (this._canReplaceWithSourceShell(record) && this.validateSourceFallback
            && this.restoreSourceFallbackPage) {
          try {
            const valid = await this.validateSourceFallback(record);
            if (valid && this._canReplaceWithSourceShell(record)) {
              record.lastVirtualizedBytes = record.residentWeightBytes;
              record.payload = null;
              record.sourceFallback = true;
              record.sourceFallbackVisible = false;
              this._holdShellHeight(record);
          record.section.replaceChildren(...this._createVirtualShell(record, true));
              this._markVirtualShell(record, true);
              record.virtual = true;
              this._untrackResident(record);
              return true;
            }
          } catch (fallbackError) {
            this.onError(fallbackError);
          }
        }
        this.onError(error);
        return false;
      } finally {
        record.pending = null;
      }
    }

    // An evicted page keeps its height. Otherwise a run of evicted pages
    // collapses to their headings, all of them land in view at once, and all
    // of them restore together.
    _holdShellHeight(record) {
      const measured = record.section.offsetHeight;
      const height = measured > 0 ? measured : record.estimatedHeight;
      if (height > 0) record.section.style.minHeight = `${Math.round(height)}px`;
    }

    _stateOffset(record) {
      return record.footerPage !== null ? `footer:${record.footerPage}` : record.sourceStart;
    }

    _canReplaceWithSourceShell(record) {
      return !this.disposed && !this.holdAll && !this._isPaused() && !record.inRange
        && !this._isPinned(record) && this.root.contains(record.section)
        && Number.isSafeInteger(record.sourceStart) && Number.isSafeInteger(record.sourceEnd)
        && Number.isSafeInteger(record.sourceLength) && record.sourceStart >= 0
        && record.sourceEnd >= record.sourceStart
        && record.sourceEnd - record.sourceStart === record.sourceLength
        && record.sourceLength > 0 && record.sourceLength <= this.maxPageChars
        && (!this.isSourceFallbackCurrent || this.isSourceFallbackCurrent(record))
        && canSafelyVirtualizeSection(record.section);
    }

    _createVirtualShell(record, sourceFallback) {
      const shell = [];
      const document = record.section.ownerDocument;
      if (record.accessibility.headingTag) {
        const heading = document.createElement(record.accessibility.headingTag);
        heading.className = 'reader-virtual-heading';
        if (record.accessibility.headingId) heading.id = record.accessibility.headingId;
        heading.textContent = record.accessibility.label;
        shell.push(heading);
      }
      if (sourceFallback) {
        const notice = document.createElement('span');
        notice.className = 'reader-source-fallback-shell-label';
        notice.setAttribute('role', 'note');
        notice.textContent = this.sourceFallbackLabel || 'Low memory: Markdown source will be shown for this section.';
        shell.push(notice);
      }
      return shell;
    }

    _markVirtualShell(record, sourceFallback) {
      record.section.setAttribute('role', 'group');
      const label = sourceFallback
        ? (this.sourceFallbackLabel || 'Low memory: Markdown source will be shown for this section.')
        : record.accessibility.label;
      if (label) record.section.setAttribute('aria-label', label);
      record.section.dataset.readerVirtualized = 'true';
      if (sourceFallback) record.section.dataset.readerSourceFallback = 'true';
      else record.section.removeAttribute('data-reader-source-fallback');
    }

    async _restore(record) {
      if (this.disposed || !record.virtual || (!record.payload && record.deferredHtml == null
          && !record.sourceBacked && !record.sourceFallback)) return;
      if (record.restoreFailed) return;
      if ((record.sourceBacked || record.sourceFallback) && !this.isSourceCurrent()) return;
      if (record.pending === 'restore') return record.pendingPromise;
      record.pending = 'restore';
      record.section.setAttribute('aria-busy', 'true');
      const task = (async () => {
        try {
          if (this.disposed || !this.root.contains(record.section)) return;
          if (record.sourceFallback && this.restoreSourceFallbackPage) {
            const page = await this.restoreSourceFallbackPage(record);
            if (!page || page.nodeType !== 1) throw new Error('The Markdown source fallback could not be restored');
            record.section.replaceChildren(page);
          } else if (record.sourceBacked && this.restoreSourceBackedPage) {
            await this.restoreSourceBackedPage(record.section, record);
          } else {
            const html = record.deferredHtml ?? await this._readPayload(record, record.payload);
            if (this.disposed || !this.root.contains(record.section)) return;
            if (record.unsanitized && this.restoreUnsanitizedPage) {
              record.section.replaceChildren();
              this.restoreUnsanitizedPage(record.section, html, record);
            } else record.section.innerHTML = html;
          }
          record.deferredHtml = null;
          record.unsanitized = false;
          record.section.style.removeProperty('min-height');
          record.payload = null;
          record.virtual = false;
          if (record.sourceFallback) {
            record.sourceFallbackVisible = true;
            record.residentWeightBytes = Math.min(record.estimatedResidentBytes,
              Math.max(512, record.sourceLength * 2 + 1024));
          }
          this._trackResident(record);
          record.section.removeAttribute('data-reader-virtualized');
          record.section.removeAttribute('role');
          record.section.removeAttribute('aria-label');
          record.section.removeAttribute('aria-busy');
          record.section.removeAttribute('data-reader-source-fallback');
          this.onRestore(record.section, record);
          if (!record.sourceFallback) {
            applySectionChanges(record.section, this.uiState.get(this._stateOffset(record), this.stateKey));
          }
        } catch (error) {
          record.section.removeAttribute('aria-busy');
          if (this.disposed || !this.root.contains(record.section)) throw error;
          // An edit landed while the page was being read: it stays a
          // placeholder until the Reader is refreshed (see isSourceCurrent).
          if ((record.sourceBacked || record.sourceFallback) && !this.isSourceCurrent()) return;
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
              this._trackResident(record);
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

  return { ReaderPageVirtualizer, streamsAvailable, captureSectionChanges, applySectionChanges };
});
