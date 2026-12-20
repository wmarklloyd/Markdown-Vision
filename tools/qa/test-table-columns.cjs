'use strict';
// How a table's columns share its width (src/web/table-columns.js).
const assert = require('node:assert/strict');
const { solve, columnWidths } = require('../../src/web/table-columns.js');
const total = (widths) => widths.reduce((sum, width) => sum + width, 0);

// Everything fits: each column is as wide as its text.
assert.deepEqual(solve([[10, 20], [5, 30]], [1, 1], [10, 30], 100), [10, 30]);
// Not even the longest words fit: left to the browser.
assert.equal(solve([[90, 90]], [60, 60], [90, 90], 100), null);

// A table like a catalog: identifiers, short text with one long entry, a
// path with a few lists of them, and sentences.
let seed = 5;
const random = (low, high) => { seed = (seed * 1664525 + 1013904223) >>> 0; return low + (high - low) * seed / 2 ** 32; };
const rows = Array.from({ length: 300 }, (_, row) => [random(8, 34), row === 40 ? 120 : random(3, 24),
  row % 40 ? random(10, 16) : 80, random(16, 70)]);
const sizes = { rows, words: [0, 8, 0, 8], code: [true, false, true, false],
  codeWords: [rows.map((row) => row[0]), [], rows.map(() => 13), []] };
let previous = null;
for (let available = 45; available <= 220; available += 1) {
  const widths = columnWidths(sizes, available, 20);
  assert.ok(Math.abs(total(widths) - Math.min(available, total(widths))) < 0.01 && total(widths) <= available + 0.01, `${available}: ${widths}`);
  if (previous) {
    // Wider windows give every column its share: none jumps, none shrinks.
    widths.forEach((width, column) => {
      assert.ok(width > previous[column] - 0.35 && width < previous[column] + 1.6, `column ${column} at ${available}: ${previous[column]} to ${width}`);
    });
  }
  previous = widths;
}
// One long entry does not take the room the sentences need.
const middle = columnWidths(sizes, 110, 20);
assert.ok(middle[3] > middle[1] * 1.3 && middle[1] < 35, String(middle));
// Unbroken code stays within a quarter of the table, or 20rem.
assert.ok(columnWidths({ rows: [[900, 5]], words: [0, 5], code: [true, false], codeWords: [[900], []] }, 100, 20)[0] <= 25.01);
console.log('Table columns share the width evenly.');
