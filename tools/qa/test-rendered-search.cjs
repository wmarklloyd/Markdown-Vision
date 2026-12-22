'use strict';

// Rendered Find: page-by-page counting with the joins settled by the merger
// must equal one left-to-right scan of the whole joined text, in count and
// in where every match is.
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const { caseInsensitivePositions, htmlSearchText, RenderedFindMerger, countPageMatches, pageMatchAt, matchReach } =
  require(path.join(__dirname, '../../src/web/rendered-search.js'));

function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const seed = Number(process.env.RENDERED_SEARCH_SEED || 20261218);
const next = random(seed);
const pick = (items) => items[Math.floor(next() * items.length)];
const locale = 'en';

// The join the Reader applies: "\n" between text where a block starts or
// ends, unless the text already ends with "\n".
function joinPages(pages) {
  let text = '';
  let pending = false;
  const starts = [];
  for (const page of pages) {
    if (!page.text.length) {
      starts.push(text.length);
      pending = pending || page.leading || page.trailing;
      continue;
    }
    if ((pending || page.leading) && text && !text.endsWith('\n')) text += '\n';
    starts.push(text.length);
    text += page.text;
    pending = page.trailing;
  }
  return { text, starts };
}

function mergerMatchesWholeScan() {
  const atoms = ['a', 'a', 'b', 'A', 'ab', 'aab', ' ', '\n', 'ß', 'ss', 'SS', 'e\u0301', 'é', 'x', 'σ', 'ς', 'Σ'];
  const queries = ['a', 'aa', 'aba', 'ab', 'ss', 'ß', 'é', 'e', 'σ', 'a a', 'xx', 'abab', 'baa'];
  let totalMatches = 0;
  let countedPages = 0;
  let rescans = 0;
  for (let round = 0; round < 1600; round += 1) {
    // Half the rounds use two letters and self-overlapping queries with few
    // newlines at page joins, so matches cross pages and pages are recounted.
    const narrow = round % 2 === 1;
    const query = narrow ? pick(['aa', 'aba', 'aaa', 'abab']) : pick(queries);
    const reach = matchReach(query);
    const pageCount = 1 + Math.floor(next() * 7);
    const pages = [];
    for (let index = 0; index < pageCount; index += 1) {
      const long = next() < 0.5;
      const length = long ? 2 * reach + 1 + Math.floor(next() * 120) : Math.floor(next() * (2 * reach + 1));
      let text = '';
      while (text.length < length) text += narrow ? pick(['a', 'a', 'b']) : pick(atoms);
      if (next() < 0.1) text = '';
      pages.push({ text, leading: next() < (narrow ? 0.2 : 0.6), trailing: next() < (narrow ? 0.2 : 0.6) });
    }
    const { text: whole, starts } = joinPages(pages);
    const expected = caseInsensitivePositions(whole, query, locale);
    const merger = new RenderedFindMerger(query, locale);
    pages.forEach((page, pageIndex) => {
      if (page.text.length <= 2 * reach) {
        merger.addText(pageIndex, page);
        return;
      }
      countedPages += 1;
      let result = countPageMatches(page.text, query, locale, 0);
      let retry = merger.addCounted(pageIndex, { ...result, leading: page.leading, trailing: page.trailing });
      if (retry) {
        rescans += 1;
        result = countPageMatches(page.text, query, locale, retry.rescanFrom);
        retry = merger.addCounted(pageIndex, { ...result, leading: page.leading, trailing: page.trailing });
        assert.equal(retry, null, 'a page counted from where the merger asked is accepted');
      }
    });
    merger.finish();
    const context = `round ${round}: query ${JSON.stringify(query)} in ${JSON.stringify(pages.map((page) => page.text))}`;
    assert.equal(merger.count, expected.length, `${context}: count`);
    for (let index = 0; index < expected.length; index += 1) {
      const place = merger.locate(index);
      assert.ok(place, `${context}: match ${index} is located`);
      let actual;
      if (place.pageIndex !== undefined) {
        const match = pageMatchAt(pages[place.pageIndex].text, query, locale, place.from, place.ordinal);
        assert.ok(match, `${context}: match ${index} is in page ${place.pageIndex}`);
        actual = { start: starts[place.pageIndex] + match.start, end: starts[place.pageIndex] + match.end };
      } else {
        actual = { start: starts[place.start.pageIndex] + place.start.offset, end: starts[place.end.pageIndex] + place.end.offset };
      }
      assert.deepEqual(actual, expected[index], `${context}: match ${index}`);
    }
    assert.equal(merger.locate(expected.length), null, `${context}: no match past the count`);
    totalMatches += expected.length;
  }
  assert.ok(totalMatches > 2000 && countedPages > 500 && rescans > 0,
    `the rounds cover counted pages, joins and rescans (${totalMatches} matches, ${countedPages} counted pages, ${rescans} rescans)`);
}

