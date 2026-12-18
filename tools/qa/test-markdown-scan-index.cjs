'use strict';

// The scan index replaces the full context pass when a document opens. Each
// page it reports must parse on its own exactly as it does inside the whole
// document, and its heading assignments and reference definitions must equal
// the whole document's. Documents it cannot index exactly must be reported
// as ineligible, never indexed wrongly.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const context = vm.createContext({ TextEncoder, TextDecoder, Uint8Array, Uint32Array, Int32Array });
context.self = context;
context.globalThis = context;
for (const script of ['vendor/markdown-it.js', 'vendor/markdown-it-footnote.js', 'vendor/highlight.min.js',
  'code-highlighting.js', 'markdown-rendering.js', 'markdown-scan-index.js']) {
  const filename = path.join(root, 'src/web', script);
  vm.runInContext(fs.readFileSync(filename, 'utf8'), context, { filename });
}
const { decorateMarkdown, applyHeadingAssignments, applyFootnoteAssignments, headingText, configureGfmLinks } = context.markdownVisionRendering;
const { MarkdownScanIndex, HeadingIdSet, resolveFootnoteAssignments, renderFootnoteBody, planRegionScan,
  mergeRegionScan, renumberHeadings, adoptHeadingIds, HeadingTable, assignRegionHeadingIds } = context.MarkdownVisionScanIndex;
const parser = context.markdownit({ html: true, linkify: true, maxNesting: 100 }).use(context.markdownitFootnote);
configureGfmLinks(parser);
parser.renderer.rules.softbreak = () => '\n';
const plain = (value) => JSON.parse(JSON.stringify(value));

// A deterministic generator, so a failure names a reproducible document.
function random(seed) {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13; state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5; state >>>= 0;
    return state / 4294967296;
  };
}

function scan(source, pageChars, next = Math.random) {
  const pages = [];
  const index = new MarkdownScanIndex({ parser, headingText, pageChars, maxPageChars: 1024 * 1024,
    onPage: (page) => pages.push(page) });
  for (let position = 0; position < source.length;) {
    const size = 1 + Math.floor(next() * 97);
    index.push(source.slice(position, position + size));
    position += size;
  }
  const result = index.finish();
  return { index, pages, result };
}

function renderWhole(source) {
  const env = {};
  const tokens = parser.parse(source, env);
  decorateMarkdown(tokens, source.split('\n'), 'en', 'Task', {});
  return { env, tokens, html: parser.renderer.render(tokens, parser.options, env) };
}

function check(source, pageChars, label, next) {
  const { index, pages, result } = scan(source, pageChars, next);
  if (!result) return index.reason;
  verifyPages(source, pages, result, label);
  return null;
}

// Renders each page as the Reader does and compares the result, the heading
// IDs and the references with the whole document's.
function verifyPages(source, pages, result, label) {
  const whole = renderWhole(source);
  assert.deepEqual(plain(result.references), plain(whole.env.references || {}), `${label}: references`);
  let cursor = 0;
  let html = '';
  const ids = [];
  for (const page of pages) {
    assert.equal(page.sourceStart, cursor, `${label}: pages are contiguous`);
    cursor = page.sourceEnd;
    const text = source.slice(page.sourceStart, page.sourceEnd);
    // As the Reader renders a page: footnote labels from its assignments,
    // definitions and the page's own footer dropped.
    const footnotes = resolveFootnoteAssignments(page.footnoteAssignments, result.footnotes?.ids);
    const refs = Object.create(null);
    for (const entry of footnotes) if (entry.label !== null) refs[`:${entry.label}`] = -1;
    const env = { references: result.references, footnotes: { refs } };
    const tokens = parser.parse(text, env);
    const footer = tokens.findIndex((token) => token.type === 'footnote_block_open');
    if (footer >= 0) tokens.length = footer;
    decorateMarkdown(tokens, text.split('\n'), 'en', 'Task', {});
    assert.ok(applyFootnoteAssignments(tokens, footnotes),
      `${label}: page ${page.sourceStart} footnotes match ${JSON.stringify(footnotes)}`);
    assert.ok(applyHeadingAssignments(tokens, page.headingAssignments),
      `${label}: page ${page.sourceStart} headings match ${JSON.stringify(page.headingAssignments)} `
      + `vs lines ${JSON.stringify(tokens.filter((t) => t.type === 'heading_open').map((t) => t.map[0]))}`);
    html += parser.renderer.render(tokens, parser.options, env);
    for (const entry of page.headingAssignments) ids.push([entry.id, entry.section]);
    for (const range of page.contextRanges) {
      assert.ok(range.start >= page.sourceStart && range.end <= page.sourceEnd && range.end > range.start,
        `${label}: context range inside its page`);
    }
  }
  assert.equal(cursor, source.length, `${label}: pages cover the document`);
  if (result.footnotes?.items.length) html += renderFooter(source, result);
  const wholeIds = whole.tokens.filter((t) => t.type === 'heading_open')
    .map((t) => [t.attrGet('id'), t.attrGet('data-section-anchor')]);
  assert.deepEqual(plain(ids), plain(wholeIds), `${label}: heading IDs`);
  assert.equal(html, whole.html, `${label}: pages render as the whole document`);
}

