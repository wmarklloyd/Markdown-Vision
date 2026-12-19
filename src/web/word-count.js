(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MarkdownVisionWordCount = api;
})(typeof self !== 'undefined' ? self : globalThis, () => {
  'use strict';

  // The document's word count, at every size. The text is counted once, in
  // chunks, in the background; an edit recounts only the chunks it touches.
  const CHUNK_CHARS = 32 * 1024;
  const SLICE_MS = 6;
  const SCRIPT_WITHOUT_WORD_SPACES = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u;

  function isWordSeparator(code) {
    return (code >= 0x09 && code <= 0x0d) || code === 0x20 || code === 0xa0 || code === 0x1680
      || (code >= 0x2000 && code <= 0x200a) || code === 0x2028 || code === 0x2029 || code === 0x202f
      || code === 0x205f || code === 0x3000 || code === 0xfeff;
  }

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
    const scripts = SCRIPT_WITHOUT_WORD_SPACES.test(text);
    let runStart = -1;
    let first = true;
    for (let offset = 0; offset <= text.length; offset += 1) {
      if (offset < text.length && !isWordSeparator(text.charCodeAt(offset))) {
        if (runStart < 0) runStart = offset;
        continue;
      }
      if (runStart < 0) continue;
      let count = 1;
      let approximate = 0;
      if (scripts) {
        const run = text.slice(runStart, offset);
        if (SCRIPT_WITHOUT_WORD_SPACES.test(run)) {
          if (!segmenter || oversized) approximate = 1;
          else {
            count = 0;
            for (const segment of segmenter.segment(run)) if (segment.isWordLike) count += 1;
          }
        }
      }
      chunk.count += count;
      chunk.approximate += approximate;
      if (first && runStart === 0) { chunk.headCount = count; chunk.headApproximate = approximate; }
      first = false;
      runStart = -1;
    }
    return chunk;
  }

  class DocumentWordCount {
    // onChange runs when the count of the current revision is complete.
    constructor(store, { segmenter = null, onChange = null, chunkChars = CHUNK_CHARS } = {}) {
      this.segmenter = segmenter;
      this.onChange = onChange;
      this.chunkChars = chunkChars;
      this._running = null;
      this._active = false;
      this._paused = true;
      this._open(store);
    }

    _open(store) {
      this.store = store;
      this.revision = store.revision;
      this.chunks = store.length ? [{ chars: store.length, pending: true }] : [];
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
      this.resume();
    }

    // The same text in another store (the document was saved and reopened).
    rebind(store, savedRevision) {
      if (savedRevision === this.revision && store.length === this.chunks.reduce((total, { chars }) => total + chars, 0)) {
        this.store = store;
        this.revision = store.revision;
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
        const text = await store.readTextRange(offset, offset + wanted, { revision, maxChars: wanted });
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

  return { DocumentWordCount, countChunk, CHUNK_CHARS };
});
