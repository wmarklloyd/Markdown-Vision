'use strict';

const assert = require('node:assert/strict');
const { MarkdownContextIndex, MarkdownRenderPages } = require('../../src/web/markdown-context-index.js');
const { markdownContextEdit } = require('../../src/web/paged-source-editor.js');

function fixture(options) {
  const store = { revision: 0 };
  const index = new MarkdownContextIndex(store, 0, options);
  return { store, index };
}

(async () => {
  // Finding the page of a footnote reference: by the number shown, which is
  // not the order the notes were met in, and by which reference it is.
  const pages = new MarkdownRenderPages(null, null);
  const note = (ordinal, subId = 0) => ({ ordinal, subId, label: 'n' + ordinal });
  pages.add({ sourceStart: 0, sourceEnd: 10, footnoteAssignments: [note(0), note(2)] });
  pages.add({ sourceStart: 10, sourceEnd: 20 });
  pages.add({ sourceStart: 20, sourceEnd: 30, footnoteAssignments: [note(0, 1), note(3), { ordinal: 4, subId: null, label: null }] });
  pages.add({ sourceStart: 30, sourceEnd: 40, footnoteAssignments: [note(2, 1), note(0, 2)] });
  pages.footnoteIds = new Int32Array([1, -1, 0, 2, 3]);
  const found = [];
  for (const [id, subId] of [[0, 0], [0, 1], [1, 0], [1, 1], [1, 2], [2, 0], [3, 0], [1, 3], [9, 0]]) {
    found.push(await pages.findFootnoteReference(id, subId));
  }
  assert.deepEqual(found, [0, 30, 0, 20, 30, 20, 20, null, null], 'each footnote reference is found on its page');
})().catch((error) => { console.error(error); process.exitCode = 1; });

{
  const { store, index } = fixture();
  store.revision = 1;
  assert.equal(index.recordEdit({ previousRevision: 0, revision: 1, start: 7,
    removedText: '', insertedText: '', removedLength: 1_000_000_000, insertedLength: 5,
    structural: true, global: true }), true);
  const record = index.editsByRevision.get(index.logicalRevisionByExternal.get(1));
  assert.equal(record.removedLength, 1_000_000_000);
  assert.equal(record.insertedLength, 5);
  assert.equal(index.query(0, 0, 1).reason, 'global-syntax-edit');
}

{
  const store = { revision: 0, length: 100 };
  const pages = new MarkdownRenderPages(null, null);
  const page = pages.add({ sourceStart: 0, sourceEnd: 48,
    headingAssignments: [{ line: 1, id: 'heading', section: null }] });
  assert.equal(pages.add({ sourceStart: 48, sourceEnd: 100,
    footnoteAssignments: [{ label: 'x'.repeat(pages.maxBytes) }] }), null,
  'oversized metadata does not consume the page record budget');
  assert.equal(pages.add({ sourceStart: 48, sourceEnd: 100 }) !== null, true);
  assert.ok(pages.bind(store, 0), 'the pages cover the document');
  assert.equal(pages.get(0, 48), page);
  assert.equal(pages.get(0, 49), null, 'page coordinates must match exactly');
  store.revision = 1;
  assert.equal(pages.get(0, 48), null, 'Reader cannot restore a page from stale semantic records');
}

{
  const { store, index } = fixture();
  const references = { target: { href: 'https://first.example/' } };
  assert.equal(index.setDocumentReferences(references), true);
  index.addPage(0, 100);
  index.markComplete();
  store.revision = 1;
  index.recordEdit({ previousRevision: 0, revision: 1, start: 80,
    removedText: 'first', insertedText: 'second', global: true });
  store.revision = 0;
  assert.equal(index.checkout(0), true);
  assert.equal(index.documentReferences, references, 'the definitions stay until the next scan replaces them');
}

{
  const { index } = fixture();
  const base = 4_294_967_300;
  index.addPage(0, base);
  for (let page = 0; page < 150; page += 1) {
    const start = base + page * 4096;
    const ranges = Array.from({ length: 1000 }, (_, n) => ({
      start: start + n * 4, end: start + n * 4 + 2, kind: 'code',
    }));
    assert.equal(index.addPage(start, start + 4096, ranges), true);
  }
  index.markComplete();
  assert.equal(index.ranges.length, 150000, 'the byte-budgeted index retains more than the old 100,000-range cap');
  assert.ok(index.ranges.byteLength <= index.maxRangeBytes, 'allocated typed-array chunks stay within their byte budget');
  const late = base + 149 * 4096 + 999 * 4;
  assert.equal(index.query(late, late + 1).kind, 'code', 'dense ranges beyond 4 GiB retain exact safe-integer offsets');
  assert.equal(index.query(late + 2, late + 3).safe, true, 'plain text between late dense ranges remains editable');
}

