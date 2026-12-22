'use strict';

// Framed experimental journal. The payload is exact UTF-16 code units, so
// lone surrogates survive recovery. A SHA-256 digest covers header and body.
const { createHash } = require('node:crypto');
const MAGIC = Buffer.from('MVJ2');
const CHECKOUT_MAGIC = Buffer.from('MVC2');
const RETAIN_MAGIC = Buffer.from('MVP2');
const RELEASE_MAGIC = Buffer.from('MVR2');
const MULTI_MAGIC = Buffer.from('MVM2');
const STREAMED_MULTI_MAGIC = Buffer.from('MVN2');
const MAX_MULTI_RECORD_CHARS = 4 * 1024 * 1024;
const HEADER_BYTES = 44;
const DIGEST_BYTES = 32;
const CHUNK_BYTES = 64 * 1024;

async function readExact(file, position, length) {
  const buffer = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const { bytesRead } = await file.read(buffer, done, length - done, position + done);
    if (!bytesRead) throw new Error('The recovery journal ends in an incomplete record');
    done += bytesRead;
  }
  return buffer;
}

async function writeExact(file, bytes, position) {
  let done = 0;
  while (done < bytes.length) {
    const { bytesWritten } = await file.write(bytes, done, bytes.length - done, position + done);
    if (!bytesWritten) throw new Error('The recovery journal write made no progress');
    done += bytesWritten;
  }
}

function headerFor(entry) {
  const header = Buffer.alloc(HEADER_BYTES);
  const markers = { checkout: CHECKOUT_MAGIC, retain: RETAIN_MAGIC, release: RELEASE_MAGIC,
    multi: MULTI_MAGIC, 'multi-stream': STREAMED_MULTI_MAGIC };
  (markers[entry.kind] || MAGIC).copy(header);
  ['baseRevision', 'revision', 'start', 'end', 'textLength'].forEach((key, index) => {
    if (!Number.isSafeInteger(entry[key]) || entry[key] < 0) throw new RangeError(`Invalid journal ${key}`);
    header.writeBigUInt64LE(BigInt(entry[key]), 4 + index * 8);
  });
  return header;
}

function parseHeader(header) {
  const marker = header.subarray(0, 4);
  const kind = marker.equals(MAGIC) ? 'edit' : marker.equals(CHECKOUT_MAGIC) ? 'checkout'
    : marker.equals(RETAIN_MAGIC) ? 'retain' : marker.equals(RELEASE_MAGIC) ? 'release'
    : marker.equals(MULTI_MAGIC) ? 'multi' : marker.equals(STREAMED_MULTI_MAGIC) ? 'multi-stream' : null;
  if (!kind) throw new Error('Invalid recovery record marker');
  const entry = { kind };
  ['baseRevision', 'revision', 'start', 'end', 'textLength'].forEach((key, index) => {
    const value = header.readBigUInt64LE(4 + index * 8);
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError(`Invalid journal ${key}`);
    entry[key] = Number(value);
  });
  if (entry.kind === 'checkout' && (entry.start !== 0 || entry.end !== 0 || entry.textLength !== 0)) {
    throw new Error('Invalid recovery checkout record');
  }
  if ((kind === 'retain' || kind === 'release') && (!entry.start || entry.end !== 0 || entry.textLength !== 0)) {
    throw new Error('Invalid recovery lease record');
  }
  if (kind === 'multi' && (entry.start !== 0 || entry.end !== 0 || entry.textLength > MAX_MULTI_RECORD_CHARS)) {
    throw new Error('Invalid recovery multi-edit record');
  }
  if (kind === 'multi-stream' && (entry.start > entry.textLength || entry.end !== 0)) {
    throw new Error('Invalid recovery streamed multi-edit record');
  }
  return entry;
}

async function appendEditChunks(file, position, entry, chunks) {
  const header = headerFor(entry);
  if (!Number.isSafeInteger(position + HEADER_BYTES + entry.textLength * 2 + DIGEST_BYTES)) {
    throw new RangeError('The recovery journal is too large for exact offsets');
  }
  const hash = createHash('sha256').update(header);
  await writeExact(file, header, position);
  let cursor = position + header.length;
  let count = 0;
  for await (const text of chunks) {
    if (typeof text !== 'string') throw new TypeError('Replacement chunks must be strings');
    count += text.length;
    if (!Number.isSafeInteger(count) || count > entry.textLength) {
      throw new RangeError('Replacement stream exceeded its declared length');
    }
    for (let offset = 0; offset < text.length; offset += CHUNK_BYTES / 2) {
      const bytes = Buffer.from(text.slice(offset, offset + CHUNK_BYTES / 2), 'utf16le');
      hash.update(bytes);
      await writeExact(file, bytes, cursor);
      cursor += bytes.length;
    }
  }
  if (count !== entry.textLength) throw new RangeError('Replacement stream ended before its declared length');
  await writeExact(file, hash.digest(), cursor);
  await file.sync();
  return cursor + DIGEST_BYTES;
}

