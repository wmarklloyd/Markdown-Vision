'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { performance } = require('node:perf_hooks');

const root = path.resolve(__dirname, '../..');
const workerSourcePath = process.env.MV_BENCHMARK_WORKER_PATH
  ? path.resolve(process.env.MV_BENCHMARK_WORKER_PATH) : path.join(root, 'src/web/large-markdown-worker.js');
const workerSourceVariant = process.env.MV_BENCHMARK_WORKER_LABEL || 'worktree';
const requestedChars = Number(process.argv[2] || 100_000_000);
const singlePass = process.argv.includes('--single-pass');
const footnoteHeavy = process.argv.includes('--footnote-heavy');
const oneNotePerPage = process.argv.includes('--one-note-per-page');
const reverseReferenceOrder = process.argv.includes('--reverse-reference-order');
const interleavedPageOrder = process.argv.includes('--interleaved-page-order');
const notesPerPageFixture = oneNotePerPage || interleavedPageOrder;
const requestedPageChars = Number(process.argv.find((argument) => argument.startsWith('--page-chars='))?.split('=')[1] || 64 * 1024);
const requestedInputChunkChars = Number(process.argv.find((argument) => argument.startsWith('--input-chunk-chars='))?.split('=')[1]
  || 64 * 1024);
const plainPattern = 'A bounded paragraph contains **bold text**, a [link](https://example.test), and plain prose.\n\n';
const footnoteDefinition = '[^shared]: A bounded benchmark footnote body.\n\n';
const benchmarkFootnoteReferenceCount = 300;
const footnoteReferences = `${Array(benchmarkFootnoteReferenceCount).fill('[^shared]').join(' ')}\n\n`;
const plainSourcePrefix = footnoteDefinition + footnoteReferences;
const footnoteBodyChars = Number(process.argv.find((argument) => argument.startsWith('--footnote-body-chars='))?.split('=')[1]
  || 4096);
const footnoteBodyPattern = 'A footnote-heavy worker benchmark body with **bold text**, a [link](https://example.test), and repeated source-backed rendering. ';
const noteBody = footnoteBodyPattern.repeat(Math.ceil(footnoteBodyChars / footnoteBodyPattern.length)).slice(0, footnoteBodyChars);
const standardFootnoteRecord = (index) => {
  const label = `n${String(index).padStart(6, '0')}`;
  return `Reference [^${label}].\n\n[^${label}]: ${noteBody}\n\n`;
};
const definitionPrefixChars = '[^n000000]: '.length;
const definitionSuffixChars = '\n\n'.length * 2;
const targetRecordChars = Math.floor(requestedPageChars * (oneNotePerPage ? 0.65 : 0.4));
const sparsePageFillerChars = notesPerPageFixture
  ? Math.max(0, targetRecordChars - definitionPrefixChars - footnoteBodyChars - definitionSuffixChars) : 0;
const sparsePageFiller = 'f'.repeat(sparsePageFillerChars);
const footnoteDefinitionRecord = (index) => {
  const label = `n${String(index).padStart(6, '0')}`;
  return `[^${label}]: ${noteBody}\n\n${notesPerPageFixture ? sparsePageFiller + '\n\n' : ''}`;
};
const footnoteRecordChars = (notesPerPageFixture ? footnoteDefinitionRecord(0) : standardFootnoteRecord(0)).length;
let benchmarkFootnoteCount = footnoteHeavy
  ? Math.max(1, Math.floor(requestedChars / footnoteRecordChars)) : benchmarkFootnoteReferenceCount;
