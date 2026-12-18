'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { OpenDocumentStore } = require('../../src/web/open-document-store.js');
const { MarkdownPageReconstruction } = require('../../src/web/markdown-page-reconstruction.js');

async function createWorker() {
  const root = path.resolve(__dirname, '../..');
  const messages = [];
  const context = vm.createContext({ Blob, TextEncoder, TextDecoder, Uint8Array, Uint32Array, Int32Array });
  context.self = context;
  context.globalThis = context;
  context.importScripts = (...scripts) => {
    for (const script of scripts) {
      const filename = path.join(root, 'src/web', script);
      vm.runInContext(fs.readFileSync(filename, 'utf8'), context, { filename });
    }
  };
  context.postMessage = message => {
    messages.push(message);
    if (message.type === 'stream-footnote-source-request' && message.purpose === 'inline' && context.__inlineSource !== undefined) {
      const sources = message.ranges.map(range => context.__inlineSource.slice(range.sourceStart, range.sourceEnd));
      queueMicrotask(() => context.onmessage({ data: { type: 'stream-footnote-source', id: message.id, sources } }));
    }
  };
  const filename = path.join(root, 'src/web/large-markdown-worker.js');
  vm.runInContext(fs.readFileSync(filename, 'utf8'), context, { filename });
  return { context, messages };
}

async function sendSource(worker, source, options, mode, env = {}, protocol = {}) {
  const { context, messages } = worker;
  context.__inlineSource = source;
  messages.length = 0;
  await context.onmessage({ data: {
    type: 'stream-start', mode, env, sourceLength: source.length,
    ...(protocol.reuseContext ? { reuseContext: true } : {}),
    ...(protocol.footnoteSourcePageCachePages === undefined
      ? {} : { footnoteSourcePageCachePages: protocol.footnoteSourcePageCachePages }),
    pageChars: options.pageChars || 180,
    maxCarryChars: options.maxCarryChars || 4096,
    options: { locale: 'en', taskLabel: 'Task', alertLabels: {},
      ...(protocol.plainCode ? { plainCode: true, codeInfo: 'json' } : {}),
      ...(protocol.plainCodeFences ? { plainCodeFences: true } : {}),
      ...(protocol.verifyPageReconstruction ? { verifyPageReconstruction: true } : {}),
      ...(protocol.contextOnly ? { contextOnly: true } : {}),
      ...(protocol.returnContext === undefined ? {} : { returnContext: protocol.returnContext }) },
  } });
  const inputChunkChars = protocol.inputChunkChars || 3;
  for (let offset = 0; offset < source.length; offset += inputChunkChars) {
    await context.onmessage({ data: {
      type: 'stream-chunk', id: offset, sourceStart: offset, source: source.slice(offset, offset + inputChunkChars),
    } });
    assert.equal(messages.at(-1)?.type, 'stream-ack', `source chunk ${offset} is acknowledged: ${messages.at(-1)?.message || ''}`);
    protocol.onChunk?.(context, offset);
  }
  const footerMessageStart = messages.length;
  await context.onmessage({ data: { type: 'stream-finish' } });
  let nextMessage = footerMessageStart;
  let footerAcks = 0;
  const footerAckLimit = protocol.footerAcks ?? Infinity;
  let idleTurns = 0;
  while (idleTurns < 1000) {
    await new Promise((resolve) => setImmediate(resolve));
    let progressed = false;
    let blockedOnAck = false;
    while (nextMessage < messages.length) {
      const message = messages[nextMessage++];
      progressed = true;
      if (message.type === 'stream-footnote-source-request') {
        if (message.purpose === 'inline') continue;
        const ranges = message.ranges || [];
        const totalChars = ranges.reduce((sum, range) => sum + range.sourceEnd - range.sourceStart, 0);
        assert.ok(ranges.length > 0 && ranges.length <= 16, 'source request batches contain at most 16 notes');
        assert.ok(totalChars <= 256 * 1024 && message.totalChars === totalChars,
          'source request batches stay within the 256 KiB aggregate limit');
        const sources = await Promise.all(ranges.map((range) => protocol.readSourceRange
          ? protocol.readSourceRange(range.sourceStart, range.sourceEnd)
          : source.slice(range.sourceStart, range.sourceEnd)));
        await context.onmessage({ data: { type: 'stream-footnote-source', id: message.id, sources } });
        continue;
      }
      if (!['stream-footer-start', 'stream-footnote-item', 'stream-footnote-backlinks'].includes(message.type)) continue;
      if (footerAcks >= footerAckLimit) {
        nextMessage -= 1;
        blockedOnAck = true;
        break;
      }
      protocol.onFooterMessage?.(message, footerAcks);
      footerAcks += 1;
      await context.onmessage({ data: { type: 'stream-footer-next' } });
    }
    if (blockedOnAck) break;
    if (messages.at(-1)?.type === 'error') break;
    const settled = vm.runInContext('streamState === null', context);
    if (settled && messages.some(({ type }) => ['stream-done', 'stream-context', 'stream-context-ready', 'stream-indexed', 'stream-scan-abandoned']
      .includes(type))) break;
    if (progressed) idleTurns = 0;
    else idleTurns += 1;
  }
  assert.ok(idleTurns < 1000, `the stream footer source requests and acknowledgements settle; tail=${JSON.stringify(messages.slice(-5).map(({ type, id, message: error }) => ({ type, id, error })))} state=${vm.runInContext('streamState?.footer?.constructor?.name || null', context)}`);
  return messages.slice();
}

async function completeFooterRequestStep(worker, source, messageStart) {
  const { context, messages } = worker;
  let cursor = messageStart;
  for (let turns = 0; turns < 100; turns += 1) {
    await new Promise((resolve) => setImmediate(resolve));
    while (cursor < messages.length) {
      const message = messages[cursor++];
      if (message.type !== 'stream-footnote-source-request') continue;
      const ranges = message.ranges || [];
      const sources = await Promise.all(ranges.map((range) => source.slice(range.sourceStart, range.sourceEnd)));
      await context.onmessage({ data: {
        type: 'stream-footnote-source', id: message.id, sources,
      } });
    }
    const emitted = messages.slice(messageStart);
    if (emitted.some(({ type }) => ['stream-footnote-item', 'stream-footnote-backlinks', 'stream-footer-end', 'error'].includes(type))) {
      return emitted;
    }
  }
  throw new Error('The worker did not finish the requested footnote footer step');
}

function currentRender(worker, source, env = {}) {
  const { context } = worker;
  const parser = vm.runInContext('parser', context);
  const tokens = parser.parse(source, env);
  context.markdownVisionRendering.decorateMarkdown(tokens, source.split('\n'), 'en', 'Task', {});
  const lines = source.split('\n');
  let offset = 0;
  const lineOffsets = [];
  for (const line of lines) { lineOffsets.push(offset); offset += line.length + 1; }
  context.annotateSourcePositions(tokens, source, lineOffsets, 0);
  return parser.renderer.render(tokens, parser.options, env);
}

function streamedFooter(messages, worker) {
  if (!messages.some(({ type }) => type === 'stream-footer-start')) return '';
  const { context } = worker;
  const parser = vm.runInContext('parser', context);
  const renderRule = (name) => parser.renderer.rules[name]([], 0, parser.options, {}, parser.renderer);
  let html = renderRule('footnote_block_open');
  let itemClose = '';
  for (const message of messages) {
    if (message.type === 'stream-footnote-item') {
      if (itemClose) html += itemClose;
      let item = message.html.replace(/<\/li>\s*$/, '');
      if (message.inParagraph) item = item.replace(/<\/p>\s*$/, '');
      html += item;
      itemClose = message.inParagraph ? '</p>\n</li>\n' : '</li>\n';
    } else if (message.type === 'stream-footnote-backlinks') {
      html += message.html;
    } else if (message.type === 'stream-footer-end') {
      if (itemClose) html += itemClose;
      itemClose = '';
      html += renderRule('footnote_block_close');
    }
  }
  return html;
}

function streamedRender(messages, worker) {
  let html = '';
  let inlineKind = 'text';
  for (const message of messages) {
    if (message.type === 'stream-page') html += message.html;
    if (message.type !== 'stream-paragraph' || !message.paragraph.segments) continue;
    const ancestors = message.paragraph.structure?.ancestors || [{ tag: 'p' }];
    if (message.paragraph.first) {
      for (const frame of ancestors) html += frame.tag === 'ol' && frame.ordinal !== 1
        ? `<ol start="${frame.ordinal}">` : `<${frame.tag}>`;
    }
    for (const { kind, text } of message.paragraph.segments) {
      if (kind !== inlineKind) {
        if (inlineKind !== 'text') html += `</${inlineKind}>`;
        if (kind !== 'text') html += `<${kind}>`;
        inlineKind = kind;
      }
      html += text.replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);
    }
    if (message.paragraph.done) {
      if (inlineKind !== 'text') html += `</${inlineKind}>`;
      inlineKind = 'text';
      for (const frame of [...ancestors].reverse()) html += `</${frame.tag}>\n`;
    }
  }
  return html + streamedFooter(messages, worker);
}

