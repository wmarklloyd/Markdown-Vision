'use strict';

// The scan index replaces the full context pass when a document opens. Each
// page it reports must parse on its own exactly as it does inside the whole
// document, and its heading assignments and reference definitions must equal
// the whole document's. Documents it cannot index exactly must be reported
// as ineligible, never indexed wrongly. Blocks too long for one page come in
// pieces that join up to what the whole document shows.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const context = vm.createContext({ TextEncoder, TextDecoder, Uint8Array, Uint32Array, Int32Array, performance });
context.self = context;
context.globalThis = context;
for (const script of ['vendor/markdown-it.js', 'vendor/markdown-it-footnote.js', 'vendor/highlight.min.js',
  'code-highlighting.js', 'markdown-rendering.js', 'markdown-scan-index.js', 'markdown-context-index.js']) {
  const filename = path.join(root, 'src/web', script);
  vm.runInContext(fs.readFileSync(filename, 'utf8'), context, { filename });
}
const { decorateMarkdown, applyHeadingAssignments, applyFootnoteAssignments, headingText, configureGfmLinks } = context.markdownVisionRendering;
const { MarkdownScanIndex, HeadingIdSet, resolveFootnoteAssignments, renderFootnoteBody, planRegionScan,
  mergeRegionScan, mergeRegionAliases, sameFootnotes, adoptFootnotes, renumberHeadings, adoptHeadingIds, HeadingTable, assignRegionHeadingIds, editsBetween, composeEditSpan,
  parsePage, isTextPart, renderTextPart, settleParts } = context.MarkdownVisionScanIndex;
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

// Scans as the Reader does: a pass that learned a fact too late is repeated
// with it.
function scan(source, pageChars, next = Math.random, options = {}) {
  for (let facts = null, passes = 1; ; passes += 1) {
    const pages = [];
    const index = new MarkdownScanIndex({ parser, headingText, pageChars, maxPageChars: 1024 * 1024,
      ...options, facts, onPage: (page) => pages.push(page) });
    for (let position = 0; position < source.length;) {
      const size = 1 + Math.floor(next() * 97) * (options.pushScale || 1);
      index.push(source.slice(position, position + size));
      position += size;
    }
    const result = index.finish();
    if (!result?.again) return { index, pages, result, passes };
    assert.ok(passes < 3, `at most three passes: ${JSON.stringify(result.again.reason)}`);
    facts = result.again;
  }
}

function renderWhole(source) {
  const env = {};
  const tokens = parser.parse(source, env);
  decorateMarkdown(tokens, source.split('\n'), 'en', 'Task', {});
  return { env, tokens, html: parser.renderer.render(tokens, parser.options, env) };
}

const FenceToken = parser.parse('a', {})[0].constructor;
const escapeHtml = (value) => parser.utils.escapeHtml(value);
const plainText = (html) => parser.utils.unescapeAll(html.replace(/<[^>]*>/g, '').replace(/\\/g, '\\\\'));

const lineOffsets = (source) => {
  const offsets = [0];
  for (let at = source.indexOf('\n'); at >= 0; at = source.indexOf('\n', at + 1)) offsets.push(at + 1);
  return offsets;
};

// The tokens without the blocks that start where isWritten.
function blocksOutside(source, tokens, isWritten, base = 0) {
  const offsets = lineOffsets(source);
  // Whether each open block is left out.
  const open = [];
  let footer = false;
  return tokens.filter((token) => {
    footer ||= token.type === 'footnote_block_open';
    if (footer) return true;
    if (token.nesting === -1) return !open.pop();
    const written = token.map ? isWritten(base + offsets[token.map[0]]) : Boolean(open.at(-1));
    if (token.nesting === 1) open.push(written);
    return !written;
  });
}

