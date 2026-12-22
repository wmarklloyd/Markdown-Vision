'use strict';

const { performance } = require('node:perf_hooks');
const { createHash } = require('node:crypto');
const { OpenDocumentStore } = require('../../src/web/open-document-store.js');

const byteLength = Number(process.argv[2] || 100_000_000);
const chunkBytes = 256 * 1024;
const denseLines = process.argv.includes('--dense-lines');
const sparseLines = process.argv.includes('--sparse-lines');
const unicode = process.argv.includes('--unicode');
if (Number(denseLines) + Number(sparseLines) + Number(unicode) > 1) throw new Error('Choose only one fixture pattern');
if (sparseLines && process.argv.includes('--stream-save')) {
  throw new Error('The streamed-save digest fixture does not support sparse-line patterns');
}
const fillByte = denseLines ? 0x0a : 0x61;
const fillText = denseLines ? '\n' : unicode ? '😀' : 'a';
const sparsePattern = new TextEncoder().encode('a'.repeat(8190) + '\n\n');
if (!Number.isSafeInteger(byteLength) || byteLength < 1) throw new RangeError('Pass a positive safe-integer byte count');
if (unicode && byteLength < 1024) {
  throw new RangeError('The Unicode fixture requires at least 1,024 bytes');
}
const unicodeFillerByteLength = byteLength - (byteLength % 4);

const markerTexts = ['MV-FIRST-OPEN', 'MV-MIDDLE-OPEN', 'MV-LAST-OPEN'];
const markerByteOffsets = unicode
  ? [0, Math.floor(byteLength / 8) * 4, unicodeFillerByteLength - 16]
  : [0, Math.floor((byteLength - 14) / 2), byteLength - 12];
const markers = markerTexts.map((text, index) => {
  const slotText = unicode ? text.padEnd(16, ' ') : text;
  return { text, slotText, byteOffset: markerByteOffsets[index], bytes: new TextEncoder().encode(slotText) };
});
let textLength = byteLength;
if (unicode) {
  let byteCursor = 0;
  let textCursor = 0;
  for (const marker of markers) {
    const fillerBytes = marker.byteOffset - byteCursor;
    if (fillerBytes < 0 || fillerBytes % 4 !== 0) throw new Error('Unicode marker slots must align to emoji boundaries');
    textCursor += fillerBytes / 2;
    marker.offset = textCursor;
    textCursor += marker.slotText.length;
    byteCursor = marker.byteOffset + marker.bytes.length;
  }
  const trailingEmojiBytes = unicodeFillerByteLength - byteCursor;
  if (trailingEmojiBytes < 0 || trailingEmojiBytes % 4 !== 0) throw new Error('Unicode marker slots overlap or misalign');
  const trailingAsciiBytes = byteLength - unicodeFillerByteLength;
  textLength = textCursor + trailingEmojiBytes / 2 + trailingAsciiBytes;
} else {
  for (const marker of markers) marker.offset = marker.byteOffset;
}
const encodedFill = new TextEncoder().encode(fillText);
let rangeReads = 0;
let progressEvents = 0;
let firstPageMs = null;
const start = performance.now();
const store = OpenDocumentStore.open({
  byteLength,
  chunkBytes,
  async readRange(offset) {
    rangeReads += 1;
    const bytes = new Uint8Array(Math.min(chunkBytes, byteLength - offset));
    if (sparseLines) {
      let copied = 0;
      let patternOffset = offset % sparsePattern.length;
      while (copied < bytes.length) {
        const count = Math.min(bytes.length - copied, sparsePattern.length - patternOffset);
        bytes.set(sparsePattern.subarray(patternOffset, patternOffset + count), copied);
        copied += count;
        patternOffset = 0;
      }
    } else if (unicode) {
      for (let index = 0; index < bytes.length; index += 1) {
        const sourceOffset = offset + index;
        bytes[index] = sourceOffset < unicodeFillerByteLength
          ? encodedFill[sourceOffset % encodedFill.length] : 0x61;
      }
    } else {
      bytes.fill(fillByte);
    }
    const end = offset + bytes.length;
    for (const marker of markers) {
      const markerEnd = marker.byteOffset + marker.bytes.length;
      const overlapStart = Math.max(offset, marker.byteOffset);
      const overlapEnd = Math.min(end, markerEnd);
      if (overlapStart < overlapEnd) {
        bytes.set(marker.bytes.subarray(overlapStart - marker.byteOffset, overlapEnd - marker.byteOffset), overlapStart - offset);
      }
    }
    return bytes;
  },
}, {
  cacheBytes: 8 * 1024 * 1024,
  onPage() { if (firstPageMs === null) firstPageMs = performance.now() - start; },
  onProgress() { progressEvents += 1; },
});