let sourcePrefix = footnoteHeavy ? '' : plainSourcePrefix;
if (footnoteHeavy && notesPerPageFixture) {
  let referenceOrder = Array.from({ length: benchmarkFootnoteCount }, (_, index) => index + 1);
  if (interleavedPageOrder) {
    const pageCount = Math.ceil(benchmarkFootnoteCount / 2);
    referenceOrder = [];
    for (let slot = 0; slot < 2; slot += 1) {
      for (let page = 0; page < pageCount; page += 1) {
        const index = page * 2 + slot + 1;
        if (index <= benchmarkFootnoteCount) referenceOrder.push(index);
      }
    }
  } else if (reverseReferenceOrder) referenceOrder.reverse();
  sourcePrefix = `${referenceOrder.map((index) => `[^n${String(index).padStart(6, '0')}]`).join(' ')}\n\n`;
  while (benchmarkFootnoteCount > 1
      && sourcePrefix.length + benchmarkFootnoteCount * footnoteRecordChars > requestedChars) {
    benchmarkFootnoteCount -= 1;
    let adjustedOrder = Array.from({ length: benchmarkFootnoteCount }, (_, index) => index + 1);
    if (interleavedPageOrder) {
      const pageCount = Math.ceil(benchmarkFootnoteCount / 2);
      adjustedOrder = [];
      for (let slot = 0; slot < 2; slot += 1) {
        for (let page = 0; page < pageCount; page += 1) {
          const index = page * 2 + slot + 1;
          if (index <= benchmarkFootnoteCount) adjustedOrder.push(index);
        }
      }
    } else if (reverseReferenceOrder) adjustedOrder.reverse();
    sourcePrefix = `${adjustedOrder.map((index) => `[^n${String(index).padStart(6, '0')}]`).join(' ')}\n\n`;
  }
}
const sourceLength = footnoteHeavy
  ? sourcePrefix.length + benchmarkFootnoteCount * footnoteRecordChars
  : sourcePrefix.length + Math.floor((requestedChars - sourcePrefix.length) / plainPattern.length) * plainPattern.length;
if (!Number.isSafeInteger(requestedChars) || requestedChars < (footnoteHeavy ? footnoteRecordChars : plainSourcePrefix.length + plainPattern.length)) {
  throw new RangeError(`Pass at least ${footnoteHeavy ? footnoteRecordChars : plainSourcePrefix.length + plainPattern.length} source characters`);
}
if (!Number.isSafeInteger(requestedPageChars) || requestedPageChars < 1 || requestedPageChars > 256 * 1024) {
  throw new RangeError('Page size must be between 1 and 262144 characters');
}
if (!Number.isSafeInteger(requestedInputChunkChars) || requestedInputChunkChars < 1 || requestedInputChunkChars > 256 * 1024) {
  throw new RangeError('Input chunk size must be between 1 and 262144 characters');
}
if (requestedPageChars < (footnoteHeavy ? footnoteRecordChars : plainSourcePrefix.length)) {
  throw new RangeError(`Page size must fit the ${footnoteHeavy ? footnoteRecordChars : plainSourcePrefix.length}-character benchmark record`);
}

