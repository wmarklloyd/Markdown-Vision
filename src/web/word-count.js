(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MarkdownVisionWordCount = api;
})(typeof self !== 'undefined' ? self : globalThis, () => {
  'use strict';

  // The document's word count, at every size. The scan that opens a document
  // counts its words in chunks (WordStream); an edit recounts only the chunks
  // it touches. Text no scan counted is read and counted in the background.
  const CHUNK_CHARS = 32 * 1024;
  const SLICE_MS = 6;
  const SCRIPT_WITHOUT_WORD_SPACES = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u;

  function isWordSeparator(code) {
    return (code >= 0x09 && code <= 0x0d) || code === 0x20 || code === 0xa0 || code === 0x1680
      || (code >= 0x2000 && code <= 0x200a) || code === 0x2028 || code === 0x2029 || code === 0x202f
      || code === 0x205f || code === 0x3000 || code === 0xfeff;
  }

  // 1 for a character that belongs to a word.
  const WORD = new Uint8Array(0x10000);
  for (let code = 0; code < WORD.length; code += 1) WORD[code] = isWordSeparator(code) ? 0 : 1;
  // No script that needs a segmenter has characters before Thai.
  const FIRST_SEGMENTED_CODE = 0x0e00;

  // In place of a segmenter: leaves chunks that need one pending. Segmenting
  // makes an object for every word, and the scan worker, which lives as long
  // as the document, would keep the heap that takes (about 150 MiB).
  const SEGMENT_LATER = Object.freeze({});
  // Characters counters read from their stores, for the QA driver.
  const readStats = { chars: 0 };

  // Where a chunk of this text should end: after its last separator, so that
  // words stay whole. Text without one is part of a run longer than a chunk.
  function chunkEnd(text) {
    let end = text.length;
    while (end > 0 && !isWordSeparator(text.charCodeAt(end - 1))) end -= 1;
    if (end) return end;
    const last = text.charCodeAt(text.length - 1);
    return last >= 0xd800 && last <= 0xdbff && text.length > 1 ? text.length - 1 : text.length;
  }

  // count and approximate describe the chunk on its own. When its first run
  // continues the previous chunk's last one, the document's total leaves out
  // that first run (head*), which the previous chunk already counted.
  function countChunk(text, segmenter, oversized) {
    const chunk = { chars: text.length, pending: false, count: 0, approximate: 0,
      headCount: 0, headApproximate: 0, opens: false, continues: false };
    if (!text) return chunk;
    chunk.opens = !isWordSeparator(text.charCodeAt(0));
    chunk.continues = !isWordSeparator(text.charCodeAt(text.length - 1));
    // Counts every run as one word, then corrects the runs of a script
    // without spaces between words. They are segmented in one call: each
    // call holds memory until a later collection.
    const runs = [];
    let headChars = 0;
    const correct = (runStart, runEnd) => {
      const run = text.slice(runStart, runEnd);
      if (!SCRIPT_WITHOUT_WORD_SPACES.test(run)) return;
      if (!segmenter || oversized) {
        chunk.approximate += 1;
        if (runStart === 0) chunk.headApproximate = 1;
        return;
      }
      if (runStart === 0) headChars = run.length;
      runs.push(run);
    };
    if (chunk.opens) chunk.headCount = 1;
    let count = 0;
    let previous = 0;
    let runStart = 0;
    let codes = 0;
    for (let offset = 0; offset < text.length; offset += 1) {
      const code = text.charCodeAt(offset);
      const word = WORD[code];
      if (word !== previous) {
        if (word) { count += 1; runStart = offset; }
        else {
          if (codes >= FIRST_SEGMENTED_CODE) correct(runStart, offset);
          codes = 0;
        }
        previous = word;
      }
      if (word) codes |= code;
    }
    if (codes >= FIRST_SEGMENTED_CODE) correct(runStart, text.length);
    if (runs.length && segmenter === SEGMENT_LATER) return { chars: text.length, pending: true };
    if (runs.length) {
      count -= runs.length;
      if (headChars) chunk.headCount = 0;
      for (const { index, isWordLike } of segmenter.segment(runs.join('\n'))) {
        if (!isWordLike) continue;
        count += 1;
        if (index < headChars) chunk.headCount += 1;
      }
    }
    chunk.count = count;
    return chunk;
  }

  // Counts text that arrives in pieces, in the chunks DocumentWordCount makes.
  const PACKED_FIELDS = 6;
  const MAX_REMEMBERED_EDITS = 10_000;
  class WordStream {
    constructor({ segmenter = null, chunkChars = CHUNK_CHARS } = {}) {
      this.segmenter = segmenter;
      this.chunkChars = chunkChars;
      this._rest = '';
      this._packed = [];
    }

    push(text) {
      text = this._rest + text;
      let offset = 0;
      // A chunk of the full size is cut only once more text follows it.
      while (text.length - offset > this.chunkChars) {
        const wanted = text.slice(offset, offset + this.chunkChars);
        const part = wanted.slice(0, chunkEnd(wanted));
        this._add(countChunk(part, this.segmenter,
          part.length === wanted.length && !isWordSeparator(part.charCodeAt(part.length - 1))));
        offset += part.length;
      }
      this._rest = text.slice(offset);
    }

    _add({ chars, pending, count, approximate, headCount, headApproximate, opens, continues }) {
      if (pending) this._packed.push(chars, 0, 0, 0, 0, 4);
      else this._packed.push(chars, count, approximate, headCount, headApproximate, (opens ? 1 : 0) | (continues ? 2 : 0));
    }

    // The counted chunks, for DocumentWordCount's counted option.
    finish() {
      if (this._rest) this._add(countChunk(this._rest, this.segmenter, false));
      this._rest = '';
      return Uint32Array.from(this._packed);
    }
  }

  function countedLength(packed) {
    let length = 0;
    for (let index = 0; index < packed.length; index += PACKED_FIELDS) length += packed[index];
    return length;
  }

  function unpackChunks(packed) {
    const chunks = [];
    for (let index = 0; index < packed.length; index += PACKED_FIELDS) {
      if (packed[index + 5] & 4) { chunks.push({ chars: packed[index], pending: true }); continue; }
      chunks.push({ chars: packed[index], pending: false, count: packed[index + 1], approximate: packed[index + 2],
        headCount: packed[index + 3], headApproximate: packed[index + 4],
        opens: (packed[index + 5] & 1) !== 0, continues: (packed[index + 5] & 2) !== 0 });
    }
    return chunks;
  }

  class DocumentWordCount {
    // onChange runs when the count of the current revision is complete.
    // counted: { revision, chunks } of the store from a WordStream.
    constructor(store, { segmenter = null, onChange = null, chunkChars = CHUNK_CHARS, counted = null } = {}) {
      this.segmenter = segmenter;
      this.onChange = onChange;
      this.chunkChars = chunkChars;
      this._running = null;
      this._active = false;
      this._paused = true;
      this._open(store);
      if (counted) {
        this.revision = counted.revision;
        this.chunks = unpackChunks(counted.chunks);
      }
    }

    _open(store) {
      this.store = store;
      this.revision = store.revision;
      this.chunks = store.length ? [{ chars: store.length, pending: true }] : [];
      // The edit that made each revision, so Undo and Redo can retrace it.
      this._edits = new Map();
      this._restartAt();
    }

    _restartAt(index = 0, offset = 0) {
      this._index = index;
      this._offset = offset;
    }

    get complete() { return this.chunks.every(({ pending }) => !pending); }

    // { count, approximate } of the current revision, or null while counting.
    get totals() {
      let count = 0;
      let approximate = 0;
      let previous = null;
      for (const chunk of this.chunks) {
        if (chunk.pending) return null;
        count += chunk.count;
        approximate += chunk.approximate;
        if (previous?.continues && chunk.opens) {
          count -= chunk.headCount;
          approximate -= chunk.headApproximate;
        }
        previous = chunk;
      }
      return { count, approximate: approximate > 0 };
    }

    // An edit of the store: start in the new revision, with the lengths it
    // removed and inserted there.
    edit({ previousRevision, revision, start, removedLength, insertedLength }) {
      if (previousRevision !== this.revision) { this._open(this.store); this.resume(); return; }
      this.revision = revision;
      this._edits.set(revision, { previousRevision, start, removedLength, insertedLength });
      if (this._edits.size > MAX_REMEMBERED_EDITS) this._edits.delete(this._edits.keys().next().value);
      this._change(start, removedLength, insertedLength);
      this.resume();
    }

    // Undo or Redo put the store back at a revision it had: retraces the
    // edits between them, or counts everything again if one is forgotten.
    checkout(revision) {
      if (revision === this.revision) return;
      const back = [];
      const depths = new Map([[this.revision, 0]]);
      for (let at = this._edits.get(this.revision); at; at = this._edits.get(at.previousRevision)) {
        back.push(at);
        depths.set(at.previousRevision, back.length);
      }
      const forward = [];
      let at = revision;
      while (at !== undefined && !depths.has(at)) {
        const made = this._edits.get(at);
        if (made) forward.push(made);
        at = made?.previousRevision;
      }
      if (at === undefined) this._open(this.store);
      else {
        for (const made of back.slice(0, depths.get(at))) this._change(made.start, made.insertedLength, made.removedLength);
        for (const made of forward.reverse()) this._change(made.start, made.removedLength, made.insertedLength);
        this.revision = revision;
      }
      this.resume();
    }

    _change(start, removedLength, insertedLength) {
      const end = start + removedLength;
      let first = -1;
      let last = -1;
      let firstOffset = 0;
      let chars = 0;
      for (let index = 0, offset = 0; index < this.chunks.length; index += 1) {
        const chunkStart = offset;
        offset += this.chunks[index].chars;
        if (offset < start) continue;
        if (chunkStart > end) break;
        if (first < 0) { first = index; firstOffset = chunkStart; }
        last = index;
        chars += this.chunks[index].chars;
      }
      chars += insertedLength - removedLength;
      const replacement = chars > 0 ? [{ chars, pending: true }] : [];
      if (first < 0) this.chunks = replacement;
      else this.chunks.splice(first, last - first + 1, ...replacement);
      if (first <= this._index) this._restartAt(Math.max(0, first), firstOffset);
    }

    // The same text in another store (the document was saved and reopened).
    rebind(store, savedRevision) {
      if (savedRevision === this.revision && store.length === this.chunks.reduce((total, { chars }) => total + chars, 0)) {
        this.store = store;
        this.revision = store.revision;
        this._edits.clear();
      } else this._open(store);
      this.resume();
    }

    start() { this._paused = false; this.resume(); }
    pause() { this._paused = true; }

    resume() {
      if (this._paused || this._active) return;
      this._active = true;
      this._running = this._run().catch((error) => {
        if (!this._paused) console.error('Words could not be counted:', error);
      });
    }

    // Resolves once counting has stopped: complete, paused or failed.
    async settled() { while (this._active) await this._running; }

    // Inactive in the same step that finds nothing left to count, so an edit
    // right after starts a new run.
    async _run() {
      try { await this._countPending(); } catch (error) { this._active = false; throw error; }
    }

    async _countPending() {
      let deadline = performance.now() + SLICE_MS;
      while (!this._paused) {
        while (this._index < this.chunks.length && !this.chunks[this._index].pending) {
          this._offset += this.chunks[this._index].chars;
          this._index += 1;
        }
        if (this._index >= this.chunks.length) {
          this.onChange?.(this.totals);
          if (this._index >= this.chunks.length) { this._active = false; return; }
          continue;
        }
        const { store, revision } = this;
        const pending = this.chunks[this._index];
        const index = this._index;
        const offset = this._offset;
        const wanted = Math.min(this.chunkChars, pending.chars);
        let text;
        try { text = await store.readTextRange(offset, offset + wanted, { revision, maxChars: wanted }); }
        catch (error) {
          // A save replaced the store, which ended the read in the old one.
          if (store !== this.store) continue;
          throw error;
        }
        readStats.chars += wanted;
        // An edit or a new store while reading: look again.
        if (store !== this.store || revision !== this.revision || this.chunks[index] !== pending) continue;
        const end = wanted < pending.chars ? chunkEnd(text) : text.length;
        const part = text.slice(0, end);
        const chunk = countChunk(part, this.segmenter,
          end === wanted && wanted < pending.chars && !isWordSeparator(part.charCodeAt(end - 1)));
        pending.chars -= end;
        this.chunks.splice(index, pending.chars ? 0 : 1, chunk);
        if (performance.now() >= deadline) {
          await new Promise((resolve) => { setTimeout(resolve, 0); });
          deadline = performance.now() + SLICE_MS;
        }
      }
      this._active = false;
    }
  }

  return { DocumentWordCount, WordStream, SEGMENT_LATER, readStats, countedLength, countChunk, CHUNK_CHARS };
});
