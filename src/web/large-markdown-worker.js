'use strict';
importScripts('vendor/markdown-it.js', 'vendor/markdown-it-footnote.js', 'vendor/highlight.min.js', 'vendor/highlight-powershell.min.js', 'code-highlighting.js', 'markdown-rendering.js', 'markdown-page-stream.js');
const { renderFence, decorateMarkdown } = self.markdownVisionRendering;
const { MarkdownPageStream, MarkdownContextBudget } = self.MarkdownVisionMarkdownPageStream;

const parser = self.markdownit({ html: true, linkify: true, maxNesting: 100 }).use(self.markdownitFootnote);
self.markdownVisionRendering.configureGfmLinks(parser);
parser.renderer.rules.softbreak = () => '\n';
const escapeHtml = (value) => value.replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'
})[character]);

let locale = 'en';
let backReferenceLabel = 'Back to footnote reference';
let taskLabel = 'Task';
const footnoteAnchor = parser.renderer.rules.footnote_anchor;
parser.renderer.rules.footnote_anchor = (...args) => footnoteAnchor(...args).replace(
  '<a ', `<a lang="${escapeHtml(locale)}" aria-label="${escapeHtml(backReferenceLabel)}" `
);
parser.renderer.rules.fence = renderFence;

let tokens = null;
let env = null;
let cursor = 0;
let sourceLength = 0;
let sourceCursor = 0;
let nextMappedLine = null;
let lineOffsets = null;
let table = null;
let streamState = null;
let collectedStreamContext = null;

const streamFootnoteList = Symbol('streamFootnoteList');
const streamFootnoteDefinitions = Symbol('streamFootnoteDefinitions');
parser.core.ruler.before('footnote_tail', 'markdown_vision_stream_footnote_capture', (state) => {
  if (streamState?.mode !== 'render') return;
  const definitions = [];
  const definitionStack = [];
  for (const token of state.tokens) {
    if (token.type === 'footnote_reference_open') {
      const definition = { label: token.meta.label, tokens: [] };
      definitions.push(definition);
      definitionStack.push(definition);
    } else if (token.type === 'footnote_reference_close') {
      definitionStack.pop();
    } else if (definitionStack.length) {
      definitionStack.at(-1).tokens.push(token);
    }
  }
  // Let the plugin strip definition tokens without building a footer for
  // every note and backlink seen so far. The stream emits that footer at EOF.
  if (state.env.footnotes?.list) {
    state[streamFootnoteList] = state.env.footnotes.list;
    delete state.env.footnotes.list;
  }
  state[streamFootnoteDefinitions] = definitions;
});

parser.core.ruler.after('footnote_tail', 'markdown_vision_stream_footnote_restore', (state) => {
  if (state[streamFootnoteList]) state.env.footnotes.list = state[streamFootnoteList];
  if (streamState?.mode !== 'render') return;

  // Convert page-local footnote token trees to renderer HTML now, then drop
  // the tokens instead of retaining every note body until document EOF.
  for (const definition of state[streamFootnoteDefinitions] || []) {
    const body = definition.tokens;
    streamState.footnoteDefinitions.set(`:${definition.label}`, {
      html: parser.renderer.render(body, parser.options, state.env),
      endsParagraph: body.at(-1)?.type === 'paragraph_close',
    });
    definition.tokens = null;
  }
  for (const item of state.env.footnotes?.list || []) {
    if (!item?.tokens) continue;
    item.html = `<p>${parser.renderer.renderInline(item.tokens, parser.options, state.env)}</p>\n`;
    item.tokens = null;
    item.content = '';
  }
});

function cloneContextRecord(record) {
  const copy = {};
  for (const key of Object.keys(record || {})) copy[key] = record[key];
  return copy;
}

function collectAnchorAliases(tokens, aliases) {
  for (const token of tokens) {
    if (token.type !== 'inline') continue;
    const children = token.children || [];
    for (let index = 0; index < children.length - 2; index += 1) {
      const link = children[index];
      const label = children[index + 1];
      const href = link.type === 'link_open' && link.attrGet('href');
      if (href && /^#[\w-]+$/.test(href) && label.type === 'text' && children[index + 2].type === 'link_close') {
        aliases[label.content.toLowerCase()] = href.slice(1);
      }
    }
  }
}