// After an edit, a region scan from the page before the edit to the first
// old page start where it converges, merged with the shifted old pages and
// renumbered, must render as the whole edited document. Documents with link
// aliases or footnotes, and edits that touch reference definitions, take a
// full scan in the Reader; so they do here.
function regionEditsMatchTheWholeDocument() {
  const next = random(Number(process.env.SCAN_INDEX_SEED || 20261218));
  const count = Number(process.env.SCAN_INDEX_EDITS || 3000);
  const touchesDefinitions = (list) => list.some((page) => page.referenceDefinitions > 0
    || (page.contextRanges || []).some((range) => range.kind === 'footnote-definition'));
  const outcomes = { merged: 0, adopted: 0, numbered: 0, renumbered: 0, converged: 0, fallback: 0, ineligible: 0 };
  for (let documentIndex = 0; documentIndex < count; documentIndex += 1) {
    const parts = [];
    const length = 4 + Math.floor(next() * 30);
    for (let index = 0; index < length; index += 1) {
      parts.push(SNIPPETS[Math.floor(next() * SNIPPETS.length)]);
      parts.push(next() < 0.7 ? '\n\n' : next() < 0.8 ? '\n' : '\n\n\n');
    }
    const source = parts.join('');
    const pageChars = 8 + Math.floor(next() * 200);
    const old = scan(source, pageChars, next);
    if (!old.result || old.result.aliases || old.result.footnotes) { outcomes.ineligible += 1; continue; }
    // An edit: replace a random span with text, a snippet, a line break or nothing.
    const start = Math.floor(next() * (source.length + 1));
    const end = Math.min(source.length, start + (next() < 0.5 ? 0 : Math.floor(next() * 40)));
    const roll = next();
    const inserted = roll < 0.25 ? '' : roll < 0.5 ? 'x' : roll < 0.65 ? '\n' : roll < 0.8 ? '\n\n'
      : SNIPPETS[Math.floor(next() * SNIPPETS.length)] + (next() < 0.5 ? '\n\n' : '');
    const edited = source.slice(0, start) + inserted + source.slice(end);
    const label = `region edit ${documentIndex} (pageChars ${pageChars}) [${start}, ${end}) -> ${JSON.stringify(inserted)} `
      + `in ${JSON.stringify(source)}`;
    const plan = planRegionScan(old.pages, start, end, inserted.length);
    const regionPages = [];
    const region = new MarkdownScanIndex({ parser, headingText, pageChars, maxPageChars: 1024 * 1024,
      startOffset: plan.regionStart, references: old.result.references, cutAt: plan.cutAt,
      onPage: (page) => regionPages.push(page) });
    for (let position = plan.regionStart; position < edited.length && region.converged === null;) {
      const size = 1 + Math.floor(next() * 97);
      region.push(edited.slice(position, position + size));
      position += size;
    }
    const result = region.finish();
    const oldRegion = old.pages.slice(plan.first, result?.converged === null || !result
      ? old.pages.length : plan.oldIndexAt(result.converged));
    if (!result || result.aliases || result.footnotes || touchesDefinitions(regionPages) || touchesDefinitions(oldRegion)) {
      outcomes.fallback += 1;
      continue;
    }
    // The Reader's path: the region takes the replaced pages' heading IDs
    // when its heading sequence is unchanged, and nothing else is numbered.
    // Otherwise it numbers the classes of heading strings the region
    // touched, unless a later heading is in one of them.
    const rest = result.converged === null ? old.pages.length : plan.oldIndexAt(result.converged);
    const table = new HeadingTable();
    for (const page of old.pages) table.appendPage(page.headingAssignments);
    const adopted = adoptHeadingIds(oldRegion.flatMap((page) => page.headingAssignments), regionPages);
    const numbered = !adopted && assignRegionHeadingIds(table, plan.first, rest, regionPages,
      next() < 0.8 ? oldRegion.flatMap((page) => page.headingAssignments) : null);
    const merged = mergeRegionScan(old.pages, plan, regionPages, result.converged);
    assert.ok(merged, `${label}: the region joins the old pages`);
    if (adopted) outcomes.adopted += 1;
    else if (numbered) outcomes.numbered += 1;
    else {
      outcomes.renumbered += 1;
      assert.ok(renumberHeadings(merged), `${label}: headings renumber`);
    }
    const replaced = table.replacePages(plan.first, rest, regionPages);
    const rebuilt = new HeadingTable();
    for (const page of merged) rebuilt.appendPage(page.headingAssignments);
    const codes = (from, which) => Array.from(from[which].subarray(0, from.length), (code) => code < 0 ? null : from.strings.list[code]);
    assert.deepEqual(codes(replaced, 'bases'), codes(rebuilt, 'bases'), `${label}: replaced heading bases`);
    assert.deepEqual(codes(replaced, 'shorts'), codes(rebuilt, 'shorts'), `${label}: replaced short IDs`);
    assert.deepEqual(Array.from(replaced.pageStarts.subarray(0, replaced.pageCount + 1)),
      Array.from(rebuilt.pageStarts.subarray(0, rebuilt.pageCount + 1)), `${label}: replaced page starts`);
    verifyPages(edited, merged, { references: old.result.references, footnotes: null }, label);
    outcomes.merged += 1;
    if (result.converged !== null) outcomes.converged += 1;
  }
  assert.ok(outcomes.merged > count * 0.4, `most edits merge: ${JSON.stringify(outcomes)}`);
  assert.ok(outcomes.adopted > outcomes.merged * 0.5, `most merges keep their heading IDs: ${JSON.stringify(outcomes)}`);
  assert.ok(outcomes.numbered > 0, `some heading edits number only their region: ${JSON.stringify(outcomes)}`);
  assert.ok(outcomes.converged > outcomes.merged * 0.15, `many region scans converge early: ${JSON.stringify(outcomes)}`);
  return outcomes;
}