async function pagedWorkerParity() {
  const worker = await createWorker();
  const fence = String.fromCharCode(96).repeat(3);
  const source = [
    '# Same', '',
    'Forward [later], quote [from-quote], list [from-list].', '',
    'Inline [target](https://example.test) link.', '',
    '> [!NOTE]', '> Quote continuation.', '',
    '- [x] first task', '- second item', '',
    '| A | B |', '| --- | --- |', '| one | two |', '| three | four |', '',
    fence + 'js', 'const value = 1;', fence, '',
    '# Same', '',
    'ordinary paragraph', '',
    '[later]: https://example.test/reference', '  "reference title"', '',
    '[multi', 'line', 'label]: /multiline-reference', '',
    '> [from-quote]: https://example.test/quoted-reference', '',
    '- [from-list]: https://example.test/list-reference', '',
    '<div>', 'raw HTML block', '</div>', '',
  ].join('\n');
  const prepared = await sendSource(worker, source, { pageChars: 96 }, 'collect');
  const contextMessage = prepared.find(({ type }) => type === 'stream-context');
  assert.ok(contextMessage, 'the first worker pass returns shared document references');
  assert.ok(prepared.every(({ type }) => type !== 'stream-page'), 'the context pass emits no rendered HTML');

  const rendered = await sendSource(worker, source, { pageChars: 96 }, 'render', contextMessage.context);
  const pages = rendered.filter(({ type }) => type === 'stream-page');
  assert.ok(pages.length > 2, `the worker emits bounded pages from tiny source ranges: ${JSON.stringify(rendered.map(({ type, message }) => ({ type, message })))}`);
  assert.ok(pages.every(page => page.sourceEnd - page.sourceStart <= 96));
  assert.equal(pages[0].sourceStart, 0);
  const rangedMessages = rendered.filter(({ sourceStart, sourceEnd }) => Number.isSafeInteger(sourceStart)
    && Number.isSafeInteger(sourceEnd) && sourceEnd > sourceStart);
  assert.ok(rangedMessages.every((page, index) => index === 0 || page.sourceStart === rangedMessages[index - 1].sourceEnd),
    `worker source-bearing message ranges are contiguous and ordered: ${JSON.stringify(rangedMessages.map(({ type, sourceStart, sourceEnd }) => [type, sourceStart, sourceEnd]))}`);
  assert.equal(pages.at(-1).sourceEnd, source.length);
  assert.equal(pages.at(-1).progress, 1);
  const contextRanges = rendered.flatMap(({ contextRanges: ranges = [] }) => ranges);
  const inlineCandidateOffset = source.indexOf('Inline [target]');
  assert.ok(contextRanges.some((range) => range.kind === 'potential-reference-definition'
    && range.start <= inlineCandidateOffset && range.end > inlineCandidateOffset),
  'parser-derived dependency metadata covers paragraphs that could become definitions after an edit');
  for (const kind of ['quote', 'list', 'table', 'code', 'html', 'link']) {
    assert.ok(contextRanges.some((range) => range.kind === kind), `the worker indexes ${kind} source context`);
  }
  const htmlBlockOffset = source.indexOf('<div>');
  assert.ok(contextRanges.some((range) => range.kind === 'html-block-dependency'
    && range.start <= htmlBlockOffset && range.end > htmlBlockOffset),
  'parser-derived dependency metadata covers HTML block delimiters');
  assert.ok(contextRanges.some(({ kind }) => kind === 'fence-open'),
    'the worker marks an actual parsed fence opener separately from code-body text');
  assert.ok(contextRanges.some(({ kind }) => kind === 'fence-close'),
    'the worker marks a matching parsed fence closer separately from code-body text');
  const definitionOffset = source.indexOf('[later]:');
  const multilineLabelOffset = source.indexOf('label]: /multiline-reference');
  assert.ok(contextRanges.some((range) => range.kind === 'reference-definition'
    && range.start <= source.indexOf('[multi\nline') && range.end > multilineLabelOffset),
  'parser-produced reference spans cover multiline labels that local line heuristics cannot identify');
  assert.ok(contextRanges.some((range) => range.kind === 'link'
    && range.start <= definitionOffset && range.end > definitionOffset),
  'reference-definition lines remain protected even though the parser removes their tokens');
  const titleOffset = source.indexOf('  "reference title"');
  assert.ok(contextRanges.some((range) => range.kind === 'link'
    && range.start <= titleOffset && range.end > titleOffset),
  'indented reference-definition titles remain protected on their own source line');
  for (const text of ['> [from-quote]:', '- [from-list]:']) {
    const offset = source.indexOf(text);
    assert.ok(contextRanges.some((range) => range.kind === 'link'
      && range.start <= offset && range.end > offset),
    `reference definitions inside ${text[0] === '>' ? 'blockquotes' : 'lists'} remain protected`);
  }
  assert.equal(streamedRender(rendered, worker), currentRender(worker, source, {}),
    'paged rendering matches the current full parser on headings, references, lists, tables, fences, quotes and GFM alerts');
  assert.ok(pages.some(({ html }) => html.includes('id="same-1"')), 'heading ID collisions remain document-wide');
  await worker.context.onmessage({ data: { type: 'page-context-start', id: 'context-1', documentId: 'fixture',
    revision: 1, references: contextMessage.context.references || {} } });
  assert.equal(worker.messages.at(-1).type, 'page-context-ready');
  for (const page of pages) {
    worker.messages.length = 0;
    await worker.context.onmessage({ data: { type: 'reconstruct-page', id: 'mixed-parity', documentId: 'fixture', revision: 1,
      source: source.slice(page.sourceStart, page.sourceEnd), sourceStart: page.sourceStart,
      headings: page.headingAssignments || [],
      footnotes: page.footnoteAssignments || [] } });
    assert.equal(worker.messages.at(-1).type, 'page-reconstructed', worker.messages.at(-1).message);
    assert.equal(worker.messages.at(-1).html, page.html,
      `mixed GFM page at ${page.sourceStart} reconstructs its exact HTML`);
  }
  const laterHeadingPage = pages.find(({ html }) => html.includes('id="same-1"'));
  const pageSource = source.slice(laterHeadingPage.sourceStart, laterHeadingPage.sourceEnd);
  const pageParser = vm.runInContext('parser', worker.context);
  const pageTokens = pageParser.parse(pageSource, { references: contextMessage.context.references });
  const rendering = worker.context.markdownVisionRendering;
  rendering.decorateMarkdown(pageTokens, pageSource.split('\n'), 'en', 'Task', {});
  assert.ok(pageTokens.some((token) => token.type === 'heading_open' && token.attrGet('id') === 'same'),
    'an isolated parse lacks the earlier heading collision');
  assert.equal(rendering.applyHeadingAssignments(pageTokens, laterHeadingPage.headingAssignments), true);
  assert.ok(pageTokens.some((token) => token.type === 'heading_open' && token.attrGet('id') === 'same-1'),
    'the page-local assignments restore the document-wide heading ID without preceding heading state');
  const unchangedId = pageTokens.find((token) => token.type === 'heading_open').attrGet('id');
  assert.equal(rendering.applyHeadingAssignments(pageTokens, []), false,
    'stale or incomplete heading assignments fail closed');
  assert.equal(pageTokens.find((token) => token.type === 'heading_open').attrGet('id'), unchangedId,
    'invalid assignment batches do not partially mutate tokens');
  worker.messages.length = 0;
  await worker.context.onmessage({ data: { type: 'reconstruct-page', id: 'heading-page', documentId: 'fixture', revision: 1,
    source: pageSource, sourceStart: laterHeadingPage.sourceStart,
    headings: laterHeadingPage.headingAssignments || [],
    footnotes: laterHeadingPage.footnoteAssignments || [] } });
  assert.equal(worker.messages.at(-1).type, 'page-reconstructed', worker.messages.at(-1).message);
  assert.equal(worker.messages.at(-1).html, laterHeadingPage.html,
    'the worker reconstructs the page with the same duplicate heading and original source offsets');
  const actualBytes = new TextEncoder().encode(source);
  const actualStore = OpenDocumentStore.open({ byteLength: actualBytes.length, chunkBytes: 4096,
    async readRange(offset) { return actualBytes.slice(offset, offset + 4096); } },
  { pageBytes: 4096, cacheBytes: 16 * 1024 });
  await actualStore.ready;
  const reconstructionWorker = await createWorker();
  let terminated = false;
  const transport = {
    postMessage(message) {
      setImmediate(() => {
        if (!terminated) void reconstructionWorker.context.onmessage({ data: message });
      });
    },
    terminate() { terminated = true; },
  };
  reconstructionWorker.context.postMessage = (message) => setImmediate(() => {
    if (!terminated) transport.onmessage?.({ data: message });
  });
  const service = new MarkdownPageReconstruction({ store: actualStore, documentId: 'real-store',
    revision: actualStore.revision, references: contextMessage.context.references || {}, worker: transport });
  await service.ready;
  for (const page of pages) {
    assert.equal(await service.reconstruct({ start: page.sourceStart, end: page.sourceEnd,
      headings: page.headingAssignments || [], footnotes: page.footnoteAssignments || [] }), page.html,
    'the revision-pinned store and actual parser reconstruct the original mixed-GFM page');
  }
  const originalRevision = actualStore.revision;
  await actualStore.replaceRange(0, 0, 'changed ', { baseRevision: originalRevision });
  await assert.rejects(service.reconstruct({ start: laterHeadingPage.sourceStart, end: laterHeadingPage.sourceEnd,
    headings: laterHeadingPage.headingAssignments || [], footnotes: laterHeadingPage.footnoteAssignments || [] }), /stale/,
  'a later edit cannot reuse the previous revision page metadata');
  service.dispose();
  assert.equal(actualStore.pinnedRevisions.has(originalRevision), false, 'the service releases the real store revision');
  await actualStore.dispose();

  const denseInlineCode = Array.from({ length: 3000 }, (_, index) => `Row ${index} with \x60inline code\x60`).join('\n\n');
  const denseMessages = await sendSource(worker, denseInlineCode, { pageChars: denseInlineCode.length + 1,
    maxCarryChars: denseInlineCode.length + 16 }, 'render', {}, { inputChunkChars: denseInlineCode.length });
  const densePage = denseMessages.find(({ type }) => type === 'stream-page');
  assert.ok(densePage, 'dense Markdown context still produces a rendered page');
  assert.ok(densePage.contextRanges.length <= 2048, 'the worker bounds context metadata per page');
  assert.equal(densePage.contextOverflow, true, 'context overflow is explicit so the editor can fail closed');

  const footnotes = 'Text with a footnote[^note].\n\n[^note]: Footnote body.\n\n';
  const footnoteContext = await sendSource(worker, footnotes, { pageChars: 256 }, 'collect');
  const footnotePrepared = footnoteContext.find(({ type }) => type === 'stream-context');
  const footnotePages = await sendSource(worker, footnotes, { pageChars: 256 }, 'render', footnotePrepared.context);
  const footnoteRanges = footnotePages.flatMap(({ contextRanges: ranges = [] }) => ranges);
  assert.ok(footnoteRanges.some(({ kind }) => kind === 'footnote-prefix'),
    'footnote definition prefixes are kept outside the editable body range');
  assert.ok(footnoteRanges.some(({ kind }) => kind === 'footnote-body'),
    'plain footnote bodies retain an explicitly editable parser context');
  const footnoteReferenceOffset = footnotes.indexOf('[^note]');
  assert.ok(footnoteRanges.some(({ start, end, kind }) => kind === 'link'
    && start <= footnoteReferenceOffset && end > footnoteReferenceOffset),
  'footnote references in inline tokens are protected like other link syntax');
  assert.equal(streamedRender(footnotePages, worker), currentRender(worker, footnotes, {}),
    'footnotes kept within one bounded page match the current parser');

  const crossPageFootnotes = [
    'First reference [^later], repeated [^later], then [^earlier].', '',
    ...Array.from({ length: 14 }, (_, index) => `Paragraph ${index} keeps the definition on a later page.`).flatMap((line) => [line, '']),
    'An inline note ^[inline *footnote*] is also included.', '',
    'Second-page reference [^later].', '',
    '[^earlier]: An earlier-listed definition with *formatting*.', '',
    '[^later]: A **forward** footnote definition.',
    '    Its continuation stays with its definition.', '',
  ].join('\n');
  const crossContext = await sendSource(worker, crossPageFootnotes, { pageChars: 192 }, 'collect');
  const crossPrepared = crossContext.find(({ type }) => type === 'stream-context');
  assert.ok(crossPrepared?.context.footnotes?.refs?.[':later'] !== undefined,
    'the collect pass records footnote labels for later pages');
  const crossRendered = await sendSource(worker, crossPageFootnotes, { pageChars: 192 }, 'render', crossPrepared.context);
  const continuationOffset = crossPageFootnotes.indexOf('Its continuation');
  assert.ok(crossRendered.flatMap(({ contextRanges = [] }) => contextRanges).some((range) =>
    range.kind === 'footnote-definition' && range.start <= crossPageFootnotes.indexOf('[^later]:')
      && range.end > continuationOffset), 'parser-derived footnote definition spans include continuation lines');
  assert.ok(crossRendered.filter(({ type }) => type === 'stream-page').length > 2,
    'references and definitions cross several rendered pages');
  assert.equal(streamedRender(crossRendered, worker), currentRender(worker, crossPageFootnotes, {}),
    'forward, repeated, and inline footnotes preserve document-wide numbering and bodies across pages');
  await worker.context.onmessage({ data: { type: 'page-context-start', id: 'context-12', documentId: 'fixture',
    revision: 12, references: crossPrepared.context.references || {} } });
  assert.equal(worker.messages.at(-1).type, 'page-context-ready');
  for (const page of crossRendered.filter(({ type }) => type === 'stream-page')) {
    worker.messages.length = 0;
    await worker.context.onmessage({ data: { type: 'reconstruct-page', id: 'parity', documentId: 'fixture', revision: 12,
      source: crossPageFootnotes.slice(page.sourceStart, page.sourceEnd), sourceStart: page.sourceStart,
      headings: page.headingAssignments || [],
      footnotes: page.footnoteAssignments || [] } });
    assert.equal(worker.messages.at(-1).type, 'page-reconstructed', worker.messages.at(-1).message);
    assert.equal(worker.messages.at(-1).html, page.html,
      `footnote fixture page at ${page.sourceStart} reconstructs its exact HTML`);
  }
  const repeatedPage = crossRendered.find(({ type, footnoteAssignments, sourceStart, sourceEnd }) => type === 'stream-page'
    && crossPageFootnotes.slice(sourceStart, sourceEnd).includes('Second-page reference')
    && footnoteAssignments?.some(({ label, subId }) => label === 'later' && subId > 0));
  assert.ok(repeatedPage, 'a later page contains a repeated footnote reference');
  const repeatedSource = crossPageFootnotes.slice(repeatedPage.sourceStart, repeatedPage.sourceEnd);
  const isolatedRefs = Object.fromEntries(Object.keys(crossPrepared.context.footnotes.refs).map((key) => [key, -1]));
  const repeatedTokens = pageParser.parse(repeatedSource, { footnotes: { refs: isolatedRefs } });
  const beforeAssignments = rendering.captureFootnoteAssignments(repeatedTokens);
  assert.notDeepEqual(JSON.parse(JSON.stringify(beforeAssignments)), JSON.parse(JSON.stringify(repeatedPage.footnoteAssignments)),
    'an isolated page starts its own numbering and does not know the earlier reference count');
  assert.equal(rendering.applyFootnoteAssignments(repeatedTokens, repeatedPage.footnoteAssignments), true);
  assert.deepEqual(JSON.parse(JSON.stringify(rendering.captureFootnoteAssignments(repeatedTokens))),
    JSON.parse(JSON.stringify(repeatedPage.footnoteAssignments)),
    'page-local assignments restore footnote numbers and repeated-reference backlink IDs');
  assert.equal(rendering.applyFootnoteAssignments(repeatedTokens, []), false,
    'an incomplete footnote assignment batch is rejected');
  worker.messages.length = 0;
  await worker.context.onmessage({ data: { type: 'reconstruct-page', id: 'page-1', documentId: 'fixture', revision: 12,
    source: repeatedSource, sourceStart: repeatedPage.sourceStart,
    headings: repeatedPage.headingAssignments || [],
    footnotes: repeatedPage.footnoteAssignments || [] } });
  const rebuilt = worker.messages.at(-1);
  assert.equal(rebuilt.type, 'page-reconstructed', rebuilt.message);
  assert.equal(rebuilt.revision, 12);
  assert.equal(rebuilt.html, repeatedPage.html,
    'a bounded worker request reconstructs the same page including a repeated footnote');
  await worker.context.onmessage({ data: { type: 'reconstruct-page', id: 'invalid', documentId: 'fixture', revision: 12,
    source: repeatedSource, sourceStart: repeatedPage.sourceStart,
    headings: [], footnotes: [] } });
  assert.equal(worker.messages.at(-1).type, 'error', 'missing footnote assignments fail closed');
  assert.equal(worker.messages.at(-1).id, 'invalid', 'a failed reconstruction identifies its request');
  assert.equal(worker.messages.at(-1).revision, 12, 'a failed reconstruction identifies its revision');
  await worker.context.onmessage({ data: { type: 'reconstruct-page', id: 'stale', documentId: 'fixture', revision: 1,
    source: repeatedSource, sourceStart: repeatedPage.sourceStart, headings: [], footnotes: [] } });
  assert.equal(worker.messages.at(-1).type, 'error', 'a request for a superseded revision is rejected');
  await worker.context.onmessage({ data: { type: 'page-context-close', id: 'old-close', documentId: 'fixture', revision: 1 } });
  await worker.context.onmessage({ data: { type: 'reconstruct-page', id: 'still-current', documentId: 'fixture', revision: 12,
    source: repeatedSource, sourceStart: repeatedPage.sourceStart,
    headings: repeatedPage.headingAssignments || [], footnotes: repeatedPage.footnoteAssignments || [] } });
  assert.equal(worker.messages.at(-1).type, 'page-reconstructed', 'a stale close cannot discard the current context');
  await worker.context.onmessage({ data: { type: 'page-context-close', id: 'close', documentId: 'fixture', revision: 12 } });
  await worker.context.onmessage({ data: { type: 'reconstruct-page', id: 'closed', documentId: 'fixture', revision: 12,
    source: repeatedSource, sourceStart: repeatedPage.sourceStart, headings: [], footnotes: [] } });
  assert.equal(worker.messages.at(-1).type, 'error', 'a closed context no longer accepts page requests');

  const aliasedHeading = [
    '# Stable title', '',
    ...Array.from({ length: 8 }, (_, index) => `Paragraph ${index} separates the link from the heading.`).flatMap((line) => [line, '']),
    '[Stable title](#legacy-title)', '',
  ].join('\n');
  const aliasContext = await sendSource(worker, aliasedHeading, { pageChars: 96 }, 'collect');
  const aliasPrepared = aliasContext.find(({ type }) => type === 'stream-context');
  assert.equal(aliasPrepared?.context.anchorAliases?.['stable title'], 'legacy-title',
    'the collect pass finds aliases declared after their headings');
  const aliasRendered = await sendSource(worker, aliasedHeading, { pageChars: 96 }, 'render', aliasPrepared.context);
  assert.equal(streamedRender(aliasRendered, worker), currentRender(worker, aliasedHeading, {}),
    'forward anchor aliases keep heading IDs stable across pages');
  assert.ok(aliasRendered.some(({ type, html }) => type === 'stream-page' && html.includes('id="legacy-title"')),
    'an earlier heading uses an alias declared on a later page');
}