function* renderStreamFootnotes(state) {
  const footnotes = state.env.footnotes;
  if (!footnotes?.list?.length) return;
  let totalBatches = 0;
  for (const item of footnotes.list) {
    if (!item) continue;
    totalBatches += 1 + Math.ceil(Math.max(1, item.count || 0) / 128);
  }
  let completedBatches = 0;
  const nextProgress = () => Math.min(0.999, ++completedBatches / (totalBatches + 1));
  const callRule = (name, token) => parser.renderer.rules[name](
    token ? [token] : [], 0, parser.options, state.env, parser.renderer,
  );
  yield { type: 'stream-footer-start', progress: 0 };
  for (const [id, item] of footnotes.list.entries()) {
    if (!item) continue;
    const label = item.label;
    const inlineNote = typeof item.html === 'string';
    let body = inlineNote ? item.html : state.footnoteDefinitions.get(`:${label}`);
    const anchorCount = Math.max(1, item.count || 0);
    const inParagraph = inlineNote || body?.endsParagraph === true;
    let html = callRule('footnote_open', { meta: { id, label } });
    if (inlineNote) {
      html += body;
    } else if (body?.html) {
      html += inParagraph ? body.html.replace(/<\/p>\s*$/, '') : body.html;
    }
    html += callRule('footnote_close', { meta: { id, label } });

    // Drop the serialized body after creating the one item message. Its DOM
    // consumer becomes the source of truth while backlink batches are sent.
    item.html = null;
    item.content = '';
    footnotes.list[id] = null;
    state.footnoteDefinitions.delete(`:${label}`);
    body = null;

    yield { type: 'stream-footnote-item', html, inParagraph, progress: nextProgress() };
    for (let start = 0; start < anchorCount; start += 128) {
      let backlinks = '';
      const end = Math.min(anchorCount, start + 128);
      for (let subId = start; subId < end; subId += 1) {
        backlinks += callRule('footnote_anchor', { meta: { id, subId, label } });
      }
      yield { type: 'stream-footnote-backlinks', html: backlinks, inParagraph, progress: nextProgress() };
    }
  }
}

function sendNextStreamFooter() {
  if (!streamState?.footer) throw new Error('The Markdown footnote stream has not started');
  const next = streamState.footer.next();
  if (!next.done) {
    self.postMessage(next.value);
    return;
  }
  self.postMessage({ type: 'stream-footer-end', progress: 1 });
  self.postMessage({ type: 'stream-done', pages: streamState.pageIndex });
  streamState = null;
  collectedStreamContext = null;
}

function streamPage(page) {
  if (!streamState || streamState.mode === 'collect') {
    // Oversized top-level fenced code is emitted as bounded text chunks by
    // MarkdownPageStream. Its contents cannot contain Markdown references,
    // footnotes, or heading aliases, so the context pass can skip the code.
    if (streamState) {
      if (page.code) return;
      const env = {
        references: streamState.env.references || {},
        footnotes: streamState.env.footnotes || { refs: Object.create(null) },
      };
      const tokens = parser.parse(page.source, env);
      collectAnchorAliases(tokens, streamState.env.anchorAliases);
      streamState.env.references = env.references || {};
      streamState.env.footnotes = env.footnotes || { refs: Object.create(null) };
      // The collect pass needs footnote labels, but not the inline footnote
      // token bodies or numbering list. Discard those page-local objects so a
      // long document cannot retain every inline note while indexing context.
      if (Array.isArray(streamState.env.footnotes.list)) streamState.env.footnotes.list.length = 0;
    }
    return;
  }
  if (page.code) {
    self.postMessage({
      type: 'stream-code', code: page.code,
      sourceStart: page.start, sourceEnd: page.end,
      progress: streamState.sourceLength ? Math.min(1, page.end / streamState.sourceLength) : 1,
    });
    return;
  }
  const state = streamState;
  const lines = page.source.split('\n');
  const tokens = parser.parse(page.source, state.env);
  decorateMarkdown(tokens, lines, locale, taskLabel, state.options.alertLabels, state.decorationState);
  let offset = 0;
  const lineOffsets = new Array(lines.length);
  for (let index = 0; index < lines.length; index += 1) {
    lineOffsets[index] = offset;
    offset += lines[index].length + 1;
  }
  for (const token of tokens) {
    if (token.level !== 0 || !token.map || token.nesting !== 1 || !token.tag) continue;
    token.attrSet('data-md-start', String(page.start + (lineOffsets[token.map[0]] ?? 0)));
    token.attrSet('data-md-end', String(page.start + (lineOffsets[token.map[1]] ?? page.source.length)));
  }
  const html = parser.renderer.render(tokens, parser.options, state.env);
  self.postMessage({
    type: 'stream-page',
    page: state.pageIndex++,
    html,
    sourceStart: page.start,
    sourceEnd: page.end,
    progress: state.sourceLength ? Math.min(1, page.end / state.sourceLength) : 1,
  });
}

