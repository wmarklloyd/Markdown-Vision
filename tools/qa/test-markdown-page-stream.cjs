'use strict';

const assert = require('node:assert/strict');
const { MarkdownPageStream, OversizedMarkdownBlockError, MarkdownContextBudget,
  MarkdownContextBudgetExceededError } = require('../../src/web/markdown-page-stream.js');
const MarkdownIt = require('../../src/web/vendor/markdown-it.js');
const footnote = require('../../src/web/vendor/markdown-it-footnote.js');
require('../../src/web/code-highlighting.js');
require('../../src/web/markdown-rendering.js');
const rendering = globalThis.markdownVisionRendering;

function parser() {
  const md = new MarkdownIt({ html: true, linkify: true, maxNesting: 100 }).use(footnote);
  rendering.configureGfmLinks(md);
  md.renderer.rules.fence = rendering.renderFence;
  return md;
}

function boundedContextBudget() {
  const budget = new MarkdownContextBudget({ maxEntries: 2, maxCharacters: 64 });
  const references = budget.wrap();
  references.A = { href: 'https://example.test/a', title: '' };
  references.B = { href: 'https://example.test/b', title: '' };
  assert.equal(budget.entries, 2);
  assert.ok(budget.characters <= 64);
  references.B = { href: '#b', title: 'local' };
  assert.equal(budget.entries, 2, 'updating a known context key does not spend another entry');
  delete references.A;
  assert.equal(budget.entries, 1, 'deleting context metadata releases its budget');
  assert.throws(() => { references.C = 'x'.repeat(64); }, MarkdownContextBudgetExceededError,
    'the context map stops before exceeding its configured character budget');
  assert.equal(Object.hasOwn(references, 'C'), false, 'a rejected context entry is not retained');
}

function stream(source, pageChars, maxCarryChars, inputChunkChars) {
  const md = parser();
  const pages = [];
  const sourceStream = new MarkdownPageStream({ parser: md, pageChars, maxCarryChars });
  for (let offset = 0; offset < source.length; offset += inputChunkChars) {
    pages.push(...sourceStream.append(source.slice(offset, offset + inputChunkChars)));
  }
  pages.push(...sourceStream.append('', { final: true }));
  return { md, pages };
}

function renderPages(md, pages, env = {}) {
  return pages.map(({ source }) => md.render(source, env)).join('');
}

function blockContextsSurviveTinyInputPages() {
  const fence = String.fromCharCode(96).repeat(3);
  const source = [
    'First paragraph spans\ninput pages.',
    '',
    '# Heading',
    '',
    '> A quote with a\n> lazy continuation.',
    '',
    '- tight item one\n- tight item two',
    '',
    'A loose list:',
    '',
    '- loose item one\n\n- loose item two',
    '',
    '| Key | Value |\n| --- | --- |\n| one | two |\n| three | four |',
    '',
    fence + 'js\nconst value = 1;\n\nconsole.log(value);\n' + fence,
    '',
    '<div>\nRaw HTML can contain\nblank-looking paragraphs.\n</div>',
    '',
    'Final paragraph.',
    '',
  ].join('\n');
  const { md, pages } = stream(source, 180, 4096, 3);
  assert.ok(pages.length > 2, 'the stream emits bounded pages despite three-character input chunks');
  assert.ok(pages.every(({ source: page }) => page.length <= 180));
  assert.equal(pages.map(({ source: page }) => page).join(''), source);
  const whole = md.render(source, {});
  assert.equal(renderPages(md, pages), whole, 'page HTML matches the complete parser for block containers');

  const joined = pages.map(({ source: page }) => page).join('');
  const listPage = pages.find(({ source: page }) => page.includes('tight item one'));
  assert.ok(listPage?.source.includes('tight item two'), 'a list remains intact across input-page edges');
  assert.ok(joined.includes(fence + 'js'), 'the complete fenced block is retained in its page');
  assert.ok(joined.includes('| three | four |'), 'the complete table remains in the page stream');
}

