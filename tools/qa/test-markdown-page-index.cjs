'use strict';

// The worker's scan stream indexes every page when a document opens. Pages
// rendered on demand from their source and the scanned context must equal
// what the whole document renders as, whatever it contains.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { scanDocument, renderPages, footerMessages, renderFooter: scanFooter, renderScanned, renderWhole, withoutPositions, plain, renderOptions }
  = require('./markdown-worker.cjs');

function filler(count) {
  const blocks = [];
  for (let index = 0; index < count; index += 1) {
    blocks.push(`Paragraph ${index} with **bold**, \`code\` and a [link](https://example.test/${index}).`);
  }
  return blocks.join('\n\n');
}

async function pagesRenderAsTheWholeDocument() {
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

  const { done, pages, html, worker } = await renderScanned(source);
  assert.ok(pages.length > 3, 'the document spans several pages');
  assert.deepEqual(plain(done.references), { LATER: { href: 'https://example.test/later', title: '' } });
  assert.equal(withoutPositions(html), withoutPositions(renderWhole(worker, source)));
  const ids = pages.flatMap(page => page.headingAssignments.map(entry => entry.id));
  assert.ok(ids.includes('chosen-id'), 'an alias defined before its heading is applied');
  assert.ok(ids.includes('repeated') && ids.includes('repeated-1') && ids.includes('repeated-2'));
  assert.ok(pages.some(page => page.anchors.includes('raw-anchor')), 'raw HTML anchors are indexed');
  assert.ok(pages.some(page => page.anchors.includes('section-3')), 'section anchors are indexed');
  const first = pages[0];
  assert.deepEqual(plain(first.accessibility), { headingTag: 'h1', headingId: 'guide', label: 'Guide' });
}

async function footnotedDocumentsAreIndexed() {
  const source = [
    '# Notes', '', `First[^a] and an inline note^[with *emphasis*] here. ${filler(1)}`, '',
    filler(5), '', 'Again[^a], then [^b] and [^missing].', '',
    '> Quoted reference[^q].', '',
    '[^a]: The first note.', '', '    It has a second paragraph with [a link](https://example.test).', '',
    '[^b]: Refers back to [^a].', '', '[^q]: A quoted note.', '', '[^unused]: Never referenced.', '',
  ].join('\n');
  const { done, html, worker } = await renderScanned(source);
  assert.equal(done.footnoteCount, 4, 'four notes are shown: a, the inline note, b and q');
  assert.equal(withoutPositions(html), withoutPositions(renderWhole(worker, source)));
}

// Notes inside quotes and lists, notes that end in a list, and notes
// referenced in the opposite order to their definitions.
async function footersRenderAsTheWholeDocument() {
  const containers = [
    'Forward [^top] and [^quoted] and [^listed] and [^nested-list] and [^quoted-list], repeat [^quoted].', '',
    '[^top]: Top **body**.', '    Top continuation.', '',
    '> [^quoted]: Quote *body*.', '>     Quote continuation.', '',
    '- [^listed]: List `body`.', '  List continuation.', '',
    '- Outer item.', '  - Inner item references [^nested-list].', '    [^nested-list]: Nested **list body**.',
    '      Nested list continuation.', '',
    '> - Quoted outer item.', '>   - Quoted inner item references [^quoted-list].',
    '>     [^quoted-list]: Quoted nested *list body*.', '>       Quoted nested continuation.', '',
    '[^nested]: A note with an ^[inline note] in it.', '', 'Reference [^nested].', '', 'And ^[inline **note**].', '',
  ].join('\n');
  const block = 'Reference [^block].\n\n[^block]: An introduction.\n\n    - First.\n    - Last.\n';
  const labels = Array.from({ length: 65 }, (_, index) => `n${index}`);
  const reversed = [labels.slice().reverse().map((label) => `[^${label}]`).join(' '), '',
    ...labels.flatMap((label) => [`[^${label}]: Body of ${label}.`, ''])].join('\n');
  for (const source of [containers, block, reversed]) {
    for (const pageChars of [64, 1024]) {
      const { worker, html } = await renderScanned(source, { pageChars });
      assert.equal(withoutPositions(html), withoutPositions(renderWhole(worker, source)));
    }
  }
  // Note sources are read in batches; many backlinks come in several messages.
  const { worker } = scanDocument(reversed);
  const requests = (await footerMessages(worker, reversed)).filter(({ type }) => type === 'stream-footnote-source-request');
  assert.deepEqual(requests.map(({ ranges }) => ranges.length), [16, 16, 16, 16, 1]);
  const shared = 'Again[^shared].\n\n'.repeat(300) + '[^shared]: One note.\n';
  const scanned = scanDocument(shared);
  const messages = await footerMessages(scanned.worker, shared);
  assert.deepEqual(messages.filter(({ type }) => type === 'stream-footnote-backlinks')
    .map(({ html }) => html.match(/class="footnote-backref"/g).length), [128, 128, 44]);
  const progress = messages.filter((message) => 'progress' in message).map((message) => message.progress);
  assert.ok(progress.every((value, index) => value >= (progress[index - 1] ?? 0) && value <= 1), 'progress only grows');
  // A read that fails ends the footer with its error, and the worker is free.
  const failing = scanDocument(shared);
  await assert.rejects(footerMessages(failing.worker, shared, { readSource() { throw new Error('the file is gone'); } }), /the file is gone/);
  assert.equal(vm.runInContext('streamState === null && pendingFootnoteSourceRequests.size === 0', failing.worker.context), true);
}

