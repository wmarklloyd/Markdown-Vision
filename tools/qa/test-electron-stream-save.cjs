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

async function writeRevision(sessions, owner, documentId, chunks) {
  const begun = await sessions.beginSave(owner, documentId, { bom: false, lineEnding: '\n' });
  for (let sequence = 0; sequence < chunks.length; sequence += 1) {
    await sessions.writeSaveChunk(owner, begun.saveId, sequence, chunks[sequence]);
  }
  return sessions.commitSave(owner, begun.saveId, {
    chunkCount: chunks.length,
    writtenBytes: chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0),
  });
}

const pngBytes = (payload) => Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.from(payload)]);

async function beginAndWriteSaveAs({ sessions, owner, documentId, destinationPath, text }) {
  const begun = await sessions.beginSaveAs(owner, documentId, {
    destinationPath, bom: false, lineEnding: '\n',
  });
  const bytes = new TextEncoder().encode(text);
  const split = Math.max(1, Math.floor(bytes.length / 2));
  await sessions.writeSaveChunk(owner, begun.saveId, 0, bytes.subarray(0, split));
  await sessions.writeSaveChunk(owner, begun.saveId, 1, bytes.subarray(split));
  return { begun, bytes };
}

async function main() {
  await withDocument('before', async ({ filePath, fileSession, sessions, owner }) => {
    const a = new TextEncoder().encode('after ');
    const b = new TextEncoder().encode('save');
    const begun = await sessions.beginSave(owner, fileSession.documentId);
    await assert.rejects(sessions.writeSaveChunk(owner, begun.saveId, 1, a), /out of order/);
    await sessions.writeSaveChunk(owner, begun.saveId, 0, a);
    await sessions.writeSaveChunk(owner, begun.saveId, 1, b);
    const saved = await sessions.commitSave(owner, begun.saveId, { chunkCount: 2, writtenBytes: a.length + b.length });
    assert.equal(saved.status, 'saved');
    assert.equal(await fs.readFile(filePath, 'utf8'), 'after save');
    assert.notEqual(saved.fileSession.id, fileSession.id,
      'atomic refresh gets a new ID so disposal of the old store cannot close the new session');
    assert.equal(saved.fileSession.byteLength, 10);
    assert.equal(typeof saved.fileSession.committedIndexEligible, 'boolean',
      'the reopened session reports whether the host proved the staged file identity');
    await sessions.close(owner, fileSession.id);
    const readback = await sessions.read(owner, saved.fileSession.id, 0);
    assert.equal(readback.toString('utf8'), 'after save');
    assert.notEqual(await fs.stat(filePath).then(stat => stat.ino), 0);

    const second = await writeRevision(sessions, owner, fileSession.documentId, [new TextEncoder().encode('second save')]);
    assert.equal(second.status, 'saved');
    assert.notEqual(second.fileSession.id, saved.fileSession.id,
      'each replacement isolates the active range session from stale store cleanup');
    await sessions.close(owner, saved.fileSession.id);
    assert.equal((await sessions.read(owner, second.fileSession.id, 0)).toString('utf8'), 'second save',
      'a stale close after the second save cannot close its refreshed read session');
    assert.equal(await fs.readFile(filePath, 'utf8'), 'second save');
  });

  await withDocument('before', async ({ filePath, fileSession, sessions, owner }) => {
    const originalRename = fs.rename;
    try {
      fs.rename = async (source, destination) => {
        await originalRename(source, destination);
        if (destination === filePath) {
          await fs.unlink(destination);
          await fs.writeFile(destination, 'other');
        }
      };
      const result = await writeRevision(sessions, owner, fileSession.documentId,
        [new TextEncoder().encode('ours!')]);
      assert.equal(result.status, 'saved');
      assert.equal(result.fileSession.committedIndexEligible, false,
        'a replacement between commit and reopen cannot reuse the staged byte index');
      assert.equal((await sessions.read(owner, result.fileSession.id, 0)).toString('utf8'), 'other');
    } finally { fs.rename = originalRename; }
  });

  await withDocument('original', async ({ filePath, sessions, owner, directory, fileSession }) => {
    const begun = await sessions.beginSave(owner, fileSession.documentId);
    await sessions.writeSaveChunk(owner, begun.saveId, 0, new TextEncoder().encode('ours'));
    await fs.writeFile(filePath, 'external modification');
    await assert.rejects(sessions.commitSave(owner, begun.saveId, { chunkCount: 1, writtenBytes: 4 }), /changed outside/);
    assert.equal(await fs.readFile(filePath, 'utf8'), 'external modification', 'conflict leaves the external version untouched');
    assert.deepEqual((await fs.readdir(directory)).sort(), ['document.md'], 'failed commit removes its staged file');
  });

  await withDocument('old', async ({ filePath, sessions, owner, directory, fileSession }) => {
    const begun = await sessions.beginSave(owner, fileSession.documentId);
    await sessions.writeSaveChunk(owner, begun.saveId, 0, new TextEncoder().encode('cancelled'));
    await sessions.cancelSave(owner, begun.saveId);
    assert.equal(await fs.readFile(filePath, 'utf8'), 'old');
    assert.deepEqual(await fs.readdir(directory), ['document.md']);
  });

  await withDocument('old', async ({ sessions, owner, directory, fileSession }) => {
    const begun = await sessions.beginSave(owner, fileSession.documentId);
    await sessions.writeSaveChunk(owner, begun.saveId, 0, new TextEncoder().encode('staged'));
    await sessions.close(owner);
    assert.deepEqual(await fs.readdir(directory), ['document.md'], 'closing a renderer session removes an unfinished stage');
  });

  await withDocument('nonempty', async ({ filePath, sessions, owner, fileSession }) => {
    const saved = await writeRevision(sessions, owner, fileSession.documentId, []);
    assert.equal(saved.status, 'saved');
    assert.equal(await fs.readFile(filePath, 'utf8'), '');
    assert.equal(saved.fileSession.byteLength, 0);
  });

  await withDocument('original source', async ({ directory, filePath, sessions, owner, fileSession }) => {
    const name = 'mv-12345678-1234-1234-1234-123456789abc.png';
    const image = pngBytes('source image bytes');
    await fs.mkdir(path.join(directory, 'assets'));
    await fs.writeFile(path.join(directory, 'assets', name), image);
    const targetDirectory = path.join(directory, 'copies');
    await fs.mkdir(targetDirectory);
    const destinationPath = path.join(targetDirectory, 'copy.md');
    const text = `![asset](<assets/${name}?mode=very-long-${'x'.repeat(9000)}>)\n`;
    const { begun, bytes } = await beginAndWriteSaveAs({
      sessions, owner, documentId: fileSession.documentId, destinationPath, text,
    });
    const saved = await sessions.commitSave(owner, begun.saveId, {
      chunkCount: 2, writtenBytes: bytes.length,
      imageReferences: [name, name], requiredImageReferences: [name],
    });
    assert.equal(await fs.readFile(filePath, 'utf8'), 'original source', 'Save As leaves its source file unchanged');
    assert.equal(await fs.readFile(destinationPath, 'utf8'), text);
    assert.deepEqual(await fs.readFile(path.join(targetDirectory, 'assets', name)), image,
      'Save As copies referenced sidecars beside the new Markdown file');
    assert.equal(saved.name, 'copy.md');
    assert.equal(saved.documentId, fileSession.documentId, 'Save As keeps the logical document identity');
    assert.notEqual(saved.fileSession.id, fileSession.id, 'Save As returns an isolated destination read session');
    assert.equal(sessions.getPath(owner, fileSession.documentId), destinationPath);
    assert.equal((await sessions.read(owner, saved.fileSession.id, 0)).toString('utf8'), text);
  });

  await withDocument('source', async ({ filePath, sessions, owner, fileSession }) => {
    const text = 'Save As over source';
    const { begun, bytes } = await beginAndWriteSaveAs({
      sessions, owner, documentId: fileSession.documentId, destinationPath: filePath, text,
    });
    const saved = await sessions.commitSave(owner, begun.saveId, { chunkCount: 2, writtenBytes: bytes.length });
    assert.equal(await fs.readFile(filePath, 'utf8'), text);
    assert.equal(saved.fileSession.byteLength, bytes.length, 'same-path Save As closes and reopens its range session');
    await sessions.close(owner, fileSession.id);
    assert.equal((await sessions.read(owner, saved.fileSession.id, 0)).toString('utf8'), text,
      'disposing the old same-path session does not close the new session');
  });

  await withDocument('source', async ({ directory, sessions, owner, fileSession }) => {
    const destinationPath = path.join(directory, 'existing.md');
    await fs.writeFile(destinationPath, 'old destination');
    const { begun, bytes } = await beginAndWriteSaveAs({
      sessions, owner, documentId: fileSession.documentId, destinationPath, text: 'replacement',
    });
    await fs.writeFile(destinationPath, 'external replacement');
    await assert.rejects(sessions.commitSave(owner, begun.saveId, { chunkCount: 2, writtenBytes: bytes.length }), /destination changed/);
    assert.equal(await fs.readFile(destinationPath, 'utf8'), 'external replacement',
      'a destination conflict preserves the other writer’s version');
    assert.deepEqual((await fs.readdir(directory)).sort(), ['document.md', 'existing.md']);
  });

  await withDocument('source', async ({ directory, sessions, owner, fileSession }) => {
    const targetDirectory = path.join(directory, 'existing');
    await fs.mkdir(path.join(targetDirectory, 'assets'), { recursive: true });
    const existingSidecar = 'mv-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.png';
    const copiedBeforeFailure = 'mv-bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb.png';
    const missing = 'mv-cccccccc-cccc-cccc-cccc-cccccccccccc.png';
    const originalSidecar = pngBytes('must remain untouched');
    await fs.writeFile(path.join(targetDirectory, 'assets', existingSidecar), originalSidecar);
    const destinationPath = path.join(targetDirectory, 'copy.md');
    await fs.writeFile(destinationPath, 'preserve this destination');
    await fs.mkdir(path.join(directory, 'assets'));
    await fs.writeFile(path.join(directory, 'assets', copiedBeforeFailure), pngBytes('will be cleaned'));
    const { begun, bytes } = await beginAndWriteSaveAs({
      sessions, owner, documentId: fileSession.documentId, destinationPath, text: '![missing](assets/not-present.png)',
    });
    await assert.rejects(sessions.commitSave(owner, begun.saveId, {
      chunkCount: 2, writtenBytes: bytes.length,
      imageReferences: [copiedBeforeFailure, missing],
      requiredImageReferences: [copiedBeforeFailure, missing],
    }), /referenced image is missing/);
    assert.equal(await fs.readFile(destinationPath, 'utf8'), 'preserve this destination');
    assert.deepEqual(await fs.readFile(path.join(targetDirectory, 'assets', existingSidecar)), originalSidecar,
      'failure cleanup leaves pre-existing sidecars byte-for-byte intact');
    assert.deepEqual((await fs.readdir(path.join(targetDirectory, 'assets'))).sort(), [existingSidecar],
      'failure cleanup removes only sidecars created by this transaction');
  });

  await withDocument('source', async ({ directory, sessions, owner, fileSession }) => {
    const destinationPath = path.join(directory, 'cancelled-copy.md');
    const { begun } = await beginAndWriteSaveAs({
      sessions, owner, documentId: fileSession.documentId, destinationPath, text: 'cancel me',
    });
    await sessions.cancelSave(owner, begun.saveId);
    assert.equal(await fs.stat(destinationPath).then(() => true, () => false), false);
    assert.deepEqual((await fs.readdir(directory)).sort(), ['document.md'], 'cancel removes its destination temp');
  });

  console.log('Electron stream Save and Save As preserve atomic destinations, media, identity, cancellation, conflicts, and range rebind.');
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