{
  const { index } = fixture({ maxRangeBytes: 52 });
  index.addPage(0, 100, [
    { start: 10, end: 20, kind: 'code' }, { start: 30, end: 40, kind: 'link' },
    { start: 50, end: 60, kind: 'html' },
  ]);
  index.markComplete();
  assert.equal(index.ranges.byteLength, 52, 'the allocation respects a deliberately small explicit budget');
  assert.equal(index.query(55, 56).reason, 'range-limit', 'omitted ranges fail closed when the budget is exhausted');
  assert.equal(index.query(80, 90).safe, true, 'known text outside the omitted interval is still available');
}

{
  const { index } = fixture();
  index.addPage(0, 100, [
    { start: 10, end: 90, kind: 'footnote-definition' },
    { start: 10, end: 20, kind: 'footnote-prefix' },
    { start: 20, end: 90, kind: 'footnote-body' },
  ]);
  index.markComplete();
  assert.equal(index.query(30, 35).kind, 'footnote-body',
    'dependency tracking does not make the editable footnote body unavailable');
  assert.equal(index.query(30, 35, 0, { dependenciesOnly: true }).kind, 'footnote-definition',
    'edit invalidation can independently query the complete parser-derived definition');
}

{
  const { index } = fixture();
  assert.equal(index.addPage(0, 300, [
    { start: 40, end: 180, kind: 'code' },
    { start: 210, end: 250, kind: 'table' },
  ]), true);
  assert.deepEqual(index.query(310, 320), { safe: false, kind: 'unknown', reason: 'index-incomplete' });
  assert.deepEqual(index.query(300), { safe: false, kind: 'unknown', reason: 'index-incomplete' },
    'a caret at the current coverage edge stays unknown until the next page or EOF is indexed');
  index.markComplete();
  assert.equal(index.query(10, 20).safe, true, 'ordinary prose is known outside parser context ranges');
  assert.equal(index.query(50, 55).kind, 'code', 'selection overlap blocks code context');
  assert.equal(index.query(180).kind, 'code', 'a caret at the code interval boundary is conservative');
  assert.equal(index.query(200, 220).kind, 'table', 'a selection crossing a context boundary is blocked');
}

{
  const { index } = fixture();
  index.addPage(0, 100, [
    { start: 0, end: 100, kind: 'quote' },
    { start: 40, end: 60, kind: 'code' },
  ]);
  index.markComplete();
  assert.equal(index.query(45, 50).kind, 'code', 'nested code context wins over its surrounding quote interval');
}

{
  const { store, index } = fixture();
  index.addPage(0, 400, [
    { start: 120, end: 300, kind: 'code' },
  ]);
  index.markComplete();
  store.revision = 1;
  index.recordEdit({ previousRevision: 0, revision: 1, start: 30, removedText: '', insertedText: 'ordinary' });
  assert.equal(index.query(130, 140).kind, 'code', 'revisioned neutral edits map offsets without rebasing stored intervals');
  assert.equal(index.query(40, 45).safe, true, 'known prose remains editable after a neutral edit');
  store.revision = 2;
  index.recordEdit({ previousRevision: 1, revision: 2, start: 60, removedText: 'code', insertedText: '`code`',
    structural: false, localUnsafeStart: 60, localUnsafeEnd: 66 });
  assert.deepEqual(index.query(61, 65), { safe: false, kind: 'unknown', reason: 'local-syntax-edit' },
    'new inline code is blocked within its changed source range');
  assert.equal(index.query(80, 85).safe, true, 'a local inline-code edit does not block unrelated later prose');
  store.revision = 3;
  index.recordEdit({ previousRevision: 2, revision: 3, start: 60, removedText: '', insertedText: '\n', structural: true });
  assert.deepEqual(index.query(250, 255), { safe: false, kind: 'unknown', reason: 'structural-edit' },
    'a block-structure edit makes the affected suffix fail closed');
  assert.equal(index.query(10, 20).safe, true, 'a structural edit does not invalidate an earlier range');
}