async function legacyLargeTableBatchRanges() {
  const worker = await createWorker();
  const source = ['| A | B |', '| --- | --- |',
    ...Array.from({ length: 1000 }, (_, index) => `| row ${index} | value ${index} |`)].join('\n');
  await worker.context.onmessage({ data: { type: 'start', source, options: { locale: 'en' } } });
  const start = worker.messages.find(({ type, tableStart }) => type === 'batch' && tableStart);
  assert.ok(start, 'the legacy large-table path emits a distinct table shell batch');
  assert.equal(start.sourceStart, 0);
  assert.ok(start.sourceEnd > start.sourceStart, 'the first table shell carries the complete table source interval');
  let batches = 1;
  while (!worker.messages.at(-1)?.done && batches++ < 20) {
    await worker.context.onmessage({ data: { type: 'next' } });
  }
  assert.ok(worker.messages.at(-1)?.done, 'the multi-batch table stream completes');
  assert.ok(worker.messages.some(({ type, rows }) => type === 'batch' && rows !== undefined),
    'subsequent row batches follow the table shell range');
}

async function rangeOrderingAndCarryBounds() {
  const worker = await createWorker();
  await worker.context.onmessage({ data: { type: 'stream-start', mode: 'render', sourceLength: 12,
    pageChars: 4, maxCarryChars: 8, options: { locale: 'en' } } });
  await worker.context.onmessage({ data: { type: 'stream-chunk', id: 1, sourceStart: 0, source: 'abc' } });
  await worker.context.onmessage({ data: { type: 'stream-chunk', id: 2, sourceStart: 4, source: 'def' } });
  assert.equal(worker.messages.at(-1)?.type, 'error', 'noncontiguous ranges fail the worker protocol');
  assert.equal(vm.runInContext('streamState', worker.context), null, 'a failed stream releases its buffered state');
  worker.messages.length = 0;
  await worker.context.onmessage({ data: { type: 'stream-start', mode: 'render', sourceLength: 0,
    pageChars: 4, maxCarryChars: 8, options: { locale: 'en' } } });
  await worker.context.onmessage({ data: { type: 'stream-chunk', id: 3, sourceStart: 0, source: 'x' } });
  assert.equal(worker.messages.at(-1)?.type, 'error', 'empty documents cannot accept out-of-range source bytes');
  assert.equal(vm.runInContext('streamState', worker.context), null);
  worker.messages.length = 0;
  await worker.context.onmessage({ data: { type: 'stream-start', mode: 'render', sourceLength: 8,
    pageChars: 4, maxCarryChars: 8, options: { locale: 'en' } } });
  await worker.context.onmessage({ data: { type: 'stream-chunk', id: 4, sourceStart: 0, source: '12345' } });
  assert.equal(worker.messages.at(-1)?.type, 'error', 'source chunks cannot exceed the configured page bound');
  worker.messages.length = 0;
  await worker.context.onmessage({ data: { type: 'stream-start', mode: 'render', sourceLength: 100,
    pageChars: 64, maxCarryChars: 256, options: { locale: 'en' } } });
  await worker.context.onmessage({ data: { type: 'stream-chunk', id: 4, sourceStart: 0, source: 'pending text' } });
  await worker.context.onmessage({ data: { type: 'stream-cancel', id: 5 } });
  assert.equal(worker.messages.at(-1)?.type, 'stream-cancelled');
  assert.equal(vm.runInContext('streamState', worker.context), null, 'cancellation releases the source carry');
}

