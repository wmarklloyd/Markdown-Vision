'use strict';
// The JSON checker and formatter of json-stream.js reads JSON in pieces of any
// size, so the editor can check and format a whole document it shows only part
// of. The result must not depend on where the pieces are cut, must agree with
// JSON.parse, and must take time in proportion to the text, with no limit on
// its size or depth.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const context = vm.createContext({});
context.self = context;
const filename = path.join(root, 'src/web/json-stream.js');
vm.runInContext(fs.readFileSync(filename, 'utf8'), context, { filename });
const json = context.MarkdownVisionJson;
const plain = (value) => JSON.parse(JSON.stringify(value));

const cases = [
  '{"a":1,"b":[true,false,null,-1.5e3,"x\\"y"]}', '[1,2,3]', '{"a":1,"a":2}', '{"a" 1}', '[1 2]', '{"a":1,}',
  '[1,]', '{', '[', '"abc', '"a\\qb"', '"a\nb"', '{"k":"v"} x', 'tru', '-', '01', '{"a":[{"b":{}}],"c":"\\u12g4"}',
  '\n\n  {\n  "a": 1\n}\n', '  ', '', '{"a":1}\n', '[1,2', '}', '{"x":1 "y":2}', '{"a":"b"\n"c":1}',
  '[{"a":1,"b":2,"a":3},{"a":1}]', '{"a": tru}', '["\\u00e9", "\\ud83d\\ude00"]', '[1e5, 2E-3, -0, 0.5]',
  '{"a":1}{"b":2}', ' [ ] ', '{"":1,"":2}', '[-1.]', '[5e]', '[1.5E+3]', '"\\u00"',
];

function validJson(text) {
  try { JSON.parse(text); return true; } catch { return false; }
}

// Valid exactly when JSON.parse accepts the text.
for (const text of cases) {
  const result = json.analyze(text);
  assert.equal(result.error === undefined, validJson(text), `${JSON.stringify(text)}: ${JSON.stringify(result)}`);
}

// Where the issues are reported.
const issues = (text) => plain(json.analyze(text).issues);
assert.deepEqual(issues('{"a" 1}'), [{ start: 5, end: 6, kind: 'syntax', line: 1, column: 6 }]);
assert.deepEqual(issues('[1,]'), [{ start: 3, end: 4, kind: 'syntax', line: 1, column: 4 }]);
assert.deepEqual(issues('{"k":"v"} x'), [{ start: 10, end: 11, kind: 'syntax', line: 1, column: 11 }]);
assert.deepEqual(issues('{"a":1,"a":2}'), [{ start: 7, end: 10, kind: 'duplicate', line: 1, column: 8 }]);
assert.deepEqual(issues('{\n  "a": 1,\n  "b" 2\n}'), [{ start: 18, end: 19, kind: 'syntax', line: 3, column: 7 }]);

// Formatting matches JSON.stringify where both write the same text.
for (const text of ['[1,2,3]', '{"a":{"b":[true,null,{"c":"d"}]},"e":[]}', '{}', '[[],[{}]]', ' {"x" : [ 1 , 2 ] } ']) {
  for (const indent of ['  ', '    ', '\t']) {
    assert.equal(json.analyze(text, indent).formatted, JSON.stringify(JSON.parse(text), null, indent), `${text} ${JSON.stringify(indent)}`);
  }
}
// A caret before the 2 of [1, 2] stays before it.
assert.deepEqual(plain(json.analyze('[1, 2]', '  ', [4]).selection), [9]);

