'use strict';
importScripts('vendor/markdown-it.js', 'vendor/markdown-it-footnote.js', 'vendor/highlight.min.js', 'vendor/highlight-powershell.min.js', 'code-highlighting.js', 'markdown-rendering.js', 'markdown-page-stream.js', 'markdown-scan-index.js', 'rendered-search.js', 'word-count.js');
const { renderFence, decorateMarkdown, applyHeadingAssignments, applyFootnoteAssignments, headingText } = self.markdownVisionRendering;
const { takeSource } = self.MarkdownVisionMarkdownPageStream;

const parser = self.markdownit({ html: true, linkify: true, maxNesting: 100 }).use(self.markdownitFootnote);
self.markdownVisionRendering.configureGfmLinks(parser);
parser.renderer.rules.softbreak = () => '\n';
const escapeHtml = (value) => value.replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'
})[character]);

function renderPlainFence(tokens, index) {
  const { content, info } = tokens[index];
  const codeInfo = escapeHtml(info.trim().split(/\s+/, 1)[0].slice(0, 80));
  const attributes = ' data-code-info="' + codeInfo + '" data-code-detected=""'
    + (content.endsWith('\n') ? ' data-code-terminal-newline="true"' : '');
  return '<pre' + attributes + '><code>' + escapeHtml(content) + '</code></pre>\n';
}

let locale = 'en';
let backReferenceLabel = 'Back to footnote reference';
let taskLabel = 'Task';
let plainCodeFences = false;
function useOptions(options) {
  locale = options?.locale || 'en';
  taskLabel = options?.taskLabel || 'Task';
  backReferenceLabel = options?.backReferenceLabel || 'Back to footnote reference';
}
const footnoteAnchor = parser.renderer.rules.footnote_anchor;
parser.renderer.rules.footnote_anchor = (...args) => footnoteAnchor(...args).replace(
  '<a ', `<a lang="${escapeHtml(locale)}" aria-label="${escapeHtml(backReferenceLabel)}" `
);
parser.renderer.rules.fence = (...args) => {
  return plainCodeFences ? renderPlainFence(args[0], args[1]) : renderFence(...args);
};

// A page rendered by itself shows its notes' numbers but builds no footer.
parser.core.ruler.before('footnote_tail', 'markdown_vision_stream_footnote_list', (state) => {
  if (state.env.pageOnly && state.env.footnotes) delete state.env.footnotes.list;
});

// The scan or footer pass under way.
let streamState = null;
let pageReconstructionContext = null;
let nextFootnoteSourceRequestId = 1;
const pendingFootnoteSourceRequests = new Map();
const FOOTNOTE_SOURCE_BATCH_MAX_ITEMS = 16;
const FOOTNOTE_SOURCE_BATCH_MAX_CHARS = 256 * 1024;

function requestFootnoteSources(state, records) {
  const ranges = records.map((record) => ({ sourceStart: record.sourceStart, sourceEnd: record.sourceEnd }));
  const totalChars = ranges.reduce((sum, range) => {
    const length = range.sourceEnd - range.sourceStart;
    if (!Number.isSafeInteger(range.sourceStart) || !Number.isSafeInteger(range.sourceEnd)
        || range.sourceStart < 0 || range.sourceEnd <= range.sourceStart
        || range.sourceEnd > state.sourceLength || length > FOOTNOTE_SOURCE_BATCH_MAX_CHARS) {
      throw new RangeError('A footnote source range is outside the bounded read size');
    }
    return sum + length;
  }, 0);
  if (ranges.length < 1 || ranges.length > FOOTNOTE_SOURCE_BATCH_MAX_ITEMS
      || !Number.isSafeInteger(totalChars) || totalChars > FOOTNOTE_SOURCE_BATCH_MAX_CHARS) {
    return Promise.reject(new RangeError('A footnote source batch exceeds the bounded read size'));
  }
  const id = nextFootnoteSourceRequestId++;
  return new Promise((resolve, reject) => {
    pendingFootnoteSourceRequests.set(id, { resolve, reject, stream: state, ranges });
    self.postMessage({ type: 'stream-footnote-source-request', id, ranges, totalChars });
  });
}

