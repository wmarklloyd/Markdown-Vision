'use strict';

// Release gate: compare the worker with the application's whole-document
// parser, not with another consumer of the worker's own output. Keep failures
// visible until the indexed parser provides equivalent semantics.
const assert = require('node:assert/strict');
const { createWorker, sendSource, currentRender, streamedRender } = require('./test-markdown-page-worker.cjs');

const fixtures = [
  {
    name: 'an oversized quoted ordered item retains its ancestor stack and ordinal',
    source: '> 7. ' + 'word '.repeat(1500) + 'tail\n',
    check: html => ({ quote: /<blockquote\b/.test(html), ordinal: /<ol\b[^>]*start="(\d+)"/.exec(html)?.[1],
      body: /<li\b[^>]*>([^<]*)<\/li>/.exec(html)?.[1] }),
  },
  {
    name: 'an oversized nested item keeps Unicode source boundaries and emphasis',
    source: '> - **start** ' + '😀 café '.repeat(900) + ' **finish**\n',
    check: html => ({ quote: /<blockquote\b/.test(html), item: /<ul\b[\s\S]*?<li\b/.test(html),
      strong: [...html.matchAll(/<strong>(.*?)<\/strong>/g)].map(match => match[1]),
      unicode: (html.match(/😀 café/g) || []).length }),
  },
  {
    name: 'one oversized list item preserves inline formatting',
    source: '- **start** ' + 'a'.repeat(5000) + ' **end**\n',
    check: html => ({
      list: /<li\b/.test(html),
      strong: [...html.matchAll(/<strong>(.*?)<\/strong>/g)].map(match => match[1]),
    }),
  },
  {
    name: 'oversized table with aligned cells and a forward reference',
    source: '| [Header][dest] | Count |\n| :--- | ---: |\n'
      + Array.from({ length: 520 }, (_, i) => '| **item ' + i + '** | ' + i + ' |\n').join('')
      + '\n# Tail\n\n[dest]: /target\n',
    check: html => ({ cells: html.match(/<t[hd]\b[^>]*>.*?<\/t[hd]>/g),
      tail: html.match(/<h1.*?<\/h1>/)?.[0] }),
  },
  {
    name: 'oversized ordered list with nested formatting and repeated source numbers',
    source: '7. **first**\n' + Array.from({ length: 360 }, (_, i) =>
      '1. item ' + i + '\n   - *nested*\n').join('') + '\n# Tail\n',
    check: html => {
      const entries = [];
      for (const list of html.matchAll(/<ol\b([^>]*)>([\s\S]*?)<\/ol>/g)) {
        let ordinal = Number(/\sstart="(\d+)"/.exec(list[1])?.[1] || 1);
        for (const item of list[2].matchAll(/<li>(<strong>first<\/strong>|item \d+)/g)) {
          entries.push([ordinal++, item[1]]);
        }
      }
      return { entries, nested: html.match(/<em>nested<\/em>/g), tail: html.match(/<h1.*?<\/h1>/)?.[0] };
    },
  },
  {
    name: 'oversized quote with nested blocks',
    source: Array.from({ length: 300 }, (_, i) => '> **item ' + i + '**\n>\n> > nested\n>\n').join('')
      + '\n# Tail\n',
    check: html => ({ paragraphs: html.match(/<p>.*?<\/p>/g), tail: html.match(/<h1.*?<\/h1>/)?.[0] }),
  },
  {
    name: 'one paragraph with more inline spans than the resident cache',
    source: 'plain ' + ('`code` **bold** ').repeat(1100) + 'tail\n',
    check: html => ({
      code: (html.match(/<code>code<\/code>/g) || []).length,
      strong: (html.match(/<strong>bold<\/strong>/g) || []).length,
      text: html.replace(/<[^>]+>/g, '').trim(),
    }),
  },
  {
    name: 'forward reference used as a heading alias',
    source: '# Jump\n\n' + 'ordinary paragraph\n\n'.repeat(20)
      + '[Jump][destination]\n\n' + 'more text\n\n'.repeat(20) + '[destination]: #custom\n',
    check: html => ({ heading: /<h1\b[^>]*\bid="([^"]+)"/.exec(html)?.[1],
      link: /<a\b[^>]*\bhref="([^"]+)"/.exec(html)?.[1] }),
  },
  {
    name: 'long inline code with a late terminator',
    source: 'plain ' + '`' + 'x'.repeat(300) + '`' + ' rest\n',
    check: html => ({ code: /<code>([\s\S]*?)<\/code>/.exec(html)?.[1] ?? null }),
  },
  {
    name: 'emphasis spanning a chunk boundary',
    source: 'plain **' + 'strong '.repeat(49) + 'strong** end\n',
    check: html => ({ strong: /<strong>([\s\S]*?)<\/strong>/.exec(html)?.[1] ?? null }),
  },
  {
    name: 'bounded quote longer than a transport page',
    source: '> A **quoted passage** ' + 'with extra text '.repeat(215) + '\n\n# Following heading\n',
    check: html => ({ quote: /<blockquote\b[^>]*>\s*<p\b[^>]*>([\s\S]*?)<\/p>\s*<\/blockquote>/.exec(html)?.[1] ?? null }),
  },
  {
    name: 'bounded inline code when lookahead crosses the carry limit',
    source: 'plain `' + 'x'.repeat(4072) + '`\n\n# Following heading\n',
    check: html => ({ code: /<code>([\s\S]*?)<\/code>/.exec(html)?.[1] ?? null }),
  },
  {
    name: 'inline code larger than the carry buffer',
    source: 'plain `' + 'x'.repeat(5000) + '` end\n',
    check: html => ({ code: /<code>([\s\S]*?)<\/code>/.exec(html)?.[1] ?? null }),
  },
  {
    name: 'long inline code with edge spaces and supplementary characters',
    source: 'plain `` ' + 'x💡 & < '.repeat(900) + ' y `` end\n',
    check: html => ({ code: /<code>([\s\S]*?)<\/code>/.exec(html)?.[1] ?? null }),
  },
  {
    name: 'emphasis larger than the carry buffer',
    source: 'plain **' + 'strong '.repeat(799) + 'strong** end\n',
    check: html => ({ strong: /<strong>([\s\S]*?)<\/strong>/.exec(html)?.[1] ?? null }),
  },
  {
    name: 'successive inline spans with different backtick runs',
    source: 'plain `` ' + 'x ` y ``` z '.repeat(425) + 'w `` and *emphasis* and **strong** end\n',
    check: html => ({
      code: /<code>([\s\S]*?)<\/code>/.exec(html)?.[1] ?? null,
      emphasis: /<em>([\s\S]*?)<\/em>/.exec(html)?.[1] ?? null,
      strong: /<strong>([\s\S]*?)<\/strong>/.exec(html)?.[1] ?? null,
    }),
  },
  {
    name: 'unmatched long inline code stays literal',
    source: 'plain `` ' + 'ordinary text '.repeat(425) + 'x ` y ``` z end\n',
    check: html => ({ hasCode: /<code>/.test(html) }),
  },
  {
    name: 'unmatched opener followed by independently matched long spans',
    source: 'plain `` ' + 'x ` y ``` z '.repeat(425) + 'w end\n',
    check: html => ({
      prefix: /plain `` x /.test(html),
      code: [...html.matchAll(/<code>([\s\S]*?)<\/code>/g)].map(match => match[1]),
    }),
  },
  {
    name: 'a long code span opens after a streamed prose prefix',
    source: 'ordinary words '.repeat(400) + '`' + 'x'.repeat(5000) + '` trailing text\n',
    check: html => ({ code: /<code>([\s\S]*?)<\/code>/.exec(html)?.[1] ?? null }),
  },
  {
    name: 'line breaks in long inline code are spaces',
    source: 'plain `\n' + 'line inside code\n'.repeat(320) + 'last line ` trailing\n',
    check: html => ({ code: /<code>([\s\S]*?)<\/code>/.exec(html)?.[1] ?? null }),
  },
  {
    name: 'an oversized code opener cannot cross a blank line',
    source: 'plain `' + 'x'.repeat(5000) + '\n\nnext paragraph` end\n',
    check: html => ({ hasCode: /<code>/.test(html) }),
  },
  {
    name: 'long emphasis preserves soft line breaks',
    source: 'plain **strong words\n' + 'another line\n'.repeat(400) + 'last line** trailing\n',
    check: html => ({ strong: /<strong>([\s\S]*?)<\/strong>/.exec(html)?.[1] ?? null }),
  },
  {
    name: 'duplicate reference definitions in nested content',
    source: '> [label][ref]\n\n' + 'padding\n\n'.repeat(30)
      + '[ref]: https://first.example/\n\n[ref]: https://second.example/\n',
    check: html => ({ link: /<a\b[^>]*\bhref="([^"]+)"/.exec(html)?.[1] }),
  },
  {
    name: 'Unicode and a reference inside nested containers',
    source: '> - 😀 [café][destination]\n\n' + 'padding\n\n'.repeat(20)
      + '[destination]: https://example.test/caf%C3%A9\n',
    check: html => ({ link: /<a\b[^>]*\bhref="([^"]+)"/.exec(html)?.[1],
      label: /<a\b[^>]*>(.*?)<\/a>/.exec(html)?.[1] }),
  },
];

