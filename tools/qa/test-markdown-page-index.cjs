'use strict';

// The worker's scan stream indexes every page when a document opens. Pages
// rendered on demand from their source and the scanned context must equal
// what the render pass streams for the whole document; any document where
// that cannot be guaranteed must be reported, so it takes the render pass.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createWorker, sendSource } = require('./test-markdown-page-worker.cjs');

const renderOptions = { locale: 'en', taskLabel: 'Task', alertLabels: {} };
// Records come from separate vm realms; compare their values.
const plain = value => JSON.parse(JSON.stringify(value));

function filler(count) {
  const blocks = [];
  for (let index = 0; index < count; index += 1) {
    blocks.push(`Paragraph ${index} with **bold**, \`code\` and a [link](https://example.test/${index}).`);
  }
  return blocks.join('\n\n');
}

async function indexMessages(source) {
  const worker = await createWorker();
  const messages = await sendSource(worker, source, {}, 'scan');
  return { worker, messages };
}

async function indexedPagesRenderLikeTheRenderPass() {
  const fence = '`'.repeat(3);
  const source = [
    '# Guide', '', '[Custom Title](#chosen-id)', '', '## Custom Title', '',
    'Text with a [forward reference][later].', '',
    '## Repeated', '', filler(6), '', '## Repeated', '',
    '- [ ] Task one', '- [x] Task two', '',
    '| A | B |', '| --- | --- |', '| one | `two` |', '',
    `${fence}js`, 'const value = 1;', fence, '',
    '<div id="raw-anchor">Raw</div>', '',
    '## 3. Numbered section', '', filler(8), '', '## Repeated', '',
    '> [!NOTE]', '> An alert.', '',
    '### Heading with [a link](https://example.test)', '',
    '[later]: https://example.test/later', '',
  ].join('\n');

  const { worker, messages } = await indexMessages(source);
  const done = messages.find(message => message.type === 'stream-indexed');
  assert.ok(done, `the document is indexed: ${JSON.stringify(messages.filter(m => m.type === 'stream-index-abandoned'))}`);
  const pages = messages.filter(message => message.type === 'stream-index-page');
  assert.ok(pages.length > 3, 'the document spans several pages');
  assert.equal(done.pages, pages.length);
  let cursor = 0;
  for (const page of pages) {
    assert.equal(page.sourceStart, cursor, 'indexed pages are contiguous');
    cursor = page.sourceEnd;
  }
  assert.equal(cursor, source.length, 'indexed pages cover the document');
  assert.deepEqual(plain(done.references), { LATER: { href: 'https://example.test/later', title: '' } });

  // The render pass, for comparison.
  const renderWorker = await createWorker();
  const collected = await sendSource(renderWorker, source, {}, 'collect');
  const context = collected.find(message => message.type === 'stream-context').context;
  const rendered = (await sendSource(renderWorker, source, {}, 'render', context))
    .filter(message => message.type === 'stream-page');
  assert.deepEqual(plain(pages.flatMap(page => page.headingAssignments.map(entry => [entry.id, entry.section]))),
    plain(rendered.flatMap(page => (page.headingAssignments ?? []).map(entry => [entry.id, entry.section]))),
    'heading IDs match the render pass');
  const build = vm.runInContext('buildReconstructedHtml', worker.context);
  const html = pages.map(page => build({
    source: source.slice(page.sourceStart, page.sourceEnd), sourceStart: page.sourceStart,
    headings: page.headingAssignments, footnotes: [], options: renderOptions,
  }, done.references)).join('');
  // Source positions differ only where the two passes cut pages differently.
  const withoutPositions = text => text.replace(/ data-source-(?:start|end)="\d+"/g, '');
  assert.equal(withoutPositions(html), withoutPositions(rendered.map(page => page.html).join('')),
    'pages render on demand exactly as the render pass streams them');
  const ids = pages.flatMap(page => page.headingAssignments.map(entry => entry.id));
  assert.ok(ids.includes('chosen-id'), 'an alias defined before its heading is applied');
  assert.ok(ids.includes('repeated') && ids.includes('repeated-1') && ids.includes('repeated-2'));
  assert.ok(pages.some(page => page.anchors.includes('raw-anchor')), 'raw HTML anchors are indexed');
  assert.ok(pages.some(page => page.anchors.includes('section-3')), 'section anchors are indexed');
  const first = pages[0];
  assert.deepEqual(plain(first.accessibility), { headingTag: 'h1', headingId: 'guide', label: 'Guide' });
}

async function assertAbandoned(source, reason) {
  const { messages } = await indexMessages(source);
  const abandoned = messages.find(message => message.type === 'stream-index-abandoned');
  assert.equal(abandoned?.reason, reason, `index mode stops: ${reason}`);
  assert.ok(!messages.some(message => message.type === 'stream-indexed'), 'the document is not reported indexed');
  assert.ok(messages.some(message => message.type === 'stream-scan-abandoned'),
    'the scan finishes without context, so the render pass collects its own');
}