// One record of the footer; the page asks for the next.
function sendNextFooterRecord() {
  const state = streamState;
  if (state?.mode !== 'footer') throw new Error('The Markdown footnote stream has not started');
  void state.footer.next().then((next) => {
    if (streamState !== state) return;
    if (next.done) streamState = null;
    self.postMessage(next.done ? { type: 'stream-done' } : next.value);
  }).catch((error) => {
    if (streamState !== state) return;
    rejectPendingFootnoteSourceRequests(state, error);
    streamState = null;
    self.postMessage({ type: 'error', message: String(error?.message || error) });
  });
}

function rejectPendingFootnoteSourceRequests(state, error) {
  for (const [id, pending] of pendingFootnoteSourceRequests) {
    if (pending.stream !== state) continue;
    pendingFootnoteSourceRequests.delete(id);
    pending.reject(error);
  }
}

// Scan index stream: the Reader's open path. See markdown-scan-index.js.
function startScanStream(data) {
  if (!Number.isSafeInteger(data.sourceLength) || data.sourceLength < 0
      || !Number.isSafeInteger(data.pageChars) || data.pageChars <= 0
      || !Number.isSafeInteger(data.maxCarryChars) || data.maxCarryChars < data.pageChars) {
    throw new TypeError('Invalid Markdown scan stream');
  }
  const { MarkdownScanIndex } = self.MarkdownVisionScanIndex;
  // A region scan (after an edit) starts at regionStart with the document's
  // references and may stop at any of cutOffsets (see markdown-scan-index.js).
  const region = data.region || null;
  if (region && (!Number.isSafeInteger(region.start) || region.start < 0
      || !(region.cutOffsets instanceof Float64Array))) {
    throw new TypeError('Invalid Markdown region scan');
  }
  const cutOffsets = region ? new Set(region.cutOffsets) : null;
  const state = { mode: 'scan', receivedChars: region?.start || 0, sourceLength: data.sourceLength,
    sourceLengthUpperBound: data.sourceLengthUpperBound === true, chunkChars: data.maxCarryChars, abandoned: false,
    region: Boolean(region) };
  // A document whose headings or links depend on something further on is read
  // again with the facts the pass before it found.
  state.begin = (facts = null) => new MarkdownScanIndex({
    parser, headingText, pageChars: data.pageChars, maxPageChars: data.maxCarryChars, facts,
    plainCode: typeof data.plainCode === 'string' ? data.plainCode : null,
    ...(region ? { startOffset: region.start, references: region.references || null,
      aliases: region.aliases || new Map(), noteAliases: region.noteAliases || null,
      cutAt: (offset) => cutOffsets.has(offset) } : {}),
    onPage: (page) => self.postMessage({ type: 'stream-index-page', ...page,
      progress: state.sourceLength ? Math.min(1, page.sourceEnd / state.sourceLength) : 1 }),
  });
  state.scan = state.begin();
  // The whole document passes through here, so its words are counted too.
  if (!region) {
    // The page segments the chunks that need it, if it can.
    const { WordStream, SEGMENT_LATER } = self.MarkdownVisionWordCount;
    state.words = new WordStream({ segmenter: data.options?.segmentWords ? SEGMENT_LATER : null });
  }
  streamState = state;
}

function reportScanAbandoned(state) {
  if (state.abandoned || state.scan.eligible) return;
  state.abandoned = true;
  self.postMessage({ type: 'stream-index-abandoned', reason: state.scan.reason });
}

function appendScanStream(data) {
  const state = streamState;
  if (state?.mode !== 'scan') throw new Error('The Markdown page stream has not started');
  // Source arrives in transport chunks, independent of the page size.
  if (typeof data.source !== 'string' || data.source.length > state.chunkChars) {
    throw new RangeError('A Markdown source range exceeds the configured chunk limit');
  }
  if (!Number.isSafeInteger(data.sourceStart) || data.sourceStart !== state.receivedChars) {
    throw new Error('Markdown source ranges arrived out of order');
  }
  if (!state.sourceLengthUpperBound && data.source.length > state.sourceLength - state.receivedChars) {
    throw new RangeError('A Markdown source range exceeds the document length');
  }
  state.receivedChars += data.source.length;
  state.scan.push(data.source);
  state.words?.push(data.source);
  reportScanAbandoned(state);
  // A converged region scan needs no more source.
  self.postMessage({ type: 'stream-ack', id: data.id, converged: state.scan.converged !== null });
}

