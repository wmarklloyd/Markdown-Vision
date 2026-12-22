'use strict';

// A recovery copy always targets a new file. The original document and any
// existing destination stay untouched, including if another program creates
// the destination while the copy is being written.
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

async function writeRecoveryCopy(store, destinationPath, options = {}) {
  if (typeof destinationPath !== 'string' || !destinationPath.trim()) throw new TypeError('A recovery destination is required');
  const destination = path.resolve(destinationPath);
  const temporary = path.join(path.dirname(destination), `.${path.basename(destination)}.${randomUUID()}.mv-recovery`);
  const revision = options.revision ?? store.revision;
  const release = store.retainRevision(revision);
  let file;
  let created = false;
  try {
    options.signal?.throwIfAborted();
    file = await fs.open(temporary, 'wx', 0o600);
    created = true;
    const result = await store.writeEncodedRevision(async (bytes, progress) => {
      let offset = 0;
      while (offset < bytes.length) {
        options.signal?.throwIfAborted();
        const write = await file.write(bytes, offset, bytes.length - offset);
        if (!write.bytesWritten) throw new Error('The recovery copy write made no progress');
        offset += write.bytesWritten;
      }
      options.onProgress?.({ ...progress, writtenBytes: progress.writtenBytes + bytes.length });
    }, { revision, signal: options.signal, onTextChunk: options.onTextChunk });
    options.signal?.throwIfAborted();
    await file.sync();
    await file.close();
    file = null;
    options.signal?.throwIfAborted();
    // link() publishes atomically without replacing an existing destination.
    await fs.link(temporary, destination);
    await fs.unlink(temporary).catch(() => {});
    created = false;
    return { ...result, destination };
  } finally {
    await file?.close().catch(() => {});
    if (created) await fs.unlink(temporary).catch(() => {});
    release();
  }
}

module.exports = { writeRecoveryCopy };