(async () => {
  await store.ready;
  const indexMs = performance.now() - start;
  if (store.length !== textLength) throw new Error(`text length ${store.length} does not match expected length ${textLength}`);
  if (unicode && !store.encoding.validUtf8) throw new Error('The supplementary-character fixture was decoded as invalid UTF-8');
  for (const marker of markers) {
    const actual = await store.readTextRange(marker.offset, marker.offset + marker.slotText.length);
    if (actual !== marker.slotText) throw new Error(`Could not recover ${marker.text} at ${marker.offset}: ${actual}`);
  }
  const revision0 = store.revision;
  const editOrder = [...markers].sort((left, right) => right.offset - left.offset);
  const editRevisions = [];
  for (const marker of editOrder) {
    await store.replaceRange(marker.offset, marker.offset + marker.slotText.length, 'MV-EDITED');
    editRevisions.push(store.revision);
    const actual = await store.readTextRange(marker.offset, marker.offset + 9);
    if (actual !== 'MV-EDITED') throw new Error(`Edit failed at offset ${marker.offset}`);
  }
  const undoRedoStart = performance.now();
  let undoRedoSteps = 0;
  const verifyRevision = async (editedCount) => {
    for (let index = 0; index < editOrder.length; index += 1) {
      const marker = editOrder[index];
      const expected = index < editedCount ? 'MV-EDITED' : marker.slotText;
      const expectedLength = index < editedCount ? 'MV-EDITED'.length : marker.slotText.length;
      const offset = marker.offset + editOrder.reduce((delta, preceding, editIndex) => (
        editIndex < editedCount && preceding.offset < marker.offset
          ? delta + 'MV-EDITED'.length - preceding.slotText.length : delta
      ), 0);
      const actual = await store.readTextRange(offset, offset + expectedLength);
      if (actual !== expected) {
        throw new Error(`Revision ${store.revision} returned ${actual} instead of ${expected} at offset ${offset}`);
      }
    }
  };
  for (let editedCount = editRevisions.length - 1; editedCount >= 0; editedCount -= 1) {
    await store.checkoutRevision(editedCount === 0 ? revision0 : editRevisions[editedCount - 1]);
    await verifyRevision(editedCount);
    undoRedoSteps += 1;
  }
  for (let editedCount = 1; editedCount <= editRevisions.length; editedCount += 1) {
    await store.checkoutRevision(editRevisions[editedCount - 1]);
    await verifyRevision(editedCount);
    undoRedoSteps += 1;
  }
  const undoRedoMs = Math.round((performance.now() - undoRedoStart) * 100) / 100;
  const undoRedoMetrics = { steps: undoRedoSteps, elapsedMs: undoRedoMs, finalRevision: store.revision };
  const last = markers[2];
  if (await store.readTextRange(last.offset, last.offset + last.slotText.length, { revision: revision0 }) !== last.slotText) {
    throw new Error('The original revision changed after edits');
  }
  if (store.cachedPageBytes > 8 * 1024 * 1024) throw new Error('Decoded page cache exceeded its configured bound');
  let saveMetrics = null;
  if (process.argv.includes('--stream-save')) {
    const saveHash = createHash('sha256');
    const saveStart = performance.now();
    const saved = await store.writeEncodedRevision((bytes) => saveHash.update(bytes), { chunkChars: 64 * 1024 });
    const actualHash = saveHash.digest('hex');
    const expectedHash = createHash('sha256');
    const filler = fillText.repeat(1024 * 1024);
    let inputOffset = 0;
    const updateFiller = (count) => {
      while (count > 0) {
        const length = Math.min(count, filler.length);
        expectedHash.update(filler.slice(0, length), 'utf8');
        count -= length;
      }
    };
    for (const marker of markers) {
      updateFiller(marker.offset - inputOffset);
      expectedHash.update('MV-EDITED', 'utf8');
      inputOffset = marker.offset + marker.slotText.length;
    }
    const trailingAsciiChars = unicode ? byteLength - unicodeFillerByteLength : 0;
    updateFiller(textLength - inputOffset - trailingAsciiChars);
    if (trailingAsciiChars) expectedHash.update('a'.repeat(trailingAsciiChars), 'utf8');
    const expectedDigest = expectedHash.digest('hex');
    const expectedChars = textLength + markers.reduce((sum, marker) => sum + 9 - marker.slotText.length, 0);
    const expectedBytes = byteLength + markers.reduce((sum, marker) => sum + 9 - marker.bytes.length, 0);
    if (saved.writtenChars !== expectedChars || saved.writtenBytes !== expectedBytes || actualHash !== expectedDigest) {
      throw new Error('Streamed save bytes did not match the expected full-revision content');
    }
    saveMetrics = { saveMs: Math.round(performance.now() - saveStart), savedChars: saved.writtenChars,
      savedBytes: saved.writtenBytes, sha256: actualHash };
  }
  const historyBaseRevision = store.revision;
  const historyOffset = unicode && byteLength > 128 ? 101 : byteLength > 128 ? 100 : 0;
  const historyValueLength = unicode ? 2 : 1;
  const initialHistoryValue = await store.readTextRange(historyOffset, historyOffset + historyValueLength);
  if (unicode && initialHistoryValue !== '😀') throw new Error('The history range split a supplementary character');
  const historyValues = [];
  const historyRevisions = [];
  const historyStart = performance.now();
  for (let index = 0; index < 128; index += 1) {
    const value = unicode
      ? String.fromCharCode(98 + (index % 25), 65 + (index % 26))
      : String.fromCharCode(98 + (index % 25));
    const result = await store.replaceRange(historyOffset, historyOffset + historyValueLength, value);
    historyValues.push(value);
    historyRevisions.push(result.revision);
  }
  for (let index = historyRevisions.length - 1; index >= 0; index -= 1) {
    await store.checkoutRevision(index === 0 ? historyBaseRevision : historyRevisions[index - 1]);
    const expected = index === 0 ? initialHistoryValue : historyValues[index - 1];
    if (await store.readTextRange(historyOffset, historyOffset + historyValueLength) !== expected) {
      throw new Error(`Undo depth check failed at step ${index + 1}`);
    }
  }
  for (let index = 0; index < historyRevisions.length; index += 1) {
    await store.checkoutRevision(historyRevisions[index]);
    if (await store.readTextRange(historyOffset, historyOffset + historyValueLength) !== historyValues[index]) {
      throw new Error(`Redo depth check failed at step ${index + 1}`);
    }
  }
  const historyMetrics = {
    edits: historyRevisions.length,
    undoSteps: historyRevisions.length,
    redoSteps: historyRevisions.length,
    elapsedMs: Math.round(performance.now() - historyStart),
    retainedRevisions: store.roots.size,
  };
  if (typeof global.gc === 'function') global.gc();
  const memory = process.memoryUsage();
  process.stdout.write(JSON.stringify({
    byteLength,
    fixture: denseLines ? 'dense-lines' : sparseLines ? 'sparse-lines' : unicode ? 'unicode-emoji' : 'plain-text',
    textLength,
    pages: store.pageCount,
    pageBytes: store.pageBytes,
    firstPageMs: Math.round(firstPageMs),
    indexMs: Math.round(indexMs),
    rangeReads,
    progressEvents,
    cacheBytes: store.cachedPageBytes,
    undoRedo: undoRedoMetrics,
    historyStress: historyMetrics,
    heapUsedMiB: Math.round(memory.heapUsed / 1024 / 1024),
    rssMiB: Math.round(memory.rss / 1024 / 1024),
    revisions: store.revision + 1,
    verifiedRanges: markers.map(({ text, offset, byteOffset }) => ({ text, offset, ...(offset === byteOffset ? {} : { byteOffset }) })),
    ...(saveMetrics ? { streamedSave: saveMetrics } : {}),
  }, null, 2) + '\n');
  await store.dispose();
})().catch(async (error) => {
  await store.dispose();
  console.error(error);
  process.exitCode = 1;
});
