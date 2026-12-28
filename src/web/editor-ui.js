(() => {
  const $ = (selector) => document.querySelector(selector);
  window.MarkdownVisionTableColumns?.watch();
  const interfaceText = window.markdownVisionReader.interfaceText;
  const setInterfaceLanguage = window.markdownVisionReader.setInterfaceLanguage;
  const setLocalizedAccessibleLabel = window.markdownVisionReader.setLocalizedAccessibleLabel;
  const setLocalizedAccessibleDescription = window.markdownVisionReader.setLocalizedAccessibleDescription;
  const toggle = $('#editorToggle');
  const newFileButton = $('#newFileButton');
  const newFileDialog = $('#newFileDialog');
  const closeDialog = $('#closeDialog');
  const tools = $('#editorTools');
  const views = $('.editor-views');
  $('.toolbar').prepend(views);
  $('.editor-header').prepend(tools);
  views.hidden = true;
  const workspace = $('#editorWorkspace');
  const reader = $('#readerShell');
  const source = $('#markdownSource');
  // WebKit keeps text given to a box in the page as one run, and lays all of
  // it out four times for every key typed. Text given to a box outside the
  // page becomes a run per line, which takes one layout.
  const webkit = navigator.vendor?.startsWith('Apple') === true;
  if (webkit) {
    const value = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
    Object.defineProperty(source, 'value', {
      configurable: true,
      get() { return value.get.call(source); },
      set(text) {
        if (!source.isConnected || String(text).length < 8192 || text === value.get.call(source)) { value.set.call(source, text); return; }
        const { parentNode, nextSibling, scrollTop, scrollLeft } = source;
        const focused = document.activeElement === source;
        source.remove();
        value.set.call(source, text);
        parentNode.insertBefore(source, nextSibling);
        if (focused) source.focus({ preventScroll: true });
        if (scrollTop) source.scrollTop = scrollTop;
        if (scrollLeft) source.scrollLeft = scrollLeft;
      },
    });
  }
  const preview = $('#editorPreview');
  const jsonStates = new WeakMap();
  let jsonField = null;
  let closeConfirmation = null;
  const panes = $('#editorPanes');
  const divider = $('#editorDivider');
  const editDialog = $('#visualEditDialog');
  let stopOperationSelection = () => {};
  editDialog.addEventListener('close', () => {
    // A close event can be delivered after another editor dialog has opened.
    if (editDialog.open) return;
    stopOperationSelection();
    stopOperationSelection = () => {};
  });
  const searchOverlay = $('#editorSearchOverlay');
  const restriction = $('#visualRestriction');
  const restrictionSource = $('#visualRestrictionSource');
  const restrictionMessage = $('#visualRestrictionMessage');
  const restrictionAnnouncement = $('#visualRestrictionAnnouncement');
  const dirtyLabel = $('#editorDirty');
  const editorStats = $('#editorStats');
  const saveButton = $('#editorSave');
  const saveAsButton = $('#editorSaveAs');
  const cancelSaveButton = $('#editorCancelSave');
  const saveError = $('#editorSaveError');
  const pictureButton = $('#insertPicture');
  const pictureFile = $('#pictureFile');
  const current = window.markdownVisionReader?.getDocument();
  let pagedSavedRevision = current?.documentStore?.revision ?? null;
  let pagedEditor = null;
  // The editor of a document now shown in the Reader: it has the Undo history.
  let parkedEditor = null;
  let pagedDocumentSelection = null;
  function supportsPagedDocumentSelection(editor) {
    return typeof editor?.store.acceptSavedFileSession === 'function'
      || (typeof editor?.store.addText?.prepareStream === 'function'
        && globalThis.indexedDB && globalThis.crypto?.randomUUID
        && window.MarkdownVisionMarkdownPageStream?.MarkdownReferenceStorage
        && window.MarkdownVisionIndexedDbInsertBuffer?.IndexedDbInsertBuffer);
  }
  let pagedActivation = false;
  // Opening a file cancels an editor that is still opening.
  let pagedActivationSequence = 0;
  let pagedActivationDone = Promise.resolve();
  let pagedRepageSequence = 0;
  let pagedSelectionExpanding = false;
  let pagedSelectionExpansionSequence = 0;
  let pagedRebindRequired = false;
  let pagedInputSequence = 0;
  let pagedInputHistoryGroup = null;
  let pagedInputHistoryStart = null;
  let pagedInputContextOverride = null;
  let pagedInputPending = false;

  // The editor's window whose text is in the text box, and the one Visual was
  // drawn from. What is typed is stored only if the editor still holds it.
  let shownWindow = null;
  let previewWindow = null;
  let latestPagedInput = null;
  function showEditorText(state) {
    source.value = state.text;
    shownWindow = state.loaded;
  }

  // Chromium needs up to seconds to set a long selection that ends where a
  // line ends, and for each frame with it. All of a long text is therefore
  // shown as selected up to the letter before, and never set whole; whatever
  // uses the selection asks here how far it goes.
  const slowSelectionChars = 20_000;
  let shownSelection = null;
  const sourceAllSelected = () => !!shownSelection && source.selectionStart === 0
    && source.selectionEnd === shownSelection.end && source.value.length === shownSelection.length;
  const sourceSelectionEnd = () => sourceAllSelected() ? source.value.length : source.selectionEnd;
  const sourceFocusOffset = () => source.selectionDirection === 'backward' ? source.selectionStart : sourceSelectionEnd();
  function selectAllSource() {
    const text = source.value;
    let end = text.length;
    if (end >= slowSelectionChars) while (end > 0 && (end === text.length || text[end] === '\n')) end -= 1;
    end ||= text.length;
    shownSelection = end < text.length ? { end, length: text.length } : null;
    source.setSelectionRange(0, end, 'forward');
  }
  function selectRestored(start, end) {
    if (start === 0 && end === source.value.length && end >= slowSelectionChars) selectAllSource();
    else source.setSelectionRange(start, end);
  }
  // Sets it whole all the same, for what works on the text box itself.
  function wholeShownSelection() {
    if (!sourceAllSelected()) return;
    shownSelection = null;
    source.setSelectionRange(0, source.value.length, 'forward');
    requestAnimationFrame(() => {
      if (source.value.length >= slowSelectionChars && source.selectionStart === 0
          && source.selectionEnd === source.value.length) selectAllSource();
    });
  }
  // The browser is about to replace the selection. It replaces one letter
  // instead of all of them, and the edit stored is the same.
  function standInForSelection() {
    if (!sourceAllSelected() || pagedDocumentSelection) return;
    const text = source.value;
    source.value = ' ';
    source.setSelectionRange(0, 1);
    let edited = false;
    const seen = () => { edited = true; };
    source.addEventListener('input', seen, { capture: true, once: true });
    setTimeout(() => {
      source.removeEventListener('input', seen, true);
      if (edited || source.value !== ' ') return;
      source.value = text; // nothing came of it
      selectAllSource();
    });
  }
  source.addEventListener('keydown', (event) => {
    if (!sourceAllSelected() || event.isComposing) return;
    if (['ArrowRight', 'ArrowDown', 'End', 'PageDown'].includes(event.key) && !pagedDocumentSelection) {
      // It ends at the end of the text already.
      if (event.shiftKey) { event.preventDefault(); event.stopImmediatePropagation(); }
      else source.setSelectionRange(source.value.length, source.value.length);
    } else if (event.shiftKey && /^(?:Arrow|Home$|PageUp$)/.test(event.key)) wholeShownSelection();
  }, true);
  source.addEventListener('dragstart', () => { if (!sourcePress?.beyond) wholeShownSelection(); }, true);
  for (const type of ['copy', 'cut']) {
    source.addEventListener(type, (event) => {
      if (!sourceAllSelected() || pagedDocumentSelection || !event.clipboardData) return;
      event.preventDefault();
      const text = source.value;
      event.clipboardData.setData('text/plain', /Win/.test(navigator.platform) ? text.replace(/\n/g, '\r\n') : text);
      if (type === 'cut' && !source.readOnly) applySourceRangeEdit(0, text.length, '', { start: 0, end: 0, direction: 'none' });
    });
  }
  let pagedFormatController = null;
  let pagedInputPromise = Promise.resolve();
  let pagedInputError = false;
  let pagedVisualInputDispatch = false;
  let pagedProgrammaticVisualSelection = null;
  let pagedSavePhase = '';
  let pagedSavePercent = null;
  let saveAbortController = null;
  let sourceMaterialized = false; // the text box holds the editor's window
  let fileName = current?.name || interfaceText('Untitled.md');
  let documentId = current?.documentId || null;
  let imageBase = current?.imageBase || '';
  let documentGeneration = 0;
  let saving = false;
  let pictureBusy = false;
  let pictureErrorVisible = false;
  let saved = false;
  let dirty = false;
  let active = false;
  let previewTimer = null;
  let previewSource = null;
  let visualBaseline = null;
  let visualScope = null;
  let visualSectionIndex = null;
  let sourceRevision = 0;
  let visualReferenceRevision = null;
  // The definitions from elsewhere in the document that the preview was made with.
  let previewReferences = null;
  let waitingForVisualSection = false;
  const sectionNavigation = $('#visualSectionNavigation');
  const previousSection = $('#visualPreviousSection');
  const nextSection = $('#visualNextSection');
  let visualBlocks = new Map();
  let visualRanges = new Map();
  let visualCodeOrigins = new Map();
  const visualDirtyBlocks = new Set();
  let visualDomDirty = false;
  let nextCodeOrigin = 0;
  let nextDraftBlock = 0;
  let lastVisualHtml = '';
  let editingSurface = preview;
  let lastFocusedCodeEditor = null;
  // Managed pictures that edits added or removed: Save As carries the ones
  // that Undo or Redo can bring back.
  const editedImages = new Set();
  let visualInputSequence = 0;
  let restrictionAnchor = null;
  let visualCommandActive = false;
  let visualTypingMarks = null;
  let pictureRange = null;
  let pictureTarget = null;
  let pictureGeneration = 0;
  const visitedCodeEditors = new WeakSet();
  let dividerGrabOffset = 0;
  function getPagedSaveHost(saveAs = false) {
    const desktop = window.desktop;
    const desktopBegin = saveAs ? desktop?.beginSaveAs : desktop?.beginSave;
    const browserHost = window.markdownVisionReader.getDocument()?.saveHost;
    const host = typeof desktopBegin === 'function' ? desktop : browserHost;
    if (host?.canSaveFile?.() === false) return null;
    return host;
  }
  function hasPagedSaveBridge() {
    if (!window.markdownVisionReader.getDocument()?.documentStore) return false;
    const host = getPagedSaveHost(false) || getPagedSaveHost(true);
    return (typeof host?.beginSave === 'function' || typeof host?.beginSaveAs === 'function')
      && typeof host?.writeSaveChunk === 'function'
      && typeof host?.commitSave === 'function'
      && typeof host?.cancelSave === 'function';
  }
  function canSaveCurrentDocument() {
    return !window.markdownVisionReader.isPrintBusy?.()
      && hasPagedSaveBridge();
  }
  const isSplit = (view) => view === 'split' || view === 'split-vertical';
  const minSourceShare = Number(divider.getAttribute('aria-valuemin'));
  const maxSourceShare = Number(divider.getAttribute('aria-valuemax'));
  const listItemHint = interfaceText('Double-click or press Alt+Enter to edit this item');
  let searchQuery = '';
  let searchMatches = [];
  let searchIndex = -1;
  let searchDraft = '';
  let searchView = '';
  let searchRefreshTimer = null;
  let searchPaintFrame = null;
  let searchNeedsMeasurement = false;
  let searchFields = new Map();
  let pagedSearchGeneration = 0;
  let pagedSearchNavigationGeneration = 0;
  let pagedSearchIndex = null;
  let pagedSearchPending = null;
  let pagedSearchAbort = null;
  let pagedSearchNavigationAbort = null;
  let pagedSearchNavigations = 0; // Find is on its way to a match
  let counterpartTimer = null;
  let counterpartVisualRange = null;
  let readerPosition = null;
  let pendingReaderRestore = null;
  let readerPositionFrame = null;
  let readerIndexRoot = null;
  let readerIndexSize = -1;
  let readerBlockIndexes = new WeakMap();
  let readerMetricsRoot = null;
  let cachedReaderMetrics = null;
  // A Reader block's visible length, which a selection change needs for both
  // ends, kept with the block's whole text length: a page whose content is
  // replaced in place is measured again.
  let readerBlockLengths = new WeakMap();
  let largeReaderSectionIndexRoot = null;
  let largeReaderSectionIndexChildCount = 0;
  let largeReaderSectionIndex = [];
  const counterpartOverlay = document.createElement('div');
  counterpartOverlay.className = 'editor-search-overlay editor-counterpart-overlay';
  counterpartOverlay.setAttribute('aria-hidden', 'true');
  document.body.append(counterpartOverlay);
  const jsonErrorOverlay = document.createElement('div');
  jsonErrorOverlay.className = 'editor-search-overlay editor-json-error-overlay';
  jsonErrorOverlay.setAttribute('aria-hidden', 'true');
  document.body.append(jsonErrorOverlay);
  let counterpartFieldMark = null;
  const jsonIndentSampleChars = 256 * 1024;
  const codeEditorMaxRows = 40;
  const codeEditorRowScanChars = 64 * 1024;
  const whitespaceCodeUnit = /\s/;

  function longestBacktickRun(text) {
    let longest = 0;
    let offset = 0;
    while (offset < text.length) {
      const start = text.indexOf('\x60', offset);
      if (start < 0) break;
      let end = start + 1;
      while (text.charCodeAt(end) === 96) end += 1;
      longest = Math.max(longest, end - start);
      offset = end;
    }
    return longest;
  }

  function fenceCode(text) {
    const length = Math.max(3, longestBacktickRun(text) + 1);
    const delimiter = '\x60'.repeat(length);
    return `${delimiter}\n${text}\n${delimiter}`;
  }

  function inlineCodeMarkdown(text) {
    const length = Math.max(1, longestBacktickRun(text) + 1);
    const delimiter = '\x60'.repeat(length);
    const pad = /^\x60|\x60$/.test(text) || (text.startsWith(' ') && text.endsWith(' ') && text.trim()) ? ' ' : '';
    return delimiter + pad + text + pad + delimiter;
  }

  function closedCodeBlock(text) {
    if (isCodeFenceOpenerText(text)) {
      const firstLineEnd = text.indexOf('\n');
      const opener = window.markdownVisionReader.readCodeFence(
        text.slice(0, firstLineEnd < 0 ? text.length : firstLineEnd));
      if (!opener) return null;
      const bodyStart = firstLineEnd < 0 ? text.length : firstLineEnd + 1;
      const lastLineEnd = text.endsWith('\n') ? text.length - 1 : text.length;
      const lastLineStart = lastLineEnd === 0 ? 0 : text.lastIndexOf('\n', lastLineEnd - 1) + 1;
      let markerEnd = lastLineStart;
      while (text.charCodeAt(markerEnd) === opener[1].charCodeAt(0)) markerEnd += 1;
      const markerWidth = markerEnd - lastLineStart;
      const lastLineContentEnd = text.charCodeAt(lastLineEnd - 1) === 13 ? lastLineEnd - 1 : lastLineEnd;
      let suffixEnd = markerEnd;
      while (suffixEnd < lastLineContentEnd
          && (text.charCodeAt(suffixEnd) === 32 || text.charCodeAt(suffixEnd) === 9)) suffixEnd += 1;
      const closer = lastLineStart >= bodyStart && markerWidth >= opener[1].length && suffixEnd === lastLineContentEnd;
      const bodyEnd = closer ? Math.max(bodyStart, lastLineStart - 1) : text.length;
      const openerLineEnding = firstLineEnd >= 0 && text.charCodeAt(firstLineEnd - 1) === 13 ? '\r\n' : '\n';
      const trailingLineEnding = closer
        ? text.endsWith('\r\n') ? '\r\n' : text.endsWith('\n') ? '\n' : text.endsWith('\r') ? '\r' : ''
        : '';
      return {
        opener,
        closer,
        closerLength: closer ? markerWidth : 0,
        closerSuffix: closer ? text.slice(markerEnd, suffixEnd) : '',
        openerInfo: opener[2].replace(/\r$/, ''),
        lineEnding: openerLineEnding,
        trailingLineEnding,
        bodyStart,
        bodyEnd,
        indented: false,
        get body() {
          let body = text.slice(bodyStart, bodyEnd);
          if (closer && body.endsWith('\r')) body = body.slice(0, -1);
          return body.includes('\r') ? body.replace(/\r\n?/g, '\n') : body;
        },
      };
    }
    let lineStart = 0;
    while (lineStart <= text.length) {
      const newline = text.indexOf('\n', lineStart);
      const lineEnd = newline < 0 ? text.length : newline;
      const width = codeIndentWidthAt(text, lineStart);
      let blank = true;
      for (let offset = lineStart; offset < lineEnd; offset += 1) {
        if (!whitespaceCodeUnit.test(text[offset])) { blank = false; break; }
      }
      if (!blank && !width) return null;
      if (newline < 0) break;
      lineStart = newline + 1;
    }
    const firstNewline = text.indexOf('\n');
    const lineEnding = firstNewline > 0 && text.charCodeAt(firstNewline - 1) === 13 ? '\r\n' : '\n';
    return { indented: true, lineEnding, get body() { return text.replace(/^(?:[^\S\n]*$| {4}|\t)/gm, ''); } };
  }

  function codeIndentWidth(line) {
    return line.startsWith('\t') ? 1 : line.startsWith('    ') ? 4 : 0;
  }

  function firstLine(text) {
    const newline = text.indexOf('\n');
    return newline < 0 ? text : text.slice(0, newline);
  }

  function codeIndentWidthAt(text, offset) {
    if (text.charCodeAt(offset) === 9) return 1;
    return text.charCodeAt(offset) === 32 && text.charCodeAt(offset + 1) === 32
      && text.charCodeAt(offset + 2) === 32 && text.charCodeAt(offset + 3) === 32 ? 4 : 0;
  }

  function indentedLineMatches(text, sourceStart, sourceEnd, body, bodyStart, bodyEnd) {
    let sourceContentEnd = sourceEnd;
    if (sourceContentEnd > sourceStart && text.charCodeAt(sourceContentEnd - 1) === 13) sourceContentEnd -= 1;
    const width = codeIndentWidthAt(text, sourceStart);
    let blank = true;
    for (let offset = sourceStart; offset < sourceContentEnd; offset += 1) {
      if (!whitespaceCodeUnit.test(text[offset])) { blank = false; break; }
    }
    const contentStart = blank ? sourceContentEnd : Math.min(sourceStart + width, sourceContentEnd);
    if (sourceContentEnd - contentStart !== bodyEnd - bodyStart) return false;
    for (let sourceOffset = contentStart, bodyOffset = bodyStart;
      sourceOffset < sourceContentEnd; sourceOffset += 1, bodyOffset += 1) {
      if (text.charCodeAt(sourceOffset) !== body.charCodeAt(bodyOffset)) return false;
    }
    return true;
  }

  function indentedCodeBodyMatches(text, body) {
    let sourceStart = 0;
    let bodyStart = 0;
    while (sourceStart <= text.length) {
      const sourceNewline = text.indexOf('\n', sourceStart);
      const sourceEnd = sourceNewline < 0 ? text.length : sourceNewline;
      const bodyNewline = body.indexOf('\n', bodyStart);
      const bodyEnd = bodyNewline < 0 ? body.length : bodyNewline;
      if (!indentedLineMatches(text, sourceStart, sourceEnd, body, bodyStart, bodyEnd)) return false;
      if ((sourceNewline < 0) !== (bodyNewline < 0)) return false;
      if (sourceNewline < 0) return true;
      sourceStart = sourceNewline + 1;
      bodyStart = bodyNewline + 1;
    }
    return false;
  }

  function defaultCodeIndent(text) {
    for (let start = 0; start <= text.length;) {
      const width = codeIndentWidthAt(text, start);
      if (width) return text.slice(start, start + width);
      const newline = text.indexOf('\n', start);
      if (newline < 0) break;
      start = newline + 1;
    }
    return '    ';
  }

  function reindentCodeLines(body, original, originalStart, originalEnd, defaultIndent, lineEnding, hasSuffix) {
    if (hasSuffix && !body) return '';
    let output = '';
    const bodyEnd = hasSuffix && body.endsWith('\n') ? body.length - 1 : body.length;
    const trailingSeparator = hasSuffix && body.length > bodyEnd;
    let bodyStart = 0;
    let originalLineStart = originalStart;
    while (bodyStart <= bodyEnd) {
      const nextNewline = body.indexOf('\n', bodyStart);
      const bodyNewline = nextNewline >= 0 && nextNewline < bodyEnd ? nextNewline : -1;
      const lineEnd = bodyNewline < 0 ? bodyEnd : bodyNewline;
      let indent = defaultIndent;
      if (originalLineStart < originalEnd) {
        const originalNewline = original.indexOf('\n', originalLineStart);
        const width = codeIndentWidthAt(original, originalLineStart);
        if (width) indent = original.slice(originalLineStart, originalLineStart + width);
        originalLineStart = originalNewline >= 0 && originalNewline < originalEnd ? originalNewline + 1 : originalEnd;
      }
      output += indent + body.slice(bodyStart, lineEnd);
      if (bodyNewline < 0) break;
      output += lineEnding;
      bodyStart = bodyNewline + 1;
    }
    if (trailingSeparator) output += lineEnding;
    return output;
  }

  function updateIndentedCodeBody(text, body, code) {
    let prefixSourceEnd = 0;
    let prefixBodyEnd = 0;
    let sourceStart = 0;
    let bodyStart = 0;
    while (sourceStart <= text.length && bodyStart <= body.length) {
      const sourceNewline = text.indexOf('\n', sourceStart);
      const sourceEnd = sourceNewline < 0 ? text.length : sourceNewline;
      const bodyNewline = body.indexOf('\n', bodyStart);
      const bodyEnd = bodyNewline < 0 ? body.length : bodyNewline;
      if ((sourceNewline < 0) !== (bodyNewline < 0)
          || !indentedLineMatches(text, sourceStart, sourceEnd, body, bodyStart, bodyEnd)) break;
      prefixSourceEnd = sourceNewline < 0 ? sourceEnd : sourceNewline + 1;
      prefixBodyEnd = bodyNewline < 0 ? bodyEnd : bodyNewline + 1;
      if (sourceNewline < 0) break;
      sourceStart = sourceNewline + 1;
      bodyStart = bodyNewline + 1;
    }

    let suffixSourceStart = text.length;
    let suffixBodyStart = body.length;
    let sourceEnd = text.length;
    let bodyEnd = body.length;
    let hasSuffix = false;
    while (sourceEnd >= prefixSourceEnd && bodyEnd >= prefixBodyEnd) {
      const previousSourceStart = text.lastIndexOf('\n', sourceEnd - 1) + 1;
      const previousBodyStart = body.lastIndexOf('\n', bodyEnd - 1) + 1;
      if (previousSourceStart < prefixSourceEnd || previousBodyStart < prefixBodyEnd) break;
      if (!indentedLineMatches(text, previousSourceStart, sourceEnd, body, previousBodyStart, bodyEnd)) break;
      suffixSourceStart = previousSourceStart;
      suffixBodyStart = previousBodyStart;
      hasSuffix = true;
      if (previousSourceStart === prefixSourceEnd || previousBodyStart === prefixBodyEnd) break;
      sourceEnd = previousSourceStart - 1;
      bodyEnd = previousBodyStart - 1;
    }

    const defaultIndent = defaultCodeIndent(text);
    const middle = body.slice(prefixBodyEnd, suffixBodyStart);
    const replacement = reindentCodeLines(middle, text, prefixSourceEnd, suffixSourceStart,
      defaultIndent, code.lineEnding, hasSuffix);
    return text.slice(0, prefixSourceEnd) + replacement + text.slice(suffixSourceStart);
  }

  function isCodeFenceOpenerText(text) {
    const marker = text.charCodeAt(0);
    if (marker !== 96 && marker !== 126) return false;
    let end = 0;
    while (text.charCodeAt(end) === marker) end += 1;
    if (end < 3) return false;
    if (marker === 126) return true;
    const lineEnd = text.indexOf('\n');
    const backtickInInfo = text.indexOf('\x60', end);
    return backtickInInfo < 0 || (lineEnd >= 0 && backtickInInfo >= lineEnd);
  }

  function newlineCountBefore(text, offset) {
    let count = 0;
    let position = 0;
    while (position < offset) {
      const newline = text.indexOf('\n', position);
      if (newline < 0 || newline >= offset) break;
      count += 1;
      position = newline + 1;
    }
    return count;
  }

  function lineStartAt(text, lineIndex) {
    let start = 0;
    for (let line = 0; line < lineIndex; line += 1) {
      const newline = text.indexOf('\n', start);
      if (newline < 0) return -1;
      start = newline + 1;
    }
    return start;
  }

  function normalizedCodeBodyMatches(text, code, body) {
    let sourceOffset = code.bodyStart;
    let bodyOffset = 0;
    let sourceEnd = code.bodyEnd;
    if (code.closer && text.charCodeAt(sourceEnd - 1) === 13) sourceEnd -= 1;
    while (sourceOffset < sourceEnd) {
      let character = text[sourceOffset++];
      if (character === '\r') {
        if (text.charCodeAt(sourceOffset) === 10) sourceOffset += 1;
        character = '\n';
      }
      if (body[bodyOffset++] !== character) return false;
    }
    return bodyOffset === body.length;
  }

  // The editor of a block that runs to the end of the document does not show
  // its last line break.
  function editedCodeBlock(text, body) {
    const code = closedCodeBlock(text);
    const open = code && !code.closer && !code.indented && /\n$/.test(text) && !/\n$/.test(body);
    return updateCodeBody(text, open ? body + '\n' : body);
  }

  function updateCodeBody(text, body) {
    const code = closedCodeBlock(text);
    if (!code || (code.indented
      ? indentedCodeBodyMatches(text, body)
      : normalizedCodeBodyMatches(text, code, body))) return text;
    if (code.indented) return updateIndentedCodeBody(text, body, code);
    const { opener, closer } = code;
    const marker = opener[1][0];
    const normalizedBody = body.includes('\r') ? body.replace(/\r\n?/g, '\n') : body;
    let width = opener[1].length;
    for (let lineStart = 0; lineStart <= normalizedBody.length;) {
      const newline = normalizedBody.indexOf('\n', lineStart);
      const lineEnd = newline < 0 ? normalizedBody.length : newline;
      let runEnd = lineStart;
      while (normalizedBody.charCodeAt(runEnd) === marker.charCodeAt(0)) runEnd += 1;
      let suffixEnd = runEnd;
      while (suffixEnd < lineEnd && (normalizedBody.charCodeAt(suffixEnd) === 32 || normalizedBody.charCodeAt(suffixEnd) === 9)) suffixEnd += 1;
      if (runEnd > lineStart && suffixEnd === lineEnd) width = Math.max(width, runEnd - lineStart + 1);
      if (newline < 0) break;
      lineStart = newline + 1;
    }
    const opening = marker.repeat(width) + code.openerInfo;
    const encodedBody = code.lineEnding === '\n' ? normalizedBody : normalizedBody.replace(/\n/g, code.lineEnding);
    if (!closer) return opening + code.lineEnding + encodedBody;
    const closingWidth = Math.max(width, code.closerLength);
    return opening + code.lineEnding + encodedBody + code.lineEnding + marker.repeat(closingWidth)
      + code.closerSuffix + code.trailingLineEnding;
  }

  const codeMirrors = new WeakMap();
  const standaloneJsonMirror = $('#standaloneJsonColors');
  let standaloneJsonColorsSource = null;
  // The color layer holds the text as one piece and colors only what is on
  // screen: building colored elements for the whole text took over a second
  // for each key typed in a 400 KB file.
  const jsonColorKinds = ['key', 'string', 'number', 'literal', 'comment'];
  let jsonColorFrame = 0;

  function scrollStandaloneJsonColors() {
    standaloneJsonMirror.scrollTop = source.scrollTop;
    standaloneJsonMirror.scrollLeft = source.scrollLeft;
  }

  function updateStandaloneJsonColors() {
    if (!active || !/\.json$/i.test(fileName)) return;
    layOutStandaloneJsonColors();
    scrollStandaloneJsonColors();
    paintStandaloneJsonColors();
  }

  function layOutStandaloneJsonColors() {
    const width = `${source.clientWidth}px`;
    if (standaloneJsonMirror.style.width !== width) standaloneJsonMirror.style.width = width;
    const value = source.value;
    if (value !== standaloneJsonColorsSource) {
      standaloneJsonColorsSource = value;
      setStandaloneJsonText(value.endsWith('\n') ? value + ' ' : value);
    }
  }

  // The color layer already has the text box's text laid out: a second layout
  // to measure it takes a tenth of a second for a large part of a file.
  function standaloneJsonLayout() {
    const text = standaloneJsonMirror.firstChild;
    if (!active || !(text instanceof Text) || !standaloneJsonMirror.getClientRects().length) return null;
    layOutStandaloneJsonColors();
    const box = standaloneJsonMirror.getBoundingClientRect();
    return { text: standaloneJsonMirror.firstChild, origin: { top: box.top - standaloneJsonMirror.scrollTop,
      left: box.left - standaloneJsonMirror.scrollLeft } };
  }

  // Changes only the edited span, so the layout of the rest is kept.
  function setStandaloneJsonText(text) {
    const node = standaloneJsonMirror.firstChild;
    if (!(node instanceof Text) || node.nextSibling) {
      standaloneJsonMirror.textContent = text;
      return;
    }
    const before = node.data;
    const shorter = Math.min(before.length, text.length);
    let start = 0;
    while (start < shorter && before.charCodeAt(start) === text.charCodeAt(start)) start += 1;
    let tail = 0;
    while (tail < shorter - start
        && before.charCodeAt(before.length - 1 - tail) === text.charCodeAt(text.length - 1 - tail)) tail += 1;
    if (start + tail < Math.max(before.length, text.length)) {
      node.replaceData(start, before.length - start - tail, text.slice(start, text.length - tail));
    }
  }

  // The part of a laid-out text whose lines show between two heights on
  // screen: lines run downward, so few characters are measured.
  function textBetween(node, top, bottom) {
    const range = document.createRange();
    const firstWhere = (test) => {
      let low = 0;
      let high = node.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        range.setStart(node, middle);
        range.setEnd(node, middle + 1);
        if (test(range.getBoundingClientRect())) high = middle;
        else low = middle + 1;
      }
      return low;
    };
    return { from: firstWhere((rect) => rect.bottom > top), to: firstWhere((rect) => rect.top >= bottom) };
  }

  function clearStandaloneJsonColors() {
    for (const kind of jsonColorKinds) CSS.highlights?.delete(`json-source-${kind}`);
  }

  function paintStandaloneJsonColors() {
    if (!window.CSS?.highlights || typeof Highlight !== 'function') return;
    const node = standaloneJsonMirror.firstChild;
    if (standaloneJsonMirror.hidden || !(node instanceof Text)) { clearStandaloneJsonColors(); return; }
    const box = standaloneJsonMirror.getBoundingClientRect();
    const { from, to } = textBetween(node, box.top, box.bottom);
    const found = Object.fromEntries(jsonColorKinds.map((kind) => [kind, []]));
    window.MarkdownVisionJson.colorSpans(node.data, from, to, (start, end, kind) => {
      found[kind].push(new StaticRange({ startContainer: node, startOffset: Math.max(start, from),
        endContainer: node, endOffset: Math.min(end, to) }));
    }, pagedEditor?.start > 0); // A window may start partway along a line, inside a string.
    for (const kind of jsonColorKinds) CSS.highlights.set(`json-source-${kind}`, new Highlight(...found[kind]));
  }

  function scheduleStandaloneJsonPaint() {
    if (jsonColorFrame) return;
    jsonColorFrame = requestAnimationFrame(() => {
      jsonColorFrame = 0;
      paintStandaloneJsonColors();
      if (jsonField === source) paintJsonIssues(source, jsonState(source).result?.issues);
    });
  }
  source.addEventListener('scroll', () => {
    if (!standaloneJsonMirror.hidden) {
      scrollStandaloneJsonColors();
      scheduleStandaloneJsonPaint();
    }
    schedulePagedScrollRepage();
    scheduleDocumentScroll();
  }, { passive: true });
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => { updateStandaloneJsonColors(); scheduleDocumentScroll(); }).observe(source);
  }

  const codeColorTimers = new WeakMap();
  // Coloring a long block takes long enough to delay typing: it shows plain
  // while it changes and is colored after a pause.
  function updateCodeColors(field) {
    clearTimeout(codeColorTimers.get(field));
    if (field.value.length <= 16000) {
      paintCodeColors(field);
      return;
    }
    field.parentElement?.classList.remove('has-code-colors');
    codeColorTimers.set(field, setTimeout(() => { if (field.isConnected) paintCodeColors(field); }, 400));
  }

  function paintCodeColors(field) {
    const wrapper = field.parentElement;
    const info = field.dataset.codeLanguage;
    if (!wrapper || field.classList.contains('code-composing')) return;
    window.markdownVisionReader.fitBoxDrawing(field.closest('pre'), field.value);
    window.markdownVisionReader.refreshCodeLanguageLabel(field);
    const highlighted = window.markdownVisionReader.highlightCode(field.value, info);
    let mirror = codeMirrors.get(field);
    const largeTree = highlighted === null && window.markdownVisionCode.isLargeTree(field.value, info);
    if (highlighted === null && !largeTree) {
      wrapper.classList.remove('has-code-colors');
      if (mirror) mirror.replaceChildren();
      return;
    }
    if (!mirror) {
      const host = wrapper.querySelector('.code-color-mirror');
      // Keep painted text out of the Visual editor's HTML snapshots and search offsets.
      mirror = document.createElement('span');
      host.attachShadow({ mode: 'open' }).append(mirror);
      codeMirrors.set(field, mirror);
      field.addEventListener('scroll', () => scrollCodeColors(field, mirror), { passive: true });
    }
    if (largeTree) {
      mirror.textContent = field.value;
      window.markdownVisionReader.colorLargeTree(mirror);
    } else {
      mirror.innerHTML = highlighted;
      for (const token of mirror.querySelectorAll('span[class]')) token.setAttribute('part', token.className);
    }
    wrapper.classList.add('has-code-colors');
    scrollCodeColors(field, mirror);
  }

  function scrollCodeColors(field, mirror) {
    mirror.style.display = 'block';
    mirror.style.transform = `translate(${-field.scrollLeft}px, ${-field.scrollTop}px)`;
  }

  function resizeCodeEditor(field) {
    const value = field.value;
    const sample = value.length > codeEditorRowScanChars ? value.slice(0, codeEditorRowScanChars) : value;
    let rows = 1;
    let position = 0;
    while (rows < codeEditorMaxRows) {
      const newline = sample.indexOf('\n', position);
      if (newline < 0) break;
      rows += 1;
      position = newline + 1;
    }
    if (value.length > sample.length) rows = Math.max(rows, 8);
    field.rows = rows;
    const widthMirror = field.parentElement.querySelector('.code-width-mirror');
    if (widthMirror) {
      // Keep measurement text out of editable snapshots and search offsets.
      const content = widthMirror.shadowRoot ?? widthMirror.attachShadow({ mode: 'open' });
      content.textContent = field.value;
    }
    updateCodeColors(field);
  }

  function jsonIndentUnit(text) {
    const sample = text.length > jsonIndentSampleChars ? text.slice(0, jsonIndentSampleChars) : text;
    let width = 0;
    for (const match of sample.matchAll(/(?:^|\n)([ \t]+)\S/g)) {
      const indent = match[1];
      if (indent.startsWith('\t')) return '\t';
      const current = indent.length;
      let left = width || current;
      let right = current;
      while (right) [left, right] = [right, left % right];
      width = left;
    }
    return width ? ' '.repeat(Math.min(width, 8)) : '  ';
  }

  function insertJsonNewline(field) {
    if (field === source && putBackEditorText()) return;
    if (field === source) standInForSelection();
    const { value, selectionStart: start, selectionEnd: end } = field;
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    const before = value.slice(lineStart, start);
    const after = value.slice(end);
    const base = before.match(/^[ \t]*/)[0];
    let inString = false;
    let escaped = false;
    for (let index = 0; index < start; index += 1) {
      const char = value[index];
      if (inString && escaped) escaped = false;
      else if (inString && char === '\\') escaped = true;
      else if (char === '"') inString = !inString;
    }
    const opening = !inString && /[\[{][ \t]*$/.test(before);
    const closer = opening && /^[ \t]*[\]}]/.test(after);
    const indentation = base + (opening ? jsonIndentUnit(value) : '');
    const insertion = '\n' + indentation + (closer ? '\n' + base : '');
    const replacedEnd = closer ? end + after.match(/^[ \t]*/)[0].length : end;
    field.setRangeText(insertion, start, replacedEnd, 'end');
    const caret = start + 1 + indentation.length;
    field.setSelectionRange(caret, caret);
    field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertLineBreak' }));
  }

  // Checks JSON, and with indent formats it, in pieces of any size: see
  // json-stream.js. The result has issues with line and column, and formatted
  // text only for JSON without syntax errors.
  function analyzeJson(text, indent = '', selection = []) {
    return window.MarkdownVisionJson.analyze(text, indent, selection);
  }

  // A long JSON file is checked and formatted from the document itself, in
  // pieces of this size, when the editor holds only a window of it.
  const wholeJsonReadChars = 1024 * 1024;
  let wholeJsonCheck = null;

  function jsonLocation(value, offset) {
    offset = Math.max(0, Math.min(value.length, offset));
    let line = 1;
    let lineStart = 0;
    for (let index = 0; index < offset; index += 1) {
      if (value.charCodeAt(index) !== 10) continue;
      line += 1;
      lineStart = index + 1;
    }
    return { line, column: offset - lineStart + 1 };
  }

  // Marks the issues on screen: text that is not JSON has thousands of others.
  function paintJsonIssues(field, issues = []) {
    jsonErrorOverlay.replaceChildren();
    if (!field?.isConnected || field !== jsonField || !issues.length) return;
    // text is laid out as in the field, this far from where the field shows it.
    const draw = (text, across, down) => {
      const bounds = field.getBoundingClientRect();
      const clip = (field === source ? source : preview).getBoundingClientRect();
      const range = document.createRange();
      const { from, to } = textBetween(text, Math.max(bounds.top, clip.top) - down, Math.min(bounds.bottom, clip.bottom) - down);
      for (const issue of issues) {
        if (issue.end < from) continue;
        if (issue.start > to) break;
        const start = Math.max(issue.start, from);
        range.setStart(text, Math.min(start, text.length));
        range.setEnd(text, Math.min(Math.max(start, Math.min(issue.end, to)), text.length));
        const rects = [...range.getClientRects()];
        if (!rects.length) rects.push(range.getBoundingClientRect());
        for (const rect of rects) {
          const left = Math.max(bounds.left, clip.left, rect.left + across);
          const top = Math.max(bounds.top, clip.top, rect.top + down);
          const right = Math.min(bounds.right, clip.right, rect.right + across);
          const bottom = Math.min(bounds.bottom, clip.bottom, rect.bottom + down);
          if (right < left || bottom <= top) continue;
          const mark = document.createElement('span');
          mark.className = issue.kind === 'duplicate' ? 'json-duplicate-issue' : 'json-syntax-issue';
          Object.assign(mark.style, {
            left: left + 'px', top: top + 'px', width: Math.max(3, right - left) + 'px', height: bottom - top + 'px'
          });
          jsonErrorOverlay.append(mark);
        }
      }
    };
    withTextareaLayout(field, (text, origin) => {
      const bounds = field.getBoundingClientRect();
      draw(text, bounds.left - origin.left - field.scrollLeft, bounds.top - origin.top - field.scrollTop);
    });
  }

  function jsonState(field) {
    let state = jsonStates.get(field);
    if (!state) {
      state = { result: null, issueIndex: 0, timer: null, toolbar: null, status: null, jump: null, format: null };
      jsonStates.set(field, state);
    }
    return state;
  }

  function createJsonTools(field, frame) {
    const state = jsonState(field);
    let toolbar = frame.querySelector('.json-tools');
    if (!toolbar) {
      toolbar = document.createElement('span');
      toolbar.className = 'json-tools';
      toolbar.contentEditable = 'false';
      const status = document.createElement('span');
      status.setAttribute('role', 'status');
      status.tabIndex = -1;
      const jump = document.createElement('button');
      jump.type = 'button';
      const format = document.createElement('button');
      format.type = 'button';
      toolbar.append(status, jump, format);
      frame.append(toolbar);
    }
    const status = toolbar.querySelector('[role="status"]');
    const [jump, format] = toolbar.querySelectorAll('button');
    if (!status || !jump || !format) throw new Error('JSON controls are incomplete.');
    jump.textContent = interfaceText('Go to JSON issue');
    setInterfaceLanguage(jump);
    format.textContent = interfaceText('Format JSON');
    setInterfaceLanguage(format);
    if (state.toolbar === toolbar) return state;
    Object.assign(state, { toolbar, status, jump, format });
    jump.addEventListener('click', () => jumpToJsonIssue(field));
    format.addEventListener('click', () => formatJsonField(field));
    return state;
  }

  // The editor holds only a window of a long file: checking or formatting
  // that part would report the whole file wrong, so the file is read whole.
  function jsonFieldIsPartial(field) {
    return field === source && pagedEditor !== null && (pagedEditor.start > 0 || pagedEditor.end < pagedEditor.length);
  }

  // Checks the whole document behind a partial window, in the background.
  // An edit starts the check again; showJsonResult shows it when it ends.
  function startWholeJsonCheck(editor) {
    const revision = editor.store.revision;
    if (wholeJsonCheck?.editor === editor && wholeJsonCheck.revision === revision) return wholeJsonCheck;
    const run = { editor, revision, result: null };
    wholeJsonCheck = run;
    void (async () => {
      const length = editor.store.length;
      const analyzer = new window.MarkdownVisionJson.JsonAnalyzer();
      const current = () => wholeJsonCheck === run && editor === pagedEditor && editor.store.revision === revision;
      try {
        for (let offset = 0; offset < length; offset += wholeJsonReadChars) {
          const end = Math.min(length, offset + wholeJsonReadChars);
          const text = await editor.store.readTextRange(offset, end, { revision, maxChars: end - offset });
          if (!current()) return;
          analyzer.push(text);
          await new Promise((resolve) => setTimeout(resolve, 0));
          if (!current()) return;
        }
        run.result = analyzer.finish(length);
      } catch (error) {
        if (!current()) return;
        console.error('Could not check the JSON document:', error);
        if (error instanceof RangeError) {
          // Longer than the engine can hold: checking again would end the same.
          run.result = { limited: true, issues: [] };
          if (jsonField === source) showJsonResult(source);
          return;
        }
        // The next change or window move tries again.
        wholeJsonCheck = null;
        return;
      }
      if (current() && jsonField === source) showJsonResult(source);
    })();
    return run;
  }

  // The issues of a whole-document result that fall in the editor's window,
  // in the window's offsets.
  function windowJsonIssues(issues) {
    const editor = pagedEditor;
    return issues.filter((issue) => issue.end >= editor.start && issue.start <= editor.end)
      .map((issue) => ({ ...issue, start: Math.max(0, issue.start - editor.start),
        end: Math.min(editor.end, issue.end) - editor.start }));
  }

  function showJsonResult(field) {
    const state = jsonState(field);
    let documentIssues = null;
    if (jsonFieldIsPartial(field)) {
      // Typing still to be stored would be missed: ask again once it is.
      const run = pagedInputPending ? null : startWholeJsonCheck(pagedEditor);
      if (!run) setTimeout(() => { if (jsonField === field) showJsonResult(field); }, 220);
      if (!run?.result) {
        state.result = { checking: true, issues: [] };
        if (state.status.textContent !== interfaceText('Checking JSON…')) state.status.textContent = interfaceText('Checking JSON…');
        setInterfaceLanguage(state.status);
        state.status.dataset.state = 'warning';
        state.jump.disabled = true;
        state.format.disabled = true;
        if (jsonField === field) paintJsonIssues(field, []);
        return;
      }
      documentIssues = run.result.issues;
      state.result = { ...run.result, issues: windowJsonIssues(documentIssues), documentIssues };
    } else state.result = analyzeJson(field.value);
    const { error, duplicate, limited, issues = [] } = state.result;
    const allIssues = documentIssues || issues;
    if (state.issueIndex >= allIssues.length) state.issueIndex = 0;
    const currentIssue = allIssues[state.issueIndex];
    const location = !currentIssue ? {} : documentIssues ? { line: currentIssue.line, column: currentIssue.column }
      : jsonLocation(field.value, currentIssue.start);
    const message = limited ? interfaceText('JSON block is too large to check.')
      : currentIssue?.kind === 'duplicate' ? interfaceText('Duplicate JSON key at line {line}, column {column}.', location)
      : currentIssue ? interfaceText('Invalid JSON at line {line}, column {column}.', location)
      : interfaceText('Valid JSON');
    if (state.status.textContent !== message) state.status.textContent = message;
    setInterfaceLanguage(state.status);
    state.status.dataset.state = error !== undefined ? 'error' : duplicate !== undefined || limited ? 'warning' : 'valid';
    state.jump.disabled = allIssues.length === 0;
    state.format.disabled = limited || error !== undefined;
    if (jsonField === field) paintJsonIssues(field, issues);
  }

  function selectJsonField(field) {
    const next = field === source && /\.json$/i.test(fileName) ? field : field?.matches('.visual-code-editor[data-json]') && preview.contains(field) ? field : null;
    if (jsonField && jsonField !== next) jsonErrorOverlay.replaceChildren();
    if (next && next !== jsonField) jsonState(next).issueIndex = 0;
    jsonField = next;
    if (jsonField) {
      showJsonResult(jsonField);
    } else jsonErrorOverlay.replaceChildren();
  }

  function selectVisibleJsonField() {
    if (!active || !preview.isContentEditable) return;
    const focused = document.activeElement;
    if (preview.contains(focused) && focused.matches('.visual-code-editor')) return;
    const viewport = preview.getBoundingClientRect();
    let selected = null;
    let greatestArea = 0;
    for (const field of preview.querySelectorAll('.visual-code-editor[data-json]')) {
      const bounds = field.getBoundingClientRect();
      const width = Math.max(0, Math.min(bounds.right, viewport.right) - Math.max(bounds.left, viewport.left));
      const height = Math.max(0, Math.min(bounds.bottom, viewport.bottom) - Math.max(bounds.top, viewport.top));
      const area = width * height;
      if (area > greatestArea) {
        selected = field;
        greatestArea = area;
      }
    }
    if (selected !== jsonField) selectJsonField(selected);
  }

  preview.addEventListener('scroll', () => {
    selectVisibleJsonField();
    paintJsonIssues(jsonField, jsonField ? jsonState(jsonField).result?.issues : []);
  }, { passive: true });
  window.addEventListener('resize', () => {
    paintJsonIssues(jsonField, jsonField ? jsonState(jsonField).result?.issues : []);
  });
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => {
      if (jsonField) paintJsonIssues(jsonField, jsonState(jsonField).result?.issues);
    }).observe(preview);
  }

  function scheduleJsonValidation(field) {
    const state = jsonState(field);
    clearTimeout(state.timer);
    state.issueIndex = 0;
    if (field === jsonField) jsonErrorOverlay.replaceChildren();
    state.jump.disabled = true;
    state.format.disabled = true;
    state.timer = setTimeout(() => {
      if (preview.contains(field) || (field === source && /\.json$/i.test(fileName))) showJsonResult(field);
    }, 220);
  }

  async function jumpToJsonIssue(field) {
    if (!field || !(preview.contains(field) || (field === source && /\.json$/i.test(fileName)))) return;
    const state = jsonState(field);
    const documentIssues = state.result?.documentIssues;
    if (documentIssues) {
      if (!documentIssues.length) return;
      if (state.issueIndex >= documentIssues.length) state.issueIndex = 0;
      const target = documentIssues[state.issueIndex];
      const editor = pagedEditor;
      if (target.start < editor.start || target.end > editor.end) {
        if (!await openPagedWindowAt(target.start)) return;
      }
    }
    const issues = documentIssues ? windowJsonIssues(documentIssues) : state.result?.issues || [];
    if (!issues.length) return;
    if (state.issueIndex >= (documentIssues || issues).length) state.issueIndex = 0;
    const issue = documentIssues
      ? issues.find((item) => item.line === documentIssues[state.issueIndex].line
        && item.column === documentIssues[state.issueIndex].column) || issues[0]
      : issues[state.issueIndex];
    showJsonResult(field);
    field.focus({ preventScroll: true });
    const end = Math.min(Math.max(issue.start + 1, issue.end), field.value.length);
    field.setSelectionRange(issue.start, end);
    const rect = withTextareaLayout(field, (text, origin) => {
      const range = document.createRange();
      range.setStart(text, issue.start);
      range.setEnd(text, end);
      const bounds = range.getBoundingClientRect();
      return { top: bounds.top - origin.top, bottom: bounds.bottom - origin.top,
        left: bounds.left - origin.left, right: bounds.right - origin.left };
    });
    centerFieldMatch(field, { rects: [rect] });
    state.issueIndex = (state.issueIndex + 1) % (documentIssues || issues).length;
    scheduleCounterpart();
  }

  function formatJsonField(field) {
    if (!field || !(preview.contains(field) || (field === source && /\.json$/i.test(fileName)))) return;
    if (jsonFieldIsPartial(field)) { void formatWholeJsonDocument(); return; }
    const state = jsonState(field);
    if (field === source && putBackEditorText()) return;
    const unit = jsonIndentUnit(field.value);
    const direction = field.selectionDirection;
    let result;
    try {
      result = analyzeJson(field.value, unit, [field.selectionStart, field.selectionEnd]);
    } catch (error) {
      // The formatted text is longer than a string can be.
      if (!(error instanceof RangeError)) throw error;
      result = { limited: true };
    }
    if (result.limited) {
      state.status.textContent = interfaceText('JSON block is too large to format.');
      setInterfaceLanguage(state.status);
      state.status.dataset.state = 'warning';
      return;
    }
    if (result.formatted === undefined) return;
    field.focus({ preventScroll: true });
    if (result.formatted === field.value) return;
    field.value = result.formatted;
    field.setSelectionRange(...result.selection, direction);
    field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText' }));
  }

  // Formats a JSON document the editor holds only part of: one pass checks it
  // and counts the formatted text, the next streams that text over the
  // document as one edit, which Undo reverts.
  async function formatWholeJsonDocument() {
    await storePendingEdits();
    const editor = pagedEditor;
    if (!editor || pagedFormatController || pagedInputPending || saving) return;
    const controller = new AbortController();
    pagedFormatController = controller;
    pagedInputPending = true;
    source.readOnly = true;
    updateDirty();
    updateTools();
    const revision = editor.revision;
    const length = editor.length;
    const unit = jsonIndentUnit(source.value);
    const caret = editor.start + (source.selectionDirection === 'backward' ? source.selectionStart : source.selectionEnd);
    let release;
    let formattedCaret = null;
    try {
      release = await editor.store.retainRevision(revision);
      const read = async function* () {
        for (let offset = 0; offset < length; offset += wholeJsonReadChars) {
          controller.signal.throwIfAborted();
          const end = Math.min(length, offset + wholeJsonReadChars);
          yield await editor.store.readTextRange(offset, end, { revision, maxChars: end - offset, signal: controller.signal });
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      };
      const counter = new window.MarkdownVisionJson.JsonAnalyzer({ indent: unit, selection: [caret] });
      for await (const text of read()) counter.push(text);
      const counted = counter.finish(length);
      if (counted.error !== undefined || editor !== pagedEditor || editor.revision !== revision) return;
      formattedCaret = counted.selection[0];
      const chunks = async function* () {
        let pieces = [];
        let held = 0;
        const writer = new window.MarkdownVisionJson.JsonAnalyzer({ indent: unit,
          onPiece: (piece) => { pieces.push(piece); held += piece.length; } });
        for await (const text of read()) {
          writer.push(text);
          if (held >= wholeJsonReadChars) { yield pieces.join(''); pieces = []; held = 0; }
        }
        writer.finish(length);
        if (held) yield pieces.join('');
      };
      await editor.replaceSourceRangeFromChunks(0, length, chunks(), counted.formattedLength,
        { signal: controller.signal, baseRevision: revision });
      if (editor !== pagedEditor) return;
      const state = await editor.open(Math.min(formattedCaret, editor.length));
      if (editor !== pagedEditor) return;
      showEditorText(state);
      source.setSelectionRange(state.selectionStart, state.selectionEnd, 'none');
      updateStandaloneJsonColors();
      sourceRevision += 1;
      updateDirty(true);
    } catch (error) {
      if (editor !== pagedEditor || ['AbortError', 'StaleEditError'].includes(error?.name)) return;
      console.error('Could not format the JSON document:', error);
      pagedInputError = true;
      saveError.textContent = interfaceText('Could not save the draft. Your edits are still open.');
      saveError.hidden = false;
    } finally {
      release?.();
      if (pagedFormatController === controller) pagedFormatController = null;
      if (editor === pagedEditor) {
        pagedInputPending = false;
        source.readOnly = pagedInputError;
        updateDirty();
        updateTools();
        updateCursor();
        if (/\.json$/i.test(fileName)) scheduleJsonValidation(source);
      }
    }
  }

  // Loads the editor's window around a document offset, with the caret there.
  async function openPagedWindowAt(offset) {
    const editor = pagedEditor;
    if (!editor) return false;
    const sequence = ++pagedRepageSequence;
    const isCurrent = () => sequence === pagedRepageSequence && editor === pagedEditor && active;
    try {
      await editor.drain();
      const state = await editor.open(offset, { isCurrent });
      if (!isCurrent()) return false;
      showEditorText(state);
      source.setSelectionRange(state.selectionStart, state.selectionEnd, 'none');
      updateStandaloneJsonColors();
      sourceRevision += 1;
      visualSectionIndex = null;
      updateCursor();
      return true;
    } catch {
      return false;
    }
  }

  function visualCodeText(block) {
    const editor = block.querySelector('.visual-code-editor');
    if (editor) return editor.value;
    // Chromium uses line-break elements when code is edited, and text newlines when it is loaded.
    const code = block.querySelector(':scope > code') || block;
    const text = code.querySelector('br,div') ? code.innerText : code.textContent;
    return block.dataset.codeTerminalNewline === 'true' ? text.replace(/\n$/, '') : text;
  }

  const visualRegions = window.MarkdownVisionVisualRegions;
  const cellEmphasis = 'strong,b,em,i,s,del,strike,mark,ins,u,sub,sup,code';
  const tableInlineCommands = ['bold', 'italic', 'strike', 'highlight', 'underline', 'subscript', 'superscript', 'code'];

  function supportedImageCellNode(node) {
    if (node.nodeType === Node.TEXT_NODE) return true;
    if (node.nodeType !== Node.ELEMENT_NODE) return false;
    const allowedAttributes = {
      A: new Set(['href']),
      IMG: new Set(['alt', 'src']),
      BR: new Set(), B: new Set(), STRONG: new Set(), I: new Set(), EM: new Set(),
      S: new Set(), DEL: new Set(), STRIKE: new Set(), MARK: new Set(), INS: new Set(), U: new Set(), SUB: new Set(), SUP: new Set(), CODE: new Set()
    }[node.tagName];
    if (!allowedAttributes || [...node.attributes].some(({ name }) => !allowedAttributes.has(name.toLowerCase()))) return false;
    if ((node.tagName === 'A' && !node.hasAttribute('href')) || (node.tagName === 'IMG' && !node.hasAttribute('src'))) return false;
    return [...node.childNodes].every(supportedImageCellNode);
  }

  function cellMarkup(field) {
    return field.querySelector(`${cellEmphasis},img,a`) ? field.innerHTML
      : !field.textContent ? '' : field.innerText.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
  }

  function serializeInlineTableCell(field) {
    const markdownEscape = (text) => text.replace(/[\\\x60*_\[\]<>!&#~|]/g, '\\$&');
    const htmlAttribute = (text) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const serialize = (node, html) => {
      if (node.nodeType === Node.TEXT_NODE) {
        return node.data.replace(/\u00a0/g, ' ').replace(/[\\\x60*_[\]<>!&#~|]/g, '\\$&').replace(/\r?\n/g, '<br>');
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return '';
      if (node.tagName === 'BR') return '<br>';
      if (node.tagName === 'IMG') {
        const alt = node.alt || '';
        const url = window.markdownVisionReader.imageMarkdownUrl(node.getAttribute('src'));
        return html ? `<img alt="${htmlAttribute(alt)}" src="${htmlAttribute(url)}">`
          : `![${markdownEscape(alt)}](${url})`;
      }
      if (node.tagName === 'CODE') {
        const raw = node.innerText.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
        const escaped = htmlAttribute(raw).replace(/\|/g, '&#124;').replace(/\n/g, '<br>');
        if (html || raw.includes('\n')) return `<code>${escaped}</code>`;
        const length = Math.max(1, longestBacktickRun(raw) + 1);
        const delimiter = '\x60'.repeat(length);
        const padding = (/^\x60|\x60$/.test(raw) || (raw.startsWith(' ') && raw.endsWith(' ') && raw.trim())) ? ' ' : '';
        return delimiter + padding + raw.replace(/\|/g, '\\|') + padding + delimiter;
      }
      const value = Array.from(node.childNodes, (child) => serialize(child, html)).join('');
      if (node.tagName === 'A') {
        const url = node.getAttribute('href') || '';
        return html ? `<a href="${htmlAttribute(url)}">${value}</a>` : `[${value}](${url})`;
      }
      const bold = node.matches('strong,b');
      if (bold || node.matches('em,i')) {
        if (!value) return '';
        const tag = bold ? 'strong' : 'em';
        const delimiter = bold ? '**' : '*';
        return html ? `<${tag}>${value}</${tag}>` : delimiter + value + delimiter;
      }
      if (node.matches('s,del,strike')) return value ? (html ? `<del>${value}</del>` : '~~' + value + '~~') : '';
      if (node.matches('mark,ins,u,sub,sup')) {
        const tag = node.matches('u') ? 'ins' : node.tagName.toLowerCase();
        return value ? `<${tag}>${value}</${tag}>` : '';
      }
      return node !== field && node.matches('div,p') && node.previousSibling ? '<br>' + value : value;
    };
    const markdown = serialize(field, false);
    const html = serialize(field, true);
    // Adjacent or intraword emphasis can be ambiguous in Markdown. Check it with
    // the table parser before falling back to the equivalent inline HTML tags.
    const parsed = document.createElement('template');
    parsed.innerHTML = window.markdownVisionReader.render('| Header |\n| --- |\n| ' + markdown + ' |');
    const cell = parsed.content.querySelector('tbody td');
    return cell && serialize(cell, true) === html ? markdown : html;
  }

  function visualMarkdown(root, preserveWhitespace = false) {
    // A line break typed in Visual view (BR) is marked, apart from the line
    // wraps of the source, which a text node holds as they were.
    const typedBreak = '\uE000';
    const anyBreak = /[\n\uE000]/g;
    const escape = (text) => text.replace(/[\\<>\x60*_\[\]~|]/g, '\\$&');
    const inline = (node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.parentElement?.hasAttribute('data-code-exit-placeholder')
          ? node.data.replace(/^\u200b/, '') : node.data;
        return escape(text.replace(/\u00a0/g, ' '));
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return '';
      const value = Array.from(node.childNodes, inline).join('');
      const mark = (delimiter) => value.replace(/^(\s*)(.*?)(\s*)$/s, (_, before, text, after) =>
        text ? before + delimiter + text + delimiter + after : value);
      switch (node.tagName) {
        case 'B': case 'STRONG': return mark('**');
        case 'I': case 'EM': return mark('*');
        case 'DEL': case 'S': case 'STRIKE': return mark('~~');
        case 'CODE': return inlineCodeMarkdown(node.textContent);
        case 'BR': return typedBreak;
        case 'A': return referenceLinkMarkdown(node, value) ?? '[' + value + '](' + node.getAttribute('href') + ')';
        case 'IMG': return '![' + escape(node.alt) + '](' + window.markdownVisionReader.imageMarkdownUrl(node.getAttribute('src')) + ')';
        case 'SUP': return '<sup>' + value + '</sup>';
        case 'SUB': return '<sub>' + value + '</sub>';
        case 'INS': case 'U': return '<ins>' + value + '</ins>';
        case 'MARK': return '<mark>' + value + '</mark>';
        case 'SPAN': return node.classList.contains('markdown-spoiler')
          ? '<span class="markdown-spoiler">' + value + '</span>' : value;
        case 'VIDEO': return '<video controls src="' + escapeMediaAttribute(node.getAttribute('src') || '') + '"></video>';
        case 'IFRAME': return node.classList.contains('youtube-embed')
          ? '<span><iframe src="' + escapeMediaAttribute(node.getAttribute('src') || '') + '"></iframe></span>' : '';
        default: return value;
      }
    };
    const lines = (node) => {
      const text = Array.from(node.childNodes, inline).join('');
      // A break at the end only gives the caret a line to stand on.
      return preserveWhitespace ? text : text.replace(/[\s\uE000]+$/, '').trimStart();
    };
    const block = (node, original) => {
      const tag = node.tagName;
      if (/^H[1-6]$/.test(tag)) {
        // Splitting a heading can leave an empty one behind.
        const text = lines(node).replace(anyBreak, ' ');
        return text || original || preserveWhitespace ? '#'.repeat(Number(tag[1])) + ' ' + text : '';
      }
      if (tag === 'BLOCKQUOTE') return lines(node).split(anyBreak).map((line) => '> ' + line).join('\n');
      if (tag === 'PRE') return fenceCode(visualCodeText(node));
      if (tag === 'HR') return '---';
      if (tag === 'UL' || tag === 'OL') {
        const usedItems = new Set();
        return Array.from(node.children, (item, index) => {
          if (root === preview) item.title = listItemHint;
          const id = item.dataset.listItem;
          const existing = original?.listItems?.[id];
          const content = item.cloneNode(true);
          content.querySelectorAll('button[data-visual-edit]').forEach((control) => control.remove());
          const checkbox = content.querySelector(':scope > input[type="checkbox"], :scope > p > input[type="checkbox"]');
          let prefix = tag === 'OL' ? (index + 1) + '. ' : '- ';
          let trailing = '';
          if (existing && !usedItems.has(id)) {
            usedItems.add(id);
            if (content.innerHTML === existing.html) return existing.line;
            prefix = existing.prefix;
            trailing = existing.trailing;
          }
          const task = checkbox ? `[${checkbox.checked ? 'x' : ' '}] ` : '';
          checkbox?.remove();
          return prefix + task + lines(content).replace(anyBreak, ' ') + trailing;
        }).join('\n');
      }
      if (tag === 'TABLE') {
        const makeRow = (cells) => '| ' + cells.join(' | ') + ' |';
        const rows = Array.from(node.rows, (row) => Array.from(row.cells, (cell) => lines(cell).replace(anyBreak, ' ')));
        if (rows.length < 1) return '';
        const divider = Array.from(node.rows[0].cells, (cell) =>
          ({ center: ':---:', right: '---:' })[cell.style.textAlign] || '---');
        return [makeRow(rows[0]), makeRow(divider), ...rows.slice(1).map(makeRow)].join('\n');
      }
      if (node.hasAttribute('data-unfenced')) {
        // Shown with its spacing, so every line break in it is a real one.
        return protectParagraph(Array.from(node.childNodes, inline).join('').replace(anyBreak, typedBreak), '  \n');
      }
      return protectParagraph(lines(node), preserveWhitespace ? '  \n' : '\n\n');
    };
    const protectParagraph = (text, lineBreak = '\n\n') => text
      .replace(/^([ \t]*)([#+-])(?=[ \t]|[#-])/gm, '$1\\$2')
      .replace(/^([ \t]*\d+)([.)])(?=[ \t])/gm, '$1\\$2')
      .replace(/\uE000([ \t]*)([#+-])(?=[ \t]|[#-])/g, '\uE000$1\\$2')
      .replace(/\uE000([ \t]*\d+)([.)])(?=[ \t])/g, '\uE000$1\\$2')
      .replace(/\uE000/g, lineBreak);
    const paragraphs = [];
    const used = new Set();
    const fields = new Map(root === preview ? [...root.querySelectorAll('[data-mv-text]')].map((field) => [field.dataset.mvText, field]) : []);
    let loose = '';
    const flushLoose = () => {
      if (loose.trim()) paragraphs.push({ text: protectParagraph(loose.trim()) });
      loose = '';
    };
    for (const node of root.childNodes) {
      let id = node.dataset?.visualBlock;
      const original = used.has(id) ? null : visualBlocks.get(id);
      if (original || /^(P|DIV|H[1-6]|BLOCKQUOTE|PRE|HR|UL|OL|TABLE)$/.test(node.tagName || '')) {
        flushLoose();
        if (root === preview && (!id || used.has(id))) {
          id = 'draft-' + nextDraftBlock++;
          node.dataset.visualBlock = id;
        }
        const codeEditor = ['code', 'indented-code'].includes(original?.kind) && node.querySelector('.visual-code-editor');
        const span = codeEditor && visualRanges.get(id);
        let text = span ? editedCodeBlock(source.value.slice(span.start, span.end), codeEditor.value)
          : original && (original.locked || node.outerHTML === original.html) ? (original.rawSource ?? original.source) : block(node, original);
        const sourceEdits = [];
        for (const region of original?.regions || []) {
          const field = fields.get(region.id);
          if (!field || field.innerHTML === region.html) continue;
          const content = visualRegions.serialize(field, region, renderVisualText);
          if (content !== region.content) {
            sourceEdits.push({ start: region.from, end: region.to, value: visualRegions.toSource(content, region) });
          }
        }
        if (original?.editableCells) {
          for (const cell of [...original.editableCells].reverse()) {
            const field = node.querySelector('[data-direct-table-cell="' + cell.index + '"]');
            if (!field) continue;
            if (cell.markup !== undefined || field.querySelector(`${cellEmphasis},img,a`)) {
              if (cellMarkup(field) === cell.markup) continue;
              const value = field.querySelector(`${cellEmphasis},img,a`) ? serializeInlineTableCell(field)
                : cellMarkup(field).replace(/([\\\x60*_[\]<>!&#~|])/g, '\\$1').replace(/\n/g, '<br>');
              sourceEdits.push({ start: cell.start, end: cell.start + cell.length, value });
              continue;
            }
            // An emptied cell holds a line break for the caret.
            const value = field.textContent ? field.innerText.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ') : '';
            if (value === cell.text) continue;
            let prefix = 0;
            while (prefix < cell.text.length && prefix < value.length && cell.text[prefix] === value[prefix]) prefix += 1;
            let suffix = 0;
            while (suffix < cell.text.length - prefix && suffix < value.length - prefix
                && cell.text[cell.text.length - suffix - 1] === value[value.length - suffix - 1]) suffix += 1;
            ({ prefix, suffix } = alignTableCellDiff(cell, value, prefix, suffix));
            const from = tableCellSourceOffset(cell, prefix, 'start');
            const to = tableCellSourceOffset(cell, cell.text.length - suffix, 'end');
            const inserted = value.slice(prefix, value.length - suffix)
              .replace(/([\\\x60*_[\]<>!&#~|])/g, '\\$1').replace(/\n/g, '<br>');
            sourceEdits.push({ start: cell.start + from, end: cell.start + to, value: inserted });
          }
        }
        for (const edit of sourceEdits.sort((left, right) => right.start - left.start || right.end - left.end)) {
          text = text.slice(0, edit.start) + edit.value + text.slice(edit.end);
        }
        paragraphs.push({ text, original, id });
        if (id) used.add(id);
      } else {
        loose += inline(node);
      }
    }
    flushLoose();
    const parts = paragraphs.filter(({ text }) => preserveWhitespace || text.trim());
    if (root !== preview) return parts.map(({ text }) => text).join('\n\n');
    const originals = [...visualBlocks.values()];
    const { start, markdown: baseline } = visualBaseline;
    let markdown = originals.length ? baseline.slice(0, originals[0].start - start) : '';
    let previous;
    visualRanges = new Map();
    for (const { text, original, id } of parts) {
      if (previous) {
        const gap = previous.original && original && previous.original.end <= original.start
          ? baseline.slice(previous.original.end - start, original.start - start) : null;
        markdown += gap !== null && !gap.trim() ? gap : '\n\n';
      }
      if (id) visualRanges.set(id, { start: start + markdown.length, end: start + markdown.length + text.length });
      markdown += text;
      previous = { original };
    }
    if (!originals.length) return markdown;
    // Only the whitespace after the last source block belongs to the document
    // tail. A replaced block can lose its ID while later blocks still exist.
    // The notes shown last may have no source there.
    const end = originals.reduce((last, original) =>
      preserveWhitespace || original.source.trim() ? Math.max(last, original.end) : last, start);
    const trailing = baseline.slice(end - start);
    return markdown + trailing;
  }

  function replaceVisualSource(markdown) {
    if (!visualScope) return markdown;
    const value = source.value;
    return value.slice(0, visualScope.start) + markdown + value.slice(visualScope.end);
  }

  function updateDirty(knownChanged = false) {
    const store = window.markdownVisionReader.getDocument()?.documentStore;
    dirty = Boolean(pagedInputPending || pagedInputError
      || (store && pagedSavedRevision !== null && store.revision !== pagedSavedRevision));
    const saveHost = getPagedSaveHost();
    const canSafelyEditPagedStore = store && store.canEdit !== false && typeof store.readTextRange === 'function'
      && typeof store.replaceRange === 'function'
      && (typeof saveHost?.beginSave === 'function' || typeof saveHost?.beginSaveAs === 'function')
      && typeof saveHost?.writeSaveChunk === 'function' && typeof saveHost?.commitSave === 'function'
      && typeof saveHost?.cancelSave === 'function';
    toggle.disabled = !!pagedFormatController || window.markdownVisionReader.isOpeningDocument()
      || pagedInputError || pagedRebindRequired || Boolean(store && !canSafelyEditPagedStore);
    const status = saving ? 'saving' : dirty ? 'unsaved' : saved ? 'saved' : '';
    dirtyLabel.textContent = saving && pagedSavePercent !== null
      ? `${interfaceText(pagedSavePhase === 'reopening' ? 'Loading document…' : 'Saving…')} ${pagedSavePercent}%`
      : status ? window.markdownVisionReader.saveStatusLabel(status) : '';
    saveButton.disabled = saving || pictureBusy || !!pagedFormatController || pagedInputError || window.markdownVisionReader.isPrintBusy?.()
      || (!dirty && !!documentId);
    saveAsButton.disabled = saving || pictureBusy || !!pagedFormatController || window.markdownVisionReader.isPrintBusy?.()
      || typeof getPagedSaveHost(true)?.beginSaveAs !== 'function';
    cancelSaveButton.hidden = !(pagedFormatController || (saving && saveAbortController && pagedSavePhase === 'saving'));
    cancelSaveButton.textContent = interfaceText('Cancel');
    $('#editorSaveActions').hidden = !canSaveCurrentDocument();
    window.markdownVisionReader.updatePrintButton();
    if (searchQuery && (knownChanged || source.value !== searchDraft)) {
      clearTimeout(searchRefreshTimer);
      searchRefreshTimer = setTimeout(() => window.markdownVisionReader.refreshEditorSearch({ preserve: true }), 500);
    }
  }

  function publishWordCount({ count, approximate }) {
    editorStats.textContent = approximate
      ? interfaceText('Approximate word count: {count}', { count })
      : window.markdownVisionReader.wordCountLabel(count);
  }

  // Visual view shows the whole document when the editor window holds all of
  // it, unless it has more lines than one editable view should lay out.
  // Larger documents are shown a section at a time.
  const visualLineLimit = 8000;
  const visualDenseChars = 128_000;
  function visualShowsWholeDocument() {
    if (!pagedEditor || pagedEditor.start > 0 || pagedEditor.end < pagedEditor.length) return false;
    if (source.value.length < visualDenseChars) return true;
    let offset = -1;
    for (let lines = 0; lines < visualLineLimit; lines += 1) {
      offset = source.value.indexOf('\n', offset + 1);
      if (offset < 0) return true;
    }
    return false;
  }

  function largeVisualSections() {
    const pageBase = pagedEditor ? pagedEditor.start : 0;
    if (!visualSectionIndex || visualSectionIndex.pageBase !== pageBase) {
      const starts = pagedEditor && window.markdownVisionReader.blockStartsBetween(
        pagedEditor.store, pageBase, pageBase + source.value.length);
      // The Reader's own sections serve while it is still drawing the document.
      const sections = pagedEditor && (starts || !window.markdownVisionReader.isLargeDocumentRendering())
        ? visualSectionsFrom((starts || []).map((start) => start - pageBase)) : [...$('#markdownOutput').querySelectorAll(':scope > .large-markdown-section')]
        .map((node) => ({ start: Number(node.dataset.sourceStart), end: Number(node.dataset.sourceEnd) }))
        .filter(({ start, end }) => end > start)
        .filter(({ start, end }) => start >= pageBase && end <= pageBase + source.value.length)
        .map(({ start, end }) => ({ start: start - pageBase, end: end - pageBase }));
      // Reader offsets and the editor textarea already use normalized LF source.
      // Reusing that exact snapshot avoids normalizing and comparing the entire
      // document just to enter Visual mode.
      visualSectionIndex = { source: source.value, sections, revision: sourceRevision, pageBase, length: pagedEditor?.length };
      return sections;
    }
    if (visualSectionIndex.revision === sourceRevision) return visualSectionIndex.sections;
    const before = visualSectionIndex.source;
    const after = source.value;
    if (before === after) {
      visualSectionIndex.revision = sourceRevision;
      visualSectionIndex.length = pagedEditor?.length;
      return visualSectionIndex.sections;
    }
    let start = 0;
    while (start < before.length && start < after.length && before[start] === after[start]) start++;
    // Undo and a new window cut the text at another place, so the two need not
    // end alike. What follows the edits moved by what the document grew.
    const unchangedAfterEdits = (shift) => {
      let oldEnd = Math.min(before.length, after.length - shift);
      const from = oldEnd;
      while (oldEnd > start && oldEnd + shift > start && before[oldEnd - 1] === after[oldEnd + shift - 1]) oldEnd--;
      return { oldEnd, newEnd: oldEnd + shift, length: from - oldEnd };
    };
    let tail = unchangedAfterEdits(after.length - before.length);
    const grown = pagedEditor ? pagedEditor.length - visualSectionIndex.length : NaN;
    if (Number.isSafeInteger(grown) && grown !== after.length - before.length) {
      const moved = unchangedAfterEdits(grown);
      if (moved.length > tail.length) tail = moved;
    }
    const { oldEnd, newEnd } = tail;
    const delta = newEnd - oldEnd;
    const sections = visualSectionIndex.sections;
    const boundaries = sections.length ? [sections[0].start, ...sections.map(({ end }) => end)] : [];
    // Merge sections when a replacement crosses their boundary.
    const sameEnd = delta === after.length - before.length;
    const mapped = boundaries.filter((offset, index) => index === 0 || (sameEnd && offset === before.length)
      || offset <= start || offset >= oldEnd)
      .map((offset, index) => index === 0 ? offset : sameEnd && offset === before.length ? after.length
        : offset > start ? offset + delta : offset)
      .filter((offset) => offset <= after.length);
    visualSectionIndex = { source: after, revision: sourceRevision, pageBase, length: pagedEditor?.length,
      sections: splitLongSections(mapped.slice(1)
        .map((end, index) => ({ start: mapped[index], end })).filter(({ start, end }) => end > start)) };
    return visualSectionIndex.sections;
  }

  // The sections of the text here, from the places known to begin a block.
  // One that begins before the text or ends after it is left out, unless that
  // leaves much of the text without any: an edit of the whole document takes
  // every known place with it until the document is scanned again.
  function visualSectionsFrom(starts) {
    const text = source.value;
    // A place an edit on its way into the store has moved no longer begins a line.
    const places = starts.filter((start) => start === 0 || text[start - 1] === '\n');
    const reachesEnd = !pagedEditor || pagedEditor.end >= pagedEditor.length;
    if (!pagedEditor?.start && places[0] !== 0) places.unshift(0);
    else if ((places[0] ?? text.length) > longSectionChars) places.unshift(firstBlockAfter(0));
    if (reachesEnd || text.length - places.at(-1) > longSectionChars) places.push(text.length);
    const sections = [];
    for (let index = 1; index < places.length; index += 1) {
      if (places[index] > places[index - 1]) sections.push({ start: places[index - 1], end: places[index] });
    }
    return splitLongSections(sections);
  }

  // The start of the first block after the blank line that follows a place.
  function firstBlockAfter(offset) {
    const blank = /\n[ \t]*\n\s*/g;
    blank.lastIndex = offset;
    const found = blank.exec(source.value);
    // Its indentation belongs to the block.
    return found ? source.value.lastIndexOf('\n', blank.lastIndex - 1) + 1 : source.value.length;
  }

  // Cuts the sections too long to show at blank lines outside code blocks.
  function splitLongSections(sections) {
    if (sections.every(({ start, end }) => end - start <= longSectionChars)) return sections;
    return sections.flatMap((section) => {
      if (section.end - section.start <= longSectionChars) return [section];
      const text = source.value, parts = [];
      let start = section.start, fence = null, blank = false;
      for (let line = section.start; line < section.end;) {
        const next = text.indexOf('\n', line) + 1 || section.end;
        const mark = /^ {0,3}(`{3,}|~{3,})(.*)/.exec(text.slice(line, Math.min(next, line + 200)));
        if (blank && !fence && line - start >= visualSourceLimit && /\S/.test(text[line])) {
          parts.push({ start, end: line });
          start = line;
        }
        if (mark && fence && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = null;
        else if (mark && !fence) fence = mark[1];
        blank = next - line < 200 && !text.slice(line, next).trim();
        line = next;
      }
      parts.push({ start, end: section.end });
      return parts;
    });
  }

  function updateVisualSectionNavigation() {
    // Visual view scrolls through the whole document (slideVisualWindow).
    sectionNavigation.hidden = true;
    fitVisualPadding();
    if (sectionNavigation.hidden) return;
    const sections = largeVisualSections();
    const first = sections.findIndex(({ end }) => end > visualScope.start);
    const last = sections.findIndex(({ end }) => end >= visualScope.end);
    const firstSection = sections[first];
    const lastSection = sections[last];
    previousSection.disabled = first <= 0 && (!firstSection || visualScope.start <= firstSection.start);
    nextSection.disabled = last < 0 || (last >= sections.length - 1
      && (!lastSection || visualScope.end >= lastSection.end));
    if (pagedEditor) {
      const documentStart = pagedEditor.start + (firstSection?.start ?? visualScope.start);
      const documentEnd = pagedEditor.start + (lastSection?.end ?? visualScope.end);
      previousSection.disabled = documentStart <= 0;
      nextSection.disabled = documentEnd >= pagedEditor.length;
      $('#visualSectionPosition').textContent = first < 0 || last < 0 ? ''
        : `${(documentStart + 1).toLocaleString()}–${documentEnd.toLocaleString()} / ${pagedEditor.length.toLocaleString()}`;
      return;
    }
    const position = first === last ? String(first + 1) : [first + 1, last + 1].join('–');
    $('#visualSectionPosition').textContent = first < 0 || last < 0 ? '' : position + ' / ' + sections.length;
  }

  function resizeVisualScope(nextSource) {
    if (!visualScope) return;
    const currentSource = source.value;
    const delta = nextSource.length - currentSource.length;
    const references = referencesForVisualSource(currentSource);
    if (references) {
      const { start, end } = visualScope;
      const definitionLines = (text) => text.match(/^[ \t]*\[[^\n]+\]:[^\n]*/gm)?.join('\n') || '';
      if (definitionLines(currentSource.slice(start, end)) === definitionLines(nextSource.slice(start, end + delta))) {
        visualReferenceRevision = { source: nextSource, references };
      }
    }
    if (visualSectionIndex?.revision === sourceRevision) {
      const sections = visualSectionIndex.sections;
      const first = sections.findIndex((section, index) => visualScope.start >= section.start
        && (visualScope.start < section.end || (index === sections.length - 1 && visualScope.start === section.end)));
      const last = sections.findIndex((section) => visualScope.end > section.start && visualScope.end <= section.end);
      if (first >= 0 && last >= first) {
        if (first === last) sections[first].end += delta;
        else sections.splice(first, last - first + 1, {
          start: sections[first].start, end: sections[last].end + delta
        });
        for (let index = first + 1; index < sections.length; index++) {
          sections[index].start += delta;
          sections[index].end += delta;
        }
      }
      // The store takes this edit in later, so its length is the one to come.
      if (Number.isSafeInteger(visualSectionIndex.length)) visualSectionIndex.length += delta;
      visualSectionIndex.source = nextSource;
      visualSectionIndex.revision = sourceRevision + 1;
    }
    sourceRevision += 1;
    visualScope.end += delta;
    visualScope.sourceLength = nextSource.length;
  }

  // Text edited in the Markdown pane moves the section Visual view shows, or
  // joins it when the edit overlaps it.
  function followSourceEditInScope(before, after) {
    if (visualScope.sourceLength !== before.length || before.length === after.length) return;
    const limit = Math.min(before.length, after.length);
    let start = 0;
    while (start < limit && before.charCodeAt(start) === after.charCodeAt(start)) start += 1;
    let kept = 0;
    while (kept < limit - start
      && before.charCodeAt(before.length - 1 - kept) === after.charCodeAt(after.length - 1 - kept)) kept += 1;
    const end = before.length - kept;
    const delta = after.length - before.length;
    if (start > visualScope.end) return;
    visualScope = end < visualScope.start
      ? { start: visualScope.start + delta, end: visualScope.end + delta, sourceLength: after.length }
      : { start: Math.min(visualScope.start, start), end: Math.max(visualScope.end, end) + delta, sourceLength: after.length };
  }

  function referencesForVisualSource(markdown) {
    return visualReferenceRevision?.source === markdown ? visualReferenceRevision.references
      : window.markdownVisionReader.documentReferencesFor(markdown);
  }

  function moveVisualSection(direction) {
    if (!active || !visualScope || !preview.isContentEditable) return;
    const sections = largeVisualSections();
    const firstIndex = sections.findIndex(({ end }) => end > visualScope.start);
    const lastIndex = sections.findIndex(({ end }) => end >= visualScope.end);
    const currentIndex = direction < 0 ? firstIndex : (lastIndex < 0 ? firstIndex : lastIndex);
    const current = sections[currentIndex];
    if (!current) return;
    let target;
    if (direction < 0 && visualScope.start > current.start) {
      const offset = Math.max(current.start, visualScope.start - Math.floor(visualSourceLimit / 2));
      target = boundedVisualScope(current, offset, offset);
    } else if (direction > 0 && visualScope.end < current.end) {
      const offset = Math.min(current.end - 1, visualScope.end + Math.floor(visualSourceLimit / 2));
      target = boundedVisualScope(current, offset, offset);
    } else {
      const page = sections[currentIndex + direction];
      if (!page && pagedEditor) {
        void movePagedVisualSection(direction);
        return;
      }
      if (!page) return;
      const offset = direction < 0 ? page.end - 1 : page.start;
      target = boundedVisualScope(page, offset, offset);
    }
    if (!target || target.start === visualScope.start && target.end === visualScope.end) return;
    visualScope = target;
    previewSource = null;
    updatePreview();
    const endpoint = { sourceOffset: (pagedEditor ? pagedEditor.start : 0) + target.start };
    restoreReaderPosition({ start: endpoint, end: endpoint });
  }

  async function movePagedVisualSection(direction) {
    const editor = pagedEditor;
    if (!editor || !active || !preview.isContentEditable) return;
    const pages = [...$('#markdownOutput').querySelectorAll(':scope > .large-markdown-section')]
      .map((node) => ({ start: Number(node.dataset.sourceStart), end: Number(node.dataset.sourceEnd) }))
      .filter(({ start, end }) => Number.isSafeInteger(start) && Number.isSafeInteger(end) && end > start);
    const target = direction < 0
      ? [...pages].reverse().find(({ end }) => end <= editor.start)
      : pages.find(({ start }) => start >= editor.end);
    if (!target) return;
    const documentOffset = direction < 0 ? target.end - 1 : target.start;
    const generation = documentGeneration;
    try {
      await editor.drain();
      const isCurrent = () => generation === documentGeneration && editor === pagedEditor;
      const state = await editor.open(documentOffset, { isCurrent });
      if (!isCurrent()) return;
      showEditorText(state);
      selectRestored(state.selectionStart, state.selectionEnd);
      sourceRevision += 1;
      visualSectionIndex = null;
      visualScope = largeVisualScope({
        start: { sourceOffset: documentOffset }, end: { sourceOffset: documentOffset },
      });
      previewSource = null;
      updatePreview();
      editingSurface = source;
      positionInEditor(null);
      const position = readerPosition;
      editingSurface = preview;
      restoreReaderPosition(position);
      updateCursor();
      updateTools();
    } catch {
      // Leave the current preview and source window usable if the range cannot be read.
    }
  }

  // A long document is shown a part at a time: the blocks around what is on
  // screen. The space above and below the part stands for the rest, in
  // proportion, so that the scrollbar is the whole document's; near either
  // end of the part, or when the scrollbar is taken into that space, Visual
  // view shows the part around what is then on screen, which stays in place.
  const visualScrollLimit = 4_000_000;
  let visualPadding = null;
  let visualSliding = false;
  let visualSlideFrame = 0;
  let visualSlideAfterStore = false;
  let visualComposing = false;
  preview.addEventListener('compositionstart', () => { visualComposing = true; });
  preview.addEventListener('compositionend', () => { visualComposing = false; });

  function fitVisualPadding() {
    const scope = visualScope;
    if (!scope || !active || panes.dataset.view === 'source' || !preview.firstElementChild) {
      visualPadding = null;
      preview.style.removeProperty('--visual-before');
      preview.style.removeProperty('--visual-after');
      return;
    }
    const base = pagedEditor ? pagedEditor.start : 0;
    const total = pagedEditor ? pagedEditor.length : source.value.length;
    const store = pagedEditor?.store || null;
    let ratio = visualPadding?.store === store ? visualPadding.ratio : null;
    if (!ratio) {
      // Measured once for a document, so that edits do not move the page.
      const first = preview.firstElementChild.getBoundingClientRect();
      const last = preview.lastElementChild.getBoundingClientRect();
      const shown = Math.max(1, scope.end - scope.start);
      ratio = Math.min(Math.max(0.05, (last.bottom - first.top) / shown), visualScrollLimit / Math.max(1, total));
    }
    const before = Math.round((base + scope.start) * ratio);
    const after = Math.round(Math.max(0, total - base - scope.end) * ratio);
    visualPadding = { store, ratio, before, after, top: 24 };
    preview.style.setProperty('--visual-before', `${before}px`);
    preview.style.setProperty('--visual-after', `${after}px`);
  }

  function visualBlockNodeAt(local, containing = false) {
    for (const node of preview.children) {
      const range = visualRanges.get(node.dataset.visualBlock);
      if (!range) continue;
      if (containing ? local < range.end || range.end === range.start && local === range.start : range.start >= local) return node;
    }
    return preview.lastElementChild;
  }

  // The blocks around a place, read from the start of its section or one
  // before it, so that the part shown runs on across sections.
  function visualScopeAround(local) {
    const sections = largeVisualSections();
    const half = Math.floor(visualSourceLimit / 2);
    const from = sections.findLast(({ start }) => start <= Math.max(0, local - half));
    const to = sections.find(({ end }) => end >= Math.min(source.value.length, local + half)) || sections.at(-1);
    if (!from || !to || to.end <= from.start || to.end - from.start > visualSourceLimit * 8) {
      const offset = (pagedEditor ? pagedEditor.start : 0) + local;
      return largeVisualScope({ start: { sourceOffset: offset }, end: { sourceOffset: offset } });
    }
    return boundedVisualScope({ start: from.start, end: to.end }, local, local);
  }

  function visualCaretOnScreen(box) {
    let node = window.getSelection()?.anchorNode;
    if (!node || !preview.contains(node)) return false;
    while (node.parentNode !== preview && node !== preview) node = node.parentNode;
    if (node === preview) return true;
    const rect = node.getBoundingClientRect?.();
    return !rect || rect.bottom > box.top && rect.top < box.bottom;
  }

  function scheduleVisualSlide() {
    if (!visualPadding || visualSlideFrame) return;
    visualSlideFrame = requestAnimationFrame(() => {
      visualSlideFrame = 0;
      void slideVisualWindow();
    });
  }
  preview.addEventListener('scroll', scheduleVisualSlide, { passive: true });

  async function slideVisualWindow(jump = null) {
    const padding = visualPadding;
    const scope = visualScope;
    if (!padding || !scope || visualSliding || !active || panes.dataset.view === 'source' || !preview.isContentEditable
        || visualComposing || visualHostsJoined) return false;
    // What was typed is in the source already; the store takes it in first.
    if (pagedInputPending) {
      if (!visualSlideAfterStore) {
        visualSlideAfterStore = true;
        void storePendingEdits().then(() => { visualSlideAfterStore = false; scheduleVisualSlide(); });
      }
      return false;
    }
    const editor = pagedEditor;
    const base = editor ? editor.start : 0;
    const total = editor ? editor.length : source.value.length;
    const box = preview.getBoundingClientRect();
    const top = preview.scrollTop;
    const height = preview.clientHeight;
    const contentTop = padding.top + padding.before;
    const contentBottom = preview.scrollHeight - padding.top - padding.after;
    let target = jump;
    let anchor = null;
    if (target === null) {
      if (top + height <= contentTop) target = Math.floor(Math.max(0, top - padding.top) / padding.ratio);
      else if (top >= contentBottom) target = base + scope.end + Math.floor((top - contentBottom) / padding.ratio);
      else {
        // Far enough ahead that a quick scroll does not reach the space.
        const ahead = Math.max(height * 3, 3000);
        const moreBefore = (base > 0 || /\S/.test(source.value.slice(0, scope.start))) && !padding.stuckTop;
        const moreAfter = (base + source.value.length < total || /\S/.test(source.value.slice(scope.end))) && !padding.stuckBottom;
        const nearTop = moreBefore && top - contentTop < ahead;
        const nearBottom = moreAfter && contentBottom - top - height < ahead;
        if (!nearTop && !nearBottom) return false;
        // Not while a changed block is being typed in on screen: it would lose
        // what Markdown does not keep, such as an empty line at the caret.
        if (visualDomDirty && top >= contentTop && top + height <= contentBottom && visualCaretOnScreen(box)) return false;
        anchor = { nearTop };
        for (const node of preview.children) {
          const range = visualRanges.get(node.dataset.visualBlock);
          const rect = node.getBoundingClientRect();
          if (!range || rect.bottom <= box.top) continue;
          anchor = { ...anchor, offset: base + range.start, screen: rect.top - box.top };
          break;
        }
        if (anchor.offset === undefined) return false;
        target = anchor.offset;
      }
    }
    target = Math.max(0, Math.min(Math.max(0, total - 1), target));
    const selection = window.getSelection();
    const position = selection?.rangeCount && preview.contains(selection.anchorNode) ? visualSelectionPosition(selection) : null;
    visualSliding = true;
    try {
      const margin = visualSourceLimit * 2;
      if (editor && ((editor.start > 0 && target - editor.start < margin)
          || (editor.end < total && editor.end - target < margin))) {
        await editor.drain();
        if (editor !== pagedEditor || !active) return false;
        const isCurrent = () => editor === pagedEditor && active;
        const state = await editor.open(target, { isCurrent });
        if (!isCurrent()) return false;
        showEditorText(state);
        selectRestored(state.selectionStart, state.selectionEnd);
        sourceRevision += 1;
        visualSectionIndex = null;
        scheduleDocumentScroll();
      }
      const pageBase = editor ? editor.start : 0;
      const next = visualScopeAround(target - pageBase);
      if (anchor && next.start === scope.start && next.end === scope.end && pageBase === base) {
        // Nothing more can be shown on that side from here.
        if (anchor.nearTop) padding.stuckTop = true;
        else padding.stuckBottom = true;
        return false;
      }
      // Scrolling went on while the text was read.
      const moved = preview.scrollTop - top;
      visualScope = next;
      previewSource = null;
      updatePreview();
      const shown = visualScope;
      if (position && shown) {
        const from = sourceOffsetForLargeReaderEndpoint(position.start) - pageBase;
        const to = sourceOffsetForLargeReaderEndpoint(position.end) - pageBase;
        if (from >= shown.start && to <= shown.end) {
          const scroll = preview.scrollTop;
          restoreReaderPosition(position);
          preview.scrollTop = scroll;
        }
      }
      const node = visualBlockNodeAt(target - pageBase, !anchor);
      if (node) {
        const offset = node.getBoundingClientRect().top - preview.getBoundingClientRect().top;
        preview.scrollTop += offset - (anchor ? anchor.screen : 0) + moved;
      }
      refreshReaderSearchMatches();
      return true;
    } catch {
      // The part shown stays usable when the text around cannot be read.
      return false;
    } finally {
      visualSliding = false;
    }
  }

  // Ctrl+Home and Ctrl+End go to the ends of the document, not of the part.
  preview.addEventListener('keydown', (event) => {
    if (!visualPadding || event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey
        || !(event.ctrlKey || event.metaKey) || !['Home', 'End'].includes(event.key)) return;
    const total = pagedEditor ? pagedEditor.length : source.value.length;
    event.preventDefault();
    void storePendingEdits().then(() => slideVisualWindow(event.key === 'Home' ? 0 : total)).then(() => {
      const scope = visualScope;
      const pageBase = pagedEditor ? pagedEditor.start : 0;
      const offset = event.key === 'Home' ? pageBase + (scope ? scope.start : 0) : pageBase + (scope ? scope.end : source.value.length);
      restoreReaderPosition({ start: { sourceOffset: offset }, end: { sourceOffset: offset } });
      if (event.key === 'End') preview.scrollTop = preview.scrollHeight;
      else preview.scrollTop = 0;
    });
  });

  previousSection.addEventListener('click', () => moveVisualSection(-1));
  nextSection.addEventListener('click', () => moveVisualSection(1));

  function largeVisualScope(position) {
    const output = $('#markdownOutput');
    let start = Number.isInteger(position?.start?.sourceOffset) ? position.start.sourceOffset
      : Number.isInteger(position?.sourceOffset) ? position.sourceOffset : null;
    let end = Number.isInteger(position?.end?.sourceOffset) ? position.end.sourceOffset : start;
    if (position && Number.isInteger(position.start?.blockIndex)) {
      start = sourceOffsetForLargeReaderEndpoint(position.start, output);
      end = sourceOffsetForLargeReaderEndpoint(position.end || position.start, output);
    }
    if (start === null) {
      const sections = syncLargeReaderSectionIndex(output);
      const viewportTop = reader.getBoundingClientRect().top + 80;
      const visible = largeReaderSectionAtViewport(output, viewportTop);
      start = Number(visible?.start) || 0;
      end = start;
    } else {
      start = sourceOffsetForLargeReaderEndpoint(position.start || position, output);
      end = sourceOffsetForLargeReaderEndpoint(position.end || position, output);
    }
    const pageBase = pagedEditor ? pagedEditor.start : 0;
    const low = Math.max(0, Math.min(source.value.length, Math.min(start, end) - pageBase));
    const high = Math.max(low, Math.min(source.value.length, Math.max(start, end) - pageBase));
    const sections = largeVisualSections();
    let first = sections.findIndex(({ start, end }) => low === high
      ? low >= start && low < end
      : high > start && low < end);
    if (first < 0 && low === source.value.length && sections.length
        && sections.at(-1).end === source.value.length) first = sections.length - 1;
    if (first < 0 && !window.markdownVisionReader.isLargeDocumentRendering()) {
      // Edits took in the ends of the sections here: the blocks around the
      // caret, read from the last place known to begin one.
      const from = sections.findLast(({ end }) => end <= low)?.end ?? (pageBase === 0 ? 0 : firstBlockAfter(0));
      const next = sections.find(({ start }) => start >= Math.max(high, from + 1))?.start ?? source.value.length;
      if (next > from) {
        return boundedVisualScope({ start: from, end: Math.min(next, from + visualSourceLimit * 8) },
          Math.max(low, from), Math.max(high, from));
      }
    }
    if (first < 0) return { start: Math.max(0, low), end: Math.min(source.value.length, high) };
    let last = first;
    while (last + 1 < sections.length && high > sections[last].end) last += 1;
    const scope = { start: sections[first].start, end: sections[last].end };
    return boundedVisualScope(scope, low, high);
  }

  function boundedVisualScope(scope, low, high) {
    if (scope.end - scope.start <= visualSourceLimit || high - low > visualSourceLimit) return scope;
    if (scope.end - scope.start > visualSourceLimit * 8) return scope;
    const markdown = source.value;
    const parseEnd = Math.min(markdown.length, scope.end + visualSourceLimit);
    const parsed = window.markdownVisionReader.renderBlockFragments(
      markdown.slice(scope.start, parseEnd), referencesForVisualSource(markdown));
    const blocks = parsed.filter(({ end, start }) => end > start);
    if (!blocks.length) return scope;
    let first = blocks.findIndex(({ start, end }) => low === high
      ? low >= scope.start + start && low < scope.start + end
      : high > scope.start + start && low < scope.start + end);
    if (first < 0) first = blocks.findIndex(({ start }) => scope.start + start >= low);
    if (first < 0) first = blocks.length - 1;
    let last = first;
    while (last + 1 < blocks.length && high > scope.start + blocks[last].end) last += 1;
    let start = scope.start + blocks[first].start;
    let end = scope.start + blocks[last].end;
    if (end - start > visualSourceLimit) return scope;
    const center = (low + high) / 2;
    while (true) {
      const previous = first > 0 ? scope.start + blocks[first - 1].start : null;
      const following = last + 1 < blocks.length ? scope.start + blocks[last + 1].end : null;
      const canAddPrevious = previous !== null && end - previous <= visualSourceLimit;
      const canAddFollowing = following !== null && following - start <= visualSourceLimit;
      if (!canAddPrevious && !canAddFollowing) break;
      const previousCenter = canAddPrevious ? (previous + end) / 2 : Infinity;
      const followingCenter = canAddFollowing ? (start + following) / 2 : Infinity;
      if (Math.abs(previousCenter - center) <= Math.abs(followingCenter - center)) {
        first -= 1;
        start = previous;
      } else {
        last += 1;
        end = following;
      }
    }
    return start <= low && end >= high ? { start, end } : scope;
  }

  function resetLargeReaderSectionIndex(output = null) {
    largeReaderSectionIndexRoot = output;
    largeReaderSectionIndexChildCount = 0;
    largeReaderSectionIndex = [];
  }

  function syncLargeReaderSectionIndex(output = $('#markdownOutput')) {
    if (largeReaderSectionIndexRoot !== output
        || output.children.length < largeReaderSectionIndexChildCount) {
      resetLargeReaderSectionIndex(output);
    } else if (largeReaderSectionIndex.length) {
      const first = largeReaderSectionIndex[0];
      const last = largeReaderSectionIndex.at(-1);
      if (output.children[first.index] !== first.node || output.children[last.index] !== last.node) {
        resetLargeReaderSectionIndex(output);
      }
    }

    for (let index = largeReaderSectionIndexChildCount; index < output.children.length; index += 1) {
      const node = output.children[index];
      const start = Number(node.dataset.sourceStart);
      const end = Number(node.dataset.sourceEnd);
      if (Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end >= start) {
        largeReaderSectionIndex.push({ node, index, start, end });
      }
    }
    largeReaderSectionIndexChildCount = output.children.length;

    // Oversized code grows in place; refresh the final range without rescanning
    // the preceding reader pages on every emitted code chunk.
    const last = largeReaderSectionIndex.at(-1);
    if (last && last.node === output.lastElementChild) {
      const start = Number(last.node.dataset.sourceStart);
      const end = Number(last.node.dataset.sourceEnd);
      if (Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end >= start) {
        last.start = start;
        last.end = end;
      }
    }
    return largeReaderSectionIndex;
  }

  function largeReaderSectionAtViewport(output, viewportTop) {
    const sections = syncLargeReaderSectionIndex(output);
    // A windowed Reader keeps only a run of pages laid out; the others have
    // no box (a top of 0), so search within that run.
    let low = 0;
    let high = sections.length;
    while (low < high && sections[low].node.dataset.readerOutsideWindow === 'true') low += 1;
    while (high > low && sections[high - 1].node.dataset.readerOutsideWindow === 'true') high -= 1;
    const first = low;
    if (low === high) return sections[0] || null;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (sections[middle].node.getBoundingClientRect().top <= viewportTop) low = middle + 1;
      else high = middle;
    }
    return sections[Math.max(first, low - 1)] || sections[0] || null;
  }

  function streamedCodeOffsetAtViewport(section, viewportTop) {
    const code = section?.node.querySelector(':scope > pre > code.large-code-streamed');
    const segments = code?.children;
    if (!segments?.length) return null;
    let low = 0;
    let high = segments.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (segments[middle].getBoundingClientRect().bottom < viewportTop) low = middle + 1;
      else high = middle;
    }
    const segment = segments[Math.min(low, segments.length - 1)];
    const bounds = segment.getBoundingClientRect();
    const sourceStart = Number(segment.dataset.sourceStart);
    if (!Number.isFinite(sourceStart)) return null;
    if (viewportTop < bounds.top) return sourceStart;
    return sourceStart + (segment.firstChild instanceof Text ? textBetween(segment.firstChild, viewportTop, viewportTop).from : 0);
  }

  function largeReaderViewportOffset() {
    const output = $('#markdownOutput');
    const sections = syncLargeReaderSectionIndex(output);
    if (!sections.length) return 0;
    const viewportTop = reader.getBoundingClientRect().top + 80;
    const visible = largeReaderSectionAtViewport(output, viewportTop)?.node || sections[0].node;
    const codeOffset = streamedCodeOffsetAtViewport({ node: visible }, viewportTop);
    if (Number.isSafeInteger(codeOffset)) return codeOffset;
    const mappedBlocks = [...visible.querySelectorAll('[data-md-start][data-md-end]')].filter((node) => {
      const parent = node.parentElement?.closest('[data-md-start][data-md-end]');
      return !parent || !visible.contains(parent);
    });
    let left = 0;
    let right = mappedBlocks.length - 1;
    let before = null;
    let after = null;
    while (left <= right) {
      const middle = (left + right) >>> 1;
      const node = mappedBlocks[middle];
      const bounds = node.getBoundingClientRect();
      if (bounds.top <= viewportTop && bounds.bottom >= viewportTop) return Number(node.dataset.mdStart) || 0;
      if (bounds.top > viewportTop) {
        after = { node, top: bounds.top };
        right = middle - 1;
      } else {
        before = { node, bottom: bounds.bottom };
        left = middle + 1;
      }
    }
    const nearest = !before ? after?.node : !after ? before.node
      : viewportTop - before.bottom <= after.top - viewportTop ? before.node : after.node;
    return Number(nearest?.dataset.mdStart) || Number(visible.dataset.sourceStart) || 0;
  }

  function normalizedOffsetMap(raw) {
    const map = new Uint32Array(raw.length + 1);
    let normalized = 0;
    for (let index = 0; index < raw.length; index += 1) {
      map[normalized] = index;
      if (raw[index] === '\r' && raw[index + 1] === '\n') index += 1;
      normalized += 1;
      map[normalized] = index + 1;
    }
    return map;
  }

  // Where a fenced block's code starts in its source, or -1.
  function fencedCodeStart(text) {
    if (!isCodeFenceOpenerText(text)) return -1;
    const newline = text.indexOf('\n');
    return newline < 0 ? -1 : newline + 1;
  }

  function largeVisualEndpointForSourceOffset(offset, preferEnd = false) {
    const pageBase = pagedEditor ? pagedEditor.start : 0;
    offset = Math.max(0, Math.min(source.value.length, offset - pageBase));
    const entries = [...visualBlocks].map(([id, block]) => ({
      id, block, range: visualRanges.get(id) || { start: block.start, end: block.end },
    }));
    const containing = entries.filter(({ range }) => offset >= range.start && offset <= range.end);
    const selected = containing.find(({ range }) => preferEnd ? offset === range.end : offset === range.start)
      || containing.find(({ range }) => offset > range.start && offset < range.end)
      || containing[0] || null;
    if (!selected) {
      const nearest = entries.reduce((best, entry) => !best
        || Math.abs(offset - entry.range.start) < Math.abs(offset - best.range.start) ? entry : best, null);
      if (nearest) return { blockIndex: Number(nearest.id), within: 0,
        nodeText: '', nodeOffset: 0, sourceOffset: offset, preferEnd };
    }
    if (!selected) return null;
    const { id, block, range } = selected;
    const node = block.locked ? block.node.firstElementChild : block.node;
    if (!node) return null;
    const textLength = visibleTextLength(node);
    if (preferEnd && offset === range.end) return { blockIndex: Number(id), within: textLength,
      nodeText: '', nodeOffset: 0, sourceOffset: offset, preferEnd };
    if (!preferEnd && offset === range.start) return { blockIndex: Number(id), within: 0,
      nodeText: '', nodeOffset: 0, sourceOffset: offset, preferEnd };
    const codeStart = block.kind === 'code' ? fencedCodeStart(source.value.slice(range.start, range.end)) : -1;
    if (codeStart >= 0) return { blockIndex: Number(id),
      within: Math.max(0, Math.min(textLength, offset - range.start - codeStart)),
      nodeText: '', nodeOffset: 0, sourceOffset: offset, preferEnd };
    const sourceLength = Math.max(1, range.end - range.start);
    const target = Math.max(0, Math.min(textLength, (offset - range.start) / sourceLength * textLength));
    const word = wordNear(source.value, offset, 1);
    const found = word ? visibleOccurrenceOffset(node, word.text, target) : -1;
    return { blockIndex: Number(id), within: found >= 0 ? found + word.within : target,
      nodeText: '', nodeOffset: 0, sourceOffset: offset, preferEnd };
  }

  const managedImagePattern = /assets(?:\/|%2f)(mv-[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\.(?:png|jpg|gif|webp|bmp))/gi;

  // An edit may replace part of a picture's path, so the text around it is
  // read as it was before the edit and as it is after.
  function rememberEditedImages(editor, { start, removedText = '', insertedText = '' }) {
    const at = start - editor.start;
    if (at < 0 || at + insertedText.length > editor.text.length) return;
    const before = editor.text.slice(Math.max(0, at - 128), at);
    const after = editor.text.slice(at + insertedText.length, at + insertedText.length + 128);
    for (const text of [before + removedText + after, before + insertedText + after]) {
      for (const match of text.matchAll(managedImagePattern)) editedImages.add(match[1]);
    }
  }

  // The largest picture that was tested to reach the hosts and to decode. The
  // hosts check the same number of bytes.
  const maxPictureBytes = 256 * 1024 * 1024;
  const maxPicturePixels = 16_000 * 16_000;

  function createManagedImageReferenceCollector() {
    const current = new Map();
    let carry = '';
    return {
      push(text) {
        const scan = carry + text;
        for (const match of scan.matchAll(managedImagePattern)) {
          const key = match[1].toLowerCase();
          if (!current.has(key)) current.set(key, match[1]);
        }
        carry = scan.slice(-96);
      },
      current: () => [...current.values()],
      all: () => [...new Map([...current.values(), ...editedImages]
        .map((name) => [name.toLowerCase(), name])).values()],
    };
  }

  function retainCommittedPagedSaveMetadata(result, store) {
    if (typeof result?.name === 'string' && result.name) {
      fileName = result.name;
      document.title = fileName;
    }
    if (typeof result?.imageBase === 'string') imageBase = result.imageBase;
    const reader = window.markdownVisionReader;
    if (reader.getDocument()?.documentStore === store) {
      reader.updateCurrentDocumentMetadata?.(documentId, { name: fileName, imageBase });
    }
  }

  function showSaveFailure(message = '') {
    const explanation = interfaceText('Could not save the draft. Your edits are still open.');
    const detail = message ? window.markdownVisionReader.localizedNativeError(message) : '';
    if (detail && detail === message) {
      // System-provided errors may not follow the app language. Preserve the
      // details, but lead with an explanation the user can understand.
      const detailText = document.createElement('bdi');
      detailText.lang = '';
      detailText.textContent = detail;
      saveError.replaceChildren(document.createTextNode(`${explanation}\n`), detailText);
    } else {
      saveError.textContent = detail || explanation;
    }
    saveError.hidden = false;
  }

  // Save and Save As stream one immutable revision through the host. A new
  // document has no file yet, so Save asks where to put it.
  async function savePagedStore(saveAs) {
    const editor = pagedEditor;
    const store = editor?.store;
    const saveHost = getPagedSaveHost(saveAs);
    if (!editor || !store || pagedInputError) return;
    if (typeof (saveAs ? saveHost?.beginSaveAs : saveHost?.beginSave) !== 'function') {
      showSaveFailure();
      return;
    }
    if (!saveAs && store.savesInPlace === false) {
      showSaveFailure(store.encoding.validUtf8
        ? 'This file uses mixed line endings. Use Save As to create a copy with consistent line endings.'
        : 'Use Save As to create a UTF-8 copy of this file.');
      return;
    }
    const generation = documentGeneration;
    window.markdownVisionReader.suspendMarkdownContextRebuild?.();
    let revision = store.revision;
    saveError.hidden = true;
    pictureErrorVisible = false;
    const abortController = new AbortController();
    saveAbortController = abortController;
    saving = true;
    pagedSavePhase = 'saving';
    pagedSavePercent = 0;
    source.readOnly = true;
    const oldPreviewEditable = preview.contentEditable;
    if (editingSurface === preview) preview.contentEditable = 'false';
    updateDirty();
    updateTools();
    let committed = false;
    let committedResult = null;
    let replacement = null;
    let startedSave = null;
    const references = saveAs ? createManagedImageReferenceCollector() : null;
    try {
      if (saveAs && saveHost.requiresUserGesture) {
        const encoding = store.encoding;
        startedSave = await saveHost.beginSaveAs({ documentId, revision, bom: encoding.bom, lineEnding: encoding.lineEnding,
          labels: { save: interfaceText('Save Markdown file'), markdown: interfaceText('Markdown files'),
            text: interfaceText('Text files') } });
        if (startedSave?.status === 'cancelled' || startedSave?.status === 'canceled') return;
      }
      await storePendingEdits();
      await editor.drain();
      if (pagedInputError) return;
      const stageHistory = editor.hasStreamedHistory && typeof store.acceptSavedFileSession !== 'function';
      await editor.prepareForSave({ signal: abortController.signal, onProgress: ({ completed, total }) => {
        const percent = total ? Math.floor(20 * completed / total) : 20;
        if (percent !== pagedSavePercent) { pagedSavePercent = percent; updateDirty(); }
      } });
      revision = store.revision;
      let lastPercent = -1;
      const streamed = await store.saveRevision(saveHost, {
        documentId,
        buildSavedIndex: saveHost.supportsSavedIndex === true,
        saveAs,
        startedSave,
        signal: abortController.signal,
        // Save As also copies the managed images the text refers to.
        ...(saveAs ? {
          beginMetadata: { labels: {
            save: interfaceText('Save'),
            markdown: interfaceText('Markdown files'),
            text: interfaceText('Text files'),
          } },
          onTextChunk: (text) => {
            if (generation !== documentGeneration || store.revision !== revision) {
              throw new Error('The document changed while preparing Save As.');
            }
            references.push(text);
          },
          commitMetadata: () => ({
            imageReferences: references.all(),
            requiredImageReferences: references.current(),
          }),
        } : {}),
        onProgress: ({ writtenChars, totalChars }) => {
          const fraction = totalChars ? writtenChars / totalChars : 1;
          const percent = Math.min(100, Math.floor((stageHistory ? 20 : 0) + fraction * (stageHistory ? 80 : 100)));
          if (percent === lastPercent) return;
          lastPercent = percent;
          pagedSavePercent = percent;
          updateDirty();
        },
        onCommit: () => {
          pagedSavePhase = 'committing';
          updateDirty();
        },
      });
      const result = streamed.result;
      if (generation !== documentGeneration || result?.status === 'canceled' || result?.status === 'cancelled') return;
      if (result?.status !== 'saved') {
        showSaveFailure(result?.message);
        return;
      }
      committed = true;
      committedResult = result;
      if (!documentId && result.documentId) {
        window.markdownVisionReader.updateCurrentDocumentMetadata?.(documentId, { documentId: result.documentId });
        documentId = result.documentId;
      }
      if (result.fileSession && typeof store.acceptSavedFileSession === 'function') {
        await store.acceptSavedFileSession(result.fileSession, revision);
        retainCommittedPagedSaveMetadata(result, store);
        pagedSavedRevision = revision;
        pagedRebindRequired = false;
        saved = true;
        updateDirty();
        updateTools();
        return;
      }
      pagedSavePhase = 'reopening';
      pagedSavePercent = 0;
      updateDirty();
      let lastIndexPercent = -1;
      replacement = result.fileSession
        ? await window.markdownVisionReader.openSavedDocumentStore(result.fileSession, documentId, {
          requirePersistentInserts: editor.hasStreamedHistory,
          savedIndex: result.fileSession.committedIndexEligible === true ? streamed.savedIndex : null,
          onProgress: ({ loadedBytes, totalBytes }) => {
            const percent = totalBytes ? Math.min(100, Math.floor(loadedBytes * 100 / totalBytes)) : 100;
            if (percent === lastIndexPercent) return;
            lastIndexPercent = percent;
            pagedSavePercent = percent;
            updateDirty();
          },
        })
        : null;
      if (!replacement) {
        retainCommittedPagedSaveMetadata(result, store);
        pagedSavedRevision = store.revision;
        pagedRebindRequired = true;
        saved = true;
        source.readOnly = true;
        saveError.textContent = `${interfaceText('Saved')} — ${interfaceText('Could not open document')}`;
        saveError.hidden = false;
        return;
      }
      await editor.rebind(replacement);
      fileName = result.name || fileName;
      imageBase = result.imageBase || '';
      if (!window.markdownVisionReader.replaceCurrentDocumentStore(documentId, replacement, {
        name: fileName, imageBase, savedRevision: streamed.revision,
      })) {
        await replacement.dispose();
        throw new Error('The open document changed while saving.');
      }
      replacement = null;
      pagedSavedRevision = editor.store.revision;
      pagedRebindRequired = false;
      saved = true;
      updateDirty();
      updateTools();
    } catch (error) {
      if (generation === documentGeneration) {
        if (committed) {
          retainCommittedPagedSaveMetadata(committedResult, store);
          pagedSavedRevision = store.revision;
          pagedRebindRequired = true;
          saved = true;
          source.readOnly = true;
          saveError.textContent = `${interfaceText('Saved')} — ${interfaceText('Could not open document')}`;
          saveError.hidden = false;
          if (replacement && replacement !== editor.store) await replacement.dispose();
        } else if (error?.name !== 'AbortError') {
          showSaveFailure(error?.message);
        }
      }
    } finally {
      if (generation === documentGeneration) {
        saving = false;
        if (saveAbortController === abortController) saveAbortController = null;
        pagedSavePhase = '';
        pagedSavePercent = null;
        source.readOnly = pagedRebindRequired;
        preview.contentEditable = oldPreviewEditable;
        updateDirty();
        updateTools();
      }
      window.markdownVisionReader.resumeMarkdownContextRebuild?.(window.markdownVisionReader.getDocument()?.documentStore);
      window.__markdownVisionProcessOpenQueue?.();
    }
  }

  async function saveDraft(saveAs = false) {
    if (window.markdownVisionReader.isOpeningDocument() || window.markdownVisionReader.isPrintBusy?.()) return;
    // From the Reader, the editor opens first: it holds the draft.
    if (!active && !saving) {
      const generation = documentGeneration;
      setActive(true);
      await pagedActivationDone;
      if (generation !== documentGeneration) return;
    }
    if (historySteps) await storePendingEdits();
    if (!active || saving || pictureBusy || (!saveAs && !dirty && documentId) || !canSaveCurrentDocument()) return;
    await savePagedStore(saveAs || !documentId || typeof getPagedSaveHost()?.beginSave !== 'function');
  }

  function needsMarkdown(text, referenceLabels, table = false) {
    let inline = window.markdownVisionReader.withoutInlineCode(text);
    inline = inline.replace(/<\/?(?:mark|ins|sub)>/gi, '');
    if (table) inline = inline.replace(/<br[ \t]*\/?>/gi, '');
    return /<\/?[a-z][\w:-]*(?=[ \t/>])[^>\n]*>|^[ \t]*\[[^\]]+\]:|\[[^\]\n]+\]\[[^\]\n]*\]/im.test(inline)
      || (referenceLabels.size > 0 && [...inline.matchAll(/\[([^\]\n]+)\](?!\()/g)]
        .some((match) => referenceLabels.has(match[1].trim().toLowerCase())));
  }

  // Reference links ([text][label]) are edited in Visual view like other links:
  // each link there remembers its form, and is written back in it. Returns the
  // block's text without them, or null if they cannot be told apart.
  function referenceLinks(block, rendered, referenceLabels, documentReferences, definitions) {
    if (!rendered || !/^(P|H[1-6]|BLOCKQUOTE|UL|OL)$/.test(rendered.tagName) || !referenceLabels.size) return null;
    const found = [];
    const text = window.markdownVisionReader.withoutInlineCode(block.source).replace(
      /(!?)\[((?:[^\[\]\\\n]|\\.)+)\](?:\[([^\[\]\n]*)\])?(?![([:])/g,
      (match, image, label, reference) => {
        const name = (reference || label).trim();
        if (image || name.startsWith('^') || !referenceLabels.has(name.toLowerCase())) return match;
        found.push({ match, name, suffix: reference === undefined ? '' : '[' + reference + ']' });
        return label;
      });
    if (!found.length) return null;
    for (const link of found) {
      const [first] = window.markdownVisionReader.renderBlockFragments(
        link.match + '\n\n' + definitions, documentReferences);
      link.href = first?.fragment.querySelector('a[href]')?.getAttribute('href');
      if (!link.href) return null;
    }
    const anchors = [...rendered.querySelectorAll('a[href]')];
    for (const href of new Set(found.map((link) => link.href))) {
      const links = found.filter((link) => link.href === href);
      const matching = anchors.filter((anchor) => anchor.getAttribute('href') === href);
      if (matching.length !== links.length) return null;
      matching.forEach((anchor, index) => { links[index].anchor = anchor; });
    }
    return { text, links: found };
  }

  function referenceLinkMarkdown(node, value) {
    const { referenceSuffix: suffix, referenceName: name, referenceHref: href } = node.dataset;
    if (name === undefined || node.getAttribute('href') !== href) return null;
    // A label that is also the link's text stops naming it once that changes.
    const own = suffix === '' || suffix === '[]';
    return '[' + value + ']' + (own && value.toLowerCase() !== name.toLowerCase() ? '[' + name + ']' : suffix);
  }

  function snapshotVisualHtml() {
    return [...preview.children].map((node) => {
      const id = node.dataset.visualBlock;
      const block = id === undefined ? null : visualBlocks.get(id);
      return block && !visualDirtyBlocks.has(id) ? block.html : node.outerHTML;
    }).join('');
  }

  const previewIsCurrent = () => previewWindow === shownWindow && source.value === previewSource;

  function updatePreview() {
    clearTimeout(previewTimer);
    if (!active || panes.dataset.view === 'source' || previewIsCurrent()) return;
    selectJsonField(null);
    hideRestriction();
    const nextSource = source.value;
    let scoped = !visualShowsWholeDocument();
    if (scoped && visualScope && previewSource !== null) followSourceEditInScope(previewSource, nextSource);
    let scope = scoped ? (visualScope || largeVisualScope(readerPosition)) : { start: 0, end: nextSource.length };
    if (scoped && nextSource.length <= 1_000_000 && scope.end - scope.start > visualSourceLimit
        && !(pagedEditor && (pagedEditor.start > 0 || pagedEditor.end < pagedEditor.length))) {
      // A dense document may use the worker for reading while remaining eligible
      // for normal Visual editing when one indivisible block fills the section.
      scoped = false;
      scope = { start: 0, end: nextSource.length };
    }
    visualScope = scoped ? { ...scope, sourceLength: nextSource.length } : null;
    if (scoped && scope.end <= scope.start) {
      if (window.markdownVisionReader.isLargeDocumentRendering()) {
        waitingForVisualSection = true;
        preview.contentEditable = 'false';
        preview.replaceChildren();
        sectionNavigation.hidden = true;
        window.markdownVisionReader.pauseLargeDocumentRendering(false);
        return;
      }
      selectView('source', source);
      return;
    }
    const renderSource = scoped ? nextSource.slice(scope.start, scope.end) : nextSource;
    if (scoped && renderSource.length > visualSourceLimit * 8) {
      selectView('source', source);
      return;
    }
    const normalizedSource = renderSource.replace(/\r\n?/g, '\n');
    // A source holding the whole document has its own reference definitions.
    const wholeDocument = !scoped && !(pagedEditor?.start > 0) && !(pagedEditor?.end < pagedEditor?.length);
    const documentReferences = scoped || !wholeDocument ? referencesForVisualSource(nextSource) : null;
    previewReferences = documentReferences && { source: nextSource, json: JSON.stringify(documentReferences) };
    previewSource = nextSource;
    previewWindow = shownWindow;
    preview.dataset.visualSourceStart = String(scope.start);
    preview.dataset.visualSourceEnd = String(scope.end);
    preview.dataset.visualSourceLength = String(renderSource.length);
    const draft = document.createDocumentFragment();
    visualBlocks = new Map();
    visualRanges = new Map();
    visualCodeOrigins = new Map();
    visualDirtyBlocks.clear();
    visualDomDirty = false;
    const normalizedOffsets = normalizedOffsetMap(renderSource);
    const editable = window.markdownVisionReader.renderEditableBlocks(normalizedSource, documentReferences);
    visualRegionList = editable.regions;
    visualInlineNotes = editable.inlineNotes;
    visualTextEnvironment = editable.env;
    const blocks = editable.map((block) => ({
      ...block,
      renderStart: block.start,
      start: scope.start + normalizedOffsets[block.start],
      end: scope.start + normalizedOffsets[block.end]
    }));
    shareVisualRegions(blocks);
    const referenceLabels = new Set(blocks.filter(({ kind }) => !['code', 'indented-code'].includes(kind)).flatMap(({ source }) =>
      [...source.matchAll(/^[ \t]*\[([^\]\n]+)\]:/gm)].map((match) => match[1].trim().toLowerCase())));
    for (const label of Object.keys(documentReferences || {})) referenceLabels.add(label.toLowerCase());
    const definitions = blocks.filter(({ kind }) => kind === 'definitions').map((block) => block.source).join('\n');
    let previousLocked = true;
    for (const [index, { fragment, ...block }] of blocks.entries()) {
      const previous = blocks[index - 1];
      const following = blocks[index + 1];
      const indented = /^[ \t]+\S/m.test(block.source);
      const continuation = /^[ \t]+\S/.test(block.source) && previous?.kind === 'list'
        && block.start === previous.end + 1;
      const hasIndentedChild = following?.start === block.end + 1 && /^[ \t]+\S/.test(following.source);
      const nestedList = (block.kind === 'list' && (indented || hasIndentedChild)) || continuation;
      const links = block.kind === 'code' ? null : referenceLinks(block, fragment.firstElementChild,
        referenceLabels, documentReferences, definitions);
      const inlineMarkup = block.kind !== 'code'
        && needsMarkdown(links?.text ?? block.source, links ? new Set() : referenceLabels, block.kind === 'table');
      const locked = ['html', 'complex', 'indented-code', 'footnotes', 'definitions'].includes(block.kind)
        || (block.kind === 'code' && (window.markdownVisionReader.readCodeFence(firstLine(block.source))?.[2].trim()
          || !closedCodeBlock(block.source)?.closer))
        || inlineMarkup
        || (!['code', 'indented-code'].includes(block.kind)
          && block.source.includes('\n') && /^ {0,3}>/m.test(block.source))
        || (block.kind !== 'code' && /^>[ \t]*(?:>|[-+*][ \t]|\d+[.)][ \t])/m.test(block.source))
        || nestedList;
      const rendered = fragment.firstElementChild;
      const hasTasks = block.kind === 'list' && rendered?.querySelector('.markdown-task');
      const nested = nestedEditing?.start === block.start ? nestedEditing : null;
      // A plain block is read back from what the browser made of it, which
      // does not tell one kind of line break from another.
      const broken = !locked && block.kind !== 'code' && rendered?.querySelector('br');
      const closed = Boolean(locked || hasTasks || block.kind === 'table');
      const protectedBlock = Boolean(closed || broken || nested);
      if (!protectedBlock) {
        clearVisualRegions(fragment);
        block.regions = [];
      }
      const node = protectedBlock ? document.createElement('div') : rendered;
      if (!node) continue;
      if (!protectedBlock) {
        for (const { anchor, suffix, name, href } of links?.links || []) {
          anchor.dataset.referenceSuffix = suffix;
          anchor.dataset.referenceName = name;
          anchor.dataset.referenceHref = href;
        }
      }
      if (protectedBlock) {
        // Text is added beside a plain block from within it.
        if (previousLocked && closed) appendTypingLine(draft);
        node.contentEditable = 'false';
        node.className = 'visual-protected-block';
        if (block.kind === 'definitions' || (block.kind === 'html' && /^\s*<!--[\s\S]*?-->\s*$/.test(block.source))) node.hidden = true;
        if (fragment.childNodes.length) node.append(fragment);
        else node.textContent = interfaceText('Embedded content');
      }
      const id = String(index);
      node.dataset.visualBlock = id;
      draft.append(node);
      const record = { ...block, rawSource: source.value.slice(block.start, block.end), locked: protectedBlock, node };
      if (block.kind === 'list' && !protectedBlock) {
        const lines = block.source.split('\n');
        record.listItems = Array.from(node.children, (item, itemIndex) => {
          const line = lines[itemIndex];
          const info = window.markdownVisionReader.readListItem(line);
          item.dataset.listItem = String(itemIndex);
          return { line, html: item.innerHTML, prefix: info.prefix, trailing: info.body.match(/[ \t]*$/)[0] };
        });
      }
      const restoreCells = block.kind === 'table' ? setCellRegionsAside(rendered) : null;
      if (protectedBlock && !restoreCells) prepareVisualRegions(node);
      configureVisualBlock(record, rendered, { inlineMarkup, nestedList, referenceLabels });
      if (nested) node.dataset.nestedEditing = String(nested.cell);
      if (nested?.cell >= 0) {
        const cell = node.querySelectorAll('td,th')[nested.cell];
        if (cell?.dataset.directTableCell !== undefined) {
          block.editableCells = record.editableCells = record.editableCells.filter(({ index }) => String(index) !== cell.dataset.directTableCell);
          for (const name of ['data-direct-table-cell', 'contenteditable', 'role', 'aria-multiline', 'aria-label']) cell.removeAttribute(name);
        }
      }
      restoreCells?.();
      if (block.kind === 'complex' && /^H[12]$/.test(rendered?.tagName || '')) {
        configureSetextHeading(record, rendered);
      }
      if (protectedBlock) settleVisualBlock(record, rendered);
      visualBlocks.set(id, record);
      visualRanges.set(id, { start: block.start, end: block.end });
      previousLocked = closed;
    }
    nestedEditing = null;
    if (previousLocked && visualBlocks.size) appendTypingLine(draft);
    for (const block of visualBlocks.values()) configureNestedTableOptions(block);
    window.markdownVisionReader.containWideTables(draft, { surface: 'editorPreview' });
    window.markdownVisionReader.addCodeCopyButtons(draft);
    if (preview.contentEditable !== 'true') preview.contentEditable = 'true';
    if (preview.tabIndex !== 0) preview.tabIndex = 0;
    preview.replaceChildren(draft);
    window.MarkdownVisionTableColumns?.refit('editorPreview');
    window.markdownVisionReader.syncPictureSourcesToTheme(preview);
    for (const block of visualBlocks.values()) block.html = block.node.outerHTML;
    for (const field of preview.querySelectorAll('[data-mv-text]')) visualRegionList[field.dataset.mvText].html = field.innerHTML;
    lastVisualHtml = snapshotVisualHtml();
    visualBaseline = { html: lastVisualHtml, start: scope.start, markdown: renderSource };
    updateVisualSectionNavigation();
    updateTools();
    scheduleCounterpart();
  }

  function appendTypingLine(container) {
    const paragraph = document.createElement('p');
    paragraph.append(document.createElement('br'));
    container.append(paragraph);
  }

  function visualAction(label, action, index) {
    const button = document.createElement('button');
    button.type = 'button';
    setInterfaceLanguage(button);
    button.textContent = interfaceText(label);
    button.dataset.visualEdit = action;
    button.contentEditable = 'false';
    if (index !== undefined) button.dataset.index = String(index);
    return button;
  }

  function blockLines(markdown) {
    let start = 0;
    return markdown.split('\n').map((text) => {
      const line = { text, start, end: start + text.length };
      start = line.end + 1;
      return line;
    });
  }

  function countLines(text, limit = Number.MAX_SAFE_INTEGER) {
    const maxLines = Number.isSafeInteger(limit) && limit > 0 ? limit : Number.MAX_SAFE_INTEGER;
    let count = 1;
    let offset = -1;
    while (count < maxLines && (offset = text.indexOf('\n', offset + 1)) >= 0) count += 1;
    return count;
  }

  function editableTable(markdown, prefix = '') {
    const lines = blockLines(markdown);
    if (lines.some((line) => !line.text.startsWith(prefix))) return null;
    const rows = lines.map((line) => {
      const text = line.text.slice(prefix.length);
      return { ...line, text, start: line.start + prefix.length, cells: window.markdownVisionReader.tableCellRanges(text) };
    });
    const columns = rows[0].cells.length;
    if (columns < 1 || rows.length < 2 || rows[1].cells.length !== columns
        || !rows[1].cells.every(({ start, end }) => /^:?-+:?$/.test(rows[1].text.slice(start, end)))) return null;
    return rows;
  }

  function configureNestedTableOptions(block) {
    if (!block.tableRanges?.length) return;
    const tables = [...block.node.querySelectorAll('table')];
    if (tables.length !== block.tableRanges.length) return;
    for (const [index, table] of tables.entries()) {
      const { start, end } = block.tableRanges[index];
      const markdown = block.source.slice(start, end);
      const prefix = markdown.match(/^([ >]+)(?=\|)/)?.[1];
      if (!prefix || !blockLines(markdown).every(({ text }) => text.startsWith(prefix + '|'))) continue;
      const rows = editableTable(markdown, prefix);
      if (!rows || rows.length !== table.rows.length + 1
          || rows.some((row) => row.cells.length !== rows[0].cells.length)
          || [...table.rows].some((row) => row.cells.length !== rows[0].cells.length)
          || /<\/?(?:table|tbody|thead|tfoot|tr|th|td|caption|col|colgroup)\b/i.test(markdown)) continue;
      for (const [row, line] of [...table.rows].entries()) {
        for (const [column, cell] of [...line.cells].entries()) {
          cell.dataset.visualEdit = 'table-cell-nested';
          cell.dataset.row = String(row);
          cell.dataset.index = String(column);
          cell.dataset.nestedTable = String(index);
          cell.dataset.tableStructure = 'true';
          cell.tabIndex = 0;
          cell.title = interfaceText('Select a cell to edit it or change the table. Press Alt+Enter while typing.');
          setLocalizedAccessibleDescription(cell, 'Select a cell to edit it or change the table. Press Alt+Enter while typing.');
        }
      }
    }
  }

  function configureVisualBlock(block, rendered, { inlineMarkup, nestedList, referenceLabels }) {
    if (!block.locked) {
      if (block.kind === 'list') {
        for (const item of rendered.children) item.title = listItemHint;
      }
      for (const image of rendered.querySelectorAll('img')) image.tabIndex = 0;
      return;
    }
    const actions = document.createElement('div');
    actions.className = 'visual-block-actions';
    let reason = 'This block contains formatting that needs to be edited in Markdown.';
    if (block.kind === 'code' || block.kind === 'indented-code') {
      const code = closedCodeBlock(block.source);
      if (code) {
        const field = document.createElement('textarea');
        field.className = 'visual-code-editor';
        if (/^json(?:\s|$)/i.test(code.opener?.[2].trim() || '')) {
          field.dataset.json = '';
          field.setAttribute('aria-keyshortcuts', 'Alt+Enter');
          rendered.classList.add('visual-json-frame');
          field.addEventListener('scroll', () => paintJsonIssues(field, jsonState(field).result?.issues), { passive: true });
        }
        setLocalizedAccessibleLabel(field, 'Code contents');
        field.spellcheck = false;
        field.autocapitalize = 'off';
        field.wrap = 'off';
        field.value = code.body;
        const info = code.opener?.[2].trim().split(/\s+/, 1)[0] || '';
        const wrapper = document.createElement('span');
        wrapper.className = 'code-field';
        field.dataset.codeLanguage = info;
        const host = document.createElement('span');
        host.className = 'code-color-mirror';
        host.setAttribute('aria-hidden', 'true');
        const widthMirror = document.createElement('span');
        widthMirror.className = 'code-width-mirror';
        widthMirror.setAttribute('aria-hidden', 'true');
        wrapper.append(host, field, widthMirror);
        rendered.classList.add('visual-code-frame');
        rendered.replaceChildren(wrapper);
        resizeCodeEditor(field);
        if (field.matches('[data-json]')) {
          createJsonTools(field, rendered);
          showJsonResult(field);
        }
        reason = code.indented
          ? 'Type directly to edit this indented code block.'
          : 'Type directly in the code block to edit its contents. Use Markdown to edit the lines that mark where it starts and ends.';
      }
    } else if (block.kind === 'list' && !inlineMarkup) {
      reason = nestedList
        ? 'Use Edit item to change the text. To change the nesting, edit the list in Markdown.'
        : 'Use Edit item or the checkboxes to change this list.';
      const lines = blockLines(block.source);
      const items = [...rendered.querySelectorAll('li')];
      const region = (item) => item.querySelector(':scope > [data-mv-text], :scope > p > [data-mv-text]');
      for (const [index, item] of items.entries()) {
        const checkbox = item.querySelector(':scope > input[type="checkbox"]');
        const parsed = lines[index] && window.markdownVisionReader.readListItem(lines[index].text);
        if (checkbox && parsed?.task) {
          checkbox.disabled = false;
          // A parent list item can contain nested list items and editor
          // buttons. Its checkbox should be named by its own text only.
          const labelText = (node) => {
            if (node.nodeType === Node.TEXT_NODE) return node.data;
            if (node.nodeType !== Node.ELEMENT_NODE
                || node.matches('ul,ol,button,[hidden],[aria-hidden="true"],.visual-block-actions')) return '';
            return [...node.childNodes].map(labelText).join('');
          };
          const taskText = [...item.childNodes].map(labelText).join('').trim();
          if (taskText) {
            checkbox.setAttribute('aria-label', taskText);
            checkbox.removeAttribute('aria-labelledby');
            checkbox.lang = '';
          } else {
            setLocalizedAccessibleLabel(checkbox, 'Task');
          }
          checkbox.dataset.visualEdit = 'task';
          checkbox.dataset.index = String(index);
        }
        if (!region(item)) {
          item.insertBefore(visualAction('Edit item', nestedList ? 'list-text' : 'list-item', index),
            item.querySelector(':scope > ul, :scope > ol'));
        }
        if (lines.length === items.length && lines.every((line) => {
          const item = window.markdownVisionReader.readListItem(line.text);
          return item && !item.indent.includes('\t');
        })) {
          item.insertBefore(visualAction('List options', 'list-structure', index),
            item.querySelector(':scope > ul, :scope > ol'));
        }
      }
    } else if (block.kind === 'table') {
      reason = 'This table needs to be edited in Markdown.';
      const rows = editableTable(block.source);
      const displayed = [...rendered.rows];
      const markup = window.markdownVisionReader.withoutInlineCode(block.source);
      if (rows && displayed.length === rows.length - 1 && displayed.every((row) => row.cells.length === rows[0].cells.length)
          && !/<\/?(?:table|tbody|thead|tfoot|tr|th|td|caption|col|colgroup)\b/i.test(markup)) {
        const rectangular = rows.every((row) => row.cells.length === rows[0].cells.length);
        const tableStructure = rectangular && !inlineMarkup ? 'true' : 'alignment';
        const editableCells = [];
        for (const [row, line] of displayed.entries()) {
          const raw = rows[row ? row + 1 : 0];
          for (const [column, cell] of [...line.cells].entries()) {
            cell.tabIndex = 0;
            cell.dataset.row = String(row);
            cell.dataset.index = String(column);
            if (!raw.cells[column]) {
              cell.dataset.visualEdit = 'table-cell';
              cell.title = interfaceText('Add text to this empty cell');
              setLocalizedAccessibleDescription(cell, 'Add text to this empty cell');
              continue;
            }
            const { start, end } = raw.cells[column];
            const markdown = raw.text.slice(start, end);
            const emphasisOnly = cell.querySelector(cellEmphasis)
              && [...cell.querySelectorAll('*')].every((node) => node.matches(cellEmphasis + ',br') && !node.attributes.length);
            const imageMarkup = cell.querySelector('img')
              && [...cell.childNodes].every(supportedImageCellNode);
            const checkedMarkdown = emphasisOnly ? markdown.replace(/<\/?(?:strong|em|b|i|s|del|strike|mark|ins|u|sub|sup)>/gi, '') : markdown;
            const sourceOnly = needsMarkdown(checkedMarkdown, referenceLabels, true);
            cell.title = interfaceText(sourceOnly ? 'Edit this cell in Markdown' : 'Edit table cell');
            setLocalizedAccessibleDescription(cell, sourceOnly ? 'Edit this cell in Markdown' : 'Edit table cell');
            cell.dataset.visualEdit = sourceOnly ? 'table-cell-source' : 'table-cell';
            if (!sourceOnly) reason = 'Select a cell to edit it. You can edit the underlying table in Markdown.';
            if (sourceOnly) {
              const value = window.markdownVisionReader.withoutInlineCode(raw.text.slice(start, end));
              cell.dataset.visualRestriction = /<\/?[a-z][\w:-]*(?=[ \t/>])/i.test(value)
                ? 'This cell contains HTML. Edit this cell in Markdown.'
                : 'This cell uses Markdown references. Edit this cell in Markdown.';
            }
            cell.dataset.tableStructure = tableStructure;
            if (!sourceOnly && (emphasisOnly || imageMarkup || [...cell.childNodes].every((child) =>
              child.nodeType === Node.TEXT_NODE || child.nodeName === 'BR'))) {
              let textMap = null;
              if (!emphasisOnly && !imageMarkup) {
                textMap = tableCellTextMap(markdown);
                if (!textMap || textMap.text !== renderedCellText(cell)) textMap = null;
              }
              if (emphasisOnly || imageMarkup || textMap) {
                const index = editableCells.length;
                const entry = { index, start: raw.start + start, length: markdown.length };
                if (emphasisOnly || imageMarkup) entry.markup = cell.innerHTML;
                else {
                  entry.text = textMap.text;
                  entry.segments = textMap.segments;
                }
                editableCells.push(entry);
                cell.dataset.directTableCell = String(index);
                cell.contentEditable = 'true';
                cell.setAttribute('role', 'textbox');
                setLocalizedAccessibleLabel(cell, 'Edit table cell');
                cell.setAttribute('aria-multiline', 'true');
                cell.title = interfaceText('Type to edit this cell. Press Alt+Enter for table options.');
                setLocalizedAccessibleDescription(cell, 'Type to edit this cell. Press Alt+Enter for table options.');
                reason = 'Type directly in plain cells. Use table options or edit the Markdown for more complex content.';
              }
            }
          }
        }
        if (editableCells.length) block.editableCells = editableCells;
        actions.append(visualAction('Table options', 'table-options'));
      }
    } else if (block.kind === 'footnotes') {
      const notes = block.node.querySelectorAll('.footnotes-list > li');
      for (const note of visualInlineNotes) notes[note.index]?.append(visualAction('Edit note', 'footnote-text', note.index));
    } else if (block.kind === 'html') {
      reason = 'This layout uses HTML. Edit it in Markdown.';
    }
    block.node.dataset.visualRestriction = reason;
    const sourceAction = visualAction('Edit in Markdown', 'source');
    sourceAction.title = interfaceText(reason);
    actions.append(sourceAction);
    block.node.append(actions);
  }

  // ---- Text that is edited in place (see visual-regions.js) ----

  let visualRegionList = [];
  let visualInlineNotes = [];
  let visualTextEnvironment = null;
  let nextVisualRegion = 0;
  const renderVisualText = (markdown) => window.markdownVisionReader.renderVisualText(markdown, visualTextEnvironment);

  // Gives each block the regions whose source it holds. A note's text is shown
  // at the end of the document, but its source is where it was written.
  function shareVisualRegions(blocks) {
    const ordered = blocks.map((block) => {
      block.regions = [];
      return block;
    }).sort((left, right) => left.renderStart - right.renderStart);
    for (const region of visualRegionList) {
      let low = 0;
      let high = ordered.length - 1;
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (ordered[middle].renderStart <= region.start) low = middle;
        else high = middle - 1;
      }
      const block = ordered[low];
      region.from = region.start - block.renderStart;
      region.to = region.end - block.renderStart;
      if (region.from >= 0 && region.to <= block.source.length) block.regions.push(region);
      else region.lost = true;
    }
  }

  function clearVisualRegions(root) {
    for (const field of root.querySelectorAll('[data-mv-text]')) {
      if (field.matches('code')) field.removeAttribute('data-mv-text');
      else field.replaceWith(...field.childNodes);
    }
    for (const node of root.querySelectorAll('[data-mv-src]')) {
      node.removeAttribute('data-mv-src');
      if (node.matches('.footnote-ref')) node.removeAttribute('contenteditable');
    }
    root.normalize();
  }

  // A region is editable if what is shown can be written back as it was.
  function prepareVisualRegions(root) {
    for (const field of root.querySelectorAll('[data-mv-text]')) {
      const region = visualRegionList[field.dataset.mvText];
      const outer = field.parentElement.closest('[data-mv-text]');
      if (!region || region.lost || outer || visualRegions.serialize(field, region) !== region.content) {
        if (region) region.lost = true;
        if (field.matches('code')) field.removeAttribute('data-mv-text');
        else field.replaceWith(...field.childNodes);
        continue;
      }
      field.dataset.editableListLink = region.id;
      field.contentEditable = region.kind === 'code' ? 'plaintext-only' : 'true';
      field.setAttribute('role', 'textbox');
      field.spellcheck = region.kind !== 'code';
      const label = region.kind === 'code' ? 'Code contents' : region.kind === 'cell' ? 'Edit table cell'
        : region.kind === 'heading' ? 'Edit heading text' : region.item ? 'Edit list item text'
          : region.quoted ? 'Edit quoted text' : 'Edit text';
      setLocalizedAccessibleLabel(field, label);
      if (region.kind === 'code' || region.kind === 'cell') field.setAttribute('aria-multiline', 'true');
    }
  }

  // A table's cells are first offered as plain cells. The others are regions.
  function setCellRegionsAside(table) {
    const aside = [];
    for (const cell of table.querySelectorAll('th,td')) {
      if (!cell.querySelector('[data-mv-text]')) continue;
      aside.push({ cell, content: cell.cloneNode(true) });
      clearVisualRegions(cell);
    }
    return () => {
      for (const { cell, content } of aside) {
        if (cell.hasAttribute('data-direct-table-cell')) continue;
        prepareVisualRegions(content);
        if (!content.querySelector('[data-mv-text]')) continue;
        cell.replaceChildren(...content.childNodes);
        cell.dataset.visualEdit = 'table-cell';
        delete cell.dataset.visualRestriction;
        cell.removeAttribute('tabindex');
        cell.title = interfaceText('Type in the cell text. Press Alt+Enter for cell options.');
        setLocalizedAccessibleDescription(cell, 'Type in the cell text. Press Alt+Enter for cell options.');
      }
    };
  }

  // A block whose text is all editable needs no way out to the Markdown.
  function settleVisualBlock(block, rendered) {
    for (const checkbox of block.node.querySelectorAll('li.markdown-task input[type="checkbox"]:not([data-visual-edit])')) {
      const field = checkbox.parentElement.querySelector(':scope > [data-mv-text]');
      if (!field) continue;
      checkbox.disabled = false;
      checkbox.dataset.visualEdit = 'region-task';
      checkbox.dataset.index = field.dataset.mvText;
      const text = field.textContent.trim();
      if (!text) continue;
      checkbox.setAttribute('aria-label', text);
      checkbox.removeAttribute('aria-labelledby');
      checkbox.lang = '';
    }
    if (!rendered || block.node.hidden) return;
    const actions = block.node.querySelector(':scope > .visual-block-actions');
    const walker = document.createTreeWalker(rendered, NodeFilter.SHOW_TEXT);
    let covered = true;
    while (covered && walker.nextNode()) {
      const node = walker.currentNode;
      covered = !node.data.trim() || Boolean(node.parentElement.closest('[data-mv-text],[data-direct-table-cell],[data-visual-edit],'
        + 'button,textarea,.code-field,.json-tools,.markdown-alert-title,.footnote-backref'))
        || Boolean(node.parentElement.closest('li')?.querySelector(':scope > [data-visual-edit="footnote-text"]'));
    }
    const structure = block.kind === 'html' && (!rendered.querySelector('[data-mv-text]')
      || [...rendered.querySelectorAll('img,video,audio,iframe,svg,object')].some((item) => !item.closest('[data-mv-text],button')));
    if (structure || (block.kind === 'html' && !covered)) {
      if (block.node.querySelector('[data-mv-text]')) {
        block.node.dataset.visualRestriction = 'Edit the text directly. Edit the surrounding structure in Markdown.';
      }
      return;
    }
    if (!covered) return;
    delete block.node.dataset.visualRestriction;
    actions?.querySelector('[data-visual-edit="source"]')?.remove();
    if (actions && !actions.children.length) actions.remove();
    block.node.classList.add('visual-editable-block');
  }

  function visualRegionField(node) {
    const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    const field = element?.closest('[data-mv-text]');
    return field && preview.contains(field) ? field : null;
  }

  // The region that holds all of a range.
  function regionOfRange(range) {
    const field = range && visualRegionField(range.startContainer);
    return field && field === visualRegionField(range.endContainer) ? field : null;
  }

  const regionOf = (field) => visualRegionList[field.dataset.mvText]
    || [...visualBlocks.values()].flatMap((block) => block.regions).find((region) => region.id === field.dataset.mvText);

  function visualRegionAt(position) {
    const base = visualScope?.start ?? 0;
    let best = null;
    for (const field of preview.querySelectorAll('[data-mv-text]')) {
      const region = regionOf(field);
      if (base + region.end >= position && (!best || region.start < best.region.start)) best = { field, region };
    }
    return best?.field || null;
  }

  // Puts the caret where a place in the source is shown, and `offset`
  // characters further on.
  function placeSourceCaret(position, offset = 0, typed = '') {
    const node = [...preview.children].find((block) => {
      const span = visualRanges.get(block.dataset.visualBlock);
      return span && span.start <= position && span.end >= position;
    });
    if (!node) return;
    const base = visualScope?.start ?? 0;
    const field = node.matches('.visual-protected-block') && [...node.querySelectorAll('[data-mv-text]')].find((entry) => {
      const region = regionOf(entry);
      return base + region.start === position || (!region.content && base + region.end === position);
    });
    if (field) { placeVisualCaret(field, Math.min(offset, field.textContent.length)); return; }
    const before = window.markdownVisionReader.renderBlocks(source.value.slice(visualRanges.get(node.dataset.visualBlock).start, position));
    const template = document.createElement('template');
    let remaining = Math.min(compact(visibleText(node)).length, compact(before.map((block) => {
      template.innerHTML = block.html;
      return visibleText(template.content);
    }).join('')).length);
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const current = walker.currentNode;
      if (!visibleText(current)) continue;
      const here = compact(current.data).length;
      if (here < remaining || !here) { remaining -= here; continue; }
      let at = 0;
      for (; remaining > 0 && at < current.length; at += 1) if (compact(current.data[at])) remaining -= 1;
      while (/\s$/.test(typed) && at < current.length && /\s/.test(current.data[at])) at += 1;
      const holder = visualRegionField(current);
      if (holder) placeVisualCaret(holder, Math.min(textOffset(holder, current, at) + offset, holder.textContent.length));
      else {
        preview.focus({ preventScroll: true });
        const point = offset ? pointAtTextOffset(node, Math.min(textOffset(node, current, at) + offset, node.textContent.length), true) : [current, at];
        window.getSelection().collapse(...point);
      }
      break;
    }
    updateTools();
  }

  // A point in a text, as an offset in the Markdown as it now is.
  function regionSourceOffset(field, node, offset) {
    const region = regionOf(field);
    const record = [...visualBlocks].find(([, block]) => block.regions?.includes(region));
    const start = record && visualRanges.get(record[0])?.start;
    if (start === undefined) return null;
    let at = start + region.from;
    const shown = new Map([...preview.querySelectorAll('[data-mv-text]')].map((entry) => [entry.dataset.mvText, entry]));
    for (const other of record[1].regions) {
      if (other === region || other.from > region.from) continue;
      const edited = shown.get(String(other.id));
      if (!edited || edited.innerHTML === other.html) continue;
      at += visualRegions.toSource(visualRegions.serialize(edited, other, renderVisualText), other).length - (other.to - other.from);
    }
    const within = visualRegions.sourceOffsetAt(field, region, (range, after) => range[after ? 'setStart' : 'setEnd'](node, offset));
    return within < 0 ? null : at + within;
  }

  // The text that shows a place in the Markdown, and where in it.
  function regionPointAt(position) {
    const base = visualScope?.start ?? 0;
    for (const { locked, start, end } of visualBlocks.values()) if (!locked && position >= start && position <= end) return null;
    let nearest = null;
    let distance = Infinity;
    for (const field of preview.querySelectorAll('[data-mv-text]')) {
      const region = regionOf(field);
      if (region.pending) continue;
      const away = Math.max(base + region.start - position, position - base - region.end, 0);
      if (away < distance) { nearest = { field, region }; distance = away; }
      if (!away) break;
    }
    return nearest && { field: nearest.field, offset: visualRegions.textOffsetAt(nearest.region, Math.max(position - base, nearest.region.start)) };
  }

  // Gives the keyboard to the text that holds the selection.
  function focusVisualSelection() {
    const selection = window.getSelection();
    const range = currentVisualRange();
    const field = range && (regionOfRange(range) || directEditableTableCell(range));
    if (!field) { preview.focus({ preventScroll: true }); return; }
    const points = [selection.anchorNode, selection.anchorOffset, selection.focusNode, selection.focusOffset];
    field.focus({ preventScroll: true });
    selection.setBaseAndExtent(...points);
  }

  function placeVisualCaret(field, offset = 0) {
    field.focus({ preventScroll: true });
    window.getSelection().collapse(...(field.textContent ? pointAtTextOffset(field, offset, true) : [field, 0]));
    field.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    updateTools();
  }

  // One plain block to be shown as nested ones are, each text in it a field of
  // its own: where it starts, and the number of the table cell meant, or -1.
  let nestedEditing = null;

  // The item, cell or whole block that holds all of a range and can be shown so.
  function nestedHolder(range) {
    const elementOf = (node) => node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    if (!range || regionOfRange(range)) return null;
    const cell = directEditableTableCell(range);
    if (cell) return cell;
    const [block, other] = selectedVisualBlocks(range);
    if (!block || other || !block.matches('p,div,h1,h2,h3,h4,h5,h6,blockquote,ul,ol')
        || block.matches('.visual-protected-block') || !block.textContent.trim()) return null;
    if (!block.matches('ul,ol')) return block;
    const item = elementOf(range.startContainer).closest('li');
    return item && block.contains(item) && item === elementOf(range.endContainer).closest('li') ? item : null;
  }

  // Shows the block that holds a selection as nested ones are, for what a
  // plain one cannot hold or do. Returns the field that has the selection.
  function openNestedEditing(range) {
    const holder = nestedHolder(range);
    if (!holder) return null;
    const block = holder.closest('[data-visual-block]') || holder;
    const isCell = holder.matches('td,th');
    const index = holder === block ? -1 : [...block.querySelectorAll(isCell ? 'td,th' : 'li')].indexOf(holder);
    // A quote's text stands after a line break of its own.
    const lead = /^\s*/.exec(holder.textContent)[0].length;
    const start = Math.max(0, textOffset(holder, range.startContainer, range.startOffset) - lead);
    const end = Math.max(start, textOffset(holder, range.endContainer, range.endOffset) - lead);
    if (!syncVisualDraft()) return null;
    const span = visualRanges.get(block.dataset.visualBlock);
    if (!span) return null;
    const top = preview.scrollTop;
    nestedEditing = { start: span.start, cell: isCell ? index : -1 };
    previewSource = null;
    updatePreview();
    preview.scrollTop = top;
    const shown = [...preview.children].find((node) => node.dataset.nestedEditing !== undefined
      && visualRanges.get(node.dataset.visualBlock)?.start === span.start);
    const place = index < 0 ? shown : shown?.querySelectorAll(isCell ? 'td,th' : 'li')[index];
    const field = place?.querySelector('[data-mv-text]');
    if (!field) return null;
    field.focus({ preventScroll: true });
    const { length } = field.textContent;
    selectTextOffsets(field, Math.min(start, length), Math.min(end, length));
    return field;
  }

  // Shows the source as it now is, so that each region's place in it is known.
  function freshVisualRegion(field) {
    const selection = currentVisualRange();
    const inside = selection && field.contains(selection.startContainer) && field.contains(selection.endContainer);
    const start = inside ? textOffset(field, selection.startContainer, selection.startOffset) : 0;
    const end = inside ? textOffset(field, selection.endContainer, selection.endOffset) : start;
    if (!syncVisualDraft()) return null;
    const top = preview.scrollTop;
    const block = field.closest('[data-visual-block]');
    if (block?.dataset.nestedEditing !== undefined) {
      nestedEditing = { start: visualRanges.get(block.dataset.visualBlock)?.start, cell: Number(block.dataset.nestedEditing) };
    }
    previewSource = null;
    updatePreview();
    preview.scrollTop = top;
    const fresh = preview.querySelector('[data-mv-text="' + field.dataset.mvText + '"]');
    if (!fresh) return null;
    fresh.focus({ preventScroll: true });
    if (fresh.textContent) selectTextOffsets(fresh, start, end);
    else window.getSelection().collapse(fresh, 0);
    const region = regionOf(fresh);
    const base = visualScope?.start ?? 0;
    return { field: fresh, region, base, start: base + region.start, end: base + region.end, lineEnd: base + (region.lineEnd ?? region.end) };
  }

  // The content of a part of a region, with formatting closed where it is cut.
  function regionPart(field, region, setRange) {
    const range = document.createRange();
    range.selectNodeContents(field);
    setRange(range);
    const part = field.cloneNode(false);
    part.append(range.cloneContents());
    return visualRegions.serialize(part, region, renderVisualText);
  }

  const withPrefix = (content, prefix) => content.split('\n')
    .map((line, index) => index ? prefix + visualRegions.protectLine(line).trimStart() : visualRegions.protectLine(line)).join('\n');

  // What a new item after this one begins with.
  function nextItemPrefix(item) {
    const before = visualRegions.continuation(item.prefix.slice(0, item.markerStart));
    return before + item.prefix.slice(item.markerStart).replace(/^\d+/, (number) => String(Number(number) + 1))
      + (item.task ? '[ ] ' : '');
  }

  const isEmptyField = (field) => !field.textContent.trim() && !field.querySelector('img,video,iframe,[data-mv-src]');

  function leaveVisualBlock(field) {
    const block = field.closest('[data-visual-block]');
    let next = block.nextElementSibling;
    if (!next?.matches('p') || next.textContent.trim() || next.querySelector('img,video,iframe')) {
      next = document.createElement('p');
      next.append(document.createElement('br'));
      block.after(next);
    }
    preview.focus({ preventScroll: true });
    window.getSelection().collapse(next, 0);
    updateTools();
  }

  function removePendingRegion(field) {
    (field.closest('[data-mv-pending]') || field).remove();
  }

  // Enter: a new item in a list, a new paragraph elsewhere.
  function splitVisualRegion(field) {
    if (regionOf(field).pending) {
      const empty = isEmptyField(field);
      if (empty) {
        const from = field.closest('[data-visual-block]');
        const stay = from.querySelector('[data-mv-text]');
        removePendingRegion(field);
        leaveVisualBlock(stay);
        return;
      }
    }
    const range = currentVisualRange();
    if (!range.collapsed) range.deleteContents();
    markVisualDomDirty(field);
    const at = freshVisualRegion(field);
    if (!at) return;
    const { region, base } = at;
    const { item } = region;
    const inItem = region.first && item?.prefix;
    if (isEmptyField(at.field)) {
      if (!inItem) { leaveVisualBlock(at.field); return; }
      const lineStart = base + item.start;
      const prefix = item.parent?.prefix ? nextItemPrefix(item.parent)
        : visualRegions.continuation(item.prefix.slice(0, item.markerStart)).trimEnd();
      applyVisualPatch(lineStart, at.lineEnd, prefix);
      const next = item.parent?.prefix ? visualRegionAt(lineStart + prefix.length) : null;
      if (next) placeVisualCaret(next);
      else {
        const before = [...preview.children].findLast((node) => visualRanges.get(node.dataset.visualBlock)?.end <= lineStart);
        if (before) leaveVisualBlock(before);
      }
      return;
    }
    const caret = currentVisualRange();
    const head = regionPart(at.field, region, (part) => part.setEnd(caret.startContainer, caret.startOffset));
    const tail = regionPart(at.field, region, (part) => part.setStart(caret.startContainer, caret.startOffset)).trimStart();
    const blank = region.next.trimEnd();
    const separator = inItem ? (region.loose ? '\n' + blank : '') + '\n' + nextItemPrefix(item)
      : '\n' + blank + '\n' + region.next;
    if (!tail && !inItem) {
      // Markdown has no empty paragraph: this one is written with its text.
      const record = [...visualBlocks.values()].find((block) => block.regions.includes(region));
      const pending = { kind: 'text', content: '', pieces: [], nodes: new Map(), item, quoted: region.quoted, prefix: region.next,
        next: region.next, lead: separator, lines: [], pending: true, html: '', id: 'new-' + nextVisualRegion++,
        start: region.lineEnd, end: region.lineEnd };
      pending.from = pending.to = region.lineEnd - record.renderStart;
      record.regions.push(pending);
      const paragraph = document.createElement('p');
      paragraph.dataset.mvPending = '';
      const span = document.createElement('span');
      span.dataset.mvText = span.dataset.editableListLink = pending.id;
      span.contentEditable = 'true';
      span.setAttribute('role', 'textbox');
      setLocalizedAccessibleLabel(span, 'Edit text');
      paragraph.append(span);
      (at.field.closest('p,h1,h2,h3,h4,h5,h6') || at.field).after(paragraph);
      placeVisualCaret(span);
      return;
    }
    const before = withPrefix(head.trimEnd(), region.next);
    applyVisualPatch(at.start, at.lineEnd, (before ? region.lead : '') + before + separator + withPrefix(tail, region.next));
    placeSourceCaret(at.start + (before ? region.lead.length : 0) + before.length + separator.length);
  }

  // Makes an item, or a heading, plain text where it stands.
  function plainVisualRegion(at) {
    const { region, base } = at;
    const { item } = region;
    const content = withPrefix(region.content, region.next);
    if (region.level) {
      const prefix = region.prefix.replace(/#{1,6}[ \t]*$/, '');
      applyVisualPatch(at.start - (region.prefix.length - prefix.length), at.lineEnd, content);
      placeSourceCaret(at.start - (region.prefix.length - prefix.length));
      return;
    }
    const outside = visualRegions.continuation(item.prefix.slice(0, item.markerStart));
    const start = base + item.start;
    const gap = item === item.list.items[0] ? '' : outside.trimEnd() + '\n';
    const more = source.value[at.lineEnd] === '\n' && !hasBlankLineAfter(source.value, at.lineEnd) ? '\n' + outside.trimEnd() : '';
    applyVisualPatch(start, at.lineEnd, gap + outside + content + more);
    const position = start + gap.length + outside.length;
    placeSourceCaret(position);
  }

  // Backspace at the start of a region, Delete at the end of one.
  function joinVisualRegions(field, forward) {
    const block = field.closest('[data-visual-block]');
    const fields = [...block.querySelectorAll('[data-mv-text]')];
    const textual = (entry) => entry && ['heading', 'text'].includes(regionOf(entry).kind);
    const first = forward ? field : fields[fields.indexOf(field) - 1];
    const second = forward ? fields[fields.indexOf(field) + 1] : field;
    if (!textual(field)) return;
    if (regionOf(field).pending && !forward) {
      removePendingRegion(field);
      if (first) placeVisualCaret(first, first.textContent.length);
      return;
    }
    if (!forward && (regionOf(field).level || (!textual(first) && regionOf(field).item?.prefix && regionOf(field).first))) {
      const at = freshVisualRegion(field);
      if (at) plainVisualRegion(at);
      return;
    }
    if (!forward && !first && regionOf(field).quoted) {
      runRegionBlockCommand('quote', field);
      return;
    }
    if (forward ? !second : !first) {
      const neighbor = forward ? block.nextElementSibling : block.previousElementSibling;
      if (neighbor) joinVisualBlocks(forward ? block : neighbor, forward ? neighbor : block);
      return;
    }
    if (!textual(first) || !textual(second) || regionOf(second).pending) return;
    const ids = [first.dataset.mvText, second.dataset.mvText];
    const at = freshVisualRegion(first);
    const next = at && preview.querySelector('[data-mv-text="' + ids[1] + '"]');
    if (!next || ids[0] !== at.field.dataset.mvText) return;
    const region = regionOf(next);
    const { length } = at.field.textContent;
    const joined = [at.region.content, region.content].filter(Boolean).join('');
    const text = (at.region.content || !joined ? '' : at.region.lead) + withPrefix(joined, at.region.next);
    applyVisualPatch(at.start, at.base + region.lineEnd, text);
    placeSourceCaret(at.start, length);
  }

  // Joins the text at the end of a block to the text at the start of the next.
  function joinVisualBlocks(first, second) {
    const edge = (node, last) => {
      if (!node.matches('.visual-protected-block')) return node.matches('p,h1,h2,h3,h4,h5,h6,blockquote,ul,ol') ? node : null;
      const field = [...node.querySelectorAll('[data-mv-text],[data-direct-table-cell],.visual-code-editor')].at(last ? -1 : 0);
      return field?.matches('[data-mv-text]') && ['heading', 'text'].includes(regionOf(field).kind) ? field : null;
    };
    const [from, to] = [edge(first, true), edge(second, false)];
    // An empty paragraph beside something else just goes away.
    const [gap, other] = isEmptyField(first) && !from?.matches('[data-mv-text]') ? [first, to] : isEmptyField(second) ? [second, from] : [];
    if (gap && !other) return false;
    if (!gap && (!from || !to)) return false;
    const range = document.createRange();
    const end = (node) => node.textContent ? pointAtTextOffset(node, node.textContent.length, true) : [node, 0];
    if (gap === first) {
      first.remove();
      markVisualDomDirty(other);
      syncVisualDraft();
      if (other.matches('[data-mv-text]')) placeVisualCaret(other);
      else window.getSelection().collapse(...pointAtTextOffset(other, 0));
      updateTools();
      return true;
    }
    range.setStart(...end(from));
    range.setEnd(...(to?.textContent ? pointAtTextOffset(to, 0) : [second, 0]));
    if (gap === second) {
      second.remove();
      markVisualDomDirty(from);
      syncVisualDraft();
      if (from.matches('[data-mv-text]')) placeVisualCaret(from, from.textContent.length);
      else window.getSelection().collapse(range.startContainer, range.startOffset);
      updateTools();
      return true;
    }
    replaceVisualAcross(range);
    return true;
  }

  // Tab and Shift+Tab in any list.
  function indentVisualRegion(field, outdent) {
    const { item } = regionOf(field);
    if (!item?.prefix || (outdent ? !item.parent?.prefix : item.list.items.indexOf(item) < 1)) return false;
    const at = freshVisualRegion(field);
    if (!at) return false;
    const current = at.region.item;
    const { parent } = current;
    const previous = current.list.items[current.list.items.indexOf(current) - 1];
    const column = outdent ? parent.markerStart : current.markerStart;
    const width = outdent ? current.markerStart - parent.markerStart : previous.prefix.length - previous.markerStart;
    const start = at.base + current.start;
    const end = at.base + current.end;
    const lines = source.value.slice(start, end).split('\n').map((line, index) => {
      const before = index ? line.slice(0, column) : visualRegions.continuation(line.slice(0, column));
      let rest = line.slice(column);
      if (outdent) rest = index ? rest.replace(new RegExp('^[ \\t]{0,' + width + '}'), '') : line.slice(current.markerStart);
      else if (rest) rest = ' '.repeat(width) + (index ? rest : rest.replace(/^\d+/, '1'));
      return before + rest;
    });
    const caret = currentVisualRange();
    const offset = textOffset(at.field, caret.startContainer, caret.startOffset);
    applyVisualPatch(start, end, lines.join('\n'));
    const moved = preview.querySelector('[data-mv-text="' + at.region.id + '"]');
    if (moved) placeVisualCaret(moved, offset);
    return true;
  }

  const regionBlockCommands = new Set(['heading', 'list', 'ordered', 'task', 'quote', 'codeblock', 'divider', 'alert']);
  const regionInlineCommands = new Set([...tableInlineCommands, 'spoiler', 'link', 'video']);
  const blockInsertions = new Set(['divider', 'table']);
  // What a selection that takes in tables, code or nested text can be given.
  const acrossInlineCommands = new Set([...tableInlineCommands, 'spoiler']);
  const acrossLineCommands = new Set(['heading', 'list', 'ordered', 'task', 'quote', 'codeblock']);
  const acrossAllows = (command) => blockInsertions.has(command) || acrossInlineCommands.has(command)
    || acrossLineCommands.has(command) || command === 'alert';

  // Whether a command can do anything where no text is a field of its own.
  const nestedCommands = { heading: 'ul,ol,blockquote', codeblock: 'ul,ol', list: 'blockquote', ordered: 'blockquote', task: 'blockquote' };
  function plainBlocksAllow(command, range) {
    const inside = nestedCommands[command];
    const targets = inside ? visualTargets(range) : [];
    return !targets.length || !targets.every((node) => node.matches(inside)) || Boolean(nestedHolder(range));
  }

  function plainCellAllows(command, range) {
    if (blockInsertions.has(command)) return true;
    const cell = directEditableTableCell(range);
    if (!cell || !regionInlineCommands.has(command)) return false;
    return command === 'code' || range.collapsed || !tableSelectionContainsCode(range, cell);
  }

  // Block formats for a selection that takes in tables, code or nested text:
  // given to the lines of its source, as to a whole document.
  function formatVisualLines(command, range) {
    range = range.cloneRange();
    separateVisualHosts();
    const nodes = selectedVisualBlocks(range);
    const edge = (container, node) => {
      const element = container.nodeType === Node.ELEMENT_NODE ? container : container.parentElement;
      const field = visualRegionField(container);
      const item = node.matches('ul,ol') ? element.closest('li') : null;
      return { node, id: field && regionOf(field).kind !== 'code' && !tableCellAt(field) && !regionOf(field).pending ? field.dataset.mvText : null,
        item: item && node.contains(item) ? [...node.children].indexOf(item) : -1 };
    };
    if (!nodes.length) return;
    const edges = [edge(range.startContainer, nodes[0]), edge(range.endContainer, nodes.at(-1))];
    if (!syncVisualDraft()) return;
    const spans = nodes.map((node) => visualRanges.get(node.dataset.visualBlock)).filter(Boolean);
    if (!spans.length) return;
    edges.forEach((entry, index) => { entry.span = visualRanges.get(entry.node.dataset.visualBlock) || spans.at(index ? -1 : 0); });
    previewSource = null;
    updatePreview();
    const { value } = source;
    const base = visualScope?.start ?? 0;
    const place = ({ id, item, span }, last) => {
      const region = id === null ? null : visualRegionList[id];
      if (region) return base + (last ? region.lineEnd ?? region.end : region.start);
      if (item >= 0) {
        let at = span.start;
        for (let line = 0; line < item; line += 1) at = value.indexOf('\n', at) + 1;
        return at;
      }
      return last ? span.end : span.start;
    };
    const first = value.lastIndexOf('\n', place(edges[0], false) - 1) + 1;
    const lineEnd = value.indexOf('\n', Math.max(first, place(edges[1], true)));
    const last = lineEnd < 0 ? value.length : lineEnd;
    const text = formatLines(command, value.slice(first, last), { visual: true, followed: last < value.length,
      readFence: window.markdownVisionReader.readCodeFence });
    applyVisualPatch(first, last, text);
    const shown = [...preview.children].filter((node) => {
      const span = visualRanges.get(node.dataset.visualBlock);
      return span && span.end > first && span.start < first + text.length;
    });
    if (!shown.length) return;
    joinVisualHosts();
    window.getSelection().setBaseAndExtent(shown[0], 0, shown.at(-1), shown.at(-1).childNodes.length);
  }

  // A divider or a table goes in after the block that has the selection, whose
  // text it leaves alone. A caret in a paragraph divides it.
  function insertsAfterBlock(command, range) {
    return command === 'table' || !range.collapsed || Boolean(regionOfRange(range) || tableCellAt(range.startContainer))
      || !selectedVisualBlocks(range)[0]?.matches('p,div,h1,h2,h3,h4,h5,h6');
  }

  function insertAfterVisualBlock(command, range) {
    const last = selectedVisualBlocks(range).at(-1);
    const text = command === 'table' ? askForTable() : '---';
    if (text === null) return;
    separateVisualHosts();
    if (!syncVisualDraft()) return;
    let at = null;
    for (let node = last; node && at === null; node = node.previousElementSibling) at = visualRanges.get(node.dataset.visualBlock)?.end ?? null;
    at ??= visualScope?.start ?? 0;
    const before = at && source.value.slice(0, at).trim() ? '\n\n' : '';
    const after = at < source.value.length && !(before && hasBlankLineAfter(source.value, at)) ? before ? '\n' : '\n\n' : '';
    applyVisualPatch(at, at, before + text + after);
    const start = at + before.length;
    const node = [...preview.children].find((child) => visualRanges.get(child.dataset.visualBlock)?.start === start);
    if (!node) return;
    const cell = node.querySelector('[data-direct-table-cell]');
    if (cell) {
      cell.focus();
      selectTextOffsets(cell, 0, cell.textContent.length);
    } else leaveVisualBlock(node);
    updateTools();
  }

  function regionAllows(command, field) {
    const { kind } = regionOf(field);
    if (kind === 'code') return false;
    if (blockInsertions.has(command)) return true;
    return regionInlineCommands.has(command) || (regionBlockCommands.has(command) && (kind === 'text' || kind === 'heading'));
  }

  function regionBlockState(command, field) {
    const region = regionOf(field);
    if (command === 'heading') return region.level > 0;
    if (command === 'quote') return region.quoted > 0;
    if (command === 'task') return Boolean(field.closest('li')?.matches('.markdown-task'));
    if (command === 'list' || command === 'ordered') {
      return Boolean(field.closest('ul,ol')?.matches(command === 'list' ? 'ul' : 'ol'));
    }
    return false;
  }

  function runRegionBlockCommand(command, field) {
    const at = freshVisualRegion(field);
    if (!at) return;
    const { region, base } = at;
    const { item } = region;
    const { value } = source;
    const caret = currentVisualRange();
    const offset = textOffset(at.field, caret.startContainer, caret.startOffset);
    const block = displayedBlock(at.field);
    const patch = (start, end, text) => {
      applyVisualPatch(start, end, text);
      const base = visualScope?.start ?? 0;
      const next = visualRegionList[region.id];
      placeSourceCaret(next ? base + next.start : start, offset);
    };
    const plainPrefix = region.prefix.replace(/#{1,6}[ \t]*$/, '');
    const lineStart = at.start - (region.setext ? 0 : region.prefix.length - plainPrefix.length);
    if (command === 'heading') {
      const level = nextHeadingLevel([region.level]);
      patch(lineStart, at.lineEnd, (level ? '#'.repeat(level) + ' ' : '') + region.content.replace(/[ \t]*\n[ \t]*/g, ' '));
    } else if (command === 'quote') {
      patch(block.start, block.end, block.text.split('\n').map((line) => region.quoted ? line.replace(/^( {0,3})> ?/, '$1') : ('> ' + line).trimEnd()).join('\n'));
    } else if (command === 'divider') {
      applyVisualPatch(block.end, block.end, '\n\n---');
    } else if (command === 'codeblock') {
      const ticks = '\x60'.repeat(Math.max(3, longestBacktickRun(region.content) + 1));
      patch(lineStart, at.lineEnd, ticks + '\n' + region.content.split('\n').map((line) => region.next + line).join('\n') + '\n' + region.next + ticks);
    } else if (command === 'task' && item?.prefix) {
      const start = base + item.start + item.prefix.length;
      patch(start, start + (item.task || '').length, item.task ? '' : '[ ] ');
    } else if (item?.prefix && command !== 'task') {
      if (regionBlockState(command, at.field)) { plainVisualRegion(at); return; }
      const list = item.list.items;
      const start = base + list[0].start;
      const end = base + list.at(-1).end;
      let text = value.slice(start, end);
      for (const [index, entry] of [...list.entries()].reverse()) {
        const from = entry.start - list[0].start + entry.markerStart;
        const marker = /^(?:[-+*]|\d+[.)])/.exec(text.slice(from))[0];
        const replacement = command === 'ordered' ? (index + 1) + '.' : '-';
        const change = replacement.length - marker.length;
        // What an item holds is indented by the width of its marker.
        const body = text.slice(from, from + entry.end - entry.start - entry.markerStart).split('\n').map((line, row) => {
          if (!row) return replacement + line.slice(marker.length);
          if (!line.trim()) return line;
          return change < 0 ? line.slice(0, entry.markerStart) + line.slice(entry.markerStart).replace(new RegExp('^ {0,' + -change + '}'), '')
            : line.slice(0, entry.markerStart) + ' '.repeat(change) + line.slice(entry.markerStart);
        }).join('\n');
        text = text.slice(0, from) + body + text.slice(from + entry.end - entry.start - entry.markerStart);
      }
      patch(start, end, text);
    } else {
      patch(lineStart, lineStart, { list: '- ', ordered: '1. ', task: '- [ ] ' }[command] || '');
    }
  }

  function editRegionImage(image) {
    const link = image.closest('a');
    const field = visualRegionField(image);
    const reader = window.markdownVisionReader;
    const url = reader.imageMarkdownUrl(image.getAttribute('src'));
    const fields = [['label', 'Alt text', image.alt], [link ? 'imageUrl' : 'url', link ? 'Image URL' : 'URL', url]];
    if (link) fields.push(['url', 'Link URL', link.getAttribute('href') || '']);
    showVisualEdit(link ? 'Edit linked image' : 'Edit image', fields, (data, action) => {
      if (action === 'replace-image') return { replaceImage: image };
      const address = (link ? data.imageUrl : data.url).trim();
      if (action !== removeLinkAction) {
        if (data.label.includes(']')) return 'Enter text without a closing bracket.';
        if (address !== url && !/^https?:\/\/[^\s()<>"\\]+$/.test(address)) return 'Enter an HTTP or HTTPS URL without spaces or parentheses.';
        if (link && !isSupportedLinkDestination(data.url.trim())) return 'Invalid destination';
      }
      return { applyVisual: () => {
        if (action === removeLinkAction) (link && !link.textContent.trim() ? link : image).remove();
        else {
          if (image.alt !== data.label || address !== url) image.dataset.mvChanged = '';
          image.alt = data.label;
          if (address !== url) image.setAttribute('src', reader.resolveImage(address));
          if (link && link.getAttribute('href') !== data.url.trim()) {
            link.setAttribute('href', data.url.trim());
            link.dataset.mvLink = '';
          }
        }
        markVisualDomDirty(field);
        syncVisualDraft();
        updateTools();
      } };
    }, [['replace-image', 'Insert picture'], [removeLinkAction, 'Remove image']]);
  }

  // ---- A selection that runs through several texts ----

  const compact = (text) => text.replace(/[\s\u00a0\u200b]+/g, '');

  // The source of a block before, or after, a point in it.
  function blockPart(node, container, offset, after) {
    const span = node.dataset.visualBlock !== undefined ? visualRanges.get(node.dataset.visualBlock) : null;
    if (!span) return '';
    const text = source.value.slice(span.start, span.end);
    const range = document.createRange();
    range.selectNodeContents(node);
    if (after) range.setStart(container, offset);
    else range.setEnd(container, offset);
    const wanted = compact(visibleText(range.cloneContents())).length;
    if (!wanted) return node.contains(container) && !node.querySelector('.visual-code-editor') ? '' : after ? '' : text;
    const total = compact(visibleText(node)).length;
    const opening = after && wanted >= total && visualRegionField(container);
    if (wanted >= total && !opening) return text;
    const count = after ? total - wanted : wanted;
    const blocks = window.markdownVisionReader.renderEditableBlocks(text, visualTextEnvironment?.references || null);
    const draft = document.createElement('div');
    for (const block of blocks) draft.append(block.fragment);
    const walker = document.createTreeWalker(draft, NodeFilter.SHOW_TEXT);
    let seen = 0;
    while (walker.nextNode()) {
      const current = walker.currentNode;
      if (!visibleText(current)) continue;
      const here = compact(current.data).length;
      const field = current.parentElement.closest('[data-mv-text]');
      if (!field || seen + here < count || (after && seen + here === count && here !== 0 && count < total && field.contains(current)
          && !compact(field.textContent.slice(textOffset(field, current, current.length))))) { seen += here; continue; }
      let at = 0;
      for (let left = count - seen; left > 0 && at < current.length; at += 1) if (compact(current.data[at])) left -= 1;
      const region = blocks.regions[field.dataset.mvText];
      if (!['heading', 'text'].includes(region.kind)) return null;
      const part = regionPart(field, region, (selected) => after ? selected.setStart(current, at) : selected.setEnd(current, at));
      return after ? withPrefix(part, region.next) + text.slice(region.end)
        : text.slice(0, region.start) + withPrefix(part, region.next);
    }
    return null;
  }

  // Typed or pasted text as Markdown, each of its lines a paragraph.
  const pastedLines = (text) => (/[\r\n]/.test(text.trim()) ? text.split(/\s*[\r\n]+/).filter((line) => line.trim()) : [text.replace(/[\r\n]+/g, '')])
    .map((line) => line.replace(/[\\<>\x60*_[\]~]/g, '\\$&'));

  // Pastes several lines in a list or a quote: each new one is what Enter
  // would begin there. Returns false where a text holds one line only.
  function pasteLinesInRegion(field, text) {
    const { kind, pending } = regionOf(field);
    if (pending || !['heading', 'text'].includes(kind)) return false;
    const at = freshVisualRegion(field);
    if (!at) return false;
    const { region } = at;
    const caret = currentVisualRange();
    const head = regionPart(at.field, region, (part) => part.setEnd(caret.startContainer, caret.startOffset));
    const tail = regionPart(at.field, region, (part) => part.setStart(caret.endContainer, caret.endOffset));
    const blank = region.next.trimEnd();
    const inItem = region.first && region.item?.prefix;
    let { item } = region;
    let result = (region.content ? '' : region.lead);
    for (const [index, line] of pastedLines(text).entries()) {
      if (!index) { result += withPrefix(head + line, region.next); continue; }
      if (inItem) {
        const prefix = nextItemPrefix(item);
        result += (region.loose ? '\n' + blank : '') + '\n' + prefix;
        item = { ...item, prefix: item.prefix.slice(0, item.markerStart)
          + item.prefix.slice(item.markerStart).replace(/^\d+/, (number) => String(Number(number) + 1)) };
      } else result += '\n' + blank + '\n' + region.next;
      result += visualRegions.protectLine(line);
    }
    applyVisualPatch(at.start, at.lineEnd, result + (tail && withPrefix(tail, region.next)));
    placeSourceCaret(at.start + result.length, 0, text);
    return true;
  }

  function replaceVisualAcross(range, insertion = '') {
    if (visualWholeSelected()) {
      void replaceVisualWholeSelection(insertion);
      return;
    }
    range = range.cloneRange();
    separateVisualHosts();
    if (!syncVisualDraft()) return;
    const nodes = selectedVisualBlocks(range);
    if (!nodes.length) return;
    let head = blockPart(nodes[0], range.startContainer, range.startOffset, false);
    const tail = blockPart(nodes.at(-1), range.endContainer, range.endOffset, true);
    const spans = nodes.map((node) => visualRanges.get(node.dataset.visualBlock)).filter(Boolean);
    if (head === null || tail === null || !spans.length) {
      // Cells, code and HTML keep their structure and lose their text.
      for (const field of preview.querySelectorAll('[data-mv-text],[data-direct-table-cell]')) {
        if (!range.intersectsNode(field)) continue;
        const part = document.createRange();
        part.selectNodeContents(field);
        if (field.contains(range.startContainer)) part.setStart(range.startContainer, range.startOffset);
        if (field.contains(range.endContainer)) part.setEnd(range.endContainer, range.endOffset);
        part.deleteContents();
        if (insertion) { part.insertNode(document.createTextNode(insertion.replace(/\s*[\r\n]+\s*/g, ' '))); insertion = ''; }
        markVisualDomDirty(field);
      }
      syncVisualDraft();
      updateTools();
      return;
    }
    const start = Math.min(...spans.map((span) => span.start));
    const end = Math.max(...spans.map((span) => span.end));
    const lines = pastedLines(insertion);
    // The space before the selection still parts the words on either side.
    const before = range.startContainer.nodeType === Node.TEXT_NODE ? range.startContainer.data.slice(0, range.startOffset) : '';
    if (/\S/.test(head) && !/\s$/.test(head) && /[ \u00a0]$/.test(before) && !/^\s/.test(insertion || tail || ' ')) head += ' ';
    const lead = head + lines.map((line, index) => index || !head ? visualRegions.protectLine(line) : line).join('\n\n');
    applyVisualPatch(start, end, lead + tail);
    placeSourceCaret(start + lead.length, 0, insertion);
  }

  // Each text is an editing host of its own, which the browser lets neither the
  // caret nor a selection leave. While one has to, the hosts are one.
  let visualHostsJoined = false;
  function joinVisualHosts(blocks = preview.querySelectorAll(':scope > .visual-protected-block')) {
    const selection = window.getSelection();
    const points = selection.rangeCount ? [selection.anchorNode, selection.anchorOffset, selection.focusNode, selection.focusOffset] : null;
    for (const block of blocks) {
      if (!block?.matches('.visual-protected-block')) continue;
      block.removeAttribute('contenteditable');
      for (const field of block.querySelectorAll('[data-mv-text],[data-direct-table-cell]')) field.removeAttribute('contenteditable');
    }
    if (!visualHostsJoined) preview.focus({ preventScroll: true });
    visualHostsJoined = true;
    if (points && preview.contains(points[0]) && preview.contains(points[2])) selection.setBaseAndExtent(...points);
  }

  function separateVisualHosts() {
    if (!visualHostsJoined) return;
    visualHostsJoined = false;
    const selection = window.getSelection();
    const points = selection.rangeCount ? [selection.anchorNode, selection.anchorOffset, selection.focusNode, selection.focusOffset] : null;
    for (const block of preview.querySelectorAll(':scope > .visual-protected-block:not([contenteditable])')) {
      block.contentEditable = 'false';
      for (const field of block.querySelectorAll('[data-mv-text],[data-direct-table-cell]')) {
        field.contentEditable = field.matches('code') ? 'plaintext-only' : 'true';
      }
    }
    if (!points || !selection.isCollapsed) return;
    const field = visualRegionField(points[2]) || (tableCellAt(points[2])?.hasAttribute('data-direct-table-cell') && tableCellAt(points[2]));
    if (!field || !preview.contains(field)) return;
    field.focus({ preventScroll: true });
    selection.setBaseAndExtent(...points);
  }

  // A caret that came to rest beside a text, or in something that is no text,
  // goes into the nearest text in the direction it was moving.
  function settleJoinedCaret(forward) {
    const selection = window.getSelection();
    if (!visualHostsJoined || !selection.isCollapsed) return;
    const at = selection.focusNode;
    const block = selectedVisualBlocks(selection.getRangeAt(0))[0];
    if (block?.matches('.visual-protected-block') && !visualRegionField(at)
        && !tableCellAt(at)?.hasAttribute('data-direct-table-cell')) {
      const fields = [...preview.querySelectorAll('[data-mv-text],[data-direct-table-cell],.visual-code-editor')];
      const point = selection.getRangeAt(0);
      const beside = (field) => point.comparePoint(field, 0) > 0;
      const next = forward ? fields.find(beside) : fields.findLast((field) => !beside(field));
      separateVisualHosts();
      if (next?.matches('.visual-code-editor')) {
        next.focus();
        next.setSelectionRange(...(forward ? [0, 0] : [next.value.length, next.value.length]));
      } else if (next) {
        next.focus({ preventScroll: true });
        selection.collapse(...(next.textContent ? pointAtTextOffset(next, forward ? 0 : next.textContent.length, !forward) : [next, 0]));
      }
    } else separateVisualHosts();
    updateTools();
  }

  function atTextEdge(field, key) {
    const selection = window.getSelection();
    const offset = textOffset(field, selection.focusNode, selection.focusOffset);
    if (key === 'ArrowLeft') return offset === 0;
    if (key === 'ArrowRight') return offset >= field.textContent.length;
    if (!field.textContent) return true;
    const point = document.createRange();
    point.setStart(selection.focusNode, selection.focusOffset);
    const rects = point.getClientRects();
    const caret = rects.length ? rects[0] : point.getBoundingClientRect();
    if (!caret.height) return true;
    const whole = document.createRange();
    whole.selectNodeContents(field);
    const bounds = whole.getBoundingClientRect();
    return key === 'ArrowUp' ? caret.top - bounds.top < caret.height * 0.75 : bounds.bottom - caret.bottom < caret.height * 0.75;
  }

  // The browser's own Home and End leave a text for the next one.
  function moveToLineEdge(field, forward, extend) {
    joinVisualHosts([field.closest('.visual-protected-block')]);
    const selection = window.getSelection();
    const anchor = [selection.anchorNode, selection.anchorOffset];
    selection.modify('move', forward ? 'forward' : 'backward', 'lineboundary');
    const offset = field.contains(selection.focusNode) ? textOffset(field, selection.focusNode, selection.focusOffset)
      : forward ? field.textContent.length : 0;
    separateVisualHosts();
    field.focus({ preventScroll: true });
    const point = field.textContent ? pointAtTextOffset(field, offset, forward) : [field, 0];
    selection.setBaseAndExtent(...(extend ? anchor : point), ...point);
    updateTools();
  }

  preview.addEventListener('keydown', (event) => {
    const line = { Home: 'start', End: 'end', ...(event.metaKey ? { ArrowLeft: 'start', ArrowRight: 'end' } : {}) }[event.key];
    const within = line && !visualHostsJoined && !event.isComposing && !event.ctrlKey && !event.altKey
      && (event.metaKey || !/Mac/.test(navigator.platform)) && regionOfRange(currentVisualRange());
    if (within) {
      event.preventDefault();
      moveToLineEdge(within, line === 'end', event.shiftKey);
      return;
    }
    if (!/^Arrow/.test(event.key) || event.isComposing || event.altKey || !preview.isContentEditable) return;
    if (visualHostsJoined) {
      if (!event.shiftKey) setTimeout(() => settleJoinedCaret(/Right|Down/.test(event.key)), 0);
      return;
    }
    const range = currentVisualRange();
    const field = regionOfRange(range) || directEditableTableCell(range);
    if (!field || (!event.shiftKey && !range.collapsed) || !atTextEdge(field, event.key)) return;
    if (field.hasAttribute('data-direct-table-cell') && !event.shiftKey) return;
    const block = field.closest('.visual-protected-block');
    joinVisualHosts(event.shiftKey ? undefined : [block, block?.previousElementSibling, block?.nextElementSibling]);
    if (!event.shiftKey) setTimeout(() => settleJoinedCaret(/Right|Down/.test(event.key)), 0);
  }, true);

  let visualDrag = null;
  preview.addEventListener('mousedown', (event) => {
    separateVisualHosts();
    visualDrag = null;
    if (event.button || event.shiftKey || event.target.closest('button,input,textarea')) return;
    const start = document.caretRangeFromPoint?.(event.clientX, event.clientY);
    if (start && preview.contains(start.startContainer)) visualDrag = { node: start.startContainer, offset: start.startOffset };
  });
  document.addEventListener('mousemove', (event) => {
    if (!visualDrag || !(event.buttons & 1)) { visualDrag = null; return; }
    const { node, offset } = visualDrag;
    if (!preview.contains(node)) { visualDrag = null; return; }
    const at = document.caretRangeFromPoint?.(event.clientX, event.clientY);
    if (!at || !preview.contains(at.startContainer)) return;
    const own = visualRegionField(node) || tableCellAt(node);
    if (!visualHostsJoined && (own ? own.contains(at.startContainer) : !at.startContainer.parentElement?.closest('.visual-protected-block'))) return;
    if (!visualHostsJoined) joinVisualHosts();
    event.preventDefault();
    window.getSelection().setBaseAndExtent(node, offset, at.startContainer, at.startOffset);
    updateTools();
  });
  document.addEventListener('mouseup', () => { visualDrag = null; });

  // Formats the part of each text that a selection covers.
  function toggleMarkAcross(command, range) {
    const enabled = visualFormatState(command, range);
    const parts = [];
    for (const node of selectedVisualBlocks(range)) {
      const fields = node.matches('.visual-protected-block')
        ? [...node.querySelectorAll('[data-mv-text]:not(code),[data-direct-table-cell]')].filter((field) => range.intersectsNode(field)) : [node];
      for (const field of fields) {
        const inside = (container) => field.contains(container);
        const { length } = field.textContent;
        const start = inside(range.startContainer) ? textOffset(field, range.startContainer, range.startOffset) : 0;
        const end = inside(range.endContainer) ? textOffset(field, range.endContainer, range.endOffset) : length;
        if (end > start) parts.push({ field, start, end });
      }
    }
    separateVisualHosts();
    for (const { field, start, end } of parts) {
      const part = document.createRange();
      part.setStart(...pointAtTextOffset(field, start));
      part.setEnd(...pointAtTextOffset(field, end, true));
      if (visualFormatState(command, part) === enabled) toggleVisualMark(command, part, field);
      markVisualDomDirty(field);
    }
    syncVisualDraft();
    const [first] = parts;
    const last = parts.at(-1);
    if (first) {
      joinVisualHosts();
      window.getSelection().setBaseAndExtent(...pointAtTextOffset(first.field, first.start), ...pointAtTextOffset(last.field, last.end, true));
    }
  }

  // True if a range leaves the text that the browser can edit by itself.
  function crossesVisualRegions(range) {
    return Boolean(range && !range.collapsed && !regionOfRange(range) && !directEditableTableCell(range)
      && selectedVisualBlocks(range).some((node) => node.matches('.visual-protected-block')));
  }

  function configureSetextHeading(block, rendered) {
    const lines = blockLines(block.source);
    if (lines.length !== 2 || !/^ {0,3}(?:=+|-+)[ \t]*$/.test(lines[1].text)) return;
    const actions = block.node.querySelector('.visual-block-actions');
    if (actions) actions.prepend(visualAction('Heading style', 'heading-style'));
  }

  function displayedBlock(target) {
    const node = target.closest('[data-visual-block]');
    const id = node?.dataset.visualBlock;
    const span = visualRanges.get(id);
    if (node?.parentElement !== preview || !span || !previewIsCurrent()) return null;
    return { ...span, node, text: source.value.slice(span.start, span.end) };
  }

  function restrictionFor(node) {
    const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    return preview.contains(element) ? element.closest('[data-visual-restriction]') : null;
  }

  function currentVisualRange() {
    const selection = window.getSelection();
    if (!selection?.rangeCount) return null;
    const range = selection.getRangeAt(0);
    return preview.contains(range.startContainer) && preview.contains(range.endContainer) ? range : null;
  }

  function protectedEditTarget(target, range = currentVisualRange()) {
    const field = regionOfRange(range);
    if (field && (!target || target === preview || target === document.body || visualRegionField(target) === field)) return null;
    return restrictionFor(target) || restrictionFor(range?.startContainer) || restrictionFor(range?.endContainer)
      || (range && selectedVisualBlocks(range).find((node) => node.matches('.visual-protected-block')));
  }

  function hideRestriction(restoreFocus = false) {
    if (!restrictionAnchor) return;
    const target = restrictionAnchor;
    restrictionAnchor = null;
    restriction.hidden = true;
    restrictionAnnouncement.textContent = '';
    if (restoreFocus) (target.isConnected && target.tabIndex >= 0 ? target : preview).focus({ preventScroll: true });
  }

  function positionRestriction() {
    if (!restrictionAnchor) return;
    if (!restrictionAnchor.isConnected) {
      hideRestriction();
      return;
    }
    const element = restrictionAnchor.getBoundingClientRect();
    const surface = preview.getBoundingClientRect();
    const left = Math.max(12, Math.min(element.left, window.innerWidth - restriction.offsetWidth - 12));
    const below = Math.max(element.bottom, surface.top) + 8;
    const above = Math.min(element.top, surface.bottom) - restriction.offsetHeight - 8;
    const bottomLimit = Math.min(surface.bottom, window.innerHeight) - restriction.offsetHeight;
    const top = below <= bottomLimit ? below : above >= surface.top ? above
      : Math.max(surface.top, Math.min(element.top + 8, bottomLimit));
    restriction.style.left = left + 'px';
    restriction.style.top = top + 'px';
  }

  function showRestriction(target, focusAction = false) {
    if (!target.dataset.visualRestriction) return;
    if (restrictionAnchor !== target) {
      restrictionAnchor = target;
      const message = interfaceText(target.dataset.visualRestriction);
      setInterfaceLanguage(restriction, true);
      setInterfaceLanguage(restrictionAnnouncement, true);
      restrictionMessage.textContent = message;
      restrictionSource.textContent = interfaceText(target.dataset.visualEdit === 'table-cell-source' ? 'Edit this cell in Markdown'
        : target.hasAttribute('data-source-list-item') ? 'Edit this item in Markdown' : 'Edit in Markdown');
      restriction.hidden = false;
      restrictionAnnouncement.textContent = message;
    }
    positionRestriction();
    if (focusAction && restrictionAnchor) restrictionSource.focus({ preventScroll: true });
  }

  function withTextareaLayout(field, measure) {
    const laidOut = field === source ? standaloneJsonLayout() : null;
    if (laidOut) return measure(laidOut.text, laidOut.origin);
    // A textarea's wrapped lines are unavailable as DOM nodes. Measure the same text at its current width.
    const layout = getComputedStyle(field);
    const mirror = document.createElement('div');
    mirror.className = 'source-position-mirror';
    // The computed font shorthand can be empty when numeric variants or other
    // font features are set. Copy the individual properties to match wrapping.
    for (const property of ['fontFamily', 'fontSize', 'fontStyle', 'fontWeight', 'fontStretch',
      'fontKerning', 'fontFeatureSettings', 'fontVariationSettings', 'fontOpticalSizing',
      'fontVariant', 'padding', 'whiteSpace', 'overflowWrap', 'wordBreak',
      'letterSpacing', 'wordSpacing', 'tabSize', 'direction', 'textAlign', 'textIndent']) {
      mirror.style[property] = layout[property];
    }
    mirror.style.lineHeight = layout.lineHeight === 'normal' ? 'normal'
      : Number((parseFloat(layout.lineHeight) / parseFloat(layout.fontSize)).toFixed(5));
    const scrollbarWidth = field.offsetWidth - field.clientWidth;
    mirror.style.width = field.getBoundingClientRect().width - scrollbarWidth + 'px';
    const text = document.createTextNode(field.value);
    mirror.append(text);
    document.body.append(mirror);
    try {
      return measure(text, mirror.getBoundingClientRect());
    } finally {
      mirror.remove();
    }
  }

  function measureSourcePosition(offset) {
    return withTextareaLayout(source, (text, origin) => {
      const range = document.createRange();
      // After the last character there is nothing to measure but its end. On
      // the line that a final break begins, a space stands (the color layer
      // has one there already).
      if (offset >= text.length && text.data.endsWith('\n')) text.appendData(' ');
      const after = offset >= text.length && offset > 0;
      range.setStart(text, after ? text.length - 1 : offset);
      range.setEnd(text, after ? text.length : Math.min(offset + 1, text.length));
      const character = range.getBoundingClientRect();
      return { top: character.top - origin.top, left: (after ? character.right : character.left) - origin.left };
    });
  }

  function occurrences(text, query) {
    return window.markdownVisionReader.caseInsensitivePositions(text, query);
  }

  const visualSourceLimit = 32 * 1024;
  // A scan's sections hold about 64 Ki characters.
  const longSectionChars = 128 * 1024;

  function formattedSearchPositions(text, query) {
    let plain = '';
    const indices = [];
    for (let index = 0; index < text.length; index += 1) {
      if (/[*_~\x60\\]/.test(text[index])) continue;
      plain += text[index];
      indices.push(index);
    }
    return occurrences(plain, query).map(({ start, end }) => ({
      start: indices[start], end: indices[end - 1] + 1, plainLength: end - start,
    })).filter(({ start, end, plainLength }) => end - start > plainLength);
  }

  function visibleSearchText(root) {
    const segments = [];
    let text = '';
    let boundary = false;
    const visit = (node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        if (!node.data) return;
        if (boundary && text && !text.endsWith('\n')) text += '\n';
        boundary = false;
        segments.push({ node, start: text.length, end: text.length + node.length });
        text += node.data;
        return;
      }
      if (node.nodeType === Node.ELEMENT_NODE
          && node.matches('button,input,select,textarea,script,style,[hidden],.visual-block-actions,.code-block-controls')) return;
      if (node.tagName === 'DETAILS' && !node.open) {
        const summary = node.querySelector(':scope > summary');
        if (summary) visit(summary);
        return;
      }
      const block = node !== root && node.nodeType === Node.ELEMENT_NODE
        && node.matches('br,p,div,li,ul,ol,blockquote,pre,table,tr,th,td,hr,h1,h2,h3,h4,h5,h6,summary,figure,figcaption');
      if (block) boundary = true;
      node.childNodes.forEach(visit);
      if (block) boundary = true;
    };
    visit(root);
    return { text, segments };
  }

  function visibleSearchRange(segments, match) {
    const first = segments.find(({ start, end }) => start <= match.start && match.start < end);
    const last = segments.find(({ start, end }) => start < match.end && match.end <= end);
    if (!first || !last) return null;
    const range = document.createRange();
    range.setStart(first.node, match.start - first.start);
    range.setEnd(last.node, match.end - last.start);
    return range;
  }

  function traceSearchMatches(span, hits, visualText) {
    if (span.text === visualText) return new Map(hits.map((hit) => [hit.source.end - span.start, hit]));
    // An invisible marker follows each raw hit. Only markers that survive in the rendered text can pair with Visual.
    let marker = '\uE000';
    while (span.text.includes(marker)) marker += '\uE000';
    let marked = '';
    let offset = 0;
    hits.forEach((hit, index) => {
      const end = hit.source.end - span.start;
      marked += span.text.slice(offset, end) + marker + index + '\uE001';
      offset = end;
    });
    const template = document.createElement('template');
    template.innerHTML = window.markdownVisionReader.render(marked + span.text.slice(offset));
    const traced = visibleSearchText(template.content).text;
    const byEnd = new Map();
    let rendered = '';
    offset = 0;
    for (const token of traced.matchAll(new RegExp(marker + '(\\d+)\\uE001', 'g'))) {
      rendered += traced.slice(offset, token.index);
      byEnd.set(rendered.length, hits[Number(token[1])]);
      offset = token.index + token[0].length;
    }
    return rendered + traced.slice(offset) === visualText ? byEnd : new Map();
  }

  function addVisualSearchMatches(query, matches) {
    const extra = [];
    let cursor = 0;
    for (const node of preview.childNodes) {
      const span = node.nodeType === Node.ELEMENT_NODE ? displayedBlock(node) : null;
      if (!span) {
        // Newly typed text and insertion lines may not have a mapped block yet.
        const visible = visibleSearchText(node);
        for (const position of occurrences(visible.text, query)) {
          const range = visibleSearchRange(visible.segments, position);
          if (!range) continue;
          const hit = matches[cursor++];
          if (hit) hit.visual = { range };
          else extra.push({ order: source.value.length + extra.length, visual: { range } });
        }
        continue;
      }
      while (cursor < matches.length && matches[cursor].source.start < span.start) cursor += 1;
      const hits = [];
      while (cursor < matches.length && matches[cursor].source.start < span.end) {
        if (matches[cursor].source.end <= span.end) hits.push(matches[cursor]);
        cursor += 1;
      }
      const code = node.querySelector('.visual-code-editor');
      const rawCode = code && closedCodeBlock(span.text);
      if (rawCode) {
        if (rawCode.indented) {
          let visualOffset = 0;
          for (const line of blockLines(span.text)) {
            const prefix = codeIndentWidth(line.text);
            for (const hit of hits) {
              const start = span.start + line.start + prefix;
              const end = span.start + line.end;
              if (hit.source.start >= start && hit.source.end <= end) {
                hit.visual = { field: code, start: visualOffset + hit.source.start - start,
                  end: visualOffset + hit.source.end - start };
              }
            }
            visualOffset += line.text.length - prefix + 1;
          }
          continue;
        }
        const start = span.start + span.text.indexOf('\n') + 1;
        for (const hit of hits) {
          if (hit.source.start >= start && hit.source.end <= start + rawCode.body.length) {
            hit.visual = { field: code, start: hit.source.start - start, end: hit.source.end - start };
          }
        }
        continue;
      }
      const visible = visibleSearchText(node);
      const positions = occurrences(visible.text, query);
      if (!positions.length) continue;
      const syntax = /[*_~\x60\\]/;
      const formatted = query.length <= 80 && !syntax.test(query) && syntax.test(span.text)
        ? formattedSearchPositions(span.text, query)
          .map(({ start, end }) => ({ source: { start: span.start + start, end: span.start + end }, order: span.start + start }))
          .filter((item) => !hits.some((hit) => hit.source.start < item.source.end && item.source.start < hit.source.end)) : [];
      const candidates = hits.concat(formatted).sort((left, right) => left.source.end - right.source.end);
      const byEnd = candidates.length ? traceSearchMatches(span, candidates, visible.text) : new Map();
      const pending = new Set(formatted);
      for (const position of positions) {
        const range = visibleSearchRange(visible.segments, position);
        if (!range) continue;
        const hit = byEnd.get(position.end);
        if (hit) {
          hit.visual = { range };
          if (pending.has(hit)) extra.push(hit);
        }
        else extra.push({ order: span.start + (span.end - span.start) * position.start / visible.text.length, visual: { range } });
      }
    }
    return matches.concat(extra).sort((left, right) => left.order - right.order);
  }

  function measureSearchFields() {
    const fields = new Map();
    const add = (mark, field, index) => {
      if (!fields.has(field)) fields.set(field, []);
      fields.get(field).push({ mark, index });
    };
    searchMatches.forEach((match, index) => {
      if (match.source && searchView !== 'visual') add(match.source, source, index);
      if (match.visual?.field) add(match.visual, match.visual.field, index);
    });
    for (const [field, entries] of fields) {
      withTextareaLayout(field, (text, origin) => {
        const range = document.createRange();
        for (const { mark } of entries) {
          range.setStart(text, mark.start);
          range.setEnd(text, mark.end);
          mark.rects = [...range.getClientRects()].map((rect) => ({
            left: rect.left - origin.left, right: rect.right - origin.left,
            top: rect.top - origin.top, bottom: rect.bottom - origin.top
          }));
        }
      });
    }
    return fields;
  }

  function paintSearchOverlay() {
    const marks = document.createDocumentFragment();
    const visualBounds = preview.getBoundingClientRect();
    searchMatches.forEach(({ visual }, index) => {
      if (!visual?.range) return;
      for (const rect of visual.range.getClientRects()) {
        const left = Math.max(visualBounds.left, rect.left);
        const top = Math.max(visualBounds.top, rect.top);
        const width = Math.min(visualBounds.right, rect.right) - left;
        const height = Math.min(visualBounds.bottom, rect.bottom) - top;
        if (width <= 0 || height <= 0) continue;
        const highlight = document.createElement('span');
        if (index === searchIndex) highlight.className = 'is-active';
        Object.assign(highlight.style, { left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px' });
        marks.append(highlight);
      }
    });
    for (const [field, entries] of searchFields) {
      const bounds = field.getBoundingClientRect();
      const right = bounds.left + field.clientWidth;
      const bottom = bounds.top + field.clientHeight;
      const clipTop = field === source ? bounds.top : Math.max(bounds.top, visualBounds.top);
      const clipBottom = field === source ? bottom : Math.min(bottom, visualBounds.bottom);
      const clipLeft = field === source ? bounds.left : Math.max(bounds.left, visualBounds.left);
      const clipRight = field === source ? right : Math.min(right, visualBounds.right);
      const x = bounds.left - field.scrollLeft;
      const y = bounds.top - field.scrollTop;
      for (const { mark, index } of entries) {
        for (const rect of mark.rects) {
          const left = Math.max(clipLeft, x + rect.left);
          const top = Math.max(clipTop, y + rect.top);
          const width = Math.min(clipRight, x + rect.right) - left;
          const height = Math.min(clipBottom, y + rect.bottom) - top;
          if (width <= 0 || height <= 0) continue;
          const highlight = document.createElement('span');
          if (index === searchIndex) highlight.className = 'is-active';
          Object.assign(highlight.style, { left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px' });
          marks.append(highlight);
        }
      }
    }
    searchOverlay.replaceChildren(marks);
  }

  function scheduleSearchPaint(remeasure = false) {
    if (!searchMatches.length) return;
    searchNeedsMeasurement ||= remeasure;
    if (searchPaintFrame !== null) return;
    searchPaintFrame = requestAnimationFrame(() => {
      searchPaintFrame = null;
      if (searchNeedsMeasurement) searchFields = measureSearchFields();
      searchNeedsMeasurement = false;
      paintSearchOverlay();
    });
  }

  function centerFieldMatch(field, match) {
    const rect = match.rects?.[0];
    if (!rect) return;
    field.scrollTop = (rect.top + rect.bottom - field.clientHeight) / 2;
    field.scrollLeft = (rect.left + rect.right - field.clientWidth) / 2;
    if (field !== source) {
      const y = field.getBoundingClientRect().top + (rect.top + rect.bottom) / 2 - field.scrollTop;
      preview.scrollTop += y - preview.getBoundingClientRect().top - preview.clientHeight / 2;
    }
  }

  function centerVisualMatch(range) {
    const ancestor = range.commonAncestorContainer;
    let element = ancestor.nodeType === Node.ELEMENT_NODE ? ancestor : ancestor.parentElement;
    for (; element && element !== preview; element = element.parentElement) {
      if (element.scrollWidth <= element.clientWidth || !/^(auto|scroll)$/.test(getComputedStyle(element).overflowX)) continue;
      const rect = range.getClientRects()[0];
      if (rect) element.scrollLeft += (rect.left + rect.right) / 2 - element.getBoundingClientRect().left - element.clientWidth / 2;
    }
    const rect = range.getClientRects()[0];
    if (rect) preview.scrollTop += (rect.top + rect.bottom) / 2 - preview.getBoundingClientRect().top - preview.clientHeight / 2;
  }

  function clearCounterpart() {
    CSS.highlights?.delete('editor-counterpart');
    counterpartFieldMark = null;
    counterpartVisualRange = null;
    counterpartOverlay.replaceChildren();
  }

  function paintCounterpartField() {
    counterpartOverlay.replaceChildren();
    if (!isSplit(panes.dataset.view)) return;
    if (counterpartVisualRange) {
      const bounds = preview.getBoundingClientRect();
      for (const rect of counterpartVisualRange.getClientRects()) {
        const left = Math.max(bounds.left, rect.left);
        const top = Math.max(bounds.top, rect.top);
        const right = Math.min(bounds.right, rect.right);
        const bottom = Math.min(bounds.bottom, rect.bottom);
        if (right <= left || bottom <= top) continue;
        const mark = document.createElement('span');
        Object.assign(mark.style, { left: left + 'px', top: top + 'px', width: right - left + 'px', height: bottom - top + 'px' });
        counterpartOverlay.append(mark);
      }
      return;
    }
    if (!counterpartFieldMark) return;
    const { field, start, end } = counterpartFieldMark;
    if (!field.isConnected || start >= end || end > field.value.length) return;
    withTextareaLayout(field, (text, origin) => {
      const range = document.createRange();
      range.setStart(text, start);
      range.setEnd(text, end);
      const bounds = field.getBoundingClientRect();
      const clip = field === source ? bounds : preview.getBoundingClientRect();
      for (const rect of range.getClientRects()) {
        const left = Math.max(bounds.left, clip.left, bounds.left + rect.left - origin.left - field.scrollLeft);
        const top = Math.max(bounds.top, clip.top, bounds.top + rect.top - origin.top - field.scrollTop);
        const right = Math.min(bounds.right, clip.right, bounds.left + rect.right - origin.left - field.scrollLeft);
        const bottom = Math.min(bounds.bottom, clip.bottom, bounds.top + rect.bottom - origin.top - field.scrollTop);
        if (right <= left || bottom <= top) continue;
        const mark = document.createElement('span');
        Object.assign(mark.style, { left: left + 'px', top: top + 'px', width: right - left + 'px', height: bottom - top + 'px' });
        counterpartOverlay.append(mark);
      }
    });
  }

  function wordAt(text, start, end) {
    if (end > start) return end - start <= 80 && !/[\r\n]/.test(text.slice(start, end))
      ? { start, end, text: text.slice(start, end) } : null;
    const isWord = (character) => character && /[\p{L}\p{N}_]/u.test(character);
    if (!isWord(text[start]) && !isWord(text[start - 1])) return null;
    let left = start;
    let right = start;
    while (left > 0 && isWord(text[left - 1])) left -= 1;
    while (right < text.length && isWord(text[right])) right += 1;
    return right - left <= 80 ? { start: left, end: right, text: text.slice(left, right) } : null;
  }

  function synchronizeCounterpart() {
    clearCounterpart();
    if (!active || !isSplit(panes.dataset.view) || !previewIsCurrent()) return;
    const focused = document.activeElement;
    const fromSource = focused === source;
    const field = focused?.matches('.visual-code-editor') ? focused : null;
    let word;
    let selectedRange;
    const selection = window.getSelection();
    const range = !fromSource && !field && selection?.rangeCount ? selection.getRangeAt(0) : null;
    const hasSourceSelection = fromSource && source.selectionEnd > source.selectionStart;
    const hasVisualSelection = range && !range.collapsed && preview.contains(range.startContainer)
      && preview.contains(range.endContainer);
    if (hasSourceSelection || hasVisualSelection) {
      const blocks = [...visualBlocks].map(([id, block]) => {
        const span = visualRanges.get(id) || { start: block.start, end: block.end };
        const node = block.locked ? block.node.firstElementChild : block.node;
        return { ...span, index: Number(id), source: source.value.slice(span.start, span.end),
          text: node ? visibleText(node) : '', node };
      }).filter((block) => block.node).sort((a, b) => a.start - b.start);
      if (hasSourceSelection) {
        const start = sourceEndpoint(source.selectionStart, false, blocks);
        const end = sourceEndpoint(source.selectionEnd, true, blocks);
        const first = blocks.find((block) => block.index === start?.blockIndex);
        const last = blocks.find((block) => block.index === end?.blockIndex);
        if (first && last && source.selectionStart >= first.start && source.selectionEnd <= last.end) {
          const [startNode, startOffset] = visiblePointAtTextOffset(first.node, start.within);
          const [endNode, endOffset] = visiblePointAtTextOffset(last.node, end.within, true);
          const target = document.createRange();
          target.setStart(startNode, startOffset);
          target.setEnd(endNode, endOffset);
          if (!target.collapsed) {
            counterpartVisualRange = target;
            const rect = target.getBoundingClientRect(), bounds = preview.getBoundingClientRect();
            if (rect.top < bounds.top || rect.bottom > bounds.bottom) centerVisualMatch(target);
            paintCounterpartField();
            return;
          }
        }
      } else {
        const start = endpointInRoot(preview, range.startContainer, range.startOffset, true);
        const end = endpointInRoot(preview, range.endContainer, range.endOffset, true);
        const first = blocks.find((block) => block.index === start?.blockIndex);
        const last = blocks.find((block) => block.index === end?.blockIndex);
        if (first && last) {
          const from = sourceOffsetForEndpoint(start, first), to = sourceOffsetForEndpoint(end, last);
          if (to > from) {
            counterpartFieldMark = { field: source, start: from, end: to };
            withTextareaLayout(source, (text, origin) => {
              const target = document.createRange();
              target.setStart(text, from); target.setEnd(text, to);
              const rect = target.getBoundingClientRect(), bounds = source.getBoundingClientRect();
              const y = bounds.top + rect.top - origin.top - source.scrollTop;
              if (y < bounds.top || y > bounds.bottom) centerFieldMatch(source, { rects: [{
                top: rect.top - origin.top, bottom: rect.bottom - origin.top,
                left: rect.left - origin.left, right: rect.right - origin.left
              }] });
            });
            paintCounterpartField();
            return;
          }
        }
      }
    }
    if (fromSource || field) {
      const current = fromSource ? source : field;
      word = wordAt(current.value, current.selectionStart, current.selectionEnd);
    } else if (preview.contains(focused) || focused === preview) {
      const selection = window.getSelection();
      if (!selection?.rangeCount) return;
      selectedRange = selection.getRangeAt(0);
      if (!preview.contains(selectedRange.startContainer) || !preview.contains(selectedRange.endContainer)) return;
      if (!selectedRange.collapsed) {
        const text = selectedRange.toString();
        if (text && text.length <= 80 && !/[\r\n]/.test(text)) word = { text };
      } else if (selectedRange.startContainer.nodeType === Node.TEXT_NODE) {
        const node = selectedRange.startContainer;
        word = wordAt(node.data, selectedRange.startOffset, selectedRange.startOffset);
        if (word) {
          selectedRange = document.createRange();
          selectedRange.setStart(node, word.start);
          selectedRange.setEnd(node, word.end);
        }
      }
    }
    if (!word?.text || !word.text.trim()) return;
    const start = visualScope?.start ?? 0;
    const end = visualScope?.end ?? source.value.length;
    if (fromSource && (word.start < start || word.end > end)) return;
    const raw = occurrences(source.value.slice(start, end), word.text).map((hit) => ({
      source: { start: hit.start + start, end: hit.end + start },
      order: hit.start + start
    }));
    if (raw.length > 2000) return;
    const matches = addVisualSearchMatches(word.text, raw);
    let match;
    if (fromSource) match = matches.find((entry) => entry.source?.start === word.start && entry.source?.end === word.end && entry.visual);
    else if (field) match = matches.find((entry) => entry.source && entry.visual?.field === field
      && entry.visual.start === word.start && entry.visual.end === word.end);
    else if (selectedRange) match = matches.find((entry) => {
      const range = entry.visual?.range;
      return entry.source && range && range.compareBoundaryPoints(Range.START_TO_START, selectedRange) === 0
        && range.compareBoundaryPoints(Range.END_TO_END, selectedRange) === 0;
    });
    if (!match) return;
    if (fromSource && match.visual.range) {
      const range = match.visual.range;
      counterpartVisualRange = range;
      const rect = range.getBoundingClientRect();
      const bounds = preview.getBoundingClientRect();
      if (rect.top < bounds.top || rect.bottom > bounds.bottom) centerVisualMatch(range);
      paintCounterpartField();
    } else {
      const mark = fromSource ? match.visual : { field: source, ...match.source };
      if (!mark.field) return;
      counterpartFieldMark = { field: mark.field, start: mark.start, end: mark.end };
      withTextareaLayout(mark.field, (text, origin) => {
        const range = document.createRange();
        range.setStart(text, mark.start);
        range.setEnd(text, mark.end);
        const rect = range.getBoundingClientRect();
        const bounds = mark.field.getBoundingClientRect();
        const y = bounds.top + rect.top - origin.top - mark.field.scrollTop;
        const clip = mark.field === source ? bounds : preview.getBoundingClientRect();
        if (y < clip.top || y + rect.height > clip.bottom) centerFieldMatch(mark.field, { rects: [{
          top: rect.top - origin.top, bottom: rect.bottom - origin.top,
          left: rect.left - origin.left, right: rect.right - origin.left
        }] });
      });
      paintCounterpartField();
    }
  }

  function scheduleCounterpart(delay = 80) {
    clearTimeout(counterpartTimer);
    counterpartTimer = setTimeout(synchronizeCounterpart, delay);
  }

  function showEditorSearch(index, center) {
    if (searchesStore()) {
      // The match becomes the selection: the one before it is not extended
      // any more, which would take the window from Find.
      pagedSelectionExpansionSequence += 1;
      pagedSearchNavigations += 1;
      void showPagedEditorSearch(index, center).catch((error) => {
        if (String(error?.message || error).includes('superseded')) return;
        document.dispatchEvent(new CustomEvent('markdownvision:editorsearchfailed', {
          detail: { error: String(error?.message || error) }
        }));
      }).finally(() => { pagedSearchNavigations -= 1; });
      return;
    }
    searchIndex = index;
    const activeMatch = searchMatches[index];
    if (center && activeMatch) {
      if (activeMatch.source && searchView !== 'visual') centerFieldMatch(source, activeMatch.source);
      if (activeMatch.visual?.field) {
        centerFieldMatch(activeMatch.visual.field, activeMatch.visual);
      } else if (activeMatch.visual?.range) {
        centerVisualMatch(activeMatch.visual.range);
      }
    }
    paintSearchOverlay();
  }

  async function scanPagedSearch(store, revision, query, start, isCurrent, visit, options = {}) {
    const chunkChars = 64 * 1024;
    // Case folding can expand a character in the query, so the source match
    // can need more than query.length code units.
    const carryLength = query.length * 4 + 8;
    let carry = '';
    let processed = start;
    let nextMatchStart = start;
    let lastYield = start;
    for await (const chunk of store.iterateTextRanges({ revision, start, chunkChars, signal: options.signal })) {
      if (!isCurrent()) return;
      const previousEnd = processed;
      const text = carry + chunk;
      const base = previousEnd - carry.length;
      for (const match of window.markdownVisionReader.caseInsensitivePositions(text, query)) {
        const absoluteStart = base + match.start;
        const absoluteEnd = base + match.end;
        if (absoluteEnd <= previousEnd) continue;
        nextMatchStart = absoluteEnd;
        if (visit({ start: absoluteStart, end: absoluteEnd }) === false) return false;
      }
      processed += chunk.length;
      options.onProgress?.(processed);
      // A replayed suffix must never start in a match already counted.
      let carryStart = Math.max(nextMatchStart - base, text.length - carryLength);
      if (carryStart > nextMatchStart - base && /[\uDC00-\uDFFF]/.test(text[carryStart])) carryStart -= 1;
      carry = text.slice(carryStart);
      if (processed - lastYield >= 4 * 1024 * 1024) {
        lastYield = processed;
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (!isCurrent()) return;
      }
    }
    return true;
  }

  function findPagedEditorSearch(query, preserve) {
    const store = pagedEditor?.store;
    const normalizedQuery = query.trim();
    const revision = store?.revision;
    searchQuery = normalizedQuery;
    searchDraft = source.value;
    searchView = panes.dataset.view;
    if (!store || !normalizedQuery || normalizedQuery.length > 32_000) {
      pagedSearchGeneration += 1;
      pagedSearchAbort?.abort();
      pagedSearchAbort = null;
      pagedSearchNavigationGeneration += 1;
      pagedSearchNavigationAbort?.abort();
      pagedSearchNavigationAbort = null;
      pagedSearchIndex = null;
      pagedSearchPending = null;
      return { count: 0, index: -1 };
    }
    if (pagedSearchPending?.query === normalizedQuery && pagedSearchPending.store === store
        && pagedSearchPending.revision === revision) {
      return { count: pagedSearchPending.count, index: pagedSearchPending.selected, pending: true };
    }
    if (pagedSearchIndex?.query === normalizedQuery && pagedSearchIndex.store === store
        && pagedSearchIndex.revision === revision) {
      return { count: pagedSearchIndex.count, index: preserve ? pagedSearchIndex.selected : pagedSearchIndex.count ? 0 : -1 };
    }
    const generation = ++pagedSearchGeneration;
    const state = { query: normalizedQuery, store, revision, checkpoints: [], count: 0, selected: -1 };
    pagedSearchAbort?.abort();
    pagedSearchNavigationGeneration += 1;
    pagedSearchNavigationAbort?.abort();
    pagedSearchNavigationAbort = null;
    const controller = new AbortController();
    pagedSearchAbort = controller;
    pagedSearchPending = state;
    pagedSearchIndex = state;
    let lastProgress = 0;
    const isCurrent = () => generation === pagedSearchGeneration
      && pagedEditor?.store === store && store.revision === revision;
    void scanPagedSearch(store, revision, normalizedQuery, 0, isCurrent, (match) => {
      if (state.count % 4096 === 0) state.checkpoints.push({ index: state.count, offset: match.start });
      state.count += 1;
    }, { signal: controller.signal, onProgress(processed) {
      if (!isCurrent()) return;
      const now = performance.now();
      if (lastProgress && now - lastProgress < 200 && processed < store.length) return;
      lastProgress = now;
      if (state.selected < 0 && state.count) state.selected = 0;
      document.dispatchEvent(new CustomEvent('markdownvision:editorsearchprogress', {
        detail: { count: state.count, index: state.selected, processed, total: store.length },
      }));
    } }).then(() => {
      if (!isCurrent()) return;
      pagedSearchPending = null;
      if (pagedSearchAbort === controller) pagedSearchAbort = null;
      if (state.selected < 0 && state.count) state.selected = 0;
      pagedSearchIndex = state;
      searchDraft = source.value;
      document.dispatchEvent(new CustomEvent('markdownvision:editorsearchready', {
        detail: { count: state.count, index: state.selected }
      }));
    }).catch((error) => {
      if (!isCurrent()) return;
      pagedSearchPending = null;
      if (pagedSearchAbort === controller) pagedSearchAbort = null;
      document.dispatchEvent(new CustomEvent('markdownvision:editorsearchfailed', {
        detail: { error: String(error?.message || error) }
      }));
    });
    return { count: 0, index: -1, pending: true };
  }

  async function showPagedEditorSearch(index, center) {
    const navigationGeneration = ++pagedSearchNavigationGeneration;
    pagedSearchNavigationAbort?.abort();
    const controller = new AbortController();
    pagedSearchNavigationAbort = controller;
    const state = pagedSearchIndex;
    const editor = pagedEditor;
    if (!state || !editor || state.store !== editor.store || state.revision !== editor.store.revision
        || index < 0 || index >= state.count) return;
    const isCurrent = () => navigationGeneration === pagedSearchNavigationGeneration && state === pagedSearchIndex
      && editor === pagedEditor && editor.store === state.store && editor.store.revision === state.revision;
    const checkpointIndex = Math.floor(index / 4096) * 4096;
    const checkpoint = state.checkpoints[Math.floor(index / 4096)];
    if (!checkpoint) return;
    let found = null;
    let occurrence = checkpointIndex;
    try {
      await scanPagedSearch(state.store, state.revision, state.query, checkpoint.offset, isCurrent, (match) => {
        if (occurrence === index) { found = match; return false; }
        occurrence += 1;
      }, { signal: controller.signal });
    } catch (error) {
      if (!isCurrent()) return;
      throw error;
    }
    if (!isCurrent() || !found) return;
    const changedWindow = found.start < editor.start || found.start >= editor.end;
    let windowState;
    try {
      windowState = await editor.open(found.start, { isCurrent });
    } catch (error) {
      if (!isCurrent() || String(error?.message || error).includes('superseded')) return;
      throw error;
    }
    if (!isCurrent()) return;
    // The text takes the focus with the match only if it had it: what is
    // typed in the search box, and Enter there, must not go into the document.
    const focused = document.activeElement;
    const searching = !!focused && focused !== document.body && focused !== source && !preview.contains(focused);
    showEditorText(windowState);
    const localStart = found.start - editor.start;
    const localEnd = found.end - editor.start;
    source.setSelectionRange(localStart, localEnd);
    const shouldCenter = center || changedWindow;
    const view = panes.dataset.view;
    if (view === 'source' && !searching) source.focus({ preventScroll: !shouldCenter });
    if (searching && shouldCenter) source.scrollTop = measureSourcePosition(localStart).top - source.clientHeight / 2;
    searchDraft = source.value;
    const localMatches = occurrences(source.value, state.query).map((hit) => ({
      source: { start: hit.start, end: hit.end }, order: editor.start + hit.start,
    }));
    state.selected = index;
    if (view === 'source') {
      searchMatches = localMatches;
      searchIndex = Math.max(0, searchMatches.findIndex((match) => match.order === found.start));
    } else {
      visualScope = largeVisualScope({
        start: { sourceOffset: found.start }, end: { sourceOffset: found.end },
      });
      previewSource = null;
      updatePreview();
      searchMatches = addVisualSearchMatches(state.query, localMatches);
      searchIndex = Math.max(0, searchMatches.findIndex((match) => match.order === found.start));
      editingSurface = preview;
      if (!searching) {
        restoreReaderPosition({
          start: { sourceOffset: found.start }, end: { sourceOffset: found.end },
        });
      }
      const shown = searchMatches[searchIndex]?.visual;
      if (shown?.range) {
        if (shouldCenter || searching) centerVisualMatch(shown.range);
      } else if (searching) {
        searchFields = measureSearchFields();
        if (shown?.field) centerFieldMatch(shown.field, shown);
        else visualBlockNodeAt(localStart, true)?.scrollIntoView({ block: 'center', inline: 'nearest' });
      }
    }
    scheduleSearchPaint(true);
    if (view === 'source' && shouldCenter) centerFieldMatch(source, { start: localStart, end: localEnd });
    updateCursor();
  }

  // Find covers the Markdown and what Visual view shows while the editor holds
  // the whole document; otherwise it reads the Markdown from the store.
  function searchesStore() { return !visualShowsWholeDocument(); }

  // Visual view of a long document finds what it shows: the Reader, brought
  // up to these edits as for Print, counts the matches in its text, and each
  // one is shown here in the block it is in.
  let readerSearch = null;
  function usesReaderSearch() {
    return active && panes.dataset.view === 'visual' && Boolean(pagedEditor) && searchesStore();
  }

  function beginReaderSearch(query) {
    window.markdownVisionEditorSearch.clear();
    readerSearch = { query, order: null };
    searchQuery = query;
    searchView = 'visual';
    searchDraft = source.value;
  }

  // The matches in the part shown, for their highlights; the selected one
  // keeps its place in the document.
  function readerSearchMatchesShown() {
    const query = readerSearch.query;
    const raw = occurrences(source.value, query).map((hit) => ({ source: hit, order: hit.start }));
    return addVisualSearchMatches(query, raw).filter((match) => match.visual);
  }

  function refreshReaderSearchMatches() {
    if (!readerSearch || panes.dataset.view !== 'visual') return;
    const pageBase = pagedEditor ? pagedEditor.start : 0;
    searchMatches = readerSearchMatchesShown();
    searchDraft = source.value;
    searchIndex = readerSearch.order === null ? -1
      : searchMatches.findIndex((match) => pageBase + match.order === readerSearch.order);
    searchFields = measureSearchFields();
    paintSearchOverlay();
  }

  async function showReaderSearchMatch(index, center) {
    const generation = ++pagedSearchNavigationGeneration;
    const state = readerSearch;
    const editor = pagedEditor;
    const match = await window.markdownVisionReader.locateSearchMatch(index);
    const isCurrent = () => generation === pagedSearchNavigationGeneration && state === readerSearch && editor === pagedEditor && active;
    if (!isCurrent() || !match?.firstNode) return;
    // The block of the Reader's page the match is in, and which of the
    // block's matches it is. A block the Reader did not map (code) is
    // reckoned with the unmapped blocks beside it, between mapped ones.
    let block = match.firstNode.nodeType === Node.ELEMENT_NODE ? match.firstNode : match.firstNode.parentElement;
    while (block && !block.parentElement?.classList.contains('large-markdown-section')) block = block.parentElement;
    const page = block?.parentElement;
    if (!block || !page) return;
    const offsetsOf = (node) => {
      const from = Number(node?.dataset?.mdStart);
      const to = Number(node?.dataset?.mdEnd);
      return Number.isSafeInteger(from) && Number.isSafeInteger(to) && to >= from ? [from, to] : null;
    };
    const group = [block];
    let start;
    let end;
    if (offsetsOf(block)) [start, end] = offsetsOf(block);
    else {
      let previous = block.previousElementSibling;
      while (previous && !offsetsOf(previous)) { group.unshift(previous); previous = previous.previousElementSibling; }
      let following = block.nextElementSibling;
      while (following && !offsetsOf(following)) { group.push(following); following = following.nextElementSibling; }
      start = previous ? offsetsOf(previous)[1] : Number(page.dataset.sourceStart);
      end = following ? offsetsOf(following)[0] : Number(page.dataset.sourceEnd);
    }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) return;
    let ordinal = 0;
    for (const node of group) {
      const visible = visibleSearchText(node);
      const positions = occurrences(visible.text, state.query);
      if (node !== block) { ordinal += positions.length; continue; }
      const segment = visible.segments.find((part) => part.node === match.firstNode);
      const at = segment ? segment.start + match.start : 0;
      ordinal += positions.filter((position) => position.start < at).length;
      break;
    }
    if (start < editor.start || end > editor.end) {
      await editor.drain();
      if (!isCurrent()) return;
      let windowState;
      try {
        windowState = await editor.open(start, { isCurrent });
      } catch (error) {
        if (!isCurrent() || String(error?.message || error).includes('superseded')) return;
        throw error;
      }
      if (!isCurrent()) return;
      showEditorText(windowState);
      source.setSelectionRange(windowState.selectionStart, windowState.selectionEnd);
      sourceRevision += 1;
      visualSectionIndex = null;
    }
    const pageBase = editor.start;
    visualScope = largeVisualScope({ start: { sourceOffset: start }, end: { sourceOffset: Math.max(start, end - 1) } });
    previewSource = null;
    updatePreview();
    searchMatches = readerSearchMatchesShown();
    searchDraft = source.value;
    const inBlock = searchMatches.filter((item) => item.order >= start - pageBase && item.order < end - pageBase);
    let chosen = inBlock[ordinal] || inBlock.at(-1);
    if (!chosen && searchMatches.length) {
      chosen = searchMatches.reduce((best, item) => Math.abs(item.order - (start - pageBase))
        < Math.abs(best.order - (start - pageBase)) ? item : best);
    }
    searchIndex = chosen ? searchMatches.indexOf(chosen) : -1;
    state.order = chosen ? pageBase + chosen.order : null;
    searchFields = measureSearchFields();
    if (chosen && center !== false) {
      if (chosen.visual.field) centerFieldMatch(chosen.visual.field, chosen.visual);
      else centerVisualMatch(chosen.visual.range);
    }
    paintSearchOverlay();
    updateCursor();
  }

  function findEditorSearch(query, preserve) {
    if (searchesStore()) return findPagedEditorSearch(query, preserve);
    clearTimeout(searchRefreshTimer);
    const previous = preserve && query === searchQuery ? searchMatches[searchIndex] || null : null;
    let previousOrder = previous?.order;
    if (previous && source.value !== searchDraft) {
      const nextDraft = source.value;
      let unchangedTail = 0;
      while (unchangedTail < Math.min(searchDraft.length, nextDraft.length)
          && searchDraft.at(-1 - unchangedTail) === nextDraft.at(-1 - unchangedTail)) unchangedTail += 1;
      if (previousOrder >= searchDraft.length - unchangedTail) previousOrder += nextDraft.length - searchDraft.length;
    }
    const view = panes.dataset.view;
    const text = source.value;
    if (query && view !== 'source') updatePreview();
    const raw = query ? occurrences(text, query).map((hit) => ({ source: hit, order: hit.start })) : [];
    searchQuery = query;
    searchDraft = text;
    searchView = view;
    searchMatches = query && view !== 'source' ? addVisualSearchMatches(query, raw) : raw;
    if (view === 'visual') searchMatches = searchMatches.filter((match) => match.visual);
    searchFields = measureSearchFields();
    let index = searchMatches.length ? 0 : -1;
    if (previous && index >= 0) {
      for (let i = 1; i < searchMatches.length; i += 1) {
        if (Math.abs(searchMatches[i].order - previousOrder) < Math.abs(searchMatches[index].order - previousOrder)) index = i;
      }
    }
    return { index, count: searchMatches.length };
  }

  window.markdownVisionEditorSearch = {
    find: findEditorSearch,
    show(index, center) {
      if (readerSearch) {
        void showReaderSearchMatch(index, center).catch((error) => console.error('Could not show the search result:', error));
        return;
      }
      showEditorSearch(index, center);
    },
    usesReaderSearch,
    beginReaderSearch,
    remeasure: () => scheduleSearchPaint(true),
    isStale: () => readerSearch ? false : searchesStore()
      ? !pagedSearchIndex || pagedSearchIndex.store !== pagedEditor?.store
        || pagedSearchIndex.revision !== pagedEditor?.store.revision
        || pagedSearchIndex.query !== searchQuery
      : searchDraft !== source.value || searchView !== panes.dataset.view,
    scope(index) {
      if (readerSearch) return '';
      if (searchesStore() && searchMatches.length === 1 && (panes.dataset.view === 'visual' || isSplit(panes.dataset.view))) {
        return searchMatches[0].visual ? '' : 'sourceOnly';
      }
      const match = searchMatches[index];
      if (!match || !isSplit(searchView)) return '';
      if (!match.visual) return 'sourceOnly';
      return match.source ? '' : 'visualOnly';
    },
    clear() {
      clearTimeout(searchRefreshTimer);
      pagedSearchGeneration += 1;
      pagedSearchNavigationGeneration += 1;
      pagedSearchAbort?.abort();
      pagedSearchAbort = null;
      pagedSearchNavigationAbort?.abort();
      pagedSearchNavigationAbort = null;
      pagedSearchIndex = null;
      pagedSearchPending = null;
      readerSearch = null;
      searchQuery = '';
      searchMatches = [];
      searchFields.clear();
      searchIndex = -1;
      CSS.highlights?.delete('editor-search');
      CSS.highlights?.delete('editor-search-active');
      searchOverlay.replaceChildren();
    }
  };

  function focusSource(span, target = span.node, targetOffset = 0) {
    const targetTop = () => target.getBoundingClientRect().top + targetOffset;
    const previousTop = targetTop() - preview.getBoundingClientRect().top;
    selectView(isSplit(panes.dataset.view) ? panes.dataset.view : 'split', source);
    source.setSelectionRange(span.start, span.end, 'backward');

    const visualBounds = preview.getBoundingClientRect();
    const visualOffset = Math.max(24, Math.min(previousTop, preview.clientHeight / 3));
    preview.scrollTop += targetTop() - visualBounds.top - visualOffset;

    const position = measureSourcePosition(span.start);
    const sourceBounds = source.getBoundingClientRect();
    const sourceOffset = targetTop() - sourceBounds.top;
    const visibleOffset = Math.max(18, Math.min(sourceOffset, source.clientHeight - 32));
    source.scrollTop = position.top - visibleOffset;
    source.scrollLeft = Math.max(0, position.left - source.clientWidth / 2);
    updateCursor();
  }

  function focusBlockSource(span) {
    const field = span.node.querySelector('.visual-code-editor');
    if (!field || !visitedCodeEditors.has(field)) {
      focusSource(span);
      return;
    }
    const start = codeSelectionSourceOffset(span, field, field.selectionStart);
    const end = codeSelectionSourceOffset(span, field, field.selectionEnd);
    if (start === null || end === null) {
      focusSource(span);
      return;
    }
    const line = newlineCountBefore(field.value, field.selectionStart);
    const lineOffset = line * parseFloat(getComputedStyle(field).lineHeight) - field.scrollTop;
    focusSource({ start, end }, field, lineOffset);
  }

  // The code field offset nearest a source offset: the inverse of
  // codeSelectionSourceOffset, which grows with the field offset.
  function codeFieldOffset(block, field, sourceOffset) {
    const range = visualRanges.get(field.closest('[data-visual-block]')?.dataset.visualBlock) || block;
    const span = { start: range.start, end: range.end, text: source.value.slice(range.start, range.end) };
    let low = 0;
    let high = field.value.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      const mapped = codeSelectionSourceOffset(span, field, middle);
      if (mapped === null) return 0;
      if (mapped < sourceOffset) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  function codeSelectionSourceOffset(span, field, offset) {
    if (isCodeFenceOpenerText(span.text)) {
      const firstLineEnd = span.text.indexOf('\n');
      return span.start + (firstLineEnd < 0 ? span.text.length : firstLineEnd + 1) + offset;
    }
    const lineIndex = newlineCountBefore(field.value, offset);
    const lineStart = lineStartAt(span.text, lineIndex);
    if (lineStart < 0) return null;
    const sourceLineEnd = span.text.indexOf('\n', lineStart);
    const sourceLineLimit = sourceLineEnd < 0 ? span.text.length : sourceLineEnd;
    const indent = span.text.charCodeAt(lineStart) === 9 ? 1
      : span.text.charCodeAt(lineStart) === 32 && span.text.charCodeAt(lineStart + 1) === 32
        && span.text.charCodeAt(lineStart + 2) === 32 && span.text.charCodeAt(lineStart + 3) === 32 ? 4 : 0;
    if (lineStart + indent > sourceLineLimit) return null;
    const fieldLineStart = field.value.lastIndexOf('\n', offset - 1) + 1;
    return span.start + lineStart + indent + offset - fieldLineStart;
  }

  // Visual edits take the same path into the store, and the same undo
  // history, as Markdown edits.
  function storeVisualEdit(selectionStart, selectionEnd, direction = 'forward') {
    source.setSelectionRange(selectionStart, selectionEnd, direction);
    // An edit made in Visual has its own place, also when the Markdown side
    // still has a selection that goes past its window.
    pagedDocumentSelection = null;
    pagedVisualInputDispatch = true;
    try { source.dispatchEvent(new Event('input', { bubbles: true })); }
    finally { pagedVisualInputDispatch = false; }
  }

  // Undo or Redo at work, with what was typed meanwhile, and edits that are
  // being put in again: the document is about to change.
  let historySteps = 0;
  let heldTyping = [];
  let staleInputs = 0;
  const editsUnderWay = () => historySteps > 0 || staleInputs > 0 || pagedInputPending;

  // Resolves once no edit is on its way into the store. A command given just
  // after an edit waits for it here.
  async function storePendingEdits() {
    while (active && editsUnderWay()) {
      await storeTypedEdits();
      if (editsUnderWay()) await new Promise((resolve) => setTimeout(resolve, 4));
    }
  }

  // The same without waiting for Undo, for Undo itself.
  async function storeTypedEdits() {
    while (active && pagedInputPending) {
      await pagedInputPromise?.catch(() => {});
      if (pagedInputPending) await new Promise((resolve) => setTimeout(resolve, 4));
    }
  }

  // Select All given while an edit was being stored covers the edited text.
  function renewWholeDocumentSelection() {
    const editor = pagedEditor;
    if (!editor || !pagedDocumentSelection?.whole || pagedDocumentSelection.revision === editor.revision) return;
    pagedDocumentSelection = { ...pagedDocumentSelection, end: editor.length, revision: editor.revision };
    editor.setSelection(0, editor.length, 'forward');
    selectAllSource();
  }

  function applyVisualPatch(start, end, text) {
    if (visualWholeSelected()) return; // replaced as a whole or not at all
    if (putBackEditorText()) {
      redrawVisualOutOfStep();
      return;
    }
    if (source.value.slice(start, end) === text) return;
    const top = preview.scrollTop;
    const nextSource = source.value.slice(0, start) + text + source.value.slice(end);
    resizeVisualScope(nextSource);
    source.value = nextSource;
    if (pagedEditor) storeVisualEdit(start + text.length, start + text.length);
    updatePreview();
    preview.scrollTop = top;
    preview.focus();
    updateDirty();
  }

  // Code without a named language is typed into directly: its Automatic label
  // follows after a pause.
  let codeLabelTimer = 0;
  preview.addEventListener('input', () => {
    const node = getSelection()?.anchorNode;
    const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    if (!preview.contains(element) || !element.closest('pre')) return;
    clearTimeout(codeLabelTimer);
    codeLabelTimer = setTimeout(() => window.markdownVisionReader.refreshCodeLanguageLabel(element), 400);
  });

  preview.addEventListener('markdownvision:codelanguage', (event) => {
    const span = displayedBlock(event.target);
    const code = span && closedCodeBlock(span.text);
    if (!code) return;
    const language = event.detail.language;
    let replacement;
    if (code.indented) {
      replacement = fenceCode(code.body);
      replacement = replacement.replace(/^(\x60{3,})/, '$1' + language);
      if (span.text.includes('\r\n')) replacement = replacement.replace(/\r?\n/g, '\r\n');
    } else {
      const info = code.opener[2];
      const rest = info.trim().replace(/^\S+/, '').trimStart();
      const nextInfo = (language || (rest ? 'auto' : '')) + (rest ? ' ' + rest : '');
      const firstNewline = span.text.indexOf('\n');
      const newlineStart = firstNewline > 0 && span.text[firstNewline - 1] === '\r' ? firstNewline - 1 : firstNewline;
      replacement = code.opener[1] + nextInfo + (firstNewline < 0 ? '' : span.text.slice(newlineStart));
    }
    applyVisualPatch(span.start, span.end, replacement);
  });

  function applySourcePatch(start, end, text, selectionStart, selectionEnd) {
    source.focus();
    applySourceRangeEdit(start, end, text, {
      start: start + selectionStart,
      end: start + selectionEnd,
      direction: source.selectionDirection,
    });
  }

  function showVisualEdit(title, fields, apply, extraActions = [], actionChoices = null) {
    hideRestriction();
    stopOperationSelection();
    stopOperationSelection = () => {};
    const snapshot = source.value;
    const form = editDialog.querySelector('form');
    const inputs = $('#visualEditFields');
    const footer = $('#visualEditActions');
    const error = $('#visualEditError');
    setInterfaceLanguage(editDialog, true);
    $('#visualEditTitle').textContent = interfaceText(title);
    error.hidden = true;
    inputs.replaceChildren();
    footer.replaceChildren();
    for (const [name, label, value, multiline, caret] of fields) {
      const group = document.createElement('label');
      const input = document.createElement(multiline ? 'textarea' : 'input');
      input.name = name;
      input.value = value;
      input.dir = 'auto';
      // Values come from the document and may use a different language from
      // the dialog's translated labels.
      input.lang = '';
      if (multiline) {
        input.rows = Math.min(10, Math.max(3, countLines(value, 10)));
        input.setSelectionRange(caret, caret);
        input.addEventListener('input', () => resizeDialogTextarea(input));
        input.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) {
            event.preventDefault();
            form.requestSubmit();
          }
        });
      }
      group.append(interfaceText(label), input);
      inputs.append(group);
    }
    if (extraActions.length || actionChoices?.length) {
      const label = document.createElement('label');
      const select = document.createElement('select');
      select.name = 'operation';
      const saveLabel = ['Link', 'Edit link'].includes(title) ? 'Edit link'
        : fields.length ? 'Update text' : 'Keep unchanged';
      for (const [value, text] of actionChoices || [['save', saveLabel], ...extraActions]) {
        select.add(new Option(interfaceText(text), value));
      }
      const fullSelection = document.createElement('span');
      fullSelection.className = 'visual-edit-full-selection';
      fullSelection.setAttribute('aria-hidden', 'true');
      fullSelection.hidden = true;
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d');
      const updateSelection = () => {
        const text = select.selectedOptions[0]?.textContent || '';
        fullSelection.textContent = text;
        if (context) context.font = getComputedStyle(select).font;
        fullSelection.hidden = !text || (context && context.measureText(text).width <= select.clientWidth - 35);
      };
      select.addEventListener('change', updateSelection);
      const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(updateSelection) : null;
      observer?.observe(select);
      if (!observer) window.addEventListener('resize', updateSelection);
      stopOperationSelection = () => {
        observer?.disconnect();
        if (!observer) window.removeEventListener('resize', updateSelection);
      };
      label.append(interfaceText('Action'), select, fullSelection);
      inputs.append(label);
      requestAnimationFrame(updateSelection);
      document.fonts?.ready.then(() => { if (select.isConnected) updateSelection(); });
    }
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = interfaceText('Cancel');
    cancel.addEventListener('click', () => editDialog.close());
    const confirm = document.createElement('button');
    confirm.type = 'submit';
    confirm.textContent = interfaceText('Apply');
    confirm.className = 'primary-button';
    footer.append(cancel, confirm);
    form.onsubmit = (event) => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      const patch = source.value === snapshot ? apply(data, data.operation || 'save') : 'The Markdown changed. Reopen this editor to try again.';
      if (patch?.replaceImage instanceof HTMLImageElement) {
        editDialog.close();
        pictureTarget = patch.replaceImage;
        pictureRange = null;
        pictureGeneration = documentGeneration;
        pictureFile.click();
        return;
      }
      if (patch?.sourcePatch) {
        editDialog.close();
        applySourcePatch(...patch.sourcePatch);
        return;
      }
      if (typeof patch?.applyVisual === 'function') {
        editDialog.close();
        patch.applyVisual();
        return;
      }
      if (typeof patch === 'string') {
        error.textContent = interfaceText(patch);
        error.hidden = false;
        return;
      }
      editDialog.close();
      if (patch) applyVisualPatch(...patch);
    };
    editDialog.showModal();
    inputs.querySelectorAll('textarea').forEach(resizeDialogTextarea);
    const first = inputs.querySelector('input,textarea');
    if (first) {
      first.focus();
      if (first.tagName !== 'TEXTAREA') first.select();
    } else inputs.querySelector('select')?.focus();
  }

  function resizeDialogTextarea(input) {
    input.style.height = 'auto';
    input.style.height = input.scrollHeight + 2 + 'px';
  }

  function editVisualListItem(span, index, allowStructure = true) {
    const lines = blockLines(span.text);
    const line = lines[index];
    if (!line) return;
    const item = window.markdownVisionReader.readListItem(line.text);
    if (!item || (item.indent && allowStructure)) return;
    const trailing = item.body.match(/[ \t]*$/)[0];
    const itemText = item.body.slice(0, item.body.length - trailing.length);
    showVisualEdit('Edit list item', [['text', 'Item text (Markdown)', itemText]], ({ text }, action) => {
      if (action === 'add') {
        const marker = item.marker.replace(/^\d+/, (number) => String(Number(number) + 1));
        const prefix = item.prefix.replace(item.marker, marker);
        const task = item.task ? '[ ]' + (item.taskSpacing || ' ') : '';
        return [span.start + line.end, span.start + line.end, '\n' + prefix + task + interfaceText('New item')];
      }
      if (action === 'remove') {
        const start = index === lines.length - 1 && index > 0 ? line.start - 1 : line.start;
        const end = index < lines.length - 1 ? line.end + 1 : line.end;
        return [span.start + start, span.start + end, ''];
      }
      if (text === itemText) return null;
      if (!text.trim()) return allowStructure ? 'Enter item text or choose Remove item.' : 'Enter item text.';
      return [span.start + line.start + item.bodyStart, span.start + line.end - trailing.length,
        (item.task && !item.taskSpacing ? ' ' : '') + text.trim()];
    }, allowStructure ? [['add', 'Add item below'], ['remove', 'Remove item']] : []);
  }

  function listIndentEdit(lines, items, index, subtreeEnd, outdent) {
    const depth = items[index].indent.length;
    let relative = index - 1;
    while (relative >= 0 && items[relative].indent.length > (outdent ? depth - 1 : depth)) relative -= 1;
    if (relative < 0) return null;
    const neighbor = items[relative];
    const neighborDepth = neighbor.indent.length;
    if (outdent ? neighborDepth >= depth : neighborDepth !== depth) return null;

    let after = subtreeEnd;
    if (outdent) {
      // Keep later siblings under the old parent by placing the promoted item after them.
      while (after < items.length && items[after].indent.length > neighborDepth) after += 1;
    }
    const child = items[relative + 1];
    const width = child?.indent.length > neighborDepth && relative + 1 < index
      ? child.indent.length - neighborDepth : Math.max(2, neighbor.prefix.length - neighborDepth);
    const delta = outdent ? neighborDepth - depth : width;
    const shifted = lines.slice(index, subtreeEnd).map(({ text }) =>
      delta < 0 ? text.slice(-delta) : ' '.repeat(delta) + text);
    const siblings = lines.slice(subtreeEnd, after).map(({ text }) => text).join('\n');
    const start = lines[index].start;
    const end = lines[after - 1].end;
    const replacement = () => (siblings ? siblings + '\n' : '') + shifted.join('\n');
    const staysAList = (text) => {
      const candidate = lines.slice(0, index).map((line) => line.text)
        .concat(text, lines.slice(after).map((line) => line.text)).join('\n');
      const blocks = window.markdownVisionReader.renderBlocks(candidate, new Set());
      return blocks.length > 0 && blocks.every((block) => block.kind === 'list');
    };
    let text = replacement();
    let caretDelta = delta;
    if (!staysAList(text)) {
      // A new ordered sublist must start at 1 to interrupt the parent paragraph.
      if (outdent || !/^\d/.test(items[index].marker)) return null;
      const originalLength = shifted[0].length;
      shifted[0] = shifted[0].replace(/^( +)\d+(?=[.)][ \t])/, (_, indent) => indent + '1');
      caretDelta += shifted[0].length - originalLength;
      text = replacement();
      if (!staysAList(text)) return null;
    }
    return { start, end, text, itemStart: start + (siblings ? siblings.length + 1 : 0), delta: caretDelta };
  }

  function listIndentContext(text, index) {
    const lines = blockLines(text);
    const items = lines.map((line) => window.markdownVisionReader.readListItem(line.text));
    const item = items[index];
    if (!item || items.some((entry) => !entry || /\t/.test(entry.prefix))) return null;
    let subtreeEnd = index + 1;
    while (subtreeEnd < items.length && items[subtreeEnd].indent.length > item.indent.length) subtreeEnd += 1;
    return { lines, item, subtreeEnd, indent: listIndentEdit(lines, items, index, subtreeEnd, false),
      outdent: listIndentEdit(lines, items, index, subtreeEnd, true) };
  }

  function sourceListItemAt(text, start, end) {
    let markerStart = start;
    while (markerStart < end && (text.charCodeAt(markerStart) === 32 || text.charCodeAt(markerStart) === 9)) markerStart += 1;
    const marker = text.charCodeAt(markerStart);
    if (marker === 45 || marker === 43 || marker === 42) markerStart += 1;
    else {
      const digitsStart = markerStart;
      while (text.charCodeAt(markerStart) >= 48 && text.charCodeAt(markerStart) <= 57) markerStart += 1;
      if (markerStart === digitsStart || (text.charCodeAt(markerStart) !== 46 && text.charCodeAt(markerStart) !== 41)) return null;
      markerStart += 1;
    }
    if (text.charCodeAt(markerStart) !== 32 && text.charCodeAt(markerStart) !== 9) return null;
    return window.markdownVisionReader.readListItem(text.slice(start, end));
  }

  function sourceListBlock(text, rowStart, rowEnd) {
    let start = rowStart;
    while (start > 0 && text.charCodeAt(start - 1) === 10) {
      const previousEnd = start - 1;
      const previousStart = text.lastIndexOf('\n', previousEnd - 1) + 1;
      if (!sourceListItemAt(text, previousStart, previousEnd)) break;
      start = previousStart;
    }
    let end = rowEnd;
    while (end < text.length && text.charCodeAt(end) === 10) {
      const nextStart = end + 1;
      const nextNewline = text.indexOf('\n', nextStart);
      const nextEnd = nextNewline < 0 ? text.length : nextNewline;
      if (!sourceListItemAt(text, nextStart, nextEnd)) break;
      end = nextEnd;
    }
    if (start === rowStart && end === rowEnd) return null;
    return { start, end, text: text.slice(start, end) };
  }

  function sourceFenceOpenAt(text, limit) {
    let opening = null;
    let search = 0;
    while (search < limit) {
      const backticks = text.indexOf('```', search);
      const tildes = text.indexOf('~~~', search);
      const markerStart = backticks < 0 ? tildes : tildes < 0 ? backticks : Math.min(backticks, tildes);
      if (markerStart < 0 || markerStart >= limit) break;
      const lineStart = text.lastIndexOf('\n', markerStart - 1) + 1;
      let indentEnd = lineStart;
      while (indentEnd < markerStart && text.charCodeAt(indentEnd) === 32) indentEnd += 1;
      const newline = text.indexOf('\n', markerStart);
      const lineEnd = newline < 0 || newline > limit ? limit : newline;
      if (indentEnd === markerStart && markerStart - lineStart <= 3) {
        const marker = text.charCodeAt(markerStart);
        let runEnd = markerStart;
        while (runEnd < lineEnd && text.charCodeAt(runEnd) === marker) runEnd += 1;
        const runLength = runEnd - markerStart;
        if (runLength >= 3) {
          if (!opening) {
            let invalidBacktickInfo = false;
            if (marker === 96) {
              const extraBacktick = text.indexOf('`', runEnd);
              invalidBacktickInfo = extraBacktick >= 0 && extraBacktick < lineEnd;
            }
            if (!invalidBacktickInfo) opening = { marker, length: runLength };
          } else if (marker === opening.marker && runLength >= opening.length) {
            let suffixEnd = runEnd;
            while (suffixEnd < lineEnd && (text.charCodeAt(suffixEnd) === 32 || text.charCodeAt(suffixEnd) === 9)) suffixEnd += 1;
            if (suffixEnd === lineEnd) opening = null;
          }
        }
      }
      search = lineEnd < limit ? lineEnd + 1 : limit;
    }
    return opening !== null;
  }

  function sourceLineIsBlank(text, start, end) {
    for (let offset = start; offset < end; offset += 1) {
      const character = text.charCodeAt(offset);
      if (character !== 32 && character !== 9) return false;
    }
    return true;
  }

  function sourceListBlockIsLocal(text, block) {
    if (!block || countLines(block.text, 2) < 2 || text.includes('<') || text.includes(':::')
        || sourceFenceOpenAt(text, block.start)) return false;
    let safe = true;
    forEachBlockLine(block.text, (lineText) => {
      const item = window.markdownVisionReader.readListItem(lineText);
      if (!item || item.indent.length >= 4 || /\t/.test(item.prefix)) safe = false;
    });
    if (!safe) return false;
    if (block.start > 0) {
      const previousEnd = block.start - 1;
      const previousStart = text.lastIndexOf('\n', previousEnd - 1) + 1;
      if (!sourceLineIsBlank(text, previousStart, previousEnd)) return false;
      if (previousStart > 0) {
        const earlierEnd = previousStart - 1;
        const earlierStart = text.lastIndexOf('\n', earlierEnd - 1) + 1;
        if (sourceListItemAt(text, earlierStart, earlierEnd)) return false;
      }
    }
    if (block.end < text.length) {
      if (text.charCodeAt(block.end) !== 10) return false;
      const nextStart = block.end + 1;
      const nextNewline = text.indexOf('\n', nextStart);
      const nextEnd = nextNewline < 0 ? text.length : nextNewline;
      if (!sourceLineIsBlank(text, nextStart, nextEnd)) return false;
      if (nextNewline >= 0 && nextNewline + 1 < text.length) {
        const followingStart = nextNewline + 1;
        const followingNewline = text.indexOf('\n', followingStart);
        const followingEnd = followingNewline < 0 ? text.length : followingNewline;
        if (sourceListItemAt(text, followingStart, followingEnd)) return false;
      }
    }
    return true;
  }

  function sourceListIndentSpan(text, rowStart, rowEnd) {
    const local = sourceListBlock(text, rowStart, rowEnd);
    if (sourceListBlockIsLocal(text, local)) {
      const localOffset = rowStart - local.start;
      const localSpan = window.markdownVisionReader.renderBlocks(local.text, new Set())
        .find((block) => block.kind === 'list' && localOffset >= block.start && rowEnd - local.start <= block.end);
      if (localSpan) return { start: local.start + localSpan.start, source: localSpan.source };
    }
    const span = window.markdownVisionReader.renderBlocks(text, new Set())
      .find((block) => block.kind === 'list' && rowStart >= block.start && rowEnd <= block.end);
    return span ? { start: span.start, source: span.source } : null;
  }

  function editVisualListStructure(span, index) {
    const context = listIndentContext(span.text, index);
    if (!context) return;
    const { lines, item, subtreeEnd, indent, outdent } = context;
    const actions = [['add', 'Add item below']];
    if (subtreeEnd === index + 1) actions.push(['remove', 'Remove item']);
    if (indent) actions.push(['indent', 'Indent under previous item']);
    if (outdent) actions.push(['outdent', 'Outdent item']);
    showVisualEdit('List options', [], (_data, action) => {
      if (action === 'save') return null;
      if (action === 'add') {
        const marker = item.marker.replace(/^\d+/, (number) => String(Number(number) + 1));
        const prefix = item.indent + marker + item.prefix.slice(item.indent.length + item.marker.length);
        const task = item.task ? '[ ]' + (item.taskSpacing || ' ') : '';
        const at = lines[subtreeEnd - 1].end;
        return [span.start + at, span.start + at, '\n' + prefix + task + interfaceText('New item')];
      }
      if (action === 'remove') {
        const start = index === lines.length - 1 && index > 0 ? lines[index].start - 1 : lines[index].start;
        const end = index < lines.length - 1 ? lines[index].end + 1 : lines[index].end;
        return [span.start + start, span.start + end, ''];
      }
      const edit = action === 'indent' ? indent : action === 'outdent' ? outdent : null;
      if (edit) return [span.start + edit.start, span.start + edit.end, edit.text];
      return null;
    }, actions);
  }

  function indentSourceListItem(outdent) {
    if (sourceSelectionTouchesUnknownWindowEdge()) return null;
    const start = source.selectionStart;
    const end = source.selectionEnd;
    const rowStart = start ? source.value.lastIndexOf('\n', start - 1) + 1 : 0;
    const newline = source.value.indexOf('\n', start);
    const rowEnd = newline < 0 ? source.value.length : newline;
    if (!sourceListItemAt(source.value, rowStart, rowEnd)) return false;
    if (end > rowEnd) return null;
    const span = sourceListIndentSpan(source.value, rowStart, rowEnd);
    if (!span) return false;
    const index = blockLines(span.source).findIndex((line) => span.start + line.start === rowStart);
    const edit = listIndentContext(span.source, index)?.[outdent ? 'outdent' : 'indent'];
    // Leave keyboard focus navigation available when the item cannot move.
    if (!edit) return null;

    const direction = source.selectionDirection;
    const from = span.start + edit.start;
    const to = span.start + edit.end;
    const movedStart = span.start + edit.itemStart;
    applySourceRangeEdit(from, to, edit.text, {
      start: movedStart + Math.max(0, start - rowStart + edit.delta),
      end: movedStart + Math.max(0, end - rowStart + edit.delta),
      direction,
    });
    return true;
  }

  function indentVisualListItem(target, outdent) {
    if (!target.isContentEditable || target.closest('button,input,textarea,td,th')) return false;
    const range = currentVisualRange();
    const itemAt = (node) => (node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement)?.closest('li');
    const item = itemAt(range?.startContainer);
    const span = item && displayedBlock(item);
    if (!span || itemAt(range.endContainer) !== item) return false;
    const list = span.node.matches('ul,ol') ? span.node : span.node.querySelector(':scope > ul, :scope > ol');
    if (!list || visualBlocks.get(span.node.dataset.visualBlock)?.kind === 'complex') return false;
    const items = [...list.querySelectorAll('li')];
    const index = items.indexOf(item);
    if (items.length !== blockLines(span.text).length) return false;
    const edit = listIndentContext(span.text, index)?.[outdent ? 'outdent' : 'indent'];
    if (!edit) return false;

    const offset = visibleTextOffset(item, range.startContainer, range.startOffset) ?? 0;
    const endOffset = visibleTextOffset(item, range.endContainer, range.endOffset) ?? offset;
    const backward = !range.collapsed && window.getSelection().anchorNode === range.endContainer
      && window.getSelection().anchorOffset === range.endOffset;
    applyVisualPatch(span.start + edit.start, span.start + edit.end, edit.text);
    const position = span.start + edit.itemStart;
    for (const [id, mapped] of visualRanges) {
      if (position < mapped.start || position >= mapped.end) continue;
      const node = preview.querySelector('[data-visual-block="' + id + '"]');
      const row = blockLines(source.value.slice(mapped.start, mapped.end))
        .findIndex((line) => mapped.start + line.start === position);
      const moved = node?.querySelectorAll('li')[row];
      if (!moved) break;
      const start = visiblePointAtTextOffset(moved, offset, true);
      const end = visiblePointAtTextOffset(moved, endOffset, true);
      const field = (start[0].parentElement || moved).closest('[data-editable-list-link]');
      if (field) field.focus({ preventScroll: true });
      else if (!moved.isContentEditable) {
        moved.querySelector(':scope > button[data-visual-edit="list-structure"]')?.focus({ preventScroll: true });
        break;
      }
      window.getSelection().setBaseAndExtent(...(backward ? [...end, ...start] : [...start, ...end]));
      break;
    }
    return true;
  }

  function editSetextHeadingStyle(span) {
    const lines = blockLines(span.text);
    if (lines.length !== 2 || !/^ {0,3}(?:=+|-+)[ \t]*$/.test(lines[1].text)) return;
    const choices = Array.from({ length: 6 }, (_, index) => ['h' + (index + 1), interfaceText('Heading {level}', { level: index + 1 })]);
    showVisualEdit('Heading style', [], (_data, action) => {
      if (action === 'save') return null;
      const level = Number(action.slice(1));
      if (level < 1 || level > 6) return null;
      return [span.start, span.end, '#'.repeat(level) + ' ' + lines[0].text.replace(/^ {0,3}/, '')];
    }, choices);
  }

  // A note written in the text itself: ^[a note].
  function editVisualFootnote(index) {
    if (!syncVisualDraft()) return;
    previewSource = null;
    updatePreview();
    const note = visualInlineNotes.find((entry) => entry.index === index);
    if (!note) return;
    const start = (visualScope?.start ?? 0) + note.start;
    showVisualEdit('Edit footnote', [['text', 'Note text', note.text]], ({ text }) => {
      if (text === note.text) return null;
      if (!text.trim() || /[\r\n]/.test(text)) return 'Enter the note text on one line.';
      let depth = 0;
      for (const char of text.replace(/\\./g, '')) if (depth >= 0) depth += char === '[' ? 1 : char === ']' ? -1 : 0;
      return [start, start + note.text.length, depth ? text.replace(/\\?([[\]])/g, '\\$1') : text];
    });
  }

  function editDirectListItem(target) {
    const item = target?.closest('li');
    const span = item && displayedBlock(item);
    if (!span || item.parentElement !== span.node) return false;
    editVisualListItem(span, [...item.parentElement.children].indexOf(item));
    return true;
  }

  function toggleVisualTask(span, index) {
    const line = blockLines(span.text)[index];
    if (!line) return;
    const item = window.markdownVisionReader.readListItem(line.text);
    if (!item?.task) return;
    const marker = span.start + line.start + item.prefix.length + 1;
    applyVisualPatch(marker, marker + 1, item.task === '[ ]' ? 'x' : ' ');
  }

  function readMultilineCell(markdown) {
    const visible = window.markdownVisionReader.withoutInlineCode(markdown);
    const breaks = [];
    const writer = createChunkedTextWriter();
    let start = 0;
    for (const match of visible.matchAll(/(\\*)<br[ \t]*\/?>/gi)) {
      const slashes = match[1].length;
      if (slashes % 2) continue;
      const position = match.index + slashes;
      const end = match.index + match[0].length;
      writer.append(markdown.slice(start, position));
      writer.append('\n');
      breaks.push(markdown.slice(position, end));
      start = end;
    }
    writer.append(markdown.slice(start));
    return { value: writer.finish(), breaks };
  }

  function writeMultilineCell(value, breaks) {
    const normalized = value.includes('\r') ? value.replace(/\r\n?/g, '\n') : value;
    const lineCount = countLines(normalized);
    const writer = createChunkedTextWriter();
    forEachBlockLine(normalized, (line, index) => {
      if (index) writer.append(breaks[index - 1] || '<br>');
      writer.append(line);
      if (index < lineCount - 1) {
        let slashes = 0;
        for (let offset = line.length - 1; offset >= 0 && line.charCodeAt(offset) === 92; offset -= 1) slashes += 1;
        if (slashes % 2) writer.append('\\');
      }
    });
    return writer.finish().trim().replace(/(\\*)\|/g, (match, slashes) => slashes.length % 2 ? match : slashes + '\\|');
  }

  function renderedCellText(root) {
    let text = '';
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.nodeType === Node.TEXT_NODE) text += node.data;
      else if (node.tagName === 'BR') text += '\n';
    }
    return text;
  }

  function tableCellTextMap(markdown) {
    const visibleParts = [];
    const segments = [];
    let sourceOffset = 0;
    let visibleOffset = 0;
    const appendLinear = (end) => {
      if (end <= sourceOffset) return;
      const text = markdown.slice(sourceOffset, end);
      visibleParts.push(text);
      segments.push({ visibleStart: visibleOffset, visibleEnd: visibleOffset + text.length,
        sourceStart: sourceOffset, sourceEnd: end });
      visibleOffset += text.length;
    };
    const pattern = /<br[ \t]*\/?>|\\([\\\x60*_[\]{}()#+\-.!|<>~&])|&(?:#[0-9]{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]*);|[\\\x60*_[\]<>!&#~]/gi;
    let match;
    while ((match = pattern.exec(markdown))) {
      appendLinear(match.index);
      const raw = match[0];
      let visible;
      if (match[1]) visible = match[1];
      else if (/^<br/i.test(raw)) visible = '\n';
      else if (raw.startsWith('&') && raw.endsWith(';')) {
        const decoded = window.markdownVisionReader.decodeMarkdownEntity(raw);
        visible = decoded !== raw && !/[\r\n\t\u00a0]/.test(decoded) ? decoded : null;
      } else visible = null;
      if (visible === null) return null;
      visibleParts.push(visible);
      segments.push({ visibleStart: visibleOffset, visibleEnd: visibleOffset + visible.length,
        sourceStart: match.index, sourceEnd: pattern.lastIndex });
      visibleOffset += visible.length;
      sourceOffset = pattern.lastIndex;
    }
    appendLinear(markdown.length);
    return { text: visibleParts.join(''), segments };
  }

  function tableCellSegmentAt(cell, visibleOffset) {
    const segments = cell.segments;
    if (!segments?.length) return null;
    const offset = Math.max(0, Math.min(cell.text.length, visibleOffset));
    let low = 0;
    let high = segments.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (segments[middle].visibleEnd < offset) low = middle + 1;
      else high = middle;
    }
    return segments[Math.min(low, segments.length - 1)];
  }

  function splitsSurrogatePair(value, offset) {
    if (offset <= 0 || offset >= value.length) return false;
    const before = value.charCodeAt(offset - 1);
    const after = value.charCodeAt(offset);
    return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
  }

  function alignTableCellDiff(cell, value, prefix, suffix) {
    // Diff offsets use UTF-16 units. Keep syntax entities and Unicode scalars intact
    // so the visible replacement covers the same complete source token.
    let changed = true;
    while (changed) {
      changed = false;
      const prefixSegment = tableCellSegmentAt(cell, prefix);
      if (prefixSegment && prefix > prefixSegment.visibleStart && prefix < prefixSegment.visibleEnd
          && prefixSegment.sourceEnd - prefixSegment.sourceStart
            !== prefixSegment.visibleEnd - prefixSegment.visibleStart) {
        prefix = prefixSegment.visibleStart;
        changed = true;
      }
      const oldEnd = cell.text.length - suffix;
      const endSegment = tableCellSegmentAt(cell, oldEnd);
      if (endSegment && oldEnd > endSegment.visibleStart && oldEnd < endSegment.visibleEnd
          && endSegment.sourceEnd - endSegment.sourceStart
            !== endSegment.visibleEnd - endSegment.visibleStart) {
        suffix = cell.text.length - endSegment.visibleEnd;
        changed = true;
      }
      if (splitsSurrogatePair(cell.text, prefix) || splitsSurrogatePair(value, prefix)) {
        prefix -= 1;
        changed = true;
      }
      if (splitsSurrogatePair(cell.text, cell.text.length - suffix)
          || splitsSurrogatePair(value, value.length - suffix)) {
        suffix -= 1;
        changed = true;
      }
    }
    return { prefix, suffix };
  }

  function tableCellSourceOffset(cell, visibleOffset, affinity) {
    const segment = tableCellSegmentAt(cell, visibleOffset);
    if (!segment) return 0;
    const offset = Math.max(0, Math.min(cell.text.length, visibleOffset));
    if (offset <= segment.visibleStart) return segment.sourceStart;
    if (offset >= segment.visibleEnd) return segment.sourceEnd;
    if (segment.sourceEnd - segment.sourceStart === segment.visibleEnd - segment.visibleStart) {
      return segment.sourceStart + offset - segment.visibleStart;
    }
    return affinity === 'end' ? segment.sourceEnd : segment.sourceStart;
  }

  function tableEditCaret(control, value, event) {
    if (!event) return 0;
    const position = Number.isFinite(event.clientX) && Number.isFinite(event.clientY)
      ? document.caretRangeFromPoint(event.clientX, event.clientY) : null;
    const selection = window.getSelection();
    const caret = position || (selection?.focusNode && control.contains(selection.focusNode)
      ? { startContainer: selection.focusNode, startOffset: selection.focusOffset } : null);
    if (!caret || !control.contains(caret.startContainer)) return 0;
    const textMap = tableCellTextMap(value);
    const rendered = renderedCellText(control);
    if (!textMap || textMap.text !== rendered) return 0;
    const prefix = document.createRange();
    prefix.setStart(control, 0);
    prefix.setEnd(caret.startContainer, caret.startOffset);
    const visiblePrefix = renderedCellText(prefix.cloneContents()).length;
    return tableCellSourceOffset(textMap, visiblePrefix, 'start');
  }

  function editVisualTableCell(span, control, event, prefix = '') {
    const rows = editableTable(span.text, prefix);
    const rowIndex = Number(control.dataset.row);
    const column = Number(control.dataset.index);
    const index = rowIndex ? rowIndex + 1 : 0;
    const row = rows?.[index];
    const cell = row?.cells[column];
    if (!row || column < 0 || column >= rows[0].cells.length) return;
    if (!cell) {
      showVisualEdit('Edit table cell', [['cell', 'Cell text', '', true, 0]], ({ cell: value }) => {
        if (!value.trim()) return null;
        const text = value.trim().replace(/([\\\x60*_[\]<>!&#~|])/g, '\\$1').replace(/\r?\n/g, '<br>');
        const end = row.text.trimEnd().length;
        const hasClosingPipe = row.text[row.cells.at(-1).fieldEnd] === '|';
        const addition = (hasClosingPipe ? '' : ' |') + '   |'.repeat(column - row.cells.length) + ' ' + text + ' |';
        return [span.start + row.start + end, span.start + row.start + end, addition];
      });
      return;
    }
    const start = span.start + row.start + cell.start;
    const end = span.start + row.start + cell.end;
    if (control.dataset.visualEdit === 'table-cell-source') {
      focusSource({ start, end }, control);
      return;
    }
    const operations = [];
    if (control.dataset.tableStructure === 'true') {
      operations.push(['add-row', 'Add row below'], ['add-column', 'Add column after']);
      if (index) operations.push(['remove-row', 'Remove row']);
      if (row.cells.length > 2) operations.push(['remove-column', 'Remove column']);
    }
    if (control.dataset.tableStructure) {
      operations.push(['align-left', 'Align column left'], ['align-center', 'Center column'],
        ['align-right', 'Align column right']);
    }
    const { value, breaks } = readMultilineCell(row.text.slice(cell.start, cell.end));
    const caret = tableEditCaret(control, value, event);
    showVisualEdit('Edit table cell', [['cell', 'Cell text (Markdown)', value, true, caret]], (data, action) => {
      if (action === 'save') {
        if (data.cell === value) return null;
        const text = writeMultilineCell(data.cell, breaks);
        if (readMultilineCell(text).breaks.length < countLines(data.cell) - 1) {
          return 'Close inline code before adding a line break.';
        }
        const next = row.text.slice(0, cell.start) + text + row.text.slice(cell.end);
        if (window.markdownVisionReader.tableCellRanges(next).length !== row.cells.length) {
          return 'This cell text would change the table structure. Add a space before the separator in Markdown.';
        }
        return [start, end, text];
      }
      if (action === 'add-row') {
        const after = rows[Math.max(index, 1)].end;
        const added = '\n' + prefix + '|' + '   |'.repeat(row.cells.length);
        return [span.start + after, span.start + after, added];
      }
      if (action === 'remove-row') return [span.start + row.start - prefix.length - 1, span.start + row.end, ''];
      if (action.startsWith('align-')) {
        const divider = rows[1];
        const part = divider.cells[column];
        const dashes = divider.text.slice(part.start, part.end).replaceAll(':', '');
        const mark = (action === 'align-right' ? '' : ':') + dashes + (action === 'align-left' ? '' : ':');
        return [span.start + divider.start + part.start, span.start + divider.start + part.end, mark];
      }
      const replacement = rows.map((line, i) => {
        const part = line.cells[column];
        if (action === 'add-column') {
          const text = i === 0 ? ' ' + interfaceText('New column') + ' ' : i === 1 ? ' --- ' : '   ';
          return line.text.slice(0, part.fieldEnd) + '|' + text + line.text.slice(part.fieldEnd);
        }
        if (action === 'remove-column') {
          const last = column === line.cells.length - 1;
          return line.text.slice(0, part.fieldStart - Number(last)) + line.text.slice(part.fieldEnd + Number(!last));
        }
        return line.text;
      }).map((line) => prefix + line).join('\n');
      return [span.start, span.end, replacement];
    }, operations);
  }

  function editVisualAsset(span, target) {
    if (target.closest('code') || (span.node.classList.contains('visual-protected-block')
        && !target.closest('[data-direct-table-cell]'))) return;
    const nodes = [...span.node.querySelectorAll('a,img')].filter((node) => !node.matches('img') || !node.closest('a'));
    const assets = window.markdownVisionReader.readInlineAssets(span.text);
    const item = assets[nodes.indexOf(target.closest('a') || target)];
    if (!item || nodes.length !== assets.length || nodes.some((node, index) => {
      const { type, url, imageUrl } = assets[index];
      if (type === 'image') return !node.matches('img')
        || window.markdownVisionReader.imageMarkdownUrl(node.getAttribute('src')) !== url;
      return !node.matches('a') || node.getAttribute('href') !== url
        || (type === 'linked-image' && window.markdownVisionReader.imageMarkdownUrl(node.querySelector('img')?.getAttribute('src')) !== imageUrl);
    })) {
      focusSource(span);
      return;
    }
    const isImage = item.type !== 'link';
    const linked = item.type === 'linked-image';
    const fields = [['label', isImage ? 'Alt text' : 'Link text (Markdown)', item.label]];
    if (linked) fields.push(['imageUrl', 'Image URL', item.imageUrl]);
    fields.push(['url', linked ? 'Link URL' : 'URL', item.url]);
    showVisualEdit(linked ? 'Edit linked image' : isImage ? 'Edit image' : 'Edit link', fields, (data, action) => {
      if (isImage && action === 'replace-image') return { replaceImage: target.matches('img') ? target : target.querySelector('img') };
      if (isImage && action === 'remove') return [span.start + item.start, span.start + item.end, ''];
      if (!isImage && action === removeLinkAction) return [span.start + item.start, span.start + item.end, item.label];
      if ((!isImage && !data.label.trim()) || data.label.includes(']')) return 'Enter text without a closing bracket.';
      const url = data.url.trim();
      const imageUrl = linked ? data.imageUrl.trim() : url;
      const validUrl = (value) => /^https?:\/\/[^\s()<>"\\]+$/.test(value);
      const keptLocalImage = (value, original) => value === original && /^assets\/mv-[a-f0-9-]+\.(?:png|jpg|gif|webp|bmp)$/.test(value);
      const validImage = validUrl(imageUrl) || keptLocalImage(imageUrl, linked ? item.imageUrl : item.url);
      if ((!isImage || linked) && !isSupportedLinkDestination(url)) return 'Invalid destination';
      if (isImage && !validImage) {
        return 'Enter an HTTP or HTTPS URL without spaces or parentheses.';
      }
      const asset = (isImage ? '!' : '') + '[' + data.label + '](' + imageUrl + ')';
      return [span.start + item.start, span.start + item.end, linked ? '[' + asset + '](' + url + ')' : asset];
    }, isImage ? [['replace-image', 'Insert picture'], [removeLinkAction, 'Remove image']] : [[removeLinkAction, 'Remove link']]);
  }

  function runVisualEdit(target, event) {
    const control = target.closest('[data-visual-edit]') || target.closest('a,img');
    if (!control) return;
    const span = displayedBlock(control);
    if (!span) return;
    const index = Number(control.dataset.index);
    switch (control.dataset.visualEdit) {
      case 'source': focusBlockSource(span); break;
      case 'table-cell-source': showRestriction(control); break;
      case 'table-cell': editVisualTableCell(span, control, event); break;
      case 'table-cell-nested': {
        // Earlier direct edits may have shifted this table inside its container.
        const current = window.markdownVisionReader.renderBlocks(source.value)
          .find((entry) => entry.start === span.start)?.tableRanges?.[Number(control.dataset.nestedTable)];
        if (!current) break;
        const text = span.text.slice(current.start, current.end);
        const prefix = text.match(/^([ >]+)(?=\|)/)?.[1];
        if (!prefix) break;
        editVisualTableCell({ start: span.start + current.start, end: span.start + current.end, text }, control, event, prefix);
        break;
      }
      case 'table-options': {
        const cell = span.node.querySelector('[data-table-selected="true"][data-table-structure]')
          || span.node.querySelector('[data-visual-edit="table-cell"][data-table-structure]');
        if (cell) editVisualTableCell(span, cell);
        break;
      }
      case 'list-item': editVisualListItem(span, index); break;
      case 'list-text': editVisualListItem(span, index, false); break;
      case 'list-structure': editVisualListStructure(span, index); break;
      case 'heading-style': editSetextHeadingStyle(span); break;
      case 'footnote-text': editVisualFootnote(index); break;
      case 'task': toggleVisualTask(span, index); break;
      case 'region-task': {
        const field = control.parentElement.querySelector(':scope > [data-mv-text]');
        const at = field && freshVisualRegion(field);
        const box = at ? at.region.prefix.lastIndexOf('[') : -1;
        if (box < 0) break;
        const position = at.start - at.region.prefix.length + box + 1;
        applyVisualPatch(position, position + 1, source.value[position] === ' ' ? 'x' : ' ');
        break;
      }
      default:
        if (!control.closest('table') || control.matches('a,img')) editVisualAsset(span, control);
    }
  }

  // What is typed is stored as the difference between the text box and the
  // window the editor holds. If they were not the same before an edit, the
  // edit would overwrite text elsewhere: shows the editor's window instead.
  // Returns whether it had to.
  function putBackEditorText() {
    const editor = pagedEditor;
    if (!editor || !active || pagedInputPending || pagedInputError || pagedFormatController) return false;
    const same = shownWindow === editor.loaded;
    if (same && source.value === editor.text) return false;
    // A text box turns other line endings into LF; that is the same text.
    if (same && editor.text.includes('\r') && source.value === editor.text.replace(/\r\n?/g, '\n')) return false;
    console.error('The source text was not the part the editor holds; it was loaded again');
    const caret = Math.min(source.selectionStart, editor.text.length);
    showEditorText(editor);
    source.setSelectionRange(caret, caret, 'none');
    updateStandaloneJsonColors();
    sourceRevision += 1;
    visualSectionIndex = null;
    updateCursor();
    return true;
  }

  function redrawVisualOutOfStep() {
    console.error('Visual view was out of step with the source; it was drawn again');
    if (visualScope) visualScope = visualScopeAround(Math.min(visualScope.start, source.value.length));
    previewSource = null;
    visualSectionIndex = null;
    updatePreview();
    if (preview.contains(document.activeElement)) {
      // The caret's place is gone; typing must not go on somewhere else.
      window.getSelection().removeAllRanges();
      document.activeElement.blur();
    }
  }

  function syncVisualDraft() {
    if (!active || !preview.isContentEditable) return false;
    clearTimeout(previewTimer);
    // What is shown replaces its part of the source text. If that text is no
    // longer the one it was drawn from, it would overwrite something else.
    if (putBackEditorText() || !previewIsCurrent()) {
      redrawVisualOutOfStep();
      return false;
    }
    const joined = visualHostsJoined;
    separateVisualHosts();
    if (joined && !window.getSelection().isCollapsed) joinVisualHosts();
    const pagedSelection = pagedEditor
      ? visualSelectionPosition(window.getSelection()) : null;
    const intact = new Set([...preview.children]
      .filter((node) => node.matches('.visual-protected-block'))
      .map((node) => node.dataset.visualBlock));
    const missing = [...visualBlocks].find(([id, block]) => block.locked && !intact.has(id));
    if (missing) {
      preview.innerHTML = lastVisualHtml;
      restoreCodeEditors();
      const restored = preview.querySelector('[data-visual-block="' + missing[0] + '"]');
      if (restored) showRestriction(restored);
      return false;
    }
    const onBaseline = !visualDomDirty
      && ![...preview.querySelectorAll('.visual-code-editor')].some((field) => {
        const baseline = visualBlocks.get(field.closest('[data-visual-block]').dataset.visualBlock);
        return !baseline || field.value !== closedCodeBlock(baseline.source)?.body;
      });
    const markdown = replaceVisualSource(onBaseline ? visualBaseline.markdown : visualMarkdown(preview));
    if (onBaseline) visualRanges = new Map([...visualBlocks].map(([id, { start, end }]) => [id, { start, end }]));
    lastVisualHtml = snapshotVisualHtml();
    if (markdown !== source.value) {
      const previousSelectionStart = source.selectionStart;
      const previousSelectionEnd = source.selectionEnd;
      resizeVisualScope(markdown);
      source.value = markdown;
      if (pagedEditor) {
        const pageBase = pagedEditor.start;
        const start = Math.max(0, Math.min(source.value.length,
          (pagedSelection?.start?.sourceOffset ?? pageBase + previousSelectionStart) - pageBase));
        const end = Math.max(start, Math.min(source.value.length,
          (pagedSelection?.end?.sourceOffset ?? pageBase + previousSelectionEnd) - pageBase));
        storeVisualEdit(start, end, pagedSelection?.backward ? 'backward' : 'forward');
      }
    }
    previewSource = source.value;
    previewWindow = shownWindow;
    updateDirty();
    return true;
  }

  function updateCursor() {
    scheduleDocumentScroll();
    if (pagedEditor) {
      const editor = pagedEditor;
      const localFocus = sourceFocusOffset();
      if (pagedInputPending || pagedInputError) {
        const offset = editor.start + localFocus;
        $('#editorCursor').textContent = interfaceText('Markdown source') + ': ' + offset.toLocaleString();
        return;
      }
      const offset = editor.toDocumentOffset(localFocus);
      const generation = documentGeneration;
      const store = editor.store;
      $('#editorCursor').textContent = interfaceText('Markdown source') + ': ' + offset.toLocaleString();
      void store.offsetToLineColumn(offset).then(({ line, column }) => {
        if (generation !== documentGeneration || editor !== pagedEditor || sourceFocusOffset() !== offset - editor.start) return;
        $('#editorCursor').textContent = window.markdownVisionReader.cursorLabel(line + 1, column + 1);
      }).catch(() => {});
      return;
    }
  }

  function selectView(view, surface = view === 'source' ? source : preview, focusSurface = true) {
    if (pagedFormatController) return;
    if (view === 'source' && waitingForVisualSection) {
      waitingForVisualSection = false;
      visualScope = null;
      previewSource = null;
    }
    hideRestriction();
    selectJsonField(null);
    let sourcePosition = null;
    if (active && view === 'source' && panes.dataset.view !== 'source'
        && editingSurface === preview && document.activeElement !== source) {
      const selection = window.getSelection();
      if (lastFocusedCodeEditor?.isConnected
          && lastFocusedCodeEditor.selectionStart !== lastFocusedCodeEditor.selectionEnd) {
        sourcePosition = visualCodePosition(lastFocusedCodeEditor);
      } else if (selection && !selection.isCollapsed) {
        sourcePosition = visualSelectionPosition(selection);
      }
    }
    if (view !== 'source' && panes.dataset.view === 'source') {
      const pageBase = pagedEditor ? pagedEditor.start : 0;
      sourcePosition = { start: { sourceOffset: pageBase + source.selectionStart }, end: { sourceOffset: pageBase + sourceSelectionEnd() },
        backward: source.selectionDirection === 'backward' };
      visualScope = largeVisualScope(sourcePosition);
      previewSource = null;
    }
    const leavesVisual = view === 'source' && panes.dataset.view !== 'source';
    panes.dataset.view = view;
    const vertical = view === 'split-vertical';
    divider.setAttribute('aria-orientation', vertical ? 'horizontal' : 'vertical');
    divider.setAttribute('aria-label', interfaceText(vertical ? 'Visual pane height' : 'Markdown pane width'));
    divider.setAttribute('aria-controls', vertical ? 'editorPreview' : 'editorSourcePane');
    resizeSplit(Number(divider.getAttribute('aria-valuenow')));
    views.querySelectorAll('[data-view]').forEach((button) => {
      if (button.tagName === 'BUTTON') button.setAttribute('aria-pressed', String(button.dataset.view === view));
    });
    editingSurface = surface;
    updatePreview();
    updateTools();
    if (focusSurface && (editingSurface === source || preview.isContentEditable)) editingSurface.focus({ preventScroll: true });
    if (sourcePosition) restoreReaderPosition(sourcePosition);
    selectVisibleJsonField();
    window.markdownVisionReader.refreshEditorSearch({ preserve: true });
    if (isSplit(view)) scheduleCounterpart();
    else clearCounterpart();
    scheduleDocumentScroll();
    if (leavesVisual && active && pagedEditor) {
      pagedEditor.windowChars = pagedWindowChars(pagedEditor.store, view);
      if (pagedEditor.text.length > pagedEditor.windowChars * 2) void reloadPagedWindow();
    }
  }

  function resizeSplit(percent) {
    const width = Math.min(maxSourceShare, Math.max(minSourceShare, percent));
    panes.style.setProperty('--source-pane-share', String(width / 100));
    const rounded = Math.round(width);
    divider.setAttribute('aria-valuenow', String(rounded));
    const share = panes.dataset.view === 'split-vertical' ? '{percent}% Visual' : '{percent}% Markdown';
    divider.setAttribute('aria-valuetext', interfaceText(share, { percent: rounded }));
    positionRestriction();
    scheduleSearchPaint(true);
    paintCounterpartField();
  }

  function visibleText(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.parentElement?.closest('button, input, select, textarea, [hidden], [aria-hidden="true"], .visual-block-actions, .code-block-controls')
        ? '' : node.data;
    }
    if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return '';
    if (node.nodeType === Node.ELEMENT_NODE
        && node.matches('button, input, select, textarea, [hidden], [aria-hidden="true"], .visual-block-actions, .code-block-controls')) return '';
    return [...node.childNodes].map(visibleText).join('');
  }

  const hiddenTextSelector = 'button, input, select, textarea, [hidden], [aria-hidden="true"], .visual-block-actions, .code-block-controls';

  function visibleTextNode(node) {
    return !node.parentElement?.closest(hiddenTextSelector);
  }

  // Walks the visible text nodes under root. A hidden part is passed over
  // whole, so no text node needs its own ancestor check: that check made each
  // selection change in a code block of 200,000 highlighted tokens take half
  // a second.
  function visibleTextWalker(root) {
    const start = root.nodeType === Node.ELEMENT_NODE ? root : root.parentElement;
    const hidden = Boolean(start?.closest(hiddenTextSelector));
    return document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => hidden ? NodeFilter.FILTER_REJECT
        : node.nodeType === Node.TEXT_NODE ? NodeFilter.FILTER_ACCEPT
          : node.matches(hiddenTextSelector) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP
    });
  }

  function readerChildIndex(root, block) {
    if (readerIndexRoot !== root || readerIndexSize > root.childElementCount) {
      readerIndexRoot = root;
      readerBlockIndexes = new WeakMap();
      for (let index = 0; index < root.children.length; index += 1) {
        readerBlockIndexes.set(root.children[index], index);
      }
      readerIndexSize = root.childElementCount;
    } else if (readerIndexSize < root.childElementCount) {
      const start = root.lastElementChild?.getAttribute('role') === 'status'
        ? Math.max(0, readerIndexSize - 1) : readerIndexSize;
      for (let index = start; index < root.children.length; index += 1) {
        readerBlockIndexes.set(root.children[index], index);
      }
      readerIndexSize = root.childElementCount;
    }
    const cached = readerBlockIndexes.get(block);
    if (cached !== undefined) return cached;
    const index = Array.prototype.indexOf.call(root.children, block);
    if (index < 0) return -1;
    for (let current = index; current < root.children.length; current += 1) {
      readerBlockIndexes.set(root.children[current], current);
    }
    readerIndexSize = root.childElementCount;
    return index;
  }

  function visibleTextLength(root) {
    const walker = visibleTextWalker(root);
    let length = 0;
    while (walker.nextNode()) length += walker.currentNode.length;
    return length;
  }

  function getReaderMetrics(output = $('#markdownOutput')) {
    if (readerMetricsRoot === output && cachedReaderMetrics?.blocks.length === output.childElementCount) {
      return cachedReaderMetrics;
    }
    const blocks = [];
    let total = 0;
    for (let index = 0; index < output.children.length; index += 1) {
      const node = output.children[index];
      const length = visibleTextLength(node);
      blocks.push({ node, index, start: total, length });
      total += length;
    }
    readerMetricsRoot = output;
    cachedReaderMetrics = { blocks, total };
    readerIndexRoot = output;
    readerIndexSize = output.childElementCount;
    readerBlockIndexes = new WeakMap(blocks.map(({ node, index }) => [node, index]));
    return cachedReaderMetrics;
  }

  function wordNear(text, offset, minimumLength = 4) {
    const from = Math.max(0, offset - 48);
    const sample = text.slice(from, Math.min(text.length, offset + 48));
    let best = null;
    let distance = Infinity;
    const wordPattern = new RegExp(`[\\p{L}\\p{N}_]{${minimumLength},}`, 'gu');
    for (const match of sample.matchAll(wordPattern)) {
      const start = from + match.index;
      const nextDistance = offset < start ? start - offset : offset > start + match[0].length ? offset - start - match[0].length : 0;
      if (nextDistance < distance || (nextDistance === distance && match[0].length > (best?.text.length || 0))) {
        best = { text: match[0], within: Math.max(0, Math.min(match[0].length, offset - start)) };
        distance = nextDistance;
      }
    }
    return best;
  }

  function nearestOccurrence(text, needle, expected, radius) {
    if (!needle) return -1;
    const from = Math.max(0, Math.floor(expected - radius));
    const to = Math.min(text.length, Math.ceil(expected + radius));
    let best = -1;
    let distance = Infinity;
    for (let offset = text.indexOf(needle, from); offset >= 0 && offset <= to; offset = text.indexOf(needle, offset + 1)) {
      const nextDistance = Math.abs(offset - expected);
      if (nextDistance < distance) { best = offset; distance = nextDistance; }
    }
    return best;
  }

  function mappedTextNodes(root, start, end, markdown = source.value.slice(start, end)) {
    const walker = visibleTextWalker(root);
    const nodes = [];
    let sourceCursor = 0;
    let visibleCursor = 0;
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const match = markdown.indexOf(node.data, sourceCursor);
      if (match >= 0) {
        nodes.push({ node, sourceStart: start + match, sourceEnd: start + match + node.length, visibleStart: visibleCursor });
        sourceCursor = match + node.length;
      }
      visibleCursor += node.length;
    }
    // A final punctuation node may also appear inside a link destination.
    // Prefer the occurrence at the end of the block when it is the last visible node.
    const last = nodes.at(-1);
    if (last && last.visibleStart + last.node.length === visibleCursor) {
      const finalMatch = markdown.lastIndexOf(last.node.data);
      if (finalMatch >= 0 && !markdown.slice(finalMatch + last.node.length).trim()) {
        last.sourceStart = start + finalMatch;
        last.sourceEnd = last.sourceStart + last.node.length;
      }
    }
    return nodes;
  }

  function largeDocumentSourceLength() {
    const current = window.markdownVisionReader.getDocument();
    const length = current?.documentStore?.length ?? current?.sourceLength;
    return Number.isSafeInteger(length) && length >= 0 ? length : source.value.length;
  }

  function sourceOffsetForLargeReaderEndpoint(endpoint, output = $('#markdownOutput')) {
    const maximumOffset = largeDocumentSourceLength();
    if (Number.isInteger(endpoint.sourceOffset)) return Math.max(0, Math.min(maximumOffset, endpoint.sourceOffset));
    const node = output.children[endpoint.blockIndex];
    if (Number.isInteger(endpoint.mappedStart) && Number.isInteger(endpoint.mappedEnd)) {
      const start = Math.max(0, Math.min(maximumOffset, endpoint.mappedStart));
      const end = Math.max(start, Math.min(maximumOffset, endpoint.mappedEnd));
      if (end - start > 256 * 1024 && Number.isFinite(endpoint.mappedWithin)
          && Number.isFinite(endpoint.mappedLength) && endpoint.nodeText) {
        const guess = start + Math.round((end - start) * endpoint.mappedWithin / Math.max(1, endpoint.mappedLength));
        const radius = Math.min(64 * 1024, Math.max(256, end - start));
        const exact = nearestOccurrence(source.value, endpoint.nodeText, guess - (endpoint.nodeOffset || 0), radius);
        if (exact >= start && exact < end) return Math.min(end, exact + (endpoint.nodeOffset || 0));
        return Math.max(start, Math.min(end, guess));
      }
      const mapped = node?.querySelector(`[data-md-start="${start}"][data-md-end="${end}"]`);
      if (mapped) {
        const segments = mappedTextNodes(mapped, start, end);
        const segment = segments.find((part) => endpoint.mappedWithin >= part.visibleStart
          && endpoint.mappedWithin <= part.visibleStart + part.node.length);
        if (segment) return segment.sourceStart + endpoint.mappedWithin - segment.visibleStart;
      }
      const guess = start + Math.round((end - start) * endpoint.mappedWithin / Math.max(1, endpoint.mappedLength));
      const exact = nearestOccurrence(source.value, endpoint.nodeText, guess - (endpoint.nodeOffset || 0), end - start);
      if (exact >= start && exact < end) return Math.min(end, exact + (endpoint.nodeOffset || 0));
      return Math.max(start, Math.min(end, guess));
    }
    const sourceStart = Number(node?.dataset.sourceStart);
    const sourceEnd = Number(node?.dataset.sourceEnd);
    if (node && Number.isFinite(sourceStart) && Number.isFinite(sourceEnd) && sourceEnd >= sourceStart) {
      const length = visibleTextLength(node);
      const ratio = length ? Math.max(0, Math.min(1, endpoint.within / length)) : 0;
      const guess = Math.round(sourceStart + ratio * (sourceEnd - sourceStart));
      const radius = Math.min(64_000, Math.max(256, sourceEnd - sourceStart));
      const nodeStart = guess - (endpoint.nodeOffset || 0);
      const exact = nearestOccurrence(source.value, endpoint.nodeText, nodeStart, radius);
      if (exact >= 0) return Math.max(0, Math.min(maximumOffset, exact + (endpoint.nodeOffset || 0)));
      const word = wordNear(endpoint.nodeText || '', endpoint.nodeOffset || 0);
      if (word) {
        const found = nearestOccurrence(source.value, word.text, guess - word.within, radius);
        if (found >= 0) return Math.max(0, Math.min(maximumOffset, found + word.within));
      }
      return Math.max(0, Math.min(maximumOffset, guess));
    }
    const metrics = getReaderMetrics(output);
    const block = metrics.blocks[endpoint.blockIndex];
    if (!block || !metrics.total) return Math.round(maximumOffset * endpoint.blockIndex / Math.max(1, metrics.blocks.length));
    const visibleOffset = block.start + Math.max(0, Math.min(block.length, endpoint.within));
    const guess = Math.round(visibleOffset / metrics.total * maximumOffset);
    const radius = Math.min(1_000_000, Math.max(16_000, Math.round(maximumOffset * 0.03)));
    const nodeStart = guess - (endpoint.nodeOffset || 0);
    const exact = nearestOccurrence(source.value, endpoint.nodeText, nodeStart, radius);
    if (exact >= 0) return Math.max(0, Math.min(maximumOffset, exact + (endpoint.nodeOffset || 0)));
    const word = wordNear(endpoint.nodeText || '', endpoint.nodeOffset || 0);
    if (word) {
      const found = nearestOccurrence(source.value, word.text, guess - word.within, radius);
      if (found >= 0) return Math.max(0, Math.min(maximumOffset, found + word.within));
    }
    return guess;
  }

  async function resolvePagedReaderEndpoint(endpoint, store, revision, output = $('#markdownOutput')) {
    if (Number.isSafeInteger(endpoint?.sourceOffset)) {
      return Math.max(0, Math.min(store.length, endpoint.sourceOffset));
    }
    let start = Number(endpoint?.mappedStart);
    let end = Number(endpoint?.mappedEnd);
    let within = Number(endpoint?.mappedWithin);
    let visibleLength = Number(endpoint?.mappedLength);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) {
      const block = output.children[endpoint?.blockIndex];
      start = Number(block?.dataset.sourceStart);
      end = Number(block?.dataset.sourceEnd);
      within = Number(endpoint?.within);
      visibleLength = block ? visibleTextLength(block) : 0;
    }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start
        || !Number.isFinite(within) || !Number.isFinite(visibleLength)) return null;
    start = Math.max(0, Math.min(store.length, start));
    end = Math.max(start, Math.min(store.length, end));
    const sourceLength = end - start;
    const ratio = Math.max(0, Math.min(1, within / Math.max(1, visibleLength)));
    const expected = start + Math.round(ratio * sourceLength);
    const nodeText = typeof endpoint.nodeText === 'string' ? endpoint.nodeText : '';
    if (!nodeText || !sourceLength) return expected;

    // Read a complete small mapped block for exact matching. For larger blocks,
    // search a bounded window around the estimated position.
    const readBudget = 128 * 1024;
    const readWholeBlock = sourceLength <= readBudget;
    const searchRadius = readWholeBlock ? sourceLength
      : Math.floor((readBudget - nodeText.length) / 2);
    const expectedNodeStart = expected - (endpoint.nodeOffset || 0);
    const readStart = readWholeBlock ? start : Math.max(start, expectedNodeStart - searchRadius);
    const readEnd = readWholeBlock ? end : Math.min(end, expectedNodeStart + searchRadius + nodeText.length);
    if (readEnd > readStart) {
      const markdown = await store.readTextRange(readStart, readEnd, {
        revision, maxChars: readEnd - readStart,
      });
      if (store.revision !== revision) throw new Error('The document changed while restoring the reader selection');
      const exact = nearestOccurrence(markdown, nodeText, expectedNodeStart - readStart, searchRadius * 2);
      if (exact >= 0) return Math.max(start, Math.min(end, readStart + exact + (endpoint.nodeOffset || 0)));
      const word = wordNear(nodeText, endpoint.nodeOffset || 0);
      if (word) {
        const found = nearestOccurrence(markdown, word.text,
          expected - word.within - readStart, searchRadius * 2);
        if (found >= 0) return Math.max(start, Math.min(end, readStart + found + word.within));
      }
    }
    return expected;
  }

  function visibleOccurrenceOffset(root, needle, expected) {
    if (!needle) return -1;
    const walker = visibleTextWalker(root);
    let base = 0;
    let best = -1;
    let distance = Infinity;
    while (walker.nextNode()) {
      const node = walker.currentNode;
      for (let offset = node.data.indexOf(needle); offset >= 0; offset = node.data.indexOf(needle, offset + 1)) {
        const candidate = base + offset;
        const nextDistance = Math.abs(candidate - expected);
        if (nextDistance < distance) { best = candidate; distance = nextDistance; }
      }
      base += node.length;
    }
    return best;
  }

  function largeReaderEndpointForSourceOffset(offset, preferEnd, output = $('#markdownOutput')) {
    // Paged documents intentionally release the bounded textarea when the
    // editor closes. Reader restoration still uses document-wide offsets, so
    // clamping against source.value here would collapse every saved position
    // to zero after that release.
    const document = window.markdownVisionReader.getDocument();
    const documentLength = document?.documentStore?.length ?? document?.sourceLength;
    const maximumOffset = Number.isSafeInteger(documentLength) && documentLength >= 0
      ? documentLength : source.value.length;
    const clampedOffset = Math.max(0, Math.min(maximumOffset, offset));
    let block = null;
    let blockIndex = -1;
    const sections = syncLargeReaderSectionIndex(output);
    let low = 0;
    let high = sections.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (sections[middle].end < clampedOffset) low = middle + 1;
      else high = middle;
    }
    const indexedSection = sections[low];
    if (indexedSection && clampedOffset >= indexedSection.start && clampedOffset <= indexedSection.end) {
      block = { node: indexedSection.node, sourceStart: indexedSection.start, sourceEnd: indexedSection.end };
      blockIndex = indexedSection.index;
    }
    let target;
    if (block) {
      const streamedCode = block.node.querySelector(':scope > pre > code.large-code-streamed');
      const codeSegments = streamedCode?.children;
      if (codeSegments?.length) {
        let codeLow = 0;
        let codeHigh = codeSegments.length;
        while (codeLow < codeHigh) {
          const middle = (codeLow + codeHigh) >>> 1;
          if (Number(codeSegments[middle].dataset.sourceEnd) < clampedOffset) codeLow = middle + 1;
          else codeHigh = middle;
        }
        const segment = codeSegments[Math.min(codeLow, codeSegments.length - 1)];
        const segmentSourceStart = Number(segment.dataset.sourceStart);
        const segmentVisibleStart = Number(segment.dataset.visibleStart);
        const segmentTextLength = segment.textContent.length;
        const withinSegment = Math.max(0, Math.min(segmentTextLength, clampedOffset - segmentSourceStart));
        return { blockIndex, within: segmentVisibleStart + withinSegment,
          nodeText: '', nodeOffset: 0, sourceOffset: offset, preferEnd };
      }
      block.length = visibleTextLength(block.node);
      const sourceSpan = Math.max(1, block.sourceEnd - block.sourceStart);
      target = Math.max(0, Math.min(block.length, (clampedOffset - block.sourceStart) / sourceSpan * block.length));
      for (const run of block.node.querySelectorAll('[data-md-literal-start]')) {
        const start = Number(run.dataset.mdLiteralStart);
        const within = clampedOffset - start;
        if (within < 0 || within > visibleTextLength(run)) continue;
        return { blockIndex, within: visibleTextOffset(block.node, run, 0) + within,
          nodeText: '', nodeOffset: 0, sourceOffset: offset, preferEnd };
      }
      for (const mapped of block.node.querySelectorAll('[data-md-start][data-md-end]')) {
        const start = Number(mapped.dataset.mdStart);
        const end = Number(mapped.dataset.mdEnd);
        if (clampedOffset < start || clampedOffset > end) continue;
        const base = visibleTextOffset(block.node, mapped, 0);
        const length = visibleTextLength(mapped);
        if (mapped.hasAttribute('data-md-literal-start')) {
          return { blockIndex, within: (base || 0) + Math.min(length, clampedOffset - start),
            nodeText: '', nodeOffset: 0, sourceOffset: offset, preferEnd };
        }
        const localTarget = (clampedOffset - start) / Math.max(1, end - start) * length;
        const segment = mappedTextNodes(mapped, start, end).find((part) =>
          clampedOffset >= part.sourceStart && clampedOffset <= part.sourceEnd);
        if (segment) {
          return { blockIndex, within: (base || 0) + segment.visibleStart + clampedOffset - segment.sourceStart,
            nodeText: '', nodeOffset: 0, sourceOffset: offset, preferEnd };
        }
        const word = wordNear(source.value, clampedOffset);
        const found = word ? visibleOccurrenceOffset(mapped, word.text, localTarget) : -1;
        return { blockIndex, within: (base || 0) + (found >= 0 ? found + word.within : localTarget),
          nodeText: '', nodeOffset: 0, sourceOffset: offset, preferEnd };
      }
    } else {
      const metrics = getReaderMetrics(output);
      if (!metrics.blocks.length || !metrics.total) return null;
      target = Math.max(0, Math.min(metrics.total, clampedOffset / Math.max(1, maximumOffset) * metrics.total));
      let low = 0;
      let high = metrics.blocks.length - 1;
      while (low < high) {
        const middle = (low + high + 1) >> 1;
        if (metrics.blocks[middle].start <= target) low = middle;
        else high = middle - 1;
      }
      const indexed = metrics.blocks[low];
      block = { ...indexed, sourceStart: 0, sourceEnd: maximumOffset };
      blockIndex = indexed.index;
      target = Math.max(0, Math.min(block.length, target - block.start));
    }
    let within = target;
    const word = wordNear(source.value, clampedOffset);
    if (word) {
      let best = null;
      const firstIndex = Math.max(0, blockIndex - 2);
      const lastIndex = Math.min(output.children.length - 1, blockIndex + 2);
      for (let index = firstIndex; index <= lastIndex; index += 1) {
        const candidateNode = output.children[index];
        const candidateStart = Number(candidateNode.dataset.sourceStart);
        const candidateEnd = Number(candidateNode.dataset.sourceEnd);
        if (!Number.isFinite(candidateStart) || !Number.isFinite(candidateEnd)) continue;
        const candidateLength = visibleTextLength(candidateNode);
        const candidateTarget = Math.max(0, Math.min(candidateLength,
          (clampedOffset - candidateStart) / Math.max(1, candidateEnd - candidateStart) * candidateLength));
        const found = visibleOccurrenceOffset(candidateNode, word.text, candidateTarget);
        if (found < 0) continue;
        const sourceDistance = Math.abs(candidateStart + found / Math.max(1, candidateLength) * (candidateEnd - candidateStart) - clampedOffset);
        if (!best || sourceDistance < best.distance) {
          best = { node: candidateNode, index, length: candidateLength, within: found + word.within, distance: sourceDistance };
        }
      }
      if (best) { block = best; blockIndex = best.index; within = best.within; }
    }
    return {
      blockIndex,
      within: Math.max(0, Math.min(block.length, within)),
      nodeText: '',
      nodeOffset: 0,
      sourceOffset: offset,
      preferEnd
    };
  }

  function resetReaderMetrics() {
    readerIndexRoot = null;
    readerIndexSize = -1;
    readerBlockIndexes = new WeakMap();
    readerMetricsRoot = null;
    cachedReaderMetrics = null;
    readerBlockLengths = new WeakMap();
  }

  function readerBlockLength(block) {
    const textLength = block.textContent.length;
    const cached = readerBlockLengths.get(block);
    if (cached?.textLength === textLength) return cached.length;
    const length = visibleTextLength(block);
    readerBlockLengths.set(block, { textLength, length });
    return length;
  }

  function visibleTextOffset(root, container, offset) {
    if (container !== root && !root.contains(container)) return null;
    if (container.nodeType === Node.TEXT_NODE) {
      if (!visibleTextNode(container)) return null;
      const walker = visibleTextWalker(root);
      let total = 0;
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (node === container) return total + Math.max(0, Math.min(offset, node.length));
        total += node.length;
      }
      return null;
    }
    try {
      const range = document.createRange();
      range.setStart(root, 0);
      range.setEnd(container, offset);
      return visibleText(range.cloneContents()).length;
    } catch { return null; }
  }

  function visiblePointAtTextOffset(root, offset, preferEnd = false) {
    const walker = visibleTextWalker(root);
    let last = null;
    while (walker.nextNode()) {
      last = walker.currentNode;
      if (offset < last.length || (preferEnd && offset === last.length)) return [last, offset];
      offset -= last.length;
    }
    return last ? [last, last.length] : [root, 0];
  }

  function endpointInRoot(root, node, offset, visualOnly = false) {
    if (node !== root && !root.contains(node)) return null;
    const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    if (element?.closest('button, input, select, textarea, .visual-block-actions, .code-block-controls')) return null;
    let block = element;
    while (block && block.parentElement !== root) block = block.parentElement;
    if (!block || (visualOnly && !block.dataset.visualBlock)) return null;
    const within = visibleTextOffset(block, node, offset);
    if (within === null) return null;
    const field = visualOnly && visualRegionField(node);
    const regionOffset = field && !regionOf(field).pending ? regionSourceOffset(field, node, offset) : null;
    if (regionOffset !== null) return { blockIndex: Number(block.dataset.visualBlock), within, nodeText: '', nodeOffset: 0, sourceOffset: regionOffset };
    const blockIndex = visualOnly ? Number(block.dataset.visualBlock) : readerChildIndex(root, block);
    let nodeText = '';
    let nodeOffset = 0;
    if (node.nodeType === Node.TEXT_NODE) {
      const contextStart = Math.max(0, offset - 24);
      nodeText = node.data.slice(contextStart, Math.min(node.length, contextStart + 48));
      nodeOffset = offset - contextStart;
    }
    const codeSegment = !visualOnly && element?.closest('.large-code-segment');
    if (codeSegment && block.contains(codeSegment)) {
      const sourceStart = Number(codeSegment.dataset.sourceStart);
      const segmentWithin = visibleTextOffset(codeSegment, node, offset);
      if (Number.isSafeInteger(sourceStart) && Number.isSafeInteger(segmentWithin)) {
        return { blockIndex, within, nodeText, nodeOffset, sourceOffset: sourceStart + segmentWithin };
      }
    }
    const mapped = !visualOnly && element?.closest('[data-md-start][data-md-end]');
    if (mapped && block.contains(mapped)) {
      const mappedWithin = visibleTextOffset(mapped, node, offset);
      const mappedStart = Number(mapped.dataset.mdStart);
      const mappedEnd = Number(mapped.dataset.mdEnd);
      if (mappedWithin !== null && Number.isInteger(mappedStart) && Number.isInteger(mappedEnd)) {
        if (mapped.hasAttribute('data-md-literal-start')) {
          return { blockIndex, within, nodeText, nodeOffset, sourceOffset: mappedStart + mappedWithin };
        }
        return { blockIndex, within, nodeText, nodeOffset, mappedStart, mappedEnd,
          mappedWithin, mappedLength: visibleTextLength(mapped) };
      }
    }
    if (!visualOnly) {
      const sourceStart = Number(block.dataset.sourceStart);
      const sourceEnd = Number(block.dataset.sourceEnd);
      if (Number.isFinite(sourceStart) && Number.isFinite(sourceEnd) && sourceEnd >= sourceStart) {
        const sourceSpan = Math.max(1, sourceEnd - sourceStart);
        const visibleLength = Math.max(1, readerBlockLength(block));
        const guess = sourceStart + Math.round(within / visibleLength * sourceSpan);
        const radius = Math.min(64_000, Math.max(256, sourceSpan));
        const exact = nearestOccurrence(source.value, nodeText, guess - nodeOffset, radius);
        if (exact >= 0) return { blockIndex, within, nodeText, nodeOffset, sourceOffset: exact + nodeOffset };
        const word = wordNear(nodeText, nodeOffset);
        const found = word ? nearestOccurrence(source.value, word.text, guess - word.within, radius) : -1;
        // The editor holds no text yet: resolvePagedReaderEndpoint reads it.
        if (found < 0 && !sourceMaterialized) {
          return { blockIndex, within, nodeText, nodeOffset, mappedStart: sourceStart, mappedEnd: sourceEnd,
            mappedWithin: within, mappedLength: visibleLength };
        }
        return { blockIndex, within, nodeText, nodeOffset,
          sourceOffset: found >= 0 ? found + word.within : guess };
      }
    }
    if (visualOnly && node.nodeType === Node.TEXT_NODE) {
      const record = visualBlocks.get(String(blockIndex));
      const span = visualRanges.get(String(blockIndex)) || (record && { start: record.start, end: record.end });
      if (span && Number.isInteger(span.start) && Number.isInteger(span.end)) {
        const match = mappedTextNodes(block, span.start, span.end).find((part) => part.node === node);
        if (match) return { blockIndex, within, nodeText, nodeOffset, sourceOffset: match.sourceStart + offset };
      }
    }
    if (visualOnly) {
      const record = visualBlocks.get(String(blockIndex));
      if (record) {
        const range = visualRanges.get(String(blockIndex)) || { start: record.start, end: record.end };
        const currentBlockSource = source.value.slice(range.start, range.end);
        const sourceLength = Math.max(1, currentBlockSource.length);
        let sourceOffset = range.start + Math.round(within / Math.max(1, visibleTextLength(block)) * sourceLength);
        if (nodeText) {
          let best = -1;
          let distance = Infinity;
          const expected = within / Math.max(1, visibleTextLength(block)) * currentBlockSource.length;
          for (let found = currentBlockSource.indexOf(nodeText); found >= 0; found = currentBlockSource.indexOf(nodeText, found + 1)) {
            const candidate = found + nodeOffset;
            const next = Math.abs(candidate - expected);
            if (next < distance) { best = candidate; distance = next; }
          }
          if (best >= 0) sourceOffset = range.start + best;
        }
        return { blockIndex, within, nodeText, nodeOffset, sourceOffset };
      }
    }
    return { blockIndex, within, nodeText, nodeOffset };
  }

  function rememberReaderPosition(selection) {
    const output = $('#markdownOutput');
    if (active || !selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (!output.contains(range.startContainer) || !output.contains(range.endContainer)) return;
    const start = endpointInRoot(output, range.startContainer, range.startOffset);
    const end = endpointInRoot(output, range.endContainer, range.endOffset);
    if (start && end) {
      readerPosition = {
        start,
        end,
        backward: selection.anchorNode === range.endContainer && selection.anchorOffset === range.endOffset
      };
    }
  }

  function scheduleReaderPositionCapture() {
    if (readerPositionFrame !== null) return;
    readerPositionFrame = requestAnimationFrame(() => {
      readerPositionFrame = null;
      if (active) return;
      const selection = window.getSelection();
      if (selection?.focusNode) rememberReaderPosition(selection);
    });
  }

  function sourceOffsetForEndpoint(endpoint, block) {
    if (Number.isInteger(endpoint.sourceOffset) && endpoint.sourceOffset >= block.start && endpoint.sourceOffset <= block.end) {
      return endpoint.sourceOffset;
    }
    if (endpoint.nodeText) {
      const approximate = Math.min(block.source.length, endpoint.within);
      let best = -1;
      let distance = Infinity;
      for (let offset = block.source.indexOf(endpoint.nodeText); offset >= 0; offset = block.source.indexOf(endpoint.nodeText, offset + 1)) {
        const candidate = offset + endpoint.nodeOffset;
        const nextDistance = Math.abs(candidate - approximate);
        if (nextDistance < distance) { best = candidate; distance = nextDistance; }
      }
      if (best >= 0) return Math.min(block.end, block.start + best);
    }
    return Math.min(block.end, block.start + endpoint.within);
  }

  function sourceEndpoint(offset, preferEnd, blocks) {
    const template = document.createElement('template');
    let block = blocks.find((entry) => offset >= entry.start && (offset < entry.end || (preferEnd && offset <= entry.end)));
    if (!block) block = blocks.find((entry) => offset < entry.start) || blocks.at(-1);
    if (!block) return null;
    const local = Math.max(0, Math.min(block.source.length, offset - block.start));
    const prefix = window.markdownVisionReader.renderBlocks(block.source.slice(0, local));
    const prefixText = prefix.map((part) => {
      template.innerHTML = part.html;
      return visibleText(template.content);
    }).join('');
    const within = Math.min(block.text.length, prefixText.length);
    const word = block.source.slice(Math.max(0, local - 80), Math.min(block.source.length, local + 80))
      .match(/[^\s*_[\]`()~]+/g)?.find((part) => block.source.indexOf(part) <= local && block.source.indexOf(part) + part.length >= local) || '';
    const wordStart = word ? block.source.indexOf(word, Math.max(0, local - 80)) : -1;
    return {
      blockIndex: block.index,
      within,
      nodeText: word,
      nodeOffset: wordStart >= 0 ? Math.max(0, local - wordStart) : 0,
      sourceOffset: offset
    };
  }

  function visualCodePosition(code) {
    if (!code || !preview.contains(code)) return null;
    const visual = code.closest('[data-visual-block]');
    const id = visual?.dataset.visualBlock;
    const span = displayedBlock(code);
    if (!span) return null;
    const startOffset = codeSelectionSourceOffset(span, code, code.selectionStart);
    const endOffset = codeSelectionSourceOffset(span, code, code.selectionEnd);
    if (startOffset === null || endOffset === null) return null;
    const pageBase = pagedEditor ? pagedEditor.start : 0;
    const start = { blockIndex: Number(id), within: code.selectionStart, sourceOffset: pageBase + startOffset };
    const end = { blockIndex: Number(id), within: code.selectionEnd, sourceOffset: pageBase + endOffset };
    return { start, end, backward: code.selectionDirection === 'backward' };
  }

  function positionInEditor(selection) {
    const code = document.activeElement?.matches('.visual-code-editor') ? document.activeElement
      : editingSurface !== source && document.activeElement !== source && lastFocusedCodeEditor?.isConnected
        ? lastFocusedCodeEditor : null;
    const codePosition = visualCodePosition(code);
    if (codePosition) {
      readerPosition = codePosition;
      return;
    }
    if (editingSurface === source || document.activeElement === source) {
      const pageBase = pagedEditor ? pagedEditor.start : 0;
      const start = { sourceOffset: pageBase + source.selectionStart };
      const end = source.selectionStart === source.selectionEnd
        ? { ...start } : { sourceOffset: source.selectionEnd };
      if (source.selectionStart !== source.selectionEnd) end.sourceOffset += pageBase;
      readerPosition = { start, end, backward: source.selectionDirection === 'backward' };
      return;
    }
    readerPosition = visualSelectionPosition(selection) || readerPosition;
  }

  function visualSelectionPosition(selection) {
    if (!selection?.rangeCount) return null;
    const range = selection.getRangeAt(0);
    if (!preview.contains(range.startContainer) || !preview.contains(range.endContainer)) return null;
    const start = endpointInRoot(preview, range.startContainer, range.startOffset, true);
    const end = endpointInRoot(preview, range.endContainer, range.endOffset, true);
    if (!start || !end) return null;
    const pageBase = pagedEditor ? pagedEditor.start : 0;
    if (Number.isSafeInteger(start.sourceOffset)) start.sourceOffset += pageBase;
    if (Number.isSafeInteger(end.sourceOffset)) end.sourceOffset += pageBase;
    return {
      start,
      end,
      backward: selection.anchorNode === range.endContainer && selection.anchorOffset === range.endOffset
    };
  }

  function restoreReaderPosition(position) {
    if (!position) return;
    const startPosition = position.start || position;
    const endPosition = position.end || position;
    if (panes.dataset.view === 'source') {
      const output = $('#markdownOutput');
      const pageBase = pagedEditor ? pagedEditor.start : 0;
      const start = sourceOffsetForLargeReaderEndpoint(startPosition, output) - pageBase;
      const end = sourceOffsetForLargeReaderEndpoint(endPosition, output) - pageBase;
      source.setSelectionRange(start, end, position.backward ? 'backward' : 'forward');
      source.focus();
      // Lines wrap, so the caret's row is measured, not counted.
      const lineHeight = Number.parseFloat(getComputedStyle(source).lineHeight) || 20;
      source.scrollTop = Math.max(0, measureSourcePosition(start).top - 3 * lineHeight);
      updateCursor();
      return;
    }
    const output = $('#markdownOutput');
    const startOffset = sourceOffsetForLargeReaderEndpoint(startPosition, output);
    const endOffset = sourceOffsetForLargeReaderEndpoint(endPosition, output);
    const selectInSource = (selection) => {
      if (!pagedEditor || !selection) return;
      const pageBase = pagedEditor.start;
      const localStart = Math.max(0, Math.min(source.value.length, startOffset - pageBase));
      const localEnd = Math.max(localStart, Math.min(source.value.length, endOffset - pageBase));
      source.setSelectionRange(localStart, localEnd, position.backward ? 'backward' : 'forward');
      pagedProgrammaticVisualSelection = {
        anchorNode: selection.anchorNode, anchorOffset: selection.anchorOffset,
        focusNode: selection.focusNode, focusOffset: selection.focusOffset,
      };
    };
    const pointBase = pagedEditor ? pagedEditor.start : 0;
    const first = regionPointAt(startOffset - pointBase);
    const last = first && (endOffset === startOffset ? first : regionPointAt(endOffset - pointBase));
    if (first && last?.field === first.field) {
      first.field.focus({ preventScroll: true });
      if (first.field.textContent) selectTextOffsets(first.field, first.offset, last.offset, position.backward);
      else window.getSelection().collapse(first.field, 0);
      selectInSource(window.getSelection());
      first.field.scrollIntoView({ block: 'center', inline: 'nearest' });
      return;
    }
    // A caret is one place. Found as the start and as the end of a selection,
    // it could be two, with text selected between them.
    const caret = startOffset === endOffset;
    const end = largeVisualEndpointForSourceOffset(endOffset,
      !caret || ![...visualRanges.values()].some((range) => range.start === endOffset - pointBase));
    const start = caret ? end : largeVisualEndpointForSourceOffset(startOffset);
    if (!start || !end) return;
    const startVisual = visualBlocks.get(String(start.blockIndex));
    const endVisual = visualBlocks.get(String(end.blockIndex));
    const startRoot = startVisual?.locked ? startVisual.node.firstElementChild : startVisual?.node;
    const endRoot = endVisual?.locked ? endVisual.node.firstElementChild : endVisual?.node;
    if (!startRoot || !endRoot) return;
    const codeField = startRoot === endRoot ? startRoot.querySelector('.visual-code-editor') : null;
    if (codeField) {
      const pageBase = pagedEditor ? pagedEditor.start : 0;
      const from = codeFieldOffset(startVisual, codeField, startOffset - pageBase);
      const to = codeFieldOffset(startVisual, codeField, endOffset - pageBase);
      codeField.focus({ preventScroll: true });
      codeField.setSelectionRange(from, to, position.backward ? 'backward' : 'forward');
      codeField.scrollIntoView({ block: 'center', inline: 'nearest' });
      return;
    }
    const [startNode, mappedStartOffset] = visiblePointAtTextOffset(startRoot, start.within, caret);
    const [endNode, mappedEndOffset] = visiblePointAtTextOffset(endRoot, end.within, true);
    preview.focus({ preventScroll: true });
    const selection = window.getSelection();
    selection?.setBaseAndExtent(...(position.backward
      ? [endNode, mappedEndOffset, startNode, mappedStartOffset]
      : [startNode, mappedStartOffset, endNode, mappedEndOffset]));
    focusVisualSelection();
    selectInSource(selection);
    (startNode.nodeType === Node.ELEMENT_NODE ? startNode : startNode.parentElement)
      ?.scrollIntoView({ block: 'center', inline: 'nearest' });
  }

  // Scrolling the Reader ends a return to the edited place that is still
  // waiting for its pages.
  let readerReturn = 0;
  const readerMoved = () => { readerReturn += 1; pendingReaderRestore = null; };
  for (const type of ['wheel', 'touchmove', 'pointerdown']) reader.addEventListener(type, readerMoved, { passive: true });
  document.addEventListener('keydown', (event) => {
    if (!active && ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) readerMoved();
  }, true);

  function restoreReaderSelectionInReader(position, mounted = false) {
    if (!position) return;
    const output = $('#markdownOutput');
    let startPosition = position.start || position;
    let endPosition = position.end || position;
    const startOffset = startPosition.sourceOffset ?? source.selectionStart;
    const endOffset = endPosition.sourceOffset ?? source.selectionEnd;
    // The paged Reader fills pages as they near the viewport: fill the
    // selected pages first, then restore.
    if (!mounted && window.markdownVisionReader.mountReaderSourceRange
        && !window.markdownVisionReader.readerSourceRangeResident(startOffset, endOffset)) {
      const generation = documentGeneration;
      const returning = ++readerReturn;
      void window.markdownVisionReader.mountReaderSourceRange(startOffset, endOffset).then((result) => {
        if (result !== null && returning === readerReturn && !active && generation === documentGeneration) {
          restoreReaderSelectionInReader(position, true);
        }
      });
      return;
    }
    startPosition = largeReaderEndpointForSourceOffset(startOffset, false, output);
    endPosition = largeReaderEndpointForSourceOffset(endOffset, true, output);
    if (!startPosition || !endPosition) return;
    const startBlock = output.children[startPosition.blockIndex] ? { node: output.children[startPosition.blockIndex] } : null;
    const endBlock = output.children[endPosition.blockIndex] ? { node: output.children[endPosition.blockIndex] } : null;
    if (!startBlock || !endBlock) return;
    const [startNode, startNodeOffset] = visiblePointAtTextOffset(startBlock.node, startPosition.within);
    const [endNode, endNodeOffset] = visiblePointAtTextOffset(endBlock.node, endPosition.within, true);
    const selection = window.getSelection();
    selection?.setBaseAndExtent(
      ...(position.backward
        ? [endNode, endNodeOffset, startNode, startNodeOffset]
        : [startNode, startNodeOffset, endNode, endNodeOffset])
    );
    (startNode.nodeType === Node.ELEMENT_NODE ? startNode : startNode.parentElement)
      ?.scrollIntoView({ block: 'center', inline: 'nearest' });
  }

  async function hydratePagedSourceEditor(document) {
    if (pagedActivation || !document?.documentStore) return;
    pagedActivation = true;
    const activation = ++pagedActivationSequence;
    const generation = documentGeneration;
    toggle.disabled = true;
    try {
      const Editor = window.MarkdownVisionPagedSourceEditor?.PagedSourceEditor;
      if (!Editor) throw new Error(interfaceText('Markdown Vision could not read this file.'));
      let editor = parkedEditor;
      parkedEditor = null;
      if (editor && (editor.store !== document.documentStore || editor.revision !== editor.store.revision)) {
        void editor.dispose();
        editor = null;
      }
      editor ||= new Editor(document.documentStore, {
        onEdit: (edit) => {
          rememberEditedImages(editor, edit);
          window.markdownVisionReader.recordMarkdownSourceEdit(editor.store, edit);
        },
        getEditContext: (start, end, revision) => window.markdownVisionReader.getMarkdownSourceDependency(
          start, end, editor.store, revision),
        getFormattingContext: (start, end, revision) => window.markdownVisionReader.getMarkdownSourceContext(
          start, end, editor.store, revision),
        probeDocumentContext: (text) => new window.MarkdownVisionOpenDocumentStore.DocumentContextProbe().append(text),
        onCheckout: (revision) => window.markdownVisionReader.checkoutMarkdownSourceRevision(editor.store, revision),
      });
      editor.windowChars = pagedWindowChars(document.documentStore, panes.dataset.view);
      let positionStart = readerPosition?.start?.sourceOffset;
      let positionEnd = readerPosition?.end?.sourceOffset;
      if (readerPosition && (!Number.isSafeInteger(positionStart) || !Number.isSafeInteger(positionEnd))) {
        const revision = document.documentStore.revision;
        const [resolvedStart, resolvedEnd] = await Promise.all([
          resolvePagedReaderEndpoint(readerPosition.start || readerPosition, document.documentStore, revision),
          resolvePagedReaderEndpoint(readerPosition.end || readerPosition.start || readerPosition,
            document.documentStore, revision),
        ]);
        if (document.documentStore.revision !== revision) {
          throw new Error('The document changed while restoring the reader selection');
        }
        if (Number.isSafeInteger(resolvedStart) && Number.isSafeInteger(resolvedEnd)) {
          positionStart = resolvedStart;
          positionEnd = resolvedEnd;
          readerPosition = {
            start: { sourceOffset: Math.min(positionStart, positionEnd) },
            end: { sourceOffset: Math.max(positionStart, positionEnd) },
            backward: readerPosition.backward === true,
          };
        }
      }
      // A position the document does not have opens the editor where the Reader is.
      if (Math.max(positionStart ?? 0, positionEnd ?? 0) > document.documentStore.length) {
        readerPosition = null;
        positionStart = undefined;
        positionEnd = undefined;
      }
      const hasRange = Number.isSafeInteger(positionStart) && Number.isSafeInteger(positionEnd)
        && positionStart !== positionEnd;
      const direction = readerPosition?.backward === true ? 'backward' : 'forward';
      const anchor = direction === 'backward' ? positionEnd : positionStart;
      const focus = direction === 'backward' ? positionStart : positionEnd;
      const maxSelection = window.MarkdownVisionPagedSourceEditor?.MAX_WINDOW_CHARS ?? 512 * 1024;
      const keepReaderRange = hasRange && Math.abs(positionEnd - positionStart) <= maxSelection;
      const offset = Number.isSafeInteger(focus) ? focus
        : Number.isSafeInteger(positionStart) ? positionStart
          : Math.min(largeReaderViewportOffset(), document.documentStore.length);
      const windowState = keepReaderRange
        ? await editor.openSelection(anchor, focus, direction) : await editor.open(offset);
      if (generation !== documentGeneration || activation !== pagedActivationSequence
          || window.markdownVisionReader.getDocument()?.documentStore !== document.documentStore) {
        void editor.dispose();
        return;
      }
      pagedEditor = editor;
      showEditorText(windowState);
      source.setSelectionRange(windowState.selectionStart, windowState.selectionEnd,
        windowState.selectionDirection || 'none');
      sourceMaterialized = true;
      setActive(true);
      if (hasRange && !keepReaderRange) {
        selectBeyondWindow(editor, { start: Math.min(anchor, focus), end: Math.max(anchor, focus), direction });
      }
    } catch (error) {
      console.error('Could not open the editor:', error);
      if (generation === documentGeneration) {
        saveError.textContent = interfaceText('Could not open document');
        saveError.hidden = false;
      }
    } finally {
      pagedActivation = false;
      if (generation === documentGeneration) toggle.disabled = window.markdownVisionReader.isOpeningDocument();
    }
  }

  // A document that fits the usual window is shown whole. WebKit lays out the
  // text after the caret for every key, so the Markdown view of a longer
  // document has a smaller window there. Visual view shows whole Reader
  // sections, which need the usual one.
  // A .txt shown as a tree or as plain text (see plainCodeInfo in app.js).
  let viewBeforeTree = null;
  function plainTextDocument() {
    return ['tree', 'text'].includes(window.markdownVisionReader.getDocument()?.plainCode);
  }

  function pagedWindowChars(store, view) {
    const usual = window.MarkdownVisionPagedSourceEditor.DEFAULT_WINDOW_CHARS;
    // A JSON file that fits the largest window is shown whole, so it is
    // checked and formatted as typed.
    if (/\.json$/i.test(fileName) && store.length <= window.MarkdownVisionPagedSourceEditor.MAX_WINDOW_CHARS) {
      return Math.max(usual, store.length);
    }
    return webkit && view === 'source' && store.length > usual ? 64 * 1024 : usual;
  }

  function schedulePagedRepage() {
    const editor = pagedEditor;
    if (!active || !editor || pagedInputPending || pagedInputError
        || source.selectionStart !== source.selectionEnd) return;
    const local = source.selectionStart;
    const margin = Math.min(4096, Math.floor(editor.windowChars / 8));
    const nearStart = editor.start > 0 && local <= margin;
    const nearEnd = editor.end < editor.length && editor.text.length - local <= margin;
    if (nearStart || nearEnd) void reloadPagedWindow();
  }

  // Loads the window around the selection again. Typing goes on meanwhile: a
  // key typed before the new text is in place stops the load, and the edit
  // schedules it again. Resolves with whether the window was replaced.
  async function reloadPagedWindow() {
    const editor = pagedEditor;
    if (!editor) return false;
    const sequence = ++pagedRepageSequence;
    pagedSelectionExpansionSequence += 1;
    const generation = documentGeneration;
    const isCurrent = () => sequence === pagedRepageSequence && generation === documentGeneration
      && editor === pagedEditor && active;
    try {
      await editor.drain();
      if (!isCurrent()) return false;
      const base = editor.start;
      const { selectionStart, selectionEnd, selectionDirection } = source;
      const windowState = selectionStart === selectionEnd ? await editor.open(base + selectionStart, { isCurrent })
        : selectionDirection === 'backward' ? await editor.openSelection(base + selectionEnd, base + selectionStart, 'backward', { isCurrent })
          : await editor.openSelection(base + selectionStart, base + selectionEnd, 'forward', { isCurrent });
      if (!isCurrent()) return false;
      // The caret may have moved while the text loaded.
      const moved = { start: base + source.selectionStart, end: base + source.selectionEnd, direction: source.selectionDirection };
      const inWindow = moved.start >= windowState.start && moved.end <= windowState.end;
      const start = inWindow ? moved.start - windowState.start : windowState.selectionStart;
      const end = inWindow ? moved.end - windowState.start : windowState.selectionEnd;
      // The caret's line stays where it is on screen.
      const showing = panes.dataset.view !== 'visual';
      // Visual takes the focus only if it had it, not from the Markdown side.
      const inVisual = panes.dataset.view === 'visual' || preview.contains(document.activeElement);
      const moveVisual = inVisual ? null : visualMovesWithWindow(base);
      const top = showing ? measureSourcePosition(source.selectionStart).top - source.scrollTop : 0;
      showEditorText(windowState);
      source.setSelectionRange(start, end, inWindow ? moved.direction : windowState.selectionDirection);
      if (showing) source.scrollTop = measureSourcePosition(start).top - top;
      updateStandaloneJsonColors();
      if (jsonField === source) showJsonResult(source);
      sourceRevision += 1;
      visualSectionIndex = null;
      if (moveVisual) moveVisual(windowState.start + start);
      else {
        editingSurface = source;
        positionInEditor(null);
        const position = readerPosition;
        visualScope = largeVisualScope(position);
        previewSource = null;
        editingSurface = preview;
        updatePreview();
        restoreReaderPosition(position);
        preview.focus({ preventScroll: true });
      }
      updateCursor();
      return true;
    } catch {
      // Keep the current bounded window usable if a range read fails.
      return false;
    }
  }

  // The first character on the text box's line at y (in its scrolled
  // content) and that line's top, measured in one layout.
  function sourceLineAt(y) {
    return withTextareaLayout(source, (text, origin) => {
      const range = document.createRange();
      const topOf = (index) => {
        range.setStart(text, index);
        range.setEnd(text, Math.min(index + 1, text.length));
        return range.getBoundingClientRect().top - origin.top;
      };
      let low = 0;
      let high = Math.max(0, text.length - 1);
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (topOf(middle) <= y) low = middle;
        else high = middle - 1;
      }
      return { index: low, top: topOf(low) };
    });
  }

  // Source view shows a window of a long document. Scrolling near the
  // window's edge loads the window around the text on screen, which stays
  // where it is; without this, scrolling stopped at the window's end. The
  // caret stays if the new window holds it, otherwise it moves to the first
  // line on screen. A selection keeps the window.
  let pagedScrollFrame = null;
  let pagedScrollLoading = false;
  function schedulePagedScrollRepage() {
    if (pagedScrollFrame !== null || pagedScrollLoading) return;
    pagedScrollFrame = requestAnimationFrame(() => {
      pagedScrollFrame = null;
      const editor = pagedEditor;
      if (!active || !editor || panes.dataset.view === 'visual' || pagedInputPending || pagedInputError
          || source.selectionStart !== source.selectionEnd) return;
      if (pagedScrollNearEdge(editor)) void reloadPagedWindowAtScroll();
    });
  }

  // Whether the text box is scrolled near an edge of its window that is not
  // the document's. While typing, the window's recorded end trails the
  // document's length until the edit is stored, so callers ask again after
  // the editor drains.
  function pagedScrollNearEdge(editor) {
    const reach = source.clientHeight * 2;
    return (editor.end < editor.length && source.scrollTop + source.clientHeight >= source.scrollHeight - reach)
      || (editor.start > 0 && source.scrollTop <= reach);
  }

  // Split view: the Visual side writes into the source window, so it has to
  // go along when scrolling the Markdown side loads another window. Called
  // before the text is replaced, with the offset the last window began at;
  // the result is called after it, with the offset now shown.
  function visualMovesWithWindow(base) {
    if (!isSplit(panes.dataset.view)) return () => {};
    const focused = preview.contains(document.activeElement);
    const position = focused ? visualSelectionPosition(window.getSelection()) : null;
    const scope = visualScope;
    return (offset) => {
      const editor = pagedEditor;
      const moved = base - editor.start;
      for (const end of position ? [position.start, position.end] : []) {
        if (Number.isSafeInteger(end.sourceOffset)) end.sourceOffset += moved;
      }
      // It keeps its part unless that is now so near the window's edge that
      // Visual view would load a window of its own.
      const margin = visualSourceLimit * 2;
      const keeps = scope && (scope.start + moved >= margin || (editor.start === 0 && scope.start + moved >= 0))
        && (scope.end + moved <= source.value.length - margin
          || (editor.end >= editor.length && scope.end + moved <= source.value.length));
      const scroll = preview.scrollTop;
      const local = Math.max(0, Math.min(source.value.length, offset - editor.start));
      visualScope = visualShowsWholeDocument() ? null
        : keeps ? { start: scope.start + moved, end: scope.end + moved } : visualScopeAround(local);
      previewSource = null;
      updatePreview();
      const caret = position && visualScope && sourceOffsetForLargeReaderEndpoint(position.start) - editor.start >= visualScope.start
        && sourceOffsetForLargeReaderEndpoint(position.end) - editor.start <= visualScope.end;
      if (caret) restoreReaderPosition(position);
      else if (focused) {
        // Typing must not go on at a place the caret never was.
        window.getSelection().removeAllRanges();
        preview.blur();
      }
      if (keeps) preview.scrollTop = scroll;
      else {
        const node = visualBlockNodeAt(local, true);
        if (node) preview.scrollTop += node.getBoundingClientRect().top - preview.getBoundingClientRect().top;
      }
    };
  }

  async function reloadPagedWindowAtScroll() {
    const editor = pagedEditor;
    if (!editor) return false;
    pagedScrollLoading = true;
    const sequence = ++pagedRepageSequence;
    pagedSelectionExpansionSequence += 1;
    const generation = documentGeneration;
    const isCurrent = () => sequence === pagedRepageSequence && generation === documentGeneration
      && editor === pagedEditor && active && panes.dataset.view !== 'visual' && !visualComposing
      && source.selectionStart === source.selectionEnd;
    try {
      await editor.drain();
      if (!isCurrent() || pagedInputPending || source.value.length !== editor.text.length
          || !pagedScrollNearEdge(editor)) return false;
      const base = editor.start;
      const line = sourceLineAt(source.scrollTop);
      const shown = line.top - source.scrollTop;
      const caret = base + source.selectionStart;
      const windowState = await editor.open(base + line.index, { isCurrent });
      if (!isCurrent() || editor.start !== windowState.start) return false;
      const keepCaret = caret >= windowState.start && caret <= windowState.end;
      const local = base + line.index - windowState.start;
      const moveVisual = visualMovesWithWindow(base);
      showEditorText(windowState);
      const caretAt = keepCaret ? caret - windowState.start : local;
      source.setSelectionRange(caretAt, caretAt, 'none');
      source.scrollTop = measureSourcePosition(local).top - shown;
      updateStandaloneJsonColors();
      if (jsonField === source) showJsonResult(source);
      sourceRevision += 1;
      visualSectionIndex = null;
      moveVisual(base + line.index);
      updateCursor();
      return true;
    } catch {
      return false;
    } finally {
      pagedScrollLoading = false;
    }
  }

  // The text box's own scrollbar covers only its window, so another one
  // stands for the whole document. Moving it far shows the text at that part
  // of the document; a small step scrolls the text box as far.
  const documentScroll = $('#sourceDocumentScroll');
  // Taller elements lose precision or are cut off by the web views.
  const maxDocumentScrollHeight = 8_000_000;
  let documentScrollFrame = null;
  let documentScrollTop = 0; // where the bar was last seen or put
  let documentScrollMoved = -Infinity;
  let documentScrollSize = null;
  let documentScrollTarget = null;
  let documentScrollLoading = false;

  function scheduleDocumentScroll() {
    documentScrollFrame ??= requestAnimationFrame(() => { documentScrollFrame = null; syncDocumentScroll(); });
  }

  // How many characters show at once, by the window's average.
  const shownChars = (editor) => Math.min(editor.text.length,
    Math.round(editor.text.length * source.clientHeight / Math.max(1, source.scrollHeight)));

  function syncDocumentScroll() {
    const editor = active && panes.dataset.view !== 'visual' ? pagedEditor : null;
    if (editor && pagedInputPending) return; // its end is known once the edit is stored
    const partial = !!editor && (editor.start > 0 || editor.end < editor.length);
    if (documentScroll.hidden === partial) {
      documentScroll.hidden = !partial;
      $('#standaloneSourceField').classList.toggle('has-document-scroll', partial);
      documentScrollSize = null;
    }
    if (!partial || !source.clientHeight) return;
    // The bar being dragged is not moved from under the pointer.
    if (documentScrollLoading || performance.now() - documentScrollMoved < 250) {
      setTimeout(scheduleDocumentScroll, 250);
      return;
    }
    const { clientHeight, clientWidth, scrollHeight, scrollTop } = source;
    // Windows differ in how tall their text is; the bar keeps its size.
    if (!documentScrollSize || documentScrollSize.editor !== editor || documentScrollSize.clientHeight !== clientHeight
        || documentScrollSize.clientWidth !== clientWidth
        || Math.abs(documentScrollSize.length - editor.length) > editor.length / 100) {
      documentScrollSize = { editor, clientHeight, clientWidth, length: editor.length };
      documentScroll.firstElementChild.style.height = `${Math.round(Math.max(clientHeight * 2,
        Math.min(maxDocumentScrollHeight, scrollHeight * editor.length / Math.max(1, editor.text.length))))}px`;
    }
    const range = documentScroll.scrollHeight - documentScroll.clientHeight;
    const first = editor.start + editor.text.length * scrollTop / Math.max(1, scrollHeight);
    const atEnd = editor.end >= editor.length && scrollTop + clientHeight >= scrollHeight - 1;
    documentScroll.scrollTop = atEnd ? range
      : Math.min(1, first / Math.max(1, editor.length - shownChars(editor))) * range;
    documentScrollTop = documentScroll.scrollTop;
  }

  documentScroll.addEventListener('scroll', () => {
    const top = documentScroll.scrollTop;
    const step = top - documentScrollTop;
    if (Math.abs(step) < 1 || !pagedEditor) return;
    documentScrollTop = top;
    documentScrollMoved = performance.now();
    const range = documentScroll.scrollHeight - documentScroll.clientHeight;
    const fraction = top <= 0 ? 0 : top >= range - 1 ? 1 : top / range;
    if (Math.abs(step) <= source.clientHeight && fraction > 0 && fraction < 1 && !documentScrollLoading) {
      const before = source.scrollTop;
      source.scrollTop += step;
      if (source.scrollTop !== before) return;
    }
    void showDocumentPart(fraction);
  }, { passive: true });
  // Like any scrollbar it leaves the focus in the text; browsers still let it
  // be dragged.
  documentScroll.addEventListener('mousedown', (event) => event.preventDefault());
  documentScroll.addEventListener('wheel', (event) => {
    if (event.ctrlKey) return;
    event.preventDefault();
    source.scrollTop += event.deltaY * (event.deltaMode === 1 ? 24 : event.deltaMode === 2 ? source.clientHeight : 1);
  }, { passive: false });

  // Shows the text this far through the document, from 0 to 1. While one part
  // loads only the last one asked for waits.
  async function showDocumentPart(fraction) {
    documentScrollTarget = fraction;
    if (documentScrollLoading) return;
    documentScrollLoading = true;
    try {
      while (documentScrollTarget !== null) {
        const wanted = documentScrollTarget;
        documentScrollTarget = null;
        await storePendingEdits();
        const editor = pagedEditor;
        if (!active || !editor || panes.dataset.view === 'visual') return;
        const shown = shownChars(editor);
        const offset = Math.round(wanted * Math.max(0, editor.length - shown));
        if (offset >= editor.start && offset + shown <= editor.end) {
          source.scrollTop = wanted === 1 ? source.scrollHeight
            : (offset - editor.start) / Math.max(1, editor.text.length) * source.scrollHeight;
        } else if (!await showPagedText(wanted === 1 ? editor.length : offset, wanted === 1 ? 'end' : 'top')) return;
      }
    } finally {
      documentScrollLoading = false;
      scheduleDocumentScroll();
    }
  }

  // Loads the window around an offset and shows it at the top of the text
  // box, or the document's end at its bottom. A caret or selection the window
  // holds stays, and so does one that covers more than a window; another
  // caret moves to the offset. With an anchor, selects from there to it.
  async function showPagedText(offset, edge, { moveCaret = false, anchor = null } = {}) {
    const editor = pagedEditor;
    if (!editor) return false;
    pagedScrollLoading = true;
    const sequence = ++pagedRepageSequence;
    pagedSelectionExpansionSequence += 1;
    const generation = documentGeneration;
    const isCurrent = () => sequence === pagedRepageSequence && generation === documentGeneration
      && editor === pagedEditor && active && !pagedInputPending && !visualComposing;
    try {
      await editor.drain();
      if (!isCurrent()) return false;
      const base = editor.start;
      const direction = anchor > offset ? 'backward' : 'forward';
      const kept = anchor !== null ? { start: Math.min(anchor, offset), end: Math.max(anchor, offset), direction }
        : moveCaret ? { start: offset, end: offset, direction: 'none' }
          : pagedDocumentSelection || { start: base + source.selectionStart, end: base + source.selectionEnd,
            direction: source.selectionDirection };
      const windowState = await editor.open(offset, { isCurrent });
      if (!isCurrent() || editor.start !== windowState.start) return false;
      const moveVisual = visualMovesWithWindow(base);
      showEditorText(windowState);
      const inWindow = kept.start >= windowState.start && kept.end <= windowState.end;
      if (inWindow) {
        if (anchor !== null || moveCaret) pagedDocumentSelection = null;
        source.setSelectionRange(kept.start - windowState.start, kept.end - windowState.start, kept.direction);
      } else if (kept === pagedDocumentSelection || anchor !== null) {
        selectBeyondWindow(editor, kept);
      } else {
        source.setSelectionRange(offset - windowState.start, offset - windowState.start, 'none');
      }
      source.scrollTop = edge === 'end' ? source.scrollHeight
        : offset === 0 ? 0 : measureSourcePosition(offset - windowState.start).top;
      updateStandaloneJsonColors();
      if (jsonField === source) showJsonResult(source);
      sourceRevision += 1;
      visualSectionIndex = null;
      moveVisual(offset);
      capturePagedSelection();
      updateCursor();
      updateTools();
      return true;
    } catch {
      return false; // The window shown stays usable when a read fails.
    } finally {
      pagedScrollLoading = false;
      scheduleDocumentScroll();
    }
  }

  // Selects a range of the document that its window does not hold.
  function selectBeyondWindow(editor, { start, end, direction, whole }) {
    const within = (offset) => Math.max(0, Math.min(source.value.length, offset - editor.start));
    if (!supportsPagedDocumentSelection(editor)) {
      restrictionAnnouncement.textContent = interfaceText(
        'This selection is too large to edit in the current bounded source window. Reduce the selection and try again.'
      );
      return;
    }
    pagedDocumentSelection = { start, end, direction, revision: editor.revision, ...(whole ? { whole } : {}) };
    editor.setSelection(direction === 'backward' ? end : start, direction === 'backward' ? start : end, direction);
    source.setSelectionRange(within(start), within(end), direction);
    updateTools();
    restrictionAnnouncement.textContent = interfaceText(
      'The selection extends beyond the visible source. Typing replaces the entire selection.'
    );
  }

  // Ctrl+Home and Ctrl+End (Command and an arrow on a Mac) go to the ends of
  // the document, not of the window; with Shift they select up to there.
  source.addEventListener('keydown', (event) => {
    const mac = /Mac/.test(navigator.platform);
    const toEnd = event.key === (mac ? 'ArrowDown' : 'End');
    if (!(toEnd || event.key === (mac ? 'ArrowUp' : 'Home')) || event.altKey || event.isComposing
        || !(mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) return;
    const editor = pagedEditor;
    if (!editor || (toEnd ? editor.end >= editor.length : editor.start === 0)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const backward = source.selectionDirection === 'backward';
    const anchor = !event.shiftKey ? null
      : pagedDocumentSelection ? (pagedDocumentSelection.direction === 'backward' ? pagedDocumentSelection.end : pagedDocumentSelection.start)
        : editor.start + (backward ? source.selectionEnd : source.selectionStart);
    void storePendingEdits().then(() => {
      if (editor !== pagedEditor) return;
      return showPagedText(toEnd ? editor.length : 0, toEnd ? 'end' : 'top', { moveCaret: true, anchor });
    });
  });

  // Visual view opens once its window holds the whole sections it shows.
  async function showView(view) {
    const editor = pagedEditor;
    if (active && editor && view !== 'source' && editor.windowChars < pagedWindowChars(editor.store, view)) {
      editor.windowChars = pagedWindowChars(editor.store, view);
      for (let tries = 0; tries < 5 && !await reloadPagedWindow(); tries += 1) {
        await storePendingEdits();
        if (editor !== pagedEditor || !active) return;
      }
      if (editor !== pagedEditor || !active) return;
    }
    selectView(view);
  }

  // The browser keeps a selection that is pressed on until the button is let
  // go, and only then puts the caret there. Until that is settled it is not
  // taken for a selection made up to the window's edge.
  let sourcePress = null;
  const pressedSelectionStays = () => !!sourcePress && sourcePress.start !== sourcePress.end
    && source.selectionStart === sourcePress.start && source.selectionEnd === sourcePress.end;
  source.addEventListener('mousedown', (event) => {
    const beyond = pagedDocumentSelection;
    const press = { start: source.selectionStart, end: source.selectionEnd, beyond };
    if (event.button === 2 || (event.ctrlKey && /Mac/.test(navigator.platform))) {
      // The menu acts on the selection, unless opening it moved the caret.
      setTimeout(() => {
        if (beyond && pagedDocumentSelection === beyond
            && (source.selectionStart !== press.start || source.selectionEnd !== press.end)) pagedDocumentSelection = null;
      });
      return;
    }
    sourcePress = press;
    pagedDocumentSelection = null;
  });
  // Only the part in the window would be dragged.
  source.addEventListener('dragstart', (event) => { if (sourcePress?.beyond) event.preventDefault(); });
  window.addEventListener('mouseup', (event) => {
    if (!sourcePress && event.target !== source) return;
    setTimeout(() => {
      const beyond = pressedSelectionStays() ? sourcePress.beyond : null;
      sourcePress = null;
      if (beyond && !pagedDocumentSelection && beyond.revision === pagedEditor?.revision) pagedDocumentSelection = beyond;
      capturePagedSelection();
      if (document.activeElement === source) updateCursor();
      updateTools();
      schedulePagedRepage();
      schedulePagedSelectionExpansion();
    });
  });

  function schedulePagedSelectionExpansion() {
    const editor = pagedEditor;
    // Select All already covers the document past the window.
    if (!active || !editor || pagedInputPending || pagedInputError || pagedDocumentSelection
        || pagedSelectionExpanding || pagedSearchNavigations || pressedSelectionStays()
        || source.selectionStart === source.selectionEnd) return;
    const direction = source.selectionDirection === 'backward' ? 'backward' : 'forward';
    const anchorLocal = direction === 'backward' ? source.selectionEnd : source.selectionStart;
    const focusLocal = direction === 'backward' ? source.selectionStart : source.selectionEnd;
    const extendsBeforeWindow = focusLocal === 0 && editor.start > 0;
    const extendsAfterWindow = focusLocal === source.value.length && editor.end < editor.length;
    if (!extendsBeforeWindow && !extendsAfterWindow) return;

    const anchor = editor.toDocumentOffset(anchorLocal);
    const focus = editor.toDocumentOffset(focusLocal);
    if (restrictionAnnouncement.textContent === interfaceText(
      'This selection is too large to edit in the current bounded source window. Reduce the selection and try again.'
    )) restrictionAnnouncement.textContent = '';
    const previousStart = editor.start;
    const previousEnd = editor.end;
    const sequence = ++pagedSelectionExpansionSequence;
    const generation = documentGeneration;
    const { selectionStart, selectionEnd } = source;
    // A selection given up or changed meanwhile does not come back.
    const changed = () => source.selectionStart !== selectionStart || source.selectionEnd !== selectionEnd;
    let abandoned = false;
    pagedSelectionExpanding = true;
    void (async () => {
      try {
        const isCurrent = () => {
          if (sequence !== pagedSelectionExpansionSequence || generation !== documentGeneration
              || editor !== pagedEditor || !active) return false;
          abandoned = changed() || pressedSelectionStays();
          return !abandoned;
        };
        await editor.drain();
        if (!isCurrent()) return;
        const state = await editor.openSelection(anchor, focus, direction, { isCurrent });
        if (!isCurrent()) return;
        if (state.start === previousStart && state.end === previousEnd) return;
        showEditorText(state);
        source.setSelectionRange(state.selectionStart, state.selectionEnd, state.selectionDirection);
        editor.setSelection(anchor, focus, direction);
        sourceRevision += 1;
        visualSectionIndex = null;
        showVisualBesideSource();
        updateCursor();
        updateTools();
      } catch (error) {
        if (sequence === pagedSelectionExpansionSequence && generation === documentGeneration
            && /cannot exceed \d+ characters/i.test(String(error?.message))) {
          restrictionAnnouncement.textContent = interfaceText(
            'This selection is too large to edit in the current bounded source window. Reduce the selection and try again.'
          );
        }
        // Keep the current selection and window usable if expansion exceeds
        // the editing budget or a backing range read fails.
      } finally {
        pagedSelectionExpanding = false;
        if (abandoned) schedulePagedSelectionExpansion();
      }
    })();
  }

  function capturePagedSelection() {
    const editor = pagedEditor;
    if (!editor) return;
    if (pagedDocumentSelection) return;
    if (sourceAllSelected()) {
      editor.setSelection(editor.start, Math.min(editor.start + source.value.length, editor.length), 'forward');
      return;
    }
    const collapsed = source.selectionStart === source.selectionEnd;
    const direction = collapsed ? 'none'
      : source.selectionDirection === 'backward' ? 'backward' : 'forward';
    const anchorLocal = direction === 'backward' ? source.selectionEnd : source.selectionStart;
    const focusLocal = direction === 'backward' ? source.selectionStart : source.selectionEnd;
    // Text still being stored can put the caret past the stored end.
    const stored = editor.length;
    editor.setSelection(Math.min(editor.start + anchorLocal, stored), Math.min(editor.start + focusLocal, stored), direction);
  }

  let openingNewDocument = false; // opened by starting to edit with nothing open
  function setActive(value) {
    if (value && !window.markdownVisionReader.getDocument()) {
      openingNewDocument = true;
      window.markdownVisionReader.showDocument('', interfaceText('Untitled.md'));
    }
    if (value && !sourceMaterialized) {
      const document = window.markdownVisionReader.getDocument();
      // Only the preview shown while a file opens has no store.
      if (document?.documentStore) {
        const selection = window.getSelection();
        const output = $('#markdownOutput');
        const hasReaderSelection = selection?.rangeCount
          && output.contains(selection.anchorNode) && output.contains(selection.focusNode);
        if (hasReaderSelection) rememberReaderPosition(selection);
        else if ((!output.firstElementChild?.matches('.reader-page-source-fallback') && output.firstElementChild)
              || !readerPosition) {
          const offset = largeReaderViewportOffset();
          readerPosition = { start: { sourceOffset: offset }, end: { sourceOffset: offset }, backward: false };
        }
        if (!pagedActivation) pagedActivationDone = hydratePagedSourceEditor(document);
      }
      return;
    }
    if (!value && active) {
      pagedSelectionExpansionSequence += 1;
      source.readOnly = false;
      waitingForVisualSection = false;
      if (pagedEditor) {
        const savedSelection = pagedDocumentSelection?.revision === pagedEditor.revision
          ? pagedDocumentSelection : null;
        const visualPosition = editingSurface === preview
          ? visualSelectionPosition(window.getSelection()) : null;
        const direction = visualPosition?.backward === true ? 'backward'
          : source.selectionDirection === 'backward' ? 'backward' : 'forward';
        const visualAnchor = direction === 'backward' ? visualPosition?.end?.sourceOffset : visualPosition?.start?.sourceOffset;
        const visualFocus = direction === 'backward' ? visualPosition?.start?.sourceOffset : visualPosition?.end?.sourceOffset;
        const anchorLocal = visualAnchor !== undefined
          ? visualAnchor : pagedEditor.start + (direction === 'backward' ? sourceSelectionEnd() : source.selectionStart);
        const focusLocal = visualFocus !== undefined
          ? visualFocus : pagedEditor.start + (direction === 'backward' ? source.selectionStart : sourceSelectionEnd());
        const anchor = savedSelection
          ? (savedSelection.direction === 'backward' ? savedSelection.end : savedSelection.start) : anchorLocal;
        const focus = savedSelection
          ? (savedSelection.direction === 'backward' ? savedSelection.start : savedSelection.end) : focusLocal;
        const savedDirection = savedSelection?.direction || direction;
        // An edit that could not be stored can leave the caret past the text.
        const stored = pagedEditor.length;
        pagedEditor.setSelection(Math.min(anchor, stored), Math.min(focus, stored), anchor === focus ? 'none' : savedDirection);
        readerPosition = {
          start: { sourceOffset: Math.min(anchor, focus) },
          end: { sourceOffset: Math.max(anchor, focus) },
          backward: savedDirection === 'backward',
        };
        pagedDocumentSelection = null;
      } else {
        positionInEditor(window.getSelection());
      }
      visualScope = null;
      visualSectionIndex = null;
      previewSource = null;
    }
    else if (value && !active && !pagedActivation) {
      const selection = window.getSelection();
      const output = $('#markdownOutput');
      const hasReaderSelection = selection?.rangeCount && output.contains(selection.anchorNode)
        && output.contains(selection.focusNode);
      if (hasReaderSelection) rememberReaderPosition(selection);
      else {
        const offset = largeReaderViewportOffset();
        readerPosition = { start: { sourceOffset: offset }, end: { sourceOffset: offset }, backward: false };
      }
    }
    hideRestriction();
    const position = value && !active
      ? pagedEditor
        ? {
          start: { sourceOffset: pagedEditor.start + source.selectionStart },
          end: { sourceOffset: pagedEditor.start + source.selectionEnd },
          backward: source.selectionDirection === 'backward',
        }
        : readerPosition
      : null;
    const newDocument = value && openingNewDocument;
    openingNewDocument = false;
    active = value;
    window.markdownVisionReader.pauseLargeDocumentRendering(value);
    if (!value) selectJsonField(null);
    if (!value) clearCounterpart();
    if (!value) window.markdownVisionReader.pauseWordCount();
    toggle.setAttribute('aria-pressed', String(value));
    const modeAction = interfaceText(value ? 'Return to reader' : 'Edit Markdown');
    toggle.setAttribute('aria-label', modeAction);
    toggle.title = modeAction;
    const standaloneJson = /\.json$/i.test(fileName);
    // Neither has Markdown to format or to show laid out.
    const sourceOnly = standaloneJson || plainTextDocument();
    tools.hidden = !value || sourceOnly;
    views.hidden = !value || sourceOnly;
    $('#standaloneJsonTools').hidden = !value || !standaloneJson;
    $('#standaloneSourceField').classList.toggle('json-editing', value && standaloneJson);
    $('#standaloneJsonColors').hidden = !value || !standaloneJson;
    if (!value || !standaloneJson) clearStandaloneJsonColors();
    newFileButton.hidden = !value;
    workspace.hidden = !value;
    reader.hidden = value || !window.markdownVisionReader.getDocument();
    document.body.classList.toggle('is-editing', value);
    if (value) {
      window.markdownVisionReader.startWordCount(publishWordCount);
      if (standaloneJson) createJsonTools(source, $('#standaloneJsonTools'));
      // A tree file has only the source view. The next document gets back the
      // view that was in use before it.
      const view = sourceOnly ? 'source' : newDocument ? 'visual' : viewBeforeTree || panes.dataset.view;
      viewBeforeTree = plainTextDocument() ? viewBeforeTree || panes.dataset.view : null;
      selectView(view);
      if (standaloneJson) { selectJsonField(source); updateStandaloneJsonColors(); }
      if (!newDocument) restoreReaderPosition(position);
      if ((newDocument || !position) && window.matchMedia('(max-width: 235px)').matches) {
        requestAnimationFrame(() => { if (active) panes.scrollIntoView({ block: 'nearest', inline: 'nearest' }); });
      }
    } else {
      const document = window.markdownVisionReader.getDocument();
      if (document?.documentStore) void window.markdownVisionReader.refreshCurrentDocumentStore(document.documentId);
      pagedRepageSequence += 1;
      pagedSelectionExpansionSequence += 1;
      parkedEditor = pagedEditor;
      pagedEditor = null;
      source.readOnly = false;
      source.value = '';
      shownWindow = latestPagedInput = null;
      sourceMaterialized = false;
      updateDirty();
    }
    if (!value && window.markdownVisionReader.isLargeDocumentRendering?.()) {
      pendingReaderRestore = readerPosition;
    } else if (!value) {
      pendingReaderRestore = null;
      restoreReaderSelectionInReader(readerPosition);
    }
    window.markdownVisionReader.updatePrintButton();
  }

  document.addEventListener('markdownvision:largedocumentbatch', (event) => {
    syncLargeReaderSectionIndex();
    if (active && waitingForVisualSection) {
      waitingForVisualSection = false;
      visualSectionIndex = null;
      visualScope = null;
      previewSource = null;
      updatePreview();
      if (!waitingForVisualSection) {
        window.markdownVisionReader.pauseLargeDocumentRendering(true);
        restoreReaderPosition(readerPosition);
      }
    }
    if (active || !pendingReaderRestore) return;
    const start = pendingReaderRestore.start?.sourceOffset;
    const end = pendingReaderRestore.end?.sourceOffset;
    if (!Number.isInteger(start) || !Number.isInteger(end) || Math.max(start, end) > event.detail.sourceEnd) return;
    const position = pendingReaderRestore;
    pendingReaderRestore = null;
    restoreReaderSelectionInReader(position);
  });
  document.addEventListener('markdownvision:largedocumentrendered', (event) => {
    syncLargeReaderSectionIndex();
    if (active && waitingForVisualSection) selectView('source', source);
    if (active || !pendingReaderRestore) return;
    const position = pendingReaderRestore;
    pendingReaderRestore = null;
    restoreReaderSelectionInReader(position);
  });
  document.addEventListener('markdownvision:largedocumentrenderfailed', () => {
    resetLargeReaderSectionIndex($('#markdownOutput'));
    pendingReaderRestore = null;
    if (active && waitingForVisualSection) selectView('source', source);
  });
  document.addEventListener('markdownvision:markdowncontextready', (event) => {
    if (active && pagedEditor?.store?.revision === event.detail?.revision
        && window.markdownVisionReader.getDocument()?.documentId === event.detail?.documentId) {
      // An edit elsewhere changed definitions that the preview uses.
      if (event.detail.complete !== false && panes.dataset.view !== 'source' && previewReferences
          && JSON.stringify(referencesForVisualSource(previewReferences.source)) !== previewReferences.json) {
        previewSource = null;
        updatePreview();
      }
      updateTools();
    }
  });

  function replaceSelection(transform, block = false, readSelection = true) {
    const currentText = source.value;
    const start = source.selectionStart;
    const end = source.selectionEnd;
    const direction = source.selectionDirection;
    const selected = block || !readSelection ? '' : currentText.slice(start, end);
    let from = start;
    let to = end;
    if (block) {
      from = currentText.lastIndexOf('\n', start - 1) + 1;
      const nextLine = currentText.indexOf('\n', end > start && currentText[end - 1] === '\n' ? end - 1 : end);
      to = nextLine < 0 ? currentText.length : nextLine;
    }
    const beforeText = currentText.slice(from, to);
    const changed = readSelection ? transform(block ? beforeText : selected) : transform();
    source.focus();
    if (changed.text === beforeText) {
      source.setSelectionRange(from + changed.start, from + changed.end, direction);
      updateCursor();
      return;
    }
    applySourceRangeEdit(from, to, changed.text, {
      start: from + changed.start,
      end: from + changed.end,
      direction,
    });
  }

  function applySourceRangeEdit(start, end, text, selection = null, inputType = 'insertText') {
    if (putBackEditorText()) return;
    const changed = source.value.slice(start, end) !== text;
    if (changed) source.setRangeText(text, start, end, 'preserve');
    if (selection) source.setSelectionRange(selection.start, selection.end, selection.direction || 'none');
    if (!changed) return;
    pagedInputHistoryGroup = null;
    pagedInputHistoryStart = null;
    source.dispatchEvent(new InputEvent('input', { bubbles: true, inputType, data: null }));
  }

  const sourceBlockFormats = {
    heading: /^(#{1,6})[ \t]+/,
    list: /^([ \t]*)[-+*][ \t]+(?!\[[ xX]\][ \t])/,
    ordered: /^([ \t]*)\d+[.)][ \t]+/,
    task: /^([ \t]*)[-+*][ \t]+\[[ xX]\][ \t]+/,
    quote: /^>[ \t]?/
  };
  const sourceMarkers = { bold: '**', italic: '*', strike: '~~', code: '\x60' };
  const pagedSafeInlineCommands = new Set(['bold', 'italic', 'strike']);
  const markerExpressions = {
    bold: /(?<![\\*])\*\*[^*\n]+\*\*(?!\*)|(?<![\\_])__[^_\n]+__(?!_)/g,
    italic: /(?<![\\*])\*[^*\n]+\*(?!\*)/g,
    strike: /(?<![\\~])~~[^~\n]+~~(?!~)/g,
    code: /(?<![\\\x60])\x60[^\x60\n]+\x60(?!\x60)/g
  };

  function nextHeadingLevel(levels) {
    const current = levels[0] || 0;
    return levels.every((level) => level === current) ? (current + 1) % 7 : 1;
  }

  function forEachBlockLine(text, callback) {
    let start = 0;
    let index = 0;
    while (start <= text.length) {
      const newline = text.indexOf('\n', start);
      const end = newline < 0 ? text.length : newline;
      callback(text.slice(start, end), index++, start, end, newline >= 0);
      if (newline < 0) break;
      start = newline + 1;
    }
  }

  function lineFormats() { return window.MarkdownVisionStreamingInlineFormat; }

  function formatLines(command, text, options) {
    return lineFormats().applyLines(lineFormats().lineProgram(command, options), text);
  }

  function sourceBlockToggle(command) {
    replaceSelection((text) => {
      const output = formatLines(command, text);
      return { text: output, start: 0, end: output.length };
    }, true);
  }

  function sourceInlineToggle(command) {
    const marker = sourceMarkers[command];
    const value = source.value;
    const selectionStart = source.selectionStart;
    const selectionEnd = source.selectionEnd;
    // These markers never span a newline. Include the boundary lines so a
    // selection that starts or ends inside a run can still toggle that run.
    const firstLine = selectionStart ? value.lastIndexOf('\n', selectionStart - 1) + 1 : 0;
    const followingNewline = value.indexOf('\n', selectionEnd);
    const lastLineEnd = followingNewline < 0 ? value.length : followingNewline;
    const isCaret = selectionStart === selectionEnd;
    const expression = markerExpressions[command];
    if (isCaret) {
      let matchingCaret = null;
      forEachInlineMarker(value, expression, firstLine, lastLineEnd, (match) => {
        if (match.index < selectionStart && match.index + match[0].length > selectionStart) {
          matchingCaret = { index: match.index, length: match[0].length };
          return false;
        }
        return true;
      });
      if (matchingCaret) {
        const after = matchingCaret.index + matchingCaret.length;
        source.setSelectionRange(after, after);
        updateCursor();
        return;
      }
    }
    if (isCaret && value.slice(selectionStart - marker.length, selectionStart + marker.length) === marker + marker) {
      source.setSelectionRange(selectionStart - marker.length, selectionStart + marker.length);
      replaceSelection(() => ({ text: '', start: 0, end: 0 }), false, false);
      return;
    }
    const from = selectionStart;
    const to = selectionEnd;
    let spanCount = 0;
    let start = from;
    let end = to;
    let precedingEnd = from;
    let hasNonWhitespaceGap = false;
    forEachInlineMarker(value, expression, firstLine, lastLineEnd, (match) => {
      const matchEnd = match.index + match[0].length;
      if (match.index >= to || matchEnd <= from) return true;
      if (!isBlankRange(value, precedingEnd, match.index)) hasNonWhitespaceGap = true;
      if (!spanCount) start = Math.min(from, match.index);
      spanCount += 1;
      precedingEnd = matchEnd;
      end = Math.max(to, matchEnd);
      return true;
    });
    if (spanCount && !isBlankRange(value, precedingEnd, end)) hasNonWhitespaceGap = true;
    const remove = spanCount > 0 && !hasNonWhitespaceGap;
    const writer = createChunkedTextWriter();
    let cursor = start;
    forEachInlineMarker(value, expression, firstLine, lastLineEnd, (match) => {
      const matchEnd = match.index + match[0].length;
      if (match.index >= to || matchEnd <= from) return true;
      writer.append(value.slice(cursor, match.index));
      writer.append(value.slice(match.index + marker.length, matchEnd - marker.length));
      cursor = matchEnd;
      return true;
    });
    writer.append(value.slice(cursor, end));
    const base = writer.finish();
    const changed = remove ? base : wrapInlineTextLines(base, command, marker);
    source.setSelectionRange(start, end, source.selectionDirection);
    replaceSelection(() => isCaret
      ? { text: marker + marker, start: marker.length, end: marker.length }
      : { text: changed, start: 0, end: changed.length }, false, false);
  }

  function forEachInlineMarker(text, expression, start, end, callback) {
    const scanner = new RegExp(expression.source, expression.flags);
    scanner.lastIndex = start;
    let match;
    while ((match = scanner.exec(text)) && match.index < end) {
      if (callback(match) === false) break;
    }
  }

  function createChunkedTextWriter() {
    const chunks = [];
    let parts = [];
    let length = 0;
    const flush = () => {
      if (!parts.length) return;
      chunks.push(parts.join(''));
      parts = [];
      length = 0;
    };
    return {
      append(text) {
        let offset = 0;
        while (offset < text.length) {
          const available = 64 * 1024 - length;
          const end = Math.min(text.length, offset + available);
          parts.push(offset === 0 && end === text.length ? text : text.slice(offset, end));
          length += end - offset;
          offset = end;
          if (length >= 64 * 1024) flush();
        }
      },
      finish() {
        flush();
        return chunks.join('');
      },
    };
  }

  function wrapInlineTextLines(text, command, marker) {
    const writer = createChunkedTextWriter();
    let start = 0;
    while (start <= text.length) {
      const newline = text.indexOf('\n', start);
      const hasNewline = newline >= 0;
      const end = hasNewline ? newline : text.length;
      let contentStart = start;
      while (contentStart < end && whitespaceCodeUnit.test(text[contentStart])) contentStart += 1;
      let contentEnd = end;
      while (contentEnd > contentStart && whitespaceCodeUnit.test(text[contentEnd - 1])) contentEnd -= 1;
      writer.append(text.slice(start, contentStart));
      if (contentEnd > contentStart) {
        const line = text.slice(contentStart, contentEnd);
        writer.append(command === 'code' ? inlineCodeMarkdown(line) : marker + line + marker);
      }
      writer.append(text.slice(contentEnd, end));
      if (hasNewline) writer.append('\n');
      if (!hasNewline) break;
      start = end + 1;
    }
    return writer.finish();
  }

  function readCodeFenceAt(text, start, end, opening = '') {
    const marker = text.charCodeAt(start);
    if (marker !== 96 && marker !== 126) return null;
    let runEnd = start;
    while (text.charCodeAt(runEnd) === marker) runEnd += 1;
    if (runEnd - start < 3) return null;
    return window.markdownVisionReader.readCodeFence(text.slice(start, end), opening);
  }

  function isBlankRange(text, start, end) {
    if (start < end && !whitespaceCodeUnit.test(text[start])) return false;
    for (let offset = start + 1; offset < end; offset += 1) {
      if (!whitespaceCodeUnit.test(text[offset])) return false;
    }
    return true;
  }

  function sourceFenceToggle() {
    const value = source.value;
    const caret = source.selectionStart === source.selectionEnd ? source.selectionStart : null;
    const selectionEnd = source.selectionEnd > source.selectionStart && value[source.selectionEnd - 1] === '\n'
      ? source.selectionEnd - 1 : source.selectionEnd;
    let rangeStart = source.selectionStart ? value.lastIndexOf('\n', source.selectionStart - 1) + 1 : 0;
    const nextNewline = value.indexOf('\n', selectionEnd);
    let rangeEnd = nextNewline < 0 ? value.length : nextNewline;
    let openFence = null;
    for (let offset = 0; offset <= value.length;) {
      const newline = value.indexOf('\n', offset);
      const lineEnd = newline < 0 ? value.length : newline;
      if (!openFence && offset > rangeEnd) break;
      const fence = readCodeFenceAt(value, offset, lineEnd, openFence?.delimiter);
      if (fence) {
        if (!openFence) openFence = { start: offset, delimiter: fence[1] };
        else {
          const closeEnd = offset + lineEnd - offset;
          if (closeEnd >= rangeStart) {
            rangeStart = Math.min(rangeStart, openFence.start);
            rangeEnd = Math.max(rangeEnd, closeEnd);
          }
          openFence = null;
        }
      }
      if (newline < 0) break;
      offset = newline + 1;
    }
    if (openFence && pagedEditor && pagedEditor.end < pagedEditor.length) {
      // The fence's other end is not loaded. Taking off or adding one end
      // alone would turn the text after it into code, or code into text.
      void formatStoredRange('codeblock');
      return;
    }
    if (openFence) {
      rangeStart = Math.min(rangeStart, openFence.start);
      rangeEnd = value.length;
    }

    const before = value.slice(rangeStart, rangeEnd);
    const program = lineFormats().lineProgram('codeblock', { readFence: window.markdownVisionReader.readCodeFence,
      followed: rangeEnd < value.length });
    const text = lineFormats().applyLines(program, before);
    source.setSelectionRange(rangeStart, rangeEnd, source.selectionDirection);
    const inserted = !program.removes && closedCodeBlock(text)?.closer;
    if (inserted) {
      const bodyStart = text.indexOf('\n') + 1;
      const bodyEnd = text.lastIndexOf('\n');
      const point = caret === null ? null : Math.min(bodyEnd, bodyStart + caret - rangeStart);
      replaceSelection(() => ({ text, start: point ?? bodyStart, end: point ?? bodyEnd }), false, false);
    } else replaceSelection(() => ({ text, start: 0, end: text.length }), false, false);
  }
  function parseTableColumnCount(value) {
    if (typeof value !== 'string') return null;
    const digitSets = ['0123456789', '٠١٢٣٤٥٦٧٨٩', '۰۱۲۳۴۵۶۷۸۹', '०१२३४५६७८९', '๐๑๒๓๔๕๖๗๘๙'];
    let digits = '';
    for (const character of value.trim().normalize('NFKC')) {
      const set = digitSets.find((candidate) => candidate.includes(character));
      if (!set) return null;
      digits += String(set.indexOf(character));
    }
    if (!digits) return null;
    const count = Number(digits);
    return Number.isInteger(count) && count >= 2 && count <= 8 ? count : null;
  }

  function isSupportedLinkDestination(value) {
    if (!value || /[\s()<>\\]/.test(value) || value.startsWith('//')) return false;
    if (/^(?:https?|ftp):\/\//i.test(value)) {
      try { return Boolean(new URL(value).hostname); } catch { return false; }
    }
    if (/^mailto:/i.test(value)) return /^mailto:[^@]+@[^@]+$/i.test(value);
    return !/^[a-z][a-z\d+.-]*:/i.test(value);
  }

  function hasBlankLineBefore(text, offset) {
    if (offset <= 0 || text.charCodeAt(offset - 1) !== 10) return false;
    let index = offset - 2;
    while (index >= 0 && (text.charCodeAt(index) === 32 || text.charCodeAt(index) === 9)) index -= 1;
    return index < 0 || text.charCodeAt(index) === 10;
  }

  function hasBlankLineAfter(text, offset) {
    if (offset >= text.length || text.charCodeAt(offset) !== 10) return false;
    let index = offset + 1;
    while (text.charCodeAt(index) === 32 || text.charCodeAt(index) === 9) index += 1;
    return index === text.length || text.charCodeAt(index) === 10;
  }

  function insertAlert(range = null) {
    const inSource = editingSurface === source;
    let start, end;
    if (inSource) {
      start = source.selectionStart === 0 ? 0 : source.value.lastIndexOf('\n', source.selectionStart - 1) + 1;
      const selectionEnd = source.selectionEnd > source.selectionStart && source.value[source.selectionEnd - 1] === '\n'
        ? source.selectionEnd - 1 : source.selectionEnd;
      const next = source.value.indexOf('\n', selectionEnd);
      end = next < 0 ? source.value.length : next;
    } else {
      const targets = range && visualTargets(range);
      const spans = targets?.map((node) => visualRanges.get(node.dataset.visualBlock));
      if (!spans?.length && !source.value && range?.collapsed) start = end = 0;
      else {
        if (!spans?.length || spans.some((span) => !span)) return;
        start = spans[0].start;
        end = spans.at(-1).end;
      }
    }
    const original = source.value.slice(start, end);
    const choices = [['NOTE', 'Note'], ['TIP', 'Tip'], ['IMPORTANT', 'Important'],
      ['WARNING', 'Warning'], ['CAUTION', 'Caution']];
    showVisualEdit('Insert alert', [], (_data, type) => {
      if (!choices.some(([value]) => value === type)) return 'Invalid destination';
      const prefix = start && !hasBlankLineBefore(source.value, start) ? '\n' : '';
      const suffix = end < source.value.length && !hasBlankLineAfter(source.value, end) ? '\n' : '';
      const text = formatLines('alert', original, { type, before: prefix, after: suffix });
      const caret = text.length - suffix.length;
      if (inSource) return { sourcePatch: [start, end, text, caret, caret] };
      return { applyVisual: () => {
        applyVisualPatch(start, end, text);
        const node = [...preview.children].find((child) => visualRanges.get(child.dataset.visualBlock)?.start === start + prefix.length);
        const field = node?.querySelector('.markdown-alert [data-editable-list-link]');
        if (field) {
          field.focus();
          const selection = window.getSelection(), selected = document.createRange();
          selected.selectNodeContents(field);
          selection.removeAllRanges();
          selection.addRange(selected);
        }
      } };
    }, [], choices);
  }

  function sourceLinkCommand() {
    const start = source.selectionStart;
    const end = source.selectionEnd;
    const matches = window.markdownVisionReader.readInlineAssets(source.value)
      .filter((asset) => asset.type === 'link' && (start === end
        ? start >= asset.start && start <= asset.end
        : asset.start < end && asset.end > start));
    const existing = matches.length === 1 ? matches[0] : null;
    const selected = source.value.slice(start, end);
    const label = existing?.label ?? (selected || interfaceText('link text'));
    const url = existing?.url ?? '';
    showVisualEdit('Link', [['label', 'Link text (Markdown)', label], ['url', 'Link URL', url]], (data, action) => {
      const text = data.label.trim();
      if (existing && action === removeLinkAction) {
        return { sourcePatch: [existing.start, existing.end, existing.label, 0, existing.label.length] };
      }
      if (!text || data.label.includes(']')) return 'Enter text without a closing bracket.';
      const destination = data.url.trim();
      if (!isSupportedLinkDestination(destination)) {
        return 'Invalid destination';
      }
      // Escaping label pipes is semantically neutral in ordinary Markdown
      // and keeps links inside GFM table cells from creating new columns.
      // Percent-encoding URL pipes is also the interoperable URI form.
      const linkLabel = data.label.replace(/(\\*)\|/g, (match, slashes) =>
        slashes.length % 2 ? match : slashes + '\\|');
      const linkDestination = destination.replace(/\|/g, '%7C');
      const markdown = '[' + linkLabel + '](' + linkDestination + ')';
      const from = existing?.start ?? start;
      const to = existing?.end ?? end;
      if (existing && markdown === source.value.slice(from, to)) return null;
      return { sourcePatch: [from, to, markdown, 1, linkLabel.length + 1] };
    }, existing ? [[removeLinkAction, 'Remove link']] : []);
  }

  // The items and blocks of plain text that a range takes in, and how much of
  // each: [node, start, end].
  function plainTexts(range) {
    if (regionOfRange(range) || directEditableTableCell(range)) return [];
    return selectedVisualBlocks(range).flatMap((block) => block.matches('ul,ol') ? [...block.children] : [block])
      .filter((node) => range.intersectsNode(node)).map((node) => [node,
        node.contains(range.startContainer) ? textOffset(node, range.startContainer, range.startOffset) : 0,
        node.contains(range.endContainer) ? textOffset(node, range.endContainer, range.endOffset) : node.textContent.length])
      .filter(([, start, end]) => end > start);
  }

  function visualLinkCommand(range) {
    const linkAt = (node) => (node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement)?.closest('a');
    const startLink = linkAt(range.startContainer);
    const endLink = linkAt(range.endContainer);
    const intersectingLinks = range.collapsed ? []
      : [...preview.querySelectorAll('a')].filter((link) => range.intersectsNode(link));
    const existing = startLink && (range.collapsed || startLink === endLink) ? startLink
      : intersectingLinks.length === 1 ? intersectingLinks[0] : null;
    const rangeElement = range.startContainer.nodeType === Node.ELEMENT_NODE
      ? range.startContainer : range.startContainer.parentElement;
    const dirtyBlock = existing?.closest('[data-visual-block]') || rangeElement?.closest('[data-visual-block]');
    const selected = range.toString();
    const label = existing?.textContent ?? (selected || interfaceText('link text'));
    const url = existing?.getAttribute('href') ?? '';
    const fields = [['label', 'Text', label], ['url', 'Link URL', url]];
    const focusLink = (link, selectText = false) => {
      preview.focus({ preventScroll: true });
      const selection = window.getSelection();
      const next = document.createRange();
      if (selectText) next.selectNodeContents(link);
      else {
        next.setStartAfter(link);
        next.collapse(true);
      }
      selection.removeAllRanges();
      selection.addRange(next);
    };
    const commitVisual = (apply) => {
      preview.focus({ preventScroll: true });
      apply();
      markVisualDomDirty(dirtyBlock);
      if (!syncVisualDraft()) return;
      updateTools();
    };
    showVisualEdit('Link', fields, (data, action) => {
      if (existing && action === removeLinkAction) {
        return { applyVisual: () => commitVisual(() => {
          const contents = [...existing.childNodes];
          const parent = existing.parentNode;
          const index = [...parent.childNodes].indexOf(existing);
          existing.replaceWith(...contents);
          const selection = window.getSelection();
          const next = document.createRange();
          if (contents.length) {
            next.setStartBefore(contents[0]);
            next.setEndAfter(contents.at(-1));
          } else next.setStart(parent, index);
          selection.removeAllRanges();
          selection.addRange(next);
        }) };
      }
      const text = data.label.trim();
      if (!text || data.label.includes(']')) return 'Enter text without a closing bracket.';
      const destination = data.url.trim();
      if (!isSupportedLinkDestination(destination)) {
        return 'Invalid destination';
      }
      return { applyVisual: () => commitVisual(() => {
        if (existing) {
          existing.setAttribute('href', destination);
          if (visualRegionField(existing)) existing.dataset.mvLink = '';
          if (existing.textContent !== data.label) existing.textContent = data.label;
          focusLink(existing, true);
          return;
        }
        const texts = selected === data.label ? plainTexts(range) : [];
        if (texts.length > 1) {
          let last;
          for (const [node, start, end] of texts) {
            const part = document.createRange();
            part.setStart(...pointAtTextOffset(node, start));
            part.setEnd(...pointAtTextOffset(node, end, true));
            const contents = part.extractContents();
            for (const nested of contents.querySelectorAll('a')) nested.replaceWith(...nested.childNodes);
            last = document.createElement('a');
            last.setAttribute('href', destination);
            last.append(contents);
            part.insertNode(last);
            markVisualDomDirty(last);
          }
          focusLink(last);
          return;
        }
        const link = document.createElement('a');
        link.setAttribute('href', destination);
        if (range.collapsed || selected !== data.label) {
          if (!range.collapsed) range.deleteContents();
          link.textContent = data.label;
        } else {
          const contents = range.extractContents();
          for (const nested of contents.querySelectorAll('a')) nested.replaceWith(...nested.childNodes);
          link.append(contents);
        }
        range.insertNode(link);
        if (visualRegionField(link)) link.dataset.mvLink = '';
        focusLink(link, true);
      }) };
    }, existing ? [[removeLinkAction, 'Remove link']] : []);
  }

  function escapeMediaAttribute(value) {
    return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function askForTable() {
    const columns = parseTableColumnCount(window.prompt(interfaceText('Number of columns (2–8)'), '3'));
    if (columns === null) return null;
    const heading = Array.from({ length: columns }, (_, index) => interfaceText('Header {number}', { number: index + 1 }, false));
    const row = Array.from({ length: columns }, () => interfaceText('Cell'));
    return `| ${heading.join(' | ')} |\n| ${heading.map(() => '---').join(' | ')} |\n| ${row.join(' | ')} |`;
  }

  function readVideoUrl(value) {
    let url;
    try { url = new URL(value); } catch { return null; }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    const host = url.hostname.replace(/^(?:www|m)\./, '');
    if (['youtube.com', 'youtu.be', 'youtube-nocookie.com'].includes(host)) {
      const id = host === 'youtu.be' ? url.pathname.slice(1)
        : url.pathname === '/watch' ? url.searchParams.get('v')
          : url.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]+)\/?$/)?.[1];
      if (!id || !/^[\w-]{11}$/.test(id) || url.port) return null;
      const timestamp = url.searchParams.get('start') ?? url.searchParams.get('t') ?? url.hash.slice(1).replace(/^t=/, '');
      const duration = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i.exec(timestamp);
      const seconds = /^\d+$/.test(timestamp) ? Number(timestamp)
        : duration ? Number(duration[1] || 0) * 3600 + Number(duration[2] || 0) * 60 + Number(duration[3] || 0) : 0;
      const start = Number.isSafeInteger(seconds) && seconds > 0 ? seconds : 0;
      return {
        embed: `https://www.youtube-nocookie.com/embed/${id}${start ? `?start=${start}` : ''}`,
        watch: `https://www.youtube.com/watch?v=${id}${start ? `&t=${start}s` : ''}`
      };
    }
    return /\.(?:mp4|webm|ogv)$/i.test(url.pathname) ? { direct: url.href } : null;
  }

  function askForVideo() {
    const url = window.prompt(interfaceText('Video URL'), 'https://');
    if (url === null) return null;
    const media = readVideoUrl(url.trim());
    if (!media) window.alert(interfaceText('Invalid video URL.'));
    return media;
  }

  const videoMarkup = (media) => media.embed
    ? `<iframe src="${media.embed}"></iframe>\n\n[${interfaceText('Watch on YouTube')}](${media.watch})`
    : `<video controls src="${escapeMediaAttribute(media.direct)}"></video>`;

  function insertVideo(range) {
    const media = askForVideo();
    if (!media) return;
    if (!range) {
      const text = '\n\n' + videoMarkup(media) + '\n\n';
      replaceSelection(() => ({ text, start: text.length, end: text.length }), false, false);
      return;
    }
    const player = document.createElement(media.embed ? 'iframe' : 'video');
    if (media.embed) {
      player.className = 'youtube-embed';
      player.title = interfaceText('Watch on YouTube');
      player.referrerPolicy = 'strict-origin-when-cross-origin';
      player.allow = 'encrypted-media; picture-in-picture';
      player.allowFullscreen = true;
    } else {
      player.controls = true;
      player.preload = 'metadata';
    }
    player.src = media.embed ?? media.direct;
    const fragment = document.createDocumentFragment();
    fragment.append(document.createElement('br'), player);
    if (media.watch) {
      const link = document.createElement('a');
      link.href = media.watch;
      link.textContent = interfaceText('Watch on YouTube');
      link.dataset.mvLink = '';
      fragment.append(document.createElement('br'), link);
    }
    fragment.append(document.createElement('br'));
    const end = fragment.lastChild;
    range.deleteContents();
    range.insertNode(fragment);
    window.getSelection().collapse(end.parentNode, [...end.parentNode.childNodes].indexOf(end) + 1);
  }

  function sourceHtmlMark(open, close) {
    // Text selected inside its own mark takes the mark off, not a second one.
    const { value, selectionStart, selectionEnd, selectionDirection } = source;
    if (selectionStart < selectionEnd && selectionStart >= open.length
        && value.slice(selectionStart - open.length, selectionStart) === open
        && value.slice(selectionEnd, selectionEnd + close.length) === close
        && !value.slice(selectionStart, selectionEnd).includes(close)) {
      source.setSelectionRange(selectionStart - open.length, selectionEnd + close.length, selectionDirection);
    }
    replaceSelection((selected) => {
      const command = Object.keys(lineFormats().htmlMarks).find((name) => lineFormats().htmlMarks[name][0] === open);
      const text = formatLines(command, selected);
      return selected ? { text, start: 0, end: text.length }
        : { text: open + close, start: open.length, end: open.length };
    });
  }

  const commands = {
    superscript: () => sourceHtmlMark('<sup>', '</sup>'),
    subscript: () => sourceHtmlMark('<sub>', '</sub>'),
    underline: () => sourceHtmlMark('<ins>', '</ins>'),
    highlight: () => sourceHtmlMark('<mark>', '</mark>'),
    spoiler: () => sourceHtmlMark('<span class="markdown-spoiler">', '</span>'),
    divider: () => {
      const lineEnd = source.value.indexOf('\n', source.selectionEnd);
      const insertAt = lineEnd < 0 ? source.value.length : lineEnd;
      source.setSelectionRange(insertAt, insertAt);
      const text = (insertAt ? '\n\n' : '') + '---\n\n';
      replaceSelection(() => ({ text, start: text.length, end: text.length }), false, false);
    },
    video: () => insertVideo(),
    table: () => {
      const value = askForTable();
      if (value === null) return;
      const end = source.selectionEnd;
      const lineEnd = source.value.indexOf('\n', end);
      const insertAt = lineEnd < 0 ? source.value.length : lineEnd;
      source.setSelectionRange(insertAt, insertAt);
      const prefix = insertAt ? '\n\n' : '';
      const suffix = insertAt < source.value.length ? '\n' : '';
      replaceSelection(() => ({ text: prefix + value + suffix, start: prefix.length + 2, end: value.indexOf(' |', 2) + prefix.length }), false, false);
    },
    link: sourceLinkCommand
  };

  const visualCommands = {
    bold: ['bold'], italic: ['italic'], strike: ['strikeThrough'],
    divider: ['insertHorizontalRule'],
    list: ['insertUnorderedList'], ordered: ['insertOrderedList'],
  };
  const visualBlocksByCommand = { heading: 'h1,h2,h3,h4,h5,h6', quote: 'blockquote', codeblock: 'pre' };
  const visualMarks = { bold: 'b,strong', italic: 'i,em', strike: 's,del,strike', code: 'code', link: 'a',
    superscript: 'sup:not(.footnote-ref)', subscript: 'sub', underline: 'ins,u', highlight: 'mark', spoiler: 'span.markdown-spoiler' };
  const visualListTypes = { list: 'ul', ordered: 'ol' };
  const removeLinkAction = 'remove';

  function tableCellAt(node) {
    const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    return element?.closest('td,th');
  }

  function tableFormatCell(range) {
    if (!range || range.collapsed) return null;
    const cell = tableCellAt(range.startContainer);
    return cell?.hasAttribute('data-direct-table-cell') && cell === tableCellAt(range.endContainer) ? cell : null;
  }

  function tableSelectionContainsCode(range, cell) {
    return Boolean(range && cell && [...cell.querySelectorAll('code')].some((node) => range.intersectsNode(node)));
  }

  function directEditableTableCell(range) {
    const cell = range && tableCellAt(range.startContainer);
    return cell?.hasAttribute('data-direct-table-cell') && cell === tableCellAt(range.endContainer) ? cell : null;
  }

  function visualRange() {
    const range = currentVisualRange();
    if (tableFormatCell(range) || directEditableTableCell(range)) return range;
    return protectedEditTarget(null, range) ? null : range;
  }

  function markVisualDomDirty(target) {
    visualDomDirty = true;
    let blocks = [];
    if (target?.startContainer && target?.endContainer) {
      blocks = selectedVisualBlocks(target);
      if (!blocks.length) target = target.startContainer;
    }
    if (!blocks.length) {
      const element = target?.nodeType === Node.ELEMENT_NODE ? target : target?.parentElement;
      const block = element?.closest('[data-visual-block]');
      if (block) blocks = [block];
    }
    if (blocks.length) {
      for (const block of blocks) visualDirtyBlocks.add(block.dataset.visualBlock);
    } else {
      for (const id of visualBlocks.keys()) visualDirtyBlocks.add(id);
    }
  }

  // The preview's blocks that a range touches. Range.intersectsNode counts a
  // node's siblings, so asking it of every block took seconds in a document of
  // a few thousand, each time the selection changed.
  function selectedVisualBlocks(range, root = preview) {
    const blockOf = (node) => {
      while (node && node.parentNode !== root) node = node.parentNode;
      return node;
    };
    const first = range.startContainer === root ? root.childNodes[range.startOffset] : blockOf(range.startContainer);
    const last = range.endContainer === root ? root.childNodes[range.endOffset - 1] : blockOf(range.endContainer);
    const blocks = [];
    if (!first || !last || first.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_PRECEDING) return blocks;
    for (let node = first; node; node = node === last ? null : node.nextSibling) {
      if (node.nodeType === Node.ELEMENT_NODE) blocks.push(node);
    }
    return blocks;
  }

  // What the toolbar's buttons all ask about the selection, kept while they are
  // brought up to date: nothing in the preview changes meanwhile.
  let toolbarSelection = null;

  // The text in a range that lies in root, from its start to its end.
  function visualRuns(range, root = preview) {
    const shared = toolbarSelection?.range === range && root === preview ? toolbarSelection : null;
    if (shared?.runs) return shared.runs;
    const runs = [];
    const after = (node) => {
      while (node && node !== root && !node.nextSibling) node = node.parentNode;
      return node && node !== root ? node.nextSibling : null;
    };
    const boundary = (container, offset) => container.nodeType === Node.TEXT_NODE ? container
      : container.childNodes[offset] || (container.hasChildNodes() || container === root ? after(container.lastChild || container) : after(container));
    const stop = range.endContainer.nodeType === Node.TEXT_NODE ? after(range.endContainer)
      : boundary(range.endContainer, range.endOffset);
    for (let node = boundary(range.startContainer, range.startOffset); node && node !== stop;
      node = node.firstChild || after(node)) {
      if (node.nodeType !== Node.TEXT_NODE) continue;
      const start = node === range.startContainer ? range.startOffset : 0;
      const end = node === range.endContainer ? range.endOffset : node.length;
      if (end > start) runs.push({ node, start, end });
    }
    if (shared) shared.runs = runs;
    return runs;
  }

  function visualTargets(range) {
    if (!range) return [];
    const shared = toolbarSelection?.range === range ? toolbarSelection : null;
    if (shared) return shared.targets ||= findVisualTargets(range);
    return findVisualTargets(range);
  }

  function findVisualTargets(range) {
    const blocks = selectedVisualBlocks(range);
    if (range.collapsed) return blocks;
    const withText = new Set();
    for (let { node } of visualRuns(range)) {
      while (node.parentNode !== preview) node = node.parentNode;
      withText.add(node);
    }
    return blocks.filter((node) => withText.has(node) || !node.textContent);
  }

  function visualFormatState(command, range) {
    if (!range) return false;
    if (range.collapsed && visualTypingMarks?.node === range.startContainer
        && visualTypingMarks.offset === range.startOffset && visualTypingMarks.marks.has(command)) {
      return visualTypingMarks.marks.get(command);
    }
    const field = regionOfRange(range);
    if (field && regionBlockCommands.has(command)) return regionBlockState(command, field);
    if (command === 'task') return visualTaskState(range);
    const blockSelector = visualBlocksByCommand[command];
    if (blockSelector) {
      const blocks = visualTargets(range);
      return !!blocks.length && blocks.every((block) => block.matches(blockSelector));
    }
    const selector = visualMarks[command] || visualListTypes[command];
    if (!selector) return false;
    const inside = (node) => (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement).closest(selector);
    if (range.collapsed) return Boolean(inside(range.startContainer));
    const runs = visualRuns(range).filter(({ node, start, end }) => node.data.slice(start, end).trim());
    return !!runs.length && runs.every(({ node }) => inside(node));
  }

  function pointAtTextOffset(root, offset, preferEnd = false) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let last = null;
    while (walker.nextNode()) {
      last = walker.currentNode;
      if (offset < last.length || (preferEnd && offset === last.length)) return [last, offset];
      offset -= last.length;
    }
    return last ? [last, last.length] : [root, 0];
  }

  function textOffset(root, container, offset) {
    const range = document.createRange();
    range.selectNodeContents(root);
    range.setEnd(container, offset);
    return range.toString().length;
  }

  function selectTextOffsets(root, start, end, backward) {
    const first = pointAtTextOffset(root, start);
    const last = start === end ? first : pointAtTextOffset(root, end, true);
    window.getSelection().setBaseAndExtent(...(backward ? [...last, ...first] : [...first, ...last]));
  }

  function visualSnapshot(html = snapshotVisualHtml()) {
    const selection = window.getSelection();
    const point = (node, offset) => preview.contains(node) ? textOffset(preview, node, offset) : 0;
    const field = document.activeElement.closest('.visual-code-editor');
    const cell = tableCellAt(selection.anchorNode);
    const text = regionOfRange(currentVisualRange());
    const value = source.value;
    return {
      html,
      regions: visualRegionList,
      inlineNotes: visualInlineNotes,
      textEnvironment: visualTextEnvironment,
      regionSelection: text ? {
        id: text.dataset.mvText,
        anchor: textOffset(text, selection.anchorNode, selection.anchorOffset),
        focus: textOffset(text, selection.focusNode, selection.focusOffset)
      } : null,
      markdown: visualScope ? value.slice(visualScope.start, visualScope.end) : value,
      scope: visualScope ? { ...visualScope } : null,
      scrollTop: preview.scrollTop,
      scrollLeft: preview.scrollLeft,
      imageBase,
      blocks: visualBlocks,
      ranges: visualRanges,
      origins: visualCodeOrigins,
      baseline: visualBaseline,
      codeSelection: field ? {
        id: field.closest('[data-visual-block]').dataset.visualBlock,
        start: field.selectionStart, end: field.selectionEnd, direction: field.selectionDirection,
        top: field.scrollTop, left: field.scrollLeft
      } : null,
      cellSelection: cell?.hasAttribute('data-direct-table-cell') && cell === tableCellAt(selection.focusNode) ? {
        block: cell.closest('[data-visual-block]').dataset.visualBlock,
        index: cell.dataset.directTableCell,
        anchor: textOffset(cell, selection.anchorNode, selection.anchorOffset),
        focus: textOffset(cell, selection.focusNode, selection.focusOffset)
      } : null,
      anchor: point(selection.anchorNode, selection.anchorOffset),
      focus: point(selection.focusNode, selection.focusOffset)
    };
  }

  function rebaseSnapshotImages(root, sourceImageBase) {
    for (const image of root.querySelectorAll('img')) {
      const path = window.markdownVisionReader.imageMarkdownUrl(image.getAttribute('src'), sourceImageBase);
      image.setAttribute('src', window.markdownVisionReader.resolveImage(path));
    }
  }

  function rebaseSnapshotHtml(html, sourceImageBase) {
    const template = document.createElement('template');
    template.innerHTML = html || '';
    rebaseSnapshotImages(template.content, sourceImageBase);
    return template.innerHTML;
  }

  function restoreVisualSnapshot(snapshot) {
    preview.innerHTML = rebaseSnapshotHtml(snapshot.html, snapshot.imageBase);
    const markdown = replaceVisualSource(snapshot.markdown);
    resizeVisualScope(markdown);
    const stored = source.value === markdown;
    source.value = markdown;
    previewSource = source.value;
    previewWindow = shownWindow;
    // What was undone here may be in the document already.
    if (!stored && pagedEditor) storeVisualEdit(source.selectionStart, source.selectionEnd);
    visualScope = snapshot.scope ? { ...snapshot.scope } : null;
    const nodes = new Map([...preview.children].map((node) => [node.dataset.visualBlock, node]));
    visualBlocks = new Map([...snapshot.blocks].flatMap(([id, block]) => {
      const node = nodes.get(id);
      return node ? [[id, { ...block, html: rebaseSnapshotHtml(block.html, snapshot.imageBase), node }]] : [];
    }));
    visualRanges = snapshot.ranges;
    visualRegionList = snapshot.regions;
    visualInlineNotes = snapshot.inlineNotes;
    visualTextEnvironment = snapshot.textEnvironment;
    visualHostsJoined = false;
    visualCodeOrigins = new Map([...snapshot.origins].map(([id, origin]) => {
      const block = origin.block.cloneNode(true);
      rebaseSnapshotImages(block, snapshot.imageBase);
      return [id, { ...origin, block }];
    }));
    visualBaseline = { ...snapshot.baseline, html: rebaseSnapshotHtml(snapshot.baseline.html, snapshot.imageBase) };
    lastVisualHtml = snapshot.html;
    visualDirtyBlocks.clear();
    visualDomDirty = visualBaseline.html !== lastVisualHtml;
    restoreCodeEditors();
    const caret = snapshot.codeSelection;
    const field = caret && preview.querySelector('[data-visual-block="' + caret.id + '"] .visual-code-editor');
    if (field) {
      field.focus({ preventScroll: true });
      field.setSelectionRange(caret.start, caret.end, caret.direction);
      field.scrollTop = caret.top;
      field.scrollLeft = caret.left;
    } else if (snapshot.regionSelection) {
      const { id, anchor, focus } = snapshot.regionSelection;
      const text = preview.querySelector('[data-mv-text="' + id + '"]');
      if (text) {
        text.focus({ preventScroll: true });
        if (text.textContent) selectTextOffsets(text, Math.min(anchor, focus), Math.max(anchor, focus), anchor > focus);
        else window.getSelection().collapse(text, 0);
      }
    } else if (snapshot.cellSelection) {
      const { block, index, anchor, focus } = snapshot.cellSelection;
      const cell = preview.querySelector(`[data-visual-block="${block}"] [data-direct-table-cell="${index}"]`);
      if (cell) {
        cell.focus({ preventScroll: true });
        selectTextOffsets(cell, Math.min(anchor, focus), Math.max(anchor, focus), anchor > focus);
      }
    } else {
      preview.focus({ preventScroll: true });
      selectTextOffsets(preview, Math.min(snapshot.anchor, snapshot.focus), Math.max(snapshot.anchor, snapshot.focus),
        snapshot.anchor > snapshot.focus);
    }
    preview.scrollTop = snapshot.scrollTop;
    preview.scrollLeft = snapshot.scrollLeft;
  }

  function restoreCodeEditors() {
    selectJsonField(null);
    for (const field of preview.querySelectorAll('.visual-code-editor')) {
      const span = displayedBlock(field);
      if (!span) continue;
      field.value = closedCodeBlock(span.text)?.body ?? '';
      field.classList.remove('code-composing');
      resizeCodeEditor(field);
      if (field.matches('[data-json]')) {
        createJsonTools(field, field.closest('pre'));
        showJsonResult(field);
      }
    }
  }

  function replaceVisualSelection(range, transform, root = preview) {
    const start = textOffset(root, range.startContainer, range.startOffset);
    const end = textOffset(root, range.endContainer, range.endOffset);
    const backward = window.getSelection().anchorNode === range.endContainer
      && window.getSelection().anchorOffset === range.endOffset;
    const draft = root.cloneNode(true);
    transform(draft, start, end);
    if (draft.innerHTML === root.innerHTML) return;
    root.replaceChildren(...draft.childNodes);
    markVisualDomDirty(range);
    if (root === preview) restoreCodeEditors();
    selectTextOffsets(root, start, end, backward);
  }

  function toggleVisualMark(command, range, root = preview, typing = false) {
    if (command === 'link') return;
    const selector = visualMarks[command];
    const remove = visualFormatState(command, range);
    if (range.collapsed && !remove) return;
    const caretContainer = range.startContainer.nodeType === Node.ELEMENT_NODE
      ? range.startContainer : range.startContainer.parentElement;
    const caretMark = range.collapsed && caretContainer.closest(selector);
    const caretStart = caretMark ? textOffset(root, caretMark, 0) : null;
    const caretEnd = caretMark ? caretStart + caretMark.textContent.length : null;
    replaceVisualSelection(range, (draft, start, end) => {
      const selected = document.createRange();
      selected.setStart(...pointAtTextOffset(draft, caretStart ?? start));
      selected.setEnd(...pointAtTextOffset(draft, caretEnd ?? end, true));
      if (remove) {
        for (const mark of [...draft.querySelectorAll(selector)]) {
          if (!mark.isConnected && !draft.contains(mark)) continue;
          if (mark.closest('pre')) continue;
          const offset = textOffset(draft, mark, 0);
          const from = Math.max(0, (caretStart ?? start) - offset);
          const to = Math.min(mark.textContent.length, (caretEnd ?? end) - offset);
          if (from >= to) continue;
          const split = (left, right) => {
            const clone = mark.cloneNode(true);
            const tail = document.createRange();
            tail.selectNodeContents(clone);
            tail.setStart(...pointAtTextOffset(clone, right, true));
            tail.deleteContents();
            const head = document.createRange();
            head.selectNodeContents(clone);
            head.setEnd(...pointAtTextOffset(clone, left));
            head.deleteContents();
            return [...clone.childNodes];
          };
          const before = mark.cloneNode(false);
          const after = mark.cloneNode(false);
          const middle = split(from, to);
          if (from) before.append(...split(0, from));
          if (to < mark.textContent.length) after.append(...split(to, mark.textContent.length));
          mark.replaceWith(...(from ? [before] : []), ...middle, ...(after.hasChildNodes() ? [after] : []));
        }
      } else {
        for (const { node, start: at, end: until } of visualRuns(selected, draft).reverse()) {
          if (node.parentElement.closest(selector + ',pre') || (!typing && !node.data.slice(at, until).trim())) continue;
          const part = node.splitText(at);
          part.splitText(until - at);
          const mark = document.createElement(({ bold: 'strong', italic: 'em', strike: 'del', code: 'code',
            superscript: 'sup', subscript: 'sub', underline: 'ins', highlight: 'mark', spoiler: 'span' })[command]);
          if (command === 'spoiler') mark.className = 'markdown-spoiler';
          part.replaceWith(mark);
          mark.append(part);
        }
        draft.normalize();
        for (const mark of [...draft.querySelectorAll(selector)]) {
          while (mark.nextSibling?.nodeType === Node.ELEMENT_NODE
            && mark.nextSibling.matches(selector)
            && mark.getAttribute('href') === mark.nextSibling.getAttribute('href')) {
            const next = mark.nextSibling;
            mark.append(...next.childNodes);
            next.remove();
          }
        }
      }
    }, root);
  }

  function toggleVisualTypingMark(command, range) {
    const enabled = visualFormatState(command, range);
    if (visualTypingMarks?.node !== range.startContainer || visualTypingMarks.offset !== range.startOffset) {
      visualTypingMarks = { node: range.startContainer, offset: range.startOffset, marks: new Map() };
    }
    visualTypingMarks.marks.set(command, !enabled);
    updateTools();
  }

  function insertWithVisualTypingMarks(event, range) {
    if (!visualTypingMarks) return false;
    if (!range?.collapsed || visualTypingMarks.node !== range.startContainer
        || visualTypingMarks.offset !== range.startOffset) {
      visualTypingMarks = null;
      return false;
    }
    if (!event.cancelable || event.inputType !== 'insertText' || event.isComposing || !event.data) return false;
    event.preventDefault();
    const { marks } = visualTypingMarks;
    visualTypingMarks = null;
    const text = document.createTextNode(event.data);
    range.insertNode(text);
    markVisualDomDirty(text);
    const selection = window.getSelection();
    selection.setBaseAndExtent(text, 0, text, text.length);
    for (const [command, enabled] of marks) {
      const inserted = currentVisualRange();
      if (visualFormatState(command, inserted) !== enabled) toggleVisualMark(command, inserted, regionOfRange(inserted) || preview, true);
    }
    selection.collapseToEnd();
    visualTypingMarks = { node: selection.anchorNode, offset: selection.anchorOffset, marks };
    syncVisualDraft();
    updateTools();
    scheduleCounterpart();
    return true;
  }

  function toggleVisualBlock(command, range) {
    const targets = visualTargets(range);
    const selector = visualBlocksByCommand[command];
    const allowed = command === 'heading' ? 'p,div,' + selector : 'p,div,h1,h2,h3,h4,h5,h6,pre,blockquote';
    const blocks = targets.filter((node) => node.matches(allowed));
    if (command === 'heading') {
      const level = nextHeadingLevel(blocks.map((block) => Number(block.localName.match(/^h([1-6])$/)?.[1] || 0)));
      const tag = level ? 'h' + level : 'p';
      if (targets.length === 0) {
        document.execCommand('formatBlock', false, tag);
      } else if (blocks.length) {
        replaceVisualBlocks(range, blocks, (block) => {
          const replacement = document.createElement(tag);
          replacement.append(...block.childNodes);
          return replacement;
        });
      }
      return;
    }
    if (!blocks.length) {
      if (command === 'quote') document.execCommand('formatBlock', false, 'blockquote');
      return;
    }
    if (command === 'codeblock') {
      toggleVisualCodeBlocks(range, blocks);
      return;
    }
    const remove = blocks.every((node) => node.matches(selector));
    if (remove) {
      document.execCommand('outdent');
      return;
    }
    replaceVisualBlocks(range, blocks, (block) => {
      if (block.matches(selector)) return block;
      const replacement = document.createElement('blockquote');
      if (block.matches('pre')) {
        for (const [index, line] of block.textContent.split('\n').entries()) {
          if (index) replacement.append(document.createElement('br'));
          replacement.append(line);
        }
      } else replacement.append(...block.childNodes);
      return replacement;
    });
  }

  function exitVisualCodeBlock(event) {
    if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.altKey
        || event.shiftKey || event.isComposing) return false;
    const anchor = currentVisualRange()?.startContainer;
    const element = anchor?.nodeType === Node.ELEMENT_NODE ? anchor : anchor?.parentElement;
    const pre = event.target.closest('pre') || element?.closest('pre');
    if (!pre || !preview.contains(pre)) return false;
    const block = pre.closest('.visual-protected-block') || pre;
    if (block.parentElement !== preview) return false;
    let next = block.nextElementSibling;
    if (!next?.matches('p') || next.textContent.trim() || next.querySelector('img,video,iframe')) {
      next = document.createElement('p');
      next.append(document.createElement('br'));
      block.after(next);
    }
    preview.focus();
    window.getSelection().collapse(next, 0);
    updateTools();
    return true;
  }

  function unwrapVisualCodeField(field) {
    const span = displayedBlock(field);
    if (!span || !closedCodeBlock(span.text)) return;
    const caret = field.selectionStart;
    if (caret === field.selectionEnd && (caret === 0 || field.value[caret - 1] === '\n')) {
      const before = field.value.slice(0, caret).replace(/\n$/, '');
      const after = field.value.slice(caret);
      if (before) {
        const replacement = fenceCode(before) + '\n\n' + (after ? after : '');
        applyVisualPatch(span.start, span.end, replacement);
        let next = [...preview.children].find((node) => {
          const mapped = visualRanges.get(node.dataset.visualBlock);
          return mapped && mapped.start >= span.start + fenceCode(before).length;
        });
        if (!next || !next.isContentEditable) {
          const codeBlock = [...preview.children].find((node) => {
            const mapped = visualRanges.get(node.dataset.visualBlock);
            return mapped && mapped.start === span.start;
          });
          next = document.createElement('p');
          next.dataset.codeExitPlaceholder = '';
          next.append(document.createTextNode('\u200b'));
          codeBlock?.after(next);
        }
        if (next?.isContentEditable) {
          const point = next.hasAttribute('data-code-exit-placeholder') ? [next.firstChild, 1] : [next, 0];
          window.getSelection().collapse(...point);
        }
        return;
      }
    }
    const container = document.createElement('div');
    const paragraph = document.createElement('p');
    paragraph.dataset.unfenced = '';
    paragraph.append(...field.value.split('\n').flatMap((line, index) =>
      index ? [document.createElement('br'), line] : [line]));
    container.append(paragraph);
    applyVisualPatch(span.start, span.end, visualMarkdown(container, true));
    const target = [...visualRanges].find(([, mapped]) => mapped.start === span.start);
    const rebuilt = target && preview.querySelector('[data-visual-block="' + target[0] + '"]');
    if (rebuilt?.isContentEditable) window.getSelection().collapse(rebuilt, 0);
    updateTools();
  }

  function toggleVisualCodeBlocks(range, blocks) {
    const remove = blocks.every((block) => block.matches('pre'));
    const selection = window.getSelection();
    const collapsed = range.collapsed;
    const backward = selection.anchorNode === range.endContainer && selection.anchorOffset === range.endOffset;
    let caret = collapsed && blocks[0].contains(range.startContainer)
      ? textOffset(blocks[0], range.startContainer, range.startOffset) : 0;
    if (remove && collapsed && blocks[0].contains(range.startContainer)) {
      const preceding = document.createRange();
      preceding.selectNodeContents(blocks[0]);
      preceding.setEnd(range.startContainer, range.startOffset);
      const fragment = preceding.cloneContents();
      fragment.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
      caret = fragment.textContent.length;
    }
    if (remove && collapsed && blocks.length === 1) {
      const text = visualCodeText(blocks[0]);
      const element = range.startContainer;
      const afterBreak = element.nodeType === Node.ELEMENT_NODE && range.startOffset > 0
        && element.childNodes[range.startOffset - 1]?.nodeName === 'BR';
      if (caret > 0 && (text[caret - 1] === '\n' || afterBreak)) {
        const before = text.slice(0, Math.min(text.length, caret - 1));
        const after = text.slice(caret).replace(/^\n$/, '');
        if (before) {
          blocks[0].querySelector('code').textContent = before;
          const paragraph = document.createElement('p');
          if (!after) paragraph.dataset.codeExitPlaceholder = '';
          paragraph.append(document.createTextNode(after || '\u200b'));
          blocks[0].after(paragraph);
          selection.collapse(paragraph.firstChild, after ? 0 : 1);
          return;
        }
      }
    }
    const splitBlocks = new Map();
    const replacements = blocks.map((block) => {
      if (remove) {
        const text = visualCodeText(block);
        const origin = visualCodeOrigins.get(block.dataset.codeOrigin);
        if (origin?.text === text) return origin.block.cloneNode(true);
        const paragraph = document.createElement('p');
        paragraph.dataset.unfenced = '';
        paragraph.textContent = text;
        return paragraph;
      }
      if (block.matches('pre')) return block;
      if (!collapsed && block.matches('p,div,h1,h2,h3,h4,h5,h6')) {
        const selected = document.createRange();
        selected.selectNodeContents(block);
        if (block.contains(range.startContainer)) selected.setStart(range.startContainer, range.startOffset);
        if (block.contains(range.endContainer)) selected.setEnd(range.endContainer, range.endOffset);
        const side = (before) => {
          const part = document.createRange();
          part.selectNodeContents(block);
          if (before) part.setEnd(selected.startContainer, selected.startOffset);
          else part.setStart(selected.endContainer, selected.endOffset);
          const remaining = block.cloneNode(false);
          delete remaining.dataset.visualBlock;
          remaining.append(part.cloneContents());
          return remaining.textContent.trim() || remaining.querySelector('img,video,iframe') ? remaining : null;
        };
        const before = side(true);
        const after = side(false);
        if (before || after) {
          const content = document.createElement('div');
          content.append(selected.cloneContents());
          content.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
          const text = content.textContent;
          if (!text.trim()) return block;
          const code = document.createElement('code');
          code.textContent = text;
          const pre = document.createElement('pre');
          pre.append(code);
          splitBlocks.set(block, [before, pre, after].filter(Boolean));
          return pre;
        }
      }
      const originalBlock = visualBlocks.get(block.dataset.visualBlock);
      let text = originalBlock?.source;
      if (!originalBlock || block.outerHTML !== originalBlock.html) {
        text = '';
        if (block.childNodes.length !== 1 || block.firstChild.nodeName !== 'BR') {
          const container = document.createElement('div');
          container.append(block.cloneNode(true));
          text = visualMarkdown(container, true);
        }
      }
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      code.textContent = text;
      pre.append(code);
      pre.dataset.codeOrigin = String(nextCodeOrigin++);
      visualCodeOrigins.set(pre.dataset.codeOrigin, { block: block.cloneNode(true), text });
      return pre;
    });
    blocks.forEach((block, index) => {
      const parts = splitBlocks.get(block) || [replacements[index]];
      if (block.dataset.visualBlock) parts[0].dataset.visualBlock = block.dataset.visualBlock;
      block.replaceWith(...parts);
    });
    const first = replacements[0];
    const last = replacements.at(-1);
    if (collapsed) {
      selection.collapse(...pointAtTextOffset(first, caret));
    } else {
      const start = [first, 0];
      const end = [last, last.childNodes.length];
      selection.setBaseAndExtent(...(backward ? [...end, ...start] : [...start, ...end]));
    }
  }

  function replaceVisualBlocks(range, blocks, transform) {
    const children = [...preview.children];
    const indices = blocks.map((block) => children.indexOf(block));
    replaceVisualSelection(range, (draft) => {
      const copies = [...draft.children];
      for (const index of indices) {
        const current = copies[index];
        const replacement = transform(current);
        if (current.dataset.visualBlock) replacement.dataset.visualBlock = current.dataset.visualBlock;
        current.replaceWith(replacement);
      }
    });
  }

  function toggleVisualList(command, range) {
    const tag = visualListTypes[command];
    const targets = visualTargets(range).filter((node) => node.matches('p,div,h1,h2,h3,h4,h5,h6,ul,ol'));
    if (!targets.length) {
      document.execCommand(visualCommands[command][0]);
      return;
    }
    if (targets.every((node) => node.matches(tag))) {
      document.execCommand(visualCommands[command][0]);
      return;
    }
    const runs = visualRuns(range);
    const children = [...preview.children];
    const selectedItems = new Map(targets.map((node) => [children.indexOf(node), new Set(
      [...node.children].flatMap((item, index) => item.matches('li') &&
        (range.collapsed ? item.contains(range.startContainer) : runs.some((run) => item.contains(run.node)))
        ? [index] : [])
    )]));
    replaceVisualSelection(range, (draft) => {
      const blocks = [...draft.children];
      for (const [index, selected] of selectedItems) {
        const block = blocks[index];
        if (block.matches('ul,ol')) {
          if (block.matches(tag) || !selected.size) continue;
          const replacement = document.createDocumentFragment();
          let group = null;
          for (const [itemIndex, item] of [...block.children].entries()) {
            const itemTag = selected.has(itemIndex) ? tag : block.localName;
            if (group?.localName !== itemTag) {
              group = document.createElement(itemTag);
              replacement.append(group);
            }
            group.append(item);
          }
          block.replaceWith(replacement);
        } else {
          const group = document.createElement(tag);
          const item = document.createElement('li');
          item.append(...block.childNodes);
          group.append(item);
          block.replaceWith(group);
        }
      }
      for (const group of [...draft.children]) {
        while (group.matches(tag) && group.nextElementSibling?.matches(tag)
            && !group.nextElementSibling.dataset.visualBlock) {
          const next = group.nextElementSibling;
          group.append(...next.childNodes);
          next.remove();
        }
      }
    });
  }

  function selectedVisualListItems(block, range, runs) {
    if (!block.matches('ul,ol')) return [];
    return [...block.children].filter((item) => item.matches('li')
      && (range.collapsed ? item.contains(range.startContainer)
        : runs.some((run) => item.contains(run.node))));
  }

  function visualTaskState(range) {
    if (!range) return false;
    const targets = visualTargets(range);
    if (!targets.length) return false;
    const runs = visualRuns(range);
    const selected = targets.map((block) => selectedVisualListItems(block, range, runs));
    return selected.every((items) => items.length > 0 && items.every((item) =>
      item.matches('.markdown-task') && item.querySelector(':scope > input[type="checkbox"], :scope > p > input[type="checkbox"]')));
  }

  function setVisualTask(item, enabled, index) {
    let checkbox = item.querySelector(':scope > input[type="checkbox"], :scope > p > input[type="checkbox"]');
    if (!enabled) {
      const spacer = checkbox?.nextSibling;
      if (spacer?.nodeType === Node.TEXT_NODE && /^\s+$/.test(spacer.data)) spacer.remove();
      checkbox?.remove();
      item.classList.remove('markdown-task');
      return;
    }
    if (!checkbox) {
      checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      const action = [...item.children].find((child) => child.hasAttribute('data-visual-edit'));
      item.insertBefore(checkbox, action ? action.nextSibling : item.firstChild);
      checkbox.after(document.createTextNode(' '));
    }
    checkbox.disabled = false;
    const label = item.cloneNode(true);
    label.querySelectorAll('[data-visual-edit]').forEach((control) => control.remove());
    const taskText = label.textContent.trim();
    if (taskText) {
      checkbox.setAttribute('aria-label', taskText);
      checkbox.removeAttribute('aria-labelledby');
      checkbox.lang = '';
    } else setLocalizedAccessibleLabel(checkbox, 'Task');
    checkbox.dataset.visualEdit = 'task';
    checkbox.dataset.index = String(index);
    item.classList.add('markdown-task');
  }

  function toggleVisualTaskList(range) {
    const targets = visualTargets(range).filter((node) => node.matches('p,div,h1,h2,h3,h4,h5,h6,ul,ol'));
    if (!targets.length) return;
    const runs = visualRuns(range);
    const selectedItems = targets.map((block) => selectedVisualListItems(block, range, runs));
    const remove = selectedItems.every((items) => items.length > 0 && items.every((item) =>
      item.matches('.markdown-task') && item.querySelector(':scope > input[type="checkbox"], :scope > p > input[type="checkbox"]')));
    const children = [...preview.children];
    const selectedByBlock = new Map(targets.map((block) => [children.indexOf(block), new Set(
      selectedVisualListItems(block, range, runs).map((item) => [...block.children].indexOf(item))
    )]));
    replaceVisualSelection(range, (draft) => {
      const blocks = [...draft.children];
      for (const [index, selected] of selectedByBlock) {
        const block = blocks[index];
        if (block.matches('ul,ol')) {
          for (const itemIndex of selected) setVisualTask(block.children[itemIndex], !remove, itemIndex);
          continue;
        }
        const list = document.createElement('ul');
        const item = document.createElement('li');
        item.append(...block.childNodes);
        list.append(item);
        block.replaceWith(list);
        setVisualTask(item, true, 0);
      }
    });
  }

  function updateTools() {
    const selected = editingSurface === preview ? currentVisualRange() : null;
    const range = editingSurface === preview ? crossesVisualRegions(selected) ? selected : visualRange() : null;
    toolbarSelection = range && { range };
    try { updateToolbar(range); } finally { toolbarSelection = null; }
  }

  function updateToolbar(range) {
    const inCode = document.activeElement.matches('.visual-code-editor');
    const inTable = tableCellAt(document.activeElement) || tableCellAt(range?.startContainer);
    const field = regionOfRange(range);
    const across = crossesVisualRegions(range);
    for (const button of tools.querySelectorAll('[data-command]')) {
      const { command } = button.dataset;
      const history = command === 'undo' || command === 'redo';
      const sourceWindowBlocked = editingSurface === source && !history
        && pagedDocumentSelection && pagedDocumentSelection.revision !== pagedEditor?.revision;
      const previewCommandBlocked = editingSurface === preview && !visualWholeSelected() && (!preview.isContentEditable
        || (!history && ((inCode && command !== 'codeblock')
          || (across && !acrossAllows(command))
          || (field && !regionAllows(command, field))
          || (inTable && !field && !across && !plainCellAllows(command, range))
          || (!inTable && !field && !across && !plainBlocksAllow(command, range))
          || !(command === 'table' || command in visualCommands || command in visualMarks || command in visualBlocksByCommand
            || command === 'task' || command === 'video' || command === 'alert'))));
      const pagedHistoryBlocked = history
        && !pagedEditor?.[command === 'undo' ? 'canUndo' : 'canRedo'];
      button.disabled = sourceWindowBlocked || previewCommandBlocked || pagedHistoryBlocked || !!pagedFormatController;
      if (editingSurface === preview && command === 'video' && !visualWholeSelected()
          && !acceptablePictureRange(range)) button.disabled = true;
      if (command in visualMarks || command in visualBlocksByCommand || command in sourceBlockFormats) {
        if (editingSurface === preview && !button.disabled && !visualWholeSelected()) {
          button.setAttribute('aria-pressed', String((inCode && command === 'codeblock') || visualFormatState(command, range)));
        } else button.removeAttribute('aria-pressed');
      }
    }
    const targetCell = pictureTarget?.isConnected ? tableCellAt(pictureTarget) : null;
    const canReplacePictureTarget = pictureTarget?.isConnected
      && (targetCell?.hasAttribute('data-direct-table-cell') || !protectedEditTarget(pictureTarget, null));
    const canInsertPictureRange = range && acceptablePictureRange(range);
    pictureButton.disabled = !window.desktop?.stageImage || editingSurface !== preview || !preview.isContentEditable
      || saving || pictureBusy || inCode || (!canInsertPictureRange && !canReplacePictureTarget);
    $('#editorCursor').hidden = editingSurface === preview;
  }

  // What is typed while Undo or Redo is at work is meant for the text it
  // leaves, which can be another part of the document. It waits for that.
  async function stepPagedHistory(command) {
    if (!pagedEditor || saving || pagedInputError) return;
    if (heldTyping.length) {
      // The last thing done is the typing that waits.
      if (command === 'undo') heldTyping = [];
      return;
    }
    const editor = pagedEditor;
    historySteps += 1;
    try { await takePagedHistoryStep(editor, command); }
    finally {
      historySteps -= 1;
      if (!historySteps) {
        const held = heldTyping;
        heldTyping = [];
        if (editor === pagedEditor && active && !pagedInputError) typeHeld(held);
        updateDirty();
      }
    }
  }

  // Types what was held, as the browser would have.
  function typeHeld(held) {
    for (const { key, text } of held) {
      const target = document.activeElement;
      const inVisual = preview.contains(target);
      if (!inVisual && target !== source) {
        if (editingSurface !== source) return;
        source.focus();
      }
      if (storedReplacement) {
        addToStoredReplacement(text ?? key, inVisual);
        continue;
      }
      const [inputType, command, data] = key === 'Backspace' ? ['deleteContentBackward', 'delete', null]
        : key === 'Delete' ? ['deleteContentForward', 'forwardDelete', null]
          : key === 'Enter' ? inVisual ? ['insertParagraph', 'insertParagraph', null] : ['insertLineBreak', 'insertText', '\n']
            : ['insertText', 'insertText', text ?? key];
      const event = new InputEvent('beforeinput', { inputType, data: inputType === 'insertText' ? data : null, bubbles: true, cancelable: true });
      if (target.dispatchEvent(event)) document.execCommand(command, false, data);
    }
  }

  // An edit was refused because the editor holds another part of the document
  // than the one it was made in. If the document is the same, it goes where
  // it was made; otherwise what was typed goes in at the caret.
  async function putInStaleInput(editor, edit) {
    console.error('An edit was made in a part of the document no longer held; it was put in again');
    if (!historySteps) {
      staleInputs += 1;
      try { await storeTypedEdits(); } finally { staleInputs -= 1; }
    }
    if (editor !== pagedEditor || !active) return;
    if (historySteps) {
      if (edit.text) heldTyping.push({ text: edit.text });
      return;
    }
    putBackEditorText();
    const inVisual = editingSurface === preview && panes.dataset.view !== 'source';
    if (shownWindow === editor.loaded && !pagedInputError) {
      const same = edit.revision === editor.revision && edit.start >= editor.start && edit.end <= editor.end;
      const start = same ? edit.start - editor.start : sourceFocusOffset();
      const caret = start + edit.text.length;
      pagedDocumentSelection = null;
      if (same || edit.text) {
        applySourceRangeEdit(start, same ? edit.end - editor.start : start, edit.text, { start: caret, end: caret });
      }
      if (inVisual) {
        redrawVisualAfterStoredEdit(editor.start + caret);
        placeSourceCaret(caret, 0, source.value.slice(0, caret));
      } else showVisualBesideSource();
    }
    updateDirty();
    updateTools();
    updateCursor();
  }

  async function takePagedHistoryStep(editor, command) {
    // An edit still being stored is the first one to undo.
    await storeTypedEdits();
    if (editor !== pagedEditor || saving || pagedInputError) return;
    const preserveVisual = editingSurface === preview && panes.dataset.view !== 'source';
    if (!preserveVisual) source.focus();
    try {
      await editor.drain();
      const focus = source.selectionDirection === 'backward' ? source.selectionStart : source.selectionEnd;
      const offset = editor.toDocumentOffset(focus);
      let place = preserveVisual ? visualPlaceOnScreen() : 0;
      const previousLength = editor.length;
      let state = await editor[command](offset);
      if (editor !== pagedEditor) return;
      if (!state) return;
      const { change } = state;
      place = Math.floor(place * editor.length / Math.max(1, previousLength));
      // A change larger than Visual view shows, such as a format of the whole
      // document, is undone where it was being read, and stays selected.
      if (preserveVisual && change && change.end - change.start > visualSourceLimit && change.start <= place && place <= change.end) {
        state = await editor.open(place);
        if (editor !== pagedEditor) return;
        pagedInputSequence += 1;
        pagedInputPending = false;
        showEditorText(state);
        pagedDocumentSelection = { ...change, visual: true, direction: 'forward', revision: editor.revision };
        editor.setSelection(change.start, change.end, 'forward');
        source.setSelectionRange(Math.max(0, change.start - editor.start),
          Math.max(0, Math.min(source.value.length, change.end - editor.start)), 'forward');
        redrawVisualAfterStoredEdit(place);
        updateDirty();
        updateCursor();
        return;
      }
      pagedInputSequence += 1;
      pagedInputPending = false;
      showEditorText(state);
      selectRestored(state.selectionStart, state.selectionEnd);
      renewWholeDocumentSelection();
      if (preserveVisual) {
        visualSectionIndex = null;
        previewSource = null;
        editingSurface = source;
        positionInEditor(null);
        const position = readerPosition;
        editingSurface = preview;
        visualScope = visualShowsWholeDocument() ? null : visualScopeAround(state.selectionStart);
        updatePreview();
        restoreReaderPosition(position);
        if (!document.activeElement.matches('.visual-code-editor')) focusVisualSelection();
      } else showVisualBesideSource();
      updateDirty();
      updateTools();
      updateCursor();
      scheduleCounterpart(80);
    } catch {
      if (editor !== pagedEditor) return;
      pagedInputError = true;
      source.readOnly = true;
      saveError.textContent = interfaceText('Could not save the draft. Your edits are still open.');
      saveError.hidden = false;
      updateDirty();
    }
  }

  const storedLineCommands = new Set(['heading', 'list', 'ordered', 'task', 'quote', 'codeblock', 'alert',
    'superscript', 'subscript', 'underline', 'highlight', 'spoiler', 'link']);
  const storedInlineCommands = new Set(['bold', 'italic', 'strike', 'code']);

  // The selection in the document: all of one larger than the text box.
  function storedSelection() {
    if (pagedDocumentSelection) return pagedDocumentSelection;
    return pagedEditor && { start: pagedEditor.start + source.selectionStart,
      end: pagedEditor.start + source.selectionEnd, direction: source.selectionDirection,
      revision: pagedEditor.revision };
  }

  // The document offset of the first block on screen in Visual view.
  function visualPlaceOnScreen() {
    const top = preview.getBoundingClientRect().top;
    const node = [...preview.children].find((block) => visualRanges.has(block.dataset.visualBlock)
      && block.getBoundingClientRect().bottom > top);
    return (pagedEditor ? pagedEditor.start : 0) + (node ? visualRanges.get(node.dataset.visualBlock).start : 0);
  }

  async function formatStoredRange(command, options = {}) {
    await storePendingEdits();
    const editor = pagedEditor;
    const selection = storedSelection();
    if (!editor || !selection || pagedFormatController || pagedInputPending || saving
        || selection.revision !== editor.revision) return;
    if (storedInlineCommands.has(command) && selection.start === selection.end) return;
    const controller = new AbortController();
    pagedFormatController = controller;
    pagedInputPending = true;
    source.readOnly = true;
    updateDirty();
    updateTools();
    let release;
    let place = selection.visual ? visualPlaceOnScreen() : 0;
    try {
      release = await editor.store.retainRevision(selection.revision);
      const previousLength = editor.length;
      const request = { ...options, visual: selection.visual === true, revision: selection.revision, start: selection.start, end: selection.end,
        command, signal: controller.signal, readFence: window.markdownVisionReader.readCodeFence };
      const formats = lineFormats();
      const plan = storedInlineCommands.has(command) && !selection.visual ? await formats.plan(editor.store, request)
        : await formats.planLines(editor.store, request);
      controller.signal.throwIfAborted();
      if (editor !== pagedEditor || editor.revision !== selection.revision) return;
      const result = await editor.replaceSourceRangeFromChunks(plan.start, plan.end, plan.chunks(), plan.length,
        { signal: controller.signal, baseRevision: selection.revision });
      if (editor !== pagedEditor) return;
      const end = plan.start + plan.length;
      const anchor = selection.direction === 'backward' ? end : plan.start;
      const focus = selection.direction === 'backward' ? plan.start : end;
      let state = result.window;
      if (selection.visual) {
        // The part that was on screen is about as far into the new text.
        place = Math.floor(place * editor.length / Math.max(1, previousLength));
        state = await editor.open(place);
        if (editor !== pagedEditor) return;
      }
      showEditorText(state);
      const shown = plan.start >= editor.start && end <= editor.end;
      pagedDocumentSelection = shown ? null
        : { start: plan.start, end, direction: selection.direction, revision: result.revision };
      editor.setSelection(anchor, focus, selection.direction);
      source.setSelectionRange(Math.max(0, plan.start - editor.start),
        Math.max(0, Math.min(source.value.length, end - editor.start)), selection.direction);
      sourceRevision += 1;
      updateDirty(true);
      if (selection.visual) {
        pagedDocumentSelection = { start: plan.start, end, visual: true, direction: 'forward',
          revision: result.revision };
      } else {
        showVisualBesideSource();
        scheduleCounterpart(80);
      }
    } catch (error) {
      if (editor !== pagedEditor || ['AbortError', 'StaleEditError'].includes(error?.name)) return;
      console.error('Could not format the selection:', error);
      pagedInputError = true;
      saveError.textContent = interfaceText('Could not save the draft. Your edits are still open.');
      saveError.hidden = false;
    } finally {
      release?.();
      if (pagedFormatController === controller) pagedFormatController = null;
      if (editor === pagedEditor) {
        pagedInputPending = false;
        source.readOnly = pagedInputError;
        updateDirty();
        if (selection.visual) redrawVisualAfterStoredEdit(place);
        updateTools();
        updateCursor();
      }
    }
  }

  // Copy and Cut of a selection larger than the text box, which holds only part
  // of it. A string can hold no more than this.
  const maxClipboardChars = 511 * 1024 * 1024;
  function copyStoredSelection(cut) {
    const editor = pagedEditor;
    const selection = pagedDocumentSelection;
    const refuse = () => {
      restrictionAnnouncement.textContent = interfaceText(
        'This selection is too large to edit in the current bounded source window. Reduce the selection and try again.'
      );
    };
    if (!editor || !selection || pagedInputPending || saving || selection.revision !== editor.revision
        || selection.end - selection.start > maxClipboardChars) { refuse(); return; }
    const text = (async () => {
      const parts = [];
      for await (const chunk of editor.store.iterateTextRanges({ start: selection.start, end: selection.end,
        revision: selection.revision })) parts.push(chunk);
      return parts.join('');
    })();
    // The write is asked for at once, while the key press still allows it.
    const written = typeof window.ClipboardItem === 'function' && navigator.clipboard?.write
      ? navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then((value) => new Blob([value], { type: 'text/plain' })) })])
      : text.then((value) => navigator.clipboard.writeText(value));
    void written.then(() => {
      if (cut && editor === pagedEditor && pagedDocumentSelection === selection && editor.revision === selection.revision) {
        if (selection.visual) void replaceVisualWholeSelection('');
        else applyPagedDocumentReplacement(editor, selection, '');
      }
    }).catch((error) => { console.error('Could not copy the selection:', error); refuse(); });
  }
  for (const type of ['copy', 'cut']) {
    source.addEventListener(type, (event) => {
      if (!pagedDocumentSelection) return;
      event.preventDefault();
      copyStoredSelection(type === 'cut');
    });
    preview.addEventListener(type, (event) => {
      if (!visualWholeSelected()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      copyStoredSelection(type === 'cut');
    }, true);
  }
  preview.addEventListener('mousedown', () => {
    if (pagedDocumentSelection?.visual) { pagedDocumentSelection = null; updateTools(); }
  });
  preview.addEventListener('paste', (event) => {
    if (!visualWholeSelected()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void replaceVisualWholeSelection(event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n'));
  }, true);
  preview.addEventListener('beforeinput', (event) => {
    if (!visualWholeSelected() || visualCommandActive) return;
    if (event.inputType.startsWith('history')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const format = { formatBold: 'bold', formatItalic: 'italic', formatUnderline: 'underline',
      formatStrikeThrough: 'strike' }[event.inputType];
    if (format) runCommand(format);
    else if (event.inputType.startsWith('delete')) void replaceVisualWholeSelection('');
    else if (event.inputType === 'insertParagraph' || event.inputType === 'insertLineBreak') {
      void replaceVisualWholeSelection('\n');
    } else if (event.data !== null) void replaceVisualWholeSelection(event.data);
  }, true);
  preview.addEventListener('keydown', (event) => {
    const selectAll = (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'a';
    if (selectAll && event.target === preview && pagedEditor && preview.isContentEditable
        && !visualShowsWholeDocument() && supportsPagedDocumentSelection(pagedEditor)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      void selectWholeDocumentInVisual();
    } else if (pagedDocumentSelection?.visual
        && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) {
      pagedDocumentSelection = null;
      updateTools();
    }
  }, true);

  function insertStoredAlert() {
    const choices = [['NOTE', 'Note'], ['TIP', 'Tip'], ['IMPORTANT', 'Important'],
      ['WARNING', 'Warning'], ['CAUTION', 'Caution']];
    showVisualEdit('Insert alert', [], (_data, type) => choices.some(([value]) => value === type)
      ? { applyVisual: () => { void formatStoredRange('alert', { type }); } } : 'Invalid destination', [], choices);
  }

  function insertStoredLink() {
    showVisualEdit('Link', [['url', 'Link URL', '']], (data) => {
      const url = data.url.trim();
      return isSupportedLinkDestination(url)
        ? { applyVisual: () => { void formatStoredRange('link', { url }); } } : 'Invalid destination';
    });
  }

  // Visual view shows one section of a larger document. Select All there takes
  // the whole document all the same, and what follows works on the store.
  function visualWholeSelected() {
    return editingSurface === preview && pagedDocumentSelection?.visual ? pagedDocumentSelection : null;
  }

  function showVisualWholeSelection() {
    const selection = window.getSelection(), range = document.createRange();
    preview.focus();
    range.selectNodeContents(preview);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  async function selectWholeDocumentInVisual() {
    syncVisualDraft();
    await storePendingEdits();
    if (!pagedEditor) return;
    pagedDocumentSelection = { start: 0, end: pagedEditor.length, whole: true, visual: true,
      direction: 'forward', revision: pagedEditor.revision };
    pagedSelectionExpansionSequence += 1;
    showVisualWholeSelection();
    restrictionAnnouncement.textContent = interfaceText(
      'The selection extends beyond the visible source. Typing replaces the entire selection.'
    );
    updateTools();
  }

  // Split view: Undo, or an edit made in the store, changes the Markdown side
  // without an input event. Visual then shows the text around its caret.
  function showVisualBesideSource() {
    if (!isSplit(panes.dataset.view)) return;
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => {
      if (!active || !isSplit(panes.dataset.view) || previewIsCurrent()) return;
      previewSource = null;
      visualSectionIndex = null;
      const local = source.selectionDirection === 'backward' ? source.selectionStart : source.selectionEnd;
      visualScope = visualShowsWholeDocument() ? null : visualScopeAround(local);
      updatePreview();
      const node = visualScope && visualBlockNodeAt(local, true);
      if (node) preview.scrollTop += node.getBoundingClientRect().top - preview.getBoundingClientRect().top;
    }, 180);
  }

  // Shows the part of the document around a place in it.
  function redrawVisualAfterStoredEdit(place) {
    if (editingSurface !== preview) return;
    previewSource = null;
    visualSectionIndex = null;
    const local = Math.max(0, Math.min(source.value.length, place - (pagedEditor ? pagedEditor.start : 0)));
    visualScope = visualShowsWholeDocument() ? null : visualScopeAround(local);
    updatePreview();
    if (visualScope) {
      const node = visualBlockNodeAt(local, true);
      if (node) preview.scrollTop += node.getBoundingClientRect().top - preview.getBoundingClientRect().top;
    }
    if (pagedDocumentSelection?.visual) showVisualWholeSelection();
    updateTools();
  }

  async function replaceVisualWholeSelection(insertion) {
    const editor = pagedEditor, selection = visualWholeSelected();
    if (!editor || !selection || pagedInputPending || saving || selection.revision !== editor.revision) return;
    replaceStoredSelection(editor, selection, insertion, (shown) => {
      redrawVisualAfterStoredEdit(shown.start + shown.selectionEnd);
      if (editingSurface === preview) placeSourceCaret(shown.selectionEnd, 0, shown.text.slice(0, shown.selectionEnd));
    });
  }

  // These go after the selection, so it collapses to its end.
  async function insertAfterStoredSelection(command) {
    const editor = pagedEditor;
    const { end, revision } = pagedDocumentSelection;
    if (editingSurface === preview) {
      if (pagedInputPending || saving) return;
      const media = command === 'video' ? askForVideo() : null;
      const text = command === 'table' ? askForTable() : command === 'video' ? media && videoMarkup(media) : '---';
      if (!text) return;
      pagedDocumentSelection = null;
      const result = await editor.replaceSourceRange(end, end, '\n\n' + text + '\n', { baseRevision: revision });
      if (editor !== pagedEditor) return;
      showEditorText(result.window);
      source.setSelectionRange(result.window.selectionStart, result.window.selectionEnd);
      sourceRevision += 1;
      updateDirty(true);
      redrawVisualAfterStoredEdit(result.window.start + result.window.selectionEnd);
      return;
    }
    pagedDocumentSelection = null;
    const state = await editor.open(end);
    if (editor !== pagedEditor) return;
    showEditorText(state);
    source.setSelectionRange(end - editor.start, end - editor.start);
    sourceRevision += 1;
    runCommand(command);
  }

  function runCommand(command) {
    if (pagedFormatController) return;
    if (historySteps && command !== 'undo' && command !== 'redo') {
      const editor = pagedEditor;
      void storePendingEdits().then(() => { if (editor === pagedEditor && active && !saving) runCommand(command); });
      return;
    }
    if (command !== 'undo' && command !== 'redo') wholeShownSelection();
    // Its places are counted in the text box, also where it edits the store.
    if (editingSurface === source && putBackEditorText()) return;
    if (pagedDocumentSelection) {
      if (command === 'undo' || command === 'redo') pagedDocumentSelection = null;
      else {
        if (command === 'alert') insertStoredAlert();
        else if (command === 'link') insertStoredLink();
        else if (storedInlineCommands.has(command) || storedLineCommands.has(command)) void formatStoredRange(command);
        else void insertAfterStoredSelection(command);
        return;
      }
    }
    if (editingSurface === source) {
      if (command === 'undo' || command === 'redo') {
        void stepPagedHistory(command);
        return;
      }
      // Lines that go on past the loaded text are read from the store.
      if (sourceSelectionTouchesUnknownWindowEdge()) {
        if (command === 'alert') insertStoredAlert();
        else if (storedInlineCommands.has(command) || (storedLineCommands.has(command) && command !== 'link')) {
          void formatStoredRange(command);
        } else commands[command]?.();
        return;
      }
      source.focus();
      const safeInlineIntent = pagedSafeInlineCommands.has(command)
        && sourceSelectionMarkdownContext().safe;
      if (safeInlineIntent) pagedInputContextOverride = 'safe-inline';
      try {
        if (command === 'alert') insertAlert();
        else if (command in sourceMarkers) sourceInlineToggle(command);
        else if (command in sourceBlockFormats) sourceBlockToggle(command);
        else if (command === 'codeblock') sourceFenceToggle();
        else commands[command]?.();
      } finally {
        if (safeInlineIntent) pagedInputContextOverride = null;
      }
      return;
    }
    if (!preview.isContentEditable) return;
    const history = command === 'undo' || command === 'redo';
    if (command === 'codeblock' && document.activeElement.matches('.visual-code-editor')) {
      unwrapVisualCodeField(document.activeElement);
      return;
    }
    const selection = currentVisualRange();
    if (command === 'codeblock' && selection?.collapsed) {
      const element = selection.startContainer.nodeType === Node.ELEMENT_NODE
        ? selection.startContainer : selection.startContainer.parentElement;
      const pre = element?.closest('pre');
      if (pre?.parentElement === preview) {
        const before = snapshotVisualHtml();
        toggleVisualCodeBlocks(selection, [pre]);
        if (preview.innerHTML !== before) markVisualDomDirty(selection);
        syncVisualDraft();
        updateTools();
        return;
      }
    }
    if (!history && crossesVisualRegions(selection)) {
      if (blockInsertions.has(command)) insertAfterVisualBlock(command, selection);
      else if (acrossLineCommands.has(command)) formatVisualLines(command, selection);
      else if (acrossInlineCommands.has(command)) toggleMarkAcross(command, selection);
      else if (command === 'alert' && syncVisualDraft()) insertAlert(selection);
      updateTools();
      return;
    }
    if (blockInsertions.has(command) && selection && insertsAfterBlock(command, selection)
        && !document.activeElement.matches('.visual-code-editor')) {
      insertAfterVisualBlock(command, selection);
      return;
    }
    let field = history ? null : regionOfRange(selection);
    if (!history && !field && selection) {
      const cell = directEditableTableCell(selection);
      const targets = cell ? [] : visualTargets(selection);
      const nested = cell ? !(tableFormatCell(selection) && tableInlineCommands.includes(command)) && plainCellAllows(command, selection)
        : command === 'quote' ? targets.length === 1 && targets[0].matches('blockquote')
          : nestedCommands[command] && targets.length && targets.every((node) => node.matches(nestedCommands[command]));
      if (nested) {
        field = openNestedEditing(selection);
        if (!field) { updateTools(); return; }
        runCommand(command);
        return;
      }
    }
    if (field) {
      if (!regionAllows(command, field)) return;
      if (command === 'link') visualLinkCommand(selection);
      else if (command === 'alert') insertAlert();
      else if (command === 'video') {
        insertVideo(selection);
        markVisualDomDirty(field);
        syncVisualDraft();
      } else if (regionBlockCommands.has(command)) runRegionBlockCommand(command, field);
      else if (selection.collapsed) toggleVisualTypingMark(command, selection);
      else {
        toggleVisualMark(command, selection, field);
        syncVisualDraft();
      }
      updateTools();
      return;
    }
    if (!history && (tableCellAt(document.activeElement) || tableCellAt(selection?.startContainer)
        || tableCellAt(selection?.endContainer))) {
      const cell = tableFormatCell(selection);
      if (!cell || !tableInlineCommands.includes(command) || (command !== 'code' && tableSelectionContainsCode(selection, cell))) return;
      toggleVisualMark(command, selection, cell);
      syncVisualDraft();
      updateTools();
      return;
    }
    if (!history) {
      if (document.activeElement.matches('.visual-code-editor')) return;
      const protectedBlock = protectedEditTarget(document.activeElement);
      if (protectedBlock) {
        showRestriction(protectedBlock);
        return;
      }
    }
    if (history) {
      void stepPagedHistory(command);
      return;
    }
    preview.focus();
    document.execCommand('styleWithCSS', false, false);
    const range = visualRange();
    if (!range) return;
    if (command === 'link') {
      visualLinkCommand(range);
      return;
    }
    if (command === 'alert') {
      insertAlert(range);
      return;
    }
    if (range.collapsed && command in visualMarks && !range.startContainer.parentElement?.closest('pre')) {
      toggleVisualTypingMark(command, range);
      return;
    }
    visualTypingMarks = null;
    const before = snapshotVisualHtml();
    visualCommandActive = true;
    try {
      if (command === 'video' && acceptablePictureRange(range)) {
        insertVideo(range);
      } else if (command in visualBlocksByCommand) {
        toggleVisualBlock(command, range);
      } else if (command in visualListTypes) {
        toggleVisualList(command, range);
      } else if (command === 'task') {
        toggleVisualTaskList(range);
      } else if (command in visualMarks && (!range.collapsed || command === 'code' || command === 'link')) {
        toggleVisualMark(command, range);
      } else if (visualCommands[command]) {
        const [action, argument] = visualCommands[command];
        document.execCommand(action, false, argument);
      }
    } finally {
      visualCommandActive = false;
      if (preview.innerHTML !== before) markVisualDomDirty(range);
      syncVisualDraft();
      updateTools();
    }
  }

  function sourceSelectionTouchesUnknownWindowEdge() {
    const editor = pagedEditor;
    if (!editor) return false;
    const start = Math.min(source.selectionStart, source.selectionEnd);
    const end = Math.max(source.selectionStart, source.selectionEnd);
    const startLine = source.value.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
    const endLine = source.value.indexOf('\n', end);
    return (editor.start > 0 && startLine === 0) || (editor.end < editor.length && endLine < 0);
  }

  function sourceSelectionMarkdownContext() {
    const editor = pagedEditor;
    const store = window.markdownVisionReader.getDocument()?.documentStore;
    if (!editor || !store) return { safe: false, kind: 'unknown', reason: 'missing-editor' };
    const start = editor.start + Math.min(source.selectionStart, source.selectionEnd);
    const end = editor.start + Math.max(source.selectionStart, source.selectionEnd);
    return window.markdownVisionReader.getMarkdownSourceContext(start, end, store, editor.revision);
  }

  restrictionSource.addEventListener('click', () => {
    const target = restrictionAnchor;
    if (!target) return;
    const span = displayedBlock(target);
    if (!span) {
      hideRestriction(true);
      return;
    }
    if (target.dataset.visualEdit === 'table-cell-source') {
      editVisualTableCell(span, target);
    } else if (target.hasAttribute('data-source-list-item')) {
      const line = blockLines(span.text)[Number(target.dataset.sourceListItem)];
      focusSource(line ? { start: span.start + line.start, end: span.start + line.end } : span, target);
    } else {
      focusBlockSource(span);
    }
  });
  $('#visualRestrictionDismiss').addEventListener('click', () => hideRestriction(true));
  preview.addEventListener('scroll', positionRestriction, { passive: true });
  preview.addEventListener('scroll', () => scheduleSearchPaint(), { capture: true, passive: true });
  source.addEventListener('scroll', () => scheduleSearchPaint(), { passive: true });
  preview.addEventListener('scroll', paintCounterpartField, { capture: true, passive: true });
  source.addEventListener('scroll', paintCounterpartField, { passive: true });
  window.addEventListener('resize', positionRestriction);
  window.addEventListener('resize', () => scheduleSearchPaint(true));
  window.addEventListener('resize', paintCounterpartField);
  document.addEventListener('pointerdown', (event) => {
    if (restrictionAnchor && !restriction.contains(event.target) && !restrictionAnchor.contains(event.target)) hideRestriction();
  });
  document.addEventListener('keydown', (event) => {
    if (!active || editDialog.open || event.isComposing) return;
    const eventTarget = event.target instanceof Element ? event.target : document.activeElement;
    if (!eventTarget) return;
    if (eventTarget.matches('[data-editable-list-link],[data-direct-table-cell]')) return;
    if (event.key === 'Escape' && restrictionAnchor) {
      event.preventDefault();
      hideRestriction(restriction.contains(document.activeElement));
      return;
    }
    if (!preview.contains(eventTarget) && eventTarget !== document.body) return;
    if (event.key === 'Tab' && !event.shiftKey && restrictionAnchor) {
      event.preventDefault();
      restrictionSource.focus({ preventScroll: true });
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey || eventTarget.closest('button,input,select,textarea')) return;
    const across = currentVisualRange();
    if (crossesVisualRegions(across) && (event.key.length === 1 || ['Backspace', 'Delete', 'Enter'].includes(event.key))) {
      event.preventDefault();
      replaceVisualAcross(across, event.key.length === 1 ? event.key
        : event.key === 'Enter' && visualWholeSelected() ? '\n' : '');
      return;
    }
    const activatingControl = ['Enter', ' '].includes(event.key) && eventTarget.matches('td[data-visual-edit],th[data-visual-edit],img[tabindex]');
    if (activatingControl || !(event.key.length === 1 || ['Backspace', 'Delete', 'Enter'].includes(event.key))) return;
    const target = protectedEditTarget(eventTarget);
    if (target) {
      event.preventDefault();
      showRestriction(target);
    }
  });
  for (const eventType of ['cut', 'paste']) {
    document.addEventListener(eventType, (event) => {
      if (!active || editDialog.open || (!preview.contains(event.target) && event.target !== document.body)) return;
      if (event.target.matches('[data-editable-list-link],[data-direct-table-cell]')) return;
      if (event.target.matches('.visual-code-editor')) return;
      if (visualWholeSelected()) {
        // The document is taken from the store, not from what is shown.
        if (!preview.contains(event.target)) event.preventDefault();
        return;
      }
      const across = currentVisualRange();
      if (crossesVisualRegions(across)) {
        event.preventDefault();
        event.stopPropagation();
        if (eventType === 'cut') event.clipboardData.setData('text/plain', window.getSelection().toString());
        replaceVisualAcross(across, eventType === 'paste' ? event.clipboardData.getData('text/plain') : '');
        return;
      }
      const target = protectedEditTarget(event.target);
      if (target) {
        event.preventDefault();
        event.stopPropagation();
        showRestriction(target);
      }
    }, true);
  }

  toggle.addEventListener('pointerdown', () => {
    const selection = window.getSelection();
    if (!active && selection?.focusNode) rememberReaderPosition(selection);
    else if (active) positionInEditor(selection);
  });
  let leavingEditor = false;
  toggle.addEventListener('click', async () => {
    if (leavingEditor) return;
    if (active && editsUnderWay()) {
      const generation = documentGeneration;
      leavingEditor = true;
      try { await storePendingEdits(); } finally { leavingEditor = false; }
      if (generation !== documentGeneration || !active || pagedInputError || saving) return;
    }
    setActive(!active);
  });
  async function requestCloseConfirmation() {
    if (saving || window.markdownVisionReader.isPrintBusy?.()) return false;
    if (historySteps) await storePendingEdits();
    if (!dirty) return true;
    if (closeConfirmation) return closeConfirmation;
    if (closeDialog.open || newFileDialog.open || editDialog.open) return false;
    closeDialog.returnValue = 'cancel';
    $('#closeSave').hidden = !canSaveCurrentDocument();
    closeConfirmation = new Promise((resolve) => {
      closeDialog.addEventListener('close', async () => {
        if (closeDialog.returnValue === 'save') {
          await saveDraft();
          resolve(!dirty && !saving);
        } else {
          resolve(closeDialog.returnValue === 'discard');
        }
      }, { once: true });
      closeDialog.showModal();
    });
    try {
      return await closeConfirmation;
    } finally {
      closeConfirmation = null;
    }
  }
  window.markdownVisionReader.requestCloseConfirmation = requestCloseConfirmation;
  newFileButton.addEventListener('click', () => {
    if (saving || newFileDialog.open || window.markdownVisionReader.isPrintBusy?.()) return;
    if (dirty) {
      $('#newFileSave').hidden = !canSaveCurrentDocument();
      newFileDialog.returnValue = 'cancel';
      newFileDialog.showModal();
      return;
    }
    startNewFile();
  });
  newFileDialog.addEventListener('close', async () => {
    if (newFileDialog.returnValue === 'save') {
      await saveDraft();
      if (dirty || saving) return;
    } else if (newFileDialog.returnValue !== 'discard') return;
    startNewFile();
  });
  function startNewFile() {
    if (window.markdownVisionReader.isPrintBusy?.()) return;
    const partialDocument = window.markdownVisionReader.isPartialDocument?.() === true;
    if (window.markdownVisionReader.isOpeningDocument() && !partialDocument) return;
    if (partialDocument) window.markdownVisionReader.cancelCurrentDocumentOpen?.();
    // As when editing starts with nothing open, that opens the Visual view.
    if (!window.markdownVisionReader.getDocument()) openingNewDocument = true;
    window.markdownVisionReader.showDocument('', interfaceText('Untitled.md'));
    // From the Reader, the editor opens on the new document.
    if (!active) { setActive(true); return; }
    reader.hidden = true;
    selectView(panes.dataset.view);
  }
  $('#editorSaveActions').hidden = !canSaveCurrentDocument();
  window.markdownVisionReader.isSaving = () => saving;
  window.markdownVisionReader.hasUnsavedChanges = () => dirty;
  window.markdownVisionReader.returnToReader = () => {
    pagedActivationSequence += 1;
    if (active) setActive(false);
  };
  window.markdownVisionReader.getPrintDraft = () => {
    if (!active) return null;
    const document = window.markdownVisionReader.getDocument();
    return document?.documentStore
      ? { ...document, name: fileName, storeRevision: document.documentStore.revision } : null;
  };
  // The caret's offset in the whole document while a stored document is
  // edited (for Print's current section), or null.
  window.markdownVisionReader.getEditingCaretOffset = () => {
    if (!active || !pagedEditor) return null;
    try { return pagedEditor.toDocumentOffset(source.selectionStart); } catch { return null; }
  };
  window.markdownVisionReader.isEditingDocumentBusy = () => active && (saving || editsUnderWay() || pagedInputError);
  window.markdownVisionReader.waitForPendingEdits = async () => {
    if (!active) return true;
    if (saving) return false;
    await storePendingEdits();
    return !active || (!saving && !pagedInputError);
  };
  saveButton.addEventListener('click', () => saveDraft());
  saveAsButton.addEventListener('click', () => saveDraft(true));
  cancelSaveButton.addEventListener('click', () => (pagedFormatController || saveAbortController)?.abort());
  document.addEventListener('markdownvision:printbusychange', () => {
    updateDirty();
    updateTools();
  });
  document.addEventListener('keydown', (event) => {
    if (editDialog.open || newFileDialog.open || event.isComposing || !(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (window.markdownVisionReader.isOpeningDocument() && (key === 'n' || key === 's')) {
      event.preventDefault();
      return;
    }
    if (key === 'n' && !event.shiftKey) {
      event.preventDefault();
      if (event.repeat) return;
      newFileButton.click();
      return;
    }
    if (key !== 's' || !canSaveCurrentDocument()) return;
    event.preventDefault();
    if (event.repeat) return;
    void saveDraft(event.shiftKey);
  });
  divider.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    const vertical = panes.dataset.view === 'split-vertical';
    const rect = divider.getBoundingClientRect();
    dividerGrabOffset = vertical ? event.clientY - rect.top : event.clientX - rect.left;
    divider.setPointerCapture(event.pointerId);
  });
  divider.addEventListener('pointermove', (event) => {
    if (!divider.hasPointerCapture(event.pointerId)) return;
    const bounds = panes.getBoundingClientRect();
    const vertical = panes.dataset.view === 'split-vertical';
    const usable = vertical ? bounds.height - divider.offsetHeight : bounds.width - divider.offsetWidth;
    const position = vertical ? event.clientY - bounds.top : event.clientX - bounds.left;
    if (usable > 0) resizeSplit(100 * (position - dividerGrabOffset) / usable);
  });
  divider.addEventListener('dblclick', () => resizeSplit(50));
  divider.addEventListener('keydown', (event) => {
    const current = Number(divider.getAttribute('aria-valuenow'));
    const widths = panes.dataset.view === 'split-vertical'
      ? { ArrowUp: current - 5, ArrowDown: current + 5, Home: minSourceShare, End: maxSourceShare }
      : { ArrowLeft: current - 5, ArrowRight: current + 5, Home: minSourceShare, End: maxSourceShare };
    if (!Object.hasOwn(widths, event.key)) return;
    event.preventDefault();
    resizeSplit(widths[event.key]);
  });
  document.addEventListener('selectionchange', () => {
    if (visualTypingMarks) {
      const range = currentVisualRange();
      if (!range?.collapsed || range.startContainer !== visualTypingMarks.node
          || range.startOffset !== visualTypingMarks.offset) visualTypingMarks = null;
    }
    if (!active) {
      scheduleReaderPositionCapture();
    }
    if (active && pagedEditor && editingSurface === preview
        && document.activeElement !== source) {
      const selection = window.getSelection();
      if (pagedProgrammaticVisualSelection) {
        const expected = pagedProgrammaticVisualSelection;
        pagedProgrammaticVisualSelection = null;
        if (selection?.anchorNode === expected.anchorNode && selection.anchorOffset === expected.anchorOffset
            && selection.focusNode === expected.focusNode && selection.focusOffset === expected.focusOffset) return;
      }
      const visualPosition = visualSelectionPosition(selection);
      if (visualPosition) {
        const pageBase = pagedEditor.start;
        const start = Math.max(0, Math.min(source.value.length, visualPosition.start.sourceOffset - pageBase));
        const end = Math.max(start, Math.min(source.value.length, visualPosition.end.sourceOffset - pageBase));
        source.setSelectionRange(start, end, visualPosition.backward ? 'backward' : 'forward');
        schedulePagedRepage();
      }
    }
    if (active && editingSurface === preview) updateTools();
    if (active) scheduleCounterpart();
  });
  tools.addEventListener('mousedown', (event) => {
    if (event.target.closest('button')) event.preventDefault();
  });
  pictureButton.hidden = !window.desktop?.stageImage;
  function pictureError() {
    saveError.textContent = interfaceText('Could not save the draft. Your edits are still open.');
    saveError.hidden = false;
    pictureErrorVisible = true;
  }
  function pictureExtension(bytes) {
    const starts = (signature) => signature.every((byte, index) => bytes[index] === byte);
    if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
    if (starts([0xff, 0xd8, 0xff])) return 'jpg';
    if (starts([0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) || starts([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])) return 'gif';
    if (bytes.length >= 12 && starts([0x52, 0x49, 0x46, 0x46])
        && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'webp';
    if (starts([0x42, 0x4d])) return 'bmp';
    return '';
  }
  function imageUuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  function acceptablePictureRange(range) {
    if (!range || !preview.contains(range.startContainer) || !preview.contains(range.endContainer)
        || (!directEditableTableCell(range) && protectedEditTarget(null, range))) return false;
    const elementFor = (node) => node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    const start = elementFor(range.startContainer);
    const end = elementFor(range.endContainer);
    if (start?.closest('pre,code,.visual-code-editor') || end?.closest('pre,code,.visual-code-editor')) return false;
    const startBlock = start?.closest('[data-visual-block]');
    const endBlock = end?.closest('[data-visual-block]');
    return startBlock === endBlock;
  }
  async function insertPicture(file, range, target, generation) {
    if (!file || !window.desktop?.stageImage || generation !== documentGeneration
        || editingSurface !== preview || !preview.isContentEditable || saving || pictureBusy) return;
    if (target) {
      const cell = tableCellAt(target);
      if (!target.isConnected || !preview.contains(target) || target.closest('pre,code')
          || (!cell?.hasAttribute('data-direct-table-cell') && protectedEditTarget(target))) return;
    } else if (!acceptablePictureRange(range)) return;
    if (!file.size || file.size > maxPictureBytes) { pictureError(); return; }
    const sourceSnapshot = source.value;
    const previewSnapshot = preview.innerHTML;
    const pictureContextCurrent = () => generation === documentGeneration && source.value === sourceSnapshot
      && preview.innerHTML === previewSnapshot && editingSurface === preview && preview.isContentEditable && !saving;
    if (pictureErrorVisible) {
      saveError.hidden = true;
      pictureErrorVisible = false;
    }
    pictureBusy = true;
    let stagedName = null;
    let inserted = false;
    updateDirty();
    updateTools();
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const extension = pictureExtension(bytes);
      if (!extension || !pictureContextCurrent()
          || (target ? !target.isConnected : !acceptablePictureRange(range))) {
        if (!extension) pictureError();
        return;
      }
      const validationUrl = URL.createObjectURL(file);
      let validationTimeout;
      try {
        const probe = new Image();
        await Promise.race([new Promise((resolve, reject) => {
          probe.onload = resolve;
          probe.onerror = () => reject(new Error('The selected file is not a readable picture.'));
          probe.src = validationUrl;
        }), new Promise((_, reject) => {
          validationTimeout = setTimeout(() => reject(new Error('Picture decoding timed out.')), 15000);
        })]);
        if (!probe.naturalWidth || !probe.naturalHeight || probe.naturalWidth * probe.naturalHeight > maxPicturePixels) {
          throw new Error('Invalid image dimensions.');
        }
      } finally {
        clearTimeout(validationTimeout);
        URL.revokeObjectURL(validationUrl);
      }
      if (!pictureContextCurrent()
          || (target ? !target.isConnected : !acceptablePictureRange(range))) return;
      const name = `mv-${imageUuid()}.${extension}`;
      const path = `assets/${name}`;
      stagedName = name;
      const result = await window.desktop.stageImage(name, bytes);
      if (result === false) { pictureError(); return; }
      if (!pictureContextCurrent()
          || (target ? !target.isConnected : !acceptablePictureRange(range))) {
        return;
      }
      // What a failed insertion puts back belongs to the part shown now.
      if (putBackEditorText() || !previewIsCurrent()) {
        redrawVisualOutOfStep();
        pictureError();
        return;
      }
      window.markdownVisionReader.stageImagePreview(path, file);
      if (target) {
        range = document.createRange();
        range.selectNode(target);
      }
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      const before = visualSnapshot();
      const image = document.createElement('img');
      image.src = window.markdownVisionReader.resolveImage(path);
      image.alt = target ? target.alt : file.name.replace(/\.[^.]+$/, '').replace(/[\r\n\t]/g, ' ').trim();
      if (target) {
        target.replaceWith(image);
        range = document.createRange();
        range.setStartAfter(image);
        range.collapse(true);
      } else {
        range.deleteContents();
        range.insertNode(image);
        range.setStartAfter(image);
        range.collapse(true);
      }
      selection.removeAllRanges();
      selection.addRange(range);
      markVisualDomDirty(image);
      if (!syncVisualDraft() || !source.value.includes(name)) {
        restoreVisualSnapshot(before);
        pictureError();
        return;
      }
      pictureTarget = null;
      inserted = true;
    } finally {
      if (stagedName && !inserted) {
        window.markdownVisionReader.discardStagedImagePreview(`assets/${stagedName}`);
        try { await window.desktop.discardStagedImage?.(stagedName); } catch { /* Best-effort cleanup of an abandoned image. */ }
      }
      pictureBusy = false;
      updateDirty();
      updateTools();
    }
  }
  pictureButton.addEventListener('click', () => {
    pictureTarget = pictureTarget?.isConnected ? pictureTarget : null;
    pictureRange = pictureTarget ? null : visualRange()?.cloneRange() || null;
    if (!pictureTarget && !acceptablePictureRange(pictureRange)) return;
    pictureGeneration = documentGeneration;
    pictureFile.click();
  });
  pictureFile.addEventListener('change', () => {
    const file = pictureFile.files[0];
    pictureFile.value = '';
    void insertPicture(file, pictureRange, pictureTarget, pictureGeneration).catch(pictureError);
  });
  tools.addEventListener('click', (event) => {
    const command = event.target.closest('[data-command]')?.dataset.command;
    if (command) runCommand(command);
  });
  document.querySelectorAll('.editor-views [data-view]').forEach((button) => {
    button.addEventListener('mousedown', (event) => { if (event.button === 0) event.preventDefault(); });
    button.addEventListener('click', () => { void showView(button.dataset.view); });
  });
  function applyPagedDocumentReplacement(editor, selection, insertion) {
    replaceStoredSelection(editor, selection, insertion, () => {
      showVisualBesideSource();
      scheduleCounterpart(80);
    });
  }

  // What is typed while a selection is being replaced in the store goes after
  // the text that replaces it.
  let storedReplacement = null;
  window.addEventListener('keydown', (event) => {
    if (!(storedReplacement || historySteps) || !active || event.isComposing || event.metaKey
        || ((event.ctrlKey || event.altKey) && !event.getModifierState('AltGraph'))
        || !(event.key.length === 1 || ['Enter', 'Backspace', 'Delete'].includes(event.key))) return;
    const inVisual = preview.contains(event.target);
    if (!inVisual && event.target !== source && event.target !== document.body) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (storedReplacement) addToStoredReplacement(event.key, inVisual);
    else heldTyping.push({ key: event.key });
  }, true);

  function addToStoredReplacement(key, inVisual) {
    if (key === 'Enter') storedReplacement.text += inVisual ? '\n\n' : '\n';
    else if (key === 'Backspace') storedReplacement.text = storedReplacement.text.replace(/[^]$/u, '');
    else if (key !== 'Delete') storedReplacement.text += key;
  }

  function replaceStoredSelection(editor, selection, insertion, show) {
    const replacement = storedReplacement = { text: insertion.replace(/\r\n?/g, '\n') };
    pagedInputPending = true;
    source.readOnly = true;
    void (async () => {
      let result;
      let { end, revision } = selection;
      for (let stored = null; stored !== replacement.text;) {
        stored = replacement.text;
        result = await editor.replaceSourceRange(selection.start, end, stored, { baseRevision: revision });
        revision = result.revision;
        if (editor !== pagedEditor) return;
        end = selection.start + stored.length;
      }
      storedReplacement = null;
      pagedDocumentSelection = null;
      showEditorText(result.window);
      source.setSelectionRange(result.window.selectionStart, result.window.selectionEnd);
      sourceRevision += 1;
      updateDirty(true);
      show(result.window);
    })().catch((error) => {
      if (editor !== pagedEditor) return;
      if (error?.name === 'StaleEditError') {
        void putInStaleInput(editor, { text: replacement.text });
        return;
      }
      pagedInputError = true;
      saveError.textContent = interfaceText('Could not save the draft. Your edits are still open.');
      saveError.hidden = false;
    }).finally(() => {
      if (storedReplacement === replacement) storedReplacement = null;
      if (editor !== pagedEditor) return;
      pagedInputPending = false;
      source.readOnly = pagedInputError;
      updateTools();
      updateCursor();
    });
  }

  // One input-method composition is one undo step.
  let sourceComposition = 0;
  source.addEventListener('compositionstart', () => { sourceComposition += 1; });
  source.addEventListener('compositionstart', () => { if (!putBackEditorText()) standInForSelection(); });
  source.addEventListener('beforeinput', (event) => {
    if (event.cancelable && putBackEditorText()) {
      event.preventDefault();
      return;
    }
    if (pagedDocumentSelection && (event.inputType === 'historyUndo' || event.inputType === 'historyRedo')) {
      pagedDocumentSelection = null;
    }
    if (pagedDocumentSelection && pagedEditor) {
      if (!event.cancelable) return;
      event.preventDefault();
      const selection = pagedDocumentSelection;
      const editor = pagedEditor;
      const insertion = ['deleteContentBackward', 'deleteContentForward'].includes(event.inputType) ? ''
        : event.inputType === 'insertParagraph' || event.inputType === 'insertLineBreak' ? '\n'
          : ['insertText', 'insertReplacementText', 'insertFromPaste'].includes(event.inputType)
            ? event.data ?? event.dataTransfer?.getData('text/plain') : null;
      if (typeof insertion !== 'string') return;
      if (pagedInputPending) {
        // The edit before Select All is stored first.
        source.readOnly = true;
        void storePendingEdits().then(() => {
          if (editor !== pagedEditor) return;
          source.readOnly = pagedInputError;
          const current = pagedDocumentSelection;
          if (!pagedInputError && current?.revision === editor.revision) applyPagedDocumentReplacement(editor, current, insertion);
        });
        return;
      }
      if (selection.revision !== editor.revision) return;
      applyPagedDocumentReplacement(editor, selection, insertion);
      return;
    }
    if (pagedEditor && event.cancelable && !pagedInputPending
        && supportsPagedDocumentSelection(pagedEditor)
        && ['insertText', 'insertReplacementText', 'insertFromPaste'].includes(event.inputType)) {
      const insertion = event.data ?? event.dataTransfer?.getData('text/plain');
      const maxBuffer = window.MarkdownVisionPagedSourceEditor.MAX_EDIT_BUFFER_CHARS;
      if (typeof insertion === 'string'
          && source.value.length - (sourceSelectionEnd() - source.selectionStart) + insertion.length > maxBuffer) {
        event.preventDefault();
        applyPagedDocumentReplacement(pagedEditor, {
          start: pagedEditor.start + source.selectionStart,
          end: pagedEditor.start + sourceSelectionEnd(),
          revision: pagedEditor.revision,
        }, insertion);
        return;
      }
    }
    if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
      event.preventDefault();
      runCommand(event.inputType === 'historyUndo' ? 'undo' : 'redo');
      return;
    }
    if (pagedEditor) {
      pagedInputHistoryGroup = event.inputType === 'insertText' && event.data && !/[\r\n]/.test(event.data)
        ? 'typing'
        : event.inputType === 'deleteContentBackward' ? 'delete-backward'
          : event.inputType === 'deleteContentForward' ? 'delete-forward'
            : event.inputType === 'insertCompositionText' ? `composition:${sourceComposition}` : null;
      pagedInputHistoryStart = pagedInputHistoryGroup
        ? Math.min(pagedEditor.length, pagedEditor.start + source.selectionStart) : null;
      // A drop goes in where it lands and replaces nothing.
      if (!/^insertFromDrop$|^deleteByDrag$/.test(event.inputType)) standInForSelection();
    }
  });
  source.addEventListener('input', (event) => {
    if (!event.isComposing && source.value.includes('\r')) {
      // Inserted text may bring line endings that a text box's own do not have.
      const text = source.value;
      const lf = (part) => part.replace(/\r\n?/g, '\n');
      const { selectionStart, selectionEnd, selectionDirection, scrollTop } = source;
      source.value = lf(text);
      source.setSelectionRange(lf(text.slice(0, selectionStart)).length, lf(text.slice(0, selectionEnd)).length, selectionDirection);
      source.scrollTop = scrollTop;
    }
    if (pagedDocumentSelection && pagedEditor && !pagedInputPending) {
      showEditorText(pagedEditor);
      source.setSelectionRange(Math.max(0, pagedDocumentSelection.start - pagedEditor.start),
        Math.min(source.value.length, pagedDocumentSelection.end - pagedEditor.start),
        pagedDocumentSelection.direction);
      restrictionAnnouncement.textContent = interfaceText(
        'This selection is too large to edit in the current bounded source window. Reduce the selection and try again.'
      );
      return;
    }
    if (!pagedVisualInputDispatch) sourceRevision += 1;
    pagedSelectionExpansionSequence += 1;
    pagedRepageSequence += 1;
    if (pagedEditor) {
      const sequence = ++pagedInputSequence;
      const target = source.value;
      const historyOptions = { historyGroup: pagedInputHistoryGroup, historyStart: pagedInputHistoryStart,
        historyCaret: pagedEditor.start + source.selectionStart,
        contextEditOverride: pagedInputContextOverride, loaded: shownWindow };
      pagedInputContextOverride = null;
      pagedInputHistoryGroup = null;
      pagedInputHistoryStart = null;
      pagedInputPending = true;
      const editor = pagedEditor;
      const input = latestPagedInput = { loaded: shownWindow };
      const applyPromise = editor.applyInput(target, historyOptions);
      pagedInputPromise = applyPromise;
      void applyPromise.then(() => {
        if (sequence !== pagedInputSequence) return;
        pagedInputPending = false;
        renewWholeDocumentSelection();
        // If one input snapshot failed (for example under memory pressure), a
        // later snapshot contains the complete textarea value. Retry from the
        // last committed revision and clear the transient error once it lands.
        if (pagedInputError && !source.readOnly) {
          pagedInputError = false;
          saveError.hidden = true;
        }
        updateDirty();
        updateTools();
        updateCursor();
        schedulePagedRepage();
      }).catch((error) => {
        if (error?.name === 'StaleEditError') {
          if (sequence === pagedInputSequence) pagedInputPending = false;
          // The last input in a window has all that was typed there.
          if (input === latestPagedInput || input.loaded !== latestPagedInput?.loaded) void putInStaleInput(editor, error.edit);
          return;
        }
        if (sequence !== pagedInputSequence) return;
        pagedInputPending = false;
        pagedInputError = true;
        saveError.textContent = interfaceText('Could not save the draft. Your edits are still open.');
        saveError.hidden = false;
        updateDirty();
      });
    }
    if (/\.json$/i.test(fileName)) { selectJsonField(source); scheduleJsonValidation(source); updateStandaloneJsonColors(); }
    else selectJsonField(null);
    updateDirty(true);
    clearTimeout(previewTimer);
    if (isSplit(panes.dataset.view)) previewTimer = setTimeout(updatePreview, 180);
    updateCursor();
    scheduleCounterpart(260);
  });
  source.addEventListener('focus', () => {
    lastFocusedCodeEditor = null;
    selectJsonField(/\.json$/i.test(fileName) ? source : null);
    hideRestriction();
    editingSurface = source;
    updateTools();
    scheduleCounterpart();
  });
  preview.addEventListener('focusin', (event) => {
    lastFocusedCodeEditor = event.target.matches('.visual-code-editor') ? event.target : null;
    updatePreview();
    selectJsonField(event.target);
    if (event.target.matches('[data-direct-table-cell]')) {
      const block = event.target.closest('[data-visual-block]');
      block.querySelectorAll('[data-table-selected]').forEach((cell) => delete cell.dataset.tableSelected);
      event.target.dataset.tableSelected = 'true';
      hideRestriction();
    }
    if (event.target.matches('.visual-code-editor')) {
      visitedCodeEditors.add(event.target);
      hideRestriction();
    }
    editingSurface = preview;
    updateTools();
    scheduleCounterpart();
  });
  preview.addEventListener('pointerover', (event) => {
    if (!active || !preview.isContentEditable) return;
    const field = event.target.closest('.visual-code-editor[data-json]');
    if (field) selectJsonField(field);
  });
  preview.addEventListener('beforeinput', (event) => {
    if (visualCommandActive) return;
    if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
      if (event.cancelable) {
        event.preventDefault();
        void stepPagedHistory(event.inputType === 'historyUndo' ? 'undo' : 'redo');
      }
      return;
    }
    if (event.target.matches('[data-direct-table-cell]')) {
      if (event.inputType.startsWith('format')) {
        event.preventDefault();
        return;
      }
      return;
    }
    if (event.target.matches('.visual-code-editor')) {
      return;
    }
    if (event.target.matches('[data-editable-list-link]')) {
      const region = regionOf(event.target);
      const range = currentVisualRange();
      if (region.kind === 'code') return;
      if (event.inputType.startsWith('format')) { event.preventDefault(); return; }
      if (event.inputType === 'insertParagraph') {
        event.preventDefault();
        if (region.kind === 'text' || region.kind === 'heading') splitVisualRegion(event.target);
        else document.execCommand('insertLineBreak');
        return;
      }
      if (event.inputType.startsWith('delete') && range?.collapsed && event.target.contains(range.startContainer)) {
        const offset = textOffset(event.target, range.startContainer, range.startOffset);
        const forward = event.inputType.endsWith('Forward');
        if (forward ? offset >= event.target.textContent.length : offset === 0) {
          event.preventDefault();
          joinVisualRegions(event.target, forward);
          return;
        }
      }
      hideRestriction();
      insertWithVisualTypingMarks(event, range);
      return;
    }
    const caret = currentVisualRange();
    if (event.inputType.startsWith('delete') && caret?.collapsed) {
      const [block] = selectedVisualBlocks(caret);
      const forward = event.inputType.endsWith('Forward');
      const neighbor = forward ? block?.nextElementSibling : block?.previousElementSibling;
      if (neighbor?.matches('.visual-protected-block') && !block.matches('.visual-protected-block')) {
        const offset = textOffset(block, caret.startContainer, caret.startOffset);
        if (forward ? offset >= block.textContent.length : offset === 0) {
          event.preventDefault();
          joinVisualBlocks(forward ? block : neighbor, forward ? neighbor : block);
          return;
        }
      }
    }
    if (event.inputType === 'insertLineBreak' && event.cancelable && nestedHolder(caret)) {
      event.preventDefault();
      if (openNestedEditing(caret)) document.execCommand('insertLineBreak');
      return;
    }
    const boundary = event.getTargetRanges?.()[0];
    let range = currentVisualRange();
    if (boundary && preview.contains(boundary.startContainer) && preview.contains(boundary.endContainer)) {
      range = document.createRange();
      range.setStart(boundary.startContainer, boundary.startOffset);
      range.setEnd(boundary.endContainer, boundary.endOffset);
    }
    const target = protectedEditTarget(event.target, range);
    if (target) {
      showRestriction(target);
      if (event.cancelable) {
        event.preventDefault();
        return;
      }
    } else {
      hideRestriction();
      if (insertWithVisualTypingMarks(event, range)) return;
    }
  });
  preview.addEventListener('compositionstart', ({ target }) => {
    if (target.matches('.visual-code-editor')) target.classList.add('code-composing');
  });
  preview.addEventListener('compositionend', ({ target }) => {
    if (!target.matches('.visual-code-editor')) return;
    target.classList.remove('code-composing');
    updateCodeColors(target);
  });
  preview.addEventListener('input', (event) => {
    if (visualCommandActive) return;
    visualInputSequence += 1;
    visualDomDirty = true;
    const selectionNode = window.getSelection()?.anchorNode;
    const changedBlock = event.target.closest?.('[data-visual-block]')
      || (selectionNode?.nodeType === Node.ELEMENT_NODE ? selectionNode : selectionNode?.parentElement)
        ?.closest('[data-visual-block]');
    if (changedBlock) visualDirtyBlocks.add(changedBlock.dataset.visualBlock);
    else for (const id of visualBlocks.keys()) visualDirtyBlocks.add(id);
    if (event.target.matches('.visual-code-editor')) {
      resizeCodeEditor(event.target);
      if (event.target.matches('[data-json]')) scheduleJsonValidation(event.target);
    }
    syncVisualDraft();
    updateTools();
    scheduleCounterpart();
  });
  preview.addEventListener('keydown', (event) => {
    if (exitVisualCodeBlock(event)) {
      event.preventDefault();
      return;
    }
    if (event.key === 'Tab' && !event.isComposing && !event.altKey && !event.ctrlKey && !event.metaKey
        && (indentVisualListItem(event.target, event.shiftKey)
          || (event.target.matches('[data-mv-text]') && indentVisualRegion(event.target, event.shiftKey)))) {
      event.preventDefault();
      return;
    }
    if (!event.isComposing && event.target === jsonField && event.altKey && event.key === 'Enter') {
      event.preventDefault();
      showJsonResult(jsonField);
      jsonField.closest('pre').scrollIntoView({ block: 'end', inline: 'nearest' });
      const state = jsonState(jsonField);
      if (!state.jump.disabled) state.jump.focus();
      else if (!state.format.disabled) state.format.focus();
      else state.status.focus();
      return;
    }
    if (!event.isComposing && event.target === jsonField && event.key === 'Enter'
        && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      insertJsonNewline(jsonField);
      return;
    }
    if (event.altKey && event.key === 'Enter' && event.target.matches('[data-editable-list-link]')) {
      const cell = event.target.closest('[data-visual-edit="table-cell"],[data-visual-edit="table-cell-nested"]');
      if (cell) {
        event.preventDefault();
        runVisualEdit(cell);
        return;
      }
    }
    if (event.target.matches('[data-direct-table-cell]')) {
      if (event.isComposing) return;
      if (event.altKey && event.key === 'Enter') {
        event.preventDefault();
        const span = displayedBlock(event.target);
        if (span) editVisualTableCell(span, event.target, event);
        return;
      }
      if (!(event.ctrlKey || event.metaKey) || !['z', 'y', 'b', 'i'].includes(event.key.toLowerCase())) return;
    }
    if (event.target.matches('.visual-code-editor')
        && (!(event.ctrlKey || event.metaKey) || !['y', 'z'].includes(event.key.toLowerCase()))) return;
    if (!event.isComposing && event.altKey && event.key === 'Enter') {
      const anchor = window.getSelection().anchorNode;
      if (editDirectListItem(anchor?.nodeType === Node.ELEMENT_NODE ? anchor : anchor?.parentElement)) {
        event.preventDefault();
      } else {
        const target = protectedEditTarget(event.target);
        if (target) {
          event.preventDefault();
          showRestriction(target, true);
        }
      }
      return;
    }
    if (!event.isComposing && ['Enter', ' '].includes(event.key)
        && event.target.matches('td[data-visual-edit],th[data-visual-edit],img[tabindex]')) {
      event.preventDefault();
      if (event.target.dataset.visualEdit === 'table-cell-source') showRestriction(event.target, true);
      else runVisualEdit(event.target);
      return;
    }
    if (event.isComposing || !(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    const command = key === 'z' ? (event.shiftKey ? 'redo' : 'undo')
      : ({ b: 'bold', i: 'italic', k: 'link', y: 'redo' })[key];
    if (!command) return;
    event.preventDefault();
    runCommand(command);
  });
  preview.addEventListener('paste', (event) => {
    if (event.target.matches('.visual-code-editor')) return;
    const image = [...event.clipboardData.items].find((item) => item.kind === 'file' && item.type.startsWith('image/'))?.getAsFile();
    if (image && !saving && window.desktop?.stageImage && editingSurface === preview && preview.isContentEditable) {
      event.preventDefault();
      void insertPicture(image, visualRange()?.cloneRange(), null, documentGeneration).catch(pictureError);
      return;
    }
    event.preventDefault();
    const inputSequence = visualInputSequence;
    const text = event.clipboardData.getData('text/plain');
    if (/[\r\n]\s*\S/.test(text.trim())) {
      const range = currentVisualRange();
      const holder = nestedHolder(range);
      const field = regionOfRange(range) || (holder?.matches('li,blockquote') && openNestedEditing(range));
      if (field && pasteLinesInRegion(field, text)) {
        updateTools();
        return;
      }
    }
    document.execCommand('insertText', false, event.target.matches('[data-editable-list-link]:not(code)')
      ? text.replace(/[\r\n]+/g, ' ') : text);
    // Some platform clipboard implementations mutate the contenteditable
    // without dispatching the matching input event. In that case, commit the
    // paste and create one explicit Visual undo step here.
    if (visualInputSequence === inputSequence) {
      visualDomDirty = true;
      const selectionNode = window.getSelection()?.anchorNode;
      const changedBlock = event.target.closest?.('[data-visual-block]')
        || (selectionNode?.nodeType === Node.ELEMENT_NODE ? selectionNode : selectionNode?.parentElement)
          ?.closest('[data-visual-block]');
      if (changedBlock) visualDirtyBlocks.add(changedBlock.dataset.visualBlock);
      else for (const id of visualBlocks.keys()) visualDirtyBlocks.add(id);
      syncVisualDraft();
      updateTools();
      updateCursor();
      scheduleCounterpart();
    }
  });
  preview.addEventListener('dragover', (event) => {
    if ([...(event.dataTransfer?.items || [])].some((item) => item.kind === 'file' && item.type.startsWith('image/'))) {
      event.preventDefault();
    }
  });
  preview.addEventListener('drop', (event) => {
    if (event.target.matches('.visual-code-editor') && event.dataTransfer.files.length) {
      event.preventDefault();
      return;
    }
    if (!event.target.matches('.visual-code-editor')) {
      event.preventDefault();
      const file = [...event.dataTransfer.files].find((item) => item.type.startsWith('image/'));
      const position = document.caretPositionFromPoint?.(event.clientX, event.clientY);
      const range = document.caretRangeFromPoint?.(event.clientX, event.clientY)
        || (position && document.createRange());
      if (range && position) range.setStart(position.offsetNode, position.offset);
      if (range) range.collapse(true);
      if (file && range && !saving && editingSurface === preview && preview.isContentEditable && window.desktop?.stageImage) {
        void insertPicture(file, range, null, documentGeneration).catch(pictureError);
      }
    }
  });
  preview.addEventListener('click', (event) => {
    const clickedImage = event.target.closest('img');
    pictureTarget = clickedImage || null;
    if (active && editingSurface === preview) updateTools();
    if (event.target.matches('.visual-code-editor[data-json]') && event.target !== jsonField) {
      selectJsonField(event.target);
    }
    if (event.target.closest('[data-direct-table-cell]')) {
      hideRestriction();
      const asset = event.target.closest('a,img');
      if (asset) {
        event.preventDefault();
        runVisualEdit(event.target, event);
      }
      return;
    }
    if (event.target.closest('[data-editable-list-link]')) {
      if (event.target.closest('a,summary')) event.preventDefault();
      hideRestriction();
      const link = event.target.closest('a:not(.footnote-ref a)');
      const selection = currentVisualRange();
      if (clickedImage) editRegionImage(clickedImage);
      else if (link && (!selection || selection.collapsed)) {
        const range = document.createRange();
        range.selectNodeContents(link);
        visualLinkCommand(range);
      }
      return;
    }
    const control = event.target.closest('[data-visual-edit]');
    const asset = event.target.closest('a,img');
    if (!control && !asset) return;
    if (control?.dataset.visualEdit !== 'table-cell-source' || asset?.closest('a')) event.preventDefault();
    const target = !control && restrictionFor(event.target);
    if (target) showRestriction(target);
    else runVisualEdit(event.target, event);
  });
  preview.addEventListener('dblclick', (event) => {
    if (event.target.closest('a,img,button,input,select,textarea,[data-visual-edit],[data-editable-list-link]')) return;
    const target = restrictionFor(event.target);
    if (target) showRestriction(target);
    else editDirectListItem(event.target);
  });
  for (const eventType of ['copy', 'cut']) {
    source.addEventListener(eventType, event => {
      if (!pagedDocumentSelection) return;
      event.preventDefault();
      restrictionAnnouncement.textContent = interfaceText(
        'This selection is too large to edit in the current bounded source window. Reduce the selection and try again.'
      );
    });
  }
  source.addEventListener('click', updateCursor);
  source.addEventListener('click', schedulePagedRepage);
  source.addEventListener('keyup', () => {
    capturePagedSelection();
    updateCursor();
    schedulePagedRepage();
    schedulePagedSelectionExpansion();
  });
  source.addEventListener('select', () => {
    capturePagedSelection();
    updateTools();
    schedulePagedSelectionExpansion();
    if (source.value.length >= slowSelectionChars && source.selectionStart === 0 && source.selectionEnd === source.value.length
        && (pagedDocumentSelection?.whole || (pagedEditor && pagedEditor.start === 0 && pagedEditor.end >= pagedEditor.length))) selectAllSource();
  });
  source.addEventListener('keydown', (event) => {
    if (pagedEditor && !event.altKey && (event.ctrlKey || event.metaKey)
        && event.key.toLowerCase() === 'a' && pagedEditor.length > source.value.length
        && supportsPagedDocumentSelection(pagedEditor)) {
      event.preventDefault();
      pagedDocumentSelection = { start: 0, end: pagedEditor.length, whole: true,
        direction: 'forward', revision: pagedEditor.revision };
      pagedSelectionExpansionSequence += 1;
      pagedEditor.setSelection(0, pagedEditor.length, 'forward');
      selectAllSource();
      restrictionAnnouncement.textContent = interfaceText(
        'The selection extends beyond the visible source. Typing replaces the entire selection.'
      );
      updateTools();
      return;
    }
    if (pagedEditor && !event.altKey && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a'
        && !pagedDocumentSelection && source.value.length >= slowSelectionChars) {
      event.preventDefault();
      selectAllSource();
      return;
    }
    // Escape leaves the text box's selection as it is, so it stays whole.
    if (pagedDocumentSelection && (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)
        || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a'))) {
      pagedDocumentSelection = null;
    }
    if (event.isComposing) return;
    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      const key = event.key.toLowerCase();
      const historyCommand = key === 'z' ? (event.shiftKey ? 'redo' : 'undo') : key === 'y' ? 'redo' : null;
      if (historyCommand) {
        event.preventDefault();
        runCommand(historyCommand);
        return;
      }
    }
    if ((/\.json$/i.test(fileName) || plainTextDocument()) && event.key !== 'Tab') return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'b') { event.preventDefault(); runCommand('bold'); }
    else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'i') { event.preventDefault(); runCommand('italic'); }
    else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); runCommand('link'); }
    else if (event.key === 'Tab') {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const moved = !/\.json$/i.test(fileName) && !plainTextDocument() && indentSourceListItem(event.shiftKey);
      if (moved) {
        event.preventDefault();
        return;
      }
      if (event.shiftKey || moved === null) return;
      event.preventDefault();
      const start = source.selectionStart, end = sourceSelectionEnd();
      applySourceRangeEdit(start, end, '  ', { start: start + 2, end: start + 2, direction: 'none' });
    } else if (event.key === 'Enter' && source.selectionStart === source.selectionEnd) {
      const lineStart = source.value.lastIndexOf('\n', source.selectionStart - 1) + 1;
      if (pagedEditor?.start > 0 && lineStart === 0) return;
      const line = source.value.slice(lineStart, source.selectionStart);
      const list = line.match(/^(\s*)([-+*]|\d+\.)(?:\s+\[[ xX]\])?\s+(.*)$/);
      if (list) {
        event.preventDefault();
        if (!list[3]) {
          const markerStart = lineStart + list[1].length;
          applySourceRangeEdit(markerStart, source.selectionStart, '',
            { start: markerStart, end: markerStart, direction: 'none' });
        } else {
          const marker = /^\d+\.$/.test(list[2]) ? `${Number.parseInt(list[2], 10) + 1}.` : list[2];
          const task = /\s+\[[ xX]\]/.test(line) ? '[ ] ' : '';
          const start = source.selectionStart, text = `\n${list[1]}${marker} ${task}`;
          applySourceRangeEdit(start, source.selectionEnd, text,
            { start: start + text.length, end: start + text.length, direction: 'none' });
        }
      }
    }
  });
  document.addEventListener('markdownvision:documentchanged', (event) => {
    resetReaderMetrics();
    resetLargeReaderSectionIndex($('#markdownOutput'));
    // A selection of the previous document, still to be recorded, is void.
    if (readerPositionFrame !== null) cancelAnimationFrame(readerPositionFrame);
    readerPositionFrame = null;
    readerPosition = null;
    pendingReaderRestore = null;
    fileName = event.detail.name;
    pagedSavedRevision = event.detail.savedRevision ?? event.detail.documentStore?.revision ?? null;
    void pagedEditor?.dispose();
    pagedEditor = null;
    void parkedEditor?.dispose();
    parkedEditor = null;
    pagedDocumentSelection = null;
    pagedActivation = false;
    pagedRebindRequired = false;
    pagedRepageSequence += 1;
    pagedSelectionExpansionSequence += 1;
    source.readOnly = false;
    pagedInputPending = false;
    pagedInputError = false;
    shownWindow = latestPagedInput = null;
    heldTyping = [];
    pagedInputSequence += 1;
    editorStats.textContent = '';
    editedImages.clear();
    window.markdownVisionReader.clearStagedImagePreviews?.();
    if (!saving) void Promise.resolve(window.desktop?.clearStagedImages?.()).catch(() => {});
    documentId = event.detail.documentId || null;
    imageBase = event.detail.imageBase || '';
    documentGeneration += 1;
    sourceRevision += 1;
    pictureTarget = null;
    pictureRange = null;
    saved = false;
    saveError.hidden = true;
    pictureErrorVisible = false;
    source.value = '';
    sourceMaterialized = false;
    previewSource = null;
    visualScope = null;
    visualSectionIndex = null;
    visualReferenceRevision = null;
    previewReferences = null;
    waitingForVisualSection = false;
    updateDirty();
    if (active) setActive(true);
  });
  document.addEventListener('markdownvision:documentloadfinished', () => updateDirty());
  document.addEventListener('markdownvision:documentopencomplete', () => updateDirty());

  source.value = '';
  updateDirty();
})();