{
  const { store, index } = fixture({ maxEdits: 8 });
  index.addPage(0, 4096);
  index.markComplete();
  let caret = 10;
  for (let count = 0; count < 1024; count += 1) {
    const previousRevision = store.revision;
    store.revision += 1;
    index.recordEdit({ previousRevision, revision: store.revision, start: caret,
      removedText: '', insertedText: 'a', structural: false,
      historyGroup: 'typing', historyStart: caret, caret: caret + 1 });
    caret += 1;
  }
  assert.equal(index.editCount, 1, 'ordinary typing coalesces into one compact offset edit');
  assert.equal(index.query(caret, caret + 1).safe, true,
    'more than 512 ordinary characters do not exhaust the bounded edit log');
  assert.deepEqual(markdownContextEdit('\n\n\nwell-being is readable',
    { start: 7, end: 7, text: '-' }, 100),
  { structural: false, localUnsafeStart: null, localUnsafeEnd: null },
  'ordinary punctuation in prose does not invalidate Markdown structure');
  for (const delimiter of ['[', ']', '(', ')', '!', '*', '_', '~']) {
    assert.deepEqual(markdownContextEdit('first line with inline syntax\nsecond soft-break line',
      { start: 5, end: 5, text: delimiter }, 0),
    { structural: false, localUnsafeStart: 0, localUnsafeEnd: 53 },
    `manual ${delimiter} syntax conservatively marks its whole paragraph uncertain`);
  }
  for (const [line, start, end, text] of [['</script>', 2, 8, 'scripx'], ['some --> text', 5, 8, ''], ['a <pre> b', 3, 6, 'em'],
    ['text ]]> more', 5, 8, ''], ['x <textarea> y', 2, 2, '</textarea>']]) {
    assert.equal(markdownContextEdit('before\n\n' + line + '\n\n[later]: /x',
      { start: 8 + start, end: 8 + end, text }, 0).global, true,
    `an edit that opens or closes raw HTML rescans what follows: ${line}`);
  }
  assert.notEqual(markdownContextEdit('before\n\nsome <em>text</em> here\n\nafter', { start: 17, end: 21, text: 'word' }, 0).global, true,
    'an edit beside other HTML tags stays local');
  assert.equal(markdownContextEdit('ordinary text', { start: 0, end: 0, text: '# ' }, 0).structural, true,
    'a block marker at the line prefix invalidates the affected suffix');
  const isolatedHeading = '# Heading\n\nTail prose stays editable.';
  const headingEdit = markdownContextEdit(isolatedHeading,
    { start: 0, end: 0, text: '## ' }, 0, isolatedHeading.length);
  assert.deepEqual(headingEdit, { structural: false, localUnsafeStart: 0, localUnsafeEnd: 12 },
    'a heading edit with known blank-line boundaries only invalidates the edited block');
  const { store: headingStore, index: headingIndex } = fixture();
  headingIndex.addPage(0, isolatedHeading.length);
  headingIndex.markComplete();
  headingStore.revision = 1;
  headingIndex.recordEdit({ previousRevision: 0, revision: 1, start: 0, removedText: '', insertedText: '## ',
    ...headingEdit });
  assert.deepEqual(headingIndex.query(2, 5), { safe: false, kind: 'unknown', reason: 'local-syntax-edit' },
    'the newly changed heading stays unavailable to inline formatting');
  assert.equal(headingIndex.query(15, 20).safe, true,
    'known prose after an isolated heading remains editable in the same session');
  assert.equal(markdownContextEdit('# Heading\nTail prose',
    { start: 0, end: 0, text: '## ' }, 0).structural, true,
  'a heading without a known following block boundary still invalidates the suffix');
  assert.equal(markdownContextEdit('# Heading\n\nTail prose',
    { start: 0, end: 9, text: '```' }, 0).structural, true,
  'replacing a heading with an opening fence invalidates the suffix even across blank lines');
  assert.equal(markdownContextEdit('\\# heading', { start: 0, end: 1, text: '' }, 0).structural, true,
    'removing an escape cannot reveal a heading while retaining stale prose context');
  assert.equal(markdownContextEdit('# heading', { start: 0, end: 0, text: '\\' }, 0).structural, true,
    'adding an escape before a heading invalidates the changed block prefix');
  assert.equal(markdownContextEdit('\\<div>', { start: 0, end: 1, text: '' }, 0).structural, true,
    'removing an escape cannot reveal an HTML block while retaining stale prose context');
  assert.equal(markdownContextEdit('<div>', { start: 0, end: 0, text: '\\' }, 0).structural, true,
    'adding an escape before an HTML marker invalidates the changed block prefix');
  assert.deepEqual(markdownContextEdit('> quoted text', { start: 4, end: 4, text: 'x' }, 0),
    { structural: false, localUnsafeStart: null, localUnsafeEnd: null },
    'ordinary quote-body typing preserves the known block context');
  assert.deepEqual(markdownContextEdit('> quoted text', { start: 2, end: 2, text: 'x' }, 0),
    { structural: false, localUnsafeStart: null, localUnsafeEnd: null },
    'typing at the first quote-body character does not overlap the quote prefix');
  assert.deepEqual(markdownContextEdit('- list text', { start: 4, end: 4, text: 'x' }, 0),
    { structural: false, localUnsafeStart: null, localUnsafeEnd: null },
    'ordinary list-body typing preserves the known block context');
  assert.deepEqual(markdownContextEdit('- list text', { start: 2, end: 2, text: 'x' }, 0),
    { structural: false, localUnsafeStart: null, localUnsafeEnd: null },
    'typing at the first list-body character does not overlap the list prefix');
  assert.deepEqual(markdownContextEdit('ordinary | prose', { start: 9, end: 9, text: '|' }, 0),
    { structural: false, localUnsafeStart: null, localUnsafeEnd: null },
    'a pipe in ordinary prose does not invalidate Markdown structure');
  assert.equal(markdownContextEdit('| header | cell |\n| --- | --- |',
    { start: 9, end: 9, text: '|' }, 0).structural, true,
  'pipe changes adjacent to a table delimiter invalidate the suffix');
  const escapedTablePipeSource = '| A | B |\n| --- | --- |\n| label | cell |';
  const escapedTablePipeStart = escapedTablePipeSource.indexOf('label');
  const escapedTablePipe = markdownContextEdit(escapedTablePipeSource,
    { start: escapedTablePipeStart, end: escapedTablePipeStart + 5, text: 'la\\|bel' }, 0);
  assert.equal(escapedTablePipe.structural, false,
    'a formatter-generated escaped pipe remains literal text inside a table cell');
  assert.notEqual(escapedTablePipe.localUnsafeStart, null,
    'escaped table-link syntax still marks its paragraph locally uncertain');
  const inlineCode = markdownContextEdit('ordinary text', { start: 9, end: 13, text: '`text`' }, 0);
  assert.deepEqual(inlineCode, { structural: false, localUnsafeStart: 0, localUnsafeEnd: 15 },
    'single-line inline syntax gets a post-edit local uncertainty range rather than invalidating the document suffix');
  const multilineCode = markdownContextEdit('first line\nsecond line\nthird line\n\nnext paragraph',
    { start: 4, end: 4, text: '`' }, 0);
  assert.deepEqual(multilineCode, { structural: false, localUnsafeStart: 0, localUnsafeEnd: 34 },
    'inline-code uncertainty covers the whole CommonMark paragraph, including soft line breaks');
  assert.equal(markdownContextEdit('first line\nsecond line\nthird line',
    { start: 4, end: 4, text: '`' }, 100, 200).structural, true,
  'an inline-code paragraph cut by the source-window end invalidates the suffix');
  assert.equal(markdownContextEdit('first line\nsecond line\nthird line\n\n',
    { start: 4, end: 4, text: '`' }, 100, 200).structural, true,
  'an inline-code paragraph cut by the source-window start fails closed');
}

