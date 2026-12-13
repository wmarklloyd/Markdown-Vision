'use strict';
importScripts('vendor/markdown-it.js', 'vendor/markdown-it-footnote.js', 'vendor/highlight.min.js', 'vendor/highlight-powershell.min.js', 'code-highlighting.js', 'markdown-rendering.js');
const { renderFence, decorateMarkdown } = self.markdownVisionRendering;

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
    if (event.data.type === 'start') {
      const payload = event.data.source;
      const source = typeof Blob !== 'undefined' && payload instanceof Blob ? await payload.text() : payload;
      begin(source, event.data.options || {});
    } else if (event.data.type === 'next' && tokens) {
      sendNextBatch();
    }
  } catch (error) {
    self.postMessage({ type: 'error', message: String(error?.message || error) });
  }
};