// The whole document's blocks that the scan shows as they are written, at
// least in part. unread is set where such text holds something that numbers
// or names other text, so that the rest cannot equal the whole document's.
function writtenRanges(source, whole, pages) {
  const ranges = [];
  const offsets = lineOffsets(source);
  const starts = new Map(whole.tokens.filter((token) => token.level === 0 && token.nesting !== -1 && token.map)
    .map((token) => [offsets[token.map[0]], token.type]));
  // Text that is not a whole paragraph (a very long line inside another
  // block) is not what the whole document shows there either.
  const written = [];
  let type = null;
  // Nor is formatting cut by a piece's end.
  const formatted = new Set();
  let first = null;
  for (const page of pages) {
    if (page.part?.kind !== 'inline') continue;
    if (page.part.first) first = page;
    if (/[\[\]`*_<&\\!^:~]|\t| {2}/.test(source.slice(page.sourceStart, page.sourceEnd))) formatted.add(first);
  }
  for (const page of pages) {
    if (page.part?.kind !== 'source' && page.part?.kind !== 'inline') continue;
    if (page.part.first) type = formatted.has(page) ? null : starts.get(page.sourceStart);
    // A line too long for a page is not read as the start of a code block,
    // and one inside another block leaves what follows it outside that block.
    if (page.part.kind === 'inline' && page.part.first && !starts.has(page.sourceStart)) ranges.unread = true;
    if (page.part.kind === 'inline' && page.part.first && /^ {0,3}(?:`{3}|~{3})/.test(source.slice(page.sourceStart))) ranges.unread = true;
    // An underline makes a heading of the text before it.
    if (type === 'heading_open' || (page.part.done && /^ {0,3}(?:=+|-+)\s*(?:\n|$)/.test(source.slice(page.sourceEnd)))) ranges.unread = true;
    if (page.part.kind === 'inline' && type === 'paragraph_open') continue;
    written.push(page);
    if (type !== 'html_block' && /#|\[\^|\^\[|\]:|<\w/.test(source.slice(page.sourceStart, page.sourceEnd))) ranges.unread = true;
  }
  if (!written.length) return ranges;
  for (const token of whole.tokens) {
    if (token.level !== 0 || token.nesting === -1 || !token.map) continue;
    const start = offsets[token.map[0]];
    const end = offsets[token.map[1]] ?? source.length;
    if (written.some((page) => page.sourceStart < end && page.sourceEnd > start)) ranges.push({ start, end });
  }
  // Text of a footnote's definition is not in the whole document's blocks.
  if (!written.every((page) => ranges.some((range) => page.sourceStart < range.end && page.sourceEnd > range.start))) ranges.unread = true;
  return ranges;
}

function check(source, pageChars, label, next, options = {}) {
  const { index, pages, result } = scan(source, pageChars, next, options);
  if (!result) return index.reason;
  verifyPages(source, pages, result, label);
  return null;
}

// Renders each page as the Reader does and compares the result, the heading
// IDs and the references with the whole document's.
function verifyPages(source, pages, result, label, footer = null) {
  const whole = renderWhole(source);
  settleParts(pages);
  let cursor = 0;
  let html = '';
  // The pieces of a long block are joined again: the pieces of a list, quote
  // or table without the tags that open and close it in between, and the text
  // of the others in one token like the whole document's.
  let open = null;
  const asWritten = writtenRanges(source, whole, pages);
  const isWritten = (offset) => asWritten.some((range) => offset >= range.start && offset < range.end);
  if (asWritten.unread) return false;
  assert.deepEqual(plain(result.references), plain(whole.env.references || {}), `${label}: references`);
  const ids = [];
  for (const page of pages) {
    assert.equal(page.sourceStart, cursor, `${label}: pages are contiguous`);
    cursor = page.sourceEnd;
    const text = source.slice(page.sourceStart, page.sourceEnd);
    const { part } = page;
    // A list ends early where one of its items is shown as written.
    if (open?.start !== undefined && isWritten(page.sourceStart) && isTextPart(part) && part.first) open = null;
    assert.equal(Boolean(part && !part.first), Boolean(open), `${label}: page ${page.sourceStart} continues a block`);
    if (part && open) assert.equal(part.kind, open.kind, `${label}: page ${page.sourceStart} continues its block`);
    // As the Reader renders a page: footnote labels from its assignments,
    // definitions and the page's own footer dropped.
    const footnotes = resolveFootnoteAssignments(page.footnoteAssignments, result.footnotes?.ids);
    const refs = Object.create(null);
    for (const entry of footnotes) if (entry.label !== null) refs[`:${entry.label}`] = -1;
    const env = { references: result.references, footnotes: { refs } };
    for (const range of page.contextRanges) {
      assert.ok(range.start >= page.sourceStart && range.end <= page.sourceEnd && range.end > range.start,
        `${label}: context range inside its page`);
    }
    if (isTextPart(part)) {
      if (!open) open = { kind: part.kind, text: '', inTable: false };
      const rendered = renderTextPart(parser, text, part, env, page.sourceStart, { escapeHtml });
      const shown = plainText(rendered).replace(/\r/g, '');
      if (part.kind === 'code') {
        const body = text.slice(part.bodyOffset, part.bodyOffset + part.bodyLength);
        assert.equal(part.visibleStart, open.read || 0, `${label}: code position`);
        open.read = (open.read || 0) + body.length;
        open.text += shown;
        if (part.done) {
          const token = Object.assign(new FenceToken('fence', 'code', 0), { content: open.text, info: part.info, block: true });
          assert.equal(Boolean(part.terminalNewline), open.text.endsWith('\n'), `${label}: code ending`);
          html += parser.renderer.render([token], parser.options, env);
        }
      } else if (part.kind === 'inline') {
        // The pieces join as they are, but for the spaces around a line's end
        // that a cut beside it leaves; a browser shows those as nothing.
        if (/^\r?\n/.test(text)) open.text = open.text.trimEnd();
        open.text += open.text.endsWith('\n') ? shown.replace(/^ +/, '') : shown;
        if (part.done && !isWritten(page.sourceStart)) html += `<p>${escapeHtml(open.text.trim())}</p>\n`;
      } else {
        assert.equal(shown, text.replace(/\r/g, ''), `${label}: text is shown as written`);
      }
      if (part.done) open = null;
      continue;
    }
    const tokens = parsePage(parser, text, env, part);
    const footer = tokens.findIndex((token) => token.type === 'footnote_block_open');
    if (footer >= 0) tokens.length = footer;
    decorateMarkdown(tokens, text.split('\n'), 'en', 'Task', {});
    assert.ok(applyFootnoteAssignments(tokens, footnotes),
      `${label}: page ${page.sourceStart} footnotes match ${JSON.stringify(footnotes)}`);
    assert.ok(applyHeadingAssignments(tokens, page.headingAssignments),
      `${label}: page ${page.sourceStart} headings match ${JSON.stringify(page.headingAssignments)} `
      + `vs lines ${JSON.stringify(tokens.filter((t) => t.type === 'heading_open').map((t) => t.map[0]))}`);
    if (part) {
      open ||= { kind: part.kind, inTable: false, start: page.sourceStart };
      if (part.kind === 'list' && part.ordinal !== undefined) {
        assert.equal(Number(tokens[0].attrGet('start') ?? 1), part.ordinal, `${label}: list number`);
      }
      const body = tokens.some((token) => token.type === 'tbody_open');
      tokens.splice(0, part.first ? 0 : open.inTable && body ? 2 : 1);
      open.inTable ||= body;
      if (!part.done) tokens.length -= body ? 2 : 1;
      else open = null;
    }
    if (!part || !isWritten(page.sourceStart)) html += parser.renderer.render(part ? tokens : blocksOutside(text, tokens, isWritten, page.sourceStart), parser.options, env);
    for (const entry of page.headingAssignments) ids.push([entry.id, entry.section]);
  }
  assert.equal(open, null, `${label}: the last block is complete`);
  assert.equal(cursor, source.length, `${label}: pages cover the document`);
  if (result.footnotes?.items.length) html += footer ?? renderFooter(source, result);
  const footerAt = whole.tokens.findIndex((t) => t.type === 'footnote_block_open');
  if (asWritten.length) whole.html = parser.renderer.render(blocksOutside(source, whole.tokens, isWritten), parser.options, whole.env);
  const wholeIds = whole.tokens.slice(0, footerAt < 0 ? undefined : footerAt).filter((t) => t.type === 'heading_open')
    .map((t) => [t.attrGet('id'), t.attrGet('data-section-anchor')]);
  assert.deepEqual(plain(ids), plain(wholeIds), `${label}: heading IDs`);
  assert.equal(html, whole.html, `${label}: pages render as the whole document`);
  return true;
}

const touchesDefinitions = (list) => list.some((page) => page.referenceDefinitions > 0);

// One edit, as regionEditsMatchTheWholeDocument describes: returns the edited
// document with its pages, or null where the Reader scans it all again.
function applyRegionEdit({ old, edited, start, end, inserted, pageChars, limits, aliases, noteHeadings, footer }, next, outcomes, label) {
  const plan = planRegionScan(old.pages, start, end, inserted.length);
  if (!plan) { outcomes.fallback += 1; return null; }
  const regionPages = [];
  const region = new MarkdownScanIndex({ parser, headingText, pageChars, maxPageChars: 1024 * 1024, ...limits,
    startOffset: plan.regionStart, references: old.result.references, aliases, noteAliases: old.result.noteAliases, cutAt: plan.cutAt,
    onPage: (page) => regionPages.push(page) });
  for (let position = plan.regionStart; position < edited.length && region.converged === null;) {
    const size = 1 + Math.floor(next() * 97);
    region.push(edited.slice(position, position + size));
    position += size;
  }
  const result = region.finish();
  const oldRegion = old.pages.slice(plan.first, result?.converged === null || !result
    ? old.pages.length : plan.oldIndexAt(result.converged));
  if (!result || touchesDefinitions(regionPages) || touchesDefinitions(oldRegion)) {
    outcomes.fallback += 1;
    return null;
  }
  if (!sameFootnotes(oldRegion, regionPages)) { outcomes.notesChanged += 1; return null; }
  const oldNotes = oldRegion.flatMap((page) => page.footnoteAssignments || []);
  assert.ok(adoptFootnotes(oldNotes, regionPages), `${label}: the same notes pair up`);
  if (old.result.footnotes) outcomes.withNotes += 1;
  if (oldNotes.length) outcomes.notesAdopted += 1;
  // The Reader's path: the region takes the replaced pages' heading IDs
  // when its heading sequence is unchanged, and nothing else is numbered.
  // Otherwise it numbers the classes of heading strings the region
  // touched, unless a later heading is in one of them.
  const rest = result.converged === null ? old.pages.length : plan.oldIndexAt(result.converged);
  const table = new HeadingTable();
  for (const page of old.pages) table.appendPage(page.headingAssignments);
  const unknown = [...aliases.values()].filter((anchor) => anchor === null).length;
  if (!mergeRegionAliases(aliases, old.pages, plan.first, rest, regionPages, table, noteHeadings)) { outcomes.aliasesRefused += 1; return null; }
  if ([...aliases.values()].filter((anchor) => anchor === null).length > unknown) outcomes.aliasesChanged += 1;
  const adopted = adoptHeadingIds(oldRegion.flatMap((page) => page.headingAssignments), regionPages);
  // Headings in the notes take their IDs after the body's.
  if (!adopted && noteHeadings) { outcomes.noteHeadingsRefused = (outcomes.noteHeadingsRefused || 0) + 1; return null; }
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
  const { references, footnotes, noteAliases } = old.result;
  verifyPages(edited, merged, { references, footnotes }, label, footer);
  if (regionPages.some((page) => page.part)) outcomes.withParts = (outcomes.withParts || 0) + 1;
  const carried = { source: edited, pageChars, limits, old: { pages: merged, footer, result: { references, footnotes, noteAliases, noteHeadings, aliasMap: aliases } } };
  outcomes.merged += 1;
  if (result.converged !== null) outcomes.converged += 1;
  return carried;
}

// After an edit, a region scan from the page before the edit to the first
// old page start where it converges, merged with the shifted old pages and
// renumbered, must render as the whole edited document, with the footer of
// before the edit. Edits that touch reference definitions, change footnotes
// or change links that give headings their IDs take a full scan in the
// Reader; so they do here.
// Each document takes several edits, each from the last one's pages.
function regionEditsMatchTheWholeDocument() {
  const next = random(Number(process.env.SCAN_INDEX_SEED || 20261218));
  const count = Number(process.env.SCAN_INDEX_EDITS || 3000);
  const outcomes = { merged: 0, adopted: 0, numbered: 0, renumbered: 0, converged: 0, fallback: 0, ineligible: 0,
    withAliases: 0, aliasesChanged: 0, aliasesRefused: 0, chained: 0, withNotes: 0, notesChanged: 0, notesAdopted: 0 };
  const snippet = (pool = next() < 0.15 ? FOOTNOTE_SNIPPETS : next() < 0.06 ? LATE_SNIPPETS : SNIPPETS) => pool[Math.floor(next() * pool.length)];
  let carried = null;
  for (let documentIndex = 0; documentIndex < count; documentIndex += 1) {
    let source, pageChars, old, limits;
    if (carried && next() < 0.7) {
      ({ source, pageChars, old, limits } = carried);
      outcomes.chained += 1;
    } else {
      const long = next() < 0.3;
      const parts = [];
      const length = 4 + Math.floor(next() * 30);
      for (let index = 0; index < length; index += 1) {
        parts.push(long && next() < 0.2 ? longBlock(next) : snippet());
        parts.push(next() < 0.7 ? '\n\n' : next() < 0.8 ? '\n' : '\n\n\n');
      }
      source = parts.join('');
      pageChars = 8 + Math.floor(next() * 200);
      limits = long ? longLimits(next) : {};
      old = scan(source, pageChars, next, limits);
      settleParts(old.pages);
    }
    carried = null;
    if (!old.result) { outcomes.ineligible += 1; continue; }
    const footer = old.footer ?? (old.result.footnotes?.items.length ? renderFooter(source, old.result) : null);
    const { aliasMap: aliases, noteHeadings } = old.result;
    if (noteHeadings) outcomes.withNoteHeadings = (outcomes.withNoteHeadings || 0) + 1;
    if (aliases.size) outcomes.withAliases += 1;
    // An edit: replace a random span with text, a snippet, a line break or nothing.
    const start = Math.floor(next() * (source.length + 1));
    const end = Math.min(source.length, start + (next() < 0.5 ? 0 : Math.floor(next() * 40)));
    const roll = next();
    const inserted = roll < 0.25 ? '' : roll < 0.5 ? 'x' : roll < 0.65 ? '\n' : roll < 0.8 ? '\n\n'
      : snippet() + (next() < 0.5 ? '\n\n' : '');
    const edited = source.slice(0, start) + inserted + source.slice(end);
    const label = `region edit ${documentIndex} (pageChars ${pageChars}, ${JSON.stringify(limits)}) [${start}, ${end}) -> ${JSON.stringify(inserted)} `
      + `in ${JSON.stringify(source)}`;
    carried = applyRegionEdit({ old, edited, start, end, inserted, pageChars, limits, aliases, noteHeadings, footer }, next, outcomes, label);
  }
  assert.ok(outcomes.merged > count * 0.4, `most edits merge: ${JSON.stringify(outcomes)}`);
  assert.ok(outcomes.adopted > outcomes.merged * 0.5, `most merges keep their heading IDs: ${JSON.stringify(outcomes)}`);
  assert.ok(outcomes.withNotes > count * 0.05 && outcomes.notesAdopted > 0 && outcomes.notesChanged > 0,
    `footnotes are covered: ${JSON.stringify(outcomes)}`);
  assert.ok(outcomes.numbered > 0, `some heading edits number only their region: ${JSON.stringify(outcomes)}`);
  assert.ok(outcomes.converged > outcomes.merged * 0.15, `many region scans converge early: ${JSON.stringify(outcomes)}`);
  assert.ok(outcomes.withAliases > count * 0.1 && outcomes.aliasesChanged > 0 && outcomes.aliasesRefused > 0,
    `links that name headings are covered: ${JSON.stringify(outcomes)}`);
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
    const text = item.sourceEnd === undefined ? '' : source.slice(item.sourceStart, item.sourceEnd);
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
  '> quoted line\n> - ', '> - item\n>   - ', '> quoted\n> ===',
  'Plain paragraph text.', 'Paragraph with `code` and **bold** and *em*.', 'Text with [link](https://example.test/x).',
  'Uses [ref one][r1] and [r2].', 'Inline <span id="inline-anchor">html</span> here.', 'Go to [Custom Title](#chosen-id).', '## Custom Title', 'See [Repeated](#repeated), then [Title](#title).',
  'See [repeated](#again) and [elsewhere](#title).', '[Elsewhere](#nowhere)', '## Elsewhere',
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
  'Uses [^self].', '[^self]: See [^self] and [^1] again.', '[^head]: A note\n\n    ## Repeated\n\n    ### 3. Numbered',
  '[^head]:\n    ## Custom Title', 'Uses [^head].', '- item\n\n  [^deep]: Deep\n\n      more\n\n          code',
  '1. a\n   - b\n\n     [^deep]: Deeper ^[with a note].\n\n         # 3. Deep heading', 'Uses [^deep].',
  '> - quoted\n>\n>   [^deep]: In a quoted list\n>\n>       and more', '[^outer]: Outer [^1]\n\n    [^deep]: Inner [^two]\n\n    Rest [^1]',
  '[^outer]: Plain outer.', 'Uses [^outer].', '[^outer]: Two\n\n    - [^deep]: in a list\n\n    [^li]: second\n\n    ## Title',
  '[^link]: Back to [Custom Title](#chosen-id) and [Elsewhere](#elsewhere).', 'Uses [^link].',
];
// Text that depends on something defined elsewhere, perhaps later.
const LATE_SNIPPETS = [
  '## Heading[^missing]', '## Heading[^1]', '[local]: #somewhere', 'See [local] and [Repeated][local].', '## [local]', '## Local',
  '[Custom Title][local]', '[Custom\nTitle][local]', '[Title][lo\ncal]', '> [Elsewhere\n> ][LOCAL]', '[a [Title] b][local]',
  '[\\Title][local]', '- [Title][]\n\n[title]: #by-itself', '[Elsewhere]: <#angle>', 'Text [foo[^missing]](#foo-target) end.',
  'Text [foo[^missing]][local] end.', '## foo[^missing]', 'Uses[^ln].', '[^ln]: A note with [Repeated][local] and [Title](#note-title).',
  'An inline ^[note with [Custom Title](#inline-note)].', 'Inline ^[note with [Title][local]].',
  '## Late Title\n\n[Late Title](#late-target)', '## Later [ref][r8]\n\n[r8]: https://example.test/r8', '[r8]: #r8-local',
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
      const pool = roll < 0.11 ? FOOTNOTE_SNIPPETS : roll < 0.22 ? LATE_SNIPPETS : SNIPPETS;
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

// markdown-it numbers a note inside an inline note wrongly (the two share a
// number and the inner text is lost), so these have expected results.
function notesInsideInlineNotesAreNumbered() {
  const rendered = (source) => {
    const { pages, result } = scan(source, 64);
    assert.ok(result, source);
    const footer = renderFooter(source, result);
    return { page: pages.flatMap((page) => resolveFootnoteAssignments(page.footnoteAssignments, result.footnotes.ids).map((entry) => entry.id + 1)),
      notes: [...footer.matchAll(/<li id="fn(\d+)"[^>]*>([^]*?)<\/li>/g)].map((match) => match[2]
        .replace(/<a href="#fnref[^>]*>[^<]*<\/a>/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()) };
  };
  assert.deepEqual(plain(rendered('A^[outer ^[inner] end] and B^[last].\n')),
    { page: [1, 3], notes: ['outer [2] end', 'inner', 'last'] });
  assert.deepEqual(plain(rendered('A^[see [^1] and ^[x ^[y]]]. B[^1].\n\n[^1]: Note ^[z].\n')),
    { page: [1, 2], notes: ['see [2] and [3]', 'Note [5].', 'x [4]', 'y', 'z'] });
}

// A block that is long for limits this small (see longLimits).
function longBlock(next) {
  const pick = (items) => items[Math.floor(next() * items.length)];
  const words = (count) => Array.from({ length: count }, () => pick(['alpha', 'beta', 'gamma', 'delta', 'one', 'two', 'x'])).join(' ');
  const inline = () => pick([words(3), 'with `code` and **bold**', '[ref][r1] text', 'note[^1]', '[link](/x)', '[two][r2]', 'Again[^two]',
    'Go to [Title](#chosen)', 'a &amp; b <i>c</i>']);
  const many = (least, most, make) => Array.from({ length: least + Math.floor(next() * (most - least)) }, make);
  const indent = (text, by) => text.replace(/\n(?=[^\n])/g, '\n' + by);
  const item = () => pick([inline, inline, inline, () => `${inline()}\n${inline()}`, () => '# ' + words(2), () => '[ ] ' + words(2),
    () => `${words(2)}\n\n${inline()}`, () => `${words(1)}\n- ${inline()}\n- [x] ${words(1)}`, () => `${fence}\n${words(2)}\n\ny\n${fence}`,
    () => `${words(1)}\n\n[^two]: Listed note.`])();
  switch (pick(['bullets', 'ordered', 'ordered', 'table', 'quote', 'fence', 'paragraph', 'line', 'html', 'definitions', 'huge item', 'indented'])) {
    case 'bullets': {
      const marker = pick(['-', '*', '+']);
      const gap = next() < 0.3 ? 0.2 : 0;
      return many(4, 40, () => `${marker} ${indent(item(), '  ')}${next() < gap ? '\n' : ''}`).join('\n').trimEnd();
    }
    case 'ordered': {
      let number = Math.floor(next() * 50);
      const mark = pick(['.', ')']);
      const gap = next() < 0.3 ? 0.2 : 0;
      return many(4, 40, () => { const lead = `${number++}${mark} `; return lead + indent(item(), ' '.repeat(lead.length)) + (next() < gap ? '\n' : ''); })
        .join('\n').trimEnd();
    }
    case 'table': {
      const cell = () => inline().replace(/\|/g, '');
      return `| ${cell()} | B |\n| :-- | --: |\n` + many(0, 50, () => pick([() => `| ${cell()} | ${cell()} |`, () => `${words(1)} | ${words(1)}`, () => `| ${cell()} |`])()).join('\n');
    }
    case 'quote': return many(3, 25, () => '> ' + item().replace(/^\[!.*/, '').split('\n').join('\n> ') + pick(['\n>', '\n>', '', '\nlazy words'])).join('\n');
    case 'fence': {
      const mark = pick([fence, '~~~~', '   ' + fence]);
      const lines = many(5, 90, () => pick([() => words(4), () => '', () => '   indented', () => '# no heading', () => '<b> & "q"', () => words(60), () => '[^1]: no'])());
      return mark + pick(['js', '', 'text extra words', 'made&up']) + '\n' + lines.join('\n') + (next() < 0.9 ? '\n' + mark : '');
    }
    case 'paragraph': return many(5, 70, () => words(8)).join('\n');
    case 'line': return words(20 + Math.floor(next() * 600));
    case 'html': return pick(['<div>\n' + many(5, 60, () => `<p>${words(3)}</p>`).join('\n') + '\n</div>',
      '<!--\n' + many(5, 60, () => pick([words(5), '', '# hidden'])).join('\n') + '\n-->']);
    case 'definitions': return many(5, 40, () => `[${words(2)} ${Math.floor(next() * 999)}]: https://example.test/${Math.floor(next() * 999)}${next() < 0.3 ? '\n  "' + words(2) + '"' : ''}`).join('\n');
    case 'huge item': return `- ${words(10)}\n${many(5, 60, () => '  ' + words(6)).join('\n')}`;
    default: return '    ' + many(5, 60, () => words(6)).join('\n    ');
  }
}

// Limits small enough that ordinary blocks are cut into pieces.
function longLimits(next) {
  const maxPageChars = 60 + Math.floor(next() * 400);
  return { maxPageChars, partChars: 20 + Math.floor(next() * maxPageChars / 2), maxWholeChars: maxPageChars * (1 + Math.floor(next() * 4)) };
}

function longBlocksMatchTheWholeDocument() {
  const next = random(Number(process.env.SCAN_INDEX_SEED || 20261219));
  const count = Number(process.env.SCAN_INDEX_LONG || 1500);
  const kinds = {};
  let verified = 0;
  for (let documentIndex = 0; documentIndex < count; documentIndex += 1) {
    const parts = [];
    for (let index = 0, length = 1 + Math.floor(next() * 5); index < length; index += 1) {
      parts.push(longBlock(next));
      parts.push('\n\n');
      if (next() < 0.6) parts.push(SNIPPETS[Math.floor(next() * SNIPPETS.length)], next() < 0.8 ? '\n\n' : '\n');
    }
    if (next() < 0.5) parts.push('[r1]: https://example.test/r1\n[^1]: The note.\n');
    let source = parts.join('');
    if (next() < 0.5) source = source.trimEnd();
    if (next() < 0.1) source = source.replace(/\n/g, '\r\n');
    const pageChars = 8 + Math.floor(next() * 100);
    const limits = longLimits(next);
    const label = `long document ${documentIndex} (pageChars ${pageChars}, ${JSON.stringify(limits)}): ${JSON.stringify(source)}`;
    const { index, pages, result } = scan(source, pageChars, next, limits);
    assert.ok(result, `${label}: ${index.reason}`);
    if (verifyPages(source, pages, result, label)) verified += 1;
    for (const { part } of pages) if (part) kinds[part.kind] = (kinds[part.kind] || 0) + 1;
    for (const page of pages) {
      const size = page.sourceEnd - page.sourceStart;
      assert.ok(size <= 2 * limits.maxWholeChars + 1000, `${label}: page ${page.sourceStart} holds ${size} characters`);
    }
  }
  for (const kind of ['code', 'list', 'table', 'quote', 'inline', 'source']) assert.ok(kinds[kind] > count / 20, `${kind} pieces are covered: ${JSON.stringify(kinds)}`);
  assert.ok(verified > count * 0.8, `most documents are compared in full: ${verified}`);
  return { count, verified, kinds };
}

// Sizes at the limits the app uses: every document is indexed, in pages and
// time that stay bounded.
function oversizedBlocksAreIndexed() {
  const mib = 1024 * 1024;
  const fill = (text, size) => text.repeat(Math.ceil(size / text.length));
  const picture = `![Picture](data:image/png;base64,${fill('iVBORw0KGgo', 3 * mib)})`;
  const cases = {
    code: [`${fence}js\n${fill('const value = 1;\n', 6 * mib)}${fence}\n\n# After\n`, 'code'],
    'code on one line': [`${fence}\n${fill('0123456789', 6 * mib)}\n${fence}\n\n# After\n`, 'code'],
    list: [fill('- An item with **bold** text\n', 6 * mib) + '\n# After\n', 'list'],
    table: ['| A | B |\n|---|---|\n' + fill('| one | `two` |\n', 6 * mib) + '\n# After\n', 'table'],
    quote: [fill('> A paragraph\n>\n', 6 * mib) + '\n# After\n', 'quote'],
    'quote of one paragraph': [fill('> one line\n', 6 * mib) + '\n# After\n', 'source'],
    line: [fill('words on a line ', 6 * mib) + '\n\n# After\n', 'inline'],
    paragraph: [fill('words on many lines\n', 6 * mib) + '\n# After\n', 'inline'],
    html: ['<div>\n' + fill('<p>text</p>\n', 6 * mib) + '</div>\n\n# After\n', 'source'],
    picture: [`Before\n\n${picture}\n\n# After\n`, undefined],
    'picture in a list': [`- one\n- ${picture}\n- three\n\n# After\n`, undefined],
    definitions: [Array.from({ length: 60000 }, (_, index) => `[reference ${index}]: https://example.test/${index}\n`).join('') + '\n# After\n', undefined],
  };
  const outcomes = {};
  for (const [name, [source, kind]] of Object.entries(cases)) {
    const started = performance.now();
    const { index, pages, result } = scan(source, 64 * 1024, random(3), { pushScale: 4096 });
    assert.ok(result, `${name}: ${index.reason}`);
    let cursor = 0;
    for (const page of pages) { assert.equal(page.sourceStart, cursor, `${name}: contiguous`); cursor = page.sourceEnd; }
    assert.equal(cursor, source.length, `${name}: complete`);
    assert.ok(pages.some((page) => page.part?.kind === kind), `${name}: ${kind} pages`);
    const heading = pages.flatMap((page) => page.headingAssignments);
    assert.deepEqual(plain(heading.map((entry) => entry.id)), ['after'], `${name}: what follows is read as usual`);
    const longest = Math.max(...pages.map((page) => page.sourceEnd - page.sourceStart));
    assert.ok(longest <= (name.startsWith('picture') ? 4 * mib : 1.5 * mib), `${name}: longest page ${longest}`);
    const milliseconds = Math.round(performance.now() - started);
    assert.ok(milliseconds < 30000, `${name}: ${milliseconds} ms`);
    outcomes[name] = { pages: pages.length, longest, milliseconds };
  }
  return outcomes;
}

// Beyond its budgets the scan still indexes every page.
function budgetsDoNotStopTheScan() {
  const count = 400;
  const source = Array.from({ length: count }, (_, index) => `## Heading ${index % 7}\n\n[word ${index}][]\n\n[word ${index}]: https://example.test/${index}\n`).join('\n');
  const pages = [];
  const scanner = new MarkdownScanIndex({ parser, headingText, pageChars: 200, maxPageChars: 4096,
    maxReferenceBytes: 20_000, maxHeadingIdBytes: 2_000, onPage: (page) => pages.push(page) });
  scanner.push(source);
  const result = scanner.finish();
  assert.ok(result, `indexed: ${scanner.reason}`);
  assert.equal(pages.at(-1).sourceEnd, source.length);
  const ids = pages.flatMap((page) => page.headingAssignments.map((entry) => entry.id));
  assert.equal(ids.length, count);
  assert.equal(new Set(ids).size, count, 'every heading has its own ID');
  const defined = Object.keys(result.references).length;
  assert.ok(defined > 50 && defined < count, `the first definitions count: ${defined}`);
}

// A JSON file is one code block from start to end.
function plainCodeIsOneBlock() {
  const next = random(11);
  for (const lines of [0, 3, 40, 400]) {
    const source = Array.from({ length: lines }, (_, index) => `  "${index}": "${fence}"`).join('\n') + (lines === 40 ? '\n' : '');
    const { pages, result } = scan(source, 64, next, { plainCode: 'json', maxPageChars: 1000, partChars: 100 });
    assert.ok(result);
    const shown = pages.map((page) => {
      assert.equal(page.part.info, 'json');
      return plainText(renderTextPart(parser, source.slice(page.sourceStart, page.sourceEnd), page.part, {}, page.sourceStart, { escapeHtml }));
    });
    assert.equal(shown.join(''), source);
    assert.ok(lines === 400 ? pages.length > 20 : pages.length <= 1, `${lines} lines: ${pages.length} pages`);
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

// The editor's context classifies one scan page at a time from its own
// source. Answers must equal those of an index built from the whole
// document's scan, wherever the caret or selection is, and whichever pages
// are cached.
async function scanContextMatchesWholeScan() {
  const { MarkdownContextIndex, ScanContextIndex } = context.MarkdownVisionMarkdownContext;
  const next = random(Number(process.env.SCAN_INDEX_SEED || 20261218));
  const pick = (items) => items[Math.floor(next() * items.length)];
  const outcomes = { documents: 0, queries: 0, blocked: 0, classified: 0, evicted: 0 };
  for (let documentIndex = 0; documentIndex < 120; documentIndex += 1) {
    const parts = [];
    const length = 8 + Math.floor(next() * 60);
    for (let index = 0; index < length; index += 1) {
      parts.push(SNIPPETS[Math.floor(next() * SNIPPETS.length)]);
      parts.push(next() < 0.7 ? '\n\n' : '\n');
    }
    const source = parts.join('');
    const pageChars = 16 + Math.floor(next() * 400);
    const pages = [];
    const whole = new MarkdownScanIndex({ parser, headingText, pageChars, maxPageChars: 1024 * 1024,
      maxContextRanges: Number.MAX_SAFE_INTEGER, onPage: (page) => pages.push(page) });
    whole.push(source);
    if (!whole.finish() || pages.some((page) => page.contextOverflow)) continue;
    outcomes.documents += 1;
    const pinned = new Map();
    const store = { revision: 0, length: source.length,
      retainRevision(revision) { pinned.set(revision, (pinned.get(revision) || 0) + 1);
        return () => pinned.set(revision, pinned.get(revision) - 1); },
      async sameSourceRange() { return true; } };
    const reference = new MarkdownContextIndex(store, 0, { maxRanges: 1e7 });
    for (const page of pages) reference.addPage(page.sourceStart, page.sourceEnd, page.contextRanges);
    reference.markComplete();
    const classify = async (start, end) => {
      outcomes.classified += 1;
      const ranges = [];
      const one = new MarkdownScanIndex({ parser, headingText, pageChars: end - start + 1, maxPageChars: 1024 * 1024,
        startOffset: start, maxContextRanges: Number.MAX_SAFE_INTEGER,
        onPage: (page) => { for (const range of page.contextRanges) ranges.push(range); } });
      one.push(source.slice(start, end));
      one.finish();
      return ranges;
    };
    let ready = 0;
    const maxCachedPages = 1 + Math.floor(next() * 4);
    const index = new ScanContextIndex(store, 0, { pageStarts: Float64Array.from(pages, (page) => page.sourceStart),
      length: source.length, classify, onPageReady: () => { ready += 1; }, maxCachedPages });
    assert.equal(pinned.get(0), 1, 'the index holds its revision');
    const ask = async (start, end, options) => {
      for (let attempt = 0; attempt < 70; attempt += 1) {
        const result = index.query(start, end, 0, options);
        if (result.reason !== 'index-incomplete') return result;
        const before = ready;
        while (ready === before) await new Promise((resolve) => setTimeout(resolve, 0));
      }
      throw new Error('a page was never classified');
    };
    for (let query = 0; query < 40; query += 1) {
      const start = Math.floor(next() * (source.length + 1));
      const end = next() < 0.5 ? start : Math.min(source.length, start + Math.floor(next() * 200));
      const options = next() < 0.2 ? { dependenciesOnly: true } : {};
      const actual = await ask(start, end, options);
      // The first page a caret at a page start touches is the one before.
      const firstPage = Math.max(0, index._pageAt(start) - (start === end && start > 0 && index.pageStarts[index._pageAt(start)] === start ? 1 : 0));
      const spanned = index._pageAt(start === end ? start : Math.max(start, end - 1)) - firstPage + 1;
      const expected = reference.query(start, end, 0, options);
      if (spanned > maxCachedPages) {
        assert.equal(actual.safe, false, 'a query wider than the page cache is never called safe');
        outcomes.wide = (outcomes.wide || 0) + 1;
        continue;
      }
      assert.deepEqual(plain(actual), plain(expected),
        `document ${documentIndex}, pageChars ${pageChars}, [${start}, ${end}) ${JSON.stringify(options)}: ${JSON.stringify(source.slice(Math.max(0, start - 40), end + 40))}`);
      outcomes.queries += 1;
      if (!actual.safe) outcomes.blocked += 1;
      assert.ok(index.pageRanges.size <= maxCachedPages, 'the page cache stays bounded');
    }
    // An edited document's index keeps the classified pages whose source is
    // unchanged; its answers equal an index of the edited document's scan.
    {
      const at = Math.floor(next() * (source.length + 1));
      const edited = source.slice(0, at) + pick(['x', '\n\n', '`a` ', '# New\n\n', '- item\n']) + source.slice(at);
      const editedPages = [];
      const editedScan = new MarkdownScanIndex({ parser, headingText, pageChars, maxPageChars: 1024 * 1024,
        maxContextRanges: Number.MAX_SAFE_INTEGER, onPage: (page) => editedPages.push(page) });
      editedScan.push(edited);
      if (editedScan.finish() && !editedPages.some((page) => page.contextOverflow)) {
        const texts = new Map([[10, source], [11, edited]]);
        const editStore = { revision: 10, length: source.length, retainRevision: () => () => {},
          sameSourceRange: (left, leftStart, right, rightStart, length) =>
            texts.get(left).slice(leftStart, leftStart + length) === texts.get(right).slice(rightStart, rightStart + length) };
        const classifyIn = (text) => async (start, end) => {
          const ranges = [];
          const one = new MarkdownScanIndex({ parser, headingText, pageChars: end - start + 1, maxPageChars: 1024 * 1024,
            startOffset: start, maxContextRanges: Number.MAX_SAFE_INTEGER,
            onPage: (page) => { for (const range of page.contextRanges) ranges.push(range); } });
          one.push(text.slice(start, end));
          one.finish();
          return ranges;
        };
        let warmed = 0;
        const before = new ScanContextIndex(editStore, 10, { pageStarts: Float64Array.from(pages, (page) => page.sourceStart),
          length: source.length, classify: classifyIn(source), onPageReady: () => { warmed += 1; }, maxCachedPages: 4096 });
        for (const page of pages) {
          while (before.query(page.sourceStart, page.sourceStart + 1, 10).reason === 'index-incomplete') {
            await new Promise((resolve) => setTimeout(resolve, 0));
          }
        }
        editStore.revision = 11;
        editStore.length = edited.length;
        const editedReference = new MarkdownContextIndex(editStore, 11, { maxRanges: 1e7 });
        for (const page of editedPages) editedReference.addPage(page.sourceStart, page.sourceEnd, page.contextRanges);
        editedReference.markComplete();
        let classifiedAfter = 0;
        const after = new ScanContextIndex(editStore, 11, { pageStarts: Float64Array.from(editedPages, (page) => page.sourceStart),
          length: edited.length, classify: async (...args) => { classifiedAfter += 1; return classifyIn(edited)(...args); },
          maxCachedPages: 4096 });
        const adopted = await after.adoptPagesFrom(before);
        outcomes.adopted = (outcomes.adopted || 0) + adopted;
        for (let query = 0; query < 30; query += 1) {
          const start = Math.floor(next() * (edited.length + 1));
          const end = next() < 0.5 ? start : Math.min(edited.length, start + Math.floor(next() * 120));
          let actual;
          for (;;) {
            actual = after.query(start, end, 11);
            if (actual.reason !== 'index-incomplete') break;
            await new Promise((resolve) => setTimeout(resolve, 0));
          }
          const expected = editedReference.query(start, end, 11);
          if (actual.safe || expected.safe || after._pageAt(start === end ? start : end - 1) - after._pageAt(start) < 4096) {
            assert.deepEqual(plain(actual), plain(expected),
              `document ${documentIndex}: after an edit at ${at}, [${start}, ${end}) with ${adopted} pages kept`);
          }
        }
        assert.ok(adopted + classifiedAfter >= 1, 'pages are kept or classified');
        before.dispose();
        after.dispose();
      }
    }
    // A plain edit maps through the edit log; identical source shares pages.
    const atStart = reference.query(0, 0, 0);
    store.revision = 1;
    store.length += 1;
    index.recordEdit({ previousRevision: 0, revision: 1, start: 0, removedText: '', insertedText: 'x' });
    const mapped = await (async () => { for (;;) { const result = index.query(1, 1, 1);
      if (result.reason !== 'index-incomplete') return result; await new Promise((resolve) => setTimeout(resolve, 0)); } })();
    assert.deepEqual(plain(mapped), plain(atStart), 'an edit maps back to the classified revision');
    store.revision = 2;
    store.length -= 1;
    const reused = await index.reuseIdenticalSource(2);
    assert.ok(reused instanceof ScanContextIndex && reused.pageRanges === index.pageRanges, 'identical source shares pages');
    assert.equal(index.rebind(store, { revision: 0 }), false, 'a new store needs a new index');
    index.dispose();
    reused.dispose();
    assert.equal(pinned.get(0), 0, 'dispose releases the revision');
    assert.equal(ScanContextIndex.live.size, 0, 'no index is left holding a revision');
  }
  assert.ok(outcomes.documents > 60 && outcomes.blocked > 0 && outcomes.blocked < outcomes.queries,
    `scan context covers varied documents: ${JSON.stringify(outcomes)}`);
  if (process.env.SCAN_INDEX_VERBOSE) console.log(JSON.stringify(outcomes), JSON.stringify(ScanContextIndex.stats));
  assert.ok(outcomes.adopted > outcomes.documents, `edits keep most classified pages: ${JSON.stringify(outcomes)}`);
  assert.ok(outcomes.wide > 0 && ScanContextIndex.stats.classified > 0,
    `wide queries are covered: ${JSON.stringify(outcomes)} ${JSON.stringify(ScanContextIndex.stats)}`);
  return outcomes;
}

// Between any two revisions of a history with Undo and new edits after it, the
// composed span holds every difference: the text around it is the same.
function editSpansHoldEveryDifference() {
  const next = random(Number(process.env.SCAN_INDEX_SEED || 20261219));
  for (let history = 0; history < 200; history += 1) {
    const texts = [Array.from({ length: 60 }, () => String.fromCharCode(97 + Math.floor(next() * 26))).join('')];
    const edits = new Map();
    for (let revision = 1; revision < 14; revision += 1) {
      const previousRevision = next() < 0.6 ? revision - 1 : Math.floor(next() * revision);
      const text = texts[previousRevision];
      const start = Math.floor(next() * (text.length + 1));
      const removedLength = Math.min(text.length - start, Math.floor(next() * 12));
      const inserted = Array.from({ length: Math.floor(next() * 12) }, () => String(Math.floor(next() * 10))).join('');
      texts.push(text.slice(0, start) + inserted + text.slice(start + removedLength));
      edits.set(revision, { previousRevision, start, removedLength, insertedLength: inserted.length });
    }
    for (let from = 0; from < texts.length; from += 1) {
      for (let to = 0; to < texts.length; to += 1) {
        const span = editsBetween(edits, from, to).reduce((all, edit) => composeEditSpan(all, edit), null);
        if (!span) { assert.equal(texts[from], texts[to]); continue; }
        assert.equal(texts[to].length - texts[from].length, span.delta);
        assert.equal(texts[to].slice(0, span.start), texts[from].slice(0, span.start));
        assert.equal(texts[to].slice(span.end), texts[from].slice(span.end - span.delta));
      }
    }
  }
  assert.equal(editsBetween(new Map([[2, { previousRevision: 1, start: 0, removedLength: 0, insertedLength: 1 }]]), 2, 0), undefined);
  assert.equal(editsBetween(undefined, 0, 1), undefined);
}

editSpansHoldEveryDifference();
headingIdSetIsExact();
notesInsideInlineNotesAreNumbered();
plainCodeIsOneBlock();
budgetsDoNotStopTheScan();
const longBlocks = longBlocksMatchTheWholeDocument();
const oversized = oversizedBlocksAreIndexed();
const generated = generatedDocumentsMatchTheWholeDocument();
const regionEdits = regionEditsMatchTheWholeDocument();
const fixtures = fixturesMatchTheWholeDocument();
const speed = largeDocumentScansQuickly();
scanContextMatchesWholeScan().then((scanContext) => {
  console.log(JSON.stringify({ longBlocks, oversized, generated, regionEdits, fixtures, speed, scanContext }, null, 1));
  console.log('Markdown scan index tests passed.');
}).catch((error) => { console.error(error.stack || error.message); process.exitCode = 1; });