// The footer as the Reader builds it from the scan: each note's body, its
// backlinks inside the body's last paragraph.
function renderFooter(source, result) {
  const env = {};
  const rule = (name, meta) => parser.renderer.rules[name](meta ? [{ meta }] : [], 0, parser.options, env, parser.renderer);
  const decorate = (tokens, lines) => decorateMarkdown(tokens, lines, 'en', 'Task', {});
  let html = rule('footnote_block_open');
  result.footnotes.items.forEach((item, id) => {
    const text = item.label === null ? '' : source.slice(item.sourceStart, item.sourceEnd);
    const body = renderFootnoteBody(parser, item, text, result.footnotes.ids, result.references, decorate);
    let anchors = '';
    for (let subId = 0; subId < Math.max(1, item.count || 0); subId += 1) {
      anchors += rule('footnote_anchor', { id, subId, label: item.label ?? undefined });
    }
    html += rule('footnote_open', { id, label: item.label ?? undefined });
    html += body.endsParagraph ? body.html.replace(/<\/p>\n$/, '') + anchors + '</p>\n' : body.html + anchors;
    html += rule('footnote_close', { id, label: item.label ?? undefined });
  });
  return html + rule('footnote_block_close');
}

function headingIdSetIsExact() {
  const set = new HeadingIdSet();
  const reference = new Set();
  const next = random(7);
  const words = ['a', 'a-1', 'a-2', 'b', 'section-1', 'x-0', 'x-01', 'y-1-2', 'y-1', 'z-999999999', 'z-1000000000'];
  for (let step = 0; step < 5000; step += 1) {
    const word = next() < 0.5 ? words[Math.floor(next() * words.length)]
      : `${words[Math.floor(next() * words.length)]}-${1 + Math.floor(next() * 40)}`;
    assert.equal(set.has(word), reference.has(word), `has(${word})`);
    if (next() < 0.6) { set.add(word); reference.add(word); }
  }
}