function startStream(data) {
  streamState = null;
  if (data.mode !== 'collect' && data.mode !== 'render') throw new TypeError('Unknown Markdown stream mode');
  if (!Number.isSafeInteger(data.sourceLength) || data.sourceLength < 0) {
    throw new TypeError('A valid Markdown source length is required');
  }
  const inheritedContext = data.reuseContext ? collectedStreamContext : null;
  if (data.reuseContext && !inheritedContext) throw new Error('The collected Markdown context is no longer available');
  if (data.mode === 'collect') collectedStreamContext = null;
  locale = data.options?.locale || 'en';
  backReferenceLabel = data.options?.backReferenceLabel || 'Back to footnote reference';
  taskLabel = data.options?.taskLabel || 'Task';
  streamState = {
    mode: data.mode === 'collect' ? 'collect' : 'render',
    env: inheritedContext || data.env || {},
    sourceLength: data.sourceLength,
    receivedChars: 0,
    pageIndex: 0,
    options: data.options || {},
    footnoteDefinitions: new Map(),
    decorationState: { aliases: new Map(), usedIds: new Set(), nextSuffix: new Map() },
    pages: new MarkdownPageStream({
      parser,
      pageChars: data.pageChars || 64 * 1024,
      maxCarryChars: data.maxCarryChars || 1024 * 1024,
    }),
  };
  if (data.reuseContext) collectedStreamContext = null;
  if (streamState.mode === 'collect') {
    const budget = new MarkdownContextBudget(data.contextBudget || {});
    streamState.contextBudget = budget;
    const footnotes = streamState.env.footnotes ||= {};
    footnotes.refs = budget.wrap(footnotes.refs || Object.create(null));
    streamState.env.references = budget.wrap(streamState.env.references || Object.create(null));
    streamState.env.anchorAliases = budget.wrap(streamState.env.anchorAliases || Object.create(null));
  } else {
    const refs = streamState.env.footnotes?.refs || Object.create(null);
    const stableRefs = new Proxy({ ...refs }, {
      set(target, label, value) {
        // The footnote plugin resets a label to -1 whenever its definition is
        // parsed. Keep an ID already assigned by an earlier streamed page.
        if (value === -1 && Number.isInteger(target[label]) && target[label] >= 0) return true;
        target[label] = value;
        return true;
      },
    });
    streamState.env.footnotes = { refs: stableRefs, list: [] };
    streamState.decorationState.aliases = new Map(Object.entries(streamState.env.anchorAliases || {}));
  }
}

function appendStream(data) {
  if (!streamState) throw new Error('The Markdown page stream has not started');
  if (typeof data.source !== 'string' || data.source.length > streamState.pages.pageChars) {
    throw new RangeError('A Markdown source range exceeds the configured page limit');
  }
  if (!Number.isSafeInteger(data.sourceStart) || data.sourceStart !== streamState.receivedChars) {
    throw new Error('Markdown source ranges arrived out of order');
  }
  if (data.source.length > streamState.sourceLength - streamState.receivedChars) {
    throw new Error('Markdown source range exceeds the declared document length');
  }
  streamState.receivedChars += data.source.length;
  const pages = streamState.pages.append(data.source);
  for (const page of pages) streamPage(page);
  self.postMessage({ type: 'stream-ack', id: data.id });
}