{
  const { store, index } = fixture({ maxEdits: 1 });
  index.addPage(0, 1000);
  index.markComplete();
  const definition = '[target]:\n  /destination\n  "title"';
  const edit = markdownContextEdit(definition,
    { start: definition.indexOf('title'), end: definition.indexOf('title') + 1, text: 'T' }, 800, 1000);
  assert.equal(edit.global, true, 'a multiline definition can affect links before the edited window');
  store.revision = 1;
  index.recordEdit({ previousRevision: 0, revision: 1, start: 827,
    removedText: 't', insertedText: 'T', ...edit });
  assert.deepEqual(index.query(10, 20), { safe: false, kind: 'unknown', reason: 'global-syntax-edit' },
    'an earlier reference is not treated as known while definitions are stale');
  store.revision = 2;
  index.recordEdit({ previousRevision: 1, revision: 2, start: 900,
    removedText: '', insertedText: 'x', structural: false });
  assert.equal(index.query(10, 20).safe, false, 'overflow cannot restore stale global context');
  assert.equal(markdownContextEdit('partial\ncontinued\nbody',
    { start: 18, end: 18, text: 'x' }, 100, 200).global, true,
    'a definition beginning outside the editing window cannot be ruled out');
  assert.equal(markdownContextEdit('text\n\n[ref]: /url',
    { start: 5, end: 5, text: 'x' }, 0).global, true,
    'removing a blank boundary can change whether a later definition is recognized');
}

