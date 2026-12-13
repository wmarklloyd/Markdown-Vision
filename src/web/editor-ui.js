(() => {
  const $ = (selector) => document.querySelector(selector);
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
  const saveError = $('#editorSaveError');
  const pictureButton = $('#insertPicture');
  const pictureFile = $('#pictureFile');
  const current = window.markdownVisionReader?.getDocument();
  let batchedMarkdown = current?.batched === true;
  let original = current?.content || '';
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
  let showingDraft = false;
  let previewTimer = null;
  let previewSource = null;
  let visualBaseline = null;
  let visualScope = null;
  let visualSectionIndex = null;
  let visualReferenceRevision = null;
  let waitingForVisualSection = false;
  const sectionNavigation = $('#visualSectionNavigation');
  const previousSection = $('#visualPreviousSection');
  const nextSection = $('#visualNextSection');
  let visualBlocks = new Map();
  let visualRanges = new Map();
  let visualCodeOrigins = new Map();
  let nextCodeOrigin = 0;
  let nextDraftBlock = 0;
  let lastVisualHtml = '';
  let editingSurface = preview;
  let lastFocusedCodeEditor = null;
  const visualUndo = [];
  const visualRedo = [];
  let visualHistorySource = null;
  let visualInput = null;
  let restrictionAnchor = null;
  let visualCommandActive = false;
  let visualTypingMarks = null;
  let lastTyping = null;
  let pictureRange = null;
  let pictureTarget = null;
  let pictureGeneration = 0;
  const visitedCodeEditors = new WeakSet();
  let dividerGrabOffset = 0;
  const isSplit = (view) => view === 'split' || view === 'split-vertical';
  const isLargeMarkdownDocument = () => batchedMarkdown;
  const minSourceShare = Number(divider.getAttribute('aria-valuemin'));
  const maxSourceShare = Number(divider.getAttribute('aria-valuemax'));
  const normalizeMarkdown = (text) => text.replace(/\r\n?/g, '\n');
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
  const counterpartOverlay = document.createElement('div');
  counterpartOverlay.className = 'editor-search-overlay editor-counterpart-overlay';
  counterpartOverlay.setAttribute('aria-hidden', 'true');
  document.body.append(counterpartOverlay);
  const jsonErrorOverlay = document.createElement('div');
  jsonErrorOverlay.className = 'editor-search-overlay editor-json-error-overlay';
  jsonErrorOverlay.setAttribute('aria-hidden', 'true');
  document.body.append(jsonErrorOverlay);
  let counterpartFieldMark = null;
  const wordSegmenter = typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'word' })
    : null;
  const scriptWithoutWordSpaces = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u;
  let lastCountedSource = null;
  let wordCountResult = null;
  let wordCountTimer = null;
  let pendingWordEdit = null;

  function fenceCode(text) {
    const length = (text.match(/\x60+/g) || []).reduce((max, run) => Math.max(max, run.length + 1), 3);
    const delimiter = '\x60'.repeat(length);
    return `${delimiter}\n${text}\n${delimiter}`;
  }

  function inlineCodeMarkdown(text) {
    const length = (text.match(/\x60+/g) || []).reduce((max, run) => Math.max(max, run.length + 1), 1);
    const delimiter = '\x60'.repeat(length);
    const pad = /^\x60|\x60$/.test(text) || (text.startsWith(' ') && text.endsWith(' ') && text.trim()) ? ' ' : '';
    return delimiter + pad + text + pad + delimiter;
  }

  function closedCodeBlock(text) {
    const lines = text.split('\n');
    const opener = window.markdownVisionReader.readCodeFence(lines[0]);
    const closer = opener && lines.length > 1 && window.markdownVisionReader.readCodeFence(lines.at(-1), opener[1]);
    if (closer) return { opener, closer, body: lines.slice(1, -1).join('\n') };
    if (opener) return { opener, closer: null, body: lines.slice(1).join('\n') };
    if (lines.length && lines.every((line) => !line.trim() || codeIndentWidth(line))) {
      return { indented: true, body: lines.map((line) => {
        const width = codeIndentWidth(line);
        return width ? line.slice(width) : '';
      }).join('\n') };
    }
    return null;
  }

  function codeIndentWidth(line) {
    return line.startsWith('\t') ? 1 : line.startsWith('    ') ? 4 : 0;
  }

  function updateCodeBody(text, body) {
    const code = closedCodeBlock(text);
    if (!code || code.body === body) return text;
    if (code.indented) {
      const original = text.split('\n');
      const before = code.body.split('\n');
      const firstIndented = original.find((line) => codeIndentWidth(line));
      const defaultIndent = firstIndented?.slice(0, codeIndentWidth(firstIndented)) || '    ';
      const after = body.split('\n');
      let prefix = 0;
      while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix += 1;
      let suffix = 0;
      while (suffix < before.length - prefix && suffix < after.length - prefix
          && before[before.length - suffix - 1] === after[after.length - suffix - 1]) suffix += 1;
      return after.map((line, index) => {
        if (index < prefix) return original[index];
        if (index >= after.length - suffix) return original[before.length - (after.length - index)];
        const oldLine = index < before.length - suffix ? original[index] : '';
        return (oldLine?.slice(0, codeIndentWidth(oldLine)) || defaultIndent) + line;
      }).join('\n');
    }
    const { opener, closer } = code;
    const marker = opener[1][0];
    const width = body.split('\n').reduce((longest, line) => {
      const run = line.match(/^(\x60+|~+)[ \t]*$/)?.[1];
      return run?.[0] === marker ? Math.max(longest, run.length + 1) : longest;
    }, opener[1].length);
    const opening = marker.repeat(width) + opener[2];
    if (!closer) return opening + '\n' + body;
    const closingWidth = Math.max(width, closer[1].length);
    return [opening, body, marker.repeat(closingWidth) + closer[2]].join('\n');
  }

  const codeMirrors = new WeakMap();
  const standaloneJsonMirror = $('#standaloneJsonColors');
  let standaloneJsonColorsSource = null;

  function scrollStandaloneJsonColors() {
    standaloneJsonMirror.scrollTop = source.scrollTop;
    standaloneJsonMirror.scrollLeft = source.scrollLeft;
  }

  function updateStandaloneJsonColors() {
    if (!active || !/\.json$/i.test(fileName)) return;
    standaloneJsonMirror.style.width = `${source.clientWidth}px`;
    const value = source.value;
    if (value !== standaloneJsonColorsSource) {
      standaloneJsonColorsSource = value;
      standaloneJsonMirror.classList.add('syntax-code');
      const highlighted = window.markdownVisionReader.highlightCode(value, 'json');
      if (highlighted === null) standaloneJsonMirror.textContent = value;
      else standaloneJsonMirror.innerHTML = highlighted;
      if (value.endsWith('\n')) standaloneJsonMirror.append(' ');
    }
    scrollStandaloneJsonColors();
  }
  source.addEventListener('scroll', () => {
    if (!standaloneJsonMirror.hidden) scrollStandaloneJsonColors();
    if (jsonField === source) paintJsonIssues(source, jsonState(source).result?.issues);
  }, { passive: true });
  if (typeof ResizeObserver === 'function') new ResizeObserver(updateStandaloneJsonColors).observe(source);

  function updateCodeColors(field) {
    const wrapper = field.parentElement;
    const info = field.dataset.codeLanguage;
    if (!wrapper || field.classList.contains('code-composing')) return;
    const highlighted = window.markdownVisionReader.highlightCode(field.value, info);
    let mirror = codeMirrors.get(field);
    if (highlighted === null) {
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
    mirror.innerHTML = highlighted;
    for (const token of mirror.querySelectorAll('span[class]')) token.setAttribute('part', token.className);
    wrapper.classList.add('has-code-colors');
    scrollCodeColors(field, mirror);
  }

  function scrollCodeColors(field, mirror) {
    mirror.style.display = 'block';
    mirror.style.transform = `translate(${-field.scrollLeft}px, ${-field.scrollTop}px)`;
  }

  function resizeCodeEditor(field) {
    field.rows = field.value.split('\n').length;
    const widthMirror = field.parentElement.querySelector('.code-width-mirror');
    if (widthMirror) {
      // Keep measurement text out of editable snapshots and search offsets.
      const content = widthMirror.shadowRoot ?? widthMirror.attachShadow({ mode: 'open' });
      content.textContent = field.value;
    }
    updateCodeColors(field);
  }

  function jsonIndentUnit(text) {
    const indents = [...text.matchAll(/(?:^|\n)([ \t]+)\S/g)].map((match) => match[1]);
    if (indents.some((indent) => indent.startsWith('\t'))) return '\t';
    const widths = indents.map((indent) => indent.length).filter(Boolean);
    if (!widths.length) return '  ';
    let width = widths[0];
    for (const current of widths) {
      let remainder = current;
      while (remainder) [width, remainder] = [remainder, width % remainder];
    }
    return ' '.repeat(Math.min(width, 8));
  }

  function insertJsonNewline(field) {
    const { value, selectionStart: start, selectionEnd: end } = field;
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    const before = value.slice(lineStart, start);
    const after = value.slice(end);
    const base = before.match(/^[ \t]*/)[0];
    let inString = false;
    let escaped = false;
    for (const char of value.slice(0, start)) {
      if (inString && escaped) escaped = false;
      else if (inString && char === '\\') escaped = true;
      else if (char === '"') inString = !inString;
    }
    const opening = !inString && /[\[{][ \t]*$/.test(before);
    const closer = opening && /^[ \t]*[\]}]/.test(after);
    const indentation = base + (opening ? jsonIndentUnit(value) : '');
    const insertion = '\n' + indentation + (closer ? '\n' + base : '');
    const replacedEnd = closer ? end + after.match(/^[ \t]*/)[0].length : end;
    visualInput = visualSnapshot(lastVisualHtml);
    field.setRangeText(insertion, start, replacedEnd, 'end');
    const caret = start + 1 + indentation.length;
    field.setSelectionRange(caret, caret);
    field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertLineBreak' }));
  }

  function jsonStringError(text, opening) {
    for (let offset = opening + 1; offset < text.length; offset += 1) {
      if (text.charCodeAt(offset) < 32) return offset;
      if (text[offset] !== '\\') continue;
      offset += 1;
      if (text[offset] === 'u') {
        for (let digit = 0; digit < 4; digit += 1) {
          offset += 1;
          if (!/^[0-9a-f]$/i.test(text[offset] || '')) return offset;
        }
      } else if (!/^["\\/bfnrt]$/.test(text[offset] || '')) return offset;
    }
    return text.length;
  }

  // Read tokens without converting numbers or collapsing duplicate properties.
  // The explicit stack also handles inputs deeper than a recursive parser can.
  function analyzeJson(text, indent = '', selection = []) {
    const maxLength = 512_000;
    if (text.length > maxLength) return { limited: true, issues: [] };
    const tokenPattern = /[ \r\n\t]+|"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|true|false|null|[{}\[\]:,]/y;
    const stack = [{ next: 'value' }];
    const syntaxIssues = [];
    const duplicateIssues = [];
    let offset = 0;
    let previous = '';
    const pieces = [];
    const mappedSelection = [];
    let formatLength = 0;
    const addIssue = (list, start, end, kind) => {
      const limit = 300;
      if (list.at(-1)?.start === start && list.at(-1)?.end === Math.max(start, end)) return;
      if (list.length < limit) list.push({ start, end: Math.max(start, end), kind });
    };
    const isValue = (token) => token === '{' || token === '[' || token[0] === '"'
      || token === 'true' || token === 'false' || token === 'null' || /^-?(?:0|[1-9])/.test(token);
    const closeFrame = (frame, start, end, valid = true) => {
      if (!valid) addIssue(syntaxIssues, start, end, 'syntax');
      if (frame.close && stack.at(-1) === frame) stack.pop();
    };
    while (offset < text.length) {
      const start = offset;
      tokenPattern.lastIndex = offset;
      const token = tokenPattern.exec(text)?.[0];
      if (!token) {
        let end;
        if (text[start] === '"') {
          const bad = jsonStringError(text, start);
          const markedStart = bad < text.length ? bad : start;
          let cursor = Math.max(start + 1, bad + 1);
          let escaped = false;
          while (cursor < text.length) {
            const character = text[cursor++];
            if (escaped) escaped = false;
            else if (character === '\\') escaped = true;
            else if (character === '"') break;
          }
          end = cursor;
          addIssue(syntaxIssues, markedStart, Math.min(text.length, markedStart + 1), 'syntax');
        } else {
          end = start + 1;
          while (end < text.length && !/[ \r\n\t{}\[\]:,]/.test(text[end])) end += 1;
          addIssue(syntaxIssues, start, end, 'syntax');
        }
        offset = end;
        continue;
      }
      offset += token.length;
      if (/^[ \r\n\t]/.test(token[0])) continue;
      const kind = token[0];
      let reprocess = true;
      let attempts = 0;
      while (reprocess && attempts++ < 3) {
        reprocess = false;
        const frame = stack.at(-1);
        if (!frame) {
          addIssue(syntaxIssues, start, offset, 'syntax');
          break;
        }
        const closes = kind === frame.close;
        const isCloser = kind === '}' || kind === ']';
        switch (frame.next) {
          case 'firstKey':
          case 'key':
            if (kind === '}' && frame.next === 'firstKey') {
              closeFrame(frame, start, offset);
            } else if (kind === '"') {
              const key = JSON.parse(token);
              if (frame.keys.has(key)) addIssue(duplicateIssues, start, offset, 'duplicate');
              else frame.keys.add(key);
              frame.next = 'colon';
            } else {
              addIssue(syntaxIssues, start, offset, 'syntax');
              if (isCloser) closeFrame(frame, start, offset);
            }
            break;
          case 'colon':
            if (kind === ':') frame.next = 'value';
            else {
              addIssue(syntaxIssues, start, offset, 'syntax');
              if (isValue(token)) {
                frame.next = 'value';
                reprocess = true;
              } else if (isCloser) closeFrame(frame, start, offset);
            }
            break;
          case 'firstValue':
          case 'value':
            if (closes && frame.next === 'firstValue') {
              closeFrame(frame, start, offset);
            } else if (isValue(token)) {
              frame.next = frame.close ? 'separator' : 'end';
              if (kind === '{') stack.push({ close: '}', next: 'firstKey', keys: new Set(), start });
              if (kind === '[') stack.push({ close: ']', next: 'firstValue', start });
            } else {
              addIssue(syntaxIssues, start, offset, 'syntax');
              if (kind === ',') frame.next = frame.keys ? 'key' : 'value';
              else if (isCloser) closeFrame(frame, start, offset);
            }
            break;
          case 'separator':
            if (closes) closeFrame(frame, start, offset);
            else if (kind === ',') frame.next = frame.keys ? 'key' : 'value';
            else {
              addIssue(syntaxIssues, start, offset, 'syntax');
              if (isValue(token) && (!frame.keys || kind === '"')) {
                frame.next = frame.keys ? 'key' : 'value';
                reprocess = true;
              } else if (isCloser) closeFrame(frame, start, offset, true);
            }
            break;
          case 'end':
            addIssue(syntaxIssues, start, text.length, 'syntax');
            offset = text.length;
            break;
          default:
            addIssue(syntaxIssues, start, offset, 'syntax');
            break;
        }
      }
      if (indent) {
        const opens = kind === '{' || kind === '[';
        const closes = kind === '}' || kind === ']';
        const depth = Math.max(0, stack.length - 1 - Number(opens));
        const afterOpen = previous === '{' || previous === '[';
        let spacing = '';
        if ((closes && !afterOpen) || previous === ',' || (afterOpen && !closes)) {
          if (depth > 128) return { limited: true, issues: [] };
          spacing = '\n' + indent.repeat(depth);
        } else if (previous === ':') spacing = ' ';
        while (mappedSelection.length < selection.length && selection[mappedSelection.length] <= offset) {
          mappedSelection.push(formatLength + spacing.length + Math.max(0, selection[mappedSelection.length] - start));
        }
        formatLength += spacing.length + token.length;
        if (formatLength > maxLength) return { limited: true, issues: [] };
        pieces.push(spacing, token);
        previous = kind;
      }
    }
    if (stack.length > 1) {
      for (const frame of stack.slice(1)) addIssue(syntaxIssues, frame.start, frame.start + 1, 'syntax');
    } else if (stack[0]?.next !== 'end') {
      const position = Math.max(0, text.length - 1);
      addIssue(syntaxIssues, position, text.length, 'syntax');
    }
    const issues = [...syntaxIssues, ...duplicateIssues].sort((left, right) => left.start - right.start || left.end - right.end);
    const error = syntaxIssues[0]?.start;
    const duplicate = duplicateIssues[0]?.start;
    if (!indent || error !== undefined) return { error, duplicate, issues };
    while (mappedSelection.length < selection.length) mappedSelection.push(formatLength);
    return { duplicate, issues, formatted: pieces.join(''), selection: mappedSelection };
  }

  function jsonLocation(value, offset) {
    const preceding = value.slice(0, offset).split('\n');
    return { line: preceding.length, column: preceding.at(-1).length + 1 };
  }

  function paintJsonIssues(field, issues = []) {
    jsonErrorOverlay.replaceChildren();
    if (!field?.isConnected || field !== jsonField || !issues.length) return;
    withTextareaLayout(field, (text, origin) => {
      const bounds = field.getBoundingClientRect();
      const clip = (field === source ? source : preview).getBoundingClientRect();
      for (const issue of issues) {
        const range = document.createRange();
        range.setStart(text, Math.min(issue.start, text.length));
        range.setEnd(text, Math.min(Math.max(issue.end, issue.start), text.length));
        const rects = [...range.getClientRects()];
        if (!rects.length) rects.push(range.getBoundingClientRect());
        for (const rect of rects) {
          const left = Math.max(bounds.left, clip.left, bounds.left + rect.left - origin.left - field.scrollLeft);
          const top = Math.max(bounds.top, clip.top, bounds.top + rect.top - origin.top - field.scrollTop);
          const right = Math.min(bounds.right, clip.right, bounds.left + rect.right - origin.left - field.scrollLeft);
          const bottom = Math.min(bounds.bottom, clip.bottom, bounds.top + rect.bottom - origin.top - field.scrollTop);
          if (right < left || bottom <= top) continue;
          const mark = document.createElement('span');
          mark.className = issue.kind === 'duplicate' ? 'json-duplicate-issue' : 'json-syntax-issue';
          Object.assign(mark.style, {
            left: left + 'px', top: top + 'px', width: Math.max(3, right - left) + 'px', height: bottom - top + 'px'
          });
          jsonErrorOverlay.append(mark);
        }
      }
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

  function showJsonResult(field) {
    const state = jsonState(field);
    state.result = analyzeJson(field.value);
    const { error, duplicate, limited, issues = [] } = state.result;
    if (state.issueIndex >= issues.length) state.issueIndex = 0;
    const currentIssue = issues[state.issueIndex];
    const location = currentIssue ? jsonLocation(field.value, currentIssue.start) : {};
    const message = limited ? interfaceText('JSON block is too large to check.')
      : currentIssue?.kind === 'duplicate' ? interfaceText('Duplicate JSON key at line {line}, column {column}.', location)
      : currentIssue ? interfaceText('Invalid JSON at line {line}, column {column}.', location)
      : interfaceText('Valid JSON');
    if (state.status.textContent !== message) state.status.textContent = message;
    setInterfaceLanguage(state.status);
    state.status.dataset.state = error !== undefined ? 'error' : duplicate !== undefined || limited ? 'warning' : 'valid';
    state.jump.disabled = issues.length === 0;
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

  function jumpToJsonIssue(field) {
    if (!field || !(preview.contains(field) || (field === source && /\.json$/i.test(fileName)))) return;
    const state = jsonState(field);
    const issues = state.result?.issues || [];
    if (!issues.length) return;
    if (state.issueIndex >= issues.length) state.issueIndex = 0;
    const issue = issues[state.issueIndex];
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
    state.issueIndex = (state.issueIndex + 1) % issues.length;
    scheduleCounterpart();
  }

  function formatJsonField(field) {
    if (!field || !(preview.contains(field) || (field === source && /\.json$/i.test(fileName)))) return;
    const state = jsonState(field);
    const unit = jsonIndentUnit(field.value);
    const direction = field.selectionDirection;
    const result = analyzeJson(field.value, unit, [field.selectionStart, field.selectionEnd]);
    if (result.limited) {
      state.status.textContent = interfaceText('JSON block is too large to format.');
      setInterfaceLanguage(state.status);
      state.status.dataset.state = 'warning';
      return;
    }
    if (result.formatted === undefined) return;
    field.focus({ preventScroll: true });
    if (result.formatted === field.value) return;
    if (field !== source) visualInput = visualSnapshot(lastVisualHtml);
    field.value = result.formatted;
    field.setSelectionRange(...result.selection, direction);
    field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText' }));
  }

  function visualCodeText(block) {
    const editor = block.querySelector('.visual-code-editor');
    if (editor) return editor.value;
    // Chromium uses line-break elements when code is edited, and text newlines when it is loaded.
    const code = block.querySelector(':scope > code') || block;
    const text = code.querySelector('br,div') ? code.innerText : code.textContent;
    return block.dataset.codeTerminalNewline === 'true' ? text.replace(/\n$/, '') : text;
  }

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
      : field.innerText.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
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
        const length = (raw.match(/\x60+/g) || []).reduce((max, run) => Math.max(max, run.length + 1), 1);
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
        case 'BR': return '\n';
        case 'A': return '[' + value + '](' + node.getAttribute('href') + ')';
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
      return preserveWhitespace ? text : text.trim();
    };
    const block = (node, original) => {
      const tag = node.tagName;
      if (/^H[1-6]$/.test(tag)) return '#'.repeat(Number(tag[1])) + ' ' + lines(node);
      if (tag === 'BLOCKQUOTE') return lines(node).split('\n').map((line) => '> ' + line).join('\n');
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
          return prefix + task + lines(content).replace(/\n/g, ' ') + trailing;
        }).join('\n');
      }
      if (tag === 'TABLE') {
        const makeRow = (cells) => '| ' + cells.join(' | ') + ' |';
        const rows = Array.from(node.rows, (row) => Array.from(row.cells, (cell) => lines(cell).replace(/\n/g, ' ')));
        if (rows.length < 1) return '';
        const divider = Array.from(node.rows[0].cells, (cell) =>
          ({ center: ':---:', right: '---:' })[cell.style.textAlign] || '---');
        return [makeRow(rows[0]), makeRow(divider), ...rows.slice(1).map(makeRow)].join('\n');
      }
      if (node.hasAttribute('data-unfenced')) {
        return protectParagraph(Array.from(node.childNodes, inline).join(''), '  \n');
      }
      return protectParagraph(lines(node), preserveWhitespace ? '  \n' : '\n\n');
    };
    const protectParagraph = (text, lineBreak = '\n\n') => text
      .replace(/^([ \t]*)([#+-])(?=[ \t]|[#-])/gm, '$1\\$2')
      .replace(/^([ \t]*\d+)([.)])(?=[ \t])/gm, '$1\\$2')
      .replace(/\n/g, lineBreak);
    const paragraphs = [];
    const used = new Set();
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
        let text = span ? updateCodeBody(source.value.slice(span.start, span.end), codeEditor.value)
          : original && (original.locked || node.outerHTML === original.html) ? (original.rawSource ?? original.source) : block(node, original);
        const sourceEdits = [];
        if (original?.editableLinkLabels) {
          for (const label of [...original.editableLinkLabels].reverse()) {
            const field = node.querySelector('[data-editable-list-link="' + label.index + '"]');
            if (!field || field.textContent === label.text) continue;
            let value;
            if (label.codeSpan) {
              const raw = label.tableText ? field.textContent.replace(/\|/g, '\\|') : field.textContent;
              const longest = [...raw.matchAll(/\x60+/g)].reduce((max, match) => Math.max(max, match[0].length), 0);
              const marker = '\x60'.repeat(Math.max(label.codeSpan.length, longest + 1));
              const padded = /^\x60|\x60$/.test(raw) || (/^ .* $/.test(raw) && /[^ ]/.test(raw));
              value = marker + (padded ? ' ' + raw + ' ' : raw) + marker;
            } else if (label.htmlText) value = field.textContent.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            else value = field.textContent.replace(/([\\\x60*_[\]<>!&#~|])/g, '\\$1');
            if (label.tableText && !label.codeSpan) {
              value = value.replace(/^[ \t\u00a0]+|[ \t\u00a0]+$/g, (spaces) => '&#32;'.repeat(spaces.length));
            }
            if (label.quote || label.listPlain) {
              value = value.replace(/^(\s*)([-+=])/,'$1\\$2').replace(/^(\s*\d+)([.)])(?=\s|$)/, '$1\\$2');
            }
            sourceEdits.push({ start: label.start, end: label.end, value });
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
            const value = field.innerText.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
            if (value === cell.text) continue;
            let prefix = 0;
            while (prefix < cell.text.length && prefix < value.length && cell.text[prefix] === value[prefix]) prefix += 1;
            let suffix = 0;
            while (suffix < cell.text.length - prefix && suffix < value.length - prefix
                && cell.text[cell.text.length - suffix - 1] === value[value.length - suffix - 1]) suffix += 1;
            while (cell.positions[prefix] === null) prefix -= 1;
            while (cell.positions[cell.text.length - suffix] === null) suffix -= 1;
            const from = cell.positions[prefix];
            const to = cell.positions[cell.text.length - suffix];
            const inserted = value.slice(prefix, value.length - suffix)
              .replace(/([\\\x60*_[\]<>!&#~|])/g, '\\$1').replace(/\n/g, '<br>');
            sourceEdits.push({ start: cell.start + from, end: cell.start + to, value: inserted });
          }
        }
        for (const edit of sourceEdits.sort((left, right) => right.start - left.start)) {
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
    const trailing = baseline.slice(originals.at(-1).end - start);
    return markdown + trailing;
  }

  function replaceVisualSource(markdown) {
    if (!visualScope) return markdown;
    const value = source.value;
    return value.slice(0, visualScope.start) + markdown + value.slice(visualScope.end);
  }

  function updateDirty(knownChanged = false) {
    dirty = knownChanged || source.value !== original;
    const status = saving ? 'saving' : dirty ? 'unsaved' : saved ? 'saved' : '';
    dirtyLabel.textContent = status ? window.markdownVisionReader.saveStatusLabel(status) : '';
    saveButton.disabled = saving || pictureBusy || (!dirty && !!documentId);
    saveAsButton.disabled = saving || pictureBusy;
    if (active) updateWordCount();
    window.markdownVisionReader.updatePrintButton();
    if (searchQuery && (knownChanged || source.value !== searchDraft)) {
      clearTimeout(searchRefreshTimer);
      searchRefreshTimer = setTimeout(() => window.markdownVisionReader.refreshEditorSearch({ preserve: true }),
        isLargeMarkdownDocument() ? 500 : 100);
    }
  }

  function addWordRun(totals, run) {
    if (!scriptWithoutWordSpaces.test(run)) {
      totals.count++;
    } else if (!wordSegmenter) {
      totals.count++;
      totals.approximateRuns++;
    } else {
      for (const segment of wordSegmenter.segment(run)) if (segment.isWordLike) totals.count++;
    }
  }

  function countWords(text) {
    const totals = { count: 0, approximateRuns: 0 };
    for (const [run] of text.matchAll(/\S+/g)) addWordRun(totals, run);
    return totals;
  }

  function publishWordCount(text, totals) {
    wordCountResult = { text, ...totals };
    editorStats.textContent = totals.approximateRuns
      ? interfaceText('Approximate word count: {count}', { count: totals.count })
      : window.markdownVisionReader.wordCountLabel(totals.count);
  }

  function updateWordCount() {
    const text = source.value;
    if (text === lastCountedSource) return;
    clearTimeout(wordCountTimer);
    wordCountTimer = null;
    lastCountedSource = text;
    wordCountResult = null;
    if (text.length <= 1_000_000) {
      publishWordCount(text, countWords(text));
      return;
    }
    const totals = { count: 0, approximateRuns: 0 };
    const runs = text.matchAll(/\S+/g);
    // Let typing, selection and painting run between batches.
    function countBatch() {
      if (lastCountedSource !== text) return;
      const deadline = performance.now() + 5;
      do {
        const item = runs.next();
        if (item.done) {
          wordCountTimer = null;
          publishWordCount(text, totals);
          return;
        }
        addWordRun(totals, item.value[0]);
      } while (performance.now() < deadline);
      wordCountTimer = setTimeout(countBatch, 0);
    }
    wordCountTimer = setTimeout(countBatch, 120);
  }

  function captureWordEdit(event) {
    pendingWordEdit = null;
    if (event.isComposing) return;
    const { inputType } = event;
    const insertion = inputType === 'insertText';
    if (insertion ? !event.data || /[\r\n]/.test(event.data)
      : inputType !== 'deleteContentBackward' && inputType !== 'deleteContentForward') return;
    const result = wordCountResult;
    if (!result || result.text.length <= 1_000_000 || source.value !== result.text) return;
    let start = source.selectionStart;
    let end = source.selectionEnd;
    const inserted = insertion ? event.data : '';
    if (!insertion && start === end) {
      const backspace = inputType === 'deleteContentBackward';
      const target = backspace ? start - 1 : end;
      // Leave grapheme deletion to the browser and recount when the affected
      // range cannot be inferred from one ordinary ASCII character.
      if (!/^[\x00-\x7F]$/.test(result.text.charAt(target))) return;
      if (backspace) start--;
      else end++;
    }
    // The word counter segments non-whitespace runs independently. Include
    // both adjacent runs to account for words being joined or split.
    const localBudget = 4096;
    if (end - start + inserted.length > localBudget) return;
    let from = start;
    let to = end;
    while (from > 0 && !/\s/.test(result.text[from - 1])) {
      if (to - from === localBudget) return;
      from--;
    }
    while (to < result.text.length && !/\s/.test(result.text[to])) {
      if (to - from === localBudget) return;
      to++;
    }
    const before = result.text.slice(from, to);
    const after = before.slice(0, start - from) + inserted + before.slice(end - from);
    pendingWordEdit = { result, from, before, after, inputType, caret: start + inserted.length };
  }

  function applyWordEdit(event) {
    const edit = pendingWordEdit;
    pendingWordEdit = null;
    if (!edit || event.isComposing || event.inputType !== edit.inputType || edit.result !== wordCountResult) return;
    const text = source.value;
    if (text.length !== edit.result.text.length + edit.after.length - edit.before.length
        || source.selectionStart !== edit.caret || source.selectionEnd !== edit.caret
        || text.slice(edit.from, edit.from + edit.after.length) !== edit.after) return;
    const before = countWords(edit.before);
    const after = countWords(edit.after);
    lastCountedSource = text;
    publishWordCount(text, {
      count: edit.result.count - before.count + after.count,
      approximateRuns: edit.result.approximateRuns - before.approximateRuns + after.approximateRuns
    });
  }

  function showDraftInReader() {
    showingDraft = true;
    try {
      window.markdownVisionReader.showDocument(source.value, fileName, documentId, imageBase, true);
    } finally {
      showingDraft = false;
    }
  }

  function largeVisualSections() {
    if (!visualSectionIndex) {
      const sections = [...$('#markdownOutput').querySelectorAll(':scope > .large-markdown-section')]
        .map((node) => ({ start: Number(node.dataset.sourceStart), end: Number(node.dataset.sourceEnd) }))
        .filter(({ start, end }) => end > start);
      visualSectionIndex = { source: normalizeMarkdown(window.markdownVisionReader.getDocument()?.content || ''), sections };
    }
    const before = visualSectionIndex.source;
    const after = source.value;
    if (before === after) return visualSectionIndex.sections;
    let start = 0;
    while (start < before.length && start < after.length && before[start] === after[start]) start++;
    let oldEnd = before.length;
    let newEnd = after.length;
    while (oldEnd > start && newEnd > start && before[oldEnd - 1] === after[newEnd - 1]) {
      oldEnd--;
      newEnd--;
    }
    const delta = newEnd - oldEnd;
    const sections = visualSectionIndex.sections;
    const boundaries = sections.length ? [sections[0].start, ...sections.map(({ end }) => end)] : [];
    // Merge sections when a replacement crosses their boundary.
    const mapped = boundaries.filter((offset, index) => index === 0 || offset === before.length
      || offset <= start || offset >= oldEnd)
      .map((offset, index) => index === 0 ? offset : offset === before.length ? after.length
        : offset > start ? offset + delta : offset);
    visualSectionIndex = { source: after, sections: mapped.slice(1)
      .map((end, index) => ({ start: mapped[index], end })).filter(({ start, end }) => end > start) };
    return visualSectionIndex.sections;
  }

  function updateVisualSectionNavigation() {
    sectionNavigation.hidden = !visualScope || !isLargeMarkdownDocument();
    if (sectionNavigation.hidden) return;
    const sections = largeVisualSections();
    const first = sections.findIndex(({ end }) => end > visualScope.start);
    const last = sections.findIndex(({ end }) => end >= visualScope.end);
    previousSection.disabled = first <= 0;
    nextSection.disabled = last < 0 || last >= sections.length - 1;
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
    if (visualSectionIndex?.source === currentSource) {
      const { start, end } = visualScope;
      const sections = visualSectionIndex.sections;
      const first = sections.findIndex((section) => section.start === start);
      const last = sections.findIndex((section) => section.end === end);
      if (first >= 0 && last >= first) {
        sections.splice(first, last - first + 1, { start, end: end + delta });
        for (let index = first + 1; index < sections.length; index++) {
          sections[index].start += delta;
          sections[index].end += delta;
        }
        visualSectionIndex.source = nextSource;
      }
    }
    visualScope.end += delta;
  }

  function referencesForVisualSource(markdown) {
    return visualReferenceRevision?.source === markdown ? visualReferenceRevision.references
      : window.markdownVisionReader.documentReferencesFor(markdown);
  }

  function moveVisualSection(direction) {
    if (!active || !visualScope || !preview.isContentEditable) return;
    const sections = largeVisualSections();
    const target = direction < 0
      ? sections.findLast(({ end }) => end <= visualScope.start)
      : sections.find(({ start }) => start >= visualScope.end);
    if (!target) return;
    visualScope = { ...target };
    previewSource = null;
    updatePreview();
    const endpoint = { sourceOffset: target.start };
    restoreReaderPosition({ start: endpoint, end: endpoint });
  }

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
      const sections = [...output.children].filter((node) => Number.isFinite(Number(node.dataset.sourceStart))
        && Number.isFinite(Number(node.dataset.sourceEnd)));
      const viewportTop = reader.getBoundingClientRect().top + 80;
      let visible = sections[0];
      for (const section of sections) {
        if (section.getBoundingClientRect().top > viewportTop) break;
        visible = section;
      }
      start = Number(visible?.dataset.sourceStart) || 0;
      end = start;
    } else {
      start = sourceOffsetForLargeReaderEndpoint(position.start || position, output);
      end = sourceOffsetForLargeReaderEndpoint(position.end || position, output);
    }
    const low = Math.min(start, end);
    const high = Math.max(start, end);
    const sections = largeVisualSections();
    let first = sections.findIndex(({ start, end }) => low === high
      ? low >= start && low < end
      : high > start && low < end);
    if (first < 0 && low === source.value.length && sections.length
        && sections.at(-1).end === source.value.length) first = sections.length - 1;
    if (first < 0) return { start: Math.max(0, low), end: Math.min(source.value.length, high) };
    let last = first;
    while (last + 1 < sections.length && high > sections[last].end) last += 1;
    return { start: sections[first].start, end: sections[last].end };
  }

  function largeReaderViewportOffset() {
    const output = $('#markdownOutput');
    const sections = [...output.children].filter((node) => Number.isFinite(Number(node.dataset.sourceStart))
      && Number.isFinite(Number(node.dataset.sourceEnd)));
    if (!sections.length) return 0;
    const viewportTop = reader.getBoundingClientRect().top + 80;
    let visible = sections[0];
    for (const section of sections) {
      if (section.getBoundingClientRect().top > viewportTop) break;
      visible = section;
    }
    return Number(visible.dataset.sourceStart) || 0;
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

  function largeVisualEndpointForSourceOffset(offset, preferEnd = false) {
    let selected = null;
    for (const [id, block] of visualBlocks) {
      const range = visualRanges.get(id) || { start: block.start, end: block.end };
      if (offset >= range.start && offset <= range.end) { selected = { id, block, range }; break; }
    }
    if (!selected) {
      const entries = [...visualBlocks];
      selected = entries.reduce((best, [id, block]) => !best
        || Math.abs(offset - (visualRanges.get(id)?.start ?? block.start))
          < Math.abs(offset - (best.range?.start ?? best.block.start))
        ? { id, block, range: visualRanges.get(id) || { start: block.start, end: block.end } } : best, null);
    }
    if (!selected) return null;
    const { id, block, range } = selected;
    const node = block.locked ? block.node.firstElementChild : block.node;
    if (!node) return null;
    const textLength = visibleTextLength(node);
    const sourceLength = Math.max(1, range.end - range.start);
    const target = Math.max(0, Math.min(textLength, (offset - range.start) / sourceLength * textLength));
    const word = wordNear(source.value, offset);
    const found = word ? visibleOccurrenceOffset(node, word.text, target) : -1;
    return { blockIndex: Number(id), within: found >= 0 ? found + word.within : target,
      nodeText: '', nodeOffset: 0, sourceOffset: offset, preferEnd };
  }

  function managedImageReferences() {
    // Save As should carry images reachable through visual undo and redo too.
    const references = [];
    const seen = new Set();
    const pathPattern = /assets\/(mv-[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\.(?:png|jpg|gif|webp|bmp))/gi;
    const history = [...visualUndo].reverse().concat([...visualRedo].reverse());
    for (const text of [source.value, ...history.flatMap(({ before, after }) => [before.markdown, after.markdown])]) {
      for (const match of text.matchAll(pathPattern)) {
        if (seen.has(match[1])) continue;
        seen.add(match[1]);
        references.push(match[1]);
        if (references.length === 10000) return references;
      }
    }
    return references;
  }

  async function saveDraft(saveAs = false) {
    if (window.markdownVisionReader.isOpeningDocument()) return;
    if (!active || saving || pictureBusy || (!saveAs && !dirty && documentId) || !window.desktop?.saveMarkdownFile) return;
    const snapshot = source.value;
    const generation = documentGeneration;
    const imageReferences = saveAs || !documentId ? managedImageReferences() : [];
    saveError.hidden = true;
    pictureErrorVisible = false;
    saving = true;
    updateDirty();
    updateTools();
    try {
      const result = await window.desktop.saveMarkdownFile(documentId, snapshot, saveAs, imageReferences);
      if (generation !== documentGeneration || result?.status === 'canceled') return;
      if (result?.status !== 'saved') {
        const explanation = interfaceText('Could not save the draft. Your edits are still open.');
        const detail = result?.message ? window.markdownVisionReader.localizedNativeError(result.message) : '';
        if (detail && detail === result.message) {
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
        return;
      }
      original = snapshot;
      const previousImageBase = imageBase;
      documentId = result.documentId;
      imageBase = result.imageBase || '';
      fileName = result.name;
      saved = true;
      document.title = fileName;
      if (!active || imageBase !== previousImageBase) showDraftInReader();
      if (active) {
        reader.hidden = true;
        previewSource = null;
        updatePreview(false);
      }
    } catch {
      if (generation === documentGeneration) {
        saveError.textContent = interfaceText('Could not save the draft. Your edits are still open.');
        saveError.hidden = false;
      }
    } finally {
      saving = false;
      updateDirty();
      updateTools();
      if (generation !== documentGeneration) {
        void Promise.resolve(window.desktop?.clearStagedImages?.()).catch(() => {});
      }
      window.__markdownVisionProcessOpenQueue?.();
    }
  }

  function needsMarkdown(text, referenceLabels, table = false) {
    let inline = window.markdownVisionReader.withoutInlineCode(text);
    inline = inline.replace(/<\/?(?:mark|ins|sub)>/gi, '');
    if (table) inline = inline.replace(/<br[ \t]*\/?>/gi, '');
    return /<\/?[a-z][\w:-]*(?=[ \t/>])[^>\n]*>|^[ \t]*\[[^\]]+\]:|\[[^\]\n]+\]\[[^\]\n]*\]/im.test(inline)
      || (referenceLabels.size > 0 && [...inline.matchAll(/\[([^\]\n]+)\](?!\()/g)]
        .some((match) => referenceLabels.has(match[1].trim().toLowerCase())));
  }

  function updatePreview(resetHistory = true) {
    clearTimeout(previewTimer);
    if (!active || panes.dataset.view === 'source' || source.value === previewSource) return;
    selectJsonField(null);
    hideRestriction();
    previewSource = source.value;
    let scoped = isLargeMarkdownDocument();
    let scope = scoped ? (visualScope || largeVisualScope(readerPosition)) : { start: 0, end: previewSource.length };
    if (scoped && previewSource.length <= 1_000_000 && scope.end - scope.start > 120_000) {
      // A dense document may use the worker for reading while remaining eligible
      // for normal Visual editing when one indivisible block fills the section.
      scoped = false;
      scope = { start: 0, end: previewSource.length };
    }
    visualScope = scoped ? scope : null;
    if (scoped && scope.end <= scope.start) {
      if (window.markdownVisionReader.isLargeDocumentRendering()) {
        waitingForVisualSection = true;
        preview.contentEditable = 'false';
        preview.replaceChildren();
        sectionNavigation.hidden = true;
        window.markdownVisionReader.pauseLargeDocumentRendering(false);
        return;
      }
      editorStats.textContent = interfaceText('Markdown source');
      selectView('source', source);
      return;
    }
    const renderSource = scoped ? previewSource.slice(scope.start, scope.end) : previewSource;
    if (scoped && renderSource.length > 120_000) {
      editorStats.textContent = interfaceText('Markdown source');
      selectView('source', source);
      return;
    }
    const draft = document.createDocumentFragment();
    visualBlocks = new Map();
    visualRanges = new Map();
    visualCodeOrigins = new Map();
    const normalizedSource = renderSource.replace(/\r\n?/g, '\n');
    const normalizedOffsets = normalizedOffsetMap(renderSource);
    const documentReferences = scoped ? referencesForVisualSource(previewSource) : null;
    const blocks = window.markdownVisionReader.renderBlockFragments(normalizedSource, documentReferences).map((block) => ({
      ...block,
      renderStart: block.start,
      start: scope.start + normalizedOffsets[block.start],
      end: scope.start + normalizedOffsets[block.end]
    }));
    const mappedBlocks = [];
    const referenceLabels = new Set(blocks.filter(({ kind }) => !['code', 'indented-code'].includes(kind)).flatMap(({ source }) =>
      [...source.matchAll(/^[ \t]*\[([^\]\n]+)\]:/gm)].map((match) => match[1].trim().toLowerCase())));
    for (const label of Object.keys(documentReferences || {})) referenceLabels.add(label.toLowerCase());
    let previousLocked = true;
    for (const [index, { fragment, ...block }] of blocks.entries()) {
      const previous = blocks[index - 1];
      const following = blocks[index + 1];
      const indented = /^[ \t]+\S/m.test(block.source);
      const continuation = /^[ \t]+\S/.test(block.source) && previous?.kind === 'list'
        && block.start === previous.end + 1;
      const hasIndentedChild = following?.start === block.end + 1 && /^[ \t]+\S/.test(following.source);
      const nestedList = (block.kind === 'list' && (indented || hasIndentedChild)) || continuation;
      const inlineMarkup = block.kind !== 'code' && needsMarkdown(block.source, referenceLabels, block.kind === 'table');
      const locked = ['html', 'complex', 'indented-code', 'footnotes', 'definitions'].includes(block.kind)
        || (block.kind === 'code' && (window.markdownVisionReader.readCodeFence(block.source.split('\n')[0])?.[2].trim()
          || !closedCodeBlock(block.source)?.closer))
        || inlineMarkup
        || (!['code', 'indented-code'].includes(block.kind)
          && block.source.includes('\n') && /^ {0,3}>/m.test(block.source))
        || (block.kind !== 'code' && /^>[ \t]*(?:>|[-+*][ \t]|\d+[.)][ \t])/m.test(block.source))
        || nestedList;
      const rendered = fragment.firstElementChild;
      const hasTasks = block.kind === 'list' && rendered?.querySelector('.markdown-task');
      const protectedBlock = Boolean(locked || hasTasks || block.kind === 'table');
      const node = protectedBlock ? document.createElement('div') : rendered;
      if (!node) continue;
      if (protectedBlock) {
        if (previousLocked) appendTypingLine(draft);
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
      configureVisualBlock(record, rendered, { inlineMarkup, nestedList, referenceLabels });
      if (block.kind === 'list' && protectedBlock && !inlineMarkup) configureListSegments(record, rendered);
      if (block.kind === 'complex' && /^(UL|OL)$/.test(rendered?.tagName || '')) {
        configureComplexListText(record, rendered);
      }
      if (block.kind === 'complex' && rendered?.tagName === 'BLOCKQUOTE') {
        configureQuotedText(record, rendered);
        configureQuotedTasks(record, rendered);
      }
      if (block.kind === 'complex' && /^H[12]$/.test(rendered?.tagName || '')) {
        configureSetextHeading(record, rendered);
      }
      const markdownDiv = block.kind === 'html' && rendered?.tagName === 'DIV'
        && /^ {0,3}<div(?:[ \t][^>]*)?>[ \t]*\n[ \t]*\n[\s\S]*\n[ \t]*\n<\/div>[ \t]*$/i.test(block.source)
        && !/<\/?[a-z][\w:-]*(?=[ \t/>])/i.test(block.source.replace(/^.*?\n[ \t]*\n|\n[ \t]*\n<\/div>[ \t]*$/gis, ''));
      const editableHtml = block.kind === 'html' && ['DETAILS', 'PRE'].includes(rendered?.tagName);
      const tableCandidates = protectedBlock && (block.kind === 'table' || block.kind === 'complex') && rendered
        ? mappedTableCandidates(record, rendered) : [];
      const mappedText = rendered && (rendered.matches('p,h1,h2,h3,h4,h5,h6,blockquote')
        || (block.kind === 'complex' && rendered.matches('ul,ol')));
      if (protectedBlock && (mappedText || editableHtml || markdownDiv || tableCandidates.length)) {
        const candidates = (tableCandidates.length ? tableCandidates : mappedInlineCandidates(record, rendered))
          .filter((candidate) => !record.editableLinkLabels?.some((label) =>
            label.start < candidate.end && candidate.start < label.end));
        if (candidates.length) mappedBlocks.push({ block: record, rendered, candidates, renderStart: block.renderStart });
        if (block.kind === 'html' && candidates.length
            && (rendered?.tagName === 'PRE' || markdownDiv)) {
          node.querySelector('.visual-block-actions [data-visual-edit="source"]')?.remove();
        }
      }
      if ((['code', 'indented-code'].includes(block.kind) && rendered?.querySelector('.visual-code-editor'))
          || (block.kind === 'complex' && /^H[12]$/.test(rendered?.tagName || '')
            && rendered.querySelector('[data-editable-list-link]') && rendered.textContent === block.source.split('\n')[0])) {
        node.querySelector('.visual-block-actions [data-visual-edit="source"]')?.remove();
        const actions = node.querySelector('.visual-block-actions');
        if (actions && !actions.children.length) actions.remove();
      }
      visualBlocks.set(id, record);
      visualRanges.set(id, { start: block.start, end: block.end });
      previousLocked = protectedBlock;
    }
    if (previousLocked && visualBlocks.size) appendTypingLine(draft);
    configureMappedInlineBlocks(mappedBlocks, normalizedSource);
    for (const block of visualBlocks.values()) {
      configureNestedTableOptions(block);
      if (block.kind !== 'table') continue;
      const sourceAction = block.node.querySelector('.visual-block-actions [data-visual-edit="source"]');
      if (!sourceAction || !block.node.querySelector('[data-visual-edit="table-cell"]')) continue;
      if (block.node.querySelector('[data-visual-edit="table-options"]')
          && !block.node.querySelector('[data-table-structure="alignment"]')
          && !block.node.querySelector('[data-visual-edit="table-cell-source"]')) sourceAction.remove();
      else sourceAction.textContent = interfaceText('Edit table source');
    }
    window.markdownVisionReader.containWideTables(draft);
    window.markdownVisionReader.addCodeCopyButtons(draft);
    preview.replaceChildren(draft);
    window.markdownVisionReader.syncPictureSourcesToTheme(preview);
    for (const block of visualBlocks.values()) block.html = block.node.outerHTML;
    preview.contentEditable = 'true';
    preview.tabIndex = 0;
    visualBaseline = { html: preview.innerHTML, start: scope.start, markdown: renderSource };
    lastVisualHtml = visualBaseline.html;
    if (resetHistory && previewSource !== visualHistorySource) clearVisualHistory();
    visualInput = null;
    lastTyping = null;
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
      const linkLabels = [];
      for (const [index, item] of items.entries()) {
        const line = lines[index];
        const parsed = line && window.markdownVisionReader.readListItem(line.text);
        const match = parsed?.body.match(/^\[((?:\\[\\\x60*_[\]<>!&#~]|[^\[\]\\*_\x60<>!&])+)\]\((#[\w-]+)\)([ \t]*)$/);
        const link = item.querySelector(':scope > a');
        const text = match?.[1].replace(/\\([\\\x60*_[\]<>!&#~])/g, '$1');
        if (match && link && link.textContent === text && link.getAttribute('href') === match[2]) {
          const start = line.start + parsed.bodyStart + 1;
          linkLabels.push({ index, start, end: start + match[1].length, text, link });
          continue;
        }
        if (!parsed) continue;
        const rawText = parsed.body.trimEnd();
        if (!/^(?:\\[\\\x60*_[\]<>!&#~+.)-]|[^\\\x60*_[\]<>!&#~])+$/.test(rawText)) continue;
        const plain = rawText.replace(/\\([\\\x60*_[\]<>!&#~+.)-])/g, '$1');
        const textNodes = [...item.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE && node.data.trim());
        if (!plain || textNodes.length !== 1 || textNodes[0].data.trim() !== plain) continue;
        const node = textNodes[0];
        const content = node.splitText(node.data.indexOf(plain));
        content.splitText(plain.length);
        const field = document.createElement('span');
        field.textContent = plain;
        content.replaceWith(field);
        const start = line.start + parsed.bodyStart;
        linkLabels.push({ index, start, end: start + rawText.length, text: plain, listPlain: true, link: field });
      }
      if (linkLabels.length) {
        block.editableLinkLabels = linkLabels.map(({ link, ...label }) => label);
        for (const label of linkLabels) {
          label.link.contentEditable = 'plaintext-only';
          label.link.dataset.editableListLink = String(label.index);
          setLocalizedAccessibleLabel(label.link, 'Edit list item text');
          label.link.setAttribute('role', 'textbox');
          label.link.spellcheck = true;
        }
        reason = 'Edit item text directly. Edit the list structure in Markdown.';
      }
      for (const [index, item] of items.entries()) {
        if (nestedList) {
          item.dataset.visualRestriction = reason;
          item.dataset.sourceListItem = String(index);
        }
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
        if (!linkLabels.some((label) => label.index === index)) {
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
              const parts = [...markdown.matchAll(/<br[ \t]*\/?>|\\([\\\x60*_[\]{}()#+\-.!|<>~&])|&(?:#[0-9]{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]*);|[\s\S]/gi)];
              const decoded = parts.map(([raw, escaped]) => {
                if (escaped) return escaped;
                if (/^<br/i.test(raw)) return '\n';
                if (raw.startsWith('&') && raw.endsWith(';')) {
                  const value = window.markdownVisionReader.decodeMarkdownEntity(raw);
                  if (value !== raw && !/[\r\n\t\u00a0]/.test(value)) return value;
                }
                return /[\\\x60*_[\]<>!&#~]/.test(raw) ? null : raw;
              });
              const visible = decoded.join('');
              const safe = decoded.every((part) => part !== null);
              if (emphasisOnly || (safe && visible === renderedCellText(cell))) {
                const index = editableCells.length;
                const entry = { index, start: raw.start + start, length: markdown.length };
                if (emphasisOnly || imageMarkup) entry.markup = cell.innerHTML;
                else {
                  entry.text = visible;
                  entry.positions = parts.flatMap((part, index) => [part.index, ...Array(decoded[index].length - 1).fill(null)]);
                  entry.positions.push(markdown.length);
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
      for (const edit of block.footnoteEdits || []) {
        notes[edit.index]?.append(visualAction('Edit note', 'footnote-text', edit.index));
      }
      if (block.footnoteEdits?.length) reason = 'Use Edit note to change supported footnote text.';
    } else if (block.kind === 'html') {
      reason = 'This layout uses HTML. Edit it in Markdown.';
    }
    block.node.dataset.visualRestriction = reason;
    const sourceAction = visualAction('Edit in Markdown', 'source');
    sourceAction.title = interfaceText(reason);
    actions.append(sourceAction);
    block.node.append(actions);
  }

  function configureListSegments(block, rendered) {
    const lines = blockLines(block.source);
    const labels = block.editableLinkLabels || [];
    let nextIndex = Math.max(-1, ...labels.map((label) => label.index)) + 1;
    for (const [itemIndex, item] of [...rendered.querySelectorAll('li')].entries()) {
      const line = lines[itemIndex];
      const parsed = line && window.markdownVisionReader.readListItem(line.text);
      if (!parsed || item.querySelector(':scope > [data-editable-list-link]')) continue;
      const candidates = [];
      for (const child of item.childNodes) {
        if (child.nodeType === Node.TEXT_NODE && child.data.trim()) {
          const value = child.data.trim();
          if (/[\\\x60*_[\]<>!&#~]/.test(value)) continue;
          const at = line.text.indexOf(value, parsed.bodyStart);
          if (at >= 0 && line.text.indexOf(value, at + 1) === -1)
            candidates.push({ node: child, start: line.start + at, end: line.start + at + value.length, text: value, listPlain: true });
        } else if (child.nodeType === Node.ELEMENT_NODE && child.matches('a,code') && child.childNodes.length === 1
            && child.firstChild.nodeType === Node.TEXT_NODE) {
          const value = child.textContent;
          if (!value || value.includes('\n')) continue;
          if (child.tagName === 'A' && !/[\\\x60*_[\]<>!&#~]/.test(value)) {
            const needle = '[' + value + '](';
            const at = line.text.indexOf(needle, parsed.bodyStart);
            if (at >= 0 && line.text.indexOf(needle, at + 1) === -1)
              candidates.push({ node: child.firstChild, start: line.start + at + 1, end: line.start + at + 1 + value.length, text: value });
          } else if (child.tagName === 'CODE' && !value.includes('\x60')) {
            const match = [...line.text.matchAll(/(\x60+)([^\x60\n]+)\1/g)].filter((entry) => entry[2] === value);
            if (match.length === 1) candidates.push({ node: child.firstChild, start: line.start + match[0].index,
              end: line.start + match[0].index + match[0][0].length, text: value, codeSpan: match[0][1] });
          }
        }
      }
      const nonoverlapping = candidates.filter((candidate, index) => !candidates.some((other, otherIndex) => otherIndex !== index
        && other.start < candidate.end && candidate.start < other.end));
      for (const { node, ...candidate } of nonoverlapping) {
        const offset = node.data.indexOf(candidate.text);
        const content = node.splitText(offset);
        content.splitText(candidate.text.length);
        const field = document.createElement('span');
        field.textContent = candidate.text;
        field.contentEditable = 'plaintext-only';
        field.dataset.editableListLink = String(nextIndex);
        setLocalizedAccessibleLabel(field, candidate.codeSpan ? 'Edit inline code' : 'Edit list item text');
        field.setAttribute('role', 'textbox');
        field.spellcheck = !candidate.codeSpan;
        content.replaceWith(field);
        labels.push({ ...candidate, index: nextIndex++ });
      }
      const remaining = [...item.childNodes].some((child) => child.nodeType === Node.TEXT_NODE ? child.data.trim()
        : child.nodeType === Node.ELEMENT_NODE && !child.matches('ul,ol,button,input,[data-editable-list-link]')
          && !child.querySelector('[data-editable-list-link]'));
      if (!remaining && nonoverlapping.length) item.querySelector(':scope > button[data-visual-edit="list-text"]')?.remove();
    }
    if (labels.length) block.editableLinkLabels = labels.sort((left, right) => left.start - right.start);
    const sourceAction = block.node.querySelector('.visual-block-actions [data-visual-edit="source"]');
    if (sourceAction && labels.length) sourceAction.textContent = interfaceText('Edit list structure in Markdown');
  }

  function configureComplexListText(block, rendered) {
    const candidates = blockLines(block.source).flatMap((line) => {
      const item = window.markdownVisionReader.readListItem(line.text);
      const quote = !item && line.text.match(/^[ \t]*(?:>[ \t]?)+/);
      const offset = item ? item.bodyStart : quote ? quote[0].length : (line.text.match(/^[ \t]*/)?.[0].length || 0);
      const text = line.text.slice(offset).trimEnd();
      if (text.length < 8 || !text.trim() || /[\\\x60*_[\]<>!&#~]/.test(text)
          || /^(?:[-+][ \t]|\d+[.)][ \t]|#{1,6}[ \t]|={3,}|-{3,})/.test(text)) return [];
      return [{ start: line.start + offset, end: line.start + offset + text.length, text, listPlain: true }];
    });
    const nodes = [];
    const walker = document.createTreeWalker(rendered, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.parentElement.closest('li') || node.parentElement.closest('a,code,pre,table,em,strong,del')) continue;
      nodes.push(node);
    }
    const matches = [];
    for (const candidate of candidates) {
      if (candidates.filter((other) => other.text === candidate.text).length !== 1) continue;
      const occurrences = [];
      for (const node of nodes) {
        let at = node.data.indexOf(candidate.text);
        while (at !== -1) {
          const before = node.data[at - 1] || '';
          const after = node.data[at + candidate.text.length] || '';
          if (!(/[\p{L}\p{N}]/u.test(before) && /[\p{L}\p{N}]/u.test(candidate.text[0]))
              && !(/[\p{L}\p{N}]/u.test(after) && /[\p{L}\p{N}]/u.test(candidate.text.at(-1)))) {
            occurrences.push({ node, at });
          }
          at = node.data.indexOf(candidate.text, at + 1);
        }
      }
      if (occurrences.length === 1) matches.push({ ...candidate, ...occurrences[0] });
    }
    matches.sort((left, right) => left.start - right.start);
    const safe = matches.filter((match, index) => !matches.some((other, otherIndex) => otherIndex !== index
      && other.node === match.node && other.at < match.at + match.text.length && match.at < other.at + other.text.length));
    if (!safe.length) return;
    block.editableLinkLabels = safe.map(({ node, at, ...label }, index) => ({ ...label, index }));
    for (const match of [...safe].sort((left, right) => right.at - left.at)) {
      const index = safe.indexOf(match);
      const content = match.node.splitText(match.at);
      content.splitText(match.text.length);
      const field = document.createElement('span');
      field.textContent = match.text;
      field.contentEditable = 'plaintext-only';
      field.dataset.editableListLink = String(index);
      setLocalizedAccessibleLabel(field, 'Edit list item text');
      field.setAttribute('role', 'textbox');
      field.spellcheck = true;
      content.replaceWith(field);
    }
    const lines = blockLines(block.source);
    for (const match of safe) {
      const lineIndex = lines.findIndex((line) => line.start <= match.start && match.start <= line.start + line.text.length);
      const line = lines[lineIndex];
      const item = line && window.markdownVisionReader.readListItem(line.text);
      if (!item?.task || line.start + item.bodyStart !== match.start) continue;
      const field = block.node.querySelector('[data-editable-list-link="' + safe.indexOf(match) + '"]');
      const listItem = field?.closest('li');
      const checkbox = listItem?.querySelector(':scope > input[type="checkbox"], :scope > p > input[type="checkbox"]');
      if (!checkbox) continue;
      checkbox.disabled = false;
      checkbox.setAttribute('aria-label', match.text);
      checkbox.removeAttribute('aria-labelledby');
      checkbox.lang = '';
      checkbox.dataset.visualEdit = 'task';
      checkbox.dataset.index = String(lineIndex);
    }
    block.node.dataset.visualRestriction = 'Edit the plain list text directly. Edit the list structure in Markdown.';
  }

  function mappedTableCandidates(block, rendered) {
    const table = rendered.tagName === 'TABLE' ? rendered : null;
    const rows = table && editableTable(block.source);
    if (table && (!rows || table.rows.length !== rows.length - 1)) return [];
    const candidates = [];
    for (const cell of rendered.querySelectorAll('th,td')) {
      if (cell.hasAttribute('data-direct-table-cell')) continue;
      let scope = block.source;
      let offset = 0;
      if (table) {
        const index = cell.parentElement.rowIndex;
        const row = rows[index ? index + 1 : 0];
        const range = row?.cells[cell.cellIndex];
        if (!range) continue;
        scope = row.text.slice(range.start, range.end);
        offset = row.start + range.start;
      }
      for (const candidate of mappedInlineCandidates({ kind: 'table', source: scope }, cell)) {
        candidate.start += offset;
        candidate.end += offset;
        if (candidate.traceAt !== undefined) candidate.traceAt += offset;
        if (!block.editableLinkLabels?.some((label) => label.start < candidate.end && candidate.start < label.end)) {
          candidates.push(candidate);
        }
      }
    }
    return candidates.filter((candidate, index) => !candidates.some((other, otherIndex) => otherIndex !== index
      && other.start < candidate.end && candidate.start < other.end));
  }

  function mappedInlineCandidates(block, rendered) {
    const candidates = [];
    const rawPre = rendered.tagName === 'PRE';
    const tableText = block.kind === 'table';
    const walker = document.createTreeWalker(rendered, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const parent = node.parentElement;
      if (!parent || parent.closest('script,style,button,[data-editable-list-link]')) continue;
      if (parent.tagName === 'CODE' && !parent.closest('pre')) {
        const text = node.data;
        const spans = [...block.source.matchAll(/(?<!\x60)(\x60+)(?!\x60)(.+?)(?<!\x60)\1(?!\x60)/g)]
          .filter((match) => (tableText ? match[2].replace(/\\\|/g, '|') : match[2]) === text);
        if (spans.length === 1 && text.trim() === text && text) {
          const span = spans[0];
          candidates.push({ node, offset: 0, start: span.index, end: span.index + span[0].length,
            traceAt: span.index + span[1].length + span[2].length, traceWidth: text.length,
            text, tableText, codeSpan: span[1], fieldLabel: tableText ? 'Edit code in table cell' : 'Edit text' });
        }
        continue;
      }
      if (rawPre) {
        if (parent !== rendered && !parent.matches('b,strong,i,em,code,span')) continue;
      } else {
        if (parent.closest(tableText ? 'code,pre,sup' : 'code,pre,table,sup')) continue;
        if (block.kind === 'html' && !parent.closest('summary,p')) continue;
        if (!parent.matches('p,a,strong,em,del,summary,h1,h2,h3,h4,h5,h6') && !(tableText && parent === rendered)
            && !(block.kind === 'complex' && parent.matches('li') && /^(UL|OL)$/.test(rendered.tagName))) continue;
      }
      const anchor = parent.closest('a');
      const fragments = rawPre ? /[^<>&\n]+/g : /[^\\\x60*_[\]<>!&#~\n]+/g;
      for (const chunk of node.data.matchAll(fragments)) {
        const text = chunk[0].trim();
        if (text.length < (tableText ? 1 : 2)) continue;
        const raw = tableText ? text.replace(/\|/g, '\\|') : text;
        const at = block.source.indexOf(raw);
        if (at < 0 || block.source.indexOf(raw, at + 1) !== -1) continue;
        const end = at + raw.length;
        const bracketed = block.source[at - 1] === '[' && block.source[end] === ']';
        if (anchor && (node.data.trim() !== text || !bracketed)) continue;
        if (anchor && tableText && !/^(?:\(|\[[^\]\n]+\])/.test(block.source.slice(end + 1))) continue;
        if (!anchor && bracketed) continue;
        if (block.source.lastIndexOf('<', at) > block.source.lastIndexOf('>', at)) continue;
        const htmlText = rawPre || Boolean(parent.closest('summary'));
        candidates.push({ node, offset: chunk.index + chunk[0].indexOf(text), start: at, end,
          ...(tableText && text.startsWith('|') ? { traceAt: at + 2, traceWidth: 1 } : {}),
          text, htmlText, tableText, listPlain: !htmlText && !tableText,
          fieldLabel: tableText ? 'Edit table cell text' : rawPre ? 'Edit preformatted text' : htmlText ? 'Edit disclosure title' : 'Edit text' });
      }
    }
    return candidates.filter((candidate, index) => !candidates.some((other, otherIndex) => otherIndex !== index
      && other.start < candidate.end && candidate.start < other.end));
  }

  function configureMappedInlineBlocks(mappedBlocks, documentSource) {
    if (!mappedBlocks.length) return;
    // A unique spelling can still be inside a destination or a comment while the
    // visible copy came from an entity. Check where an interior marker renders.
    let marker = '\uE000';
    while (documentSource.includes(marker)) marker += '\uE000';
    let markedSource = '';
    let previous = 0;
    let inserted = 0;
    for (const entry of mappedBlocks) {
      const { block, rendered, candidates } = entry;
      entry.markedStart = entry.renderStart + inserted;
      candidates.sort((left, right) => left.start - right.start);
      const offsets = new Map();
      const walker = document.createTreeWalker(rendered, NodeFilter.SHOW_TEXT);
      let textOffset = 0;
      while (walker.nextNode()) {
        offsets.set(walker.currentNode, textOffset);
        textOffset += walker.currentNode.length;
      }
      entry.expectedOffsets = candidates.map((candidate, index) => {
        const width = candidate.traceWidth ?? (candidate.text.codePointAt(0) > 0xffff ? 2 : 1);
        const at = entry.renderStart + (candidate.traceAt ?? candidate.start + width);
        const token = marker + index + '\uE001';
        markedSource += documentSource.slice(previous, at) + token;
        inserted += token.length;
        previous = at;
        return offsets.get(candidate.node) + candidate.offset + width;
      });
    }
    markedSource += documentSource.slice(previous);
    const starts = new Set(mappedBlocks.map((entry) => entry.markedStart));
    const tracedBlocks = new Map(window.markdownVisionReader.renderBlocks(markedSource, starts)
      .filter((block) => block.html !== undefined).map((block) => [block.start, block.html]));
    const template = document.createElement('template');
    const pattern = new RegExp(marker + '(\\d+)\uE001', 'g');
    for (const { block, rendered, candidates, markedStart, expectedOffsets } of mappedBlocks) {
      const tracedHtml = tracedBlocks.get(markedStart);
      if (tracedHtml === undefined) continue;
      template.innerHTML = tracedHtml;
      const traced = template.content.firstElementChild?.textContent || '';
      const confirmed = new Set();
      let removed = 0;
      const unmarked = traced.replace(pattern, (token, index, offset) => {
        if (expectedOffsets[Number(index)] === offset - removed) confirmed.add(Number(index));
        removed += token.length;
        return '';
      });
      if (unmarked !== rendered.textContent) continue;
      const safe = candidates.filter((_, index) => confirmed.has(index));
      if (safe.length) attachMappedInlineFields(block, safe);
    }
  }

  function attachMappedInlineFields(block, safe) {
    const existing = block.editableLinkLabels || [];
    const firstIndex = existing.reduce((next, label) => Math.max(next, label.index + 1), 0);
    block.editableLinkLabels = existing.concat(safe.map(({ node, offset, ...label }, index) => ({ ...label, index: firstIndex + index })));
    const descending = safe.map((candidate, index) => ({ candidate, index: firstIndex + index }))
      .sort((left, right) => right.candidate.offset - left.candidate.offset);
    for (const { candidate, index } of descending) {
      const cell = candidate.tableText ? candidate.node.parentElement.closest('td,th') : null;
      const content = candidate.node.splitText(candidate.offset);
      content.splitText(candidate.text.length);
      const field = document.createElement('span');
      field.textContent = candidate.text;
      field.contentEditable = 'plaintext-only';
      field.dataset.editableListLink = String(index);
      setLocalizedAccessibleLabel(field, candidate.fieldLabel);
      field.setAttribute('role', 'textbox');
      field.spellcheck = !candidate.codeSpan;
      content.replaceWith(field);
      if (cell?.dataset.visualEdit) {
        cell.dataset.visualEdit = 'table-cell';
        delete cell.dataset.visualRestriction;
        cell.title = interfaceText('Type in the cell text. Press Alt+Enter for cell options.');
        setLocalizedAccessibleDescription(cell, 'Type in the cell text. Press Alt+Enter for cell options.');
      }
    }
    block.node.dataset.visualRestriction = 'Edit the text directly. Edit the surrounding structure in Markdown.';
    const action = block.node.querySelector('.visual-block-actions [data-visual-edit="source"]');
    if (action) {
      action.textContent = interfaceText(block.kind === 'table' ? 'Edit table source' : 'Edit structure in Markdown');
      action.title = interfaceText(block.node.dataset.visualRestriction);
    }
  }

  function configureQuotedText(block, rendered) {
    const lines = blockLines(block.source);
    const candidates = lines.flatMap((line) => {
      const match = line.text.match(/^( {0,3}(?:>[ \t]?)+(?:#{1,6}[ \t]+|\d+[.)][ \t]+|[-+*][ \t]+)?)(.*?)([ \t]*)$/);
      if (!match || !match[2]) return [];
      return [{ start: line.start + match[1].length, end: line.start + match[1].length + match[2].length, text: match[2] }];
    });
    const labels = [];
    for (const element of rendered.querySelectorAll('p,h1,h2,h3,h4,h5,h6,li')) {
      if (element.childNodes.length !== 1 || element.firstChild.nodeType !== Node.TEXT_NODE) continue;
      const text = element.textContent;
      const matching = candidates.filter((candidate) => candidate.text === text);
      if (matching.length !== 1) continue;
      const index = labels.length;
      const field = document.createElement('span');
      field.textContent = text;
      field.contentEditable = 'plaintext-only';
      field.dataset.editableListLink = String(index);
      setLocalizedAccessibleLabel(field, 'Edit quoted text');
      field.setAttribute('role', 'textbox');
      field.spellcheck = true;
      element.replaceChildren(field);
      labels.push({ ...matching[0], index, quote: true });
    }
    const title = rendered.querySelector(':scope > p > .markdown-alert-title');
    if (title) {
      const body = title.nextSibling;
      const plainBody = body?.nodeType === Node.TEXT_NODE && !body.nextSibling ? body.data.trim() : '';
      const matching = plainBody ? candidates.filter((candidate) => candidate.text === plainBody) : [];
      const emptyLine = !plainBody && (!body || (body.nodeType === Node.TEXT_NODE && !body.data.trim()))
        && lines.length === 2 && /^ {0,3}>[ \t]?$/.test(lines[1].text) ? lines[1] : null;
      const target = matching.length === 1 ? matching[0] : emptyLine
        ? { start: emptyLine.end, end: emptyLine.end, text: '' } : null;
      if (target) {
        const field = document.createElement('span');
        field.textContent = target.text;
        field.contentEditable = 'plaintext-only';
        field.dataset.editableListLink = String(labels.length);
        field.tabIndex = 0;
        setLocalizedAccessibleLabel(field, 'Edit quoted text');
        field.setAttribute('role', 'textbox');
        field.spellcheck = true;
        if (body) body.replaceWith(document.createTextNode(' '), field);
        else title.after(document.createTextNode(' '), field);
        labels.push({ ...target, index: labels.length, quote: true });
      }
    }
    if (labels.length) {
      block.editableLinkLabels = labels;
      block.node.dataset.visualRestriction = 'Edit the plain text directly. Edit the quote structure in Markdown.';
    }
  }

  function quotedTaskMarker(line) {
    const match = line.match(/^[ \t]*(?:(?:>[ \t]?)[ \t]*)*(?:[-+*]|\d+[.)])[ \t]+\[([ xX])\]/);
    return match ? { offset: match[0].length - 2, checked: match[1] !== ' ' } : null;
  }

  function configureQuotedTasks(block, rendered) {
    const lines = blockLines(block.source);
    const checkboxes = [...rendered.querySelectorAll('li.markdown-task > input[type="checkbox"], li.markdown-task > p > input[type="checkbox"]')];
    const indices = block.quotedTaskLines || [];
    const markers = indices.map((index) => lines[index] && quotedTaskMarker(lines[index].text));
    if (!indices.length || checkboxes.length !== indices.length
        || markers.some((marker, index) => !marker || marker.checked !== checkboxes[index].checked)) return;
    for (const [index, checkbox] of checkboxes.entries()) {
      checkbox.disabled = false;
      checkbox.dataset.visualEdit = 'quoted-task';
      checkbox.dataset.index = String(indices[index]);
    }
  }

  function configureSetextHeading(block, rendered) {
    const lines = blockLines(block.source);
    if (lines.length !== 2 || !/^ {0,3}(?:=+|-+)[ \t]*$/.test(lines[1].text)) return;
    const raw = lines[0].text;
    const text = rendered.textContent;
    const labels = [];
    if (text && /^(?:\\[\\\x60*_[\]<>!&#~]|[^\\\x60*_[\]<>!&#~])+$/.test(raw)
        && raw.replace(/\\([\\\x60*_[\]<>!&#~])/g, '$1') === text) {
      labels.push({ node: rendered.firstChild, start: 0, end: raw.length, text });
    } else {
      const walker = document.createTreeWalker(rendered, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        const value = node.data;
        if (!value.trim() || node.parentElement.closest('code')) continue;
        const start = raw.indexOf(value);
        if (start < 0 || raw.indexOf(value, start + 1) !== -1) continue;
        labels.push({ node, start, end: start + value.length, text: value });
      }
    }
    labels.sort((left, right) => left.start - right.start);
    if (!labels.length || labels.some((label, index) => index && labels[index - 1].end > label.start)) return;
    block.editableLinkLabels = labels.map(({ node, ...label }, index) => {
      const field = document.createElement('span');
      field.textContent = label.text;
      field.contentEditable = 'plaintext-only';
      field.dataset.editableListLink = String(index);
      setLocalizedAccessibleLabel(field, 'Edit heading text');
      field.setAttribute('role', 'textbox');
      field.spellcheck = true;
      node.replaceWith(field);
      return { ...label, index };
    });
    block.node.dataset.visualRestriction = 'Edit the heading text directly. Edit the heading style in Markdown.';
    const actions = block.node.querySelector('.visual-block-actions');
    if (actions) actions.prepend(visualAction('Heading style', 'heading-style'));
  }

  function displayedBlock(target) {
    const node = target.closest('[data-visual-block]');
    const id = node?.dataset.visualBlock;
    const span = visualRanges.get(id);
    if (node?.parentElement !== preview || !span || source.value !== previewSource) return null;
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
    return restrictionFor(target) || restrictionFor(range?.startContainer) || restrictionFor(range?.endContainer)
      || (range && [...preview.querySelectorAll('.visual-protected-block')].find((node) => range.intersectsNode(node)));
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
      range.setStart(text, offset);
      range.setEnd(text, Math.min(offset + 1, text.length));
      const character = range.getBoundingClientRect();
      return { top: character.top - origin.top, left: character.left - origin.left };
    });
  }

  function occurrences(text, query) {
    return window.markdownVisionReader.caseInsensitivePositions(text, query);
  }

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
    if (!active || !isSplit(panes.dataset.view) || source.value !== previewSource) return;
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

  function findEditorSearch(query, preserve) {
    clearTimeout(searchRefreshTimer);
    const previous = preserve && query === searchQuery ? searchMatches[searchIndex] : null;
    let previousOrder = previous?.order;
    if (previous && source.value !== searchDraft) {
      const nextDraft = source.value;
      let unchangedTail = 0;
      while (unchangedTail < Math.min(searchDraft.length, nextDraft.length)
          && searchDraft.at(-1 - unchangedTail) === nextDraft.at(-1 - unchangedTail)) unchangedTail += 1;
      if (previousOrder >= searchDraft.length - unchangedTail) previousOrder += nextDraft.length - searchDraft.length;
    }
    const view = panes.dataset.view;
    if (query && view !== 'source') updatePreview();
    const raw = query ? occurrences(source.value, query).map((hit) => ({ source: hit, order: hit.start })) : [];
    searchQuery = query;
    searchDraft = source.value;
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
    show: showEditorSearch,
    remeasure: () => scheduleSearchPaint(true),
    isStale: () => searchDraft !== source.value || searchView !== panes.dataset.view,
    scope(index) {
      const match = searchMatches[index];
      if (!match || !isSplit(searchView)) return '';
      if (!match.visual) return 'sourceOnly';
      return match.source ? '' : 'visualOnly';
    },
    clear() {
      clearTimeout(searchRefreshTimer);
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
    const line = field.value.slice(0, field.selectionStart).split('\n').length - 1;
    const lineOffset = line * parseFloat(getComputedStyle(field).lineHeight) - field.scrollTop;
    focusSource({ start, end }, field, lineOffset);
  }

  function codeSelectionSourceOffset(span, field, offset) {
    const code = closedCodeBlock(span.text);
    if (!code) return null;
    if (!code.indented) return span.start + span.text.indexOf('\n') + 1 + offset;
    const preceding = field.value.slice(0, offset).split('\n');
    const line = blockLines(span.text)[preceding.length - 1];
    return line ? span.start + line.start + codeIndentWidth(line.text) + preceding.at(-1).length : null;
  }

  function applyVisualPatch(start, end, text) {
    if (source.value.slice(start, end) === text) return;
    const before = visualSnapshot();
    const top = preview.scrollTop;
    const nextSource = source.value.slice(0, start) + text + source.value.slice(end);
    resizeVisualScope(nextSource);
    source.value = nextSource;
    updatePreview(false);
    preview.scrollTop = top;
    preview.focus();
    rememberVisualChange(before);
    updateDirty();
  }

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
    source.setSelectionRange(start, end);
    if (!document.execCommand('insertText', false, text)) {
      source.setRangeText(text, start, end);
      source.dispatchEvent(new Event('input', { bubbles: true }));
    }
    source.setSelectionRange(start + selectionStart, start + selectionEnd);
    updateCursor();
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
        input.rows = Math.min(10, Math.max(3, value.split('\n').length));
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
    const start = source.selectionStart;
    const end = source.selectionEnd;
    const rowStart = start ? source.value.lastIndexOf('\n', start - 1) + 1 : 0;
    const newline = source.value.indexOf('\n', start);
    const rowEnd = newline < 0 ? source.value.length : newline;
    if (!window.markdownVisionReader.readListItem(source.value.slice(rowStart, rowEnd))) return false;
    if (end > rowEnd) return null;
    const span = window.markdownVisionReader.renderBlocks(source.value, new Set())
      .find((block) => block.kind === 'list' && rowStart >= block.start && rowEnd <= block.end);
    if (!span) return false;
    const index = blockLines(span.source).findIndex((line) => span.start + line.start === rowStart);
    const edit = listIndentContext(span.source, index)?.[outdent ? 'outdent' : 'indent'];
    // Leave keyboard focus navigation available when the item cannot move.
    if (!edit) return null;

    const direction = source.selectionDirection;
    const from = span.start + edit.start;
    const to = span.start + edit.end;
    source.setSelectionRange(from, to);
    if (!document.execCommand('insertText', false, edit.text)) {
      source.setRangeText(edit.text, from, to);
      source.dispatchEvent(new Event('input', { bubbles: true }));
    }
    const movedStart = span.start + edit.itemStart;
    source.setSelectionRange(movedStart + Math.max(0, start - rowStart + edit.delta),
      movedStart + Math.max(0, end - rowStart + edit.delta), direction);
    updateCursor();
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

  function editVisualFootnote(span, index) {
    const block = visualBlocks.get(span.node.dataset.visualBlock);
    const note = block?.footnoteEdits?.find((entry) => entry.index === index);
    if (!note) return;
    const matches = blockLines(source.value).flatMap((line) => {
      const prefix = line.text.match(/^ {0,3}\[\^([^\]]+)\]:[ \t]+/);
      if (!prefix || prefix[1] !== note.label || line.text.slice(prefix[0].length).trimEnd() !== note.text) return [];
      return [line.start + prefix[0].length];
    });
    if (matches.length !== 1) return;
    const start = matches[0];
    showVisualEdit('Edit footnote', [['text', 'Note text', note.text]], ({ text }) => {
      if (text === note.text) return null;
      if (!text.trim() || /[\r\n]/.test(text)) return 'Enter the note text on one line.';
      const value = text.replace(/([\\\x60*_[\]<>!&#~|])/g, '\\$1');
      return [start, start + note.text.length, value];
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
    let value = '';
    let start = 0;
    for (const match of visible.matchAll(/(\\*)<br[ \t]*\/?>/gi)) {
      const slashes = match[1].length;
      if (slashes % 2) continue;
      const position = match.index + slashes;
      const end = match.index + match[0].length;
      value += markdown.slice(start, position) + '\n';
      breaks.push(markdown.slice(position, end));
      start = end;
    }
    return { value: value + markdown.slice(start), breaks };
  }

  function writeMultilineCell(value, breaks) {
    const lines = value.replace(/\r\n?/g, '\n').split('\n');
    return lines.map((line, index) => {
      const precedingBreak = index ? breaks[index - 1] || '<br>' : '';
      const slashes = line.match(/\\+$/)?.[0].length || 0;
      const escape = index < lines.length - 1 && slashes % 2 ? '\\' : '';
      return precedingBreak + line + escape;
    })
      .join('').trim().replace(/(\\*)\|/g, (match, slashes) => slashes.length % 2 ? match : slashes + '\\|');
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

  function tableEditCaret(control, value, event) {
    if (!event) return 0;
    const position = document.caretRangeFromPoint(event.clientX, event.clientY);
    if (!position || !control.contains(position.startContainer)) return 0;
    const parts = [...value.matchAll(/\\([\\\x60*_[\]{}()#+\-.!|<>~])|[\s\S]/g)];
    if (parts.map((part) => part[1] || part[0]).join('') !== renderedCellText(control)) return 0;
    const prefix = document.createRange();
    prefix.setStart(control, 0);
    prefix.setEnd(position.startContainer, position.startOffset);
    return parts[renderedCellText(prefix.cloneContents()).length]?.index ?? value.length;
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
        if (readMultilineCell(text).breaks.length < data.cell.split('\n').length - 1) {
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
      case 'footnote-text': editVisualFootnote(span, index); break;
      case 'task': toggleVisualTask(span, index); break;
      case 'quoted-task': {
        const line = blockLines(span.text)[index];
        const marker = line && quotedTaskMarker(line.text);
        if (marker) {
          const position = span.start + line.start + marker.offset;
          applyVisualPatch(position, position + 1, marker.checked ? ' ' : 'x');
        }
        break;
      }
      default:
        if (!control.closest('table') || control.matches('a,img')) editVisualAsset(span, control);
    }
  }

  function syncVisualDraft() {
    if (!active || !preview.isContentEditable) return false;
    clearTimeout(previewTimer);
    const intact = new Set([...preview.children]
      .filter((node) => node.contentEditable === 'false')
      .map((node) => node.dataset.visualBlock));
    const missing = [...visualBlocks].find(([id, block]) => block.locked && !intact.has(id));
    if (missing) {
      preview.innerHTML = lastVisualHtml;
      restoreCodeEditors();
      const restored = preview.querySelector('[data-visual-block="' + missing[0] + '"]');
      if (restored) showRestriction(restored);
      return false;
    }
    const onBaseline = visualBaseline?.html === preview.innerHTML
      && ![...preview.querySelectorAll('.visual-code-editor')].some((field) => {
        const baseline = visualBlocks.get(field.closest('[data-visual-block]').dataset.visualBlock);
        return !baseline || field.value !== closedCodeBlock(baseline.source)?.body;
      });
    const markdown = replaceVisualSource(onBaseline ? visualBaseline.markdown : visualMarkdown(preview));
    if (onBaseline) visualRanges = new Map([...visualBlocks].map(([id, { start, end }]) => [id, { start, end }]));
    lastVisualHtml = preview.innerHTML;
    if (markdown !== source.value) {
      resizeVisualScope(markdown);
      source.value = markdown;
    }
    previewSource = source.value;
    updateDirty();
    return true;
  }

  function updateCursor() {
    if (isLargeMarkdownDocument()) {
      $('#editorCursor').textContent = interfaceText('Markdown source') + ': ' + source.selectionStart.toLocaleString();
      return;
    }
    const before = source.value.slice(0, source.selectionStart);
    const lines = before.split('\n');
    $('#editorCursor').textContent = window.markdownVisionReader.cursorLabel(lines.length, lines.at(-1).length + 1);
  }

  function selectView(view, surface = view === 'source' ? source : preview) {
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
      if (isLargeMarkdownDocument()) {
        sourcePosition = { start: { sourceOffset: source.selectionStart }, end: { sourceOffset: source.selectionEnd },
          backward: source.selectionDirection === 'backward' };
        visualScope = largeVisualScope(sourcePosition);
        previewSource = null;
      } else {
        editingSurface = source;
        positionInEditor(window.getSelection());
        sourcePosition = readerPosition;
      }
    }
    panes.dataset.view = view;
    const vertical = view === 'split-vertical';
    divider.setAttribute('aria-orientation', vertical ? 'horizontal' : 'vertical');
    divider.setAttribute('aria-label', interfaceText(vertical ? 'Visual pane height' : 'Markdown pane width'));
    divider.setAttribute('aria-controls', vertical ? 'editorPreview' : 'editorSourcePane');
    resizeSplit(Number(divider.getAttribute('aria-valuenow')));
    document.querySelectorAll('[data-view]').forEach((button) => {
      if (button.tagName === 'BUTTON') button.setAttribute('aria-pressed', String(button.dataset.view === view));
    });
    editingSurface = surface;
    updatePreview();
    updateTools();
    if (editingSurface === source || preview.isContentEditable) editingSurface.focus({ preventScroll: true });
    if (sourcePosition) restoreReaderPosition(sourcePosition);
    selectVisibleJsonField();
    window.markdownVisionReader.refreshEditorSearch({ preserve: true });
    if (isSplit(view)) scheduleCounterpart();
    else clearCounterpart();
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

  function visibleTextNode(node) {
    return !node.parentElement?.closest('button, input, select, textarea, [hidden], [aria-hidden="true"], .visual-block-actions, .code-block-controls');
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
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => visibleTextNode(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT
    });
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

  function wordNear(text, offset) {
    const from = Math.max(0, offset - 48);
    const sample = text.slice(from, Math.min(text.length, offset + 48));
    let best = null;
    let distance = Infinity;
    for (const match of sample.matchAll(/[\p{L}\p{N}_]{4,}/gu)) {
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

  function mappedTextNodes(root, start, end) {
    const markdown = source.value.slice(start, end);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => visibleTextNode(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT
    });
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

  function sourceOffsetForLargeReaderEndpoint(endpoint, output = $('#markdownOutput')) {
    if (Number.isInteger(endpoint.sourceOffset)) return Math.max(0, Math.min(source.value.length, endpoint.sourceOffset));
    const node = output.children[endpoint.blockIndex];
    if (Number.isInteger(endpoint.mappedStart) && Number.isInteger(endpoint.mappedEnd)) {
      const start = Math.max(0, Math.min(source.value.length, endpoint.mappedStart));
      const end = Math.max(start, Math.min(source.value.length, endpoint.mappedEnd));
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
      if (exact >= 0) return Math.max(0, Math.min(source.value.length, exact + (endpoint.nodeOffset || 0)));
      const word = wordNear(endpoint.nodeText || '', endpoint.nodeOffset || 0);
      if (word) {
        const found = nearestOccurrence(source.value, word.text, guess - word.within, radius);
        if (found >= 0) return Math.max(0, Math.min(source.value.length, found + word.within));
      }
      return Math.max(0, Math.min(source.value.length, guess));
    }
    const metrics = getReaderMetrics(output);
    const block = metrics.blocks[endpoint.blockIndex];
    if (!block || !metrics.total) return Math.round(source.value.length * endpoint.blockIndex / Math.max(1, metrics.blocks.length));
    const visibleOffset = block.start + Math.max(0, Math.min(block.length, endpoint.within));
    const guess = Math.round(visibleOffset / metrics.total * source.value.length);
    const radius = Math.min(1_000_000, Math.max(16_000, Math.round(source.value.length * 0.03)));
    const nodeStart = guess - (endpoint.nodeOffset || 0);
    const exact = nearestOccurrence(source.value, endpoint.nodeText, nodeStart, radius);
    if (exact >= 0) return Math.max(0, Math.min(source.value.length, exact + (endpoint.nodeOffset || 0)));
    const word = wordNear(endpoint.nodeText || '', endpoint.nodeOffset || 0);
    if (word) {
      const found = nearestOccurrence(source.value, word.text, guess - word.within, radius);
      if (found >= 0) return Math.max(0, Math.min(source.value.length, found + word.within));
    }
    return guess;
  }

  function visibleOccurrenceOffset(root, needle, expected) {
    if (!needle) return -1;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => visibleTextNode(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT
    });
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
    const clampedOffset = Math.max(0, Math.min(source.value.length, offset));
    let block = null;
    let blockIndex = -1;
    for (let index = 0; index < output.children.length; index += 1) {
      const node = output.children[index];
      const start = Number(node.dataset.sourceStart);
      const end = Number(node.dataset.sourceEnd);
      if (Number.isFinite(start) && Number.isFinite(end) && clampedOffset >= start && clampedOffset <= end) {
        block = { node, index, sourceStart: start, sourceEnd: end };
        blockIndex = index;
        break;
      }
    }
    let target;
    if (block) {
      block.length = visibleTextLength(block.node);
      const sourceSpan = Math.max(1, block.sourceEnd - block.sourceStart);
      target = Math.max(0, Math.min(block.length, (clampedOffset - block.sourceStart) / sourceSpan * block.length));
      for (const mapped of block.node.querySelectorAll('[data-md-start][data-md-end]')) {
        const start = Number(mapped.dataset.mdStart);
        const end = Number(mapped.dataset.mdEnd);
        if (clampedOffset < start || clampedOffset > end) continue;
        const base = visibleTextOffset(block.node, mapped, 0);
        const length = visibleTextLength(mapped);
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
      target = Math.max(0, Math.min(metrics.total, clampedOffset / Math.max(1, source.value.length) * metrics.total));
      let low = 0;
      let high = metrics.blocks.length - 1;
      while (low < high) {
        const middle = (low + high + 1) >> 1;
        if (metrics.blocks[middle].start <= target) low = middle;
        else high = middle - 1;
      }
      const indexed = metrics.blocks[low];
      block = { ...indexed, sourceStart: 0, sourceEnd: source.value.length };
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
  }

  function visibleTextOffset(root, container, offset) {
    if (container !== root && !root.contains(container)) return null;
    if (container.nodeType === Node.TEXT_NODE) {
      if (!visibleTextNode(container)) return null;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode: (node) => visibleTextNode(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT
      });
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
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        return visibleTextNode(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      }
    });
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
    const blockIndex = visualOnly ? Number(block.dataset.visualBlock) : readerChildIndex(root, block);
    let nodeText = '';
    let nodeOffset = 0;
    if (node.nodeType === Node.TEXT_NODE) {
      const contextStart = Math.max(0, offset - 24);
      nodeText = node.data.slice(contextStart, Math.min(node.length, contextStart + 48));
      nodeOffset = offset - contextStart;
    }
    const mapped = !visualOnly && element?.closest('[data-md-start][data-md-end]');
    if (mapped && block.contains(mapped)) {
      const mappedWithin = visibleTextOffset(mapped, node, offset);
      const mappedStart = Number(mapped.dataset.mdStart);
      const mappedEnd = Number(mapped.dataset.mdEnd);
      if (mappedWithin !== null && Number.isInteger(mappedStart) && Number.isInteger(mappedEnd)) {
        return { blockIndex, within, nodeText, nodeOffset, mappedStart, mappedEnd,
          mappedWithin, mappedLength: visibleTextLength(mapped) };
      }
    }
    if (!visualOnly && isLargeMarkdownDocument()) {
      const sourceStart = Number(block.dataset.sourceStart);
      const sourceEnd = Number(block.dataset.sourceEnd);
      if (Number.isFinite(sourceStart) && Number.isFinite(sourceEnd) && sourceEnd >= sourceStart) {
        const sourceSpan = Math.max(1, sourceEnd - sourceStart);
        const visibleLength = Math.max(1, visibleTextLength(block));
        const guess = sourceStart + Math.round(within / visibleLength * sourceSpan);
        const radius = Math.min(64_000, Math.max(256, sourceSpan));
        const exact = nearestOccurrence(source.value, nodeText, guess - nodeOffset, radius);
        if (exact >= 0) return { blockIndex, within, nodeText, nodeOffset, sourceOffset: exact + nodeOffset };
        const word = wordNear(nodeText, nodeOffset);
        const found = word ? nearestOccurrence(source.value, word.text, guess - word.within, radius) : -1;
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
    if (visualOnly && isLargeMarkdownDocument()) {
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

  function markdownVisibleText(markdown) {
    const template = document.createElement('template');
    return window.markdownVisionReader.renderBlocks(markdown).map((block) => {
      template.innerHTML = block.html;
      return visibleText(template.content);
    }).join('');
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
    const start = { blockIndex: Number(id), within: code.selectionStart, sourceOffset: startOffset };
    const end = { blockIndex: Number(id), within: code.selectionEnd, sourceOffset: endOffset };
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
      if (isLargeMarkdownDocument()) {
        const start = { sourceOffset: source.selectionStart };
        const end = source.selectionStart === source.selectionEnd
          ? { ...start } : { sourceOffset: source.selectionEnd };
        readerPosition = { start, end, backward: source.selectionDirection === 'backward' };
        return;
      }
      const template = document.createElement('template');
      const blocks = window.markdownVisionReader.renderBlocks(source.value).map((block, index) => {
        template.innerHTML = block.html;
        return { ...block, index, text: visibleText(template.content) };
      });
      const start = sourceEndpoint(source.selectionStart, false, blocks);
      const end = source.selectionStart === source.selectionEnd
        ? { ...start } : sourceEndpoint(source.selectionEnd, true, blocks);
      if (start && end) {
        if (source.selectionEnd > source.selectionStart && start.blockIndex === end.blockIndex) {
          const selectedText = markdownVisibleText(source.value.slice(source.selectionStart, source.selectionEnd)).trim();
          if (selectedText) {
            const text = blocks[start.blockIndex]?.text || '';
            const from = text.indexOf(selectedText, Math.max(0, start.within - selectedText.length));
            if (from >= 0) {
              start.within = from;
              end.within = from + selectedText.length;
            }
          }
        }
        readerPosition = { start, end, backward: source.selectionDirection === 'backward' };
      }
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
    return {
      start,
      end,
      backward: selection.anchorNode === range.endContainer && selection.anchorOffset === range.endOffset
    };
  }

  function resolveReaderEndpoint(endpoint, blocks) {
    if (Number.isInteger(endpoint.blockIndex) && blocks[endpoint.blockIndex]) return blocks[endpoint.blockIndex];
    if (endpoint.text === undefined) return null;
    const matches = blocks.filter((block) => block.text === endpoint.text);
    return matches[endpoint.earlier] || null;
  }

  function restoreReaderPosition(position) {
    if (!position) return;
    const startPosition = position.start || position;
    const endPosition = position.end || position;
    if (panes.dataset.view === 'source' && isLargeMarkdownDocument()) {
      const output = $('#markdownOutput');
      const start = sourceOffsetForLargeReaderEndpoint(startPosition, output);
      const end = sourceOffsetForLargeReaderEndpoint(endPosition, output);
      source.focus({ preventScroll: true });
      source.setSelectionRange(start, end, position.backward ? 'backward' : 'forward');
      const before = source.value.slice(0, start);
      const totalLines = (source.value.match(/\n/g) || []).length + 1;
      const currentLine = (before.match(/\n/g) || []).length;
      source.scrollTop = Math.max(0, (source.scrollHeight - source.clientHeight) * currentLine / totalLines);
      updateCursor();
      return;
    }
    if (isLargeMarkdownDocument()) {
      const output = $('#markdownOutput');
      const startOffset = sourceOffsetForLargeReaderEndpoint(startPosition, output);
      const endOffset = sourceOffsetForLargeReaderEndpoint(endPosition, output);
      const start = largeVisualEndpointForSourceOffset(startOffset);
      const end = largeVisualEndpointForSourceOffset(endOffset, true);
      if (!start || !end) return;
      const startVisual = visualBlocks.get(String(start.blockIndex));
      const endVisual = visualBlocks.get(String(end.blockIndex));
      const startRoot = startVisual?.locked ? startVisual.node.firstElementChild : startVisual?.node;
      const endRoot = endVisual?.locked ? endVisual.node.firstElementChild : endVisual?.node;
      if (!startRoot || !endRoot) return;
      const [startNode, mappedStartOffset] = visiblePointAtTextOffset(startRoot, start.within);
      const [endNode, mappedEndOffset] = visiblePointAtTextOffset(endRoot, end.within, true);
      preview.focus({ preventScroll: true });
      const selection = window.getSelection();
      selection?.setBaseAndExtent(...(position.backward
        ? [endNode, mappedEndOffset, startNode, mappedStartOffset]
        : [startNode, mappedStartOffset, endNode, mappedEndOffset]));
      (startNode.nodeType === Node.ELEMENT_NODE ? startNode : startNode.parentElement)
        ?.scrollIntoView({ block: 'center', inline: 'nearest' });
      return;
    }
    const blocks = panes.dataset.view === 'source'
      ? window.markdownVisionReader.renderBlocks(source.value).map((block, index) => ({ ...block, index }))
      : null;
    const startBlock = panes.dataset.view === 'source'
      ? resolveReaderEndpoint(startPosition, blocks)
      : { index: startPosition.blockIndex };
    const endBlock = panes.dataset.view === 'source'
      ? resolveReaderEndpoint(endPosition, blocks)
      : { index: endPosition.blockIndex };
    if (!startBlock || !endBlock) return;
    if (panes.dataset.view === 'source') {
      const start = sourceOffsetForEndpoint(startPosition, startBlock);
      const end = sourceOffsetForEndpoint(endPosition, endBlock);
      source.focus({ preventScroll: true });
      source.setSelectionRange(start, end, position.backward ? 'backward' : 'forward');
      if (!isLargeMarkdownDocument()) {
        const line = source.value.slice(0, start).split('\n').length - 1;
        const lineHeight = Number.parseFloat(getComputedStyle(source).lineHeight) || 20;
        source.scrollTop = Math.max(0, (line - 3) * lineHeight);
      }
      updateCursor();
      return;
    }
    const startVisual = visualBlocks.get(String(startBlock.index));
    const endVisual = visualBlocks.get(String(endBlock.index));
    const startRoot = startVisual?.locked ? startVisual.node.firstElementChild : startVisual?.node;
    const endRoot = endVisual?.locked ? endVisual.node.firstElementChild : endVisual?.node;
    const startCode = startRoot?.querySelector('.visual-code-editor');
    const endCode = endRoot?.querySelector('.visual-code-editor');
    if (startCode && startCode === endCode) {
      const start = Math.min(startPosition.within, startCode.value.length);
      const end = Math.min(endPosition.within, startCode.value.length);
      startCode.focus({ preventScroll: true });
      startCode.setSelectionRange(start, end, position.backward ? 'backward' : 'forward');
      startCode.scrollIntoView({ block: 'center', inline: 'nearest' });
      return;
    }
    if (!startRoot || !endRoot) return;
    const [startNode, startOffset] = visiblePointAtTextOffset(startRoot, startPosition.within);
    const [endNode, endOffset] = visiblePointAtTextOffset(endRoot, endPosition.within, true);
    preview.focus({ preventScroll: true });
    const selection = window.getSelection();
    selection?.setBaseAndExtent(
      ...(position.backward
        ? [endNode, endOffset, startNode, startOffset]
        : [startNode, startOffset, endNode, endOffset])
    );
    (startNode.nodeType === Node.ELEMENT_NODE ? startNode : startNode.parentElement)
      ?.scrollIntoView({ block: 'center', inline: 'nearest' });
  }

  function restoreReaderSelectionInReader(position) {
    if (!position) return;
    const output = $('#markdownOutput');
    let startPosition = position.start || position;
    let endPosition = position.end || position;
    if (isLargeMarkdownDocument()) {
      startPosition = largeReaderEndpointForSourceOffset(startPosition.sourceOffset ?? source.selectionStart, false, output);
      endPosition = largeReaderEndpointForSourceOffset(endPosition.sourceOffset ?? source.selectionEnd, true, output);
      if (!startPosition || !endPosition) return;
    }
    const startBlock = output.children[startPosition.blockIndex] ? { node: output.children[startPosition.blockIndex] } : null;
    const endBlock = output.children[endPosition.blockIndex] ? { node: output.children[endPosition.blockIndex] } : null;
    if (!startBlock || !endBlock) return;
    const [startNode, startOffset] = visiblePointAtTextOffset(startBlock.node, startPosition.within);
    const [endNode, endOffset] = visiblePointAtTextOffset(endBlock.node, endPosition.within, true);
    const selection = window.getSelection();
    selection?.setBaseAndExtent(
      ...(position.backward
        ? [endNode, endOffset, startNode, startOffset]
        : [startNode, startOffset, endNode, endOffset])
    );
    (startNode.nodeType === Node.ELEMENT_NODE ? startNode : startNode.parentElement)
      ?.scrollIntoView({ block: 'center', inline: 'nearest' });
  }

  function setActive(value) {
    if (!value && active) {
      waitingForVisualSection = false;
      positionInEditor(window.getSelection());
      visualScope = null;
      visualSectionIndex = null;
      visualReferenceRevision = null;
      previewSource = null;
    }
    else if (value && !active) {
      const selection = window.getSelection();
      const output = $('#markdownOutput');
      const hasReaderSelection = selection?.rangeCount && output.contains(selection.anchorNode)
        && output.contains(selection.focusNode);
      if (hasReaderSelection) rememberReaderPosition(selection);
      else if (isLargeMarkdownDocument()) {
        const offset = largeReaderViewportOffset();
        readerPosition = { start: { sourceOffset: offset }, end: { sourceOffset: offset }, backward: false };
      }
    }
    hideRestriction();
    const position = value && !active ? readerPosition : null;
    const newDocument = value && !window.markdownVisionReader.getDocument();
    if (newDocument) {
      window.markdownVisionReader.showDocument('', interfaceText('Untitled.md'));
    }
    active = value;
    window.markdownVisionReader.pauseLargeDocumentRendering(value);
    if (!value) selectJsonField(null);
    if (!value) clearCounterpart();
    toggle.setAttribute('aria-pressed', String(value));
    const modeAction = interfaceText(value ? 'Return to reader' : 'Edit Markdown');
    toggle.setAttribute('aria-label', modeAction);
    toggle.title = modeAction;
    const standaloneJson = /\.json$/i.test(fileName);
    tools.hidden = !value || standaloneJson;
    views.hidden = !value || standaloneJson;
    $('#standaloneJsonTools').hidden = !value || !standaloneJson;
    $('#standaloneSourceField').classList.toggle('json-editing', value && standaloneJson);
    $('#standaloneJsonColors').hidden = !value || !standaloneJson;
    newFileButton.hidden = !value;
    workspace.hidden = !value;
    reader.hidden = value || !window.markdownVisionReader.getDocument();
    document.body.classList.toggle('is-editing', value);
    if (value) {
      tools.scrollLeft = 0;
      updateWordCount();
      if (standaloneJson) createJsonTools(source, $('#standaloneJsonTools'));
      selectView(standaloneJson ? 'source' : newDocument ? 'visual' : panes.dataset.view);
      if (standaloneJson) { selectJsonField(source); updateStandaloneJsonColors(); }
      if (!newDocument) restoreReaderPosition(position);
      if ((newDocument || !position) && window.matchMedia('(max-width: 235px)').matches) {
        requestAnimationFrame(() => { if (active) panes.scrollIntoView({ block: 'nearest', inline: 'nearest' }); });
      }
    } else if (normalizeMarkdown(window.markdownVisionReader.getDocument()?.content || '') !== source.value
        || window.markdownVisionReader.getDocument()?.documentId !== documentId) {
      showDraftInReader();
      updateDirty();
    } else window.markdownVisionReader.refreshEditorSearch();
    if (!value && isLargeMarkdownDocument() && window.markdownVisionReader.isLargeDocumentRendering?.()) {
      pendingReaderRestore = readerPosition;
    } else if (!value) {
      pendingReaderRestore = null;
      restoreReaderSelectionInReader(readerPosition);
    }
    window.markdownVisionReader.updatePrintButton();
  }

  document.addEventListener('markdownvision:largedocumentbatch', (event) => {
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
  document.addEventListener('markdownvision:largedocumentrendered', () => {
    if (active && waitingForVisualSection) selectView('source', source);
    if (active || !pendingReaderRestore) return;
    const position = pendingReaderRestore;
    pendingReaderRestore = null;
    restoreReaderSelectionInReader(position);
  });
  document.addEventListener('markdownvision:largedocumentrenderfailed', () => {
    pendingReaderRestore = null;
    if (active && waitingForVisualSection) selectView('source', source);
  });

  function replaceSelection(transform, block = false) {
    const start = source.selectionStart;
    const end = source.selectionEnd;
    const direction = source.selectionDirection;
    const selected = source.value.slice(start, end);
    let from = start;
    let to = end;
    if (block) {
      from = source.value.lastIndexOf('\n', start - 1) + 1;
      const nextLine = source.value.indexOf('\n', end > start && source.value[end - 1] === '\n' ? end - 1 : end);
      to = nextLine < 0 ? source.value.length : nextLine;
    }
    const changed = transform(block ? source.value.slice(from, to) : selected);
    source.focus();
    source.setSelectionRange(from, to, direction);
    if (!document.execCommand(changed.text ? 'insertText' : 'delete', false, changed.text)) {
      source.setRangeText(changed.text, from, to);
      source.dispatchEvent(new Event('input', { bubbles: true }));
    }
    source.setSelectionRange(from + changed.start, from + changed.end, direction);
    updateCursor();
  }

  const sourceBlockFormats = {
    heading: /^(#{1,6})[ \t]+/,
    list: /^([ \t]*)[-+*][ \t]+(?!\[[ xX]\][ \t])/,
    ordered: /^([ \t]*)\d+[.)][ \t]+/,
    task: /^([ \t]*)[-+*][ \t]+\[[ xX]\][ \t]+/,
    quote: /^>[ \t]?/
  };
  const listPrefix = /^([ \t]*)(?:[-+*]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/;
  const sourceMarkers = { bold: '**', italic: '*', strike: '~~', code: '\x60' };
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

  function sourceBlockToggle(command) {
    const pattern = sourceBlockFormats[command];
    replaceSelection((text) => {
      const lines = text.split('\n');
      const nonblank = lines.filter((line) => line.trim());
      if (command === 'heading') {
        const level = nextHeadingLevel(nonblank.map((line) => line.match(pattern)?.[1].length || 0));
        const prefix = level ? '#'.repeat(level) + ' ' : '';
        const output = lines.map((line) => line.trim() || lines.length === 1
          ? prefix + line.replace(pattern, '') : line).join('\n');
        return { text: output, start: 0, end: output.length };
      }
      const remove = nonblank.length > 0 && nonblank.every((line) => pattern.test(line));
      let number = 0;
      const output = lines.map((line) => {
        if (!line.trim() && lines.length > 1) return line;
        if (remove) return line.replace(pattern, command === 'quote' ? '' : '$1');
        if (pattern.test(line) && command !== 'ordered') return line;
        if (command === 'quote') return '> ' + line;
        const indent = line.match(/^[ \t]*/)[0];
        const prefix = command === 'ordered' ? (++number) + '. ' : command === 'task' ? '- [ ] ' : '- ';
        return indent + prefix + line.replace(listPrefix, '$1').slice(indent.length);
      }).join('\n');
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
    const matches = [...value.slice(firstLine, lastLineEnd).matchAll(markerExpressions[command])];
    for (const match of matches) match.index += firstLine;
    const isCaret = selectionStart === selectionEnd;
    const matchingCaret = matches.find((match) => match.index < selectionStart && match.index + match[0].length > selectionStart);
    if (isCaret && matchingCaret) {
      const after = matchingCaret.index + matchingCaret[0].length;
      source.setSelectionRange(after, after);
      updateCursor();
      return;
    }
    if (isCaret && value.slice(selectionStart - marker.length, selectionStart + marker.length) === marker + marker) {
      source.setSelectionRange(selectionStart - marker.length, selectionStart + marker.length);
      replaceSelection(() => ({ text: '', start: 0, end: 0 }));
      return;
    }
    const from = selectionStart;
    const to = selectionEnd;
    const spans = matches.filter((match) => match.index < to && match.index + match[0].length > from);
    // Expand to whole formatted runs at the edges. This keeps delimiters paired
    // even when the user selects only part of an existing run.
    const start = Math.min(from, spans[0]?.index ?? from);
    const last = spans.at(-1);
    const end = Math.max(to, last ? last.index + last[0].length : to);
    let cursor = start;
    const parts = [];
    for (const span of spans) {
      parts.push({ text: value.slice(cursor, span.index), formatted: false });
      parts.push({ text: span[0], formatted: true });
      cursor = span.index + span[0].length;
    }
    parts.push({ text: value.slice(cursor, end), formatted: false });
    const remove = spans.length > 0 && parts.every((part) => part.formatted || !part.text.trim());
    const changed = remove
      ? parts.map(({ text, formatted }) => formatted ? text.slice(marker.length, -marker.length) : text).join('')
      : parts.map(({ text, formatted }) => formatted ? text.slice(marker.length, -marker.length) : text)
        .join('').replace(/\S(?:[^\n]*\S)?/g, (line) => command === 'code' ? inlineCodeMarkdown(line) : marker + line + marker);
    source.setSelectionRange(start, end, source.selectionDirection);
    replaceSelection(() => isCaret
      ? { text: marker + marker, start: marker.length, end: marker.length }
      : { text: changed, start: 0, end: changed.length });
  }

  function sourceFenceToggle() {
    const value = source.value;
    const caret = source.selectionStart === source.selectionEnd ? source.selectionStart : null;
    const selectionEnd = source.selectionEnd > source.selectionStart && value[source.selectionEnd - 1] === '\n'
      ? source.selectionEnd - 1 : source.selectionEnd;
    let rangeStart = source.selectionStart ? value.lastIndexOf('\n', source.selectionStart - 1) + 1 : 0;
    const nextNewline = value.indexOf('\n', selectionEnd);
    let rangeEnd = nextNewline < 0 ? value.length : nextNewline;
    // Scan only fence candidates to establish context, then allocate lines
    // for the actual replacement. A fence may begin or end outside it.
    let openFence = null;
    for (const match of value.matchAll(/(^|\n)([\x60~]{3}[^\n]*)/g)) {
      const offset = match.index + match[1].length;
      if (!openFence && offset > rangeEnd) break;
      const fence = window.markdownVisionReader.readCodeFence(match[2], openFence?.delimiter);
      if (!fence) continue;
      if (!openFence) openFence = { start: offset, delimiter: fence[1] };
      else {
        const closeEnd = offset + match[2].length;
        if (closeEnd >= rangeStart) {
          rangeStart = Math.min(rangeStart, openFence.start);
          rangeEnd = Math.max(rangeEnd, closeEnd);
        }
        openFence = null;
      }
    }
    if (openFence) {
      rangeStart = Math.min(rangeStart, openFence.start);
      rangeEnd = value.length;
    }
    const lines = value.slice(rangeStart, rangeEnd).split('\n');
    const fenced = new Map();
    let opening = null;
    for (const [index, line] of lines.entries()) {
      const fence = window.markdownVisionReader.readCodeFence(line, opening?.delimiter);
      if (!fence) continue;
      if (!opening) opening = { start: index, delimiter: fence[1], end: lines.length - 1 };
      else {
        opening.end = index;
        opening.closed = true;
        for (let row = opening.start; row <= opening.end; row += 1) fenced.set(row, opening);
        opening = null;
      }
    }
    if (opening) for (let row = opening.start; row <= opening.end; row += 1) fenced.set(row, opening);
    const from = 0;
    const to = lines.length - 1;
    const remove = lines.slice(from, to + 1).every((line, i) => !line.trim() || fenced.has(from + i))
      && lines.slice(from, to + 1).some((_, i) => fenced.has(from + i));
    const output = [];
    for (let row = from; row <= to;) {
      const block = fenced.get(row);
      if (block) {
        output.push(...lines.slice(remove ? row + 1 : row, block.end + (remove && block.closed ? 0 : 1)));
        row = block.end + 1;
      } else if (remove || !lines[row].trim()) {
        output.push(lines[row++]);
      } else {
        const first = row++;
        while (row <= to && !fenced.has(row)) row += 1;
        const content = lines.slice(first, row);
        while (content.length > 1 && !content.at(-1).trim()) content.pop();
        output.push(fenceCode(content.join('\n')), ...lines.slice(first + content.length, row));
      }
    }
    if (from === to && !lines[from].trim() && !fenced.has(from)) output.splice(0, 1, fenceCode(lines[from]));
    source.setSelectionRange(rangeStart, rangeEnd, source.selectionDirection);
    const text = output.join('\n');
    const inserted = !remove && output.length === 1 && closedCodeBlock(output[0])?.closer;
    if (inserted) {
      const bodyStart = text.indexOf('\n') + 1;
      const bodyEnd = text.lastIndexOf('\n');
      // Keep an empty block ready for typing and keep the fence outside the selection.
      const point = caret === null ? null : Math.min(bodyEnd, bodyStart + caret - rangeStart);
      replaceSelection(() => ({ text, start: point ?? bodyStart, end: point ?? bodyEnd }));
    } else replaceSelection(() => ({ text, start: 0, end: text.length }));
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
      let lines = original.split('\n');
      const nonblank = lines.filter((line) => line.trim());
      if (nonblank.length && nonblank.every((line) => /^ {0,3}>[ \t]?/.test(line))) {
        lines = lines.map((line) => line.replace(/^ {0,3}>[ \t]?/, ''));
      }
      if (/^\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*$/.test(lines[0])) lines.shift();
      const before = source.value.slice(0, start), after = source.value.slice(end);
      const prefix = before && !/(?:^|\n)[ \t]*\n$/.test(before) ? '\n' : '';
      const suffix = after && !/^\n[ \t]*(?:\n|$)/.test(after) ? '\n' : '';
      const text = prefix + '> [!' + type + ']\n' + (lines.length ? lines.map((line) => line ? '> ' + line : '> ').join('\n') : '> ') + suffix;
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
      const markdown = '[' + data.label + '](' + destination + ')';
      const from = existing?.start ?? start;
      const to = existing?.end ?? end;
      if (existing && markdown === source.value.slice(from, to)) return null;
      return { sourcePatch: [from, to, markdown, 1, data.label.length + 1] };
    }, existing ? [[removeLinkAction, 'Remove link']] : []);
  }

  function visualLinkCommand(range) {
    const linkAt = (node) => (node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement)?.closest('a');
    const startLink = linkAt(range.startContainer);
    const endLink = linkAt(range.endContainer);
    const intersectingLinks = range.collapsed ? []
      : [...preview.querySelectorAll('a')].filter((link) => range.intersectsNode(link));
    const existing = startLink && (range.collapsed || startLink === endLink) ? startLink
      : intersectingLinks.length === 1 ? intersectingLinks[0] : null;
    const selected = range.toString();
    const before = visualSnapshot();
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
      if (!syncVisualDraft()) return;
      rememberVisualChange(before);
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
          if (existing.textContent !== data.label) existing.textContent = data.label;
          focusLink(existing, true);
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
        focusLink(link, true);
      }) };
    }, existing ? [[removeLinkAction, 'Remove link']] : []);
  }

  function escapeMediaAttribute(value) {
    return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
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

  function insertVideo(range) {
    const url = window.prompt(interfaceText('Video URL'), 'https://');
    if (url === null) return;
    const media = readVideoUrl(url.trim());
    if (!media) {
      window.alert(interfaceText('Invalid video URL.'));
      return;
    }
    if (!range) {
      const markup = media.embed
        ? `<iframe src="${media.embed}"></iframe>\n\n[${interfaceText('Watch on YouTube')}](${media.watch})`
        : `<video controls src="${escapeMediaAttribute(media.direct)}"></video>`;
      const text = '\n\n' + markup + '\n\n';
      replaceSelection(() => ({ text, start: text.length, end: text.length }));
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
      fragment.append(document.createElement('br'), link);
    }
    fragment.append(document.createElement('br'));
    const end = fragment.lastChild;
    range.deleteContents();
    range.insertNode(fragment);
    window.getSelection().collapse(end.parentNode, [...end.parentNode.childNodes].indexOf(end) + 1);
  }

  function sourceHtmlMark(open, close) {
    replaceSelection((selected) => {
      const text = selected.startsWith(open) && selected.endsWith(close)
        ? selected.slice(open.length, -close.length) : selected.split('\n')
          .map((line) => line ? open + line + close : line).join('\n');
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
      replaceSelection(() => ({ text, start: text.length, end: text.length }));
    },
    video: () => insertVideo(),
    table: () => {
      const columns = parseTableColumnCount(window.prompt(interfaceText('Number of columns (2–8)'), '3'));
      if (columns === null) return;
      const heading = Array.from({ length: columns }, (_, index) => interfaceText('Header {number}', { number: index + 1 }, false));
      const row = Array.from({ length: columns }, () => interfaceText('Cell'));
      const value = `| ${heading.join(' | ')} |\n| ${heading.map(() => '---').join(' | ')} |\n| ${row.join(' | ')} |`;
      const end = source.selectionEnd;
      const lineEnd = source.value.indexOf('\n', end);
      const insertAt = lineEnd < 0 ? source.value.length : lineEnd;
      source.setSelectionRange(insertAt, insertAt);
      const prefix = insertAt ? '\n\n' : '';
      const suffix = insertAt < source.value.length ? '\n' : '';
      replaceSelection(() => ({ text: prefix + value + suffix, start: prefix.length + 2, end: prefix.length + 2 + heading[0].length }));
    },
    link: sourceLinkCommand,
    undo: () => document.execCommand('undo'),
    redo: () => document.execCommand('redo')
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

  function visualRuns(range, root = preview) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const runs = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!range.intersectsNode(node)) continue;
      const start = node === range.startContainer ? range.startOffset : 0;
      const end = node === range.endContainer ? range.endOffset : node.length;
      if (end > start) runs.push({ node, start, end });
    }
    return runs;
  }

  function visualTargets(range) {
    if (!range) return [];
    const blocks = [...preview.children].filter((node) => range.intersectsNode(node));
    if (range.collapsed) return blocks;
    const runs = visualRuns(range);
    return blocks.filter((node) => runs.some((run) => node.contains(run.node)) || !node.textContent);
  }

  function visualFormatState(command, range) {
    if (!range) return false;
    if (range.collapsed && visualTypingMarks?.node === range.startContainer
        && visualTypingMarks.offset === range.startOffset && visualTypingMarks.marks.has(command)) {
      return visualTypingMarks.marks.get(command);
    }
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

  function visualSnapshot(html = preview.innerHTML) {
    const selection = window.getSelection();
    const point = (node, offset) => preview.contains(node) ? textOffset(preview, node, offset) : 0;
    const field = document.activeElement.closest('.visual-code-editor');
    const cell = tableCellAt(selection.anchorNode);
    const value = source.value;
    return {
      html,
      markdown: visualScope ? value.slice(visualScope.start, visualScope.end) : value,
      scope: visualScope ? { ...visualScope } : null,
      followsHistory: value === visualHistorySource,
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
    source.value = markdown;
    previewSource = source.value;
    lastVisualHtml = preview.innerHTML;
    const nodes = new Map([...preview.children].map((node) => [node.dataset.visualBlock, node]));
    visualBlocks = new Map([...snapshot.blocks].flatMap(([id, block]) => {
      const node = nodes.get(id);
      return node ? [[id, { ...block, html: rebaseSnapshotHtml(block.html, snapshot.imageBase), node }]] : [];
    }));
    visualRanges = snapshot.ranges;
    visualCodeOrigins = new Map([...snapshot.origins].map(([id, origin]) => {
      const block = origin.block.cloneNode(true);
      rebaseSnapshotImages(block, snapshot.imageBase);
      return [id, { ...origin, block }];
    }));
    visualBaseline = { ...snapshot.baseline, html: rebaseSnapshotHtml(snapshot.baseline.html, snapshot.imageBase) };
    restoreCodeEditors();
    const caret = snapshot.codeSelection;
    const field = caret && preview.querySelector('[data-visual-block="' + caret.id + '"] .visual-code-editor');
    if (field) {
      field.focus({ preventScroll: true });
      field.setSelectionRange(caret.start, caret.end, caret.direction);
      field.scrollTop = caret.top;
      field.scrollLeft = caret.left;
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

  function clearVisualHistory() {
    visualUndo.length = 0;
    visualRedo.length = 0;
    visualHistorySource = null;
    lastTyping = null;
  }

  function rememberVisualChange(before, inputType = '') {
    const value = source.value;
    const markdown = visualScope ? value.slice(visualScope.start, visualScope.end) : value;
    if (before.html === lastVisualHtml && before.markdown === markdown) return;
    if (!before.followsHistory) clearVisualHistory();
    const time = performance.now();
    const typing = /^(insertText|insertCompositionText|deleteContentBackward|deleteContentForward)$/.test(inputType);
    const start = before.codeSelection?.start ?? before.anchor;
    const end = before.codeSelection?.end ?? before.focus;
    const merge = typing && lastTyping?.type === inputType && time - lastTyping.time < 700
      && lastTyping.codeId === before.codeSelection?.id && lastTyping.position === start && start === end;
    const after = visualSnapshot(lastVisualHtml);
    if (merge && visualUndo.length) visualUndo.at(-1).after = after;
    else visualUndo.push({ before, after });
    let size = 0;
    for (let i = visualUndo.length - 1; i >= 0; i -= 1) {
      const entry = visualUndo[i];
      size += entry.before.html.length + entry.before.markdown.length + entry.after.html.length + entry.after.markdown.length;
      if (i < visualUndo.length - 1 && (size > 4_000_000 || visualUndo.length - i > 100)) {
        visualUndo.splice(0, i + 1);
        break;
      }
    }
    visualHistorySource = value;
    visualRedo.length = 0;
    lastTyping = typing ? { type: inputType, time, codeId: after.codeSelection?.id,
      position: after.codeSelection?.start ?? after.anchor } : null;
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

  function stepVisualHistory(command) {
    const undo = command === 'undo';
    const from = undo ? visualUndo : visualRedo;
    const to = undo ? visualRedo : visualUndo;
    const entry = from.at(-1);
    if (!entry) return;
    const expected = undo ? entry.after : entry.before;
    const snapshot = undo ? entry.before : entry.after;
    const value = source.value;
    const current = expected.scope ? value.slice(expected.scope.start, expected.scope.end) : value;
    if (value !== visualHistorySource || current !== expected.markdown) {
      clearVisualHistory();
      return;
    }
    hideRestriction();
    visualScope = expected.scope ? { ...expected.scope } : null;
    if (visualScope) largeVisualSections();
    restoreVisualSnapshot(snapshot);
    from.pop();
    to.push(entry);
    visualHistorySource = source.value;
    lastTyping = null;
    updateVisualSectionNavigation();
    updateDirty();
    updateTools();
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
    const caretStart = caretMark ? textOffset(preview, caretMark, 0) : null;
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
    const before = visualSnapshot(lastVisualHtml);
    const { marks } = visualTypingMarks;
    visualTypingMarks = null;
    const text = document.createTextNode(event.data);
    range.insertNode(text);
    const selection = window.getSelection();
    selection.setBaseAndExtent(text, 0, text, text.length);
    for (const [command, enabled] of marks) {
      const inserted = currentVisualRange();
      if (visualFormatState(command, inserted) !== enabled) toggleVisualMark(command, inserted, preview, true);
    }
    selection.collapseToEnd();
    visualTypingMarks = { node: selection.anchorNode, offset: selection.anchorOffset, marks };
    syncVisualDraft();
    rememberVisualChange(before, event.inputType);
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
    const range = editingSurface === preview ? visualRange() : null;
    const inCode = document.activeElement.matches('.visual-code-editor');
    const inTable = tableCellAt(document.activeElement) || tableCellAt(range?.startContainer);
    for (const button of tools.querySelectorAll('[data-command]')) {
      const { command } = button.dataset;
      const history = command === 'undo' || command === 'redo';
      button.disabled = editingSurface === preview && (!preview.isContentEditable
        || (!history && ((inCode && command !== 'codeblock') || (inTable && (!tableFormatCell(range) || !tableInlineCommands.includes(command)
          || (command !== 'code' && tableSelectionContainsCode(range, tableFormatCell(range)))))
          || !(command in visualCommands || command in visualMarks || command in visualBlocksByCommand || command === 'task' || command === 'video' || command === 'alert'))));
      if (editingSurface === preview && command === 'video' && !acceptablePictureRange(range)) button.disabled = true;
      if (command in visualMarks || command in visualBlocksByCommand || command in sourceBlockFormats) {
        if (editingSurface === preview && !button.disabled) {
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

  function runCommand(command) {
    if (editingSurface === source) {
      source.focus();
      if (command === 'alert') insertAlert();
      else if (command in sourceMarkers) sourceInlineToggle(command);
      else if (command in sourceBlockFormats) sourceBlockToggle(command);
      else if (command === 'codeblock') sourceFenceToggle();
      else commands[command]?.();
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
        const before = visualSnapshot();
        toggleVisualCodeBlocks(selection, [pre]);
        syncVisualDraft();
        rememberVisualChange(before);
        updateTools();
        return;
      }
    }
    if (!history && (tableCellAt(document.activeElement) || tableCellAt(selection?.startContainer)
        || tableCellAt(selection?.endContainer))) {
      const cell = tableFormatCell(selection);
      if (!cell || !tableInlineCommands.includes(command) || (command !== 'code' && tableSelectionContainsCode(selection, cell))) return;
      const before = visualSnapshot();
      toggleVisualMark(command, selection, cell);
      syncVisualDraft();
      rememberVisualChange(before);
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
      stepVisualHistory(command);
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
    const before = visualSnapshot();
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
      syncVisualDraft();
      rememberVisualChange(before);
      updateTools();
    }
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
    if (event.target.matches('[data-editable-list-link],[data-direct-table-cell]')) return;
    if (event.key === 'Escape' && restrictionAnchor) {
      event.preventDefault();
      hideRestriction(restriction.contains(document.activeElement));
      return;
    }
    if (!preview.contains(event.target) && event.target !== document.body) return;
    if (event.key === 'Tab' && !event.shiftKey && restrictionAnchor) {
      event.preventDefault();
      restrictionSource.focus({ preventScroll: true });
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey || event.target.closest('button,input,select,textarea')) return;
    const activatingControl = ['Enter', ' '].includes(event.key) && event.target.matches('td[data-visual-edit],th[data-visual-edit],img[tabindex]');
    if (activatingControl || !(event.key.length === 1 || ['Backspace', 'Delete', 'Enter'].includes(event.key))) return;
    const target = protectedEditTarget(event.target);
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
  toggle.addEventListener('click', () => setActive(!active));
  async function requestCloseConfirmation() {
    if (saving) return false;
    if (!dirty) return true;
    if (closeConfirmation) return closeConfirmation;
    if (closeDialog.open || newFileDialog.open || editDialog.open) return false;
    closeDialog.returnValue = 'cancel';
    $('#closeSave').hidden = !window.desktop?.saveMarkdownFile;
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
    if (saving || newFileDialog.open) return;
    if (dirty) {
      $('#newFileSave').hidden = !window.desktop?.saveMarkdownFile;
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
    if (window.markdownVisionReader.isOpeningDocument()) return;
    window.markdownVisionReader.showDocument('', interfaceText('Untitled.md'));
    reader.hidden = true;
    selectView(panes.dataset.view);
  }
  $('#editorSaveActions').hidden = !window.desktop?.saveMarkdownFile;
  window.markdownVisionReader.isSaving = () => saving;
  window.markdownVisionReader.hasUnsavedChanges = () => dirty;
  window.markdownVisionReader.getPrintDraft = () => active ? { content: source.value, name: fileName } : null;
  saveButton.addEventListener('click', () => saveDraft());
  saveAsButton.addEventListener('click', () => saveDraft(true));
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
      if (!active) setActive(true);
      newFileButton.click();
      return;
    }
    if (key !== 's' || !window.desktop?.saveMarkdownFile) return;
    event.preventDefault();
    if (event.repeat) return;
    if (!active) setActive(true);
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
    if (!file.size || file.size > 25 * 1024 * 1024) { pictureError(); return; }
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
        if (!probe.naturalWidth || !probe.naturalHeight || probe.naturalWidth * probe.naturalHeight > 50_000_000) {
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
      if (!syncVisualDraft() || !source.value.includes(name)) {
        restoreVisualSnapshot(before);
        pictureError();
        return;
      }
      rememberVisualChange(before);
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
    button.addEventListener('click', () => selectView(button.dataset.view));
  });
  source.addEventListener('beforeinput', captureWordEdit);
  source.addEventListener('input', (event) => {
    applyWordEdit(event);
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
        stepVisualHistory(event.inputType === 'historyUndo' ? 'undo' : 'redo');
      }
      return;
    }
    if (event.target.matches('[data-direct-table-cell]')) {
      if (event.inputType.startsWith('format')) {
        event.preventDefault();
        return;
      }
      visualInput = visualSnapshot(lastVisualHtml);
      return;
    }
    if (event.target.matches('.visual-code-editor')) {
      visualInput = visualSnapshot(lastVisualHtml);
      return;
    }
    if (event.target.matches('[data-editable-list-link]')) {
      if (event.inputType === 'insertParagraph' || event.inputType === 'insertLineBreak') {
        event.preventDefault();
        return;
      }
      const selection = window.getSelection();
      if (event.inputType.startsWith('delete') && event.target.textContent.length <= Math.max(1, selection.toString().length)) {
        event.preventDefault();
        return;
      }
      visualInput = visualSnapshot(lastVisualHtml);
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
    visualInput = visualSnapshot(lastVisualHtml);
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
    const before = visualInput || visualSnapshot(lastVisualHtml);
    visualInput = null;
    if (event.target.matches('.visual-code-editor')) {
      resizeCodeEditor(event.target);
      if (event.target.matches('[data-json]')) scheduleJsonValidation(event.target);
    }
    syncVisualDraft();
    rememberVisualChange(before, event.inputType);
    updateTools();
    scheduleCounterpart();
  });
  preview.addEventListener('keydown', (event) => {
    if (exitVisualCodeBlock(event)) {
      event.preventDefault();
      return;
    }
    if (event.key === 'Tab' && !event.isComposing && !event.altKey && !event.ctrlKey && !event.metaKey
        && indentVisualListItem(event.target, event.shiftKey)) {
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
        if (span) editVisualTableCell(span, event.target);
        return;
      }
      if (!(event.ctrlKey || event.metaKey) || !['z', 'y', 'b', 'i'].includes(event.key.toLowerCase())) return;
    }
    if (event.target.matches('[data-editable-list-link]') && event.key === 'Enter') {
      event.preventDefault();
      return;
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
    visualInput = visualSnapshot(lastVisualHtml);
    const text = event.clipboardData.getData('text/plain');
    document.execCommand('insertText', false, event.target.matches('[data-editable-list-link]')
      ? text.replace(/[\r\n]+/g, ' ') : text);
    visualInput = null;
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
  source.addEventListener('click', updateCursor);
  source.addEventListener('keyup', updateCursor);
  source.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (/\.json$/i.test(fileName) && event.key !== 'Tab') return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'b') { event.preventDefault(); runCommand('bold'); }
    else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'i') { event.preventDefault(); runCommand('italic'); }
    else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); runCommand('link'); }
    else if (event.key === 'Tab') {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const moved = !/\.json$/i.test(fileName) && indentSourceListItem(event.shiftKey);
      if (moved) {
        event.preventDefault();
        return;
      }
      if (event.shiftKey || moved === null) return;
      event.preventDefault();
      source.setRangeText('  ', source.selectionStart, source.selectionEnd, 'end');
      source.dispatchEvent(new Event('input', { bubbles: true }));
    } else if (event.key === 'Enter' && source.selectionStart === source.selectionEnd) {
      const lineStart = source.value.lastIndexOf('\n', source.selectionStart - 1) + 1;
      const line = source.value.slice(lineStart, source.selectionStart);
      const list = line.match(/^(\s*)([-+*]|\d+\.)(?:\s+\[[ xX]\])?\s+(.*)$/);
      if (list) {
        event.preventDefault();
        if (!list[3]) {
          const markerStart = lineStart + list[1].length;
          source.setRangeText('', markerStart, source.selectionStart, 'end');
        } else {
          const marker = /^\d+\.$/.test(list[2]) ? `${Number.parseInt(list[2], 10) + 1}.` : list[2];
          const task = /\s+\[[ xX]\]/.test(line) ? '[ ] ' : '';
          source.setRangeText(`\n${list[1]}${marker} ${task}`, source.selectionStart, source.selectionEnd, 'end');
        }
        source.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
  });
  document.addEventListener('markdownvision:documentchanged', (event) => {
    resetReaderMetrics();
    if (!showingDraft) {
      readerPosition = null;
      pendingReaderRestore = null;
    }
    fileName = event.detail.name;
    batchedMarkdown = event.detail.batched === true;
    if (showingDraft) return;
    clearTimeout(wordCountTimer);
    wordCountTimer = null;
    lastCountedSource = wordCountResult = pendingWordEdit = null;
    window.markdownVisionReader.clearStagedImagePreviews?.();
    if (!saving) void Promise.resolve(window.desktop?.clearStagedImages?.()).catch(() => {});
    documentId = event.detail.documentId || null;
    imageBase = event.detail.imageBase || '';
    documentGeneration += 1;
    pictureTarget = null;
    pictureRange = null;
    saved = false;
    saveError.hidden = true;
    pictureErrorVisible = false;
    source.value = event.detail.content;
    clearVisualHistory();
    original = source.value;
    previewSource = null;
    visualScope = null;
    visualSectionIndex = null;
    visualReferenceRevision = null;
    waitingForVisualSection = false;
    updateDirty();
    if (active) setActive(true);
  });

  source.value = original;
  original = source.value;
  updateDirty();
})();
