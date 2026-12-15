const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { MessageChannel } = require('node:worker_threads');
const { performance } = require('node:perf_hooks');

const root = path.resolve(__dirname, '..', '..');
const editorSource = fs.readFileSync(path.join(root, 'src/web/editor-ui.js'), 'utf8');
const appSource = fs.readFileSync(path.join(root, 'src/web/app.js'), 'utf8');
const start = editorSource.indexOf('  const virtualSearchThreshold =');
const end = editorSource.indexOf('  function clearVirtualSearch(', start);
assert(start >= 0 && end > start, 'virtual search implementation is present');
const implementation = editorSource.slice(start, end);
const foldStart = appSource.indexOf('function searchFold(text)');
const foldEnd = appSource.indexOf('\nconst readerSearchExcluded', foldStart);
assert(foldStart >= 0 && foldEnd > foldStart, 'the shipping Unicode search matcher is present');
const matcher = appSource.slice(foldStart, foldEnd);

const state = {
  source: { value: '' },
  searchQuery: '',
  panes: { dataset: { view: 'source' } },
  virtualSearchGeneration: 1,
  virtualSearchCancel: null,
  counterLocale: 'en',
};
const context = vm.createContext({
  ...state,
  MessageChannel,
  performance,
  setTimeout,
  clearTimeout,
  isSplit: view => view === 'split' || view === 'split-vertical',
});
vm.runInContext(`${matcher}\nglobalThis.__caseInsensitivePositions = caseInsensitivePositions;`, context);
context.occurrences = (text, query) => context.__caseInsensitivePositions(text, query);
const buildVirtualSearchIndex = vm.runInContext(`(() => { ${implementation}\n return buildVirtualSearchIndex; })()`, context);

async function build(text, query) {
  context.source.value = text;
  context.searchQuery = query;
  context.virtualSearchGeneration += 1;
  return buildVirtualSearchIndex(text, query, context.virtualSearchGeneration);
}

(async () => {
  const boundaryText = `${'x'.repeat(64 * 1024 - 3)}Needle\nline\tNeedle\n😀Needle`;
  const boundary = await build(boundaryText, 'needle');
  assert.equal(boundary.count, 3);
  assert.deepEqual({ ...boundary.find(0) }, {
    start: 64 * 1024 - 3,
    end: 64 * 1024 + 3,
    line: 0,
    lineStart: 0,
    column: 64 * 1024 - 3,
  });
  assert.deepEqual({ ...boundary.find(1) }, {
    start: 64 * 1024 + 9,
    end: 64 * 1024 + 15,
    line: 1,
    lineStart: 64 * 1024 + 4,
    column: 6,
  });
  assert.equal(boundary.find(2).line, 2);
  assert.equal(boundary.nearest(64 * 1024 + 7), 1);

  const expandedSource = `${'x'.repeat(64 * 1024 - 2)}Straße`;
  const expanded = await build(expandedSource, 'STRASSE');
  assert.equal(expanded.count, 1, 'Unicode case-fold expansions match across the source window edge');
  assert.deepEqual([expanded.find(0).start, expanded.find(0).end], [64 * 1024 - 2, expandedSource.length]);
  const combining = await build('Cafe\u0301\nGreek: ΟΣ', 'CAFÉ');
  assert.equal(combining.count, 1);
  assert.deepEqual([combining.find(0).start, combining.find(0).end], [0, 5], 'combining marks stay with their grapheme');
  const greek = await build(`${'x'.repeat(64 * 1024 - 1)}ΟΣ`, 'οσ');
  assert.equal(greek.count, 1, 'final-sigma folding remains stable at a source window boundary');

  const dense = await build('ab'.repeat(120_000), 'AB');
  assert.equal(dense.count, 120_000);
  for (const index of [0, 4095, 4096, 32767, 32768, 65536, 119_999]) {
    assert.equal(dense.find(index).start, index * 2);
  }
  assert.equal(dense.nearest(2 * 70_000 + 1), 70_000);

  const overlaps = await build('aaaaa', 'aa');
  assert.equal(overlaps.count, 2, 'matches use the same non-overlapping semantics as editor find');
  assert.equal((await build('nothing here', 'missing')).count, 0);
  console.log('Editor virtual search tests passed.');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
