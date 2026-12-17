const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { DOCUMENT_READ_BYTES, openDocumentFile, createDocumentSessions } = require('../src/electron/document-file.cjs');

async function run() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mv-document-file-'));
  const unicodePath = path.join(dir, 'unicode.md');
  const largePath = path.join(dir, 'large.md');
  try {
    const unicode = '\ufeff' + 'a'.repeat(DOCUMENT_READ_BYTES - 4) + '😀\r\nfinal';
    await fs.writeFile(unicodePath, unicode);
    const sessions = createDocumentSessions();
    try {
      const first = await sessions.open(1, unicodePath);
      const prefix = await sessions.read(1, first.id, 0);
      assert.equal(prefix.length, DOCUMENT_READ_BYTES);
      await assert.rejects(sessions.read(2, first.id, 0), /session is closed/);
      const suffix = await sessions.read(1, first.id, prefix.length);
      assert.equal(Buffer.concat([prefix, suffix]).toString(), unicode);
      const next = await sessions.open(1, unicodePath);
      await sessions.close(1, first.id); // An old close message cannot close the new session.
      await assert.rejects(sessions.read(1, first.id, 0), /session is closed/);
      await sessions.read(1, next.id, 0);
      const pending = sessions.read(1, next.id, 0);
      const cancelled = assert.rejects(pending, { name: 'AbortError' });
      await assert.rejects(sessions.read(1, next.id, 1), /already in progress/);
      await sessions.close(1, next.id);
      await cancelled;
    } finally {
      await sessions.close(1);
    }

    const smallerReadSessions = createDocumentSessions({ readBytes: 128 * 1024 });
    try {
      const smallerRead = await smallerReadSessions.open(3, unicodePath);
      assert.equal(smallerRead.chunkBytes, 128 * 1024, 'the QA-configured session advertises its bounded read size');
      const smallerPrefix = await smallerReadSessions.read(3, smallerRead.id, 0);
      assert.equal(smallerPrefix.length, 128 * 1024);
      const smallerFile = await openDocumentFile(unicodePath, 128 * 1024);
      try { await assert.rejects(smallerFile.read(0, 128 * 1024 + 1), RangeError); }
      finally { await smallerFile.close(); }
    } finally {
      await smallerReadSessions.close(3);
    }

    const position = 1024 ** 3;
    const writer = await fs.open(largePath, 'w');
    try {
      await writer.write(Buffer.from('first'), 0, 5, 0);
      await writer.write(Buffer.from('after 1 GiB'), 0, 11, position);
    } finally {
      await writer.close();
    }
    const document = await openDocumentFile(largePath);
    try {
      assert.equal(document.byteLength, position + 11);
      assert.equal((await document.read(0, 5)).toString(), 'first');
      assert.equal((await document.read(position)).toString(), 'after 1 GiB');
      assert.equal((await document.read(document.byteLength)).length, 0);
      await assert.rejects(document.read(0, DOCUMENT_READ_BYTES + 1), RangeError);
      const controller = new AbortController();
      controller.abort();
      await assert.rejects(document.read(0, 5, controller.signal), { name: 'AbortError' });
    } finally {
      await document.close();
    }
    const changed = await openDocumentFile(unicodePath);
    try {
      await fs.appendFile(unicodePath, 'changed');
      await assert.rejects(changed.verifyUnchanged(), /changed while/);
    } finally {
      await changed.close();
    }
  } finally {
    await fs.rm(unicodePath, { force: true });
    await fs.rm(largePath, { force: true });
    await fs.rmdir(dir);
  }
  console.log('Document file checks passed.');
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