const pageChars = requestedPageChars;
const inputChunkChars = requestedInputChunkChars;
const chunkChars = footnoteHeavy ? inputChunkChars : inputChunkChars - inputChunkChars % plainPattern.length;
const chunks = Math.ceil(sourceLength / chunkChars);
function sourceRange(offset, length) {
  const end = offset + length;
  if (footnoteHeavy) {
    let cursor = offset;
    let result = '';
    while (cursor < end) {
      if (cursor < sourcePrefix.length) {
        const take = Math.min(end - cursor, sourcePrefix.length - cursor);
        result += sourcePrefix.slice(cursor, cursor + take);
        cursor += take;
      } else {
        const recordIndex = Math.floor((cursor - sourcePrefix.length) / footnoteRecordChars);
        const recordStart = sourcePrefix.length + recordIndex * footnoteRecordChars;
        const record = notesPerPageFixture
          ? footnoteDefinitionRecord(recordIndex + 1) : standardFootnoteRecord(recordIndex + 1);
        const localStart = cursor - recordStart;
        const take = Math.min(end - cursor, record.length - localStart);
        result += record.slice(localStart, localStart + take);
        cursor += take;
      }
    }
    return result;
  }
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
  footnoteSourceRequests: 0,
  footnoteSourceRangeCount: 0,
  footnoteSourceBytesRequested: 0,
  maxFootnoteSourceBatchRanges: 0,
  maxFootnoteSourceBatchChars: 0,
  peakPendingFootnoteSourceChars: 0,
  parserPageRanges: [],
  simulatedFourPageLruRequests: 0,
  simulatedFourPageLruBytes: 0,
  simulatedFourPageLruPages: [],
  peakStoredDefinitionHtmlChars: 0,
  peakStoredDefinitionSourceRanges: 0,
  peakStoredInlineHtmlChars: 0,
  peakFootnoteSourcePageCachePages: 0,
  peakFootnoteSourcePageCacheChars: 0,
  peakHeapUsedBytes: 0,
  peakRssBytes: 0,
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
function sampleMemory() {
  const sample = process.memoryUsage();
  metrics.peakHeapUsedBytes = Math.max(metrics.peakHeapUsedBytes, sample.heapUsed);
  metrics.peakRssBytes = Math.max(metrics.peakRssBytes, sample.rss);
}
context.postMessage = (message) => {
  sampleMemory();
  if (message.type === 'stream-page') {
    if (metrics.firstPageMs === null) metrics.firstPageMs = performance.now() - started;
    metrics.streamPages += 1;
    metrics.htmlChars += message.html.length;
    metrics.maxPageChars = Math.max(metrics.maxPageChars, message.sourceEnd - message.sourceStart);
    metrics.parserPageRanges.push({ start: message.sourceStart, end: message.sourceEnd });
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
  } else if (message.type === 'stream-footnote-source-request') {
    metrics.footnoteSourceRequests += 1;
    if (Array.isArray(message.ranges)) {
      const totalChars = message.ranges.reduce((sum, range) => sum + range.sourceEnd - range.sourceStart, 0);
      metrics.footnoteSourceRangeCount += message.ranges.length;
      metrics.footnoteSourceBytesRequested += totalChars;
      metrics.maxFootnoteSourceBatchRanges = Math.max(metrics.maxFootnoteSourceBatchRanges, message.ranges.length);
      metrics.maxFootnoteSourceBatchChars = Math.max(metrics.maxFootnoteSourceBatchChars, totalChars);
      metrics.peakPendingFootnoteSourceChars = Math.max(metrics.peakPendingFootnoteSourceChars, totalChars);
      for (const range of message.ranges) {
        const page = metrics.parserPageRanges.find((candidate) => range.sourceStart >= candidate.start
          && range.sourceEnd <= candidate.end);
        if (!page) continue;
        const existingIndex = metrics.simulatedFourPageLruPages.findIndex((candidate) => candidate.start === page.start);
        if (existingIndex < 0) {
          metrics.simulatedFourPageLruRequests += 1;
          metrics.simulatedFourPageLruBytes += page.end - page.start;
        } else metrics.simulatedFourPageLruPages.splice(existingIndex, 1);
        metrics.simulatedFourPageLruPages.push(page);
        while (metrics.simulatedFourPageLruPages.length > 4) metrics.simulatedFourPageLruPages.shift();
      }
      const sources = message.ranges.map((range) => sourceRange(range.sourceStart, range.sourceEnd - range.sourceStart));
      queueMicrotask(() => context.onmessage({ data: { type: 'stream-footnote-source', id: message.id, sources } }));
    } else {
      // The HEAD worker used one whole-page range. Keep the benchmark harness
      // compatible with that source so it can compare the old serialized path.
      const length = message.sourceEnd - message.sourceStart;
      metrics.footnoteSourceBytesRequested += length;
      queueMicrotask(() => context.onmessage({ data: { type: 'stream-footnote-source', id: message.id,
        source: sourceRange(message.sourceStart, length) } }));
    }
  } else if (message.type === 'stream-ack') {
    metrics.acknowledgements += 1;
  } else if (message.type === 'error') {
    metrics.errors.push(message);
  }
};
vm.runInContext(fs.readFileSync(workerSourcePath, 'utf8'), context,
  { filename: `large-markdown-worker-${workerSourceVariant}.js` });
context.__benchmarkMetrics = metrics;
context.__benchmarkSampleMemory = sampleMemory;
vm.runInContext(`parser.core.ruler.push('benchmark_footnote_retained_payload', () => {
  const definitions = [...(streamState?.footnoteDefinitions?.values() || [])];
  const inlineNotes = streamState?.env?.footnotes?.list || [];
  const definitionHtmlChars = definitions.reduce((sum, item) => sum + (item.html?.length || 0), 0);
  const definitionSourceRanges = definitions.filter((item) => Number.isSafeInteger(item.sourceStart)
    && Number.isSafeInteger(item.sourceEnd) && !item.html).length;
  const inlineHtmlChars = inlineNotes.reduce((sum, item) => sum + (item?.html?.length || 0), 0);
  __benchmarkMetrics.peakStoredDefinitionHtmlChars = Math.max(__benchmarkMetrics.peakStoredDefinitionHtmlChars, definitionHtmlChars);
  __benchmarkMetrics.peakStoredDefinitionSourceRanges = Math.max(__benchmarkMetrics.peakStoredDefinitionSourceRanges, definitionSourceRanges);
  __benchmarkMetrics.peakStoredInlineHtmlChars = Math.max(__benchmarkMetrics.peakStoredInlineHtmlChars, inlineHtmlChars);
  __benchmarkSampleMemory();
});`, context);

function sampleWorkerFootnoteState() {
  const pendingChars = vm.runInContext(`(() => typeof pendingFootnoteSourceRequests === 'undefined' ? 0
    : [...pendingFootnoteSourceRequests.values()]
    .reduce((sum, request) => sum + request.ranges.reduce((length, range) => length + range.sourceEnd - range.sourceStart, 0), 0))()`, context);
  metrics.peakPendingFootnoteSourceChars = Math.max(metrics.peakPendingFootnoteSourceChars, pendingChars);
  sampleMemory();
}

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
    sampleWorkerFootnoteState();
    if (metrics.errors.length) throw new Error(metrics.errors.at(-1).message);
  }
  await context.onmessage({ data: { type: 'stream-finish' } });
  for (let idleTurns = 0; idleTurns < 100000; idleTurns += 1) {
    await new Promise((resolve) => setImmediate(resolve));
    sampleWorkerFootnoteState();
    if (metrics.errors.length) throw new Error(metrics.errors.at(-1).message);
    if (metrics.pendingFooterAcknowledgements > 0) {
      metrics.pendingFooterAcknowledgements -= 1;
      metrics.footerAcknowledgements += 1;
      await context.onmessage({ data: { type: 'stream-footer-next' } });
      continue;
    }
    if (vm.runInContext('streamState === null', context)) break;
    if (idleTurns === 99_999) throw new Error('The streamed footer did not complete');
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
  if (oneNotePerPage && rendered.pages < benchmarkFootnoteCount) {
    throw new Error('The sparse fixture did not isolate one definition per parser page');
  }
  if (interleavedPageOrder && metrics.footnoteSourceRequests > 0
      && metrics.simulatedFourPageLruBytes <= sourceLength) {
    throw new Error('The interleaved fixture did not exercise four-page LRU rereads');
  }
  if (metrics.footerAcknowledgements !== 1 + metrics.footerItems + metrics.footerBacklinkMessages) {
    throw new Error('The streamed footer acknowledgement count is incorrect');
  }
  if (metrics.errors.length || vm.runInContext('streamState', context) !== null) {
    throw new Error('The worker retained a failed or unfinished stream');
  }
  if (typeof global.gc === 'function') global.gc();
  const memory = process.memoryUsage();
  sampleMemory();
  process.stdout.write(JSON.stringify({
    requestedChars,
    workerSourceVariant,
    sourceChars: sourceLength,
    sourceBytes: sourceLength,
    benchmarkFootnoteReferenceCount: benchmarkFootnoteCount,
    footnoteHeavyFixture: footnoteHeavy,
    oneNotePerParserPageFixture: oneNotePerPage,
    interleavedTwoNotePagesFixture: interleavedPageOrder,
    reverseReferenceOrder,
    footnoteDefinitionBodyChars: footnoteHeavy ? footnoteBodyChars : null,
    footnoteBacklinkCount: metrics.footerBacklinkAnchors,
    footnoteSourceRequests: metrics.footnoteSourceRequests,
    footnoteSourceRangeCount: metrics.footnoteSourceRangeCount,
    footnoteSourceBytesRequested: metrics.footnoteSourceBytesRequested,
    maxFootnoteSourceBatchRanges: metrics.maxFootnoteSourceBatchRanges,
    maxFootnoteSourceBatchChars: metrics.maxFootnoteSourceBatchChars,
    peakPendingFootnoteSourceChars: metrics.peakPendingFootnoteSourceChars,
    simulatedFourPageLruRequests: metrics.simulatedFourPageLruRequests,
    simulatedFourPageLruBytes: metrics.simulatedFourPageLruBytes,
    peakRetainedDefinitionHtmlChars: metrics.peakStoredDefinitionHtmlChars,
    peakRetainedDefinitionSourceRanges: metrics.peakStoredDefinitionSourceRanges,
    peakRetainedInlineHtmlChars: metrics.peakStoredInlineHtmlChars,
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
    sampledPeakHeapMiB: Math.round(metrics.peakHeapUsedBytes / 1024 / 1024),
    sampledPeakRssMiB: Math.round(metrics.peakRssBytes / 1024 / 1024),
  }, null, 2) + '\n');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
