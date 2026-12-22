'use strict';
const assert = require('node:assert/strict');
require('../src/web/markdown-rendering.js');
const rendering = globalThis.markdownVisionRendering;
const parser = require('../src/web/vendor/markdown-it.js')({ html: true, linkify: true });
// The vendored bundle keeps the plain field assignments that
// tools/patch-vendor-markdown-it.cjs writes.
assert.equal(require('./patch-vendor-markdown-it.cjs').rewriteFieldHelpers(
  require('node:fs').readFileSync(require.resolve('../src/web/vendor/markdown-it.js'), 'utf8')).count, 0,
'run node tools/patch-vendor-markdown-it.cjs after replacing the markdown-it bundle');
rendering.configureGfmLinks(parser);
function render(source) {
  const tokens = parser.parse(source, {});
  rendering.decorateMarkdown(tokens, source.split('\n'), 'en', 'Task');
  return parser.renderer.render(tokens, parser.options, {});
}
assert.match(render('> - [x] completed'), /<blockquote>[\s\S]*<input[^>]*checked[^>]*> completed/);
assert.match(render('- [ ] *todo*'), /<input[^>]*disabled[^>]*> <em>todo<\/em>/);
assert.doesNotMatch(render('- \\[x] literal'), /type="checkbox"/);
assert.equal((render('- [x] parent\n  - [ ] child\n  - [x] done').match(/type="checkbox"/g) || []).length, 3);
const table = render('| A | B |\n| :- | -: |\n| a \\| b | **bold** |');
assert.match(table, /<th style="text-align:left">A<\/th>/);
assert.match(table, /<td style="text-align:left">a \| b<\/td>/);
assert.match(table, /<td style="text-align:right"><strong>bold<\/strong><\/td>/);
const links = render('www.example.com example.com https://example.org');
assert.match(links, /<a href="http:\/\/www\.example\.com">www\.example\.com<\/a>/);
assert.match(links, /<\/a> example\.com <a href="https:\/\/example\.org">/);
assert.match(render('www.example.notarealtld.'), /href="http:\/\/www\.example\.notarealtld">www\.example\.notarealtld<\/a>\./);
assert.match(render('www.google.com/search?q=(business))+ok'), /href="http:\/\/www\.google\.com\/search\?q=\(business\)\)\+ok"/);
assert.match(render('www.google.com/search?q=commonmark&hl;'), /commonmark<\/a>&amp;hl;/);
assert.doesNotMatch(render('hello@mail+xyz.example'), /<a /);
assert.match(render('hello+xyz@mail.example'), /href="mailto:hello\+xyz@mail\.example"/);
assert.match(render('(www.example.com/search?q=Markup+(business))'), /<a href="http:\/\/www\.example\.com\/search\?q=Markup\+\(business\)">[^<]+<\/a>\)/);
assert.doesNotMatch(render('www.foo_bar.example'), /<a /);
assert.doesNotMatch(render('example@host.example-'), /<a /);
assert.match(render('ftp://foo.bar.baz.'), /href="ftp:\/\/foo\.bar\.baz">ftp:\/\/foo\.bar\.baz<\/a>\./);
assert.doesNotMatch(render('<http://foo.bar/baz bim>'), /<a /);
assert.match(render('< http://foo.bar >'), /<a href="http:\/\/foo\.bar">/);
assert.match(render('~old **bold** text~'), /<del>old <strong>bold<\/strong> text<\/del>/);
assert.match(render('~~old~~'), /<del>old<\/del>/);
assert.doesNotMatch(render('~ spaced ~'), /<del>/);
assert.match(render('~one `a~b` end~'), /<del>one <code>a~b<\/code> end<\/del>/);
assert.match(render('[~one~](https://example.com) ~two~'), /<a[^>]*><del>one<\/del><\/a> <del>two<\/del>/);
assert.match(render('~foo ~~bar~~ baz~'), /<del>foo <del>bar<\/del> baz<\/del>/);
assert.match(render('\\~literal~'), /~literal~/);
assert.match(render('__outer __inner__ text__'), /<strong>outer inner text<\/strong>/);
assert.match(render('**outer _emphasis **strong** text_**'), /<strong>outer <em>emphasis <strong>strong<\/strong> text<\/em><\/strong>/);
assert.match(render('before <script>alert(1)</script> after'), /&lt;script>alert\(1\)&lt;\/script>/);
assert.match(render('<iframe src="https://example.com"></iframe>'), /&lt;iframe[^>]*>&lt;\/iframe>/);
assert.match(render('<span><iframe src="https://www.youtube-nocookie.com/embed/12345678901"></iframe></span>'), /<iframe src="https:\/\/www\.youtube-nocookie\.com\/embed\/12345678901"><\/iframe>/);
for (const type of ['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION']) {
  const alert = render(`> [!${type}]\n> Text with **emphasis**.`);
  assert.match(alert, new RegExp(`class="markdown-alert markdown-alert-${type.toLowerCase()}"`));
  assert.match(alert, /class="markdown-alert-title"/);
  assert.match(alert, /Text with <strong>emphasis<\/strong>\./);
  assert.doesNotMatch(alert, new RegExp(`\\[!${type}\\]`));
}
assert.doesNotMatch(render('> [!UNKNOWN]\n> normal quote'), /markdown-alert/);
assert.doesNotMatch(render('> [!NOTE] same line'), /markdown-alert/);
assert.doesNotMatch(render('- > [!NOTE]\n  > nested quote'), /markdown-alert/);
assert.match(render('> [!NOTE]  \n> Text'), /markdown-alert-note/);
console.log('GFM rendering checks passed.');

// The guarded search for links without a scheme finds exactly what the
// parser's own pattern finds.
{
  const { linkify } = require('../src/web/vendor/markdown-it.js')({ html: true, linkify: true });
  linkify.set({ fuzzyLink: true });
  const guarded = require('../src/web/vendor/markdown-it.js')({ html: true, linkify: true });
  rendering.configureGfmLinks(guarded);
  linkify.add('www.', guarded.linkify.__schemas__['www.']);
  let seed = Number(process.env.LINK_SEED || 20261219);
  const next = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  const pick = (list) => list[Math.floor(next() * list.length)];
  const parts = ['example', 'a', 'x-y', 'café', '例え', '😀', 'xn--p1ai', 'xn--a', 'README', 'b'.repeat(63), 'c'.repeat(64), '_', '-', '--',
    '.com', '.COM', '.org', '.md', '.рф', '.xn--p1ai', '.test', '.', '..', ',', ' ', ' ', ' ', '\n', '(', ')', '[', ']', '<', '>', '"', "'", '*', '`', '|', '｜',
    '/', '/path?q=1', '#end', ':80', ':', '@', 'user@example.com', 'http://', 'https://example.com', '//', 'www.', 'www.example.com', 'ftp://', 'mailto:', '1.2.3.4', '\ud83d', '\u00a0', '&amp;'];
  let found = 0;
  for (let round = 0; round < 40_000; round += 1) {
    let text = next() < 0.02 ? `${pick(parts)}`.repeat(Math.floor(next() * 1500)) : '';
    for (let count = Math.floor(next() * 14); count >= 0; count -= 1) text += pick(parts);
    const list = (matcher) => (matcher.test(text) ? matcher.match(text).map(({ schema, index, lastIndex, url }) => [schema, index, lastIndex, url]) : null);
    const expected = list(linkify);
    assert.deepEqual(list(guarded.linkify), expected, JSON.stringify(text));
    if (expected?.some(([schema]) => !schema)) found += 1;
  }
  assert.ok(found > 1000, `links without a scheme were tried (${found})`);
}
