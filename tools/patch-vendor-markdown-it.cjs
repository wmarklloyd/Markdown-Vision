'use strict';

// The vendored markdown-it bundle sets each class field through a helper,
// D(this,`name`,value), that converts the name and checks whether it exists
// before assigning it. A page makes tens of thousands of tokens, and that
// helper was a third of the parser's time. This rewrites each call as the
// plain assignment it performs (no class here has a setter for these names):
//   node tools/patch-vendor-markdown-it.cjs [src/web/vendor/markdown-it.js]
// Run it again after replacing the bundle; test-gfm-rendering checks it.
const fs = require('node:fs');
const path = require('node:path');

function rewriteFieldHelpers(source) {
  const head = /D\(this,`([A-Za-z_$][\w$]*)`,/g;
  let output = '';
  let last = 0;
  let count = 0;
  let match;
  while ((match = head.exec(source))) {
    if (/[\w$.]/.test(source[match.index - 1] || '')) continue;
    // The value runs to the helper's closing parenthesis.
    let index = head.lastIndex;
    let depth = 0;
    for (;; index += 1) {
      if (index >= source.length) throw new Error(`Unbalanced field helper at ${match.index}`);
      const character = source[index];
      if (character === '`' || character === '"' || character === "'") {
        for (index += 1; source[index] !== character; index += 1) if (source[index] === '\\') index += 1;
        continue;
      }
      if ('([{'.includes(character)) depth += 1;
      else if (')]}'.includes(character)) {
        if (depth === 0) break;
        depth -= 1;
      }
    }
    if (source[index] !== ')') throw new Error(`Unexpected end of field helper at ${index}`);
    output += `${source.slice(last, match.index)}this.${match[1]}=${source.slice(head.lastIndex, index)}`;
    last = index + 1;
    head.lastIndex = index + 1;
    count += 1;
  }
  return { source: output + source.slice(last), count };
}

if (require.main === module) {
  const file = path.resolve(process.argv[2] || path.join(__dirname, '../src/web/vendor/markdown-it.js'));
  const { source, count } = rewriteFieldHelpers(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, source);
  console.log(`${path.basename(file)}: rewrote ${count} field helper calls`);
}

module.exports = { rewriteFieldHelpers };
