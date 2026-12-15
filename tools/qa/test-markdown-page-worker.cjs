'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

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
  context.postMessage = message => messages.push(message);
  const filename = path.join(root, 'src/web/large-markdown-worker.js');
  vm.runInContext(fs.readFileSync(filename, 'utf8'), context, { filename });
  return { context, messages };
}

async function sendSource(worker, source, options, mode, env = {}, protocol = {}) {
  const { context, messages } = worker;
  messages.length = 0;
  await context.onmessage({ data: {
    type: 'stream-start', mode, env, sourceLength: source.length,
    ...(protocol.reuseContext ? { reuseContext: true } : {}),
    pageChars: options.pageChars || 180,
    maxCarryChars: options.maxCarryChars || 4096,
    options: { locale: 'en', taskLabel: 'Task', alertLabels: {},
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
  while (nextMessage < messages.length) {
    const message = messages[nextMessage++];
    if (!['stream-footer-start', 'stream-footnote-item', 'stream-footnote-backlinks'].includes(message.type)) continue;
    if (footerAcks >= footerAckLimit) break;
    protocol.onFooterMessage?.(message, footerAcks);
    footerAcks += 1;
    await context.onmessage({ data: { type: 'stream-footer-next' } });
    if (messages.at(-1)?.type === 'error') break;
  }
  return messages.slice();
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
  for (const token of tokens) {
    if (token.level !== 0 || !token.map || token.nesting !== 1 || !token.tag) continue;
    token.attrSet('data-md-start', String(lineOffsets[token.map[0]] ?? 0));
    token.attrSet('data-md-end', String(lineOffsets[token.map[1]] ?? source.length));
  }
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
  return messages.filter(({ type }) => type === 'stream-page').map(({ html }) => html).join('')
    + streamedFooter(messages, worker);
}

async function pagedWorkerParity() {
  const worker = await createWorker();
  const fence = String.fromCharCode(96).repeat(3);
  const source = [
    '# Same', '',
    'Paragraph with a [forward link][later].', '',
    '> [!NOTE]', '> Quote continuation.', '',
    '- [x] first task', '- second item', '',
    '| A | B |', '| --- | --- |', '| one | two |', '| three | four |', '',
    fence + 'js', 'const value = 1;', fence, '',
    '# Same', '',
    'ordinary paragraph', '',
    '[later]: https://example.test/reference', '',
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
  assert.ok(pages.every((page, index) => page.sourceEnd > page.sourceStart
    && (index === 0 || page.sourceStart === pages[index - 1].sourceEnd)), 'worker ranges are contiguous and ordered');
  assert.equal(pages.at(-1).sourceEnd, source.length);
  assert.equal(pages.at(-1).progress, 1);
  assert.equal(streamedRender(rendered, worker), currentRender(worker, source, {}),
    'paged rendering matches the current full parser on headings, references, lists, tables, fences, quotes and GFM alerts');
  assert.ok(pages.some(({ html }) => html.includes('id="same-1"')), 'heading ID collisions remain document-wide');

  const footnotes = 'Text with a footnote[^note].\n\n[^note]: Footnote body.\n\n';
  const footnoteContext = await sendSource(worker, footnotes, { pageChars: 256 }, 'collect');
  const footnotePrepared = footnoteContext.find(({ type }) => type === 'stream-context');
  const footnotePages = await sendSource(worker, footnotes, { pageChars: 256 }, 'render', footnotePrepared.context);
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
  assert.ok(crossRendered.filter(({ type }) => type === 'stream-page').length > 2,
    'references and definitions cross several rendered pages');
  assert.equal(streamedRender(crossRendered, worker), currentRender(worker, crossPageFootnotes, {}),
    'forward, repeated, and inline footnotes preserve document-wide numbering and bodies across pages');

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
    });
  `, worker.context);
  const rendered = await sendSource(worker, source, { pageChars: 256 }, 'render', sharedContext,
    { inputChunkChars: 256 });
  assert.ok(vm.runInContext('inspectedRenderPages', worker.context) > 50);
  assert.equal(vm.runInContext('temporaryFooters', worker.context), 0, 'page parsing never constructs the accumulated footer');
  assert.equal(vm.runInContext('retainedFootnoteTokenTrees', worker.context), 0,
    'page parsing serializes footnote bodies immediately and does not retain their parser token trees');
  assert.ok(vm.runInContext('serializedFootnotePages', worker.context) > 0,
    'the render pass retains serialized note HTML for footer assembly');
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
    return messages.slice(previousCount);
  };
  let emitted = await acknowledge();
  assert.deepEqual(emitted.map(({ type }) => type), ['stream-footnote-item'],
    'the first acknowledgement releases exactly one note item');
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
  const pages = rendered.filter(({ type }) => type === 'stream-page');
  assert.ok(pages.some(({ html }) => html.includes('id="after-code"')),
    'the worker resumes ordinary GFM rendering after the oversized fence');
  const ranges = [...chunks, ...pages].sort((a, b) => a.sourceStart - b.sourceStart);
  assert.equal(ranges[0].sourceStart, 0);
  assert.equal(ranges.at(-1).sourceEnd, source.length);
  assert.ok(ranges.every((page, index) => page.sourceEnd >= page.sourceStart
    && (index === 0 || page.sourceStart === ranges[index - 1].sourceEnd)),
  'rendered HTML and raw-code messages cover contiguous source offsets');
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

(async () => {
  await pagedWorkerParity();
  await footnoteFooterIsBuiltOnlyAtEnd();
  await footnoteFooterBackpressureAndCancellation();
  await blockFootnoteBacklinksStayOutsideParagraphs();
  await workerOwnedContextHandoff();
  await collectPassReleasesPageLocalFootnotes();
  await contextBudgetStopsBeforeExcessGrowth();
  await rangeOrderingAndCarryBounds();
  await oversizedFenceStreamsThroughWorker();
  await gigabyteSizedFenceLinesStayPaged();
  await unclosedFenceKeepsEndOfFileCode();
  console.log('Markdown page worker protocol tests passed.');
})().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
