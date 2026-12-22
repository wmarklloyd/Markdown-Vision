'use strict';
// Compare the bundled parser with cmark-gfm's CC-BY-SA 4.0 specification examples.
// Usage: node tools/audit-gfm-spec.cjs path/to/cmark-gfm/test/spec.txt
const fs = require('node:fs');
const MarkdownIt = require('../src/web/vendor/markdown-it.js');
require('../src/web/markdown-rendering.js');
const rendering = globalThis.markdownVisionRendering;
if (!process.argv[2]) throw new Error('Provide the path to the official cmark-gfm test/spec.txt');
const lines = fs.readFileSync(process.argv[2], 'utf8').replace(/\r\n?/g, '\n').split('\n');
const examples = [];
let section = '';
for (let i = 0; i < lines.length; i++) {
  const heading = /^#{1,3} (.+)$/.exec(lines[i]);
  if (heading) section = heading[1];
  const opening = /^`{32} example(?: (.*))?$/.exec(lines[i]);
  if (!opening) continue;
  const markdown = [], html = [];
  let output = markdown;
  for (i++; i < lines.length && !/^`{32}$/.test(lines[i]); i++) {
    if (lines[i] === '.' && output === markdown) output = html;
    else output.push(lines[i].replace(/→/g, '\t'));
  }
  if (output !== html || i >= lines.length) throw new Error('Malformed example in specification');
  examples.push({ section, flags: (opening[1] || '').split(/\s+/),
    markdown: markdown.length ? markdown.join('\n') + '\n' : '',
    expected: html.length ? html.join('\n') + '\n' : '' });
}
function comparable(html) {
  return html.replace(/<s>/g, '<del>').replace(/<\/s>/g, '</del>')
    .replace(/ style="text-align:(left|right|center)"/g, ' align="$1"')
    .replace(/ class="markdown-task"/g, '')
    .replace(/<input\b[^>]*>/g, (tag) => tag.includes('checked')
      ? '<input checked="" disabled="" type="checkbox">' : '<input disabled="" type="checkbox">')
    .replace(/ id="[^"]*"/g, '')
    .replace(/<blockquote><\/blockquote>/g, '<blockquote>\n</blockquote>');
}
if (examples.length !== 672) throw new Error(`Expected 672 official GFM examples; found ${examples.length}`);
let failed = 0;
for (const [index, example] of examples.entries()) {
  const parser = new MarkdownIt({ html: true, linkify: example.flags.includes('autolink'), xhtmlOut: true, maxNesting: 100 });
  rendering.configureGfmLinks(parser);
  const tokens = parser.parse(example.markdown, {});
  rendering.decorateMarkdown(tokens, example.markdown.split('\n'), 'en', 'Task');
  const actual = parser.renderer.render(tokens, parser.options, {});
  // The app always enables GFM tag filtering, including examples whose spec
  // fixture exercises unfiltered CommonMark HTML without that extension.
  const expected = example.expected.replace(/<(?=\/?(?:title|textarea|style|xmp|iframe|noembed|noframes|script|plaintext)(?=[\t\n\f\r />]))/gi, '&lt;');
  if (comparable(actual) !== comparable(expected)) {
    failed++;
    console.log(JSON.stringify({ example: index + 1, section: example.section, flags: example.flags,
      markdown: example.markdown, expected: example.expected, actual }));
  }
}
console.log(`${examples.length - failed}/${examples.length} official examples matched; ${failed} differed.`);
if (failed) process.exitCode = 1;
