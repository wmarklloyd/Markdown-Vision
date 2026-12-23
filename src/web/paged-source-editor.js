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
  // Undo keeps this much removed and inserted text, over this many steps.
  const DEFAULT_HISTORY_BYTES = 256 * 1024 * 1024;
  const DEFAULT_HISTORY_REVISIONS = 10_000;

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

  function markdownContextEdit(source, diff, documentStart, documentLength = documentStart + source.length) {
    const removed = source.slice(diff.start, diff.end);
    const inserted = diff.text;
    if (/[\r\n]/.test(removed) || /[\r\n]/.test(inserted)) {
      return { structural: true, global: true, localUnsafeStart: null, localUnsafeEnd: null };
    }
    const lineStart = diff.start === 0 ? 0 : source.lastIndexOf('\n', diff.start - 1) + 1;
    const lineEnd = source.indexOf('\n', diff.end);
    const boundedLineEnd = lineEnd < 0 ? source.length : lineEnd;
    const originalLine = source.slice(lineStart, boundedLineEnd);
    const changedLine = source.slice(lineStart, diff.start) + inserted + source.slice(diff.end, boundedLineEnd);
    const previousLineEnd = lineStart > 0 ? lineStart - 1 : -1;
    const previousLineStart = previousLineEnd > 0 ? source.lastIndexOf('\n', previousLineEnd - 1) + 1
      : previousLineEnd === 0 ? 0 : -1;
    const previousLine = previousLineStart >= 0 ? source.slice(previousLineStart, previousLineEnd) : '';
    const beforePreviousEnd = previousLineStart > 0 ? previousLineStart - 1 : -1;
    const beforePreviousStart = beforePreviousEnd > 0 ? source.lastIndexOf('\n', beforePreviousEnd - 1) + 1
      : beforePreviousEnd === 0 ? 0 : -1;
    const beforePreviousLine = beforePreviousStart >= 0 ? source.slice(beforePreviousStart, beforePreviousEnd) : '';
    const nextLineStart = lineEnd >= 0 ? lineEnd + 1 : -1;
    const nextLineEnd = nextLineStart >= 0 ? source.indexOf('\n', nextLineStart) : -1;
    const nextLine = nextLineStart >= 0
      ? source.slice(nextLineStart, nextLineEnd < 0 ? source.length : nextLineEnd) : '';
    const referenceDefinition = (line) => /^[ \t>+*.,\d)-]*\[(?:\\.|[^\]\n]){1,999}\]:/.test(line);
    // Definitions and their continuations can change how links anywhere in
    // the document parse, including links before this editing window.
    if (referenceDefinition(originalLine) || referenceDefinition(changedLine)
        || referenceDefinition(previousLine) || referenceDefinition(beforePreviousLine)
        || (referenceDefinition(nextLine) && (originalLine.trim() === '') !== (changedLine.trim() === ''))
        || (lineStart === 0 && documentStart > 0)
        || (documentStart > 0 && (previousLineStart === 0 || beforePreviousStart === 0))
        || (lineEnd < 0 && documentStart + source.length < documentLength)) {
      return { structural: true, global: true, localUnsafeStart: null, localUnsafeEnd: null };
    }
    // These open or close raw HTML that runs on past blank lines, so they
    // decide what the lines after them are.
    const rawHtmlMarks = (line) => (line.match(/<\/?(?:script|pre|style|textarea)(?![\w-])|<!--|-->|<\?|\?>|<!\[CDATA\[|\]\]>/gi) || []).join(' ').toLowerCase();
    if (rawHtmlMarks(originalLine) !== rawHtmlMarks(changedLine)) {
      return { structural: true, global: true, localUnsafeStart: null, localUnsafeEnd: null };
    }
    const isTableDelimiter = (line) => /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
    const unescapedPipeCount = (text) => {
      let count = 0;
      for (let index = 0; index < text.length; index += 1) {
        if (text[index] !== '|') continue;
        let backslashes = 0;
        for (let prior = index - 1; prior >= 0 && text[prior] === '\\'; prior -= 1) backslashes += 1;
        if (backslashes % 2 === 0) count += 1;
      }
      return count;
    };
    const tablePipeStructureChanged = unescapedPipeCount(originalLine) !== unescapedPipeCount(changedLine)
      || unescapedPipeCount(removed) > 0 || unescapedPipeCount(inserted) > 0;
    if (tablePipeStructureChanged
        && (isTableDelimiter(changedLine) || isTableDelimiter(previousLine) || isTableDelimiter(nextLine))) {
      return { structural: true, global: true, localUnsafeStart: null, localUnsafeEnd: null };
    }
    const blockMarker = /^[ \t]{0,3}(?:#{1,6}(?:[ \t]|$)|>[ \t]?|[-+*](?:[ \t]|$)|\d+[.)](?:[ \t]|$)|(?:-{3,}|\*{3,}|_{3,})[ \t]*$|`{3,}|~{3,}|<(?:!--|\/?[A-Za-z]))/i;
    const oldBlockPrefix = originalLine.match(blockMarker)?.[0] || '';
    const newBlockPrefix = changedLine.match(blockMarker)?.[0] || '';
    const changeTouchesBlockPrefix = diff.start - lineStart < Math.max(oldBlockPrefix.length, newBlockPrefix.length);
    if ((oldBlockPrefix || newBlockPrefix) && changeTouchesBlockPrefix) {
      const heading = (line) => /^ {0,3}#{1,6}(?:[ \t]+|$)/.test(line);
      const previousBoundaryKnown = previousLineStart >= 0 || documentStart === 0;
      const nextBoundaryKnown = nextLineStart >= 0;
      const isolatedHeadingChange = changeTouchesBlockPrefix && heading(originalLine) && heading(changedLine)
        && previousBoundaryKnown && previousLine.trim() === ''
        && nextBoundaryKnown && nextLine.trim() === '';
      if (isolatedHeadingChange) {
        const unsafeStart = documentStart + lineStart;
        const unsafeEnd = unsafeStart + changedLine.length;
        return { structural: false, localUnsafeStart: unsafeStart, localUnsafeEnd: unsafeEnd };
      }
      return { structural: true, global: true, localUnsafeStart: null, localUnsafeEnd: null };
    }
    if (/[`]/.test(removed) || /[`]/.test(inserted)
        || /<(?:\/?[A-Za-z]|!--)/i.test(removed) || /<(?:\/?[A-Za-z]|!--)/i.test(inserted)
        || /[<>]/.test(removed) || /[<>]/.test(inserted)
        || /[\[\]()!*_~]/.test(removed) || /[\[\]()!*_~]/.test(inserted)
        || removed.includes('\\') || inserted.includes('\\')) {
      let paragraphStart = lineStart;
      while (paragraphStart > 0) {
        const previousEnd = paragraphStart - 1;
        const previousStart = source.lastIndexOf('\n', previousEnd - 1) + 1;
        if (source.slice(previousStart, previousEnd).trim() === '') break;
        paragraphStart = previousStart;
      }
      let paragraphEnd = source.length;
      let scanLine = lineStart;
      while (scanLine < source.length) {
        const newline = source.indexOf('\n', scanLine);
        if (newline < 0) break;
        const followingStart = newline + 1;
        const followingEnd = source.indexOf('\n', followingStart);
        const nextEnd = followingEnd < 0 ? source.length : followingEnd;
        if (source.slice(followingStart, nextEnd).trim() === '') {
          paragraphEnd = newline;
          break;
        }
        scanLine = followingStart;
      }
      const paragraphStartKnown = paragraphStart > 0 || documentStart === 0;
      const paragraphEndKnown = paragraphEnd < source.length || documentStart + source.length >= documentLength;
      if (!paragraphStartKnown || !paragraphEndKnown) {
        return { structural: true, global: true, localUnsafeStart: null, localUnsafeEnd: null };
      }
      const start = documentStart + paragraphStart;
      const end = documentStart + paragraphEnd;
      // The returned interval belongs to the post-edit revision. The edit is
      // inside this paragraph, so its end shifts by the replacement delta.
      const postEditEnd = end >= documentStart + diff.end
        ? end + inserted.length - (diff.end - diff.start) : end;
      return { structural: false, localUnsafeStart: start, localUnsafeEnd: Math.max(start, postEditEnd) };
    }
    return { structural: false, localUnsafeStart: null, localUnsafeEnd: null };
  }

  function completeParagraphBounds(source, diff, documentStart, documentLength) {
    let start = diff.start === 0 ? 0 : source.lastIndexOf('\n', diff.start - 1) + 1;
    while (start > 0) {
      const end = start - 1;
      const previous = end > 0 ? source.lastIndexOf('\n', end - 1) + 1 : 0;
      if (!source.slice(previous, end).trim()) break;
      start = previous;
    }
    let end = source.indexOf('\n', diff.end);
    while (end >= 0 && end + 1 < source.length) {
      const next = source.indexOf('\n', end + 1);
      const limit = next < 0 ? source.length : next;
      if (!source.slice(end + 1, limit).trim()) break;
      end = next;
    }
    if ((start === 0 && documentStart > 0)
        || ((end < 0 || end + 1 === source.length) && documentStart + source.length < documentLength)) return null;
    return { start, end: end < 0 ? source.length : end };
  }

  function changesDocumentDefinition(context, classification, source, diff, documentStart, documentLength, probe) {
    const localStart = diff.start;
    if (context?.kind === 'reference-definition') return true;
    if (context?.kind === 'html-block-dependency') return true;
    if (context?.kind === 'unknown' && context.safe === false) return true;
    if (context?.kind === 'potential-reference-definition'
        || (context?.safe === true && diff.text.includes('['))) {
      if (classification.structural || typeof probe !== 'function') return true;
      const bounds = completeParagraphBounds(source, diff, documentStart, documentLength);
      if (!bounds) return true;
      const { start, end } = bounds;
      const before = source.slice(start, end);
      const after = source.slice(start, diff.start) + diff.text + source.slice(diff.end, end);
      return probe(before) || probe(after);
    }
    if (context?.kind !== 'footnote-definition') return false;
    if (classification.structural || localStart < 0 || localStart > source.length) return true;
    const start = localStart === 0 ? 0 : source.lastIndexOf('\n', localStart - 1) + 1;
    const next = source.indexOf('\n', localStart);
    return source.slice(start, next < 0 ? source.length : next).includes('[^');
  }

  // A small language of plain paragraphs has no Markdown block delimiters,
  // references, HTML, autolinks, or linkify punctuation. If a complete
  // parser-verified prose block remains in that language after the edit, its
  // context and all following block boundaries are unchanged.
  function provenPlainParagraphEdit(source, diff, documentStart, documentLength, revision, getContext) {
    if (typeof getContext !== 'function'
        || !/[\r\n]/.test(source.slice(diff.start, diff.end) + diff.text)) return false;
    const bounds = completeParagraphBounds(source, diff, documentStart, documentLength);
    if (!bounds) return false;
    const { start, end } = bounds;
    const before = source.slice(start, end);
    const after = source.slice(start, diff.start) + diff.text + source.slice(diff.end, end);
    const plain = (text) => {
      for (let from = 0; from <= text.length;) {
        const newline = text.indexOf('\n', from);
        const line = text.slice(from, newline < 0 ? text.length : newline);
        if (line && !/^\p{L}[\p{L}\p{M}\p{N} ,;!?'’]*$/u.test(line)) return false;
        if (newline < 0) break;
        from = newline + 1;
      }
      return true;
    };
    if (!plain(before) || !plain(after)) return false;
    return getContext(documentStart + start, documentStart + end, revision)?.safe === true;
  }

  // An edit made in a part of the document that the editor no longer holds.
  // Nothing was changed; edit says what it would have been.
  class StaleEditError extends Error {
    constructor(message, edit = null) {
      super(message);
      this.name = 'StaleEditError';
      this.edit = edit;
    }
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
      this.onEdit = typeof options.onEdit === 'function' ? options.onEdit : null;
      this.getEditContext = typeof options.getEditContext === 'function' ? options.getEditContext : null;
      this.getFormattingContext = typeof options.getFormattingContext === 'function' ? options.getFormattingContext : null;
      this.probeDocumentContext = typeof options.probeDocumentContext === 'function' ? options.probeDocumentContext : null;
      this.onCheckout = typeof options.onCheckout === 'function' ? options.onCheckout : null;
      this.start = 0;
      this.end = 0;
      this.text = '';
      this.selectionAnchor = 0;
      this.selectionFocus = 0;
      this.selectionDirection = 'none';
      this.revision = store.revision;
      // Which window this is, and its text as last stored. Two windows can hold
      // the same text; an edit names the one it was made in.
      this.loaded = { start: 0, text: '', revision: store.revision };
      this._windowStale = false;
      this._queue = Promise.resolve();
      this._windowRequestId = 0;
      this.historyStorage = null;
      this.historyPage = 0;
      this.historyCleanup = Promise.resolve();
    }

    get length() { return this.store.length; }
    get canUndo() { return this.undoStack.length > 0; }
    get canRedo() { return this.redoStack.length > 0; }
    get hasStreamedHistory() {
      return [...this.undoStack, ...this.redoStack].some(entry => entry.replacedRange);
    }

    // Input is compared with this editor's window, so the window may change
    // only if the text box is going to show it. A caller that can lose
    // interest while the text loads says so with isCurrent: when that is no
    // longer true, the window stays as it was and the request fails.
    async open(offset = 0, { isCurrent } = {}) {
      const requestId = ++this._windowRequestId;
      await this._queue;
      await this.store.ready;
      return this._open(offset, requestId, isCurrent);
    }

    async openSelection(anchor, focus, direction = anchor <= focus ? 'forward' : 'backward', { isCurrent } = {}) {
      const requestId = ++this._windowRequestId;
      await this._queue;
      await this.store.ready;
      return this._openSelection(anchor, focus, direction, requestId, isCurrent);
    }

    _assertCurrentWindowRequest(requestId, revision) {
      if (requestId !== this._windowRequestId) throw new Error('The source window request was superseded');
      if (this.store.revision !== revision) throw new Error('The document changed while loading the source window');
    }

    async _open(offset = 0, requestId = ++this._windowRequestId, isCurrent) {
      assertOffset(offset, 'offset');
      const revision = this.store.revision;
      const length = this.store.length;
      if (offset > length) throw new RangeError('The editor offset is outside the document');
      let start = Math.max(0, Math.min(length - this.windowChars, offset - Math.floor(this.windowChars / 2)));
      let end = Math.min(length, start + this.windowChars);

      return this._loadWindow(start, end, offset, offset, 'none', requestId, revision, isCurrent);
    }

    async _openSelection(anchor, focus, direction, requestId = ++this._windowRequestId, isCurrent) {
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
      return this._loadWindow(start, end, anchor, focus, direction, requestId, revision, isCurrent);
    }

    async _loadWindow(start, end, anchor, focus, direction, requestId, revision, isCurrent) {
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
      if (isCurrent && !isCurrent()) throw new Error('The source window request was superseded');
      this.text = text;
      this._windowStale = false;
      this.start = start;
      this.end = start + this.text.length;
      this.selectionAnchor = anchor;
      this.selectionFocus = focus;
      this.selectionDirection = direction;
      this.revision = revision;
      this.loaded = { start, text, revision };
      const selectionStart = Math.min(anchor, focus) - this.start;
      const selectionEnd = Math.max(anchor, focus) - this.start;
      return {
        start: this.start,
        end: this.end,
        text: this.text,
        loaded: this.loaded,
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
      if (anchor > this.store.length || focus > this.store.length) {
        throw new RangeError('The selection is outside the document');
      }
      if (!['forward', 'backward', 'none'].includes(direction)) {
        throw new TypeError('Selection direction must be forward, backward, or none');
      }
      this.selectionAnchor = anchor;
      this.selectionFocus = focus;
      this.selectionDirection = direction;
    }

    // options.loaded is the window the text was typed in, as a loaded window's
    // state gives it; without it, the one held when this is called.
    applyInput(nextText, options = {}) {
      if (typeof nextText !== 'string') return Promise.reject(new TypeError('Editor input must be text'));
      if (nextText.length > MAX_EDIT_BUFFER_CHARS) {
        return Promise.reject(new RangeError(`One editing window cannot exceed ${MAX_EDIT_BUFFER_CHARS} characters`));
      }
      const target = nextText;
      const loaded = options.loaded || this.loaded;
      // The text belongs to the window it was typed in, so a window still
      // loading must not take its place.
      this._windowRequestId += 1;
      const operation = this._queue.then(async () => {
        if (loaded !== this.loaded || this._windowStale) {
          const { start, end, text } = boundedDiff(loaded.text, target);
          throw new StaleEditError('The source window must be reloaded before editing',
            { start: loaded.start + start, end: loaded.start + end, text, revision: loaded.revision });
        }
        if (this.store.revision !== this.revision) throw new Error('The document changed outside this editing window');
        const diff = boundedDiff(this.text, target);
        if (diff.start === diff.end && diff.text.length === 0) return { revision: this.revision, length: this.store.length };
        const safeInlineContext = options.contextEditOverride === 'safe-inline';
        let contextEdit = safeInlineContext
          ? { structural: false, localUnsafeStart: null, localUnsafeEnd: null }
          : markdownContextEdit(this.text, diff, this.start, this.store.length);
        if (contextEdit.global && provenPlainParagraphEdit(this.text, diff, this.start, this.store.length,
          this.revision, this.getFormattingContext)) {
          contextEdit = { structural: false, localUnsafeStart: null, localUnsafeEnd: null };
        }
        if (changesDocumentDefinition(
          this.getEditContext?.(this.start + diff.start, this.start + diff.end, this.revision),
          contextEdit, this.text, diff, this.start, this.store.length, this.probeDocumentContext)) {
          contextEdit = { structural: true, global: true, localUnsafeStart: null, localUnsafeEnd: null };
        }
        const previousRevision = this.revision;
        const previouslyNeededContext = this.store.needsDocumentContext === true;
        const historyCost = (diff.end - diff.start + diff.text.length) * 2;
        const historyPatch = {
          start: this.start + diff.start,
          removedText: this.text.slice(diff.start, diff.end),
          insertedText: diff.text,
          safeInlineContext,
        };
        const releasePrevious = await this._retainHistoryRevision(previousRevision);
        let result;
        try {
          result = await this.store.replaceRange(
            this.start + diff.start,
            this.start + diff.end,
            diff.text,
            { baseRevision: this.revision },
          );
        } catch (error) {
          releasePrevious?.();
          throw error;
        }
        if (!previouslyNeededContext && this.store.needsDocumentContext === true) {
          contextEdit = { structural: true, global: true, localUnsafeStart: null, localUnsafeEnd: null };
        }
        this.text = target;
        this.end = this.start + target.length;
        this.revision = result.revision;
        loaded.text = target;
        loaded.revision = result.revision;
        try {
          this.onEdit?.({ previousRevision, revision: result.revision, start: historyPatch.start,
            removedText: historyPatch.removedText, insertedText: historyPatch.insertedText,
            ...contextEdit,
            historyGroup: options.historyGroup, historyStart: options.historyStart,
            caret: options.historyCaret, timestamp: Date.now() });
        } catch {}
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
          && (historyGroup.startsWith('composition:')
            || (previousEntry.caret === options.historyStart && timestamp - previousEntry.timestamp <= 750));
        if (coalesce) {
          releasePrevious?.();
          this.store.releaseRevision?.(previousRevision);
          previousEntry.cost += historyCost;
          previousEntry.patches.push(historyPatch);
          previousEntry.caret = Number.isSafeInteger(options.historyCaret) ? options.historyCaret : null;
          previousEntry.timestamp = timestamp;
        } else {
          this.undoStack.push({ revision: previousRevision, cost: historyCost, patches: [historyPatch], portable: false,
            releaseLease: releasePrevious,
            group: historyGroup, caret: Number.isSafeInteger(options.historyCaret) ? options.historyCaret : null, timestamp });
        }
        this.historyBytes += historyCost;
        this._trimHistory();
        return result;
      });
      this._queue = operation.then(() => undefined, () => undefined);
      return operation;
    }

    // Replace a document range without retaining its removed text in the
    // editing window. The history entry keeps the original revision alive.
    // With options.baseRevision, only if the document is still that one.
    replaceSourceRange(start, end, text, options = {}) {
      if (typeof text !== 'string') return Promise.reject(new TypeError('Replacement must be text'));
      // The document's lines end in LF here, as a text box's do; saving puts
      // the file's own line endings back. Pasted text may have others.
      const inserted = text.replace(/\r\n?/g, '\n');
      return this._replaceSourceRange(start, end, { text: inserted, length: inserted.length }, options);
    }

    replaceSourceRangeFromChunks(start, end, chunks, length, options = {}) {
      if (!chunks || typeof chunks[Symbol.asyncIterator] !== 'function'
          || !Number.isSafeInteger(length) || length < 0) {
        return Promise.reject(new TypeError('Replacement chunks and length are invalid'));
      }
      return this._replaceSourceRange(start, end, { chunks, length }, options);
    }

    _replaceSourceRange(start, end, replacement, options) {
      assertOffset(start, 'selection start');
      assertOffset(end, 'selection end');
      const operation = this._queue.then(async () => {
        if (this._windowStale || this.store.revision !== this.revision) throw new Error('The editing window is stale');
        if (options.baseRevision !== undefined && options.baseRevision !== this.revision) {
          throw new StaleEditError('The document changed before this edit could be applied');
        }
        if (start > end || end > this.store.length) throw new RangeError('The selection is outside the document');
        if (start === end && replacement.length === 0) {
          if (replacement.chunks) {
            for await (const chunk of replacement.chunks) {
              options.signal?.throwIfAborted();
              if (typeof chunk !== 'string' || chunk.length) throw new RangeError('Invalid empty replacement stream');
            }
          }
          const window = await this._open(start);
          return { revision: this.revision, length: this.store.length, window };
        }
        const previousRevision = this.revision;
        for (const position of [start, end]) {
          if (position <= 0 || position >= this.store.length) continue;
          const edge = await this.store.readTextRange(position - 1, position + 1,
            { revision: previousRevision, maxChars: 2, signal: options.signal });
          if (splitsSurrogatePair(edge, 1)) throw new RangeError('A selection boundary splits a Unicode character');
        }
        const releasePrevious = await this._retainHistoryRevision(previousRevision);
        let releaseRangeRevision;
        let releaseInsertedRevision;
        let result;
        try {
          releaseRangeRevision = await this._retainHistoryRevision(previousRevision);
          if (typeof releasePrevious !== 'function' || typeof releaseRangeRevision !== 'function') {
            throw new Error('The document store cannot retain selection history');
          }
          result = replacement.chunks
            ? await this.store.replaceRangeFromChunks(start, end, replacement.chunks, replacement.length,
              { baseRevision: previousRevision, signal: options.signal })
            : await this.store.replaceRange(start, end, replacement.text,
              { baseRevision: previousRevision, signal: options.signal });
          if (replacement.chunks || replacement.length > 64 * 1024) {
            releaseInsertedRevision = await this._retainHistoryRevision(result.revision);
            if (typeof releaseInsertedRevision !== 'function') {
              throw new Error('The document store cannot retain selection history');
            }
          }
        } catch (error) {
          let rollbackError = null;
          if (result) {
            try { await this.store.checkoutRevision(previousRevision); }
            catch (failure) {
              rollbackError = failure;
              this.revision = result.revision;
              this._windowStale = true;
            }
          }
          releaseInsertedRevision?.();
          releaseRangeRevision?.();
          releasePrevious?.();
          if (rollbackError) throw new AggregateError([error, rollbackError],
            'The selection edit was committed but its prior revision could not be restored');
          throw error;
        }
        this.revision = result.revision;
        this._windowStale = true;
        this._clearStack(this.redoStack);
        const retainedText = releaseInsertedRevision ? null : replacement.text;
        const historyCost = retainedText === null ? 0 : retainedText.length * 2;
        this.undoStack.push({ revision: previousRevision, cost: historyCost, patches: null,
          replacedRange: { start, end, insertedText: retainedText, insertedLength: replacement.length,
            insertedRevision: result.revision, releaseInserted: releaseInsertedRevision,
            revision: previousRevision, release: releaseRangeRevision },
          portable: false, releaseLease: releasePrevious, group: null, caret: null, timestamp: Date.now() });
        this.historyBytes += historyCost;
        this._trimHistory();
        try {
          this.onEdit?.({ previousRevision, revision: result.revision, start, removedText: '',
            insertedText: '', removedLength: end - start, insertedLength: replacement.length,
            structural: true, global: true, timestamp: Date.now() });
        } catch {}
        const window = await this._open(start + replacement.length);
        return { ...result, window };
      });
      this._queue = operation.then(() => undefined, () => undefined);
      return operation;
    }

    // Insert delimiters at source positions without loading the selected
    // range into the textarea. The caller must establish that the Markdown
    // operation is valid in the selected context before invoking this method.
    wrapSourceRange(start, end, opening, closing, options = {}) {
      assertOffset(start, 'selection start');
      assertOffset(end, 'selection end');
      if (typeof opening !== 'string' || typeof closing !== 'string' || !opening || !closing) {
        return Promise.reject(new TypeError('Both delimiters must be non-empty strings'));
      }
      if (!['forward', 'backward'].includes(options.direction || 'forward')) {
        return Promise.reject(new TypeError('Selection direction must be forward or backward'));
      }
      const operation = this._queue.then(async () => {
        if (this._windowStale) throw new Error('The source window must be reloaded before editing');
        if (typeof this.store.applyEdits !== 'function') throw new Error('The document store cannot apply multi-range edits');
        if (this.store.revision !== this.revision) throw new Error('The document changed outside this editing window');
        if (start >= end || end > this.store.length) throw new RangeError('The selection is outside the document');
        const previousRevision = this.revision;
        for (const position of [start, end]) {
          if (position <= 0 || position >= this.store.length) continue;
          const edge = await this.store.readTextRange(position - 1, position + 1,
            { revision: previousRevision, maxChars: 2, signal: options.signal });
          if (splitsSurrogatePair(edge, 1)) throw new RangeError('A selection boundary splits a Unicode character');
        }
        if (this.store.revision !== previousRevision) throw new Error('The document changed before this edit could be applied');
        const releasePrevious = await this._retainHistoryRevision(previousRevision);
        let result;
        try {
          result = await this.store.applyEdits([
            { start, end: start, text: opening },
            { start: end, end, text: closing },
          ], { baseRevision: previousRevision, signal: options.signal });
        } catch (error) {
          releasePrevious?.();
          throw error;
        }
        this.revision = result.revision;
        this._windowStale = true;
        this._clearStack(this.redoStack);
        const patches = [
          { start, removedText: '', insertedText: opening, safeInlineContext: false },
          { start: end + opening.length, removedText: '', insertedText: closing, safeInlineContext: false },
        ];
        const cost = (opening.length + closing.length) * 2;
        this.undoStack.push({ revision: previousRevision, cost, patches, portable: false,
          releaseLease: releasePrevious, group: null, caret: null, timestamp: Date.now() });
        this.historyBytes += cost;
        this._trimHistory();
        try {
          // One global invalidation is conservative until the shared parser
          // supplies dependencies for both changed boundaries.
          this.onEdit?.({ previousRevision, revision: result.revision, start, removedText: '',
            insertedText: opening + closing, structural: true, global: true, timestamp: Date.now() });
        } catch {}
        const selectionStart = start + opening.length;
        const selectionEnd = end + opening.length;
        const direction = options.direction || 'forward';
        const focus = direction === 'backward' ? selectionStart : selectionEnd;
        const window = await this._open(focus);
        return { ...result, selectionStart, selectionEnd, direction, window };
      });
      this._queue = operation.then(() => undefined, () => undefined);
      return operation;
    }

    async _retainHistoryRevision(revision) {
      const retain = this.store.retainHistoryRevision || this.store.retainRevision;
      if (typeof retain !== 'function') return null;
      const release = await retain.call(this.store, revision);
      return typeof release === 'function' ? release : null;
    }

    _releaseHistoryEntry(entry, store = this.store) {
      entry.releaseLease?.();
      entry.releaseLease = null;
      entry.replacedRange?.release?.();
      entry.replacedRange?.releaseInserted?.();
      if (entry.replacedRange) entry.replacedRange.release = null;
      if (entry.replacedRange) entry.replacedRange.releaseInserted = null;
      if (entry.replacedRange?.pages && this.historyStorage) {
        const pages = [...entry.replacedRange.pages, ...(entry.replacedRange.insertedPages || [])];
        this.historyCleanup = this.historyCleanup.then(() => this.historyStorage)
          .then(async storage => {
            for (let index = 0; index < pages.length; index += 256) {
              await storage.deleteReaderFooterPages(pages.slice(index, index + 256));
            }
          })
          .catch(() => {});
      }
      if (Number.isSafeInteger(entry.revision)) store.releaseRevision?.(entry.revision);
    }

    _clearStack(stack) {
      for (const entry of stack.splice(0)) {
        this.historyBytes = Math.max(0, this.historyBytes - entry.cost);
        this._releaseHistoryEntry(entry);
      }
    }

    _trimHistory() {
      while (this.undoStack.length + this.redoStack.length > this.historyRevisionLimit
          || this.historyBytes > this.historyByteLimit) {
        const oldest = this.undoStack.shift() || this.redoStack.shift();
        if (!oldest) break;
        this.historyBytes = Math.max(0, this.historyBytes - oldest.cost);
        this._releaseHistoryEntry(oldest);
      }
    }

    // Where the caret goes after a step through the history: to the end of
    // what the step put back, or the start if that is more than the editor
    // holds. fallback is used when the entry does not say what it changed.
    // The text that an undo or a redo puts back, where it now stands.
    _historyChange(entry, undoing) {
      const range = entry.replacedRange;
      if (!Number.isSafeInteger(range?.start)) return null;
      const length = undoing ? range.end - range.start : range.insertedLength;
      return Number.isSafeInteger(length) ? { start: range.start, end: range.start + length } : null;
    }

    async _openAfterHistory(entry, undoing, offset) {
      const change = this._historyChange(entry, undoing);
      const state = await this._open(this._historyCaret(entry, undoing, offset));
      return change ? { ...state, change } : state;
    }

    _historyCaret(entry, undoing, fallback) {
      const range = entry.replacedRange;
      const patch = undoing ? entry.patches?.[0] : entry.patches?.at(-1);
      let start;
      let length;
      if (patch) {
        ({ start } = patch);
        length = (undoing ? patch.removedText : patch.insertedText).length;
      } else if (Number.isSafeInteger(range?.start)) {
        ({ start } = range);
        length = undoing ? range.end - range.start : range.insertedLength;
      }
      const caret = Number.isSafeInteger(start) && Number.isSafeInteger(length)
        ? start + (length <= MAX_WINDOW_CHARS ? length : 0) : fallback;
      return Math.max(0, Math.min(Number.isSafeInteger(caret) ? caret : this.start, this.store.length));
    }

    async _applyPortableHistoryEntry(entry, from, to, offset) {
      if (entry.replacedRange?.pages) {
        const range = entry.replacedRange;
        const undoing = from === this.undoStack;
        const previousRevision = this.revision;
        let result;
        if (undoing) {
          if (typeof this.store.replaceRangeFromChunks !== 'function') {
            throw new Error('The document store cannot restore streamed history');
          }
          const storage = await this.historyStorage;
          async function* chunks() {
            for (const page of range.pages) {
              const text = await storage.readReaderFooterPage(page);
              if (typeof text !== 'string') throw new Error('A stored history page is unavailable');
              yield text;
            }
          }
          result = await this.store.replaceRangeFromChunks(range.start,
            range.start + range.insertedLength, chunks(), range.end - range.start,
            { baseRevision: previousRevision });
        } else if (range.insertedText !== null) {
          result = await this.store.replaceRange(range.start, range.start + range.end - range.start,
            range.insertedText, { baseRevision: previousRevision });
        } else {
          const storage = await this.historyStorage;
          async function* insertedChunks() {
            for (const page of range.insertedPages) {
              const text = await storage.readReaderFooterPage(page);
              if (typeof text !== 'string') throw new Error('A stored history page is unavailable');
              yield text;
            }
          }
          result = await this.store.replaceRangeFromChunks(range.start, range.start + range.end - range.start,
            insertedChunks(), range.insertedLength, { baseRevision: previousRevision });
        }
        this.revision = result.revision;
        this._windowStale = true;
        to.push({ revision: null, cost: entry.cost, patches: null, replacedRange: range,
          portable: true, group: null, caret: null, timestamp: entry.timestamp });
        entry.replacedRange = null;
        this._releaseHistoryEntry(entry);
        try {
          this.onEdit?.({ previousRevision, revision: result.revision, start: range.start,
            removedText: '', insertedText: '',
            removedLength: undoing ? range.insertedLength : range.end - range.start,
            insertedLength: undoing ? range.end - range.start : range.insertedLength,
            structural: true, global: true, timestamp: Date.now() });
        } catch {}
        return this._openAfterHistory({ replacedRange: range }, undoing, offset);
      }
      if (!Array.isArray(entry.patches) || !entry.patches.length) {
        throw new Error('The saved editor history is missing its reversible edits');
      }
      const undoing = from === this.undoStack;
      const patches = undoing ? [...entry.patches].reverse() : entry.patches;
      const applied = [];
      const applyPatch = async (patch, inverse) => {
        const removedText = inverse ? patch.insertedText : patch.removedText;
        const insertedText = inverse ? patch.removedText : patch.insertedText;
        const previousRevision = this.revision;
        const previouslyNeededContext = this.store.needsDocumentContext === true;
        const localStart = patch.start - this.start;
        let contextEdit = patch.safeInlineContext
          ? { structural: false, localUnsafeStart: null, localUnsafeEnd: null }
          : localStart >= 0 && localStart + removedText.length <= this.text.length
            ? markdownContextEdit(this.text, { start: localStart, end: localStart + removedText.length,
              text: insertedText }, this.start, this.store.length)
          : { structural: true, global: true, localUnsafeStart: null, localUnsafeEnd: null };
        const localDiff = { start: localStart, end: localStart + removedText.length, text: insertedText };
        if (contextEdit.global && localStart >= 0 && localStart + removedText.length <= this.text.length
            && provenPlainParagraphEdit(this.text, localDiff, this.start, this.store.length,
              previousRevision, this.getFormattingContext)) {
          contextEdit = { structural: false, localUnsafeStart: null, localUnsafeEnd: null };
        }
        if (changesDocumentDefinition(
          this.getEditContext?.(patch.start, patch.start + removedText.length, previousRevision),
          contextEdit, this.text, localDiff,
          this.start, this.store.length, this.probeDocumentContext)) {
          contextEdit = { structural: true, global: true, localUnsafeStart: null, localUnsafeEnd: null };
        }
        const result = await this.store.replaceRange(
          patch.start,
          patch.start + removedText.length,
          insertedText,
          { baseRevision: this.revision },
        );
        if (!previouslyNeededContext && this.store.needsDocumentContext === true) {
          contextEdit = { structural: true, global: true, localUnsafeStart: null, localUnsafeEnd: null };
        }
        this.revision = result.revision;
        try {
          this.onEdit?.({ previousRevision, revision: result.revision, start: patch.start,
            removedText, insertedText, ...contextEdit,
            historyGroup: null, timestamp: Date.now() });
        } catch {}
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
      this._releaseHistoryEntry(entry);
      return this._openAfterHistory(entry, undoing, offset);
    }

    _historyStep(from, to, offset) {
      if (!from.length) return Promise.resolve(null);
      const operation = this._queue.then(async () => {
        while (from.length) {
          const entry = from.pop();
          const currentLength = this.store.length;
          if (entry.portable) {
            try { return await this._applyPortableHistoryEntry(entry, from, to, offset); }
            catch (error) {
              if (entry.patches || entry.replacedRange) from.push(entry);
              throw error;
            }
          }
          let releaseCurrent = null;
          let moved = false;
          let leaseAcquired = false;
          try {
            const currentRevision = this.revision;
            releaseCurrent = await this._retainHistoryRevision(currentRevision);
            leaseAcquired = true;
            await this.store.checkoutRevision(entry.revision);
            const caret = this._historyCaret(entry, from === this.undoStack, offset);
            const change = this._historyChange(entry, from === this.undoStack);
            to.push({ revision: currentRevision, cost: entry.cost, patches: entry.patches,
              replacedRange: entry.replacedRange, portable: false,
              releaseLease: releaseCurrent, group: entry.group, caret: entry.caret, timestamp: entry.timestamp });
            entry.replacedRange = null;
            releaseCurrent = null;
            moved = true;
            this._releaseHistoryEntry(entry);
            this.revision = entry.revision;
            try { this.onCheckout?.(entry.revision); } catch {}
            const state = await this._open(caret);
            return change ? { ...state, change } : state;
          } catch (error) {
            releaseCurrent?.();
            if (moved) throw error;
            if (!leaseAcquired) {
              from.push(entry);
              throw error;
            }
            if (error instanceof RangeError && this.store.length === currentLength) {
              this.historyBytes = Math.max(0, this.historyBytes - entry.cost);
              this._releaseHistoryEntry(entry);
              continue;
            }
            from.push(entry);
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

    async prepareForSave({ signal, onProgress } = {}) {
      await this._queue;
      if (typeof this.store.acceptSavedFileSession === 'function') return;
      const ranges = [...this.undoStack, ...this.redoStack]
        .map(entry => entry.replacedRange)
        .filter(range => range && (!range.pages || (range.insertedText === null && !range.insertedPages)));
      if (!ranges.length) return;
      const total = ranges.reduce((sum, range) => sum + (range.pages ? 0 : range.end - range.start)
        + (range.insertedText === null && !range.insertedPages ? range.insertedLength : 0), 0);
      let completed = 0;
      const Storage = globalThis.MarkdownVisionMarkdownPageStream?.MarkdownReferenceStorage;
      if (!Storage || !globalThis.indexedDB || !globalThis.crypto?.randomUUID) {
        throw new Error('Persistent selection history is unavailable');
      }
      if (!this.historyStorage) {
        const locks = globalThis.navigator?.locks;
        const name = `markdown-vision-references-${locks ? 'locked-' : ''}${crypto.randomUUID()}`;
        this.historyStorage = Storage.create(indexedDB, name, locks);
      }
      let storage;
      try {
        storage = await this.historyStorage;
      } catch (error) {
        this.historyStorage = null;
        throw error;
      }
      const archiveRange = async (start, end, revision) => {
        const pages = [];
        try {
          for await (const text of this.store.iterateTextRanges({
            start, end, revision, signal,
          })) {
            signal?.throwIfAborted();
            const page = ++this.historyPage;
            await storage.writeReaderFooterPage(page, text);
            pages.push(page);
            completed += text.length;
            onProgress?.({ completed, total });
          }
          signal?.throwIfAborted();
          return pages;
        } catch (error) {
          for (let index = 0; index < pages.length; index += 256) {
            await storage.deleteReaderFooterPages(pages.slice(index, index + 256)).catch(() => {});
          }
          throw error;
        }
      };
      for (const range of ranges) {
        if (!range.pages) range.pages = await archiveRange(range.start, range.end, range.revision);
        if (range.insertedText === null && !range.insertedPages) {
          range.insertedPages = await archiveRange(range.start, range.start + range.insertedLength,
            range.insertedRevision);
        }
      }
    }

    async dispose() {
      this._windowRequestId += 1;
      await this._queue;
      this._clearStack(this.undoStack);
      this._clearStack(this.redoStack);
      await this.historyCleanup;
      await this.historyStorage?.then(storage => storage.dispose());
    }

    async rebind(store) {
      this._windowRequestId += 1;
      await this._queue;
      if (!store || typeof store.readTextRange !== 'function' || typeof store.replaceRange !== 'function'
          || !Number.isSafeInteger(store.length)) throw new TypeError('A revisioned replacement store is required');
      if ([...this.undoStack, ...this.redoStack].some(entry => !entry.patches
          && (!entry.replacedRange?.pages
            || (entry.replacedRange.insertedText === null && !entry.replacedRange.insertedPages)))) {
        throw new Error('The replacement store cannot retain revision-based selection history');
      }
      if (store.length !== this.store.length) throw new Error('The saved document length does not match the active revision');
      for (let offset = 0; offset < this.text.length; offset += VERIFY_CHUNK_CHARS) {
        const expected = this.text.slice(offset, Math.min(this.text.length, offset + VERIFY_CHUNK_CHARS));
        const actual = await store.readTextRange(this.start + offset, this.start + offset + expected.length,
          { maxChars: VERIFY_CHUNK_CHARS });
        if (actual !== expected) throw new Error('The saved file does not match the active editing window');
      }
      const previous = this.store;
      for (const entry of [...this.undoStack, ...this.redoStack]) {
        if (entry.replacedRange?.pages) {
          entry.releaseLease?.();
          entry.releaseLease = null;
          entry.replacedRange.release?.();
          entry.replacedRange.release = null;
          entry.replacedRange.releaseInserted?.();
          entry.replacedRange.releaseInserted = null;
        } else this._releaseHistoryEntry(entry, previous);
        entry.revision = null;
        entry.portable = true;
      }
      this.store = store;
      this.revision = store.revision;
      this.loaded.revision = store.revision;
      return previous;
    }
  }

  return { PagedSourceEditor, StaleEditError, DEFAULT_WINDOW_CHARS, MAX_WINDOW_CHARS, MAX_EDIT_BUFFER_CHARS, DEFAULT_HISTORY_BYTES, boundedDiff,
    markdownContextEdit };
});