const fence = '```';
const SNIPPETS = [
  '# Title', '## Repeated', '## Repeated', '### 3. Numbered', '## 3. Numbered', '#hashtag', '####### seven',
  '## Closing ##', '#', '## Trailing #  ', '  ## Indented heading', '    # code heading', '## Heading\twith tab',
  'Plain paragraph text.', 'Paragraph with `code` and **bold** and *em*.', 'Text with [link](https://example.test/x).',
  'Uses [ref one][r1] and [r2].', 'Inline <span id="inline-anchor">html</span> here.', 'Go to [Custom Title](#chosen-id).',
  'Setext heading\n===', 'Setext two\n---', 'para line\n- - -',
  '- a\n- b', '- a\n\n  continued\n- b', '1. one\n2. two', '- [ ] task\n  - [x] nested', '- # heading in list',
  `- ${fence}\n  # in fence\n  ${fence}`, '* item\n\n      code in item', '- a\nlazy continuation', '2020. not a list?',
  '> quote\n> # quoted heading', '> [!NOTE]\n> alert body', '> a\nlazy quote', '>',
  `${fence}js\n# not heading\n\n[r9]: /no\n${fence}`, '~~~\ncode\n~~~', `\`\`\`\`\n${fence}\nnested\n${fence}\n\`\`\`\``,
  '    # not heading\n\n    more code', '<div>\n# not heading\n</div>', '<!--\n\n# hidden\n\n-->',
  '<div id="raw-anchor">x</div>', '<script>\n\n# x\n\n</script>', '<pre>\n\n# x\n</pre>', '<p>\npara html\n</p>',
  '[r1]: https://example.test/r1', '[r2]: https://example.test/r2 "Title"', '[r3]:\n  https://example.test/r3\n  \'multi\'',
  '- [inlist]: /in-list', '[R1]: https://example.test/duplicate',
  '| A | B |\n| --- | --- |\n| one | `two` |', '| A |\n| --- |\n| [x](https://example.test) |', 'a | b\n---',
  '| x |\n|---|\n# heading after table', '***', '---', '___',
  '## See [r1]', '## `code` heading', '## Heading with ![img alt](x.png)', '## Tom &amp; Jerry', '## Custom Title',
  '## *Emphasis* heading', '## Mixed Case HEADING', '## Café ünïcode', '## [Linked](https://example.test)',
  '   ', '\t', 'trailing spaces   ', 'Line with \\# escape', '## Repeated\nparagraph right after',
  'para\n## interrupting heading', 'para\n```\ncode after para\n```', '<!-- one line comment -->',
  `<div>\n${fence}\n\n# after html\n${fence}`, `- item\n  ${fence}\n  unclosed list fence`, `- a\n  ${fence}\nlazy\n${fence}`,
  `> ${fence}\n> quoted code`, '> - nested\n>   - deeper\n>\n> # quoted', '1. step\n\n   ```bash\n   cmd\n   ```',
  '   ```\n   indented fence\n   ```', '<details>\n<summary>More</summary>\n\n## Inside details\n\n</details>',
  '<span>inline start</span> paragraph', '<br>', '* * *', '+ plus item', '10) paren list', '- \n  empty item first line',
  `${fence}\nunclosed fence at end`, '<!-- unclosed comment', '[label\nsplit]: https://example.test/split',
  '## Heading\n=====', 'Para\n    not code\n# h', '\\## escaped heading', '## Ünïcödé 3. thing', '## 12. Twelve',
];
const FOOTNOTE_SNIPPETS = [
  'Text with a footnote.[^1]', '[^1]: The note.', 'Inline note^[like *this* https://example.test].', 'Again[^1] and [^two].',
  '[^two]: Second note\n\n    with a second paragraph.', '[^two]: Redefined, the last one shows.', 'Refers to [^missing] text.',
  '> Quoted[^q]\n>\n> [^q]: Quoted note.', '- item[^1]\n- [^li]: In a list.', 'See [^li] and ^[inline] here.',
  '| A |\n| --- |\n| cell[^two] |', '[^nested]: Refers to [^1] and [^two].', 'Uses [^nested].', 'Code `[^1]` is not a note.',
  '\\[^1] escaped.', '[^1]:\n    Body on the next line.', '[^empty]:', 'Uses [^empty].',
  '[^link]: Back to [Custom Title](#chosen-id) and [Elsewhere](#elsewhere).', 'Uses [^link].',
];
const INELIGIBLE_SNIPPETS = [
  'Nested ^[outer ^[inner]].', '## Heading[^missing]', '[local]: #somewhere',
  '## Late Title\n\n[Late Title](#late-target)', '## Later [ref][r8]\n\n[r8]: https://example.test/r8',
];

