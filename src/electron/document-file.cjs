const fs = require('node:fs/promises');
const path = require('node:path');
const { open } = fs;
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
        let pathCurrent;
        try { pathCurrent = await fs.stat(this.path, { bigint: true }); }
        catch { throw new Error('Document changed while it was being read.'); }
        if (!sameFileSnapshot(current, this.snapshot) || !sameFileSnapshot(pathCurrent, this.snapshot)) {
          throw new Error('Document changed while it was being read.');
        }
      },
      close: () => handle.close(),
      snapshot: initial,
      path: filePath,
    };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

function sameFileSnapshot(left, right) {
  return left.dev === right.dev && left.ino === right.ino && left.size === right.size
    && left.mtimeNs === right.mtimeNs && left.ctimeNs === right.ctimeNs;
}

async function statUnchanged(file) {
  let current;
  try { current = await fs.stat(file.path, { bigint: true }); }
  catch { throw new Error('Document changed outside Markdown Vision.'); }
  if (!sameFileSnapshot(current, file.snapshot)) throw new Error('Document changed outside Markdown Vision.');
}

function createDocumentSessions() {
  const sessions = new Map();

  async function close(owner, id) {
    const session = sessions.get(owner);
    if (!session || (id !== undefined && session.id !== id)) return;
    sessions.delete(owner);
    session.controller.abort();
    if (session.save) {
      const save = session.save;
      session.save = null;
      if (save.handle) await save.handle.close().catch(() => {});
      await fs.unlink(save.path).catch(() => {});
    }
    if (session.file) await session.file.close();
  }

  return {
    close,
    async open(owner, filePath) {
      const closing = close(owner);
      const session = { id: randomUUID(), controller: new AbortController(), file: null, busy: false, idle: null, save: null };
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
        session.idle?.();
        session.idle = null;
      }
    },
    async beginSave(owner, documentId, { bom = false, lineEnding = '\n' } = {}) {
      const session = sessions.get(owner);
      if (!session?.file || typeof documentId !== 'string' || !documentId
          || typeof bom !== 'boolean' || !['\n', '\r\n', '\r'].includes(lineEnding)) {
        throw new Error('Document save session is invalid.');
      }
      if (session.save) throw new Error('A document save is already in progress.');
      const saveId = randomUUID();
      const save = { id: saveId, path: null, handle: null, sequence: 0, writtenBytes: 0, documentId };
      session.save = save;
      try {
        await statUnchanged(session.file);
        if (sessions.get(owner) !== session || session.controller.signal.aborted) throw new Error('Document save session was closed.');
        const directory = path.dirname(session.file.path);
        save.path = path.join(directory, `.${path.basename(session.file.path)}.${saveId}.mvtmp`);
        save.handle = await open(save.path, 'wx', Number(session.file.snapshot.mode & 0o777n));
        if (sessions.get(owner) !== session || session.controller.signal.aborted) throw new Error('Document save session was closed.');
        return { status: 'ready', saveId };
      } catch (error) {
        if (session.save === save) session.save = null;
        if (save.handle) await save.handle.close().catch(() => {});
        if (save.path) await fs.unlink(save.path).catch(() => {});
        throw new Error(`Could not stage the saved document: ${error.message}`);
      }
    },
    async writeSaveChunk(owner, saveId, sequence, bytes) {
      const session = sessions.get(owner);
      const save = session?.save;
      if (!save || save.id !== saveId) throw new Error('Document save session is closed.');
      if (!Number.isSafeInteger(sequence) || sequence !== save.sequence
          || !(bytes instanceof Uint8Array) || bytes.byteLength < 1 || bytes.byteLength > 4 * 1024 * 1024) {
        throw new Error('Document save chunk is invalid or out of order.');
      }
      let offset = 0;
      while (offset < bytes.byteLength) {
        const { bytesWritten } = await save.handle.write(bytes, offset, bytes.byteLength - offset, null);
        if (!bytesWritten) throw new Error('Could not write the saved document.');
        offset += bytesWritten;
      }
      save.sequence += 1;
      save.writtenBytes += bytes.byteLength;
      return { status: 'written', sequence };
    },
    async commitSave(owner, saveId, { chunkCount, writtenBytes } = {}) {
      const session = sessions.get(owner);
      const save = session?.save;
      if (!save || save.id !== saveId) throw new Error('Document save session is closed.');
      if (!Number.isSafeInteger(chunkCount) || chunkCount !== save.sequence
          || !Number.isSafeInteger(writtenBytes) || writtenBytes !== save.writtenBytes || writtenBytes < 0) {
        throw new Error('The saved document is incomplete.');
      }
      let refreshed = null;
      let previous = null;
      let replaced = false;
      try {
        await save.handle.sync();
        await save.handle.close();
        save.handle = null;
        while (session.busy) await new Promise((resolve) => { session.idle = resolve; });
        if (sessions.get(owner) !== session || session.controller.signal.aborted) {
          throw new Error('Document save session was closed.');
        }
        await statUnchanged(session.file);
        const staged = await fs.stat(save.path, { bigint: true });
        if (staged.size !== BigInt(save.writtenBytes)) throw new Error('The staged document size is invalid.');
        refreshed = await openDocumentFile(save.path);
        previous = session.file;
        // On Windows a document opened for ranged reads can prevent replacing
        // the path. Close that handle only after the final conflict check; if
        // replacement fails, reopen the untouched original for continued use.
        await previous.close();
        session.file = null;
        try { await fs.rename(save.path, previous.path); }
        catch (error) {
          session.file = await openDocumentFile(previous.path).catch(() => null);
          throw error;
        }
        replaced = true;
        refreshed.path = previous.path;
        session.file = refreshed;
        refreshed.snapshot = await fs.stat(previous.path, { bigint: true });
        // The renderer disposes the old store after it has indexed the fresh
        // file session. Give that session a new ID so a late close for the old
        // ID cannot invalidate the newly rebound store.
        session.id = randomUUID();
        session.save = null;
        return { status: 'saved', fileSession: { id: session.id, byteLength: refreshed.byteLength, chunkBytes: DOCUMENT_READ_BYTES } };
      } catch (error) {
        if (replaced && refreshed) {
          session.file = refreshed;
          session.save = null;
          if (previous) await previous.close().catch(() => {});
          return { status: 'saved' };
        }
        if (refreshed && session.file !== refreshed) await refreshed.close().catch(() => {});
        if (save.handle) { await save.handle.close().catch(() => {}); save.handle = null; }
        await fs.unlink(save.path).catch(() => {});
        session.save = null;
        throw error;
      }
    },
    async cancelSave(owner, saveId) {
      const session = sessions.get(owner);
      const save = session?.save;
      if (!save || save.id !== saveId) return { status: 'cancelled' };
      session.save = null;
      if (save.handle) await save.handle.close().catch(() => {});
      await fs.unlink(save.path).catch(() => {});
      return { status: 'cancelled' };
    }
  };
}

module.exports = { DOCUMENT_READ_BYTES, openDocumentFile, createDocumentSessions };
