'use strict';
const assert = require('node:assert/strict');
require('../src/web/markdown-rendering.js');
const rendering = globalThis.markdownVisionRendering;
const parser = require('../src/web/vendor/markdown-it.js')({ html: true, linkify: true });
rendering.configureGfmLinks(parser);
function render(source) {
  const tokens = parser.parse(source, {});
  rendering.decorateMarkdown(tokens, source.split('\n'), 'en', 'Task');
  return parser.renderer.render(tokens, parser.options, {});
}
assert.match(render('> - [x] completed'), /<blockquote>[\s\S]*<input[^>]*checked[^>]*> completed/);
assert.match(render('- [ ] *todo*'), /<input[^>]*disabled[^>]*> <em>todo<\/em>/);
assert.doesNotMatch(render('- \\[x] literal'), /type="checkbox"/);
const links = render('www.example.com example.com https://example.org');
assert.match(links, /<a href="http:\/\/www\.example\.com">www\.example\.com<\/a>/);
assert.match(links, /<\/a> example\.com <a href="https:\/\/example\.org">/);
assert.match(render('before <script>alert(1)</script> after'), /&lt;script>alert\(1\)&lt;\/script>/);
console.log('GFM nested tasks and automatic links passed.');