function finishScanStream() {
  const state = streamState;
  if (state?.mode !== 'scan') throw new Error('The Markdown page stream has not started');
  if (!state.sourceLengthUpperBound && state.receivedChars !== state.sourceLength) {
    throw new Error('The Markdown source stream ended before the document was complete');
  }
  const result = state.scan.finish();
  const words = state.words?.finish() ?? null;
  if (result?.again) {
    state.sourceLength = state.receivedChars;
    state.sourceLengthUpperBound = false;
    state.receivedChars = 0;
    state.words = null;
    state.scan = state.begin(result.again);
    self.postMessage({ type: 'stream-scan-again', reason: result.again.reason, words });
    return;
  }
  streamState = null;
  if (!result) {
    reportScanAbandoned(state);
    self.postMessage({ type: 'stream-scan-abandoned', reason: state.scan.reason, words });
    return;
  }
  // The footer renders once the Reader holds the pages (startScanFooter).
  const footnotes = result.footnotes;
  scanFootnotes = footnotes?.items.length && !state.region
    ? { items: footnotes.items, ids: footnotes.ids, references: result.references, sourceLength: result.length } : null;
  self.postMessage({ type: 'stream-indexed', pages: result.pages, references: { ...result.references }, footnoteIds: footnotes?.ids ?? null, footnoteCount: footnotes?.items.length || 0,
    aliases: result.aliases, aliasMap: state.region ? null : result.aliasMap,
    noteAliases: state.region ? null : result.noteAliases, noteHeadings: result.noteHeadings === true, converged: result.converged, words });
}

// The scan's footnotes, kept for the footer pass that follows it.
let scanFootnotes = null;

function startScanFooter(data) {
  const notes = scanFootnotes;
  scanFootnotes = null;
  if (!notes) throw new Error('The Markdown footnotes are unavailable');
  const options = data.options || {};
  useOptions(options);
  plainCodeFences = options.plainCodeFences === true;
  const state = { mode: 'footer', sourceLength: notes.sourceLength, options, footer: null };
  state.footer = renderScanFootnotes(state, notes);
  streamState = state;
  sendNextFooterRecord();
}

// A definition longer than one request, read in parts.
async function readLongFootnoteSource(state, { sourceStart, sourceEnd }) {
  const parts = [];
  for (let start = sourceStart; start < sourceEnd && streamState === state;) {
    const end = Math.min(sourceEnd, start + FOOTNOTE_SOURCE_BATCH_MAX_CHARS);
    parts.push(...await requestFootnoteSources(state, [{ sourceStart: start, sourceEnd: end }]));
    start = end;
  }
  return parts.join('');
}