function finishStream() {
  if (!streamState) throw new Error('The Markdown page stream has not started');
  const state = streamState;
  if (state.receivedChars !== state.sourceLength) {
    throw new Error('The Markdown source stream ended before the document was complete');
  }
  for (const page of state.pages.append('', { final: true })) streamPage(page);
  if (state.mode === 'collect') {
    const footnoteRefs = Object.fromEntries(Object.keys(state.env.footnotes?.refs || {}).map((label) => [label, -1]));
    const context = {
      references: state.options.returnContext === false
        ? state.env.references || {} : cloneContextRecord(state.env.references),
      footnotes: { refs: footnoteRefs },
      anchorAliases: state.options.returnContext === false
        ? state.env.anchorAliases || {} : cloneContextRecord(state.env.anchorAliases),
    };
    if (state.options.returnContext === false) {
      collectedStreamContext = context;
      // The worker keeps the full render context for its second pass, while
      // the Visual editor needs only Markdown reference definitions for its
      // bounded source window.
      self.postMessage({ type: 'stream-context-ready', references: cloneContextRecord(context.references) });
    } else {
      self.postMessage({ type: 'stream-context', context });
    }
  } else {
    state.footer = renderStreamFootnotes(state);
    sendNextStreamFooter();
    return;
  }
  streamState = null;
}

function isOversizedFence(token) {
  // All supported highlighters decline input above this size.
  return token.type === 'fence' && token.level === 0 && token.content.length > 1_000_001;
}

function startsLargeTable(token) {
  return token.type === 'table_open' && token.level === 0 && token.map
    && token.map[1] - token.map[0] >= 1000;
}

function streamableTable(first) {
  let body = -1;
  for (let index = first + 1; index < tokens.length; index++) {
    const token = tokens[index];
    // Raw HTML can change the browser's table parsing context across rows.
    if (token.children?.some(({ type }) => type === 'html_inline')) return null;
    if (token.type === 'tbody_open') body = index;
    if (token.type === 'table_close' && token.level === 0) return body < 0 ? null : { body, end: index };
  }
  return null;
}

function renderTokens(first, last) {
  return parser.renderer.render(tokens.slice(first, last), parser.options, env);
}

function publishBatch(first, data, sourceEnd, progressEnd = sourceEnd) {
  const start = sourceCursor;
  sourceCursor = Math.max(start, sourceEnd);
  const done = cursor >= tokens.length;
  self.postMessage({
    type: 'batch', ...data, sourceStart: start, sourceEnd: sourceCursor,
    ...(first === 0 ? { references: env.references || {} } : {}),
    progress: done ? 1 : Math.min(1, progressEnd / Math.max(1, sourceLength)), done
  });
  if (done) {
    tokens = null;
    env = null;
    lineOffsets = null;
    nextMappedLine = null;
  }
}

function sendTableRows() {
  const first = cursor;
  let size = 0;
  let progressEnd = 0;
  while (cursor < table.end - 1) {
    const token = tokens[cursor++];
    if (token.map) progressEnd = Math.max(progressEnd, lineOffsets[token.map[1]] ?? sourceLength);
    size += token.content?.length || 24;
    if (size >= 24_000 && token.type === 'tr_close') break;
  }
  const rows = renderTokens(first, cursor);
  const tableDone = cursor >= table.end - 1;
  if (tableDone) {
    cursor = table.end + 1;
    table = null;
  }
  publishBatch(first, { rows, tableDone }, sourceCursor, progressEnd || sourceCursor);
}

