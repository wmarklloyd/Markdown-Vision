((root, factory) => {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MarkdownVisionPagedSourceEditor = api;
})(globalThis, () => {
  'use strict';

  const DEFAULT_WINDOW_CHARS = 256 * 1024;
  const MAX_WINDOW_CHARS = 512 * 1024;
  const MAX_EDIT_BUFFER_CHARS = 4 * 1024 * 1024;
  const SELECTION_CONTEXT_CHARS = 64 * 1024;
  const VERIFY_CHUNK_CHARS = 256 * 1024;
  const DEFAULT_HISTORY_BYTES = 16 * 1024 * 1024;
  const DEFAULT_HISTORY_REVISIONS = 128;

  function assertOffset(value, name) {
    if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${name} must be a non-negative safe integer`);
  }

  function splitsSurrogatePair(text, offset) {
    if (offset <= 0 || offset >= text.length) return false;
    const before = text.charCodeAt(offset - 1);
    const after = text.charCodeAt(offset);
    return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
  }

  function boundedDiff(previous, next) {
    let prefix = 0;
    const shared = Math.min(previous.length, next.length);
    while (prefix < shared && previous.charCodeAt(prefix) === next.charCodeAt(prefix)) prefix += 1;
    while (prefix > 0 && (splitsSurrogatePair(previous, prefix) || splitsSurrogatePair(next, prefix))) prefix -= 1;

    let suffix = 0;
    while (suffix < previous.length - prefix && suffix < next.length - prefix
        && previous.charCodeAt(previous.length - suffix - 1) === next.charCodeAt(next.length - suffix - 1)) suffix += 1;
    while (suffix > 0 && (splitsSurrogatePair(previous, previous.length - suffix)
        || splitsSurrogatePair(next, next.length - suffix))) suffix -= 1;
    return {
      start: prefix,
      end: previous.length - suffix,
      text: next.slice(prefix, next.length - suffix),
    };
  }

  class PagedSourceEditor {
    constructor(store, options = {}) {
      if (!store || typeof store.readTextRange !== 'function' || typeof store.replaceRange !== 'function'
          || !Number.isSafeInteger(store.length)) throw new TypeError('A revisioned open document store is required');
      this.store = store;
      const requestedWindow = options.windowChars ?? DEFAULT_WINDOW_CHARS;
      if (!Number.isSafeInteger(requestedWindow) || requestedWindow < 1024 || requestedWindow > MAX_WINDOW_CHARS) {
        throw new RangeError(`windowChars must be between 1024 and ${MAX_WINDOW_CHARS}`);
      }
      this.windowChars = requestedWindow;
      this.historyByteLimit = Number.isSafeInteger(options.historyBytes)
        ? Math.max(0, options.historyBytes) : DEFAULT_HISTORY_BYTES;
      const storeRevisionLimit = Number.isSafeInteger(store.maxRetainedRevisions)
        ? Math.max(1, store.maxRetainedRevisions - 1) : DEFAULT_HISTORY_REVISIONS;
      this.historyRevisionLimit = Math.min(DEFAULT_HISTORY_REVISIONS, storeRevisionLimit);
      this.undoStack = [];
      this.redoStack = [];
      this.historyBytes = 0;
      this.start = 0;
      this.end = 0;
      this.text = '';
      this.selectionAnchor = 0;
      this.selectionFocus = 0;
      this.selectionDirection = 'none';
      this.revision = store.revision;
      this._queue = Promise.resolve();
      this._windowRequestId = 0;
    }

    get length() { return this.store.length; }
    get canUndo() { return this.undoStack.length > 0; }
    get canRedo() { return this.redoStack.length > 0; }

    async open(offset = 0) {
      const requestId = ++this._windowRequestId;
      await this._queue;
      await this.store.ready;
      return this._open(offset, requestId);
    }

    async openSelection(anchor, focus, direction = anchor <= focus ? 'forward' : 'backward') {
      const requestId = ++this._windowRequestId;
      await this._queue;
      await this.store.ready;
      return this._openSelection(anchor, focus, direction, requestId);
    }

    _assertCurrentWindowRequest(requestId, revision) {
      if (requestId !== this._windowRequestId) throw new Error('The source window request was superseded');
      if (this.store.revision !== revision) throw new Error('The document changed while loading the source window');
    }

    async _open(offset = 0, requestId = ++this._windowRequestId) {
      assertOffset(offset, 'offset');
      const revision = this.store.revision;
      const length = this.store.length;
      if (offset > length) throw new RangeError('The editor offset is outside the document');
      let start = Math.max(0, Math.min(length - this.windowChars, offset - Math.floor(this.windowChars / 2)));
      let end = Math.min(length, start + this.windowChars);

      return this._loadWindow(start, end, offset, offset, 'none', requestId, revision);
    }

    async _openSelection(anchor, focus, direction, requestId = ++this._windowRequestId) {
      const revision = this.store.revision;
      assertOffset(anchor, 'anchor');
      assertOffset(focus, 'focus');
      if (anchor > this.store.length || focus > this.store.length) {
        throw new RangeError('The selection is outside the document');
      }
      if (!['forward', 'backward', 'none'].includes(direction)) {
        throw new TypeError('Selection direction must be forward, backward, or none');
      }
      const rangeStart = Math.min(anchor, focus);
      const rangeEnd = Math.max(anchor, focus);
      const rangeLength = rangeEnd - rangeStart;
      if (rangeLength > MAX_WINDOW_CHARS) {
        throw new RangeError(`A paged selection cannot exceed ${MAX_WINDOW_CHARS} characters`);
      }
      const context = Math.min(SELECTION_CONTEXT_CHARS, Math.floor((MAX_WINDOW_CHARS - rangeLength) / 2));
      const targetLength = Math.min(this.store.length,
        Math.max(this.windowChars, rangeLength + context * 2));
      const leftContext = Math.floor((targetLength - rangeLength) / 2);
      let start = Math.max(0, Math.min(this.store.length - targetLength, rangeStart - leftContext));
      let end = Math.min(this.store.length, start + targetLength);
      if (start > rangeStart) start = rangeStart;
      if (end < rangeEnd) end = rangeEnd;
      return this._loadWindow(start, end, anchor, focus, direction, requestId, revision);
    }

    async _loadWindow(start, end, anchor, focus, direction, requestId, revision) {
      // A textarea may begin or end between the UTF-16 halves of a supplementary
      // character. Probe one code unit on each edge and widen the window safely.
      if (start > 0) {
        const edge = await this.store.readTextRange(start - 1, start + 1, { maxChars: 2 });
        this._assertCurrentWindowRequest(requestId, revision);
        if (splitsSurrogatePair(edge, 1)) start -= 1;
      }
      if (end < this.store.length) {
        const edge = await this.store.readTextRange(end - 1, end + 1, { maxChars: 2 });
        this._assertCurrentWindowRequest(requestId, revision);
        if (splitsSurrogatePair(edge, 1)) end += 1;
      }
      const text = await this.store.readTextRange(start, end, { maxChars: MAX_WINDOW_CHARS + 2 });
      this._assertCurrentWindowRequest(requestId, revision);
      this.text = text;
      this.start = start;
      this.end = start + this.text.length;
      this.selectionAnchor = anchor;
      this.selectionFocus = focus;
      this.selectionDirection = direction;
      this.revision = revision;
      const selectionStart = Math.min(anchor, focus) - this.start;
      const selectionEnd = Math.max(anchor, focus) - this.start;
      return {
        start: this.start,
        end: this.end,
        text: this.text,
        revision: this.revision,
        selectionStart,
        selectionEnd,
        selectionDirection: direction,
        selectionAnchor: anchor - this.start,
        selectionFocus: focus - this.start,
        documentLength: this.store.length,
      };
    }

    toDocumentOffset(windowOffset) {
      assertOffset(windowOffset, 'windowOffset');
      if (windowOffset > this.text.length) throw new RangeError('The selection is outside the loaded editing window');
      return this.start + windowOffset;
    }

    setSelection(anchor, focus, direction = anchor <= focus ? 'forward' : 'backward') {
      assertOffset(anchor, 'anchor');
      assertOffset(focus, 'focus');
      if (anchor < this.start || anchor > this.end || focus < this.start || focus > this.end) {
        throw new RangeError('The selection is outside the loaded editing window');
      }
      if (!['forward', 'backward', 'none'].includes(direction)) {
        throw new TypeError('Selection direction must be forward, backward, or none');
      }
      this.selectionAnchor = anchor;
      this.selectionFocus = focus;
      this.selectionDirection = direction;
    }

    applyInput(nextText, options = {}) {
      if (typeof nextText !== 'string') return Promise.reject(new TypeError('Editor input must be text'));
      if (nextText.length > MAX_EDIT_BUFFER_CHARS) {
        return Promise.reject(new RangeError(`One editing window cannot exceed ${MAX_EDIT_BUFFER_CHARS} characters`));
      }
      const target = nextText;
      const operation = this._queue.then(async () => {
        if (this.store.revision !== this.revision) throw new Error('The document changed outside this editing window');
        const diff = boundedDiff(this.text, target);
        if (diff.start === diff.end && diff.text.length === 0) return { revision: this.revision, length: this.store.length };
        const previousRevision = this.revision;
        const historyCost = (diff.end - diff.start + diff.text.length) * 2;
        const historyPatch = {
          start: this.start + diff.start,
          removedText: this.text.slice(diff.start, diff.end),
          insertedText: diff.text,
        };
        const result = await this.store.replaceRange(
          this.start + diff.start,
          this.start + diff.end,
          diff.text,
          { baseRevision: this.revision },
        );
        this.text = target;
        this.end = this.start + target.length;
        this.revision = result.revision;
        const caret = Number.isSafeInteger(options.historyCaret)
          ? Math.min(this.store.length, options.historyCaret)
          : Math.min(this.store.length, this.start + diff.start + diff.text.length);
        this.selectionAnchor = this.selectionFocus = caret;
        this.selectionDirection = 'none';
        this._clearStack(this.redoStack);
        const timestamp = Date.now();
        const historyGroup = typeof options.historyGroup === 'string' ? options.historyGroup : null;
        const previousEntry = this.undoStack.at(-1);
        const coalesce = historyGroup && previousEntry?.group === historyGroup
          && previousEntry.caret === options.historyStart && timestamp - previousEntry.timestamp <= 750;
        if (coalesce) {
          this.store.releaseRevision?.(previousRevision);
          previousEntry.cost += historyCost;
          previousEntry.patches.push(historyPatch);
          previousEntry.caret = Number.isSafeInteger(options.historyCaret) ? options.historyCaret : null;
          previousEntry.timestamp = timestamp;
        } else {
          this.undoStack.push({ revision: previousRevision, cost: historyCost, patches: [historyPatch], portable: false,
            group: historyGroup, caret: Number.isSafeInteger(options.historyCaret) ? options.historyCaret : null, timestamp });
        }
        this.historyBytes += historyCost;
        this._trimHistory();
        return result;
      });
      this._queue = operation.then(() => undefined, () => undefined);
      return operation;
    }

    _clearStack(stack) {
      for (const entry of stack.splice(0)) {
        this.historyBytes = Math.max(0, this.historyBytes - entry.cost);
        if (Number.isSafeInteger(entry.revision)) this.store.releaseRevision?.(entry.revision);
      }
    }

    _trimHistory() {
      while (this.undoStack.length + this.redoStack.length > this.historyRevisionLimit
          || this.historyBytes > this.historyByteLimit) {
        const oldest = this.undoStack.shift() || this.redoStack.shift();
        if (!oldest) break;
        this.historyBytes = Math.max(0, this.historyBytes - oldest.cost);
        if (Number.isSafeInteger(oldest.revision)) this.store.releaseRevision?.(oldest.revision);
      }
    }

    async _applyPortableHistoryEntry(entry, from, to, offset) {
      if (!Array.isArray(entry.patches) || !entry.patches.length) {
        throw new Error('The saved editor history is missing its reversible edits');
      }
      const undoing = from === this.undoStack;
      const patches = undoing ? [...entry.patches].reverse() : entry.patches;
      const applied = [];
      const applyPatch = async (patch, inverse) => {
        const removedText = inverse ? patch.insertedText : patch.removedText;
        const insertedText = inverse ? patch.removedText : patch.insertedText;
        const result = await this.store.replaceRange(
          patch.start,
          patch.start + removedText.length,
          insertedText,
          { baseRevision: this.revision },
        );
        this.revision = result.revision;
      };
      try {
        for (const patch of patches) {
          await applyPatch(patch, undoing);
          applied.push(patch);
        }
      } catch (error) {
        for (const patch of applied.reverse()) {
          try { await applyPatch(patch, !undoing); } catch {}
        }
        throw error;
      }
      to.push({ revision: null, cost: entry.cost, patches: entry.patches, portable: true,
        group: entry.group, caret: entry.caret, timestamp: entry.timestamp });
      const safeOffset = Number.isSafeInteger(offset) ? Math.min(offset, this.store.length)
        : Math.min(this.start, this.store.length);
      return this._open(safeOffset);
    }

    _historyStep(from, to, offset) {
      if (!from.length) return Promise.resolve(null);
      const operation = this._queue.then(async () => {
        while (from.length) {
          const entry = from.pop();
          const currentLength = this.store.length;
          if (entry.portable) {
            try { return await this._applyPortableHistoryEntry(entry, from, to, offset); }
            catch (error) { from.push(entry); throw error; }
          }
          try {
            const currentRevision = this.revision;
            await this.store.checkoutRevision(entry.revision);
            to.push({ revision: currentRevision, cost: entry.cost, patches: entry.patches, portable: false,
              group: entry.group, caret: entry.caret, timestamp: entry.timestamp });
            this.revision = entry.revision;
            const safeOffset = Number.isSafeInteger(offset) ? Math.min(offset, this.store.length) : Math.min(this.start, this.store.length);
            return await this._open(safeOffset);
          } catch (error) {
            this.historyBytes = Math.max(0, this.historyBytes - entry.cost);
            if (Number.isSafeInteger(entry.revision)) this.store.releaseRevision?.(entry.revision);
            if (error instanceof RangeError && this.store.length === currentLength) continue;
            throw error;
          }
        }
        return null;
      });
      this._queue = operation.then(() => undefined, () => undefined);
      return operation;
    }

    undo(offset) { return this._historyStep(this.undoStack, this.redoStack, offset); }
    redo(offset) { return this._historyStep(this.redoStack, this.undoStack, offset); }

    async drain() { await this._queue; }

    async rebind(store) {
      this._windowRequestId += 1;
      await this._queue;
      if (!store || typeof store.readTextRange !== 'function' || typeof store.replaceRange !== 'function'
          || !Number.isSafeInteger(store.length)) throw new TypeError('A revisioned replacement store is required');
      if (store.length !== this.store.length) throw new Error('The saved document length does not match the active revision');
      for (let offset = 0; offset < this.text.length; offset += VERIFY_CHUNK_CHARS) {
        const expected = this.text.slice(offset, Math.min(this.text.length, offset + VERIFY_CHUNK_CHARS));
        const actual = await store.readTextRange(this.start + offset, this.start + offset + expected.length,
          { maxChars: VERIFY_CHUNK_CHARS });
        if (actual !== expected) throw new Error('The saved file does not match the active editing window');
      }
      const previous = this.store;
      for (const entry of [...this.undoStack, ...this.redoStack]) {
        if (Number.isSafeInteger(entry.revision)) previous.releaseRevision?.(entry.revision);
        entry.revision = null;
        entry.portable = true;
      }
      this.store = store;
      this.revision = store.revision;
      return previous;
    }
  }

  return { PagedSourceEditor, DEFAULT_WINDOW_CHARS, MAX_WINDOW_CHARS, DEFAULT_HISTORY_BYTES, boundedDiff };
});
