const { open } = require('node:fs/promises');
const { randomUUID } = require('node:crypto');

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

function createDocumentSessions() {
  const sessions = new Map();

  async function close(owner, id) {
    const session = sessions.get(owner);
    if (!session || (id !== undefined && session.id !== id)) return;
    sessions.delete(owner);
    session.controller.abort();
    if (session.file) await session.file.close();
  }

  return {
    close,
    async open(owner, filePath) {
      const closing = close(owner);
      const session = { id: randomUUID(), controller: new AbortController(), file: null, busy: false };
      sessions.set(owner, session);
      try {
        await closing;
        session.controller.signal.throwIfAborted();
        const file = await openDocumentFile(filePath);
        if (session.controller.signal.aborted) {
          await file.close();
          session.controller.signal.throwIfAborted();
        }
        session.file = file;
        return { id: session.id, byteLength: file.byteLength, chunkBytes: DOCUMENT_READ_BYTES };
      } catch (error) {
        await close(owner, session.id);
        throw error;
      }
    },
    async read(owner, id, offset) {
      const session = sessions.get(owner);
      if (!session?.file || session.id !== id) throw new Error('Document read session is closed.');
      if (session.busy) throw new Error('A document read is already in progress.');
      session.busy = true;
      try {
        const bytes = await session.file.read(offset, DOCUMENT_READ_BYTES, session.controller.signal);
        await session.file.verifyUnchanged();
        session.controller.signal.throwIfAborted();
        return bytes;
      } finally {
        session.busy = false;
      }
    }
  };
}

module.exports = { DOCUMENT_READ_BYTES, openDocumentFile, createDocumentSessions };
