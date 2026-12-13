const { open } = require('node:fs/promises');

// Limit one read, independently of the document size or position.
const DOCUMENT_READ_BYTES = 256 * 1024;

async function openDocumentFile(filePath) {
  const handle = await open(filePath, 'r');
  try {
    const initial = await handle.stat({ bigint: true });
    if (!initial.isFile()) throw new Error('Expected a regular document file.');
    if (initial.size > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('Document offsets cannot be represented exactly.');
    const byteLength = Number(initial.size);
    return {
      byteLength,
      async read(offset, length = DOCUMENT_READ_BYTES, signal) {
        if (!Number.isSafeInteger(offset) || offset < 0 || offset > byteLength
            || !Number.isSafeInteger(length) || length < 1 || length > DOCUMENT_READ_BYTES) {
          throw new RangeError('Invalid document read range.');
        }
        signal?.throwIfAborted();
        const buffer = Buffer.allocUnsafe(Math.min(length, byteLength - offset));
        let filled = 0;
        while (filled < buffer.length) {
          const { bytesRead } = await handle.read(buffer, filled, buffer.length - filled, offset + filled);
          signal?.throwIfAborted();
          if (!bytesRead) throw new Error('Document changed while it was being read.');
          filled += bytesRead;
        }
        return buffer;
      },
      async verifyUnchanged() {
        const current = await handle.stat({ bigint: true });
        if (current.size !== initial.size || current.mtimeNs !== initial.mtimeNs || current.ctimeNs !== initial.ctimeNs) {
          throw new Error('Document changed while it was being read.');
        }
      },
      close: () => handle.close()
    };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

// The existing renderer API still expects a string. Keep that adapter here
// while migrating the renderer to consume byte ranges directly.
async function readDocumentText(filePath, signal, reportProgress = () => {}) {
  const file = await openDocumentFile(filePath);
  try {
    const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
    const chunks = [];
    reportProgress(0, file.byteLength);
    let nextUpdate = performance.now() + 100;
    for (let offset = 0; offset < file.byteLength;) {
      const bytes = await file.read(offset, DOCUMENT_READ_BYTES, signal);
      chunks.push(decoder.decode(bytes, { stream: true }));
      offset += bytes.length;
      const now = performance.now();
      if (offset < file.byteLength && now >= nextUpdate) {
        reportProgress(offset, file.byteLength);
        nextUpdate = now + 100;
      }
    }
    signal?.throwIfAborted();
    await file.verifyUnchanged();
    chunks.push(decoder.decode());
    const text = chunks.join('');
    reportProgress(file.byteLength, file.byteLength);
    return text;
  } finally {
    await file.close();
  }
}

module.exports = { DOCUMENT_READ_BYTES, openDocumentFile, readDocumentText };
