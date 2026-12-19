'use strict';
// Counts a Find query's matches in the editor, one chunk of the document at a
// time. The page reads each chunk and sends it here; this worker keeps the
// folded copies and match objects of the chunk, which had been garbage in the
// page's own heap. It replies with the running count and the match positions
// that the editor keeps as checkpoints (one every 4096 matches).
importScripts('rendered-search.js');

const { caseInsensitivePositions } = self.MarkdownVisionRenderedSearch;
const CHECKPOINT_EVERY = 4096;
let scan = null;

self.onmessage = ({ data }) => {
  if (data.type === 'start') {
    scan = { query: data.query, locale: data.locale, processed: 0, carry: '', nextMatchStart: 0, count: 0,
      carryLength: data.query.length * 4 + 8 };
    postMessage({ type: 'started' });
    return;
  }
  // Case folding can expand a character in the query, so a match can need
  // more than query.length code units; the carried text covers that.
  const chunk = data.text;
  const previousEnd = scan.processed;
  const text = scan.carry + chunk;
  const base = previousEnd - scan.carry.length;
  const checkpoints = [];
  for (const match of caseInsensitivePositions(text, scan.query, scan.locale)) {
    const absoluteStart = base + match.start;
    const absoluteEnd = base + match.end;
    if (absoluteEnd <= previousEnd) continue;
    scan.nextMatchStart = absoluteEnd;
    if (scan.count % CHECKPOINT_EVERY === 0) checkpoints.push({ index: scan.count, offset: absoluteStart });
    scan.count += 1;
  }
  scan.processed += chunk.length;
  // A replayed suffix must never start in a match already counted.
  let carryStart = Math.max(scan.nextMatchStart - base, text.length - scan.carryLength);
  if (carryStart > scan.nextMatchStart - base && /[\uDC00-\uDFFF]/.test(text[carryStart])) carryStart -= 1;
  scan.carry = text.slice(carryStart);
  postMessage({ type: 'chunk', processed: scan.processed, count: scan.count, checkpoints });
};