async function footnoteFooterIsBuiltOnlyAtEnd() {
  const worker = await createWorker();
  const source = Array.from({ length: 300 }, (_, index) =>
    `Paragraph ${index} with a reference [^shared] and inline ^[note ${index}].\n\n`).join('')
    + '[^shared]: A definition after all 300 references.\n';
  const prepared = await sendSource(worker, source, { pageChars: 256 }, 'collect', {}, { inputChunkChars: 256 });
  const sharedContext = prepared.find(({ type }) => type === 'stream-context').context;
  vm.runInContext(`
    let inspectedRenderPages = 0;
    let temporaryFooters = 0;
    let retainedFootnoteTokenTrees = 0;
    let serializedFootnotePages = 0;
    let sourceBackedFootnotePages = 0;
    parser.core.ruler.push('test_footer_tokens', (state) => {
      if (streamState?.mode !== 'render') return;
      inspectedRenderPages += 1;
      if (state.tokens.some(({ type }) => type === 'footnote_block_open')) temporaryFooters += 1;
      if ((state.env.footnotes?.list || []).some((item) => item?.tokens)
          || [...streamState.footnoteDefinitions.values()].some(Array.isArray)) retainedFootnoteTokenTrees += 1;
      if ((state.env.footnotes?.list || []).some((item) => typeof item?.html === 'string')
          || [...streamState.footnoteDefinitions.values()].some((item) => typeof item?.html === 'string')) {
        serializedFootnotePages += 1;
      }
      if ([...streamState.footnoteDefinitions.values()].some((item) => Number.isSafeInteger(item.sourceStart)
          && Number.isSafeInteger(item.sourceEnd) && !item.html)) sourceBackedFootnotePages += 1;
    });
  `, worker.context);
  const rendered = await sendSource(worker, source, { pageChars: 256 }, 'render', sharedContext,
    { inputChunkChars: 256 });
  assert.ok(vm.runInContext('inspectedRenderPages', worker.context) > 50);
  assert.equal(vm.runInContext('temporaryFooters', worker.context), 0, 'page parsing never constructs the accumulated footer');
  assert.equal(vm.runInContext('retainedFootnoteTokenTrees', worker.context), 0,
    'page parsing serializes footnote bodies immediately and does not retain their parser token trees');
  assert.ok(vm.runInContext('serializedFootnotePages', worker.context) > 0,
    'inline-note HTML is retained for exact footer assembly');
  assert.ok(vm.runInContext('sourceBackedFootnotePages', worker.context) > 0,
    'block-definition bodies retain only their bounded source offsets until the footer is consumed');
  const starts = rendered.filter(({ type }) => type === 'stream-footer-start');
  const items = rendered.filter(({ type }) => type === 'stream-footnote-item');
  const backlinks = rendered.filter(({ type }) => type === 'stream-footnote-backlinks');
  assert.equal(starts.length, 1, 'the reader footer is started once after the final rendered page');
  assert.equal(items.length, 301, 'one complete message is emitted per referenced or inline note');
  assert.equal(rendered.filter(({ type }) => type === 'stream-footer-end').length, 1);
  assert.equal(rendered.filter(({ type }) => type === 'stream-done').length, 1);
  assert.ok(backlinks.every(({ html }) => (html.match(/class="footnote-backref"/g) || []).length <= 128),
    'each backlink message is bounded to 128 anchors');
  const sharedBacklinks = backlinks.filter(({ html }) => /href="#fnref1(?::\d+)?"/.test(html));
  assert.deepEqual(sharedBacklinks.map(({ html }) => (html.match(/class="footnote-backref"/g) || []).length),
    [128, 128, 44], 'a note with 300 references uses three bounded backlink messages');
  assert.ok(backlinks.every(({ inParagraph }) => inParagraph === true),
    'backlink batches retain the definition paragraph insertion target');
  const footerProgress = rendered.filter(({ type }) =>
    ['stream-footer-start', 'stream-footnote-item', 'stream-footnote-backlinks', 'stream-footer-end'].includes(type))
    .map(({ progress }) => progress);
  assert.equal(footerProgress[0], 0, 'footer rendering starts at zero progress');
  assert.equal(footerProgress.at(-1), 1, 'footer completion alone reports 100%');
  assert.ok(footerProgress.every((value, index) => Number.isFinite(value)
    && (index === 0 || value >= footerProgress[index - 1])
    && (index === footerProgress.length - 1 || value < 1)),
  'item and backlink acknowledgements report monotonic progress below completion');
  assert.equal(streamedRender(rendered, worker), currentRender(worker, source),
    'all definitions, inline notes, IDs, ordering, and backlinks match the full parser');
}

async function footnoteFooterBackpressureAndCancellation() {
  const source = `${Array.from({ length: 300 }, () => '[^shared]').join(' ')}\n\n[^shared]: Shared note.\n`;
  const worker = await createWorker();
  const prepared = await sendSource(worker, source, { pageChars: 4096 }, 'collect', {}, { inputChunkChars: 1024 });
  const context = prepared.find(({ type }) => type === 'stream-context')?.context;
  assert.ok(context, 'the setup pass finds the shared note definition');
  await sendSource(worker, source, { pageChars: 4096 }, 'render', context,
    { inputChunkChars: 1024, footerAcks: 0 });
  const messages = worker.messages;
  const footerMessages = () => messages.filter(({ type }) =>
    ['stream-footer-start', 'stream-footnote-item', 'stream-footnote-backlinks'].includes(type));
  assert.deepEqual(footerMessages().map(({ type }) => type), ['stream-footer-start'],
    'the worker sends only the footer shell while it waits for the first acknowledgement');

  const acknowledge = async () => {
    const previousCount = messages.length;
    await worker.context.onmessage({ data: { type: 'stream-footer-next' } });
    return completeFooterRequestStep(worker, source, previousCount);
  };
  let emitted = await acknowledge();
  assert.equal(emitted.filter(({ type }) => type === 'stream-footnote-source-request').length, 1,
    'the note body is fetched through one bounded source-range request');
  assert.deepEqual(emitted.filter(({ type }) => type !== 'stream-footnote-source-request').map(({ type }) => type),
    ['stream-footnote-item'], 'the first acknowledgement releases exactly one note item');
  assert.equal(vm.runInContext('streamState.env.footnotes.list[0]', worker.context), null,
    'the serialized note body is released before waiting for backlink acknowledgements');
  assert.equal(vm.runInContext("streamState.footnoteDefinitions.has(':shared')", worker.context), false,
    'the serialized definition token tree is released before backlink streaming');
  emitted = await acknowledge();
  assert.deepEqual(emitted.map(({ type }) => type), ['stream-footnote-backlinks'],
    'the item acknowledgement releases one bounded backlink batch');
  assert.equal((emitted[0].html.match(/class="footnote-backref"/g) || []).length, 128);
  assert.equal(messages.filter(({ type }) => type === 'stream-footnote-backlinks').length, 1,
    'no later backlink batch arrives before acknowledgement');
  emitted = await acknowledge();
  assert.deepEqual(emitted.map(({ type }) => type), ['stream-footnote-backlinks']);
  assert.equal((emitted[0].html.match(/class="footnote-backref"/g) || []).length, 128);
  emitted = await acknowledge();
  assert.deepEqual(emitted.map(({ type }) => type), ['stream-footnote-backlinks']);
  assert.equal((emitted[0].html.match(/class="footnote-backref"/g) || []).length, 44);
  emitted = await acknowledge();
  assert.deepEqual(emitted.map(({ type }) => ['stream-footer-end', 'stream-done'].includes(type) ? type : null)
    .filter(Boolean), ['stream-footer-end', 'stream-done'], 'the final acknowledgement closes and releases the stream');
  assert.equal(streamedRender(messages, worker), currentRender(worker, source),
    'backpressure does not change footer order or parser output');
  assert.equal(vm.runInContext('streamState', worker.context), null);

  const cancelledWorker = await createWorker();
  const cancelledPrepared = await sendSource(cancelledWorker, source, { pageChars: 4096 }, 'collect', {},
    { inputChunkChars: 1024 });
  const cancelledContext = cancelledPrepared.find(({ type }) => type === 'stream-context').context;
  await sendSource(cancelledWorker, source, { pageChars: 4096 }, 'render', cancelledContext,
    { inputChunkChars: 1024, footerAcks: 1 });
  const waiting = cancelledWorker.messages;
  assert.deepEqual(waiting.filter(({ type }) =>
    ['stream-footer-start', 'stream-footnote-item', 'stream-footnote-backlinks'].includes(type))
    .map(({ type }) => type), ['stream-footer-start', 'stream-footnote-item']);
  const beforeCancel = waiting.length;
  await cancelledWorker.context.onmessage({ data: { type: 'stream-cancel', id: 'cancel-footer' } });
  assert.equal(waiting.at(-1)?.type, 'stream-cancelled');
  assert.equal(vm.runInContext('streamState', cancelledWorker.context), null,
    'cancelling between the note and backlink messages releases the held generator');
  assert.equal(waiting.length, beforeCancel + 1, 'cancellation emits no queued footer fragments');

  const failedWorker = await createWorker();
  const failedPrepared = await sendSource(failedWorker, source, { pageChars: 4096 }, 'collect', {},
    { inputChunkChars: 1024 });
  const failedContext = failedPrepared.find(({ type }) => type === 'stream-context').context;
  const originalPostMessage = failedWorker.context.postMessage;
  failedWorker.context.postMessage = (message) => {
    if (message.type === 'stream-footnote-backlinks') throw new Error('injected footer transfer failure');
    originalPostMessage(message);
  };
  const failed = await sendSource(failedWorker, source, { pageChars: 4096 }, 'render', failedContext,
    { inputChunkChars: 1024 });
  assert.equal(failed.at(-1)?.type, 'error');
  assert.match(failed.at(-1).message, /injected footer transfer failure/);
  assert.equal(vm.runInContext('streamState', failedWorker.context), null,
    'a failed footer transfer releases the generator and parser state');
}