async function replayEdits(file, position, fileSize, store, { allowIncompleteTail = false, leaseState = null, signal } = {}) {
  while (position < fileSize) {
    signal?.throwIfAborted();
    if (fileSize - position < HEADER_BYTES) {
      if (allowIncompleteTail) return { position, incomplete: true };
      throw new Error('The recovery journal ends in an incomplete record');
    }
    const header = await readExact(file, position, HEADER_BYTES);
    const entry = parseHeader(header);
    const payloadStart = position + HEADER_BYTES;
    const payloadBytes = entry.textLength * 2;
    const recordEnd = payloadStart + payloadBytes + DIGEST_BYTES;
    if (!Number.isSafeInteger(recordEnd) || recordEnd > fileSize) {
      if (allowIncompleteTail && Number.isSafeInteger(recordEnd)) return { position, incomplete: true };
      throw new Error('The recovery journal ends in an incomplete record');
    }
    if (entry.baseRevision !== store.revision) throw new Error('Recovery revisions are out of order');
    const hash = createHash('sha256').update(header);
    for (let cursor = payloadStart; cursor < payloadStart + payloadBytes; cursor += CHUNK_BYTES) {
      signal?.throwIfAborted();
      hash.update(await readExact(file, cursor, Math.min(CHUNK_BYTES, payloadStart + payloadBytes - cursor)));
    }
    const digest = await readExact(file, payloadStart + payloadBytes, DIGEST_BYTES);
    if (!hash.digest().equals(digest)) throw new Error('The recovery journal record failed its integrity check');
    async function* chunks() {
      for (let cursor = payloadStart; cursor < payloadStart + payloadBytes; cursor += CHUNK_BYTES) {
        signal?.throwIfAborted();
        const bytes = await readExact(file, cursor, Math.min(CHUNK_BYTES, payloadStart + payloadBytes - cursor));
        yield bytes.toString('utf16le');
      }
    }
    if (entry.kind === 'retain') {
      if (!leaseState || leaseState.leases.has(entry.start)) throw new Error('Invalid recovery lease');
      const release = store.retainRevision(entry.revision);
      leaseState.leases.set(entry.start, { revision: entry.revision, release });
      leaseState.lastId = Math.max(leaseState.lastId, entry.start);
    } else if (entry.kind === 'release') {
      const lease = leaseState?.leases.get(entry.start);
      if (!lease || lease.revision !== entry.revision) throw new Error('Invalid recovery lease release');
      lease.release();
      leaseState.leases.delete(entry.start);
    } else {
      let result;
      if (entry.kind === 'checkout') result = await store.checkoutRevision(entry.revision);
      else if (entry.kind === 'multi') {
        const parts = [];
        for await (const chunk of chunks()) parts.push(chunk);
        result = await store.applyEdits(JSON.parse(parts.join('')), { baseRevision: entry.baseRevision });
      } else if (entry.kind === 'multi-stream') {
        const manifestBytes = entry.start * 2;
        const manifest = JSON.parse((await readExact(file, payloadStart, manifestBytes)).toString('utf16le'));
        if (!Array.isArray(manifest)) throw new Error('Invalid recovery multi-edit manifest');
        let cursor = payloadStart + manifestBytes;
        const edits = manifest.map(edit => {
          if (!Number.isSafeInteger(edit?.textLength) || edit.textLength < 0) throw new Error('Invalid recovery multi-edit length');
          const start = cursor;
          cursor += edit.textLength * 2;
          if (!Number.isSafeInteger(cursor) || cursor > payloadStart + payloadBytes) throw new Error('Invalid recovery multi-edit payload');
          const end = cursor;
          async function* editChunks() {
            for (let at = start; at < end; at += CHUNK_BYTES) {
              signal?.throwIfAborted();
              yield (await readExact(file, at, Math.min(CHUNK_BYTES, end - at))).toString('utf16le');
            }
          }
          return { start: edit.start, end: edit.end, textLength: edit.textLength, chunks: editChunks() };
        });
        if (cursor !== payloadStart + payloadBytes) throw new Error('Invalid recovery multi-edit payload length');
        result = await store.applyEditsFromChunks(edits, { baseRevision: entry.baseRevision });
      } else result = await store.replaceRangeFromChunks(entry.start, entry.end, chunks(), entry.textLength,
        { baseRevision: entry.baseRevision });
      if (result.revision !== entry.revision) throw new Error('Recovery revisions are invalid');
    }
    position = recordEnd;
  }
  return { position, incomplete: false };
}

module.exports = { appendEditChunks, replayEdits, MAX_MULTI_RECORD_CHARS };