// The footer of the scanned document. Definitions are read again from the document in bounded batches.
async function* renderScanFootnotes(state, { items, ids, references }) {
  const { renderFootnoteBody } = self.MarkdownVisionScanIndex;
  const count = items.length;
  const env = {};
  const progress = (id, fraction) => Math.min(0.999, (id + fraction) / count);
  const callRule = (name, meta) => parser.renderer.rules[name]([{ meta }], 0, parser.options, env, parser.renderer);
  const decorate = (tokens, lines) => decorateMarkdown(tokens, lines, locale, taskLabel, state.options.alertLabels || {});
  yield { type: 'stream-footer-start', progress: 0 };
  for (let start = 0; start < count;) {
    const records = [];
    let chars = 0;
    let end = start;
    while (end < count && end - start < FOOTNOTE_SOURCE_BATCH_MAX_ITEMS) {
      const item = items[end];
      if (item.sourceEnd > item.sourceStart) {
        const size = item.sourceEnd - item.sourceStart;
        if (records.length && chars + size > FOOTNOTE_SOURCE_BATCH_MAX_CHARS) break;
        records.push(item);
        chars += size;
      }
      end += 1;
    }
    const sources = !records.length ? [] : chars > FOOTNOTE_SOURCE_BATCH_MAX_CHARS
      ? [await readLongFootnoteSource(state, records[0])] : await requestFootnoteSources(state, records);
    if (streamState !== state) return;
    const sourceOf = new Map(records.map((record, index) => [record, sources[index]]));
    for (let id = start; id < end; id += 1) {
      const item = items[id];
      items[id] = null;
      const label = item.label ?? undefined;
      const body = renderFootnoteBody(parser, item, sourceOf.get(item) ?? '', ids, references, decorate);
      const inParagraph = body.endsParagraph;
      const html = callRule('footnote_open', { id, label })
        + (inParagraph ? body.html.replace(/<\/p>\s*$/, '') : body.html)
        + callRule('footnote_close', { id, label });
      yield { type: 'stream-footnote-item', html, inParagraph, progress: progress(id, 0.5) };
      const anchorCount = Math.max(1, item.count || 0);
      for (let first = 0; first < anchorCount; first += 128) {
        let backlinks = '';
        const last = Math.min(anchorCount, first + 128);
        for (let subId = first; subId < last; subId += 1) backlinks += callRule('footnote_anchor', { id, subId, label });
        yield { type: 'stream-footnote-backlinks', html: backlinks, inParagraph,
          progress: progress(id, 0.5 + 0.5 * last / anchorCount) };
      }
    }
    start = end;
  }
  yield { type: 'stream-footer-end', progress: 1 };
}

// Rebuild one complete ordinary page in a dedicated, idle worker. This does
// not certify the supplied source or dependencies: the caller owns the
// revision lease and must validate those before accepting the response.
function startPageReconstructionContext(data) {
  if (streamState) throw new Error('The Markdown worker is busy');
  if (typeof data.documentId !== 'string' || !data.documentId
      || !Number.isSafeInteger(data.revision) || data.revision < 0) {
    throw new TypeError('Invalid Markdown page context');
  }
  pageReconstructionContext = { documentId: data.documentId, revision: data.revision };
  self.postMessage({ type: 'page-context-ready', id: data.id, documentId: data.documentId, revision: data.revision });
}

function reconstructPage(data) {
  checkPageRequest(data);
  const html = buildReconstructedHtml(data);
  self.postMessage({ type: 'page-reconstructed', id: data.id, documentId: data.documentId, revision: data.revision,
    sourceStart: data.sourceStart, sourceEnd: data.sourceStart + data.source.length, html });
}

// Find in a page's rendered text: the page is rendered as for the Reader
// (code without highlighting, which changes no text), its search text is
// taken from the HTML, and the matches that the page alone decides are
// counted. A page with HTML from the document is left to the Reader's DOM.
function searchPage(data) {
  const { query, locale = 'en', from = 0, allowedTags = null } = data;
  if (typeof query !== 'string' || !query || query.length > 32_000 || !Number.isSafeInteger(from) || from < 0
      || typeof locale !== 'string' || (allowedTags !== null && !Array.isArray(allowedTags))) {
    throw new TypeError('Invalid Markdown page search request');
  }
  const began = performance.now();
  checkPageRequest(data);
  // An ordinary page whose source cannot give a match is not rendered. Its
  // text would sit between "\n"s, which no query spans.
  if (!data.part && !data.returnText
      && !self.MarkdownVisionRenderedSearch.pageMayMatch(data.source, query, locale)) {
    self.postMessage({ type: 'page-searched', id: data.id, documentId: data.documentId, revision: data.revision,
      sourceStart: data.sourceStart, sourceEnd: data.sourceStart + data.source.length, text: '', leading: true,
      trailing: true, skipped: true, timing: { render: 0, text: 0, count: performance.now() - began } });
    return;
  }
  const rendered = buildReconstructedHtml({ ...data, options: { ...(data.options || {}), plainCodeFences: true } },
    { inspect: true });
  const renderDone = performance.now();
  const { htmlSearchText, countPageMatches, matchReach } = self.MarkdownVisionRenderedSearch;
  const text = rendered.rawHtml ? null : htmlSearchText(rendered.html, { allowedTags: allowedTags ? new Set(allowedTags) : null });
  const textDone = performance.now();
  let result;
  if (!text) result = { needsDom: true, reason: rendered.rawHtml ? 'document html' : htmlSearchText.lastFailure };
  else if (text.text.length <= 2 * matchReach(query)) result = { text: text.text, leading: text.leading, trailing: text.trailing };
  else result = { ...countPageMatches(text.text, query, locale, Math.min(from, text.text.length)), leading: text.leading, trailing: text.trailing };
  if (data.returnText && text) result.fullText = text.text;
  result.timing = { render: renderDone - began, text: textDone - renderDone,
    count: performance.now() - textDone };
  self.postMessage({ type: 'page-searched', id: data.id, documentId: data.documentId, revision: data.revision,
    sourceStart: data.sourceStart, sourceEnd: data.sourceStart + data.source.length, ...result });
}