async function footnoteDefinitionSourceRangesPreserveContainers() {
  const worker = await createWorker();
  const source = [
    'Forward [^top] and [^quoted] and [^listed] and [^nested-list] and [^quoted-list], repeat [^quoted].', '',
    '[^top]: Top **body**.',
    '    Top continuation.', '',
    '> [^quoted]: Quote *body*.',
    '>     Quote continuation.', '',
    '- [^listed]: List `body`.',
    '  List continuation.', '',
    '- Outer item.',
    '  - Inner item references [^nested-list].',
    '    [^nested-list]: Nested **list body**.',
    '      Nested list continuation.', '',
    '> - Quoted outer item.',
    '>   - Quoted inner item references [^quoted-list].',
    '>     [^quoted-list]: Quoted nested *list body*.',
    '>       Quoted nested continuation.', '',
    '[^nested]: A nested ^[inline note] stays on the eager exact-render path.', '',
    'Reference [^nested].', '',
    'Inline ^[inline **note**] remains on the existing exact path.', '',
  ].join('\n');
  const prepared = await sendSource(worker, source, { pageChars: 1024 }, 'collect', {}, { inputChunkChars: 1024 });
  const context = prepared.find(({ type }) => type === 'stream-context')?.context;
  assert.ok(context, 'the collect pass records all note labels before source-backed rendering');
  let definitionRanges = [];
  const rendered = await sendSource(worker, source, { pageChars: 1024 }, 'render', context,
    { inputChunkChars: 1024, onFooterMessage: (message) => {
      if (message.type === 'stream-footer-start') {
        definitionRanges = vm.runInContext(`[...streamState.footnoteDefinitions.entries()].map(([label, record]) => ({
          label, sourceStart: record.sourceStart, sourceEnd: record.sourceEnd,
          hasHtml: typeof record.html === 'string',
        }))`, worker.context);
      }
    } });
  const requests = rendered.filter(({ type }) => type === 'stream-footnote-source-request');
  for (const expected of [
    { label: ':top', text: '[^top]: Top **body**.\n    Top continuation.\n' },
    { label: ':quoted', text: '> [^quoted]: Quote *body*.\n>     Quote continuation.\n' },
    { label: ':listed', text: '- [^listed]: List `body`.\n  List continuation.\n' },
  ]) {
    const record = definitionRanges.find(({ label }) => label === expected.label);
    assert.ok(record && !record.hasHtml, `${expected.label} uses a source-backed record`);
    assert.equal(source.slice(record.sourceStart, record.sourceEnd), expected.text,
      `the mapped note range retains full original container syntax for ${expected.label}`);
  }
  for (const nestedLabel of [':nested-list', ':quoted-list']) {
    const record = definitionRanges.find(({ label }) => label === nestedLabel);
    assert.ok(record, `${nestedLabel} is captured`);
    assert.equal(record.hasHtml, true,
      `${nestedLabel} stays on the eager exact-render path when its enclosing list prefix is outside the exact range: ${JSON.stringify(source.slice(record.sourceStart, record.sourceEnd))}`);
  }
  assert.equal(requests.length, 1, 'nearby safely source-backed note bodies are fetched in one bounded source batch');
  assert.deepEqual(requests[0].ranges.map(({ sourceStart, sourceEnd }) => source.slice(sourceStart, sourceEnd)),
    definitionRanges.filter(({ label }) => [':top', ':quoted', ':listed'].includes(label))
      .map(({ sourceStart, sourceEnd }) => source.slice(sourceStart, sourceEnd)),
    'the batch contains exact body ranges rather than whole parser pages');
  assert.ok(requests[0].totalChars < 1024, 'the exact batch reads less than the parser page size');
  assert.equal(definitionRanges.find(({ label }) => label === ':nested')?.hasHtml, true,
    'definitions with nested footnote syntax retain exact eager HTML instead of source reparsing');
  assert.equal(streamedRender(rendered, worker), currentRender(worker, source, {}),
    'source-backed definitions preserve forward/repeated note IDs, quote/list placement, formatting and inline-note output');
}

async function footnoteSourceBatchesPreserveReverseReferenceOrder() {
  const worker = await createWorker();
  const count = 65;
  const labels = Array.from({ length: count }, (_, index) => `n${String(index).padStart(2, '0')}`);
  const source = [
    labels.slice().reverse().map((label) => `[^${label}]`).join(' '), '',
    ...labels.flatMap((label, index) => [`[^${label}]: Exact body ${index}.`, '']),
  ].join('\n');
  const prepared = await sendSource(worker, source, { pageChars: 8192, maxCarryChars: 16384 }, 'collect', {}, { inputChunkChars: 256 });
  const context = prepared.find(({ type }) => type === 'stream-context')?.context;
  vm.runInContext(`__footnoteReparseCalls = 0;
    const originalFootnoteParserParse = parser.parse;
    parser.parse = function(...args) {
      if (activeFootnoteReparse) __footnoteReparseCalls += 1;
      return originalFootnoteParserParse.apply(this, args);
    };`, worker.context);
  const rendered = await sendSource(worker, source, { pageChars: 8192, maxCarryChars: 16384 }, 'render', context,
    { inputChunkChars: 256 });
  const requests = rendered.filter(({ type }) => type === 'stream-footnote-source-request');
  const items = rendered.filter(({ type }) => type === 'stream-footnote-item').map(({ html }) => html);
  assert.equal(requests.length, 5, '65 source-backed notes use five bounded host round trips');
  assert.deepEqual(requests.map(({ ranges }) => ranges.length), [16, 16, 16, 16, 1]);
  assert.equal(vm.runInContext('__footnoteReparseCalls', worker.context), 5,
    'one Markdown parse renders every definition in each bounded source batch');
  assert.ok(requests.every(({ totalChars, ranges }) => ranges.length <= 16 && totalChars <= 256 * 1024));
  assert.deepEqual(items.map((html) => Number(html.match(/Exact body (\d+)/)?.[1])),
    Array.from({ length: count }, (_, index) => count - index - 1),
    'the footer retains first-reference order even when references run opposite to source order');
  const exactReadChars = requests.flatMap(({ ranges }) => ranges)
    .reduce((sum, range) => sum + range.sourceEnd - range.sourceStart, 0);
  const sourceBackedChars = labels.reduce((sum, label) => {
    const index = Number(label.slice(1));
    return sum + (`[^${label}]: Exact body ${index}.\n`).length;
  }, 0);
  assert.equal(exactReadChars, sourceBackedChars,
    'reverse reference order reads only exact definition ranges without parser-page overfetch or cache churn');
  assert.equal(streamedRender(rendered, worker), currentRender(worker, source),
    'batched reverse-order reads preserve exact full-parser output and backlink IDs');
}

async function plainPrintFencesSkipSyntaxHighlighting() {
  const baselineWorker = await createWorker();
  const worker = await createWorker();
  const source = 'Before.\n\n```js\nconst answer = 42 < 43;\n```\n\nAfter.\n';
  const codeText = (html) => {
    const match = html.match(/<code\b[^>]*>([\s\S]*?)<\/code>/);
    assert.ok(match, 'the rendered fence has a code element');
    return match[1].replace(/<span\b[^>]*>|<\/span>/g, '')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  };
  await baselineWorker.context.onmessage({ data: { type: 'start', source, options: { locale: 'en' } } });
  const baselineHtml = baselineWorker.messages.find(({ type }) => type === 'batch')?.html || '';
  assert.match(baselineHtml, /<span\b/,
    'the Reader/default render path retains syntax-highlight token nodes');
  vm.runInContext(`self.markdownVisionCode.highlight = () => {
    throw new Error('Print-only plain fences must skip syntax highlighting');
  };`, worker.context);

  worker.messages.length = 0;
  await worker.context.onmessage({ data: { type: 'start', source, options: { locale: 'en', plainCodeFences: true } } });
  const directHtml = worker.messages.find(({ type }) => type === 'batch')?.html || '';
  assert.match(directHtml, /data-code-info="js"/,
    'plain Print fences retain their language metadata');
  assert.match(directHtml, /const answer = 42 &lt; 43;/,
    'plain Print fences preserve escaped code text');
  assert.match(directHtml, /data-code-terminal-newline="true"/,
    'plain Print fences retain terminal-newline metadata');
  assert.doesNotMatch(directHtml, /syntax-code|<span\b/,
    'the direct Print worker avoids creating highlight spans present in the Reader baseline');
  assert.equal(codeText(directHtml), codeText(baselineHtml),
    'plain Print output preserves exactly the same code text as Reader output');

  const streamed = await sendSource(worker, source, { pageChars: 1024 }, 'render', {},
    { inputChunkChars: 128, plainCodeFences: true });
  const streamedHtml = streamed.filter(({ type }) => type === 'stream-page').map(({ html }) => html).join('');
  assert.match(streamedHtml, /data-code-info="js"/,
    'store-backed Print fences retain their language metadata');
  assert.match(streamedHtml, /const answer = 42 &lt; 43;/,
    'store-backed Print fences preserve escaped code text');
  assert.match(streamedHtml, /data-code-terminal-newline="true"/,
    'store-backed Print fences retain terminal-newline metadata');
  assert.doesNotMatch(streamedHtml, /syntax-code|<span\b/,
    'the store-backed Print worker avoids creating highlight spans');
  assert.equal(codeText(streamedHtml), codeText(baselineHtml),
    'store-backed plain Print preserves exactly the same code text as Reader output');
  assert.equal(streamed.at(-1)?.type, 'stream-done');
}