function htmlTextRules() {
  const cases = [
    // A whitespace text node after a block gets the inserted "\n" and its own;
    // the sanitizer trims the fragment's edges.
    ['<p>One <strong>two</strong></p>\n<p>three</p>\n', 'One two\n\nthree', true, true],
    ['<ul>\n<li>a</li>\n<li>b</li>\n</ul>\n', '\na\n\nb\n\n', true, true],
    ['\n  <p>x</p>\u00a0\n', 'x\n\u00a0', true, false],
    ['<p>x &amp; y &lt;z&gt; &quot;q&quot; &#39;s&#x27;</p>', 'x & y <z> "q" \'s\'', true, true],
    ['<pre><code>let a = 1;\nlet b;\n</code></pre>\n<div class="code-block-controls"><button>Copy</button></div>',
      'let a = 1;\nlet b;\n\n', true, false],
    ['<pre><code>let a;\n</code></pre>\n', 'let a;\n', true, true],
    ['<p>a<span hidden>secret</span>b</p>', 'ab', true, true],
    ['<p class="large-paragraph-fragment">one</p><p class="large-paragraph-fragment">two</p>', 'onetwo', false, false],
    ['<li><input type="checkbox" disabled> task</li>', ' task', true, true],
    ['<table>\n<thead>\n<tr>\n<th>H</th>\n</tr>\n</thead>\n</table>', '\n\n\nH\n\n\n\n', true, true],
    ['text only', 'text only', false, false],
    ['  spaced  ', 'spaced', false, false],
    ['<p>a<br>b</p>', 'a\nb', true, true],
  ];
  for (const [html, text, leading, trailing] of cases) {
    const result = htmlSearchText(html);
    assert.ok(result, `${JSON.stringify(html)} has search text`);
    assert.equal(result.text, text, JSON.stringify(html));
    assert.equal(result.leading, leading, `${JSON.stringify(html)} leading`);
    assert.equal(result.trailing, trailing, `${JSON.stringify(html)} trailing`);
  }
  assert.deepEqual(htmlSearchText('<hr>'), { text: '', leading: true, trailing: true });
  for (const html of ['<p>a<!-- c -->b</p>', '<p>a &copy; b</p>', '<p>a & b</p>', '<p>a</div>', '<p>open', '<p>a < b</p>']) {
    assert.equal(htmlSearchText(html), null, `${JSON.stringify(html)} is left to the DOM`);
  }
  assert.equal(htmlSearchText('<p>a</p><marquee>b</marquee>', { allowedTags: new Set(['p']) }), null,
    'a tag the sanitizer replaces is left to the DOM');
}

