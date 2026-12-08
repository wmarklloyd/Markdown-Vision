'use strict';
importScripts('vendor/markdown-it.js', 'vendor/markdown-it-footnote.js', 'vendor/highlight.min.js', 'vendor/highlight-powershell.min.js', 'code-highlighting.js');

const parser = self.markdownit({ html: true, linkify: true, maxNesting: 100 }).use(self.markdownitFootnote);
parser.renderer.rules.softbreak = () => ' ';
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
parser.renderer.rules.fence = (tokens, index) => {
  const { content, info } = tokens[index];
  const text = content.replace(/\n$/, '');
  const detected = self.markdownVisionCode.normalize(info) ? '' : self.markdownVisionCode.detect(text);
  const highlighted = self.markdownVisionCode.highlight(text, self.markdownVisionCode.normalize(info) ? info : (detected || 'plaintext'));
  const codeInfo = escapeHtml(info.trim().split(/\s+/, 1)[0].slice(0, 80));
  const attributes = ' data-code-info="' + codeInfo + '" data-code-detected="' + escapeHtml(detected) + '"';
  return highlighted === null
    ? '<pre' + attributes + '><code>' + escapeHtml(text) + '</code></pre>\n'
    : '<pre' + attributes + '><code class="syntax-code">' + highlighted + '</code></pre>\n';
};

function readListItem(line) {
  const item = line.match(/^([ \t]*)([-+*]|\d+[.)])([ \t]+)(?:(\[[ xX]\])([ \t]+|$))?(.*)$/);
  if (!item) return null;
  const [, indent, marker, spacing, task, taskSpacing, body] = item;
  return { indent, marker, spacing, task, taskSpacing, body };
}

function decorate(tokens, lines) {
  const aliases = new Map();
  const usedIds = new Set();
  const nextSuffix = new Map();
  for (const token of tokens) {
    if (token.type !== 'inline') continue;
    const children = token.children;
    for (let index = 0; index < children.length - 2; index += 1) {
      const link = children[index];
      const label = children[index + 1];
      const href = link.type === 'link_open' && link.attrGet('href');
      if (href && /^#[\w-]+$/.test(href) && label.type === 'text' && children[index + 2].type === 'link_close') {
        aliases.set(label.content.toLowerCase(), href.slice(1));
      }
    }
  }
  for (const [index, token] of tokens.entries()) {
    if (token.type === 'heading_open') {
      const text = tokens[index + 1].children.map(({ type, content }) =>
        ['text', 'code_inline', 'image'].includes(type) ? content : '').join('').trim().toLowerCase();
      const slug = text.replace(/[^\p{L}\p{N}_ -]/gu, '').replace(/\s+/g, '-');
      const section = text.match(/^(\d+)\.\s/);
      const base = aliases.get(text) || slug || 'section';
      let id = base;
      if (usedIds.has(id)) {
        let suffix = nextSuffix.get(base) ?? 1;
        do { id = base + '-' + suffix++; } while (usedIds.has(id));
        nextSuffix.set(base, suffix);
      }
      usedIds.add(id);
      token.attrSet('id', id);
      if (section) {
        const shortId = 'section-' + section[1];
        if (!usedIds.has(shortId)) {
          usedIds.add(shortId);
          token.attrSet('data-section-anchor', shortId);
        }
      }
    }
    if (token.type !== 'list_item_open' || !token.map) continue;
    const item = readListItem(lines[token.map[0]] || '');
    const inline = tokens[index + 2];
    const text = inline?.children?.[0];
    if (!item?.task || tokens[index + 1]?.type !== 'paragraph_open' || text?.type !== 'text'
        || !text.content.startsWith(item.task)) continue;
    token.attrJoin('class', 'markdown-task');
    text.content = text.content.slice(item.task.length).trimStart();
    const checkbox = Object.assign(new token.constructor('html_inline', '', 0), {
      content: `<input type="checkbox" lang="${escapeHtml(locale)}" aria-label="${escapeHtml(taskLabel)}" disabled`
        + (item.task === '[ ]' ? '' : ' checked') + '> '
    });
    inline.children.unshift(checkbox);
  }
}

let tokens = null;
let env = null;
let cursor = 0;
let sourceLength = 0;
let sourceCursor = 0;
let nextMappedLine = [];
let lineOffsets = [];

function sendNextBatch() {
  const first = cursor;
  let count = 0;
  let nesting = 0;
  let htmlDepth = 0;
  while (cursor < tokens.length) {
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

  const html = parser.renderer.render(tokens.slice(first, cursor), parser.options, env);
  const nextLine = nextMappedLine[cursor] ?? null;
  const end = nextLine === null ? sourceLength : (lineOffsets[nextLine] ?? sourceLength);
  const start = sourceCursor;
  sourceCursor = Math.max(start, end);
  self.postMessage({
    type: 'batch', html, sourceStart: start, sourceEnd: sourceCursor,
    progress: cursor / Math.max(1, tokens.length), done: cursor >= tokens.length
  });
  if (cursor >= tokens.length) {
    tokens = null;
    env = null;
    lineOffsets = [];
    nextMappedLine = [];
  }
}

function begin(source, options) {
  locale = options.locale || 'en';
  backReferenceLabel = options.backReferenceLabel || 'Back to footnote reference';
  taskLabel = options.taskLabel || 'Task';
  const rawSource = source;
  source = rawSource.replace(/\r\n?/g, '\n');
  const lines = source.split('\n');
  env = {};
  tokens = parser.parse(source, env);
  decorate(tokens, lines);
  lineOffsets = [0];
  for (let index = 0; index < source.length; index += 1) {
    if (source[index] === '\n') lineOffsets.push(index + 1);
  }
  for (const token of tokens) {
    if (token.level !== 0 || !token.map || token.nesting !== 1 || !token.tag) continue;
    token.attrSet('data-md-start', String(lineOffsets[token.map[0]] ?? 0));
    token.attrSet('data-md-end', String(lineOffsets[token.map[1]] ?? source.length));
  }
  nextMappedLine = new Array(tokens.length + 1);
  let next = null;
  for (let index = tokens.length - 1; index >= 0; index -= 1) {
    const token = tokens[index];
    if (token.level === 0 && token.map) next = token.map[0];
    nextMappedLine[index] = next;
  }
  sourceLength = source.length;
  sourceCursor = 0;
  cursor = 0;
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