async function footnoteSourceRequestCancellationAndFailure() {
  const source = '[^note] and another [^note].\n\n[^note]: A body.\n';
  const worker = await createWorker();
  const prepared = await sendSource(worker, source, { pageChars: 1024 }, 'collect');
  const context = prepared.find(({ type }) => type === 'stream-context')?.context;
  await sendSource(worker, source, { pageChars: 1024 }, 'render', context, { footerAcks: 0 });
  await worker.context.onmessage({ data: { type: 'stream-footer-next' } });
  await new Promise((resolve) => setImmediate(resolve));
  const request = worker.messages.find(({ type }) => type === 'stream-footnote-source-request');
  assert.ok(request, 'the first note acknowledgement starts a bounded source read');
  assert.equal(vm.runInContext('pendingFootnoteSourceRequests.size', worker.context), 1);
  await worker.context.onmessage({ data: { type: 'stream-cancel', id: 'cancel-source-read' } });
  assert.equal(worker.messages.at(-1)?.type, 'stream-cancelled');
  assert.equal(vm.runInContext('pendingFootnoteSourceRequests.size', worker.context), 0,
    'cancelling a pending source request releases its resolver');
  assert.equal(vm.runInContext('streamState', worker.context), null);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(worker.messages.filter(({ type }) => type === 'stream-footnote-item').length, 0,
    'a late cancelled read cannot emit a partial note item');

  const failedWorker = await createWorker();
  const failedPrepared = await sendSource(failedWorker, source, { pageChars: 1024 }, 'collect');
  const failedContext = failedPrepared.find(({ type }) => type === 'stream-context')?.context;
  await sendSource(failedWorker, source, { pageChars: 1024 }, 'render', failedContext, { footerAcks: 0 });
  await failedWorker.context.onmessage({ data: { type: 'stream-footer-next' } });
  await new Promise((resolve) => setImmediate(resolve));
  const failedRequest = failedWorker.messages.find(({ type }) => type === 'stream-footnote-source-request');
  await failedWorker.context.onmessage({ data: { type: 'stream-footnote-source', id: failedRequest.id,
    error: 'injected revision read failure' } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(failedWorker.messages.at(-1)?.type, 'error');
  assert.match(failedWorker.messages.at(-1).message, /injected revision read failure/);
  assert.equal(vm.runInContext('pendingFootnoteSourceRequests.size', failedWorker.context), 0,
    'a rejected source read clears its pending request');
  assert.equal(vm.runInContext('streamState', failedWorker.context), null,
    'a rejected source read releases the footer iterator and parser state');

  const batchWorker = await createWorker();
  batchWorker.context.__qaSourceState = { sourceLength: 2_000_000, footnoteDefinitions: new Map() };
  batchWorker.context.__qaSourceEntries = Array.from({ length: 17 }, (_, index) => ({ label: `n${index}` }));
  vm.runInContext(`__qaSourceEntries.forEach((item, index) => __qaSourceState.footnoteDefinitions.set(':' + item.label, {
    sourceStart: index * 100, sourceEnd: index * 100 + 64, html: null,
  }))`, batchWorker.context);
  const firstBatch = vm.runInContext('nextFootnoteSourceBatch(__qaSourceState, __qaSourceEntries, 0)', batchWorker.context);
  const secondBatch = vm.runInContext('nextFootnoteSourceBatch(__qaSourceState, __qaSourceEntries, firstBatch.endIndex)',
    Object.assign(batchWorker.context, { firstBatch }));
  assert.equal(firstBatch.records.length, 16, 'each source batch is capped at 16 definitions');
  assert.equal(firstBatch.totalChars, 1024, 'the first batch tracks exact aggregate source bytes');
  assert.equal(secondBatch.records.length, 1, 'the seventeenth definition starts a second batch');
  batchWorker.context.__qaLargeSourceState = { sourceLength: 262_144, footnoteDefinitions: new Map([
    [':max', { sourceStart: 0, sourceEnd: 262_144 }],
  ]) };
  batchWorker.context.__qaLargeEntry = [{ label: 'max' }];
  const maxBatch = vm.runInContext('nextFootnoteSourceBatch(__qaLargeSourceState, __qaLargeEntry, 0)', batchWorker.context);
  assert.equal(maxBatch.totalChars, 256 * 1024, 'one definition may use the full bounded 256 KiB request');
  batchWorker.context.__qaTooLargeState = { sourceLength: 262_145, footnoteDefinitions: new Map([
    [':oversized', { sourceStart: 0, sourceEnd: 262_145 }],
  ]) };
  batchWorker.context.__qaTooLargeEntry = [{ label: 'oversized' }];
  assert.throws(() => vm.runInContext('nextFootnoteSourceBatch(__qaTooLargeState, __qaTooLargeEntry, 0)',
    batchWorker.context), /single footnote source range exceeds/,
  'a single definition larger than the transport cap fails visibly rather than exceeding it');
}

async function blockFootnoteBacklinksStayOutsideParagraphs() {
  const worker = await createWorker();
  const source = [
    'Reference [^block].', '',
    '[^block]: A short note introduction.', '',
    '    - First list block.',
    '    - Final list block.', '',
  ].join('\n');
  const prepared = await sendSource(worker, source, { pageChars: 256 }, 'collect');
  const sharedContext = prepared.find(({ type }) => type === 'stream-context')?.context;
  assert.ok(sharedContext, 'the collect pass indexes the block footnote');
  const rendered = await sendSource(worker, source, { pageChars: 256 }, 'render', sharedContext);
  const backlinks = rendered.filter(({ type }) => type === 'stream-footnote-backlinks');
  assert.equal(backlinks.length, 1);
  assert.equal(backlinks[0].inParagraph, false, 'a list-ending note is marked for list-item-level backlinks');
  assert.equal(streamedRender(rendered, worker), currentRender(worker, source),
    'block-level backlinks keep exact full-parser placement');
}

async function workerOwnedContextHandoff() {
  const worker = await createWorker();
  const source = '[go][later]\n\nParagraph before the target.\n\n[later]: https://example.test/target\n';
  const collected = await sendSource(worker, source, { pageChars: 64 }, 'collect', {}, { returnContext: false });
  assert.ok(collected.some(({ type }) => type === 'stream-context-ready'),
    'the worker signals that context is ready without cloning the reference map to the renderer');
  assert.ok(collected.every(({ type }) => type !== 'stream-context'),
    'large context stays in the worker during the pass handoff');
  assert.ok(vm.runInContext('Object.keys(collectedStreamContext.references).length > 0', worker.context),
    'the collected context retains the parsed reference definitions');

  const rendered = await sendSource(worker, source, { pageChars: 64 }, 'render', {},
    { reuseContext: true, returnContext: false });
  assert.match(streamedRender(rendered, worker), /href="https:\/\/example\.test\/target"/,
    'worker-owned context resolves forward links in the render pass');
  assert.equal(vm.runInContext('collectedStreamContext', worker.context), null,
    'the retained handoff context is released after render completion');

  const printPrepared = await sendSource(worker, source, { pageChars: 64 }, 'collect', {},
    { returnContext: 'ready-only' });
  const readyMessage = printPrepared.find(({ type }) => type === 'stream-context-ready');
  assert.ok(readyMessage, 'Print receives a context-ready signal from the collect pass');
  assert.equal(Object.hasOwn(readyMessage, 'references'), false,
    'Print does not clone and transfer the unused reference map to its renderer');
  assert.ok(vm.runInContext('Object.keys(collectedStreamContext.references).length > 0', worker.context),
    'the worker retains reference definitions for Print’s render pass');
  const printRendered = await sendSource(worker, source, { pageChars: 64 }, 'render', {},
    { reuseContext: true, returnContext: 'ready-only' });
  assert.match(streamedRender(printRendered, worker), /href="https:\/\/example\.test\/target"/,
    'Print still resolves forward links using worker-owned context');
}

async function collectPassReleasesPageLocalFootnotes() {
  const worker = await createWorker();
  const source = Array.from({ length: 80 }, (_, index) =>
    `Paragraph ${index} with inline ^[temporary note ${index}] and reference [^stable].\n\n`).join('')
    + '[^stable]: retained definition\n';
  let largestRetainedList = 0;
  const collected = await sendSource(worker, source, { pageChars: 128 }, 'collect', {}, {
    returnContext: false,
    onChunk(context) {
      largestRetainedList = Math.max(largestRetainedList,
        vm.runInContext('streamState?.env?.footnotes?.list?.length || 0', context));
    },
  });
  assert.ok(collected.some(({ type }) => type === 'stream-context-ready'));
  assert.equal(largestRetainedList, 0,
    'the collect pass drops page-local inline footnote bodies instead of retaining them for the entire file');
  assert.ok(vm.runInContext('Object.keys(collectedStreamContext.footnotes.refs).length > 0', worker.context),
    'the cross-page footnote label index remains available for the render pass');
}

async function contextBudgetStopsBeforeExcessGrowth() {
  const worker = await createWorker();
  const source = '[one]: https://example.test/one\n\n[two]: https://example.test/two\n';
  worker.messages.length = 0;
  await worker.context.onmessage({ data: {
    type: 'stream-start', mode: 'collect', sourceLength: source.length,
    pageChars: 128, maxCarryChars: 256, contextBudget: { maxEntries: 1 },
    options: { returnContext: false },
  } });
  await worker.context.onmessage({ data: {
    type: 'stream-chunk', id: 0, sourceStart: 0, source,
  } });
  await worker.context.onmessage({ data: { type: 'stream-finish' } });
  assert.equal(worker.messages.at(-1)?.type, 'error');
  assert.equal(worker.messages.at(-1)?.code, 'MARKDOWN_CONTEXT_LIMIT',
    'context growth stops with a recoverable worker error before an unbounded map allocation');
  assert.equal(vm.runInContext('streamState', worker.context), null,
    'the worker drops the partial context after hitting its budget');
}

async function deferredFenceClosers() {
  for (const ending of ['', '\n', 'x\n~~~\n', '~\n~~~\n']) {
    const candidate = '~~'.repeat(1500) + ' \t'.repeat(1800);
    const source = '~~~\nbody\n' + candidate + ending;
    const worker = await createWorker();
    const messages = await sendSource(worker, source, { pageChars: 128, maxCarryChars: 256 },
      'render', {}, { inputChunkChars: 79, onChunk(context) {
        assert.ok(vm.runInContext('(streamState.pages.fence?.lineCandidate.length || 0) <= 256', context));
      } });
    const chunks = messages.filter(message => message.type === 'stream-code');
    const text = chunks.map(page => page.code.text).join('');
    assert.equal(text, 'body\n' + (ending.length > 1 ? candidate + ending.slice(0, 2) : ''));
    let offset = 0;
    for (const page of chunks) {
      assert.equal(page.sourceStart, offset);
      assert.equal(page.code.text, source.slice(page.code.sourceStart, page.code.sourceEnd));
      assert.ok(page.code.text.length <= 128);
      offset = page.sourceEnd;
    }
    assert.equal(offset, source.length);
    assert.equal(chunks.at(-1).code.done, true);
  }
}

async function oversizedFenceStreamsThroughWorker() {
  const worker = await createWorker();
  const opener = '```js\n';
  const code = Array.from({ length: 700 }, (_, index) => `const item${index} = ${index};\n`).join('');
  const closer = '````\n';
  const suffix = '\n# After code\n';
  const source = `# Before code\n\n${opener}${code}${closer}${suffix}`;
  const collect = await sendSource(worker, source, { pageChars: 128, maxCarryChars: 4096 }, 'collect', {},
    { returnContext: false });
  assert.ok(collect.some(({ type }) => type === 'stream-context-ready'),
    'the reference pass skips oversized fenced code and completes');
  const rendered = await sendSource(worker, source, { pageChars: 128, maxCarryChars: 4096 }, 'render', {},
    { reuseContext: true, returnContext: false });
  const chunks = rendered.filter(({ type }) => type === 'stream-code');
  assert.ok(chunks.length > 10, 'the worker relays bounded code chunks to the renderer');
  assert.equal(chunks.map(({ code: part }) => part.text).join(''), code,
    'the worker preserves all fenced source text');
  assert.equal(chunks[0].code.info, 'js');
  assert.equal(chunks[0].code.first, true);
  assert.equal(chunks.at(-1).code.done, true);
  assert.equal(chunks.at(-1).code.terminalNewline, true);
  assert.ok(chunks[0].contextRanges.some(({ kind }) => kind === 'fence-open'),
    'the first oversized-fence message carries its exact opener interval');
  assert.ok(chunks.at(-1).contextRanges.some(({ kind }) => kind === 'fence-close'),
    'the terminal oversized-fence message carries its exact closer interval');
  const pages = rendered.filter(({ type }) => type === 'stream-page');
  assert.ok(pages.some(({ html }) => html.includes('id="after-code"')),
    'the worker resumes ordinary GFM rendering after the oversized fence');
  const ranges = [...chunks, ...pages].sort((a, b) => a.sourceStart - b.sourceStart);
  assert.ok(ranges.every(({ pageDescriptor: descriptor, sourceStart, sourceEnd }) => descriptor
    && descriptor.start === sourceStart && descriptor.end === sourceEnd && descriptor.restartable === false),
  'each source page describes its exact range without claiming it can be independently restarted');
  assert.ok(chunks.every(({ pageDescriptor: descriptor, code: part }) => descriptor.kind === 'fence'
    && descriptor.startsBlock === part.first && descriptor.endsBlock === part.done),
  'fence continuation boundaries remain distinct from complete blocks');
  assert.equal(ranges[0].sourceStart, 0);
  assert.equal(ranges.at(-1).sourceEnd, source.length);
  assert.ok(ranges.every((page, index) => page.sourceEnd >= page.sourceStart
    && (index === 0 || page.sourceStart === ranges[index - 1].sourceEnd)),
  'rendered HTML and raw-code messages cover contiguous source offsets');
}

async function oversizedPlainParagraphStreamsThroughWorker() {
  const worker = await createWorker();
  const source = ('plain wrapped words with unicode 😃 continue without Markdown syntax\n').repeat(90);
  const options = { pageChars: 128, maxCarryChars: 4096 };
  const prepared = await sendSource(worker, source, options, 'collect', {}, {
    returnContext: false, inputChunkChars: 64,
  });
  assert.ok(prepared.some(({ type }) => type === 'stream-context-ready'),
    'the context pass skips raw oversized paragraph chunks');
  const rendered = await sendSource(worker, source, options, 'render', {}, {
    returnContext: false, inputChunkChars: 64,
  });
  const chunks = rendered.filter(({ type }) => type === 'stream-paragraph');
  assert.ok(chunks.length > 10, 'the worker relays the oversized prose as bounded paragraph chunks');
  assert.equal(chunks.map(({ paragraph }) => paragraph.text).join(''), source,
    'the worker preserves exact multiline Unicode prose');
  assert.equal(chunks[0].paragraph.first, true);
  assert.equal(chunks.at(-1).paragraph.done, true);
  assert.ok(chunks.every(({ pageDescriptor: descriptor, paragraph }) => descriptor.kind === 'paragraph'
    && descriptor.startsBlock === paragraph.first && descriptor.endsBlock === paragraph.done
    && descriptor.restartable === false), 'paragraph continuation metadata does not claim a parser restart');
  assert.ok(chunks.every(({ paragraph }) => paragraph.text.length <= options.pageChars),
    'worker paragraph text never exceeds one page');
  assert.ok(chunks.every((chunk, index) => chunk.sourceEnd >= chunk.sourceStart
    && (index === 0 ? chunk.sourceStart === 0 : chunk.sourceStart === chunks[index - 1].sourceEnd)),
  'worker paragraph messages preserve exact contiguous source ranges');
  assert.equal(chunks.at(-1).sourceEnd, source.length);
}

async function storedJsonStreamsAsRawCode() {
  const worker = await createWorker();
  const source = '{"x":"aa😀","n":1}\n' + '{"x":"second"}\n';
  const messages = await sendSource(worker, source, { pageChars: 128 }, 'render', {},
    { plainCode: true, inputChunkChars: 3 });
  const chunks = messages.filter(({ type }) => type === 'stream-code');
  const contentChunks = chunks.filter(({ code }) => code.text.length > 0);
  assert.ok(chunks.every(({ pageDescriptor: descriptor, code, sourceStart, sourceEnd }) =>
    descriptor.kind === 'plain-code' && descriptor.start === sourceStart && descriptor.end === sourceEnd
    && descriptor.startsBlock === code.first && descriptor.endsBlock === code.done && !descriptor.restartable),
  'raw JSON ranges and their terminal message carry the same conservative page contract');
  assert.equal(contentChunks.map(({ code }) => code.text).join(''), source,
    'stored JSON streams as literal code, retaining Markdown punctuation and surrogate pairs split across source ranges');
  assert.equal(contentChunks[0].code.first, true);
  assert.ok(contentChunks.every(({ code }) => code.info === 'json' && !code.done));
  assert.ok(contentChunks.every((chunk, index) => chunk.sourceEnd - chunk.sourceStart === chunk.code.text.length
    && (index === 0 ? chunk.sourceStart === 0 : chunk.sourceStart === contentChunks[index - 1].sourceEnd)),
  'raw code batches have contiguous UTF-16 source mappings');
  assert.equal(chunks.at(-1).code.text, '');
  assert.equal(chunks.at(-1).code.done, true);
  assert.equal(chunks.at(-1).code.terminalNewline, true);
  assert.equal(chunks.at(-1).sourceStart, source.length);
  assert.equal(messages.filter(({ type }) => type === 'stream-page').length, 0,
    'JSON source is never interpreted as Markdown');
  assert.ok(messages.some(({ type }) => type === 'stream-done'));
}

async function gigabyteSizedFenceLinesStayPaged() {
  const worker = await createWorker();
  const fence = '`'.repeat(3);
  const code = String.fromCodePoint(0x1f600).repeat(525_000);
  const source = `${fence}js\n${code}\n${fence}\n\n# After\n`;
  const messages = await sendSource(worker, source,
    { pageChars: 128 * 1024, maxCarryChars: 1024 * 1024 }, 'render', {},
    { returnContext: false, inputChunkChars: 64 * 1024 });
  const chunks = messages.filter(({ type }) => type === 'stream-code');
  assert.ok(chunks.length >= 8, 'a megabyte-scale single code line is emitted in page-sized chunks');
  const emitted = chunks.map(({ code: part }) => part.text).join('');
  assert.equal(emitted.length, code.length + 1, 'the worker preserves the full code length and Markdown terminal newline');
  assert.equal(createHash('sha256').update(emitted).digest('hex'), createHash('sha256').update(`${code}\n`).digest('hex'),
    'UTF-16 surrogate pairs and every code unit survive streaming');
  assert.equal(chunks[0].code.info, 'js');
  assert.equal(chunks.at(-1).code.done, true);
  assert.equal(chunks.at(-1).code.terminalNewline, true);
  assert.ok(messages.some(({ type, html }) => type === 'stream-page' && html.includes('id="after"')),
    'the worker completes the oversized block and parses the following heading');
}

async function unclosedFenceKeepsEndOfFileCode() {
  const worker = await createWorker();
  const source = '```text\n' + 'x'.repeat(5000);
  const messages = await sendSource(worker, source, { pageChars: 128, maxCarryChars: 4096 }, 'render', {},
    { inputChunkChars: 128 });
  const chunks = messages.filter(({ type }) => type === 'stream-code');
  assert.equal(chunks.map(({ code }) => code.text).join(''), 'x'.repeat(5000),
    'an unclosed fence at end of file retains all source as code');
  assert.equal(chunks[0].code.first, true);
  assert.equal(chunks.at(-1).code.done, true);
  assert.equal(chunks.at(-1).code.terminalNewline, false,
    'unclosed code without a final line break remains unterminated');
  assert.equal(chunks.at(-1).sourceEnd, source.length, 'the final code chunk covers EOF');
}

async function contextCollectionWithByteLengthUpperBound() {
  const worker = await createWorker();
  const source = '[Forward][target]\n\n[target]: https://example.test/\n';
  await worker.context.onmessage({ data: { type: 'stream-start', mode: 'collect',
    sourceLength: source.length + 100, sourceLengthUpperBound: true,
    pageChars: 256, maxCarryChars: 1024, options: { returnContext: false } } });
  await worker.context.onmessage({ data: { type: 'stream-chunk', id: 1, sourceStart: 0, source } });
  await worker.context.onmessage({ data: { type: 'stream-finish' } });
  assert.ok(worker.messages.some(({ type }) => type === 'stream-context-ready'),
    'collection completes when normalized source is shorter than its byte-length upper bound');
  const rendered = await sendSource(worker, source, { pageChars: 256, maxCarryChars: 1024 }, 'render', {},
    { reuseContext: true });
  assert.ok(rendered.some(({ type, html }) => type === 'stream-page' && html.includes('href="https://example.test/"')),
    'the collected context resolves forward references during the subsequent render');
  await worker.context.onmessage({ data: { type: 'stream-start', mode: 'render',
    sourceLength: 100, sourceLengthUpperBound: true } });
  assert.equal(worker.messages.at(-1)?.type, 'error', 'render mode still requires an exact source length');
}

async function reconstructionProofUsesOriginalStreamContext() {
  const worker = await createWorker();
  const source = '# Repeated\n\nReference [later][id] and note[^n].\n\n'
    + 'Prose paragraph.\n\n'.repeat(24) + '# Repeated\n\nAnother note[^n].\n\n'
    + '[id]: https://example.test/target\n\n[^n]: Footnote body.\n';
  await sendSource(worker, source, { pageChars: 128 }, 'collect', {}, { returnContext: false });
  const rendered = await sendSource(worker, source, { pageChars: 128 }, 'render', {},
    { reuseContext: true, verifyPageReconstruction: true });
  const pages = rendered.filter(({ type }) => type === 'stream-page');
  assert.ok(pages.length > 3);
  assert.ok(pages.every(({ verificationSource, sourceStart, sourceEnd }) =>
    verificationSource === source.slice(sourceStart, sourceEnd)),
  'each page carries its bounded original source for independent reconstruction');
  assert.equal(streamedRender(rendered, worker), currentRender(worker, source, {}),
    'verification does not mutate document-wide heading or footnote state');
}

async function contextOnlyKeepsPageClassification() {
  const worker = await createWorker();
  const source = '# Heading\n\nPlain `code` and [a link][ref].\n\n'
    + '- [x] Task\n- item\n\n> quote\n\n```js\nvalue\n```\n\n'
    + 'Paragraph\n\n'.repeat(30) + '[ref]: https://example.test/\n\n[^n]: note\n';
  const context = await sendSource(worker, source, { pageChars: 128 }, 'collect');
  const shared = context.find(({ type }) => type === 'stream-context').context;
  const normal = await sendSource(worker, source, { pageChars: 128 }, 'render', shared);
  const indexed = await sendSource(worker, source, { pageChars: 128 }, 'render', shared, { contextOnly: true });
  const normalize = (messages) => messages.filter(({ type }) => ['stream-page', 'stream-context-page',
    'stream-code', 'stream-paragraph', 'stream-source-block'].includes(type)).map((page) => ({
      start: page.sourceStart, end: page.sourceEnd, ranges: page.contextRanges || [], overflow: Boolean(page.contextOverflow),
    }));
  assert.deepEqual(JSON.parse(JSON.stringify(normalize(indexed))), JSON.parse(JSON.stringify(normalize(normal))),
    'context-only streaming retains the same source ranges and classifications as Reader rendering');
  assert.ok(indexed.every(({ type }) => type !== 'stream-page' && type !== 'stream-footer-start'),
    'the background index avoids rendered HTML and the footnote footer');
}

async function indexedReferenceResolutionReadsCandidatePages() {
  const worker = await createWorker();
  const source = '# Jump\n\n' + 'ordinary paragraph\n\n'.repeat(5000)
    + '[Jump][target]\n\n' + 'other paragraph\n\n'.repeat(5000) + '[target]: #custom\n';
  const options = { pageChars: 1024, maxCarryChars: 4096 };
  const collected = await sendSource(worker, source, options, 'collect', {}, { inputChunkChars: 1024 });
  const context = collected.find(message => message.type === 'stream-context').context;
  const ranges = context.candidateRanges;
  assert.ok(Array.isArray(ranges) && ranges.length > 0);
  const readChars = ranges.reduce((total, [start, end]) => total + end - start, 0);
  assert.ok(readChars < source.length / 10, 'resolution rereads only candidate pages in a sparse document');
  worker.messages.length = 0;
  await worker.context.onmessage({ data: { type: 'stream-start', mode: 'resolve', env: context,
    sourceLength: source.length, pageChars: 1024, maxCarryChars: 4096, resolutionRanges: ranges, options: {} } });
  for (const [start, end] of ranges) {
    await worker.context.onmessage({ data: { type: 'stream-resolve-page', id: start, sourceStart: start,
      source: source.slice(start, end) } });
    assert.equal(worker.messages.at(-1).type, 'stream-ack');
  }
  await worker.context.onmessage({ data: { type: 'stream-finish' } });
  const resolved = worker.messages.find(message => message.type === 'stream-context').context;
  const rendered = await sendSource(worker, source, options, 'render', resolved, { inputChunkChars: 1024 });
  assert.equal(streamedRender(rendered, worker), currentRender(worker, source, {}),
    'indexed resolution matches the whole-document parser for a forward heading alias');
}

async function boundedLargeParagraphCanBeReconstructed() {
  const worker = await createWorker();
  const source = 'plain `' + 'x'.repeat(700_000) + '` end\n';
  const rendered = await sendSource(worker, source, { pageChars: 256 * 1024, maxCarryChars: 1024 * 1024 },
    'render', {}, { inputChunkChars: 128 * 1024 });
  const page = rendered.find(message => message.type === 'stream-page');
  assert.ok(page && page.sourceEnd === source.length, 'a complete bounded paragraph keeps one semantic block');
  await worker.context.onmessage({ data: { type: 'page-context-start', id: 'large-context',
    documentId: 'large', revision: 1, references: {} } });
  await worker.context.onmessage({ data: { type: 'reconstruct-page', id: 'large-page', documentId: 'large',
    revision: 1, sourceStart: 0, source, headings: page.headingAssignments || [], footnotes: page.footnoteAssignments || [] } });
  assert.equal(worker.messages.at(-1).type, 'page-reconstructed', worker.messages.at(-1).message);
  assert.equal(worker.messages.at(-1).html, page.html, 'a page larger than 512 KiB can be rebuilt without retaining its HTML');
}

async function renderRecordBackpressure() {
  const { context, messages } = await createWorker();
  const send = data => context.onmessage({ data });
  await send({ type: 'stream-start', mode: 'render', sourceLength: 3,
    options: { plainCode: true, acknowledgeRenderRecords: true } });
  const source = send({ type: 'stream-chunk', id: 0, sourceStart: 0, source: 'abc' });
  const first = messages.at(-1);
  assert.equal(first.type, 'stream-code');
  await send({ type: 'stream-render-ack', id: first.renderRecordId + 1 });
  assert.equal(messages.at(-1), first, 'a stale acknowledgement does not release the source read');
  await send({ type: 'stream-render-ack', id: first.renderRecordId });
  await source;
  assert.equal(messages.at(-1).type, 'stream-ack');

  const finishing = send({ type: 'stream-finish' });
  const last = messages.at(-1);
  assert.equal(last.type, 'stream-code', 'the final code terminator also waits for its consumer');
  assert.equal(last.code.done, true);
  const cancelled = send({ type: 'stream-cancel', id: 17 });
  await Promise.all([finishing, cancelled]);
  assert.equal(messages.at(-1).type, 'stream-cancelled', 'cancel releases the stalled worker without publishing completion');
}

async function longInlineScratchReplay() {
  const runs = Array.from({ length: 1025 }, (_, i) => '`'.repeat(i + 5)).join(' ');
  const source = 'Plain ```` then ``inside ' + runs + ' tail`` ' + '**bold** '.repeat(1100) + 'end\n';
  for (const failure of ['none', 'write', 'read']) {
    const worker = await createWorker();
    const { context } = worker;
    const positions = new Map();
    let writes = 0, reads = 0, clears = 0, disposals = 0;
    context.indexedDB = {};
    context.scratch = {
      async writeBacktickPositions(entries) {
        writes++;
        if (failure === 'write') throw new Error('scratch quota exceeded');
        for (const [width, offset] of entries) positions.set(width, offset);
      },
      async get(keys, store) {
        assert.equal(store, 'backtick-positions');
        reads++;
        if (failure === 'read') throw new Error('scratch unavailable');
        return new Map([...keys].map(key => [key, positions.get(key)]));
      },
      async clearBacktickPositions() { clears++; positions.clear(); },
      async dispose() { disposals++; },
    };
    vm.runInContext('MarkdownReferenceStorage.create = async () => self.scratch', context);
    await context.onmessage({ data: { type: 'configure-reference-storage',
      name: 'markdown-vision-references-' + 'a'.repeat(36) } });
    const messages = await sendSource(worker, source, { pageChars: 4096, maxCarryChars: 8192 },
      'render', {}, { inputChunkChars: 4093 });
    assert.ok(writes > 0, 'distinct widths should spill');
    assert.equal(reads > 0, failure !== 'write');
    assert.equal(clears, 1);
    assert.equal(disposals, 1);
    const ranges = messages.flatMap(message => message.contextRanges || []);
    assert.ok(ranges.every(range => range.kind === 'inline-code'));
    let offset = source.indexOf('``inside');
    for (const range of ranges) {
      assert.equal(range.start, offset, 'code context is contiguous from the matched opener');
      offset = range.end;
    }
    assert.equal(offset, source.indexOf('tail``') + 6, 'code context stops after the closing delimiter');
    // The streamed harness provides source offsets on records, outside the HTML.
    const expected = currentRender(worker, source).replace(/^<p [^>]*>/, '<p>');
    const digest = html => createHash('sha256').update(html).digest('hex');
    assert.equal(digest(streamedRender(messages, worker)), digest(expected),
      'dense span replay must preserve Markdown after scratch operation: ' + failure);
  }
}

async function denseInlineContext() {
  const worker = await createWorker();
  const source = 'Plain ' + '`x` '.repeat(10000) + 'end\n';
  const messages = await sendSource(worker, source, { pageChars: 32768, maxCarryChars: 32768 },
    'render', {}, { inputChunkChars: 4096 });
  const pages = messages.filter(message => message.type === 'stream-paragraph');
  assert.ok(pages.some(page => page.contextOverflow && page.contextRanges.length === 2048));
  assert.ok(pages.every(page => page.contextRanges.length <= 2048));
  assert.equal(pages.at(-1).contextOverflow, false);
}

// Long paragraphs that the offset resolver formats (stream-paragraph) must
// render exactly as the whole-document parser does. Paragraphs it cannot
// prove fall back to the source view, which this test only counts.
async function longInlineUnicodeMatchesWholeParser() {
  let seed = Number(process.env.MV_QA_SEED || 11);
  const next = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 4294967296; };
  const pick = (items) => items[Math.floor(next() * items.length)];
  // Text the resolver should accept, and spans that need a space after.
  const text = ['word', 'café', 'Ünïcödé', '😀', '日本語', '9', '\u00a0', '\u3000', '\u2028', '«', '»'];
  const spans = ['**bold**', '**gras é**', '*em*', '*ñ9*', '`code`', '`co😀de`', '`a  b`'];
  // Constructs it must either resolve exactly or leave to the source view.
  const risky = ['x**y**z', '**😀**', '**«é**', 'é**x**', '**x**é', '**x**\u00a0', '** x**', '*\u00a0x*', '.', 'a.com',
    '<b>', '&amp;', '\\*', '[x]', '_x_', '~~x~~'];
  const containers = ['', '- ', '> ', '> - ', '1. '];
  const outcomes = { formatted: 0, source: 0 };
  for (let round = 0; round < 60; round += 1) {
    const prefix = pick(containers);
    let body = pick(['word ', 'café ', '😀 ', '\u00a0', '**start** ']);
    const riskAt = next() < 0.4 ? Math.floor(next() * 4600) : -1;
    while (body.length < 4600) {
      if (riskAt >= 0 && body.length >= riskAt && !body.includes('\u0001')) { body += pick(risky) + '\u0001'; continue; }
      body += next() < 0.15 ? pick(spans) + ' ' : pick(text) + (next() < 0.6 ? ' ' : '');
    }
    body = body.replace('\u0001', pick(['', ' ']));
    body += pick(['', ' ', '\u00a0', ' **end**', '😀']);
    const source = prefix + body + '\n';
    const worker = await createWorker();
    const options = { pageChars: pick([128, 2048]), maxCarryChars: 4096 };
    const inputChunkChars = pick([17, 61, 127]);
    const collected = await sendSource(worker, source, options, 'collect', {}, { inputChunkChars });
    const context = collected.find(message => message.type === 'stream-context')?.context;
    const resolved = await sendSource(worker, source, options, 'resolve', context, { inputChunkChars });
    const resolvedContext = resolved.find(message => message.type === 'stream-context')?.context;
    const messages = await sendSource(worker, source, options, 'render', resolvedContext, { inputChunkChars });
    if (messages.some(message => message.type === 'stream-source-block')) { outcomes.source += 1; continue; }
    outcomes.formatted += 1;
    // Container markup differs only in source attributes and line breaks.
    const normal = html => html.replace(/ data-md-[a-z-]+="[^"]*"/g, '').replace(/>\n+</g, '><').trim();
    const actual = normal(streamedRender(messages, worker));
    const expected = normal(currentRender(worker, source, {}));
    if (actual !== expected) {
      let at = 0;
      while (actual[at] === expected[at]) at += 1;
      assert.fail(`round ${round} (${JSON.stringify(prefix)}, page ${options.pageChars}, input ${inputChunkChars}) differs at ${at}:\n`
        + `  stream: ${JSON.stringify(actual.slice(Math.max(0, at - 80), at + 80))}\n`
        + `  parser: ${JSON.stringify(expected.slice(Math.max(0, at - 80), at + 80))}`);
    }
  }
  assert.ok(outcomes.formatted >= 10, `the resolver formats long Unicode paragraphs: ${JSON.stringify(outcomes)}`);
  if (process.env.MV_QA_TIMING) console.log(`long inline Unicode: ${JSON.stringify(outcomes)}`);
}

module.exports = { createWorker, sendSource, currentRender, streamedRender };

if (require.main === module) (async () => {
  await longInlineScratchReplay();
  await denseInlineContext();
  await renderRecordBackpressure();
  await pagedWorkerParity();
  await legacyLargeTableBatchRanges();
  await footnoteFooterIsBuiltOnlyAtEnd();
  await footnoteFooterBackpressureAndCancellation();
  await footnoteDefinitionSourceRangesPreserveContainers();
  await footnoteSourceBatchesPreserveReverseReferenceOrder();
  await plainPrintFencesSkipSyntaxHighlighting();
  await footnoteSourceRequestCancellationAndFailure();
  await blockFootnoteBacklinksStayOutsideParagraphs();
  await workerOwnedContextHandoff();
  await collectPassReleasesPageLocalFootnotes();
  await contextBudgetStopsBeforeExcessGrowth();
  await rangeOrderingAndCarryBounds();
  await oversizedFenceStreamsThroughWorker();
  await deferredFenceClosers();
  await oversizedPlainParagraphStreamsThroughWorker();
  await longInlineUnicodeMatchesWholeParser();
  await storedJsonStreamsAsRawCode();
  await gigabyteSizedFenceLinesStayPaged();
  await unclosedFenceKeepsEndOfFileCode();
  await contextCollectionWithByteLengthUpperBound();
  await reconstructionProofUsesOriginalStreamContext();
  await boundedLargeParagraphCanBeReconstructed();
  await contextOnlyKeepsPageClassification();
  await indexedReferenceResolutionReadsCandidatePages();
  console.log('Markdown page worker protocol tests passed.');
})().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
