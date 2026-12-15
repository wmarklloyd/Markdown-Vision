'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createDocumentSessions } = require('../../src/electron/document-file.cjs');

async function withDocument(initial, callback) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mv-electron-save-'));
  const filePath = path.join(directory, 'document.md');
  await fs.writeFile(filePath, initial);
  const sessions = createDocumentSessions();
  const owner = 41;
  try {
    const fileSession = await sessions.open(owner, filePath);
    await callback({ directory, filePath, fileSession, sessions, owner });
  } finally {
    await sessions.close(owner);
    await fs.rm(directory, { recursive: true, force: true });
  }
}

async function writeRevision(sessions, owner, chunks) {
  const begun = await sessions.beginSave(owner, 'document-1', { bom: false, lineEnding: '\n' });
  for (let sequence = 0; sequence < chunks.length; sequence += 1) {
    await sessions.writeSaveChunk(owner, begun.saveId, sequence, chunks[sequence]);
  }
  return sessions.commitSave(owner, begun.saveId, {
    chunkCount: chunks.length,
    writtenBytes: chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0),
  });
}

async function main() {
  await withDocument('before', async ({ filePath, fileSession, sessions, owner }) => {
    const a = new TextEncoder().encode('after ');
    const b = new TextEncoder().encode('save');
    const begun = await sessions.beginSave(owner, 'document-1');
    await assert.rejects(sessions.writeSaveChunk(owner, begun.saveId, 1, a), /out of order/);
    await sessions.writeSaveChunk(owner, begun.saveId, 0, a);
    await sessions.writeSaveChunk(owner, begun.saveId, 1, b);
    const saved = await sessions.commitSave(owner, begun.saveId, { chunkCount: 2, writtenBytes: a.length + b.length });
    assert.equal(saved.status, 'saved');
    assert.equal(await fs.readFile(filePath, 'utf8'), 'after save');
    assert.notEqual(saved.fileSession.id, fileSession.id,
      'atomic refresh gets a new ID so disposal of the old store cannot close the new session');
    assert.equal(saved.fileSession.byteLength, 10);
    await sessions.close(owner, fileSession.id);
    const readback = await sessions.read(owner, saved.fileSession.id, 0);
    assert.equal(readback.toString('utf8'), 'after save');
    assert.notEqual(await fs.stat(filePath).then(stat => stat.ino), 0);

    const second = await writeRevision(sessions, owner, [new TextEncoder().encode('second save')]);
    assert.equal(second.status, 'saved');
    assert.notEqual(second.fileSession.id, saved.fileSession.id,
      'each replacement isolates the active range session from stale store cleanup');
    await sessions.close(owner, saved.fileSession.id);
    assert.equal((await sessions.read(owner, second.fileSession.id, 0)).toString('utf8'), 'second save',
      'a stale close after the second save cannot close its refreshed read session');
    assert.equal(await fs.readFile(filePath, 'utf8'), 'second save');
  });

  await withDocument('original', async ({ filePath, sessions, owner, directory }) => {
    const begun = await sessions.beginSave(owner, 'document-2');
    await sessions.writeSaveChunk(owner, begun.saveId, 0, new TextEncoder().encode('ours'));
    await fs.writeFile(filePath, 'external modification');
    await assert.rejects(sessions.commitSave(owner, begun.saveId, { chunkCount: 1, writtenBytes: 4 }), /changed outside/);
    assert.equal(await fs.readFile(filePath, 'utf8'), 'external modification', 'conflict leaves the external version untouched');
    assert.deepEqual((await fs.readdir(directory)).sort(), ['document.md'], 'failed commit removes its staged file');
  });

  await withDocument('old', async ({ filePath, sessions, owner, directory }) => {
    const begun = await sessions.beginSave(owner, 'document-3');
    await sessions.writeSaveChunk(owner, begun.saveId, 0, new TextEncoder().encode('cancelled'));
    await sessions.cancelSave(owner, begun.saveId);
    assert.equal(await fs.readFile(filePath, 'utf8'), 'old');
    assert.deepEqual(await fs.readdir(directory), ['document.md']);
  });

  await withDocument('old', async ({ sessions, owner, directory }) => {
    const begun = await sessions.beginSave(owner, 'document-4');
    await sessions.writeSaveChunk(owner, begun.saveId, 0, new TextEncoder().encode('staged'));
    await sessions.close(owner);
    assert.deepEqual(await fs.readdir(directory), ['document.md'], 'closing a renderer session removes an unfinished stage');
  });

  await withDocument('nonempty', async ({ filePath, sessions, owner }) => {
    const saved = await writeRevision(sessions, owner, []);
    assert.equal(saved.status, 'saved');
    assert.equal(await fs.readFile(filePath, 'utf8'), '');
    assert.equal(saved.fileSession.byteLength, 0);
  });

  console.log('Electron streamed save stages ordered chunks, detects conflicts, cancels safely, and refreshes empty/nonempty files.');
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