// Print leaves out the colouring of code, nothing else.
async function printedCodeIsPlain() {
  const source = 'Before.\n\n```js\nconst answer = 42 < 43;\n```\n\nAfter.\n';
  const { worker, pages, done } = scanDocument(source);
  const reader = renderPages(worker, source, pages, done).join('');
  const print = renderPages(worker, source, pages, done, { ...renderOptions, plainCodeFences: true }).join('');
  const code = (html) => /<code\b[^>]*>([\s\S]*?)<\/code>/.exec(html)[1].replace(/<[^>]+>/g, '');
  assert.match(reader, /syntax-/);
  assert.doesNotMatch(print, /syntax-code|<span\b/);
  assert.match(print, /data-code-info="js"/);
  assert.match(print, /data-code-terminal-newline="true"/);
  assert.equal(code(print), code(reader));
}

// Documents that a single pass cannot number or link: what they depend on
// comes later, or their notes hold headings, aliases or other notes.
async function laterFactsAreIndexed() {
  for (const [source, scans] of [
    [`# Notes\n\nText[^a].\n\n${filler(4)}\n\n[^a]: Refers to [^a].\n`, 1],
    [`# Notes\n\nText[^a].\n\n${filler(4)}\n\n[^a]: Text\n\n    ## Notes\n\n    [Start](#begin)\n\n## Start\n`, 2],
    [`## Late Alias\n\n${filler(6)}\n\n[Late Alias](#late)\n`, 2],
    [`## A [label] heading\n\n${filler(6)}\n\n[label]: https://example.test\n`, 2],
    [`## Start\n\n${filler(4)}\n\n[jump][target]\n\n[target]: #start\n`, 2],
  ]) {
    const scanned = scanDocument(source);
    assert.ok(scanned.scans >= 1 && scanned.scans <= scans + 1, `${scanned.scans} scans of ${JSON.stringify(source.slice(0, 40))}`);
    const html = renderPages(scanned.worker, source, scanned.pages, scanned.done).join('')
      + (scanned.done.footnoteCount ? await scanFooter(scanned.worker, source) : '');
    assert.equal(withoutPositions(html), withoutPositions(renderWhole(scanned.worker, source)), 'renders as the whole document');
  }
}

// markdown-it numbers a note inside an inline note wrongly; the index does not.
async function nestedInlineNotesAreNumbered() {
  const source = `# Notes\n\nNested^[outer ^[inner]] note.\n\n${filler(4)}\n`;
  const { worker, done } = scanDocument(source);
  assert.equal(done.footnoteCount, 2);
  const footer = await scanFooter(worker, source);
  assert.ok(footer.includes('outer <sup class="footnote-ref"><a href="#fn2" id="fnref2">[2]</a></sup>'));
  assert.ok(footer.includes('<li id="fn2" class="footnote-item"><p>inner '));
}