async function run() {
  let failures = 0;
  for (const fixture of fixtures) {
    for (const pageChars of [64, 128, 2048]) {
      for (const inputChunkChars of [17, 61]) {
        const worker = await createWorker();
        const options = { pageChars, maxCarryChars: 4096 };
        const expected = fixture.check(currentRender(worker, fixture.source, {}));
        assert.ok(Object.values(expected).every(value => value !== undefined && value !== null),
          `${fixture.name}: fixture must exercise the intended syntax in the whole-document parser`);
        const collected = await sendSource(worker, fixture.source, options, 'collect', {}, { inputChunkChars });
        const collectedContext = collected.find(message => message.type === 'stream-context')?.context;
        assert.ok(collectedContext, 'collection returns document context');
        const resolved = await sendSource(worker, fixture.source, options, 'resolve', collectedContext, { inputChunkChars });
        const context = resolved.find(message => message.type === 'stream-context')?.context;
        assert.ok(context, 'collection returns document context');
        const messages = await sendSource(worker, fixture.source, options, 'render', context, { inputChunkChars });
        const ranges = messages.filter(message => ['stream-page', 'stream-paragraph', 'stream-source-block', 'stream-code'].includes(message.type));
        try {
          let offset = 0;
          for (const range of ranges) {
            assert.equal(range.sourceStart, offset, 'source ranges must be contiguous');
            assert.ok(range.sourceEnd >= range.sourceStart && range.sourceEnd <= fixture.source.length);
            offset = range.sourceEnd;
          }
          assert.equal(offset, fixture.source.length, 'source ranges must cover the document');
          const actual = fixture.check(streamedRender(messages, worker));
          assert.deepEqual(actual, expected);
        } catch (error) {
          failures++;
          console.error(`FAIL ${fixture.name} (page=${pageChars}, input=${inputChunkChars}): ${error.message}`);
        }
      }
    }
  }
  if (failures) {
    console.error(`Semantic oracle: ${failures} configuration(s) failed; the new engine is not ready for release.`);
    process.exitCode = 1;
  } else console.log('Semantic oracle passed for all tested chunk configurations.');
}

run().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