// The worker's page search: rendered pages of real documents give search
// text, count as the shared counter does, and leave document HTML to the DOM.
async function workerSearchesPages() {
  const fs = require('node:fs');
  const root = path.resolve(__dirname, '../..');
  const { createWorker } = require('./markdown-worker.cjs');
  const { context, messages } = createWorker();
  context.onmessage({ data: { type: 'page-context-start', id: 1, documentId: 'doc', revision: 0 } });
  assert.equal(messages.at(-1).type, 'page-context-ready');
  const { MarkdownScanIndex } = context.MarkdownVisionScanIndex;
  const { headingText } = context.markdownVisionRendering;
  let searched = 0;
  let leftToDom = 0;
  let unassigned = 0;
  for (const fixture of ['tests/fixtures/Markdown-total-torture-test.md', 'README.md']) {
    const file = path.join(root, fixture);
    if (!fs.existsSync(file)) continue;
    const source = fs.readFileSync(file, 'utf8').replace(/\r\n?/g, '\n');
    const pages = [];
    const parser = context.markdownit({ html: true, linkify: true, maxNesting: 100 }).use(context.markdownitFootnote);
    context.markdownVisionRendering.configureGfmLinks(parser);
    const scan = new MarkdownScanIndex({ parser, headingText, pageChars: 4096, maxPageChars: 1 << 20, onPage: (page) => pages.push(page) });
    scan.push(source);
    scan.finish();
    for (const page of pages) {
      for (const query of ['the', 'a', 'Markdown', '|', 'é']) {
        messages.length = 0;
        context.onmessage({ data: { type: 'search-page', id: 2, documentId: 'doc', revision: 0,
          sourceStart: page.sourceStart, source: source.slice(page.sourceStart, page.sourceEnd),
          headings: page.headingAssignments || [], footnotes: page.footnoteAssignments || [], references: {},
          options: { locale: 'en' }, query, locale: 'en', from: 0, returnText: true } });
        const result = messages.at(-1);
        // This test's scan does not allocate heading IDs across the document
        // as the Reader does; the app searches such a page in its DOM.
        if (result.type === 'error' && /assignments/.test(result.message)) {
          // A failed page still answers its own request.
          assert.equal(result.id, 2, 'a search-page error carries the request id');
          unassigned += 1;
          continue;
        }
        assert.equal(result.type, 'page-searched', `${fixture} page ${page.sourceStart}: ${result.message || ''}`);
        if (result.needsDom) { leftToDom += 1; continue; }
        searched += 1;
        if (typeof result.text === 'string') {
          assert.equal(result.text, result.fullText);
          continue;
        }
        const expected = countPageMatches(result.fullText, query, 'en', 0);
        assert.equal(result.count, expected.count, `${fixture} page ${page.sourceStart} ${JSON.stringify(query)}`);
        assert.equal(result.length, result.fullText.length);
      }
    }
  }
  // A failed search answers with its id, or the caller waits forever.
  messages.length = 0;
  context.onmessage({ data: { type: 'search-page', id: 7, documentId: 'doc', revision: 0, sourceStart: 0,
    source: '# Heading\n', headings: [{ line: 5, id: 'nowhere', level: 1 }], footnotes: [], references: {},
    options: { locale: 'en' }, query: 'Heading', locale: 'en', from: 0 } });
  assert.equal(messages.at(-1).type, 'error');
  assert.equal(messages.at(-1).id, 7, 'a search-page error carries the request id');
  assert.ok(searched > 50 && leftToDom > 0 && unassigned < searched / 4,
    `worker pages searched (${searched}), left to the DOM (${leftToDom}), without heading assignments (${unassigned})`);
}

htmlTextRules();
mergerMatchesWholeScan();
// The finder searches ASCII lines as they are and folds only the others. It must
// find what folding the whole text, character by character, finds.
function wholeTextPositions(text, query, locale) {
  const fold = (part) => part.toLocaleLowerCase(locale).normalize('NFD').replace(/ς/g, 'σ').replace(/ß/g, 'ss');
  const parts = /\p{M}/u.test(text)
    ? [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map((part) => part.segment) : [...text];
  const map = [];
  let folded = '';
  let offset = 0;
  for (const part of parts) {
    for (const unit of fold(part).split('')) { folded += unit; map.push([offset, offset + part.length]); }
    offset += part.length;
  }
  const wanted = fold(query);
  const found = [];
  let cursor = 0;
  for (let at = folded.indexOf(wanted); at !== -1;) {
    const start = map[at][0];
    const end = map[at + wanted.length - 1][1];
    if (start < cursor) { at = folded.indexOf(wanted, at + 1); continue; }
    found.push({ start, end });
    cursor = end;
    at = folded.indexOf(wanted, at + wanted.length);
  }
  return found;
}
{
  let state = 20261219;
  const random = (limit) => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return (state >>> 0) % limit; };
  const letters = ['a', 'A', 'b', 's', 'S', 'ss', 'ß', 'é', 'É', 'e', 'e\u0301', 'i', 'I', 'k', 'σ', 'ς', '각', '日', '😀', '👩‍👧',
    '\n', '\n', ' ', '.', '*', '(', '\\', '$'];
  const some = (count) => Array.from({ length: count }, () => letters[random(letters.length)]).join('');
  let matched = 0;
  for (let round = 0; round < 40000; round += 1) {
    const text = Array.from({ length: 1 + random(5) }, () => (random(2) ? some(random(14)) : 'Plain ASCII as. (k* '.repeat(random(3)))).join('\n');
    const query = some(1 + random(3));
    const locale = ['en', 'de', 'el', 'fr'][random(4)];
    const expected = wholeTextPositions(text, query, locale);
    if (expected.length) matched += 1;
    assert.deepEqual(caseInsensitivePositions(text, query, locale), expected, JSON.stringify({ text, query, locale }));
  }
  assert.ok(matched > 5000, 'the random texts hold matches');
}