function checkPageRequest(data) {
  if (streamState) throw new Error('The Markdown worker is busy');
  if (typeof data.source !== 'string' || data.source.length > self.MarkdownVisionScanIndex.MAX_PAGE_SOURCE_CHARS || data.source.includes('\r')
      || !Number.isSafeInteger(data.sourceStart) || data.sourceStart < 0
      || !Number.isSafeInteger(data.sourceStart + data.source.length)
      || !Number.isSafeInteger(data.revision) || data.revision < 0
      || !Array.isArray(data.headings) || !Array.isArray(data.footnotes)
      || !data.references || typeof data.references !== 'object'
      || !pageReconstructionContext || data.documentId !== pageReconstructionContext.documentId
      || data.revision !== pageReconstructionContext.revision) {
    throw new TypeError('Invalid Markdown page reconstruction request');
  }
}

function hasDocumentHtml(tokens) {
  for (const token of tokens) {
    if (token.type === 'html_block' || token.type === 'html_inline') return true;
    if (token.children && hasDocumentHtml(token.children)) return true;
  }
  return false;
}

function noteRefsForAssignments(footnotes) {
  const refs = Object.create(null);
  for (const entry of footnotes) {
    if (entry?.label !== null && typeof entry?.label === 'string') refs[`:${entry.label}`] = -1;
  }
  return refs;
}

function annotateSourcePositions(tokens, source, offsets, base) {
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    if (token.level !== 0 || !token.map || token.nesting !== 1 || !token.tag) continue;
    const start = offsets[token.map[0]] ?? 0;
    const end = offsets[token.map[1]] ?? source.length;
    token.attrSet('data-md-start', String(base + start));
    token.attrSet('data-md-end', String(base + end));
    const inline = tokens[index + 1];
    if (token.type !== 'paragraph_open' || inline?.type !== 'inline'
        || inline.children?.length !== 1 || inline.children[0].type !== 'text') continue;
    const literal = inline.children[0].content;
    if (literal && start + literal.length <= end && source.startsWith(literal, start)
        && (end === start + literal.length || (end === start + literal.length + 1 && source[end - 1] === '\n'))) {
      token.attrSet('data-md-literal-start', String(base + start));
    }
  }
}