function referencesNeedDocumentContext() {
  const source = '[Forward][later]\n\n' + 'ordinary text\n\n'.repeat(12)
    + '[later]: https://example.test/path\n\n';
  const { md, pages } = stream(source, 96, 2048, 5);
  const completeEnv = {};
  md.parse(source, completeEnv);
  const referenceEnv = { references: completeEnv.references };
  const streamed = renderPages(md, pages, referenceEnv);
  assert.equal(streamed, md.render(source, {}), 'a reference prepass resolves definitions that appear later');
  assert.notEqual(md.render(pages[0].source, {}), md.render(pages[0].source, referenceEnv),
    'rendering an earlier page without the document reference map changes its result');
}

function footnotesNeedDocumentContext() {
  const source = 'A note[^one].\n\n[^one]: Footnote body.\n\n';
  const { md, pages } = stream(source, 256, 1024, 1);
  assert.equal(pages.length, 1, 'the small footnote document stays in one page across one-character inputs');
  assert.equal(renderPages(md, pages), md.render(source, {}));
}

function oversizedBlockStaysBounded() {
  const inlineCode = 'plain `'+ 'x'.repeat(300) + '` end';
  const codeResult = stream(inlineCode, 64, 1024, 17);
  assert.equal(renderPages(codeResult.md, codeResult.pages), codeResult.md.render(inlineCode),
    'inline code within the bounded carry buffer keeps its complete Markdown meaning');
  const lateCode = 'plain '.repeat(40) + '`' + 'x'.repeat(300) + '` end';
  const lateResult = stream(lateCode, 64, 1024, 17);
  assert.equal(renderPages(lateResult.md, lateResult.pages), lateResult.md.render(lateCode),
    'a delimiter arriving after earlier input chunks is resolved before the paragraph is emitted');
  assert.throws(() => new MarkdownPageStream({ parser: parser(), pageChars: 512 * 1024,
    maxCarryChars: 1024 * 1024 }), RangeError, 'callers cannot raise the source page bound');
  const fence = String.fromCharCode(96).repeat(3);
  const fixtures = [
    ['paragraph with inline formatting', 'x'.repeat(600) + ' **bold**'],
    ['single list item', '- ' + 'item '.repeat(400)],
    ['single table row', '| cell |\n| --- |\n| ' + 'cell '.repeat(400) + '|'],
    ['reference definition', '[long]: https://example.test/' + 'x'.repeat(1000)],
    ['footnote', '[^note]: ' + 'x'.repeat(1000)],
  ];
  for (const [kind, block] of fixtures) {
    const source = block + '\n\n# Following block\n\nIt remains parseable.';
    const sourceStream = new MarkdownPageStream({ parser: parser(), pageChars: 128, maxCarryChars: 256 });
    const pages = [];
    for (let offset = 0; offset < source.length; offset += 32) {
      pages.push(...sourceStream.append(source.slice(offset, offset + 32)));
      assert.ok(sourceStream.buffer.length <= 288, `${kind}: carry plus one bounded input page stays below the limit`);
    }
    pages.push(...sourceStream.append('', { final: true }));
    const text = pages.map((page) => page.sourceBlock?.text ?? page.paragraph?.text ?? page.source ?? '').join('');
    assert.equal(text, source, `${kind}: exact content is preserved through fallback and following Markdown`);
    const fallback = pages.filter((page) => page.sourceBlock);
    assert.ok(fallback.length > 0, `${kind}: the indivisible block uses bounded source rendering`);
    assert.ok(fallback.every((page) => page.sourceBlock.text.length <= 128), `${kind}: fallback chunks honor the page bound`);
    assert.equal(fallback[0].sourceBlock.first, true, `${kind}: first fallback chunk is identified`);
    assert.equal(fallback.at(-1).sourceBlock.done, true, `${kind}: the final fallback chunk closes the source block`);
    assert.ok(pages.some((page) => page.source?.includes('# Following block')),
      `${kind}: ordinary parsing resumes after the oversized block`);
    const ranges = pages.map(({ start, end }) => ({ start, end }));
    assert.equal(ranges[0].start, 0, `${kind}: source offsets begin at zero`);
    assert.equal(ranges.at(-1).end, source.length, `${kind}: source offsets end at the document boundary`);
    assert.ok(ranges.every(({ start, end }, index) => end >= start
      && (index === 0 || start === ranges[index - 1].end)), `${kind}: source offsets remain contiguous`);
  }
  const plain = ('plain words with unicode 😃 remain literal across page edges. ').repeat(90);
  const plainStream = new MarkdownPageStream({ parser: parser(), pageChars: 128, maxCarryChars: 256 });
  const plainPages = [];
  for (let offset = 0; offset < plain.length; offset += 32) {
    plainPages.push(...plainStream.append(plain.slice(offset, offset + 32)));
    assert.ok(plainStream.buffer.length <= 288, 'plain paragraph buffering stays bounded');
  }
  plainPages.push(...plainStream.append('', { final: true }));
  const plainChunks = plainPages.filter(({ paragraph }) => paragraph);
  assert.ok(plainChunks.length > 10, 'a safe oversized paragraph is emitted in bounded chunks');
  assert.equal(plainChunks.map(({ paragraph }) => paragraph.text).join(''), plain,
    'streamed plain text remains byte-for-code-unit identical, including Unicode');
  assert.ok(plainChunks.every(({ paragraph }) => paragraph.text.length <= 128),
    'plain paragraph chunks respect the configured page bound');
  assert.equal(plainChunks[0].paragraph.first, true);
  assert.equal(plainChunks.at(-1).paragraph.done, true);
  const plainRanges = plainChunks.map(({ start, end }) => ({ start, end }));
  assert.equal(plainRanges[0].start, 0);
  assert.equal(plainRanges.at(-1).end, plain.length);
  assert.ok(plainRanges.every(({ start, end }, index) => end >= start
    && (index === 0 || start === plainRanges[index - 1].end)),
  'plain paragraph chunks expose contiguous document-wide UTF-16 source offsets');

  const surrogateBoundary = 'a'.repeat(127) + String.fromCodePoint(0x1f603) + ' visible words '.repeat(30);
  const surrogateStream = new MarkdownPageStream({ parser: parser(), pageChars: 128, maxCarryChars: 256 });
  const surrogatePages = [];
  for (let offset = 0; offset < surrogateBoundary.length; offset += 128) {
    surrogatePages.push(...surrogateStream.append(surrogateBoundary.slice(offset, offset + 128)));
  }
  surrogatePages.push(...surrogateStream.append('', { final: true }));
  assert.equal(surrogatePages.map(({ paragraph }) => paragraph.text).join(''), surrogateBoundary,
    'a surrogate pair split between native source ranges remains intact in the emitted chunks');
  assert.equal(surrogatePages[0].paragraph.text.length, 127,
    'the page boundary moves before a high surrogate when the matching low surrogate arrives in the next range');

  const multiline = ('first wrapped line continues in ordinary prose\nsecond wrapped line stays in the same paragraph ').repeat(24);
  const multilineStream = new MarkdownPageStream({ parser: parser(), pageChars: 128, maxCarryChars: 256 });
  const multilinePages = [];
  for (let offset = 0; offset < multiline.length; offset += 31) {
    multilinePages.push(...multilineStream.append(multiline.slice(offset, offset + 31)));
  }
  multilinePages.push(...multilineStream.append('', { final: true }));
  assert.equal(multilinePages.map(({ paragraph, source: page }) => paragraph?.text ?? page ?? '').join(''), multiline,
    'ordinary source line wraps remain a single streamed prose block with exact text');

  const headingBoundary = 'ordinary words '.repeat(40) + '\n# Following heading\n\nAfter the heading.';
  const headingStream = new MarkdownPageStream({ parser: parser(), pageChars: 128, maxCarryChars: 256 });
  const headingPages = [];
  for (let offset = 0; offset < headingBoundary.length; offset += 29) {
    headingPages.push(...headingStream.append(headingBoundary.slice(offset, offset + 29)));
  }
  headingPages.push(...headingStream.append('', { final: true }));
  assert.equal(headingPages.map(({ paragraph, source: page }) => paragraph?.text ?? page ?? '').join(''), headingBoundary,
    'a following block begins after the streamed paragraph without losing source offsets');
  assert.ok(headingPages.some(({ source: page }) => page?.startsWith('# Following heading')),
    'the next Markdown block remains on the ordinary parser path');

  const sourceStream = new MarkdownPageStream({ parser: parser(), pageChars: 128, maxCarryChars: 256 });
  assert.throws(() => sourceStream.append('x'.repeat(257)), OversizedMarkdownBlockError,
    'a single oversized source range is rejected before it is retained');
}