// A block longer than a page is several pages, each a piece that the Reader
// renders by itself.
async function longBlocksAreIndexedInParts() {
  const fence = '`'.repeat(3);
  const code = Array.from({ length: 900 }, (_, index) => `  const value${index} = "<${index}>";`).join('\n');
  const items = Array.from({ length: 400 }, (_, index) => `${index + 1}. Item ${index} with **bold** text`).join('\n');
  const rows = Array.from({ length: 400 }, (_, index) => `| ${index} | \`cell ${index}\` |`).join('\n');
  const source = `# Long\n\n${fence}js\n${code}\n${fence}\n\n## After\n\n${items}\n\n| A | B |\n| --: | --- |\n${rows}\n\nEnd.\n`;
  const { worker, pages, done } = scanDocument(source);
  const html = renderPages(worker, source, pages, done);
  const of = (kind) => pages.map((page, index) => ({ page, html: html[index] })).filter(({ page }) => page.part?.kind === kind);
  const codeParts = of('code');
  assert.ok(codeParts.length > 3 && codeParts[0].page.part.first && codeParts.at(-1).page.part.done);
  const unescape = (text) => text.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  assert.equal(codeParts.map(({ html: part }) => unescape(part)).join(''), code + '\n', 'the pieces hold the whole code');
  for (const { page, html: part } of codeParts) {
    const start = page.sourceStart + page.part.bodyOffset;
    assert.equal(unescape(part), source.slice(start, start + page.part.bodyLength), 'each piece knows its source');
  }
  const listParts = of('list');
  assert.ok(listParts.length > 1);
  assert.equal(listParts.map(({ html: part }) => part.match(/<li/g).length).reduce((sum, count) => sum + count), 400);
  let number = 1;
  for (const { html: part } of listParts) {
    assert.equal(Number(/<ol start="(\d+)"/.exec(part)?.[1] || 1), number, 'the numbering goes on');
    number += part.match(/<li/g).length;
  }
  const tableParts = of('table');
  assert.ok(tableParts.length > 1);
  assert.equal(tableParts.filter(({ html: part }) => part.includes('<thead')).length, 1, 'the header is shown once');
  assert.ok(tableParts.every(({ html: part }) => part.includes('text-align:right')), 'every piece has the alignment');
  assert.ok(html.at(-1).includes('<p') && html.at(-1).includes('End.'));
  // Find reads a piece as it reads any page.
  const { htmlSearchText } = vm.runInContext('self.MarkdownVisionRenderedSearch', worker.context);
  assert.equal(htmlSearchText(codeParts[1].html).text, unescape(codeParts[1].html), 'code pieces can be searched');
}

// JSON is one block of code, whatever is in it.
async function plainCodeIsIndexed() {
  for (const count of [3, 2000]) {
    const source = '{\n' + Array.from({ length: count }, (_, index) => `  "key ${index}": "# not a heading <b> [x]"`).join(',\n') + '\n}\n';
    const { worker, pages, done } = scanDocument(source, { plainCode: 'json' });
    assert.deepEqual(plain(done.references), {});
    assert.ok(pages.every((page) => page.part.kind === 'code' && !page.headingAssignments.length));
    const html = renderPages(worker, source, pages, done);
    assert.equal(pages.length === 1, count === 3);
    if (count === 3) assert.match(html[0], /^<pre data-code-info="json"[^>]*><code class="syntax-code">/, 'a short one is highlighted');
    else assert.ok(html.every((page) => page.startsWith('<pre class="large-code-fragment" data-code-info="json"')));
  }
}

async function headingsWithEarlierLabelsTakeOneScan() {
  assert.equal(scanDocument(`[label]: https://example.test\n\n## A [label] heading\n\n${filler(4)}\n`).scans, 1,
    'a label defined earlier cannot change');
}

(async () => {
  await pagesRenderAsTheWholeDocument();
  await footnotedDocumentsAreIndexed();
  await footersRenderAsTheWholeDocument();
  await printedCodeIsPlain();
  await laterFactsAreIndexed();
  await nestedInlineNotesAreNumbered();
  await longBlocksAreIndexedInParts();
  await plainCodeIsIndexed();
  await headingsWithEarlierLabelsTakeOneScan();
  console.log('Markdown page index tests passed.');
})().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