// The HTML of a page from its source. A page that is a piece of a longer block
// has a part, which says what its source alone does not (parsePage).
function buildReconstructedHtml(data, { inspect = false } = {}) {
  const { parsePage, isTextPart, renderTextPart } = self.MarkdownVisionScanIndex;
  const part = data.part || null;
  // The document's definitions that the page's brackets name come with it.
  const pageEnv = { pageOnly: true, references: Object.assign(Object.create(null), data.references), footnotes: { refs: noteRefsForAssignments(data.footnotes), list: [] } };
  const lines = data.source.split('\n');
  const offsets = new Array(lines.length + 1);
  let offset = 0;
  for (let index = 0; index < lines.length; index += 1) {
    offsets[index] = offset;
    offset += lines[index].length + (index + 1 < lines.length ? 1 : 0);
  }
  offsets[lines.length] = data.source.length;
  const previousPlainCodeFences = plainCodeFences;
  try {
    useOptions(data.options);
    plainCodeFences = data.options?.plainCodeFences === true;
    if (isTextPart(part)) {
      let rawHtml = false;
      // Code that is one piece is shown like any other.
      const html = part.kind === 'code' && part.first && part.done
        ? parser.renderer.render(fenceTokens(data.source.slice(part.bodyOffset, part.bodyOffset + part.bodyLength), part.info), parser.options, pageEnv)
        : renderTextPart(parser, data.source, part, pageEnv, data.sourceStart, { escapeHtml: parser.utils.escapeHtml,
          sourceLabel: data.options?.sourceLabel || 'Markdown source',
          prepare: (inline) => {
            rawHtml = inspect && hasDocumentHtml(inline);
            if (!applyFootnoteAssignments(inline, data.footnotes)) {
              throw new Error('Markdown page assignments do not match the source');
            }
          } });
      return inspect ? { html, rawHtml } : html;
    }
    const pageTokens = parsePage(parser, data.source, pageEnv, part);
    // HTML from the document, before decoration adds the renderer's own
    // (task checkboxes, for one).
    const rawHtml = inspect && hasDocumentHtml(pageTokens);
    decorateMarkdown(pageTokens, lines, locale, taskLabel, data.options?.alertLabels || {});
    if (!applyHeadingAssignments(pageTokens, data.headings)
        || !applyFootnoteAssignments(pageTokens, data.footnotes)) {
      throw new Error('Markdown page assignments do not match the source');
    }
    // Find (inspect) reads only the text: source positions are attributes.
    if (!inspect) annotateSourcePositions(pageTokens, data.source, offsets, data.sourceStart);
    const html = parser.renderer.render(pageTokens, parser.options, pageEnv);
    return inspect ? { html, rawHtml } : html;
  } finally {
    plainCodeFences = previousPlainCodeFences;
  }
}

function fenceTokens(text, info) {
  return parser.parse('```' + info + '\n```\n', {}).map((token) => {
    if (token.type === 'fence') token.content = text;
    token.map = null;
    return token;
  });
}

self.onmessage = (event) => {
  const { data } = event;
  try {
    takeSource(data);
    if (data.type === 'page-context-start') startPageReconstructionContext(data);
    else if (data.type === 'reconstruct-page') reconstructPage(data);
    else if (data.type === 'search-page') searchPage(data);
    else if (data.type === 'stream-start') {
      if (data.mode === 'scan') startScanStream(data);
      else if (data.mode === 'footer') startScanFooter(data);
      else throw new TypeError('Unknown Markdown stream mode');
    } else if (data.type === 'stream-chunk') appendScanStream(data);
    else if (data.type === 'stream-finish') finishScanStream();
    else if (data.type === 'stream-footer-next') sendNextFooterRecord();
    else if (data.type === 'stream-footnote-source') {
      const pending = pendingFootnoteSourceRequests.get(data.id);
      if (!pending) return;
      pendingFootnoteSourceRequests.delete(data.id);
      if (data.error) pending.reject(new Error(String(data.error)));
      else if (!Array.isArray(data.sources) || data.sources.length !== pending.ranges.length
          || data.sources.some((source, index) => typeof source !== 'string'
            || source.length !== pending.ranges[index].sourceEnd - pending.ranges[index].sourceStart)) {
        pending.reject(new TypeError('The footnote source response was invalid'));
      } else pending.resolve(data.sources);
    }
  } catch (error) {
    if (data.type?.startsWith('stream-')) {
      rejectPendingFootnoteSourceRequests(streamState, error);
      streamState = null;
    }
    self.postMessage({ type: 'error', message: String(error?.message || error),
      // Page requests carry their id back so the caller's request settles.
      ...(['reconstruct-page', 'search-page', 'page-context-start'].includes(data.type)
        ? { id: data.id, documentId: data.documentId, revision: data.revision } : {}),
      ...(error?.code ? { code: error.code } : {}) });
  }
};