// Drives the footer pass that follows an indexed scan, as the Reader's
// session does: it reads definition sources and grants one message at a time.
async function scanFooter(worker, source) {
  const { context, messages } = worker;
  messages.length = 0;
  await context.onmessage({ data: { type: 'stream-start', mode: 'footer', sourceLength: source.length,
    pageChars: 180, env: {}, options: renderOptions } });
  let next = 0;
  for (let turn = 0; turn < 10000 && !messages.some((message) => message.type === 'stream-done'); turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
    while (next < messages.length) {
      const message = messages[next++];
      if (message.type === 'error') throw new Error(message.message);
      if (message.type === 'stream-footnote-source-request') {
        const sources = message.ranges.map((range) => source.slice(range.sourceStart, range.sourceEnd));
        await context.onmessage({ data: { type: 'stream-footnote-source', id: message.id, sources } });
      } else if (['stream-footer-start', 'stream-footnote-item', 'stream-footnote-backlinks'].includes(message.type)) {
        await context.onmessage({ data: { type: 'stream-footer-next' } });
      }
    }
  }
  assert.ok(messages.some((message) => message.type === 'stream-done'), 'the footer pass completes');
  // The Reader puts each note's backlinks inside its last paragraph.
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

async function footnotedDocumentsAreIndexed() {
  const source = [
    '# Notes', '', `First[^a] and an inline note^[with *emphasis*] here. ${filler(1)}`, '',
    filler(5), '', 'Again[^a], then [^b] and [^missing].', '',
    '> Quoted reference[^q].', '',
    '[^a]: The first note.', '', '    It has a second paragraph with [a link](https://example.test).', '',
    '[^b]: Refers back to [^a].', '', '[^q]: A quoted note.', '', '[^unused]: Never referenced.', '',
  ].join('\n');
  const worker = await createWorker();
  const messages = await sendSource(worker, source, {}, 'scan');
  const done = messages.find((message) => message.type === 'stream-indexed');
  assert.ok(done, `the footnoted document is indexed: ${JSON.stringify(messages.find((m) => m.type === 'stream-index-abandoned'))}`);
  assert.equal(done.footnoteCount, 4, 'four notes are shown: a, the inline note, b and q');
  const pages = messages.filter((message) => message.type === 'stream-index-page');
  const resolve = vm.runInContext('self.MarkdownVisionScanIndex.resolveFootnoteAssignments', worker.context);
  const build = vm.runInContext('buildReconstructedHtml', worker.context);
  const pagesHtml = pages.map((page) => build({
    source: source.slice(page.sourceStart, page.sourceEnd), sourceStart: page.sourceStart,
    headings: page.headingAssignments, footnotes: resolve(page.footnoteAssignments, done.footnoteIds),
    options: renderOptions,
  }, done.references)).join('');
  const footer = await scanFooter(worker, source);

  // The whole document rendered in one parse, for comparison.
  const whole = vm.runInContext(`(() => {
    const env = {};
    const tokens = parser.parse(${JSON.stringify(source)}, env);
    decorateMarkdown(tokens, ${JSON.stringify(source)}.split('\\n'), 'en', 'Task', {});
    return parser.renderer.render(tokens, parser.options, env);
  })()`, worker.context);
  const strip = (text) => text.replace(/ data-md-(?:start|end|literal-start)="\d+"/g, '');
  assert.equal(strip(pagesHtml + footer), strip(whole), 'indexed pages and footer render as the whole document');
}

async function ineligibleDocumentsTakeTheRenderPass() {
  await assertAbandoned(`# Notes\n\nNested^[outer ^[inner]] note.\n\n${filler(4)}\n`, 'footnotes');
  await assertAbandoned(`# Notes\n\nText[^a].\n\n${filler(4)}\n\n[^a]: Refers to [^a].\n`, 'footnotes');
  await assertAbandoned(`## Late Alias\n\n${filler(6)}\n\n[Late Alias](#late)\n`, 'heading aliases');
  await assertAbandoned(`## A [label] heading\n\n${filler(6)}\n\n[label]: https://example.test\n`, 'heading references');
  await assertAbandoned(`## Start\n\n${filler(4)}\n\n[jump][target]\n\n[target]: #start\n`, 'local references');
  const fence = '`'.repeat(3);
  const worker = await createWorker();
  const messages = await sendSource(worker, `# Code\n\n${fence}\n${'x'.repeat(5000)}\n${fence}\n`,
    { maxCarryChars: 1024 }, 'scan');
  assert.equal(messages.find(message => message.type === 'stream-index-abandoned')?.reason, 'oversized block');
}

async function headingsWithResolvedLabelsStayIndexed() {
  const { messages } = await indexMessages(`[label]: https://example.test\n\n## A [label] heading\n\n${filler(4)}\n`);
  assert.ok(messages.some(message => message.type === 'stream-indexed'), 'a label defined earlier cannot change');
}

(async () => {
  await indexedPagesRenderLikeTheRenderPass();
  await footnotedDocumentsAreIndexed();
  await ineligibleDocumentsTakeTheRenderPass();
  await headingsWithResolvedLabelsStayIndexed();
  console.log('Markdown page index tests passed.');
})().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
