'use strict';
// Times the stages Find's worker takes for a page of the mixed-GFM document.
// With a WebKit shell in JSC it runs there too, and lists the functions that
// take the time:
//   JSC=/path/to/jsc node tools/qa/profile-page-search.cjs
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync, spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'page-search-'));
const fixture = path.join(folder, 'document.md');
execFileSync('node', [path.join(root, 'tools/generate-large-document.cjs'), fixture, '200000']);
const text = fs.readFileSync(fixture, 'utf8');
const page = text.slice(0, text.lastIndexOf('\n\n', 65_000) + 2);

// Heading IDs come from the document's scan; a page alone has none.
const worker = fs.readFileSync(path.join(root, 'src/web/large-markdown-worker.js'), 'utf8');
const assigned = '!applyHeadingAssignments(pageTokens, data.headings)';
if (!worker.includes(assigned)) throw new Error('The worker has changed');
fs.writeFileSync(path.join(folder, 'worker.js'), worker.replace(assigned, 'false'));

const rounds = (web) => `
globalThis.self = globalThis;
globalThis.postMessage = () => {};
globalThis.now ||= () => performance.now();
globalThis.performance ||= { now };
for (const name of ['Blob', 'TextEncoder', 'TextDecoder', 'URL']) globalThis[name] ||= class {};
globalThis.importScripts = (...scripts) => { for (const script of scripts) load(${JSON.stringify(web)} + '/' + script); };
load(${JSON.stringify(path.join(folder, 'worker.js'))});
globalThis.page = ${JSON.stringify(page)};
globalThis.stages = {};
globalThis.timeStage = (name, action) => {
  const began = now();
  try { return action(); } finally { (stages[name] ||= []).push(now() - began); }
};
load(${JSON.stringify(path.join(folder, 'rounds.js'))});
`;
fs.writeFileSync(path.join(folder, 'rounds.js'), `{
  const wrap = (name, original) => function (...args) { return timeStage(name, () => original.apply(this, args)); };
  for (const [prefix, ruler] of [['core ', parser.core.ruler], ['block ', parser.block.ruler], ['inline ', parser.inline.ruler], ['inline2 ', parser.inline.ruler2]]) {
    if (globalThis.timeRules) for (const rule of ruler.__rules__) ruler.at(rule.name, wrap(prefix + rule.name, rule.fn), { alt: rule.alt });
  }
  parser.renderer.render = wrap('render', parser.renderer.render);
  const { htmlSearchText, countPageMatches } = MarkdownVisionRenderedSearch;
  const search = () => timeStage('all', () => {
    const rendered = buildReconstructedHtml({ source: page, sourceStart: 0, headings: [], footnotes: [],
      options: { plainCodeFences: true } }, {}, { inspect: true });
    const found = timeStage('text', () => htmlSearchText(rendered.html, { allowedTags: null }));
    if (found) timeStage('count', () => countPageMatches(found.text, 'Arboryx', 'en', 0));
  });
  const count = 40;
  for (let round = 0; round < count; round += 1) search();
  const times = Object.entries(stages).map(([name, list]) => {
    const last = list.slice(-Math.ceil(list.length / 4));
    return [name, Math.round(last.reduce((sum, time) => sum + time, 0) / (count / 4) * 10) / 10];
  }).filter(([, time]) => time >= 0.2).sort((a, b) => b[1] - a[1]);
  print(JSON.stringify({ firstMs: Math.round(stages.all[0]), settledMsPerPage: Object.fromEntries(times) }));
}`);

const notice = (title, body) => {
  console.log(`${title}\n${body}`);
  if (process.env.GITHUB_ACTIONS) console.log(`::notice title=${title}::${body.slice(0, 3900).replace(/%/g, '%25').replace(/\n/g, '%0A')}`);
};
const web = path.join(root, 'src/web');
for (const timeRules of [false, true]) {
  const main = path.join(folder, `main-${timeRules}.js`);
  fs.writeFileSync(main, `globalThis.timeRules = ${timeRules};\n${rounds(web)}`);
  const inNode = spawnSync(process.execPath, ['-e', `const vm = require('node:vm'), fs = require('node:fs');
    globalThis.print = console.log;
    globalThis.module = globalThis.exports = undefined;
    globalThis.load = (file) => vm.runInThisContext(fs.readFileSync(file, 'utf8'), { filename: file });
    load(${JSON.stringify(main)});`], { encoding: 'utf8' });
  notice(`node ${process.versions.node} ${process.platform}${timeRules ? ', by rule' : ''}`, `${inNode.stdout}${inNode.stderr.slice(0, 1500)}`);
  if (!process.env.JSC) continue;
  fs.writeFileSync(`${main}.shell.js`, `globalThis.now = () => preciseTime() * 1000;\nload(${JSON.stringify(main)});`);
  const shell = spawnSync(process.env.JSC, [`${main}.shell.js`], { encoding: 'utf8', timeout: 120_000 });
  notice(`WebKit ${process.platform}${timeRules ? ', by rule' : ''}`, `${shell.stdout}${shell.stderr.slice(0, 1500)}${shell.error || ''}`);
  if (timeRules) continue;
  const profiled = spawnSync(process.env.JSC, ['--useSamplingProfiler=1', '--sample', `${main}.shell.js`].slice(1), { encoding: 'utf8', timeout: 120_000, maxBuffer: 1 << 28 });
  notice(`WebKit ${process.platform}, profile`, `${profiled.stdout}${profiled.stderr}`.split('\n').map((line) => line.slice(0, 110)).slice(0, 60).join('\n'));
}
