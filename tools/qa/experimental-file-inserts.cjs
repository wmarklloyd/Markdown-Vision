'use strict';

// File-backed insertion slabs for the document-session experiment. This is a
// temporary cache: the journal remains the recovery authority. Each piece is
// bounded, so splitting or finding line breaks never reads the full insertion.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const SLAB_CHARS = 32 * 1024;

class FileInsertBuffer {
  static async create() {
    const filename = path.join(os.tmpdir(), `mv-inserts-${randomUUID()}.tmp`);
    return new FileInsertBuffer(await fs.open(filename, 'wx+', 0o600), filename);
  }

  constructor(handle, filename) {
    this.handle = handle;
    this.filename = filename;
    this.endBytes = 0;
    this.disposed = false;
  }

  async prepare(text, signal) {
    async function* chunks() { yield text; }
    return this.prepareStream(chunks(), signal);
  }

  async prepareStream(chunks, signal) {
    const pieces = [];
    for await (const text of chunks) for (let at = 0; at < text.length; at += SLAB_CHARS) {
      signal?.throwIfAborted();
      if (this.disposed) throw new Error('Inserted-text storage is closed');
      const chunk = text.slice(at, at + SLAB_CHARS);
      const bytes = Buffer.from(chunk, 'utf16le');
      const byteStart = this.endBytes;
      if (!Number.isSafeInteger(byteStart + bytes.length)) throw new RangeError('Inserted text is too large');
      // Reserve before writing: a failed or cancelled preparation can leave
      // unreachable data but can never overwrite bytes used by old revisions.
      this.endBytes += bytes.length;
      let written = 0;
      while (written < bytes.length) {
        const result = await this.handle.write(bytes, written, bytes.length - written, byteStart + written);
        if (!result.bytesWritten) throw new Error('Inserted-text write made no progress');
        written += result.bytesWritten;
        signal?.throwIfAborted();
      }
      let newlines = 0;
      for (let index = 0; index < chunk.length; index++) if (chunk.charCodeAt(index) === 10) newlines++;
      pieces.push({ kind: 'inserted', buffer: { byteStart, length: chunk.length }, start: 0,
        length: chunk.length, newlines });
    }
    return { pieces, commit() {}, rollback() {} };
  }

  async read(slab, start, end) {
    if (this.disposed || !slab || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)
        || start < 0 || end < start || end > slab.length) throw new RangeError('Invalid inserted-text range');
    const bytes = Buffer.alloc((end - start) * 2);
    let filled = 0;
    while (filled < bytes.length) {
      const result = await this.handle.read(bytes, filled, bytes.length - filled, slab.byteStart + start * 2 + filled);
      if (!result.bytesRead) throw new Error('Inserted-text file ended unexpectedly');
      filled += result.bytesRead;
    }
    return bytes.toString('utf16le');
  }

  async countNewlines(slab, start, end) {
    const text = await this.read(slab, start, end);
    let count = 0;
    for (let index = 0; index < text.length; index++) if (text.charCodeAt(index) === 10) count++;
    return count;
  }

  async findNthNewline(slab, start, length, ordinal) {
    const text = await this.read(slab, start, start + length);
    let position = -1;
    for (let index = 0; index <= ordinal; index++) {
      position = text.indexOf('\n', position + 1);
      if (position < 0) throw new RangeError('Inserted-text newline is missing');
    }
    return position;
  }

  async dispose() {
    if (this.disposed) return;
    this.disposed = true;
    try { await this.handle.close(); } finally { await fs.unlink(this.filename).catch(() => {}); }
  }
}

module.exports = { FileInsertBuffer, SLAB_CHARS };
