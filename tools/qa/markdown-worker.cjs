'use strict';

// Runs the Markdown worker for the tests and drives it as the app does: scan
// the document, render its pages, then its footer.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { referencesIn } = require('../../src/web/markdown-page-reconstruction.js');

const web = path.resolve(__dirname, '../../src/web');
const renderOptions = { locale: 'en', taskLabel: 'Task', alertLabels: {} };
// Records come from separate vm realms; compare their values.
const plain = (value) => JSON.parse(JSON.stringify(value));
const withoutPositions = (text) => text.replace(/ data-md-(?:start|end|literal-start)="\d+"/g, '');

function createWorker() {
  const messages = [];
  const context = vm.createContext({ Blob, TextEncoder, TextDecoder, Uint8Array, Uint32Array, Int32Array, Intl, performance });
  context.self = context;
  context.globalThis = context;
  context.importScripts = (...scripts) => {
    for (const script of scripts) {
      const filename = path.join(web, script);
      vm.runInContext(fs.readFileSync(filename, 'utf8'), context, { filename });
    }
  };
  context.postMessage = (message) => messages.push(message);
  context.importScripts('large-markdown-worker.js');
  return { context, messages, post: (data) => context.onmessage({ data }) };
}

// Scans a document, again for as long as the worker asks.
function scanDocument(source, { chunkChars = 97, ...options } = {}) {
  const worker = createWorker();
  const { messages, post } = worker;
  post({ type: 'stream-start', mode: 'scan', sourceLength: source.length + 3, sourceLengthUpperBound: true,
    pageChars: 180, maxCarryChars: 4096, options: {}, ...options });
  let scans = 0;
  for (;;) {
    messages.length = 0;
    scans += 1;
    for (let start = 0; start < source.length; start += chunkChars) {
      post({ type: 'stream-chunk', id: start + 1, sourceStart: start, source: source.slice(start, start + chunkChars) });
    }
    post({ type: 'stream-finish' });
    const error = messages.find((message) => message.type === 'error');
    if (error) throw new Error(error.message);
    if (!messages.some((message) => message.type === 'stream-scan-again')) break;
    assert.ok(scans < 4, 'the scans come to an end');
  }
  const done = messages.find((message) => message.type === 'stream-indexed');
  assert.ok(done, `indexed: ${JSON.stringify(messages.find((message) => message.type === 'stream-index-abandoned'))}`);
  const pages = plain(messages.filter((message) => message.type === 'stream-index-page'));
  assert.equal(done.pages, pages.length);
  let cursor = 0;
  for (const page of pages) {
    assert.equal(page.sourceStart, cursor, 'indexed pages are contiguous');
    cursor = page.sourceEnd;
  }
  assert.equal(cursor, source.length, 'indexed pages cover the document');
  return { worker, done, scans, pages };
}

// Each page rendered by itself, with the definitions its text names.
function renderPages(worker, source, pages, done, options = renderOptions) {
  const { resolveFootnoteAssignments, settleParts } = vm.runInContext('self.MarkdownVisionScanIndex', worker.context);
  const build = vm.runInContext('buildReconstructedHtml', worker.context);
  settleParts(pages);
  return pages.map((page) => {
    const text = source.slice(page.sourceStart, page.sourceEnd);
    return build({ source: text, sourceStart: page.sourceStart, headings: page.headingAssignments,
      footnotes: resolveFootnoteAssignments(page.footnoteAssignments, done.footnoteIds),
      references: referencesIn(text, done.references), part: page.part || null, options });
  });
}

// Runs the footer pass that follows a scan and returns its messages.
async function footerMessages(worker, source, { readSource = (start, end) => source.slice(start, end) } = {}) {
  const { messages, post } = worker;
  messages.length = 0;
  post({ type: 'stream-start', mode: 'footer', options: renderOptions });
  let next = 0;
  for (let turn = 0; turn < 10000 && !messages.some((message) => message.type === 'stream-done'); turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
    while (next < messages.length) {
      const message = messages[next++];
      if (message.type === 'error') throw new Error(message.message);
      if (message.type === 'stream-footnote-source-request') {
        let answer;
        try { answer = { sources: message.ranges.map((range) => readSource(range.sourceStart, range.sourceEnd)) }; }
        catch (error) { answer = { error: error.message }; }
        post({ type: 'stream-footnote-source', id: message.id, ...answer });
      } else if (message.type !== 'stream-done') post({ type: 'stream-footer-next' });
    }
  }
  assert.ok(messages.some((message) => message.type === 'stream-done'), 'the footer pass completes');
  return messages.slice();
}

// The footer as the Reader assembles it: each note's backlinks go inside its
// last paragraph.
async function renderFooter(worker, source) {
  const messages = await footerMessages(worker, source);
  let html = '<hr class="footnotes-sep">\n<section class="footnotes">\n<ol class="footnotes-list">\n';
  let item = null;
  const flush = () => {
    if (!item) return;
    html += item.html.replace(/<\/li>\n$/, '') + item.backlinks + (item.inParagraph ? '</p>\n' : '') + '</li>\n';
    item = null;
  };
  for (const message of messages) {
    if (message.type === 'stream-footnote-item') { flush(); item = { ...message, backlinks: '' }; }
    else if (message.type === 'stream-footnote-backlinks') item.backlinks += message.html;
  }
  flush();
  return html + '</ol>\n</section>\n';
}

// The document as the app shows it.
async function renderScanned(source, options) {
  const scanned = scanDocument(source, options);
  const html = renderPages(scanned.worker, source, scanned.pages, scanned.done).join('')
    + (scanned.done.footnoteCount ? await renderFooter(scanned.worker, source) : '');
  return { ...scanned, html };
}

// The same document through the parser in one piece, for comparison.
function renderWhole(worker, source) {
  return vm.runInContext(`(() => {
    const env = {};
    const tokens = parser.parse(${JSON.stringify(source)}, env);
    decorateMarkdown(tokens, ${JSON.stringify(source)}.split('\\n'), 'en', 'Task', {});
    return parser.renderer.render(tokens, parser.options, env);
  })()`, worker.context);
}

module.exports = { createWorker, scanDocument, renderPages, footerMessages, renderFooter, renderScanned, renderWhole,
  withoutPositions, plain, renderOptions };