// The same result wherever the text is cut into pieces.
for (const text of cases) {
  for (const indent of ['', '  ']) {
    const selection = indent ? [0, Math.floor(text.length / 3), text.length] : [];
    const whole = plain(json.analyze(text, indent, selection));
    for (let cut = 0; cut <= text.length; cut += 1) {
      const pieces = [];
      const analyzer = new json.JsonAnalyzer({ indent, selection, onPiece: (piece) => pieces.push(piece) });
      analyzer.push(text.slice(0, cut));
      analyzer.push(text.slice(cut));
      const result = analyzer.finish(text.length);
      const label = `${JSON.stringify(text)} cut at ${cut}, indent ${JSON.stringify(indent)}`;
      assert.equal(result.error, whole.error, label);
      assert.equal(result.duplicate, whole.duplicate, label);
      assert.deepEqual(plain(result.issues), whole.issues, label);
      if (indent && whole.formatted !== undefined) {
        assert.equal(pieces.join(''), whole.formatted, label);
        assert.equal(result.formattedLength, whole.formatted.length, label);
        assert.deepEqual(plain(result.selection), whole.selection, label);
      }
    }
  }
}

// A long value is read in parts, not joined to every piece that adds to it.
// Here every value over 2 characters is long: valid text gives the same result
// at every pair of cuts, and invalid text is still invalid.
const longCases = [...cases, '{"a\\u0041":"x\\\\\\"y\\u00e9z","b":["long value, with: {marks}"],"c":"\\\\"}', '["abcdef\\q", 1]', '"abc" "defgh"',
  '["ab\ncd"]', '{"key" "value"}', '{"k":"v" "key":1}', '["\\u00zz--"]'];
for (const text of longCases) {
  const whole = plain(json.analyze(text, '  ', [2, Math.floor(text.length / 2), text.length]));
  for (let first = 0; first <= text.length; first += 1) {
    for (let second = first; second <= text.length; second += 1) {
      const pieces = [];
      const analyzer = new json.JsonAnalyzer({ indent: '  ', selection: [2, Math.floor(text.length / 2), text.length],
        onPiece: (piece) => pieces.push(piece), longStringChars: 2 });
      analyzer.push(text.slice(0, first));
      analyzer.push(text.slice(first, second));
      analyzer.push(text.slice(second));
      const result = analyzer.finish(text.length);
      const label = `long values: ${JSON.stringify(text)} cut at ${first} and ${second}`;
      assert.equal(result.error === undefined, validJson(text), label);
      if (whole.formatted === undefined) assert.equal(result.error, whole.error, label);
      else {
        assert.equal(pieces.join(''), whole.formatted, label);
        assert.equal(result.formattedLength, whole.formatted.length, label);
        assert.deepEqual(plain(result.selection), whole.selection, label);
      }
    }
  }
}
// A 100 MB value takes time in proportion to it, and may be longer than a
// string can be: nothing holds it.
{
  const part = 'QUJD'.repeat(256 * 1024);
  const begun = performance.now();
  const long = new json.JsonAnalyzer();
  long.push('{"blob": "');
  for (let count = 0; count < 100; count += 1) {
    long.push(part);
    assert.ok(long.carry.length < 16, 'a long value is not kept');
  }
  long.push('", "next": tru}');
  const found = long.finish();
  assert.equal(found.issues.length, 2, 'the word, and the brace where a value should be');
  assert.equal(found.error, 10 + 100 * part.length + 11);
  assert.ok(performance.now() - begun < 20_000, 'a long value takes too long');
}

// An object may have any number of properties: past 100,000 their hashes are
// kept. Names that differ stay different, and a repeated one is found.
{
  const many = new json.JsonAnalyzer();
  const names = 1_200_000;
  many.push('{"first": 0');
  for (let from = 0; from < names; from += 50_000) {
    many.push(Array.from({ length: 50_000 }, (_, index) => `,"id_${from + index}":1`).join(''));
  }
  many.push(',"id_\\u0035":2,"id_1199999":3,"first":4,"other":5}');
  const found = many.finish();
  assert.equal(found.error, undefined);
  assert.equal(found.issues.length, 3, 'repeated names among many');
}

