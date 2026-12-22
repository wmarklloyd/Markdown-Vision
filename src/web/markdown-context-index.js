((root, factory) => {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MarkdownVisionMarkdownContext = api;
})(globalThis, () => {
  'use strict';

  const RANGE_BYTES = 26;
  const RANGE_CHUNK_SIZE = 4096;
  const DEFAULT_MAX_RANGE_BYTES = 32 * 1024 * 1024;
  const DEFAULT_MAX_RANGES = Math.floor(DEFAULT_MAX_RANGE_BYTES / RANGE_BYTES);
  const DEFAULT_MAX_UNCERTAIN_REGIONS = 4096;
  const DEFAULT_MAX_EDITS = 512;
  const DEFAULT_MAX_QUERY_CHECKS = 4096;
  const MARKDOWN_STRUCTURE = /[\r\n`|]/;

  function safeOffset(value, name) {
    if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${name} must be a non-negative safe integer`);
  }

  function upperBound(items, value, key = 'start') {
    let low = 0;
    let high = items.length;
    while (low < high) {
      const middle = low + Math.floor((high - low) / 2);
      if (items[middle][key] <= value) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  // Store document offsets as Float64 rather than 32-bit integers: offsets
  // beyond 4 GiB remain exact up to Number.MAX_SAFE_INTEGER. Fixed chunks keep
  // growth incremental, and the explicit byte budget bounds retained data.
  class CompactRanges {
    constructor(limit) {
      this.limit = limit;
      this.length = 0;
      this.byteLength = 0;
      this.chunks = [];
      this.kindIds = new Map();
      this.kinds = [];
      this.lastMaxEnd = 0;
    }

    push(range) {
      if (this.length >= this.limit) return false;
      let kind = this.kindIds.get(range.kind);
      if (kind === undefined) {
        if (this.kinds.length >= 65536) return false;
        kind = this.kinds.length;
        this.kindIds.set(range.kind, kind);
        this.kinds.push(range.kind);
      }
      const chunkIndex = Math.floor(this.length / RANGE_CHUNK_SIZE);
      let chunk = this.chunks[chunkIndex];
      if (!chunk) {
        const capacity = Math.min(RANGE_CHUNK_SIZE, this.limit - this.length);
        try {
          chunk = { starts: new Float64Array(capacity), ends: new Float64Array(capacity),
            maxEnds: new Float64Array(capacity), kinds: new Uint16Array(capacity) };
        } catch (error) {
          if (error instanceof RangeError) return false;
          throw error;
        }
        this.chunks.push(chunk);
        this.byteLength += capacity * RANGE_BYTES;
      }
      const offset = this.length % RANGE_CHUNK_SIZE;
      this.lastMaxEnd = Math.max(this.lastMaxEnd, range.end);
      chunk.starts[offset] = range.start;
      chunk.ends[offset] = range.end;
      chunk.maxEnds[offset] = this.lastMaxEnd;
      chunk.kinds[offset] = kind;
      this.length += 1;
      return true;
    }

    startAt(index) { return this.chunks[Math.floor(index / RANGE_CHUNK_SIZE)].starts[index % RANGE_CHUNK_SIZE]; }
    endAt(index) { return this.chunks[Math.floor(index / RANGE_CHUNK_SIZE)].ends[index % RANGE_CHUNK_SIZE]; }
    maxEndAt(index) { return this.chunks[Math.floor(index / RANGE_CHUNK_SIZE)].maxEnds[index % RANGE_CHUNK_SIZE]; }
    kindAt(index) { return this.kinds[this.chunks[Math.floor(index / RANGE_CHUNK_SIZE)].kinds[index % RANGE_CHUNK_SIZE]]; }
  }

  class MarkdownContextIndex {
    constructor(store, revision, options = {}) {
      if (!store || !Number.isSafeInteger(revision)) throw new TypeError('A revisioned document store is required');
      this.store = store;
      this.sourceIdentityRebound = false;
      this.baseRevision = revision;
      this.revision = revision;
      this.logicalRevisionByExternal = new Map([[revision, revision]]);
      this.pinnedRevisionAliases = new Set([revision]);
      this.nextLogicalRevision = revision + 1;
      this.maxRangeBytes = Number.isSafeInteger(options.maxRangeBytes)
        ? Math.max(RANGE_BYTES, options.maxRangeBytes) : DEFAULT_MAX_RANGE_BYTES;
      const byteLimitedRanges = Math.floor(this.maxRangeBytes / RANGE_BYTES);
      this.maxRanges = Number.isSafeInteger(options.maxRanges)
        ? Math.min(byteLimitedRanges, Math.max(1, options.maxRanges)) : byteLimitedRanges;
      this.maxUncertainRegions = Number.isSafeInteger(options.maxUncertainRegions)
        ? Math.max(1, options.maxUncertainRegions) : DEFAULT_MAX_UNCERTAIN_REGIONS;
      this.maxEdits = Number.isSafeInteger(options.maxEdits) ? Math.max(1, options.maxEdits) : DEFAULT_MAX_EDITS;
      this.maxRevisionAliases = Number.isSafeInteger(options.maxRevisionAliases)
        ? Math.max(2, options.maxRevisionAliases) : Math.max(2, this.maxEdits + 1);
      this.maxQueryChecks = Number.isSafeInteger(options.maxQueryChecks)
        ? Math.max(1, options.maxQueryChecks) : DEFAULT_MAX_QUERY_CHECKS;
      this.ranges = new CompactRanges(this.maxRanges);
      this.uncertainRegions = [];
      this.editsByRevision = new Map();
      this.editCount = 0;
      this.coveredThrough = 0;
      this.complete = false;
      this.overflowFrom = null;
      this.editOverflowFrom = null;
      this.invalid = false;
      this.documentReferences = null;
    }

    setDocumentReferences(references) {
      if (this.invalid || this.store.revision !== this.baseRevision || !references
          || typeof references !== 'object' || Array.isArray(references)) return false;
      this.documentReferences = references;
      return true;
    }

    async reuseIdenticalSource(revision) {
      const { store, baseRevision, coveredThrough } = this;
      if (!this.complete || this.invalid || this.sourceIdentityRebound
          || store.revision !== revision || store.length !== coveredThrough
          || typeof store.sameSourceRange !== 'function') return null;
      const identical = await store.sameSourceRange(baseRevision, 0, revision, 0, coveredThrough);
      if (!identical || this.invalid || this.store !== store || store.revision !== revision) return null;
      const index = new MarkdownContextIndex(store, revision, {
        maxRangeBytes: this.maxRangeBytes, maxRanges: this.maxRanges, maxEdits: this.maxEdits,
        maxUncertainRegions: this.maxUncertainRegions, maxQueryChecks: this.maxQueryChecks,
        maxRevisionAliases: this.maxRevisionAliases,
      });
      index.ranges = this.ranges;
      index.uncertainRegions = this.uncertainRegions;
      index.coveredThrough = coveredThrough;
      index.overflowFrom = this.overflowFrom;
      index.documentReferences = this.documentReferences;
      index.complete = true;
      return index;
    }

    addPage(start, end, contextRanges = [], options = {}) {
      if (this.complete) return false;
      safeOffset(start, 'page start');
      safeOffset(end, 'page end');
      if (end < start || this.invalid || this.store.revision !== this.baseRevision) {
        this.invalid = true;
        return false;
      }
      if (start !== this.coveredThrough) {
        this.invalid = true;
        return false;
      }
      const normalized = [];
      let malformedRange = !Array.isArray(contextRanges);
      for (const range of Array.isArray(contextRanges) ? contextRanges : []) {
        const rangeStart = range?.start;
        const rangeEnd = range?.end;
        const kind = typeof range?.kind === 'string' ? range.kind : '';
        if (!Number.isSafeInteger(rangeStart) || !Number.isSafeInteger(rangeEnd)
            || rangeStart < start || rangeEnd > end || rangeEnd <= rangeStart || !kind) {
          malformedRange = true;
          continue;
        }
        normalized.push({ start: rangeStart, end: rangeEnd, kind });
      }
      // An incomplete page says nothing about subsequent, independently
      // indexed pages. Keep uncertainty local to the affected page and bound
      // the number of such intervals separately from detailed metadata.
      normalized.sort((left, right) => left.start - right.start || right.end - left.end);
      let uncertainStart = malformedRange || options.overflow === true ? start : null;
      let uncertainEnd = uncertainStart === null ? null : end;
      if (uncertainStart === null) {
        for (const range of normalized) {
          if (uncertainStart !== null || !this.ranges.push(range)) {
            uncertainStart ??= range.start;
            uncertainEnd = Math.max(uncertainEnd ?? range.end, range.end);
            continue;
          }
        }
      }
      if (uncertainStart !== null) this._markUncertain(uncertainStart, uncertainEnd);
      this.coveredThrough = Math.max(this.coveredThrough, end);
      return true;
    }

    _markUncertain(start, end) {
      if (end <= start) return;
      const last = this.uncertainRegions.at(-1);
      if (last && start <= last.end) { last.end = Math.max(last.end, end); return; }
      if (this.uncertainRegions.length >= this.maxUncertainRegions) {
        this.overflowFrom ??= start;
        return;
      }
      this.uncertainRegions.push({ start, end });
    }

    markComplete() {
      if (this.invalid || this.store.revision !== this.baseRevision) return false;
      this.complete = true;
      return true;
    }

    checkout(revision) {
      if (!Number.isSafeInteger(revision) || this.store.revision !== revision) {
        this.invalid = true;
        return false;
      }
      let cursor = this.logicalRevisionByExternal.get(revision);
      if (!Number.isSafeInteger(cursor)) return false;
      let traversed = 0;
      while (cursor !== this.baseRevision) {
        const edit = this.editsByRevision.get(cursor);
        if (!edit || traversed++ >= this.maxEdits) {
          this.invalid = true;
          return false;
        }
        cursor = edit.previousRevision;
      }
      this.revision = revision;
      return true;
    }

    // The edits from the scanned text to the store's present one, oldest
    // first. Null when one of them is no longer known.
    editsSinceScan() {
      const edits = [];
      let cursor = this.logicalRevisionByExternal.get(this.store.revision);
      while (cursor !== this.baseRevision) {
        const edit = this.editsByRevision.get(cursor);
        if (!edit) return null;
        edits.push(edit);
        cursor = edit.previousRevision;
      }
      return edits.reverse();
    }

    rebind(previousStore, nextStore) {
      if (this.invalid || this.store !== previousStore || !nextStore
          || !Number.isSafeInteger(nextStore.revision)) return false;
      const logicalRevision = this.logicalRevisionByExternal.get(previousStore.revision);
      if (!Number.isSafeInteger(logicalRevision)) return false;
      this.store = nextStore;
      this.sourceIdentityRebound = true;
      this.pinnedRevisionAliases.add(nextStore.revision);
      while (this.pinnedRevisionAliases.size > 2) {
        this.pinnedRevisionAliases.delete(this.pinnedRevisionAliases.values().next().value);
      }
      this.logicalRevisionByExternal.set(nextStore.revision, logicalRevision);
      this._trimRevisionAliases(nextStore.revision);
      this.revision = nextStore.revision;
      return true;
    }

    recordEdit(edit) {
      if (this.invalid || !edit || !Number.isSafeInteger(edit.previousRevision)
          || !Number.isSafeInteger(edit.revision) || edit.revision === edit.previousRevision
          || this.store.revision !== edit.revision) {
        this.invalid = true;
        return false;
      }
      safeOffset(edit.start, 'edit start');
      if (typeof edit.removedText !== 'string' || typeof edit.insertedText !== 'string') {
        this.invalid = true;
        return false;
      }
      const previousLogicalRevision = this.logicalRevisionByExternal.get(edit.previousRevision);
      if (!Number.isSafeInteger(previousLogicalRevision)) {
        this.invalid = true;
        return false;
      }
      let record = {
        revision: this.nextLogicalRevision++,
        previousRevision: previousLogicalRevision,
        start: edit.start,
        removedLength: Number.isSafeInteger(edit.removedLength) && edit.removedLength >= 0
          ? edit.removedLength : edit.removedText.length,
        insertedLength: Number.isSafeInteger(edit.insertedLength) && edit.insertedLength >= 0
          ? edit.insertedLength : edit.insertedText.length,
        structural: edit.structural === true || (edit.structural === undefined
          && (MARKDOWN_STRUCTURE.test(edit.removedText) || MARKDOWN_STRUCTURE.test(edit.insertedText))),
        global: edit.global === true,
        localUnsafeStart: Number.isSafeInteger(edit.localUnsafeStart) ? edit.localUnsafeStart : null,
        localUnsafeEnd: Number.isSafeInteger(edit.localUnsafeEnd) ? edit.localUnsafeEnd : null,
        historyGroup: typeof edit.historyGroup === 'string' ? edit.historyGroup : null,
        historyStart: Number.isSafeInteger(edit.historyStart) ? edit.historyStart : null,
        caret: Number.isSafeInteger(edit.caret) ? edit.caret : null,
        timestamp: Number.isFinite(edit.timestamp) ? edit.timestamp : Date.now(),
      };
      const prior = this.editsByRevision.get(previousLogicalRevision);
      const coalesced = this._coalesceTyping(prior, record);
      if (coalesced) {
        record = coalesced;
        this.editsByRevision.delete(previousLogicalRevision);
        this.editCount -= 1;
      }
      if (this.editCount >= this.maxEdits) {
        const uncertainStart = record.global ? 0 : record.start;
        this.editOverflowFrom = this.editOverflowFrom === null
          ? uncertainStart : Math.min(this.editOverflowFrom, uncertainStart);
      } else if (this.editOverflowFrom === null) {
        this.editsByRevision.set(record.revision, record);
        this.editCount += 1;
      } else {
        this.editOverflowFrom = Math.min(this.editOverflowFrom, record.global ? 0 : record.start);
      }
      this._rememberExternalRevision(edit.revision, record.revision);
      this.revision = edit.revision;
      return true;
    }

    query(start, end = start, revision = this.store.revision, options = {}) {
      safeOffset(start, 'selection start');
      safeOffset(end, 'selection end');
      if (end < start) [start, end] = [end, start];
      if (this.invalid || this.store.revision !== revision) {
        return { safe: false, kind: 'unknown', reason: 'stale-revision' };
      }
      const caret = start === end;
      if (this.editOverflowFrom !== null && end >= this.editOverflowFrom) {
        return { safe: false, kind: 'unknown', reason: 'edit-log-limit' };
      }
      let originalStart = start;
      let originalEnd = end;
      let cursorRevision = this.logicalRevisionByExternal.get(revision);
      if (!Number.isSafeInteger(cursorRevision)) return { safe: false, kind: 'unknown', reason: 'stale-revision' };
      const editPath = [];
      while (cursorRevision !== this.baseRevision) {
        const edit = this.editsByRevision.get(cursorRevision);
        if (!edit || editPath.length >= this.maxEdits) {
          return { safe: false, kind: 'unknown', reason: 'edit-log-limit' };
        }
        editPath.push(edit);
        cursorRevision = edit.previousRevision;
      }
      for (const edit of editPath) {
        if (edit.global) return { safe: false, kind: 'unknown', reason: 'global-syntax-edit' };
        if (edit.structural && (caret ? originalStart >= edit.start : originalEnd >= edit.start)) {
          return { safe: false, kind: 'unknown', reason: 'structural-edit' };
        }
        if (edit.localUnsafeStart !== null
            && (caret ? originalStart >= edit.localUnsafeStart && originalStart <= edit.localUnsafeEnd
              : originalStart < edit.localUnsafeEnd && originalEnd > edit.localUnsafeStart)) {
          return { safe: false, kind: 'unknown', reason: 'local-syntax-edit' };
        }
        originalStart = this._mapOffsetBack(originalStart, edit, 'left');
        originalEnd = this._mapOffsetBack(originalEnd, edit, 'right');
      }
      if (!this.complete && (originalEnd > this.coveredThrough
          || (caret && originalStart >= this.coveredThrough))) {
        return { safe: false, kind: 'unknown', reason: 'index-incomplete' };
      }
      if (this.overflowFrom !== null
          && (caret ? originalStart >= this.overflowFrom : originalEnd >= this.overflowFrom)) {
        return { safe: false, kind: 'unknown', reason: 'range-limit' };
      }
      const uncertainIndex = upperBound(this.uncertainRegions, originalEnd) - 1;
      if (uncertainIndex >= 0 && this.uncertainRegions[uncertainIndex].end >= originalStart) {
        return { safe: false, kind: 'unknown', reason: 'range-limit' };
      }
      const candidate = this._findOverlap(originalStart, originalEnd, caret, options.dependenciesOnly === true);
      return candidate ? { safe: false, kind: candidate.kind, reason: 'markdown-context' }
        : { safe: true, kind: 'prose', reason: 'known-prose' };
    }

    _mapOffsetBack(offset, edit, bias) {
      const insertedEnd = edit.start + edit.insertedLength;
      if (offset < edit.start) return offset;
      if (offset > insertedEnd) return offset + edit.removedLength - edit.insertedLength;
      if (offset === insertedEnd && bias === 'right') return edit.start + edit.removedLength;
      if (offset === edit.start && bias === 'left') return edit.start;
      return bias === 'left' ? edit.start : edit.start + edit.removedLength;
    }

    _rememberExternalRevision(revision, logicalRevision) {
      this.logicalRevisionByExternal.set(revision, logicalRevision);
      this._trimRevisionAliases(revision);
    }

    _trimRevisionAliases(currentRevision) {
      while (this.logicalRevisionByExternal.size > this.maxRevisionAliases) {
        let removable = null;
        for (const externalRevision of this.logicalRevisionByExternal.keys()) {
          if (externalRevision !== currentRevision && !this.pinnedRevisionAliases.has(externalRevision)) {
            removable = externalRevision;
            break;
          }
        }
        if (removable === null) break;
        this.logicalRevisionByExternal.delete(removable);
      }
    }

    _coalesceTyping(previous, next) {
      if (!previous || !next.historyGroup || previous.historyGroup !== next.historyGroup
          || previous.structural || next.structural || previous.global || next.global || next.historyStart !== previous.caret
          || previous.localUnsafeStart !== null || next.localUnsafeStart !== null
          || next.timestamp - previous.timestamp > 750) return null;
      const merged = { ...next, previousRevision: previous.previousRevision, structural: false,
        historyStart: previous.historyStart };
      if (!previous.removedLength && !next.removedLength
          && next.start === previous.start + previous.insertedLength) {
        merged.start = previous.start;
        merged.removedLength = previous.removedLength;
        merged.insertedLength = previous.insertedLength + next.insertedLength;
        return merged;
      }
      if (!previous.insertedLength && !next.insertedLength
          && next.start + next.removedLength === previous.start) {
        merged.start = next.start;
        merged.removedLength = next.removedLength + previous.removedLength;
        merged.insertedLength = 0;
        return merged;
      }
      if (!previous.insertedLength && !next.insertedLength && next.start === previous.start) {
        merged.start = previous.start;
        merged.removedLength = previous.removedLength + next.removedLength;
        merged.insertedLength = 0;
        return merged;
      }
      return null;
    }

    _findOverlap(start, end, caret, dependenciesOnly = false) {
      return findOverlap(this.ranges, start, end, caret, dependenciesOnly, this.maxQueryChecks);
    }
  }

  const OVERLAP_PRIORITY = { 'reference-definition': 110, unknown: 100, 'footnote-prefix': 95, 'fence-open': 94,
    'fence-close': 94, code: 90, 'inline-code': 85, html: 80, link: 70, 'footnote-body': 25, table: 30, list: 20, quote: 10 };
  const higherPriority = (kind, result) => !result
    || (OVERLAP_PRIORITY[kind] || 50) > (OVERLAP_PRIORITY[result.kind] || 50);

  // The highest-priority range kind that overlaps [start, end) (or touches a
  // caret), from ranges sorted by start with running maximum ends.
  function findOverlap(ranges, start, end, caret, dependenciesOnly, maxQueryChecks) {
    let low = 0;
    let high = ranges.length;
    while (low < high) {
      const middle = low + Math.floor((high - low) / 2);
      const value = ranges.startAt(middle);
      if (caret ? value <= start : value < end) low = middle + 1;
      else high = middle;
    }
    let index = low - 1;
    let checked = 0;
    let result = null;
    while (index >= 0 && (ranges.maxEndAt(index) > start || (caret && ranges.maxEndAt(index) >= start))) {
      if (++checked > maxQueryChecks) return { kind: 'unknown' };
      const kind = ranges.kindAt(index);
      const isDefinition = kind === 'reference-definition' || kind === 'footnote-definition'
        || kind === 'potential-reference-definition' || kind === 'html-block-dependency' || kind === 'unknown';
      if (dependenciesOnly ? !isDefinition
        : kind === 'footnote-definition' || kind === 'potential-reference-definition' || kind === 'html-block-dependency') {
        index -= 1;
        continue;
      }
      const rangeStart = ranges.startAt(index);
      const rangeEnd = ranges.endAt(index);
      if (caret ? rangeStart <= start && rangeEnd >= start : rangeStart < end && rangeEnd > start) {
        if (higherPriority(kind, result)) result = { kind };
      }
      index -= 1;
    }
    if (checked > maxQueryChecks) return { kind: 'unknown' };
    return result;
  }

  // A context index that keeps only the page starts of its revision. The
  // scan cuts pages where parsing restarts exactly, so a page's ranges come
  // from its own source: classify(start, end, revision) returns them (or
  // null when it cannot), the first time a query needs that page. The most
  // recent pages are cached; memory does not grow with the document. Until
  // a needed page is classified, the query reports index-incomplete, and
  // onPageReady(index) runs when it is.
  const DEFAULT_MAX_CACHED_PAGES = 32;
  const MAX_QUERY_PAGES = 64;
  const MAX_CLASSIFYING_PAGES = 4;
  class ScanContextIndex extends MarkdownContextIndex {
    constructor(store, revision, { pageStarts, length, classify, onPageReady = null,
      maxCachedPages = DEFAULT_MAX_CACHED_PAGES, ...options } = {}) {
      super(store, revision, options);
      if (Object.prototype.toString.call(pageStarts) !== '[object Float64Array]' || !pageStarts.length || pageStarts[0] !== 0
          || !Number.isSafeInteger(length) || length < pageStarts[pageStarts.length - 1] || typeof classify !== 'function') {
        throw new TypeError('Page starts from 0, a length and a classifier are required');
      }
      this.pageStarts = pageStarts;
      this.classify = classify;
      this.onPageReady = onPageReady;
      this.maxCachedPages = Math.max(1, maxCachedPages);
      this.pageRanges = new Map();
      this.classifying = new Set();
      this.unclassified = new Set();
      this.pagePending = false;
      // Formatting checks of selections wider than the page cache, by
      // selection: { settled, result }.
      this.coveredThrough = length;
      this.complete = true;
      // Pages are read at this revision, so it stays available until
      // dispose(); ScanContextIndex.live lists the indices still holding one.
      const release = typeof store.retainRevision === 'function' ? store.retainRevision(revision) : null;
      this.releaseBase = typeof release === 'function' ? release : null;
      ScanContextIndex.live.add(this);
    }

    dispose() {
      ScanContextIndex.live.delete(this);
      this.invalid = true;
      this.pageRanges = new Map();
      const release = this.releaseBase;
      this.releaseBase = null;
      release?.();
    }

    addPage() { return false; }

    // The classifier reads one store; a new store gets a new index.
    rebind() { return false; }

    // Identical source has identical pages: share the page starts and the
    // classified pages (they are in the same coordinates).
    async reuseIdenticalSource(revision) {
      const { store, baseRevision, coveredThrough } = this;
      if (this.invalid || this.sourceIdentityRebound || store.revision !== revision
          || store.length !== coveredThrough || typeof store.sameSourceRange !== 'function') return null;
      const identical = await store.sameSourceRange(baseRevision, 0, revision, 0, coveredThrough);
      if (!identical || this.invalid || this.store !== store || store.revision !== revision) return null;
      const index = new ScanContextIndex(store, revision, { pageStarts: this.pageStarts, length: coveredThrough,
        classify: this.classify, onPageReady: this.onPageReady, maxCachedPages: this.maxCachedPages,
        maxEdits: this.maxEdits, maxQueryChecks: this.maxQueryChecks, maxRevisionAliases: this.maxRevisionAliases });
      index.pageRanges = this.pageRanges;
      index.unclassified = this.unclassified;
      index.documentReferences = this.documentReferences;
      return index;
    }

    // Takes the classified pages of the index this one replaces where the
    // page is unchanged: same length at the same start, or after the edit
    // shifted by the length change, with identical source proved by the
    // store. Unchanged page source at a page start classifies the same.
    async adoptPagesFrom(previous) {
      if (!(previous instanceof ScanContextIndex) || previous === this || previous.invalid || this.invalid
          || previous.store !== this.store || typeof this.store.sameSourceRange !== 'function') return 0;
      const delta = this.coveredThrough - previous.coveredThrough;
      let adopted = 0;
      for (const [page, ranges] of [...previous.pageRanges]) {
        const start = previous.pageStarts[page];
        const length = previous._pageEnd(page) - start;
        for (const shift of delta ? [0, delta] : [0]) {
          const target = this._pageAt(start + shift);
          if (this.pageStarts[target] !== start + shift || this._pageEnd(target) - (start + shift) !== length
              || this.pageRanges.has(target) || this.unclassified.has(target)) continue;
          let same = false;
          try {
            same = await this.store.sameSourceRange(previous.baseRevision, start, this.baseRevision, start + shift, length);
          } catch { same = false; }
          if (!same || this.invalid || this.pageRanges.has(target)) continue;
          const moved = new CompactRanges(Math.max(1, ranges.length));
          for (let index = 0; index < ranges.length; index += 1) {
            moved.push({ start: ranges.startAt(index) + shift, end: ranges.endAt(index) + shift, kind: ranges.kindAt(index) });
          }
          this.pageRanges.set(target, moved);
          while (this.pageRanges.size > this.maxCachedPages) this.pageRanges.delete(this.pageRanges.keys().next().value);
          adopted += 1;
          ScanContextIndex.stats.adopted += 1;
          break;
        }
      }
      if (adopted && !this.invalid) this.onPageReady?.(this);
      return adopted;
    }

    _pageAt(offset) {
      const starts = this.pageStarts;
      let low = 0;
      let high = starts.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (starts[middle] <= offset) low = middle + 1;
        else high = middle;
      }
      return Math.max(0, low - 1);
    }

    _pageEnd(page) {
      return page + 1 < this.pageStarts.length ? this.pageStarts[page + 1] : this.coveredThrough;
    }

    _classifyPage(page) {
      if (this.classifying.has(page) || this.classifying.size >= MAX_CLASSIFYING_PAGES) return;
      this.classifying.add(page);
      const start = this.pageStarts[page];
      const end = this._pageEnd(page);
      const begun = performance.now();
      Promise.resolve().then(() => this.classify(start, end, this.baseRevision)).then((ranges) => {
        const stats = ScanContextIndex.stats;
        const elapsed = performance.now() - begun;
        stats.classified += 1;
        stats.classifyMs += elapsed;
        stats.maxClassifyMs = Math.max(stats.maxClassifyMs, elapsed);
        if (this.invalid) return;
        const compact = Array.isArray(ranges) ? new CompactRanges(Math.max(1, ranges.length)) : null;
        if (compact) {
          const sorted = ranges.filter((range) => Number.isSafeInteger(range?.start) && Number.isSafeInteger(range?.end)
            && range.start >= start && range.end <= end && range.end > range.start && typeof range.kind === 'string' && range.kind)
            .sort((left, right) => left.start - right.start || right.end - left.end);
          if (sorted.length !== ranges.length) this.unclassified.add(page);
          else for (const range of sorted) compact.push(range);
        } else this.unclassified.add(page);
        if (this.unclassified.has(page)) return;
        this.pageRanges.set(page, compact);
        while (this.pageRanges.size > this.maxCachedPages) this.pageRanges.delete(this.pageRanges.keys().next().value);
      }).catch(() => { this.unclassified.add(page); }).finally(() => {
        this.classifying.delete(page);
        if (!this.invalid) this.onPageReady?.(this);
      });
    }

    static live = new Set();

    // Running totals across indices, for the QA driver: page lookups that
    // found the page cached or not, pages classified and the time it took,
    // pages carried across edits, and wide selection checks.
    static stats = { lookups: 0, hits: 0, misses: 0, classified: 0, classifyMs: 0, maxClassifyMs: 0,
      adopted: 0 };

    query(start, end = start, revision = this.store.revision, options = {}) {
      this.pagePending = false;
      const result = super.query(start, end, revision, options);
      return this.pagePending && result.reason === 'markdown-context'
        ? { safe: false, kind: 'unknown', reason: 'index-incomplete' } : result;
    }

    _findOverlap(start, end, caret, dependenciesOnly = false) {
      // A caret at a page start also touches a range that ends there.
      const first = Math.max(0, this._pageAt(start) - (caret && start > 0 && this.pageStarts[this._pageAt(start)] === start ? 1 : 0));
      const last = this._pageAt(caret ? start : Math.max(start, end - 1));
      // A query covers at most the pages that can be cached at once; the
      // caller treats a wider one as unproven and rechecks what it edits.
      if (last - first >= Math.min(MAX_QUERY_PAGES, this.maxCachedPages)) return { kind: 'unknown' };
      let result = null;
      // From the last page, as findOverlap searches, so equal priorities
      // resolve to the later range.
      for (let page = last; page >= first; page -= 1) {
        if (this.unclassified.has(page)) return { kind: 'unknown' };
        const ranges = this.pageRanges.get(page);
        ScanContextIndex.stats.lookups += 1;
        if (ranges) ScanContextIndex.stats.hits += 1;
        else if (!this.classifying.has(page)) ScanContextIndex.stats.misses += 1;
        if (!ranges) {
          this.pagePending = true;
          this._classifyPage(page);
          continue;
        }
        // Most recently used last.
        this.pageRanges.delete(page);
        this.pageRanges.set(page, ranges);
        const found = findOverlap(ranges, start, end, caret, dependenciesOnly, this.maxQueryChecks);
        if (found && higherPriority(found.kind, result)) result = found;
      }
      return this.pagePending ? { kind: 'unknown' } : result;
    }
  }

  // Source coordinates identify page records independently of the DOM.
  // A revision change makes the entire generation unavailable to callers.
  class MarkdownRenderPages {
    constructor(store, revision) {
      this.store = store;
      this.revision = revision;
      this.entries = new Map();
      this.bytes = 0;
      this.maxBytes = 8 * 1024 * 1024;
      // Beyond maxBytes, a page's assignments move to IndexedDB and only its
      // range stays resident. load() reads them back for a page render.
      this.spillStorage = null;
      // Spilled pages are stored under a key fixed when they were added, so
      // a later revision's list (deriveBefore, appendShifted) can move them.
      this.pendingSpill = new Map();
      this.spillWrite = Promise.resolve();
      this.spillScheduled = false;
      this.keyPrefix = 'render-page:';
    }

    add({ sourceStart: start, sourceEnd: end, headingAssignments = [], footnoteAssignments = [], part = null }) {
      // part: what a piece of a longer block needs from the whole (parsePage
      // in markdown-scan-index.js); it stays in memory, shared with the page list.
      // Pages indexed while the store is still loading have no store yet;
      // bind() checks them against it before anyone reads them.
      if ((this.store && (this.store.revision !== this.revision || end > this.store.length))
          || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)
          || start < 0 || end <= start || this.entries.has(start)) return null;
      const headings = headingAssignments;
      const footnotes = footnoteAssignments;
      // The lowest and highest footnote ordinals the page refers to.
      let notes = null;
      for (const { ordinal } of footnotes) {
        if (!Number.isSafeInteger(ordinal)) continue;
        if (!notes) notes = [ordinal, ordinal];
        else if (ordinal < notes[0]) notes[0] = ordinal;
        else if (ordinal > notes[1]) notes[1] = ordinal;
      }
      let weight = 128 + 96 * (headings.length + footnotes.length);
      for (const entry of headings) weight += 2 * ((entry.id?.length || 0) + (entry.section?.length || 0));
      for (const entry of footnotes) weight += 2 * (entry.label?.length || 0);
      if (this.bytes + weight > this.maxBytes) {
        if (typeof this.spillStorage !== 'function' || this.bytes + 128 > this.maxBytes * 2) return null;
        const spillKey = this.keyPrefix + start;
        const record = { end, headings: null, footnotes: null, spilled: true, spillKey, weight: 128,
          ...(part ? { part } : {}), ...(notes ? { notes } : {}) };
        this.entries.set(start, record);
        this.bytes += 128;
        this.pendingSpill.set(spillKey, { headings, footnotes });
        this._scheduleSpill();
        return record;
      }
      const record = { end, headings, footnotes, weight, ...(part ? { part } : {}), ...(notes ? { notes } : {}) };
      this.entries.set(start, record);
      this.bytes += weight;
      return record;
    }

    get(start, end) {
      if (!this.store || this.store.revision !== this.revision) return null;
      const record = this.entries.get(start);
      return record?.end === end ? record : null;
    }

    // Attaches pages collected before the store was ready. The pages must
    // cover the document exactly, in order.
    bind(store, revision) {
      if (this.store || store.revision !== revision) return false;
      let cursor = 0;
      for (const [start, record] of this.entries) {
        if (start !== cursor) return false;
        cursor = record.end;
      }
      if (cursor !== store.length) return false;
      this.store = store;
      this.revision = revision;
      return true;
    }

    // Returns the page's record with its assignments, reading spilled
    // assignments back from IndexedDB.
    async load(start, end) {
      return this._numberFootnotes(await this._load(start, end));
    }

    // Scan index pages carry footnote ordinals; footnoteIds gives each one
    // its number, or -1 for a reference to a label never defined.
    _numberFootnotes(record) {
      const entries = record?.footnotes;
      if (!entries?.length || !entries.some((entry) => Number.isSafeInteger(entry?.ordinal))) return record;
      const ids = this.footnoteIds;
      const footnotes = [];
      for (const entry of entries) {
        if (!Number.isSafeInteger(entry?.ordinal)) { footnotes.push(entry); continue; }
        const id = ids?.[entry.ordinal];
        if (!Number.isSafeInteger(id)) throw new Error('The Markdown page footnote numbers are unavailable');
        if (id >= 0) footnotes.push({ id, subId: entry.subId, label: entry.label });
      }
      return { ...record, footnotes };
    }

    async _load(start, end) {
      const record = this.get(start, end);
      if (!record?.spilled) return record;
      const value = await this._readSpilled(record);
      return this.get(start, end) ? { ...record, headings: value.headings, footnotes: value.footnotes } : null;
    }

    async _readSpilled(record) {
      const pending = this.pendingSpill.get(record.spillKey);
      if (pending) return pending;
      await this.spillWrite;
      const storage = await this.spillStorage();
      const bytes = await storage.readCompressedPage(record.spillKey);
      const value = JSON.parse(new TextDecoder().decode(bytes));
      if (!Array.isArray(value?.headings) || !Array.isArray(value?.footnotes)) {
        throw new Error('The stored Markdown page metadata is invalid');
      }
      return value;
    }

    // The heading assignments a page had at this list's revision, even
    // after the store has moved on (for a region scan, see app.js).
    async headingsAt(start, end) {
      const record = this.entries.get(start);
      if (!record || record.end !== end) return null;
      return record.spilled ? (await this._readSpilled(record)).headings : record.headings;
    }

    // The same for footnotes, by ordinal (see _numberFootnotes).
    async footnotesAt(start, end) {
      const record = this.entries.get(start);
      if (!record || record.end !== end) return null;
      return record.spilled ? (await this._readSpilled(record)).footnotes : record.footnotes;
    }

    // The start of the page that holds the subId-th reference (from 0) to the
    // footnote numbered id, or null if no page does.
    async findFootnoteReference(id, subId = 0) {
      const ordinal = this.footnoteIds ? this.footnoteIds.indexOf(id) : -1;
      if (ordinal < 0) return null;
      for (const [start, record] of this.entries) {
        if (!record.notes || record.notes[0] > ordinal || record.notes[1] < ordinal) continue;
        const footnotes = await this.footnotesAt(start, record.end);
        if (footnotes?.some((entry) => entry.ordinal === ordinal && (entry.subId ?? 0) === subId)) return start;
      }
      return null;
    }

    // A list for a later revision. It starts with this list's pages that
    // end at or before regionStart; the caller adds the region's new pages,
    // then appendShifted adds the pages from oldStart on, moved by delta.
    // Both lists share the spill storage, whose pages keep their keys.
    deriveBefore(regionStart) {
      const next = new MarkdownRenderPages(null, null);
      next.maxBytes = this.maxBytes;
      next.spillStorage = this.spillStorage;
      next.pendingSpill = this.pendingSpill;
      next.spillWrite = this.spillWrite;
      next.generation = (this.generation || 0) + 1;
      next.keyPrefix = `render-page:${next.generation}:`;
      for (const [start, record] of this.entries) {
        if (record.end > regionStart) break;
        next.entries.set(start, record);
        next.bytes += record.weight;
      }
      return next;
    }

    appendShifted(previous, oldStart, delta) {
      for (const [start, record] of previous.entries) {
        if (start < oldStart) continue;
        this.entries.set(start + delta, { ...record, end: record.end + delta });
        this.bytes += record.weight;
      }
    }

    _scheduleSpill() {
      if (this.spillScheduled) return;
      this.spillScheduled = true;
      this.spillWrite = this.spillWrite.then(() => new Promise(resolve => setTimeout(resolve, 0))).then(async () => {
        this.spillScheduled = false;
        const batch = [...this.pendingSpill];
        if (!batch.length) return;
        const encoder = new TextEncoder();
        const storage = await this.spillStorage();
        await storage.writeCompressedPages(batch.map(([key, value]) => [key, encoder.encode(JSON.stringify(value))]));
        for (const [key, value] of batch) {
          if (this.pendingSpill.get(key) === value) this.pendingSpill.delete(key);
        }
      }).catch((error) => {
        // Pages whose assignments could not be stored stay unavailable to
        // source-backed rendering; they keep their pending copy in memory.
        this.spillScheduled = false;
        console.error('Could not store Markdown page metadata', error);
      });
    }

  }

  // Drives the footer pass of the document a worker has just scanned: reads the
  // note sources it asks for, and asks for the next record once the last one
  // is in place.
  class MarkdownFooterSession {
    constructor({ worker, length, read, maxChars, current, onRecord, onError }) {
      safeOffset(length, 'Document length');
      if (typeof onRecord !== 'function') throw new TypeError('A footer pass requires a record consumer');
      Object.assign(this, { worker, length, read, maxChars, current, onRecord, onError });
    }

    start(options) {
      this.worker.postMessage({ type: 'stream-start', mode: 'footer', options });
    }

    // True for a message of the footer pass; the last record is 'stream-done'.
    accept(message) {
      if (message.type === 'stream-footnote-source-request') {
        void this._sendSources(message).catch(this.onError);
        return true;
      }
      if (!['stream-footer-start', 'stream-footnote-item', 'stream-footnote-backlinks', 'stream-footer-end'].includes(message.type)) return false;
      void this._consume(message).catch(this.onError);
      return true;
    }

    async _consume(message) {
      if (!this.current()) return;
      await this.onRecord(message);
      if (this.current()) this.worker.postMessage({ type: 'stream-footer-next' });
    }

    async _sendSources({ id, ranges, totalChars }) {
      let response;
      try {
        if (!Array.isArray(ranges) || !ranges.length || ranges.length > 16
            || !Number.isSafeInteger(totalChars) || totalChars > this.maxChars) {
          throw new RangeError('Invalid Markdown footnote source batch');
        }
        let count = 0;
        for (const { sourceStart: start, sourceEnd: end } of ranges) {
          safeOffset(start, 'Footnote start');
          safeOffset(end, 'Footnote end');
          if (end <= start || end > this.length) throw new RangeError('Invalid Markdown footnote source range');
          count += end - start;
          if (count > totalChars) throw new RangeError('Markdown footnote batch exceeds its declared size');
        }
        if (count !== totalChars) throw new RangeError('Invalid Markdown footnote batch size');
        const sources = await Promise.all(ranges.map(async ({ sourceStart: start, sourceEnd: end }) => {
          const source = await this.read(start, end);
          if (typeof source !== 'string' || source.length !== end - start) {
            throw new Error('The Markdown footnote source is incomplete');
          }
          return source;
        }));
        response = { sources };
      } catch (error) {
        response = { error: String(error?.message || error) };
      }
      if (this.current()) this.worker.postMessage({ type: 'stream-footnote-source', id, ...response });
    }
  }

  return { MarkdownFooterSession, MarkdownContextIndex, ScanContextIndex, MarkdownRenderPages, DEFAULT_MAX_RANGES, DEFAULT_MAX_RANGE_BYTES, DEFAULT_MAX_UNCERTAIN_REGIONS,
    DEFAULT_MAX_EDITS, DEFAULT_MAX_QUERY_CHECKS };
});