{
  const { store, index } = fixture();
  index.addPage(0, 100);
  index.markComplete();
  const change = (edit) => {
    const previousRevision = store.revision;
    store.revision += 1;
    index.recordEdit({ previousRevision, revision: store.revision, structural: false, ...edit });
  };
  change({ start: 10, removedText: '', insertedText: '`', localUnsafeStart: 0, localUnsafeEnd: 40,
    historyGroup: 'typing', historyStart: 10, caret: 11 });
  change({ start: 11, removedText: '', insertedText: 'x', historyGroup: 'typing', historyStart: 11, caret: 12 });
  change({ start: 12, removedText: '', insertedText: '`', localUnsafeStart: 0, localUnsafeEnd: 40,
    historyGroup: 'typing', historyStart: 12, caret: 13 });
  assert.deepEqual(index.query(11, 12), { safe: false, kind: 'unknown', reason: 'local-syntax-edit' },
    'separate typing edits cannot coalesce away inline-code uncertainty');
}

{
  const { index } = fixture({ maxRanges: 1 });
  index.addPage(0, 100, [
    { start: 10, end: 20, kind: 'quote' },
    { start: 70, end: 80, kind: 'html' },
  ]);
  index.markComplete();
  assert.equal(index.query(30, 40).safe, true);
  assert.deepEqual(index.query(75, 76), { safe: false, kind: 'unknown', reason: 'range-limit' },
    'overflow marks the rest of the stream page unknown instead of trusting missing ranges');
  assert.deepEqual(index.query(70), { safe: false, kind: 'unknown', reason: 'range-limit' },
    'a caret exactly at the first omitted range fails closed');
  assert.deepEqual(index.query(69, 70), { safe: false, kind: 'unknown', reason: 'range-limit' },
    'a selection ending at the first omitted range boundary fails closed');
  assert.equal(index.query(85, 95).safe, true,
    'known plain text after the last omitted range remains available on the same page');
}

{
  const { store, index } = fixture({ maxRanges: 1, maxUncertainRegions: 2 });
  index.addPage(0, 100, [{ start: 10, end: 20, kind: 'code' }, { start: 40, end: 50, kind: 'link' }]);
  index.addPage(100, 200, []);
  index.addPage(200, 300, [{ start: 220, end: 240, kind: 'code' }]);
  index.addPage(300, 400, []);
  index.addPage(400, 500, [], { overflow: true });
  index.addPage(500, 600, []);
  index.markComplete();
  assert.equal(index.query(50, 60).reason, 'range-limit', 'omitted metadata blocks its own page');
  assert.equal(index.query(150, 160).safe, true, 'a known plain page remains editable after an omitted range');
  assert.equal(index.query(230, 231).reason, 'range-limit', 'a later omitted range is not treated as prose');
  assert.equal(index.query(350, 360).safe, true, 'an intervening known page remains available');
  assert.equal(index.query(450, 460).reason, 'range-limit', 'uncertainty budget overflow fails closed');
  assert.equal(index.query(550, 560).reason, 'range-limit', 'uncertainty budget exhaustion conservatively covers the suffix');
  store.revision = 1;
  index.recordEdit({ previousRevision: 0, revision: 1, start: 0,
    removedText: '', insertedText: 'abc', structural: false });
  assert.equal(index.query(153, 163).safe, true, 'known-page uncertainty survives revision offset mapping');
  assert.equal(index.query(53, 63).reason, 'range-limit', 'uncertain ranges follow revision offset mapping');
}

