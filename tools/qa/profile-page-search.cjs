'use strict';
// Times the stages Find's worker takes for a page of the mixed-GFM document,
// and lists the functions that take the time when run with Bun, whose engine
// is WebKit's:
//   node tools/qa/profile-page-search.cjs
//   bun tools/qa/profile-page-search.cjs
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const fixture = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'page-search-')), 'document.md');
execFileSync('node', [path.join(root, 'tools/generate-large-document.cjs'), fixture, '200000']);
const document = fs.readFileSync(fixture, 'utf8');
const source = document.slice(0, document.lastIndexOf('\n\n', 65_000) + 2);

// Heading IDs come from the document's scan; a page alone has none.
const assigned = '!applyHeadingAssignments(pageTokens, data.headings)';
const load = (file) => vm.runInThisContext(fs.readFileSync(file, 'utf8').replace(assigned, 'false'), { filename: path.basename(file) });
globalThis.self = globalThis;
globalThis.postMessage = () => {};
globalThis.importScripts = (...scripts) => { for (const script of scripts) load(path.join(root, 'src/web', script)); };
load(path.join(root, 'src/web/large-markdown-worker.js'));

const stages = {};
const run = (code) => vm.runInThisContext(code);
globalThis.timeStage = (name, action) => {
  const began = performance.now();
  try { return action(); } finally { (stages[name] ||= []).push(performance.now() - began); }
};
run(`{
  const wrap = (name, original) => function (...args) { return timeStage(name, () => original.apply(this, args)); };
  parser.parse = wrap('parse', parser.parse);
  parser.renderer.render = wrap('render', parser.renderer.render);
  annotateSourcePositions = wrap('positions', annotateSourcePositions);
  hasDocumentHtml = wrap('document html', hasDocumentHtml);
}`);
globalThis.page = source;
const search = () => run(`timeStage('all', () => {
  const rendered = buildReconstructedHtml({ source: page, sourceStart: 0, headings: [], footnotes: [],
    options: { plainCodeFences: true } }, {}, { inspect: true });
  const text = timeStage('text', () => MarkdownVisionRenderedSearch.htmlSearchText(rendered.html, { allowedTags: null }));
  if (text) timeStage('count', () => MarkdownVisionRenderedSearch.countPageMatches(text.text, 'Arboryx', 'en', 0));
  return rendered.html.length;
})`);

const rounds = 40;
for (let round = 0; round < rounds; round += 1) search();
const settled = Object.fromEntries(Object.entries(stages).map(([name, times]) => {
  const last = times.slice(-Math.ceil(times.length / 4)).sort((a, b) => a - b);
  return [name, Math.round(last[last.length >> 1] * 10) / 10];
}));
const report = { engine: process.versions.bun ? `bun ${process.versions.bun}` : `node ${process.versions.node}`,
  platform: process.platform, characters: source.length, firstMs: Math.round(stages.all[0]), settledMs: settled };
console.log(JSON.stringify(report));
let top = '';
if (process.versions.bun) {
  const profile = require('bun:jsc').profile(() => { for (let round = 0; round < 20; round += 1) search(); }, 200);
  top = `${profile.functions}\n${profile.bytecodes}`.split('\n').slice(0, 70).join('\n');
  console.log(top);
}
if (process.env.GITHUB_ACTIONS) {
  console.log(`::notice title=Page search on ${report.engine} ${process.platform}::${`${JSON.stringify(report)}\n${top}`.slice(0, 3900).replace(/%/g, '%25').replace(/\n/g, '%0A')}`);
}
