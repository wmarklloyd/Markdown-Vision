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
  assert.throws(() => new MarkdownPageStream({ parser: parser(), pageChars: 512 * 1024,
    maxCarryChars: 1024 * 1024 }), RangeError, 'callers cannot raise the source page bound');
  const fence = String.fromCharCode(96).repeat(3);
  const fixtures = [
    ['paragraph', 'x'.repeat(1000)],
    ['list', Array.from({ length: 400 }, (_, index) => `- item ${index}`).join('\n')],
    ['table', '| cell |\n| --- |\n' + Array.from({ length: 200 }, (_, index) => `| row ${index} |`).join('\n')],
    ['reference definition', '[long]: https://example.test/' + 'x'.repeat(1000)],
    ['footnote', '[^note]: ' + 'x'.repeat(1000)],
  ];
  for (const [kind, source] of fixtures) {
    const sourceStream = new MarkdownPageStream({ parser: parser(), pageChars: 128, maxCarryChars: 256 });
    let failure;
    for (let offset = 0; offset < source.length && !failure; offset += 32) {
      try { sourceStream.append(source.slice(offset, offset + 32)); }
      catch (error) { failure = error; }
      assert.ok(sourceStream.buffer.length <= 288, `${kind}: carry plus one bounded input page stays below the limit`);
    }
    assert.ok(failure instanceof OversizedMarkdownBlockError, `${kind}: oversized context is reported without retaining the full block`);
  }
  const sourceStream = new MarkdownPageStream({ parser: parser(), pageChars: 128, maxCarryChars: 256 });
  assert.throws(() => sourceStream.append('x'.repeat(257)), OversizedMarkdownBlockError,
    'a single oversized source range is rejected before it is retained');
}

function oversizedTopLevelFencesStreamAsCode() {
  const opener = '  ~~~~javascript example\n';
  const body = Array.from({ length: 900 }, (_, index) => `const value${index} = ${index};\n`).join('')
    + '~~~\n   ~~~~\n';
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
  assert.ok(codePages.map(({ code }) => code.text).join('').endsWith('~~~\n   ~~~~\n'),
    'short markers and over-indented closing fences remain literal code');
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

boundedContextBudget();
blockContextsSurviveTinyInputPages();
referencesNeedDocumentContext();
footnotesNeedDocumentContext();
oversizedBlockStaysBounded();
oversizedTopLevelFencesStreamAsCode();
console.log('Markdown page stream tests passed.');
