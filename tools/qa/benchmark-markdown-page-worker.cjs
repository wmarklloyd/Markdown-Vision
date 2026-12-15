'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { performance } = require('node:perf_hooks');

const root = path.resolve(__dirname, '../..');
const requestedChars = Number(process.argv[2] || 100_000_000);
const singlePass = process.argv.includes('--single-pass');
const requestedPageChars = Number(process.argv.find((argument) => argument.startsWith('--page-chars='))?.split('=')[1] || 64 * 1024);
const plainPattern = 'A bounded paragraph contains **bold text**, a [link](https://example.test), and plain prose.\n\n';
const footnoteDefinition = '[^shared]: A bounded benchmark footnote body.\n\n';
const benchmarkFootnoteReferenceCount = 300;
const footnoteReferences = `${Array(benchmarkFootnoteReferenceCount).fill('[^shared]').join(' ')}\n\n`;
const sourcePrefix = footnoteDefinition + footnoteReferences;
if (!Number.isSafeInteger(requestedChars) || requestedChars < sourcePrefix.length + plainPattern.length) {
  throw new RangeError(`Pass at least ${sourcePrefix.length + plainPattern.length} source characters`);
}
if (!Number.isSafeInteger(requestedPageChars) || requestedPageChars < 1 || requestedPageChars > 256 * 1024) {
  throw new RangeError('Page size must be between 1 and 262144 characters');
}
if (requestedPageChars < sourcePrefix.length) {
  throw new RangeError(`Page size must fit the ${sourcePrefix.length}-character backlink stress paragraph`);
}

const pageChars = requestedPageChars;
const inputChunkChars = 64 * 1024;
const bodyChars = Math.floor((requestedChars - sourcePrefix.length) / plainPattern.length) * plainPattern.length;
const sourceLength = sourcePrefix.length + bodyChars;
const chunkChars = inputChunkChars - inputChunkChars % plainPattern.length;
const chunks = Math.ceil(sourceLength / chunkChars);
function sourceRange(offset, length) {
  const end = offset + length;
  const bodyStart = sourcePrefix.length;
  const bodyEnd = Math.min(end, sourceLength);
  let result = '';
  if (offset < bodyStart) {
    result += sourcePrefix.slice(offset, Math.min(end, bodyStart));
  }
  const contentOffset = Math.max(offset, bodyStart);
  if (contentOffset < bodyEnd) {
    const cycleOffset = (contentOffset - bodyStart) % plainPattern.length;
    const contentLength = bodyEnd - contentOffset;
    result += plainPattern.repeat(Math.ceil((cycleOffset + contentLength) / plainPattern.length))
      .slice(cycleOffset, cycleOffset + contentLength);
  }
  return result;
}
const metrics = {
  streamPages: 0,
  htmlChars: 0,
  maxPageChars: 0,
  acknowledgements: 0,
  footerItems: 0,
  footerItemHtmlChars: 0,
  footerBacklinkMessages: 0,
  footerBacklinkAnchors: 0,
  footerBacklinkHtmlChars: 0,
  maxFooterMessageChars: 0,
  maxFooterBacklinks: 0,
  footerAcknowledgements: 0,
  pendingFooterAcknowledgements: 0,
  maxPendingFooterAcknowledgements: 0,
  firstPageMs: null,
  errors: [],
  contexts: [],
};

const context = vm.createContext({ Blob, TextEncoder, TextDecoder, Uint8Array, Uint32Array, Int32Array });
context.self = context;
context.globalThis = context;
context.importScripts = (...scripts) => {
  for (const script of scripts) {
    const filename = path.join(root, 'src/web', script);
    vm.runInContext(fs.readFileSync(filename, 'utf8'), context, { filename });
  }
};
const started = performance.now();
context.postMessage = (message) => {
  if (message.type === 'stream-page') {
    if (metrics.firstPageMs === null) metrics.firstPageMs = performance.now() - started;
    metrics.streamPages += 1;
    metrics.htmlChars += message.html.length;
    metrics.maxPageChars = Math.max(metrics.maxPageChars, message.sourceEnd - message.sourceStart);
  } else if (message.type === 'stream-footnote-item') {
    metrics.footerItems += 1;
    metrics.footerItemHtmlChars += message.html.length;
    metrics.maxFooterMessageChars = Math.max(metrics.maxFooterMessageChars, message.html.length);
    metrics.pendingFooterAcknowledgements += 1;
    metrics.maxPendingFooterAcknowledgements = Math.max(metrics.maxPendingFooterAcknowledgements,
      metrics.pendingFooterAcknowledgements);
  } else if (message.type === 'stream-footnote-backlinks') {
    const count = (message.html.match(/class="footnote-backref"/g) || []).length;
    metrics.footerBacklinkMessages += 1;
    metrics.footerBacklinkAnchors += count;
    metrics.footerBacklinkHtmlChars += message.html.length;
    metrics.maxFooterMessageChars = Math.max(metrics.maxFooterMessageChars, message.html.length);
    metrics.maxFooterBacklinks = Math.max(metrics.maxFooterBacklinks, count);
    metrics.pendingFooterAcknowledgements += 1;
    metrics.maxPendingFooterAcknowledgements = Math.max(metrics.maxPendingFooterAcknowledgements,
      metrics.pendingFooterAcknowledgements);
  } else if (message.type === 'stream-footer-start') {
    metrics.pendingFooterAcknowledgements += 1;
    metrics.maxPendingFooterAcknowledgements = Math.max(metrics.maxPendingFooterAcknowledgements,
      metrics.pendingFooterAcknowledgements);
  } else if (message.type === 'stream-context') {
    metrics.contexts.push(message.context);
  } else if (message.type === 'stream-ack') {
    metrics.acknowledgements += 1;
  } else if (message.type === 'error') {
    metrics.errors.push(message);
  }
};
vm.runInContext(fs.readFileSync(path.join(root, 'src/web/large-markdown-worker.js'), 'utf8'), context,
  { filename: 'large-markdown-worker.js' });