function generatedDocumentsMatchTheWholeDocument() {
  const next = random(Number(process.env.SCAN_INDEX_SEED || 20261217));
  const reasons = new Map();
  let eligible = 0;
  const count = Number(process.env.SCAN_INDEX_DOCUMENTS || 3000);
  for (let documentIndex = 0; documentIndex < count; documentIndex += 1) {
    const parts = [];
    const length = 2 + Math.floor(next() * 24);
    for (let index = 0; index < length; index += 1) {
      const roll = next();
      const pool = roll < 0.04 ? INELIGIBLE_SNIPPETS : roll < 0.14 ? FOOTNOTE_SNIPPETS : SNIPPETS;
      parts.push(pool[Math.floor(next() * pool.length)]);
      parts.push(next() < 0.7 ? '\n\n' : next() < 0.8 ? '\n' : '\n\n\n');
    }
    let source = parts.join('');
    if (next() < 0.5) source = source.trimEnd();
    if (next() < 0.1) source = source.replace(/\n/g, '\r\n');
    const pageChars = 8 + Math.floor(next() * 300);
    const label = `generated document ${documentIndex} (pageChars ${pageChars}): ${JSON.stringify(source)}`;
    const reason = check(source, pageChars, label, next);
    if (reason) reasons.set(reason, (reasons.get(reason) || 0) + 1);
    else eligible += 1;
  }
  assert.ok(eligible > count * 0.6, `most generated documents are indexed (${eligible} of ${count}): ${JSON.stringify([...reasons])}`);
  return { eligible, count, reasons: Object.fromEntries(reasons) };
}

function fixturesMatchTheWholeDocument() {
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.name.endsWith('.md') && fs.statSync(file).size < 2 * 1024 * 1024) files.push(file);
    }
  };
  walk(path.join(root, 'tests/fixtures'));
  const results = {};
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    for (const pageChars of [64, 1024, 16384]) {
      const reason = check(source, pageChars, `${path.basename(file)} (pageChars ${pageChars})`, random(pageChars));
      results[`${path.basename(file)}@${pageChars}`] = reason || 'indexed';
    }
  }
  return results;
}

function ineligibleDocumentsAreReported() {
  const cases = {
    'nested inline footnote': 'Text^[outer ^[inner]].\n',
    'undefined footnote in a heading': '## Title[^x]\n',
    'self-referring footnote': 'Text[^a].\n\n[^a]: See [^a].\n',
    'heading in a footnote': 'Text[^a].\n\n[^a]: Note\n\n    ## Heading\n',
    'local references': '[a]: #target\n\nSee [a].\n',
    'heading aliases': '## Late\n\n[Late](#late-anchor)\n',
    'heading references': '## See [r]\n\n[r]: https://example.test\n',
    'oversized block': `${fence}\n${'x\n'.repeat(700000)}${fence}\n`,
  };
  for (const [name, source] of Object.entries(cases)) {
    const { index, result } = scan(source, 64);
    assert.equal(result, null, `${name}: not indexed`);
    assert.ok(index.reason, `${name}: a reason is given`);
  }
}

function largeDocumentScansQuickly() {
  const section = '## Sample section\n\nArboryx **formatted text** and `inline code` with a [forward reference][fixture-link].\n'
    + 'Multilingual text: 日本語、café and 😀.\n\n- [ ] Parent task\n  - [x] Nested task\n\n'
    + '| Column A | Column B |\n| --- | --- |\n| Wrapped text | `value` |\n\n~~~js\nconst example = "text";\n~~~\n\n';
  const source = section.repeat(Math.ceil(32 * 1024 * 1024 / section.length)) + '[fixture-link]: https://example.invalid/\n';
  const started = process.hrtime.bigint();
  const pages = [];
  const index = new MarkdownScanIndex({ parser, headingText, pageChars: 256 * 1024, maxPageChars: 1024 * 1024,
    onPage: (page) => pages.push(page) });
  for (let position = 0; position < source.length; position += 256 * 1024) index.push(source.slice(position, position + 256 * 1024));
  const result = index.finish();
  const seconds = Number(process.hrtime.bigint() - started) / 1e9;
  assert.ok(result, `the sample document is indexed: ${index.reason}`);
  const headings = pages.reduce((sum, page) => sum + page.headingAssignments.length, 0);
  assert.equal(pages.at(-1).headingAssignments.at(-1).id, `sample-section-${headings - 1}`);
  return { mib: Math.round(source.length / 1048576), seconds: Number(seconds.toFixed(2)),
    mibPerSecond: Math.round(source.length / 1048576 / seconds), pages: pages.length, headings };
}

headingIdSetIsExact();
ineligibleDocumentsAreReported();
const generated = generatedDocumentsMatchTheWholeDocument();
const regionEdits = regionEditsMatchTheWholeDocument();
const fixtures = fixturesMatchTheWholeDocument();
const speed = largeDocumentScansQuickly();
console.log(JSON.stringify({ generated, regionEdits, fixtures, speed }, null, 1));
console.log('Markdown scan index tests passed.');