function oversizedTopLevelFencesStreamAsCode() {
  const opener = '  ~~~~javascript example\n';
  const body = Array.from({ length: 900 }, (_, index) => `const value${index} = ${index};\n`).join('')
    + '~~~\n    ~~~~\n';
  const closer = '  ~~~~~\t\n';
  const suffix = '\nAfter the fence.\n';
  const source = `Before the fence.\n\n${opener}${body}${closer}${suffix}`;
  const sourceStream = new MarkdownPageStream({ parser: parser(), pageChars: 128, maxCarryChars: 256 });
  const pages = [];
  for (let offset = 0; offset < source.length; offset += 31) {
    pages.push(...sourceStream.append(source.slice(offset, offset + 31)));
    assert.ok(sourceStream.buffer.length <= 287, 'normal parser carry stays bounded during fence detection');
    assert.ok((sourceStream.fence?.code.length || 0) <= 159, 'code carry stays within one page plus one input range');
  }
  pages.push(...sourceStream.append('', { final: true }));
  const codePages = pages.filter(({ type }) => type === 'fence-code');
  assert.ok(codePages.length > 10, 'the oversized fence is emitted in multiple bounded code chunks');
  assert.equal(codePages.map(({ code }) => code.text).join(''), body,
    'the fence opener and closer are excluded while the exact code body is retained');
  assert.equal(codePages[0].code.info, 'javascript');
  assert.equal(codePages[0].code.first, true);
  assert.equal(codePages.at(-1).code.done, true);
  assert.equal(codePages.at(-1).code.terminalNewline, true);
  assert.ok(codePages.map(({ code }) => code.text).join('').endsWith('~~~\n    ~~~~\n'),
    'short markers and four-space indented fences remain literal code');
  assert.ok(codePages.every(({ code }) => code.text.length <= 128), 'emitted source text obeys the page bound');
  assert.equal(codePages[0].start, source.indexOf(opener), 'the first code range includes its opening fence in source offsets');
  assert.equal(codePages.at(-1).end, source.indexOf(suffix), 'the final code range includes the closing fence');
  let codeSourceOffset = source.indexOf(opener) + opener.length;
  for (const page of codePages) {
    assert.equal(page.code.sourceStart, codeSourceOffset,
      'streamed code chunks expose their exact document-wide UTF-16 source start');
    assert.equal(page.code.sourceEnd, codeSourceOffset + page.code.text.length,
      'streamed code chunks exclude fence markers from their text source range');
    codeSourceOffset = page.code.sourceEnd;
  }
  assert.equal(codeSourceOffset, source.indexOf(closer), 'code chunk ranges end immediately before the closing fence');
  const ranges = pages.map(({ start, end }) => ({ start, end }));
  assert.equal(ranges[0].start, 0);
  assert.equal(ranges.at(-1).end, source.length);
  assert.ok(ranges.every(({ start, end }, index) => end >= start
    && (index === 0 || start === ranges[index - 1].end)), 'regular and streamed-code ranges remain contiguous');
  assert.ok(pages.some(({ source: page }) => page?.includes('After the fence.')),
    'Markdown parsing resumes after the oversized fence closes');
}