async function sendPass(mode, env = {}) {
  const pagesBefore = metrics.streamPages;
  const acksBefore = metrics.acknowledgements;
  await context.onmessage({ data: {
    type: 'stream-start', mode, sourceLength, pageChars, maxCarryChars: 1024 * 1024,
    env, options: { locale: 'en', taskLabel: 'Task', alertLabels: {} },
  } });
  for (let offset = 0; offset < sourceLength; offset += chunkChars) {
    const length = Math.min(chunkChars, sourceLength - offset);
    const source = sourceRange(offset, length);
    await context.onmessage({ data: {
      type: 'stream-chunk', id: offset, sourceStart: offset,
      source,
    } });
    if (metrics.errors.length) throw new Error(metrics.errors.at(-1).message);
  }
  await context.onmessage({ data: { type: 'stream-finish' } });
  if (metrics.errors.length) throw new Error(metrics.errors.at(-1).message);
  while (metrics.pendingFooterAcknowledgements > 0) {
    metrics.pendingFooterAcknowledgements -= 1;
    metrics.footerAcknowledgements += 1;
    await context.onmessage({ data: { type: 'stream-footer-next' } });
    if (metrics.errors.length) throw new Error(metrics.errors.at(-1).message);
  }
  return { pages: metrics.streamPages - pagesBefore, acknowledgements: metrics.acknowledgements - acksBefore };
}

(async () => {
  let collected = null;
  let collectMs = 0;
  let documentContext = {};
  if (!singlePass) {
    const collectStart = performance.now();
    collected = await sendPass('collect');
    collectMs = performance.now() - collectStart;
    documentContext = metrics.contexts.at(-1);
    if (!documentContext) throw new Error('The context pass did not return document references');
  }
  const renderStart = performance.now();
  const rendered = await sendPass('render', documentContext);
  const renderMs = performance.now() - renderStart;
  if (!rendered.pages || metrics.maxPageChars > pageChars) throw new Error('The worker did not emit bounded pages');
  if ((collected && collected.acknowledgements !== chunks) || rendered.acknowledgements !== chunks) {
    throw new Error('The source chunk acknowledgement count is incorrect');
  }
  if (!metrics.footerItems || !metrics.footerBacklinkMessages || !metrics.footerBacklinkAnchors) {
    throw new Error('The benchmark did not exercise streamed footnote items and backlink batches');
  }
  if (metrics.maxFooterBacklinks > 128 || metrics.maxPendingFooterAcknowledgements > 1) {
    throw new Error('The worker exceeded the footer batch bound or emitted without acknowledgement');
  }
  if (metrics.footerAcknowledgements !== 1 + metrics.footerItems + metrics.footerBacklinkMessages) {
    throw new Error('The streamed footer acknowledgement count is incorrect');
  }
  if (metrics.errors.length || vm.runInContext('streamState', context) !== null) {
    throw new Error('The worker retained a failed or unfinished stream');
  }
  if (typeof global.gc === 'function') global.gc();
  const memory = process.memoryUsage();
  process.stdout.write(JSON.stringify({
    requestedChars,
    sourceChars: sourceLength,
    sourceBytes: sourceLength,
    benchmarkFootnoteReferenceCount,
    footnoteBacklinkCount: metrics.footerBacklinkAnchors,
    footnoteBacklinkMessages: metrics.footerBacklinkMessages,
    footnoteItemCount: metrics.footerItems,
    footnoteItemHtmlChars: metrics.footerItemHtmlChars,
    footnoteBacklinkHtmlChars: metrics.footerBacklinkHtmlChars,
    footnoteHtmlCharsTotal: metrics.footerItemHtmlChars + metrics.footerBacklinkHtmlChars,
    footerAcknowledgements: metrics.footerAcknowledgements,
    maxFooterBacklinksPerMessage: metrics.maxFooterBacklinks,
    maxFooterMessageChars: metrics.maxFooterMessageChars,
    maxConcurrentUnacknowledgedFooterMessages: metrics.maxPendingFooterAcknowledgements,
    pageChars,
    inputChunkChars: chunkChars,
    inputChunksPerPass: chunks,
    protocolPasses: singlePass ? 1 : 2,
    pagesPerPass: rendered.pages,
    maxPageChars: metrics.maxPageChars,
    collectMs: Math.round(collectMs),
    renderMs: Math.round(renderMs),
    totalMs: Math.round(performance.now() - started),
    firstRenderedPageMs: Math.round(metrics.firstPageMs ?? 0),
    renderedHtmlChars: metrics.htmlChars,
    heapUsedMiB: Math.round(memory.heapUsed / 1024 / 1024),
    rssMiB: Math.round(memory.rss / 1024 / 1024),
  }, null, 2) + '\n');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