// No depth limit.
const depth = 200_000;
const deep = '['.repeat(depth) + ']'.repeat(depth);
assert.equal(json.analyze(deep).error, undefined);
// Its formatted text grows with the square of the depth, so formatting is
// checked at a smaller one.
const formatDepth = 3000;
const deepFormatted = json.analyze('['.repeat(formatDepth) + ']'.repeat(formatDepth), ' ').formatted;
assert.ok(deepFormatted.startsWith('[\n [\n  [') && deepFormatted.endsWith('\n]'));
assert.equal(deepFormatted.split('\n').length, 2 * formatDepth - 1);

// Time in proportion to the text: a long single line, in pieces, as the
// editor reads a document. Counting lines once searched to the end of each
// piece for every token, which took minutes here.
const unit = '{"name": "value", "list": [1, 2.5, -3e2, true, null], "nested": {"k": "v"}}';
const line = '[' + Array.from({ length: 200_000 }, () => unit).join(', ') + ']';
const started = performance.now();
const analyzer = new json.JsonAnalyzer({ indent: '  ', onPiece: () => {} });
for (let offset = 0; offset < line.length; offset += 1024 * 1024) analyzer.push(line.slice(offset, offset + 1024 * 1024));
const result = analyzer.finish(line.length);
const elapsed = performance.now() - started;
assert.equal(result.error, undefined);
assert.equal(result.formattedLength, JSON.stringify(JSON.parse(line), null, 2).length);
assert.ok(elapsed < 20_000, `checking and formatting ${line.length} characters took ${Math.round(elapsed)} ms`);

// The editor colors only what is on screen, from the start of that line.
const colored = (text, from, to) => {
  const found = [];
  json.colorSpans(text, from, to, (start, end, kind) => found.push([text.slice(start, end), kind]));
  return found;
};
const sample = '{"a": [-1.5e3, true, null],\n "b\\"c": "d: e", // f\n /* g */ "h" : "i"}';
assert.deepEqual(colored(sample, 0, sample.length), [['"a"', 'key'], ['-1.5e3', 'number'], ['true', 'literal'],
  ['null', 'literal'], ['"b\\"c"', 'key'], ['"d: e"', 'string'], ['// f', 'comment'], ['/* g */', 'comment'],
  ['"h"', 'key'], ['"i"', 'string']]);
const middle = sample.indexOf('d: e') + 1;
assert.deepEqual(colored(sample, middle, middle + 1), [['"d: e"', 'string']], 'a span starting inside a string');
assert.deepEqual(colored('["open\n"x"]', 0, 11), [['"open', 'string'], ['"x"', 'string']], 'an unclosed string ends at its line');

// A piece cut partway along a line may start inside a string: the colors must
// match those of the whole line, at nearly every cut.
const mixed = JSON.stringify(Array.from({ length: 40 }, (_, i) => ({ id: i, name: `item ${i}: a, b`, note: 'see "x" [y] {z}',
  sep: ',', tail: 'ends:', ok: i % 2 === 0, blob: 'QUJDREVG'.repeat(8) })));
const kindsOf = (text, midLine) => {
  const kinds = new Array(text.length).fill('');
  json.colorSpans(text, 0, text.length, (start, end, kind) => kinds.fill(kind === 'key' ? 'string' : kind, start, end), midLine);
  return kinds;
};
const wholeKinds = kindsOf(mixed, false);
let wrong = 0;
let cuts = 0;
for (let cut = 1; cut < mixed.length - 300; cut += 1) {
  const piece = kindsOf(mixed.slice(cut, cut + 600), true);
  cuts += 1;
  // Past the first few tokens the colors must have settled.
  if (piece.slice(100, 300).join() !== wholeKinds.slice(cut + 100, cut + 300).join()) wrong += 1;
}
assert.equal(wrong, 0, `${wrong} of ${cuts} cuts were colored wrong`);
assert.deepEqual(colored('plain words', 0, 11), []);

console.log(`JSON checker: ${cases.length} cases at every cut, depth ${depth}, ${(line.length / 1e6).toFixed(1)} MB line in ${Math.round(elapsed)} ms pass`);