// Find leaves out an ordinary page whose source cannot give a match. On pages
// of Markdown written to break that (markup inside words, links, escapes,
// entities, generated text, marks after punctuation), every page whose
// rendered text holds a match must be kept.
function pageFilterKeepsEveryMatch() {
  const { scanDocument } = require('./markdown-worker.cjs');
  const { referencesIn } = require(path.join(__dirname, '../../src/web/markdown-page-reconstruction.js'));
  const { pageMayMatch } = require(path.join(__dirname, '../../src/web/rendered-search.js'));
  let state = Number(process.env.PAGE_FILTER_SEED || 20261221);
  const random = (limit) => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return (state >>> 0) % limit; };
  const choose = (items) => items[random(items.length)];
  const words = ['Arbo', 'ryx', 'foo', 'Bar', 'café', 'cafe\u0301', 'Straße', 'STRASSE', 'ΣΑΣ', 'σας', 'MV', 'x', '1', 'a', 'b', 'İi',
    'K', 'end.', 'é'];
  const inline = [
    (a, b) => `${a}${b}`, (a, b) => `${a} ${b}`, (a, b) => `${a}**${b}**`, (a, b) => `${a}*${b}*`, (a, b) => `${a}_${b}_`,
    (a, b) => `_${a}_${b}`, (a, b) => `${a}~~${b}~~`, (a, b) => `${a}~${b}~`, (a, b) => `${a}\`${b}\``,
    (a, b) => `${a}\` ${b} \``, (a, b) => `${a}\`${b}\n${a}\``, (a, b) => `[${a}](http://x.y/${b})${b}`,
    (a, b) => `[${a}](<u v> "t ${b}")${b}`, (a, b) => `[${a}][r]${b}`, (a, b) => `[${a}][]${b}`, (a, b) => `[${a}]${b}`,
    (a, b) => `[r]${a}`, (a, b) => `${a}![${b}](i.png)${b}`, (a, b) => `${a}\\*${b}`, (a, b) => `${a}\\_${b}`, (a, b) => `${a}\\${b}`,
    (a, b) => `${a}&amp;${b}`, (a, b) => `${a}&#65;${b}`, (a, b) => `${a}&eacute;${b}`, (a, b) => `${a}&nope;${b}`,
    (a, b) => `${a}[^n]${b}`, (a, b) => `${a}^[note ${b}]${b}`, (a, b) => `<${a}@x.yz>`, (a, b) => `<http://x.y/${a}>${b}`,
    (a, b) => `${a}<b>${b}</b>`, (a, b) => `http://x.y/${a}%C3%A9${b}`, (a, b) => `www.xn--caf-dma.com/${a}`,
    (a, b) => `${a}@x.yz${b}`, (a, b) => `www.${a}.com${b}`, (a, b) => `${a}\u0301${b}`, (a, b) => `*\u0301${a}*${b}`,
    (a, b) => `${a}***${b}***`, (a, b) => `**${a}**${b}`, (a, b) => `${a}**${b}`, (a, b) => `${a}|${b}`, (a, b) => `${a}\\|${b}`,
    (a, b) => `${a}  \n${b}`, (a, b) => `${a}\\\n${b}`, (a, b) => `${a}\u0000${b}`, (a, b) => `${a}\t${b}`,
    (a, b) => `${a}*_${b}_*`, (a, b) => `${a}_**${b}**_${a}`, (a, b) => `${a}^${b}`, (a, b) => `${a}!${b}`, (a, b) => `${a}[${b}`,
    (a, b) => `${a}]${b}`, (a, b) => `${a}\`\`${b}\`${a}\`\`${b}`, (a, b) => `[${a} [${b}]](u)${b}`, (a, b) => `${a}[](u)${b}`,
    (a, b) => `${a}![](i)${b}`, (a, b) => `${a} \`${b}\``, (a, b) => `\`${a} \`${b}`, (a, b) => `${a}\`  ${b}  \`${a}`,
    (a, b) => `${a}[${b}](u 'q ${a}')${b}`, (a, b) => `${a}[${b}\n${a}](u)${b}`,
  ];
  // Half the documents have nothing that makes a whole page searched.
  const generates = /<|&|%[0-9A-Fa-f]{2}|xn--|\[\^|\^\[|\[!/i;
  let plain = false;
  const piece = () => {
    for (;;) {
      const made = choose(inline)(choose(words), choose(words));
      if (!plain || !generates.test(made)) return made;
    }
  };
  const phrase = () => Array.from({ length: 1 + random(4) }, piece).join(choose(['', ' ', ' ']));
  const block = () => {
    for (;;) {
      const made = choose([
    () => phrase(), () => `# ${phrase()}`, () => `${phrase()}\n===`, () => `- [ ] ${phrase()}\n- [x] ${phrase()}`, () => `1. ${phrase()}`,
    () => `> ${phrase()}\n${phrase()}`, () => `> [!NOTE]\n> ${phrase()}`, () => `| ${phrase().replace(/\n/g, ' ')} | b |\n| - | - |\n| ${phrase().replace(/\n/g, ' ')} | c |`,
    () => `~~~\n${phrase()}\n~~~`, () => `    ${phrase().replace(/\n/g, ' ')}`, () => `[^n]: ${phrase()}`, () => '[r]: http://x.y',
    () => `<div>${phrase()}</div>`, () => `* ${phrase()}\n\n  ${phrase()}`, () => `---`,
      ])();
      if (!plain || !generates.test(made)) return made;
    }
  };
  let kept = 0;
  let left = 0;
  let checked = 0;
  for (let round = 0; round < 400; round += 1) {
    plain = round % 2 === 0;
    const source = Array.from({ length: 4 + random(8) }, block).join('\n\n') + '\n';
    const { worker, done, pages } = scanDocument(source, { chunkChars: 1 << 16 });
    const { resolveFootnoteAssignments, settleParts } = vm.runInContext('self.MarkdownVisionScanIndex', worker.context);
    settleParts(pages);
    worker.post({ type: 'page-context-start', id: 1, documentId: 'doc', revision: 0 });
    for (const page of pages) {
      if (page.part) continue;
      const text = source.slice(page.sourceStart, page.sourceEnd);
      const request = { type: 'search-page', id: 2, documentId: 'doc', revision: 0, sourceStart: page.sourceStart, source: text,
        headings: page.headingAssignments || [], footnotes: resolveFootnoteAssignments(page.footnoteAssignments || [], done.footnoteIds),
        references: referencesIn(text, done.references), part: null, options: { locale: 'en' }, locale: 'en', from: 0 };
      worker.messages.length = 0;
      worker.post({ ...request, query: 'x', returnText: true });
      const result = worker.messages.at(-1);
      assert.equal(result.type, 'page-searched', `${JSON.stringify(text)}: ${result.message || ''}`);
      const rendered = result.needsDom ? null : result.fullText ?? result.text;
      const queries = [];
      for (const line of (rendered ?? text).split('\n')) {
        for (let sample = 0; sample < 6 && line.trim(); sample += 1) {
          const start = random(line.length);
          queries.push(line.slice(start, start + 1 + random(12)).trim());
        }
      }
      for (let sample = 0; sample < 6; sample += 1) queries.push(choose(words) + choose(['', choose(words)]));
      for (const query of queries) {
        if (!query) continue;
        for (const locale of ['en', 'de', 'el', 'tr']) {
          const may = pageMayMatch(text, query, locale);
          if (rendered === null) {
            assert.ok(may, `a page left to the DOM is searched: ${JSON.stringify({ text, query })}`);
            continue;
          }
          checked += 1;
          if (caseInsensitivePositions(rendered, query, locale).length) {
            assert.ok(may, `a page with a match is searched: ${JSON.stringify({ text, rendered, query, locale })}`);
          } else if (may) kept += 1;
          else left += 1;
        }
      }
      // The worker leaves such a page out the same way.
      const absent = queries.find((query) => query && !pageMayMatch(text, query, 'en'));
      if (absent) {
        worker.messages.length = 0;
        worker.post({ ...request, query: absent });
        assert.deepEqual([worker.messages.at(-1).skipped, worker.messages.at(-1).text], [true, '']);
      }
    }
  }
  // Pages without a match are left out, though markup this dense keeps most.
  assert.ok(checked > 50000 && left > 1000, `of ${checked} pages, without a match: ${left} left out, ${kept} searched`);
}

pageFilterKeepsEveryMatch();
workerSearchesPages().then(() => console.log('Rendered search tests passed.'), (error) => {
  console.error(error);
  process.exitCode = 1;
});