function oversizedFenceAcceptsThreeSpaceCloserRegardlessOfOpenerIndent() {
  const fence = '~'.repeat(3);
  const body = 'line '.repeat(80) + '\n';
  const source = `${fence}\n${body}   ${fence}\nAfter the fence.\n`;
  const sourceStream = new MarkdownPageStream({ parser: parser(), pageChars: 128, maxCarryChars: 256 });
  const pages = [];
  for (let offset = 0; offset < source.length; offset += 29) {
    pages.push(...sourceStream.append(source.slice(offset, offset + 29)));
  }
  pages.push(...sourceStream.append('', { final: true }));
  const codePages = pages.filter(({ type }) => type === 'fence-code');
  assert.ok(codePages.length > 1, 'the body is emitted through the oversized-fence path');
  assert.equal(codePages.map(({ code }) => code.text).join(''), body,
    'a closer indented three spaces closes a fence whose opener has no indentation');
  const normalCode = parser().parse(source, {}).find(({ type }) => type === 'fence')?.content;
  assert.equal(codePages.map(({ code }) => code.text).join(''), normalCode,
    'the streamed code body matches the normal parser for a three-space closer');
  assert.ok(pages.some(({ source: page }) => page?.includes('After the fence.')),
    'Markdown after the three-space closer returns to the normal parser path');
}