{
  const { index } = fixture();
  index.addPage(0, 100, [], { overflow: true });
  index.addPage(100, 200, [{ start: 140, end: 150, kind: 'link' }]);
  index.markComplete();
  assert.equal(index.query(50, 60).reason, 'range-limit', 'a parser-overflow page remains uncertain');
  assert.equal(index.query(120, 130).safe, true, 'a later complete parser page is independently usable');
  assert.equal(index.query(145, 146).kind, 'link', 'later parser metadata is still indexed');
}

{
  const { index } = fixture();
  index.addPage(0, 100);
  assert.equal(index.addPage(50, 150), false, 'overlapping page publication cannot break sorted range lookup');
  assert.equal(index.query(10, 20).reason, 'stale-revision');
}

{
  const { index } = fixture();
  assert.equal(index.addPage(0, 100, [
    { start: 15, end: 40, kind: 'code' },
    { start: 70, end: 120, kind: 'table' },
  ]), true);
  index.markComplete();
  assert.deepEqual(index.query(5, 10), { safe: false, kind: 'unknown', reason: 'range-limit' },
    'an out-of-page parser range fails closed from the containing page');
  assert.deepEqual(index.query(90, 95), { safe: false, kind: 'unknown', reason: 'range-limit' },
    'one malformed range prevents later ranges from being trusted');
}

{
  const { index } = fixture();
  index.addPage(0, 100, null);
  index.markComplete();
  assert.deepEqual(index.query(10, 15), { safe: false, kind: 'unknown', reason: 'range-limit' },
    'missing parser metadata fails closed instead of being treated as plain prose');
}

{
  const { store, index } = fixture({ maxEdits: 20, maxRevisionAliases: 4 });
  index.addPage(0, 200);
  index.markComplete();
  for (let count = 0; count < 12; count += 1) {
    const previousRevision = store.revision;
    store.revision += 1;
    index.recordEdit({ previousRevision, revision: store.revision, start: count,
      removedText: '', insertedText: 'x', structural: false });
  }
  assert.equal(index.logicalRevisionByExternal.size <= 4, true,
    'external revision aliases stay within their configured bound');
  store.revision = 1;
  assert.deepEqual(index.query(1, 2, 1), { safe: false, kind: 'unknown', reason: 'stale-revision' },
    'an evicted external revision fails closed');
  assert.equal(index.checkout(1), false, 'checkout does not pretend an evicted revision is indexed');
  store.revision = 12;
  assert.equal(index.query(80, 81, 12).safe, true,
    'evicting an old external alias does not poison the current indexed revision');
}

{
  const { store, index } = fixture({ maxEdits: 8, maxRevisionAliases: 3 });
  index.addPage(0, 100);
  index.markComplete();
  let caret = 10;
  for (let count = 0; count < 24; count += 1) {
    const previousRevision = store.revision;
    store.revision += 1;
    index.recordEdit({ previousRevision, revision: store.revision, start: caret,
      removedText: '', insertedText: 'a', structural: false,
      historyGroup: 'typing', historyStart: caret, caret: caret + 1 });
    caret += 1;
  }
  assert.equal(index.logicalRevisionByExternal.size <= 3, true);
  assert.equal(index.logicalRevisionByExternal.get(0), index.baseRevision,
    'the saved base revision remains pinned while typing aliases are evicted');
  store.revision = 0;
  assert.equal(index.query(0, 1, 0).safe, true, 'undo to the pinned base revision retains context');
  store.revision = 24;
  assert.equal(index.query(caret, caret + 1, 24).safe, true,
    'the current coalesced typing revision remains usable');
}

{
  const { store, index } = fixture();
  index.addPage(0, 100, [{ start: 20, end: 80, kind: 'unknown' }], { overflow: true });
  index.markComplete();
  assert.deepEqual(index.query(10, 15), { safe: false, kind: 'unknown', reason: 'range-limit' },
    'per-page parser metadata overflow fails closed for that entire page');
  assert.deepEqual(index.query(20, 25), { safe: false, kind: 'unknown', reason: 'range-limit' });
  store.revision = 1;
  assert.deepEqual(index.query(1, 2, 0), { safe: false, kind: 'unknown', reason: 'stale-revision' });
}

console.log('Markdown context index tests passed (bounded ranges, revision mapping, fail-closed overflow).');
