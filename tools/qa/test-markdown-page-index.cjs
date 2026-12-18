'use strict';

// The context pass can index every page (Reader fast path). An indexed page
// must render, from its source and the collected context, exactly as the
// render pass streams it; any document where that cannot be guaranteed must
// leave index mode and take the render pass.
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
  const messages = await sendSource(worker, source, {}, 'collect', {}, { indexPages: true, returnContext: false });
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
  assert.deepEqual(pages.map(page => [page.sourceStart, page.sourceEnd]),
    rendered.map(page => [page.sourceStart, page.sourceEnd]), 'both passes cut the same pages');
  for (let index = 0; index < pages.length; index += 1) {
    assert.deepEqual(plain(pages[index].headingAssignments), plain(rendered[index].headingAssignments ?? []),
      `page ${index} heading IDs match the render pass: ${JSON.stringify(rendered[index].headingAssignments)}`);
    const html = vm.runInContext('buildReconstructedHtml', worker.context)({
      source: source.slice(pages[index].sourceStart, pages[index].sourceEnd), sourceStart: pages[index].sourceStart,
      headings: pages[index].headingAssignments, footnotes: [], options: renderOptions,
    }, done.references);
    assert.equal(html, rendered[index].html, `page ${index} renders on demand exactly as streamed`);
  }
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
  assert.ok(messages.some(message => message.type === 'stream-context-ready' || message.type === 'stream-context'),
    'the context pass still completes for the render pass');
}

async function ineligibleDocumentsTakeTheRenderPass() {
  await assertAbandoned(`# Notes\n\nText.[^1]\n\n${filler(4)}\n\n[^1]: A note.\n`, 'footnotes');
  await assertAbandoned(`# Notes\n\nInline^[note] footnote.\n\n${filler(4)}\n`, 'footnotes');
  await assertAbandoned(`## Late Alias\n\n${filler(6)}\n\n[Late Alias](#late)\n`, 'heading aliases');
  await assertAbandoned(`## A [label] heading\n\n${filler(6)}\n\n[label]: https://example.test\n`, 'heading references');
  await assertAbandoned(`## Start\n\n${filler(4)}\n\n[jump][target]\n\n[target]: #start\n`, 'local references');
  const fence = '`'.repeat(3);
  const worker = await createWorker();
  const messages = await sendSource(worker, `# Code\n\n${fence}\n${'x'.repeat(5000)}\n${fence}\n`,
    { maxCarryChars: 1024 }, 'collect', {}, { indexPages: true, returnContext: false });
  assert.equal(messages.find(message => message.type === 'stream-index-abandoned')?.reason, 'oversized block');
}

async function headingsWithResolvedLabelsStayIndexed() {
  const { messages } = await indexMessages(`[label]: https://example.test\n\n## A [label] heading\n\n${filler(4)}\n`);
  assert.ok(messages.some(message => message.type === 'stream-indexed'), 'a label defined earlier cannot change');
}

(async () => {
  await indexedPagesRenderLikeTheRenderPass();
  await ineligibleDocumentsTakeTheRenderPass();
  await headingsWithResolvedLabelsStayIndexed();
  console.log('Markdown page index tests passed.');
})().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