function oversizedFenceCarriesFinalMetadataAtExactPageBoundary() {
  const fence = String.fromCharCode(96).repeat(3);
  const body = `${'x'.repeat(255)}\n`;
  const source = `${fence}\n${body}${fence}\n`;
  const sourceStream = new MarkdownPageStream({ parser: parser(), pageChars: 128, maxCarryChars: 256 });
  const pages = [];
  for (let offset = 0; offset < source.length; offset += 31) {
    pages.push(...sourceStream.append(source.slice(offset, offset + 31)));
  }
  pages.push(...sourceStream.append('', { final: true }));
  const codePages = pages.filter(({ type }) => type === 'fence-code');
  assert.equal(codePages.length, 3, 'two full pages are followed by the empty terminal metadata chunk');
  assert.deepEqual(codePages.map(({ code }) => code.text), ['x'.repeat(128), `${'x'.repeat(127)}\n`, ''],
    'an exact-page body does not duplicate or lose code text');
  assert.equal(codePages.at(-1).code.done, true);
  assert.equal(codePages.at(-1).code.terminalNewline, true,
    'the empty terminal chunk carries the trailing-newline state');
}

// Text goes to a worker as bytes given to it outright, and arrives exactly.
function sourceTravelsAsFreedBytes() {
  const { postSource, takeSource } = require('../../src/web/markdown-page-stream.js');
  const deliver = (message) => {
    let received;
    postSource({ postMessage: (data, transfer) => { received = structuredClone(data, { transfer }); } }, message);
    return received;
  };
  for (const source of ['', 'plain\n', 'caf\u00e9 \u{1F600}\n', '\uFEFFa mark at the start', 'x\uFEFFy\0z']) {
    const received = deliver({ type: 'stream-chunk', id: 4, source });
    assert.equal('source' in received, false, 'no string is left in the message');
    const { sourceBytes } = received;
    assert.deepEqual(takeSource(received), { type: 'stream-chunk', id: 4, source });
    assert.equal(sourceBytes.buffer.detached, true, 'the bytes are freed once read');
  }
  // Half a surrogate pair cannot be written as bytes.
  for (const source of ['\uD83D', 'a\uDE00b']) {
    const received = deliver({ type: 'stream-chunk', id: 5, source });
    assert.equal(takeSource(received).source, source);
  }
  assert.deepEqual(takeSource({ type: 'stream-finish' }), { type: 'stream-finish' });
}

sourceTravelsAsFreedBytes();
boundedContextBudget();
blockContextsSurviveTinyInputPages();
referencesNeedDocumentContext();
footnotesNeedDocumentContext();
oversizedBlockStaysBounded();
oversizedTopLevelFencesStreamAsCode();
oversizedFenceAcceptsThreeSpaceCloserRegardlessOfOpenerIndent();
oversizedFenceCarriesFinalMetadataAtExactPageBoundary();
console.log('Markdown page stream tests passed.');
