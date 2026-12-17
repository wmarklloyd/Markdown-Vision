const fs = require('node:fs/promises');
const path = require('node:path');
const { open } = fs;
const { randomUUID } = require('node:crypto');

// Limit one read, independently of the document size or position.
const DOCUMENT_READ_BYTES = 256 * 1024;
const MAX_DOCUMENT_READ_BYTES = 1024 * 1024;
const MAX_MANAGED_IMAGE_BYTES = 25 * 1024 * 1024;
const MANAGED_IMAGE_NAME = /^mv-[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\.(?:png|jpg|gif|webp|bmp)$/i;

async function openDocumentFile(filePath, maxReadBytes = DOCUMENT_READ_BYTES) {
  if (!Number.isSafeInteger(maxReadBytes) || maxReadBytes < 1 || maxReadBytes > MAX_DOCUMENT_READ_BYTES) {
    throw new RangeError('Invalid maximum document read size.');
  }
  const handle = await open(filePath, 'r');
  try {
    const initial = await handle.stat({ bigint: true });
    if (!initial.isFile()) throw new Error('Expected a regular document file.');
    if (initial.size > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('Document offsets cannot be represented exactly.');
    const byteLength = Number(initial.size);
    return {
      byteLength,
      async read(offset, length = maxReadBytes, signal) {
        if (!Number.isSafeInteger(offset) || offset < 0 || offset > byteLength
            || !Number.isSafeInteger(length) || length < 1 || length > maxReadBytes) {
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

async function destinationSnapshot(filePath) {
  try {
    const stat = await fs.lstat(filePath, { bigint: true });
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Save As destination is not a regular file.');
    return stat;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function samePath(left, right) {
  const a = path.resolve(left);
  const b = path.resolve(right);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function normalizeImageReferences(references, required = []) {
  if (!Array.isArray(references) || !Array.isArray(required) || references.length > 10000 || required.length > 10000) {
    throw new Error('Save As image references are invalid.');
  }
  const normalize = (items) => {
    const result = new Map();
    for (const name of items) {
      if (typeof name !== 'string' || !MANAGED_IMAGE_NAME.test(name)) throw new Error('Save As image references are invalid.');
      result.set(name.toLowerCase(), name);
    }
    return result;
  };
  const all = normalize(references);
  const requiredMap = normalize(required);
  for (const [key, name] of requiredMap) if (!all.has(key)) all.set(key, name);
  return { references: [...all.values()], required: [...requiredMap.values()] };
}

function imageSignatureMatches(name, bytes) {
  const extension = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  if (extension === 'png') return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (extension === 'jpg') return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (extension === 'gif') return bytes.subarray(0, 6).toString('ascii').match(/^GIF8[79]a$/) !== null;
  if (extension === 'webp') return bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  if (extension === 'bmp') return bytes.toString('ascii', 0, 2) === 'BM';
  return false;
}

async function readManagedImage(documentPath, name) {
  const parent = await fs.realpath(path.dirname(documentPath));
  const assets = path.join(path.dirname(documentPath), 'assets');
  let assetsStat;
  try { assetsStat = await fs.lstat(assets); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (assetsStat.isSymbolicLink() || !assetsStat.isDirectory()) throw new Error('The document assets folder is invalid.');
  const realAssets = await fs.realpath(assets);
  if (path.dirname(realAssets) !== parent) throw new Error('The document assets folder is invalid.');
  const imagePath = path.join(realAssets, name);
  let handle;
  try {
    const stat = await fs.lstat(imagePath);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > MAX_MANAGED_IMAGE_BYTES) {
      throw new Error('A referenced image is invalid.');
    }
    handle = await open(imagePath, 'r');
    const opened = await handle.stat();
    if (!opened.isFile() || opened.size !== stat.size || opened.size > MAX_MANAGED_IMAGE_BYTES) {
      throw new Error('A referenced image changed while it was being read.');
    }
    const bytes = await handle.readFile();
    if (!imageSignatureMatches(name, bytes)) throw new Error('A referenced image is invalid.');
    return bytes;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  } finally {
    await handle?.close().catch(() => {});
  }
}

async function ensureManagedImage(destinationPath, name, bytes, save) {
  const parent = await fs.realpath(path.dirname(destinationPath));
  const assets = path.join(path.dirname(destinationPath), 'assets');
  try {
    const stat = await fs.lstat(assets);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('The destination assets folder is invalid.');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await fs.mkdir(assets);
    save.createdAssetsDirectory = assets;
  }
  const realAssets = await fs.realpath(assets);
  if (path.dirname(realAssets) !== parent) throw new Error('The destination assets folder is invalid.');
  const imagePath = path.join(realAssets, name);
  let handle;
  try {
    handle = await open(imagePath, 'wx');
    save.createdImages.push(imagePath);
    await handle.writeFile(bytes);
    await handle.sync();
  } catch (error) {
    if (handle) {
      await handle.close().catch(() => {});
      handle = null;
      throw error;
    }
    if (error.code !== 'EEXIST') throw error;
    const stat = await fs.lstat(imagePath);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size !== bytes.length || stat.size > MAX_MANAGED_IMAGE_BYTES) {
      throw new Error('A different image with the same name already exists at the destination.');
    }
    const existing = await fs.readFile(imagePath);
    if (!existing.equals(bytes)) throw new Error('A different image with the same name already exists at the destination.');
  } finally {
    await handle?.close().catch(() => {});
  }
}

async function removeCreatedImages(save) {
  for (const imagePath of save.createdImages || []) await fs.unlink(imagePath).catch(() => {});
  if (save.createdAssetsDirectory) await fs.rmdir(save.createdAssetsDirectory).catch(() => {});
  save.createdImages = [];
  save.createdAssetsDirectory = null;
}

async function cleanupSave(save) {
  if (save?.handle) { await save.handle.close().catch(() => {}); save.handle = null; }
  if (save?.path) await fs.unlink(save.path).catch(() => {});
  await removeCreatedImages(save || {});
}

function createDocumentSessions({ readBytes = DOCUMENT_READ_BYTES } = {}) {
  if (!Number.isSafeInteger(readBytes) || readBytes < 1 || readBytes > MAX_DOCUMENT_READ_BYTES) {
    throw new RangeError('Invalid document session read size.');
  }
  const sessions = new Map();

  async function close(owner, id) {
    const session = sessions.get(owner);
    if (!session || (id !== undefined && session.id !== id)) return;
    sessions.delete(owner);
    session.controller.abort();
    if (session.save) {
      const save = session.save;
      session.save = null;
      await cleanupSave(save);
    }
    if (session.file) await session.file.close();
  }

  return {
    close,
    async open(owner, filePath) {
      const closing = close(owner);
      const sessionId = randomUUID();
      const session = { id: sessionId, documentId: sessionId, controller: new AbortController(), file: null, busy: false, idle: null, save: null };
      sessions.set(owner, session);
      try {
        await closing;
        session.controller.signal.throwIfAborted();
        const file = await openDocumentFile(filePath, readBytes);
        if (session.controller.signal.aborted) {
          await file.close();
          session.controller.signal.throwIfAborted();
        }
        session.file = file;
        return { id: session.id, documentId: session.documentId, byteLength: file.byteLength, chunkBytes: readBytes };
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
        const bytes = await session.file.read(offset, readBytes, session.controller.signal);
        await session.file.verifyUnchanged();
        session.controller.signal.throwIfAborted();
        return bytes;
      } finally {
        session.busy = false;
        session.idle?.();
        session.idle = null;
      }
    },
    getPath(owner, documentId) {
      const session = sessions.get(owner);
      if (!session?.file || session.documentId !== documentId) throw new Error('The document is no longer open.');
      return session.file.path;
    },
    describe(owner, documentId) {
      const session = sessions.get(owner);
      if (!session?.file || session.documentId !== documentId) throw new Error('The document is no longer open.');
      return { id: session.id, documentId: session.documentId, byteLength: session.file.byteLength, chunkBytes: readBytes };
    },
    committedSaveIdentity(owner, fileSessionId) {
      const session = sessions.get(owner);
      if (!session?.file || session.id !== fileSessionId || session.committedFileSessionId !== fileSessionId) return null;
      const { path: destination, snapshot } = session.file;
      const identity = Object.fromEntries(['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs']
        .map(key => [key, String(snapshot[key])]));
      if (!Number.isSafeInteger(session.committedRevision) || session.committedRevision < 0) return null;
      return { destination, identity, revision: session.committedRevision };
    },
    async beginSave(owner, documentId, { bom = false, lineEnding = '\n', revision } = {}) {
      const session = sessions.get(owner);
      if (!session?.file || session.documentId !== documentId
          || typeof bom !== 'boolean' || !['\n', '\r\n', '\r'].includes(lineEnding)) {
        throw new Error('Document save session is invalid.');
      }
      if (session.save) throw new Error('A document save is already in progress.');
      const saveId = randomUUID();
      const save = { id: saveId, kind: 'replace', revision, path: null, handle: null, sequence: 0,
        writtenBytes: 0, documentId, destinationPath: session.file.path,
        sourcePath: session.file.path, sourceSnapshot: session.file.snapshot,
        destinationSnapshot: session.file.snapshot, createdImages: [], createdAssetsDirectory: null };
      session.save = save;
      try {
        await statUnchanged(session.file);
        if (sessions.get(owner) !== session || session.controller.signal.aborted) throw new Error('Document save session was closed.');
        const directory = path.dirname(save.destinationPath);
        save.path = path.join(directory, `.${path.basename(save.destinationPath)}.${saveId}.mvtmp`);
        save.handle = await open(save.path, 'wx', Number(session.file.snapshot.mode & 0o777n));
        if (sessions.get(owner) !== session || session.controller.signal.aborted) throw new Error('Document save session was closed.');
        return { status: 'ready', saveId };
      } catch (error) {
        if (session.save === save) session.save = null;
        await cleanupSave(save);
        throw new Error(`Could not stage the saved document: ${error.message}`);
      }
    },
    async beginSaveAs(owner, documentId, { destinationPath, bom = false, lineEnding = '\n', revision } = {}) {
      const session = sessions.get(owner);
      if (!session?.file || session.documentId !== documentId || typeof destinationPath !== 'string'
          || !destinationPath.trim() || typeof bom !== 'boolean' || !['\n', '\r\n', '\r'].includes(lineEnding)) {
        throw new Error('Document Save As session is invalid.');
      }
      if (session.save) throw new Error('A document save is already in progress.');
      const saveId = randomUUID();
      const target = path.resolve(destinationPath);
      const save = { id: saveId, kind: 'save-as', revision, path: null, handle: null, sequence: 0,
        writtenBytes: 0, documentId, sourcePath: session.file.path,
        sourceSnapshot: session.file.snapshot, destinationPath: target,
        destinationSnapshot: null, createdImages: [], createdAssetsDirectory: null };
      session.save = save;
      try {
        await statUnchanged(session.file);
        if (sessions.get(owner) !== session || session.controller.signal.aborted) throw new Error('Document save session was closed.');
        const directoryStat = await fs.stat(path.dirname(target));
        if (!directoryStat.isDirectory()) throw new Error('The Save As folder is unavailable.');
        save.destinationSnapshot = await destinationSnapshot(target);
        if (save.destinationSnapshot && samePath(target, session.file.path)
            && !sameFileSnapshot(save.destinationSnapshot, session.file.snapshot)) {
          throw new Error('The destination changed on disk. Use Save As to preserve your edits.');
        }
        const mode = save.destinationSnapshot
          ? Number(save.destinationSnapshot.mode & 0o777n)
          : Number(session.file.snapshot.mode & 0o777n);
        save.path = path.join(path.dirname(target), `.${path.basename(target)}.${saveId}.mvtmp`);
        save.handle = await open(save.path, 'wx', mode);
        if (sessions.get(owner) !== session || session.controller.signal.aborted) throw new Error('Document save session was closed.');
        return { status: 'ready', saveId };
      } catch (error) {
        if (session.save === save) session.save = null;
        await cleanupSave(save);
        throw new Error(`Could not stage the Save As document: ${error.message}`);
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
    async commitSave(owner, saveId, { revision, chunkCount, writtenBytes, imageReferences = [], requiredImageReferences = [] } = {}) {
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
      let previousClosed = false;
      try {
        const { references, required } = save.kind === 'save-as'
          ? normalizeImageReferences(imageReferences, requiredImageReferences)
          : { references: [], required: [] };
        await save.handle.sync();
        await save.handle.close();
        save.handle = null;
        while (session.busy) await new Promise((resolve) => { session.idle = resolve; });
        if (sessions.get(owner) !== session || session.controller.signal.aborted) {
          throw new Error('Document save session was closed.');
        }
        await statUnchanged(session.file);
        if (save.kind === 'save-as') {
          const targetNow = await destinationSnapshot(save.destinationPath);
          if (save.destinationSnapshot
            ? !targetNow || !sameFileSnapshot(targetNow, save.destinationSnapshot)
            : targetNow !== null) {
            throw new Error('The Save As destination changed while saving.');
          }
          const requiredSet = new Set(required.map((name) => name.toLowerCase()));
          for (const name of references) {
            const bytes = await readManagedImage(save.sourcePath, name);
            if (!bytes) {
              if (requiredSet.has(name.toLowerCase())) throw new Error(`A referenced image is missing: ${name}`);
              continue;
            }
            await ensureManagedImage(save.destinationPath, name, bytes, save);
          }
          await statUnchanged(session.file);
          const targetAfterImages = await destinationSnapshot(save.destinationPath);
          if (save.destinationSnapshot
            ? !targetAfterImages || !sameFileSnapshot(targetAfterImages, save.destinationSnapshot)
            : targetAfterImages !== null) {
            throw new Error('The Save As destination changed while saving.');
          }
        }
        const staged = await fs.stat(save.path, { bigint: true });
        if (staged.size !== BigInt(save.writtenBytes)) throw new Error('The staged document size is invalid.');
        previous = session.file;
        const destinationIsSource = samePath(save.destinationPath, previous.path);
        if (destinationIsSource) {
          // On Windows a ranged source handle can prevent replacement. Close
          // it only after the final source/destination checks.
          await previous.close();
          previousClosed = true;
          session.file = null;
        }
        if (save.kind === 'save-as') {
          const targetNow = await destinationSnapshot(save.destinationPath);
          if (save.destinationSnapshot
            ? !targetNow || !sameFileSnapshot(targetNow, save.destinationSnapshot)
            : targetNow !== null) {
            throw new Error('The Save As destination changed while saving.');
          }
        } else await statUnchanged(previous);
        try {
          if (save.kind === 'save-as' && !save.destinationSnapshot) {
            // Publishing a new file with a hard link is atomic and will fail
            // if another process creates the destination after our check.
            await fs.link(save.path, save.destinationPath);
            await fs.unlink(save.path);
          } else await fs.rename(save.path, save.destinationPath);
        } catch (error) {
          if (previousClosed) session.file = await openDocumentFile(previous.path, readBytes).catch(() => null);
          throw error;
        }
        replaced = true;
        refreshed = await openDocumentFile(save.destinationPath, readBytes).catch(() => null);
        session.file = refreshed;
        if (refreshed) refreshed.snapshot = await fs.stat(save.destinationPath, { bigint: true });
        let committedIndexEligible = false;
        if (refreshed && staged.ino !== 0n && refreshed.snapshot.ino !== 0n
            && staged.dev === refreshed.snapshot.dev && staged.ino === refreshed.snapshot.ino
            && staged.size === refreshed.snapshot.size && staged.mtimeNs === refreshed.snapshot.mtimeNs) {
          try { await refreshed.verifyUnchanged(); committedIndexEligible = true; } catch {}
        }
        if (previous && !previousClosed) await previous.close();
        // Committed media sidecars now belong to the destination and must not
        // be removed by the failure cleanup path.
        save.createdImages = [];
        save.createdAssetsDirectory = null;
        // The renderer disposes the old store after it has indexed the fresh
        // file session. Give that session a new ID so a late close for the old
        // ID cannot invalidate the newly rebound store.
        session.id = randomUUID();
        session.committedFileSessionId = committedIndexEligible ? session.id : null;
        session.committedRevision = save.revision === revision ? revision : null;
        session.save = null;
        return { status: 'saved', documentId: session.documentId,
          name: path.basename(save.destinationPath), imageBase: '',
          fileSession: refreshed ? { id: session.id, documentId: session.documentId,
            byteLength: refreshed.byteLength, chunkBytes: readBytes, committedIndexEligible } : null,
          rebindRequired: !refreshed };
      } catch (error) {
        if (replaced) {
          session.file = refreshed;
          session.save = null;
          if (previous && !previousClosed) await previous.close().catch(() => {});
          save.createdImages = [];
          save.createdAssetsDirectory = null;
          session.id = randomUUID();
          return { status: 'saved', documentId: session.documentId,
            name: path.basename(save.destinationPath), imageBase: '', fileSession: null, rebindRequired: true };
        }
        if (refreshed && session.file !== refreshed) await refreshed.close().catch(() => {});
        if (previousClosed && !session.file && previous) {
          session.file = await openDocumentFile(previous.path, readBytes).catch(() => null);
        }
        await cleanupSave(save);
        session.save = null;
        throw error;
      }
    },
    async cancelSave(owner, saveId) {
      const session = sessions.get(owner);
      const save = session?.save;
      if (!save || save.id !== saveId) return { status: 'cancelled' };
      session.save = null;
      await cleanupSave(save);
      return { status: 'cancelled' };
    }
  };
}

module.exports = { DOCUMENT_READ_BYTES, openDocumentFile, createDocumentSessions };