function sendNextBatch() {
  if (table) { sendTableRows(); return; }
  const first = cursor;
  if (cursor < tokens.length && startsLargeTable(tokens[cursor])) {
    table = streamableTable(cursor);
    if (table) {
      const end = lineOffsets[tokens[cursor].map[1]] ?? sourceLength;
      cursor = table.body + 1;
      const progressEnd = lineOffsets[tokens[first].map[0]] ?? sourceCursor;
      publishBatch(first, { html: renderTokens(first, cursor) + '</tbody></table>', tableStart: true }, end, progressEnd);
      return;
    }
  }
  let count = 0;
  let nesting = 0;
  let htmlDepth = 0;
  let code = null;
  if (cursor < tokens.length && isOversizedFence(tokens[cursor])) {
    const { content, info } = tokens[cursor++];
    code = { text: content, terminalNewline: content.endsWith('\n'), info: info.trim().split(/\s+/, 1)[0].slice(0, 80) };
  }
  while (!code && cursor < tokens.length) {
    if (cursor > first && nesting === 0 && htmlDepth === 0
        && (isOversizedFence(tokens[cursor]) || startsLargeTable(tokens[cursor]))) break;
    const token = tokens[cursor++];
    nesting += token.nesting;
    count += token.content?.length || 24;
    if (token.type === 'html_block') {
      for (const tag of token.content.matchAll(/<\s*(\/?)\s*(address|article|aside|blockquote|details|dialog|div|dl|fieldset|figure|footer|form|h[1-6]|header|main|menu|nav|ol|p|pre|section|table|ul)\b[^>]*>/gi)) {
        if (tag[1]) htmlDepth = Math.max(0, htmlDepth - 1);
        else if (!/\/\s*>$/.test(tag[0])) htmlDepth += 1;
      }
    }
    if (count >= 24_000 && nesting === 0 && htmlDepth === 0) break;
  }

  const nextLine = nextMappedLine[cursor];
  const end = nextLine < 0 ? sourceLength : (lineOffsets[nextLine] ?? sourceLength);
  publishBatch(first, code ? { code } : { html: renderTokens(first, cursor) }, end);
}

function begin(source, options) {
  locale = options.locale || 'en';
  backReferenceLabel = options.backReferenceLabel || 'Back to footnote reference';
  taskLabel = options.taskLabel || 'Task';
  source = source.replace(/\r\n?/g, '\n');
  const lines = source.split('\n');
  env = {};
  tokens = parser.parse(source, env);
  decorateMarkdown(tokens, lines, locale, taskLabel, options.alertLabels);
  lineOffsets = new Uint32Array(lines.length);
  let offset = 0;
  for (let index = 0; index < lines.length; index += 1) {
    lineOffsets[index] = offset;
    offset += lines[index].length + 1;
  }
  for (const token of tokens) {
    if (token.level !== 0 || !token.map || token.nesting !== 1 || !token.tag) continue;
    token.attrSet('data-md-start', String(lineOffsets[token.map[0]] ?? 0));
    token.attrSet('data-md-end', String(lineOffsets[token.map[1]] ?? source.length));
  }
  nextMappedLine = new Int32Array(tokens.length + 1);
  let next = -1;
  nextMappedLine[tokens.length] = next;
  for (let index = tokens.length - 1; index >= 0; index -= 1) {
    const token = tokens[index];
    if (token.level === 0 && token.map) next = token.map[0];
    nextMappedLine[index] = next;
  }
  sourceLength = source.length;
  sourceCursor = 0;
  cursor = 0;
  table = null;
  sendNextBatch();
}

self.onmessage = async (event) => {
  try {
    if (event.data.type === 'stream-start') {
      startStream(event.data);
    } else if (event.data.type === 'stream-chunk') {
      appendStream(event.data);
    } else if (event.data.type === 'stream-finish') {
      finishStream();
    } else if (event.data.type === 'stream-footer-next') {
      sendNextStreamFooter();
    } else if (event.data.type === 'stream-cancel') {
      streamState = null;
      collectedStreamContext = null;
      self.postMessage({ type: 'stream-cancelled', id: event.data.id });
    } else if (event.data.type === 'start') {
      const payload = event.data.source;
      const source = typeof Blob !== 'undefined' && payload instanceof Blob ? await payload.text() : payload;
      begin(source, event.data.options || {});
    } else if (event.data.type === 'next' && tokens) {
      sendNextBatch();
    }
  } catch (error) {
    if (event.data.type?.startsWith('stream-')) {
      streamState = null;
      collectedStreamContext = null;
    }
    self.postMessage({ type: 'error', message: String(error?.message || error), ...(error?.code ? { code: error.code } : {}) });
  }
};
